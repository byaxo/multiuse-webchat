(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const els = {
    brand: $('#brand'), rooms: $('#rooms'), list: $('#messages'),
    mobileRoomToggle: $('#mobile-room-toggle'), mobileRoomIcon: $('#mobile-room-icon'), mobileRoomLabel: $('#mobile-room-label'),
    title: $('#room-title'), desc: $('#room-desc'), status: $('#status'),
    input: $('#input'), send: $('#send'), attach: $('#attach'), file: $('#file'),
    composer: $('#composer'), preview: $('#preview'), previewImg: $('#preview-img'),
    previewRemove: $('#preview-remove'), meName: $('#me-name'), meAvatar: $('#me-avatar'),
    logout: $('#logout'), toast: $('#toast'), lightbox: $('#lightbox'), lightboxImg: $('#lightbox-img'),
    presence: $('#presence'), adminOpen: $('#admin-open'), adminDialog: $('#admin-dialog'), adminClose: $('#admin-close'),
    notificationOpen: $('#notification-open'), notificationDialog: $('#notifications-dialog'), notificationClose: $('#notifications-close'),
    notificationPermission: $('#notifications-permission'), notificationStatus: $('#notifications-status'), notificationMentions: $('#notify-mentions'),
    notificationRooms: $('#notification-rooms'), notificationSave: $('#notifications-save'),
    passwordResetDialog: $('#password-reset-dialog'), passwordResetUser: $('#password-reset-user'),
    passwordResetValue: $('#password-reset-value'), passwordResetClose: $('#password-reset-close'), passwordResetCopy: $('#password-reset-copy'),
    mentionSuggestions: $('#mention-suggestions'),
    typing: $('#typing-indicator'), replyPreview: $('#reply-preview'), replyPreviewUser: $('#reply-preview-user'),
    replyPreviewText: $('#reply-preview-text'), replyCancel: $('#reply-cancel'),
    heartsDialog: $('#hearts-dialog'), heartsClose: $('#hearts-close'), heartsSubtitle: $('#hearts-subtitle'), heartUsers: $('#heart-users'),
    roomForm: $('#room-form'), adminRooms: $('#admin-rooms'), adminUsers: $('#admin-users'),
    profileEdit: $('#profile-edit-dialog'), profileEditClose: $('#profile-edit-close'), profileForm: $('#profile-form'),
    profileFile: $('#profile-file'), profilePreview: $('#profile-preview'), profilePreviewPlaceholder: $('#profile-preview-placeholder'), profileBio: $('#profile-bio'),
    profileChoose: $('#profile-choose'), profileRemove: $('#profile-remove'), profileSave: $('#profile-save'), bioCount: $('#bio-count'),
    profileView: $('#profile-view-dialog'), profileViewClose: $('#profile-view-close'),
    profileViewAvatar: $('#profile-view-avatar'), profileViewPlaceholder: $('#profile-view-placeholder'),
    profileViewName: $('#profile-view-name'), profileViewBio: $('#profile-view-bio'),
    displayName: $('#profile-display-name'), maintenanceBanner: $('#maintenance-banner'), maintenanceToggle: $('#maintenance-toggle'), maintenanceStatus: $('#admin-maintenance-status'),
    pinsOpen: $('#pins-open'), pinsDialog: $('#pins-dialog'), pinsClose: $('#pins-close'), pinsList: $('#pins-list'),
    emojiDialog: $('#emoji-dialog'), emojiClose: $('#emoji-close'), emojiSearch: $('#emoji-search'), emojiCategory: $('#emoji-category'), emojiGrid: $('#emoji-grid'), emojiMore: $('#emoji-more'), emojiStatus: $('#emoji-status'),
    emojiTitle: $('#emoji-title'), emojisOpen: $('#emojis-open'), customEmojiForm: $('#custom-emoji-form'), adminEmojis: $('#admin-emojis'),
    gifsOpen: $('#gifs-open'), gifsDialog: $('#gifs-dialog'), gifsClose: $('#gifs-close'), gifsForm: $('#gifs-form'), gifsSearch: $('#gifs-search'), gifsGrid: $('#gifs-grid'), gifsMore: $('#gifs-more'), gifsStatus: $('#gifs-status'),
  };

  const state = {
    me: null, appName: 'multiuse-chat', maxMb: 10, maxProfileMb: 5, rooms: [], current: null, isAdmin: false,
    notificationPrefs: { rooms: [], mentions: true }, notificationServiceWorker: null, pushKey: null, pushReady: false,
    data: Object.create(null), // slug -> { msgs, users, hasMore, loaded, loading, unread, firstUnread, newFrom, readSent }
    pending: null, previewUrl: null, sending: false, socket: null,
    profileFile: null, profilePreviewUrl: null, removeProfilePhoto: false,
    replyTo: null, typingByRoom: Object.create(null), typingTimers: {}, typingActive: false, typingTimer: null,
    mentionToken: null,
    maintenance: { enabled: false }, emojis: null, customEmojis: new Map(), emojiMessage: null, emojiLimit: 160, gifConfig: {}, gifQuery: '', gifOffset: 0, gifRequest: 0, gifsLoading: false,
  };
  let stick = true; // Keep the feed at the bottom while reading the latest messages.
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const narrowComposer = window.matchMedia('(max-width: 430px)');
  function updatePlaceholder() {
    els.input.placeholder = state.pending ? (narrowComposer.matches ? 'Caption' : 'Add a caption (optional)') :
      (narrowComposer.matches ? 'Message' : 'Write a message');
  }
  updatePlaceholder();
  narrowComposer.addEventListener('change', updatePlaceholder);
  const messageMenuOrigins = new WeakMap();
  const voice = window.createVoiceNotes({ state, toast, onMessage, clearReply, stopTyping, closeMentionSuggestions });
  const members = window.createMembersPanel({ state, api, openUserProfile, scrollToEnd: () => { if (stick) scrollBottom(); } });

  /* Helpers */
  async function api(url) {
    const res = await fetch(url, { credentials: 'same-origin' });
    if (res.status === 401) { location.href = '/login'; throw new Error('Sign in to continue'); }
    let body = null;
    try { body = await res.json(); } catch { /* No JSON body */ }
    if (!res.ok) throw new Error((body && body.error) || `Error ${res.status}`);
    return body;
  }

  let toastTimer;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 4500);
  }

  const dayKey = (d) => { d = new Date(d); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
  function dayLabel(ts) {
    const today = new Date();
    const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
    if (dayKey(ts) === dayKey(today)) return 'Today';
    if (dayKey(ts) === dayKey(yesterday)) return 'Yesterday';
    return new Date(ts).toLocaleDateString('en-US', { weekday: 'long', day: 'numeric', month: 'long' });
  }
  const messageTime = new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit' });
  const timeLabel = (ts) => messageTime.format(ts);
  const displayName = (user) => user.displayName || user.username;

  function makeAvatar(user) {
    const a = document.createElement('button');
    a.type = 'button'; a.className = 'avatar avatar-button';
    a.setAttribute('aria-label', `View profile for ${user.username}`);
    if (user.avatar) {
      const img = document.createElement('img');
      img.loading = 'lazy'; img.decoding = 'async'; img.src = user.avatar; img.alt = ''; a.appendChild(img);
    } else a.textContent = user.username.charAt(0).toUpperCase();
    a.style.background = user.color;
    a.title = user.username;
    a.addEventListener('click', () => openUserProfile(user.id));
    return a;
  }

  function renderOwnAvatar() {
    els.meAvatar.textContent = '';
    if (state.me.avatar) {
      const img = document.createElement('img'); img.src = state.me.avatar; img.alt = ''; els.meAvatar.appendChild(img);
    } else els.meAvatar.textContent = state.me.username.charAt(0).toUpperCase();
    els.meAvatar.style.background = state.me.color;
  }

  /* Custom emoji */
  function customEmojiImage(name) {
    const img = document.createElement('img');
    img.className = 'custom-emoji'; img.src = state.customEmojis.get(name);
    img.alt = `:${name}:`; img.title = `:${name}:`; img.decoding = 'async';
    return img;
  }

  // Show :name: as its image. Unknown names stay as text.
  function appendEmojiText(el, text) {
    const re = /:([a-z][a-z0-9_]{1,31}):/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (!state.customEmojis.has(m[1])) { re.lastIndex--; continue; }
      el.append(text.slice(last, m.index), customEmojiImage(m[1]));
      last = re.lastIndex;
    }
    el.append(text.slice(last));
  }

  function applyCustomEmojis(list) {
    const next = new Map(list.map(({ name, url }) => [name, url]));
    const changed = [...new Set([...state.customEmojis.keys(), ...next.keys()])]
      .filter((name) => state.customEmojis.get(name) !== next.get(name)).map((name) => `:${name}:`);
    state.customEmojis = next;
    if (!changed.length) return;
    const uses = (text) => changed.some((token) => (text || '').includes(token));
    for (const [slug, d] of Object.entries(state.data)) {
      d.msgs.forEach((message, index) => {
        const reacted = (message.reactions || []).some((reaction) => changed.includes(reaction.emoji));
        if (reacted) message.reactions = message.reactions.filter(({ emoji }) => !changed.includes(emoji) || next.has(emoji.slice(1, -1)));
        if (slug === state.current && (reacted || uses(message.text) || uses(message.replyTo?.text))) refreshRow(d.msgs, index);
      });
    }
    if (stick) scheduleScroll();
    if (els.emojiDialog.open) renderEmojis();
    if (els.adminDialog.open) renderAdminEmojis();
    if (els.pinsDialog.open) loadPins();
  }

  function renderAdminEmojis() {
    els.adminEmojis.textContent = '';
    if (!state.customEmojis.size) {
      const empty = document.createElement('small'); empty.textContent = 'No custom emoji yet.';
      els.adminEmojis.appendChild(empty);
    }
    for (const name of state.customEmojis.keys()) {
      const card = document.createElement('div'); card.className = 'admin-card admin-emoji';
      const label = document.createElement('span'); label.textContent = `:${name}:`;
      const remove = adminButton('Delete', async (button) => {
        if (!confirm(`Delete :${name}:? Messages that use it will show its name and its reactions will be removed.`)) return;
        button.disabled = true;
        try { applyCustomEmojis((await adminRequest(`/api/admin/emojis/${name}`, 'DELETE')).emojis); }
        catch (e) { toast(e.message); button.disabled = false; }
      }, 'admin-danger-button');
      remove.setAttribute('aria-label', `Delete the ${name} emoji`);
      card.append(customEmojiImage(name), label, remove); els.adminEmojis.appendChild(card);
    }
  }

  // Build links and mentions with text nodes, never HTML strings.
  function appendText(el, text) {
    const re = /https?:\/\/[^\s<>"']+|@"([A-Za-z0-9_.-]{3,20})"|@everyone\b/gi;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m[1] || /^@everyone$/i.test(m[0])) {
        appendEmojiText(el, text.slice(last, m.index));
        const mention = document.createElement('span');
        const label = m[1] ? `@${m[1]}` : '@everyone';
        mention.className = 'mention'; mention.textContent = label;
        mention.setAttribute('aria-label', m[1] ? `Mention ${m[1]}` : 'Mention everyone in this channel');
        el.append(mention);
        last = re.lastIndex;
        continue;
      }
      let url = m[0];
      const trail = url.match(/[.,;:!?)\]]+$/);
      if (trail) url = url.slice(0, -trail[0].length);
      if (url.length <= 8) continue;
      appendEmojiText(el, text.slice(last, m.index));
      const a = document.createElement('a');
      a.href = url; a.textContent = url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      el.append(a);
      last = m.index + url.length;
      re.lastIndex = last;
    }
    appendEmojiText(el, text.slice(last));
  }

  const merge = (a, b) => {
    const map = new Map();
    for (const m of a) map.set(m.id, m);
    for (const m of b) map.set(m.id, m);
    return [...map.values()].sort((x, y) => x.id - y.id);
  };

  /* Message rendering */
  const mediaSizes = new WeakMap();
  const gifSources = new WeakMap();
  function buildMessageEl(m, prev) {
    const frag = document.createDocumentFragment();
    if (!prev || dayKey(prev.ts) !== dayKey(m.ts)) {
      const d = document.createElement('div');
      d.className = 'day';
      d.textContent = dayLabel(m.ts);
      frag.appendChild(d);
    }
    if (state.data[m.room]?.newFrom === m.id) {
      const line = document.createElement('div');
      line.className = 'new-line'; line.textContent = 'New messages';
      frag.appendChild(line);
    }
    const own = m.user.id === state.me.id;
    const grouped = prev && prev.user.id === m.user.id && dayKey(prev.ts) === dayKey(m.ts) && m.ts - prev.ts < 5 * 60 * 1000;

    const row = document.createElement('div');
    row.className = `row ${own ? 'own' : 'other'}${grouped ? '' : ' first'}`;
    row.dataset.messageId = String(m.id);
    row.id = 'message-' + m.id;

    if (!own) {
      if (grouped) {
        const slot = document.createElement('span'); slot.className = 'slot'; row.appendChild(slot);
      } else {
        row.appendChild(makeAvatar(m.user));
      }
    }

    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    if (!own && !grouped) {
      const who = document.createElement('div');
      who.className = 'who';
      who.textContent = displayName(m.user);
      bubble.appendChild(who);
    }
    if (m.replyTo) {
      const quote = document.createElement('button');
      quote.type = 'button'; quote.className = 'reply-quote';
      const quotedText = messageSummary(m.replyTo);
      quote.append(`↪ ${displayName(m.replyTo.user)}: `);
      appendEmojiText(quote, quotedText);
      quote.setAttribute('aria-label', `Reply to ${m.replyTo.user.username}: ${quotedText}`);
      quote.addEventListener('click', () => {
        const page = pageById.get(m.replyTo.id);
        const distant = page && !page.element.firstChild;
        if (distant) showPage(page);
        const target = document.getElementById('message-' + m.replyTo.id);
        if (target) { target.scrollIntoView({ block: 'center', behavior: distant ? 'instant' : 'smooth' }); target.classList.add('reply-target'); setTimeout(() => target.classList.remove('reply-target'), 1200); }
      });
      bubble.appendChild(quote);
    }
    if (m.deleted) {
      const deleted = document.createElement('div');
      deleted.className = 'deleted-label';
      deleted.textContent = 'This message was deleted';
      bubble.appendChild(deleted);
    } else if (m.voice) {
      bubble.classList.add('voice-bubble');
      bubble.appendChild(voice.player(m.id, m.voice));
    } else if (m.image || m.gifId) {
      const img = document.createElement('img');
      img.className = 'pic';
      img.decoding = 'async';
      img.loading = 'lazy';
      img.alt = `Image sent by ${m.user.username}`;
      const size = mediaSizes.get(m);
      if (size) {
        img.style.aspectRatio = size.ratio;
        img.style.width = size.width + 'px';
        img.classList.add('ok');
      }
      img.addEventListener('load', () => {
        if (img.naturalHeight) {
          const ratio = img.naturalWidth / img.naturalHeight;
          mediaSizes.set(m, { ratio, width: Math.min(img.naturalWidth, 340 * ratio) });
        }
        img.classList.add('ok');
        if (stick && img.isConnected) scheduleScroll();
      }, { once: true });
      img.addEventListener('click', () => { if (img.src) openLightbox(img.src); });
      if (m.image) img.src = m.image;
      else if (gifSources.has(m)) {
        img.addEventListener('error', () => { gifSources.delete(m); renderGifImage(img, m.gifId); }, { once: true });
        img.src = gifSources.get(m);
      } else {
        img.addEventListener('load', () => gifSources.set(m, img.src), { once: true });
        renderGifImage(img, m.gifId);
      }
      bubble.appendChild(img);
    }
    if (!m.deleted && m.text) {
      const t = document.createElement('div');
      t.className = 'text';
      appendText(t, m.text);
      bubble.appendChild(t);
    }
    bubble.appendChild(messageActions(m));
    appendMenuButton(bubble, m, row, own);
    row.appendChild(bubble);
    frag.appendChild(row);
    return frag;
  }

  function messageActions(m) {
    const actions = document.createElement('div');
    actions.className = 'message-actions';
    const time = document.createElement('time');
    time.textContent = timeLabel(m.ts);
    time.dateTime = new Date(m.ts).toISOString();
    actions.appendChild(time);
    if (m.pinned && !m.deleted) {
      const pin = document.createElement('span'); pin.className = 'pin-label'; pin.textContent = '📌 Pinned'; actions.appendChild(pin);
    }
    if (!m.deleted) for (const reaction of (m.reactions || [])) {
      const count = document.createElement('button');
      count.type = 'button'; count.className = 'heart-count reaction-count'; appendEmojiText(count, `${reaction.emoji} ${reaction.count}`);
      count.setAttribute('aria-label', `Toggle ${reaction.emoji} (${reaction.count}). Use the people button to see who reacted.`);
      count.setAttribute('aria-pressed', String((reaction.userIds || []).includes(state.me.id)));
      count.addEventListener('click', () => toggleReaction(m.id, reaction.emoji, count));
      actions.appendChild(count);
      const people = document.createElement('button'); people.type = 'button'; people.className = 'reaction-people'; people.textContent = '♙';
      people.setAttribute('aria-label', `Who reacted with ${reaction.emoji}`); people.title = `See who reacted with ${reaction.emoji}`;
      people.addEventListener('click', () => showHeartUsers(m.id, reaction.emoji)); actions.appendChild(people);
    }
    return actions;
  }

  let activeMenu = null;
  function appendMenuButton(bubble, m, row, own) {
    const more = document.createElement('button');
    more.type = 'button'; more.className = 'message-more'; more.textContent = '⋯';
    more.setAttribute('aria-label', 'More message options'); more.setAttribute('aria-haspopup', 'menu');
    const menuWrap = document.createElement('div'); menuWrap.className = 'message-menu-wrap';
    menuWrap.appendChild(more);
    bubble.appendChild(menuWrap);
    more.addEventListener('click', (e) => {
      e.stopPropagation();
      const closing = activeMenu && messageMenuOrigins.get(activeMenu) === menuWrap;
      closeMessageMenus();
      if (closing) return;
      const menu = createMessageMenu(m, own);
      messageMenuOrigins.set(menu, menuWrap);
      more.setAttribute('aria-controls', menu.id);
      activeMenu = menu;
      openMessageMenu(menu, more, row);
    });
  }

  function createMessageMenu(m, own) {
    const menu = document.createElement('div'); menu.id = `message-menu-${m.id}`; menu.className = 'message-menu'; menu.setAttribute('role', 'menu'); menu.hidden = true;
    function menuItem(label, action) {
      const item = document.createElement('button'); item.type = 'button'; item.setAttribute('role', 'menuitem'); item.textContent = label;
      item.addEventListener('click', (e) => { e.stopPropagation(); closeMessageMenu(menu); action(item); });
      menu.appendChild(item);
    }
    menuItem('Reply', () => beginReply(m));
    if (!m.deleted) {
      menuItem('React with an emoji', () => openEmojiPicker(m.id));
      if (state.isAdmin) menuItem(m.pinned ? 'Unpin message' : 'Pin message', () => togglePin(m));
      if (own || state.isAdmin) menuItem('Delete message', (button) => deleteMessage(m.id, button));
    }
    if (state.isAdmin) menuItem('Delete permanently', (button) => deletePermanently(m.id, button));
    return menu;
  }

  function closeMessageMenu(menu) {
    if (activeMenu === menu) activeMenu = null;
    const more = messageMenuOrigins.get(menu)?.querySelector('.message-more');
    if (more) {
      more.setAttribute('aria-expanded', 'false');
      more.removeAttribute('aria-controls');
    }
    menu.remove();
  }

  function closeMessageMenus() {
    if (activeMenu) closeMessageMenu(activeMenu);
  }

  function openMessageMenu(menu, more, row) {
    menu.hidden = false;
    menu.classList.add('menu-portal');
    document.body.appendChild(menu);
    more.setAttribute('aria-expanded', 'true');

    const anchor = more.getBoundingClientRect();
    const chatBounds = els.list.parentElement.getBoundingClientRect();
    const leftLimit = Math.max(8, chatBounds.left + 8);
    const rightLimit = Math.min(window.innerWidth - 8, chatBounds.right - 8);
    const width = Math.max(120, Math.min(240, rightLimit - leftLimit));
    menu.style.width = `${width}px`;
    const leftAnchor = row.classList.contains('own') ? anchor.left : anchor.right - width;
    menu.style.left = `${Math.max(leftLimit, Math.min(leftAnchor, rightLimit - width))}px`;

    const topLimit = 8;
    const bottomLimit = Math.max(topLimit + 80, Math.min(window.innerHeight - 8, els.composer.getBoundingClientRect().top - 8));
    const belowSpace = bottomLimit - anchor.bottom - 4;
    const aboveSpace = anchor.top - topLimit - 4;
    const measuredHeight = menu.getBoundingClientRect().height;
    const openBelow = belowSpace >= measuredHeight || belowSpace >= aboveSpace;
    const available = Math.max(80, openBelow ? belowSpace : aboveSpace);
    menu.style.maxHeight = `${available}px`;
    menu.style.overflowY = 'auto';
    const height = Math.min(measuredHeight, available);
    const top = openBelow ? anchor.bottom + 4 : anchor.top - height - 4;
    menu.style.top = `${Math.max(topLimit, Math.min(top, bottomLimit - height))}px`;
    const firstItem = menu.querySelector('[role="menuitem"]');
    if (firstItem) firstItem.focus({ preventScroll: true });
  }

  document.addEventListener('click', closeMessageMenus);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const menu = document.activeElement && document.activeElement.closest('.message-menu');
    const origin = menu && messageMenuOrigins.get(menu);
    closeMessageMenus();
    if (origin) origin.querySelector('.message-more')?.focus();
  });
  window.addEventListener('resize', closeMessageMenus);

  // Keep the messages in the room cache. Only nearby batches need live DOM nodes.
  const pageSize = 16;
  const pages = new Map();
  const pageById = new Map();
  let firstPage, lastPage;
  function showPage(page) {
    if (page.element.firstChild) return;
    const batch = document.createDocumentFragment();
    let prev = page.previous;
    for (const message of page.items) {
      batch.appendChild(buildMessageEl(message, prev));
      prev = message;
    }
    page.element.style.height = '';
    page.element.appendChild(batch);
  }

  const pageObserver = new IntersectionObserver(entries => {
    const changes = [];
    for (const entry of entries) {
      const page = pages.get(entry.target);
      if (!page || entry.isIntersecting === !!entry.target.firstChild) continue;
      changes.push({ page, show: entry.isIntersecting, height: entry.target.getBoundingClientRect().height });
    }
    const atEnd = changes.some(change => change.show) && nearBottom(2);
    for (const { page, show, height } of changes) {
      if (show) showPage(page);
      else {
        const element = page.element;
        if (activeMenu && element.contains(messageMenuOrigins.get(activeMenu))) closeMessageMenus();
        element.style.height = height + 'px';
        element.replaceChildren();
      }
    }
    if (atEnd) { stick = true; scrollBottom(); }
  }, { root: els.list, rootMargin: '800px 0px' });

  function resetPages() {
    pageObserver.disconnect();
    pages.clear();
    pageById.clear();
    firstPage = lastPage = null;
    closeMessageMenus();
    cancelAnimationFrame(scrollFrame);
    scrollFrame = 0;
    followOwnMessage = false;
  }

  function createPage(items, previous, visible) {
    const element = document.createElement('div');
    element.className = 'history-page';
    const page = { element, items, previous };
    pages.set(element, page);
    for (const message of items) pageById.set(message.id, page);
    if (visible) showPage(page);
    else element.style.height = (items.length * 84) + 'px';
    pageObserver.observe(element);
    return page;
  }

  function appendLatest(message, prev, follow) {
    if (!lastPage || lastPage.items.length === pageSize) {
      lastPage = createPage([message], prev, follow);
      els.list.appendChild(lastPage.element);
    } else {
      lastPage.items.push(message);
      pageById.set(message.id, lastPage);
      const element = lastPage.element;
      if (element.firstChild) element.appendChild(buildMessageEl(message, prev));
      else if (follow) showPage(lastPage);
      else element.style.height = (parseFloat(element.style.height) + 84) + 'px';
    }
  }

  function renderList() {
    resetPages();
    const d = state.data[state.current];
    els.list.textContent = '';
    if (!d) return;
    if (!d.msgs.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.textContent = 'No messages yet. Start the conversation.';
      els.list.appendChild(e);
      return;
    }
    const frag = document.createDocumentFragment();
    if (d.hasMore) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'load-more'; b.textContent = 'Load earlier messages';
      b.addEventListener('click', loadOlder);
      frag.appendChild(b);
    }
    for (let i = 0; i < d.msgs.length; i += pageSize) {
      const items = d.msgs.slice(i, i + pageSize);
      lastPage = createPage(items, d.msgs[i - 1], i + pageSize * 2 >= d.msgs.length);
      if (!firstPage) firstPage = lastPage;
      frag.appendChild(lastPage.element);
    }
    els.list.appendChild(frag);
  }

  const scrollBottom = () => { els.list.scrollTop = els.list.scrollHeight; };
  let scrollFrame = 0, followOwnMessage = false;
  function scheduleScroll(own = false) {
    if (own) followOwnMessage = true;
    if (scrollFrame) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0;
      if (followOwnMessage) stick = true;
      followOwnMessage = false;
      if (stick) scrollBottom();
    });
  }
  const nearBottom = (distance = 140) => els.list.scrollHeight - els.list.scrollTop - els.list.clientHeight < distance;

  els.list.addEventListener('scroll', () => {
    closeMessageMenus();
    stick = nearBottom();
    if (els.list.scrollTop < 60) loadOlder();
  }, { passive: true });

  /* Channels */
  function updateTitle() {
    const total = Object.values(state.data).reduce((n, d) => n + d.unread, 0);
    const room = state.rooms.find((r) => r.slug === state.current);
    document.title = `${total ? `(${total}) ` : ''}${room ? room.name + ' · ' : ''}${state.appName}`;
  }

  function renderRoomsNav() {
    els.rooms.textContent = '';
    for (const r of state.rooms) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `room${r.slug === state.current ? ' active' : ''}`;
      if (r.slug === state.current) b.setAttribute('aria-current', 'page');
      b.title = r.name;
      b.setAttribute('aria-label', r.name);
      const icon = document.createElement('span'); icon.className = 'room-icon'; icon.textContent = r.icon;
      const name = document.createElement('span'); name.className = 'room-name'; name.textContent = r.name;
      b.append(icon, name);
      const unread = state.data[r.slug].unread;
      if (unread > 0) {
        const badge = document.createElement('span');
        badge.className = 'badge'; badge.textContent = unread > 99 ? '99+' : String(unread);
        b.appendChild(badge);
      }
      b.addEventListener('click', () => selectRoom(r.slug));
      els.rooms.appendChild(b);
    }
    const active = state.rooms.find((room) => room.slug === state.current);
    if (active) {
      els.mobileRoomIcon.textContent = active.icon;
      els.mobileRoomLabel.textContent = active.name;
      els.mobileRoomToggle.setAttribute('aria-label', `Current channel: ${active.name}. Switch channels`);
    }
  }

  els.mobileRoomToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = els.mobileRoomToggle.getAttribute('aria-expanded') !== 'true';
    els.mobileRoomToggle.setAttribute('aria-expanded', String(open));
    els.rooms.classList.toggle('mobile-open', open);
  });
  document.addEventListener('click', (e) => {
    if (!els.rooms.contains(e.target) && !els.mobileRoomToggle.contains(e.target)) {
      els.rooms.classList.remove('mobile-open');
      els.mobileRoomToggle.setAttribute('aria-expanded', 'false');
    }
  });

  async function fetchMessages(slug, before, limit = 50) {
    const q = new URLSearchParams({ limit: String(limit) });
    if (before) q.set('before', String(before));
    return api(`/api/rooms/${encodeURIComponent(slug)}/messages?${q}`);
  }

  async function loadRoomUsers(slug) {
    try {
      const { users } = await api(`/api/rooms/${encodeURIComponent(slug)}/users`);
      const roomData = state.data[slug];
      if (!roomData) return;
      roomData.users = users;
      roomData.usersLoaded = true;
      if (state.current === slug) updateMentionSuggestions();
    } catch { /* Retry when entering the channel. */ }
  }

  /* Unread messages */
  function setNewLine(d, id) {
    d.newFrom = id;
    els.list.querySelectorAll('.new-line').forEach((line) => line.remove());
  }

  function scrollToNewLine(d) {
    const page = pageById.get(d.newFrom);
    if (!page) return false;
    showPage(page);
    // scrollIntoView would also move the page containers, not just the feed.
    const line = els.list.querySelector('.new-line');
    if (line) els.list.scrollTop += line.getBoundingClientRect().top - els.list.getBoundingClientRect().top - 56;
    stick = nearBottom();
    return true;
  }

  // Load history back to the first unread message, with a limit so months are never fetched at once.
  async function loadBackTo(slug, d, id) {
    if (d.loading) return;
    d.loading = true;
    try {
      for (let i = 0; i < 5 && d.hasMore && d.msgs.length && d.msgs[0].id > id; i++) {
        const { messages, hasMore } = await fetchMessages(slug, d.msgs[0].id, 100);
        d.msgs = merge(messages, d.msgs); d.hasMore = hasMore && messages.length > 0;
      }
    } catch { /* Keep what is already loaded. */ }
    finally { d.loading = false; }
  }

  let readTimer = null;
  function sendRead() {
    clearTimeout(readTimer); readTimer = null;
    const slug = state.current, d = state.data[slug];
    const last = d?.loaded && !d.unread && d.msgs[d.msgs.length - 1];
    if (!last || last.id <= (d.readSent || 0) || !state.socket?.connected) return;
    d.readSent = last.id;
    state.socket.emit('read', { room: slug, id: last.id });
  }
  // The channel that is open and visible counts as read.
  function markRead() {
    const d = state.data[state.current];
    if (!d || document.hidden) return;
    if (d.unread) { d.unread = 0; renderRoomsNav(); updateTitle(); }
    if (!readTimer) readTimer = setTimeout(sendRead, 400);
  }
  document.addEventListener('visibilitychange', () => {
    const d = state.data[state.current];
    if (document.hidden) { if (readTimer) sendRead(); return; }
    if (d?.unread && d.loaded && stick) scrollToNewLine(d);
    markRead();
  });
  window.addEventListener('pagehide', () => { if (readTimer) sendRead(); });

  async function selectRoom(slug) {
    const d = state.data[slug];
    if (!d) return;
    if (readTimer) sendRead();
    const entering = state.current !== slug;
    if (entering && state.data[state.current]) state.data[state.current].newFrom = null;
    if (d.unread) d.newFrom = d.firstUnread;
    else if (entering) d.newFrom = null;
    stopTyping();
    if (state.current && state.current !== slug) { voice.leave(); clearReply(); }
    closeMentionSuggestions();
    state.current = slug;
    members.report();
    renderTyping();
    els.rooms.classList.remove('mobile-open');
    els.mobileRoomToggle.setAttribute('aria-expanded', 'false');
    if (!document.hidden) d.unread = 0;
    try { history.replaceState(null, '', `#${slug}`); localStorage.setItem('multiuse-webchat:lastRoom', slug); } catch { /* Storage unavailable */ }
    const room = state.rooms.find((r) => r.slug === slug);
    els.title.textContent = `${room.icon} ${room.name}`;
    els.desc.textContent = room.description || '';
    els.desc.hidden = !room.description;
    renderRoomsNav();
    updateTitle();
    if (!d.usersLoaded) loadRoomUsers(slug);

    if (!d.loaded) {
      resetPages();
      els.list.textContent = '';
      const loading = document.createElement('div');
      loading.className = 'empty'; loading.textContent = 'Loading…';
      els.list.appendChild(loading);
      try {
        const { messages, hasMore } = await fetchMessages(slug);
        d.msgs = merge(messages, d.msgs);
        d.hasMore = hasMore;
        d.loaded = true;
      } catch (e) {
        if (state.current === slug) { loading.textContent = 'Could not load message history.'; toast(e.message); }
        return;
      }
    }
    if (entering && d.newFrom) await loadBackTo(slug, d, d.newFrom);
    if (state.current !== slug) return;
    renderList();
    stick = true;
    scrollBottom();
    if (entering && d.newFrom && scrollToNewLine(d)) {
      // Nearby blocks change height as they render. Position the line once more.
      requestAnimationFrame(() => requestAnimationFrame(() => { if (state.current === slug) scrollToNewLine(d); }));
    }
    markRead();
    if (!coarse) els.input.focus();
  }

  async function loadOlder() {
    const slug = state.current;
    const d = state.data[slug];
    if (!d || !d.loaded || !d.hasMore || d.loading || !d.msgs.length) return;
    d.loading = true;
    try {
      const before = d.msgs[0].id;
      const { messages, hasMore } = await fetchMessages(slug, before);
      if (d.msgs[0]?.id !== before || state.data[slug] !== d) return;
      const older = messages.filter(message => message.id < before);
      d.hasMore = hasMore && older.length > 0;
      d.msgs = older.concat(d.msgs);
      if (state.current !== slug) return;
      if (!firstPage) { renderList(); return; }
      const top = els.list.scrollTop;
      const height = els.list.scrollHeight;
      if (!d.hasMore) els.list.querySelector('.load-more')?.remove();
      if (older.length) {
        const batch = document.createDocumentFragment();
        const boundary = firstPage;
        for (let i = 0; i < older.length; i += pageSize) {
          const next = createPage(older.slice(i, i + pageSize), older[i - 1], i + pageSize * 2 >= older.length);
          if (!i) firstPage = next;
          batch.appendChild(next.element);
        }
        boundary.previous = older[older.length - 1];
        const first = boundary.element.querySelector('.row');
        if (first) {
          if (activeMenu && first.contains(messageMenuOrigins.get(activeMenu))) closeMessageMenus();
          while (first.previousElementSibling) first.previousElementSibling.remove(); // Date and new messages line
          first.replaceWith(buildMessageEl(boundary.items[0], boundary.previous));
        }
        boundary.element.before(batch);
      }
      els.list.scrollTop = top + els.list.scrollHeight - height;
    } catch (e) {
      toast(e.message);
    } finally {
      d.loading = false;
    }
  }

  /* Real-time events */
  function onMessage(m) {
    const d = state.data[m.room];
    if (!d) return;
    if (d.msgs.length && d.msgs[d.msgs.length - 1].id >= m.id && d.msgs.some(x => x.id === m.id)) return;
    maybeNotify(m);
    const prev = d.msgs[d.msgs.length - 1];
    d.msgs.push(m);
    const mine = m.user.id === state.me.id;
    const here = m.room === state.current;
    if (!mine && (!here || document.hidden)) {
      if (!d.unread) { d.firstUnread = m.id; if (here) setNewLine(d, m.id); }
      d.unread++;
      renderRoomsNav();
      updateTitle();
    } else if (mine && here && d.newFrom) setNewLine(d, null);
    if (here) {
      if (!d.loaded) return;
      const follow = stick || mine;
      if (!prev) renderList(); else appendLatest(m, prev, follow);
      if (follow) { stick = true; scheduleScroll(mine); }
      markRead();
    }
  }

  function isMentioned(text) {
    return typeof text === 'string' && (text.toLocaleLowerCase().includes(`@"${state.me.username.toLocaleLowerCase()}"`) || /@everyone\b/i.test(text));
  }

  function maybeNotify(message) {
    if (!state.me || message.user.id === state.me.id) return;
    const mentioned = state.notificationPrefs.mentions && isMentioned(message.text);
    const selectedRoom = state.notificationPrefs.rooms.includes(message.room);
    if (!mentioned && !selectedRoom) return;
    if (pushIsOn()) return; // The server already sends this one to the service worker.
    const room = state.rooms.find((entry) => entry.slug === message.room);
    const everyone = /@everyone\b/i.test(message.text || '');
    const channel = room?.name || message.room;
    const title = mentioned
      ? `${everyone ? 'Everyone was mentioned' : 'You were mentioned'} in ${channel}`
      : `${room?.icon || '💬'} ${channel}`;
    const content = `${displayName(message.user)}: ${message.text || (message.voice ? 'sent a voice note' : message.image ? 'sent an image' : message.gifId ? 'sent a GIF' : 'sent a message')}`.slice(0, 180);
    if ('Notification' in window && Notification.permission === 'granted') {
      const options = { body: content, tag: `chat-message-${message.id}`, icon: '/logo.svg', data: { room: message.room } };
      if (state.notificationServiceWorker) state.notificationServiceWorker.showNotification(title, options).catch(() => {});
      else new Notification(title, options);
    } else {
      toast(`${title}: ${content}`);
    }
  }

  /* Push notifications for a closed chat. Remember the choice per account in this browser. */
  const PUSH_STORAGE = 'multiuse-webchat:push';
  function pushOwner(value) {
    try {
      if (value === undefined) return localStorage.getItem(PUSH_STORAGE);
      if (value === null) localStorage.removeItem(PUSH_STORAGE); else localStorage.setItem(PUSH_STORAGE, value);
    } catch { /* Storage can be unavailable in private windows. */ }
    return null;
  }
  const pushWanted = () => pushOwner() === String(state.me.id);
  const pushSupported = () => !!state.pushKey && !!state.notificationServiceWorker?.pushManager;
  const pushIsOn = () => state.pushReady && pushWanted() && Notification.permission === 'granted';

  async function enablePush() {
    await navigator.serviceWorker.ready;
    const { pushManager } = state.notificationServiceWorker;
    const key = Uint8Array.from(atob(state.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    let subscription = await pushManager.getSubscription();
    // A server with new keys cannot use an old subscription.
    const used = subscription?.options.applicationServerKey;
    if (used && String(new Uint8Array(used)) !== String(key)) { await subscription.unsubscribe(); subscription = null; }
    subscription ||= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const { endpoint, keys } = subscription.toJSON();
    await adminRequest('/api/push/subscription', 'POST', { endpoint, keys });
    pushOwner(String(state.me.id));
    state.pushReady = true;
  }

  async function disablePush() {
    await adminRequest('/api/push/subscription', 'DELETE');
    pushOwner(null);
    state.pushReady = false;
    await (await state.notificationServiceWorker.pushManager.getSubscription())?.unsubscribe();
  }

  // Signing in again starts a new session, so register this browser with it.
  // Drop a subscription left by another account.
  async function syncPush() {
    if (!pushSupported()) return;
    if (pushWanted()) { if (Notification.permission === 'granted') await enablePush(); return; }
    await (await state.notificationServiceWorker.pushManager.getSubscription())?.unsubscribe();
  }

  function updateNotificationStatus() {
    const button = els.notificationPermission;
    const appleMobile = /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (!('Notification' in window)) {
      button.disabled = true;
      els.notificationStatus.textContent = appleMobile
        ? 'On iPhone and iPad, tap Share, then Add to Home Screen. Open the chat from its new icon to turn notifications on.'
        : 'This browser only supports in-app notifications.';
      return;
    }
    const permission = Notification.permission;
    const push = pushSupported();
    const on = pushIsOn();
    button.textContent = on ? 'Turn off notifications when closed' : push ? 'Turn on notifications' : 'Enable browser notifications';
    button.disabled = permission === 'denied' || (permission === 'granted' && !push);
    els.notificationStatus.textContent = permission === 'denied' ? 'Notifications are blocked. Allow them in your browser settings.'
      : on ? 'On in this browser, even when the chat is closed.'
        : permission === 'granted' ? (push ? 'On only while the chat is open. Select the button to get them when it is closed too.' : 'On while the chat is open. This server or browser cannot send them when it is closed.')
          : 'Select the button to turn on notifications in this browser.';
  }

  function renderNotificationRooms() {
    els.notificationRooms.textContent = '';
    for (const room of state.rooms) {
      const label = document.createElement('label'); label.className = 'notification-check';
      const input = document.createElement('input'); input.type = 'checkbox'; input.value = room.slug;
      input.checked = state.notificationPrefs.rooms.includes(room.slug);
      const text = document.createElement('span'); text.textContent = `${room.icon} ${room.name}`;
      label.append(input, text); els.notificationRooms.appendChild(label);
    }
  }

  async function loadNotificationPreferences() {
    const { preferences, pushKey } = await api('/api/notifications');
    state.pushKey = pushKey;
    state.notificationPrefs = preferences;
    els.notificationMentions.checked = preferences.mentions;
    renderNotificationRooms();
    updateNotificationStatus();
  }

  // Fetch messages missed during the connection gap.
  async function resync() {
    let unread = new Map();
    try { unread = new Map((await api('/api/me')).rooms.map((room) => [room.slug, room])); } catch { /* Retry later. */ }
    for (const [slug, d] of Object.entries(state.data)) {
      const room = unread.get(slug);
      if (!room) continue;
      d.readSent = 0;
      d.unread = room.unread || 0; d.firstUnread = room.firstUnread || null;
      if (slug === state.current && d.unread) d.newFrom = d.firstUnread;
    }
    renderRoomsNav(); updateTitle();
    for (const slug of Object.keys(state.data)) {
      const d = state.data[slug];
      if (!d.loaded) continue;
      try {
        const { messages, hasMore } = await fetchMessages(slug);
        const lastKnown = d.msgs.length ? d.msgs[d.msgs.length - 1].id : 0;
        if (messages.length && hasMore && messages[0].id > lastKnown) {
          d.msgs = messages; d.hasMore = hasMore; // The gap exceeds one page. Show the latest history.
        } else {
          d.msgs = merge(d.msgs, messages);
        }
        if (slug === state.current) { renderList(); if (stick) scrollBottom(); markRead(); }
      } catch { /* Retry on the next connection. */ }
    }
  }

  function refreshRow(messages, index) {
    const message = messages[index];
    const row = document.getElementById('message-' + message.id);
    if (!row) return;
    if (activeMenu && row.contains(messageMenuOrigins.get(activeMenu))) closeMessageMenus();
    // The existing day separator stays in place.
    row.replaceWith(buildMessageEl(message, messages[index - 1]).lastElementChild);
  }

  function updateCachedMessage(update) {
    if (update.deleted) {
      voice.removed(update.id);
      if (state.replyTo?.id === update.id) clearReply();
      if (els.pinsDialog.open) loadPins();
    }
    const current = state.data[state.current];
    const rooms = update.room ? [state.data[update.room]] : Object.values(state.data);
    for (const d of rooms) {
      if (!d) continue;
      const index = d.msgs.findIndex(message => message.id === update.id);
      const message = d.msgs[index];
      if (message) {
        Object.assign(message, update);
        if (current === d) {
          if (update.deleted) refreshRow(d.msgs, index);
          else {
            const row = document.getElementById('message-' + message.id);
            if (row && update.pinned !== undefined && activeMenu && row.contains(messageMenuOrigins.get(activeMenu))) closeMessageMenus();
            row?.querySelector('.message-actions')?.replaceWith(messageActions(message));
          }
        }
      }
      if (update.deleted) d.msgs.forEach((item, i) => {
        if (item.replyTo?.id !== update.id) return;
        item.replyTo = { id: update.id, user: update.user, deleted: true };
        if (current === d) refreshRow(d.msgs, i);
      });
      if (current === d && stick && (message || update.deleted)) scheduleScroll();
    }
  }

  function applyProfile(profile) {
    if (profile.id === state.me.id) {
      state.me = { ...state.me, ...profile };
      els.meName.textContent = displayName(state.me);
      renderOwnAvatar();
    }
    for (const d of Object.values(state.data)) {
      d.msgs.forEach((message, index) => {
        const author = message.user.id === profile.id;
        const quoted = message.replyTo?.user.id === profile.id;
        if (author) Object.assign(message.user, profile);
        if (quoted) Object.assign(message.replyTo.user, profile);
        if ((author || quoted) && d === state.data[state.current]) refreshRow(d.msgs, index);
      });
    }
  }

  function messageSummary(message) {
    if (message.deleted) return 'Deleted message';
    return message.text || (message.voice ? '🎙️ Voice note' : message.image ? '📷 Image' : message.gifId ? 'GIF' : 'Message');
  }

  function beginReply(message) {
    const text = messageSummary(message);
    state.replyTo = { id: message.id, username: message.user.username, text: text.slice(0, 180) };
    els.replyPreviewUser.textContent = displayName(message.user);
    els.replyPreviewText.textContent = '';
    appendEmojiText(els.replyPreviewText, `: ${state.replyTo.text}`);
    els.replyPreview.hidden = false;
    els.input.focus();
  }

  function clearReply() {
    state.replyTo = null;
    els.replyPreview.hidden = true;
    els.replyPreviewUser.textContent = '';
    els.replyPreviewText.textContent = '';
  }
  els.replyCancel.addEventListener('click', clearReply);

  async function showHeartUsers(id, emoji = '❤️') {
    try {
      const { users } = await api(`/api/messages/${id}/reactions?emoji=${encodeURIComponent(emoji)}`);
      els.heartUsers.textContent = '';
      els.heartsSubtitle.textContent = `${users.length} ${users.length === 1 ? 'person reacted' : 'people reacted'}`;
      if (!users.length) {
        const empty = document.createElement('p'); empty.className = 'heart-users-empty'; empty.textContent = 'This message has no reactions.';
        els.heartUsers.appendChild(empty);
      }
      for (const user of users) {
        const item = document.createElement('div'); item.className = 'heart-user';
        const avatar = document.createElement('span'); avatar.className = 'avatar'; avatar.style.background = user.color;
        avatar.textContent = user.username.charAt(0).toUpperCase();
        const name = document.createElement('span'); name.textContent = `${displayName(user)} (@${user.username})`;
        const heart = document.createElement('span'); appendEmojiText(heart, emoji); heart.setAttribute('aria-hidden', 'true');
        item.append(avatar, name, heart); els.heartUsers.appendChild(item);
      }
      els.heartsDialog.showModal();
    } catch (e) { toast(e.message); }
  }
  els.heartsClose.addEventListener('click', () => els.heartsDialog.close());

  function renderTyping() {
    const users = Object.values(state.typingByRoom[state.current] || {});
    if (!users.length) { els.typing.hidden = true; els.typing.textContent = ''; return; }
    const names = users.map(displayName);
    let text = names.length === 1 ? `${names[0]} is typing…` : names.length === 2 ? `${names[0]} and ${names[1]} are typing…` : `${names.length} people are typing…`;
    els.typing.textContent = text; els.typing.hidden = false;
  }

  function stopTyping() {
    clearTimeout(state.typingTimer); state.typingTimer = null;
    if (state.typingActive && state.socket && state.current) state.socket.emit('typing', { room: state.current, active: false });
    state.typingActive = false;
  }

  function noteTyping() {
    if (!state.current || !state.socket || !state.socket.connected) return;
    if (!state.typingActive) state.socket.emit('typing', { room: state.current, active: true });
    state.typingActive = true;
    clearTimeout(state.typingTimer);
    state.typingTimer = setTimeout(stopTyping, 1600);
  }

  function updateTyping(payload, active) {
    const id = active ? payload?.user?.id : payload?.userId;
    if (!payload?.room || !Number.isSafeInteger(id)) return;
    const room = payload.room;
    if (!state.typingByRoom[room]) state.typingByRoom[room] = {};
    const timerKey = `${room}:${id}`;
    if (state.typingTimers[timerKey]) clearTimeout(state.typingTimers[timerKey]);
    if (active) {
      state.typingByRoom[room][id] = { id, username: String(payload.user.username || '').slice(0, 40), displayName: String(payload.user.displayName || payload.user.username || '').slice(0, 40) };
      state.typingTimers[timerKey] = setTimeout(() => {
        delete state.typingByRoom[room]?.[id]; delete state.typingTimers[timerKey]; renderTyping();
      }, 4500);
    } else {
      delete state.typingByRoom[room][id]; delete state.typingTimers[timerKey];
    }
    renderTyping();
  }

  function closeMentionSuggestions() {
    if (!state.mentionToken && els.mentionSuggestions.hidden) return;
    state.mentionToken = null;
    els.mentionSuggestions.hidden = true;
    els.mentionSuggestions.textContent = '';
    els.input.setAttribute('aria-expanded', 'false');
  }

  function chooseMention(username) {
    const token = state.mentionToken;
    if (!token) return;
    const value = els.input.value;
    const insertion = username.toLowerCase() === 'everyone' ? '@everyone ' : `@"${username}" `;
    els.input.value = value.slice(0, token.start) + insertion + value.slice(token.end);
    const cursor = token.start + insertion.length;
    els.input.setSelectionRange(cursor, cursor);
    closeMentionSuggestions();
    autosize();
    els.input.focus();
    noteTyping();
  }

  function updateMentionSuggestions() {
    if (!state.current || document.activeElement !== els.input) return closeMentionSuggestions();
    const cursor = els.input.selectionStart;
    const before = els.input.value.slice(0, cursor);
    const match = before.match(/(?:^|\s)@(?:"([A-Za-z0-9_.-]{0,20})"?|([A-Za-z0-9_.-]{0,20}))$/);
    if (!match) return closeMentionSuggestions();
    const query = (match[1] ?? match[2] ?? '').toLowerCase();
    const users = (state.data[state.current].users || [])
      .filter((user) => user.username.toLowerCase().startsWith(query))
      .slice(0, 8);
    const canSuggestEveryone = 'everyone'.startsWith(query) && query.length > 0;
    if (!users.length && !canSuggestEveryone) return closeMentionSuggestions();

    state.mentionToken = { start: before.lastIndexOf('@'), end: cursor };
    els.mentionSuggestions.textContent = '';
    if (canSuggestEveryone) {
      const option = document.createElement('button');
      option.type = 'button'; option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      option.textContent = '@everyone · everyone in this channel';
      option.addEventListener('mousedown', (e) => e.preventDefault());
      option.addEventListener('click', (e) => { e.stopPropagation(); chooseMention('everyone'); });
      els.mentionSuggestions.appendChild(option);
    }
    for (const user of users) {
      const option = document.createElement('button');
      option.type = 'button'; option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
      option.textContent = `@${user.username}`;
      option.addEventListener('mousedown', (e) => e.preventDefault());
      option.addEventListener('click', (e) => { e.stopPropagation(); chooseMention(user.username); });
      els.mentionSuggestions.appendChild(option);
    }
    els.mentionSuggestions.hidden = false;
    els.input.setAttribute('aria-expanded', 'true');
  }

  document.addEventListener('click', (e) => {
    if (e.target !== els.input && !els.mentionSuggestions.contains(e.target)) closeMentionSuggestions();
  });

  function setProfilePreview(src) {
    if (state.profilePreviewUrl) URL.revokeObjectURL(state.profilePreviewUrl);
    state.profilePreviewUrl = null;
    if (state.profileFile) {
      state.profilePreviewUrl = URL.createObjectURL(state.profileFile);
      els.profilePreview.src = state.profilePreviewUrl;
      els.profilePreview.hidden = false;
      els.profilePreviewPlaceholder.hidden = true;
    } else if (!state.removeProfilePhoto && state.me.avatar) {
      els.profilePreview.src = state.me.avatar;
      els.profilePreview.hidden = false;
      els.profilePreviewPlaceholder.hidden = true;
    } else {
      els.profilePreview.removeAttribute('src');
      els.profilePreview.hidden = true;
      els.profilePreviewPlaceholder.hidden = false;
      els.profilePreviewPlaceholder.textContent = state.me.username.charAt(0).toUpperCase();
      els.profilePreviewPlaceholder.style.background = state.me.color;
    }
    els.profileRemove.disabled = !state.profileFile && !state.me.avatar;
  }

  function openProfileEditor() {
    state.profileFile = null;
    state.removeProfilePhoto = false;
    els.profileFile.value = '';
    els.profileBio.value = state.me.bio || '';
    els.displayName.value = displayName(state.me);
    els.bioCount.textContent = `${[...els.profileBio.value].length} / 280`;
    setProfilePreview();
    els.profileEdit.showModal();
  }

  async function openUserProfile(id) {
    try {
      const { profile } = await api(`/api/users/${id}/profile`);
      els.profileViewName.textContent = `${displayName(profile)} (@${profile.username})`;
      els.profileViewBio.textContent = profile.bio || 'No bio yet.';
      if (profile.avatar) {
        els.profileViewAvatar.src = profile.avatar;
        els.profileViewAvatar.hidden = false;
        els.profileViewPlaceholder.hidden = true;
      } else {
        els.profileViewAvatar.removeAttribute('src');
        els.profileViewAvatar.hidden = true;
        els.profileViewPlaceholder.hidden = false;
        els.profileViewPlaceholder.textContent = profile.username.charAt(0).toUpperCase();
        els.profileViewPlaceholder.style.background = profile.color;
      }
      els.profileView.showModal();
    } catch (e) { toast(e.message); }
  }

  async function toggleHeart(id, button) {
    button.disabled = true;
    try {
      const res = await fetch(`/api/messages/${id}/heart`, { method: 'POST', credentials: 'same-origin' });
      if (res.status === 401) { location.href = '/login'; return; }
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not save your reaction');
      for (const d of Object.values(state.data)) {
        const m = d.msgs.find((x) => x.id === id);
        if (m) { m.hearts = result.count; m.heartedByMe = result.active; }
      }
    } catch (e) { toast(e.message); }
    finally { button.disabled = false; }
  }

  async function deleteMessage(id, button) {
    button.disabled = true;
    try {
      const res = await fetch(`/api/messages/${id}`, { method: 'DELETE', credentials: 'same-origin' });
      if (res.status === 401) { location.href = '/login'; return; }
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || 'Could not delete the message');
    } catch (e) { toast(e.message); button.disabled = false; }
  }

  async function adminRequest(url, method = 'GET', body) {
    const options = { method, credentials: 'same-origin' };
    if (body !== undefined) { options.headers = { 'Content-Type': 'application/json' }; options.body = JSON.stringify(body); }
    const res = await fetch(url, options);
    if (res.status === 401) { location.href = '/login'; throw new Error('Sign in to continue'); }
    let data = {};
    try { data = await res.json(); } catch { /* No JSON body */ }
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  function adminButton(text, action, className = '') {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = text; button.className = className;
    button.addEventListener('click', () => action(button));
    return button;
  }

  async function resetUserPassword(user, button) {
    button.disabled = true;
    try {
      const result = await adminRequest(`/api/admin/users/${user.id}/password/reset`, 'POST', {});
      els.passwordResetUser.textContent = user.username;
      els.passwordResetValue.value = result.temporaryPassword;
      els.passwordResetDialog.showModal();
    } catch (e) { toast(e.message); }
    finally { button.disabled = false; }
  }

  function renderAdminOverview(data) {
    applyMaintenance(data.maintenance || state.maintenance);
    els.adminRooms.textContent = '';
    data.rooms.forEach((room, index) => els.adminRooms.appendChild(roomEditor(room, data.rooms, index, false)));
    data.inactiveRooms.forEach((room) => els.adminRooms.appendChild(roomEditor(room, data.rooms, -1, true)));

    els.adminUsers.textContent = '';
    for (const user of data.users) {
      const card = document.createElement('div'); card.className = 'admin-card';
      const head = document.createElement('div'); head.className = 'admin-card-head';
      const name = document.createElement('strong'); name.textContent = user.username;
      const status = document.createElement('small');
      status.textContent = user.isAdmin ? 'Administrator' : (user.disabled_at ? 'Disabled' : 'Active');
      head.append(name, status); card.appendChild(head);
      if (!user.isAdmin) {
        card.appendChild(adminButton(user.disabled_at ? 'Enable account' : 'Disable account', async () => {
          try {
            await adminRequest(`/api/admin/users/${user.id}/status`, 'PATCH', { disabled: !user.disabled_at });
            await loadAdminOverview();
          } catch (e) { toast(e.message); }
        }));
        const accountActions = document.createElement('div'); accountActions.className = 'admin-user-actions';
        accountActions.appendChild(adminButton('Reset password', (button) => resetUserPassword(user, button)));
        accountActions.appendChild(adminButton('Delete account', async (button) => {
          if (!window.confirm(`Permanently delete ${user.username}? All their messages, photos and reactions will be removed and their sessions will end.`)) return;
          button.disabled = true;
          try {
            await adminRequest(`/api/admin/users/${user.id}`, 'DELETE');
            toast(`Deleted the account for ${user.username}`);
            await loadAdminOverview();
          } catch (e) { toast(e.message); button.disabled = false; }
        }, 'admin-danger-button'));
        card.appendChild(accountActions);
        const checks = document.createElement('div'); checks.className = 'room-checks';
        const allowed = new Set(user.rooms.map((r) => r.slug));
        for (const room of data.rooms) {
          const label = document.createElement('label');
          const input = document.createElement('input'); input.type = 'checkbox'; input.checked = allowed.has(room.slug);
          input.disabled = !!user.disabled_at;
          input.addEventListener('change', async () => {
            input.disabled = true;
            const method = input.checked ? 'PUT' : 'DELETE';
            try {
              await adminRequest(`/api/admin/users/${user.id}/rooms/${encodeURIComponent(room.slug)}`, method);
              await loadAdminOverview();
            } catch (e) { input.checked = !input.checked; toast(e.message); input.disabled = false; }
          });
          label.append(input, document.createTextNode(room.name)); checks.appendChild(label);
        }
        card.appendChild(checks);
      } else {
        const note = document.createElement('small'); note.textContent = 'Full access via admins.json'; card.appendChild(note);
        if (user.id !== state.me.id) card.appendChild(adminButton('Reset password', (button) => resetUserPassword(user, button)));
      }
      els.adminUsers.appendChild(card);
    }
  }

  function roomEditor(room, activeRooms, index, inactive) {
    const card = document.createElement('div'); card.className = 'admin-card';
    const title = document.createElement('strong'); title.textContent = `${room.icon} ${room.name}${inactive ? ' (disabled)' : ''}`; card.appendChild(title);
    const form = document.createElement('form'); form.className = 'room-form room-edit-form';
    const fields = {};
    for (const [key, labelText, max] of [['name', 'Name', 40], ['slug', 'Channel ID', 30], ['icon', 'Icon', 16], ['description', 'Description', 140]]) {
      const label = document.createElement('label'); label.textContent = labelText;
      const input = document.createElement('input'); input.name = key; input.value = room[key] || ''; input.maxLength = max;
      if (key === 'slug') input.pattern = '[a-z0-9\\-]{1,30}';
      if (key === 'name' || key === 'slug') input.required = true;
      label.appendChild(input); fields[key] = input; form.appendChild(label);
    }
    const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Save channel'; form.appendChild(save);
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); save.disabled = true;
      try { await adminRequest(`/api/admin/rooms/${encodeURIComponent(room.slug)}`, 'PATCH', Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value]))); await refreshRooms(); await loadAdminOverview(); toast('Channel updated'); }
      catch (e) { toast(e.message); } finally { save.disabled = false; }
    });
    card.appendChild(form);
    const actions = document.createElement('div'); actions.className = 'admin-user-actions';
    if (!inactive) {
      for (const [offset, label] of [[-1, '↑ Move up'], [1, '↓ Move down']]) {
        const button = adminButton(label, async (button) => {
          const slugs = activeRooms.map((entry) => entry.slug); [slugs[index], slugs[index + offset]] = [slugs[index + offset], slugs[index]];
          button.disabled = true;
          try { await adminRequest('/api/admin/rooms/order', 'PUT', { slugs }); await refreshRooms(); await loadAdminOverview(); }
          catch (e) { toast(e.message); button.disabled = false; }
        });
        button.disabled = index + offset < 0 || index + offset >= activeRooms.length; actions.appendChild(button);
      }
    }
    actions.appendChild(adminButton(inactive ? 'Restore' : 'Disable', async () => {
      try { await adminRequest(`/api/admin/rooms/${encodeURIComponent(room.slug)}${inactive ? '/restore' : ''}`, inactive ? 'POST' : 'DELETE'); await refreshRooms(); await loadAdminOverview(); }
      catch (e) { toast(e.message); }
    }));
    actions.appendChild(adminButton('Delete permanently', async (button) => {
      if (!confirm(`Delete “${room.name}” and all its messages and images? This cannot be undone.`)) return;
      button.disabled = true;
      try { await adminRequest(`/api/admin/rooms/${encodeURIComponent(room.slug)}/permanent`, 'DELETE'); await refreshRooms(); await loadAdminOverview(); }
      catch (e) { toast(e.message); button.disabled = false; }
    }, 'admin-danger-button'));
    card.appendChild(actions); return card;
  }

  async function refreshRooms() {
    const me = await api('/api/me'); state.rooms = me.rooms;
    const data = Object.create(null);
    for (const room of me.rooms) data[room.slug] = state.data[room.slug] || { msgs: [], users: [], usersLoaded: false, loaded: false, hasMore: false, loading: false, unread: room.unread || 0, firstUnread: room.firstUnread || null };
    state.data = data;
    const allowedSlugs = new Set(me.rooms.map((room) => room.slug));
    state.notificationPrefs.rooms = state.notificationPrefs.rooms.filter((slug) => allowedSlugs.has(slug));
    if (!data[state.current]) { voice.leave(); state.current = null; clearReply(); clearPending(); }
    renderRoomsNav();
    if (els.notificationDialog.open) await loadNotificationPreferences();
    setChatEnabled(me.rooms.length > 0);
    if (me.rooms.length) await selectRoom(state.current || me.rooms[0].slug);
    else { resetPages(); members.report(); els.title.textContent = 'No channels'; els.desc.textContent = ''; els.list.textContent = 'No channels available.'; }
    members.refresh();
  }

  function setChatEnabled(enabled) {
    for (const control of [els.input, els.send, els.attach, els.gifsOpen, els.emojisOpen, els.pinsOpen, $('#voice-start')]) control.disabled = !enabled;
    if (!enabled) voice.leave();
  }

  let maintenancePoll;
  function startMaintenancePolling() {
    if (maintenancePoll) return;
    maintenancePoll = setInterval(async () => {
      try { const maintenance = await api('/api/maintenance'); if (!maintenance.enabled) location.reload(); } catch { /* Retry later. */ }
    }, 10000);
  }

  function applyMaintenance(maintenance) {
    state.maintenance = maintenance;
    const by = maintenance.by || 'an administrator';
    const message = `Maintenance enabled by ${typeof by === 'object' ? (by.displayName || by.username) : by}`;
    els.maintenanceBanner.hidden = !maintenance.enabled;
    els.maintenanceBanner.textContent = message;
    els.maintenanceStatus.textContent = maintenance.enabled ? message : 'The site is online.';
    els.maintenanceToggle.textContent = maintenance.enabled ? 'Disable maintenance' : 'Enable maintenance';
    document.body.classList.toggle('has-maintenance-banner', maintenance.enabled);
    if (maintenance.enabled && !state.isAdmin) {
      resetPages();
      members.block();
      closeMessageMenus(); document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
      stopTyping(); clearReply(); clearPending(); state.data = Object.create(null); state.rooms = []; state.current = null;
      renderRoomsNav(); els.list.textContent = message; els.title.textContent = 'Maintenance'; els.desc.textContent = 'Please try again later.'; els.presence.textContent = '';
      els.notificationOpen.disabled = true; setChatEnabled(false); startMaintenancePolling();
    }
  }

  els.maintenanceToggle.addEventListener('click', async () => {
    const enabled = !state.maintenance.enabled;
    if (enabled && !confirm('Enable maintenance? Members will lose access to every channel until you turn it off.')) return;
    els.maintenanceToggle.disabled = true;
    try { const result = await adminRequest('/api/admin/maintenance', 'PUT', { enabled }); applyMaintenance(result.maintenance || result); }
    catch (e) { toast(e.message); } finally { els.maintenanceToggle.disabled = false; }
  });

  async function deletePermanently(id, button) {
    if (!confirm('Delete this message without leaving a marker? This cannot be undone.')) return;
    button.disabled = true;
    try { await adminRequest(`/api/messages/${id}/permanent`, 'DELETE'); }
    catch (e) { toast(e.message); button.disabled = false; }
  }

  async function togglePin(message) {
    try { await adminRequest(`/api/messages/${message.id}/pin`, message.pinned ? 'DELETE' : 'PUT'); }
    catch (e) { toast(e.message); }
  }

  async function loadPins() {
    if (!state.current) return;
    const slug = state.current;
    try {
      const result = await api(`/api/rooms/${encodeURIComponent(slug)}/pins`);
      if (slug !== state.current) return;
      const messages = result.messages || result.pins || [];
      els.pinsList.textContent = '';
      if (!messages.length) els.pinsList.textContent = 'No pinned messages in this channel.';
      for (const message of messages) {
        const card = document.createElement('article'); card.className = 'pinned-message';
        const who = document.createElement('strong'); who.textContent = `${displayName(message.user)} · ${new Date(message.ts).toLocaleString('en-US')}`; card.appendChild(who);
        const text = document.createElement('p'); appendText(text, message.text || ''); card.appendChild(text);
        if (message.voice) card.appendChild(voice.player(message.id, message.voice));
        if (message.image || message.gifId) {
          const img = document.createElement('img'); img.alt = 'Pinned image'; img.className = 'pinned-image';
          if (message.image) img.src = message.image; else renderGifImage(img, message.gifId);
          card.appendChild(img);
        }
        if (state.isAdmin) card.appendChild(adminButton('Unpin', async () => { await togglePin(message); await loadPins(); }));
        els.pinsList.appendChild(card);
      }
    } catch (e) { toast(e.message); }
  }
  els.pinsOpen.addEventListener('click', () => { els.pinsDialog.showModal(); loadPins(); });
  els.pinsClose.addEventListener('click', () => els.pinsDialog.close());

  async function toggleReaction(id, emoji, button) {
    if (button) button.disabled = true;
    try { const result = await adminRequest(`/api/messages/${id}/reactions`, 'POST', { emoji }); if (result.reactions) updateCachedMessage({ id, reactions: result.reactions }); }
    catch (e) { toast(e.message); } finally { if (button) button.disabled = false; }
  }

  // With an id, react to that message. Without one, insert emoji into the composer.
  async function openEmojiPicker(id = null) {
    if (els.emojiDialog.open) els.emojiDialog.close();
    const composing = id === null;
    state.emojiMessage = id; state.emojiLimit = 160; els.emojiSearch.value = '';
    els.emojiTitle.textContent = composing ? 'Choose an emoji' : 'React with an emoji';
    els.emojiDialog.classList.toggle('emoji-compose', composing);
    els.emojisOpen.setAttribute('aria-expanded', String(composing));
    if (composing) {
      placeEmojiPanel();
      els.emojiDialog.show();
      if (!coarse) els.emojiSearch.focus();
    } else els.emojiDialog.showModal();
    els.emojiStatus.textContent = 'Loading emoji…';
    try {
      if (!state.emojis) {
        const response = await fetch('/emoji-data.json'); if (!response.ok) throw new Error('Could not load the emoji catalog');
        state.emojis = await response.json();
        for (const category of new Set(state.emojis.map((entry) => entry.category))) { const option = document.createElement('option'); option.value = category; option.textContent = category; els.emojiCategory.appendChild(option); }
      }
      if (!els.emojiDialog.open) return;
      renderEmojis();
    } catch (e) { els.emojiStatus.textContent = e.message; }
  }
  function renderEmojis() {
    if (!state.emojis) return;
    const query = els.emojiSearch.value.trim().toLocaleLowerCase(); const category = els.emojiCategory.value;
    const custom = [...state.customEmojis.keys()].map((name) => ({ name, custom: true, emoji: `:${name}:`, category: 'custom' }));
    const matches = [...custom, ...state.emojis].filter((entry) => (!category || entry.category === category) && (!query || `${entry.emoji} ${entry.name} ${entry.keywords || ''}`.toLocaleLowerCase().includes(query)));
    els.emojiGrid.textContent = '';
    for (const entry of matches.slice(0, state.emojiLimit)) {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'emoji-option'; if (entry.custom) button.append(customEmojiImage(entry.name)); else button.textContent = entry.emoji; button.title = entry.name; button.setAttribute('aria-label', entry.name);
      button.addEventListener('click', () => { const id = state.emojiMessage; if (id === null) return insertEmoji(entry.emoji); els.emojiDialog.close(); toggleReaction(id, entry.emoji); }); els.emojiGrid.appendChild(button);
    }
    els.emojiMore.hidden = matches.length <= state.emojiLimit;
    els.emojiStatus.textContent = !matches.length ? 'No emoji found.' : state.emojiMessage === null ? '' : `${matches.length} emoji. Appearance depends on device support.`;
  }
  function placeEmojiPanel() {
    const composer = els.composer.getBoundingClientRect();
    els.emojiDialog.style.setProperty('--panel-left', `${composer.left}px`);
    els.emojiDialog.style.setProperty('--panel-width', `${composer.width}px`);
    els.emojiDialog.style.setProperty('--panel-bottom', `${window.innerHeight - composer.top + 8}px`);
    els.emojiDialog.style.setProperty('--panel-height', `${composer.top - 16}px`);
  }
  function insertEmoji(emoji) {
    const { selectionStart: start, selectionEnd: end, value, maxLength } = els.input;
    if (value.length - (end - start) + emoji.length > maxLength) { toast('Your message has reached the character limit'); return; }
    els.input.setRangeText(emoji, start, end, 'end');
    els.input.dispatchEvent(new Event('input'));
    placeEmojiPanel();
  }
  els.emojisOpen.addEventListener('click', () => {
    if (els.emojiDialog.open) els.emojiDialog.close(); else openEmojiPicker();
  });
  els.emojiClose.addEventListener('click', () => {
    const composing = state.emojiMessage === null;
    els.emojiDialog.close();
    if (composing && !coarse) els.input.focus();
  });
  els.emojiDialog.addEventListener('close', () => els.emojisOpen.setAttribute('aria-expanded', 'false'));
  // The composer panel is not modal. Close it with Escape, on send or with a press outside the composer.
  document.addEventListener('pointerdown', (e) => {
    if (els.emojiDialog.open && state.emojiMessage === null && !els.emojiDialog.contains(e.target) && !els.composer.contains(e.target)) els.emojiDialog.close();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !els.emojiDialog.open || state.emojiMessage !== null) return;
    els.emojiDialog.close(); els.input.focus();
  });
  window.addEventListener('resize', () => { if (els.emojiDialog.open && state.emojiMessage === null) placeEmojiPanel(); });
  els.emojiSearch.addEventListener('input', () => { state.emojiLimit = 160; renderEmojis(); });
  els.emojiCategory.addEventListener('change', () => { state.emojiLimit = 160; renderEmojis(); });
  els.emojiMore.addEventListener('click', () => { state.emojiLimit += 160; renderEmojis(); });

  const gifImageQueue = new Map();
  let gifImageFlush = false;
  function renderGifImage(image, value) {
    const id = typeof value === 'string' ? value : value.id;
    if (!gifImageQueue.has(id)) gifImageQueue.set(id, []);
    gifImageQueue.get(id).push(image);
    if (gifImageFlush) return;
    gifImageFlush = true;
    Promise.resolve().then(async () => {
      const entries = [...gifImageQueue.entries()].filter(([, images]) => images.some(img => img.isConnected));
      gifImageQueue.clear(); gifImageFlush = false;
      for (let start = 0; start < entries.length; start += 100) {
        const group = entries.slice(start, start + 100);
        try {
          const gifs = await window.ChatGifs.resolveMany(group.map(([gifId]) => gifId));
          const byId = new Map(gifs.map(gif => [gif.id, gif]));
          for (const [gifId, images] of group) {
            const gif = byId.get(gifId);
            for (const target of images) { if (gif) target.src = gif.url; else { target.alt = 'GIF unavailable'; target.classList.add('ok'); } }
          }
        } catch {
          for (const [, images] of group) for (const target of images) { target.alt = 'GIF unavailable. Check your GIPHY settings.'; target.classList.add('ok'); }
        }
      }
    });
  }

  async function searchGifs(more = false) {
    const requestId = ++state.gifRequest;
    const query = more ? state.gifQuery : els.gifsSearch.value.trim();
    const offset = more ? state.gifOffset : 0;
    state.gifQuery = query; state.gifsLoading = true;
    els.gifsStatus.textContent = 'Searching GIFs…'; els.gifsMore.hidden = true;
    if (!more) els.gifsGrid.textContent = '';
    try {
      const { results, nextOffset } = await window.ChatGifs.search(query, offset);
      if (requestId !== state.gifRequest || !els.gifsDialog.open) return;
      for (const gif of results) {
        const button = document.createElement('button'); button.type = 'button'; button.className = 'gif-result'; button.title = `Send ${gif.title || 'GIF'}`;
        const image = document.createElement('img'); image.src = gif.preview; image.alt = gif.title || 'GIF'; image.loading = 'lazy'; button.appendChild(image);
        button.addEventListener('click', async () => {
          if (!state.current || state.sending) return;
          button.disabled = true; state.sending = true;
          try {
            await adminRequest(`/api/rooms/${encodeURIComponent(state.current)}/gif`, 'POST', { id: gif.id, text: els.input.value.trim(), replyTo: state.replyTo?.id || null });
            els.gifsDialog.close(); els.input.value = ''; clearReply(); stopTyping(); autosize();
          } catch (e) { toast(e.message); button.disabled = false; }
          finally { state.sending = false; }
        });
        els.gifsGrid.appendChild(button);
      }
      state.gifOffset = nextOffset; els.gifsMore.hidden = nextOffset === null;
      els.gifsStatus.textContent = results.length ? 'Select a GIF to send it to the current channel.' : 'No GIFs found.';
    } catch (e) { if (requestId === state.gifRequest) els.gifsStatus.textContent = e.message; }
    finally { if (requestId === state.gifRequest) state.gifsLoading = false; }
  }
  els.gifsOpen.addEventListener('click', () => {
    els.gifsDialog.showModal();
    if (!state.gifConfig.enabled) {
      els.gifsStatus.textContent = 'An administrator needs to configure GIPHY_API_KEY to enable GIF search.';
      els.gifsForm.hidden = true; els.gifsMore.hidden = true; return;
    }
    els.gifsForm.hidden = false; searchGifs();
  });
  els.gifsClose.addEventListener('click', () => { state.gifRequest++; els.gifsDialog.close(); });
  els.gifsForm.addEventListener('submit', (event) => { event.preventDefault(); searchGifs(); });
  els.gifsMore.addEventListener('click', () => { if (!state.gifsLoading) searchGifs(true); });

  async function loadAdminOverview() {
    try { renderAdminOverview(await adminRequest('/api/admin/overview')); }
    catch (e) { toast(e.message); }
  }

  els.adminOpen.addEventListener('click', async () => {
    els.adminDialog.showModal();
    renderAdminEmojis();
    await loadAdminOverview();
  });
  els.adminClose.addEventListener('click', () => els.adminDialog.close());
  els.adminDialog.addEventListener('click', (e) => { if (e.target === els.adminDialog) els.adminDialog.close(); });
  els.notificationOpen.addEventListener('click', async () => {
    els.notificationDialog.showModal();
    try { await loadNotificationPreferences(); } catch (e) { toast(e.message); }
  });
  els.notificationClose.addEventListener('click', () => els.notificationDialog.close());
  els.notificationDialog.addEventListener('click', (e) => { if (e.target === els.notificationDialog) els.notificationDialog.close(); });
  els.notificationPermission.addEventListener('click', async () => {
    if (!('Notification' in window)) return updateNotificationStatus();
    els.notificationPermission.disabled = true;
    try {
      if (pushIsOn()) { await disablePush(); toast('Notifications are off while the chat is closed'); }
      else {
        const permission = await Notification.requestPermission();
        if (permission === 'granted' && pushSupported()) { await enablePush(); toast('Notifications are on, even with the chat closed'); }
      }
    } catch (e) { toast(`Could not change notifications: ${e.message}`); }
    updateNotificationStatus();
  });
  els.notificationSave.addEventListener('click', async () => {
    els.notificationSave.disabled = true;
    const rooms = [...els.notificationRooms.querySelectorAll('input:checked')].map((input) => input.value);
    try {
      await adminRequest('/api/notifications', 'PUT', { rooms, mentions: els.notificationMentions.checked });
      state.notificationPrefs = { rooms, mentions: els.notificationMentions.checked };
      toast('Notification preferences saved'); els.notificationDialog.close();
    } catch (e) { toast(e.message); }
    finally { els.notificationSave.disabled = false; }
  });
  els.passwordResetClose.addEventListener('click', () => els.passwordResetDialog.close());
  els.passwordResetDialog.addEventListener('close', () => {
    els.passwordResetValue.value = '';
    els.passwordResetUser.textContent = '';
  });
  els.passwordResetCopy.addEventListener('click', async () => {
    els.passwordResetValue.focus(); els.passwordResetValue.select();
    try { await navigator.clipboard.writeText(els.passwordResetValue.value); toast('Temporary password copied'); }
    catch { toast('Password selected. Copy it manually.'); }
  });
  els.roomForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fields = new FormData(els.roomForm);
    const body = Object.fromEntries(fields.entries());
    const button = els.roomForm.querySelector('button[type="submit"]'); button.disabled = true;
    try {
      await adminRequest('/api/admin/rooms', 'POST', body);
      location.reload();
    } catch (err) { toast(err.message); button.disabled = false; }
  });

  els.customEmojiForm.elements.image.addEventListener('change', () => {
    const { image, name } = els.customEmojiForm.elements;
    if (!image.files[0] || name.value) return;
    name.value = image.files[0].name.replace(/\.[^.]*$/, '').normalize('NFD').toLowerCase()
      .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 32);
  });
  els.customEmojiForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const button = els.customEmojiForm.querySelector('button[type="submit"]'); button.disabled = true;
    try {
      const res = await fetch('/api/admin/emojis', { method: 'POST', credentials: 'same-origin', body: new FormData(els.customEmojiForm) });
      if (res.status === 401) { location.href = '/login'; return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the emoji');
      applyCustomEmojis(data.emojis);
      els.customEmojiForm.reset();
      toast('Emoji added');
    } catch (err) { toast(err.message); }
    finally { button.disabled = false; }
  });

  els.meAvatar.addEventListener('click', openProfileEditor);
  els.profileEditClose.addEventListener('click', () => els.profileEdit.close());
  els.profileViewClose.addEventListener('click', () => els.profileView.close());
  els.profileChoose.addEventListener('click', () => els.profileFile.click());
  els.profileFile.addEventListener('change', () => {
    const file = els.profileFile.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) {
      toast('Choose a JPG, PNG, GIF or WebP photo'); els.profileFile.value = ''; return;
    }
    if (file.size > state.maxProfileMb * 1024 * 1024) {
      toast(`The photo exceeds the ${state.maxProfileMb} MB limit`); els.profileFile.value = ''; return;
    }
    state.profileFile = file;
    state.removeProfilePhoto = false;
    setProfilePreview();
  });
  els.profileRemove.addEventListener('click', () => {
    state.profileFile = null;
    state.removeProfilePhoto = !!state.me.avatar;
    els.profileFile.value = '';
    setProfilePreview();
  });
  els.profileBio.addEventListener('input', () => { els.bioCount.textContent = `${[...els.profileBio.value].length} / 280`; });
  els.profileForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = new FormData();
    body.append('bio', els.profileBio.value);
    body.append('displayName', els.displayName.value);
    if (state.profileFile) body.append('image', state.profileFile);
    else if (state.removeProfilePhoto) body.append('removeAvatar', 'true');
    els.profileSave.disabled = true;
    try {
      const res = await fetch('/api/profile', { method: 'POST', credentials: 'same-origin', body });
      if (res.status === 401) { location.href = '/login'; return; }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save profile');
      applyProfile(data.profile);
      state.profileFile = null; state.removeProfilePhoto = false;
      if (state.profilePreviewUrl) URL.revokeObjectURL(state.profilePreviewUrl);
      state.profilePreviewUrl = null;
      els.profileFile.value = '';
      els.profileEdit.close();
      toast('Profile updated');
    } catch (err) { toast(err.message); }
    finally { els.profileSave.disabled = false; }
  });

  function connectSocket() {
    const socket = io();
    let first = true;
    socket.on('connect', () => {
      els.status.hidden = true;
      members.report();
      members.refresh();
      if (!first) { resync(); api('/api/emojis').then(({ emojis }) => applyCustomEmojis(emojis)).catch(() => {}); }
      first = false;
    });
    socket.on('disconnect', (reason) => {
      members.disconnected();
      if (reason === 'io server disconnect') { if (state.maintenance.enabled && !state.isAdmin) return; location.reload(); return; }
      els.status.hidden = false;
    });
    socket.on('connect_error', (err) => {
      if (err && err.message === 'maintenance') { api('/api/maintenance').then(applyMaintenance).catch(() => {}); }
      else if (err && err.message === 'unauthorized') location.href = '/login';
      else els.status.hidden = false;
    });
    socket.on('message', onMessage);
    socket.on('room-read', ({ room, unread, firstUnread }) => {
      const d = state.data[room];
      if (!d || (room === state.current && !document.hidden)) return;
      d.unread = unread; d.firstUnread = firstUnread;
      renderRoomsNav(); updateTitle();
    });
    socket.on('emojis-changed', ({ emojis }) => applyCustomEmojis(emojis));
    socket.on('typing', (payload) => updateTyping(payload, true));
    socket.on('typing-stop', (payload) => updateTyping(payload, false));
    socket.on('message-deleted', (m) => updateCachedMessage(m));
    socket.on('message-pinned', (m) => { updateCachedMessage(m); if (els.pinsDialog.open) loadPins(); });
    socket.on('message-reactions', (m) => updateCachedMessage(m));
    socket.on('maintenance-changed', (maintenance) => { applyMaintenance(maintenance); if (!maintenance.enabled) location.reload(); });
    socket.on('messages-removed', ({ room, ids }) => {
      const roomData = state.data[room];
      if (!roomData || !Array.isArray(ids)) return;
      const removed = new Set(ids);
      for (const id of removed) voice.removed(id);
      roomData.msgs = roomData.msgs.filter((message) => !removed.has(message.id));
      for (const message of roomData.msgs) {
        if (message.replyTo && removed.has(message.replyTo.id)) message.replyTo = null;
      }
      if (state.replyTo && removed.has(state.replyTo.id)) clearReply();
      if (els.pinsDialog.open) loadPins();
      if (state.current === room) renderList();
    });
    socket.on('profile-updated', ({ profile }) => applyProfile(profile));
    socket.on('message-heart', (update) => {
      for (const d of Object.values(state.data)) {
        const m = d.msgs.find((x) => x.id === update.id);
        if (!m) continue;
        m.hearts = update.hearts;
        if (update.changedBy === state.me.id) m.heartedByMe = update.active;
      }
    });
    socket.on('members-changed', ({ active }) => {
      els.presence.textContent = active + ' online';
      members.refresh();
    });
    socket.on('access-changed', () => location.reload());
    socket.on('rooms-changed', () => refreshRooms().catch((e) => toast(e.message)));
    state.socket = socket;
  }

  /* Sending messages */
  const nativeSizing = CSS.supports('field-sizing', 'content');
  function autosize() {
    if (nativeSizing) return;
    els.input.style.height = 'auto';
    els.input.style.height = `${Math.min(els.input.scrollHeight, 140)}px`;
  }

  function clearPending() {
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.pending = null; state.previewUrl = null;
    els.preview.hidden = true;
    els.previewImg.removeAttribute('src');
    els.file.value = '';
    updatePlaceholder();
  }

  function setPending(file) {
    if (!file || voice.busy()) return;
    if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) { toast('Choose a JPG, PNG, GIF or WebP image'); return; }
    if (file.size > state.maxMb * 1024 * 1024) { toast(`The image exceeds the ${state.maxMb} MB limit`); return; }
    clearPending();
    state.pending = file;
    state.previewUrl = URL.createObjectURL(file);
    els.previewImg.src = state.previewUrl;
    els.preview.hidden = false;
    updatePlaceholder();
    if (!coarse) els.input.focus();
  }

  async function sendImage(slug, text) {
    state.sending = true; els.send.disabled = true; els.send.textContent = 'Sending…';
    try {
      const fd = new FormData();
      fd.append('text', text);
      fd.append('image', state.pending);
      if (state.replyTo) fd.append('replyTo', String(state.replyTo.id));
      const res = await fetch(`/api/rooms/${encodeURIComponent(slug)}/image`, { method: 'POST', body: fd, credentials: 'same-origin' });
      if (res.status === 401) { location.href = '/login'; return; }
      if (!res.ok) {
        let msg = 'Could not send image';
        try { msg = (await res.json()).error || msg; } catch { /* No JSON body */ }
        throw new Error(msg);
      }
      clearPending();
      clearReply(); stopTyping();
      els.input.value = '';
      autosize();
    } catch (e) {
      toast(e.message === 'Failed to fetch' ? 'Could not connect to the server' : e.message);
    } finally {
      state.sending = false; els.send.disabled = false; els.send.textContent = 'Send';
    }
  }

  function submit(e) {
    if (e) e.preventDefault();
    closeMentionSuggestions();
    if (els.emojiDialog.open) els.emojiDialog.close();
    if (state.sending || !state.current || voice.busy()) return;
    const slug = state.current;
    const text = els.input.value.trim();
    if (state.pending) { sendImage(slug, text); return; }
    if (!text) return;
    if (!state.socket || !state.socket.connected) { toast('Offline. Reconnecting…'); return; }
    els.input.value = '';
    autosize();
    const replyTo = state.replyTo && state.replyTo.id;
    stopTyping();
    state.socket.timeout(8000).emit('message', { room: slug, text, replyTo }, (err, res) => {
      if (err || !res || !res.ok) {
        toast((res && res.error) || 'Could not send message');
        if (!els.input.value) { els.input.value = text; autosize(); }
      } else {
        clearReply();
      }
    });
  }

  els.composer.addEventListener('submit', submit);
  els.input.addEventListener('input', () => { autosize(); updateMentionSuggestions(); if (els.input.value.trim()) noteTyping(); else stopTyping(); });
  els.input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && !els.mentionSuggestions.hidden) {
      e.preventDefault(); els.mentionSuggestions.querySelector('[role="option"]')?.focus(); return;
    }
    if (e.key === 'Escape' && !els.mentionSuggestions.hidden) { e.preventDefault(); closeMentionSuggestions(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !coarse) submit(e);
  });
  els.attach.addEventListener('click', () => els.file.click());
  els.file.addEventListener('change', () => setPending(els.file.files[0]));
  els.previewRemove.addEventListener('click', clearPending);

  els.input.addEventListener('paste', (e) => {
    const f = [...(e.clipboardData ? e.clipboardData.files : [])].find((x) => x.type.startsWith('image/'));
    if (f) { e.preventDefault(); setPending(f); }
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    if (e.target.closest?.('#frost-panel')) return;
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setPending(f);
  });

  /* Image viewer */
  function openLightbox(src) { els.lightboxImg.src = src; els.lightbox.hidden = false; }
  function closeLightbox() { els.lightbox.hidden = true; els.lightboxImg.removeAttribute('src'); }
  els.lightbox.addEventListener('click', closeLightbox);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !els.lightbox.hidden) closeLightbox(); });

  els.logout.addEventListener('click', async () => {
    try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' }); } catch { /* Return to sign-in. */ }
    location.href = '/login';
  });

  window.addEventListener('hashchange', () => {
    const slug = location.hash.slice(1);
    if (state.data[slug] && slug !== state.current) selectRoom(slug);
  });

  /* Startup */
  (async function init() {
    try {
      const me = await api('/api/me');
      if (me.user.mustChangePassword) { location.href = '/change-password'; return; }
      state.me = me.user; state.appName = me.appName; state.maxMb = me.maxUploadMb; state.maxProfileMb = me.maxProfileImageMb || 5; state.rooms = me.rooms;
      state.isAdmin = !!me.isAdmin;
      state.gifConfig = me.gifs || {};
      state.customEmojis = new Map((me.emojis || []).map(({ name, url }) => [name, url]));
      window.ChatGifs?.configure(state.gifConfig);
      window.ChatBackgrounds?.configure(state.me.id);
      for (const r of me.rooms) state.data[r.slug] = { msgs: [], users: [], usersLoaded: false, hasMore: false, loaded: false, loading: false, unread: r.unread || 0, firstUnread: r.firstUnread || null };
      els.brand.textContent = me.appName;
      els.meName.textContent = displayName(me.user);
      renderOwnAvatar();
      els.adminOpen.hidden = !state.isAdmin;
      renderRoomsNav();
      applyMaintenance(me.maintenance || { enabled: false });
      if (state.maintenance.enabled && !state.isAdmin) { startMaintenancePolling(); return; }
      if (!me.rooms.length) {
        els.list.textContent = state.isAdmin ? 'No channels yet. Create one in Admin.' : 'No channels assigned. Contact an administrator.';
        setChatEnabled(false); connectSocket(); return;
      }
      await loadNotificationPreferences().catch((e) => console.warn('notification preferences:', e));
      connectSocket();
      if ('serviceWorker' in navigator && window.isSecureContext) {
        navigator.serviceWorker.register('/sw.js').then((registration) => { state.notificationServiceWorker = registration; return syncPush(); })
          .catch((e) => console.warn('push notifications:', e)).finally(updateNotificationStatus);
        navigator.serviceWorker.addEventListener('message', (event) => {
          if (event.data?.type === 'open-room' && state.data[event.data.room]) selectRoom(event.data.room);
        });
      }

      let start = location.hash.slice(1);
      if (!state.data[start]) { try { start = localStorage.getItem('multiuse-webchat:lastRoom') || ''; } catch { start = ''; } }
      if (!state.data[start]) start = me.rooms[0].slug;
      await selectRoom(start);
    } catch (e) {
      toast(e.message);
    }
  })();
})();
