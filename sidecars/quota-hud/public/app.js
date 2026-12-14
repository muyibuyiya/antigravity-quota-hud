(function () {
  const apiFetch = (url, options) => {
    if (window.sidecar && typeof window.sidecar.fetch === 'function') {
      return window.sidecar.fetch(url, options);
    }
    return fetch(url, options);
  };

  const conversationId = (window.sidecar && window.sidecar.conversationId) || '';
  const i18n = window.QUOTA_HUD_I18N;

  const els = {
    hud: document.getElementById('app'),
    statusDot: document.getElementById('statusDot'),
    tierBadge: document.getElementById('tierBadge'),
    overlayBtn: document.getElementById('overlayBtn'),
    settingsBtn: document.getElementById('settingsBtn'),
    refreshBtn: document.getElementById('refreshBtn'),
    accountEmail: document.getElementById('accountEmail'),
    updatedAt: document.getElementById('updatedAt'),
    intervalSelect: document.getElementById('intervalSelect'),
    compactBtn: document.getElementById('compactBtn'),
    tabTitleBtn: document.getElementById('tabTitleBtn'),
    settingsPanel: document.getElementById('settingsPanel'),
    langSelect: document.getElementById('langSelect'),
    warnInput: document.getElementById('warnInput'),
    dangerInput: document.getElementById('dangerInput'),
    notifyLowCheck: document.getElementById('notifyLowCheck'),
    notifyResetCheck: document.getElementById('notifyResetCheck'),
    groupVisibilityList: document.getElementById('groupVisibilityList'),
    showNoteCheck: document.getElementById('showNoteCheck'),
    errorBanner: document.getElementById('errorBanner'),
    errorText: document.getElementById('errorText'),
    retryBtn: document.getElementById('retryBtn'),
    groupsContainer: document.getElementById('groupsContainer'),
    convTurnsBadge: document.getElementById('convTurnsBadge'),
    convTotalVal: document.getElementById('convTotalVal'),
    convSubVal: document.getElementById('convSubVal'),
    cacheRateVal: document.getElementById('cacheRateVal'),
    cacheRateBar: document.getElementById('cacheRateBar'),
    contextVal: document.getElementById('contextVal'),
    speedVal: document.getElementById('speedVal'),
    latestTurnRow: document.getElementById('latestTurnRow'),
    latestTurnText: document.getElementById('latestTurnText'),
    todaySummaryText: document.getElementById('todaySummaryText'),
    hudFooter: document.getElementById('hudFooter'),
    quotaNote: document.getElementById('quotaNote'),
  };

  const state = {
    snapshot: null,
    settings: {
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
    },
    overlayRunning: false,
    loading: false,
    pollTimer: null,
    tickTimer: null,
  };

  function dict() {
    return i18n.getDict(state.settings.language);
  }

  function applyStaticI18n() {
    const d = dict();
    document.documentElement.lang = i18n.resolve(state.settings.language);
    for (const node of document.querySelectorAll('[data-i18n]')) {
      const key = node.getAttribute('data-i18n');
      if (key && typeof d[key] === 'string') {
        node.textContent = d[key];
      }
    }
    for (const node of document.querySelectorAll('[data-i18n-title]')) {
      const key = node.getAttribute('data-i18n-title');
      if (key && typeof d[key] === 'string') {
        node.title = d[key];
      }
    }
  }

  function getLevel(pct, disabled) {
    if (disabled || pct === null || pct === undefined) return 'muted';
    if (pct < state.settings.dangerThreshold) return 'danger';
    if (pct < state.settings.warnThreshold) return 'warn';
    return 'ok';
  }

  function formatTokens(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num <= 0) return '0';
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(1)}k`;
    return String(Math.round(num));
  }

  function formatWindowLabel(win, bucketId) {
    const d = dict();
    const w = String(win || '').toLowerCase();
    const id = String(bucketId || '').toLowerCase();
    if (w === '5h' || id.includes('5h')) return d.window5h;
    if (w === 'weekly' || id.includes('weekly')) return d.windowWeekly;
    if (w === 'daily' || id.includes('daily')) return d.windowDaily;
    return w || d.windowDefault;
  }

  function localizeGroupName(name) {
    const d = dict();
    const raw = String(name || '').trim();
    if (!raw) return d.groupDefault;
    if (/^gemini\s+models$/i.test(raw)) return d.groupGemini;
    if (/^claude\s+and\s+gpt\s+models$/i.test(raw)) return d.group3p;
    return raw;
  }

  function localizeBucketName(name, win, bucketId) {
    const d = dict();
    const w = String(win || '').toLowerCase();
    const id = String(bucketId || '').toLowerCase();
    if (w === 'weekly' || id.includes('weekly') || /weekly\s+limit/i.test(name || '')) return d.bucketWeekly;
    if (w === '5h' || id.includes('5h') || /five\s+hour\s+limit/i.test(name || '')) return d.bucket5h;
    if (w === 'daily' || id.includes('daily') || /daily\s+limit/i.test(name || '')) return d.bucketDaily;
    return name || d.bucketDefault;
  }

  function localizeQuotaNote(note) {
    if (!note) return '';
    if (/within each group, models share a weekly limit/i.test(note)) {
      return dict().quotaNoteDefault;
    }
    return note;
  }

  function formatCountdown(isoTime, remainingPct) {
    const d = dict();
    if (!isoTime) {
      return remainingPct !== null && remainingPct >= 99.9 ? d.fullAvailable : d.waitingReset;
    }
    const targetMs = Date.parse(isoTime);
    if (!Number.isFinite(targetMs)) return '';
    const diffSec = Math.floor((targetMs - Date.now()) / 1000);
    if (diffSec <= 0) return d.refreshingSoon;

    const days = Math.floor(diffSec / 86400);
    const hours = Math.floor((diffSec % 86400) / 3600);
    const mins = Math.floor((diffSec % 3600) / 60);
    const secs = diffSec % 60;

    if (days > 0) return d.resetDaysHours(days, hours);
    if (hours > 0) return d.resetHoursMins(hours, mins);
    if (mins > 0) return d.resetMinsSecs(mins, secs);
    return d.resetSecs(secs);
  }

  function formatDurationShort(ms) {
    const d = dict();
    const mins = Math.max(1, Math.round(ms / 60_000));
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours >= 24) return d.durDaysHours(Math.floor(hours / 24), hours % 24);
    if (hours > 0) return d.durHoursMins(hours, remMins);
    return d.durMins(remMins);
  }

  function formatRelativeAge(isoTime) {
    const d = dict();
    if (!isoTime) return '--';
    const ms = Date.parse(isoTime);
    if (!Number.isFinite(ms)) return '--';
    const sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (sec < 5) return d.justNow;
    if (sec < 60) return d.secAgo(sec);
    return d.minAgo(Math.floor(sec / 60));
  }

  function buildSparklineSvg(points, level) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const svgNS = 'http://www.w3.org/2000/svg';
    const w = 220;
    const h = 22;
    const padY = 2;

    const minPct = Math.min(...points.map((p) => p.pct));
    const maxPct = Math.max(...points.map((p) => p.pct));
    const span = Math.max(5, maxPct - minPct);
    const baseMin = Math.max(0, minPct - span * 0.15);
    const baseMax = Math.min(100, maxPct + span * 0.15);
    const range = Math.max(1, baseMax - baseMin);

    const coords = points.map((p, idx) => {
      const x = (idx / (points.length - 1)) * w;
      const y = h - padY - ((p.pct - baseMin) / range) * (h - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });

    const strokeColor =
      level === 'danger' ? '#ef4444' : level === 'warn' ? '#f59e0b' : level === 'ok' ? '#10b981' : '#94a3b8';

    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('class', 'sparkline-svg');

    const area = document.createElementNS(svgNS, 'polygon');
    area.setAttribute('points', `0,${h} ${coords.join(' ')} ${w},${h}`);
    area.setAttribute('fill', strokeColor);
    area.setAttribute('fill-opacity', '0.12');
    svg.appendChild(area);

    const line = document.createElementNS(svgNS, 'polyline');
    line.setAttribute('points', coords.join(' '));
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', strokeColor);
    line.setAttribute('stroke-width', '1.6');
    line.setAttribute('stroke-linecap', 'round');
    line.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(line);

    return svg;
  }

  function applySettingsToUi() {
    const s = state.settings;
    applyStaticI18n();
    els.langSelect.value = s.language || 'auto';
    els.intervalSelect.value = String(s.pollMs);
    els.hud.classList.toggle('is-compact', s.compact);
    els.compactBtn.classList.toggle('is-active', s.compact);
    els.compactBtn.setAttribute('aria-pressed', String(s.compact));

    els.tabTitleBtn.classList.toggle('is-active', s.syncTabTitle);
    els.tabTitleBtn.setAttribute('aria-pressed', String(s.syncTabTitle));

    els.overlayBtn.classList.toggle('is-active', state.overlayRunning);
    els.overlayBtn.setAttribute('aria-pressed', String(state.overlayRunning));

    els.warnInput.value = String(s.warnThreshold);
    els.dangerInput.value = String(s.dangerThreshold);
    els.notifyLowCheck.checked = s.notifyLowQuota;
    els.notifyResetCheck.checked = s.notifyReset;
    els.showNoteCheck.checked = s.showFooterNote;
  }

  function renderGroupVisibilityChecks(groups) {
    els.groupVisibilityList.textContent = '';
    const hiddenSet = new Set(state.settings.hiddenGroups || []);
    for (const grp of groups || []) {
      const key = grp.displayName || 'Models';
      const label = document.createElement('label');
      label.className = 'check-item';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !hiddenSet.has(key);
      cb.addEventListener('change', () => {
        const next = new Set(state.settings.hiddenGroups || []);
        if (cb.checked) next.delete(key);
        else next.add(key);
        saveSettingsPatch({ hiddenGroups: Array.from(next) });
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode(` ${localizeGroupName(key)}`));
      els.groupVisibilityList.appendChild(label);
    }
  }

  function computeWorstLevel(groups) {
    let worst = 'ok';
    const hiddenSet = new Set(state.settings.hiddenGroups || []);
    for (const grp of groups || []) {
      if (hiddenSet.has(grp.displayName || 'Models')) continue;
      for (const b of grp.buckets || []) {
        const lvl = getLevel(b.remainingPercent, b.disabled);
        if (lvl === 'danger') return 'danger';
        if (lvl === 'warn') worst = 'warn';
      }
    }
    return worst;
  }

  function updateTabTitle() {
    if (!window.sidecar?.ui?.setTabTitle) return;
    if (!state.settings.syncTabTitle || !state.snapshot?.ok) {
      window.sidecar.ui.setTabTitle(null);
      return;
    }

    const groups = state.snapshot.groups || [];
    let gemini5h = null;
    let geminiWeekly = null;
    let fallbackPct = null;

    for (const grp of groups) {
      const isGemini = /gemini/i.test(grp.displayName || '');
      for (const b of grp.buckets || []) {
        if (b.disabled || typeof b.remainingPercent !== 'number') continue;
        if (fallbackPct === null) fallbackPct = b.remainingPercent;
        const id = (b.bucketId || '').toLowerCase();
        const win = (b.window || '').toLowerCase();
        if (id === 'gemini-5h' || (isGemini && win === '5h')) gemini5h = b.remainingPercent;
        else if (id === 'gemini-weekly' || (isGemini && win === 'weekly')) geminiWeekly = b.remainingPercent;
      }
    }

    if (gemini5h !== null && geminiWeekly !== null) {
      window.sidecar.ui.setTabTitle(`Quota ${Math.round(gemini5h)}%·${Math.round(geminiWeekly)}%`);
    } else if (gemini5h !== null) {
      window.sidecar.ui.setTabTitle(`Quota ${Math.round(gemini5h)}%`);
    } else if (fallbackPct !== null) {
      window.sidecar.ui.setTabTitle(`Quota ${Math.round(fallbackPct)}%`);
    } else {
      window.sidecar.ui.setTabTitle(null);
    }
  }

  function renderTelemetry(telemetry) {
    const d = dict();
    const conv = telemetry?.conversation || {};
    const today = telemetry?.today || {};
    const latest = conv.latest || null;

    els.convTurnsBadge.textContent = `${conv.turns || 0} ${d.turnsSuffix}`;
    els.convTotalVal.textContent = conv.turns ? formatTokens(conv.totalTokens) : '--';
    els.convSubVal.textContent = conv.turns ? `${d.outPrefix} ${formatTokens(conv.outputTokens)}` : d.waitingConv;

    const hitRate = conv.cacheHitRate;
    els.cacheRateVal.textContent = typeof hitRate === 'number' ? `${hitRate.toFixed(1)}%` : '--';
    els.cacheRateBar.style.width = typeof hitRate === 'number' ? `${Math.min(100, Math.max(0, hitRate))}%` : '0%';

    els.contextVal.textContent = conv.contextSize ? formatTokens(conv.contextSize) : '--';
    const speedVal = latest?.estimatedTokPerSec ?? conv.avgTokPerSec ?? null;
    els.speedVal.textContent =
      typeof speedVal === 'number'
        ? `~${speedVal} tok/s`
        : `${d.speedPrefix} --`;

    if (latest) {
      const parts = [];
      if (latest.model) parts.push(latest.model);
      parts.push(`${d.outShort} ${formatTokens(latest.outputTokens)}`);
      if (typeof latest.cacheHitRate === 'number') parts.push(`${d.cacheShort} ${latest.cacheHitRate.toFixed(0)}%`);
      if (typeof latest.estimatedTokPerSec === 'number') parts.push(`~${latest.estimatedTokPerSec} t/s`);
      els.latestTurnText.textContent = parts.join(' · ');
      els.latestTurnRow.classList.remove('hidden');
    } else {
      els.latestTurnRow.classList.add('hidden');
    }

    if (today.turns > 0) {
      const hitStr = typeof today.cacheHitRate === 'number' ? ` · ${d.cacheShort} ${today.cacheHitRate.toFixed(0)}%` : '';
      els.todaySummaryText.textContent =
        `${formatTokens(today.totalTokens)} (${d.outShort} ${formatTokens(today.outputTokens)})${hitStr} · ${today.activeConversations} ${d.sessionsSuffix}`;
    } else {
      els.todaySummaryText.textContent = d.noTodayData;
    }
  }

  function renderSnapshot(snap) {
    state.snapshot = snap;
    if (snap?.settings) {
      state.settings = { ...state.settings, ...snap.settings };
    }
    if (typeof snap?.overlayRunning === 'boolean') {
      state.overlayRunning = snap.overlayRunning;
    }
    if (snap?.platform && snap.platform !== 'win32') {
      els.overlayBtn.classList.add('hidden');
    }

    applySettingsToUi();
    const d = dict();

    const email = snap?.account?.emailMasked || '';
    const tier = snap?.account?.tierName || '';
    els.accountEmail.textContent = email || d.noAccount;
    if (tier) {
      els.tierBadge.textContent = tier;
      els.tierBadge.classList.remove('hidden');
    } else {
      els.tierBadge.classList.add('hidden');
    }
    els.updatedAt.textContent = formatRelativeAge(snap?.fetchedAt);

    renderTelemetry(snap?.telemetry);

    if (!snap || !snap.ok) {
      els.statusDot.className = 'status-dot is-danger';
      els.errorText.textContent = `${d.errorPrefix} (${snap?.error || d.unknownError})`;
      els.errorBanner.classList.remove('hidden');
      updateTabTitle();
      return;
    }

    els.errorBanner.classList.add('hidden');
    const allGroups = Array.isArray(snap.groups) ? snap.groups : [];
    renderGroupVisibilityChecks(allGroups);

    const hiddenSet = new Set(state.settings.hiddenGroups || []);
    const visibleGroups = allGroups.filter((g) => !hiddenSet.has(g.displayName || 'Models'));
    els.statusDot.className = `status-dot is-${computeWorstLevel(allGroups)}`;

    els.groupsContainer.textContent = '';
    const analytics = snap.analytics || {};

    if (visibleGroups.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'group-card';
      empty.textContent = allGroups.length > 0 ? d.allGroupsHidden : d.noQuotaData;
      els.groupsContainer.appendChild(empty);
    } else {
      for (const grp of visibleGroups) {
        const card = document.createElement('section');
        card.className = 'group-card';

        const header = document.createElement('div');
        header.className = 'group-header';
        const title = document.createElement('h2');
        title.className = 'group-name';
        title.textContent = localizeGroupName(grp.displayName);
        header.appendChild(title);
        card.appendChild(header);

        const bucketsEl = document.createElement('div');
        bucketsEl.className = 'buckets';

        for (const bucket of grp.buckets || []) {
          const pct = bucket.remainingPercent;
          const level = getLevel(pct, bucket.disabled);
          const stat = analytics[bucket.bucketId] || {};

          const row = document.createElement('div');
          row.className = 'bucket';

          const top = document.createElement('div');
          top.className = 'bucket-top';

          const labelWrap = document.createElement('div');
          labelWrap.className = 'bucket-label-wrap';
          const tag = document.createElement('span');
          tag.className = 'window-tag';
          tag.textContent = formatWindowLabel(bucket.window, bucket.bucketId);
          labelWrap.appendChild(tag);

          const nameEl = document.createElement('span');
          nameEl.className = 'bucket-name';
          nameEl.textContent = localizeBucketName(bucket.displayName, bucket.window, bucket.bucketId);
          labelWrap.appendChild(nameEl);

          const right = document.createElement('div');
          right.className = 'bucket-right';

          if (typeof stat.delta === 'number' && Math.abs(stat.delta) >= 0.1) {
            const deltaEl = document.createElement('span');
            deltaEl.className = `delta-pill ${stat.delta < 0 ? 'is-down' : 'is-up'}`;
            deltaEl.textContent = `${stat.delta > 0 ? '+' : ''}${stat.delta.toFixed(1)}%`;
            deltaEl.title = d.deltaTitle;
            right.appendChild(deltaEl);
          }

          const pctEl = document.createElement('span');
          pctEl.className = `bucket-pct level-${level}`;
          pctEl.textContent = bucket.disabled ? d.disabledText : pct === null ? '--' : `${pct.toFixed(1)}%`;
          right.appendChild(pctEl);

          top.appendChild(labelWrap);
          top.appendChild(right);
          row.appendChild(top);

          const track = document.createElement('div');
          track.className = 'progress-track';
          const fill = document.createElement('div');
          fill.className = `progress-fill level-${level}`;
          fill.style.width = `${bucket.disabled || pct === null ? 0 : Math.min(100, Math.max(0, pct))}%`;
          track.appendChild(fill);
          row.appendChild(track);

          const sparkSvg = buildSparklineSvg(stat.sparkline, level);
          if (sparkSvg) {
            const sparkWrap = document.createElement('div');
            sparkWrap.className = 'sparkline-wrap';
            sparkWrap.title = d.sparklineTitle;
            sparkWrap.appendChild(sparkSvg);
            row.appendChild(sparkWrap);
          }

          const sub = document.createElement('div');
          sub.className = 'bucket-sub';

          const countdownEl = document.createElement('span');
          countdownEl.dataset.resetTime = bucket.resetTime || '';
          countdownEl.dataset.remainingPct = pct === null ? '' : String(pct);
          countdownEl.textContent = formatCountdown(bucket.resetTime, pct);
          sub.appendChild(countdownEl);

          const rateParts = [];
          if (typeof stat.burnRatePerHour === 'number') {
            rateParts.push(d.burnRate(stat.burnRatePerHour));
          }
          if (typeof stat.etaMs === 'number' && stat.etaBeforeReset) {
            rateParts.push(d.etaWarn(formatDurationShort(stat.etaMs)));
          } else if (typeof stat.sessionDelta === 'number' && stat.sessionDelta <= -0.1) {
            rateParts.push(d.sessionDelta(stat.sessionDelta.toFixed(1)));
          }
          if (rateParts.length > 0) {
            const rateEl = document.createElement('span');
            if (stat.etaBeforeReset) rateEl.className = 'eta-warn';
            rateEl.textContent = rateParts.join(' · ');
            sub.appendChild(rateEl);
          }

          row.appendChild(sub);
          bucketsEl.appendChild(row);
        }

        card.appendChild(bucketsEl);
        els.groupsContainer.appendChild(card);
      }
    }

    if (snap.description && state.settings.showFooterNote) {
      els.quotaNote.textContent = localizeQuotaNote(snap.description);
      els.hudFooter.classList.remove('hidden');
    } else {
      els.hudFooter.classList.add('hidden');
    }

    updateTabTitle();
  }

  function tickDynamicTexts() {
    if (state.snapshot?.fetchedAt) {
      els.updatedAt.textContent = formatRelativeAge(state.snapshot.fetchedAt);
    }
    const countdownNodes = els.groupsContainer.querySelectorAll('[data-reset-time]');
    for (const node of countdownNodes) {
      const resetTime = node.dataset.resetTime || '';
      const pctRaw = node.dataset.remainingPct;
      const pct = pctRaw === '' ? null : Number(pctRaw);
      node.textContent = formatCountdown(resetTime, Number.isFinite(pct) ? pct : null);
    }
  }

  async function saveSettingsPatch(patch) {
    state.settings = { ...state.settings, ...patch };
    applySettingsToUi();
    resetPollTimer();
    if (state.snapshot) renderSnapshot(state.snapshot);

    try {
      const res = await apiFetch('/api/settings', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.settings) state.settings = { ...state.settings, ...data.settings };
        if (typeof data.overlayRunning === 'boolean') state.overlayRunning = data.overlayRunning;
        applySettingsToUi();
      }
    } catch {
      // Keep optimistic state
    }
  }

  async function toggleOverlay() {
    const nextEnabled = !state.overlayRunning;
    els.overlayBtn.disabled = true;
    try {
      const res = await apiFetch('/api/overlay', {
        method: 'POST',
        body: JSON.stringify({ enabled: nextEnabled }),
      });
      if (res.ok) {
        const data = await res.json();
        state.overlayRunning = Boolean(data.running);
        if (data.settings) state.settings = { ...state.settings, ...data.settings };
        applySettingsToUi();
      }
    } finally {
      els.overlayBtn.disabled = false;
    }
  }

  async function loadQuota({ force = false } = {}) {
    if (state.loading) return;
    state.loading = true;
    els.refreshBtn.disabled = true;
    els.refreshBtn.classList.add('is-spinning');
    if (!state.snapshot) els.statusDot.className = 'status-dot is-loading';

    try {
      const url = force
        ? '/api/quota/refresh'
        : `/api/quota${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`;
      const res = await apiFetch(url, {
        method: force ? 'POST' : 'GET',
        ...(force ? { body: JSON.stringify({ conversationId }) } : {}),
      });
      if (!res.ok) throw new Error(`HTTP_${res.status}`);
      const data = await res.json();
      renderSnapshot(data);
    } catch (err) {
      renderSnapshot({
        ok: false,
        error: err?.message || 'FETCH_ERROR',
        fetchedAt: new Date().toISOString(),
        account: state.snapshot?.account || { emailMasked: '', tierName: '' },
        groups: state.snapshot?.groups || [],
        telemetry: state.snapshot?.telemetry || null,
      });
    } finally {
      state.loading = false;
      els.refreshBtn.disabled = false;
      els.refreshBtn.classList.remove('is-spinning');
    }
  }

  function resetPollTimer() {
    if (state.pollTimer) {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
    if (state.settings.pollMs > 0) {
      state.pollTimer = setInterval(() => {
        if (!document.hidden) loadQuota({ force: false });
      }, state.settings.pollMs);
    }
  }

  els.refreshBtn.addEventListener('click', () => loadQuota({ force: true }));
  els.retryBtn.addEventListener('click', () => loadQuota({ force: true }));
  els.overlayBtn.addEventListener('click', toggleOverlay);

  els.settingsBtn.addEventListener('click', () => {
    const isHidden = els.settingsPanel.classList.toggle('hidden');
    els.settingsBtn.classList.toggle('is-active', !isHidden);
    els.settingsBtn.setAttribute('aria-expanded', String(!isHidden));
  });

  els.langSelect.addEventListener('change', (e) => {
    saveSettingsPatch({ language: e.target.value || 'auto' });
  });

  els.intervalSelect.addEventListener('change', (e) => {
    const val = Number(e.target.value);
    saveSettingsPatch({ pollMs: Number.isFinite(val) ? val : 30000 });
  });

  els.compactBtn.addEventListener('click', () => {
    saveSettingsPatch({ compact: !state.settings.compact });
  });

  els.tabTitleBtn.addEventListener('click', () => {
    saveSettingsPatch({ syncTabTitle: !state.settings.syncTabTitle });
  });

  els.warnInput.addEventListener('change', () => {
    saveSettingsPatch({ warnThreshold: Number(els.warnInput.value) || 50 });
  });

  els.dangerInput.addEventListener('change', () => {
    saveSettingsPatch({ dangerThreshold: Number(els.dangerInput.value) || 20 });
  });

  els.notifyLowCheck.addEventListener('change', () => {
    saveSettingsPatch({ notifyLowQuota: els.notifyLowCheck.checked });
  });

  els.notifyResetCheck.addEventListener('change', () => {
    saveSettingsPatch({ notifyReset: els.notifyResetCheck.checked });
  });

  els.showNoteCheck.addEventListener('change', () => {
    saveSettingsPatch({ showFooterNote: els.showNoteCheck.checked });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadQuota({ force: false });
  });

  applyStaticI18n();
  state.tickTimer = setInterval(tickDynamicTexts, 1000);
  resetPollTimer();
  loadQuota({ force: false });
})();
