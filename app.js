(() => {
  'use strict';

  const DATA = window.GCSC_SCHEDULE;
  if (!DATA) {
    document.getElementById('scheduleList').textContent = 'Schedule data failed to load.';
    return;
  }

  const CONFIG = window.GCSC_CONFIG || {};
  const ENDPOINT = String(CONFIG.endpointUrl || '').trim();

  const STORAGE_KEYS = {
    saved: 'gcsc2026_myday_ids_v1',
    notes: 'gcsc2026_notes_v1',
    votes: 'gcsc2026_votes_v1',
    voteQueue: 'gcsc2026_vote_queue_v2',
    clientToken: 'gcsc2026_client_token_v1',
    planDirty: 'gcsc2026_plan_dirty_v1',
    planSyncedIds: 'gcsc2026_plan_synced_ids_v1',
    planCountsCache: 'gcsc2026_plan_counts_v1',
    theme: 'gcsc2026_theme_v1',
    showBreaks: 'gcsc2026_show_breaks_v1',
    day: 'gcsc2026_active_day_v1',
  };

  const sessionById = new Map(DATA.sessions.map((s) => [s.id, s]));

  // -------------------- State --------------------
  const cachedCounts = loadJson(STORAGE_KEYS.planCountsCache, null);
  const state = {
    day: loadInitialDay(),
    view: loadInitialView(),
    roomFilter: 'all',
    query: '',
    savedIds: loadSavedSet(),
    notes: loadJson(STORAGE_KEYS.notes, {}),
    votes: loadJson(STORAGE_KEYS.votes, {}),
    voteQueue: loadJson(STORAGE_KEYS.voteQueue, {}),
    planDirty: Boolean(loadJson(STORAGE_KEYS.planDirty, false)),
    lastSyncedIds: new Set(
      Array.isArray(loadJson(STORAGE_KEYS.planSyncedIds, []))
        ? loadJson(STORAGE_KEYS.planSyncedIds, []).filter((id) => sessionById.has(id))
        : []
    ),
    countsLoaded: Boolean(cachedCounts && cachedCounts.counts && typeof cachedCounts.counts === 'object'),
    planCounts: (cachedCounts && cachedCounts.counts && typeof cachedCounts.counts === 'object') ? cachedCounts.counts : {},
    planCaps: (cachedCounts && cachedCounts.caps && typeof cachedCounts.caps === 'object') ? cachedCounts.caps : {},
    uniquePlanners: (cachedCounts && typeof cachedCounts.uniquePlanners === 'number') ? cachedCounts.uniquePlanners : 0,
    countsUpdatedAt: (cachedCounts && cachedCounts.updatedAt) ? String(cachedCounts.updatedAt) : '',
    showBreaks: loadJson(STORAGE_KEYS.showBreaks, true),
    openSessionId: null,
    deferredInstallPrompt: null,
    pendingSharedIds: null,
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function loadSavedSet() {
    const arr = loadJson(STORAGE_KEYS.saved, []);
    return new Set(Array.isArray(arr) ? arr.filter((id) => sessionById.has(id)) : []);
  }

  function getSavedSessionIds() {
    const ids = [];
    for (const id of state.savedIds) {
      const s = sessionById.get(id);
      if (s && !s.isBreak) ids.push(id);
    }
    ids.sort();
    return ids;
  }

  function persistPlanSyncState() {
    try {
      localStorage.setItem(STORAGE_KEYS.planDirty, JSON.stringify(Boolean(state.planDirty)));
      localStorage.setItem(STORAGE_KEYS.planSyncedIds, JSON.stringify([...state.lastSyncedIds]));
    } catch {}
  }

  function persistCountsCache() {
    try {
      localStorage.setItem(STORAGE_KEYS.planCountsCache, JSON.stringify({
        counts: state.planCounts,
        caps: state.planCaps,
        uniquePlanners: state.uniquePlanners,
        updatedAt: state.countsUpdatedAt,
      }));
    } catch {}
  }

  let planSyncTimer = null;
  let planSyncSeq = 0;
  let flushingPlan = false;
  let lastCountsFetchMs = 0;

  function persistSaved() {
    try {
      localStorage.setItem(STORAGE_KEYS.saved, JSON.stringify([...state.savedIds]));
    } catch {
      // Ignore quota errors in restricted private browsing modes.
    }
    state.planDirty = true;
    planSyncSeq += 1;
    persistPlanSyncState();
    schedulePlanSync();
  }

  function persistNotes() {
    try {
      localStorage.setItem(STORAGE_KEYS.notes, JSON.stringify(state.notes));
    } catch {}
  }

  function persistVotes() {
    try {
      localStorage.setItem(STORAGE_KEYS.votes, JSON.stringify(state.votes));
      localStorage.setItem(STORAGE_KEYS.voteQueue, JSON.stringify(state.voteQueue));
    } catch {}
  }

  function getClientToken() {
    try {
      let tok = localStorage.getItem(STORAGE_KEYS.clientToken);
      if (tok && /^[a-z0-9-]{8,64}$/i.test(tok)) return tok;
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        tok = window.crypto.randomUUID();
      } else {
        tok = 'c-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      }
      localStorage.setItem(STORAGE_KEYS.clientToken, tok);
      return tok;
    } catch {
      return 'c-anon-' + Date.now().toString(36);
    }
  }

  function thumbSvg(dir, size = 14) {
    if (dir === 'up') {
      return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path fill="currentColor" d="M2 21h4V9H2v12Zm20-11a2 2 0 0 0-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L13.17 1 6.59 7.59C6.22 7.95 6 8.45 6 9v10a2 2 0 0 0 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2Z"/></svg>`;
    }
    return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true"><path fill="currentColor" d="M22 3h-4v12h4V3ZM2 14a2 2 0 0 0 2 2h6.31l-.95 4.57-.03.32c0 .41.17.79.44 1.06L10.83 23l6.58-6.59c.37-.36.59-.86.59-1.41V5a2 2 0 0 0-2-2H7c-.83 0-1.54.5-1.84 1.22L2.14 11.27c-.09.23-.14.47-.14.73v2Z"/></svg>`;
  }

  function applyCountsSnapshot(data) {
    if (!data || !data.counts || typeof data.counts !== 'object') return false;
    const prev = JSON.stringify({ c: state.planCounts, k: state.planCaps, l: state.countsLoaded });
    state.planCounts = data.counts;
    if (data.caps && typeof data.caps === 'object') {
      state.planCaps = data.caps;
    }
    if (typeof data.uniquePlanners === 'number') {
      state.uniquePlanners = data.uniquePlanners;
    }
    if (data.updatedAt) {
      state.countsUpdatedAt = String(data.updatedAt);
    }
    state.countsLoaded = true;
    persistCountsCache();
    const next = JSON.stringify({ c: state.planCounts, k: state.planCaps, l: state.countsLoaded });
    return prev !== next;
  }

  function getSessionCapacity(session) {
    if (!session || session.isBreak) return null;
    if (state.countsLoaded) {
      const serverCap = Number(state.planCaps[session.id]);
      return Number.isFinite(serverCap) && serverCap > 0 ? Math.round(serverCap) : null;
    }
    const room = DATA.rooms[session.room];
    return room && typeof room.capacity === 'number' && room.capacity > 0 ? room.capacity : null;
  }

  function getEffectivePlanCount(sessionId) {
    if (!state.countsLoaded) return null;
    const base = Number(state.planCounts[sessionId] || 0);
    const isNow = state.savedIds.has(sessionId) ? 1 : 0;
    const wasSynced = state.lastSyncedIds.has(sessionId) ? 1 : 0;
    return Math.max(0, base + (isNow - wasSynced));
  }

  function renderCapacityPill(session) {
    if (!session || session.isBreak) return '';
    const count = getEffectivePlanCount(session.id);
    if (count === null || count <= 0) return '';
    const cap = getSessionCapacity(session);
    const tip = 'Soft estimate from anonymous My Day saves. Seating is first-come, first-served.';
    if (cap) {
      if (count >= cap) {
        return `<span class="pill pill-cap pill-cap-full" title="${tip}">${count}/${cap} &middot; At capacity</span>`;
      }
      if (count / cap >= 0.8) {
        return `<span class="pill pill-cap pill-cap-warn" title="${tip}">${count}/${cap} &middot; Filling fast</span>`;
      }
      return `<span class="pill pill-cap" title="${tip}">${count}/${cap} planned</span>`;
    }
    return `<span class="pill pill-cap" title="${tip}">${count} planned</span>`;
  }

  function renderDetailCapacityHtml(session) {
    if (!session || session.isBreak) return '';
    const count = getEffectivePlanCount(session.id);
    const cap = getSessionCapacity(session);
    if (count === null) {
      return '<div class="detail-cap-line"><span class="detail-cap-note">Adding to My Day shares an anonymous headcount to help plan room sizes (no login or personal data). Seating is first-come, first-served.</span></div>';
    }
    let badgeHtml = '';
    if (cap) {
      if (count >= cap) {
        badgeHtml = `<span class="pill pill-cap pill-cap-full">${count}/${cap} &middot; At capacity</span>`;
      } else if (count / cap >= 0.8) {
        badgeHtml = `<span class="pill pill-cap pill-cap-warn">${count}/${cap} &middot; Filling fast</span>`;
      } else {
        badgeHtml = `<span class="pill pill-cap">${count}/${cap} seats planned</span>`;
      }
    } else {
      badgeHtml = `<span class="pill pill-cap">${count} ${count === 1 ? 'person' : 'people'} planned</span>`;
    }
    return `<div class="detail-cap-line">${badgeHtml}<span class="detail-cap-note">Anonymous My Day estimate &middot; seating is first-come, first-served.</span></div>`;
  }

  function schedulePlanSync(delayMs = 1500) {
    if (planSyncTimer) {
      clearTimeout(planSyncTimer);
      planSyncTimer = null;
    }
    if (!ENDPOINT || !navigator.onLine || !state.planDirty) return;
    planSyncTimer = setTimeout(() => {
      planSyncTimer = null;
      flushPlanSync();
    }, delayMs);
  }

  async function flushPlanSync({ keepalive = false } = {}) {
    if (planSyncTimer) {
      clearTimeout(planSyncTimer);
      planSyncTimer = null;
    }
    if (!ENDPOINT || !navigator.onLine || !state.planDirty) return;
    if (flushingPlan && !keepalive) return;

    const seq = planSyncSeq;
    const sessionIds = getSavedSessionIds();
    const payload = {
      type: 'plan',
      clientToken: getClientToken(),
      sessionIds,
    };

    flushingPlan = true;
    try {
      // text/plain avoids CORS preflight OPTIONS; Apps Script redirects return Access-Control-Allow-Origin: *.
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        mode: 'cors',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        keepalive: true,
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || data.ok !== true) return;

      state.lastSyncedIds = new Set(sessionIds);
      if (planSyncSeq === seq) {
        state.planDirty = false;
      }
      persistPlanSyncState();
      lastCountsFetchMs = Date.now();
      applyCountsSnapshot(data);
      renderAll();
      if (state.openSessionId) {
        updateDetailCapacityUi(state.openSessionId);
      }
    } catch {
      // Keep planDirty = true in localStorage and retry on next edit / reconnect / load.
    } finally {
      flushingPlan = false;
      if (state.planDirty && planSyncSeq !== seq && !keepalive && navigator.onLine) {
        schedulePlanSync(800);
      }
    }
  }

  async function fetchLiveCounts({ force = false } = {}) {
    if (!ENDPOINT || !navigator.onLine) return;
    const now = Date.now();
    if (!force && now - lastCountsFetchMs < 30000) return;
    lastCountsFetchMs = now;
    try {
      const res = await fetch(ENDPOINT, {
        method: 'GET',
        mode: 'cors',
        redirect: 'follow',
        cache: 'no-store',
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || data.ok !== true || !data.counts || typeof data.counts !== 'object') return;
      const changed = applyCountsSnapshot(data);
      if (changed) {
        renderAll();
        if (state.openSessionId) {
          updateDetailCapacityUi(state.openSessionId);
        }
      }
    } catch {
      // Keep last cached counts silently when offline or unreachable.
    }
  }

  function updateDetailCapacityUi(sessionId) {
    if (!els.detailRoomBox) return;
    const s = sessionById.get(sessionId);
    if (!s) return;
    const room = DATA.rooms[s.room] || DATA.rooms.campus;
    els.detailRoomBox.innerHTML = `<strong>${escapeHtml(room.name)}</strong> &mdash; ${escapeHtml(room.detail)}<br><span style="color:var(--text-muted);font-size:12.5px;">${escapeHtml(room.wayfinding)}</span>${renderDetailCapacityHtml(s)}`;
  }

  let flushingVotes = false;
  async function flushVoteQueue() {
    if (!ENDPOINT || !navigator.onLine || flushingVotes) return;
    const keys = Object.keys(state.voteQueue);
    if (keys.length === 0) return;
    flushingVotes = true;
    try {
      for (const sid of keys) {
        const item = state.voteQueue[sid];
        if (!item) continue;
        // text/plain avoids CORS preflight OPTIONS; verify JSON {ok:true} before removing from queue.
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          mode: 'cors',
          redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({
            type: 'vote',
            clientToken: item.clientToken,
            sessionId: item.sessionId,
            vote: item.vote,
          }),
          keepalive: true,
        });
        if (!res.ok) break;
        const data = await res.json();
        if (!data || data.ok !== true) break;
        // Only clear if the user hasn't overwritten this session's queued vote mid-flight.
        if (state.voteQueue[sid] && state.voteQueue[sid].ts === item.ts) {
          delete state.voteQueue[sid];
          persistVotes();
        }
      }
      if (state.openSessionId) updateDetailVoteUi(state.openSessionId);
    } catch {
      // Remain queued in localStorage and retry when back online.
    } finally {
      flushingVotes = false;
    }
  }

  function updateDetailVoteUi(sessionId) {
    if (!els.detailVoteUp || !els.detailVoteDown || !els.detailVoteStatus) return;
    const cur = state.votes[sessionId] || '';
    els.detailVoteUp.classList.toggle('is-up', cur === 'up');
    els.detailVoteUp.setAttribute('aria-pressed', String(cur === 'up'));
    els.detailVoteDown.classList.toggle('is-down', cur === 'down');
    els.detailVoteDown.setAttribute('aria-pressed', String(cur === 'down'));

    const queued = Boolean(state.voteQueue[sessionId]);
    if (!cur && !queued) {
      els.detailVoteStatus.textContent = '';
    } else if (!ENDPOINT) {
      els.detailVoteStatus.textContent = cur ? 'Saved on this device' : '';
    } else if (queued && !navigator.onLine) {
      els.detailVoteStatus.textContent = 'Saved · syncs when online';
    } else if (queued) {
      els.detailVoteStatus.textContent = 'Syncing…';
    } else {
      els.detailVoteStatus.textContent = 'Vote recorded';
    }
  }

  function castVote(sessionId, direction) {
    const s = sessionById.get(sessionId);
    if (!s || s.isBreak) return;
    const prev = state.votes[sessionId] || '';
    const next = prev === direction ? 'clear' : direction;
    if (next === 'clear') delete state.votes[sessionId];
    else state.votes[sessionId] = next;

    state.voteQueue[sessionId] = {
      type: 'vote',
      sessionId: s.id,
      clientToken: getClientToken(),
      vote: next,
      ts: Date.now(),
    };
    persistVotes();
    if (navigator.vibrate) {
      try { navigator.vibrate(10); } catch {}
    }
    renderAll();
    if (state.openSessionId === sessionId) {
      updateDetailVoteUi(sessionId);
    }
    if (ENDPOINT && navigator.onLine) {
      flushVoteQueue();
    } else if (next !== 'clear') {
      showToast(!ENDPOINT ? 'Feedback saved on this device' : 'Saved · will sync when online');
    }
  }

  function loadInitialDay() {
    const params = new URLSearchParams(window.location.search);
    const qDay = Number(params.get('day'));
    if (qDay === 1 || qDay === 2) return qDay;
    // During the actual summit, default to the live day in Pacific Time.
    const ptDate = getPacificNow().dateStr;
    if (ptDate === '2026-12-07') return 1;
    if (ptDate === '2026-12-08') return 2;
    const stored = Number(loadJson(STORAGE_KEYS.day, 1));
    return stored === 2 ? 2 : 1;
  }

  function loadInitialView() {
    const params = new URLSearchParams(window.location.search);
    const v = params.get('view');
    if (v === 'myday' || v === 'venue' || v === 'schedule') return v;
    return 'schedule';
  }

  function getPacificNow() {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);
    const get = (t) => parts.find((p) => p.type === t)?.value || '00';
    const hour = Number(get('hour')) % 24;
    const minute = Number(get('minute'));
    return {
      dateStr: `${get('year')}-${get('month')}-${get('day')}`,
      mins: hour * 60 + minute,
    };
  }

  function getLiveStatus(session) {
    const pt = getPacificNow();
    if (pt.dateStr !== session.date) return null;
    if (pt.mins >= session.startMin && pt.mins < session.endMin) return 'live';
    if (pt.mins < session.startMin && session.startMin - pt.mins <= 30) return 'next';
    return null;
  }

  function getConflictsFor(session) {
    if (session.isBreak) return [];
    const conflicts = [];
    for (const id of state.savedIds) {
      if (id === session.id) continue;
      const other = sessionById.get(id);
      if (!other || other.day !== session.day || other.isBreak) continue;
      if (session.startMin < other.endMin && other.startMin < session.endMin) {
        conflicts.push(other);
      }
    }
    return conflicts;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDuration(mins) {
    if (mins >= 60) {
      const h = Math.floor(mins / 60);
      const m = mins % 60;
      return m ? `${h}h ${m}m` : `${h}h`;
    }
    return `${mins} min`;
  }

  function renderSpeakersInline(speakers) {
    if (!speakers || speakers.length === 0) return '';
    const solo = speakers.length === 1;
    return speakers.map((sp, i) => {
      let sep = '';
      if (i > 0) {
        if (speakers.length === 2) sep = ' and ';
        else if (i === speakers.length - 1) sep = ', and ';
        else sep = ', ';
      }
      const cls = sp.isModerator ? 'spk-mod' : (solo ? 'spk-solo' : '');
      const orgHtml = sp.org
        ? ` <span class="spk-org">${sp.isTba ? '<em>' : ''}(${escapeHtml(sp.org)})${sp.isTba ? '</em>' : ''}</span>`
        : '';
      const modPill = sp.isModerator ? `<span class="mod-tag">Mod</span>` : '';
      return `${sep}<span class="${cls}">${escapeHtml(sp.name)}${orgHtml}</span>${modPill}`;
    }).join('');
  }

  function starSvg(filled) {
    if (filled) {
      return '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="currentColor" d="M12 2.75l2.84 5.75 6.35.92-4.6 4.48 1.09 6.32L12 17.23l-5.68 2.99 1.09-6.32-4.6-4.48 6.35-.92L12 2.75Z"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" d="M12 3.25l2.68 5.42 5.98.87-4.33 4.22 1.02 5.96L12 16.9l-5.35 2.82 1.02-5.96-4.33-4.22 5.98-.87L12 3.25Z"/></svg>';
  }

  // -------------------- DOM refs --------------------
  const els = {
    daySwitcher: document.getElementById('daySwitcher'),
    dayBtn1: document.getElementById('dayBtn1'),
    dayBtn2: document.getElementById('dayBtn2'),
    daySaved1: document.getElementById('daySaved1'),
    daySaved2: document.getElementById('daySaved2'),
    dnavMyCount: document.getElementById('dnavMyCount'),
    bnavMyBadge: document.getElementById('bnavMyBadge'),
    offlineStatus: document.getElementById('offlineStatus'),
    offlineStatusText: document.getElementById('offlineStatusText'),
    installBtn: document.getElementById('installBtn'),
    venueInstallRow: document.getElementById('venueInstallRow'),
    venueInstallBtn: document.getElementById('venueInstallBtn'),
    themeBtn: document.getElementById('themeBtn'),
    themeIconSun: document.getElementById('themeIconSun'),
    themeIconMoon: document.getElementById('themeIconMoon'),

    viewSchedule: document.getElementById('viewSchedule'),
    viewMyDay: document.getElementById('viewMyDay'),
    viewVenue: document.getElementById('viewVenue'),

    searchInput: document.getElementById('searchInput'),
    searchClear: document.getElementById('searchClear'),
    roomChips: document.getElementById('roomChips'),
    scheduleList: document.getElementById('scheduleList'),

    myDayHeading: document.getElementById('myDayHeading'),
    myDaySub: document.getElementById('myDaySub'),
    myDayList: document.getElementById('myDayList'),
    conflictBanner: document.getElementById('conflictBanner'),
    showBreaksToggle: document.getElementById('showBreaksToggle'),
    addPlenaryBtn: document.getElementById('addPlenaryBtn'),
    exportIcsBtn: document.getElementById('exportIcsBtn'),
    shareMyDayBtn: document.getElementById('shareMyDayBtn'),
    clearDayBtn: document.getElementById('clearDayBtn'),

    venueRoomCards: document.getElementById('venueRoomCards'),
    cacheMeta: document.getElementById('cacheMeta'),
    exportAllMyBtn: document.getElementById('exportAllMyBtn'),
    resetAllBtn: document.getElementById('resetAllBtn'),

    sharedBanner: document.getElementById('sharedBanner'),
    sharedBannerText: document.getElementById('sharedBannerText'),
    sharedMergeBtn: document.getElementById('sharedMergeBtn'),
    sharedReplaceBtn: document.getElementById('sharedReplaceBtn'),
    sharedDismissBtn: document.getElementById('sharedDismissBtn'),

    detailBackdrop: document.getElementById('detailBackdrop'),
    detailClose: document.getElementById('detailClose'),
    detailBadges: document.getElementById('detailBadges'),
    detailTitle: document.getElementById('detailTitle'),
    detailMeta: document.getElementById('detailMeta'),
    detailConflict: document.getElementById('detailConflict'),
    detailDesc: document.getElementById('detailDesc'),
    detailSpeakersWrap: document.getElementById('detailSpeakersWrap'),
    detailSpeakers: document.getElementById('detailSpeakers'),
    detailRoomBox: document.getElementById('detailRoomBox'),
    detailVoteWrap: document.getElementById('detailVoteWrap'),
    detailVoteUp: document.getElementById('detailVoteUp'),
    detailVoteDown: document.getElementById('detailVoteDown'),
    detailVoteStatus: document.getElementById('detailVoteStatus'),
    detailNoteWrap: document.getElementById('detailNoteWrap'),
    detailNote: document.getElementById('detailNote'),
    detailFooter: document.getElementById('detailFooter'),
    detailSaveBtn: document.getElementById('detailSaveBtn'),
    detailIcsBtn: document.getElementById('detailIcsBtn'),

    venueMapsGrid: document.getElementById('venueMapsGrid'),
    mapLightbox: document.getElementById('mapLightbox'),
    mapLightboxTitle: document.getElementById('mapLightboxTitle'),
    mapLightboxImg: document.getElementById('mapLightboxImg'),
    mapLightboxCaption: document.getElementById('mapLightboxCaption'),
    mapLightboxClose: document.getElementById('mapLightboxClose'),

    iosBackdrop: document.getElementById('iosBackdrop'),
    iosClose: document.getElementById('iosClose'),
    iosDoneBtn: document.getElementById('iosDoneBtn'),

    toast: document.getElementById('toast'),
    toastText: document.getElementById('toastText'),
    toastAction: document.getElementById('toastAction'),
  };

  // -------------------- Theme --------------------
  function applyTheme(theme) {
    const resolved = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', resolved);
    if (resolved === 'dark') {
      els.themeIconSun.removeAttribute('hidden');
      els.themeIconMoon.setAttribute('hidden', '');
    } else {
      els.themeIconSun.setAttribute('hidden', '');
      els.themeIconMoon.removeAttribute('hidden');
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', resolved === 'dark' ? '#0B141B' : '#034C6F');
  }

  function initTheme() {
    const saved = loadJson(STORAGE_KEYS.theme, null);
    if (saved === 'dark' || saved === 'light') {
      applyTheme(saved);
    } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      applyTheme('dark');
    } else {
      applyTheme('light');
    }
  }

  // -------------------- Toast --------------------
  let toastTimer = null;
  function showToast(msg, actionLabel, actionFn) {
    clearTimeout(toastTimer);
    els.toastText.textContent = msg;
    if (actionLabel && typeof actionFn === 'function') {
      els.toastAction.textContent = actionLabel;
      els.toastAction.hidden = false;
      els.toastAction.onclick = () => {
        actionFn();
        els.toast.hidden = true;
      };
    } else {
      els.toastAction.hidden = true;
      els.toastAction.onclick = null;
    }
    els.toast.hidden = false;
    toastTimer = setTimeout(() => {
      els.toast.hidden = true;
    }, actionLabel ? 5000 : 2400);
  }

  // -------------------- Card HTML --------------------
  function renderCard(session, { compactTime = false, showConflict = true } = {}) {
    const room = DATA.rooms[session.room] || DATA.rooms.campus;
    const isSaved = state.savedIds.has(session.id);
    const liveStatus = getLiveStatus(session);
    const conflicts = (showConflict && isSaved) ? getConflictsFor(session) : [];
    const hasNote = !session.isBreak && Boolean((state.notes[session.id] || '').trim());

    const classes = ['session-card'];
    if (isSaved) classes.push('is-saved');
    if (session.isBreak) classes.push('is-break');
    if (session.isFullDay) classes.push('is-full-day');

    const pills = [];
    if (liveStatus === 'live') pills.push('<span class="pill pill-live">LIVE NOW</span>');
    else if (liveStatus === 'next') pills.push('<span class="pill pill-next">UP NEXT</span>');

    if (!compactTime || session.isFullDay || session.isBreak) {
      pills.push(`<span class="pill pill-time">${escapeHtml(session.timeRange)}</span>`);
    } else {
      pills.push(`<span class="pill pill-time">${escapeHtml(session.timeRange)}</span>`);
    }

    if (session.isBreak && session.isShared) {
      pills.push(`<span class="pill pill-room-subtle">${escapeHtml(room.shortName)}</span>`);
    } else {
      const capTag = room.capacity ? ` &middot; ${room.detail.split('·')[0].trim()}` : '';
      pills.push(`<span class="pill pill-room">${escapeHtml(room.name)}${capTag}</span>`);
    }

    if (session.isFullDay) {
      pills.push('<span class="pill pill-fullday">Full-Day Lab (6h)</span>');
    } else if (!session.isBreak && session.track && session.track !== 'All') {
      pills.push(`<span class="pill pill-track">${escapeHtml(session.track)}</span>`);
    }

    const capPill = renderCapacityPill(session);
    if (capPill) pills.push(capPill);

    const starHtml = session.isBreak ? '' : `
      <button type="button" class="star-btn" data-toggle-id="${escapeHtml(session.id)}"
        aria-pressed="${isSaved}"
        aria-label="${isSaved ? 'Remove from My Day' : 'Add to My Day'}"
        title="${isSaved ? 'Saved in My Day' : 'Add to My Day'}">
        ${starSvg(isSaved)}
      </button>
    `;

    const speakersHtml = session.speakers.length
      ? `<div class="card-speakers">${renderSpeakersInline(session.speakers)}</div>`
      : (session.isBreak ? `<div class="card-speakers"><span class="spk-org"><em>Open Networking</em></span></div>` : '');

    const footItems = [];
    if (conflicts.length > 0) {
      const names = conflicts.map((c) => `${c.title.split(':')[0]} (${(DATA.rooms[c.room] || {}).name || c.room})`).join(', ');
      footItems.push(`<span class="conflict-tag">&#9888; Overlaps with ${escapeHtml(names)}</span>`);
    }
    if (hasNote) {
      footItems.push('<span class="note-indicator">&#9998; Note saved</span>');
    }
    let voteHtml = '';
    if (!session.isBreak) {
      const myVote = state.votes[session.id] || '';
      voteHtml = `
        <div class="card-votes" role="group" aria-label="Anonymous session feedback">
          <button type="button" class="vote-btn vote-btn-sm${myVote === 'up' ? ' is-up' : ''}" data-vote-id="${escapeHtml(session.id)}" data-vote-dir="up" aria-pressed="${myVote === 'up'}" aria-label="Thumbs up" title="Helpful">${thumbSvg('up', 13)}</button>
          <button type="button" class="vote-btn vote-btn-sm${myVote === 'down' ? ' is-down' : ''}" data-vote-id="${escapeHtml(session.id)}" data-vote-dir="down" aria-pressed="${myVote === 'down'}" aria-label="Thumbs down" title="Not for me">${thumbSvg('down', 13)}</button>
        </div>
      `;
    }
    const footHtml = (footItems.length || voteHtml)
      ? `<div class="card-foot"><div class="card-foot-meta">${footItems.join('')}</div>${voteHtml}</div>`
      : '';

    return `
      <article class="${classes.join(' ')}" style="--room-color:${escapeHtml(room.color)}" data-session-id="${escapeHtml(session.id)}" tabindex="0">
        <div class="card-top">
          <div class="card-pills">${pills.join('')}</div>
          ${starHtml}
        </div>
        <h3 class="card-title">${escapeHtml(session.title)}</h3>
        ${session.summary ? `<p class="card-summary">${escapeHtml(session.summary)}</p>` : ''}
        ${speakersHtml}
        ${footHtml}
      </article>
    `;
  }

  // -------------------- Render: Counts & Chrome --------------------
  function updateCountsAndChrome() {
    let d1Count = 0;
    let d2Count = 0;
    for (const id of state.savedIds) {
      const s = sessionById.get(id);
      if (!s) continue;
      if (s.day === 1) d1Count++;
      else if (s.day === 2) d2Count++;
    }
    const total = d1Count + d2Count;

    els.daySaved1.textContent = String(d1Count);
    els.daySaved1.hidden = d1Count === 0;
    els.daySaved2.textContent = String(d2Count);
    els.daySaved2.hidden = d2Count === 0;

    els.dayBtn1.setAttribute('aria-selected', String(state.day === 1));
    els.dayBtn2.setAttribute('aria-selected', String(state.day === 2));

    els.bnavMyBadge.textContent = String(total);
    els.bnavMyBadge.hidden = total === 0;
    els.dnavMyCount.textContent = String(total);
    els.dnavMyCount.hidden = total === 0;

    els.daySwitcher.hidden = state.view === 'venue';
    const mh = document.getElementById('masthead');
    if (mh) mh.classList.toggle('is-venue-view', state.view === 'venue');

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });

    els.viewSchedule.hidden = state.view !== 'schedule';
    els.viewMyDay.hidden = state.view !== 'myday';
    els.viewVenue.hidden = state.view !== 'venue';

    els.showBreaksToggle.checked = Boolean(state.showBreaks);
    els.searchClear.hidden = !state.query;
  }

  // -------------------- Render: Room Filter Chips --------------------
  function renderRoomChips() {
    const dayMeta = DATA.days.find((d) => d.day === state.day);
    const rooms = dayMeta ? dayMeta.rooms : [];
    if (state.roomFilter !== 'all' && !rooms.includes(state.roomFilter)) {
      state.roomFilter = 'all';
    }

    const html = [
      `<button type="button" class="filter-chip ${state.roomFilter === 'all' ? 'active' : ''}" data-room="all">All Rooms</button>`,
      ...rooms.map((rid) => {
        const r = DATA.rooms[rid];
        const active = state.roomFilter === rid ? 'active' : '';
        return `<button type="button" class="filter-chip ${active}" data-room="${escapeHtml(rid)}"><span class="dot" style="background:${escapeHtml(r.color)}"></span>${escapeHtml(r.name)}</button>`;
      }),
    ].join('');
    els.roomChips.innerHTML = html;
  }

  // -------------------- Render: Full Schedule --------------------
  function renderSchedule() {
    renderRoomChips();
    const q = state.query.trim().toLowerCase();
    const daySessions = DATA.sessions.filter((s) => s.day === state.day);

    const filtered = daySessions.filter((s) => {
      if (state.roomFilter !== 'all') {
        if (s.room !== state.roomFilter && !(s.isShared && s.isBreak)) return false;
      }
      if (q) {
        const haystack = [
          s.title,
          s.summary,
          s.synopsis,
          s.code,
          (DATA.rooms[s.room] || {}).name || '',
          s.track,
          ...s.speakers.map((p) => `${p.name} ${p.org}`),
        ].join(' ').toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (filtered.length === 0) {
      els.scheduleList.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">&#128269;</div>
          <h3 class="empty-title">No matching sessions</h3>
          <p class="empty-body">Try clearing your search or switching back to All Rooms.</p>
          <button type="button" class="btn-sm btn-primary" id="clearFiltersBtn">Reset Filters</button>
        </div>
      `;
      const btn = document.getElementById('clearFiltersBtn');
      if (btn) {
        btn.addEventListener('click', () => {
          state.query = '';
          state.roomFilter = 'all';
          els.searchInput.value = '';
          renderAll();
        });
      }
      return;
    }

    const blocks = [];

    // On Day 1, pin Full-Day Labs at the top above the hourly breakout slots when viewing All Rooms (or matching lab).
    const fullDayLabs = filtered.filter((s) => s.isFullDay);
    const regular = filtered.filter((s) => !s.isFullDay);

    if (state.day === 1 && fullDayLabs.length > 0 && !q) {
      // Keep breakfast first if present
      const breakfastIdx = regular.findIndex((s) => s.id === 'd1-breakfast');
      if (breakfastIdx >= 0) {
        const b = regular.splice(breakfastIdx, 1)[0];
        blocks.push(`
          <div class="time-group">
            <div class="time-header">
              <span class="time-header-clock">${escapeHtml(b.timeRange)} PT</span>
              <span class="time-header-note">All Attendees</span>
            </div>
            <div class="cards-grid">${renderCard(b)}</div>
          </div>
        `);
      }
      blocks.push('<div class="group-banner">Full-Day Hands-On Labs (10:15 AM &ndash; 4:15 PM)</div>');
      blocks.push(`
        <div class="cards-grid ${fullDayLabs.length >= 2 ? 'cols-2' : ''}">
          ${fullDayLabs.map((s) => renderCard(s)).join('')}
        </div>
      `);
      if (regular.length > 0) {
        blocks.push('<div class="group-banner">Boardroom Breakout Workshops (Choose by Hour)</div>');
      }
    } else if (fullDayLabs.length > 0) {
      regular.unshift(...fullDayLabs);
    }

    // Group remaining sessions by startMin
    const byTime = new Map();
    let lastDay2Band = '';
    for (const s of regular) {
      if (!byTime.has(s.startMin)) byTime.set(s.startMin, []);
      byTime.get(s.startMin).push(s);
    }

    for (const [startMin, group] of byTime.entries()) {
      if (state.day === 2 && !q) {
        const band = startMin < 13 * 60 + 30
          ? 'Morning Plenary & Lunch (Airship)'
          : (startMin >= 17 * 60 + 30 ? 'Closing Keynote & Reception (Airship)' : 'Afternoon Parallel Tracks (Airship & The Pitch)');
        if (band !== lastDay2Band) {
          blocks.push(`<div class="group-banner">${band}</div>`);
          lastDay2Band = band;
        }
      }

      const first = group[0];
      const parallelCount = group.filter((g) => !g.isBreak).length;
      const gridCls = parallelCount >= 3 ? 'cols-3' : (group.length === 2 ? 'cols-2' : '');
      const headerLabel = `${formatStartClock(startMin)} PT`;
      const note = parallelCount > 1
        ? `${parallelCount} parallel sessions`
        : (first.isShared && !first.isBreak ? 'All Attendees' : '');

      blocks.push(`
        <div class="time-group">
          <div class="time-header">
            <span class="time-header-clock">${escapeHtml(headerLabel)}</span>
            ${note ? `<span class="time-header-note">${escapeHtml(note)}</span>` : ''}
          </div>
          <div class="cards-grid ${gridCls}">
            ${group.map((s) => renderCard(s)).join('')}
          </div>
        </div>
      `);
    }

    els.scheduleList.innerHTML = blocks.join('');
  }

  function formatStartClock(mins) {
    const h24 = Math.floor(mins / 60) % 24;
    const mm = mins % 60;
    const ap = h24 < 12 ? 'AM' : 'PM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${String(mm).padStart(2, '0')} ${ap}`;
  }

  // -------------------- Render: My Day --------------------
  function renderMyDay() {
    const dayMeta = DATA.days.find((d) => d.day === state.day);
    const savedForDay = DATA.sessions.filter((s) => s.day === state.day && state.savedIds.has(s.id));

    els.myDayHeading.textContent = `My Day — ${dayMeta.label}`;
    els.myDaySub.textContent = savedForDay.length === 0
      ? `No sessions picked yet for ${dayMeta.title}.`
      : `${savedForDay.length} ${savedForDay.length === 1 ? 'session' : 'sessions'} saved locally on this device.`;

    els.exportIcsBtn.disabled = savedForDay.length === 0;
    els.exportIcsBtn.style.opacity = savedForDay.length === 0 ? '0.5' : '1';
    els.clearDayBtn.hidden = savedForDay.length === 0;

    // Show quick "+ Add Morning Plenary & Closing" shortcut on Day 2 when any plenary session isn't saved yet
    if (state.day === 2) {
      const plenaryIds = DATA.sessions
        .filter((s) => s.day === 2 && !s.isBreak && s.isShared)
        .map((s) => s.id);
      const missingPlenary = plenaryIds.some((id) => !state.savedIds.has(id));
      els.addPlenaryBtn.hidden = !missingPlenary;
    } else {
      els.addPlenaryBtn.hidden = true;
    }

    // Count overlapping pairs
    let overlapPairs = 0;
    for (let i = 0; i < savedForDay.length; i++) {
      for (let j = i + 1; j < savedForDay.length; j++) {
        const a = savedForDay[i];
        const b = savedForDay[j];
        if (!a.isBreak && !b.isBreak && a.startMin < b.endMin && b.startMin < a.endMin) {
          overlapPairs++;
        }
      }
    }
    if (overlapPairs > 0) {
      els.conflictBanner.hidden = false;
      els.conflictBanner.innerHTML = `&#9888; You have <strong>${overlapPairs}</strong> overlapping ${overlapPairs === 1 ? 'time slot' : 'time slots'} on ${escapeHtml(dayMeta.shortLabel)}. Tap any flagged card to switch or compare.`;
    } else {
      els.conflictBanner.hidden = true;
    }

    if (savedForDay.length === 0) {
      els.myDayList.innerHTML = `
        <div class="empty-state">
          <div class="empty-mascot-wrap">
            <img src="./icons/gcsc-mascot.png" alt="GC-SC flag bearer" class="empty-mascot" width="128" height="165">
          </div>
          <h3 class="empty-title">Build your ${escapeHtml(dayMeta.title)}</h3>
          <p class="empty-body">Tap the star on any session in the Full Schedule to add it here. Your picks stay right on this device&mdash;no login or Wi-Fi needed.</p>
          <button type="button" class="btn-sm btn-primary" id="browseScheduleBtn">Browse ${escapeHtml(dayMeta.shortLabel)} Sessions</button>
        </div>
      `;
      const btn = document.getElementById('browseScheduleBtn');
      if (btn) btn.addEventListener('click', () => setView('schedule'));
      return;
    }

    const items = [...savedForDay];
    if (state.showBreaks) {
      const sharedBreaks = DATA.sessions.filter((s) => s.day === state.day && s.isBreak && s.isShared);
      items.push(...sharedBreaks);
    }
    items.sort((a, b) => a.startMin - b.startMin || (a.isFullDay ? -1 : 1) - (b.isFullDay ? -1 : 1));

    els.myDayList.innerHTML = items.map((s) => renderCard(s)).join('');
  }

  // -------------------- Render: Venue & Info --------------------
  function renderVenue() {
    // Parking card and offline wayfinding maps are rendered statically in index.html.
  }

  function renderAll() {
    updateCountsAndChrome();
    if (state.view === 'schedule') renderSchedule();
    else if (state.view === 'myday') renderMyDay();
    else if (state.view === 'venue') renderVenue();
  }

  // -------------------- Session Detail Modal --------------------
  function openDetail(sessionId) {
    const s = sessionById.get(sessionId);
    if (!s) return;
    state.openSessionId = sessionId;

    const room = DATA.rooms[s.room] || DATA.rooms.campus;
    const isSaved = state.savedIds.has(s.id);
    const dayMeta = DATA.days.find((d) => d.day === s.day);

    const badges = [
      `<span class="pill pill-room" style="background:${escapeHtml(room.color)}">${escapeHtml(room.name)}</span>`,
    ];
    if (s.isFullDay) badges.push('<span class="pill pill-fullday">Full-Day Lab (6h)</span>');
    else if (s.track) badges.push(`<span class="pill pill-track">${escapeHtml(s.track)}</span>`);
    if (s.code) badges.push(`<span class="pill pill-time">${escapeHtml(s.code)}</span>`);

    els.detailBadges.innerHTML = badges.join('');
    els.detailTitle.textContent = s.title;
    els.detailMeta.textContent = `${dayMeta.label}, 2026  ·  ${s.timeRange} PT  ·  ${formatDuration(s.durationMin)}`;

    // Conflict warning & 1-tap switch
    const conflicts = getConflictsFor(s);
    if (!s.isBreak && conflicts.length > 0) {
      const first = conflicts[0];
      const verb = isSaved ? 'Overlaps with saved session:' : 'Conflicts with your saved session:';
      els.detailConflict.innerHTML = `
        <span>&#9888; <strong>${verb}</strong> ${escapeHtml(first.title)} (${escapeHtml(first.timeRange)})</span>
        ${!isSaved ? `<button type="button" class="btn-sm btn-primary" id="switchSessionBtn">Switch to This</button>` : ''}
      `;
      els.detailConflict.hidden = false;
      const switchBtn = document.getElementById('switchSessionBtn');
      if (switchBtn) {
        switchBtn.onclick = () => {
          for (const c of conflicts) state.savedIds.delete(c.id);
          state.savedIds.add(s.id);
          persistSaved();
          renderAll();
          openDetail(s.id);
          showToast('Switched session in My Day');
        };
      }
    } else {
      els.detailConflict.hidden = true;
    }

    // Description (full synopsis if present, else summary)
    const fullText = s.synopsis || s.summary || 'Details to be announced.';
    els.detailDesc.innerHTML = fullText
      .split(/\n\s*\n/)
      .map((p) => `<p>${escapeHtml(p.trim())}</p>`)
      .join('');

    // Speakers
    if (s.speakers.length > 0) {
      els.detailSpeakersWrap.hidden = false;
      els.detailSpeakers.innerHTML = s.speakers.map((sp) => `
        <div class="detail-speaker-row">
          <div>
            <div class="detail-speaker-name">${escapeHtml(sp.name)}${sp.isModerator ? ' <span class="mod-tag">Moderator</span>' : ''}</div>
            ${sp.org ? `<div class="detail-speaker-org">${escapeHtml(sp.org)}</div>` : ''}
          </div>
        </div>
      `).join('');
    } else {
      els.detailSpeakersWrap.hidden = true;
    }

    updateDetailCapacityUi(s.id);

    if (els.detailVoteWrap) {
      els.detailVoteWrap.hidden = Boolean(s.isBreak);
      if (!s.isBreak) updateDetailVoteUi(s.id);
    }
    if (els.detailNoteWrap) {
      els.detailNoteWrap.hidden = Boolean(s.isBreak);
    }
    els.detailNote.value = s.isBreak ? '' : (state.notes[s.id] || '');

    if (s.isBreak) {
      els.detailSaveBtn.hidden = true;
      if (els.detailFooter) els.detailFooter.hidden = true;
    } else {
      els.detailSaveBtn.hidden = false;
      if (els.detailFooter) els.detailFooter.hidden = false;
      els.detailSaveBtn.textContent = isSaved ? 'Saved in My Day ✓ (Tap to Remove)' : '+ Add to My Day';
      els.detailSaveBtn.className = `btn-lg ${isSaved ? 'btn-saved' : 'btn-primary'}`;
    }

    els.detailBackdrop.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeDetail() {
    const hadOpen = Boolean(state.openSessionId);
    els.detailBackdrop.hidden = true;
    state.openSessionId = null;
    document.body.style.overflow = '';
    if (hadOpen) renderAll();
  }

  // -------------------- Toggle Saved Session --------------------
  function toggleSession(id) {
    const s = sessionById.get(id);
    if (!s || s.isBreak) return;
    if (navigator.vibrate) navigator.vibrate(10);

    if (state.savedIds.has(id)) {
      state.savedIds.delete(id);
      persistSaved();
      renderAll();
      showToast('Removed from My Day', 'Undo', () => {
        state.savedIds.add(id);
        persistSaved();
        renderAll();
      });
    } else {
      const conflicts = getConflictsFor(s);
      state.savedIds.add(id);
      persistSaved();
      renderAll();
      if (conflicts.length > 0) {
        showToast(`Added (overlaps with ${conflicts[0].title.split(':')[0]})`);
      } else {
        showToast('Added to My Day');
      }
    }
  }

  function setDay(day) {
    state.day = day;
    state.roomFilter = 'all';
    try { localStorage.setItem(STORAGE_KEYS.day, JSON.stringify(day)); } catch {}
    renderAll();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function setView(view) {
    state.view = view;
    renderAll();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // -------------------- Offline RFC 5545 .ics Export --------------------
  function icsEscape(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/\n/g, '\\n')
      .replace(/,/g, '\\,')
      .replace(/;/g, '\\;');
  }

  function formatIcsLocal(dateStr, mins) {
    const d = dateStr.replace(/-/g, '');
    const hh = String(Math.floor(mins / 60) % 24).padStart(2, '0');
    const mm = String(mins % 60).padStart(2, '0');
    return `${d}T${hh}${mm}00`;
  }

  function foldIcsLine(line) {
    const out = [];
    let remaining = line;
    while (remaining.length > 74) {
      out.push(remaining.slice(0, 74));
      remaining = ' ' + remaining.slice(74);
    }
    out.push(remaining);
    return out.join('\r\n');
  }

  function downloadIcs(sessionList, filename) {
    if (!sessionList.length) {
      showToast('No saved sessions to export yet');
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//GC-SC//2026 Annual Summit Schedule//EN',
      'CALSCALE:GREGORIAN',
      'X-WR-CALNAME:GC-SC 2026 Summit — My Day',
      'X-WR-TIMEZONE:America/Los_Angeles',
      'BEGIN:VTIMEZONE',
      'TZID:America/Los_Angeles',
      'BEGIN:STANDARD',
      'DTSTART:19701101T020000',
      'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU',
      'TZOFFSETFROM:-0700',
      'TZOFFSETTO:-0800',
      'TZNAME:PST',
      'END:STANDARD',
      'END:VTIMEZONE',
    ];

    for (const s of sessionList) {
      const room = DATA.rooms[s.room] || DATA.rooms.campus;
      const spkLine = s.speakers.length
        ? 'Speakers: ' + s.speakers.map((p) => `${p.name}${p.org ? ` (${p.org})` : ''}${p.isModerator ? ' [Moderator]' : ''}`).join(', ')
        : '';
      const note = (state.notes[s.id] || '').trim();
      const descParts = [s.summary || s.synopsis, spkLine, note ? `My Note: ${note}` : ''].filter(Boolean);
      lines.push(
        'BEGIN:VEVENT',
        `UID:${s.id}@gc-sc-2026-summit`,
        `DTSTAMP:${stamp}`,
        `DTSTART;TZID=America/Los_Angeles:${formatIcsLocal(s.date, s.startMin)}`,
        `DTEND;TZID=America/Los_Angeles:${formatIcsLocal(s.date, s.endMin)}`,
        `SUMMARY:${icsEscape(s.title)}`,
        `LOCATION:${icsEscape(`${room.name} (${room.detail}) — Playa Vista, Los Angeles, CA`)}`,
        `DESCRIPTION:${icsEscape(descParts.join('\n\n'))}`,
        'END:VEVENT'
      );
    }

    lines.push('END:VCALENDAR');
    const icsContent = lines.map(foldIcsLine).join('\r\n') + '\r\n';
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(`Exported ${sessionList.length} ${sessionList.length === 1 ? 'session' : 'sessions'} to .ics`);
  }

  // -------------------- Shareable URL Hash (#my=...) --------------------
  function checkSharedHash() {
    const hash = window.location.hash || '';
    const match = hash.match(/my=([a-z0-9,-]+)/i);
    if (!match) return;
    const ids = match[1].split(',').map((x) => x.trim()).filter((id) => sessionById.has(id));
    if (ids.length === 0) return;
    state.pendingSharedIds = ids;
    els.sharedBannerText.innerHTML = `Shared schedule link contains <strong>${ids.length} ${ids.length === 1 ? 'session' : 'sessions'}</strong>. Import into your My Day?`;
    els.sharedBanner.hidden = false;
  }

  async function shareMyDay() {
    const allSaved = [...state.savedIds];
    if (allSaved.length === 0) {
      showToast('Star at least one session before sharing');
      return;
    }
    const base = window.location.href.split('#')[0].split('?')[0];
    const shareUrl = `${base}?view=myday#my=${allSaved.join(',')}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'My GC-SC 2026 Summit Schedule',
          text: `My customized schedule (${allSaved.length} sessions) for the GC-SC 2026 Annual Summit.`,
          url: shareUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported; fall back to clipboard.
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showToast('Shareable My Day link copied!');
    } catch {
      window.location.hash = `my=${allSaved.join(',')}`;
      showToast('Link updated in address bar — copy URL to share');
    }
  }

  // -------------------- PWA Install & Offline Indicator --------------------
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  let swReady = false;

  function updateOnlineBadge() {
    if (!els.offlineStatus || !els.offlineStatusText) return;
    const online = navigator.onLine;
    els.offlineStatus.classList.toggle('is-offline', !online);
    els.offlineStatus.classList.toggle('is-local', online && !swReady);
    if (!online) {
      els.offlineStatusText.textContent = 'Offline mode';
      els.offlineStatus.title = 'Viewing cached schedule offline';
    } else if (swReady) {
      els.offlineStatusText.textContent = 'Offline ready';
      els.offlineStatus.title = 'Schedule cached offline on this device';
    } else if ('serviceWorker' in navigator && window.isSecureContext) {
      els.offlineStatusText.textContent = 'Caching…';
      els.offlineStatus.title = 'Caching schedule for offline use';
    } else {
      els.offlineStatusText.textContent = 'Saved locally';
      els.offlineStatus.title = 'My Day picks stay in browser localStorage; serve over HTTPS or localhost for full offline caching & install';
    }
  }

  function initPwa() {
    updateOnlineBadge();
    window.addEventListener('online', () => {
      updateOnlineBadge();
      flushVoteQueue();
      flushPlanSync();
      fetchLiveCounts({ force: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (state.planDirty) flushPlanSync({ keepalive: true });
      } else if (document.visibilityState === 'visible') {
        fetchLiveCounts();
      }
    });
    window.addEventListener('pagehide', () => {
      if (state.planDirty) flushPlanSync({ keepalive: true });
    });
    window.addEventListener('offline', () => {
      updateOnlineBadge();
      showToast('You are offline — cached schedule active');
    });

    if (!isStandalone()) {
      // Show subtle Install pill on mobile / desktop so iOS users always see instructions too
      els.installBtn.hidden = false;
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      state.deferredInstallPrompt = e;
      els.installBtn.hidden = false;
      if (els.venueInstallRow) els.venueInstallRow.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      state.deferredInstallPrompt = null;
      els.installBtn.hidden = true;
      if (els.venueInstallRow) els.venueInstallRow.hidden = true;
      showToast('GC-SC 2026 app installed!');
    });

    const triggerInstall = async () => {
      if (state.deferredInstallPrompt) {
        state.deferredInstallPrompt.prompt();
        await state.deferredInstallPrompt.userChoice;
        state.deferredInstallPrompt = null;
      } else {
        els.iosBackdrop.hidden = false;
        document.body.style.overflow = 'hidden';
      }
    };
    els.installBtn.addEventListener('click', triggerInstall);
    if (els.venueInstallBtn) els.venueInstallBtn.addEventListener('click', triggerInstall);

    if ('serviceWorker' in navigator && window.isSecureContext) {
      if (navigator.serviceWorker.controller) {
        swReady = true;
        updateOnlineBadge();
      }
      navigator.serviceWorker.register('./sw.js', { scope: './' })
        .then(() => navigator.serviceWorker.ready)
        .then(() => {
          swReady = true;
          updateOnlineBadge();
        })
        .catch(() => {
          swReady = false;
          updateOnlineBadge();
        });
    }
  }

  // -------------------- Event Wiring --------------------
  function bindEvents() {
    els.dayBtn1.addEventListener('click', () => setDay(1));
    els.dayBtn2.addEventListener('click', () => setDay(2));

    document.querySelectorAll('[data-view]').forEach((btn) => {
      btn.addEventListener('click', () => setView(btn.dataset.view));
    });

    els.themeBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      try { localStorage.setItem(STORAGE_KEYS.theme, JSON.stringify(next)); } catch {}
    });

    els.searchInput.addEventListener('input', (e) => {
      state.query = e.target.value;
      els.searchClear.hidden = !state.query;
      renderSchedule();
    });

    els.searchClear.addEventListener('click', () => {
      state.query = '';
      els.searchInput.value = '';
      els.searchClear.hidden = true;
      renderSchedule();
      els.searchInput.focus();
    });

    els.roomChips.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-room]');
      if (!btn) return;
      state.roomFilter = btn.dataset.room;
      renderSchedule();
    });

    // Card tap + Star tap + Vote tap (delegated for both Schedule and My Day lists)
    const handleListClick = (e) => {
      const voteBtn = e.target.closest('[data-vote-id]');
      if (voteBtn) {
        e.stopPropagation();
        castVote(voteBtn.dataset.voteId, voteBtn.dataset.voteDir);
        return;
      }
      const star = e.target.closest('[data-toggle-id]');
      if (star) {
        e.stopPropagation();
        toggleSession(star.dataset.toggleId);
        return;
      }
      const card = e.target.closest('[data-session-id]');
      if (card) {
        openDetail(card.dataset.sessionId);
      }
    };
    const handleListKeydown = (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        const card = e.target.closest('[data-session-id]');
        if (card && !e.target.closest('button')) {
          e.preventDefault();
          openDetail(card.dataset.sessionId);
        }
      }
    };
    els.scheduleList.addEventListener('click', handleListClick);
    els.scheduleList.addEventListener('keydown', handleListKeydown);
    els.myDayList.addEventListener('click', handleListClick);
    els.myDayList.addEventListener('keydown', handleListKeydown);

    // My Day controls
    els.showBreaksToggle.addEventListener('change', (e) => {
      state.showBreaks = e.target.checked;
      try { localStorage.setItem(STORAGE_KEYS.showBreaks, JSON.stringify(state.showBreaks)); } catch {}
      renderMyDay();
    });

    els.addPlenaryBtn.addEventListener('click', () => {
      let added = 0;
      for (const s of DATA.sessions) {
        if (s.day === 2 && !s.isBreak && s.isShared && !state.savedIds.has(s.id)) {
          state.savedIds.add(s.id);
          added++;
        }
      }
      persistSaved();
      renderAll();
      showToast(`Added ${added} plenary ${added === 1 ? 'session' : 'sessions'} to Dec 8`);
    });

    els.exportIcsBtn.addEventListener('click', () => {
      const list = DATA.sessions.filter((s) => s.day === state.day && state.savedIds.has(s.id));
      downloadIcs(list, `gcsc-2026-day${state.day}-my-schedule.ics`);
    });

    if (els.shareMyDayBtn) {
      els.shareMyDayBtn.addEventListener('click', shareMyDay);
    }

    els.clearDayBtn.addEventListener('click', () => {
      const removed = DATA.sessions.filter((s) => s.day === state.day && state.savedIds.has(s.id)).map((s) => s.id);
      if (!removed.length) return;
      for (const id of removed) state.savedIds.delete(id);
      persistSaved();
      renderAll();
      showToast(`Cleared ${removed.length} sessions from Dec ${state.day === 1 ? '7' : '8'}`, 'Undo', () => {
        for (const id of removed) state.savedIds.add(id);
        persistSaved();
        renderAll();
      });
    });

    // Map gallery tap-to-zoom lightbox
    const closeMapLightbox = () => {
      if (!els.mapLightbox) return;
      els.mapLightbox.hidden = true;
      document.body.style.overflow = '';
    };
    if (els.venueMapsGrid && els.mapLightbox) {
      els.venueMapsGrid.addEventListener('click', (e) => {
        const card = e.target.closest('[data-map-src]');
        if (!card) return;
        els.mapLightboxImg.src = card.dataset.mapSrc;
        els.mapLightboxImg.alt = card.dataset.mapTitle || 'Venue map';
        els.mapLightboxTitle.textContent = card.dataset.mapTitle || '';
        els.mapLightboxCaption.textContent = card.dataset.mapCaption || '';
        els.mapLightbox.hidden = false;
        document.body.style.overflow = 'hidden';
      });
      els.mapLightboxClose.addEventListener('click', closeMapLightbox);
      els.mapLightbox.addEventListener('click', (e) => {
        if (e.target === els.mapLightbox) closeMapLightbox();
      });
    }

    els.exportAllMyBtn.addEventListener('click', () => {
      const list = DATA.sessions.filter((s) => state.savedIds.has(s.id));
      downloadIcs(list, 'gcsc-2026-summit-my-schedule.ics');
    });

    els.resetAllBtn.addEventListener('click', () => {
      const prevSaved = [...state.savedIds];
      const prevNotes = { ...state.notes };
      state.savedIds.clear();
      state.notes = {};
      persistSaved();
      persistNotes();
      renderAll();
      showToast('Cleared all saved sessions & notes', 'Undo', () => {
        state.savedIds = new Set(prevSaved);
        state.notes = prevNotes;
        persistSaved();
        persistNotes();
        renderAll();
      });
    });

    // Detail modal
    els.detailClose.addEventListener('click', closeDetail);
    els.detailBackdrop.addEventListener('click', (e) => {
      if (e.target === els.detailBackdrop) closeDetail();
    });
    els.detailSaveBtn.addEventListener('click', () => {
      if (!state.openSessionId) return;
      toggleSession(state.openSessionId);
      openDetail(state.openSessionId);
    });
    if (els.detailIcsBtn) {
      els.detailIcsBtn.addEventListener('click', () => {
        const s = sessionById.get(state.openSessionId);
        if (s) downloadIcs([s], `gcsc-2026-${s.code || s.id}.ics`);
      });
    }
    if (els.detailVoteUp) {
      els.detailVoteUp.addEventListener('click', () => {
        if (state.openSessionId) castVote(state.openSessionId, 'up');
      });
    }
    if (els.detailVoteDown) {
      els.detailVoteDown.addEventListener('click', () => {
        if (state.openSessionId) castVote(state.openSessionId, 'down');
      });
    }
    els.detailNote.addEventListener('input', (e) => {
      if (!state.openSessionId) return;
      const s = sessionById.get(state.openSessionId);
      if (s && s.isBreak) return;
      const val = e.target.value;
      if (val.trim()) state.notes[state.openSessionId] = val;
      else delete state.notes[state.openSessionId];
      persistNotes();
    });

    // iOS modal
    const closeIos = () => {
      els.iosBackdrop.hidden = true;
      document.body.style.overflow = '';
    };
    els.iosClose.addEventListener('click', closeIos);
    els.iosDoneBtn.addEventListener('click', closeIos);
    els.iosBackdrop.addEventListener('click', (e) => {
      if (e.target === els.iosBackdrop) closeIos();
    });

    // Shared import banner
    const clearSharedHash = () => {
      state.pendingSharedIds = null;
      els.sharedBanner.hidden = true;
      history.replaceState(null, '', window.location.pathname + window.location.search);
    };
    els.sharedMergeBtn.addEventListener('click', () => {
      if (!state.pendingSharedIds) return;
      for (const id of state.pendingSharedIds) state.savedIds.add(id);
      persistSaved();
      const count = state.pendingSharedIds.length;
      clearSharedHash();
      setView('myday');
      showToast(`Merged ${count} shared sessions into My Day`);
    });
    els.sharedReplaceBtn.addEventListener('click', () => {
      if (!state.pendingSharedIds) return;
      state.savedIds = new Set(state.pendingSharedIds);
      persistSaved();
      const count = state.pendingSharedIds.length;
      clearSharedHash();
      setView('myday');
      showToast(`Loaded ${count} shared sessions`);
    });
    els.sharedDismissBtn.addEventListener('click', clearSharedHash);

    // Desktop-only mobile tip banner
    const mobileTipBanner = document.getElementById('mobileTipBanner');
    const mobileTipDismiss = document.getElementById('mobileTipDismiss');
    if (mobileTipBanner) {
      try {
        if (localStorage.getItem('gcsc2026_mobile_tip_dismissed') === '1') {
          mobileTipBanner.hidden = true;
        }
      } catch {}
      if (mobileTipDismiss) {
        mobileTipDismiss.addEventListener('click', () => {
          mobileTipBanner.hidden = true;
          try { localStorage.setItem('gcsc2026_mobile_tip_dismissed', '1'); } catch {}
        });
      }
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (els.mapLightbox && !els.mapLightbox.hidden) closeMapLightbox();
        else if (!els.detailBackdrop.hidden) closeDetail();
        else if (!els.iosBackdrop.hidden) closeIos();
      }
    });

    // Refresh "LIVE NOW" / "UP NEXT" badges every minute while open
    setInterval(() => {
      if (state.view === 'schedule' || state.view === 'myday') renderAll();
    }, 60000);

    // Refresh anonymous planner counts every 2 minutes while tab is active
    setInterval(() => {
      if (document.visibilityState === 'visible') fetchLiveCounts({ force: true });
    }, 120000);
  }

  // -------------------- Boot --------------------
  initTheme();
  bindEvents();
  initPwa();
  checkSharedHash();
  renderAll();
  flushVoteQueue();
  if (state.planDirty) flushPlanSync();
  fetchLiveCounts({ force: true });
})();
