/**
 * GC-SC 2026 Annual Summit — Anonymous Session Vote Collector
 *
 * Container-bound Google Apps Script for a dedicated Google Sheet (e.g. "GC-SC 2026 Session Votes").
 * Stores ZERO PII (no username, email, IP address, or User-Agent).
 * Uses a client-generated random UUID (voterToken) strictly so an attendee switching
 * thumbs-up <-> thumbs-down (or un-voting) updates their own row instead of double-counting.
 *
 * Deploy as Web App under an account that allows external access (e.g. gc-sc.org or personal Gmail):
 *   Execute as: Me
 *   Who has access: Anyone
 *
 * Copy the resulting https://script.google.com/macros/s/<ID>/exec URL into ../config.js.
 */

const RAW_SHEET_NAME = 'RawVotes';
const SUMMARY_SHEET_NAME = 'Summary';
const VALID_VOTES = { up: true, down: true, clear: true };
const SESSION_ID_RE = /^d[12]-[a-z0-9-]{2,40}$/i;
const TOKEN_RE = /^[a-z0-9-]{8,64}$/i;

function doGet() {
  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, service: 'gcsc-2026-votes' }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);

    const bodyText = e && e.postData && e.postData.contents ? String(e.postData.contents) : '';
    if (!bodyText || bodyText.length > 2048) {
      return jsonOut_({ ok: false, error: 'invalid_payload' });
    }

    const payload = JSON.parse(bodyText);
    const sessionId = String(payload.sessionId || '').trim().toLowerCase();
    const voterToken = String(payload.voterToken || '').trim();
    const vote = String(payload.vote || '').trim().toLowerCase();
    const day = Number(payload.day) === 2 ? 2 : 1;
    const room = sanitizeText_(payload.room, 40);
    const title = sanitizeText_(payload.title, 180);

    if (!SESSION_ID_RE.test(sessionId) || !TOKEN_RE.test(voterToken) || !VALID_VOTES[vote]) {
      return jsonOut_({ ok: false, error: 'invalid_fields' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const rawSheet = ensureRawSheet_(ss);
    const summarySheet = ensureSummarySheet_(ss);

    const compositeKey = sessionId + '|' + voterToken;
    const nowPt = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyy-MM-dd HH:mm:ss');

    const lastRow = rawSheet.getLastRow();
    let matchRow = -1;
    if (lastRow >= 2) {
      const keys = rawSheet.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < keys.length; i++) {
        if (String(keys[i][0]) === compositeKey) {
          matchRow = i + 2;
          break;
        }
      }
    }

    if (vote === 'clear') {
      if (matchRow !== -1) {
        rawSheet.deleteRow(matchRow);
      }
    } else if (matchRow !== -1) {
      rawSheet.getRange(matchRow, 6, 1, 2).setValues([[vote, nowPt]]);
    } else {
      rawSheet.appendRow([compositeKey, sessionId, day, room, title, vote, nowPt]);
    }

    ensureSummaryRow_(summarySheet, sessionId, day, room, title);

    return jsonOut_({ ok: true, sessionId: sessionId, vote: vote });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function sanitizeText_(val, maxLen) {
  let s = String(val || '').replace(/[\r\n\t]+/g, ' ').trim();
  // Neutralize spreadsheet formula injection characters if prefixed by a crafted request.
  if (/^[=+\-@]/.test(s)) {
    s = "'" + s;
  }
  return s.slice(0, maxLen);
}

function ensureRawSheet_(ss) {
  let sh = ss.getSheetByName(RAW_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(RAW_SHEET_NAME);
    const headers = ['VoteKey (Anon)', 'Session ID', 'Day', 'Room', 'Title', 'Vote', 'Updated (PT)'];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#034C6F')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.hideColumns(1);
  }
  return sh;
}

function ensureSummarySheet_(ss) {
  let sh = ss.getSheetByName(SUMMARY_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(SUMMARY_SHEET_NAME, 0);
    const headers = ['Session ID', 'Day', 'Room', 'Title', 'Thumbs Up', 'Thumbs Down', 'Total', '% Positive'];
    sh.getRange(1, 1, 1, headers.length).setValues([headers])
      .setFontWeight('bold')
      .setBackground('#034C6F')
      .setFontColor('#FFFFFF');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 110);
    sh.setColumnWidth(2, 55);
    sh.setColumnWidth(3, 110);
    sh.setColumnWidth(4, 380);
    sh.setColumnWidth(5, 95);
    sh.setColumnWidth(6, 105);
    sh.setColumnWidth(7, 75);
    sh.setColumnWidth(8, 95);
  }
  return sh;
}

function ensureSummaryRow_(sh, sessionId, day, room, title) {
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) {
      if (String(ids[i][0]).toLowerCase() === sessionId) {
        return;
      }
    }
  }
  const r = lastRow + 1;
  sh.getRange(r, 1, 1, 4).setValues([[sessionId, day, room, title]]);
  sh.getRange(r, 5).setFormula(`=COUNTIFS(${RAW_SHEET_NAME}!$B:$B, A${r}, ${RAW_SHEET_NAME}!$F:$F, "up")`);
  sh.getRange(r, 6).setFormula(`=COUNTIFS(${RAW_SHEET_NAME}!$B:$B, A${r}, ${RAW_SHEET_NAME}!$F:$F, "down")`);
  sh.getRange(r, 7).setFormula(`=E${r}+F${r}`);
  sh.getRange(r, 8).setFormula(`=IF(G${r}=0, "", E${r}/G${r})`).setNumberFormat('0%');
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * Optional one-time initializer — run manually from the Apps Script editor
 * to pre-create the Summary & RawVotes tabs before the summit starts.
 */
function initializeSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  ensureRawSheet_(ss);
  ensureSummarySheet_(ss);
}
