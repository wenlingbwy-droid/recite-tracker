/**
 * 廣論恆星・經典背誦打卡 — 主互動控制器
 */

(() => {
  const Store = window.ReciteStore;
  const Mask = window.ReciteMask;
  const Data = window.ReciteData;

  // UI 狀態
  let currentTab = 'tab-today';
  let currentScheduleId = null;
  let todayScheduleId = null;
  let currentScope = 'day';    // 'day' | 'week' | 'section'
  let currentMask = 'full';    // 'full' | 'first' | 'blind'
  let currentFilter = 'all';
  let noteSaveTimer = null;

  // 月曆狀態
  const nowDate = new Date();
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

  function showToast(msg) {
    const container = $('toast-container');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2000);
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

  /**
   * 依今天日期自動定位最合適的進度項目
   */
  function findTodayScheduleId() {
    const todayStr = Store.getLocalDateStr();
    const list = Store.getAllSchedules();

    // 1. 精準日期或區間命中
    const exact = list.find((s) => {
      if (s.target_date === todayStr) return true;
      if (s.end_date && todayStr >= s.target_date && todayStr <= s.end_date) return true;
      return false;
    });
    if (exact) return exact.id;

    // 2. 若今天在排程之前，回傳第一筆；若在之後，找最近的一筆
    const upcoming = list.find((s) => s.target_date >= todayStr);
    if (upcoming) return upcoming.id;
    return list[list.length - 1]?.id || null;
  }

  /**
   * 組合某個進度在目前範圍（今日 / 本週串背 / 本段累計）要顯示的段落清單
   */
  function resolvePassagesForScope(sched, scope) {
    const all = Store.getAllSchedules();
    const byId = new Map(all.map((s) => [s.id, s]));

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

    // scope === 'day' 或週末/階段五串背任務
    if (Array.isArray(sched.review_ids) && sched.review_ids.length > 0) {
      const items = sched.review_ids.map((id) => byId.get(id)).filter(Boolean);
      return {
        summary: sched.summary,
        hint: `串背範圍：共 ${items.length} 段，合計 ${sched.char_count} 字`,
        items
      };
    }

    if (Array.isArray(sched.review_sections) && sched.review_sections.length > 0) {
      const items = all.filter(
        (s) => sched.review_sections.includes(s.section) && s.type === '新進度'
      );
      return {
        summary: sched.summary,
        hint: `複習段落：${sched.review_sections.join(' ＋ ')}（共 ${items.length} 句段）`,
        items
      };
    }

    return {
      summary: sched.summary || '',
      hint: '',
      items: [sched]
    };
  }

  // ==================== Theme & Font ====================
  function applyThemeAndFont() {
    const settings = Store.getSettings();
    const isDark = settings.theme === 'dark';
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
    $('theme-icon').textContent = isDark ? '☀' : '☾';
    $('meta-theme-color').setAttribute('content', isDark ? '#171513' : '#F5EFE4');
    document.documentElement.style.setProperty('--scripture-size', `${settings.fontSize || 22}px`);
  }

  // ==================== Render TAB 1: 今日背誦 ====================
  function renderTodayView() {
    const list = Store.getAllSchedules();
    const idx = list.findIndex((s) => s.id === currentScheduleId);
    const sched = list[idx] || list[0];
    if (!sched) return;
    currentScheduleId = sched.id;

    const prog = Store.getProgress(sched.id);
    const targetReps = Store.getTargetReps(sched);
    const stats = Store.getOverallStats();

    // 頂部倒數
    $('header-countdown').textContent = `距 5/31 會考倒數 ${stats.daysLeft} 天`;

    // 日期列
    $('today-date-label').textContent = sched.date_label;
    $('today-section-badge').textContent = sched.section;
    $('today-type-label').textContent = sched.type;
    $('today-char-count').textContent = `${sched.char_count} 字`;
    $('btn-prev-day').disabled = idx <= 0;
    $('btn-next-day').disabled = idx >= list.length - 1;
    $('btn-back-today').classList.toggle('hidden', sched.id === todayScheduleId);

    // 範圍切換按鈕狀態
    document.querySelectorAll('#scope-control .seg-btn').forEach((btn) => {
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

    // 原文渲染
    const resolved = resolvePassagesForScope(sched, currentScope);
    const hintEl = $('scripture-mask-hint');
    const bodyEl = $('scripture-body');
    const blindBar = $('blind-peek-bar');

    const hintPieces = [];
    if (resolved.hint) hintPieces.push(resolved.hint);
    if (currentMask === 'first') hintPieces.push('點擊灰底色塊可逐句偷看');
    if (currentMask === 'blind') hintPieces.push('全盲背模式：長按卡片或下方按鈕偷看');

    if (hintPieces.length > 0) {
      hintEl.textContent = hintPieces.join(' ・ ');
      hintEl.classList.remove('hidden');
    } else {
      hintEl.classList.add('hidden');
    }

    let html = '';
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
  }

  // ==================== Render TAB 2: 進度表 ====================
  function renderScheduleView() {
    const stats = Store.getOverallStats();
    $('sched-mastered-chars').textContent = stats.masteredChars.toLocaleString();
    $('sched-done-days').textContent = stats.doneDays;
    $('sched-days-left').textContent = stats.daysLeft;

    document.querySelectorAll('#schedule-filters .filter-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.filter === currentFilter);
    });

    const all = Store.getAllSchedules();
    const filtered = all.filter((s) => {
      if (currentFilter === 'all') return true;
      if (currentFilter === 'weak') {
        const p = Store.getProgress(s.id);
        return p.is_weak || Boolean(p.note && p.note.trim());
      }
      if (currentFilter === 'custom') return Boolean(s.isCustom);
      return s.section === currentFilter;
    });

    const container = $('schedule-list');
    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">${
        currentFilter === 'weak'
          ? '目前尚無標記易錯或筆記的段落，背誦時可點擊「☆ 標記易錯句」記錄卡頓處。'
          : currentFilter === 'custom'
          ? '尚未新增自訂書目段落，可點右上角「+ 新增」加入心經、修心八偈或入菩薩行論！'
          : '此篩選條件下無項目'
      }</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((s) => {
        const p = Store.getProgress(s.id);
        const isToday = s.id === todayScheduleId;
        const isWeekend = s.type === '週末串背' || s.type === '春節緩衝';
        const isStage5 = s.type === '全篇總串';
        const tagClass = isWeekend ? 'weekend' : isStage5 ? 'stage5' : '';
        const preview = s.content || s.summary || '';
        const classes = ['sched-item'];
        if (isToday) classes.push('is-today');
        if (p.is_done) classes.push('is-done');
        if (isWeekend) classes.push('is-weekend');

        return `
          <button class="${classes.join(' ')}" data-open-id="${s.id}" type="button">
            <div class="sched-top">
              <div class="sched-date-group">
                <span class="sched-date">${Mask.escapeHtml(s.date_label)}</span>
                <span class="sched-type-tag ${tagClass}">${Mask.escapeHtml(s.type)}</span>
                <span class="sched-type-tag">${Mask.escapeHtml(s.section)}・${s.char_count}字</span>
                ${isToday ? '<span class="badge badge-accent">今日</span>' : ''}
              </div>
              <div class="sched-status">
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
    $('cal-month-label').textContent = `${calYear}年 ${calMonth + 1}月`;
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

  function renderStatsView() {
    renderTimerUI();
    const stats = Store.getOverallStats();
    $('stat-streak').textContent = stats.streak;
    $('stat-today-reps').textContent = stats.todayReps;
    $('stat-total-reps').textContent = stats.totalReps.toLocaleString();
    $('stat-total-chars').textContent = stats.totalChars.toLocaleString();

    renderCalendar();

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
          const tStr = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
          const sign = l.delta > 0 ? `+${l.delta}` : `${l.delta}`;
          return `
            <div class="log-row">
              <div class="log-main">
                <div class="log-title">${Mask.escapeHtml(l.label || l.schedule_id)}</div>
                <div class="log-time">${tStr} ・ ${Mask.escapeHtml(l.mode || '看書讀')}</div>
              </div>
              <div class="log-delta ${l.delta < 0 ? 'neg' : ''}">${sign} 遍</div>
            </div>
          `;
        })
        .join('');
    }
  }

  // ==================== Render TAB 4: 書目與設定 ====================
  function renderBooksAndSettingsView() {
    const statusLabels = { todo: '未開始', doing: '背誦中', done: '已熟背' };
    let masteredChars = 0;
    let totalChars = 0;

    const listHtml = Data.PERSONAL_BOOKS.map((book) => {
      const st = Store.getBookEffectiveStatus(book);
      totalChars += book.chars;
      if (st === 'done') masteredChars += book.chars;
      return `
        <div class="book-row">
          <div class="book-info">
            <div class="book-name">${Mask.escapeHtml(book.name)}</div>
            <div class="book-meta">${Mask.escapeHtml(book.category)} ・ ${book.chars.toLocaleString()} 字${book.linkedSection ? ' ・ 自動同步進度表' : ''}</div>
          </div>
          <button class="book-status-btn ${st}" data-book-id="${book.id}" type="button" ${book.linkedSection ? 'title="依進度表自動計算，亦可手動點選"' : ''}>
            ${statusLabels[st]}
          </button>
        </div>
      `;
    }).join('');

    $('books-list').innerHTML = listHtml;
    $('books-progress-badge').textContent = `${masteredChars.toLocaleString()} / ${totalChars.toLocaleString()} 字`;
    $('books-progress-fill').style.width = `${Math.round((masteredChars / totalChars) * 100)}%`;

    // 完整會考書目參考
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

    // 設定值
    const settings = Store.getSettings();
    $('setting-target-reps').value = settings.defaultTargetReps || 10;
    $('setting-haptic').checked = Boolean(settings.haptic);
    $('setting-gas-url').value = settings.gasUrl || '';
    $('gas-status-badge').textContent = settings.gasUrl ? '已設定網址' : '未連結';
  }

  // ==================== Tab Switching ====================
  function switchTab(tabId) {
    currentTab = tabId;
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === tabId);
    });
    document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
    });
    $('thumb-bar').classList.toggle('hidden', tabId !== 'tab-today');

    if (tabId === 'tab-today') renderTodayView();
    if (tabId === 'tab-schedule') renderScheduleView();
    if (tabId === 'tab-exam') renderStatsView();
    if (tabId === 'tab-books') renderBooksAndSettingsView();

    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // ==================== Event Bindings ====================
  function bindEvents() {
    // Bottom Navigation
    document.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Theme toggle
    $('btn-theme-toggle').addEventListener('click', () => {
      const cur = Store.getSettings().theme;
      Store.updateSettings({ theme: cur === 'dark' ? 'light' : 'dark' });
      applyThemeAndFont();
    });

    // Prev / Next day / Back to today
    $('btn-prev-day').addEventListener('click', () => {
      const list = Store.getAllSchedules();
      const idx = list.findIndex((s) => s.id === currentScheduleId);
      if (idx > 0) {
        currentScheduleId = list[idx - 1].id;
        renderTodayView();
      }
    });

    $('btn-next-day').addEventListener('click', () => {
      const list = Store.getAllSchedules();
      const idx = list.findIndex((s) => s.id === currentScheduleId);
      if (idx >= 0 && idx < list.length - 1) {
        currentScheduleId = list[idx + 1].id;
        renderTodayView();
      }
    });

    $('btn-back-today').addEventListener('click', () => {
      currentScheduleId = todayScheduleId;
      currentScope = 'day';
      renderTodayView();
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
    ['pointerdown'].forEach((ev) => {
      scriptureCard.addEventListener(ev, startPeek);
    });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => {
      scriptureCard.addEventListener(ev, stopPeek);
      window.addEventListener(ev, stopPeek);
    });

    // Weak flag & note
    $('btn-toggle-weak').addEventListener('click', () => {
      const updated = Store.toggleWeak(currentScheduleId);
      triggerHaptic(10);
      renderTodayView();
      showToast(updated.is_weak ? '已加入易錯加強清單' : '已取消易錯標記');
    });

    $('today-note-input').addEventListener('input', (e) => {
      const val = e.target.value;
      $('note-saved-tip').textContent = '儲存中…';
      if (noteSaveTimer) clearTimeout(noteSaveTimer);
      noteSaveTimer = setTimeout(() => {
        Store.saveNote(currentScheduleId, val);
        $('note-saved-tip').textContent = '✓ 已儲存';
      }, 450);
    });

    // Thumb Bar: +1, +5, -1, 熟背
    const handleRep = (delta, btnEl) => {
      const modeLabel = Mask.getModeLabel(currentMask);
      const res = Store.recordRep(currentScheduleId, delta, modeLabel);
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

    $('btn-toggle-done').addEventListener('click', () => {
      const updated = Store.toggleDone(currentScheduleId);
      triggerHaptic(20);
      renderTodayView();
      showToast(updated.is_done ? '太棒了！此段已標記熟背過關 ✓' : '已取消熟背標記');
    });

    // Tab 2: Filters & Item Click
    document.querySelectorAll('#schedule-filters .filter-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        currentFilter = btn.dataset.filter;
        renderScheduleView();
      });
    });

    $('schedule-list').addEventListener('click', (e) => {
      const itemBtn = e.target.closest('[data-open-id]');
      if (!itemBtn) return;
      currentScheduleId = itemBtn.dataset.openId;
      currentScope = 'day';
      switchTab('tab-today');
    });

    // Add Custom Passage Modal
    const openAddModal = () => {
      $('new-date').value = Store.getLocalDateStr();
      $('add-modal').classList.remove('hidden');
    };
    const closeAddModal = () => {
      $('add-modal').classList.add('hidden');
      $('add-passage-form').reset();
    };
    $('btn-open-add-modal').addEventListener('click', openAddModal);
    $('btn-close-add-modal').addEventListener('click', closeAddModal);
    $('btn-cancel-add').addEventListener('click', closeAddModal);
    $('add-modal').addEventListener('click', (e) => {
      if (e.target.id === 'add-modal') closeAddModal();
    });

    $('add-passage-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const item = Store.addCustomSchedule({
        book: $('new-book').value,
        section: $('new-section').value,
        target_date: $('new-date').value,
        content: $('new-content').value
      });
      closeAddModal();
      showToast(`已新增「${item.book}・${item.section}」（${item.char_count} 字）`);
      currentScheduleId = item.id;
      currentScope = 'day';
      switchTab('tab-today');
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

    // Calendar navigation & day detail
    $('btn-cal-prev').addEventListener('click', () => {
      calMonth -= 1;
      if (calMonth < 0) {
        calMonth = 11;
        calYear -= 1;
      }
      $('cal-day-detail').classList.add('hidden');
      renderCalendar();
    });

    $('btn-cal-next').addEventListener('click', () => {
      calMonth += 1;
      if (calMonth > 11) {
        calMonth = 0;
        calYear += 1;
      }
      $('cal-day-detail').classList.add('hidden');
      renderCalendar();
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
        detail.textContent = `${dateStr}：共背誦 ${info.reps} 遍（約 ${info.chars.toLocaleString()} 字），含 ${info.logs.length} 筆操作紀錄`;
      }
      detail.classList.remove('hidden');
    });

    // Tab 4: Books status toggle
    $('books-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-book-id]');
      if (!btn) return;
      Store.cycleBookStatus(btn.dataset.bookId);
      triggerHaptic(10);
      renderBooksAndSettingsView();
    });

    // Settings
    $('setting-target-reps').addEventListener('change', (e) => {
      const val = Math.max(1, Math.min(100, Number(e.target.value) || 10));
      Store.updateSettings({ defaultTargetReps: val });
      showToast(`每日目標已設為 ${val} 遍`);
    });

    $('setting-haptic').addEventListener('change', (e) => {
      Store.updateSettings({ haptic: e.target.checked });
    });

    // GAS Sync controls
    $('btn-gas-save-sync').addEventListener('click', async () => {
      const url = $('setting-gas-url').value.trim();
      Store.updateSettings({ gasUrl: url });
      renderBooksAndSettingsView();
      if (!url) {
        showToast('已清除雲端網址，切換為本機離線模式');
        return;
      }
      const res = await Store.syncAllToCloud();
      showToast(res.ok ? '已成功同步至 Google Sheets ✓' : `同步失敗：${res.error}`);
    });

    $('btn-gas-pull').addEventListener('click', async () => {
      const url = $('setting-gas-url').value.trim();
      if (url) Store.updateSettings({ gasUrl: url });
      const res = await Store.pullFromCloud();
      if (res.ok) {
        showToast('已從雲端還原背誦進度與紀錄 ✓');
        renderTodayView();
        renderBooksAndSettingsView();
      } else {
        showToast(`還原失敗：${res.error}`);
      }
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
          renderTodayView();
          renderBooksAndSettingsView();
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
    });
  }

  // ==================== Init ====================
  function init() {
    applyThemeAndFont();
    todayScheduleId = findTodayScheduleId();
    currentScheduleId = todayScheduleId;

    const settings = Store.getSettings();
    const pill = $('sync-status-pill');
    pill.textContent = settings.gasUrl ? '雲端就緒' : '離線本機';

    bindEvents();
    renderTodayView();

    // 註冊 Service Worker 支援 PWA 離線使用
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
