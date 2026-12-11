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
const SURVEY_SHEET_NAME = 'PostEventSurvey';
const SURVEY_SUMMARY_SHEET_NAME = 'SurveySummary';
const COUNTS_CACHE_KEY = 'gcsc_counts_v2';
const COUNTS_CACHE_TTL_SEC = 60;
const MAX_PAYLOAD_BYTES = 8192;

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
    "title": "Production Identity: Show Me the Money...",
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
    "title": "Fraud: Customer Identity and Automated Response to New Threats",
    "cap": 14
  },
  {
    "id": "d1-wks024",
    "day": 1,
    "room": "Apollo",
    "title": "Building a Creative Team in the AI Age",
    "cap": 15
  },
  {
    "id": "d1-wks002",
    "day": 1,
    "room": "Andromeda",
    "title": "Live Sports WG Best Practice",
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
    "title": "TechAlign — Real-Time Security Posture for Vendors",
    "cap": 15
  },
  {
    "id": "d1-wks008",
    "day": 1,
    "room": "Andromeda",
    "title": "Google Flow, Hands-On",
    "cap": 15
  },
  {
    "id": "d1-wks027",
    "day": 1,
    "room": "Aspiration",
    "title": "AI Supercharged Vulnerability Management for Small to Medium Businesses",
    "cap": 14
  },
  {
    "id": "d1-wks026",
    "day": 1,
    "room": "Apollo",
    "title": "Scrpted — Beyond the Studio: Rethinking Creative Collaboration in the Evolving Production Ecosystem",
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
    "title": "Welcome Remarks",
    "cap": null
  },
  {
    "id": "d2-key001",
    "day": 2,
    "room": "Airship",
    "title": "Fireside Chat: Modernizing Content Security in an era of change",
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
    "title": "Token Optimization: How to Plan and Track Your AI Costs",
    "cap": null
  },
  {
    "id": "d2-cre002",
    "day": 2,
    "room": "Airship",
    "title": "Greybox Shooting Workshop Read-Out: The Evolution of Green-Screen",
    "cap": null
  },
  {
    "id": "d2-glo009",
    "day": 2,
    "room": "Airship",
    "title": "Women in Technology Hollywood: The Human Side of AI Disruption",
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
    "title": "Making AI Disclosure Accessible Using Audio Indicators",
    "cap": null
  },
  {
    "id": "d2-sec010",
    "day": 2,
    "room": "Airship",
    "title": "Diary of an Agentic Attack: Dissecting the Agentic AI Workshop",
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
    "title": "Agents Unbound: Why agent swarms can’t be governed like people",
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
    "title": "Collective Defense: View from the Trenches",
    "cap": null
  },
  {
    "id": "d2-glo003",
    "day": 2,
    "room": "The Pitch",
    "title": "C2PA/Provenance Working Group: Charter Announcement and Next Steps",
    "cap": null
  },
  {
    "id": "d2-sec002",
    "day": 2,
    "room": "Airship",
    "title": "Live Sports: Real-Time Response to Global Challenges",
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
    "title": "Rebels with a cause: on the frontier of Creative AI",
    "cap": null
  },
  {
    "id": "d2-key004",
    "day": 2,
    "room": "Airship",
    "title": "Closing Keynote: Where Security Lives in the AI-Era Media Stack",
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
    if (type === 'survey') {
      return handleSurvey_(ss, clientToken, payload, nowPt);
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

function cleanText_(val, maxLen) {
  let s = String(val || '').replace(/\r\n/g, '\n').trim();
  if (s.length > maxLen) s = s.slice(0, maxLen);
  // Defuse spreadsheet formula injection on user-supplied free text.
  if (s && /^[=+\-@\t\r]/.test(s)) {
    s = "'" + s;
  }
  return s;
}

function handleSurvey_(ss, clientToken, payload, nowPt) {
  const verdict = Math.round(Number(payload.verdict));
  if (!isFinite(verdict) || verdict < 1 || verdict > 5) {
    return jsonOut_({ ok: false, error: 'invalid_verdict' });
  }
  const stoleIdea = cleanText_(payload.stoleIdea, 1500);
  const mulligan = cleanText_(payload.mulligan, 400);
  if (!stoleIdea || !mulligan) {
    return jsonOut_({ ok: false, error: 'missing_required_fields' });
  }
  const stoleIdeaNote = cleanText_(payload.stoleIdeaNote, 300);
  const mulliganNote = cleanText_(payload.mulliganNote, 300);
  const rawWgs = Array.isArray(payload.workingGroups) ? payload.workingGroups : [];
  const cleanWgs = [];
  for (let i = 0; i < rawWgs.length && cleanWgs.length < 8; i++) {
    const w = cleanText_(rawWgs[i], 80);
    if (w && cleanWgs.indexOf(w) === -1) cleanWgs.push(w);
  }
  const wgJoined = cleanWgs.join(', ');
  const contactName = cleanText_(payload.contactName, 120);
  const contactEmail = cleanText_(payload.contactEmail, 160);
  const wildcard2027 = cleanText_(payload.wildcard2027, 650);

  const sh = ensureSurveySheet_(ss);
  ensureSurveySummarySheet_(ss);

  const rowValues = [
    clientToken,
    nowPt,
    verdict,
    stoleIdea,
    stoleIdeaNote,
    mulligan,
    mulliganNote,
    wgJoined,
    contactName,
    contactEmail,
    wildcard2027,
  ];

  const lastRow = sh.getLastRow();
  let matchRow = -1;
  if (lastRow >= 2) {
    const tokens = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < tokens.length; i++) {
      if (String(tokens[i][0]) === clientToken) {
        matchRow = i + 2;
        break;
      }
    }
  }

  if (matchRow !== -1) {
    sh.getRange(matchRow, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    sh.appendRow(rowValues);
  }

  return jsonOut_({ ok: true, type: 'survey', updated: matchRow !== -1, updatedAt: nowPt });
}

function ensureSurveySheet_(ss) {
  let sh = ss.getSheetByName(SURVEY_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SURVEY_SHEET_NAME);
    const headers = [
      'ClientToken (Anon)',
      'Updated (PT)',
      'Q1 Verdict (1-5)',
      'Q2 Standout Session',
      'Q2 Shout-out Note',
      'Q3 Adjust Next Year',
      'Q3 Detail Note',
      'Q4 Working Groups',
      'Q4 Opt-in Name',
      'Q4 Opt-in Email',
      'Q5 2027 Advice / Wildcard',
    ];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#00577D')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    const widths = [120, 150, 115, 250, 260, 250, 260, 260, 160, 210, 340];
    for (let c = 0; c < widths.length; c++) {
      sh.setColumnWidth(c + 1, widths[c]);
    }
    sh.hideColumns(1);
  }
  return sh;
}

function ensureSurveySummarySheet_(ss) {
  let sh = ss.getSheetByName(SURVEY_SUMMARY_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SURVEY_SUMMARY_SHEET_NAME);
    const rows = [
      ['GC-SC 2026 LA Summit — Post-Event Survey Summary', 'Value'],
      ['Total Responses', `=COUNTA(${SURVEY_SHEET_NAME}!A2:A)`],
      ['Average Q1 Verdict (1-5)', `=IFERROR(AVERAGE(${SURVEY_SHEET_NAME}!C2:C), "")`],
      ['Working Group Opt-ins (with email)', `=COUNTIF(${SURVEY_SHEET_NAME}!J2:J, "<>")`],
      ['', ''],
      ['Q1 Verdict Breakdown', 'Count'],
      ['5 — Already have it on my calendar for 2027', `=COUNTIF(${SURVEY_SHEET_NAME}!C2:C, 5)`],
      ['4 — Seriously valuable', `=COUNTIF(${SURVEY_SHEET_NAME}!C2:C, 4)`],
      ['3 — Solid, glad I went', `=COUNTIF(${SURVEY_SHEET_NAME}!C2:C, 3)`],
      ['2 — Good moments, rough edges', `=COUNTIF(${SURVEY_SHEET_NAME}!C2:C, 2)`],
      ['1 — Send me the slides next time', `=COUNTIF(${SURVEY_SHEET_NAME}!C2:C, 1)`],
      ['', ''],
      ['Q3 What to Adjust Next Year', 'Count'],
      ['Logistics: Fewer workshops', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A14 & "*")`],
      ['Logistics: More workshops', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A15 & "*")`],
      ['Logistics: Longer days', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A16 & "*")`],
      ['Logistics: Shorter days', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A17 & "*")`],
      ['Content: More technical', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A18 & "*")`],
      ['Content: Less technical', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A19 & "*")`],
      ['Content: More community-specific sessions', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A20 & "*")`],
      ['Content: More broad appeal sessions', `=COUNTIF(${SURVEY_SHEET_NAME}!F2:F, "*" & A21 & "*")`],
      ['', ''],
      ['Q4 Working Group Demand', 'Count'],
      ['Collective Defense / ISAC', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A24 & "*")`],
      ['C2PA & Content Provenance', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A25 & "*")`],
      ['AI Security & Agentic Governance', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A26 & "*")`],
      ['Localization & Dubbing Standards', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A27 & "*")`],
      ['Live Sports Security', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A28 & "*")`],
      ['Just lurking for now', `=COUNTIF(${SURVEY_SHEET_NAME}!H2:H, "*" & A29 & "*")`],
      ['', ''],
      ['Q2 Standout Sessions (Top Voted)', 'Count'],
      [`=IFERROR(QUERY(ARRAYFORMULA(TRIM(TOCOL(SPLIT(FILTER(${SURVEY_SHEET_NAME}!D2:D, ${SURVEY_SHEET_NAME}!D2:D<>""), " | ", FALSE), 1))), "select Col1, count(Col1) where Col1 <> '' group by Col1 order by count(Col1) desc label Col1 '', count(Col1) ''", 0), "")`, ''],
    ];
    sh.getRange(1, 1, rows.length, 2).setValues(rows);
    sh.setColumnWidth(1, 460);
    sh.setColumnWidth(2, 110);
    const hdrRows = [1, 6, 13, 23, 31];
    for (let i = 0; i < hdrRows.length; i++) {
      sh.getRange(hdrRows[i], 1, 1, 2)
        .setFontWeight('bold')
        .setBackground('#00577D')
        .setFontColor('#FFFFFF');
    }
    sh.getRange('B3').setNumberFormat('0.00');
  }
  return sh;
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
  ensureSurveySheet_(ss);
  ensureSurveySummarySheet_(ss);
  const summary = ensureSummarySheet_(ss);
  seedSummaryRows_(summary);
  applyCapacityFormatting_(summary);
  CacheService.getScriptCache().remove(COUNTS_CACHE_KEY);
}
