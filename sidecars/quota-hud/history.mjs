import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_SETTINGS = Object.freeze({
  language: 'auto',
  pollMs: 30000,
  compact: false,
  syncTabTitle: true,
  showFooterNote: false,
  hiddenGroups: [],
  warnThreshold: 50,
  dangerThreshold: 20,
  notifyLowQuota: true,
  notifyReset: true,
  overlayEnabled: false,
});

const MAX_HISTORY_SAMPLES = 480;
const MIN_SAMPLE_INTERVAL_MS = 45_000;

export function getDataDir(env = process.env) {
  const dir =
    env.ANTIGRAVITY_EXECUTABLE_DATA_DIR ||
    join(env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity'), 'sidecar_data', 'quota-hud', 'data');
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function atomicWriteJson(filePath, obj) {
  const tmp = `${filePath}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  renameSync(tmp, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!existsSync(filePath)) return fallback;
    return JSON.parse(readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function clampInt(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeSettings(raw, base = DEFAULT_SETTINGS) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const fallback = { ...DEFAULT_SETTINGS, ...(base || {}) };
  const allowedPolls = new Set([0, 15000, 30000, 60000]);
  const rawPoll = Number(Object.hasOwn(src, 'pollMs') ? src.pollMs : fallback.pollMs);
  const pollMs = allowedPolls.has(rawPoll) ? rawPoll : fallback.pollMs;

  const warnThreshold = clampInt(
    Object.hasOwn(src, 'warnThreshold') ? src.warnThreshold : fallback.warnThreshold,
    10,
    90,
    fallback.warnThreshold
  );
  const dangerThreshold = clampInt(
    Object.hasOwn(src, 'dangerThreshold') ? src.dangerThreshold : fallback.dangerThreshold,
    5,
    Math.max(5, warnThreshold - 5),
    Math.min(fallback.dangerThreshold, Math.max(5, warnThreshold - 5))
  );

  const rawHidden = Object.hasOwn(src, 'hiddenGroups') ? src.hiddenGroups : fallback.hiddenGroups;
  const hiddenGroups = Array.isArray(rawHidden)
    ? Array.from(new Set(rawHidden.map((s) => String(s || '').trim()).filter(Boolean))).slice(0, 20)
    : [];

  const allowedLangs = new Set(['auto', 'zh-CN', 'en']);
  const rawLang = String(Object.hasOwn(src, 'language') ? src.language : fallback.language || 'auto');
  const language = allowedLangs.has(rawLang) ? rawLang : 'auto';

  return {
    language,
    pollMs,
    compact: Boolean(Object.hasOwn(src, 'compact') ? src.compact : fallback.compact),
    syncTabTitle: Boolean(Object.hasOwn(src, 'syncTabTitle') ? src.syncTabTitle : fallback.syncTabTitle),
    showFooterNote: Boolean(Object.hasOwn(src, 'showFooterNote') ? src.showFooterNote : fallback.showFooterNote),
    hiddenGroups,
    warnThreshold,
    dangerThreshold,
    notifyLowQuota: Boolean(Object.hasOwn(src, 'notifyLowQuota') ? src.notifyLowQuota : fallback.notifyLowQuota),
    notifyReset: Boolean(Object.hasOwn(src, 'notifyReset') ? src.notifyReset : fallback.notifyReset),
    overlayEnabled: Boolean(Object.hasOwn(src, 'overlayEnabled') ? src.overlayEnabled : fallback.overlayEnabled),
  };
}

export function createStore(env = process.env) {
  const dataDir = getDataDir(env);
  const settingsPath = join(dataDir, 'settings.json');
  const historyPath = join(dataDir, 'history.json');

  let settings = normalizeSettings(readJsonSafe(settingsPath, {}), DEFAULT_SETTINGS);
  let history = readJsonSafe(historyPath, { samples: [] });
  if (!Array.isArray(history?.samples)) {
    history = { samples: [] };
  }

  const sessionStartByBucket = new Map(); // bucketId -> initial remainingPercent
  const lastDistinctByBucket = new Map(); // bucketId -> { prevPct, currPct }

  function getSettings() {
    return { ...settings, hiddenGroups: [...settings.hiddenGroups] };
  }

  function updateSettings(patch) {
    settings = normalizeSettings(patch, settings);
    try {
      atomicWriteJson(settingsPath, settings);
    } catch {
      // Best-effort persistence
    }
    return getSettings();
  }

  function recordSnapshot(snap) {
    if (!snap?.ok || !Array.isArray(snap.groups)) return;
    const nowMs = Date.now();
    const bucketMap = {};

    for (const grp of snap.groups) {
      for (const b of grp.buckets || []) {
        if (!b.bucketId || b.disabled || typeof b.remainingPercent !== 'number') continue;
        bucketMap[b.bucketId] = b.remainingPercent;

        if (!sessionStartByBucket.has(b.bucketId)) {
          sessionStartByBucket.set(b.bucketId, b.remainingPercent);
        }
        const track = lastDistinctByBucket.get(b.bucketId);
        if (!track) {
          lastDistinctByBucket.set(b.bucketId, { prevPct: null, currPct: b.remainingPercent });
        } else if (Math.abs(track.currPct - b.remainingPercent) >= 0.05) {
          lastDistinctByBucket.set(b.bucketId, { prevPct: track.currPct, currPct: b.remainingPercent });
        }
      }
    }

    if (Object.keys(bucketMap).length === 0) return;

    const lastSample = history.samples[history.samples.length - 1];
    let changed = !lastSample;
    if (lastSample) {
      for (const [bid, pct] of Object.entries(bucketMap)) {
        if (typeof lastSample.buckets?.[bid] !== 'number' || Math.abs(lastSample.buckets[bid] - pct) >= 0.05) {
          changed = true;
          break;
        }
      }
    }

    if (changed || nowMs - (lastSample?.ts || 0) >= MIN_SAMPLE_INTERVAL_MS) {
      history.samples.push({ ts: nowMs, buckets: bucketMap });
      if (history.samples.length > MAX_HISTORY_SAMPLES) {
        history.samples = history.samples.slice(history.samples.length - MAX_HISTORY_SAMPLES);
      }
      try {
        atomicWriteJson(historyPath, history);
      } catch {
        // Best-effort persistence
      }
    }
  }

  function computeAnalytics(snap) {
    const analytics = {};
    if (!snap?.ok || !Array.isArray(snap.groups)) return analytics;

    const nowMs = Date.now();
    const samples = history.samples;

    for (const grp of snap.groups) {
      for (const b of grp.buckets || []) {
        const bid = b.bucketId;
        if (!bid || b.disabled || typeof b.remainingPercent !== 'number') continue;

        const currPct = b.remainingPercent;
        const track = lastDistinctByBucket.get(bid);
        const delta =
          track && track.prevPct !== null ? Math.round((currPct - track.prevPct) * 10) / 10 : null;
        const startPct = sessionStartByBucket.get(bid);
        const sessionDelta =
          typeof startPct === 'number' ? Math.round((currPct - startPct) * 10) / 10 : null;

        // Collect recent points for this bucket
        const pts = [];
        for (const s of samples) {
          const val = s.buckets?.[bid];
          if (typeof val === 'number') {
            pts.push({ ts: s.ts, pct: val });
          }
        }

        // Sparkline: up to 24 evenly sampled points from the last 6 hours (or all available)
        const sixHoursAgo = nowMs - 6 * 3600 * 1000;
        const recentPts = pts.filter((p) => p.ts >= sixHoursAgo);
        const srcPts = recentPts.length >= 2 ? recentPts : pts.slice(-24);
        const sparkline = downsample(srcPts, 24);

        // Burn rate: look back up to 60 minutes (stop at any quota reset jump > +5%)
        const oneHourAgo = nowMs - 60 * 60 * 1000;
        let windowStart = null;
        for (let i = pts.length - 1; i >= 0; i--) {
          if (pts[i].ts < oneHourAgo) break;
          if (i < pts.length - 1 && pts[i + 1].pct - pts[i].pct > 5) {
            // Quota reset happened between i and i+1
            break;
          }
          windowStart = pts[i];
        }

        let burnRatePerHour = null;
        let etaMs = null;
        let etaBeforeReset = false;

        if (windowStart && pts.length >= 2) {
          const latestPt = pts[pts.length - 1];
          const dtHours = (latestPt.ts - windowStart.ts) / 3_600_000;
          const consumed = windowStart.pct - latestPt.pct;
          if (dtHours >= 1 / 60 && consumed > 0.05) {
            burnRatePerHour = Math.round((consumed / dtHours) * 10) / 10;
            if (burnRatePerHour > 0.1 && currPct > 0) {
              etaMs = Math.round((currPct / burnRatePerHour) * 3_600_000);
              const resetMs = b.resetTime ? Date.parse(b.resetTime) : NaN;
              if (Number.isFinite(resetMs) && resetMs > nowMs) {
                etaBeforeReset = nowMs + etaMs < resetMs;
              }
            }
          }
        }

        analytics[bid] = {
          delta,
          sessionDelta,
          burnRatePerHour,
          etaMs,
          etaBeforeReset,
          sparkline,
        };
      }
    }

    return analytics;
  }

  return {
    dataDir,
    getSettings,
    updateSettings,
    recordSnapshot,
    computeAnalytics,
  };
}

function downsample(points, maxCount) {
  if (points.length <= maxCount) return points;
  const out = [];
  const step = (points.length - 1) / (maxCount - 1);
  for (let i = 0; i < maxCount; i++) {
    out.push(points[Math.round(i * step)]);
  }
  return out;
}
