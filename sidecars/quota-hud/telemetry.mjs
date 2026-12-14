import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const FILE_CACHE = new Map(); // path -> { mtimeMs, size, parsed }
const MAX_CACHE_ENTRIES = 200;
const UUID_SAFE_RE = /^[a-zA-Z0-9_-]{8,80}$/;

function getBrainDir(env = process.env) {
  const appData = env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
  return join(appData, 'brain');
}

function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function safeInt(val) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function calcCacheHitRate(inputTokens, cacheReadTokens) {
  const denom = inputTokens + cacheReadTokens;
  if (denom <= 0) return null;
  return Math.round((cacheReadTokens / denom) * 1000) / 10;
}

function parseTranscriptFile(filePath, todayKey) {
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    return null;
  }

  const cached = FILE_CACHE.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size && cached.todayKey === todayKey) {
    return cached.parsed;
  }

  let raw;
  try {
    raw = readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }

  const lines = raw.split(/\r?\n/);
  const events = [];
  for (const line of lines) {
    if (!line || line[0] !== '{') continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === 'object') {
        events.push(obj);
      }
    } catch {
      // Skip malformed or truncated lines safely
    }
  }

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let turns = 0;
  let latest = null;
  let lastValidSpeed = null;
  const speedSamples = [];

  let todayInput = 0;
  let todayCache = 0;
  let todayOutput = 0;
  let todayTurns = 0;
  const todayByModel = new Map();

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type !== 'PLANNER_RESPONSE') continue;

    const inp = safeInt(ev.input_tokens);
    const cache = safeInt(ev.cache_read_tokens);
    const out = safeInt(ev.output_tokens);
    const model = typeof ev.model === 'string' ? ev.model.trim() : '';
    const createdAt = typeof ev.created_at === 'string' ? ev.created_at : '';
    const createdMs = createdAt ? Date.parse(createdAt) : NaN;

    inputTokens += inp;
    cacheReadTokens += cache;
    outputTokens += out;
    turns += 1;

    // Estimate end-to-end output speed (tok/s):
    // - For intermediate turns: use gap to next event's created_at
    // - For the final turn in the file: use transcript file mtimeMs (exact write completion time)
    let estimatedTokPerSec = null;
    if (out > 0 && Number.isFinite(createdMs)) {
      let endMs = NaN;
      for (let j = i + 1; j < events.length; j++) {
        const candMs = events[j]?.created_at ? Date.parse(events[j].created_at) : NaN;
        if (Number.isFinite(candMs) && candMs > createdMs) {
          endMs = candMs;
          break;
        }
      }
      if (!Number.isFinite(endMs) && i === events.length - 1 && stat.mtimeMs > createdMs) {
        endMs = stat.mtimeMs;
      }
      if (Number.isFinite(endMs)) {
        const diffSec = (endMs - createdMs) / 1000;
        if (diffSec >= 0.4 && diffSec <= 180) {
          estimatedTokPerSec = Math.round((out / diffSec) * 10) / 10;
          lastValidSpeed = estimatedTokPerSec;
          speedSamples.push(estimatedTokPerSec);
        }
      }
    }

    latest = {
      model,
      inputTokens: inp,
      cacheReadTokens: cache,
      outputTokens: out,
      contextSize: inp + cache,
      cacheHitRate: calcCacheHitRate(inp, cache),
      estimatedTokPerSec,
      createdAt,
    };

    if (Number.isFinite(createdMs) && getLocalDateKey(new Date(createdMs)) === todayKey) {
      todayInput += inp;
      todayCache += cache;
      todayOutput += out;
      todayTurns += 1;
      if (model) {
        const prev = todayByModel.get(model) || { model, totalTokens: 0, outputTokens: 0, turns: 0 };
        prev.totalTokens += inp + cache + out;
        prev.outputTokens += out;
        prev.turns += 1;
        todayByModel.set(model, prev);
      }
    }
  }

  const recentSpeeds = speedSamples.slice(-10);
  const avgTokPerSec =
    recentSpeeds.length > 0
      ? Math.round((recentSpeeds.reduce((a, b) => a + b, 0) / recentSpeeds.length) * 10) / 10
      : null;

  if (latest && latest.estimatedTokPerSec === null && lastValidSpeed !== null) {
    latest.estimatedTokPerSec = lastValidSpeed;
  }

  const parsed = {
    mtimeMs: stat.mtimeMs,
    conversation: {
      inputTokens,
      cacheReadTokens,
      outputTokens,
      totalTokens: inputTokens + cacheReadTokens + outputTokens,
      cacheHitRate: calcCacheHitRate(inputTokens, cacheReadTokens),
      contextSize: latest ? latest.contextSize : 0,
      avgTokPerSec,
      turns,
      latest,
    },
    today: {
      inputTokens: todayInput,
      cacheReadTokens: todayCache,
      outputTokens: todayOutput,
      totalTokens: todayInput + todayCache + todayOutput,
      turns: todayTurns,
      byModel: Array.from(todayByModel.values()),
    },
  };

  if (FILE_CACHE.size >= MAX_CACHE_ENTRIES) {
    FILE_CACHE.clear();
  }
  FILE_CACHE.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, todayKey, parsed });
  return parsed;
}

export function collectTokenTelemetry({ conversationId = '', env = process.env } = {}) {
  const brainDir = getBrainDir(env);
  const todayKey = getLocalDateKey(new Date());
  const startOfDayMs = new Date(`${todayKey}T00:00:00`).getTime();

  const emptyConv = {
    conversationId: '',
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: null,
    contextSize: 0,
    turns: 0,
    latest: null,
  };

  const todayAgg = {
    date: todayKey,
    inputTokens: 0,
    cacheReadTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheHitRate: null,
    turns: 0,
    activeConversations: 0,
    byModel: [],
  };

  if (!existsSync(brainDir)) {
    return { conversation: emptyConv, today: todayAgg };
  }

  let entries;
  try {
    entries = readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return { conversation: emptyConv, today: todayAgg };
  }

  const safeTargetId = UUID_SAFE_RE.test(String(conversationId || '')) ? String(conversationId) : '';
  let resolvedConvId = '';
  let resolvedConvData = null;
  let newestFallback = { id: '', mtimeMs: 0, data: null };
  const modelTotals = new Map();

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const id = ent.name;
    const logPath = join(brainDir, id, '.system_generated', 'logs', 'transcript.jsonl');
    let st;
    try {
      st = statSync(logPath);
    } catch {
      continue;
    }

    const isTarget = safeTargetId && id === safeTargetId;
    const isModifiedToday = st.mtimeMs >= startOfDayMs;

    if (!isTarget && !isModifiedToday && st.mtimeMs <= newestFallback.mtimeMs) {
      continue;
    }

    const parsed = parseTranscriptFile(logPath, todayKey);
    if (!parsed) continue;

    if (isTarget) {
      resolvedConvId = id;
      resolvedConvData = parsed.conversation;
    }
    if (!safeTargetId && parsed.conversation.turns > 0 && st.mtimeMs > newestFallback.mtimeMs) {
      newestFallback = { id, mtimeMs: st.mtimeMs, data: parsed.conversation };
    }

    if (parsed.today.turns > 0) {
      todayAgg.inputTokens += parsed.today.inputTokens;
      todayAgg.cacheReadTokens += parsed.today.cacheReadTokens;
      todayAgg.outputTokens += parsed.today.outputTokens;
      todayAgg.totalTokens += parsed.today.totalTokens;
      todayAgg.turns += parsed.today.turns;
      todayAgg.activeConversations += 1;

      for (const m of parsed.today.byModel) {
        const prev = modelTotals.get(m.model) || { model: m.model, totalTokens: 0, outputTokens: 0, turns: 0 };
        prev.totalTokens += m.totalTokens;
        prev.outputTokens += m.outputTokens;
        prev.turns += m.turns;
        modelTotals.set(m.model, prev);
      }
    }
  }

  todayAgg.cacheHitRate = calcCacheHitRate(todayAgg.inputTokens, todayAgg.cacheReadTokens);
  todayAgg.byModel = Array.from(modelTotals.values())
    .sort((a, b) => b.totalTokens - a.totalTokens)
    .slice(0, 4);

  const finalConv = resolvedConvData
    ? { ...resolvedConvData, conversationId: resolvedConvId }
    : newestFallback.data
      ? { ...newestFallback.data, conversationId: newestFallback.id }
      : emptyConv;

  return {
    conversation: finalConv,
    today: todayAgg,
  };
}
