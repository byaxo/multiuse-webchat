(() => {
  'use strict';
  const key = 'multiuse-webchat-theme';
  let theme = 'light';
  try { theme = localStorage.getItem(key) === 'dark' ? 'dark' : 'light'; } catch { /* Storage unavailable */ }

  function apply(next) {
    theme = next === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    const toggle = document.querySelector('#theme-toggle');
    if (toggle) toggle.checked = theme === 'dark';
    const label = document.querySelector('#theme-label');
    if (label) label.textContent = theme === 'dark' ? 'Dark' : 'Light';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#101a2d' : '#12203a';
  }

  const frostKey = 'multiuse-chat-blur';
  const initialBlur = 16;
  let blur = initialBlur;
  try {
    const saved = localStorage.getItem(frostKey);
    if (saved !== null && saved !== '' && Number.isInteger(+saved) && +saved >= 0 && +saved <= 40) blur = +saved;
  } catch { /* Keep the default when storage is unavailable. */ }
  function applyBlur(value) {
    document.documentElement.style.setProperty('--glass-blur', value + 'px');
  }
  applyBlur(blur);
  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('#theme-toggle');
    if (toggle) toggle.addEventListener('change', () => {
      apply(toggle.checked ? 'dark' : 'light');
      try { localStorage.setItem(key, theme); } catch { /* Use the theme for this visit. */ }
    });
    apply(theme);

    const range = document.getElementById('frost-range');
    if (!range) return;
    const panel = document.getElementById('frost-panel');
    const trigger = document.getElementById('frost-open');
    if (!panel || typeof panel.showPopover !== 'function') {
      if (panel) panel.hidden = true;
      if (trigger) trigger.hidden = true;
      return;
    }
    const output = document.getElementById('frost-value');
    function showBlur(value, remember) {
      range.value = value;
      output.value = value + ' px';
      range.setAttribute('aria-valuetext', value + ' pixels');
      applyBlur(value);
      if (remember) {
        try { localStorage.setItem(frostKey, String(value)); } catch { /* Use this value for the current visit. */ }
      }
    }
    function positionPanel() {
      const button = trigger.getBoundingClientRect();
      const top = button.bottom + 10;
      panel.style.top = (window.innerHeight - top >= 340 ? top : 8) + 'px';
      panel.style.right = Math.max(8, Math.min(window.innerWidth - 350, window.innerWidth - button.right - 45)) + 'px';
      panel.style.maxHeight = 'calc(100dvh - ' + (parseFloat(panel.style.top) + 8) + 'px)';
    }
    showBlur(blur, false);
    range.addEventListener('input', () => showBlur(range.valueAsNumber, true));
    document.getElementById('frost-reset').addEventListener('click', () => showBlur(initialBlur, true));
    panel.addEventListener('beforetoggle', positionPanel);
    window.addEventListener('resize', () => {
      if (panel.matches(':popover-open')) positionPanel();
    });
  });
})();
