/**
 * 福智恆星經典背誦會考打卡工具 — Google Apps Script 雲端同步 API（v1.9）
 *
 * 更新內容（v1.9）：
 * 1. 新增「Books」工作表：同步 18 項個人會考書目的熟背狀態（todo / doing / done）。
 * 2. 「Logs」工作表改為「每日每部書目一筆彙總（Upsert）」：
 *    同一天重複按 +1 / +5 只會更新當天該書目的總遍數與總字數，大幅減少資料筆數；
 *    拉取上限提高至 2,000 筆（約可涵蓋 2 年以上每日紀錄），完整支援年統計。
 *
 * 更新現有部署步驟（網址不變，手機與電腦免重設）：
 * 1. 開啟原本的 Google 試算表 →「擴充功能」→「Apps Script」。
 * 2. 全選覆蓋本檔案程式碼並按 Ctrl+S 儲存。
 * 3. 點右上角「部署」→「管理部署作業」→ 點目前部署右側的「鉛筆（編輯）」圖示。
 * 4. 「版本」下拉選單改選「建立新版本」→ 點「部署」完成！
 */

const SHEET_SCHEDULES = 'Schedules';
const SHEET_LOGS = 'Logs';
const SHEET_BOOKS = 'Books';

const SCHEDULE_HEADERS = [
  'id', 'book', 'section', 'target_date', 'type', 'content',
  'char_count', 'target_reps', 'total_reps', 'is_done', 'is_weak', 'note'
];

// 保留前 6 欄相容舊版，新增 chars（當日總誦讀字數）與 label（書目名稱）
const LOG_HEADERS = [
  'id', 'timestamp', 'schedule_id', 'delta', 'mode', 'note', 'chars', 'label'
];

const BOOK_HEADERS = [
  'id', 'name', 'category', 'chars', 'status', 'updated_at'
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
  } else {
    // 若既有工作表欄位較少（例如舊版 Logs 只有 6 欄），自動補齊新標題欄
    const curCols = sheet.getLastColumn();
    if (curCols < headers.length) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    }
  }
  return sheet;
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/**
 * GET ?action=pull — 從試算表讀取最新進度、每日書目打卡彙總與會考書目狀態
 */
function doGet(e) {
  try {
    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);
    const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);

    const schedules = readRowsAsObjects_(schedSheet, SCHEDULE_HEADERS);
    const logs = readRowsAsObjects_(logSheet, LOG_HEADERS);
    const books = readRowsAsObjects_(bookSheet, BOOK_HEADERS);

    return jsonResponse_({
      ok: true,
      version: '1.9',
      schedules,
      logs: logs.slice(-2000),
      books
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
    const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);

    if (Array.isArray(payload.schedules) && payload.schedules.length > 0) {
      upsertById_(schedSheet, SCHEDULE_HEADERS, payload.schedules);
    }

    if (Array.isArray(payload.books) && payload.books.length > 0) {
      upsertById_(bookSheet, BOOK_HEADERS, payload.books);
    }

    if (payload.action === 'full_sync' && Array.isArray(payload.logs)) {
      // 全量同步時以彙總後的每日書目紀錄重建 Logs，順便把舊版逐次 +1 的零碎列合併瘦身
      replaceAllRows_(logSheet, LOG_HEADERS, payload.logs);
    } else if (Array.isArray(payload.logs) && payload.logs.length > 0) {
      // 平常增量同步：依 id（DAY-YYYY-MM-DD-<書目>）更新同一列，不再每次 +1 新增一列
      upsertById_(logSheet, LOG_HEADERS, payload.logs);
    }

    return jsonResponse_({ ok: true, version: '1.9', syncedAt: new Date().toISOString() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function readRowsAsObjects_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return [];
  const colCount = Math.max(sheet.getLastColumn(), headers.length);
  const values = sheet.getRange(2, 1, lastRow - 1, colCount).getValues();
  return values.map((row) => {
    const obj = {};
    headers.forEach((h, i) => {
      obj[h] = i < row.length ? row[i] : '';
    });
    return obj;
  });
}

function upsertById_(sheet, headers, items) {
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
    if (!item || !item.id) return;
    const key = String(item.id);
    const rowArr = headers.map((h) =>
      item[h] === undefined || item[h] === null ? '' : item[h]
    );
    const rowNum = idToRow[key];
    if (rowNum) {
      sheet.getRange(rowNum, 1, 1, headers.length).setValues([rowArr]);
    } else {
      newRows.push(rowArr);
      idToRow[key] = lastRow + newRows.length;
    }
  });

  if (newRows.length > 0) {
    sheet.getRange(sheet.getLastRow() + 1, 1, newRows.length, headers.length).setValues(newRows);
  }
}

function replaceAllRows_(sheet, headers, items) {
  const lastRow = sheet.getLastRow();
  if (lastRow > 1) {
    sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), headers.length)).clearContent();
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  if (!items || items.length === 0) return;

  const rows = items.map((item) =>
    headers.map((h) => (item[h] === undefined || item[h] === null ? '' : item[h]))
  );
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}
