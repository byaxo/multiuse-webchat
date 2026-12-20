'use strict';

window.createMembersPanel = function ({ state, api, openUserProfile, scrollToEnd }) {
  const panel = document.getElementById('members-panel');
  const button = document.getElementById('members-open');
  const closeButton = document.getElementById('members-close');
  const search = document.getElementById('members-search');
  const total = document.getElementById('members-total');
  const list = document.getElementById('members-list');
  const status = document.getElementById('members-status');
  const drawer = matchMedia('(max-width: 1079px)');
  const groups = [
    ['online', 'Online'], ['away', 'Away'],
    ['offline', 'Offline'], ['disabled', 'Disabled accounts'],
  ];
  const sortNames = new Intl.Collator('en', { sensitivity: 'base', numeric: true });
  const normalize = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  let users = [], offset = 0, lastReport = 0, clock, generation = 0;
  let loading = false, queued = false;

  // Update activity on interaction, focus or channel changes.
  function report() {
    if (!state.socket?.connected || button.disabled) return;
    lastReport = Date.now();
    state.socket.emit('view-room', { active: !document.hidden, room: state.current });
  }

  function interaction() {
    if (!document.hidden && Date.now() - lastReport >= 15000) report();
  }
  for (const event of ['pointerdown', 'keydown', 'scroll', 'pointermove']) {
    document.addEventListener(event, interaction, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    report();
    if (!document.hidden) refresh();
  });
  window.addEventListener('focus', report);

  function relativeTime(at) {
    if (!at) return 'No activity yet';
    const minutes = Math.floor((Date.now() + offset - at) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return minutes + ' min ago';
    if (minutes < 1440) return Math.floor(minutes / 60) + ' hr ago';
    const days = Math.floor(minutes / 1440);
    return days === 1 ? '1 day ago' : days + ' days ago';
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function row(user) {
    const item = element(user.canViewProfile ? 'button' : 'div', 'member-row');
    item.dataset.status = user.status;
    item.dataset.id = user.id;
    if (user.canViewProfile) {
      item.type = 'button';
      item.addEventListener('click', () => openUserProfile(user.id));
    }
    const portrait = element('span', 'member-portrait');
    const avatar = element('span', 'avatar');
    avatar.style.backgroundColor = user.color;
    avatar.setAttribute('aria-hidden', 'true');
    if (user.avatar) {
      const image = new Image();
      image.alt = '';
      image.loading = 'lazy';
      image.addEventListener('error', () => { avatar.textContent = [...user.displayName][0].toUpperCase(); });
      image.src = user.avatar;
      avatar.append(image);
    } else avatar.textContent = [...user.displayName][0].toUpperCase();
    portrait.append(avatar);
    const info = element('span', 'member-info');
    const top = element('span', 'member-top');
    top.append(element('span', 'member-name', user.displayName));
    if (user.id === state.me.id) top.append(element('span', 'member-self', 'You'));
    const room = user.room && state.rooms.find(r => r.slug === user.room);
    const detail = element('span', 'member-detail');
    if (user.status === 'online') {
      if (room) detail.append(element('span', 'member-hash', '#'), document.createTextNode(room.name));
      else detail.textContent = 'Online';
    } else {
      detail.textContent = relativeTime(user.lastActive);
      if (user.lastActive) detail.dataset.time = user.lastActive;
    }
    item.title = '@' + user.username + (user.lastActive ? ' · ' + new Date(user.lastActive).toLocaleString('en-US') : '');
    info.append(top, detail);
    item.append(portrait, info);
    return item;
  }

  function message(text) {
    status.hidden = !text;
    status.textContent = text;
  }

  function render() {
    const query = normalize(search.value.trim().replace(/^@/, ''));
    const matches = users.filter(user => normalize(user.displayName + ' ' + user.username).includes(query));
    const selected = list.contains(document.activeElement) && document.activeElement.dataset.id;
    const scroll = list.scrollTop;
    const content = document.createDocumentFragment();
    for (const [key, label] of groups) {
      const group = matches.filter(user => user.status === key);
      if (!group.length) continue;
      const section = element('section', 'member-group');
      const heading = element('h3', 'member-heading', label);
      heading.append(element('span', 'member-count', ' · ' + group.length));
      section.append(heading);
      for (const user of group) section.append(row(user));
      content.append(section);
    }
    list.replaceChildren(content);
    list.scrollTop = scroll;
    if (selected) list.querySelector('[data-id="' + selected + '"]')?.focus({ preventScroll: true });
    total.textContent = String(users.length);
    message(matches.length ? '' : query ? 'No matching members.' : 'No members yet.');
  }

  async function refresh() {
    if (!panel.open || document.hidden || !state.socket?.connected) return;
    if (loading) { queued = true; return; }
    loading = true;
    const request = generation;
    try {
      const data = await api('/api/members');
      if (request !== generation || !panel.open) return;
      offset = data.now - Date.now();
      users = data.users.sort((a, b) => sortNames.compare(a.displayName, b.displayName) || a.id - b.id);
      render();
    } catch {
      if (request !== generation) return;
      clear();
      message('Could not load members. Reopen the list to retry.');
    } finally {
      loading = false;
      if (queued) { queued = false; refresh(); }
    }
  }

  function clear() {
    generation++;
    users = [];
    total.textContent = '';
    list.replaceChildren();
  }

  function close() {
    if (!panel.open) return;
    panel.close();
    button.setAttribute('aria-expanded', 'false');
    document.querySelector('.app').classList.remove('members-visible');
    clearInterval(clock);
    clear();
    button.focus({ preventScroll: true });
    scrollToEnd();
  }

  function show() {
    document.querySelector('.app').classList.toggle('members-visible', !drawer.matches);
    if (drawer.matches) panel.showModal();
    else panel.show();
    closeButton.focus({ preventScroll: true });
    scrollToEnd();
  }

  button.addEventListener('click', () => {
    if (panel.open) return close();
    button.setAttribute('aria-expanded', 'true');
    search.value = '';
    message(state.socket?.connected ? 'Loading members…' : 'Reconnecting…');
    show();
    refresh();
    clock = setInterval(() => {
      for (const item of list.querySelectorAll('[data-time]')) item.textContent = relativeTime(Number(item.dataset.time));
    }, 15000);
  });
  search.addEventListener('input', () => { if (users.length) { list.scrollTop = 0; render(); } });
  closeButton.addEventListener('click', close);
  panel.addEventListener('cancel', event => { event.preventDefault(); close(); });
  panel.addEventListener('click', event => {
    if (event.target === panel && event.clientX < panel.getBoundingClientRect().left) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !panel.open || document.querySelector('dialog:modal:not(#members-panel)')) return;
    if (event.target === search && search.value) return;
    if (!drawer.matches) close();
  });
  drawer.addEventListener('change', () => {
    if (panel.open) { panel.close(); show(); }
  });

  function disconnected() {
    clear();
    message('Reconnecting…');
    document.getElementById('presence').textContent = '';
  }
  return { report, refresh, disconnected, block() { close(); button.disabled = true; } };
};
