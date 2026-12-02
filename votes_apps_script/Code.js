/**
 * GC-SC 2026 Annual Summit — Anonymous Planner Interest & Session Vote Collector (v2)
 *
 * Container-bound Google Apps Script for a private Google Sheet (e.g. "GC-SC 2026 Session Votes").
 * Stores ZERO PII (no username, email, IP address, or User-Agent).
 * Uses a client-generated random UUID (clientToken) solely to deduplicate per device:
 *   - RawPlans: 1 row per device holding its full starred non-break session list (,id1,id2,)
 *   - RawVotes: 1 row per (sessionId|clientToken) for thumbs-up / thumbs-down
 *   - Summary:  all 35 non-break sessions with Planned count, editable Room Cap, % Full,
 *               conditional formatting (80% amber / 100% red), and vote rollups
 *
 * Pre-launch setup / upgrade:
 *   1. Delete any old test Summary / RawVotes tabs (optional clean start).
 *   2. Paste this file into Code.gs and save.
 *   3. Run initializeSheets() once to create Summary, RawPlans, and RawVotes with all 35 sessions.
 *   4. Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy
 *      (Execute as: Me | Who has access: Anyone). Same /exec URL stays valid.
 */

const SUMMARY_SHEET_NAME = 'Summary';
const PLANS_SHEET_NAME = 'RawPlans';
const VOTES_SHEET_NAME = 'RawVotes';
const COUNTS_CACHE_KEY = 'gcsc_counts_v2';
const COUNTS_CACHE_TTL_SEC = 60;
const MAX_PAYLOAD_BYTES = 4096;

const VALID_VOTES = { up: true, down: true, clear: true };
const TOKEN_RE = /^[a-z0-9-]{8,64}$/i;

// All 35 non-break summit sessions (breaks/lunches/registration/receptions excluded).
// Room caps reflect the Production Agenda sheet (Andromeda 15, Apollo 15, Aspiration 14).
// Leave Airship / The Pitch null here or type any seat cap directly into Summary column F —
// doGet() reads live caps from Summary column F so edits propagate to the PWA automatically.
const SEED_SESSIONS = [
  {
    "id": "d1-wks003",
    "day": 1,
    "room": "Airship",
    "title": "Greybox Lab",
    "cap": null
  },
  {
    "id": "d1-wks014",
    "day": 1,
    "room": "The Pitch",
    "title": "GenMedia gHack: Mastering the Art of the Prompt",
    "cap": null
  },
  {
    "id": "d1-wks019",
    "day": 1,
    "room": "Andromeda",
    "title": "Build the Rubric: A Shared Approach to the Hottest Topics for Studios & Vendors",
    "cap": 15
  },
  {
    "id": "d1-wks028",
    "day": 1,
    "room": "Aspiration",
    "title": "Production Identity: Show me the money...",
    "cap": 14
  },
  {
    "id": "d1-wks007",
    "day": 1,
    "room": "Apollo",
    "title": "Beyond the Tabletop: Turning Incident Response Lessons into Action",
    "cap": 15
  },
  {
    "id": "d1-wks025",
    "day": 1,
    "room": "Andromeda",
    "title": "Same Scene, Three Tracks: What Makes a Line Land",
    "cap": 15
  },
  {
    "id": "d1-wks020",
    "day": 1,
    "room": "Aspiration",
    "title": "Fraud: customer identity and automated response to new threats",
    "cap": 14
  },
  {
    "id": "d1-wks024",
    "day": 1,
    "room": "Apollo",
    "title": "Building a creative team in the AI age",
    "cap": 15
  },
  {
    "id": "d1-wks002",
    "day": 1,
    "room": "Andromeda",
    "title": "Live sports",
    "cap": 15
  },
  {
    "id": "d1-wks022",
    "day": 1,
    "room": "Aspiration",
    "title": "Animatix Hands-On Demo: Securing and Governing AI Production in the Studio",
    "cap": 14
  },
  {
    "id": "d1-wks016",
    "day": 1,
    "room": "Apollo",
    "title": "TechAlign - realtime security posture for vendors",
    "cap": 15
  },
  {
    "id": "d1-wks008",
    "day": 1,
    "room": "Andromeda",
    "title": "Google Flow Enterprise, Hands-On",
    "cap": 15
  },
  {
    "id": "d1-wks027",
    "day": 1,
    "room": "Aspiration",
    "title": "AI supercharged vulnerability management for Small to Medium businesses",
    "cap": 14
  },
  {
    "id": "d1-wks026",
    "day": 1,
    "room": "Apollo",
    "title": "Scrpted - A New Platform for Non-Traditional Productions",
    "cap": 15
  },
  {
    "id": "d1-wks033",
    "day": 1,
    "room": "Aspiration",
    "title": "Through the Eyes of a Hacker: Finding and Exploiting Weaknesses",
    "cap": 14
  },
  {
    "id": "d2-wel100",
    "day": 2,
    "room": "Airship",
    "title": "Welcome remarks",
    "cap": null
  },
  {
    "id": "d2-key001",
    "day": 2,
    "room": "Airship",
    "title": "Collective Defense: tackling new risks in real-time together - Keynote fireside chat",
    "cap": null
  },
  {
    "id": "d2-glo015",
    "day": 2,
    "room": "Airship",
    "title": "The New Localization Playbook: How Studios Are Rethinking Global Content Distribution",
    "cap": null
  },
  {
    "id": "d2-key002",
    "day": 2,
    "room": "Airship",
    "title": "Keynote: Token optimisation - How to plan and track your AI costs",
    "cap": null
  },
  {
    "id": "d2-cre002",
    "day": 2,
    "room": "Airship",
    "title": "Greybox: the evolution of green-screen",
    "cap": null
  },
  {
    "id": "d2-glo009",
    "day": 2,
    "room": "Airship",
    "title": "Women in Technology Hollywood: The Human Side of Disruption",
    "cap": null
  },
  {
    "id": "d2-glo006",
    "day": 2,
    "room": "The Pitch",
    "title": "Localization State of the Nation: An Industry at a Crossroads",
    "cap": null
  },
  {
    "id": "d2-glo005",
    "day": 2,
    "room": "The Pitch",
    "title": "Making AI Visible: Icons, Transparency and Trust in Dubbing",
    "cap": null
  },
  {
    "id": "d2-sec009",
    "day": 2,
    "room": "Airship",
    "title": "Exploited in Hours: Is Content Security Ready?",
    "cap": null
  },
  {
    "id": "d2-glo016",
    "day": 2,
    "room": "The Pitch",
    "title": "Making AI Disclosure Accessible Using Audio Indicators + QA with Scott McCarthy",
    "cap": null
  },
  {
    "id": "d2-sec010",
    "day": 2,
    "room": "Airship",
    "title": "Diary of an agentic attack: dissecting the agentic AI workshop",
    "cap": null
  },
  {
    "id": "d2-glo004",
    "day": 2,
    "room": "The Pitch",
    "title": "Voice Rights 101: Legal Foundations for AI-Voiced Dubbing",
    "cap": null
  },
  {
    "id": "d2-sec015",
    "day": 2,
    "room": "Airship",
    "title": "Out of control agents",
    "cap": null
  },
  {
    "id": "d2-glo018",
    "day": 2,
    "room": "The Pitch",
    "title": "The AI Localisation Reality Check: From Prediction to Practice",
    "cap": null
  },
  {
    "id": "d2-sec008",
    "day": 2,
    "room": "Airship",
    "title": "Collective Defense: view from the trenches",
    "cap": null
  },
  {
    "id": "d2-glo003",
    "day": 2,
    "room": "The Pitch",
    "title": "From Spec Debate to Production Reality: Unveiling the 2027 GC-SC C2PA Provenance Working Group Charter",
    "cap": null
  },
  {
    "id": "d2-sec002",
    "day": 2,
    "room": "Airship",
    "title": "Live sports: real-time response to global challenges",
    "cap": null
  },
  {
    "id": "d2-glo019",
    "day": 2,
    "room": "The Pitch",
    "title": "Faster, Cheaper, Wrong: The Hidden Risk of AI in Media Localization",
    "cap": null
  },
  {
    "id": "d2-cre003",
    "day": 2,
    "room": "Airship",
    "title": "The Age of AJI (Artificial Jagged Intelligence): How AI is blowing up software, slopifying creative output and forcing us to rethink the economics of our entire industry",
    "cap": null
  },
  {
    "id": "d2-key004",
    "day": 2,
    "room": "Airship",
    "title": "Where Security Lives in the AI-Era Media Stack",
    "cap": null
  }
];

const SESSION_META = (() => {
  const map = {};
  for (let i = 0; i < SEED_SESSIONS.length; i++) {
    map[SEED_SESSIONS[i].id] = SEED_SESSIONS[i];
  }
  return map;
})();

function doGet() {
  try {
    const cache = CacheService.getScriptCache();
    const cached = cache.get(COUNTS_CACHE_KEY);
    if (cached) {
      return ContentService
        .createTextOutput(cached)
        .setMimeType(ContentService.MimeType.JSON);
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const snap = buildCountsSnapshot_(ss);
    const json = JSON.stringify(snap);
    cache.put(COUNTS_CACHE_KEY, json, COUNTS_CACHE_TTL_SEC);
    return ContentService
      .createTextOutput(json)
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);

    const bodyText = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!bodyText || bodyText.length > MAX_PAYLOAD_BYTES) {
      return jsonOut_({ ok: false, error: 'invalid_payload' });
    }

    const payload = JSON.parse(bodyText);
    const type = String(payload.type || '').trim().toLowerCase();
    const clientToken = String(payload.clientToken || '').trim();

    if (!TOKEN_RE.test(clientToken)) {
      return jsonOut_({ ok: false, error: 'invalid_token' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const nowPt = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm:ss');

    if (type === 'plan') {
      return handlePlanSync_(ss, clientToken, payload.sessionIds, nowPt);
    }
    if (type === 'vote') {
      return handleVote_(ss, clientToken, payload.sessionId, payload.vote, nowPt);
    }
    return jsonOut_({ ok: false, error: 'invalid_type' });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function handlePlanSync_(ss, clientToken, rawIds, nowPt) {
  if (!Array.isArray(rawIds) || rawIds.length > 60) {
    return jsonOut_({ ok: false, error: 'invalid_session_ids' });
  }

  // Deduplicate and restrict strictly to known non-break session IDs.
  const seen = {};
  const ids = [];
  for (let i = 0; i < rawIds.length; i++) {
    const sid = String(rawIds[i] || '').trim().toLowerCase();
    if (SESSION_META[sid] && !seen[sid]) {
      seen[sid] = true;
      ids.push(sid);
    }
  }
  ids.sort();

  const plansSheet = ensurePlansSheet_(ss);
  ensureSummarySheet_(ss);

  const lastRow = plansSheet.getLastRow();
  let matchRow = -1;
  if (lastRow >= 2) {
    const tokens = plansSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < tokens.length; i++) {
      if (String(tokens[i][0]) === clientToken) {
        matchRow = i + 2;
        break;
      }
    }
  }

  if (ids.length === 0) {
    if (matchRow !== -1) {
      plansSheet.deleteRow(matchRow);
    }
  } else {
    // Leading & trailing commas prevent substring matches in Summary's COUNTIF formula.
    const serialized = ',' + ids.join(',') + ',';
    if (matchRow !== -1) {
      plansSheet.getRange(matchRow, 2, 1, 3).setValues([[serialized, ids.length, nowPt]]);
    } else {
      plansSheet.appendRow([clientToken, serialized, ids.length, nowPt]);
    }
  }

  const snap = buildCountsSnapshot_(ss);
  try {
    const cache = CacheService.getScriptCache();
    cache.put(COUNTS_CACHE_KEY, JSON.stringify(snap), COUNTS_CACHE_TTL_SEC);
  } catch (_) {}

  return jsonOut_({
    ok: true,
    type: 'plan',
    savedCount: ids.length,
    counts: snap.counts,
    caps: snap.caps,
    uniquePlanners: snap.uniquePlanners,
    updatedAt: snap.updatedAt,
  });
}

function handleVote_(ss, clientToken, rawSessionId, rawVote, nowPt) {
  const sessionId = String(rawSessionId || '').trim().toLowerCase();
  const vote = String(rawVote || '').trim().toLowerCase();
  const meta = SESSION_META[sessionId];

  if (!meta || !VALID_VOTES[vote]) {
    return jsonOut_({ ok: false, error: 'invalid_fields' });
  }

  const votesSheet = ensureVotesSheet_(ss);
  ensureSummarySheet_(ss);

  const compositeKey = sessionId + '|' + clientToken;
  const lastRow = votesSheet.getLastRow();
  let matchRow = -1;
  if (lastRow >= 2) {
    const keys = votesSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === compositeKey) {
        matchRow = i + 2;
        break;
      }
    }
  }

  if (vote === 'clear') {
    if (matchRow !== -1) {
      votesSheet.deleteRow(matchRow);
    }
  } else if (matchRow !== -1) {
    votesSheet.getRange(matchRow, 6, 1, 2).setValues([[vote, nowPt]]);
  } else {
    votesSheet.appendRow([compositeKey, sessionId, meta.day, meta.room, meta.title, vote, nowPt]);
  }

  return jsonOut_({ ok: true, type: 'vote', sessionId: sessionId, vote: vote });
}

function buildCountsSnapshot_(ss) {
  const counts = {};
  let uniquePlanners = 0;

  const plansSheet = ss.getSheetByName(PLANS_SHEET_NAME);
  if (plansSheet && plansSheet.getLastRow() >= 2) {
    const vals = plansSheet.getRange(2, 2, plansSheet.getLastRow() - 1, 1).getValues();
    for (let i = 0; i < vals.length; i++) {
      const raw = String(vals[i][0] || '').trim();
      if (!raw) continue;
      const parts = raw.split(',');
      let hadValid = false;
      for (let j = 0; j < parts.length; j++) {
        const sid = parts[j].trim().toLowerCase();
        if (sid && SESSION_META[sid]) {
          counts[sid] = (counts[sid] || 0) + 1;
          hadValid = true;
        }
      }
      if (hadValid) uniquePlanners++;
    }
  }

  // Start with default seeded caps, then allow Summary column F edits to override live.
  const caps = {};
  for (let i = 0; i < SEED_SESSIONS.length; i++) {
    if (typeof SEED_SESSIONS[i].cap === 'number' && SEED_SESSIONS[i].cap > 0) {
      caps[SEED_SESSIONS[i].id] = SEED_SESSIONS[i].cap;
    }
  }
  const summarySheet = ss.getSheetByName(SUMMARY_SHEET_NAME);
  if (summarySheet && summarySheet.getLastRow() >= 2) {
    const rows = summarySheet.getRange(2, 1, summarySheet.getLastRow() - 1, 6).getValues();
    for (let i = 0; i < rows.length; i++) {
      const sid = String(rows[i][0] || '').trim().toLowerCase();
      if (!SESSION_META[sid]) continue;
      const capVal = rows[i][5];
      if (capVal === '' || capVal === null) {
        delete caps[sid];
      } else {
        const num = Number(capVal);
        if (isFinite(num) && num > 0) {
          caps[sid] = Math.round(num);
        }
      }
    }
  }

  return {
    ok: true,
    service: 'gcsc-2026-planner',
    version: 2,
    counts: counts,
    caps: caps,
    uniquePlanners: uniquePlanners,
    updatedAt: new Date().toISOString(),
  };
}

function ensurePlansSheet_(ss) {
  let sh = ss.getSheetByName(PLANS_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(PLANS_SHEET_NAME);
    const headers = ['ClientToken (Anon)', 'Session IDs', 'Count', 'Updated (PT)'];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#034C6F')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 460);
    sh.setColumnWidth(3, 70);
    sh.setColumnWidth(4, 155);
    sh.hideColumns(1);
  }
  return sh;
}

function ensureVotesSheet_(ss) {
  let sh = ss.getSheetByName(VOTES_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(VOTES_SHEET_NAME);
    const headers = ['VoteKey (Anon)', 'Session ID', 'Day', 'Room', 'Title', 'Vote', 'Updated (PT)'];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#034C6F')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidth(2, 110);
    sh.setColumnWidth(3, 55);
    sh.setColumnWidth(4, 110);
    sh.setColumnWidth(5, 360);
    sh.setColumnWidth(6, 75);
    sh.setColumnWidth(7, 155);
    sh.hideColumns(1);
  }
  return sh;
}

function ensureSummarySheet_(ss) {
  let sh = ss.getSheetByName(SUMMARY_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SUMMARY_SHEET_NAME, 0);
    const headers = [
      'Session ID', 'Day', 'Room', 'Title',
      'Planned', 'Room Cap', '% Full',
      'Thumbs Up', 'Thumbs Down', 'Vote Total', '% Positive',
    ];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#034C6F')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);

    const widths = [110, 50, 105, 370, 80, 85, 75, 90, 100, 85, 90];
    for (let c = 0; c < widths.length; c++) {
      sh.setColumnWidth(c + 1, widths[c]);
    }

    // Separate side KPI cell so sorting rows 2..36 stays intact.
    sh.setColumnWidth(12, 24);
    sh.setColumnWidth(13, 130);
    sh.getRange('M1').setValue('Unique Planners')
      .setFontWeight('bold')
      .setBackground('#18789B')
      .setFontColor('#FFFFFF');
    sh.getRange('M2').setFormula(`=COUNTA(${PLANS_SHEET_NAME}!A2:A)`)
      .setFontWeight('bold')
      .setFontSize(13)
      .setHorizontalAlignment('center');

    seedSummaryRows_(sh);
    applyCapacityFormatting_(sh);
  }
  return sh;
}

function seedSummaryRows_(sh) {
  const existing = {};
  const lastSheetRow = sh.getLastRow();
  let lastSessionRow = 1;
  if (lastSheetRow >= 2) {
    const vals = sh.getRange(2, 1, lastSheetRow - 1, 1).getValues();
    for (let i = 0; i < vals.length; i++) {
      const sid = String(vals[i][0] || '').trim().toLowerCase();
      if (sid) {
        existing[sid] = true;
        lastSessionRow = i + 2;
      }
    }
  }

  const toAdd = [];
  for (let i = 0; i < SEED_SESSIONS.length; i++) {
    const s = SEED_SESSIONS[i];
    if (!existing[s.id]) toAdd.push(s);
  }
  if (toAdd.length === 0) return;

  const startRow = lastSessionRow + 1;
  const rows = [];
  for (let i = 0; i < toAdd.length; i++) {
    const s = toAdd[i];
    const r = startRow + i;
    rows.push([
      s.id,
      s.day,
      s.room,
      s.title,
      `=COUNTIF(${PLANS_SHEET_NAME}!$B:$B, "*," & A${r} & ",*")`,
      s.cap === null ? '' : s.cap,
      `=IF(OR(F${r}="",F${r}=0), "", E${r}/F${r})`,
      `=COUNTIFS(${VOTES_SHEET_NAME}!$B:$B, A${r}, ${VOTES_SHEET_NAME}!$F:$F, "up")`,
      `=COUNTIFS(${VOTES_SHEET_NAME}!$B:$B, A${r}, ${VOTES_SHEET_NAME}!$F:$F, "down")`,
      `=H${r}+I${r}`,
      `=IF(J${r}=0, "", H${r}/J${r})`,
    ]);
  }
  sh.getRange(startRow, 1, rows.length, 11).setValues(rows);
  sh.getRange(startRow, 7, rows.length, 1).setNumberFormat('0%');
  sh.getRange(startRow, 11, rows.length, 1).setNumberFormat('0%');
}

function applyCapacityFormatting_(sh) {
  const range = sh.getRange('G2:G100');
  const fullRule = SpreadsheetApp.newConditionalFormatRule()
    .whenNumberGreaterThanOrEqualTo(1)
    .setBackground('#FEE2E2')
    .setFontColor('#991B1B')
    .setBold(true)
    .setRanges([range])
    .build();
  const warnRule = SpreadsheetApp.newConditionalFormatRule()
    .whenNumberGreaterThanOrEqualTo(0.8)
    .setBackground('#FEF3C7')
    .setFontColor('#92400E')
    .setBold(true)
    .setRanges([range])
    .build();
  sh.setConditionalFormatRules([fullRule, warnRule]);
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Run once after pasting into Code.gs (after deleting old v1 test tabs) to create
 * Summary (pre-seeded with all 35 sessions + Room Caps), RawPlans, and RawVotes.
 * Safe to re-run: appends any newly added sessions without erasing existing data.
 */
function initializeSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensurePlansSheet_(ss);
  ensureVotesSheet_(ss);
  const summary = ensureSummarySheet_(ss);
  seedSummaryRows_(summary);
  applyCapacityFormatting_(summary);
  CacheService.getScriptCache().remove(COUNTS_CACHE_KEY);
}
