'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');

const config = require('./src/config');
if (process.env.BOOTSTRAP_PASSWORD) require('./src/encrypted-db').initialize(config);
const db = require('./src/db');
const auth = require('./src/auth');
const { normalizeEmoji } = require('./src/emoji-catalog');
const gifs = require('./src/gifs');
const voiceFormat = require('./public/voice-format');

const { adminNames, initialAdmin, isAdmin } = require('./src/admins');
const retiredPassword = 'ChangeMe-Now!';
function validPassword(value) {
  return typeof value === 'string' && [...value].length >= config.minPasswordLength &&
    Buffer.byteLength(value) <= 72 && !/[\r\n]/.test(value) && value !== retiredPassword;
}

// A fresh server stays closed until the operator explicitly initializes it.
// Keep the private bootstrap override for existing unattended deployments.
db.initializeAdmin(initialAdmin, () => {
  const password = process.env.BOOTSTRAP_PASSWORD;
  if (!password) throw new Error('No administrator yet. Run scripts/setup.js first. See README.md.');
  if (!validPassword(password)) throw new Error('Use a private BOOTSTRAP_PASSWORD of at least 15 characters and at most 72 bytes.');
  return bcrypt.hashSync(password, 10);
});
delete process.env.BOOTSTRAP_PASSWORD;

function requestOrigin(req) {
  const scheme = req.socket.encrypted || (config.trustProxy && req.headers['x-forwarded-proto'] === 'https') ? 'https' : 'http';
  const host = String(req.headers.host || '').toLowerCase();
  if (!/^(?:[a-z0-9._-]+|\[[a-f0-9:]+\])(?::[0-9]{1,5})?$/.test(host)) return '';
  try { return new URL(`${scheme}://${host}`).origin; } catch { return ''; }
}

function sameOrigin(req) {
  const expected = requestOrigin(req);
  if (!expected || (config.publicOrigin && expected !== config.publicOrigin)) return false;
  return req.headers['sec-fetch-site'] !== 'cross-site' &&
    (req.headers.origin === undefined || req.headers.origin === expected);
}

const publicDir = path.join(config.root, 'public');
const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  maxHttpBufferSize: 1e5,
  allowRequest: (req, callback) => callback(null, sameOrigin(req)),
});
const members = require('./src/members')(io, db, isAdmin);
const push = require('./src/push')(db, isAdmin);

function publishMessage(message) {
  io.to(`room:${message.room}`).emit('message', message);
  // The message is already saved. A push problem must not report it as failed.
  try { push.notify(message); } catch (e) { console.error('push:', e); }
}

app.disable('x-powered-by');
app.set('case sensitive routing', true);
app.set('trust proxy', config.trustProxy);

/* Security headers */
app.use((req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/uploads/') || req.path.startsWith('/profile-uploads/')) {
    res.setHeader('Cache-Control', 'private, no-store');
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
  const ws = requestOrigin(req).replace(/^http/, 'ws');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    `default-src 'self'; media-src 'self' blob:; img-src 'self' data: blob: https://*.giphy.com https://*.giphyusercontent.com; connect-src 'self' ${ws} https://api.giphy.com; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  );
  next();
});
app.get('/healthz', (req, res) => res.type('text').send('ok'));

// The local container health probe above never needs a public Host header.
app.use((req, res, next) => {
  if (config.publicOrigin && requestOrigin(req) !== config.publicOrigin) {
    return res.status(403).json({ error: 'Use the configured HTTPS address.' });
  }
  if (req.path.startsWith('/api/') && !['GET', 'HEAD'].includes(req.method) && !sameOrigin(req)) {
    return res.status(403).json({ error: 'Origin not allowed' });
  }
  next();
});
app.use(express.json({ limit: '10kb' }));
app.use(auth.attach);
app.use((req, res, next) => {
  const maintenance = db.getMaintenance();
  if (!maintenance.enabled || isAdmin(req.user)) return next();
  const requestPath = req.path.toLowerCase();
  const allowed = ['/api/config', '/api/maintenance', '/api/login', '/api/register', '/api/me', '/api/password/change', '/api/logout'];
  if ((requestPath.startsWith('/api/') && !allowed.includes(requestPath)) || requestPath.startsWith('/uploads/') || requestPath.startsWith('/profile-uploads/')) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ error: `Maintenance enabled by ${maintenance.by}`, maintenance });
  }
  next();
});
// Restrict accounts that still have a temporary password.
app.use((req, res, next) => {
  if (!req.user?.mustChangePassword) return next();
  if (req.path.startsWith('/uploads/') || req.path.startsWith('/profile-uploads/')) return res.status(403).end();
  if (!req.path.startsWith('/api/')) return next();
  if (['/api/me', '/api/password/change', '/api/logout'].includes(req.path)) return next();
  return res.status(403).json({ error: 'Change your password to continue' });
});
const requireAdmin = (req, res, next) => {
  if (!req.user || !isAdmin(req.user)) return res.status(403).json({ error: 'Administrator access required' });
  next();
};
const requireRoomAccess = (req, res, next) => {
  const room = db.getRoom(req.params.slug);
  if (!room || (!isAdmin(req.user) && !db.hasRoomAccess(req.user.id, room.slug))) return res.status(404).json({ error: 'Channel not found' });
  req.room = room;
  next();
};

// Recheck permissions after asynchronous work. Revoked sessions cannot commit
// an upload or a password change just because the request started earlier.
function assertLiveRequest(req, allowTemporary = false, roomId = null) {
  const session = req.tokenHash && db.getSession(req.tokenHash);
  if (!session) throw Object.assign(new Error('Your session expired. Sign in again.'), { status: 401 });
  if (!allowTemporary && session.must_change_password) throw Object.assign(new Error('Change your password to continue'), { status: 403 });
  const maintenance = db.getMaintenance();
  if (maintenance.enabled && !isAdmin(req.user) && !allowTemporary) throw Object.assign(new Error(`Maintenance enabled by ${maintenance.by}`), { status: 503, maintenance });
  if (roomId !== null) {
    const room = db.getRooms().find((entry) => entry.id === roomId);
    if (!room || (!isAdmin(req.user) && !db.hasRoomAccess(req.user.id, room.slug))) throw Object.assign(new Error('You no longer have access to this channel'), { status: 404 });
    return room;
  }
  return session;
}

/* Pages */
app.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.mustChangePassword) return res.redirect('/change-password');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'app.html'));
});
app.get('/login', (req, res) => {
  if (req.user) return res.redirect(req.user.mustChangePassword ? '/change-password' : '/');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'login.html'));
});
app.get('/change-password', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'password-change.html'));
});
app.get('/app.html', (req, res) => {
  if (!req.user) return res.redirect('/login');
  if (req.user.mustChangePassword) return res.redirect('/change-password');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(publicDir, 'app.html'));
});
// iPhone and iPad only allow push for apps added to the Home Screen.
app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').send(JSON.stringify({
    name: config.appName, short_name: config.appName, id: '/', start_url: '/', scope: '/', display: 'standalone',
    background_color: '#12203a', theme_color: '#12203a',
    icons: [{ src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/logo.svg', sizes: 'any', type: 'image/svg+xml' }],
  }));
});
app.use(express.static(publicDir, { index: false }));

/* Accounts */
const USERNAME_RE = /^[A-Za-z0-9_.-]{3,20}$/;
// Use a dummy hash for unknown accounts.
const DUMMY_HASH = bcrypt.hashSync('placeholder-hash', 10);

app.get('/api/config', (req, res) => {
  res.json({
    appName: config.appName,
    allowRegister: config.allowRegister,
    needsInvite: config.allowRegister && !!config.inviteCode,
    minPasswordLength: config.minPasswordLength,
  });
});
app.get('/api/maintenance', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(db.getMaintenance());
});

app.post('/api/register', async (req, res) => {
  try {
    if (!config.allowRegister) return res.status(403).json({ error: 'Registration is disabled' });
    const ip = auth.clientIp(req);
    if (auth.limits.registerIp.blocked(ip)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });

    const { username, password, invite } = req.body || {};
    if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
      return res.status(400).json({ error: 'Use 3–20 letters, digits, underscores, dots or hyphens for your username' });
    }
    if (!validPassword(password)) {
      return res.status(400).json({ error: `Passwords require at least ${config.minPasswordLength} characters and at most 72 bytes` });
    }
    if (config.inviteCode && invite !== config.inviteCode) {
      auth.limits.registerIp.hit(ip);
      return res.status(403).json({ error: 'Incorrect invite code' });
    }
    if (isAdmin({ username }) || db.getUserByName(username)) return res.status(409).json({ error: 'That username is unavailable' });

    const hash = await bcrypt.hash(password, 10);
    let user;
    try {
      user = db.createUser(username, hash);
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'That username is unavailable' });
      throw e;
    }
    auth.limits.registerIp.hit(ip);
    members.changed();
    auth.startSession(req, res, user.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('register:', e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body || {};
    if (typeof username !== 'string' || typeof password !== 'string' || Buffer.byteLength(password) > 72) {
      return res.status(400).json({ error: 'Enter your username and password' });
    }
    const ip = auth.clientIp(req);
    const uKey = auth.userKey(username);
    if (auth.limits.loginIp.blocked(ip) || auth.limits.loginUser.blocked(uKey)) {
      return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    }
    if (password === retiredPassword) {
      return res.status(403).json({ error: 'This starter password has been retired. Ask the server operator to reset it.' });
    }
    const user = db.getUserByName(username.trim());
    const ok = await bcrypt.compare(password, user ? user.pass_hash : DUMMY_HASH);
    const currentUser = user && db.getUserByName(username.trim());
    if (!user || !ok || !currentUser || currentUser.disabled_at || currentUser.pass_hash !== user.pass_hash) {
      auth.limits.loginIp.hit(ip);
      auth.limits.loginUser.hit(uKey);
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    auth.limits.loginUser.clear(uKey); // Keep the shared IP limit after a successful login.
    auth.startSession(req, res, user.id);
    res.json({ ok: true });
  } catch (e) {
    console.error('login:', e);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/logout', (req, res) => {
  if (req.tokenHash) io.in(`session:${req.tokenHash}`).disconnectSockets(true);
  auth.endSession(req, res);
  res.json({ ok: true });
});

app.get('/api/members', auth.requireUser, (req, res) => {
  res.json({ users: members.list(req.user), now: Date.now() });
});

app.get('/api/me', auth.requireUser, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const maintenance = db.getMaintenance();
  if (req.user.mustChangePassword) return res.json({ appName: config.appName, minPasswordLength: config.minPasswordLength, user: req.user, rooms: [], gifs: { enabled: false } });
  const admin = isAdmin(req.user);
  const unread = db.getUnread(req.user.id);
  const rooms = (maintenance.enabled && !admin ? [] : admin ? db.getRooms() : db.getRoomsForUser(req.user.id))
    .map((room) => ({ ...room, ...unread.get(room.slug) }));
  res.json({ appName: config.appName, minPasswordLength: config.minPasswordLength, user: { ...db.getProfile(req.user.id), mustChangePassword: req.user.mustChangePassword }, rooms, maintenance, emojis: !maintenance.enabled || admin ? db.listCustomEmojis() : [], gifs: !maintenance.enabled || admin ? gifs.getClientConfig() : { enabled: false }, maxUploadMb: config.maxUploadMb, maxProfileImageMb: config.maxProfileImageMb, isAdmin: admin });
});
app.get('/api/gifs/config', auth.requireUser, (req, res) => {
  res.setHeader('Cache-Control', 'no-store'); res.json(gifs.getClientConfig());
});

app.post('/api/password/change', auth.requireUser, async (req, res) => {
  if (auth.limits.passwordChange.blocked(req.user.id)) return res.status(429).json({ error: 'Too many changes. Try again later.' });
  auth.limits.passwordChange.hit(req.user.id);
  const { currentPassword, newPassword } = req.body || {};
  if (typeof currentPassword !== 'string' || Buffer.byteLength(currentPassword) > 72 || !validPassword(newPassword)) {
    return res.status(400).json({ error: `The new password must be at least ${config.minPasswordLength} characters and at most 72 bytes` });
  }
  try {
    const hash = db.getPasswordHash(req.user.id);
    if (!hash || !(await bcrypt.compare(currentPassword, hash))) return res.status(400).json({ error: 'Incorrect current password' });
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'Choose a different, private password.' });
    }
    const newHash = await bcrypt.hash(newPassword, 10);
    assertLiveRequest(req, true);
    if (db.getPasswordHash(req.user.id) !== hash) return res.status(409).json({ error: 'Your password changed. Sign in again to retry.' });
    if (!db.setPassword(req.user.id, newHash, false)) return res.status(404).json({ error: 'User not found' });
    db.revokeUserSessions(req.user.id);
    io.in(`user:${req.user.id}`).disconnectSockets(true);
    auth.startSession(req, res, req.user.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  } catch (e) {
    if (!e.status) console.error('password change:', e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not change your password' });
  }
});

app.get('/api/notifications', auth.requireUser, (req, res) => {
  const rooms = isAdmin(req.user) ? db.getRooms() : db.getRoomsForUser(req.user.id);
  const allowed = new Set(rooms.map((room) => room.slug));
  const preferences = db.getNotificationPreferences(req.user.id);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rooms, preferences: { ...preferences, rooms: preferences.rooms.filter((slug) => allowed.has(slug)) }, pushKey: push.publicKey });
});

app.put('/api/notifications', auth.requireUser, (req, res) => {
  const { rooms: selected, mentions } = req.body || {};
  if (!Array.isArray(selected) || selected.length > 200 || selected.some((slug) => typeof slug !== 'string') || typeof mentions !== 'boolean') {
    return res.status(400).json({ error: 'Invalid notification preferences' });
  }
  const allowed = new Set((isAdmin(req.user) ? db.getRooms() : db.getRoomsForUser(req.user.id)).map((room) => room.slug));
  if (selected.some((slug) => !allowed.has(slug))) return res.status(403).json({ error: 'You do not have access to one of those channels' });
  db.setNotificationPreferences(req.user.id, [...new Set(selected)], mentions);
  res.json({ ok: true });
});

// Each signed-in browser opts in separately.
app.post('/api/push/subscription', auth.requireUser, (req, res) => {
  if (!push.publicKey) return res.status(503).json({ error: 'Set PUSH_CONTACT or PUBLIC_ORIGIN on the server to enable push notifications' });
  const subscription = push.parseSubscription(req.body);
  if (!subscription) return res.status(400).json({ error: 'This browser’s push service is not supported' });
  db.savePushSubscription(req.tokenHash, subscription);
  res.json({ ok: true });
});
app.delete('/api/push/subscription', auth.requireUser, (req, res) => {
  db.deletePushSubscription(req.tokenHash);
  res.json({ ok: true });
});

app.get('/api/users/:id/profile', auth.requireUser, (req, res) => {
  const id = Number(req.params.id);
  const profile = Number.isSafeInteger(id) && id > 0 ? db.getProfile(id) : null;
  if (!profile || !db.canViewProfile(req.user.id, id, isAdmin(req.user))) return res.status(404).json({ error: 'Profile not found' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ profile });
});

/* Messages */
app.get('/api/rooms/:slug/users', auth.requireUser, requireRoomAccess, (req, res) => {
  const users = new Map(db.listRoomUsers(req.room.id).map((user) => [user.id, user]));
  for (const name of adminNames) {
    const user = db.getUserByName(name);
    if (user && !user.disabled_at) users.set(user.id, { id: user.id, username: user.username, displayName: user.display_name || user.username, color: user.color });
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.json({ users: [...users.values()].sort((a, b) => a.username.localeCompare(b.username)) });
});

app.get('/api/rooms/:slug/messages', auth.requireUser, requireRoomAccess, (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
  const before = parseInt(req.query.before, 10) || null;
  const rows = db.listMessages(req.room, req.user.id, before, limit + 1);
  const hasMore = rows.length > limit;
  if (hasMore) rows.pop();
  rows.reverse();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ messages: rows, hasMore });
});
app.get('/api/rooms/:slug/pins', auth.requireUser, requireRoomAccess, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ messages: db.listPins(req.room, req.user.id) });
});

function cleanText(v) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, 2000);
}

/* Images */
function detectImage(b) {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  const head = b.slice(0, 6).toString('latin1');
  if (head === 'GIF87a' || head === 'GIF89a') return 'gif';
  if (b.slice(0, 4).toString('latin1') === 'RIFF' && b.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

function cleanBio(v) {
  if (typeof v !== 'string') return null;
  const bio = v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();
  return [...bio].length <= 280 ? bio : null;
}

function broadcastProfile(userId) {
  const profile = db.getProfile(userId);
  const user = db.getUserById(userId);
  if (!profile || !user) return;
  const rooms = isAdmin(user) ? db.getRooms() : db.getRoomsForUser(userId);
  if (rooms.length) io.to(rooms.map((room) => `room:${room.slug}`)).emit('profile-updated', { profile });
}

// These uploads are buffered in memory. Bound the total across all accounts.
let activeUploads = 0;
function limitUploads(req, res, next) {
  if (activeUploads >= 4) return res.status(503).json({ error: 'Uploads are busy. Try again shortly.' });
  activeUploads++;
  res.once('close', () => { activeUploads--; });
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 1, fields: 4, fieldSize: 10000 },
}).single('image');

const profileUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxProfileImageMb * 1024 * 1024, files: 1, fields: 3, fieldSize: 2000 },
}).single('image');

app.post('/api/profile', auth.requireUser, limitUploads, (req, res) => {
  if (auth.limits.profileEdit.blocked(req.user.id)) return res.status(429).json({ error: 'Too many profile changes. Try again later.' });
  auth.limits.profileEdit.hit(req.user.id);
  profileUpload(req, res, async (err) => {
    let newName = null;
    let committed = false;
    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `The photo exceeds the ${config.maxProfileImageMb} MB limit` });
        return res.status(400).json({ error: 'Could not read the profile' });
      }
      const bio = cleanBio(req.body && req.body.bio);
      if (bio === null) return res.status(400).json({ error: 'Your bio can contain up to 280 characters' });
      const displayName = req.body?.displayName === undefined ? req.user.displayName : typeof req.body.displayName === 'string' ? req.body.displayName.trim() : '';
      if (!displayName || [...displayName].length > 40 || /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/u.test(displayName)) {
        return res.status(400).json({ error: 'Use 1–40 characters without hidden controls for your display name' });
      }
      let avatar = db.getRawProfile(req.user.id).avatar;
      if (req.file) {
        const ext = detectImage(req.file.buffer);
        if (!ext) return res.status(415).json({ error: 'Unsupported format. Choose JPG, PNG, GIF or WebP' });
        newName = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
        await fs.promises.writeFile(path.join(db.uploadsDir, newName), req.file.buffer);
        avatar = newName;
      } else if (req.body && req.body.removeAvatar === 'true') {
        avatar = null;
      }
      assertLiveRequest(req);
      const previous = db.getRawProfile(req.user.id).avatar;
      db.updateProfile(req.user.id, bio, avatar, displayName);
      committed = true;
      if (previous && previous !== avatar) {
        try { await fs.promises.unlink(path.join(db.uploadsDir, previous)); }
        catch (e) { if (e.code !== 'ENOENT') console.error('profile image cleanup:', e); }
      }
      const profile = db.getProfile(req.user.id);
      for (const socket of await io.in(`user:${req.user.id}`).fetchSockets()) socket.data.user.displayName = displayName;
      broadcastProfile(req.user.id);
      members.changed();
      res.json({ profile });
    } catch (e) {
      if (newName && !committed) { try { await fs.promises.unlink(path.join(db.uploadsDir, newName)); } catch { /* Best-effort cleanup */ } }
      if (!e.status) console.error('profile:', e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save your profile', ...(e.maintenance ? { maintenance: e.maintenance } : {}) });
    }
  });
});

app.post('/api/rooms/:slug/image', auth.requireUser, requireRoomAccess, limitUploads, (req, res) => {
  const room = req.room;
  if (auth.limits.imageUpload.blocked(req.user.id)) return res.status(429).json({ error: 'Image upload limit reached. Try again later.' });
  auth.limits.imageUpload.hit(req.user.id);

  upload(req, res, async (err) => {
    try {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `The image exceeds the ${config.maxUploadMb} MB limit` });
        }
        return res.status(400).json({ error: 'Could not read the image' });
      }
      if (!req.file) return res.status(400).json({ error: 'Image required' });
      const ext = detectImage(req.file.buffer);
      if (!ext) return res.status(415).json({ error: 'Unsupported format. Choose JPG, PNG, GIF or WebP' });

      let replyTo = null;
      if (req.body && req.body.replyTo) {
        replyTo = Number(req.body.replyTo);
        if (!Number.isSafeInteger(replyTo) || replyTo < 1 || !db.canReplyTo(replyTo, room.id)) {
          return res.status(400).json({ error: 'You cannot reply to that message' });
        }
      }

      const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
      await fs.promises.writeFile(path.join(db.uploadsDir, name), req.file.buffer);
      let msg;
      try {
        const currentRoom = assertLiveRequest(req, false, room.id);
        if (replyTo && !db.canReplyTo(replyTo, currentRoom.id)) throw Object.assign(new Error('The message you replied to no longer exists'), { status: 400 });
        msg = db.insertMessage(currentRoom, req.user, cleanText(req.body && req.body.text), name, replyTo);
      }
      catch (e) { try { await fs.promises.unlink(path.join(db.uploadsDir, name)); } catch { /* Best-effort cleanup */ } throw e; }
      publishMessage(msg);
      res.json({ ok: true });
    } catch (e) {
      if (!e.status) console.error('upload:', e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Server error', ...(e.maintenance ? { maintenance: e.maintenance } : {}) });
    }
  });
});

async function removeAttachment(name) {
  if (!name || !/^[a-f0-9]{32}\.(jpg|png|gif|webp|wav)$/.test(name)) return;
  try { await fs.promises.unlink(path.join(db.uploadsDir, name)); }
  catch (e) { if (e.code !== 'ENOENT') console.error('attachment cleanup:', e.code); }
}

const readVoice = express.raw({ type: 'audio/wav', limit: 44 + 2 * voiceFormat.maxSamples, inflate: false });
app.post('/api/rooms/:slug/voice', auth.requireUser, requireRoomAccess, limitUploads, (req, res) => {
  if (!req.is('audio/wav')) return res.status(415).json({ error: 'Expected a WAV voice note.' });
  if (auth.limits.voiceUpload.blocked(req.user.id)) {
    return res.status(429).json({ error: 'Please wait before sending another voice note.' });
  }
  const replyTo = req.query.replyTo === undefined ? null : Number(req.query.replyTo);
  if (replyTo !== null && (!Number.isSafeInteger(replyTo) || replyTo < 1 || !db.canReplyTo(replyTo, req.room.id))) {
    return res.status(400).json({ error: 'You cannot reply to this message.' });
  }
  auth.limits.voiceUpload.hit(req.user.id);
  readVoice(req, res, async err => {
    let pending;
    try {
      if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Voice notes cannot exceed two minutes.' });
      if (err || !Buffer.isBuffer(req.body)) return res.status(400).json({ error: 'Could not read the audio.' });
      const voice = voiceFormat.describe(req.body);
      if (!voice) return res.status(415).json({ error: 'Invalid voice note format or duration.' });
      const name = crypto.randomBytes(16).toString('hex') + '.wav';
      const handle = await fs.promises.open(path.join(db.uploadsDir, name), 'wx', 0o600);
      pending = name;
      try { await handle.writeFile(req.body); } finally { await handle.close(); }
      const room = assertLiveRequest(req, false, req.room.id);
      if (replyTo && !db.canReplyTo(replyTo, room.id)) return res.status(400).json({ error: 'The message you replied to is no longer available.' });
      const message = db.insertVoice(room, req.user, name, replyTo, voice);
      pending = null;
      publishMessage(message);
      res.status(201).json({ message });
    } catch (e) {
      if (!e.status) console.error('voice:', e.code);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save your voice note.' });
    } finally {
      if (pending) await removeAttachment(pending);
    }
  });
});

app.get('/api/messages/:id/voice', auth.requireUser, (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const message = accessibleMessage(req);
  if (!message || !/^[a-f0-9]{32}\.wav$/.test(message.voice_file || '')) return res.status(404).end();
  res.type('audio/wav');
  res.sendFile(message.voice_file, { root: db.uploadsDir, cacheControl: false }, err => {
    if (err && !res.headersSent) res.status(err.status === 416 ? 416 : 404).end();
  });
});

app.post('/api/rooms/:slug/gif', auth.requireUser, requireRoomAccess, (req, res) => {
  if (!gifs.getClientConfig().enabled) return res.status(503).json({ error: 'Set GIPHY_API_KEY on the server to enable GIF search' });
  const { id, text, replyTo: requestedReply } = req.body || {};
  if (!gifs.isGifId(id)) return res.status(400).json({ error: 'Invalid GIF' });
  let replyTo = null;
  if (requestedReply !== undefined && requestedReply !== null) {
    replyTo = Number(requestedReply);
    if (!Number.isSafeInteger(replyTo) || replyTo < 1 || !db.canReplyTo(replyTo, req.room.id)) return res.status(400).json({ error: 'You cannot reply to that message' });
  }
  if (auth.limits.messageUser.blocked(req.user.id)) return res.status(429).json({ error: 'Please slow down and try again' });
  auth.limits.messageUser.hit(req.user.id);
  const message = db.insertMessage(req.room, req.user, cleanText(text), null, replyTo, id);
  publishMessage(message);
  res.json({ ok: true });
});

function accessibleMessage(req, allowDeleted = false) {
  const id = Number(req.params.id);
  const message = Number.isSafeInteger(id) && id > 0 ? db.getMessage(id) : null;
  if (!message || (!allowDeleted && message.deleted_at) || !db.getRoom(message.slug) ||
      (!isAdmin(req.user) && !db.hasRoomAccess(req.user.id, message.slug))) return null;
  return message;
}

/* Custom emoji */
const CUSTOM_EMOJI_RE = /^[a-z][a-z0-9_]{1,31}$/;
const MAX_CUSTOM_EMOJIS = 200;
const MAX_CUSTOM_EMOJI_KB = 512;
function normalizeReaction(value) {
  const custom = typeof value === 'string' && value.match(/^:([a-z][a-z0-9_]{1,31}):$/);
  if (custom) return db.hasCustomEmoji(custom[1]) ? value : null;
  return normalizeEmoji(value);
}

const customEmojiUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_CUSTOM_EMOJI_KB * 1024, files: 1, fields: 1, fieldSize: 200 },
}).single('image');

app.get('/api/emojis', auth.requireUser, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ emojis: db.listCustomEmojis() });
});
app.get('/uploads/emojis/:file', auth.requireUser, (req, res) => {
  if (!/^[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.params.file) || !db.customEmojiFileExists(req.params.file)) return res.status(404).end();
  res.setHeader('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(req.params.file, { root: db.uploadsDir }, (e) => {
    if (e && !res.headersSent) res.status(404).end();
  });
});
app.post('/api/admin/emojis', auth.requireUser, requireAdmin, limitUploads, (req, res) => {
  customEmojiUpload(req, res, async (err) => {
    let pending = null;
    try {
      if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `The image exceeds the ${MAX_CUSTOM_EMOJI_KB} KB limit` });
      if (err) return res.status(400).json({ error: 'Could not read the image' });
      const name = req.body?.name;
      if (typeof name !== 'string' || !CUSTOM_EMOJI_RE.test(name)) {
        return res.status(400).json({ error: 'Use 2–32 lowercase letters, digits or underscores for the name, starting with a letter' });
      }
      if (!req.file) return res.status(400).json({ error: 'Image required' });
      const ext = detectImage(req.file.buffer);
      if (!ext) return res.status(415).json({ error: 'Unsupported format. Choose JPG, PNG, GIF or WebP' });
      if (db.hasCustomEmoji(name)) return res.status(409).json({ error: 'That emoji name is already in use' });
      if (db.listCustomEmojis().length >= MAX_CUSTOM_EMOJIS) return res.status(400).json({ error: `You can add up to ${MAX_CUSTOM_EMOJIS} custom emoji` });
      const file = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
      pending = file;
      await fs.promises.writeFile(path.join(db.uploadsDir, file), req.file.buffer);
      assertLiveRequest(req);
      db.addCustomEmoji(name, file);
      pending = null;
      const emojis = db.listCustomEmojis();
      io.emit('emojis-changed', { emojis });
      res.status(201).json({ emojis });
    } catch (e) {
      if (String(e.code).startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'That emoji name is already in use' });
      if (!e.status) console.error('custom emoji:', e);
      res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not save the emoji' });
    } finally {
      if (pending) await removeAttachment(pending);
    }
  });
});
app.delete('/api/admin/emojis/:name', auth.requireUser, requireAdmin, async (req, res) => {
  const file = db.deleteCustomEmoji(req.params.name);
  if (!file) return res.status(404).json({ error: 'Emoji not found' });
  const emojis = db.listCustomEmojis();
  io.emit('emojis-changed', { emojis });
  await removeAttachment(file);
  res.json({ emojis });
});

app.post('/api/messages/:id/reactions', auth.requireUser, (req, res) => {
  const message = accessibleMessage(req);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  const emoji = normalizeReaction(req.body?.emoji);
  if (!emoji) return res.status(400).json({ error: 'Invalid emoji' });
  if (auth.limits.reactionUser.blocked(req.user.id)) return res.status(429).json({ error: 'Too many reactions. Please wait a moment.' });
  auth.limits.reactionUser.hit(req.user.id);
  const result = db.toggleReaction(message.id, req.user.id, emoji);
  io.to(`room:${message.slug}`).emit('message-reactions', { id: message.id, room: message.slug, reactions: result.reactions });
  res.json(result);
});
app.get('/api/messages/:id/reactions', auth.requireUser, (req, res) => {
  const message = accessibleMessage(req);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  const emoji = normalizeReaction(req.query.emoji);
  if (!emoji) return res.status(400).json({ error: 'Invalid emoji' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ users: db.listReactionUsers(message.id, emoji) });
});
for (const [method, pinned] of [['put', true], ['delete', false]]) {
  app[method]('/api/messages/:id/pin', auth.requireUser, requireAdmin, (req, res) => {
    const message = accessibleMessage(req);
    if (!message) return res.status(404).json({ error: 'Message not found' });
    db.setPinned(message.id, req.user.id, pinned);
    io.to(`room:${message.slug}`).emit('message-pinned', { id: message.id, room: message.slug, pinned });
    res.json({ ok: true, pinned });
  });
}
app.delete('/api/messages/:id/permanent', auth.requireUser, requireAdmin, async (req, res) => {
  const message = accessibleMessage(req, true);
  if (!message) return res.status(404).json({ error: 'Message not found' });
  db.deleteMessagePermanently(message.id);
  io.to(`room:${message.slug}`).emit('messages-removed', { room: message.slug, ids: [message.id] });
  await removeAttachment(message.voice_file || message.image);
  res.json({ ok: true });
});

app.post('/api/messages/:id/heart', auth.requireUser, (req, res) => {
  const id = Number(req.params.id);
  const message = Number.isSafeInteger(id) && id > 0 ? db.getMessage(id) : null;
  if (!message || message.deleted_at || !db.getRoom(message.slug) ||
      (!isAdmin(req.user) && !db.hasRoomAccess(req.user.id, message.slug))) {
    return res.status(404).json({ error: 'Message not found' });
  }
  if (auth.limits.reactionUser.blocked(req.user.id)) return res.status(429).json({ error: 'Too many reactions. Please wait a moment.' });
  auth.limits.reactionUser.hit(req.user.id);
  const result = db.toggleHeart(id, req.user.id);
  io.to(`room:${message.slug}`).emit('message-heart', { id, hearts: result.count, changedBy: req.user.id, active: result.active });
  io.to(`room:${message.slug}`).emit('message-reactions', { id, room: message.slug, reactions: db.getReactions(id) });
  res.json(result);
});

app.get('/api/messages/:id/hearts', auth.requireUser, (req, res) => {
  const id = Number(req.params.id);
  const message = Number.isSafeInteger(id) && id > 0 ? db.getMessage(id) : null;
  if (!message || !db.getRoom(message.slug) ||
      (!isAdmin(req.user) && !db.hasRoomAccess(req.user.id, message.slug))) {
    return res.status(404).json({ error: 'Message not found' });
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ users: db.listHeartUsers(id) });
});

app.delete('/api/messages/:id', auth.requireUser, async (req, res) => {
  const id = Number(req.params.id);
  const message = Number.isSafeInteger(id) && id > 0 ? db.getMessage(id) : null;
  if (!message || message.deleted_at || !db.getRoom(message.slug) ||
      (!isAdmin(req.user) && (!db.hasRoomAccess(req.user.id, message.slug) || message.user_id !== req.user.id))) {
    return res.status(404).json({ error: 'Message not found' });
  }
  const deleted = db.markMessageDeleted(id, req.user.id);
  if (!deleted) return res.status(409).json({ error: 'This message was already deleted' });
  io.to(`room:${message.slug}`).emit('message-deleted', {
    id, room: message.slug, text: '', image: null, voice: null, deleted: true, ts: message.ts,
    user: { id: message.user_id, username: message.username, displayName: message.display_name || message.username, color: message.color, avatar: message.avatar ? `/profile-uploads/${message.avatar}` : null }, hearts: 0, heartedByMe: false, reactions: [], pinned: false, gifId: null,
  });
  await removeAttachment(message.voice_file || message.image);
  res.json({ ok: true });
});

// Check access before serving uploaded media.
app.get('/uploads/:name', auth.requireUser, (req, res) => {
  if (!/^[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.params.name)) return res.status(404).end();
  const linked = db.imageIsVisible(req.params.name, req.user.id, isAdmin(req.user));
  if (!linked) return res.status(404).end();
  res.sendFile(req.params.name, { root: db.uploadsDir, cacheControl: false, lastModified: false }, (e) => {
    if (e && !res.headersSent) res.status(404).end();
  });
});

app.get('/profile-uploads/:name', auth.requireUser, (req, res) => {
  if (!/^[a-f0-9]{32}\.(jpg|png|gif|webp)$/.test(req.params.name)) return res.status(404).end();
  if (!db.profileImageIsVisible(req.params.name, req.user.id, isAdmin(req.user))) return res.status(404).end();
  res.sendFile(req.params.name, { root: db.uploadsDir, cacheControl: false, lastModified: false }, (e) => {
    if (e && !res.headersSent) res.status(404).end();
  });
});

/* Administration */
app.get('/api/admin/overview', auth.requireUser, requireAdmin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rooms: db.getRooms(), inactiveRooms: db.getInactiveRooms(), maintenance: db.getMaintenance(), users: db.listUsers().map((user) => ({ ...user, isAdmin: isAdmin(user) })) });
});
app.put('/api/admin/maintenance', auth.requireUser, requireAdmin, async (req, res) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Specify whether to enable maintenance' });
  const maintenance = db.setMaintenance(req.body.enabled, req.user.username);
  io.emit('maintenance-changed', maintenance);
  if (maintenance.enabled) {
    for (const socket of await io.fetchSockets()) {
      if (db.getMaintenance().enabled && !isAdmin(socket.data.user)) socket.disconnect(true);
    }
  }
  res.json(maintenance);
});

app.put('/api/admin/rooms/order', auth.requireUser, requireAdmin, (req, res) => {
  const slugs = req.body?.slugs;
  if (!Array.isArray(slugs) || slugs.some((slug) => typeof slug !== 'string') || !db.reorderRooms(slugs)) return res.status(400).json({ error: 'Include every active channel exactly once in the requested order' });
  io.emit('rooms-changed');
  res.json({ ok: true, rooms: db.getRooms() });
});

app.patch('/api/admin/rooms/:slug', auth.requireUser, requireAdmin, (req, res) => {
  const existing = db.getAnyRoom(req.params.slug);
  if (!existing) return res.status(404).json({ error: 'Channel not found' });
  const values = { slug: existing.slug, name: existing.name, description: existing.description, icon: existing.icon, ...req.body };
  if (typeof values.slug !== 'string' || !/^[a-z0-9-]{1,30}$/.test(values.slug) || typeof values.name !== 'string' || !values.name.trim() || values.name.trim().length > 40 ||
      typeof values.description !== 'string' || values.description.length > 140 || typeof values.icon !== 'string' || !values.icon.trim() || [...values.icon].length > 12) return res.status(400).json({ error: 'Check the ID, name (up to 40 characters), description (140) and icon (12)' });
  try {
    const room = db.updateRoom(req.params.slug, { slug: values.slug, name: values.name.trim(), description: values.description.trim(), icon: values.icon.trim() });
    if (room.slug !== req.params.slug) {
      io.in(`room:${req.params.slug}`).socketsJoin(`room:${room.slug}`);
      io.in(`room:${req.params.slug}`).socketsLeave(`room:${req.params.slug}`);
    }
    io.emit('rooms-changed');
    members.changed();
    res.json({ room });
  } catch (e) {
    if (String(e.code).startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'This channel ID is already in use' });
    throw e;
  }
});

app.post('/api/admin/rooms', auth.requireUser, requireAdmin, async (req, res) => {
  const { slug, name, description = '', icon = '💬' } = req.body || {};
  if (typeof slug !== 'string' || !/^[a-z0-9-]{1,30}$/.test(slug)) {
    return res.status(400).json({ error: 'Use 1–30 lowercase letters, digits or hyphens for the channel ID' });
  }
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 ||
      typeof description !== 'string' || description.length > 140 || typeof icon !== 'string' || [...icon].length > 12) {
    return res.status(400).json({ error: 'Check the name, description (up to 140 characters) and icon (12)' });
  }
  try {
    const room = db.createRoom({ slug, name: name.trim(), description: description.trim(), icon: icon || '💬' });
    await joinAdminsToRoom(room.id);
    io.emit('rooms-changed');
    members.changed();
    res.status(201).json({ room });
  } catch (e) {
    if (String(e.code).startsWith('SQLITE_CONSTRAINT')) return res.status(409).json({ error: 'This channel ID is already in use' });
    console.error('create room:', e);
    res.status(500).json({ error: 'Could not create the channel' });
  }
});

app.delete('/api/admin/rooms/:slug', auth.requireUser, requireAdmin, (req, res) => {
  if (!db.deactivateRoom(req.params.slug)) return res.status(400).json({ error: 'Cannot disable this channel' });
  io.emit('rooms-changed');
  io.in(`room:${req.params.slug}`).socketsLeave(`room:${req.params.slug}`);
  members.changed();
  res.json({ ok: true });
});

app.delete('/api/admin/rooms/:slug/permanent', auth.requireUser, requireAdmin, async (req, res) => {
  const deleted = db.deleteRoomPermanently(req.params.slug);
  if (!deleted) return res.status(404).json({ error: 'Channel not found' });
  io.to(`room:${deleted.slug}`).emit('messages-removed', { room: deleted.slug, ids: deleted.ids });
  io.emit('rooms-changed');
  io.in(`room:${deleted.slug}`).socketsLeave(`room:${deleted.slug}`);
  for (const name of deleted.files) await removeAttachment(name);
  members.changed();
  res.json({ ok: true, removedMessages: deleted.ids.length });
});

app.post('/api/admin/rooms/:slug/restore', auth.requireUser, requireAdmin, async (req, res) => {
  if (!db.restoreRoom(req.params.slug)) return res.status(400).json({ error: 'Cannot restore this channel' });
  try {
    const room = db.getRoom(req.params.slug);
    if (room) await joinAdminsToRoom(room.id);
    io.emit('rooms-changed');
    members.changed();
    res.json({ ok: true });
  } catch (e) {
    console.error('restore room:', e);
    res.status(500).json({ error: 'Could not restore the channel' });
  }
});

app.patch('/api/admin/users/:id/status', auth.requireUser, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const target = Number.isSafeInteger(id) && id > 0 ? db.getUserById(id) : null;
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (isAdmin({ username: target.username })) return res.status(400).json({ error: 'Administrators are managed in admins.json' });
  if (typeof req.body?.disabled !== 'boolean') return res.status(400).json({ error: 'Set disabled to true or false' });
  const updated = db.setUserDisabled(id, req.body.disabled);
  if (req.body.disabled) io.in(`user:${id}`).disconnectSockets(true);
  members.changed();
  res.json({ user: updated });
});

app.post('/api/admin/users/:id/password/reset', auth.requireUser, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const target = Number.isSafeInteger(id) && id > 0 ? db.getUserById(id) : null;
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (auth.limits.resetPassword.blocked(req.user.id)) return res.status(429).json({ error: 'Too many password resets. Try again later.' });
  auth.limits.resetPassword.hit(req.user.id);
  const words = 'lake pine flower train moon star cloud sun book boat mint river fox ocean kite tree stone berry tea hill leaf blue green sky road path apple forest tower coral flame field'.split(' ');
  const temporaryPassword = `${words[crypto.randomInt(words.length)]}-${words[crypto.randomInt(words.length)]}-${words[crypto.randomInt(words.length)]}-${crypto.randomInt(100000, 1000000)}`;
  try {
    const hash = await bcrypt.hash(temporaryPassword, 10);
    assertLiveRequest(req);
    if (!db.setPassword(id, hash, true)) return res.status(404).json({ error: 'User not found' });
    db.revokeUserSessions(id);
    io.in(`user:${id}`).disconnectSockets(true);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ temporaryPassword });
  } catch (e) {
    if (!e.status) console.error('admin password reset:', e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Could not reset the password' });
  }
});

app.delete('/api/admin/users/:id', auth.requireUser, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  const target = Number.isSafeInteger(id) && id > 0 ? db.getUserById(id) : null;
  if (!target) return res.status(404).json({ error: 'User not found' });
  if (isAdmin(target)) return res.status(400).json({ error: 'Administrators are managed in admins.json' });
  const deleted = db.deleteUserAccount(id);
  if (!deleted) return res.status(404).json({ error: 'User not found' });

  const byRoom = new Map();
  for (const message of deleted.messages) {
    if (!byRoom.has(message.slug)) byRoom.set(message.slug, []);
    byRoom.get(message.slug).push(message.id);
  }
  for (const [slug, ids] of byRoom) io.to(`room:${slug}`).emit('messages-removed', { room: slug, ids });
  io.in(`user:${id}`).disconnectSockets(true);

  for (const name of deleted.files) await removeAttachment(name);
  members.changed();
  res.json({ ok: true });
});

app.put('/api/admin/users/:id/rooms/:slug', auth.requireUser, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !db.getUserById(id)) return res.status(404).json({ error: 'User not found' });
  const room = db.getRoom(req.params.slug);
  if (!room) return res.status(404).json({ error: 'Channel not found' });
  const changed = db.setRoomAccess(id, room.slug, true);
  if (changed) io.in(`user:${id}`).socketsJoin(`room:${room.slug}`);
  io.in(`user:${id}`).emit('access-changed');
  members.changed();
  res.json({ ok: true, changed });
});

app.delete('/api/admin/users/:id/rooms/:slug', auth.requireUser, requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1 || !db.getUserById(id)) return res.status(404).json({ error: 'User not found' });
  const room = db.getRoom(req.params.slug);
  if (!room) return res.status(404).json({ error: 'Channel not found' });
  const changed = db.setRoomAccess(id, room.slug, false);
  if (changed) io.in(`user:${id}`).socketsLeave(`room:${room.slug}`);
  io.in(`user:${id}`).emit('access-changed');
  members.changed();
  res.json({ ok: true, changed });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large' });
  console.error('Request failed', err?.code || err?.name);
  res.status(500).json({ error: 'Server error' });
});

/* Real-time events (Socket.IO) */
async function joinAdminsToRoom(roomId) {
  const sockets = await io.fetchSockets();
  for (const socket of sockets) {
    const session = socket.data.hash && db.getSession(socket.data.hash);
    if (!session || session.must_change_password || session.id !== socket.data.user?.id || !isAdmin(session)) continue;
    const room = db.getRooms().find((candidate) => candidate.id === roomId);
    if (!room) return;
    const socketRoom = `room:${room.slug}`;
    await socket.join(socketRoom);
    // A channel can change while the adapter is joining it.
    // Discard subscriptions to stale channel IDs.
    const current = db.getRooms().find((candidate) => candidate.id === roomId);
    const liveSession = socket.data.hash && db.getSession(socket.data.hash);
    if (!current || current.slug !== room.slug || !liveSession || liveSession.must_change_password || !isAdmin(liveSession)) {
      await socket.leave(socketRoom);
    }
  }
}

io.use((socket, next) => {
  const token = auth.parseCookies(socket.request.headers.cookie)[config.cookieName];
  const s = auth.sessionFromToken(token);
  if (!s || s.user.mustChangePassword) return next(new Error('unauthorized'));
  if (db.getMaintenance().enabled && !isAdmin(s.user)) return next(new Error('maintenance'));
  socket.data.user = s.user;
  socket.data.hash = s.hash;
  next();
});

io.on('connection', (socket) => {
  socket.join(`session:${socket.data.hash}`);
  socket.join(`user:${socket.data.user.id}`);
  const rooms = isAdmin(socket.data.user) ? db.getRooms() : db.getRoomsForUser(socket.data.user.id);
  for (const room of rooms) socket.join(`room:${room.slug}`);
  members.connect(socket);

  const typingTimers = new Map();
  function stopTyping(slug) {
    const timer = typingTimers.get(slug);
    if (timer) clearTimeout(timer);
    if (!typingTimers.has(slug)) return;
    typingTimers.delete(slug);
    socket.to(`room:${slug}`).emit('typing-stop', { room: slug, userId: socket.data.user.id });
  }
  socket.use((packet, next) => {
    if (!db.getSession(socket.data.hash)) return socket.disconnect(true);
    next();
  });
  // This person has seen the channel up to that message. Their other devices update the count.
  socket.on('read', (payload) => {
    if (db.getMaintenance().enabled && !isAdmin(socket.data.user)) return;
    const room = db.getRoom(payload?.room);
    const id = payload?.id;
    if (!room || !Number.isSafeInteger(id) || id < 1) return;
    if (!isAdmin(socket.data.user) && !db.hasRoomAccess(socket.data.user.id, room.slug)) return;
    if (!db.markRead(socket.data.user.id, room.id, id)) return;
    socket.to(`user:${socket.data.user.id}`).emit('room-read', { room: room.slug, ...db.getUnread(socket.data.user.id).get(room.slug) });
  });
  socket.on('typing', (payload) => {
    if (db.getMaintenance().enabled && !isAdmin(socket.data.user)) return;
    const slug = payload && payload.room;
    const room = db.getRoom(slug);
    const allowed = room && socket.rooms.has(`room:${room.slug}`) &&
      (isAdmin(socket.data.user) || db.hasRoomAccess(socket.data.user.id, room.slug));
    if (!allowed) return;
    if (!payload.active) { stopTyping(room.slug); return; }
    if (!typingTimers.has(room.slug)) {
      socket.to(`room:${room.slug}`).emit('typing', { room: room.slug, user: { id: socket.data.user.id, username: socket.data.user.username, displayName: socket.data.user.displayName || socket.data.user.username } });
    } else clearTimeout(typingTimers.get(room.slug));
    typingTimers.set(room.slug, setTimeout(() => stopTyping(room.slug), 3500));
  });
  socket.on('disconnecting', () => { for (const slug of typingTimers.keys()) stopTyping(slug); });

  let stamps = [];
  socket.on('message', (payload, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      if (db.getMaintenance().enabled && !isAdmin(socket.data.user)) return reply({ ok: false, error: 'The site is under maintenance' });
      const now = Date.now();
      stamps = stamps.filter((t) => now - t < 10000);
      if (stamps.length >= 8) return reply({ ok: false, error: 'Please slow down and try again' });
      stamps.push(now);

      const room = db.getRoom(payload && payload.room);
      const text = cleanText(payload && payload.text);
      if (!room || (!isAdmin(socket.data.user) && !db.hasRoomAccess(socket.data.user.id, room.slug)) || !text) return reply({ ok: false, error: 'Invalid message' });
      if (auth.limits.messageUser.blocked(socket.data.user.id)) return reply({ ok: false, error: 'Please slow down and try again' });
      auth.limits.messageUser.hit(socket.data.user.id);

      let replyTo = null;
      if (payload.replyTo !== undefined && payload.replyTo !== null) {
        replyTo = Number(payload.replyTo);
        if (!Number.isSafeInteger(replyTo) || replyTo < 1 || !db.canReplyTo(replyTo, room.id)) {
          return reply({ ok: false, error: 'You cannot reply to that message' });
        }
      }

      const msg = db.insertMessage(room, socket.data.user, text, null, replyTo);
      publishMessage(msg);
      reply({ ok: true });
    } catch (e) {
      console.error('message:', e);
      reply({ ok: false, error: 'Server error' });
    }
  });
});

// Recheck idle connections too, including sessions revoked by the account CLI.
setInterval(() => {
  for (const socket of io.sockets.sockets.values()) {
    if (!db.getSession(socket.data.hash)) socket.disconnect(true);
  }
}, 30000).unref();
db.purgeExpiredSessions();
setInterval(() => db.purgeExpiredSessions(), 3600000).unref();

/* Startup and shutdown */
push.init().then(() => {
  server.listen(config.port, config.host, () => {
    console.log(`${config.appName} listening on http://${config.host}:${config.port}`);
  });
});

function shutdown() {
  console.log('Shutting down...');
  io.close(() => {
    try { db.close(); } catch { /* Already closed */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
