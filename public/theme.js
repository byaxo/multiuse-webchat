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

  apply(theme);
  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.querySelector('#theme-toggle');
    if (toggle) toggle.addEventListener('change', () => {
      apply(toggle.checked ? 'dark' : 'light');
      try { localStorage.setItem(key, theme); } catch { /* Use the theme for this visit. */ }
    });
    apply(theme);
  });
})();
