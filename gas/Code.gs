/**
 * 福智恆星經典背誦會考打卡工具 — Google Apps Script 雲端同步 API（v2.10）
 *
 * 版本歷程與功能說明：
 * - v2.10：新增 `delete_audio` 端點，刪除音檔時同步將 Google Drive 檔案移至垃圾桶；重新錄製／上傳／TTS 產檔時一併清理該進度殘留的舊音檔。
 * - v2.9：統計工作表自動移至試算表最後方並設定工作表標籤顏色、月統計日期欄寬 32px／年統計月份欄寬 64px、支援右側「合計遍數＋總字數」雙摘要欄與表格底色美化。
 * - v2.8：新增 `export_stats_sheet` 端點，自動產生各經典每日／每月誦讀遍數統計工作表（禁止覆蓋核心工作表）。
 * - v2.7：新增善行日誌存取密碼 `GOOD_DEEDS_API_TOKEN` 存於 ScriptProperties，由後端 POST 代轉驗證。
 * - v2.6：重新上傳音檔或重新 TTS 產檔成功後，自動將不再使用的舊音檔安全移至 Google Drive 垃圾桶。
 * - v2.5（資安強化）：
 *   1. 機密資訊改存伺服器端 ScriptProperties（不寫入試算表、絕不回傳明文給前端）：
 *      - GEMINI_API_KEY、AUDIO_DRIVE_FOLDER、GOOD_DEEDS_GAS_ID、GOOD_DEEDS_API_TOKEN、API_TOKEN
 *      - 首次執行自動搬移舊版 Settings 敏感欄位至 ScriptProperties 並從工作表清除；前端僅收布林狀態。
 *   2. 新增「存取通行碼（API_TOKEN）」驗證（設定後所有請求皆須透過 POST Body 帶入通行碼）。
 *   3. `get_audio` 強制白名單驗證（僅允許讀取 `Schedules.audio_file_id` 已登記之音訊檔），杜絕任意讀檔（IDOR）。
 *   4. 移除 Drive 公開分享（ANYONE_WITH_LINK），所有音檔維持 100% 私人存取；寫入試算表防範公式注入。
 *
 * 更新步驟（網址不變）：
 * 1. 開啟原本的 Google 試算表 →「擴充功能」→「Apps Script」。
 * 2. 全選覆蓋本檔案至 Code.gs 並按 Ctrl+S 儲存。
 * 3. 點右上角「部署」→「管理部署作業」→ 鉛筆（編輯）→ 版本選「建立新版本」→「部署」。
 */

const SHEET_SCHEDULES = 'Schedules';
const SHEET_LOGS = 'Logs';
const SHEET_BOOKS = 'Books';
const SHEET_SETTINGS = 'Settings';
const DEFAULT_AUDIO_FOLDER_NAME = '背誦會考音檔';

// ScriptProperties 機密鍵名（僅存於 GAS 伺服器端，絕不外洩給前端或工作表）
const PROP_API_TOKEN = 'API_TOKEN';
const PROP_GEMINI_KEY = 'GEMINI_API_KEY';
const PROP_AUDIO_FOLDER = 'AUDIO_DRIVE_FOLDER';
const PROP_GOOD_DEEDS_ID = 'GOOD_DEEDS_GAS_ID';
const PROP_GOOD_DEEDS_TOKEN = 'GOOD_DEEDS_API_TOKEN';

// 舊版若曾寫在 Settings 工作表的敏感鍵，首次同步會自動搬移至 ScriptProperties 並從工作表移除
const SENSITIVE_SETTING_KEYS = ['geminiApiKey', 'audioDriveFolder', 'goodDeedsGasId', 'goodDeedsToken'];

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
 * 手動執行一次以觸發 Google Drive 與外部 API（UrlFetchApp）授權
 */
function authorizeDrive() {
  DriveApp.getRootFolder().getName();
  try {
    UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  } catch (_) {}
  Logger.log('Google Drive 與外部連線授權成功！');
}

function getScriptProps_() {
  return PropertiesService.getScriptProperties();
}

function constantTimeEqual_(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * 驗證存取通行碼：
 * - 若尚未設定 API_TOKEN，放行（相容升級過渡期，並由前端提示建議設定）
 * - 若已設定 API_TOKEN，必須精準比對通過，否則拒絕
 */
function verifyAccessToken_(providedToken) {
  const expected = String(getScriptProps_().getProperty(PROP_API_TOKEN) || '').trim();
  if (!expected) return { ok: true, hasToken: false };
  if (!providedToken || !constantTimeEqual_(String(providedToken).trim(), expected)) {
    return { ok: false, hasToken: true, error: '存取通行碼錯誤或未填寫，請至「系統設定」輸入正確通行碼' };
  }
  return { ok: true, hasToken: true };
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

/**
 * 將舊版 Settings 工作表內的機密欄位自動搬移到 ScriptProperties，並從試算表清除明文
 */
function migrateSheetSecretsToProperties_(settingSheet) {
  const props = getScriptProps_();
  const lastRow = settingSheet.getLastRow();
  if (lastRow <= 1) return;

  const keyToProp = {
    geminiApiKey: PROP_GEMINI_KEY,
    audioDriveFolder: PROP_AUDIO_FOLDER,
    goodDeedsGasId: PROP_GOOD_DEEDS_ID
  };

  const rows = settingSheet.getRange(2, 1, lastRow - 1, SETTING_HEADERS.length).getValues();
  const keptRows = [];
  let changed = false;

  rows.forEach((r) => {
    const k = String(r[0] || '').trim();
    const v = String(r[1] || '').trim();
    if (keyToProp[k]) {
      changed = true;
      if (v && !props.getProperty(keyToProp[k])) {
        props.setProperty(keyToProp[k], v);
      }
      // 不保留敏感明文在工作表中
    } else if (k) {
      keptRows.push(r);
    }
  });

  if (changed) {
    settingSheet.getRange(2, 1, lastRow - 1, Math.max(settingSheet.getLastColumn(), SETTING_HEADERS.length)).clearContent();
    if (keptRows.length > 0) {
      settingSheet.getRange(2, 1, keptRows.length, SETTING_HEADERS.length).setValues(keptRows);
    }
  }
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

function normalizeGoodDeedsGasUrl_(raw) {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (/^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/i.test(val)) {
    return val;
  }
  if (/^[a-zA-Z0-9_-]{20,}$/.test(val)) {
    return `https://script.google.com/macros/s/${val}/exec`;
  }
  return '';
}

function getOrCreateAudioFolder_() {
  const folderInput = String(getScriptProps_().getProperty(PROP_AUDIO_FOLDER) || '').trim();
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
 * 防範試算表公式注入（Formula Injection）：將 = / + / - / @ 開頭字串轉為純文字安全值
 */
function sanitizeCellValue_(val) {
  if (typeof val !== 'string') return val;
  if (/^[=+\-@\t\r]/.test(val)) {
    return "'" + val;
  }
  return val;
}

/**
 * 檢查 file_id 是否屬於 Schedules 工作表登記的音檔白名單（防範 IDOR 任意讀檔）
 */
function isWhitelistedAudioFileId_(fileId) {
  if (!fileId) return false;
  const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
  const lastRow = schedSheet.getLastRow();
  if (lastRow <= 1) return false;
  const colIdx = SCHEDULE_HEADERS.indexOf('audio_file_id') + 1;
  if (colIdx <= 0) return false;
  const values = schedSheet.getRange(2, colIdx, lastRow - 1, 1).getValues();
  for (let i = 0; i < values.length; i++) {
    if (String(values[i][0] || '').trim() === fileId) {
      return true;
    }
  }
  return false;
}

function wrapPcmToWavBytes_(pcmBytes, sampleRate, numChannels, bitsPerSample) {
  const sr = sampleRate || 24000;
  const ch = numChannels || 1;
  const bps = bitsPerSample || 16;
  const byteRate = sr * ch * (bps / 8);
  const blockAlign = ch * (bps / 8);
  const dataSize = pcmBytes.length;
  const chunkSize = 36 + dataSize;

  function toSignedByte_(n) {
    const u = n & 0xff;
    return u > 127 ? u - 256 : u;
  }
  function pushStr_(arr, str) {
    for (let i = 0; i < str.length; i++) arr.push(toSignedByte_(str.charCodeAt(i)));
  }
  function pushUint32_(arr, v) {
    arr.push(toSignedByte_(v & 0xff));
    arr.push(toSignedByte_((v >> 8) & 0xff));
    arr.push(toSignedByte_((v >> 16) & 0xff));
    arr.push(toSignedByte_((v >> 24) & 0xff));
  }
  function pushUint16_(arr, v) {
    arr.push(toSignedByte_(v & 0xff));
    arr.push(toSignedByte_((v >> 8) & 0xff));
  }

  const header = [];
  pushStr_(header, 'RIFF');
  pushUint32_(header, chunkSize);
  pushStr_(header, 'WAVE');
  pushStr_(header, 'fmt ');
  pushUint32_(header, 16);
  pushUint16_(header, 1);
  pushUint16_(header, ch);
  pushUint32_(header, sr);
  pushUint32_(header, byteRate);
  pushUint16_(header, blockAlign);
  pushUint16_(header, bps);
  pushStr_(header, 'data');
  pushUint32_(header, dataSize);

  return header.concat(pcmBytes);
}

/**
 * 統一的拉取資料邏輯（只回傳非敏感設定＋機密欄位的布林「是否已設定」狀態）
 */
function handlePull_() {
  const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
  const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);
  const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);
  const settingSheet = getOrInitSheet_(SHEET_SETTINGS, SETTING_HEADERS);

  migrateSheetSecretsToProperties_(settingSheet);

  const schedules = readRowsAsObjects_(schedSheet, SCHEDULE_HEADERS);
  const logs = readRowsAsObjects_(logSheet, LOG_HEADERS);
  const books = readRowsAsObjects_(bookSheet, BOOK_HEADERS);
  const settingsRows = readRowsAsObjects_(settingSheet, SETTING_HEADERS);

  // 只輸出非敏感設定，徹底過濾任何機密欄位
  const settings = {};
  settingsRows.forEach((r) => {
    const k = String(r.key || '').trim();
    if (k && SENSITIVE_SETTING_KEYS.indexOf(k) === -1) {
      settings[k] = r.value;
    }
  });

  // 機密資訊只回傳「有沒有設定」的布林值，絕不回傳明文內容
  const props = getScriptProps_();
  const secretsStatus = {
    hasApiToken: Boolean(String(props.getProperty(PROP_API_TOKEN) || '').trim()),
    hasGeminiApiKey: Boolean(String(props.getProperty(PROP_GEMINI_KEY) || '').trim()),
    hasAudioDriveFolder: Boolean(String(props.getProperty(PROP_AUDIO_FOLDER) || '').trim()),
    hasGoodDeedsGasId: Boolean(String(props.getProperty(PROP_GOOD_DEEDS_ID) || '').trim()),
    hasGoodDeedsToken: Boolean(String(props.getProperty(PROP_GOOD_DEEDS_TOKEN) || '').trim())
  };

  return jsonResponse_({
    ok: true,
    version: '2.10',
    schedules,
    logs: logs.slice(-2000),
    books,
    settings,
    secretsStatus
  });
}

function handleGetAudio_(fileIdRaw) {
  const fileId = String(fileIdRaw || '').trim();
  if (!fileId) return jsonResponse_({ ok: false, error: '缺少 file_id' });

  // 強制白名單驗證：只能讀取 Schedules 內登記的音檔
  if (!isWhitelistedAudioFileId_(fileId)) {
    return jsonResponse_({ ok: false, error: '拒絕存取：此檔案不屬於已登記的背誦音檔' });
  }

  const file = DriveApp.getFileById(fileId);
  const blob = file.getBlob();
  const mime = String(blob.getContentType() || 'audio/mpeg');
  if (!/^audio\//i.test(mime) && mime !== 'application/octet-stream' && mime !== 'video/mp4' && mime !== 'video/webm') {
    return jsonResponse_({ ok: false, error: '拒絕存取：非允許的音訊檔案格式' });
  }

  const base64 = Utilities.base64Encode(blob.getBytes());
  return jsonResponse_({
    ok: true,
    file_id: file.getId(),
    file_name: file.getName(),
    mime_type: mime,
    base64
  });
}

/**
 * GET — 若未帶有效 token 且已啟用 API_TOKEN，一律拒絕；前端 v2.5 已改採 POST 傳遞 token 避免出現在網址中
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const auth = verifyAccessToken_(params.token || '');
    if (!auth.ok) {
      return jsonResponse_({ ok: false, auth_error: true, error: auth.error });
    }
    if (params.action === 'get_audio') {
      return handleGetAudio_(params.file_id);
    }
    return handlePull_();
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  }
}

/**
 * POST — 所有讀取、寫入、音檔、TTS、善行代轉皆可走 POST（token 放 Body，不進網址列與伺服器日誌）
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const auth = verifyAccessToken_(payload.token || '');
    if (!auth.ok) {
      return jsonResponse_({ ok: false, auth_error: true, error: auth.error });
    }

    if (payload.action === 'pull') {
      return handlePull_();
    }
    if (payload.action === 'get_audio') {
      return handleGetAudio_(payload.file_id);
    }
    if (payload.action === 'update_secrets') {
      return handleUpdateSecrets_(payload);
    }
    if (payload.action === 'good_deeds_checkin') {
      return handleGoodDeedsCheckin_(payload);
    }
    if (payload.action === 'upload_audio') {
      return handleUploadAudio_(payload);
    }
    if (payload.action === 'delete_audio') {
      return handleDeleteAudio_(payload);
    }
    if (payload.action === 'generate_tts') {
      return handleGenerateTts_(payload);
    }
    if (payload.action === 'export_stats_sheet') {
      return handleExportStatsSheet_(payload);
    }

    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const logSheet = getOrInitSheet_(SHEET_LOGS, LOG_HEADERS);
    const bookSheet = getOrInitSheet_(SHEET_BOOKS, BOOK_HEADERS);
    const settingSheet = getOrInitSheet_(SHEET_SETTINGS, SETTING_HEADERS);
    migrateSheetSecretsToProperties_(settingSheet);

    if (Array.isArray(payload.schedules) && payload.schedules.length > 0) {
      upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', payload.schedules);
    }

    if (Array.isArray(payload.books) && payload.books.length > 0) {
      upsertByKey_(bookSheet, BOOK_HEADERS, 'id', payload.books);
    }

    if (payload.settings && typeof payload.settings === 'object') {
      const nowIso = new Date().toISOString();
      // 嚴格只將非敏感設定寫入工作表，任何敏感鍵一律忽略
      const settingItems = Object.keys(payload.settings)
        .filter((k) => SENSITIVE_SETTING_KEYS.indexOf(k) === -1)
        .map((k) => ({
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

    return jsonResponse_({ ok: true, version: '2.10', syncedAt: new Date().toISOString() });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

/**
 * 安全更新伺服器端機密設定（僅存入 ScriptProperties，不寫入試算表、不回傳明文）
 */
function handleUpdateSecrets_(payload) {
  const props = getScriptProps_();
  const secrets = payload.secrets || {};

  function applySecret_(field, propKey, validator) {
    if (!(field in secrets)) return;
    const val = String(secrets[field] === null || secrets[field] === undefined ? '' : secrets[field]).trim();
    if (!val) {
      props.deleteProperty(propKey);
    } else {
      if (validator && !validator(val)) {
        throw new Error(`欄位 ${field} 格式不正確`);
      }
      props.setProperty(propKey, val);
    }
  }

  applySecret_('apiToken', PROP_API_TOKEN);
  applySecret_('geminiApiKey', PROP_GEMINI_KEY);
  applySecret_('audioDriveFolder', PROP_AUDIO_FOLDER);
  applySecret_('goodDeedsGasId', PROP_GOOD_DEEDS_ID, (v) => Boolean(normalizeGoodDeedsGasUrl_(v)));
  applySecret_('goodDeedsToken', PROP_GOOD_DEEDS_TOKEN);

  return jsonResponse_({
    ok: true,
    secretsStatus: {
      hasApiToken: Boolean(String(props.getProperty(PROP_API_TOKEN) || '').trim()),
      hasGeminiApiKey: Boolean(String(props.getProperty(PROP_GEMINI_KEY) || '').trim()),
      hasAudioDriveFolder: Boolean(String(props.getProperty(PROP_AUDIO_FOLDER) || '').trim()),
      hasGoodDeedsGasId: Boolean(String(props.getProperty(PROP_GOOD_DEEDS_ID) || '').trim()),
      hasGoodDeedsToken: Boolean(String(props.getProperty(PROP_GOOD_DEEDS_TOKEN) || '').trim())
    }
  });
}

/**
 * 由 GAS 後端代為呼叫「善行日誌」GAS（POST + 存取密碼 API_SECRET，前端完全不持有善行 GAS ID 或密碼）
 */
function handleGoodDeedsCheckin_(payload) {
  const props = getScriptProps_();
  const rawGd = String(props.getProperty(PROP_GOOD_DEEDS_ID) || '').trim();
  const gdToken = String(props.getProperty(PROP_GOOD_DEEDS_TOKEN) || '').trim();
  const url = normalizeGoodDeedsGasUrl_(rawGd);
  if (!url) {
    return jsonResponse_({ ok: false, skipped: true, error: '尚未設定善行日誌 GAS ID' });
  }

  const dateStr = String(payload.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return jsonResponse_({ ok: false, error: '日期格式需為 YYYY-MM-DD' });
  }
  const deedName = String(payload.deed_name || '背書').trim() || '背書';

  const resp = UrlFetchApp.fetch(url, {
    method: 'post',
    contentType: 'text/plain;charset=utf-8',
    payload: JSON.stringify({
      action: 'external_checkin',
      token: gdToken,
      source: 'recite-tracker',
      date: dateStr,
      deed_name: deedName,
      value: true
    }),
    muteHttpExceptions: true
  });

  const code = resp.getResponseCode();
  const json = JSON.parse(resp.getContentText() || '{}');
  if (code < 200 || code >= 300 || !json.ok) {
    const skipReason = Array.isArray(json.skipped) && json.skipped[0] && json.skipped[0].reason;
    return jsonResponse_({ ok: false, error: json.error || skipReason || `善行系統回應失敗（HTTP ${code}）` });
  }
  return jsonResponse_({ ok: true, date: dateStr, deedName, data: json });
}

function getScheduleAudioFileId_(schedSheet, scheduleId) {
  const lastRow = schedSheet.getLastRow();
  if (lastRow <= 1 || !scheduleId) return '';
  const idCol = SCHEDULE_HEADERS.indexOf('id') + 1;
  const audioCol = SCHEDULE_HEADERS.indexOf('audio_file_id') + 1;
  if (idCol <= 0 || audioCol <= 0) return '';
  const rows = schedSheet.getRange(2, 1, lastRow - 1, Math.max(idCol, audioCol)).getValues();
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][idCol - 1] || '').trim() === scheduleId) {
      return String(rows[i][audioCol - 1] || '').trim();
    }
  }
  return '';
}

function trashOldAudioFileIfUnused_(oldFileId, newFileId) {
  if (!oldFileId || oldFileId === newFileId) return '';
  if (isWhitelistedAudioFileId_(oldFileId)) return '';
  try {
    DriveApp.getFileById(oldFileId).setTrashed(true);
    return oldFileId;
  } catch (_) {
    return '';
  }
}

/**
 * 清理音檔資料夾中同一 scheduleId（前綴 `${scheduleId}_`）且已不再被任何進度引用的殘留舊音檔
 */
function trashUnusedSchedulePrefixFiles_(folder, scheduleId, keepFileId) {
  const trashed = [];
  if (!folder || !scheduleId) return trashed;
  const prefix = `${scheduleId}_`;
  try {
    const iter = folder.getFiles();
    while (iter.hasNext()) {
      const f = iter.next();
      const fid = f.getId();
      if (fid === keepFileId) continue;
      const fname = String(f.getName() || '');
      if (fname.indexOf(prefix) !== 0) continue;
      if (isWhitelistedAudioFileId_(fid)) continue;
      try {
        f.setTrashed(true);
        trashed.push(fid);
      } catch (_) {}
    }
  } catch (_) {}
  return trashed;
}

function clearScheduleAudioColumns_(schedSheet, scheduleId) {
  const lastRow = schedSheet.getLastRow();
  if (lastRow <= 1 || !scheduleId) return false;
  const idCol = SCHEDULE_HEADERS.indexOf('id') + 1;
  const fileIdCol = SCHEDULE_HEADERS.indexOf('audio_file_id') + 1;
  const fileNameCol = SCHEDULE_HEADERS.indexOf('audio_name') + 1;
  if (idCol <= 0 || fileIdCol <= 0 || fileNameCol <= 0) return false;
  const ids = schedSheet.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === scheduleId) {
      const rowNum = i + 2;
      schedSheet.getRange(rowNum, fileIdCol).setValue('');
      schedSheet.getRange(rowNum, fileNameCol).setValue('');
      return true;
    }
  }
  return false;
}

/**
 * 刪除指定進度之雲端音檔：清空 Schedules 登記欄位，並將 Google Drive 對應舊檔安全移至垃圾桶
 */
function handleDeleteAudio_(payload) {
  const scheduleId = String(payload.schedule_id || '').trim();
  if (!scheduleId) {
    return jsonResponse_({ ok: false, error: '缺少進度編號' });
  }

  const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
  const storedFileId = getScheduleAudioFileId_(schedSheet, scheduleId);
  clearScheduleAudioColumns_(schedSheet, scheduleId);

  const trashedIds = [];
  const primaryTrashed = trashOldAudioFileIfUnused_(storedFileId, '');
  if (primaryTrashed) trashedIds.push(primaryTrashed);

  try {
    const folder = getOrCreateAudioFolder_();
    const extraTrashed = trashUnusedSchedulePrefixFiles_(folder, scheduleId, '');
    extraTrashed.forEach((id) => {
      if (trashedIds.indexOf(id) === -1) trashedIds.push(id);
    });
  } catch (_) {}

  return jsonResponse_({
    ok: true,
    deleted: true,
    deleted_file_id: primaryTrashed || trashedIds[0] || '',
    deleted_count: trashedIds.length
  });
}

function handleUploadAudio_(payload) {
  const scheduleId = String(payload.schedule_id || '').trim();
  const base64 = String(payload.base64 || '');
  const mimeType = String(payload.mime_type || 'audio/mpeg');
  const rawName = String(payload.filename || `${scheduleId || 'audio'}.m4a`);

  if (!scheduleId || !base64) {
    return jsonResponse_({ ok: false, error: '缺少進度編號或音檔內容' });
  }
  if (!/^audio\//i.test(mimeType) && mimeType !== 'video/mp4' && mimeType !== 'video/webm') {
    return jsonResponse_({ ok: false, error: '僅允許上傳音訊格式檔案' });
  }

  const folder = getOrCreateAudioFolder_();
  const safeName = `${scheduleId}_${rawName.replace(/[\\/:*?"<>|]/g, '_')}`;
  const bytes = Utilities.base64Decode(base64);
  const blob = Utilities.newBlob(bytes, mimeType, safeName);
  const file = folder.createFile(blob);

  // 安全強化：不設定 ANYONE_WITH_LINK，維持 100% 私人檔案（僅由 GAS 以本人身分串流讀取）
  const fileId = file.getId();
  const fileName = rawName;
  let replacedFileId = '';

  const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
  const prevFileId = getScheduleAudioFileId_(schedSheet, scheduleId);

  if (payload.schedule_row && payload.schedule_row.id) {
    const row = Object.assign({}, payload.schedule_row, {
      audio_file_id: fileId,
      audio_name: fileName
    });
    upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', [row]);
    // 新檔建置並登記完成後，將不再被任何進度引用的舊音檔與同進度殘留舊檔安全移至 Google Drive 垃圾桶
    replacedFileId = trashOldAudioFileIfUnused_(prevFileId, fileId);
    trashUnusedSchedulePrefixFiles_(folder, scheduleId, fileId);
  }

  return jsonResponse_({
    ok: true,
    file_id: fileId,
    file_name: fileName,
    replaced_file_id: replacedFileId
  });
}

function handleGenerateTts_(payload) {
  const scheduleId = String(payload.schedule_id || '').trim();
  // 安全強化：從伺服器端 ScriptProperties 讀取 Gemini API Key，絕不由前端傳入或回傳
  const apiKey = String(getScriptProps_().getProperty(PROP_GEMINI_KEY) || '').trim();
  const rawText = String(payload.text || '').trim();
  const voiceName = String(payload.voice || 'Kore').trim() || 'Kore';
  const requestedModel = String(payload.model || 'gemini-2.5-flash-preview-tts').trim();
  const label = String(payload.label || scheduleId).replace(/[\\/:*?"<>|\s]+/g, '_');

  if (!scheduleId || !rawText) {
    return jsonResponse_({ ok: false, error: '缺少進度編號或朗讀原文' });
  }
  if (!apiKey) {
    return jsonResponse_({ ok: false, error: '尚未設定 Gemini API Key，請至「系統設定」儲存後再試' });
  }

  const cleanText = rawText.replace(/‧/g, '，');
  const ttsPrompt = [
    '請用沉穩、莊嚴、吐字清晰、節奏平緩的臺灣國語朗讀以下佛教經典原文。',
    '不要加入任何額外開場白、解釋或結語，只朗讀原文內容。',
    '常見佛學專詞讀音參考：般若讀「波惹」、阿闍黎讀「阿蛇梨」、薄伽梵讀「博茄飯」、瘥讀「差」、尸羅讀「師羅」、慼讀「七」、俱胝讀「居知」、踰繕那讀「余善那」、懱戾車讀「滅利車」、鼗鼓讀「桃鼓」、吽讀「轟」、毗那夜迦讀「皮那夜家」、摶食讀「團食」、阿耨多羅讀「阿諾多羅」。',
    '',
    cleanText
  ].join('\n');

  const safeRequestedModel = /^[a-zA-Z0-9._-]+$/.test(requestedModel) ? requestedModel : 'gemini-2.5-flash-preview-tts';
  const modelQueue = [safeRequestedModel, 'gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview']
    .filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  let inlineData = null;
  let lastError = 'Gemini TTS 呼叫失敗';
  let usedModel = requestedModel;

  for (let i = 0; i < modelQueue.length; i++) {
    const model = modelQueue[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const reqBody = {
      contents: [{ parts: [{ text: ttsPrompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: voiceName
            }
          }
        }
      }
    };

    // 使用 x-goog-api-key Header 傳遞金鑰，避免出現在 URL 查詢字串中
    const resp = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-goog-api-key': apiKey },
      payload: JSON.stringify(reqBody),
      muteHttpExceptions: true
    });
    const code = resp.getResponseCode();
    const json = JSON.parse(resp.getContentText() || '{}');

    if (code >= 200 && code < 300) {
      const parts = (json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts) || [];
      for (let p = 0; p < parts.length; p++) {
        const idata = parts[p].inlineData || parts[p].inline_data;
        if (idata && idata.data) {
          inlineData = idata;
          usedModel = model;
          break;
        }
      }
      if (inlineData) break;
      lastError = 'Gemini 未回傳音訊內容（原文可能過長或觸發限制）';
      break;
    } else {
      lastError = (json.error && json.error.message) || `Gemini API 錯誤（HTTP ${code}）`;
      if (code !== 404) break;
    }
  }

  if (!inlineData || !inlineData.data) {
    return jsonResponse_({ ok: false, error: lastError });
  }

  const rawMime = String(inlineData.mimeType || inlineData.mime_type || 'audio/L16;codec=pcm;rate=24000');
  const decodedBytes = Utilities.base64Decode(inlineData.data);

  const isAlreadyWav =
    rawMime.toLowerCase().indexOf('wav') >= 0 ||
    (decodedBytes.length >= 4 && decodedBytes[0] === 82 && decodedBytes[1] === 73 && decodedBytes[2] === 70 && decodedBytes[3] === 70);

  let finalBytes = decodedBytes;
  let finalMime = 'audio/wav';
  let ext = 'wav';

  if (!isAlreadyWav) {
    if (rawMime.toLowerCase().indexOf('mpeg') >= 0 || rawMime.toLowerCase().indexOf('mp3') >= 0) {
      finalMime = 'audio/mpeg';
      ext = 'mp3';
    } else {
      const rateMatch = rawMime.match(/rate=(\d+)/i);
      const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
      finalBytes = wrapPcmToWavBytes_(decodedBytes, sampleRate, 1, 16);
      finalMime = 'audio/wav';
      ext = 'wav';
    }
  }

  const folder = getOrCreateAudioFolder_();
  const displayName = `${label}_TTS.${ext}`;
  const driveFileName = `${scheduleId}_${displayName}`;
  const blob = Utilities.newBlob(finalBytes, finalMime, driveFileName);
  const file = folder.createFile(blob);

  // 安全強化：維持私人檔案，不設公開連結
  const fileId = file.getId();
  let replacedFileId = '';

  const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
  const prevFileId = getScheduleAudioFileId_(schedSheet, scheduleId);

  if (payload.schedule_row && payload.schedule_row.id) {
    const row = Object.assign({}, payload.schedule_row, {
      audio_file_id: fileId,
      audio_name: displayName
    });
    upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', [row]);
    // 新 TTS 音檔建置並登記完成後，將舊音檔與同進度殘留舊檔安全移至 Google Drive 垃圾桶
    replacedFileId = trashOldAudioFileIfUnused_(prevFileId, fileId);
    trashUnusedSchedulePrefixFiles_(folder, scheduleId, fileId);
  }

  return jsonResponse_({
    ok: true,
    file_id: fileId,
    file_name: displayName,
    mime_type: finalMime,
    base64: Utilities.base64Encode(finalBytes),
    model: usedModel,
    replaced_file_id: replacedFileId
  });
}

/**
 * 在試算表最後方自動產生或更新「各經典每日／每月誦讀遍數與總字數統計」報表工作表（含分頁標籤顏色與 32px 日期／月份欄寬）
 */
function handleExportStatsSheet_(payload) {
  const rawName = String(payload.sheet_name || '').trim();
  const safeName = rawName.replace(/[\\/?*[\]:]/g, '_').slice(0, 50) || '背誦統計表';
  const reserved = [SHEET_SCHEDULES, SHEET_LOGS, SHEET_BOOKS, SHEET_SETTINGS];
  if (reserved.indexOf(safeName) !== -1) {
    return jsonResponse_({ ok: false, error: '報表工作表名稱不可與系統核心工作表重複' });
  }

  const headers = Array.isArray(payload.headers) ? payload.headers : [];
  const dataRows = Array.isArray(payload.rows) ? payload.rows : [];
  const totalRow = Array.isArray(payload.total_row) ? payload.total_row : [];
  const summaryCols = Math.max(1, Math.min(2, Number(payload.summary_cols || 2)));
  const tabColorRaw = String(payload.tab_color || '').trim();
  const tabColor = /^#[0-9A-Fa-f]{6}$/.test(tabColorRaw) ? tabColorRaw : '#A94432';
  const periodColWidth = Math.max(24, Math.min(80, Number(payload.col_width || 32)));

  if (headers.length < 2) {
    return jsonResponse_({ ok: false, error: '報表欄位資料不完整' });
  }

  const title = sanitizeCellValue_(String(payload.title || safeName));
  const colCount = headers.length;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(safeName);
  if (!sheet) {
    // 直接建立在所有工作表的最後方
    sheet = ss.insertSheet(safeName, ss.getNumSheets());
  } else {
    sheet.clear();
  }

  // 確保工作表一定排在最後一個分頁位置，並套用工作表分頁顏色
  try {
    ss.setActiveSheet(sheet);
    ss.moveActiveSheet(ss.getNumSheets());
  } catch (_) {}
  try {
    sheet.setTabColor(tabColor);
  } catch (_) {}

  function normalizeRow_(arr) {
    const out = [];
    for (let i = 0; i < colCount; i++) {
      const v = i < arr.length ? arr[i] : '';
      if (v === '' || v === null || v === undefined) {
        out.push('');
      } else if (typeof v === 'number') {
        out.push(v);
      } else {
        out.push(sanitizeCellValue_(String(v)));
      }
    }
    return out;
  }

  const titleRow = [title];
  for (let i = 1; i < colCount; i++) titleRow.push('');

  const allRows = [titleRow, normalizeRow_(headers)];
  dataRows.forEach((r) => allRows.push(normalizeRow_(Array.isArray(r) ? r : [])));
  if (totalRow.length > 0) {
    allRows.push(normalizeRow_(totalRow));
  }

  sheet.getRange(1, 1, allRows.length, colCount).setValues(allRows);

  // 版面色彩美化、凍結與固定欄寬（月統計日期與年統計月份皆為 32px）
  try {
    sheet.setFrozenRows(2);
    sheet.setFrozenColumns(1);
    sheet.getRange(1, 1, 1, colCount).setFontWeight('bold').setFontSize(11).setBackground('#E8DDD0').setFontColor('#2B241E');
    sheet.getRange(2, 1, 1, colCount).setFontWeight('bold').setBackground('#F5EFE4').setFontColor('#2B241E').setHorizontalAlignment('center');
    sheet.getRange(2, 1, 1, 1).setHorizontalAlignment('left');

    if (allRows.length > 2) {
      sheet.getRange(3, 2, allRows.length - 2, colCount - 1).setHorizontalAlignment('center');
      // 交錯列淺色條紋提升橫向閱讀辨識度
      for (let r = 0; r < dataRows.length; r++) {
        if (r % 2 === 1) {
          sheet.getRange(3 + r, 1, 1, colCount).setBackground('#FAF7F2');
        }
      }
      // 右側摘要欄（合計遍數＋總字數）套用淡金底色與千分位數字格式
      const summaryStartCol = Math.max(2, colCount - summaryCols + 1);
      sheet.getRange(3, summaryStartCol, allRows.length - 2, summaryCols)
        .setBackground('#FBF4E6')
        .setFontWeight('bold')
        .setNumberFormat('#,##0');
    }

    if (totalRow.length > 0) {
      sheet.getRange(allRows.length, 1, 1, colCount)
        .setFontWeight('bold')
        .setBackground('#F3E4DF')
        .setFontColor('#7A2E20');
      const summaryStartCol = Math.max(2, colCount - summaryCols + 1);
      sheet.getRange(allRows.length, summaryStartCol, 1, summaryCols).setNumberFormat('#,##0');
    }

    sheet.getRange(2, 1, allRows.length - 1, colCount).setBorder(true, true, true, true, true, true, '#D9CFC1', SpreadsheetApp.BorderStyle.SOLID);

    const periodEndCol = Math.max(1, colCount - summaryCols);
    sheet.setColumnWidth(1, 170);
    for (let c = 2; c <= periodEndCol; c++) {
      sheet.setColumnWidth(c, periodColWidth);
    }
    for (let c = periodEndCol + 1; c <= colCount; c++) {
      sheet.setColumnWidth(c, 84);
    }
  } catch (_) {}

  let sheetUrl = '';
  try {
    sheetUrl = `${ss.getUrl()}#gid=${sheet.getSheetId()}`;
  } catch (_) {}

  return jsonResponse_({
    ok: true,
    sheet_name: safeName,
    sheet_url: sheetUrl,
    tab_color: tabColor,
    row_count: dataRows.length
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
    const rowArr = headers.map((h) => {
      const v = item[h] === undefined || item[h] === null ? '' : item[h];
      return sanitizeCellValue_(v);
    });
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
    headers.map((h) => {
      const v = item[h] === undefined || item[h] === null ? '' : item[h];
      return sanitizeCellValue_(v);
    })
  );
  sheet.getRange(2, 1, rows.length, headers.length).setValues(rows);
}
