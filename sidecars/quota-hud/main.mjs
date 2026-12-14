import { readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore } from './history.mjs';
import { createNotifier, resolveLang } from './notifier.mjs';
import { createOverlayManager } from './overlay.mjs';
import { collectTokenTelemetry } from './telemetry.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, 'public');

const ALLOWED_LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const MAX_RPC_BODY_BYTES = 512 * 1024;
const DEFAULT_CACHE_TTL_MS = 10_000;
const BG_POLL_INTERVAL_MS = 30_000;

export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
});

async function loadSidecarSdk() {
  try {
    return await import('sidecar_sdk');
  } catch {
    const appData = process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), '.gemini', 'antigravity');
    const fallback = join(appData, 'lib', 'node_modules', 'sidecar_sdk', 'index.mjs');
    return await import(pathToFileURL(fallback).href);
  }
}

function sanitizeText(value, maxLen = 240) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function maskEmail(email) {
  const clean = sanitizeText(email, 160);
  const at = clean.indexOf('@');
  if (at <= 0) return clean;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

function formatShortReset(isoTime, pct, lang = 'zh-CN') {
  if (!isoTime) return pct !== null && pct >= 99.9 ? (lang === 'en' ? 'Full' : '满额') : '';
  const targetMs = Date.parse(isoTime);
  if (!Number.isFinite(targetMs)) return '';
  const diffSec = Math.floor((targetMs - Date.now()) / 1000);
  if (diffSec <= 0) return lang === 'en' ? 'Soon' : '即将刷新';
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor((diffSec % 86400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (lang === 'en') {
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${Math.max(1, mins)}m`;
  }
  if (days > 0) return `${days}天${hours}时`;
  if (hours > 0) return `${hours}时${mins}分`;
  return `${Math.max(1, mins)}分`;
}

function formatTokShort(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
  return String(Math.round(num));
}

/**
 * Calls a local LanguageServerService unary JSON RPC over loopback.
 */
export async function callLsRpc(env = process.env, method = '', { timeoutMs = 2500, body = {} } = {}) {
  const addr = String(env?.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = String(env?.ANTIGRAVITY_CSRF_TOKEN || '').trim();
  if (!addr || !csrf || !/^[A-Za-z0-9_]+$/.test(method)) {
    return { ok: false, error: 'MISSING_LS_ENV', data: null };
  }

  let baseUrl;
  try {
    baseUrl = new URL(addr.startsWith('http://') || addr.startsWith('https://') ? addr : `http://${addr}`);
  } catch {
    return { ok: false, error: 'INVALID_LS_ADDRESS', data: null };
  }
  if (!ALLOWED_LOOPBACK_HOSTS.has(baseUrl.hostname.toLowerCase())) {
    return { ok: false, error: 'NON_LOOPBACK_LS_ADDRESS', data: null };
  }

  const transport = baseUrl.protocol === 'https:' ? https : http;
  const payload = JSON.stringify(body && typeof body === 'object' ? body : {});

  return new Promise((resolvePromise) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolvePromise(val);
    };

    const req = transport.request(
      {
        hostname: baseUrl.hostname.replace(/^\[|\]$/g, ''),
        port: baseUrl.port || (baseUrl.protocol === 'https:' ? 443 : 80),
        path: `/exa.language_server_pb.LanguageServerService/${method}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
          'x-codeium-csrf-token': csrf,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_RPC_BODY_BYTES) {
            req.destroy();
            finish({ ok: false, error: 'RESPONSE_TOO_LARGE', data: null });
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if ((res.statusCode || 500) >= 400) {
            finish({ ok: false, error: `HTTP_${res.statusCode}`, data: null });
            return;
          }
          try {
            finish({ ok: true, error: null, data: text ? JSON.parse(text) : {} });
          } catch {
            finish({ ok: false, error: 'INVALID_JSON', data: null });
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy();
      finish({ ok: false, error: 'TIMEOUT', data: null });
    });
    req.on('error', (err) => {
      finish({ ok: false, error: err?.code || 'NETWORK_ERROR', data: null });
    });

    req.write(payload);
    req.end();
  });
}

function normalizeBucket(bucket) {
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return null;
  let remainingFraction = null;
  if (typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)) {
    remainingFraction = Math.min(1, Math.max(0, bucket.remainingFraction));
  }
  const resetTime =
    typeof bucket.resetTime === 'string' && bucket.resetTime.trim() && Number.isFinite(Date.parse(bucket.resetTime))
      ? bucket.resetTime.trim()
      : '';
  return {
    bucketId: sanitizeText(bucket.bucketId, 64),
    displayName: sanitizeText(bucket.displayName, 96),
    description: sanitizeText(bucket.description, 320),
    window: sanitizeText(bucket.window, 32).toLowerCase(),
    remainingFraction,
    remainingPercent: remainingFraction === null ? null : Math.round(remainingFraction * 1000) / 10,
    disabled: Boolean(bucket.disabled),
    resetTime,
  };
}

export function normalizeQuotaResponse(raw) {
  if (!raw || typeof raw !== 'object') return { groups: [], description: '' };
  const src = raw.response && typeof raw.response === 'object' ? raw.response : raw;
  const groups = [];
  if (Array.isArray(src.groups)) {
    for (const grp of src.groups) {
      if (!grp || typeof grp !== 'object') continue;
      const buckets = Array.isArray(grp.buckets) ? grp.buckets.map(normalizeBucket).filter(Boolean) : [];
      const displayName = sanitizeText(grp.displayName, 96);
      if (!displayName && buckets.length === 0) continue;
      groups.push({
        displayName,
        description: sanitizeText(grp.description, 320),
        buckets,
      });
    }
  }
  return {
    groups,
    description: sanitizeText(src.description, 600),
  };
}

export async function fetchQuotaSnapshot(env = process.env, { forceRefresh = false } = {}) {
  const [quotaRes, userRes] = await Promise.all([
    callLsRpc(env, 'RetrieveUserQuotaSummary', {
      timeoutMs: 3000,
      body: forceRefresh ? { forceRefresh: true } : {},
    }),
    callLsRpc(env, 'GetUserStatus', { timeoutMs: 2000, body: {} }),
  ]);

  const userStatus = userRes.ok ? userRes.data?.userStatus : null;
  const email = sanitizeText(userStatus?.email || '', 160);
  const tierName = sanitizeText(
    userStatus?.userTier?.name || userStatus?.planStatus?.planInfo?.planName || '',
    64
  );

  if (!quotaRes.ok) {
    return {
      ok: false,
      error: quotaRes.error || 'RPC_FAILED',
      fetchedAt: new Date().toISOString(),
      account: {
        emailMasked: maskEmail(email),
        tierName,
      },
      groups: [],
      description: '',
    };
  }

  const normalized = normalizeQuotaResponse(quotaRes.data);
  return {
    ok: true,
    error: null,
    fetchedAt: new Date().toISOString(),
    account: {
      emailMasked: maskEmail(email),
      tierName,
    },
    groups: normalized.groups,
    description: normalized.description,
  };
}

function buildOverlayPayload(snap, telemetry, settings) {
  const lang = resolveLang(settings?.language);
  let g5hPct = null;
  let g5hReset = '';
  let gwPct = null;
  let gwReset = '';

  for (const grp of snap?.groups || []) {
    const isGemini = /gemini/i.test(grp.displayName || '');
    for (const b of grp.buckets || []) {
      if (b.disabled || typeof b.remainingPercent !== 'number') continue;
      const id = (b.bucketId || '').toLowerCase();
      const win = (b.window || '').toLowerCase();
      if (id === 'gemini-5h' || (isGemini && win === '5h')) {
        g5hPct = b.remainingPercent;
        g5hReset = formatShortReset(b.resetTime, b.remainingPercent, lang);
      } else if (id === 'gemini-weekly' || (isGemini && win === 'weekly')) {
        gwPct = b.remainingPercent;
        gwReset = formatShortReset(b.resetTime, b.remainingPercent, lang);
      }
    }
  }

  const conv = telemetry?.conversation || {};
  const today = telemetry?.today || {};
  const latest = conv.latest || null;
  const hitRate = latest?.cacheHitRate ?? conv.cacheHitRate ?? null;
  const speed = latest?.estimatedTokPerSec ?? conv.avgTokPerSec ?? null;

  const isEn = lang === 'en';
  const g5hLabel = g5hReset ? `Gemini 5h · ${g5hReset}` : 'Gemini 5h';
  const gwBase = isEn ? 'Gemini Weekly' : 'Gemini 每周';
  const gwLabel = gwReset ? `${gwBase} · ${gwReset}` : gwBase;

  const convTotal = formatTokShort(conv.totalTokens || 0);
  const convOut = formatTokShort(conv.outputTokens || 0);
  const todayTotal = formatTokShort(today.totalTokens || 0);
  const ctxSize = formatTokShort(conv.contextSize || 0);

  const convLine = isEn ? `Session ${convTotal} (Out ${convOut})` : `会话 ${convTotal} (出 ${convOut})`;
  const cachePart =
    typeof hitRate === 'number'
      ? `${isEn ? 'Cache' : '缓存'} ${Math.round(hitRate)}%`
      : isEn
        ? 'Cache --'
        : '缓存 --';
  const speedPart = typeof speed === 'number' ? ` · ~${speed}t/s` : '';
  const todayLine = isEn ? `Today ${todayTotal}` : `今日 ${todayTotal}`;
  const contextLine = isEn ? `Ctx ${ctxSize}` : `上下文 ${ctxSize}`;

  return {
    updatedAt: new Date().toISOString(),
    language: lang,
    warnThreshold: settings.warnThreshold,
    dangerThreshold: settings.dangerThreshold,
    g5hPct,
    g5hLabel,
    gwPct,
    gwLabel,
    convLine,
    cacheSpeedLine: `${cachePart}${speedPart}`,
    todayLine,
    contextLine,
  };
}

function readPublicFile(filename) {
  return readFileSync(join(PUBLIC_DIR, filename), 'utf8');
}

async function main() {
  const { SidecarApp, Response } = await loadSidecarSdk();
  const app = new SidecarApp();
  const store = createStore(process.env);
  const notifier = createNotifier();

  let cachedSnapshot = null;
  let cachedAtMs = 0;
  let inFlight = null;
  let lastConversationId = process.env.ANTIGRAVITY_CONVERSATION_ID || '';

  const overlay = createOverlayManager({
    dataDir: store.dataDir,
    onClosed: () => {
      if (store.getSettings().overlayEnabled) {
        store.updateSettings({ overlayEnabled: false });
      }
    },
  });

  async function fetchCore({ forceRefresh = false } = {}) {
    const now = Date.now();
    if (!forceRefresh && cachedSnapshot && cachedSnapshot.ok && now - cachedAtMs < DEFAULT_CACHE_TTL_MS) {
      return { ...cachedSnapshot, cached: true };
    }
    if (!inFlight || forceRefresh) {
      inFlight = fetchQuotaSnapshot(process.env, { forceRefresh })
        .then((snap) => {
          if (snap.ok) {
            cachedSnapshot = snap;
            cachedAtMs = Date.now();
            store.recordSnapshot(snap);
            notifier.evaluate(snap, store.getSettings());
          }
          return { ...snap, cached: false };
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  async function buildFullState({ forceRefresh = false, conversationId = '' } = {}) {
    if (conversationId) {
      lastConversationId = conversationId;
    }
    const snap = await fetchCore({ forceRefresh });
    const settings = store.getSettings();
    const analytics = store.computeAnalytics(snap);
    const telemetry = collectTokenTelemetry({
      conversationId: lastConversationId,
      env: process.env,
    });

    if (snap.ok) {
      overlay.writeState(buildOverlayPayload(snap, telemetry, settings));
    }

    return {
      ...snap,
      analytics,
      telemetry,
      settings,
      overlayRunning: overlay.isRunning(),
      platform: process.platform,
    };
  }

  // Restore overlay if user had it enabled previously
  if (store.getSettings().overlayEnabled && process.platform === 'win32') {
    buildFullState({ forceRefresh: false })
      .then(() => overlay.start())
      .catch(() => {});
  }

  // Background heartbeat for notifications, history sampling, and floating overlay
  const bgTimer = setInterval(() => {
    const settings = store.getSettings();
    if (overlay.isRunning() || settings.notifyLowQuota || settings.notifyReset) {
      buildFullState({ forceRefresh: false }).catch(() => {});
    }
  }, BG_POLL_INTERVAL_MS);
  if (typeof bgTimer.unref === 'function') bgTimer.unref();

  app.page('/', () => {
    return new Response(readPublicFile('index.html'), {
      contentType: 'text/html; charset=utf-8',
      headers: SECURITY_HEADERS,
    });
  });

  app.page('/styles.css', () => {
    return new Response(readPublicFile('styles.css'), {
      contentType: 'text/css; charset=utf-8',
      headers: SECURITY_HEADERS,
    });
  });

  app.page('/i18n.js', () => {
    return new Response(readPublicFile('i18n.js'), {
      contentType: 'application/javascript; charset=utf-8',
      headers: SECURITY_HEADERS,
    });
  });

  app.page('/app.js', () => {
    return new Response(readPublicFile('app.js'), {
      contentType: 'application/javascript; charset=utf-8',
      headers: SECURITY_HEADERS,
    });
  });

  app.api('/api/quota', async (data) => {
    return buildFullState({
      forceRefresh: false,
      conversationId: typeof data?.conversationId === 'string' ? data.conversationId : '',
    });
  }, 'GET');

  app.api('/api/quota/refresh', async (data) => {
    return buildFullState({
      forceRefresh: true,
      conversationId: typeof data?.conversationId === 'string' ? data.conversationId : '',
    });
  }, 'POST');

  app.api('/api/settings', async (data) => {
    const next = store.updateSettings(data || {});
    if (Object.hasOwn(data || {}, 'overlayEnabled')) {
      if (next.overlayEnabled) {
        await buildFullState({ forceRefresh: false });
        overlay.start();
      } else {
        overlay.stop();
      }
    } else if (overlay.isRunning()) {
      await buildFullState({ forceRefresh: false });
    }
    return {
      ok: true,
      settings: store.getSettings(),
      overlayRunning: overlay.isRunning(),
    };
  }, 'POST');

  app.api('/api/overlay', async (data) => {
    const enabled = Boolean(data?.enabled);
    if (enabled) {
      await buildFullState({ forceRefresh: false });
      const res = overlay.start();
      store.updateSettings({ overlayEnabled: res.running });
      return { ...res, settings: store.getSettings() };
    }
    const res = overlay.stop();
    store.updateSettings({ overlayEnabled: false });
    return { ...res, settings: store.getSettings() };
  }, 'POST');

  await app.run();
}

const isEntrypoint =
  process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();

if (isEntrypoint) {
  main().catch((err) => {
    console.error('[quota-hud] fatal error:', err);
    process.exit(1);
  });
}
