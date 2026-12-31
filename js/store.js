/**
 * 狀態管理、LocalStorage 持久化、樂觀更新＋防抖 GAS 雲端同步、CSV/JSON 匯出（v2.5 資安強化版）
 * - Logs 採「一本書目一天一筆彙總（DAY-YYYY-MM-DD-<書目>）」，大幅減少雲端筆數
 * - 支援會考書目狀態（Books 工作表）自動同步
 * - 機密資訊（Gemini Key、音檔資料夾、善行 GAS ID）僅存 GAS ScriptProperties，本機僅存布林狀態
 */

window.ReciteStore = (() => {
  const STORAGE_KEY = 'recite_tracker_state_v1';
  const SYNC_DEBOUNCE_MS = 2000;
  const SENSITIVE_LEGACY_KEYS = ['audioDriveFolder', 'geminiApiKey', 'goodDeedsGasId'];

  let syncTimer = null;
  let pendingScheduleIds = new Set();
  let pendingLogIds = new Set();
  let pendingBookIds = new Set();
  let pendingSettingsDirty = false;
  let lastPullAt = 0;
  let isPulling = false;
  let onSyncStateChange = () => {};

  function formatTimeHHMM(d = new Date()) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function getLocalDateStr(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function createDefaultState() {
    const booksStatus = {};
    window.ReciteData.PERSONAL_BOOKS.forEach((b) => {
      booksStatus[b.id] = b.defaultStatus;
    });
    return {
      version: 2,
      progress: {},        // scheduleId -> { total_reps, is_done, is_weak, note, updated_at }
      logs: [],            // 每日每書目彙總: [{ id: 'DAY-YYYY-MM-DD-GL', timestamp, date, schedule_id: 'GL', label, delta, mode, chars, note }]
      customSchedules: [], // 自訂背誦段落
      booksStatus,
      examRecords: [],     // [{ timestamp, label, limitSec, elapsedSec, deductions, passed }]
      pendingSync: { scheduleIds: [], logIds: [], bookIds: [], settingsDirty: false },
      cloudSecretsStatus: {
        hasApiToken: false,
        hasGeminiApiKey: false,
        hasAudioDriveFolder: false,
        hasGoodDeedsGasId: false,
        hasGoodDeedsToken: false
      },
      settings: {
        theme: 'light',
        fontSize: 22,
        defaultTargetReps: 10,
        haptic: true,
        gasUrl: '',
        apiToken: '',
        ttsVoice: 'Kore',
        ttsModel: 'gemini-2.5-flash-preview-tts',
        goodDeedsDeedName: '背書',
        goodDeedsChant35Name: '三十五佛懺',
        goodDeedsLastCheckedDate: '',
        goodDeedsPendingDates: [],
        goodDeedsSyncedDates: [],
        goodDeedsPendingEntries: [],
        goodDeedsSyncedEntries: [],
        activeBook: 'gl',
        startBook: 'last'
      }
    };
  }

  function stripSensitiveSettings(settingsObj) {
    const cleaned = { ...(settingsObj || {}) };
    let stripped = false;
    SENSITIVE_LEGACY_KEYS.forEach((k) => {
      if (k in cleaned) {
        delete cleaned[k];
        stripped = true;
      }
    });
    return { cleaned, stripped };
  }

  function loadRawState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      const { cleaned: cleanSettings, stripped } = stripSensitiveSettings(parsed.settings);
      const merged = {
        ...base,
        ...parsed,
        booksStatus: { ...base.booksStatus, ...(parsed.booksStatus || {}) },
        cloudSecretsStatus: { ...base.cloudSecretsStatus, ...(parsed.cloudSecretsStatus || {}) },
        settings: { ...base.settings, ...cleanSettings }
      };
      if (stripped) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(merged));
        } catch (_) {}
      }
      return merged;
    } catch (e) {
      console.error('Failed to load state:', e);
      return createDefaultState();
    }
  }

  let state = loadRawState();

  function getAllSchedules() {
    const glItems = window.ReciteData.DEFAULT_SCHEDULES.map((s) => ({ bookId: 'gl', ...s }));
    const rxlItems = window.ReciteDataRXL ? window.ReciteDataRXL.SCHEDULES : [];
    const xxbjItems = window.ReciteDataXXBJ ? window.ReciteDataXXBJ.SCHEDULES : [];
    const chantItems = window.ReciteDataChants ? window.ReciteDataChants.CHANTS : [];
    const customItems = (state.customSchedules || []).map((s) => ({ bookId: s.bookId || 'custom', ...s }));
    return [...glItems, ...rxlItems, ...xxbjItems, ...chantItems, ...customItems];
  }

  function getSchedulesByBook(bookId) {
    const all = getAllSchedules();
    if (!bookId || bookId === 'all') return all;
    if (bookId === 'gl') {
      return all.filter((s) => s.bookId === 'gl' || (s.isCustom && s.bookId !== 'chant'));
    }
    if (bookId === 'chant') {
      return all.filter((s) => s.bookId === 'chant');
    }
    return all.filter((s) => s.bookId === bookId);
  }

  function getScheduleById(id) {
    return getAllSchedules().find((s) => s.id === id) || null;
  }

  /**
   * 將任何進度或舊 schedule_id 對應為「書目層級」鍵值與名稱（一本書目一天彙總為一筆）
   */
  function resolveBookMeta(scheduleOrId) {
    const sched = typeof scheduleOrId === 'string' ? getScheduleById(scheduleOrId) : scheduleOrId;
    const sid = sched ? sched.id : String(scheduleOrId || '');
    if (sched) {
      if (sched.bookId === 'gl') return { key: 'GL', label: '《廣論》聽聞軌理' };
      if (sched.bookId === 'rxl') return { key: 'RXL', label: '《入菩薩行論》一～三品' };
      if (sched.bookId === 'xxbj') return { key: 'XXBJ', label: '《修心八偈》新譯版' };
      if (sched.bookId === 'chant') return { key: sched.id, label: sched.shortTitle || sched.section };
      const cleanBook = String(sched.book || sched.section || '自訂書目').trim();
      return { key: `CUSTOM-${cleanBook}`, label: cleanBook };
    }
    if (sid === 'GL' || sid.startsWith('LR-')) return { key: 'GL', label: '《廣論》聽聞軌理' };
    if (sid === 'RXL' || sid.startsWith('RXL-')) return { key: 'RXL', label: '《入菩薩行論》一～三品' };
    if (sid === 'XXBJ' || sid.startsWith('XXBJ-')) return { key: 'XXBJ', label: '《修心八偈》新譯版' };
    if (sid.startsWith('CHANT-')) {
      const ch = getScheduleById(sid);
      return { key: sid, label: ch ? (ch.shortTitle || ch.section) : sid };
    }
    if (sid.startsWith('CUSTOM-')) {
      return { key: sid, label: sid.replace(/^CUSTOM-/, '') || '自訂書目' };
    }
    return { key: sid || 'OTHER', label: sid || '其他書目' };
  }

  function isDailyAggregatedRow(row) {
    return Boolean(row && String(row.id || '').startsWith('DAY-'));
  }

  /**
   * 將混合的舊版逐次打卡（LOG-...）與新版每日彙總（DAY-...）安全壓縮成「每日每書目一筆」
   * 注意：同一 id 不重複累計；舊版 LOG 的 chars 為單次字數（乘以 delta），新版 DAY 的 chars 已為當日總字數
   */
  function compactLogsArray(rawLogs) {
    const seenRawIds = new Set();
    const byDayKey = new Map();

    (rawLogs || []).forEach((row) => {
      if (!row) return;
      const rawId = String(row.id || '');
      if (rawId && seenRawIds.has(rawId)) return;
      if (rawId) seenRawIds.add(rawId);

      const tsObj = row.timestamp ? new Date(row.timestamp) : null;
      const isoTs = tsObj && !isNaN(tsObj.getTime()) ? tsObj.toISOString() : String(row.timestamp || '');
      const dateStr = row.date || (tsObj && !isNaN(tsObj.getTime()) ? getLocalDateStr(tsObj) : isoTs.slice(0, 10));
      if (!dateStr || dateStr.length < 10) return;

      const delta = Number(row.delta || 0);
      const isDay = isDailyAggregatedRow(row);
      const bookMeta = resolveBookMeta(row.schedule_id);
      const dayId = `DAY-${dateStr}-${bookMeta.key}`;

      let totalCharsForRow = 0;
      if (isDay) {
        totalCharsForRow = Number(row.chars || 0);
      } else {
        const sched = getScheduleById(String(row.schedule_id || ''));
        const unitChars = Number(row.chars || (sched ? sched.char_count : 0) || 0);
        totalCharsForRow = delta * unitChars;
      }

      const existing = byDayKey.get(dayId);
      if (!existing) {
        byDayKey.set(dayId, {
          id: dayId,
          timestamp: isoTs || `${dateStr}T12:00:00.000Z`,
          date: dateStr,
          schedule_id: bookMeta.key,
          label: (isDay && row.label) ? String(row.label) : bookMeta.label,
          delta,
          mode: String(row.mode || '看書讀'),
          chars: totalCharsForRow,
          note: row.note ? String(row.note) : ''
        });
      } else {
        existing.delta += delta;
        existing.chars += totalCharsForRow;
        if (isoTs && isoTs > existing.timestamp) {
          existing.timestamp = isoTs;
          if (row.mode) existing.mode = String(row.mode);
        }
        if (row.note && !existing.note) existing.note = String(row.note);
      }
    });

    return Array.from(byDayKey.values())
      .map((item) => ({
        ...item,
        delta: Math.max(0, item.delta),
        chars: Math.max(0, item.chars)
      }))
      .filter((item) => item.delta > 0)
      .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state:', e);
    }
  }

  // 啟動時自動將舊版逐次 LOG 壓縮為每日每書目彙總，並還原離線待同步佇列
  if (Array.isArray(state.logs) && state.logs.some((l) => !isDailyAggregatedRow(l))) {
    state.logs = compactLogsArray(state.logs);
    state.version = 2;
    saveLocal();
  }
  if (state.pendingSync) {
    (state.pendingSync.scheduleIds || []).forEach((id) => pendingScheduleIds.add(id));
    (state.pendingSync.logIds || []).forEach((id) => pendingLogIds.add(id));
    (state.pendingSync.bookIds || []).forEach((id) => pendingBookIds.add(id));
    pendingSettingsDirty = Boolean(state.pendingSync.settingsDirty);
  }

  function persistPendingQueue() {
    state.pendingSync = {
      scheduleIds: Array.from(pendingScheduleIds),
      logIds: Array.from(pendingLogIds),
      bookIds: Array.from(pendingBookIds),
      settingsDirty: pendingSettingsDirty
    };
    saveLocal();
  }

  function getProgress(scheduleId) {
    const p = state.progress[scheduleId];
    return {
      total_reps: p ? Number(p.total_reps || 0) : 0,
      is_done: Boolean(p && p.is_done),
      is_weak: Boolean(p && p.is_weak),
      note: p && p.note ? p.note : '',
      audio_file_id: p && p.audio_file_id ? String(p.audio_file_id) : '',
      audio_name: p && p.audio_name ? String(p.audio_name) : '',
      updated_at: p ? p.updated_at : null
    };
  }

  function getTargetReps(schedule) {
    if (!schedule) return state.settings.defaultTargetReps || 10;
    if (schedule.bookId === 'gl' && schedule.type === '新進度') {
      return state.settings.defaultTargetReps || schedule.target_reps || 10;
    }
    return schedule.target_reps || 3;
  }

  function isValidGasUrl(url) {
    const val = String(url || '').trim();
    if (!val) return false;
    return /^https:\/\/script\.google\.com\/macros\/s\/[a-zA-Z0-9_-]+\/exec$/i.test(val);
  }

  function getSettings() {
    return state.settings;
  }

  function getCloudSecretsStatus() {
    return {
      hasApiToken: Boolean(state.cloudSecretsStatus && state.cloudSecretsStatus.hasApiToken),
      hasGeminiApiKey: Boolean(state.cloudSecretsStatus && state.cloudSecretsStatus.hasGeminiApiKey),
      hasAudioDriveFolder: Boolean(state.cloudSecretsStatus && state.cloudSecretsStatus.hasAudioDriveFolder),
      hasGoodDeedsGasId: Boolean(state.cloudSecretsStatus && state.cloudSecretsStatus.hasGoodDeedsGasId),
      hasGoodDeedsToken: Boolean(state.cloudSecretsStatus && state.cloudSecretsStatus.hasGoodDeedsToken)
    };
  }

  function applySecretsStatus(statusObj) {
    if (!statusObj || typeof statusObj !== 'object') return;
    state.cloudSecretsStatus = {
      hasApiToken: Boolean(statusObj.hasApiToken),
      hasGeminiApiKey: Boolean(statusObj.hasGeminiApiKey),
      hasAudioDriveFolder: Boolean(statusObj.hasAudioDriveFolder),
      hasGoodDeedsGasId: Boolean(statusObj.hasGoodDeedsGasId),
      hasGoodDeedsToken: Boolean(statusObj.hasGoodDeedsToken)
    };
  }

  function updateSettings(patch, opts = {}) {
    const { cleaned } = stripSensitiveSettings(patch);
    state.settings = { ...state.settings, ...cleaned };
    saveLocal();
    if (opts.syncToCloud) {
      queueCloudSync(null, null, null, true);
    }
    return state.settings;
  }

  function buildCloudSettingsPayload() {
    // 僅同步非敏感偏好設定；所有機密資訊皆透過 updateCloudSecrets 存於 GAS ScriptProperties
    return {
      defaultTargetReps: Number(state.settings.defaultTargetReps || 10),
      ttsVoice: String(state.settings.ttsVoice || 'Kore').trim(),
      ttsModel: String(state.settings.ttsModel || 'gemini-2.5-flash-preview-tts').trim(),
      goodDeedsDeedName: String(state.settings.goodDeedsDeedName || '背書').trim() || '背書',
      goodDeedsChant35Name: String(state.settings.goodDeedsChant35Name === undefined ? '三十五佛懺' : state.settings.goodDeedsChant35Name).trim()
    };
  }

  /**
   * 安全更新 GAS 伺服器端機密設定（存入 ScriptProperties，不回傳明文、不存 localStorage）
   */
  async function updateCloudSecrets(secretsObj) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url || !isValidGasUrl(url)) {
      return { ok: false, error: '請先設定有效的 Google Sheets 雲端同步網址（https://script.google.com/macros/s/.../exec）' };
    }
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'update_secrets',
          token: (state.settings.apiToken || '').trim(),
          secrets: secretsObj || {}
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || json.ok === false) {
        return { ok: false, auth_error: Boolean(json && json.auth_error), error: (json && json.error) || '雲端儲存機密設定失敗' };
      }
      if (json.secretsStatus) {
        applySecretsStatus(json.secretsStatus);
      }
      if (secretsObj && Object.prototype.hasOwnProperty.call(secretsObj, 'apiToken')) {
        state.settings.apiToken = String(secretsObj.apiToken || '').trim();
      }
      saveLocal();
      return { ok: true, secretsStatus: getCloudSecretsStatus() };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  let isFlushingGoodDeeds = false;

  function hasGoodDeedsBackendReady() {
    return Boolean(isValidGasUrl(state.settings.gasUrl) && getCloudSecretsStatus().hasGoodDeedsGasId);
  }

  function isChant35Schedule(scheduleOrId) {
    if (!scheduleOrId) return false;
    if (typeof scheduleOrId === 'string') {
      const s = scheduleOrId.trim();
      if (s === 'CHANT-02' || s.includes('三十五佛') || s.includes('35佛')) return true;
      const sched = getScheduleById(s);
      return sched ? isChant35Schedule(sched) : false;
    }
    const id = String(scheduleOrId.id || scheduleOrId.schedule_id || '').trim();
    if (id === 'CHANT-02') return true;
    const text = `${scheduleOrId.section || ''} ${scheduleOrId.shortTitle || ''} ${scheduleOrId.label || ''} ${scheduleOrId.book || ''}`;
    return /三十五佛|35佛/.test(text);
  }

  function getGoodDeedsPrimaryName() {
    return String(state.settings.goodDeedsDeedName || '背書').trim() || '背書';
  }

  function getGoodDeedsChant35Name() {
    if (state.settings.goodDeedsChant35Name === undefined) return '三十五佛懺';
    return String(state.settings.goodDeedsChant35Name || '').trim();
  }

  function getDeedNamesForSchedule(scheduleOrId) {
    const names = [getGoodDeedsPrimaryName()];
    if (isChant35Schedule(scheduleOrId)) {
      const c35 = getGoodDeedsChant35Name();
      if (c35 && !names.includes(c35)) {
        names.push(c35);
      }
    }
    return names;
  }

  function makeGoodDeedEntryKey(dateStr, deedName) {
    return `${dateStr}::${deedName}`;
  }

  function parseGoodDeedEntryKey(entryKey) {
    const idx = String(entryKey || '').indexOf('::');
    if (idx < 0) {
      return { dateStr: String(entryKey || '').slice(0, 10), deedName: getGoodDeedsPrimaryName() };
    }
    return {
      dateStr: entryKey.slice(0, idx),
      deedName: entryKey.slice(idx + 2) || getGoodDeedsPrimaryName()
    };
  }

  function ensureGoodDeedsArrays() {
    const primary = getGoodDeedsPrimaryName();
    if (!Array.isArray(state.settings.goodDeedsPendingDates)) {
      state.settings.goodDeedsPendingDates = [];
    }
    if (!Array.isArray(state.settings.goodDeedsSyncedDates)) {
      state.settings.goodDeedsSyncedDates = state.settings.goodDeedsLastCheckedDate
        ? [state.settings.goodDeedsLastCheckedDate]
        : [];
    }
    if (!Array.isArray(state.settings.goodDeedsPendingEntries)) {
      state.settings.goodDeedsPendingEntries = state.settings.goodDeedsPendingDates.map((d) =>
        makeGoodDeedEntryKey(d, primary)
      );
    }
    if (!Array.isArray(state.settings.goodDeedsSyncedEntries)) {
      state.settings.goodDeedsSyncedEntries = state.settings.goodDeedsSyncedDates.map((d) =>
        makeGoodDeedEntryKey(d, primary)
      );
    }
  }

  function syncLegacyGoodDeedsDateArrays() {
    const primary = getGoodDeedsPrimaryName();
    state.settings.goodDeedsPendingDates = Array.from(
      new Set(
        state.settings.goodDeedsPendingEntries
          .map((k) => parseGoodDeedEntryKey(k))
          .filter((it) => it.deedName === primary && /^\d{4}-\d{2}-\d{2}$/.test(it.dateStr))
          .map((it) => it.dateStr)
      )
    ).sort();
    state.settings.goodDeedsSyncedDates = Array.from(
      new Set(
        state.settings.goodDeedsSyncedEntries
          .map((k) => parseGoodDeedEntryKey(k))
          .filter((it) => it.deedName === primary && /^\d{4}-\d{2}-\d{2}$/.test(it.dateStr))
          .map((it) => it.dateStr)
      )
    ).sort().slice(-90);
  }

  function markGoodDeedsEntrySynced(dateStr, deedName) {
    ensureGoodDeedsArrays();
    const key = makeGoodDeedEntryKey(dateStr, deedName);
    state.settings.goodDeedsPendingEntries = state.settings.goodDeedsPendingEntries.filter((k) => k !== key);
    if (!state.settings.goodDeedsSyncedEntries.includes(key)) {
      state.settings.goodDeedsSyncedEntries.push(key);
      state.settings.goodDeedsSyncedEntries.sort();
      if (state.settings.goodDeedsSyncedEntries.length > 240) {
        state.settings.goodDeedsSyncedEntries = state.settings.goodDeedsSyncedEntries.slice(-240);
      }
    }
    syncLegacyGoodDeedsDateArrays();
    if (deedName === getGoodDeedsPrimaryName()) {
      if (!state.settings.goodDeedsLastCheckedDate || dateStr >= state.settings.goodDeedsLastCheckedDate) {
        state.settings.goodDeedsLastCheckedDate = dateStr;
      }
    }
    saveLocal();
  }

  function removeGoodDeedsPendingEntry(dateStr, deedName) {
    ensureGoodDeedsArrays();
    const key = makeGoodDeedEntryKey(dateStr, deedName);
    state.settings.goodDeedsPendingEntries = state.settings.goodDeedsPendingEntries.filter((k) => k !== key);
    syncLegacyGoodDeedsDateArrays();
    saveLocal();
  }

  /**
   * 將指定日期與善行項目加入待補送佇列並嘗試非同步送出（完全故障隔離，絕不拋錯影響背書打卡）
   */
  function queueGoodDeedsCheckin(dateStr = getLocalDateStr(), deedNameOrList = null) {
    try {
      const cleanDate = String(dateStr || '').trim().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return;
      if (!hasGoodDeedsBackendReady()) return;

      const rawList = Array.isArray(deedNameOrList)
        ? deedNameOrList
        : deedNameOrList
          ? [deedNameOrList]
          : [getGoodDeedsPrimaryName()];
      const deeds = Array.from(new Set(rawList.map((n) => String(n || '').trim()).filter(Boolean)));
      if (deeds.length === 0) return;

      ensureGoodDeedsArrays();
      let added = false;
      deeds.forEach((deedName) => {
        const key = makeGoodDeedEntryKey(cleanDate, deedName);
        if (state.settings.goodDeedsSyncedEntries.includes(key)) return;
        if (!state.settings.goodDeedsPendingEntries.includes(key)) {
          state.settings.goodDeedsPendingEntries.push(key);
          added = true;
        }
      });
      if (added) {
        state.settings.goodDeedsPendingEntries.sort();
        syncLegacyGoodDeedsDateArrays();
        saveLocal();
      }
      Promise.resolve(flushGoodDeedsQueue()).catch((err) => {
        console.warn('Good Deeds background flush ignored:', err);
      });
    } catch (err) {
      console.warn('Good Deeds queue ignored error:', err);
    }
  }

  /**
   * 透過主 GAS 後端代為呼叫「善行日誌」GAS 幫指定日期的項目打勾（絕不拋出未捕捉例外）
   */
  async function notifyGoodDeedsCheckin({ dateStr = getLocalDateStr(), deedName = null, force = false } = {}) {
    const url = (state.settings.gasUrl || '').trim();
    const targetDeed = String(deedName || getGoodDeedsPrimaryName()).trim() || getGoodDeedsPrimaryName();
    if (!isValidGasUrl(url)) {
      return { ok: false, skipped: true, isNetworkError: false, error: '尚未設定有效的 Google Sheets 雲端同步網址', deedName: targetDeed };
    }
    if (!getCloudSecretsStatus().hasGoodDeedsGasId) {
      return { ok: false, skipped: true, isNetworkError: false, error: '尚未設定善行日誌 GAS ID', deedName: targetDeed };
    }

    const cleanDate = String(dateStr || getLocalDateStr()).trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      return { ok: false, isNetworkError: false, error: '日期格式需為 YYYY-MM-DD', deedName: targetDeed };
    }

    ensureGoodDeedsArrays();
    const entryKey = makeGoodDeedEntryKey(cleanDate, targetDeed);
    if (!force && state.settings.goodDeedsSyncedEntries.includes(entryKey)) {
      return { ok: true, skipped: true, alreadyChecked: true, date: cleanDate, deedName: targetDeed };
    }

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'good_deeds_checkin',
          token: (state.settings.apiToken || '').trim(),
          date: cleanDate,
          deed_name: targetDeed
        })
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.isNetworkError = res.status >= 500 || res.status === 429;
        throw err;
      }
      const json = await res.json();
      if (!json || !json.ok) {
        const err = new Error((json && json.error) || '善行系統回應失敗');
        err.isNetworkError = false;
        throw err;
      }
      markGoodDeedsEntrySynced(cleanDate, targetDeed);
      return { ok: true, data: json, date: cleanDate, deedName: targetDeed };
    } catch (err) {
      const isNetworkError = err && typeof err.isNetworkError === 'boolean' ? err.isNetworkError : true;
      console.warn(`Good Deeds auto-checkin failed (${cleanDate} / ${targetDeed}):`, err);
      if (isNetworkError) {
        // 網路／離線問題才保留在佇列中，待恢復連線重試
        if (!state.settings.goodDeedsPendingEntries.includes(entryKey)) {
          state.settings.goodDeedsPendingEntries.push(entryKey);
          state.settings.goodDeedsPendingEntries.sort();
          syncLegacyGoodDeedsDateArrays();
          saveLocal();
        }
      } else {
        // 善行端回應明確業務錯誤（如項目名稱不符）時移出背景佇列，避免卡住其他項目或影響背書流程
        removeGoodDeedsPendingEntry(cleanDate, targetDeed);
      }
      return { ok: false, isNetworkError, error: (err && err.message) || '善行打卡失敗', date: cleanDate, deedName: targetDeed };
    }
  }

  /**
   * 逐筆補送離線善行打卡佇列（單一項目失敗不阻擋其他項目，且絕不拋錯）
   */
  async function flushGoodDeedsQueue() {
    if (!hasGoodDeedsBackendReady() || isFlushingGoodDeeds) return { ok: false, skipped: true, syncedCount: 0 };

    ensureGoodDeedsArrays();
    const pendingEntries = [...state.settings.goodDeedsPendingEntries];
    if (pendingEntries.length === 0) return { ok: true, syncedCount: 0 };

    isFlushingGoodDeeds = true;
    let syncedCount = 0;
    try {
      for (const entryKey of pendingEntries) {
        const { dateStr, deedName } = parseGoodDeedEntryKey(entryKey);
        const res = await notifyGoodDeedsCheckin({ dateStr, deedName, force: true });
        if (res.ok) {
          syncedCount += 1;
        } else if (res.isNetworkError) {
          break; // 仍處於離線／無法連線時停止，保留剩餘項目等下次重試
        }
        // 非網路錯誤（例如某善行名稱尚未建立）則略過該筆，繼續送其他善行項目（例如「背書」）
      }
      return { ok: true, syncedCount, remaining: state.settings.goodDeedsPendingEntries.length };
    } catch (err) {
      console.warn('flushGoodDeedsQueue error ignored:', err);
      return { ok: false, syncedCount, error: err.message };
    } finally {
      isFlushingGoodDeeds = false;
    }
  }

  /**
   * 掃描近 N 天有背書紀錄（含三十五佛懺）的日期，逐一補同步尚未打勾的善行項目
   */
  async function syncRecentLogsToGoodDeeds(daysBack = 31) {
    if (!isValidGasUrl(state.settings.gasUrl)) {
      return { ok: false, error: '請先設定 Google Sheets 雲端同步網址' };
    }
    if (!getCloudSecretsStatus().hasGoodDeedsGasId) {
      return { ok: false, error: '請先填入並儲存善行日誌 GAS ID' };
    }

    ensureGoodDeedsArrays();
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysBack);
    const cutoffStr = getLocalDateStr(cutoff);
    const primaryDeed = getGoodDeedsPrimaryName();
    const chant35Deed = getGoodDeedsChant35Name();

    const entrySet = new Set(state.settings.goodDeedsPendingEntries);
    const dailyMap = getDailyStatsMap();
    Object.keys(dailyMap).forEach((dateStr) => {
      if (dateStr < cutoffStr || dailyMap[dateStr].reps <= 0) return;
      const primaryKey = makeGoodDeedEntryKey(dateStr, primaryDeed);
      if (!state.settings.goodDeedsSyncedEntries.includes(primaryKey)) {
        entrySet.add(primaryKey);
      }
      if (chant35Deed && chant35Deed !== primaryDeed) {
        const has35 = (dailyMap[dateStr].logs || []).some(
          (l) => Number(l.delta || 0) > 0 && isChant35Schedule(l)
        );
        if (has35) {
          const c35Key = makeGoodDeedEntryKey(dateStr, chant35Deed);
          if (!state.settings.goodDeedsSyncedEntries.includes(c35Key)) {
            entrySet.add(c35Key);
          }
        }
      }
    });

    const targetEntries = Array.from(entrySet).sort();
    if (targetEntries.length === 0) {
      return { ok: true, syncedCount: 0, message: `近 ${daysBack} 天的背書與三十五佛紀錄皆已同步完成` };
    }

    let syncedCount = 0;
    const failedItems = [];
    for (const entryKey of targetEntries) {
      const { dateStr, deedName } = parseGoodDeedEntryKey(entryKey);
      const res = await notifyGoodDeedsCheckin({ dateStr, deedName, force: true });
      if (res.ok) {
        syncedCount += 1;
      } else {
        failedItems.push(`${dateStr} ${deedName}（${res.error}）`);
        if (res.isNetworkError) break;
      }
    }
    if (failedItems.length > 0) {
      return {
        ok: false,
        syncedCount,
        failedCount: failedItems.length,
        error: failedItems.slice(0, 2).join('；') + (failedItems.length > 2 ? ` 等 ${failedItems.length} 筆` : '')
      };
    }
    return { ok: true, syncedCount, entries: targetEntries };
  }

  function setSyncListener(fn) {
    onSyncStateChange = fn;
  }

  function emitSyncState(status, text) {
    onSyncStateChange({ status, text });
  }

  function buildBooksPayload(bookIds = null) {
    const nowIso = new Date().toISOString();
    return window.ReciteData.PERSONAL_BOOKS
      .filter((b) => !bookIds || bookIds.includes(b.id))
      .map((b) => ({
        id: b.id,
        name: b.name,
        category: b.category,
        chars: b.chars,
        status: state.booksStatus[b.id] || b.defaultStatus || 'todo',
        updated_at: nowIso
      }));
  }

  function queueCloudSync(scheduleId, logId, bookId, settingsChanged = false) {
    if (!state.settings.gasUrl) return;
    if (scheduleId) pendingScheduleIds.add(scheduleId);
    if (logId) pendingLogIds.add(logId);
    if (bookId) pendingBookIds.add(bookId);
    if (settingsChanged) pendingSettingsDirty = true;
    persistPendingQueue();

    emitSyncState('syncing', '待同步…');
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      flushCloudSync();
    }, SYNC_DEBOUNCE_MS);
  }

  async function flushCloudSync() {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) {
      emitSyncState('offline', '離線本機');
      return { ok: false, reason: 'no_url' };
    }

    const schedIdsToSend = Array.from(pendingScheduleIds);
    const logIdsToSend = Array.from(pendingLogIds);
    const bookIdsToSend = Array.from(pendingBookIds);
    const sendSettings = pendingSettingsDirty;
    pendingScheduleIds.clear();
    pendingLogIds.clear();
    pendingBookIds.clear();
    pendingSettingsDirty = false;
    persistPendingQueue();

    const schedulesPayload = schedIdsToSend
      .map((id) => {
        const s = getScheduleById(id);
        if (!s) return null;
        const p = getProgress(id);
        return {
          id: s.id,
          book: s.book,
          section: s.section,
          target_date: s.target_date,
          type: s.type,
          content: s.content || s.summary || '',
          char_count: s.char_count,
          target_reps: getTargetReps(s),
          total_reps: p.total_reps,
          is_done: p.is_done,
          is_weak: p.is_weak,
          note: p.note,
          audio_file_id: p.audio_file_id,
          audio_name: p.audio_name
        };
      })
      .filter(Boolean);

    const logsById = new Map((state.logs || []).map((l) => [l.id, l]));
    const logsPayload = logIdsToSend
      .map((id) => logsById.get(id))
      .filter(Boolean);

    const booksPayload = bookIdsToSend.length > 0 ? buildBooksPayload(bookIdsToSend) : [];
    const settingsPayload = sendSettings ? buildCloudSettingsPayload() : null;

    if (schedulesPayload.length === 0 && logsPayload.length === 0 && booksPayload.length === 0 && !settingsPayload) {
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    }

    emitSyncState('syncing', '同步中…');
    try {
      const bodyObj = {
        action: 'sync',
        token: (state.settings.apiToken || '').trim(),
        schedules: schedulesPayload,
        logs: logsPayload,
        books: booksPayload
      };
      if (settingsPayload) bodyObj.settings = settingsPayload;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(bodyObj)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json && json.ok === false) {
        const err = new Error(json.error || '雲端同步失敗');
        err.auth_error = Boolean(json.auth_error);
        throw err;
      }
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    } catch (err) {
      console.error('GAS sync failed:', err);
      schedIdsToSend.forEach((id) => pendingScheduleIds.add(id));
      logIdsToSend.forEach((id) => pendingLogIds.add(id));
      bookIdsToSend.forEach((id) => pendingBookIds.add(id));
      if (sendSettings) pendingSettingsDirty = true;
      persistPendingQueue();
      emitSyncState('error', err.auth_error ? '通行碼錯誤' : '同步待重試');
      return { ok: false, auth_error: Boolean(err.auth_error), error: err.message };
    }
  }

  async function syncAllToCloud() {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) return { ok: false, error: '尚未設定 GAS 網址' };
    if (!isValidGasUrl(url)) return { ok: false, error: 'GAS 網址格式必須為 https://script.google.com/macros/s/.../exec' };
    emitSyncState('syncing', '全量同步中…');
    try {
      state.logs = compactLogsArray(state.logs);
      const schedulesPayload = getAllSchedules().map((s) => {
        const p = getProgress(s.id);
        return {
          id: s.id,
          book: s.book,
          section: s.section,
          target_date: s.target_date,
          type: s.type,
          content: s.content || s.summary || '',
          char_count: s.char_count,
          target_reps: getTargetReps(s),
          total_reps: p.total_reps,
          is_done: p.is_done,
          is_weak: p.is_weak,
          note: p.note,
          audio_file_id: p.audio_file_id,
          audio_name: p.audio_name
        };
      });
      const booksPayload = buildBooksPayload();
      const settingsPayload = buildCloudSettingsPayload();

      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'full_sync',
          token: (state.settings.apiToken || '').trim(),
          schedules: schedulesPayload,
          logs: state.logs,
          books: booksPayload,
          settings: settingsPayload
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json && json.ok === false) {
        const err = new Error(json.error || '雲端全量同步失敗');
        err.auth_error = Boolean(json.auth_error);
        throw err;
      }
      pendingScheduleIds.clear();
      pendingLogIds.clear();
      pendingBookIds.clear();
      pendingSettingsDirty = false;
      persistPendingQueue();
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    } catch (err) {
      emitSyncState('error', err.auth_error ? '通行碼錯誤' : '同步失敗');
      return { ok: false, auth_error: Boolean(err.auth_error), error: err.message };
    }
  }

  async function pullFromCloud(options = {}) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) return { ok: false, error: '尚未設定 GAS 網址' };
    if (!isValidGasUrl(url)) return { ok: false, error: 'GAS 網址格式必須為 https://script.google.com/macros/s/.../exec' };
    if (isPulling) return { ok: false, reason: 'already_pulling' };

    isPulling = true;
    emitSyncState('syncing', options.isAuto ? '雲端同步中…' : '還原中…');
    try {
      // 改用 POST 傳遞 token，避免存取通行碼出現在 URL 查詢字串或伺服器紀錄中
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'pull',
          token: (state.settings.apiToken || '').trim()
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ok === false) {
        const err = new Error(data.error || '雲端回傳錯誤');
        err.auth_error = Boolean(data.auth_error);
        throw err;
      }

      let updatedCount = 0;
      if (Array.isArray(data.schedules)) {
        const existingCustomIds = new Set((state.customSchedules || []).map((c) => c.id));
        const builtInIds = new Set([
          ...window.ReciteData.DEFAULT_SCHEDULES.map((s) => s.id),
          ...(window.ReciteDataRXL ? window.ReciteDataRXL.SCHEDULES.map((s) => s.id) : []),
          ...(window.ReciteDataXXBJ ? window.ReciteDataXXBJ.SCHEDULES.map((s) => s.id) : []),
          ...(window.ReciteDataChants ? window.ReciteDataChants.CHANTS.map((s) => s.id) : [])
        ]);

        data.schedules.forEach((row) => {
          if (!row.id) return;
          const rowId = String(row.id);

          if (!builtInIds.has(rowId) && !existingCustomIds.has(rowId) && row.content) {
            const isChantRow = String(row.type || '') === '隨時複習' || String(row.book || '') === '常用隨誦';
            const rawDate = isChantRow ? '' : (String(row.target_date || '').slice(0, 10) || getLocalDateStr());
            const d = rawDate ? new Date(`${rawDate}T00:00:00`) : null;
            const wk = ['日', '一', '二', '三', '四', '五', '六'];
            const date_label = isChantRow
              ? '隨時複習'
              : (d && !isNaN(d.getTime())
                ? `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}（${wk[d.getDay()]}）`
                : rawDate);
            state.customSchedules.push({
              id: rowId,
              bookId: isChantRow ? 'chant' : 'custom',
              book: String(row.book || (isChantRow ? '常用隨誦' : '自訂書目')),
              section: String(row.section || '自訂段落'),
              shortTitle: String(row.section || row.book || '自訂隨誦'),
              subtitle: isChantRow ? '自訂全文' : '',
              stage: 99,
              target_date: rawDate,
              date_label,
              week_key: isChantRow ? 'CHANT' : `CUSTOM-${rawDate.slice(0, 7)}`,
              type: String(row.type || (isChantRow ? '隨時複習' : '自訂進度')),
              char_count: Number(row.char_count || 0),
              target_reps: Number(row.target_reps || (isChantRow ? 1 : 10)),
              content: String(row.content),
              blocks: isChantRow ? [{ paragraphs: String(row.content).split(/\n{2,}/) }] : undefined,
              isCustom: true
            });
            existingCustomIds.add(rowId);
          }

          if (pendingScheduleIds.has(rowId)) return;

          state.progress[rowId] = {
            total_reps: Number(row.total_reps || 0),
            is_done: row.is_done === true || row.is_done === 'TRUE' || row.is_done === 'true',
            is_weak: row.is_weak === true || row.is_weak === 'TRUE' || row.is_weak === 'true',
            note: row.note ? String(row.note) : '',
            audio_file_id: row.audio_file_id ? String(row.audio_file_id).trim() : '',
            audio_name: row.audio_name ? String(row.audio_name).trim() : '',
            updated_at: new Date().toISOString()
          };
          updatedCount++;
        });
      }

      // 還原雲端非敏感系統設定（絕不接收或存放任何機密欄位明文）
      if (data.settings && typeof data.settings === 'object' && !pendingSettingsDirty) {
        if (data.settings.defaultTargetReps !== undefined && data.settings.defaultTargetReps !== '') {
          const parsedReps = Number(data.settings.defaultTargetReps);
          if (!isNaN(parsedReps) && parsedReps >= 1 && parsedReps <= 100) {
            state.settings.defaultTargetReps = parsedReps;
          }
        }
        if (data.settings.ttsVoice) {
          state.settings.ttsVoice = String(data.settings.ttsVoice).trim();
        }
        if (data.settings.ttsModel) {
          state.settings.ttsModel = String(data.settings.ttsModel).trim();
        }
        if (data.settings.goodDeedsDeedName !== undefined && String(data.settings.goodDeedsDeedName).trim()) {
          state.settings.goodDeedsDeedName = String(data.settings.goodDeedsDeedName).trim();
        }
        if (data.settings.goodDeedsChant35Name !== undefined) {
          state.settings.goodDeedsChant35Name = String(data.settings.goodDeedsChant35Name || '').trim();
        }
      }

      // 接收機密設定的布林狀態（僅知道「有無設定」，前端不持有明文）
      if (data.secretsStatus && typeof data.secretsStatus === 'object') {
        applySecretsStatus(data.secretsStatus);
      }

      // 還原會考書目狀態（Books 工作表）
      if (Array.isArray(data.books)) {
        const validStatuses = new Set(['todo', 'doing', 'done']);
        data.books.forEach((row) => {
          if (!row.id) return;
          const bid = String(row.id);
          if (pendingBookIds.has(bid)) return;
          const st = String(row.status || '').trim();
          if (validStatuses.has(st)) {
            state.booksStatus[bid] = st;
          }
        });
      }

      // 還原並彙總打卡紀錄（相容舊版 LOG-... 與新版 DAY-...，雲端為準，保留未送出的本機 pendingLogIds）
      if (Array.isArray(data.logs) && data.logs.length > 0) {
        const cloudCompacted = compactLogsArray(data.logs);
        const mergedMap = new Map(cloudCompacted.map((l) => [l.id, l]));
        // 若有離線尚未送出的今日彙總列，保留本機最新狀態
        (state.logs || []).forEach((localRow) => {
          if (pendingLogIds.has(localRow.id)) {
            mergedMap.set(localRow.id, localRow);
          }
        });
        state.logs = Array.from(mergedMap.values()).sort((a, b) =>
          String(b.timestamp).localeCompare(String(a.timestamp))
        );
      }

      lastPullAt = Date.now();
      saveLocal();
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true, updatedCount };
    } catch (err) {
      console.error('GAS pull failed:', err);
      emitSyncState('error', err.auth_error ? '通行碼錯誤' : (options.isAuto ? '雲端離線' : '還原失敗'));
      return { ok: false, auth_error: Boolean(err.auth_error), error: err.message };
    } finally {
      isPulling = false;
    }
  }

  async function autoSyncFromCloud(minIntervalMs = 0) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url || !isValidGasUrl(url)) return { ok: false, reason: 'no_url' };
    if (minIntervalMs > 0 && Date.now() - lastPullAt < minIntervalMs) {
      return { ok: false, reason: 'fresh' };
    }
    if (syncTimer) {
      return { ok: false, reason: 'local_busy' };
    }
    if (pendingScheduleIds.size > 0 || pendingLogIds.size > 0 || pendingBookIds.size > 0 || pendingSettingsDirty) {
      const flushRes = await flushCloudSync();
      if (flushRes && flushRes.auth_error) return flushRes;
    }
    const pullRes = await pullFromCloud({ isAuto: true });
    if (pullRes && pullRes.ok) {
      flushGoodDeedsQueue();
    }
    return pullRes;
  }

  function recordRep(scheduleId, delta, modeLabel) {
    const sched = getScheduleById(scheduleId);
    if (!sched) return null;
    const prev = getProgress(scheduleId);
    const nextReps = Math.max(0, prev.total_reps + delta);
    const actualDelta = nextReps - prev.total_reps;
    if (actualDelta === 0) return prev;

    const now = new Date();
    const todayStr = getLocalDateStr(now);
    const updated = {
      ...prev,
      total_reps: nextReps,
      updated_at: now.toISOString()
    };
    state.progress[scheduleId] = updated;

    // 改為「一本書目一天一筆彙總（DAY-YYYY-MM-DD-<書目>）」
    const bookMeta = resolveBookMeta(sched);
    const dayId = `DAY-${todayStr}-${bookMeta.key}`;
    const charDelta = actualDelta * (sched.char_count || 0);

    let logEntry = state.logs.find((l) => l.id === dayId);
    if (logEntry) {
      logEntry.delta = Math.max(0, Number(logEntry.delta || 0) + actualDelta);
      logEntry.chars = Math.max(0, Number(logEntry.chars || 0) + charDelta);
      logEntry.timestamp = now.toISOString();
      logEntry.mode = modeLabel || logEntry.mode || '看書讀';
      logEntry.label = bookMeta.label;
      // 移至列表最前
      state.logs = [logEntry, ...state.logs.filter((l) => l.id !== dayId)];
    } else if (actualDelta > 0) {
      logEntry = {
        id: dayId,
        timestamp: now.toISOString(),
        date: todayStr,
        schedule_id: bookMeta.key,
        label: bookMeta.label,
        delta: actualDelta,
        mode: modeLabel || '看書讀',
        chars: Math.max(0, charDelta),
        note: ''
      };
      state.logs.unshift(logEntry);
    }

    if (state.logs.length > 2000) {
      state.logs = state.logs.slice(0, 2000);
    }

    saveLocal();
    queueCloudSync(scheduleId, logEntry ? logEntry.id : null, null);
    if (actualDelta > 0) {
      // 善行連動採完全非同步＋故障隔離：無論善行打卡成功或失敗，絕不影響背書打卡與雲端同步
      try {
        queueGoodDeedsCheckin(todayStr, getDeedNamesForSchedule(sched));
      } catch (err) {
        console.warn('Good Deeds checkin skipped:', err);
      }
    }
    return { progress: updated, log: logEntry };
  }

  function toggleDone(scheduleId) {
    const prev = getProgress(scheduleId);
    const updated = {
      ...prev,
      is_done: !prev.is_done,
      updated_at: new Date().toISOString()
    };
    state.progress[scheduleId] = updated;
    saveLocal();
    queueCloudSync(scheduleId, null, null);
    if (updated.is_done) {
      try {
        queueGoodDeedsCheckin(getLocalDateStr(), getDeedNamesForSchedule(scheduleId));
      } catch (err) {
        console.warn('Good Deeds checkin skipped:', err);
      }
    }
    return updated;
  }

  function toggleWeak(scheduleId) {
    const prev = getProgress(scheduleId);
    const updated = {
      ...prev,
      is_weak: !prev.is_weak,
      updated_at: new Date().toISOString()
    };
    state.progress[scheduleId] = updated;
    saveLocal();
    queueCloudSync(scheduleId, null, null);
    return updated;
  }

  function saveNote(scheduleId, noteText) {
    const prev = getProgress(scheduleId);
    const updated = {
      ...prev,
      note: noteText,
      updated_at: new Date().toISOString()
    };
    state.progress[scheduleId] = updated;
    saveLocal();
    queueCloudSync(scheduleId, null, null);
    return updated;
  }

  function saveAudioInfo(scheduleId, fileId, fileName) {
    const prev = getProgress(scheduleId);
    const updated = {
      ...prev,
      audio_file_id: String(fileId || '').trim(),
      audio_name: String(fileName || '').trim(),
      updated_at: new Date().toISOString()
    };
    state.progress[scheduleId] = updated;
    saveLocal();
    queueCloudSync(scheduleId, null, null);
    return updated;
  }

  function clearAudioInfo(scheduleId) {
    return saveAudioInfo(scheduleId, '', '');
  }

  function addCustomSchedule({ book, section, target_date, content, isChant }) {
    const cleanContent = content.trim();
    const chars = window.ReciteMask.countChineseChars(cleanContent);
    if (isChant) {
      const title = section.trim() ? `${book.trim()}（${section.trim()}）` : book.trim();
      const newItem = {
        id: `CHANT-CUSTOM-${Date.now()}`,
        bookId: 'chant',
        book: '常用隨誦',
        section: title,
        shortTitle: book.trim(),
        subtitle: section.trim() || '自訂全文',
        stage: 99,
        target_date: '',
        date_label: '隨時複習',
        week_key: 'CHANT',
        type: '隨時複習',
        char_count: chars,
        target_reps: 1,
        content: cleanContent,
        blocks: [{ paragraphs: cleanContent.split(/\n{2,}/) }],
        isCustom: true
      };
      state.customSchedules.push(newItem);
      saveLocal();
      queueCloudSync(newItem.id, null, null);
      return newItem;
    }

    const d = new Date(`${target_date}T00:00:00`);
    const weekDays = ['日', '一', '二', '三', '四', '五', '六'];
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const date_label = isNaN(d.getTime()) ? target_date : `${mm}/${dd}（${weekDays[d.getDay()]}）`;

    const newItem = {
      id: `CUSTOM-${Date.now()}`,
      bookId: 'custom',
      book: book.trim(),
      section: section.trim(),
      stage: 99,
      target_date,
      date_label,
      week_key: `CUSTOM-${target_date.slice(0, 7)}`,
      type: '自訂進度',
      char_count: chars,
      target_reps: state.settings.defaultTargetReps || 10,
      content: cleanContent,
      isCustom: true
    };
    state.customSchedules.push(newItem);
    saveLocal();
    queueCloudSync(newItem.id, null, null);
    return newItem;
  }

  function getTodayRepsForSchedule(scheduleId) {
    const todayStr = getLocalDateStr();
    const bookMeta = resolveBookMeta(scheduleId);
    const dayId = `DAY-${todayStr}-${bookMeta.key}`;
    const entry = (state.logs || []).find((l) => l.id === dayId);
    return entry ? Math.max(0, Number(entry.delta || 0)) : 0;
  }

  function getLastRecitedLabel(scheduleId) {
    const bookMeta = resolveBookMeta(scheduleId);
    const log = (state.logs || []).find(
      (l) => (l.schedule_id === bookMeta.key || l.schedule_id === scheduleId) && Number(l.delta || 0) > 0
    );
    if (!log || !log.timestamp) return '尚未紀錄';
    const d = new Date(log.timestamp);
    if (isNaN(d.getTime())) return '曾誦讀';
    const todayStr = getLocalDateStr();
    const logDate = getLocalDateStr(d);
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    if (logDate === todayStr) return `今日 ${hhmm}`;
    return `${d.getMonth() + 1}/${d.getDate()} ${hhmm}`;
  }

  function cycleBookStatus(bookId) {
    const order = ['todo', 'doing', 'done'];
    const cur = state.booksStatus[bookId] || 'todo';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    state.booksStatus[bookId] = next;
    saveLocal();
    queueCloudSync(null, null, bookId);
    return next;
  }

  function getBookEffectiveStatus(book) {
    if (book.linkedSection) {
      const items = getAllSchedules().filter(
        (s) => s.section === book.linkedSection && s.type === '新進度'
      );
      if (items.length > 0) {
        const doneCount = items.filter((s) => getProgress(s.id).is_done).length;
        const repSum = items.reduce((acc, s) => acc + getProgress(s.id).total_reps, 0);
        if (doneCount === items.length) return 'done';
        if (doneCount > 0 || repSum > 0) return 'doing';
      }
    }
    return state.booksStatus[book.id] || book.defaultStatus || 'todo';
  }

  function addExamRecord(record) {
    state.examRecords.unshift(record);
    if (state.examRecords.length > 50) {
      state.examRecords = state.examRecords.slice(0, 50);
    }
    saveLocal();
    return state.examRecords;
  }

  function getExamRecords() {
    return state.examRecords || [];
  }

  function getLogs() {
    return (state.logs || []).filter((l) => Number(l.delta || 0) > 0);
  }

  /**
   * 統計每日遍數（回傳 Map: 'YYYY-MM-DD' -> { reps, chars, logs }）
   */
  function getDailyStatsMap() {
    const map = {};
    (state.logs || []).forEach((log) => {
      const d = log.date || String(log.timestamp || '').slice(0, 10);
      if (!d) return;
      const reps = Number(log.delta || 0);
      if (reps <= 0) return;
      const chars = isDailyAggregatedRow(log)
        ? Number(log.chars || 0)
        : reps * Number(log.chars || 0);
      if (!map[d]) map[d] = { reps: 0, chars: 0, logs: [] };
      map[d].reps += reps;
      map[d].chars += chars;
      map[d].logs.push(log);
    });
    return map;
  }

  /**
   * 統計指定月份或年份的背誦資料（月統計 / 年統計）
   */
  function getPeriodStats(mode, year, monthIndex) {
    const isYear = mode === 'year';
    const prefix = isYear
      ? `${year}-`
      : `${year}-${String(monthIndex + 1).padStart(2, '0')}-`;

    const dailyMap = {};
    const bookTotals = {};
    const monthlyTotals = Array.from({ length: 12 }, (_, i) => ({
      month: i + 1,
      reps: 0,
      chars: 0,
      daySet: new Set()
    }));

    (state.logs || []).forEach((log) => {
      const dateStr = log.date || String(log.timestamp || '').slice(0, 10);
      if (!dateStr || !dateStr.startsWith(prefix)) return;

      const reps = Number(log.delta || 0);
      if (reps <= 0) return;
      const chars = isDailyAggregatedRow(log)
        ? Number(log.chars || 0)
        : reps * Number(log.chars || 0);

      if (!dailyMap[dateStr]) dailyMap[dateStr] = { reps: 0, chars: 0 };
      dailyMap[dateStr].reps += reps;
      dailyMap[dateStr].chars += chars;

      const mIdx = Number(dateStr.slice(5, 7)) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        monthlyTotals[mIdx].reps += reps;
        monthlyTotals[mIdx].chars += chars;
        monthlyTotals[mIdx].daySet.add(dateStr);
      }

      const bookMeta = resolveBookMeta(log.schedule_id);
      const bookLabel = bookMeta.key.startsWith('CHANT-') ? '常用隨誦' : (log.label || bookMeta.label);
      if (!bookTotals[bookLabel]) bookTotals[bookLabel] = { name: bookLabel, reps: 0, chars: 0 };
      bookTotals[bookLabel].reps += reps;
      bookTotals[bookLabel].chars += chars;
    });

    let activeDays = 0;
    let totalReps = 0;
    let totalChars = 0;
    Object.values(dailyMap).forEach((v) => {
      if (v.reps > 0) {
        activeDays++;
        totalReps += v.reps;
      }
      if (v.chars > 0) totalChars += v.chars;
    });

    const months = monthlyTotals.map((m) => ({
      month: m.month,
      reps: Math.max(0, m.reps),
      chars: Math.max(0, m.chars),
      days: m.daySet.size
    }));

    const byBook = Object.values(bookTotals)
      .filter((b) => b.reps > 0)
      .sort((a, b) => b.reps - a.reps);

    return {
      mode: isYear ? 'year' : 'month',
      year,
      month: monthIndex + 1,
      activeDays,
      totalReps,
      totalChars,
      months,
      byBook
    };
  }

  function getStreak() {
    const daily = getDailyStatsMap();
    const today = new Date();
    let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    if (!daily[getLocalDateStr(cursor)] || daily[getLocalDateStr(cursor)].reps <= 0) {
      cursor.setDate(cursor.getDate() - 1);
    }

    let streak = 0;
    while (true) {
      const key = getLocalDateStr(cursor);
      if (daily[key] && daily[key].reps > 0) {
        streak++;
        cursor.setDate(cursor.getDate() - 1);
      } else {
        break;
      }
    }
    return streak;
  }

  function getOverallStats() {
    const daily = getDailyStatsMap();
    const todayKey = getLocalDateStr();
    const todayReps = daily[todayKey] ? Math.max(0, daily[todayKey].reps) : 0;

    let totalReps = 0;
    let totalChars = 0;
    Object.values(daily).forEach((v) => {
      if (v.reps > 0) totalReps += v.reps;
      if (v.chars > 0) totalChars += v.chars;
    });

    const newSchedules = window.ReciteData.DEFAULT_SCHEDULES.filter((s) => s.type === '新進度');
    let masteredChars = 0;
    let doneDays = 0;
    newSchedules.forEach((s) => {
      if (getProgress(s.id).is_done) {
        masteredChars += s.char_count;
        doneDays++;
      }
    });

    const target = new Date(`${window.ReciteData.EXAM_TARGET_DATE}T23:59:59`);
    const now = new Date();
    const daysLeft = Math.max(0, Math.ceil((target - now) / (1000 * 60 * 60 * 24)));

    const rxlAll = window.ReciteDataRXL ? window.ReciteDataRXL.SCHEDULES : [];
    const rxlDoneCount = rxlAll.filter((s) => getProgress(s.id).is_done).length;
    const rxlStage1All = rxlAll.filter((s) => s.stage === 1 && s.type === '逐日細檢');
    const rxlStage1Done = rxlStage1All.filter((s) => getProgress(s.id).is_done).length;
    const rxlTarget = new Date(`${(window.ReciteDataRXL && window.ReciteDataRXL.TARGET_DATE) || '2027-06-30'}T23:59:59`);
    const rxlDaysLeft = Math.max(0, Math.ceil((rxlTarget - now) / (1000 * 60 * 60 * 24)));

    const xxbjAll = window.ReciteDataXXBJ ? window.ReciteDataXXBJ.SCHEDULES : [];
    const xxbjDoneCount = xxbjAll.filter((s) => getProgress(s.id).is_done).length;
    const xxbjTarget = new Date(`${(window.ReciteDataXXBJ && window.ReciteDataXXBJ.TARGET_DATE) || '2027-01-31'}T23:59:59`);
    const xxbjDaysLeft = Math.max(0, Math.ceil((xxbjTarget - now) / (1000 * 60 * 60 * 24)));

    return {
      streak: getStreak(),
      todayReps,
      totalReps,
      totalChars,
      masteredChars,
      doneDays,
      daysLeft,
      rxlDoneCount,
      rxlTotalCount: rxlAll.length,
      rxlStage1Done,
      rxlStage1Total: rxlStage1All.length,
      rxlDaysLeft,
      xxbjDoneCount,
      xxbjTotalCount: xxbjAll.length,
      xxbjDaysLeft
    };
  }

  function exportJSON() {
    // 匯出備份時排除存取通行碼與機密設定，避免備份檔外流憑證
    const safeSettings = { ...state.settings };
    delete safeSettings.apiToken;
    SENSITIVE_LEGACY_KEYS.forEach((k) => delete safeSettings[k]);
    return JSON.stringify({ ...state, settings: safeSettings }, null, 2);
  }

  function importJSON(raw) {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.progress) {
      throw new Error('檔案格式不正確，請選擇本工具匯出的 JSON 備份檔');
    }
    const base = createDefaultState();
    const { cleaned: cleanSettings } = stripSensitiveSettings(parsed.settings);
    // 保留本機目前的 apiToken（若匯入檔未提供）
    const curApiToken = state.settings && state.settings.apiToken ? state.settings.apiToken : '';
    delete cleanSettings.apiToken;
    state = {
      ...base,
      ...parsed,
      logs: compactLogsArray(parsed.logs || []),
      booksStatus: { ...base.booksStatus, ...(parsed.booksStatus || {}) },
      cloudSecretsStatus: { ...base.cloudSecretsStatus, ...(parsed.cloudSecretsStatus || {}) },
      settings: { ...base.settings, ...cleanSettings, apiToken: curApiToken }
    };
    saveLocal();
    return state;
  }

  function csvEscape(val) {
    let str = String(val === undefined || val === null ? '' : val);
    // 防範試算表 CSV 公式注入（Formula Injection）
    if (/^[=+\-@\t\r]/.test(str)) {
      str = `'${str}`;
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  }

  function exportSchedulesCSV() {
    const header = [
      'id', 'book', 'section', 'target_date', 'type', 'content',
      'char_count', 'target_reps', 'total_reps', 'is_done', 'is_weak', 'note'
    ];
    const rows = getAllSchedules().map((s) => {
      const p = getProgress(s.id);
      return [
        s.id, s.book, s.section, s.target_date, s.type,
        s.content || s.summary || '', s.char_count, getTargetReps(s),
        p.total_reps, p.is_done, p.is_weak, p.note
      ].map(csvEscape).join(',');
    });
    return '\uFEFF' + [header.join(','), ...rows].join('\r\n');
  }

  /**
   * 產生「列＝有紀錄的經典、欄＝日期(1..31)或月份(1月..12月)＋總遍數＋總字數」的交叉統計矩陣
   */
  function getPeriodMatrix(mode, year, monthIndex) {
    const isYear = mode === 'year';
    const colCount = isYear ? 12 : new Date(year, monthIndex + 1, 0).getDate();
    const prefix = isYear
      ? `${year}-`
      : `${year}-${String(monthIndex + 1).padStart(2, '0')}-`;

    // 月統計欄位不寫「日」（直接 1, 2, ..., 31）；年統計為 1月, 2月, ..., 12月
    const columns = Array.from({ length: colCount }, (_, i) => (isYear ? `${i + 1}月` : String(i + 1)));
    const rowMap = new Map(); // classicName -> { name, values: number[], total, totalChars }
    const colTotals = Array(colCount).fill(0);
    let grandTotal = 0;
    let grandChars = 0;

    (state.logs || []).forEach((log) => {
      const dateStr = log.date || String(log.timestamp || '').slice(0, 10);
      if (!dateStr || !dateStr.startsWith(prefix)) return;
      const reps = Number(log.delta || 0);
      if (reps <= 0) return;

      const colIdx = isYear
        ? Number(dateStr.slice(5, 7)) - 1
        : Number(dateStr.slice(8, 10)) - 1;
      if (colIdx < 0 || colIdx >= colCount) return;

      const chars = isDailyAggregatedRow(log)
        ? Math.max(0, Number(log.chars || 0))
        : Math.max(0, reps * Number(log.chars || 0));

      // 依各部經典獨立成列（含常用隨誦個別經典名稱）
      const bookMeta = resolveBookMeta(log.schedule_id);
      const classicName = String(log.label || bookMeta.label || log.schedule_id || '其他經典').trim();

      let entry = rowMap.get(classicName);
      if (!entry) {
        entry = { name: classicName, values: Array(colCount).fill(0), total: 0, totalChars: 0 };
        rowMap.set(classicName, entry);
      }
      entry.values[colIdx] += reps;
      entry.total += reps;
      entry.totalChars += chars;
      colTotals[colIdx] += reps;
      grandTotal += reps;
      grandChars += chars;
    });

    const rows = Array.from(rowMap.values())
      .filter((r) => r.total > 0)
      .sort((a, b) => b.total - a.total);

    const mmPad = String(monthIndex + 1).padStart(2, '0');
    const sheetName = isYear ? `統計_${year}年` : `統計_${year}年${mmPad}月`;
    const title = isYear
      ? `${year}年 各經典每月誦讀遍數統計`
      : `${year}年${monthIndex + 1}月 各經典每日誦讀遍數統計`;
    const totalColLabel = isYear ? '本年合計' : '本月合計';
    const charsColLabel = '總字數';
    const totalRowLabel = isYear ? '每月合計' : '每日合計';

    return {
      mode: isYear ? 'year' : 'month',
      year,
      month: monthIndex + 1,
      sheetName,
      title,
      columns,
      totalColLabel,
      charsColLabel,
      totalRowLabel,
      rows,
      colTotals,
      grandTotal,
      grandChars
    };
  }

  function exportPeriodMatrixCSV(mode, year, monthIndex) {
    const m = getPeriodMatrix(mode, year, monthIndex);
    const header = ['經典名稱', ...m.columns, m.totalColLabel, m.charsColLabel];
    const lines = [header.map(csvEscape).join(',')];
    m.rows.forEach((r) => {
      const cells = [r.name, ...r.values.map((v) => (v > 0 ? v : '')), r.total, r.totalChars];
      lines.push(cells.map(csvEscape).join(','));
    });
    if (m.rows.length > 0) {
      const totalCells = [m.totalRowLabel, ...m.colTotals.map((v) => (v > 0 ? v : '')), m.grandTotal, m.grandChars];
      lines.push(totalCells.map(csvEscape).join(','));
    }
    return '\uFEFF' + lines.join('\r\n');
  }

  async function generateStatsSheetInCloud(mode, year, monthIndex) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url || !isValidGasUrl(url)) {
      return { ok: false, error: '請先至「系統設定」連結有效的 Google Sheets 同步網址' };
    }
    const m = getPeriodMatrix(mode, year, monthIndex);
    if (m.rows.length === 0) {
      return { ok: false, error: `${m.mode === 'year' ? '該年度' : '該月份'}尚無任何背誦紀錄，無法產生表格` };
    }

    const now = new Date();
    const stamp = `${getLocalDateStr(now)} ${formatTimeHHMM(now)}`;
    const headers = ['經典名稱', ...m.columns, m.totalColLabel, m.charsColLabel];
    const rows = m.rows.map((r) => [r.name, ...r.values.map((v) => (v > 0 ? v : '')), r.total, r.totalChars]);
    const totalRow = [m.totalRowLabel, ...m.colTotals.map((v) => (v > 0 ? v : '')), m.grandTotal, m.grandChars];
    const tabColor = m.mode === 'year' ? '#4F7A5C' : '#A94432';

    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'export_stats_sheet',
          token: (state.settings.apiToken || '').trim(),
          sheet_name: m.sheetName,
          title: `${m.title}（更新於 ${stamp}）`,
          headers,
          rows,
          total_row: totalRow,
          summary_cols: 2,
          col_width: m.mode === 'year' ? 64 : 32,
          tab_color: tabColor
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json || json.ok === false) {
        return { ok: false, auth_error: Boolean(json && json.auth_error), error: (json && json.error) || '產生 Google Sheet 工作表失敗' };
      }
      if (!json.sheet_name) {
        return { ok: false, error: 'GAS 尚未更新至最新版（v2.9），請先更新部署 Code.gs 後再試' };
      }
      return {
        ok: true,
        sheetName: json.sheet_name,
        sheetUrl: json.sheet_url || '',
        rowCount: json.row_count || m.rows.length
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  }

  function exportLogsCSV() {
    const header = ['id', 'timestamp', 'schedule_id', 'delta', 'mode', 'note', 'chars', 'label'];
    const rows = getLogs().map((l) =>
      [l.id, l.timestamp, l.schedule_id, l.delta, l.mode, l.note || '', l.chars || 0, l.label || ''].map(csvEscape).join(',')
    );
    return '\uFEFF' + [header.join(','), ...rows].join('\r\n');
  }

  return {
    getLocalDateStr,
    isValidGasUrl,
    getAllSchedules,
    getSchedulesByBook,
    getScheduleById,
    getProgress,
    getTargetReps,
    getSettings,
    getCloudSecretsStatus,
    updateSettings,
    updateCloudSecrets,
    setSyncListener,
    syncAllToCloud,
    pullFromCloud,
    autoSyncFromCloud,
    queueGoodDeedsCheckin,
    notifyGoodDeedsCheckin,
    flushGoodDeedsQueue,
    syncRecentLogsToGoodDeeds,
    recordRep,
    toggleDone,
    toggleWeak,
    saveNote,
    saveAudioInfo,
    clearAudioInfo,
    addCustomSchedule,
    cycleBookStatus,
    getBookEffectiveStatus,
    addExamRecord,
    getExamRecords,
    getLogs,
    getTodayRepsForSchedule,
    getLastRecitedLabel,
    getDailyStatsMap,
    getPeriodStats,
    getPeriodMatrix,
    exportPeriodMatrixCSV,
    generateStatsSheetInCloud,
    getStreak,
    getOverallStats,
    exportJSON,
    importJSON,
    exportSchedulesCSV,
    exportLogsCSV,
    compactLogsArray
  };
})();
