(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const form = $('#password-form'), submit = $('#submit'), error = $('#error');
  const showError = (text) => { error.textContent = text; error.hidden = false; };

  fetch('/api/me', { credentials: 'same-origin' }).then(async (res) => {
    if (res.status === 401) { location.href = '/login'; return; }
    const body = await res.json();
    if (!res.ok) throw new Error(body.error || 'Could not load your account');
    if (body.user.mustChangePassword) $('#subtitle').textContent = 'Before you enter the chat, replace your temporary password with a private one of at least 8 characters.';
    else $('#subtitle').textContent = `Choose a new password with at least ${(await (await fetch('/api/config')).json()).minPasswordLength} characters.`;
  }).catch((e) => showError(e.message));

  form.addEventListener('submit', async (event) => {
    event.preventDefault(); error.hidden = true;
    const currentPassword = $('#current-password').value;
    const newPassword = $('#new-password').value;
    if (newPassword !== $('#confirm-password').value) return showError('The new passwords do not match');
    submit.disabled = true;
    try {
      const response = await fetch('/api/password/change', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || 'Could not change your password');
      location.href = '/';
    } catch (e) { showError(e.message === 'Failed to fetch' ? 'Could not connect to the server' : e.message); submit.disabled = false; }
  });
  $('#logout').addEventListener('click', async () => {
    await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
    location.href = '/login';
  });
})();
