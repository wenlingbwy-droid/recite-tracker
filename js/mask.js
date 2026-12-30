/**
 * 文言文三段式記憶遮罩引擎
 * 支援：全文模式 (full)、首字提示 (first)、全盲背 (blind)
 */

window.ReciteMask = (() => {
  const PUNCT_REGEX = /([‧。，、；：？！「」『』（）─…\n]+)/;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * 計算純中文字數（不含標點與空白）
   */
  function countChineseChars(text) {
    if (!text) return 0;
    const matches = text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
    return matches ? matches.length : text.replace(/\s+/g, '').length;
  }

  /**
   * 將一段經文轉為首字提示 HTML
   * 依句讀符號（‧、。、「、」等）自動切句，每句留開頭 1～2 字，其餘變成可點擊偷看的色塊
   */
  function toFirstCharHtml(text) {
    const parts = text.split(PUNCT_REGEX);
    return parts
      .map((part) => {
        if (!part) return '';
        if (PUNCT_REGEX.test(part)) {
          return part === '\n' ? '<br />' : escapeHtml(part);
        }
        const chars = Array.from(part);
        if (chars.length <= 1) {
          return escapeHtml(part);
        }
        // 長句 (>= 7 字) 留首 2 字提示，短句留首 1 字
        const visibleCount = chars.length >= 7 ? 2 : 1;
        const head = escapeHtml(chars.slice(0, visibleCount).join(''));
        const tail = escapeHtml(chars.slice(visibleCount).join(''));
        return `<span class="clause-unit">${head}<span class="mask-hidden" role="button" tabindex="0" aria-label="點擊顯示隱藏句">${tail}</span></span>`;
      })
      .join('');
  }

  /**
   * 依模式渲染單段原文
   */
  function renderPassage(text, mode) {
    if (!text) return '';
    if (mode === 'first') {
      return toFirstCharHtml(text);
    }
    return escapeHtml(text).replace(/\n/g, '<br />');
  }

  /**
   * 對應背誦模式標籤（寫入 Logs 流水帳用）
   */
  function getModeLabel(mode) {
    if (mode === 'first') return '提示背';
    if (mode === 'blind') return '全盲背';
    return '看書讀';
  }

  return {
    escapeHtml,
    countChineseChars,
    renderPassage,
    getModeLabel
  };
})();
