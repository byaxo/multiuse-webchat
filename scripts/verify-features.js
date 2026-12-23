'use strict';

// Integration verification against disposable data only. Run: node scripts/verify-features.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const Database = require('better-sqlite3-multiple-ciphers');
const { openEncrypted } = require('../src/encrypted-db');
const bcrypt = require('bcryptjs');

const root = path.resolve(__dirname, '..');
const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'multiuse-webchat-verify-'));
const dataDir = path.join(temporaryRoot, 'data');
const dbPath = path.join(dataDir, 'chat.db');
const keyFile = path.join(temporaryRoot, 'sqlite.key');
const imageName = `${'a'.repeat(32)}.png`;
const roomsFile = path.join(temporaryRoot, 'rooms.json');
const adminsFile = path.join(temporaryRoot, 'admins.json');
const password = 'verification-pass-123';
let serverProcess, base, logs = '';
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function prepareLegacyFixture() {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  fs.writeFileSync(roomsFile, JSON.stringify([
    { slug: 'general', name: 'General', icon: '💬' },
    { slug: 'legacy', name: 'Legacy channel', icon: '🔧' },
    { slug: 'secret', name: 'Secret channel', icon: '🔐' },
  ]));
  fs.writeFileSync(adminsFile, JSON.stringify(['admin']));
  const legacy = new Database(dbPath);
  legacy.pragma('foreign_keys = ON');
  legacy.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      pass_hash TEXT NOT NULL, color TEXT NOT NULL, created_at INTEGER NOT NULL,
      disabled_at INTEGER, bio TEXT NOT NULL DEFAULT '', avatar TEXT, must_change_password INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE rooms (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT '💬',
      position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
      origin TEXT NOT NULL DEFAULT 'file', disabled_by_admin INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_id INTEGER NOT NULL REFERENCES rooms(id), user_id INTEGER NOT NULL REFERENCES users(id),
      text TEXT NOT NULL DEFAULT '', image TEXT, created_at INTEGER NOT NULL, deleted_at INTEGER,
      deleted_by INTEGER REFERENCES users(id), reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL);
    CREATE TABLE user_rooms (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, room_id));
    CREATE TABLE message_hearts (message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at INTEGER NOT NULL,
      PRIMARY KEY (message_id, user_id));
    CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_migrations VALUES ('2026-12-user-room-access-v1', 1);
  `);
  const hash = bcrypt.hashSync(password, 10);
  for (const username of ['admin', 'alice', 'bob', 'outsider']) {
    legacy.prepare('INSERT INTO users (username, pass_hash, color, created_at) VALUES (?, ?, ?, ?)').run(username, hash, '#835ac8', Date.now());
  }
  for (const [index, room] of JSON.parse(fs.readFileSync(roomsFile, 'utf8')).entries()) {
    legacy.prepare('INSERT INTO rooms (slug, name, icon, position) VALUES (?, ?, ?, ?)').run(room.slug, room.name, room.icon, index);
  }
  for (const [userId, roomId] of [[2, 1], [2, 2], [3, 1], [4, 3]]) {
    legacy.prepare('INSERT INTO user_rooms VALUES (?, ?, ?)').run(userId, roomId, Date.now());
  }
  const insertMessage = legacy.prepare('INSERT INTO messages (room_id, user_id, text, image, created_at, reply_to) VALUES (?, ?, ?, ?, ?, ?)');
  insertMessage.run(1, 2, 'Pinned message with an uploaded image', imageName, Date.now(), null);
  insertMessage.run(1, 3, 'Reply which must survive permanent deletion', null, Date.now(), 1);
  insertMessage.run(1, 2, 'Legacy heart to migrate', null, Date.now(), null);
  insertMessage.run(3, 4, 'Private message', null, Date.now(), null);
  legacy.prepare('INSERT INTO message_hearts VALUES (3, 2, ?)').run(Date.now());
  legacy.close();
  fs.writeFileSync(path.join(dataDir, 'uploads', imageName), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64'));
}

async function unusedPort() {
  const listener = net.createServer();
  listener.listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function startServer() {
  const port = await unusedPort();
  base = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, DB_KEY_FILE: keyFile, BIND_HOST: '127.0.0.1', BOOTSTRAP_PASSWORD: '', PORT: String(port), DATA_DIR: dataDir, ROOMS_FILE: roomsFile, ADMINS_FILE: adminsFile,
      ALLOW_REGISTER: 'true', INVITE_CODE: '', TRUST_PROXY: 'false', PUBLIC_ORIGIN: '', CLIENT_IP_HEADER: '', GIPHY_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  });
  serverProcess.stdout.on('data', (chunk) => { logs += chunk; });
  serverProcess.stderr.on('data', (chunk) => { logs += chunk; });
  for (let attempt = 0; attempt < 80; attempt++) {
    if (serverProcess.exitCode !== null) throw new Error(`Server exited during startup:\n${logs}`);
    try { if ((await fetch(`${base}/healthz`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch { /* server is starting */ }
    await pause(100);
  }
  throw new Error(`Server did not become ready:\n${logs}`);
}

async function stopServer() {
  if (!serverProcess || serverProcess.exitCode !== null) return;
  const exited = once(serverProcess, 'exit');
  serverProcess.kill('SIGTERM');
  await Promise.race([exited, pause(7000)]);
  if (serverProcess.exitCode === null) { serverProcess.kill('SIGKILL'); await exited; }
}

function client(cookie = '') {
  return {
    cookie,
    async request(url, method = 'GET', body, status = 200) {
      const headers = { Cookie: this.cookie };
      const options = { method, headers, redirect: 'manual', signal: AbortSignal.timeout(10000) };
      if (body !== undefined) {
        if (body instanceof FormData) options.body = body;
        else { headers['Content-Type'] = 'application/json'; options.body = JSON.stringify(body); }
      }
      const response = await fetch(base + url, options);
      const returnedCookie = response.headers.get('set-cookie');
      if (returnedCookie) this.cookie = returnedCookie.split(';')[0];
      const result = await response.json().catch(() => ({}));
      if (status !== null) assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(result)}`);
      return { status: response.status, body: result, response };
    },
  };
}

async function login(username) {
  const connection = client();
  await connection.request('/api/login', 'POST', { username, password });
  return connection;
}

async function socketSession(connection) {
  const initial = await fetch(`${base}/socket.io/?EIO=4&transport=polling`, { headers: { Cookie: connection.cookie }, signal: AbortSignal.timeout(5000) });
  const openPacket = await initial.text();
  assert.ok(openPacket.startsWith('0{'), `Engine.IO should open: ${openPacket}`);
  const sid = JSON.parse(openPacket.slice(1)).sid;
  const endpoint = `${base}/socket.io/?EIO=4&transport=polling&sid=${encodeURIComponent(sid)}`;
  await fetch(endpoint, { method: 'POST', headers: { Cookie: connection.cookie, 'Content-Type': 'text/plain' }, body: '40', signal: AbortSignal.timeout(5000) });
  const packet = await (await fetch(endpoint, { headers: { Cookie: connection.cookie }, signal: AbortSignal.timeout(5000) })).text();
  return { endpoint, packet, connection, events: packet.split('\x1e').filter((value) => value.startsWith('42')).map((value) => JSON.parse(value.slice(2))) };
}

async function postSocketPacket(session, body) {
  const response = await fetch(session.endpoint, { method: 'POST', headers: { Cookie: session.connection.cookie, 'Content-Type': 'text/plain' }, body, signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200, 'socket accepts polling packet');
}

function sendSocket(session, name, payload) {
  return postSocketPacket(session, `42${JSON.stringify([name, payload])}`);
}

async function expectSocketEvent(session, name, predicate = () => true) {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const index = session.events.findIndex((event) => event[0] === name && predicate(event[1]));
    if (index >= 0) return session.events.splice(index, 1)[0][1];
    const response = await fetch(session.endpoint, { headers: { Cookie: session.connection.cookie }, signal: AbortSignal.timeout(Math.max(100, deadline - Date.now())) });
    assert.equal(response.status, 200, 'existing Socket.IO session stays connected');
    for (const packet of (await response.text()).split('\x1e')) {
      if (packet.startsWith('42')) session.events.push(JSON.parse(packet.slice(2)));
      else if (packet === '2') await fetch(session.endpoint, { method: 'POST', headers: { Cookie: session.connection.cookie, 'Content-Type': 'text/plain' }, body: '3', signal: AbortSignal.timeout(3000) });
    }
  }
  assert.fail(`Expected ${name} event for existing socket`);
}

async function member(viewer, username) {
  const { users } = (await viewer.request('/api/members')).body;
  const matches = users.filter((user) => user.username === username);
  assert.equal(matches.length, 1, `one member row for ${username} across all tabs`);
  return matches[0];
}

async function checkMembers(admin, adminLive, alice, bob, outsider) {
  console.log('Checking member visibility, active rooms, multiple tabs, and last activity…');
  await client().request('/api/members', 'GET', undefined, 401);
  const initial = await bob.request('/api/members');
  assert.match(initial.response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(initial.body.users.map((user) => user.username).sort(), ['admin', 'alice', 'bob', 'outsider']);
  assert.equal(initial.body.users.find((user) => user.username === 'alice').status, 'offline');

  const first = await socketSession(alice);
  await sendSocket(first, 'view-room', { room: 'general', active: true });
  const update = await expectSocketEvent(adminLive, 'members-changed', (event) => event.active === 1);
  assert.deepEqual(update, { active: 1 }, 'global update contains only the active user count');
  const shared = await member(bob, 'alice');
  assert.equal(shared.status, 'online');
  assert.equal(shared.room, 'general');
  assert.equal(shared.lastActive, null);
  assert.equal(shared.canViewProfile, true);
  const unrelated = await member(outsider, 'alice');
  assert.equal(unrelated.room, null);
  assert.equal(unrelated.canViewProfile, false);
  await outsider.request('/api/users/2/profile', 'GET', undefined, 404);
  await sendSocket(first, 'view-room', { room: 'secret', active: true });
  assert.equal((await member(admin, 'alice')).room, 'general', 'forged room switch is ignored');

  const second = await socketSession(alice);
  await sendSocket(second, 'view-room', { room: 'legacy', active: true });
  assert.equal((await member(admin, 'alice')).room, 'legacy', 'latest active tab wins');
  assert.equal((await member(bob, 'alice')).room, null, 'a shared profile does not reveal a private room');
  const twoTabs = await expectSocketEvent(adminLive, 'members-changed', (event) => event.active > 0);
  assert.equal(twoTabs.active, 1, 'two active tabs count once');
  await admin.request('/api/admin/users/2/rooms/legacy', 'DELETE');
  assert.equal((await member(admin, 'alice')).room, null, 'revoking access hides the room immediately');
  await admin.request('/api/admin/users/2/rooms/legacy', 'PUT', {});
  await postSocketPacket(second, '41'); // Socket.IO disconnect for this tab only.
  const remaining = await member(bob, 'alice');
  assert.equal(remaining.status, 'online');
  assert.equal(remaining.room, 'general');

  await sendSocket(first, 'view-room', { active: false });
  const away = await member(bob, 'alice');
  assert.equal(away.status, 'away');
  assert.equal(away.room, null);
  assert.ok(Number.isSafeInteger(away.lastActive) && away.lastActive >= initial.body.now);
  await sendSocket(first, 'view-room', { room: 'general', active: true });
  assert.equal((await member(bob, 'alice')).status, 'online');
  await postSocketPacket(first, '41');
  const offline = await member(bob, 'alice');
  assert.equal(offline.status, 'offline');
  assert.equal(offline.room, null);
  assert.ok(Number.isSafeInteger(offline.lastActive) && offline.lastActive >= away.lastActive);
  return offline.lastActive;
}

async function checkVoice(admin, adminLive, alice, bob, outsider) {
  console.log('Checking audio, channel permissions, seeking and file removal…');
  const format = require('../public/voice-format');
  const note = Buffer.concat([format.header(16000), Buffer.alloc(32000, 50)]);
  const send = (who, body, reply = '') => fetch(base + '/api/rooms/general/voice' + reply, {
    method: 'POST', headers: { Cookie: who.cookie, 'Content-Type': 'audio/wav' }, body,
  });
  assert.equal((await send(client(), note)).status, 401);
  assert.equal((await send(outsider, note)).status, 404);
  assert.equal((await send(alice, Buffer.alloc(note.length))).status, 415);
  assert.equal((await send(alice, note.subarray(0, -2))).status, 415);
  assert.equal((await send(alice, Buffer.alloc(44 + 2 * format.maxSamples + 2))).status, 413);
  assert.equal((await send(alice, note, '?replyTo=4')).status, 400);
  const post = await send(alice, note, '?replyTo=1');
  assert.equal(post.status, 201);
  const { message } = await post.json();
  assert.equal(message.replyTo.id, 1);
  assert.equal(message.voice.durationMs, 1000);
  assert.equal(message.voice.peaks.length, 48);
  const id = message.id;
  await expectSocketEvent(adminLive, 'message', m => m.id === id && !!m.voice);
  const pathVoice = '/api/messages/' + id + '/voice';
  await client().request(pathVoice, 'GET', undefined, 401);
  await outsider.request(pathVoice, 'GET', undefined, 404);
  const read = await fetch(base + pathVoice, { headers: { Cookie: bob.cookie, Range: 'bytes=0-43' } });
  assert.equal(read.status, 206);
  assert.match(read.headers.get('cache-control'), /no-store/);
  assert.deepEqual(Buffer.from(await read.arrayBuffer()), note.subarray(0,44));
  await admin.request('/api/messages/' + id + '/pin', 'PUT', {});
  assert.equal((await bob.request('/api/rooms/general/pins')).body.messages[0].voice.durationMs, 1000);
  const reply = (await (await send(bob, note, '?replyTo=' + id)).json()).message;
  assert.equal(reply.replyTo.voice.durationMs, 1000);
  await bob.request('/api/messages/' + id, 'DELETE', undefined, 404);
  await alice.request('/api/messages/' + id, 'DELETE');
  await alice.request(pathVoice, 'GET', undefined, 404);
  const messages = (await bob.request('/api/rooms/general/messages')).body.messages;
  assert.equal(messages.find(m => m.id === id).voice, null);
  assert.equal(messages.find(m => m.id === reply.id).replyTo.voice, null);
  await admin.request('/api/messages/' + reply.id + '/permanent', 'DELETE');
  const files = () => fs.readdirSync(path.join(dataDir, 'uploads')).filter(f => f.endsWith('.wav'));
  assert.equal(files().length, 0);
  const keep = await send(alice, note);
  assert.equal(keep.status, 201);
  return '/api/messages/' + (await keep.json()).message.id + '/voice';
}

async function checkUnread(admin) {
  console.log('Checking unread counts per person, across devices and after access changes…');
  const alice = await login('alice'), bob = await login('bob');
  const room = async (who, slug = 'general') => (await who.request('/api/me')).body.rooms.find((entry) => entry.slug === slug);
  const newest = async () => (await alice.request('/api/rooms/general/messages')).body.messages.at(-1).id;
  const aliceLive = await socketSession(alice), aliceOther = await socketSession(alice), bobLive = await socketSession(bob);
  const say = async (text) => {
    await sendSocket(bobLive, 'message', { room: 'general', text });
    await expectSocketEvent(aliceLive, 'message', (message) => message.text === text);
    return newest();
  };
  await sendSocket(aliceLive, 'read', { room: 'general', id: 10 ** 9 }); // Clamped to the latest real message.
  await pause(200);
  assert.equal((await room(alice)).unread, 0);
  const first = await say('one'), second = await say('two');
  assert.deepEqual([(await room(alice)).unread, (await room(alice)).firstUnread], [2, first]);
  assert.equal((await room(await login('alice'))).unread, 2, 'another device sees the same count');
  const bobBefore = (await room(bob)).unread;
  await say('three');
  assert.equal((await room(bob)).unread, bobBefore, 'own messages never count');
  await bob.request(`/api/messages/${second}`, 'DELETE');
  assert.equal((await room(alice)).unread, 2, 'deleted messages do not count');
  await sendSocket(aliceLive, 'read', { room: 'general', id: first });
  await expectSocketEvent(aliceOther, 'room-read', (event) => event.room === 'general' && event.unread === 1);
  await sendSocket(aliceLive, 'read', { room: 'general', id: 1 });
  for (const payload of [null, {}, { room: 'general', id: '5' }, { room: 'general', id: -1 }, { room: 'missing', id: 5 }]) await sendSocket(aliceLive, 'read', payload);
  await pause(200);
  assert.equal((await room(alice)).unread, 1, 'reading never goes backwards');

  const reads = () => {
    const database = openEncrypted(dbPath, keyFile, { readonly: true });
    try { return database.prepare("SELECT last_read_id FROM room_reads rr JOIN rooms r ON r.id = rr.room_id WHERE r.slug = 'secret' AND rr.user_id = 3").pluck().get(); }
    finally { database.close(); }
  };
  const marker = reads();
  const adminLive = await socketSession(admin);
  await sendSocket(adminLive, 'message', { room: 'secret', text: 'Before access' });
  await expectSocketEvent(adminLive, 'message', (message) => message.text === 'Before access');
  await sendSocket(bobLive, 'read', { room: 'secret', id: 10 ** 9 });
  await pause(200);
  assert.equal(reads(), marker, 'reading requires channel access');
  await admin.request('/api/admin/users/3/rooms/secret', 'PUT', {});
  assert.equal((await room(bob, 'secret')).unread, 0, 'messages from before access was granted are not new');
  await admin.request('/api/admin/users/3/rooms/secret', 'DELETE');

  const newcomer = client(); await newcomer.request('/api/register', 'POST', { username: 'newcomer', password });
  assert.equal((await room(newcomer)).unread, 0, 'older history is not new for a newcomer');
  await say('four');
  assert.equal((await room(newcomer)).unread, 1);
}

async function checkCustomEmoji(admin, alice, bob) {
  console.log('Checking custom emoji permissions, validation, reactions and removal…');
  const png = fs.readFileSync(path.join(root, 'public', 'icon-192.png'));
  const form = (name, bytes = png) => { const data = new FormData(); data.set('name', name); data.set('image', new Blob([bytes]), 'x.png'); return data; };
  const stored = () => fs.readdirSync(path.join(dataDir, 'uploads')).length;
  const filesBefore = stored();
  await alice.request('/api/admin/emojis', 'POST', form('party'), 403);
  for (const name of ['', 'x', '1party', 'Party', 'with space', '../party', 'a'.repeat(33)]) await admin.request('/api/admin/emojis', 'POST', form(name), 400);
  await admin.request('/api/admin/emojis', 'POST', form('markup', Buffer.from('<svg onload="alert(1)"></svg>')), 415);
  await admin.request('/api/admin/emojis', 'POST', form('large', Buffer.concat([png, Buffer.alloc(512 * 1024)])), 413);
  assert.equal(stored(), filesBefore, 'rejected images are not kept');
  const [emoji] = (await admin.request('/api/admin/emojis', 'POST', form('party'), 201)).body.emojis;
  assert.equal(emoji.name, 'party');
  await admin.request('/api/admin/emojis', 'POST', form('party'), 409);
  assert.deepEqual((await bob.request('/api/me')).body.emojis, [emoji], 'every member receives the list');
  const image = (cookie) => fetch(base + emoji.url, { headers: cookie ? { Cookie: cookie } : {}, redirect: 'manual' });
  assert.equal((await image(bob.cookie)).status, 200);
  assert.equal((await image()).status, 401, 'images need a session');

  const messages = async () => (await alice.request('/api/rooms/general/messages')).body.messages;
  const target = (await messages()).find((message) => !message.deleted);
  await alice.request(`/api/messages/${target.id}/reactions`, 'POST', { emoji: ':unknown:' }, 400);
  const { reactions } = (await alice.request(`/api/messages/${target.id}/reactions`, 'POST', { emoji: ':party:' })).body;
  assert.ok(reactions.some((reaction) => reaction.emoji === ':party:' && reaction.count === 1));
  assert.equal((await alice.request(`/api/messages/${target.id}/reactions?emoji=${encodeURIComponent(':party:')}`)).body.users[0].username, 'alice');

  await alice.request('/api/admin/emojis/party', 'DELETE', undefined, 403);
  assert.deepEqual((await admin.request('/api/admin/emojis/party', 'DELETE')).body.emojis, []);
  await admin.request('/api/admin/emojis/party', 'DELETE', undefined, 404);
  assert.deepEqual((await messages()).find((message) => message.id === target.id).reactions, target.reactions, 'removing an emoji removes its reactions');
  assert.equal((await image(alice.cookie)).status, 404);
  assert.equal(stored(), filesBefore);
}

async function main() {
  prepareLegacyFixture();
  for (const script of ['create-key', 'encrypt-db']) {
    execFileSync(process.execPath, ['scripts/' + script + '.js'], {
      cwd: root, windowsHide: true, env: { ...process.env, DB_KEY_FILE: keyFile, DATA_DIR: dataDir },
    });
  }
  await startServer();
  const admin = await login('admin'), alice = await login('alice'), bob = await login('bob'), outsider = await login('outsider');
  const anonymous = client();
  const adminLive = await socketSession(admin);

  const aliceLastActive = await checkMembers(admin, adminLive, alice, bob, outsider);
  const savedVoice = await checkVoice(admin, adminLive, alice, bob, outsider);
  console.log('Checking migration, emoji reactions, pins, and access boundaries…');
  const history = (await alice.request('/api/rooms/general/messages')).body.messages;
  const legacyHeart = history.find((message) => message.id === 3).reactions.find((reaction) => reaction.emoji === '❤️');
  assert.equal(legacyHeart.count, 1, 'existing hearts migrate to emoji reactions');
  assert.deepEqual(legacyHeart.userIds, [2]);
  await anonymous.request('/api/rooms/general/pins', 'GET', undefined, 401);
  await alice.request('/api/messages/1/pin', 'PUT', {}, 403);
  await admin.request('/api/messages/1/pin', 'PUT', {});
  await expectSocketEvent(adminLive, 'message-pinned', (event) => event.id === 1 && event.pinned === true);
  const pins = (await alice.request('/api/rooms/general/pins')).body.messages;
  assert.equal(pins.length, 1); assert.equal(pins[0].id, 1); assert.equal(pins[0].pinned, true);
  await outsider.request('/api/rooms/general/pins', 'GET', undefined, 404);
  await admin.request('/api/admin/users/4/status', 'PATCH', { disabled: true });
  assert.equal((await member(admin, 'outsider')).status, 'disabled');
  assert.ok(!(await bob.request('/api/members')).body.users.some((user) => user.id === 4));
  await admin.request('/api/admin/users/4/status', 'PATCH', { disabled: false });
  assert.equal((await member(bob, 'outsider')).status, 'offline');
  await alice.request('/api/messages/4/reactions', 'POST', { emoji: '😀' }, 404);
  for (const emoji of ['😀', '👩🏽‍💻', '❤️']) {
    const result = await alice.request('/api/messages/1/reactions', 'POST', { emoji });
    assert.ok(result.body.reactions.some((reaction) => reaction.emoji === emoji && reaction.userIds.includes(2)));
  }
  await bob.request('/api/messages/1/reactions', 'POST', { emoji: '😀' });
  const reactors = (await alice.request(`/api/messages/1/reactions?emoji=${encodeURIComponent('😀')}`)).body.users;
  assert.deepEqual(reactors.map((user) => user.id).sort(), [2, 3]);
  const toggled = await alice.request('/api/messages/1/reactions', 'POST', { emoji: '😀' });
  assert.equal(toggled.body.active, false);
  assert.equal(toggled.body.reactions.find((reaction) => reaction.emoji === '😀').count, 1);
  await alice.request('/api/messages/1/reactions', 'POST', { emoji: '<script>bad</script>' }, 400);

  console.log('Checking permanent deletion and display name identity…');
  const deniedDelete = await alice.request('/api/messages/1/permanent', 'DELETE', undefined, null);
  assert.ok([403, 404].includes(deniedDelete.status));
  await admin.request('/api/messages/1/permanent', 'DELETE');
  const afterDelete = (await bob.request('/api/rooms/general/messages')).body.messages;
  assert.ok(!afterDelete.some((message) => message.id === 1));
  assert.equal(afterDelete.find((message) => message.id === 2).replyTo, null);
  assert.equal((await alice.request('/api/rooms/general/pins')).body.messages.length, 0);
  assert.equal(fs.existsSync(path.join(dataDir, 'uploads', imageName)), false);
  const checkDb = openEncrypted(dbPath, keyFile, { readonly: true });
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS count FROM message_reactions WHERE message_id=1').get().count, 0);
  assert.equal(checkDb.prepare('SELECT COUNT(*) AS count FROM messages WHERE id=1').get().count, 0);
  assert.deepEqual(checkDb.pragma('foreign_key_check'), []);
  checkDb.close();
  await alice.request('/api/messages/3', 'DELETE');
  assert.equal((await bob.request('/api/rooms/general/messages')).body.messages.find((message) => message.id === 3).deleted, true);
  const profile = new FormData(); profile.set('bio', 'Changed profile'); profile.set('displayName', 'Alice Updated ✨');
  await alice.request('/api/profile', 'POST', profile);
  const renamedMe = (await alice.request('/api/me')).body.user;
  assert.equal(renamedMe.username, 'alice'); assert.equal(renamedMe.displayName, 'Alice Updated ✨');
  await login('alice');
  const adminProfile = new FormData(); adminProfile.set('bio', ''); adminProfile.set('displayName', 'Admin Display Name');
  await admin.request('/api/profile', 'POST', adminProfile);
  assert.equal((await admin.request('/api/me')).body.isAdmin, true, 'admin privilege follows login username');

  console.log('Checking all-channel edits, ordering, and GIF configuration…');
  await alice.request('/api/admin/rooms/order', 'PUT', { slugs: ['secret', 'legacy', 'general'] }, 403);
  await admin.request('/api/admin/rooms/order', 'PUT', { slugs: ['secret', 'legacy', 'general'] });
  await admin.request('/api/admin/rooms/order', 'PUT', { slugs: ['general', 'general'] }, 400);
  await admin.request('/api/admin/rooms/general', 'PATCH', { slug: 'general', name: 'General Updated', icon: '🌍', description: 'Edited existing default room' });
  await admin.request('/api/admin/rooms/legacy', 'PATCH', { slug: 'renamed', name: 'Renamed existing room', icon: '🔨', description: 'Persist this' });
  assert.deepEqual((await admin.request('/api/admin/overview')).body.rooms.map((room) => room.slug), ['secret', 'renamed', 'general']);
  await alice.request('/api/rooms/renamed/messages');
  await alice.request('/api/rooms/legacy/messages', 'GET', undefined, 404);
  const gifs = await alice.request('/api/gifs/config');
  assert.equal(gifs.body.enabled, false, 'unconfigured GIF service reports disabled');
  const unavailableGif = await alice.request('/api/rooms/general/gif', 'POST', { id: 'knownSafeExample' }, 503);
  assert.match(unavailableGif.body.error, /GIPHY|configur|key/i);
  const invalidGif = await alice.request('/api/rooms/general/gif', 'POST', { id: 'https://127.0.0.1/private' }, null);
  assert.ok([400, 503].includes(invalidGif.status), 'arbitrary URLs cannot be sent as GIF IDs');

  console.log('Checking existing administrator sockets join newly created and restored channels…');
  await admin.request('/api/admin/rooms', 'POST', { slug: 'socket-room', name: 'Socket delivery regression' }, 201);
  await expectSocketEvent(adminLive, 'rooms-changed');
  await sendSocket(adminLive, 'message', { room: 'socket-room', text: 'Live message in newly created channel' });
  await expectSocketEvent(adminLive, 'message', (message) => message.room === 'socket-room' && message.text === 'Live message in newly created channel');
  await admin.request('/api/admin/rooms/socket-room', 'DELETE');
  await expectSocketEvent(adminLive, 'rooms-changed');
  await admin.request('/api/admin/rooms/socket-room/restore', 'POST', {});
  await expectSocketEvent(adminLive, 'rooms-changed');
  await sendSocket(adminLive, 'message', { room: 'socket-room', text: 'Live message in restored channel' });
  await expectSocketEvent(adminLive, 'message', (message) => message.room === 'socket-room' && message.text === 'Live message in restored channel');
  await admin.request('/api/admin/rooms/socket-room/permanent', 'DELETE');

  await checkUnread(admin);
  await checkCustomEmoji(admin, alice, await login('bob'));

  console.log('Checking maintenance blocks live and new non-admin sessions…');
  const connected = await socketSession(alice);
  assert.ok(connected.packet.split('\x1e').some((packet) => packet.startsWith('40{')), `socket should authenticate: ${connected.packet}`);
  await alice.request('/api/admin/maintenance', 'PUT', { enabled: true }, 403);
  await admin.request('/api/admin/maintenance', 'PUT', { enabled: true });
  await alice.request(savedVoice, 'GET', undefined, 503);
  const maintenance = (await anonymous.request('/api/maintenance')).body;
  assert.equal(maintenance.enabled, true); assert.ok(maintenance.by);
  const maintenanceMe = (await alice.request('/api/me')).body;
  assert.deepEqual(maintenanceMe.rooms, []); assert.equal(maintenanceMe.maintenance.enabled, true);
  for (const url of ['/api/members', '/api/rooms/general/messages', '/api/rooms/general/pins', '/api/rooms/general/users', '/api/messages/2/reactions?emoji=%F0%9F%98%80', '/api/notifications']) {
    await alice.request(url, 'GET', undefined, 503);
  }
  const uppercaseRoute = await alice.request('/API/rooms/general/messages', 'GET', undefined, null);
  assert.ok([404, 503].includes(uppercaseRoute.status), 'case aliases cannot bypass maintenance route checks');
  await alice.request('/api/messages/2/reactions', 'POST', { emoji: '😀' }, 503);
  await admin.request('/api/rooms/general/messages');
  const disconnectedResponse = await fetch(connected.endpoint, { headers: { Cookie: alice.cookie }, signal: AbortSignal.timeout(5000) });
  const disconnectedPackets = await disconnectedResponse.text();
  assert.ok(disconnectedResponse.status === 400 || disconnectedPackets.includes('41') || disconnectedPackets.includes('maintenance-changed'), 'maintenance notifies or disconnects an existing user socket');
  const refusedSocket = await socketSession(bob);
  assert.ok(refusedSocket.packet.includes('44') && refusedSocket.packet.includes('maintenance'), `maintenance refuses new non-admin socket: ${refusedSocket.packet}`);
  const anotherLogin = await login('bob');
  assert.deepEqual((await anotherLogin.request('/api/me')).body.rooms, []);
  const newDuringMaintenance = client();
  await newDuringMaintenance.request('/api/register', 'POST', { username: 'duringmaint', password });
  assert.deepEqual((await newDuringMaintenance.request('/api/me')).body.rooms, []);

  console.log('Checking persistence across restart and deletion of every room…');
  await stopServer(); await startServer();
  assert.equal((await anonymous.request('/api/maintenance')).body.enabled, true);
  await alice.request('/api/rooms/general/messages', 'GET', undefined, 503);
  assert.equal((await member(admin, 'alice')).lastActive, aliceLastActive, 'last activity survives a restart');
  const persistedRooms = (await admin.request('/api/admin/overview')).body.rooms;
  assert.deepEqual(persistedRooms.map((room) => room.slug), ['secret', 'renamed', 'general']);
  assert.equal(persistedRooms.find((room) => room.slug === 'general').name, 'General Updated');
  await admin.request('/api/admin/maintenance', 'PUT', { enabled: false });
  await alice.request('/api/rooms/general/messages');
  assert.equal((await fetch(base + savedVoice, { headers: { Cookie: alice.cookie } })).status, 200);
  await admin.request('/api/admin/rooms/renamed/permanent', 'DELETE');
  await admin.request('/api/admin/rooms/general/permanent', 'DELETE');
  assert.ok(!fs.readdirSync(path.join(dataDir, 'uploads')).some(name => name.endsWith('.wav')));
  const fallbackUser = client(); await fallbackUser.request('/api/register', 'POST', { username: 'fallbackuser', password });
  assert.deepEqual((await fallbackUser.request('/api/me')).body.rooms.map((room) => room.slug), ['secret']);
  await admin.request('/api/admin/rooms/secret/permanent', 'DELETE');
  assert.deepEqual((await admin.request('/api/me')).body.rooms, []);
  const noRoomsUser = client(); await noRoomsUser.request('/api/register', 'POST', { username: 'noroomsuser', password });
  assert.deepEqual((await noRoomsUser.request('/api/me')).body.rooms, []);
  await stopServer(); await startServer();
  assert.deepEqual((await admin.request('/api/admin/overview')).body.rooms, [], 'file-defined deleted rooms must not resurrect on restart');
  const finalDb = openEncrypted(dbPath, keyFile, { readonly: true });
  assert.deepEqual(finalDb.pragma('foreign_key_check'), []); finalDb.close();
  console.log('PASS: isolated legacy migration, channels, pins, reactions, permanent removal, display names, GIF setup, and maintenance checks.');
}

main().catch((error) => { console.error(error); if (logs) console.error(logs); process.exitCode = 1; }).finally(async () => {
  await stopServer();
  const resolvedTemporaryRoot = path.resolve(temporaryRoot);
  assert.equal(path.dirname(resolvedTemporaryRoot), path.resolve(os.tmpdir()), 'cleanup stays directly within the system temporary directory');
  assert.ok(path.basename(resolvedTemporaryRoot).startsWith('multiuse-webchat-verify-'), 'cleanup only removes this verification fixture');
  fs.rmSync(temporaryRoot, { recursive: true, force: true });
});
