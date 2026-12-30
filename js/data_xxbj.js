/**
 * 《修心八偈（新譯版）》22 週念誦進度表
 * 2026/08/31（一）～ 2027/01/31（日），共 22 週・154 日・8 偈 224 字
 */

window.ReciteDataXXBJ = (() => {
  const BOOK_ID = 'xxbj';
  const BOOK_NAME = '修心八偈（新譯版）';
  const TARGET_DATE = '2027-01-31';

  // 全部 8 偈原文（1-indexed：索引 1～8 對應第 1～8 偈，每偈 28 字，全篇 224 字）
  const VERSES = [
    null,
    '我於一切諸有情，視之猶勝如意寶，\n念彼能成最勝利，故學常懷珍愛心。',
    '任於何處與誰伴，視己較諸眾人卑，\n習學從心最深處，珍愛尊他為最勝。',
    '學諸威儀觀自心，但有煩惱尋生起，\n即令自他暴惡故，願速呵斥令消除。',
    '稟性邪惡諸有情，猛烈罪苦所侵襲，\n然如值遇大寶藏，難得故當學珍惜。',
    '彼雖橫生嫉妒心，非理辱罵謗我等，\n盡其虧損我取受，學將勝局奉獻他。',
    '我曾於彼利樂施，並予深心寄厚望，\n彼卻非理妄加害，習學視為勝導師。',
    '習學直接與間接，利樂盡奉一切眾，\n如母有情眾苦迫，我願暗中盡取受。',
    '學將所修一切善，莫為八法所垢染，\n深觀諸法皆如幻，離執離繫得解脫。'
  ];

  const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

  function addDays(isoDate, delta) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  function formatDateLabel(isoDate) {
    const [y, m, d] = isoDate.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const mm = String(m).padStart(2, '0');
    const dd = String(d).padStart(2, '0');
    return `${mm}/${dd}（${WEEKDAYS[dt.getUTCDay()]}）`;
  }

  function getVersesByNumbers(nums) {
    return (nums || [])
      .filter((n) => n >= 1 && n <= 8 && VERSES[n])
      .map((n) => ({ num: n, text: VERSES[n] }));
  }

  function countVerseChars(nums) {
    return (nums || []).length * 28;
  }

  function formatVerseRangeLabel(nums) {
    if (!nums || nums.length === 0) return '';
    if (nums.length === 1) return `第${nums[0]}偈`;
    return `第${nums[0]}-${nums[nums.length - 1]}偈`;
  }

  function buildSchedules() {
    const list = [];
    const START_MONDAY = '2026-08-31';

    // 22 週完整定義（完全對照「修心八偈〔新譯版〕念誦進度表」）
    const weeks = [
      // 第 1～2 週：第 1 偈
      { week: 1, split: true, main: [1], review: [], targetReps: 15, filterKey: '第1偈' },
      { week: 2, split: false, main: [1], review: [], targetReps: 15, filterKey: '第1偈' },
      // 第 3～4 週：第 2 偈 ＋ 串背第 1 偈
      { week: 3, split: true, main: [2], review: [1], targetReps: 20, filterKey: '第2偈' },
      { week: 4, split: false, main: [2], review: [1], targetReps: 20, filterKey: '第2偈' },
      // 第 5～6 週：第 3 偈 ＋ 串背第 1-2 偈
      { week: 5, split: true, main: [3], review: [1, 2], targetReps: 20, filterKey: '第3偈' },
      { week: 6, split: false, main: [3], review: [1, 2], targetReps: 20, filterKey: '第3偈' },
      // 第 7～8 週：第 4 偈 ＋ 串背第 2-3 偈
      { week: 7, split: true, main: [4], review: [2, 3], targetReps: 20, filterKey: '第4偈' },
      { week: 8, split: false, main: [4], review: [2, 3], targetReps: 20, filterKey: '第4偈' },
      // 第 9～10 週：第 5 偈 ＋ 串背第 3-4 偈
      { week: 9, split: true, main: [5], review: [3, 4], targetReps: 20, filterKey: '第5偈' },
      { week: 10, split: false, main: [5], review: [3, 4], targetReps: 20, filterKey: '第5偈' },
      // 第 11～12 週：第 6 偈 ＋ 串背第 4-5 偈
      { week: 11, split: true, main: [6], review: [4, 5], targetReps: 20, filterKey: '第6偈' },
      { week: 12, split: false, main: [6], review: [4, 5], targetReps: 20, filterKey: '第6偈' },
      // 第 13～14 週：第 7 偈 ＋ 串背第 5-6 偈
      { week: 13, split: true, main: [7], review: [5, 6], targetReps: 20, filterKey: '第7偈' },
      { week: 14, split: false, main: [7], review: [5, 6], targetReps: 20, filterKey: '第7偈' },
      // 第 15～16 週：第 8 偈 ＋ 串背第 6-7 偈
      { week: 15, split: true, main: [8], review: [6, 7], targetReps: 20, filterKey: '第8偈' },
      { week: 16, split: false, main: [8], review: [6, 7], targetReps: 20, filterKey: '第8偈' },
      // 第 17 週：第 8 偈 緊讀 15 遍
      { week: 17, special: 'v8_fast', main: [8], review: [], targetReps: 15, filterKey: '第8偈' },
      // 第 18～19 週：串 1-4 偈（緊讀 10 遍）
      { week: 18, special: 'stitch_1_4', main: [1, 2, 3, 4], review: [], targetReps: 10, filterKey: '總串' },
      { week: 19, special: 'stitch_1_4', main: [1, 2, 3, 4], review: [], targetReps: 10, filterKey: '總串' },
      // 第 20～21 週：串 5-8 偈（緊讀 10 遍）
      { week: 20, special: 'stitch_5_8', main: [5, 6, 7, 8], review: [], targetReps: 10, filterKey: '總串' },
      { week: 21, special: 'stitch_5_8', main: [5, 6, 7, 8], review: [], targetReps: 10, filterKey: '總串' },
      // 第 22 週：串全文 1-8 偈（緊讀 5 遍）
      { week: 22, special: 'stitch_all', main: [1, 2, 3, 4, 5, 6, 7, 8], review: [], targetReps: 5, filterKey: '總串' }
    ];

    weeks.forEach((w) => {
      const weekMonday = addDays(START_MONDAY, (w.week - 1) * 7);
      const wkTag = `W${String(w.week).padStart(2, '0')}`;
      const maxVerseLearned = Math.max(...w.main, ...(w.review.length ? w.review : [0]));

      for (let d = 0; d < 7; d++) {
        const targetDate = addDays(weekMonday, d);
        const isMonWed = d <= 2;
        const reviewStr = w.review.length > 0 ? `｜★串背：${formatVerseRangeLabel(w.review)} 緊讀5遍` : '';
        const reportHint = `（建議回報遍數：${w.targetReps}遍）`;

        let type = '整偈熟練';
        let section = `第${w.week}週・${formatVerseRangeLabel(w.main)}`;
        let summary = '';
        let milestone;

        if (w.special === 'v8_fast') {
          type = '整偈緊讀';
          summary = `【第8偈】整偈15遍｛緊讀｝${reportHint}`;
          if (d === 6) milestone = '完成第 1～8 偈逐偈背誦，下週進入總串！';
        } else if (w.special === 'stitch_1_4') {
          type = '半篇總串';
          section = `第${w.week}週・串1-4偈`;
          summary = `串 1-4 偈（緊讀10遍）${reportHint}`;
          if (w.week === 19 && d === 6) milestone = '前半 1～4 偈雙週總串達標！';
        } else if (w.special === 'stitch_5_8') {
          type = '半篇總串';
          section = `第${w.week}週・串5-8偈`;
          summary = `串 5-8 偈（緊讀10遍）${reportHint}`;
          if (w.week === 21 && d === 6) milestone = '後半 5～8 偈雙週總串達標，下週全文總串！';
        } else if (w.special === 'stitch_all') {
          type = '全文總串';
          section = `第${w.week}週・全文1-8偈`;
          summary = `串全文 1-8 偈（緊讀5遍）${reportHint}`;
          if (d === 6) milestone = '《修心八偈》22 週進度圓滿達成！';
        } else if (w.split && isMonWed) {
          type = '新偈分段';
          summary = `【${formatVerseRangeLabel(w.main)}】4句各5遍 → 半偈各5遍 → 整偈5遍${reviewStr}${reportHint}`;
        } else {
          type = w.split ? '整偈熟練' : '雙週鞏固';
          summary = `【${formatVerseRangeLabel(w.main)}】整偈15遍｛語速正常10遍＋緊讀5遍｝${reviewStr}${reportHint}`;
        }

        const allVerseNums = [...w.main, ...w.review];
        const previewContent = w.main.map((n) => `【第${n}偈】${VERSES[n]}`).join('\n');

        list.push({
          id: `XXBJ-${wkTag}-D${d + 1}`,
          bookId: BOOK_ID,
          book: BOOK_NAME,
          week: w.week,
          filterKey: w.filterKey,
          section,
          stage: w.week <= 17 ? 1 : 2,
          target_date: targetDate,
          date_label: formatDateLabel(targetDate),
          week_key: `XXBJ-${wkTag}`,
          type,
          char_count: countVerseChars(allVerseNums),
          target_reps: w.targetReps,
          main_verses: w.main.slice(),
          review_verses: w.review.slice(),
          max_verse_learned: maxVerseLearned,
          summary,
          content: previewContent,
          milestone
        });
      }
    });

    return list;
  }

  const SCHEDULES = buildSchedules();

  return {
    BOOK_ID,
    BOOK_NAME,
    TARGET_DATE,
    VERSES,
    SCHEDULES,
    getVersesByNumbers
  };
})();
