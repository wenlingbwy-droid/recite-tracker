/**
 * 福智恆星經典背誦會考打卡工具 — Google Apps Script 雲端同步 API
 *
 * 使用步驟：
 * 1. 建立一份新的 Google 試算表。
 * 2. 點選上方選單「擴充功能」→「Apps Script」，將本檔案完整貼入 Code.gs 並儲存。
 * 3. 點選右上角「部署」→「新增部署作業」→ 類型選「網路應用程式」：
 *    - 執行身分：我
 *    - 誰可以存取：所有人
 * 4. 複製產出的「網路應用程式網址」（結尾為 /exec），貼入背誦工具「書目・設定」頁面的 Google Sheets 雲端同步欄位即可！
 *    首次同步時會自動建立「Schedules」與「Logs」兩個工作表與標題列。
 */

const SHEET_SCHEDULES = 'Schedules';
const SHEET_LOGS = 'Logs';

const SCHEDULE_HEADERS = [
  'id', 'book', 'section', 'target_date', 'type', 'content',
  'char_count', 'target_reps', 'total_reps', 'is_done', 'is_weak', 'note'
];

const LOG_HEADERS = [
  'id', 'timestamp', 'schedule_id', 'delta', 'mode', 'note'
];

function getOrInitSheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * GET ?action=pull — 從試算表讀取最新進度與打卡流水帳
 */
function doGet(e) {
  try {
    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);

    const schedules = readRowsAsObjects_(schedSheet, SCHEDULE_HEADERS);
    const logs = readRowsAsObjects_(logSheet, LOG_HEADERS);

    return jsonResponse_({
      ok: true,
      schedules,
      logs: logs.slice(-500)
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

/**
 * POST — 接收前端防抖批次同步（action: 'sync' 或 'full_sync'）
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const payload = JSON.parse(e.postData.contents || '{}');
    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);

    if (Array.isArray(payload.schedules) && payload.schedules.length > 0) {
      upsertSchedules_(schedSheet, payload.schedules);
    }

    if (Array.isArray(payload.logs) && payload.logs.length > 0) {
      appendLogsDeduplicated_(logSheet, payload.logs);
    }

    return jsonResponse_({ ok: true, syncedAt: new Date().toISOString() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function readRowsAsObjects_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values.map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = row[i];
    });
    return obj;
  });
}

function upsertSchedules_(sheet, items) {
  const lastRow = sheet.getLastRow();
  const idToRow = {};

  if (lastRow > 1) {
    const existingIds = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    existingIds.forEach((r, idx) => {
      if (r[0]) idToRow[String(r[0])] = idx + 2;
    });
  }

  const newRows = [];
  items.forEach((item) => {
    const rowArr = SCHEDULE_HEADERS.map((h) =>
      item[h] === undefined || item[h] === null ? '' : item[h]
    );
    const rowNum = idToRow[String(item.id)];
    if (rowNum) {
      sheet.getRange(rowNum, 1, 1, SCHEDULE_HEADERS.length).setValues([rowArr]);
    } else {
      newRows.push(rowArr);
    }
  });

  if (newRows.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, SCHEDULE_HEADERS.length).setValues(newRows);
  }
}

function appendLogsDeduplicated_(sheet, logs) {
  const existingIds = new Set();
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    ids.forEach((r) => {
      if (r[0]) existingIds.add(String(r[0]));
    });
  }

  const toAppend = [];
  logs.forEach((log) => {
    const id = String(log.id || log.timestamp || '');
    if (id && existingIds.has(id)) return;
    existingIds.add(id);
    toAppend.push([
      id,
      log.timestamp || new Date().toISOString(),
      log.schedule_id || '',
      Number(log.delta || 1),
      log.mode || '看書讀',
      log.note || ''
    ]);
  });

  if (toAppend.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, toAppend.length, LOG_HEADERS.length).setValues(toAppend);
  }
}
