/**
 * 廣論恆星・經典背誦打卡 — 主互動控制器（支援雙書目並行：廣論聽聞軌理 ＋ 入菩薩行論）
 */

(() => {
  const Store = window.ReciteStore;
  const Mask = window.ReciteMask;
  const Data = window.ReciteData;
  const DataRXL = window.ReciteDataRXL;
  const DataXXBJ = window.ReciteDataXXBJ;
  const AudioCtrl = window.ReciteAudio;

  const APP_VERSION = 'v3.0.3';

  const ICON_PLAY_SVG = '<svg class="play-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.14v14l11-7-11-7z"/></svg>';
  const ICON_PAUSE_SVG = '<svg class="play-icon-svg" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';
  const ICON_LOADING_SVG = '<svg class="play-icon-svg spin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.6" stroke-dasharray="32 18"/></svg>';

  // 音檔上傳、刪除與 TTS 生成狀態
  let audioUploadTargetId = null;
  let uploadingScheduleId = null;
  let deletingScheduleId = null;
  let generatingTtsScheduleId = null;
  const audioErrorBySchedule = {}; // scheduleId -> 完整錯誤訊息（常駐顯示直到關閉或重試）

  // UI 狀態
  let currentTab = 'tab-today';
  let currentBook = Store.getSettings().activeBook || 'gl'; // 'gl' | 'rxl' | 'xxbj'
  const currentScheduleByBook = { gl: null, rxl: null, xxbj: null };
  const todayScheduleByBook = { gl: null, rxl: null, xxbj: null };
  const userNavigatedByBook = { gl: false, rxl: false, xxbj: false };

  let currentScope = 'day';    // 'day' | 'week' | 'section'
  let currentMask = 'full';    // 'full' | 'first' | 'blind'
  const filterByBook = { gl: 'all', rxl: 'all', xxbj: 'all' };
  let randomDrillRanges = null;
  let noteSaveTimer = null;

  // 常用隨誦狀態
  let currentChantId = 'CHANT-01';
  let currentChantMask = 'full'; // 'full' | 'first' | 'blind'
  let chantNoteSaveTimer = null;

  // 統計視圖狀態（月統計 / 年統計）
  const nowDate = new Date();
  let statsMode = 'month'; // 'month' | 'year'
  let calYear = nowDate.getFullYear();
  let calMonth = nowDate.getMonth(); // 0-indexed

  // 會考計時器狀態
  const timerState = {
    limitSec: 360,
    remainingSec: 360,
    label: '聽聞軌理（一～四、六）',
    running: false,
    intervalId: null,
    deductions: 0
  };

  // ==================== Helpers ====================
  const $ = (id) => document.getElementById(id);

  function showToast(msg, opts = {}) {
    const container = $('toast-container');
    const isError =
      opts.isError !== undefined
        ? Boolean(opts.isError)
        : /失敗|錯誤|拒絕|無法|不正確|中斷/.test(String(msg || ''));
    const durationMs = opts.durationMs || (isError ? 8000 : 2400);

    const el = document.createElement('div');
    el.className = isError ? 'toast toast-error' : 'toast';
    el.textContent = msg;
    if (isError) el.title = '點擊關閉提示';
    container.appendChild(el);

    let removed = false;
    const dismiss = () => {
      if (removed) return;
      removed = true;
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    };
    if (isError) el.addEventListener('click', dismiss);
    setTimeout(dismiss, durationMs);
  }

  function triggerHaptic(ms = 14) {
    if (Store.getSettings().haptic && navigator.vibrate) {
      try {
        navigator.vibrate(ms);
      } catch (_) {}
    }
  }

  function spawnFloatPlus(text, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = 'float-plus';
    el.textContent = text;
    el.style.left = `${rect.left + rect.width / 2}px`;
    el.style.top = `${rect.top - 6}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 700);
  }

  function downloadFile(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function playGentleBell() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(528, ctx.currentTime);
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 1.8);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 1.85);
    } catch (_) {}
  }

  function getCurrentScheduleId() {
    return currentScheduleByBook[currentBook];
  }

  function setCurrentScheduleId(id) {
    currentScheduleByBook[currentBook] = id;
  }

  /**
   * 依今天日期自動定位某書目最合適的進度項目
   */
  function findTodayScheduleIdForBook(bookId) {
    const todayStr = Store.getLocalDateStr();
    const list = Store.getSchedulesByBook(bookId);
    if (list.length === 0) return null;

    // 1. 精準日期或區間命中
    const exact = list.find((s) => {
      if (s.target_date === todayStr) return true;
      if (s.end_date && todayStr >= s.target_date && todayStr <= s.end_date) return true;
      return false;
    });
    if (exact) return exact.id;

    // 2. 找下一個即將到來的進度，或最後一筆
    const upcoming = list.find((s) => s.target_date >= todayStr);
    if (upcoming) return upcoming.id;
    return list[list.length - 1]?.id || null;
  }

  /**
   * 判斷單一進度是否「遍數已達標且已熟背」
   */
  function isScheduleCompleted(sched) {
    if (!sched) return false;
    const p = Store.getProgress(sched.id);
    const target = Store.getTargetReps(sched);
    return Boolean(p.is_done) && p.total_reps >= target;
  }

  /**
   * 剛開啟頁面時的初始進度定位：
   * - 若今日進度尚未達標或尚未熟背（未超前），維持顯示今日進度
   * - 若今日進度已達標且已熟背（進度超前），往後帶入第一個遍數未達標或未熟背的進度
   */
  function findInitialScheduleIdForBook(bookId) {
    const list = Store.getSchedulesByBook(bookId);
    if (list.length === 0) return null;

    const todayId = todayScheduleByBook[bookId] || findTodayScheduleIdForBook(bookId);
    const todayIdx = list.findIndex((s) => s.id === todayId);
    if (todayIdx < 0) return list[0].id;

    if (!isScheduleCompleted(list[todayIdx])) {
      return list[todayIdx].id;
    }

    for (let i = todayIdx + 1; i < list.length; i++) {
      if (!isScheduleCompleted(list[i])) {
        return list[i].id;
      }
    }

    return list[list.length - 1].id;
  }

  /**
   * 隨機抽取入行論連續 5 頌
   */
  function drawRandomRxlFive() {
    const pool = [
      { ch: 1, max: 36 },
      { ch: 2, max: 65 },
      { ch: 3, max: 33 }
    ];
    const pick = pool[Math.floor(Math.random() * pool.length)];
    const start = Math.floor(Math.random() * (pick.max - 4)) + 1;
    return [{ ch: pick.ch, from: start, to: start + 4 }];
  }

  function getItemTextContent(item) {
    if (!item) return '';
    if (item.content) return item.content;
    if (Array.isArray(item.blocks) && item.blocks.length > 0) {
      return item.blocks.map((b) => (b.paragraphs || []).join('\n\n')).join('\n\n');
    }
    return item.summary || '';
  }

  /**
   * 組合《廣論》或自訂項目在目前範圍要顯示的段落清單
   */
  function resolveProsePassages(sched, scope) {
    const all = Store.getSchedulesByBook('gl');
    const byId = new Map(Store.getAllSchedules().map((s) => [s.id, s]));

    if (scope === 'week') {
      const weekItems = all.filter(
        (s) => s.week_key === sched.week_key && s.type === '新進度' && s.target_date <= (sched.end_date || sched.target_date)
      );
      if (weekItems.length > 0) {
        return {
          hint: `本週串背：共 ${weekItems.length} 段，合計 ${weekItems.reduce((a, b) => a + b.char_count, 0)} 字`,
          items: weekItems
        };
      }
    }

    if (scope === 'section') {
      const sectionItems = all.filter(
        (s) => s.section === sched.section && s.type === '新進度' && s.target_date <= (sched.end_date || sched.target_date)
      );
      if (sectionItems.length > 0) {
        return {
          hint: `${sched.section} 截至目前：共 ${sectionItems.length} 段，合計 ${sectionItems.reduce((a, b) => a + b.char_count, 0)} 字`,
          items: sectionItems
        };
      }
    }

    if (Array.isArray(sched.review_ids) && sched.review_ids.length > 0) {
      const items = sched.review_ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((item) => ({
          ...item,
          date_label: item.bookId === 'chant' ? (item.shortTitle || item.section) : item.date_label,
          content: getItemTextContent(item)
        }));
      return {
        summary: sched.summary,
        hint: `串背範圍：共 ${items.length} 段，合計 ${sched.char_count} 字`,
        items
      };
    }

    if (Array.isArray(sched.review_sections) && sched.review_sections.length > 0) {
      const prefixItems = Array.isArray(sched.review_prefix_ids)
        ? sched.review_prefix_ids
            .map((id) => byId.get(id))
            .filter(Boolean)
            .map((item) => ({
              ...item,
              date_label: item.shortTitle || item.section,
              content: getItemTextContent(item)
            }))
        : [];
      const secItems = all.filter(
        (s) => sched.review_sections.includes(s.section) && s.type === '新進度'
      );
      const items = [...prefixItems, ...secItems];
      const prefixNames = prefixItems.map((i) => i.shortTitle || i.section);
      const allSecNames = [...prefixNames, ...sched.review_sections];
      return {
        summary: sched.summary,
        hint: `複習段落：${allSecNames.join(' ＋ ')}（共 ${items.length} 句段）`,
        items
      };
    }

    return {
      summary: sched.summary || '',
      hint: '',
      items: [sched]
    };
  }

  /**
   * 組合《入菩薩行論》在目前範圍（今日 / 本週串背 / 本區塊或全品）要顯示的頌文清單
   */
  function resolveRxlStanzas(sched, scope) {
    if (!DataRXL) return { summary: '', hint: '', stanzas: [] };

    if (sched.isRandomDrill && scope === 'day') {
      const ranges = randomDrillRanges || sched.stanza_ranges;
      const stanzas = DataRXL.getStanzasByRanges(ranges);
      const r = ranges[0];
      return {
        summary: sched.summary,
        hint: `目前抽題：第 ${r.ch} 品 第 ${r.from}～${r.to} 頌（共 ${stanzas.length} 頌）`,
        stanzas
      };
    }

    if (scope === 'week') {
      const allRxl = Store.getSchedulesByBook('rxl');
      const weekItems = allRxl.filter(
        (s) => s.week_key === sched.week_key && s.type !== '週末總檢' && !s.isRandomDrill && s.target_date <= (sched.end_date || sched.target_date)
      );
      if (weekItems.length > 1) {
        const seen = new Set();
        const stanzas = [];
        weekItems.forEach((item) => {
          DataRXL.getStanzasByRanges(item.stanza_ranges).forEach((st) => {
            const key = `${st.ch}-${st.num}`;
            if (!seen.has(key)) {
              seen.add(key);
              stanzas.push(st);
            }
          });
        });
        return {
          summary: sched.summary,
          hint: `本週串背：共 ${stanzas.length} 頌`,
          stanzas
        };
      }
    }

    if (scope === 'section') {
      // 對應整個區塊（A/B/C/D）或所屬全品
      const blockMap = {
        '區塊 A': DataRXL.BLOCKS.A.ranges,
        '區塊 B': DataRXL.BLOCKS.B.ranges,
        '區塊 C': DataRXL.BLOCKS.C.ranges,
        '區塊 D': DataRXL.BLOCKS.D.ranges
      };
      const ranges = blockMap[sched.section] || sched.stanza_ranges;
      const stanzas = DataRXL.getStanzasByRanges(ranges);
      return {
        summary: sched.summary,
        hint: `${sched.section} 全段：共 ${stanzas.length} 頌`,
        stanzas
      };
    }

    const stanzas = DataRXL.getStanzasByRanges(sched.stanza_ranges);
    return {
      summary: sched.summary,
      hint: `本段共 ${stanzas.length} 頌`,
      stanzas
    };
  }

  /**
   * 組合《修心八偈》在目前範圍（今日進度 / 累積進度 / 全文八偈）要顯示的偈頌
   */
  function resolveXxbjVerses(sched, scope) {
    if (!DataXXBJ) return { summary: '', hint: '', mainVerses: [], reviewVerses: [] };

    if (scope === 'section') {
      const allNums = [1, 2, 3, 4, 5, 6, 7, 8];
      return {
        summary: sched.summary,
        hint: '全文八偈：共 8 偈（224 字）',
        mainVerses: DataXXBJ.getVersesByNumbers(allNums),
        reviewVerses: []
      };
    }

    if (scope === 'week') {
      const maxV = Math.max(1, Number(sched.max_verse_learned || 8));
      const nums = Array.from({ length: maxV }, (_, i) => i + 1);
      return {
        summary: sched.summary,
        hint: `截至第 ${sched.week} 週累積：第 1～${maxV} 偈（共 ${nums.length * 28} 字）`,
        mainVerses: DataXXBJ.getVersesByNumbers(nums),
        reviewVerses: []
      };
    }

    const mainVerses = DataXXBJ.getVersesByNumbers(sched.main_verses || []);
    const reviewVerses = DataXXBJ.getVersesByNumbers(sched.review_verses || []);
    const hintParts = [`本段共 ${mainVerses.length} 偈`];
    if (reviewVerses.length > 0) {
      hintParts.push(`另含 ★串背 ${reviewVerses.length} 偈`);
    }
    return {
      summary: sched.summary,
      hint: hintParts.join(' ・ '),
      mainVerses,
      reviewVerses
    };
  }

  function renderXxbjVersesHtml(mainVerses, reviewVerses, maskMode) {
    const renderOne = (v) => `
      <div class="stanza-row xxbj-verse-row">
        <span class="stanza-num">第${v.num}偈</span>
        <span class="stanza-text">${Mask.renderPassage(v.text, maskMode)}</span>
      </div>
    `;
    let html = (mainVerses || []).map(renderOne).join('');
    if (reviewVerses && reviewVerses.length > 0) {
      html += `<div class="xxbj-review-head">★ 串背複習（緊讀 5 遍）</div>`;
      html += reviewVerses.map(renderOne).join('');
    }
    return html;
  }

  /**
   * 渲染頌文 HTML（依品目分組、帶頌號，完整支援三段記憶遮罩）
   */
  function renderStanzasHtml(stanzas, maskMode) {
    if (!stanzas || stanzas.length === 0) return '';
    let html = '';
    let lastCh = null;
    const multipleChapters = new Set(stanzas.map((s) => s.ch)).size > 1;

    stanzas.forEach((st) => {
      if (st.ch !== lastCh) {
        if (multipleChapters || st.num === 1) {
          html += `<div class="stanza-chapter-head">${Mask.escapeHtml(DataRXL.CHAPTER_NAMES[st.ch] || `第 ${st.ch} 品`)}</div>`;
        }
        lastCh = st.ch;
      }
      html += `
        <div class="stanza-row">
          <span class="stanza-num">${st.num}</span>
          <span class="stanza-text">${Mask.renderPassage(st.text, maskMode)}</span>
        </div>
      `;
    });
    return html;
  }

  // ==================== Theme & Font ====================
  function applyThemeAndFont() {
    const settings = Store.getSettings();
    const isDark = settings.theme === 'dark';
    const fontSize = settings.fontSize || 22;
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    $('meta-theme-color').setAttribute('content', isDark ? '#171513' : '#F5EFE4');
    document.documentElement.style.setProperty('--scripture-size', `${fontSize}px`);

    document.querySelectorAll('#setting-theme-group .theme-choice-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeVal === (isDark ? 'dark' : 'light'));
    });
    const fontValEl = $('setting-font-val');
    if (fontValEl) fontValEl.textContent = `${fontSize}px`;
  }

  // ==================== Mobile Drawer Menu ====================
  function openMobileMenu() {
    $('app-nav').classList.add('open');
    $('nav-backdrop').classList.remove('hidden');
    $('btn-mobile-menu').setAttribute('aria-expanded', 'true');
    document.body.style.overflow = 'hidden';
  }

  function closeMobileMenu() {
    $('app-nav').classList.remove('open');
    $('nav-backdrop').classList.add('hidden');
    $('btn-mobile-menu').setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
  }

  // ==================== Book Switcher Badges ====================
  function updateBookSwitcherUI() {
    document.querySelectorAll('.book-switcher .book-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.book === currentBook);
    });

    // 今日分頁書目小標
    ['gl', 'rxl', 'xxbj'].forEach((bk) => {
      const tid = todayScheduleByBook[bk];
      const sched = tid ? Store.getScheduleById(tid) : null;
      const el = $(`pill-meta-${bk}`);
      if (!el || !sched) return;
      const p = Store.getProgress(sched.id);
      const tgt = Store.getTargetReps(sched);
      el.textContent = p.is_done
        ? `✓ 已過關（${p.total_reps} 遍）`
        : `${sched.date_label}・${p.total_reps}/${tgt} 遍`;
    });
  }

  function updateThumbPlayButton(btnId, scheduleId) {
    const btn = $(btnId);
    if (!btn) return;
    const prog = scheduleId ? Store.getProgress(scheduleId) : { audio_file_id: '' };
    const hasAudio = Boolean(prog.audio_file_id);
    const aState = AudioCtrl ? AudioCtrl.getState() : { status: 'idle' };
    const isThis = hasAudio && aState.scheduleId === scheduleId && aState.fileId === prog.audio_file_id;
    const isPlaying = isThis && aState.status === 'playing';
    const isLoading = isThis && aState.status === 'loading';

    btn.disabled = !hasAudio;
    btn.classList.toggle('is-disabled', !hasAudio);
    btn.classList.toggle('is-playing', isPlaying);
    btn.classList.toggle('is-loading', isLoading);
    btn.innerHTML = isLoading ? ICON_LOADING_SVG : isPlaying ? ICON_PAUSE_SVG : ICON_PLAY_SVG;
    btn.setAttribute(
      'aria-label',
      !hasAudio ? '本段尚無音檔' : isPlaying ? '暫停音檔' : '播放音檔一次'
    );
    btn.title = !hasAudio
      ? '本段尚無音檔'
      : isPlaying
      ? '暫停播放'
      : '播放音檔一次（播完自動 +1 遍）';
  }

  function refreshAllThumbPlayButtons() {
    updateThumbPlayButton('btn-thumb-play', getCurrentScheduleId());
    updateThumbPlayButton('btn-chant-thumb-play', currentChantId);
  }

  function switchBook(bookId) {
    if (bookId !== 'gl' && bookId !== 'rxl' && bookId !== 'xxbj') return;
    currentBook = bookId;
    currentScope = 'day';
    randomDrillRanges = null;
    Store.updateSettings({ activeBook: bookId });
    if (!currentScheduleByBook[bookId]) {
      currentScheduleByBook[bookId] = todayScheduleByBook[bookId];
    }
    updateBookSwitcherUI();
    if (currentTab === 'tab-today') renderTodayView();
    if (currentTab === 'tab-schedule') renderScheduleView();
  }

  // ==================== Render TAB 1: 今日背誦 ====================
  function renderTodayView() {
    const list = Store.getSchedulesByBook(currentBook);
    const curId = getCurrentScheduleId();
    const idx = list.findIndex((s) => s.id === curId);
    const sched = list[idx] || list[0];
    if (!sched) return;
    setCurrentScheduleId(sched.id);

    const prog = Store.getProgress(sched.id);
    const targetReps = Store.getTargetReps(sched);
    const stats = Store.getOverallStats();
    const isRxl = sched.bookId === 'rxl';
    const isXxbj = sched.bookId === 'xxbj';

    updateBookSwitcherUI();

    // 頂部倒數依目前書目顯示
    $('header-countdown').textContent = isXxbj
      ? `修心八偈・距 1/31 圓滿倒數 ${stats.xxbjDaysLeft} 天`
      : isRxl
      ? `入行論・距 6/30 驗收倒數 ${stats.rxlDaysLeft} 天`
      : `聽聞軌理・距 5/31 會考倒數 ${stats.daysLeft} 天`;

    // 日期列
    $('today-date-label').textContent = sched.date_label;
    $('today-section-badge').textContent = sched.section;
    $('today-type-label').textContent = sched.type;
    $('today-char-count').textContent = `${sched.char_count} 字`;
    $('btn-prev-day').disabled = idx <= 0;
    $('btn-next-day').disabled = idx >= list.length - 1;
    $('btn-back-today').classList.toggle('hidden', sched.id === todayScheduleByBook[currentBook]);

    // 範圍切換按鈕文字與狀態
    const scopeBtns = document.querySelectorAll('#scope-control .seg-btn');
    scopeBtns.forEach((btn) => {
      if (btn.dataset.scope === 'week') {
        btn.textContent = isXxbj ? '累積進度' : '本週串背';
      }
      if (btn.dataset.scope === 'section') {
        btn.textContent = isXxbj ? '全文八偈' : isRxl ? '本區全段' : '本段累計';
      }
      btn.classList.toggle('active', btn.dataset.scope === currentScope);
    });

    // 進度卡
    $('today-reps-big').textContent = prog.total_reps;
    $('today-reps-target').textContent = `/ ${targetReps} 遍`;
    $('today-streak-chip').textContent = `🔥 連續 ${stats.streak} 天`;
    $('today-done-chip').classList.toggle('hidden', !prog.is_done);

    const pct = Math.min(100, Math.round((prog.total_reps / Math.max(1, targetReps)) * 100));
    const fill = $('today-progress-fill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('complete', prog.is_done || pct >= 100);

    const milestoneEl = $('today-milestone-banner');
    if (sched.milestone) {
      milestoneEl.textContent = `✦ 階段里程碑：${sched.milestone}`;
      milestoneEl.classList.remove('hidden');
    } else {
      milestoneEl.classList.add('hidden');
    }

    // 遮罩模式按鈕狀態
    document.querySelectorAll('#mask-tabs .mask-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mask === currentMask);
    });

    // 隨機抽題按鈕（入行論隨機抽背任務專用）
    $('random-drill-bar').classList.toggle('hidden', !(isRxl && sched.isRandomDrill && currentScope === 'day'));

    // 原文渲染
    const hintEl = $('scripture-mask-hint');
    const bodyEl = $('scripture-body');
    const blindBar = $('blind-peek-bar');
    const hintPieces = [];
    let html = '';

    if (isXxbj) {
      const resolved = resolveXxbjVerses(sched, currentScope);
      if (resolved.hint) hintPieces.push(resolved.hint);
      if (resolved.summary) {
        html += `<div class="scripture-summary-box">${Mask.escapeHtml(resolved.summary)}</div>`;
      }
      html += `<div class="stanza-list">${renderXxbjVersesHtml(resolved.mainVerses, resolved.reviewVerses, currentMask)}</div>`;
    } else if (isRxl) {
      const resolved = resolveRxlStanzas(sched, currentScope);
      if (resolved.hint) hintPieces.push(resolved.hint);
      if (resolved.summary) {
        html += `<div class="scripture-summary-box">${Mask.escapeHtml(resolved.summary)}</div>`;
      }
      html += `<div class="stanza-list">${renderStanzasHtml(resolved.stanzas, currentMask)}</div>`;
    } else {
      const resolved = resolveProsePassages(sched, currentScope);
      if (resolved.hint) hintPieces.push(resolved.hint);
      if (resolved.summary) {
        html += `<div class="scripture-summary-box">${Mask.escapeHtml(resolved.summary)}</div>`;
      }
      if (resolved.items.length === 1) {
        const text = resolved.items[0].content || resolved.items[0].summary || '';
        html += `<div>${Mask.renderPassage(text, currentMask)}</div>`;
      } else {
        html += resolved.items
          .map((item) => {
            const isCur = item.id === sched.id;
            const dateTag = `<span class="stitch-date-tag${isCur ? ' is-current' : ''}">${Mask.escapeHtml(item.date_label)}</span>`;
            return `<div class="stitch-block">${dateTag}${Mask.renderPassage(item.content || '', currentMask)}</div>`;
          })
          .join('');
      }
    }

    if (currentMask === 'first') hintPieces.push('點擊灰底色塊可逐句偷看');
    if (currentMask === 'blind') hintPieces.push('全盲背模式：長按卡片或下方按鈕偷看');

    if (hintPieces.length > 0) {
      hintEl.textContent = hintPieces.join(' ・ ');
      hintEl.classList.remove('hidden');
    } else {
      hintEl.classList.add('hidden');
    }

    bodyEl.innerHTML = html;
    bodyEl.classList.toggle('blind-active', currentMask === 'blind');
    bodyEl.classList.remove('peeking');
    blindBar.classList.toggle('hidden', currentMask !== 'blind');

    // 易錯標記與筆記
    const weakBtn = $('btn-toggle-weak');
    weakBtn.classList.toggle('flagged', prog.is_weak);
    $('weak-star-icon').textContent = prog.is_weak ? '★' : '☆';
    $('weak-star-text').textContent = prog.is_weak ? '已標記易錯句' : '標記易錯句';

    const noteInput = $('today-note-input');
    if (noteInput.value !== prog.note) {
      noteInput.value = prog.note;
    }
    $('note-saved-tip').textContent = '';

    // 底部拇指列
    $('thumb-mode-meta').textContent = `${Mask.getModeLabel(currentMask)}・目前 ${prog.total_reps} 遍`;
    const doneBtn = $('btn-toggle-done');
    doneBtn.classList.toggle('is-done', prog.is_done);
    $('done-btn-icon').textContent = prog.is_done ? '✓' : '○';

    // 音檔上傳與播放卡 ＋ 底部快速播放鈕
    renderAudioCard('today-audio-card', sched.id);
    updateThumbPlayButton('btn-thumb-play', sched.id);
  }

  // ==================== 共用音檔上傳與 1/5/10 次循環播放卡 ====================
  function formatAudioTime(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = String(Math.floor(s / 60)).padStart(2, '0');
    const r = String(s % 60).padStart(2, '0');
    return `${m}:${r}`;
  }

  function getPlainTextForSchedule(scheduleId, scope = 'day', opts = {}) {
    const sched = Store.getScheduleById(scheduleId);
    if (!sched) return '';
    if (sched.bookId === 'xxbj') {
      const resolved = resolveXxbjVerses(sched, scope);
      return [...(resolved.mainVerses || []), ...(resolved.reviewVerses || [])]
        .map((v) => v.text)
        .join('\n\n');
    }
    if (sched.bookId === 'rxl') {
      const resolved = resolveRxlStanzas(sched, scope);
      return (resolved.stanzas || []).map((st) => st.text).join('\n');
    }
    if (sched.bookId === 'chant') {
      if (Array.isArray(sched.blocks) && sched.blocks.length > 0) {
        return sched.blocks
          .map((b) => {
            const body = (b.paragraphs || []).join('\n\n');
            return opts.includeHeadings && b.heading ? `${b.heading}\n${body}` : body;
          })
          .filter(Boolean)
          .join('\n\n');
      }
      return String(sched.content || '').trim();
    }
    const resolved = resolveProsePassages(sched, scope);
    return (resolved.items || [])
      .map((item) => item.content || '')
      .filter(Boolean)
      .join('\n');
  }

  async function copyTextToClipboard(text) {
    const clean = String(text || '').trim();
    if (!clean) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(clean);
        return true;
      }
    } catch (_) {}
    try {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  function renderAudioCard(containerId, scheduleId) {
    const el = $(containerId);
    if (!el || !scheduleId) return;

    const prog = Store.getProgress(scheduleId);
    const aState = AudioCtrl ? AudioCtrl.getState() : { status: 'idle', speed: 1.0 };
    const rState = AudioCtrl ? AudioCtrl.getRecordState() : { status: 'idle' };
    const sState = AudioCtrl && AudioCtrl.getSpeechState ? AudioCtrl.getSpeechState() : { status: 'idle' };
    const isUploading = uploadingScheduleId === scheduleId;
    const isDeleting = deletingScheduleId === scheduleId;
    const isGeneratingTts = generatingTtsScheduleId === scheduleId;
    const isSpeakingThis = sState.scheduleId === scheduleId && sState.status === 'speaking';

    el.dataset.scheduleId = scheduleId;

    if (isGeneratingTts) {
      el.innerHTML = `<div class="audio-uploading-row">✨ 正在用 Gemini TTS 產生音檔並存入 Google Drive，請稍候約 5～15 秒…</div>`;
      return;
    }

    if (isUploading) {
      el.innerHTML = `<div class="audio-uploading-row">⏳ 正在上傳音檔至 Google Drive，請稍候…</div>`;
      return;
    }

    if (isDeleting) {
      el.innerHTML = `<div class="audio-uploading-row">🗑 正在刪除雲端音檔，請稍候…</div>`;
      return;
    }

    // 錄音中狀態
    if (rState.scheduleId === scheduleId && rState.status === 'recording') {
      el.innerHTML = `
        <div class="audio-rec-banner">
          <div class="audio-rec-indicator">
            <span class="rec-dot" aria-hidden="true"></span>
            <span>錄音中 ${formatAudioTime(rState.elapsedSec)}</span>
          </div>
          <div class="audio-empty-actions">
            <button class="btn btn-primary btn-sm" data-audio-rec-stop type="button">⏹ 停止錄音</button>
            <button class="btn btn-secondary btn-sm" data-audio-rec-discard type="button">取消</button>
          </div>
        </div>
      `;
      return;
    }

    // 錄音完成試聽與上傳雲端確認狀態
    const safeSid = Mask.escapeHtml(scheduleId);
    if (rState.scheduleId === scheduleId && rState.status === 'preview') {
      el.innerHTML = `
        <div class="audio-preview-box">
          <div class="audio-preview-top">
            <span>🎙 已錄製完成（${formatAudioTime(rState.elapsedSec)}）</span>
            <span class="badge badge-subtle">可先試聽再上傳</span>
          </div>
          <div class="audio-preview-actions">
            <button class="btn btn-secondary btn-sm" data-audio-rec-preview type="button">${rState.previewPlaying ? '⏸ 暫停試聽' : '▶ 試聽'}</button>
            <button class="btn btn-primary btn-sm" data-audio-rec-upload="${safeSid}" type="button">⬆ 上傳至雲端</button>
            <button class="btn btn-outline btn-sm" data-audio-rec-start="${safeSid}" type="button">🔄 重錄</button>
            <button class="btn btn-outline btn-sm" data-audio-rec-discard type="button">捨棄</button>
          </div>
        </div>
      `;
      return;
    }

    const speechFallbackHtml = `
      <div class="speech-fallback-row">
        <span class="speech-fallback-lbl">${isSpeakingThis ? `🔊 內建朗讀中（第 ${sState.currentRound}/${sState.targetRounds} 次）` : '🔊 免費內建即時朗讀'}</span>
        <div class="speech-mini-group">
          ${isSpeakingThis
            ? '<button class="speech-mini-btn active" data-speech-stop type="button">⏹ 停止</button>'
            : `<button class="speech-mini-btn" data-speech-play="${safeSid}" data-times="1" type="button">1 次</button>
               <button class="speech-mini-btn" data-speech-play="${safeSid}" data-times="5" type="button">5 次</button>
               <button class="speech-mini-btn" data-speech-play="${safeSid}" data-times="10" type="button">10 次</button>`}
        </div>
      </div>
    `;

    const errMsg = audioErrorBySchedule[scheduleId] || '';
    const errBoxHtml = errMsg
      ? `
        <div class="audio-error-box" role="alert">
          <div class="audio-error-text">⚠️ ${Mask.escapeHtml(errMsg)}</div>
          <div class="audio-error-actions">
            <button class="mini-btn" data-audio-err-copy="${safeSid}" type="button">複製錯誤訊息</button>
            <button class="mini-btn" data-audio-err-dismiss="${safeSid}" type="button">關閉</button>
          </div>
        </div>
      `
      : '';

    if (!prog.audio_file_id) {
      el.innerHTML = `
        <div class="audio-empty-row">
          <span class="audio-empty-lbl">🎧 本段尚無雲端音檔</span>
          <div class="audio-empty-actions">
            <button class="btn btn-primary btn-sm" data-audio-tts-gen="${safeSid}" type="button">✨ TTS 產檔</button>
            <button class="btn btn-outline btn-sm" data-audio-rec-start="${safeSid}" type="button">🎙 錄音</button>
            <button class="btn btn-outline btn-sm" data-audio-upload="${safeSid}" type="button">⬆ 上傳</button>
          </div>
        </div>
        ${speechFallbackHtml}
        ${errBoxHtml}
      `;
      return;
    }

    const isThisActive = aState.scheduleId === scheduleId && aState.fileId === prog.audio_file_id;
    const isPlaying = isThisActive && aState.status === 'playing';
    const isPaused = isThisActive && aState.status === 'paused';
    const isLoading = isThisActive && aState.status === 'loading';
    const showTransport = isPlaying || isPaused;

    let badgeHtml = '';
    if (isLoading) {
      badgeHtml = `<span class="audio-status-badge loading">載入音檔中…</span>`;
    } else if (isPlaying) {
      badgeHtml = `<span class="audio-status-badge">播放中 第 ${aState.currentRound}/${aState.targetRounds} 次</span>`;
    } else if (isPaused) {
      badgeHtml = `<span class="audio-status-badge">已暫停 第 ${aState.currentRound}/${aState.targetRounds} 次</span>`;
    }

    const ratio = showTransport && aState.duration > 0
      ? Math.round((aState.currentTime / aState.duration) * 1000)
      : 0;

    el.innerHTML = `
      <div class="audio-header-row">
        <div class="audio-file-info">
          <span class="audio-file-name" title="${Mask.escapeHtml(prog.audio_name || '念誦音檔')}">🎵 ${Mask.escapeHtml(prog.audio_name || '念誦音檔')}</span>
          ${badgeHtml}
        </div>
        <div class="audio-header-actions">
          <button class="mini-btn" data-audio-speed type="button" title="切換播放速度">${aState.speed}x</button>
          <button class="mini-btn" data-audio-tts-gen="${safeSid}" type="button" title="用 Gemini TTS 重新產生音檔">✨</button>
          <button class="mini-btn" data-audio-rec-start="${safeSid}" type="button" title="重新錄音">🎙</button>
          <button class="mini-btn" data-audio-upload="${safeSid}" type="button" title="更換音檔（會自動刪除雲端舊檔）">⬆</button>
          <button class="mini-btn" data-audio-remove="${safeSid}" type="button" title="刪除音檔（同步移至 Google Drive 垃圾桶）">✕</button>
        </div>
      </div>
      ${showTransport ? `
        <div class="audio-scrubber-row">
          <span class="audio-time" data-audio-cur>${formatAudioTime(aState.currentTime)}</span>
          <input type="range" class="audio-range" min="0" max="1000" value="${ratio}" data-audio-seek aria-label="播放進度" />
          <span class="audio-time" data-audio-dur>${formatAudioTime(aState.duration)}</span>
        </div>
      ` : ''}
      <div class="audio-play-btns">
        <button class="audio-loop-btn ${showTransport && aState.targetRounds === 1 ? 'active' : ''}" data-audio-play="${safeSid}" data-times="1" type="button">▶ 播放 1 次</button>
        <button class="audio-loop-btn ${showTransport && aState.targetRounds === 5 ? 'active' : ''}" data-audio-play="${safeSid}" data-times="5" type="button">▶ 播放 5 次</button>
        <button class="audio-loop-btn ${showTransport && aState.targetRounds === 10 ? 'active' : ''}" data-audio-play="${safeSid}" data-times="10" type="button">▶ 播放 10 次</button>
      </div>
      ${showTransport ? `
        <div class="audio-transport-row">
          <button class="btn btn-secondary btn-sm" data-audio-pause type="button">${isPlaying ? '⏸ 暫停' : '▶ 繼續'}</button>
          <button class="btn btn-outline btn-sm" data-audio-stop type="button">⏹ 停止</button>
        </div>
      ` : ''}
      ${errBoxHtml}
    `;
  }

  function updateAudioProgressInPlace(aState) {
    ['today-audio-card', 'chant-audio-card'].forEach((cid) => {
      const el = $(cid);
      if (!el || el.dataset.scheduleId !== aState.scheduleId) return;
      const range = el.querySelector('[data-audio-seek]');
      const curEl = el.querySelector('[data-audio-cur]');
      const durEl = el.querySelector('[data-audio-dur]');
      if (!range) {
        renderAudioCard(cid, aState.scheduleId);
        return;
      }
      if (aState.duration > 0) {
        range.value = String(Math.round((aState.currentTime / aState.duration) * 1000));
      }
      if (curEl) curEl.textContent = formatAudioTime(aState.currentTime);
      if (durEl) durEl.textContent = formatAudioTime(aState.duration);
    });
  }

  function refreshVisibleAudioCards() {
    if (currentTab === 'tab-today') renderAudioCard('today-audio-card', getCurrentScheduleId());
    if (currentTab === 'tab-chant') renderAudioCard('chant-audio-card', currentChantId);
    refreshAllThumbPlayButtons();
  }

  // ==================== Render TAB 2: 進度表 ====================
  function renderScheduleFilters() {
    const curFilter = filterByBook[currentBook] || 'all';
    const filters =
      currentBook === 'xxbj'
        ? [
            { key: 'all', label: '全部 (22週)' },
            { key: '第1偈', label: '第1偈' },
            { key: '第2偈', label: '第2偈' },
            { key: '第3偈', label: '第3偈' },
            { key: '第4偈', label: '第4偈' },
            { key: '第5偈', label: '第5偈' },
            { key: '第6偈', label: '第6偈' },
            { key: '第7偈', label: '第7偈' },
            { key: '第8偈', label: '第8偈' },
            { key: '總串', label: '總串(1-8偈)' },
            { key: 'weak', label: '⭐ 易錯加強' }
          ]
        : currentBook === 'rxl'
        ? [
            { key: 'all', label: '全部' },
            { key: 'stage:1', label: '階段一(喚醒)' },
            { key: 'stage:2', label: '階段二(保溫)' },
            { key: 'stage:3', label: '階段三(巡航)' },
            { key: 'stage:4', label: '階段四(六月)' },
            { key: '區塊 A', label: '區塊 A' },
            { key: '區塊 B', label: '區塊 B' },
            { key: '區塊 C', label: '區塊 C' },
            { key: '區塊 D', label: '區塊 D' },
            { key: 'weak', label: '⭐ 卡關頌' }
          ]
        : [
            { key: 'all', label: '全部' },
            { key: '聽聞軌理（三）', label: '聽聞(三)' },
            { key: '聽聞軌理（四）', label: '聽聞(四)' },
            { key: '聽聞軌理（五）', label: '聽聞(五)' },
            { key: '聽聞軌理（六）', label: '聽聞(六)' },
            { key: '全篇總串', label: '4-5月總串' },
            { key: 'weak', label: '⭐ 易錯加強' },
            { key: 'custom', label: '自訂書目' }
          ];

    $('schedule-filters').innerHTML = filters
      .map(
        (f) =>
          `<button class="filter-pill ${curFilter === f.key ? 'active' : ''}" data-filter="${Mask.escapeHtml(f.key)}" type="button">${Mask.escapeHtml(f.label)}</button>`
      )
      .join('');
  }

  function renderScheduleView() {
    updateBookSwitcherUI();
    renderScheduleFilters();

    const stats = Store.getOverallStats();
    if (currentBook === 'xxbj') {
      const pct = Math.round((stats.xxbjDoneCount / Math.max(1, stats.xxbjTotalCount)) * 100);
      $('sched-mastered-chars').textContent = `${stats.xxbjDoneCount}/${stats.xxbjTotalCount}`;
      $('sched-lbl-1').textContent = '22 週熟背天數';
      $('sched-done-days').textContent = `${pct}%`;
      $('sched-lbl-2').textContent = '修心八偈完成率';
      $('sched-days-left').textContent = stats.xxbjDaysLeft;
      $('sched-lbl-3').textContent = '距 1/31 圓滿天數';
    } else if (currentBook === 'rxl') {
      $('sched-mastered-chars').textContent = `${stats.rxlStage1Done}/${stats.rxlStage1Total}`;
      $('sched-lbl-1').textContent = '階段一細檢進度';
      $('sched-done-days').textContent = `${stats.rxlDoneCount}/${stats.rxlTotalCount}`;
      $('sched-lbl-2').textContent = '總複習任務完成';
      $('sched-days-left').textContent = stats.rxlDaysLeft;
      $('sched-lbl-3').textContent = '距 6/30 驗收天數';
    } else {
      $('sched-mastered-chars').textContent = stats.masteredChars.toLocaleString();
      $('sched-lbl-1').textContent = '新段熟背字數 / 2,272';
      $('sched-done-days').textContent = stats.doneDays;
      $('sched-lbl-2').textContent = '過關任務 / 70 平日';
      $('sched-days-left').textContent = stats.daysLeft;
      $('sched-lbl-3').textContent = '距 5/31 天數';
    }

    const curFilter = filterByBook[currentBook] || 'all';
    const list = Store.getSchedulesByBook(currentBook);
    const filtered = list.filter((s) => {
      if (curFilter === 'all') return true;
      if (curFilter === 'weak') {
        const p = Store.getProgress(s.id);
        return p.is_weak || Boolean(p.note && p.note.trim());
      }
      if (curFilter === 'custom') return Boolean(s.isCustom);
      if (curFilter.startsWith('stage:')) {
        return s.stage === Number(curFilter.split(':')[1]);
      }
      if (s.filterKey) return s.filterKey === curFilter;
      return s.section === curFilter;
    });

    const todayId = todayScheduleByBook[currentBook];
    const container = $('schedule-list');
    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">${
        curFilter === 'weak'
          ? '目前尚無標記易錯或筆記的段落，背誦時可點擊「☆ 標記易錯句」記錄卡頓處。'
          : curFilter === 'custom'
          ? '尚未新增自訂書目段落，可點右上角「+ 新增」加入心經、修心八偈等其他經典！'
          : '此篩選條件下無項目'
      }</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((s) => {
        const p = Store.getProgress(s.id);
        const isToday = s.id === todayId;
        const isHighlight =
          s.type === '週末串背' ||
          s.type === '週末總檢' ||
          s.type === '春節緩衝' ||
          s.type === '隨機抽背' ||
          s.type === '整偈緊讀';
        const isSprint =
          s.type === '全篇總串' ||
          s.type === '三品全串' ||
          s.type === '模擬驗收' ||
          s.type === '半篇總串' ||
          s.type === '全文總串';
        const tagClass = isHighlight ? 'weekend' : isSprint ? 'stage5' : '';
        const preview = s.bookId === 'xxbj' ? (s.summary || s.content || '') : (s.content || s.summary || '');
        const classes = ['sched-item'];
        if (isToday) classes.push('is-today');
        if (p.is_done) classes.push('is-done');
        if (isHighlight) classes.push('is-weekend');

        return `
          <button class="${classes.join(' ')}" data-open-id="${Mask.escapeHtml(s.id)}" type="button">
            <div class="sched-top">
              <div class="sched-date-group">
                <span class="sched-date">${Mask.escapeHtml(s.date_label)}</span>
                <span class="sched-type-tag ${tagClass}">${Mask.escapeHtml(s.type)}</span>
                <span class="sched-type-tag">${Mask.escapeHtml(s.section)}・${s.char_count}字</span>
                ${isToday ? '<span class="badge badge-accent">今日</span>' : ''}
              </div>
              <div class="sched-status">
                ${p.audio_file_id ? '<span title="已有音檔">🎵</span>' : ''}
                ${p.is_weak ? '<span title="易錯句">⭐</span>' : ''}
                <span>${p.total_reps} 遍</span>
                ${p.is_done ? '<span class="done-mark">✓ 熟背</span>' : ''}
              </div>
            </div>
            <div class="sched-preview">${Mask.escapeHtml(preview)}</div>
            ${p.note ? `<div class="sched-note-chip">筆記：${Mask.escapeHtml(p.note)}</div>` : ''}
          </button>
        `;
      })
      .join('');
  }

  // ==================== Render TAB 3: 會考計時與統計 ====================
  function formatClock(sec) {
    const abs = Math.abs(sec);
    const m = String(Math.floor(abs / 60)).padStart(2, '0');
    const s = String(abs % 60).padStart(2, '0');
    return `${sec < 0 ? '-' : ''}${m}:${s}`;
  }

  function renderTimerUI() {
    const clockEl = $('timer-clock');
    clockEl.textContent = formatClock(timerState.remainingSec);
    clockEl.classList.toggle('warning', timerState.remainingSec <= 60 && timerState.remainingSec > 0);
    clockEl.classList.toggle('overtime', timerState.remainingSec <= 0);
    $('timer-sub').textContent = `${timerState.label}・限時 ${Math.round(timerState.limitSec / 60)} 分鐘`;
    $('btn-timer-start').textContent = timerState.running ? '暫停計時' : '開始計時';

    $('deduction-num').textContent = timerState.deductions;
    const statusEl = $('deduction-status');
    const passed = timerState.deductions <= 5 && timerState.remainingSec >= 0;
    statusEl.textContent = passed ? '目前合格 (≤5分)' : '待加強 (>5分或超時)';
    statusEl.className = `deduction-status ${passed ? 'pass' : 'fail'}`;

    const records = Store.getExamRecords();
    const histEl = $('exam-history');
    if (records.length === 0) {
      histEl.innerHTML = '';
    } else {
      histEl.innerHTML = records
        .slice(0, 5)
        .map((r) => {
          const d = new Date(r.timestamp);
          const dateStr = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          return `
            <div class="exam-hist-row">
              <span>${Mask.escapeHtml(r.label)}（${dateStr}）</span>
              <span>用時 ${formatClock(r.elapsedSec)} ・ 扣 ${r.deductions} 分 ${r.passed ? '✅' : '⚠️'}</span>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderCalendar() {
    const dailyMap = Store.getDailyStatsMap();
    const todayKey = Store.getLocalDateStr();

    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

    const cells = [];
    for (let i = 0; i < firstDay; i++) {
      cells.push('<div class="cal-cell empty"></div>');
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const info = dailyMap[key];
      const reps = info ? Math.max(0, info.reps) : 0;
      let lvl = '';
      if (reps >= 20) lvl = 'lvl-4';
      else if (reps >= 10) lvl = 'lvl-3';
      else if (reps >= 5) lvl = 'lvl-2';
      else if (reps >= 1) lvl = 'lvl-1';

      cells.push(`
        <button class="cal-cell ${lvl} ${key === todayKey ? 'is-today' : ''}" data-cal-date="${key}" type="button">
          <span>${day}</span>
          ${reps > 0 ? `<span class="cal-cell-count">${reps}遍</span>` : ''}
        </button>
      `);
    }
    $('cal-grid').innerHTML = cells.join('');
  }

  function renderYearBars(periodStats) {
    $('year-chart-title').textContent = `${calYear} 年每月背誦分佈`;
    const maxReps = Math.max(1, ...periodStats.months.map((m) => m.reps));
    const curYear = nowDate.getFullYear();
    const curMonthNum = nowDate.getMonth() + 1;

    $('year-bars-grid').innerHTML = periodStats.months
      .map((m) => {
        const pct = m.reps > 0 ? Math.max(8, Math.round((m.reps / maxReps) * 100)) : 0;
        const isCur = calYear === curYear && m.month === curMonthNum;
        return `
          <button class="year-bar-item ${isCur ? 'is-cur-month' : ''}" data-year-month="${m.month}" type="button" title="${calYear}年${m.month}月：${m.reps} 遍（${m.days} 天）">
            <span class="year-bar-val ${m.reps === 0 ? 'zero' : ''}">${m.reps > 0 ? m.reps : '·'}</span>
            <div class="year-bar-track">
              <div class="year-bar-fill" style="height: ${pct}%;"></div>
            </div>
            <span class="year-bar-lbl">${m.month}月</span>
          </button>
        `;
      })
      .join('');
  }

  function renderLogsList() {
    const logs = Store.getLogs();
    $('logs-count-badge').textContent = `${logs.length} 筆`;
    const logsEl = $('logs-list');
    if (logs.length === 0) {
      logsEl.innerHTML = '<div class="empty-state">尚未有打卡紀錄，回到「今日背誦」按下 +1 遍開始累積吧！</div>';
    } else {
      logsEl.innerHTML = logs
        .slice(0, 30)
        .map((l) => {
          const d = new Date(l.timestamp);
          const datePart = l.date ? `${Number(l.date.slice(5, 7))}/${Number(l.date.slice(8, 10))}` : `${d.getMonth() + 1}/${d.getDate()}`;
          const hhmm = !isNaN(d.getTime())
            ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
            : '';
          const charsText = l.chars ? ` ・ 約 ${Number(l.chars).toLocaleString()} 字` : '';
          return `
            <div class="log-row">
              <div class="log-main">
                <div class="log-title">${datePart}・${Mask.escapeHtml(l.label || l.schedule_id)}</div>
                <div class="log-time">更新 ${hhmm} ・ ${Mask.escapeHtml(l.mode || '看書讀')}${charsText}</div>
              </div>
              <div class="log-delta">${l.delta} 遍</div>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderStatsView() {
    const isYear = statsMode === 'year';
    const overall = Store.getOverallStats();
    const period = Store.getPeriodStats(statsMode, calYear, calMonth);

    $('stats-period-select').value = statsMode;
    $('stats-period-label').textContent = isYear ? `${calYear} 年` : `${calYear}年 ${calMonth + 1}月`;

    $('stat-streak').textContent = overall.streak;
    $('stat-period-days').textContent = period.activeDays;
    $('stat-period-days-lbl').textContent = isYear ? '本年打卡天數' : '本月打卡天數';
    $('stat-period-reps').textContent = period.totalReps.toLocaleString();
    $('stat-period-reps-lbl').textContent = isYear ? '本年背誦遍數' : '本月背誦遍數';
    $('stat-period-chars').textContent = period.totalChars.toLocaleString();
    $('stat-period-chars-lbl').textContent = isYear ? '本年誦讀字數' : '本月誦讀字數';

    // 歷史累計總覽
    $('stat-today-reps').textContent = overall.todayReps;
    $('stat-total-reps').textContent = overall.totalReps.toLocaleString();
    $('stat-total-chars').textContent = overall.totalChars.toLocaleString();

    // 切換月視圖 / 年視圖
    $('stats-month-view').classList.toggle('hidden', isYear);
    $('stats-year-view').classList.toggle('hidden', !isYear);
    if (isYear) {
      renderYearBars(period);
    } else {
      renderCalendar();
    }

    // 書目分佈
    $('breakdown-card-title').textContent = isYear
      ? `${calYear} 年各書目背誦分佈`
      : `${calYear}年 ${calMonth + 1}月各書目分佈`;
    const bdEl = $('stats-book-breakdown');
    if (period.byBook.length === 0) {
      bdEl.innerHTML = `<div class="empty-state">${isYear ? '該年度' : '該月份'}尚無背誦打卡紀錄</div>`;
    } else {
      const maxBookReps = Math.max(1, ...period.byBook.map((b) => b.reps));
      bdEl.innerHTML = period.byBook
        .map((b) => {
          const pct = Math.max(6, Math.round((b.reps / maxBookReps) * 100));
          return `
            <div class="breakdown-row">
              <div class="breakdown-top">
                <span class="breakdown-name">${Mask.escapeHtml(b.name)}</span>
                <span class="breakdown-meta">${b.reps.toLocaleString()} 遍・約 ${b.chars.toLocaleString()} 字</span>
              </div>
              <div class="progress-track">
                <div class="progress-fill" style="width: ${pct}%;"></div>
              </div>
            </div>
          `;
        })
        .join('');
    }

    renderStatsMatrixTable();
  }

  function renderStatsMatrixTable() {
    const matrix = Store.getPeriodMatrix(statsMode, calYear, calMonth);
    const titleEl = $('stats-matrix-title');
    const wrapEl = $('stats-matrix-wrap');
    const resultEl = $('stats-sheet-result');
    const btnSheet = $('btn-generate-stats-sheet');
    const btnCsv = $('btn-export-stats-csv');

    if (titleEl) titleEl.textContent = matrix.title;
    if (resultEl) {
      resultEl.classList.add('hidden');
      resultEl.innerHTML = '';
    }
    if (btnSheet) btnSheet.disabled = matrix.rows.length === 0;
    if (btnCsv) btnCsv.disabled = matrix.rows.length === 0;
    if (!wrapEl) return;

    if (matrix.rows.length === 0) {
      wrapEl.innerHTML = `<div class="empty-state">${matrix.mode === 'year' ? '該年度' : '該月份'}尚無可彙整的經典背誦紀錄</div>`;
      return;
    }

    const headCols = matrix.columns
      .map((col) => `<th class="period-col">${Mask.escapeHtml(col)}</th>`)
      .join('');
    const bodyRows = matrix.rows
      .map((r) => {
        const valCells = r.values
          .map((v) => (v > 0 ? `<td class="period-col has-val">${v}</td>` : '<td class="period-col zero-val">·</td>'))
          .join('');
        return `
          <tr>
            <th class="sticky-col" title="${Mask.escapeHtml(r.name)}">${Mask.escapeHtml(r.name)}</th>
            ${valCells}
            <td class="total-col">${r.total.toLocaleString()}</td>
            <td class="chars-col">${r.totalChars.toLocaleString()}</td>
          </tr>
        `;
      })
      .join('');
    const totalCells = matrix.colTotals
      .map((v) => (v > 0 ? `<td class="period-col">${v}</td>` : '<td class="period-col zero-val">·</td>'))
      .join('');

    wrapEl.innerHTML = `
      <table class="stats-matrix-table ${matrix.mode === 'year' ? 'is-year' : 'is-month'}">
        <thead>
          <tr>
            <th class="sticky-col">經典名稱</th>
            ${headCols}
            <th class="total-col">${Mask.escapeHtml(matrix.totalColLabel)}</th>
            <th class="chars-col">${Mask.escapeHtml(matrix.charsColLabel)}</th>
          </tr>
        </thead>
        <tbody>
          ${bodyRows}
        </tbody>
        <tfoot>
          <tr>
            <th class="sticky-col">${Mask.escapeHtml(matrix.totalRowLabel)}</th>
            ${totalCells}
            <td class="total-col">${matrix.grandTotal.toLocaleString()}</td>
            <td class="chars-col">${matrix.grandChars.toLocaleString()}</td>
          </tr>
        </tfoot>
      </table>
    `;
  }

  // ==================== Render TAB: 常用隨誦 ====================
  function renderChantPickerList(keyword = '') {
    const listEl = $('chant-picker-list');
    if (!listEl) return;
    const chants = Store.getSchedulesByBook('chant');
    const q = String(keyword || '').trim().toLowerCase();
    const filtered = q
      ? chants.filter((c) => {
          const hay = `${c.shortTitle || ''} ${c.section || ''} ${c.subtitle || ''}`.toLowerCase();
          return hay.includes(q);
        })
      : chants;

    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="empty-state">找不到符合的常用隨誦書目</div>';
      return;
    }

    listEl.innerHTML = filtered
      .map((c) => {
        const p = Store.getProgress(c.id);
        const todayReps = Store.getTodayRepsForSchedule(c.id);
        const active = c.id === currentChantId;
        const repBadge =
          todayReps > 0
            ? `今日 +${todayReps}・共 ${p.total_reps} 遍`
            : `累計 ${p.total_reps} 遍`;
        return `
          <button class="chant-card ${active ? 'active' : ''}" data-pick-chant-id="${Mask.escapeHtml(c.id)}" type="button">
            <div class="chant-card-top">
              <span class="chant-card-title">${Mask.escapeHtml(c.shortTitle || c.section)}</span>
              <span class="chant-card-reps ${p.total_reps > 0 ? 'has-reps' : ''}">${repBadge}</span>
            </div>
            <div class="chant-card-meta">${Mask.escapeHtml(c.subtitle || '')}${c.subtitle ? ' ・ ' : ''}${c.char_count.toLocaleString()} 字${active ? ' ・ 閱讀中' : ''}</div>
          </button>
        `;
      })
      .join('');
  }

  function renderChantView() {
    const chants = Store.getSchedulesByBook('chant');
    if (chants.length === 0) return;

    const current = chants.find((c) => c.id === currentChantId) || chants[0];
    currentChantId = current.id;

    // 1. 更新書目數量按鈕與單列橫向滑動膠囊列（書目再多也不撐高頁面）
    const countLbl = $('chant-count-label');
    if (countLbl) countLbl.textContent = `全部 ${chants.length} 部`;

    const stripEl = $('chant-grid');
    stripEl.innerHTML = chants
      .map((c) => {
        const p = Store.getProgress(c.id);
        const todayReps = Store.getTodayRepsForSchedule(c.id);
        const active = c.id === current.id;
        const miniCount =
          todayReps > 0 ? `+${todayReps}` : p.total_reps > 0 ? `${p.total_reps}` : '';
        return `
          <button class="chant-chip ${active ? 'active' : ''}" data-chant-id="${Mask.escapeHtml(c.id)}" type="button" role="tab" aria-selected="${active ? 'true' : 'false'}">
            <span class="chant-chip-title">${Mask.escapeHtml(c.shortTitle || c.section)}</span>
            ${miniCount ? `<span class="chant-chip-badge">${miniCount}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const activeChip = stripEl.querySelector('.chant-chip.active');
    if (activeChip && typeof activeChip.scrollIntoView === 'function') {
      activeChip.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }

    // 2. 閱讀標題與遮罩狀態
    $('chant-doc-title').textContent = current.section;
    $('chant-doc-chars').textContent = `${current.char_count.toLocaleString()} 字`;

    document.querySelectorAll('#chant-mask-tabs .mask-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mask === currentChantMask);
    });

    const hintEl = $('chant-mask-hint');
    if (currentChantMask === 'first') {
      hintEl.textContent = '首字提示：點擊灰底色塊可逐句偷看或隱藏';
      hintEl.classList.remove('hidden');
    } else if (currentChantMask === 'blind') {
      hintEl.textContent = '全盲背模式：長按卡片或下方按鈕偷看（電腦可按住 Shift）';
      hintEl.classList.remove('hidden');
    } else {
      hintEl.classList.add('hidden');
    }

    // 3. 渲染完整段落（含小標與詩偈斷行）
    const blocks = Array.isArray(current.blocks) && current.blocks.length > 0
      ? current.blocks
      : [{ paragraphs: String(current.content || '').split(/\n{2,}/) }];

    const bodyHtml = blocks
      .map((blk) => {
        const headingHtml = blk.heading
          ? `<div class="chant-subheading">${Mask.escapeHtml(blk.heading)}</div>`
          : '';
        const parasHtml = (blk.paragraphs || [])
          .map((para) => `<p class="chant-para">${Mask.renderPassage(para, currentChantMask)}</p>`)
          .join('');
        return headingHtml + parasHtml;
      })
      .join('');

    const bodyEl = $('chant-scripture-body');
    bodyEl.innerHTML = bodyHtml;
    bodyEl.classList.toggle('blind-active', currentChantMask === 'blind');
    bodyEl.classList.remove('peeking');
    $('chant-blind-peek-bar').classList.toggle('hidden', currentChantMask !== 'blind');

    // 4. 統計、底部操作列與筆記
    const prog = Store.getProgress(current.id);
    const todayReps = Store.getTodayRepsForSchedule(current.id);
    $('chant-today-reps').textContent = todayReps;
    $('chant-total-reps').textContent = prog.total_reps.toLocaleString();
    $('chant-last-time').textContent = Store.getLastRecitedLabel(current.id);
    $('chant-mode-meta').textContent = `${Mask.getModeLabel(currentChantMask)}・累計 ${prog.total_reps} 遍`;

    const noteInput = $('chant-note-input');
    if (noteInput.value !== prog.note) {
      noteInput.value = prog.note;
    }
    $('chant-note-saved-tip').textContent = '';

    renderAudioCard('chant-audio-card', current.id);
    updateThumbPlayButton('btn-chant-thumb-play', current.id);
  }

  // ==================== Render TAB 5: 會考書目 ====================
  function renderBooksView() {
    const statusLabels = { todo: '未開始', doing: '背誦中', done: '已熟背' };
    let masteredChars = 0;
    let totalChars = 0;

    const listHtml = Data.PERSONAL_BOOKS.map((book) => {
      const st = Store.getBookEffectiveStatus(book);
      totalChars += book.chars;
      if (st === 'done') masteredChars += book.chars;
      const chantReps = book.linkedChantId ? Store.getProgress(book.linkedChantId).total_reps : 0;
      const extraMeta = book.linkedSection
        ? ' ・ 自動同步進度表'
        : book.linkedChantId
        ? ` ・ 已隨誦 ${chantReps} 遍`
        : '';
      return `
        <div class="book-row">
          <div class="book-info">
            <div class="book-name">${Mask.escapeHtml(book.name)}</div>
            <div class="book-meta">${Mask.escapeHtml(book.category)} ・ ${book.chars.toLocaleString()} 字${extraMeta}</div>
          </div>
          <div class="book-actions-group">
            ${book.linkedChantId ? `<button class="book-jump-btn" data-jump-chant="${Mask.escapeHtml(book.linkedChantId)}" type="button">去複習 ›</button>` : ''}
            <button class="book-status-btn ${st}" data-book-id="${Mask.escapeHtml(book.id)}" type="button" ${book.linkedSection ? 'title="依進度表自動計算，亦可手動點選"' : ''}>
              ${statusLabels[st]}
            </button>
          </div>
        </div>
      `;
    }).join('');

    $('books-list').innerHTML = listHtml;
    $('books-progress-badge').textContent = `${masteredChars.toLocaleString()} / ${totalChars.toLocaleString()} 字`;
    $('books-progress-fill').style.width = `${Math.round((masteredChars / totalChars) * 100)}%`;

    const catalogEl = $('exam-catalog-content');
    if (!catalogEl.dataset.rendered) {
      catalogEl.innerHTML = Object.entries(Data.EXAM_CATALOG)
        .map(
          ([group, items]) => `
          <div class="catalog-group-title">${Mask.escapeHtml(group)}</div>
          <ul class="catalog-list">
            ${items.map((item) => `<li>${Mask.escapeHtml(item)}</li>`).join('')}
          </ul>
        `
        )
        .join('');
      catalogEl.dataset.rendered = '1';
    }

    // 會考計時模擬考與可折疊最近打卡紀錄已移至會考書目頁
    renderTimerUI();
    renderLogsList();
  }

  // ==================== Render TAB 6: 系統設定 ====================
  function renderSettingsView() {
    const settings = Store.getSettings();
    const secrets = Store.getCloudSecretsStatus();
    applyThemeAndFont();
    $('setting-target-reps').value = settings.defaultTargetReps || 10;
    $('setting-start-book').value = settings.startBook || 'last';
    $('setting-haptic').checked = Boolean(settings.haptic);
    $('setting-gas-url').value = settings.gasUrl || '';
    $('gas-status-badge').textContent = settings.gasUrl ? '已設定網址' : '未連結';

    // 存取通行碼：不回填明文，只顯示伺服器與本機狀態
    const tokenInput = $('setting-api-token');
    const tokenBadge = $('api-token-badge');
    const hasLocalToken = Boolean((settings.apiToken || '').trim());
    if (tokenInput) {
      tokenInput.placeholder = secrets.hasApiToken
        ? (hasLocalToken ? '已啟用保護（欲變更請輸入新通行碼）' : '雲端已設通行碼，請輸入後點「從雲端還原」')
        : '輸入自訂存取通行碼（選填，建議設定）';
    }
    if (tokenBadge) {
      tokenBadge.textContent = secrets.hasApiToken
        ? (hasLocalToken ? '已啟用保護 ✓' : '待輸入通行碼')
        : (hasLocalToken ? '本機已填（尚未啟用）' : '未設定');
    }

    // 善行日誌：只顯示「是否已設定」狀態，絕不回填善行 GAS ID 與密碼明文
    const gdGasInput = $('setting-good-deeds-gas');
    const gdTokenInput = $('setting-good-deeds-token');
    const gdNameInput = $('setting-good-deeds-name');
    const gd35NameInput = $('setting-good-deeds-35-name');
    const gdDateInput = $('setting-good-deeds-date');
    const gdBadge = $('good-deeds-status-badge');
    if (gdGasInput) {
      gdGasInput.placeholder = secrets.hasGoodDeedsGasId
        ? '已設定於雲端 ✓（欲更換請重新輸入純 GAS ID）'
        : '善行 GAS 部署作業 ID（例：AKfycb...，僅填 ID）';
    }
    if (gdTokenInput) {
      gdTokenInput.placeholder = secrets.hasGoodDeedsToken
        ? '善行密碼已設定於雲端 ✓（欲更換請重新輸入）'
        : '善行日誌存取密碼（對應善行 GAS 的 API_SECRET）';
    }
    if (gdNameInput) gdNameInput.value = settings.goodDeedsDeedName || '背書';
    if (gd35NameInput) {
      gd35NameInput.value = settings.goodDeedsChant35Name === undefined ? '三十五佛懺' : (settings.goodDeedsChant35Name || '');
    }
    if (gdDateInput && !gdDateInput.value) gdDateInput.value = Store.getLocalDateStr();
    if (gdBadge) {
      const hasGd = Boolean(secrets.hasGoodDeedsGasId);
      const hasGdToken = Boolean(secrets.hasGoodDeedsToken);
      const pendingCount = Array.isArray(settings.goodDeedsPendingEntries)
        ? settings.goodDeedsPendingEntries.length
        : (Array.isArray(settings.goodDeedsPendingDates) ? settings.goodDeedsPendingDates.length : 0);
      const syncedDates = Array.isArray(settings.goodDeedsSyncedDates) ? settings.goodDeedsSyncedDates : [];
      const todayKey = Store.getLocalDateStr();
      const checkedToday = hasGd && hasGdToken && (syncedDates.includes(todayKey) || settings.goodDeedsLastCheckedDate === todayKey);
      gdBadge.textContent = !hasGd
        ? '未設定'
        : !hasGdToken
          ? '待補善行密碼'
          : pendingCount > 0
            ? `已設定・待補送 ${pendingCount} 筆`
            : checkedToday
              ? '已設定・今日已打勾 ✓'
              : '已設定 ✓';
    }

    // 音檔雲端路徑：只顯示「是否已自訂」狀態，絕不回填資料夾 ID 明文
    const folderInput = $('setting-audio-folder');
    if (folderInput) {
      folderInput.placeholder = secrets.hasAudioDriveFolder
        ? '已設定自訂資料夾 ✓（欲更換請重新輸入）'
        : 'https://drive.google.com/drive/folders/... 或資料夾 ID';
    }
    $('audio-folder-badge').textContent = secrets.hasAudioDriveFolder ? '已設定自訂資料夾 ✓' : '預設資料夾';

    // Gemini TTS：只顯示「是否已設定」狀態，絕不回填 API Key 明文
    const geminiInput = $('setting-gemini-key');
    if (geminiInput) {
      geminiInput.placeholder = secrets.hasGeminiApiKey
        ? '已設定於雲端 ✓（欲更換請重新輸入）'
        : 'AIzaSy...（Gemini API Key）';
    }
    $('setting-tts-voice').value = settings.ttsVoice || 'Kore';
    $('setting-tts-model').value = settings.ttsModel || 'gemini-2.5-flash-preview-tts';
    $('tts-status-badge').textContent = secrets.hasGeminiApiKey ? '已設定 ✓' : '未設定';
    const verBadge = $('setting-version-badge');
    if (verBadge) verBadge.textContent = APP_VERSION;
  }

  // ==================== Tab Switching ====================
  function switchTab(tabId) {
    currentTab = tabId;
    closeMobileMenu();
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === tabId);
    });
    document.querySelectorAll('.app-nav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    $('thumb-bar').classList.toggle('hidden', tabId !== 'tab-today');
    $('chant-thumb-bar').classList.toggle('hidden', tabId !== 'tab-chant');

    if (tabId === 'tab-today') renderTodayView();
    if (tabId === 'tab-chant') renderChantView();
    if (tabId === 'tab-schedule') renderScheduleView();
    if (tabId === 'tab-exam') renderStatsView();
    if (tabId === 'tab-books') renderBooksView();
    if (tabId === 'tab-settings') renderSettingsView();

    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    // Navigation (Sidebar on Desktop / Slide-out Drawer on Mobile)
    document.querySelectorAll('.app-nav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    $('btn-mobile-menu').addEventListener('click', () => {
      if ($('app-nav').classList.contains('open')) {
        closeMobileMenu();
      } else {
        openMobileMenu();
      }
    });
    $('btn-close-menu').addEventListener('click', closeMobileMenu);
    $('nav-backdrop').addEventListener('click', closeMobileMenu);

    // Multi-Book Switcher (both Tab 1 & Tab 3)
    document.querySelectorAll('.book-switcher').forEach((switcher) => {
      switcher.addEventListener('click', (e) => {
        const pill = e.target.closest('.book-pill');
        if (!pill || !pill.dataset.book) return;
        triggerHaptic(10);
        switchBook(pill.dataset.book);
      });
    });

    // Prev / Next day / Back to today
    $('btn-prev-day').addEventListener('click', () => {
      const list = Store.getSchedulesByBook(currentBook);
      const idx = list.findIndex((s) => s.id === getCurrentScheduleId());
      if (idx > 0) {
        userNavigatedByBook[currentBook] = true;
        setCurrentScheduleId(list[idx - 1].id);
        randomDrillRanges = null;
        renderTodayView();
      }
    });

    $('btn-next-day').addEventListener('click', () => {
      const list = Store.getSchedulesByBook(currentBook);
      const idx = list.findIndex((s) => s.id === getCurrentScheduleId());
      if (idx >= 0 && idx < list.length - 1) {
        userNavigatedByBook[currentBook] = true;
        setCurrentScheduleId(list[idx + 1].id);
        randomDrillRanges = null;
        renderTodayView();
      }
    });

    $('btn-back-today').addEventListener('click', () => {
      userNavigatedByBook[currentBook] = true;
      setCurrentScheduleId(todayScheduleByBook[currentBook]);
      currentScope = 'day';
      randomDrillRanges = null;
      renderTodayView();
    });

    // Random drill button (入行論隨機抽 5 頌)
    $('btn-random-drill').addEventListener('click', () => {
      randomDrillRanges = drawRandomRxlFive();
      triggerHaptic(12);
      renderTodayView();
      const r = randomDrillRanges[0];
      showToast(`已抽出第 ${r.ch} 品 第 ${r.from}～${r.to} 頌`);
    });

    // Scope switcher
    document.querySelectorAll('#scope-control .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentScope = btn.dataset.scope;
        renderTodayView();
      });
    });

    // Mask mode switcher
    document.querySelectorAll('#mask-tabs .mask-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentMask = btn.dataset.mask;
        renderTodayView();
      });
    });

    // Copy scripture text (今日背誦)
    $('btn-copy-scripture').addEventListener('click', async () => {
      const sid = getCurrentScheduleId();
      const text = getPlainTextForSchedule(sid, currentScope);
      if (!text) {
        showToast('目前沒有可複製的經文內容');
        return;
      }
      triggerHaptic(10);
      const ok = await copyTextToClipboard(text);
      if (ok) {
        const chars = Mask.countChineseChars(text);
        showToast(`已複製經文（${chars.toLocaleString()} 字）✓`);
      } else {
        window.prompt('請手動複製以下經文：', text);
      }
    });

    // Font size +/-
    $('btn-font-dec').addEventListener('click', () => {
      const cur = Store.getSettings().fontSize || 22;
      const next = Math.max(17, cur - 2);
      Store.updateSettings({ fontSize: next });
      applyThemeAndFont();
      showToast(`字體大小：${next}px`);
    });

    $('btn-font-inc').addEventListener('click', () => {
      const cur = Store.getSettings().fontSize || 22;
      const next = Math.min(32, cur + 2);
      Store.updateSettings({ fontSize: next });
      applyThemeAndFont();
      showToast(`字體大小：${next}px`);
    });

    // 首字提示：點擊單句色塊偷看／隱藏
    $('scripture-body').addEventListener('click', (e) => {
      const target = e.target.closest('.mask-hidden');
      if (target) {
        target.classList.toggle('revealed');
        triggerHaptic(8);
      }
    });

    // 全盲背：長按偷看（同時支援按鈕與卡片本體）
    const startPeek = (e) => {
      if (currentMask !== 'blind') return;
      if (e.target.closest('button') && e.target.id !== 'btn-blind-peek') return;
      $('scripture-body').classList.add('peeking');
      $('btn-blind-peek').classList.add('holding');
    };
    const stopPeek = () => {
      $('scripture-body').classList.remove('peeking');
      $('btn-blind-peek').classList.remove('holding');
    };

    const scriptureCard = $('scripture-card');
    scriptureCard.addEventListener('pointerdown', startPeek);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => {
      scriptureCard.addEventListener(ev, stopPeek);
      window.addEventListener(ev, stopPeek);
    });

    // Weak flag & note
    $('btn-toggle-weak').addEventListener('click', () => {
      const updated = Store.toggleWeak(getCurrentScheduleId());
      triggerHaptic(10);
      renderTodayView();
      showToast(updated.is_weak ? '已加入易錯加強清單' : '已取消易錯標記');
    });

    $('today-note-input').addEventListener('input', (e) => {
      const val = e.target.value;
      $('note-saved-tip').textContent = '儲存中…';
      if (noteSaveTimer) clearTimeout(noteSaveTimer);
      noteSaveTimer = setTimeout(() => {
        Store.saveNote(getCurrentScheduleId(), val);
        $('note-saved-tip').textContent = '✓ 已儲存';
      }, 450);
    });

    // Thumb Bar: +1, +5, -1, 熟背
    const handleRep = (delta, btnEl) => {
      const modeLabel = Mask.getModeLabel(currentMask);
      const res = Store.recordRep(getCurrentScheduleId(), delta, modeLabel);
      if (!res) return;
      triggerHaptic(delta > 0 ? 16 : 8);
      if (delta > 0) {
        spawnFloatPlus(`+${delta}`, btnEl);
      }
      renderTodayView();
    };

    $('btn-rep-plus').addEventListener('click', (e) => handleRep(1, e.currentTarget));
    $('btn-rep-plus5').addEventListener('click', (e) => handleRep(5, e.currentTarget));
    $('btn-rep-minus').addEventListener('click', (e) => handleRep(-1, e.currentTarget));

    const handleThumbPlayClick = async (scheduleId) => {
      if (!AudioCtrl || !scheduleId) return;
      const prog = Store.getProgress(scheduleId);
      if (!prog.audio_file_id) return;
      const aState = AudioCtrl.getState();
      const isThis = aState.scheduleId === scheduleId && aState.fileId === prog.audio_file_id;
      triggerHaptic(12);
      if (isThis && (aState.status === 'playing' || aState.status === 'paused')) {
        AudioCtrl.togglePause();
        return;
      }
      delete audioErrorBySchedule[scheduleId];
      try {
        await AudioCtrl.playTimes(scheduleId, prog.audio_file_id, 1, { autoCount: true });
      } catch (err) {
        const fullErr = err.message || '播放音檔失敗';
        audioErrorBySchedule[scheduleId] = fullErr;
        refreshVisibleAudioCards();
        showToast(fullErr, { isError: true });
      }
    };

    $('btn-thumb-play').addEventListener('click', () => handleThumbPlayClick(getCurrentScheduleId()));
    $('btn-chant-thumb-play').addEventListener('click', () => handleThumbPlayClick(currentChantId));

    $('btn-toggle-done').addEventListener('click', () => {
      const updated = Store.toggleDone(getCurrentScheduleId());
      triggerHaptic(20);
      renderTodayView();
      showToast(updated.is_done ? '太棒了！此段已標記熟背過關 ✓' : '已取消熟背標記');
    });

    // Tab 2: Filters (delegated for dynamic filters) & Item Click
    $('schedule-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('.filter-pill');
      if (!btn || !btn.dataset.filter) return;
      filterByBook[currentBook] = btn.dataset.filter;
      renderScheduleView();
    });

    $('schedule-list').addEventListener('click', (e) => {
      const itemBtn = e.target.closest('[data-open-id]');
      if (!itemBtn) return;
      userNavigatedByBook[currentBook] = true;
      setCurrentScheduleId(itemBtn.dataset.openId);
      currentScope = 'day';
      randomDrillRanges = null;
      switchTab('tab-today');
    });

    // ==================== 常用隨誦事件 ====================
    $('chant-grid').addEventListener('click', (e) => {
      const card = e.target.closest('[data-chant-id]');
      if (!card) return;
      currentChantId = card.dataset.chantId;
      triggerHaptic(8);
      renderChantView();
    });

    // 常用隨誦「全部書目＋搜尋」彈窗
    const openChantPicker = () => {
      const searchInp = $('chant-picker-search');
      if (searchInp) searchInp.value = '';
      renderChantPickerList('');
      $('chant-picker-modal').classList.remove('hidden');
      if (searchInp) setTimeout(() => searchInp.focus(), 60);
    };
    const closeChantPicker = () => {
      $('chant-picker-modal').classList.add('hidden');
    };
    $('btn-open-chant-picker').addEventListener('click', openChantPicker);
    $('btn-close-chant-picker').addEventListener('click', closeChantPicker);
    $('chant-picker-modal').addEventListener('click', (e) => {
      if (e.target.id === 'chant-picker-modal') closeChantPicker();
    });
    $('chant-picker-search').addEventListener('input', (e) => {
      renderChantPickerList(e.target.value);
    });
    $('chant-picker-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-pick-chant-id]');
      if (!card) return;
      currentChantId = card.dataset.pickChantId;
      triggerHaptic(8);
      closeChantPicker();
      renderChantView();
    });

    document.querySelectorAll('#chant-mask-tabs .mask-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentChantMask = btn.dataset.mask;
        renderChantView();
      });
    });

    $('btn-copy-chant').addEventListener('click', async () => {
      const text = getPlainTextForSchedule(currentChantId, 'day', { includeHeadings: true });
      if (!text) {
        showToast('目前沒有可複製的經文內容');
        return;
      }
      triggerHaptic(10);
      const ok = await copyTextToClipboard(text);
      if (ok) {
        const chars = Mask.countChineseChars(text);
        showToast(`已複製經文（${chars.toLocaleString()} 字）✓`);
      } else {
        window.prompt('請手動複製以下經文：', text);
      }
    });

    $('btn-chant-font-dec').addEventListener('click', () => $('btn-font-dec').click());
    $('btn-chant-font-inc').addEventListener('click', () => $('btn-font-inc').click());

    $('chant-scripture-body').addEventListener('click', (e) => {
      const target = e.target.closest('.mask-hidden');
      if (target) {
        target.classList.toggle('revealed');
        triggerHaptic(8);
      }
    });

    const startChantPeek = (e) => {
      if (currentChantMask !== 'blind') return;
      if (e.target.closest('button') && e.target.id !== 'btn-chant-blind-peek') return;
      $('chant-scripture-body').classList.add('peeking');
      $('btn-chant-blind-peek').classList.add('holding');
    };
    const stopChantPeek = () => {
      $('chant-scripture-body').classList.remove('peeking');
      $('btn-chant-blind-peek').classList.remove('holding');
    };
    const chantCard = $('chant-scripture-card');
    chantCard.addEventListener('pointerdown', startChantPeek);
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => {
      chantCard.addEventListener(ev, stopChantPeek);
      window.addEventListener(ev, stopChantPeek);
    });

    const handleChantRep = (delta, btnEl) => {
      const modeLabel = Mask.getModeLabel(currentChantMask);
      const res = Store.recordRep(currentChantId, delta, modeLabel);
      if (!res) return;
      triggerHaptic(delta > 0 ? 16 : 8);
      if (delta > 0) {
        spawnFloatPlus(`+${delta}`, btnEl);
      }
      renderChantView();
    };
    $('btn-chant-plus').addEventListener('click', (e) => handleChantRep(1, e.currentTarget));
    $('btn-chant-plus5').addEventListener('click', (e) => handleChantRep(5, e.currentTarget));
    $('btn-chant-minus').addEventListener('click', (e) => handleChantRep(-1, e.currentTarget));

    $('chant-note-input').addEventListener('input', (e) => {
      const val = e.target.value;
      $('chant-note-saved-tip').textContent = '儲存中…';
      if (chantNoteSaveTimer) clearTimeout(chantNoteSaveTimer);
      chantNoteSaveTimer = setTimeout(() => {
        Store.saveNote(currentChantId, val);
        $('chant-note-saved-tip').textContent = '✓ 已儲存';
      }, 450);
    });

    // Add Custom Passage / Chant Modal
    const syncAddModalChantMode = () => {
      const isChant = $('new-is-chant').checked;
      $('new-date-field').classList.toggle('hidden', isChant);
      $('new-date').required = !isChant;
      $('add-modal-title').textContent = isChant ? '新增常用隨誦全文' : '新增自訂背誦段落';
    };
    const openAddModal = (asChant = false) => {
      $('new-date').value = Store.getLocalDateStr();
      $('new-is-chant').checked = Boolean(asChant);
      syncAddModalChantMode();
      $('add-modal').classList.remove('hidden');
    };
    const closeAddModal = () => {
      $('add-modal').classList.add('hidden');
      $('add-passage-form').reset();
    };
    $('new-is-chant').addEventListener('change', syncAddModalChantMode);
    $('btn-open-add-modal').addEventListener('click', () => openAddModal(false));
    $('btn-open-add-chant').addEventListener('click', () => openAddModal(true));
    $('btn-close-add-modal').addEventListener('click', closeAddModal);
    $('btn-cancel-add').addEventListener('click', closeAddModal);
    $('add-modal').addEventListener('click', (e) => {
      if (e.target.id === 'add-modal') closeAddModal();
    });

    $('add-passage-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const isChant = $('new-is-chant').checked;
      const item = Store.addCustomSchedule({
        book: $('new-book').value,
        section: $('new-section').value,
        target_date: $('new-date').value,
        content: $('new-content').value,
        isChant
      });
      closeAddModal();
      showToast(`已新增「${item.section}」（${item.char_count} 字）`);
      if (isChant) {
        currentChantId = item.id;
        switchTab('tab-chant');
      } else {
        currentBook = 'gl';
        setCurrentScheduleId(item.id);
        currentScope = 'day';
        switchTab('tab-today');
      }
    });

    // Tab 3: Exam Timer
    const stopTimer = () => {
      if (timerState.intervalId) {
        clearInterval(timerState.intervalId);
        timerState.intervalId = null;
      }
      timerState.running = false;
    };

    document.querySelectorAll('#exam-presets .preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('#exam-presets .preset-btn').forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');
        stopTimer();
        if (btn.dataset.sec === 'custom') {
          $('custom-min-row').classList.remove('hidden');
        } else {
          $('custom-min-row').classList.add('hidden');
          timerState.limitSec = Number(btn.dataset.sec);
          timerState.remainingSec = timerState.limitSec;
          timerState.label = btn.dataset.label;
          timerState.deductions = 0;
          renderTimerUI();
        }
      });
    });

    $('btn-apply-custom-min').addEventListener('click', () => {
      const mins = Math.max(1, Math.min(60, Number($('custom-min-input').value) || 5));
      stopTimer();
      timerState.limitSec = mins * 60;
      timerState.remainingSec = timerState.limitSec;
      timerState.label = `自訂模擬（${mins}分鐘）`;
      timerState.deductions = 0;
      renderTimerUI();
      showToast(`已設為 ${mins} 分鐘`);
    });

    $('btn-timer-start').addEventListener('click', () => {
      if (timerState.running) {
        stopTimer();
      } else {
        timerState.running = true;
        timerState.intervalId = setInterval(() => {
          timerState.remainingSec -= 1;
          if (timerState.remainingSec === 0) {
            playGentleBell();
            triggerHaptic(80);
            showToast('時間到！請檢視扣分並儲存模擬考成績');
          }
          renderTimerUI();
        }, 1000);
      }
      renderTimerUI();
    });

    $('btn-timer-reset').addEventListener('click', () => {
      stopTimer();
      timerState.remainingSec = timerState.limitSec;
      timerState.deductions = 0;
      renderTimerUI();
    });

    $('btn-deduct-plus').addEventListener('click', () => {
      timerState.deductions += 1;
      triggerHaptic(10);
      renderTimerUI();
    });

    $('btn-deduct-minus').addEventListener('click', () => {
      timerState.deductions = Math.max(0, timerState.deductions - 1);
      renderTimerUI();
    });

    $('btn-save-exam').addEventListener('click', () => {
      stopTimer();
      const elapsedSec = Math.max(0, timerState.limitSec - timerState.remainingSec);
      const passed = timerState.deductions <= 5 && timerState.remainingSec >= 0;
      Store.addExamRecord({
        timestamp: new Date().toISOString(),
        label: timerState.label,
        limitSec: timerState.limitSec,
        elapsedSec,
        deductions: timerState.deductions,
        passed
      });
      renderTimerUI();
      showToast(passed ? '模擬考合格！已儲存紀錄 ✅' : '已儲存模擬考紀錄，繼續加油！');
    });

    // Stats Period Select (月統計 / 年統計) & Navigation
    $('stats-period-select').addEventListener('change', (e) => {
      statsMode = e.target.value === 'year' ? 'year' : 'month';
      $('cal-day-detail').classList.add('hidden');
      renderStatsView();
    });

    $('btn-stats-prev').addEventListener('click', () => {
      if (statsMode === 'year') {
        calYear -= 1;
      } else {
        calMonth -= 1;
        if (calMonth < 0) {
          calMonth = 11;
          calYear -= 1;
        }
      }
      $('cal-day-detail').classList.add('hidden');
      renderStatsView();
    });

    $('btn-stats-next').addEventListener('click', () => {
      if (statsMode === 'year') {
        calYear += 1;
      } else {
        calMonth += 1;
        if (calMonth > 11) {
          calMonth = 0;
          calYear += 1;
        }
      }
      $('cal-day-detail').classList.add('hidden');
      renderStatsView();
    });

    // 年統計點擊任一月份直接鑽取到該月統計
    $('year-bars-grid').addEventListener('click', (e) => {
      const bar = e.target.closest('[data-year-month]');
      if (!bar) return;
      calMonth = Number(bar.dataset.yearMonth) - 1;
      statsMode = 'month';
      $('cal-day-detail').classList.add('hidden');
      renderStatsView();
    });

    $('cal-grid').addEventListener('click', (e) => {
      const cell = e.target.closest('[data-cal-date]');
      if (!cell) return;
      const dateStr = cell.dataset.calDate;
      const info = Store.getDailyStatsMap()[dateStr];
      const detail = $('cal-day-detail');
      if (!info || info.reps <= 0) {
        detail.textContent = `${dateStr}：當日無背誦打卡紀錄`;
      } else {
        detail.textContent = `${dateStr}：共背誦 ${info.reps} 遍（約 ${info.chars.toLocaleString()} 字），涵蓋 ${info.logs.length} 部書目`;
      }
      detail.classList.remove('hidden');
    });

    // 產生 Google Sheet 統計工作表 & 下載統計矩陣 CSV
    $('btn-generate-stats-sheet').addEventListener('click', async () => {
      const btn = $('btn-generate-stats-sheet');
      const resultEl = $('stats-sheet-result');
      btn.disabled = true;
      const origText = btn.textContent;
      btn.textContent = '產生中…';
      try {
        const res = await Store.generateStatsSheetInCloud(statsMode, calYear, calMonth);
        if (res.ok) {
          showToast(`已產生 Google Sheet 工作表「${res.sheetName}」✓`);
          if (resultEl) {
            const safeName = Mask.escapeHtml(res.sheetName);
            const hasSafeUrl = /^https:\/\/docs\.google\.com\/spreadsheets\//i.test(res.sheetUrl || '');
            resultEl.innerHTML = `
              <span>✓ 已在 Google 試算表更新工作表「<strong>${safeName}</strong>」（共 ${res.rowCount} 部經典）</span>
              ${hasSafeUrl ? `<a class="stats-sheet-link" href="${Mask.escapeHtml(res.sheetUrl)}" target="_blank" rel="noopener noreferrer">開啟試算表 ↗</a>` : ''}
            `;
            resultEl.classList.remove('hidden');
          }
        } else {
          showToast(`產生失敗：${res.error}`, { isError: true });
        }
      } finally {
        btn.disabled = false;
        btn.textContent = origText;
      }
    });

    $('btn-export-stats-csv').addEventListener('click', () => {
      const m = Store.getPeriodMatrix(statsMode, calYear, calMonth);
      if (m.rows.length === 0) {
        showToast('此區間尚無可匯出的背誦紀錄');
        return;
      }
      const csv = Store.exportPeriodMatrixCSV(statsMode, calYear, calMonth);
      downloadFile(`${m.sheetName}.csv`, csv, 'text/csv;charset=utf-8');
      showToast(`已下載「${m.sheetName}.csv」✓`);
    });

    // Tab 5: Books status toggle & jump to chant
    $('books-list').addEventListener('click', (e) => {
      const jumpBtn = e.target.closest('[data-jump-chant]');
      if (jumpBtn) {
        currentChantId = jumpBtn.dataset.jumpChant;
        switchTab('tab-chant');
        return;
      }
      const btn = e.target.closest('[data-book-id]');
      if (!btn) return;
      Store.cycleBookStatus(btn.dataset.bookId);
      triggerHaptic(10);
      renderBooksView();
    });

    // Tab 6: Settings
    $('setting-theme-group').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-theme-val]');
      if (!btn) return;
      const val = btn.dataset.themeVal;
      Store.updateSettings({ theme: val });
      applyThemeAndFont();
      triggerHaptic(8);
      showToast(val === 'dark' ? '已切換為深色夜讀模式 ☾' : '已切換為護眼暖米紙模式 ☀');
    });

    $('btn-setting-font-dec').addEventListener('click', () => $('btn-font-dec').click());
    $('btn-setting-font-inc').addEventListener('click', () => $('btn-font-inc').click());

    $('setting-target-reps').addEventListener('change', (e) => {
      const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
      Store.updateSettings({ defaultTargetReps: val }, { syncToCloud: true });
      showToast(`每日目標已設為 ${val} 遍（已排入雲端同步）`);
    });

    const saveAudioFolder = async () => {
      const folder = $('setting-audio-folder').value.trim();
      if (!folder) {
        showToast('請輸入 Google Drive 資料夾網址或 ID（欲恢復預設請點「改回預設資料夾」）');
        return;
      }
      const btn = $('btn-save-audio-folder');
      btn.disabled = true;
      try {
        const res = await Store.updateCloudSecrets({ audioDriveFolder: folder });
        if (res.ok) {
          $('setting-audio-folder').value = '';
          renderSettingsView();
          showToast('已安全儲存音檔雲端路徑至 GAS 伺服器 ✓');
        } else {
          showToast(`儲存失敗：${res.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    };
    $('btn-save-audio-folder').addEventListener('click', saveAudioFolder);
    $('btn-clear-audio-folder').addEventListener('click', async () => {
      const btn = $('btn-clear-audio-folder');
      btn.disabled = true;
      try {
        const res = await Store.updateCloudSecrets({ audioDriveFolder: '' });
        if (res.ok) {
          $('setting-audio-folder').value = '';
          renderSettingsView();
          showToast('已改回預設私人資料夾「背誦會考音檔」✓');
        } else {
          showToast(`清除失敗：${res.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    });

    // Gemini TTS 設定儲存與清除（API Key 僅存入 GAS ScriptProperties，不回傳前端）
    const saveTtsSettings = async () => {
      const key = ($('setting-gemini-key').value || '').trim();
      const voice = $('setting-tts-voice').value || 'Kore';
      const model = $('setting-tts-model').value || 'gemini-2.5-flash-preview-tts';
      Store.updateSettings({ ttsVoice: voice, ttsModel: model }, { syncToCloud: true });

      if (key) {
        const btn = $('btn-save-tts-settings');
        btn.disabled = true;
        try {
          const res = await Store.updateCloudSecrets({ geminiApiKey: key });
          if (res.ok) {
            $('setting-gemini-key').value = '';
            renderSettingsView();
            showToast(`已安全儲存 Gemini API Key 與聲線（${voice}）✓`);
          } else {
            showToast(`金鑰儲存失敗：${res.error}`);
          }
        } finally {
          btn.disabled = false;
        }
      } else {
        renderSettingsView();
        showToast(`已更新朗讀聲線（${voice}）與模型設定 ✓`);
      }
    };
    $('btn-save-tts-settings').addEventListener('click', saveTtsSettings);
    $('btn-clear-gemini-key').addEventListener('click', async () => {
      if (!window.confirm('確定要清除雲端儲存的 Gemini API Key 嗎？')) return;
      const btn = $('btn-clear-gemini-key');
      btn.disabled = true;
      try {
        const res = await Store.updateCloudSecrets({ geminiApiKey: '' });
        if (res.ok) {
          $('setting-gemini-key').value = '';
          renderSettingsView();
          showToast('已清除雲端 Gemini API Key');
        } else {
          showToast(`清除失敗：${res.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    });

    // 共用音檔上傳、TTS 產檔、錄音與播放事件（今日背誦 ＋ 常用隨誦）
    const handleAudioCardClick = async (e) => {
      const errCopyBtn = e.target.closest('[data-audio-err-copy]');
      if (errCopyBtn) {
        const sid = errCopyBtn.dataset.audioErrCopy;
        const msg = audioErrorBySchedule[sid] || '';
        if (msg) {
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(msg);
              showToast('已複製完整錯誤訊息 ✓');
            } else {
              window.prompt('請複製以下錯誤訊息：', msg);
            }
          } catch (_) {
            window.prompt('請複製以下錯誤訊息：', msg);
          }
        }
        return;
      }

      const errDismissBtn = e.target.closest('[data-audio-err-dismiss]');
      if (errDismissBtn) {
        delete audioErrorBySchedule[errDismissBtn.dataset.audioErrDismiss];
        refreshVisibleAudioCards();
        return;
      }

      const ttsGenBtn = e.target.closest('[data-audio-tts-gen]');
      if (ttsGenBtn && AudioCtrl) {
        const settings = Store.getSettings();
        const secrets = Store.getCloudSecretsStatus();
        if (!(settings.gasUrl || '').trim()) {
          showToast('請先至「系統設定」設定 Google Sheets 雲端同步網址');
          switchTab('tab-settings');
          return;
        }
        if (!secrets.hasGeminiApiKey) {
          showToast('請先至「系統設定 → AI 語音產生音檔」儲存 Gemini API Key');
          switchTab('tab-settings');
          return;
        }
        const sid = ttsGenBtn.dataset.audioTtsGen;
        const text = getPlainTextForSchedule(sid);
        if (!text) {
          showToast('此進度沒有可朗讀的原文');
          return;
        }
        const sched = Store.getScheduleById(sid);
        const labelHint = sched ? `${sched.section}_${sched.date_label || ''}` : sid;
        triggerHaptic(14);
        delete audioErrorBySchedule[sid];
        generatingTtsScheduleId = sid;
        refreshVisibleAudioCards();
        try {
          const res = await AudioCtrl.generateTtsAudio(sid, text, labelHint);
          showToast(`AI 音檔「${res.file_name}」已產生並上傳雲端 ✓`);
        } catch (err) {
          const fullErr = `TTS 產生失敗：${err.message || err}`;
          audioErrorBySchedule[sid] = fullErr;
          showToast(fullErr, { isError: true });
        } finally {
          generatingTtsScheduleId = null;
          refreshVisibleAudioCards();
        }
        return;
      }

      const speechPlayBtn = e.target.closest('[data-speech-play]');
      if (speechPlayBtn && AudioCtrl) {
        const sid = speechPlayBtn.dataset.speechPlay;
        const times = Number(speechPlayBtn.dataset.times || 1);
        const text = getPlainTextForSchedule(sid);
        triggerHaptic(10);
        try {
          AudioCtrl.speakTimes(sid, text, times);
        } catch (err) {
          showToast(err.message || '無法啟動瀏覽器朗讀');
        }
        return;
      }

      if (e.target.closest('[data-speech-stop]') && AudioCtrl) {
        AudioCtrl.stopSpeech();
        return;
      }

      const recStartBtn = e.target.closest('[data-audio-rec-start]');
      if (recStartBtn && AudioCtrl) {
        if (!(Store.getSettings().gasUrl || '').trim()) {
          showToast('請先至「系統設定」設定 Google Sheets 雲端同步網址');
          switchTab('tab-settings');
          return;
        }
        const sid = recStartBtn.dataset.audioRecStart;
        const sched = Store.getScheduleById(sid);
        const hint = sched ? `${sched.section}_${sched.date_label || ''}` : sid;
        triggerHaptic(14);
        try {
          await AudioCtrl.startRecording(sid, hint);
        } catch (err) {
          showToast(err.message || '無法開始錄音');
        }
        return;
      }

      if (e.target.closest('[data-audio-rec-stop]') && AudioCtrl) {
        triggerHaptic(14);
        AudioCtrl.stopRecording();
        return;
      }

      if (e.target.closest('[data-audio-rec-preview]') && AudioCtrl) {
        AudioCtrl.togglePreviewPlay();
        return;
      }

      if (e.target.closest('[data-audio-rec-discard]') && AudioCtrl) {
        AudioCtrl.discardRecording();
        showToast('已取消錄音');
        return;
      }

      const recUploadBtn = e.target.closest('[data-audio-rec-upload]');
      if (recUploadBtn && AudioCtrl) {
        const sid = recUploadBtn.dataset.audioRecUpload;
        delete audioErrorBySchedule[sid];
        uploadingScheduleId = sid;
        refreshVisibleAudioCards();
        try {
          const res = await AudioCtrl.uploadRecordedAudio();
          showToast(`錄音「${res.file_name}」已上傳至雲端 ✓`);
        } catch (err) {
          const fullErr = `錄音上傳失敗：${err.message || err}`;
          audioErrorBySchedule[sid] = fullErr;
          showToast(fullErr, { isError: true });
        } finally {
          uploadingScheduleId = null;
          refreshVisibleAudioCards();
        }
        return;
      }

      const uploadBtn = e.target.closest('[data-audio-upload]');
      if (uploadBtn) {
        if (!(Store.getSettings().gasUrl || '').trim()) {
          showToast('請先至「系統設定」設定 Google Sheets 雲端同步網址');
          switchTab('tab-settings');
          return;
        }
        audioUploadTargetId = uploadBtn.dataset.audioUpload;
        $('audio-file-input').click();
        return;
      }

      const playBtn = e.target.closest('[data-audio-play]');
      if (playBtn && AudioCtrl) {
        const sid = playBtn.dataset.audioPlay;
        const times = Number(playBtn.dataset.times || 1);
        const prog = Store.getProgress(sid);
        if (!prog.audio_file_id) return;
        delete audioErrorBySchedule[sid];
        triggerHaptic(12);
        try {
          await AudioCtrl.playTimes(sid, prog.audio_file_id, times);
        } catch (err) {
          const fullErr = err.message || '播放音檔失敗';
          audioErrorBySchedule[sid] = fullErr;
          refreshVisibleAudioCards();
          showToast(fullErr, { isError: true });
        }
        return;
      }

      if (e.target.closest('[data-audio-pause]') && AudioCtrl) {
        AudioCtrl.togglePause();
        return;
      }

      if (e.target.closest('[data-audio-stop]') && AudioCtrl) {
        AudioCtrl.stop();
        return;
      }

      if (e.target.closest('[data-audio-speed]') && AudioCtrl) {
        const sp = AudioCtrl.cycleSpeed();
        showToast(`播放速度：${sp}x`);
        return;
      }

      const removeBtn = e.target.closest('[data-audio-remove]');
      if (removeBtn && AudioCtrl) {
        const sid = removeBtn.dataset.audioRemove;
        if (!window.confirm('確定要刪除此進度的音檔嗎？（會同步將 Google 雲端硬碟上的音檔移至垃圾桶）')) return;
        delete audioErrorBySchedule[sid];
        deletingScheduleId = sid;
        refreshVisibleAudioCards();
        try {
          await AudioCtrl.deleteAudio(sid);
          showToast('已刪除此段音檔並移至 Google Drive 垃圾桶 ✓');
        } catch (err) {
          const fullErr = `刪除音檔失敗：${err.message || err}`;
          audioErrorBySchedule[sid] = fullErr;
          showToast(fullErr, { isError: true });
        } finally {
          deletingScheduleId = null;
          refreshVisibleAudioCards();
        }
      }
    };

    const handleAudioSeek = (e) => {
      const range = e.target.closest('[data-audio-seek]');
      if (range && AudioCtrl) {
        AudioCtrl.seekTo(Number(range.value) / 1000);
      }
    };

    ['today-audio-card', 'chant-audio-card'].forEach((cid) => {
      $(cid).addEventListener('click', handleAudioCardClick);
      $(cid).addEventListener('input', handleAudioSeek);
    });

    $('audio-file-input').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!file || !audioUploadTargetId || !AudioCtrl) return;

      const targetId = audioUploadTargetId;
      delete audioErrorBySchedule[targetId];
      uploadingScheduleId = targetId;
      refreshVisibleAudioCards();
      try {
        const res = await AudioCtrl.uploadAudio(targetId, file);
        showToast(`音檔「${res.file_name}」已上傳至雲端 ✓`);
      } catch (err) {
        const fullErr = `音檔上傳失敗：${err.message || err}`;
        audioErrorBySchedule[targetId] = fullErr;
        showToast(fullErr, { isError: true });
      } finally {
        uploadingScheduleId = null;
        refreshVisibleAudioCards();
      }
    });

    if (AudioCtrl) {
      let lastAudioStatusKey = '';
      AudioCtrl.setListeners({
        onChange: (aState) => {
          const statusKey = `${aState.scheduleId}|${aState.status}|${aState.currentRound}|${aState.targetRounds}|${aState.speed}`;
          if (statusKey !== lastAudioStatusKey) {
            lastAudioStatusKey = statusKey;
            refreshVisibleAudioCards();
          } else {
            updateAudioProgressInPlace(aState);
          }
        },
        onDone: ({ scheduleId, targetRounds, isSpeech, autoCount }) => {
          if (autoCount && scheduleId && !isSpeech) {
            const sched = Store.getScheduleById(scheduleId);
            const isChant = Boolean(sched && sched.bookId === 'chant');
            const modeLabel = Mask.getModeLabel(isChant ? currentChantMask : currentMask);
            const res = Store.recordRep(scheduleId, 1, modeLabel);
            if (res) {
              triggerHaptic(16);
              const anchorBtn = isChant ? $('btn-chant-thumb-play') : $('btn-thumb-play');
              if (anchorBtn && !anchorBtn.closest('.hidden')) {
                spawnFloatPlus('+1', anchorBtn);
              }
              rerenderCurrentTab();
              showToast('音檔播畢，已自動 +1 遍 ✓');
              return;
            }
          }
          showToast(isSpeech ? `內建語音已朗讀完畢（共 ${targetRounds} 次）✓` : `音檔已播放完畢（共 ${targetRounds} 次）✓`);
        },
        onRecord: () => {
          refreshVisibleAudioCards();
        },
        onSpeech: () => {
          refreshVisibleAudioCards();
        }
      });
    }

    $('setting-start-book').addEventListener('change', (e) => {
      Store.updateSettings({ startBook: e.target.value });
      showToast('已儲存開啟網站預設書目');
    });

    $('setting-haptic').addEventListener('change', (e) => {
      Store.updateSettings({ haptic: e.target.checked });
    });

    // 連動善行日誌自動打卡設定（善行 GAS ID 與密碼皆僅存 GAS ScriptProperties，不留前端明文）
    const isStrictGasId = (raw) => /^[A-Za-z0-9_-]{20,120}$/.test(String(raw || '').trim());

    const collectGoodDeedsSecretsPatch = () => {
      const gasId = ($('setting-good-deeds-gas').value || '').trim();
      const gdToken = ($('setting-good-deeds-token')?.value || '').trim();
      if (gasId && !isStrictGasId(gasId)) {
        return { error: '善行 GAS 請只輸入部署作業 ID（例如 AKfycb...），請勿貼入網址' };
      }
      const patch = {};
      if (gasId) patch.goodDeedsGasId = gasId;
      if (gdToken) patch.goodDeedsToken = gdToken;
      return { patch };
    };

    const btnSaveGoodDeeds = $('btn-save-good-deeds');
    if (btnSaveGoodDeeds) {
      btnSaveGoodDeeds.addEventListener('click', async () => {
        const deedName = ($('setting-good-deeds-name').value || '').trim() || '背書';
        const chant35Name = ($('setting-good-deeds-35-name')?.value || '').trim();
        const { patch, error } = collectGoodDeedsSecretsPatch();
        if (error) {
          showToast(error);
          return;
        }
        Store.updateSettings(
          { goodDeedsDeedName: deedName, goodDeedsChant35Name: chant35Name },
          { syncToCloud: true }
        );

        const summaryDesc = chant35Name ? `「${deedName}」與「${chant35Name}」` : `「${deedName}」`;
        if (Object.keys(patch).length === 0) {
          renderSettingsView();
          showToast(`已更新對應善行名稱：${summaryDesc} ✓`);
          return;
        }
        btnSaveGoodDeeds.disabled = true;
        try {
          const res = await Store.updateCloudSecrets(patch);
          if (res.ok) {
            $('setting-good-deeds-gas').value = '';
            if ($('setting-good-deeds-token')) $('setting-good-deeds-token').value = '';
            renderSettingsView();
            showToast(`已安全儲存善行連動設定！之後將自動幫${summaryDesc}打勾 ✓`);
          } else {
            showToast(`儲存失敗：${res.error}`);
          }
        } finally {
          btnSaveGoodDeeds.disabled = false;
        }
      });
    }

    const btnClearGoodDeeds = $('btn-clear-good-deeds');
    if (btnClearGoodDeeds) {
      btnClearGoodDeeds.addEventListener('click', async () => {
        if (!window.confirm('確定要清除雲端儲存的善行日誌連動設定與密碼嗎？')) return;
        btnClearGoodDeeds.disabled = true;
        try {
          const res = await Store.updateCloudSecrets({ goodDeedsGasId: '', goodDeedsToken: '' });
          if (res.ok) {
            $('setting-good-deeds-gas').value = '';
            if ($('setting-good-deeds-token')) $('setting-good-deeds-token').value = '';
            renderSettingsView();
            showToast('已清除善行日誌連動');
          } else {
            showToast(`清除失敗：${res.error}`);
          }
        } finally {
          btnClearGoodDeeds.disabled = false;
        }
      });
    }

    const btnTestGoodDeeds = $('btn-test-good-deeds');
    if (btnTestGoodDeeds) {
      btnTestGoodDeeds.addEventListener('click', async () => {
        const deedName = ($('setting-good-deeds-name').value || '').trim() || '背書';
        const chant35Name = ($('setting-good-deeds-35-name')?.value || '').trim();
        const testType = $('setting-good-deeds-test-type')?.value || 'recite';
        const targetDeed = testType === 'chant35' ? chant35Name : deedName;
        const targetDate = ($('setting-good-deeds-date')?.value || '').trim() || Store.getLocalDateStr();
        const { patch, error } = collectGoodDeedsSecretsPatch();
        if (error) {
          showToast(error);
          return;
        }
        Store.updateSettings(
          { goodDeedsDeedName: deedName, goodDeedsChant35Name: chant35Name },
          { syncToCloud: true }
        );
        if (!targetDeed) {
          showToast('請先填入三十五佛善行名稱');
          return;
        }

        btnTestGoodDeeds.disabled = true;
        btnTestGoodDeeds.textContent = '連線打卡中…';
        try {
          if (Object.keys(patch).length > 0) {
            const saveRes = await Store.updateCloudSecrets(patch);
            if (!saveRes.ok) {
              showToast(`儲存善行連動設定失敗：${saveRes.error}`);
              return;
            }
            $('setting-good-deeds-gas').value = '';
            if ($('setting-good-deeds-token')) $('setting-good-deeds-token').value = '';
          }
          if (!Store.getCloudSecretsStatus().hasGoodDeedsGasId) {
            showToast('請先填入善行日誌的 GAS 部署作業 ID');
            return;
          }
          const res = await Store.notifyGoodDeedsCheckin({ dateStr: targetDate, deedName: targetDeed, force: true });
          renderSettingsView();
          if (res.ok) {
            showToast(`已幫 ${res.date} 的善行「${res.deedName}」打勾 ✓`);
          } else {
            showToast(`連動失敗：${res.error}`);
          }
        } finally {
          btnTestGoodDeeds.disabled = false;
          btnTestGoodDeeds.textContent = '指定日期打勾';
        }
      });
    }

    const btnSyncRecentGoodDeeds = $('btn-sync-recent-good-deeds');
    if (btnSyncRecentGoodDeeds) {
      btnSyncRecentGoodDeeds.addEventListener('click', async () => {
        const deedName = ($('setting-good-deeds-name').value || '').trim() || '背書';
        const chant35Name = ($('setting-good-deeds-35-name')?.value || '').trim();
        const { patch, error } = collectGoodDeedsSecretsPatch();
        if (error) {
          showToast(error);
          return;
        }
        Store.updateSettings(
          { goodDeedsDeedName: deedName, goodDeedsChant35Name: chant35Name },
          { syncToCloud: true }
        );

        btnSyncRecentGoodDeeds.disabled = true;
        btnSyncRecentGoodDeeds.textContent = '補同步中…';
        try {
          if (Object.keys(patch).length > 0) {
            const saveRes = await Store.updateCloudSecrets(patch);
            if (!saveRes.ok) {
              showToast(`儲存善行連動設定失敗：${saveRes.error}`);
              return;
            }
            $('setting-good-deeds-gas').value = '';
            if ($('setting-good-deeds-token')) $('setting-good-deeds-token').value = '';
          }
          if (!Store.getCloudSecretsStatus().hasGoodDeedsGasId) {
            showToast('請先填入善行日誌的 GAS 部署作業 ID');
            return;
          }
          const res = await Store.syncRecentLogsToGoodDeeds(31);
          renderSettingsView();
          if (res.ok) {
            showToast(res.syncedCount > 0 ? `已補同步 ${res.syncedCount} 筆善行打卡（含背書／三十五佛）✓` : (res.message || '近期紀錄皆已同步 ✓'));
          } else {
            showToast(res.syncedCount > 0 ? `已補同步 ${res.syncedCount} 筆，部分失敗：${res.error}` : `補同步失敗：${res.error}`);
          }
        } finally {
          btnSyncRecentGoodDeeds.disabled = false;
          btnSyncRecentGoodDeeds.textContent = '補同步近期紀錄';
        }
      });
    }

    // 恢復網路連線時自動補送離線期間的善行打卡日期
    window.addEventListener('online', () => {
      Store.flushGoodDeedsQueue();
    });

    // GAS Sync controls（驗證嚴格 GAS 網址格式，支援本機帶入存取通行碼）
    const applyTypedLocalToken = () => {
      const typedToken = ($('setting-api-token')?.value || '').trim();
      if (typedToken) {
        Store.updateSettings({ apiToken: typedToken });
        $('setting-api-token').value = '';
      }
    };

    $('btn-gas-save-sync').addEventListener('click', async () => {
      const url = $('setting-gas-url').value.trim();
      if (!url) {
        Store.updateSettings({ gasUrl: '' });
        renderSettingsView();
        showToast('已清除雲端網址，切換為本機離線模式');
        return;
      }
      if (!Store.isValidGasUrl(url)) {
        showToast('網址格式不正確，須為 https://script.google.com/macros/s/.../exec');
        return;
      }
      Store.updateSettings({ gasUrl: url });
      applyTypedLocalToken();
      renderSettingsView();
      const res = await Store.syncAllToCloud();
      if (res.ok) {
        await Store.pullFromCloud({ isAuto: true });
        renderSettingsView();
        showToast('已成功同步至 Google Sheets ✓');
      } else {
        showToast(`同步失敗：${res.error}`);
      }
    });

    $('btn-refresh-cache').addEventListener('click', async () => {
      showToast('正在清除離線快取並重新載入…');
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch (_) {}
      window.location.reload();
    });

    $('btn-gas-pull').addEventListener('click', async () => {
      const url = $('setting-gas-url').value.trim();
      if (url) {
        if (!Store.isValidGasUrl(url)) {
          showToast('網址格式不正確，須為 https://script.google.com/macros/s/.../exec');
          return;
        }
        Store.updateSettings({ gasUrl: url });
      }
      applyTypedLocalToken();
      const res = await Store.pullFromCloud();
      if (res.ok) {
        showToast('已從雲端還原背誦進度與紀錄 ✓');
        rerenderCurrentTab();
      } else {
        showToast(`還原失敗：${res.error}`);
      }
    });

    $('btn-save-api-token').addEventListener('click', async () => {
      const url = $('setting-gas-url').value.trim();
      if (url && Store.isValidGasUrl(url)) {
        Store.updateSettings({ gasUrl: url });
      }
      const newToken = ($('setting-api-token').value || '').trim();
      if (!newToken || newToken.length < 4) {
        showToast('請輸入至少 4 碼的存取通行碼');
        return;
      }
      const btn = $('btn-save-api-token');
      btn.disabled = true;
      try {
        const res = await Store.updateCloudSecrets({ apiToken: newToken });
        if (res.ok) {
          $('setting-api-token').value = '';
          renderSettingsView();
          showToast('已啟用並記住存取通行碼 ✓（其他裝置同步時需輸入相同通行碼）');
        } else {
          showToast(`設定通行碼失敗：${res.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    });

    $('btn-clear-api-token').addEventListener('click', async () => {
      if (!window.confirm('確定要關閉雲端存取通行碼保護嗎？')) return;
      const btn = $('btn-clear-api-token');
      btn.disabled = true;
      try {
        const res = await Store.updateCloudSecrets({ apiToken: '' });
        if (res.ok) {
          $('setting-api-token').value = '';
          renderSettingsView();
          showToast('已關閉雲端存取通行碼保護');
        } else {
          showToast(`關閉失敗：${res.error}`);
        }
      } finally {
        btn.disabled = false;
      }
    });

    // 點擊頂部同步狀態膠囊：有網址立即同步，沒網址前往系統設定
    $('sync-status-pill').addEventListener('click', () => {
      const url = (Store.getSettings().gasUrl || '').trim();
      if (!url) {
        switchTab('tab-settings');
        showToast('請在此填入 Google Sheets 同步網址');
        return;
      }
      runAutoCloudSync(0, { showToastOnSuccess: true });
    });

    // 鍵盤事件（Escape 關閉抽屜；桌機快捷鍵於今日背誦／常用隨誦生效）
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (!$('chant-picker-modal').classList.contains('hidden')) {
          $('chant-picker-modal').classList.add('hidden');
          return;
        }
        if ($('app-nav').classList.contains('open')) {
          closeMobileMenu();
          return;
        }
      }
      if (currentTab !== 'tab-today' && currentTab !== 'tab-chant') return;
      if (!$('add-modal').classList.contains('hidden') || !$('chant-picker-modal').classList.contains('hidden')) return;
      const tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if (currentTab === 'tab-chant') {
        if (e.key === 'Shift' && currentChantMask === 'blind') {
          $('chant-scripture-body').classList.add('peeking');
          $('btn-chant-blind-peek').classList.add('holding');
          return;
        }
        if (e.code === 'Space') {
          e.preventDefault();
          $('btn-chant-plus').click();
        } else if (e.key === '1') {
          currentChantMask = 'full';
          renderChantView();
        } else if (e.key === '2') {
          currentChantMask = 'first';
          renderChantView();
        } else if (e.key === '3') {
          currentChantMask = 'blind';
          renderChantView();
        }
        return;
      }

      if (e.key === 'Shift' && currentMask === 'blind') {
        $('scripture-body').classList.add('peeking');
        $('btn-blind-peek').classList.add('holding');
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        $('btn-rep-plus').click();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        $('btn-prev-day').click();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        $('btn-next-day').click();
      } else if (e.key === '1') {
        currentMask = 'full';
        renderTodayView();
      } else if (e.key === '2') {
        currentMask = 'first';
        renderTodayView();
      } else if (e.key === '3') {
        currentMask = 'blind';
        renderTodayView();
      }
    });

    document.addEventListener('keyup', (e) => {
      if (e.key === 'Shift' && currentMask === 'blind') {
        $('scripture-body').classList.remove('peeking');
        $('btn-blind-peek').classList.remove('holding');
      }
      if (e.key === 'Shift' && currentChantMask === 'blind') {
        $('chant-scripture-body').classList.remove('peeking');
        $('btn-chant-blind-peek').classList.remove('holding');
      }
    });

    // 切回分頁或恢復連線時自動檢查雲端同步
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        runAutoCloudSync(60000);
      }
    });

    window.addEventListener('online', () => {
      runAutoCloudSync(0);
    });

    // Export / Import
    $('btn-export-json').addEventListener('click', () => {
      downloadFile(`背誦打卡備份_${Store.getLocalDateStr()}.json`, Store.exportJSON(), 'application/json');
      showToast('已下載 JSON 備份檔');
    });

    $('btn-import-json').addEventListener('click', () => {
      $('import-file-input').click();
    });

    $('import-file-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          Store.importJSON(reader.result);
          applyThemeAndFont();
          rerenderCurrentTab();
          showToast('備份還原成功 ✓');
        } catch (err) {
          showToast(`還原失敗：${err.message}`);
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    $('btn-export-schedules-csv').addEventListener('click', () => {
      downloadFile(`Schedules_背誦進度_${Store.getLocalDateStr()}.csv`, Store.exportSchedulesCSV(), 'text/csv;charset=utf-8');
      showToast('已下載 Schedules CSV（可直接匯入 Google Sheets）');
    });

    $('btn-export-logs-csv').addEventListener('click', () => {
      downloadFile(`Logs_打卡紀錄_${Store.getLocalDateStr()}.csv`, Store.exportLogsCSV(), 'text/csv;charset=utf-8');
      showToast('已下載 Logs CSV');
    });

    // Sync Pill Listener
    Store.setSyncListener(({ status, text }) => {
      const pill = $('sync-status-pill');
      pill.textContent = text;
      pill.className = 'sync-pill';
      if (status === 'synced') pill.classList.add('synced');
      if (status === 'syncing') pill.classList.add('syncing');
      if (status === 'error') pill.classList.add('error');
    });
  }

  function rerenderCurrentTab() {
    if (currentTab === 'tab-today') renderTodayView();
    if (currentTab === 'tab-chant') renderChantView();
    if (currentTab === 'tab-schedule') renderScheduleView();
    if (currentTab === 'tab-exam') renderStatsView();
    if (currentTab === 'tab-books') renderBooksView();
    if (currentTab === 'tab-settings') renderSettingsView();
  }

  async function runAutoCloudSync(minIntervalMs = 0, opts = {}) {
    const url = (Store.getSettings().gasUrl || '').trim();
    if (!url) return;
    const res = await Store.autoSyncFromCloud(minIntervalMs);
    if (res && res.ok) {
      // 若使用者尚未手動切換日期，同步後依最新進度自動定位（今日已達標熟背則進下一段）
      ['gl', 'rxl', 'xxbj'].forEach((bk) => {
        if (!userNavigatedByBook[bk]) {
          currentScheduleByBook[bk] = findInitialScheduleIdForBook(bk);
        }
      });
      rerenderCurrentTab();
      if (opts.showToastOnSuccess) {
        showToast('已從 Google Sheets 同步最新資料 ✓');
      }
    } else if (res && res.auth_error) {
      showToast('雲端已設定存取通行碼，請至「⚙ 系統設定」輸入後還原');
    } else if (opts.showToastOnSuccess && res && res.error) {
      showToast(`雲端同步失敗：${res.error}`);
    }
  }

  // ==================== Init ====================
  function init() {
    applyThemeAndFont();
    const verEl = $('app-version-tag');
    if (verEl) verEl.textContent = APP_VERSION;

    todayScheduleByBook.gl = findTodayScheduleIdForBook('gl');
    todayScheduleByBook.rxl = findTodayScheduleIdForBook('rxl');
    todayScheduleByBook.xxbj = findTodayScheduleIdForBook('xxbj');
    currentScheduleByBook.gl = findInitialScheduleIdForBook('gl');
    currentScheduleByBook.rxl = findInitialScheduleIdForBook('rxl');
    currentScheduleByBook.xxbj = findInitialScheduleIdForBook('xxbj');

    const settings = Store.getSettings();
    const startPref = settings.startBook || 'last';
    if (startPref === 'gl' || startPref === 'rxl' || startPref === 'xxbj') {
      currentBook = startPref;
    } else {
      currentBook = ['gl', 'rxl', 'xxbj'].includes(settings.activeBook) ? settings.activeBook : 'gl';
    }

    const pill = $('sync-status-pill');
    pill.textContent = settings.gasUrl ? '準備同步…' : '離線本機';

    bindEvents();
    $('chant-thumb-bar').classList.add('hidden');
    renderTodayView();

    // 開啟網站若偵測到 Google Sheets 雲端同步網址，自動將雲端資料同步到目前裝置
    if (settings.gasUrl) {
      runAutoCloudSync(0, { isInitial: true });
    }

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
