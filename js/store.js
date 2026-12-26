/**
 * 狀態管理、LocalStorage 持久化、樂觀更新＋防抖 GAS 雲端同步、CSV/JSON 匯出
 */

window.ReciteStore = (() => {
  const STORAGE_KEY = 'recite_tracker_state_v1';
  const SYNC_DEBOUNCE_MS = 2000;

  let syncTimer = null;
  let pendingScheduleIds = new Set();
  let pendingLogs = [];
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
      version: 1,
      progress: {},        // scheduleId -> { total_reps, is_done, is_weak, note, updated_at }
      logs: [],            // [{ id, timestamp, date, schedule_id, label, delta, mode, chars, note }]
      customSchedules: [], // 自訂背誦段落
      booksStatus,
      examRecords: [],     // [{ timestamp, label, limitSec, elapsedSec, deductions, passed }]
      pendingSync: { scheduleIds: [], logs: [] },
      settings: {
        theme: 'light',
        fontSize: 22,
        defaultTargetReps: 10,
        haptic: true,
        gasUrl: '',
        activeBook: 'gl',
        startBook: 'last'
      }
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createDefaultState();
      const parsed = JSON.parse(raw);
      const base = createDefaultState();
      return {
        ...base,
        ...parsed,
        booksStatus: { ...base.booksStatus, ...(parsed.booksStatus || {}) },
        settings: { ...base.settings, ...(parsed.settings || {}) }
      };
    } catch (e) {
      console.error('Failed to load state:', e);
      return createDefaultState();
    }
  }

  let state = loadState();
  // 還原先前離線尚未送出的佇列
  if (state.pendingSync) {
    (state.pendingSync.scheduleIds || []).forEach((id) => pendingScheduleIds.add(id));
    pendingLogs = Array.isArray(state.pendingSync.logs) ? [...state.pendingSync.logs] : [];
  }

  function persistPendingQueue() {
    state.pendingSync = {
      scheduleIds: Array.from(pendingScheduleIds),
      logs: pendingLogs.slice(-200)
    };
    saveLocal();
  }

  function saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.error('Failed to save state:', e);
    }
  }

  function getAllSchedules() {
    const glItems = window.ReciteData.DEFAULT_SCHEDULES.map((s) => ({ bookId: 'gl', ...s }));
    const rxlItems = window.ReciteDataRXL ? window.ReciteDataRXL.SCHEDULES : [];
    const chantItems = window.ReciteDataChants ? window.ReciteDataChants.CHANTS : [];
    const customItems = (state.customSchedules || []).map((s) => ({ bookId: s.bookId || 'custom', ...s }));
    return [...glItems, ...rxlItems, ...chantItems, ...customItems];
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

  function getProgress(scheduleId) {
    const p = state.progress[scheduleId];
    return {
      total_reps: p ? Number(p.total_reps || 0) : 0,
      is_done: Boolean(p && p.is_done),
      is_weak: Boolean(p && p.is_weak),
      note: p && p.note ? p.note : '',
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

  function getSettings() {
    return state.settings;
  }

  function updateSettings(patch) {
    state.settings = { ...state.settings, ...patch };
    saveLocal();
    return state.settings;
  }

  function setSyncListener(fn) {
    onSyncStateChange = fn;
  }

  function emitSyncState(status, text) {
    onSyncStateChange({ status, text });
  }

  function queueCloudSync(scheduleId, logEntry) {
    if (!state.settings.gasUrl) return;
    if (scheduleId) pendingScheduleIds.add(scheduleId);
    if (logEntry) pendingLogs.push(logEntry);
    persistPendingQueue();

    emitSyncState('syncing', '待同步…');
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      flushCloudSync();
    }, SYNC_DEBOUNCE_MS);
  }

  async function flushCloudSync() {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) {
      emitSyncState('offline', '離線本機');
      return { ok: false, reason: 'no_url' };
    }

    const idsToSend = Array.from(pendingScheduleIds);
    const logsToSend = [...pendingLogs];
    pendingScheduleIds.clear();
    pendingLogs = [];
    persistPendingQueue();

    const schedulesPayload = idsToSend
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
          note: p.note
        };
      })
      .filter(Boolean);

    if (schedulesPayload.length === 0 && logsToSend.length === 0) {
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    }

    emitSyncState('syncing', '同步中…');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'sync',
          schedules: schedulesPayload,
          logs: logsToSend
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    } catch (err) {
      console.error('GAS sync failed:', err);
      idsToSend.forEach((id) => pendingScheduleIds.add(id));
      pendingLogs = [...logsToSend, ...pendingLogs];
      persistPendingQueue();
      emitSyncState('error', '同步待重試');
      return { ok: false, error: err.message };
    }
  }

  async function syncAllToCloud() {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) return { ok: false, error: '尚未設定 GAS 網址' };
    emitSyncState('syncing', '全量同步中…');
    try {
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
          note: p.note
        };
      });
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          action: 'full_sync',
          schedules: schedulesPayload,
          logs: state.logs.slice(0, 200)
        })
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      pendingScheduleIds.clear();
      pendingLogs = [];
      persistPendingQueue();
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true };
    } catch (err) {
      emitSyncState('error', '同步失敗');
      return { ok: false, error: err.message };
    }
  }

  async function pullFromCloud(options = {}) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) return { ok: false, error: '尚未設定 GAS 網址' };
    if (isPulling) return { ok: false, reason: 'already_pulling' };

    isPulling = true;
    emitSyncState('syncing', options.isAuto ? '雲端同步中…' : '還原中…');
    try {
      const sep = url.includes('?') ? '&' : '?';
      const res = await fetch(`${url}${sep}action=pull&_t=${Date.now()}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data && data.ok === false) {
        throw new Error(data.error || '雲端回傳錯誤');
      }

      let updatedCount = 0;
      if (Array.isArray(data.schedules)) {
        const existingCustomIds = new Set((state.customSchedules || []).map((c) => c.id));
        const builtInIds = new Set([
          ...window.ReciteData.DEFAULT_SCHEDULES.map((s) => s.id),
          ...(window.ReciteDataRXL ? window.ReciteDataRXL.SCHEDULES.map((s) => s.id) : []),
          ...(window.ReciteDataChants ? window.ReciteDataChants.CHANTS.map((s) => s.id) : [])
        ]);

        data.schedules.forEach((row) => {
          if (!row.id) return;
          const rowId = String(row.id);

          // 若雲端有自訂背誦段落且本機尚未建立，一併還原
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

          // 若該筆仍有本機離線待送變更，不覆蓋本機
          if (pendingScheduleIds.has(rowId)) return;

          state.progress[rowId] = {
            total_reps: Number(row.total_reps || 0),
            is_done: row.is_done === true || row.is_done === 'TRUE' || row.is_done === 'true',
            is_weak: row.is_weak === true || row.is_weak === 'TRUE' || row.is_weak === 'true',
            note: row.note ? String(row.note) : '',
            updated_at: new Date().toISOString()
          };
          updatedCount++;
        });
      }

      if (Array.isArray(data.logs) && data.logs.length > 0) {
        const existingIds = new Set(state.logs.map((l) => l.id || l.timestamp));
        data.logs.forEach((row) => {
          const ts = row.timestamp ? new Date(row.timestamp) : null;
          const isoTs = ts && !isNaN(ts.getTime()) ? ts.toISOString() : String(row.timestamp || '');
          const key = String(row.id || isoTs);
          if (!key || existingIds.has(key)) return;
          existingIds.add(key);
          const sched = getScheduleById(String(row.schedule_id || ''));
          state.logs.push({
            id: key,
            timestamp: isoTs,
            date: ts && !isNaN(ts.getTime()) ? getLocalDateStr(ts) : isoTs.slice(0, 10) || getLocalDateStr(),
            schedule_id: String(row.schedule_id || ''),
            label: sched ? `${sched.date_label}・${sched.section}` : String(row.schedule_id || ''),
            delta: Number(row.delta || 1),
            mode: String(row.mode || '看書讀'),
            chars: sched ? sched.char_count : 0,
            note: row.note ? String(row.note) : ''
          });
        });
        state.logs.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
      }

      lastPullAt = Date.now();
      saveLocal();
      emitSyncState('synced', `已同步 ${formatTimeHHMM()}`);
      return { ok: true, updatedCount };
    } catch (err) {
      console.error('GAS pull failed:', err);
      emitSyncState('error', options.isAuto ? '雲端離線' : '還原失敗');
      return { ok: false, error: err.message };
    } finally {
      isPulling = false;
    }
  }

  /**
   * 啟動或切回頁面時自動同步：先送出離線未同步佇列，再從雲端拉取最新進度
   */
  async function autoSyncFromCloud(minIntervalMs = 0) {
    const url = (state.settings.gasUrl || '').trim();
    if (!url) return { ok: false, reason: 'no_url' };
    if (minIntervalMs > 0 && Date.now() - lastPullAt < minIntervalMs) {
      return { ok: false, reason: 'fresh' };
    }
    if (syncTimer) {
      // 有正在進行的本機輸入防抖，先不打斷
      return { ok: false, reason: 'local_busy' };
    }
    if (pendingScheduleIds.size > 0 || pendingLogs.length > 0) {
      await flushCloudSync();
    }
    return pullFromCloud({ isAuto: true });
  }

  /**
   * 若網址列帶有 ?gas=... 參數，自動擷取並儲存 Google Sheets 同步網址
   */
  function captureGasUrlFromQuery() {
    try {
      const params = new URLSearchParams(window.location.search);
      const gasParam = (params.get('gas') || '').trim();
      if (gasParam && /^https:\/\/script\.google\.com\//i.test(gasParam)) {
        updateSettings({ gasUrl: gasParam });
        params.delete('gas');
        const cleanQuery = params.toString();
        const cleanUrl = `${window.location.pathname}${cleanQuery ? '?' + cleanQuery : ''}${window.location.hash}`;
        window.history.replaceState({}, '', cleanUrl);
        return gasParam;
      }
    } catch (_) {}
    return null;
  }

  function getShareableSyncUrl() {
    const gasUrl = (state.settings.gasUrl || '').trim();
    if (!gasUrl) return '';
    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?gas=${encodeURIComponent(gasUrl)}`;
  }

  function recordRep(scheduleId, delta, modeLabel) {
    const sched = getScheduleById(scheduleId);
    if (!sched) return null;
    const prev = getProgress(scheduleId);
    const nextReps = Math.max(0, prev.total_reps + delta);
    const actualDelta = nextReps - prev.total_reps;
    if (actualDelta === 0) return prev;

    const now = new Date();
    const updated = {
      ...prev,
      total_reps: nextReps,
      updated_at: now.toISOString()
    };
    state.progress[scheduleId] = updated;

    const logEntry = {
      id: `LOG-${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: now.toISOString(),
      date: getLocalDateStr(now),
      schedule_id: scheduleId,
      label: `${sched.date_label}・${sched.section}`,
      delta: actualDelta,
      mode: modeLabel || '看書讀',
      chars: sched.char_count || 0,
      note: prev.note || ''
    };
    state.logs.unshift(logEntry);
    if (state.logs.length > 2000) {
      state.logs = state.logs.slice(0, 2000);
    }

    saveLocal();
    queueCloudSync(scheduleId, logEntry);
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
    queueCloudSync(scheduleId, null);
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
    queueCloudSync(scheduleId, null);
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
    queueCloudSync(scheduleId, null);
    return updated;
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
      queueCloudSync(newItem.id, null);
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
    queueCloudSync(newItem.id, null);
    return newItem;
  }

  function getTodayRepsForSchedule(scheduleId) {
    const todayStr = getLocalDateStr();
    let sum = 0;
    (state.logs || []).forEach((l) => {
      if (l.schedule_id === scheduleId && (l.date || String(l.timestamp || '').slice(0, 10)) === todayStr) {
        sum += Number(l.delta || 0);
      }
    });
    return Math.max(0, sum);
  }

  function getLastRecitedLabel(scheduleId) {
    const log = (state.logs || []).find((l) => l.schedule_id === scheduleId && Number(l.delta || 0) > 0);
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
    return state.logs || [];
  }

  /**
   * 統計每日遍數（回傳 Map: 'YYYY-MM-DD' -> { reps, chars, logs }）
   */
  function getDailyStatsMap() {
    const map = {};
    (state.logs || []).forEach((log) => {
      const d = log.date || String(log.timestamp || '').slice(0, 10);
      if (!d) return;
      if (!map[d]) map[d] = { reps: 0, chars: 0, logs: [] };
      map[d].reps += Number(log.delta || 0);
      map[d].chars += Number(log.delta || 0) * Number(log.chars || 0);
      map[d].logs.push(log);
    });
    return map;
  }

  /**
   * 計算連續打卡天數（Streak）
   */
  function getStreak() {
    const daily = getDailyStatsMap();
    const today = new Date();
    let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());

    // 若今天尚未打卡，從昨天往回算（保留既有連勝紀錄直到本日結束）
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

  /**
   * 統計指定月份或年份的背誦資料（月統計 / 年統計）
   */
  function getPeriodStats(mode, year, monthIndex) {
    const isYear = mode === 'year';
    const prefix = isYear
      ? `${year}-`
      : `${year}-${String(monthIndex + 1).padStart(2, '0')}-`;

    const allScheds = getAllSchedules();
    const schedMap = new Map(allScheds.map((s) => [s.id, s]));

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

      const delta = Number(log.delta || 0);
      const chars = Number(log.chars || 0);

      if (!dailyMap[dateStr]) dailyMap[dateStr] = { reps: 0, chars: 0 };
      dailyMap[dateStr].reps += delta;
      dailyMap[dateStr].chars += delta * chars;

      const mIdx = Number(dateStr.slice(5, 7)) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        monthlyTotals[mIdx].reps += delta;
        monthlyTotals[mIdx].chars += delta * chars;
      }

      const sched = schedMap.get(log.schedule_id);
      let bookLabel = '其他書目';
      if (sched) {
        if (sched.bookId === 'gl') bookLabel = '《廣論》聽聞軌理';
        else if (sched.bookId === 'rxl') bookLabel = '《入菩薩行論》一～三品';
        else if (sched.bookId === 'chant') bookLabel = '常用隨誦';
        else bookLabel = sched.book || '自訂書目';
      } else if (String(log.schedule_id || '').startsWith('LR-')) {
        bookLabel = '《廣論》聽聞軌理';
      } else if (String(log.schedule_id || '').startsWith('RXL-')) {
        bookLabel = '《入菩薩行論》一～三品';
      } else if (String(log.schedule_id || '').startsWith('CHANT-')) {
        bookLabel = '常用隨誦';
      }

      if (!bookTotals[bookLabel]) bookTotals[bookLabel] = { name: bookLabel, reps: 0, chars: 0 };
      bookTotals[bookLabel].reps += delta;
      bookTotals[bookLabel].chars += delta * chars;
    });

    let activeDays = 0;
    let totalReps = 0;
    let totalChars = 0;
    Object.entries(dailyMap).forEach(([dateStr, v]) => {
      if (v.reps > 0) {
        activeDays++;
        totalReps += v.reps;
        const mIdx = Number(dateStr.slice(5, 7)) - 1;
        if (mIdx >= 0 && mIdx < 12) monthlyTotals[mIdx].daySet.add(dateStr);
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
      rxlDaysLeft
    };
  }

  function exportJSON() {
    return JSON.stringify(state, null, 2);
  }

  function importJSON(raw) {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !parsed.progress) {
      throw new Error('檔案格式不正確，請選擇本工具匯出的 JSON 備份檔');
    }
    const base = createDefaultState();
    state = {
      ...base,
      ...parsed,
      booksStatus: { ...base.booksStatus, ...(parsed.booksStatus || {}) },
      settings: { ...base.settings, ...(parsed.settings || {}) }
    };
    saveLocal();
    return state;
  }

  function csvEscape(val) {
    const str = String(val === undefined || val === null ? '' : val);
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

  function exportLogsCSV() {
    const header = ['timestamp', 'schedule_id', 'delta', 'mode', 'note'];
    const rows = (state.logs || []).map((l) =>
      [l.timestamp, l.schedule_id, l.delta, l.mode, l.note || ''].map(csvEscape).join(',')
    );
    return '\uFEFF' + [header.join(','), ...rows].join('\r\n');
  }

  return {
    getLocalDateStr,
    getAllSchedules,
    getSchedulesByBook,
    getScheduleById,
    getProgress,
    getTargetReps,
    getSettings,
    updateSettings,
    setSyncListener,
    syncAllToCloud,
    pullFromCloud,
    autoSyncFromCloud,
    captureGasUrlFromQuery,
    getShareableSyncUrl,
    recordRep,
    toggleDone,
    toggleWeak,
    saveNote,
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
    getStreak,
    getOverallStats,
    exportJSON,
    importJSON,
    exportSchedulesCSV,
    exportLogsCSV
  };
})();
