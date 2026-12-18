(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const form = $('#form'), errorEl = $('#error'), submit = $('#submit');
  const password = $('#password'), inviteWrap = $('#invite-wrap');
  let mode = 'login';
  let cfg = { allowRegister: false, needsInvite: false, appName: 'multiuse-webchat' };

  function setMode(next) {
    mode = next;
    document.querySelectorAll('.tab').forEach((t) => t.setAttribute('aria-selected', String(t.dataset.mode === mode)));
    submit.textContent = mode === 'login' ? 'Sign in' : 'Create account';
    password.autocomplete = mode === 'login' ? 'current-password' : 'new-password';
    password.placeholder = mode === 'register' ? `At least ${cfg.minPasswordLength} characters` : '';
    inviteWrap.hidden = !(mode === 'register' && cfg.needsInvite);
    errorEl.hidden = true;
  }

  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = false;
  }

  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => setMode(t.dataset.mode)));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errorEl.hidden = true;
    const username = $('#username').value.trim();
    if (!username || !password.value) return showError('Enter your username and password');
    submit.disabled = true;
    try {
      const res = await fetch(mode === 'login' ? '/api/login' : '/api/register', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: password.value, invite: $('#invite').value.trim() }),
      });
      let body = {};
      try { body = await res.json(); } catch { /* No JSON body */ }
      if (!res.ok) throw new Error(body.error || 'Could not complete the request');
      location.href = '/';
    } catch (err) {
      showError(err.message === 'Failed to fetch' ? 'Could not connect to the server' : err.message);
      submit.disabled = false;
    }
  });

  fetch('/api/config')
    .then((r) => r.json())
    .then((c) => {
      cfg = c;
      $('#brand').textContent = c.appName;
      document.title = `Sign in · ${c.appName}`;
      $('#tabs').hidden = !c.allowRegister;
      setMode('login');
    })
    .catch(() => setMode('login'));
})();
