/**
 * 福智恆星經典背誦會考打卡工具 — Google Apps Script 雲端同步 API（v2.0）
 *
 * 更新內容（v2.0）：
 * 1. 新增「Settings」工作表：同步系統設定（每日預設目標遍數 defaultTargetReps、音檔雲端資料夾路徑 audioDriveFolder）。
 * 2. 「Schedules」工作表新增 audio_file_id、audio_name 欄位，記錄每個念誦進度綁定的音檔。
 * 3. 新增 Google Drive 音檔上傳（POST action=upload_audio）與安全讀取（GET action=get_audio），
 *    支援手機與網頁版跨裝置上傳音檔並流暢循環播放（1 / 5 / 10 次）。
 *
 * 更新現有部署步驟（網址不變，但因新增 Google Drive 權限，更新時請重新授予一次存取權）：
 * 1. 開啟原本的 Google 試算表 →「擴充功能」→「Apps Script」。
 * 2. 全選覆蓋本檔案程式碼並按 Ctrl+S 儲存。
 * 3. 點上方工具列「執行」先執行一次 authorizeDrive_ 函式（或在部署時授權），完成 Google Drive 存取授權。
 * 4. 點右上角「部署」→「管理部署作業」→ 點目前部署右側「鉛筆（編輯）」→ 版本改選「建立新版本」→「部署」。
 */

const SHEET_SCHEDULES = 'Schedules';
const SHEET_LOGS = 'Logs';
const SHEET_BOOKS = 'Books';
const SHEET_SETTINGS = 'Settings';
const DEFAULT_AUDIO_FOLDER_NAME = '背誦會考音檔';

const SCHEDULE_HEADERS = [
  'id', 'book', 'section', 'target_date', 'type', 'content',
  'char_count', 'target_reps', 'total_reps', 'is_done', 'is_weak', 'note',
  'audio_file_id', 'audio_name'
];

const LOG_HEADERS = [
  'id', 'timestamp', 'schedule_id', 'delta', 'mode', 'note', 'chars', 'label'
];

const BOOK_HEADERS = [
  'id', 'name', 'category', 'chars', 'status', 'updated_at'
];

const SETTING_HEADERS = [
  'key', 'value', 'updated_at'
];

/**
 * 首次更新 v2.0 時可在 Apps Script 編輯器手動按「執行」觸發 Google Drive 授權視窗
 */
function authorizeDrive_() {
  DriveApp.getRootFolder().getName();
  Logger.log('Google Drive 授權成功！');
}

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

function extractFolderId_(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (m && m[1]) return m[1];
  const m2 = s.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (m2 && m2[1]) return m2[1];
  return s;
}

function getOrCreateAudioFolder_(folderInput) {
  const folderId = extractFolderId_(folderInput);
  if (folderId) {
    try {
      return DriveApp.getFolderById(folderId);
    } catch (e) {
      throw new Error('找不到指定的 Google Drive 資料夾（請確認資料夾 ID 或連結正確且您有編輯權限）');
    }
  }
  const iter = DriveApp.getFoldersByName(DEFAULT_AUDIO_FOLDER_NAME);
  if (iter.hasNext()) {
    return iter.next();
  }
  return DriveApp.createFolder(DEFAULT_AUDIO_FOLDER_NAME);
}

/**
 * GET:
 * - ?action=get_audio&file_id=xxx : 讀取 Google Drive 音檔並以 Base64 回傳（避免 iOS/Safari 跨域與 Cookie 封鎖）
 * - ?action=pull (預設)           : 讀取 Schedules、Logs、Books、Settings
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (params.action === 'get_audio') {
      const fileId = String(params.file_id || '').trim();
      if (!fileId) return jsonResponse_({ ok: false, error: '缺少 file_id' });
      const file = DriveApp.getFileById(fileId);
      const blob = file.getBlob();
      const base64 = Utilities.base64Encode(blob.getBytes());
      return jsonResponse_({
        ok: true,
        file_id: file.getId(),
        file_name: file.getName(),
        mime_type: blob.getContentType() || 'audio/mpeg',
        base64
      });
    }

    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);
    const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);
    const settingSheet = getOrInitSheet_(SHEET_SETTINGS, SETTING_HEADERS);

    const schedules = readRowsAsObjects_(schedSheet, SCHEDULE_HEADERS);
    const logs = readRowsAsObjects_(logSheet, LOG_HEADERS);
    const books = readRowsAsObjects_(bookSheet, BOOK_HEADERS);
    const settingsRows = readRowsAsObjects_(settingSheet, SETTING_HEADERS);
    const settings = {};
    settingsRows.forEach((r) => {
      if (r.key) settings[String(r.key)] = r.value;
    });

    return jsonResponse_({
      ok: true,
      version: '2.0',
      schedules,
      logs: logs.slice(-2000),
      books,
      settings
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

/**
 * POST:
 * - action === 'upload_audio' : 上傳音檔至指定 Google Drive 資料夾並更新 Schedules
 * - action === 'sync' / 'full_sync' : 同步進度、打卡彙總、書目狀態與系統設定
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (payload.action === 'upload_audio') {
      return handleUploadAudio_(payload);
    }

    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);
    const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);
    const settingSheet = getOrInitSheet_(SHEET_SETTINGS, SETTING_HEADERS);

    if (Array.isArray(payload.schedules) && payload.schedules.length > 0) {
      upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', payload.schedules);
    }

    if (Array.isArray(payload.books) && payload.books.length > 0) {
      upsertByKey_(bookSheet, BOOK_HEADERS, 'id', payload.books);
    }

    if (payload.settings && typeof payload.settings === 'object') {
      const nowIso = new Date().toISOString();
      const settingItems = Object.keys(payload.settings).map((k) => ({
        key: k,
        value: payload.settings[k],
        updated_at: nowIso
      }));
      if (settingItems.length > 0) {
        upsertByKey_(settingSheet, SETTING_HEADERS, 'key', settingItems);
      }
    }

    if (payload.action === 'full_sync' && Array.isArray(payload.logs)) {
      replaceAllRows_(logSheet, LOG_HEADERS, payload.logs);
    } else if (Array.isArray(payload.logs) && payload.logs.length > 0) {
      upsertByKey_(logSheet, LOG_HEADERS, 'id', payload.logs);
    }

    return jsonResponse_({ ok: true, version: '2.0', syncedAt: new Date().toISOString() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

function handleUploadAudio_(payload) {
  const scheduleId = String(payload.schedule_id || '').trim();
  const base64 = String(payload.base64 || '');
  const mimeType = String(payload.mime_type || 'audio/mpeg');
  const rawName = String(payload.filename || `${scheduleId || 'audio'}.m4a`);

  if (!scheduleId || !base64) {
    return jsonResponse_({ ok: false, error: '缺少進度編號或音檔內容' });
  }

  const folder = getOrCreateAudioFolder_(payload.folder_id || '');
  const safeName = `${scheduleId}_${rawName.replace(/[\\/:*?"<>|]/g, '_')}`;
  const bytes = Utilities.base64Decode(base64);
  const blob = Utilities.newBlob(bytes, mimeType, safeName);
  const file = folder.createFile(blob);

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (_) {}

  const fileId = file.getId();
  const fileName = rawName;

  // 若前端一併傳來該筆進度快照，立即寫入 Schedules
  if (payload.schedule_row && payload.schedule_row.id) {
    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const row = Object.assign({}, payload.schedule_row, {
      audio_file_id: fileId,
      audio_name: fileName
    });
    upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', [row]);
  }

  return jsonResponse_({
    ok: true,
    file_id: fileId,
    file_name: fileName,
    folder_id: folder.getId(),
    folder_url: folder.getUrl()
  });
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

function upsertByKey_(sheet, headers, keyField, items) {
  const keyColIdx = headers.indexOf(keyField);
  if (keyColIdx < 0) return;

  const lastRow = sheet.getLastRow();
  const keyToRow = {};

  if (lastRow > 1) {
    const existingKeys = sheet.getRange(2, keyColIdx + 1, lastRow - 1, 1).getValues();
    existingKeys.forEach((r, idx) => {
      if (r[0] !== '' && r[0] !== null && r[0] !== undefined) {
        keyToRow[String(r[0])] = idx + 2;
      }
    });
  }

  const newRows = [];
  items.forEach((item) => {
    if (!item || item[keyField] === undefined || item[keyField] === null || item[keyField] === '') return;
    const key = String(item[keyField]);
    const rowArr = headers.map((h) =>
      item[h] === undefined || item[h] === null ? '' : item[h]
    );
    const rowNum = keyToRow[key];
    if (rowNum) {
      sheet.getRange(rowNum, 1, 1, headers.length).setValues([rowArr]);
    } else {
      newRows.push(rowArr);
      keyToRow[key] = lastRow + newRows.length;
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
