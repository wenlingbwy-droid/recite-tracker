/**
 * 福智恆星經典背誦會考打卡工具 — Google Apps Script 雲端同步 API（v2.4）
 *
 * 更新內容（v2.4）：
 * 1. 新增 Gemini TTS 產生音檔並存入 Google Drive（POST action=generate_tts）：
 *    呼叫 Gemini TTS API 將經文轉為自然國語人聲（含佛學古文讀音校正提示），
 *    自動封裝為標準 .wav 音檔存進您設定的 Google Drive 資料夾並綁定至該進度！
 * 2. 「Settings」工作表同步新增 geminiApiKey、ttsVoice、ttsModel。
 *
 * 更新步驟（網址不變）：
 * 1. 若先前有修改 appsscript.json 的 oauthScopes，請補上一行外部連線權限：
 *    "https://www.googleapis.com/auth/script.external_request"
 * 2. 全選覆蓋本檔案至 Code.gs 並按 Ctrl+S 儲存。
 * 3. 在上方函式下拉選單選「authorizeDrive」按「執行」，重新授予一次外部請求權限（若有跳出視窗）。
 * 4. 點右上角「部署」→「管理部署作業」→ 鉛筆（編輯）→ 版本選「建立新版本」→「部署」。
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
 * 手動執行一次以觸發 Google Drive 與外部 API（UrlFetchApp）授權
 */
function authorizeDrive() {
  DriveApp.getRootFolder().getName();
  try {
    UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  } catch (_) {}
  Logger.log('Google Drive 與外部連線授權成功！');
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
 * 將原始 16-bit signed little-endian PCM 位元組陣列封裝為標準 WAV（RIFF/WAVE）位元組陣列
 */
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
  pushUint16_(header, 1); // PCM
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
 * GET:
 * - ?action=get_audio&file_id=xxx : 讀取 Google Drive 音檔並以 Base64 回傳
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
      version: '2.4',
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
 * - action === 'generate_tts' : 呼叫 Gemini TTS 生成音檔並存入 Google Drive
 * - action === 'upload_audio' : 上傳音檔至指定 Google Drive 資料夾並更新 Schedules
 * - action === 'sync' / 'full_sync' : 同步進度、打卡彙總、書目狀態與系統設定
 */
function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const payload = JSON.parse((e && e.postData && e.postData.contents) || '{}');

    if (payload.action === 'upload_audio') {
      return handleUploadAudio_(payload);
    }
    if (payload.action === 'generate_tts') {
      return handleGenerateTts_(payload);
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

    return jsonResponse_({ ok: true, version: '2.2', syncedAt: new Date().toISOString() });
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

function handleGenerateTts_(payload) {
  const scheduleId = String(payload.schedule_id || '').trim();
  const apiKey = String(payload.api_key || '').trim();
  const rawText = String(payload.text || '').trim();
  const voiceName = String(payload.voice || 'Kore').trim() || 'Kore';
  const requestedModel = String(payload.model || 'gemini-2.5-flash-preview-tts').trim();
  const label = String(payload.label || scheduleId).replace(/[\\/:*?"<>|\s]+/g, '_');

  if (!scheduleId || !rawText) {
    return jsonResponse_({ ok: false, error: '缺少進度編號或朗讀原文' });
  }
  if (!apiKey) {
    return jsonResponse_({ ok: false, error: '請先至「系統設定」填入 Gemini API Key' });
  }

  // 將古文句讀符號「‧」轉為自然停頓「，」
  const cleanText = rawText.replace(/‧/g, '，');
  const ttsPrompt = [
    '請用沉穩、莊嚴、吐字清晰、節奏平緩的臺灣國語朗讀以下佛教經典原文。',
    '不要加入任何額外開場白、解釋或結語，只朗讀原文內容。',
    '常見佛學專詞讀音參考：般若讀「波惹」、阿闍黎讀「阿蛇梨」、薄伽梵讀「博茄飯」、瘥讀「差」、尸羅讀「師羅」、慼讀「七」、俱胝讀「居知」、踰繕那讀「余善那」、懱戾車讀「滅利車」、鼗鼓讀「桃鼓」、吽讀「轟」、毗那夜迦讀「皮那夜家」、摶食讀「團食」、阿耨多羅讀「阿諾多羅」。',
    '',
    cleanText
  ].join('\n');

  // 優先使用指定模型，若回傳 404 自動嘗試備援 TTS 模型
  const modelQueue = [requestedModel, 'gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview']
    .filter((m, idx, arr) => m && arr.indexOf(m) === idx);

  let inlineData = null;
  let lastError = 'Gemini TTS 呼叫失敗';
  let usedModel = requestedModel;

  for (let i = 0; i < modelQueue.length; i++) {
    const model = modelQueue[i];
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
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

    const resp = UrlFetchApp.fetch(endpoint, {
      method: 'post',
      contentType: 'application/json',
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

  // 若為原始 PCM (audio/L16 或開頭非 RIFF)，自動補上 44-byte WAV 檔頭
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

  const folder = getOrCreateAudioFolder_(payload.folder_id || '');
  const displayName = `${label}_TTS.${ext}`;
  const driveFileName = `${scheduleId}_${displayName}`;
  const blob = Utilities.newBlob(finalBytes, finalMime, driveFileName);
  const file = folder.createFile(blob);

  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (_) {}

  const fileId = file.getId();

  if (payload.schedule_row && payload.schedule_row.id) {
    const schedSheet = getOrInitSheet_(SHEET_SCHEDULES, SCHEDULE_HEADERS);
    const row = Object.assign({}, payload.schedule_row, {
      audio_file_id: fileId,
      audio_name: displayName
    });
    upsertByKey_(schedSheet, SCHEDULE_HEADERS, 'id', [row]);
  }

  // 一併回傳 base64 讓前端直接快取，產生完馬上按播放零等待！
  return jsonResponse_({
    ok: true,
    file_id: fileId,
    file_name: displayName,
    mime_type: finalMime,
    base64: Utilities.base64Encode(finalBytes),
    model: usedModel,
    folder_id: folder.getId()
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
