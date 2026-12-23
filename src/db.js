'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { openEncrypted } = require('./encrypted-db');
const config = require('./config');

if (process.platform !== 'win32') process.umask(0o077);
const uploadsDir = path.join(config.dataDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });

const db = openEncrypted(path.join(config.dataDir, 'chat.db'), config.dbKeyFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
const hadAccessTable = !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user_rooms'").get();

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash TEXT NOT NULL,
  color TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  disabled_at INTEGER,
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS rooms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '💬',
  position INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  origin TEXT NOT NULL DEFAULT 'file',
  disabled_by_admin INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  room_id INTEGER NOT NULL REFERENCES rooms(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL DEFAULT '',
  image TEXT,
  created_at INTEGER NOT NULL,
  deleted_at INTEGER,
  deleted_by INTEGER REFERENCES users(id),
  reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_room ON messages(room_id, id);
CREATE TABLE IF NOT EXISTS voice_notes (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  filename TEXT NOT NULL UNIQUE,
  duration_ms INTEGER NOT NULL,
  peaks TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS user_rooms (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, room_id)
);
CREATE TABLE IF NOT EXISTS message_hearts (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  rooms TEXT NOT NULL DEFAULT '[]',
  mentions INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS message_reactions (
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE TABLE IF NOT EXISTS message_pins (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_reads (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  room_id INTEGER NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  last_read_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, room_id)
);
CREATE TABLE IF NOT EXISTS custom_emojis (
  name TEXT PRIMARY KEY,
  file TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS site_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  session_hash TEXT PRIMARY KEY REFERENCES sessions(token_hash) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
`);

function ensureColumn(table, column, definition) {
  const found = db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
  if (!found) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
ensureColumn('users', 'disabled_at', 'INTEGER');
ensureColumn('users', 'bio', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'avatar', 'TEXT');
ensureColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'display_name', "TEXT NOT NULL DEFAULT ''");
ensureColumn('users', 'last_active_at', 'INTEGER');
ensureColumn('rooms', 'origin', "TEXT NOT NULL DEFAULT 'file'");
ensureColumn('rooms', 'disabled_by_admin', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('messages', 'deleted_at', 'INTEGER');
ensureColumn('messages', 'deleted_by', 'INTEGER REFERENCES users(id)');
ensureColumn('messages', 'reply_to', 'INTEGER REFERENCES messages(id) ON DELETE SET NULL');
ensureColumn('messages', 'gif_id', 'TEXT');

/* Seed channels once. Subsequent changes live in SQLite. */
function syncRooms() {
  const migration = '2026-12-rooms-managed-in-db';
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(migration)) return;
  let list;
  try {
    list = JSON.parse(fs.readFileSync(config.roomsFile, 'utf8'));
  } catch (e) {
    throw new Error(`Could not read ${config.roomsFile}: ${e.message}`);
  }
  if (!Array.isArray(list)) {
    throw new Error('rooms.json must contain an array of channels');
  }
  const seen = new Set();
  list.forEach((r, i) => {
    if (!r || typeof r.slug !== 'string' || !/^[a-z0-9-]{1,30}$/.test(r.slug)) {
      throw new Error(`rooms.json: channel #${i + 1} requires a lowercase slug with letters, digits or hyphens`);
    }
    if (typeof r.name !== 'string' || !r.name.trim()) {
      throw new Error(`rooms.json: channel "${r.slug}" needs a name`);
    }
    if (seen.has(r.slug)) throw new Error(`rooms.json: duplicate slug "${r.slug}"`);
    seen.add(r.slug);
  });

  const upsert = db.prepare(`
    INSERT INTO rooms (slug, name, description, icon, position, active, origin)
    VALUES (?, ?, ?, ?, ?, 1, 'file')
    ON CONFLICT(slug) DO NOTHING`);
  db.transaction(() => {
    list.forEach((r, i) => {
      upsert.run(
        r.slug,
        r.name.trim().slice(0, 40),
        String(r.description || '').slice(0, 140),
        String(r.icon || '💬').slice(0, 8),
        i
      );
    });
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(migration, Date.now());
  })();
}
syncRooms();
const reactionMigration = '2026-12-general-reactions';
if (!db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(reactionMigration)) {
  db.transaction(() => {
    db.prepare("INSERT OR IGNORE INTO message_reactions (message_id, user_id, emoji, created_at) SELECT message_id, user_id, '❤️', created_at FROM message_hearts").run();
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(reactionMigration, Date.now());
  })();
}

const legacyAccessMigration = '2026-12-user-room-access-v1';
if (!db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(legacyAccessMigration)) {
  db.transaction(() => {
    // Do not widen existing grants. Very old databases without a permissions
    // table get only General until an administrator assigns other channels.
    if (!hadAccessTable) {
      db.prepare(`INSERT OR IGNORE INTO user_rooms (user_id, room_id, created_at)
        SELECT u.id, r.id, ? FROM users u CROSS JOIN rooms r WHERE r.active = 1 AND r.slug = 'general'`).run(Date.now());
    }
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(legacyAccessMigration, Date.now());
  })();
}

// Everything sent before unread counts existed starts as read.
const readsMigration = '2026-12-room-reads';
if (!db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(readsMigration)) {
  db.transaction(() => {
    db.prepare(`INSERT OR IGNORE INTO room_reads (user_id, room_id, last_read_id)
      SELECT u.id, r.id, COALESCE((SELECT MAX(id) FROM messages WHERE room_id = r.id), 0) FROM users u CROSS JOIN rooms r`).run();
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(readsMigration, Date.now());
  })();
}

const q = {
  // Messages from before a person joined the channel never count as new.
  unread: db.prepare(`SELECT r.slug, COUNT(m.id) AS unread, MIN(m.id) AS firstUnread
    FROM rooms r JOIN users u ON u.id = ?
    LEFT JOIN room_reads rr ON rr.room_id = r.id AND rr.user_id = u.id
    LEFT JOIN user_rooms ur ON ur.room_id = r.id AND ur.user_id = u.id
    LEFT JOIN messages m ON m.room_id = r.id AND m.id > COALESCE(rr.last_read_id, 0)
      AND m.user_id <> u.id AND m.deleted_at IS NULL
      AND m.created_at > COALESCE(ur.created_at, u.created_at)
    WHERE r.active = 1 GROUP BY r.id`),
  markRead: db.prepare(`INSERT INTO room_reads (user_id, room_id, last_read_id)
    SELECT ?, r.id, MIN(?, COALESCE((SELECT MAX(id) FROM messages WHERE room_id = r.id), 0)) FROM rooms r WHERE r.id = ?
    ON CONFLICT(user_id, room_id) DO UPDATE SET last_read_id = excluded.last_read_id WHERE excluded.last_read_id > last_read_id`),
  roomsActive: db.prepare('SELECT id, slug, name, description, icon, origin, position FROM rooms WHERE active = 1 ORDER BY position, id'),
  roomBySlug: db.prepare('SELECT id, slug, name, description, icon, origin, position FROM rooms WHERE slug = ? AND active = 1'),
  userByName: db.prepare('SELECT id, username, display_name, pass_hash, color, disabled_at, must_change_password FROM users WHERE username = ?'),
  insertUser: db.prepare('INSERT INTO users (username, pass_hash, color, created_at) VALUES (?, ?, ?, ?)'),
  setPass: db.prepare('UPDATE users SET pass_hash = ?, must_change_password = ? WHERE id = ?'),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, last_seen) VALUES (?, ?, ?, ?)'),
  getSession: db.prepare(`
    SELECT s.last_seen, u.id, u.username, u.display_name, u.color, u.bio, u.avatar, u.must_change_password
    FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.disabled_at IS NULL AND s.last_seen > ?`),
  touchSession: db.prepare('UPDATE sessions SET last_seen = ? WHERE token_hash = ?'),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  insertMessage: db.prepare('INSERT INTO messages (room_id, user_id, text, image, created_at, reply_to) VALUES (?, ?, ?, ?, ?, ?)'),
  insertVoice: db.prepare('INSERT INTO voice_notes (message_id, filename, duration_ms, peaks) VALUES (?, ?, ?, ?)'),
  messages: db.prepare(`
    SELECT m.id, m.text, m.image, m.gif_id, m.deleted_at, m.created_at AS ts, m.reply_to,
      v.duration_ms, v.peaks, pv.duration_ms AS reply_voice_ms,
      EXISTS(SELECT 1 FROM message_pins pin WHERE pin.message_id = m.id) AS pinned,
      u.id AS uid, u.username, u.display_name, u.color, u.avatar,
      p.id AS reply_id, p.text AS reply_text, p.image AS reply_image, p.gif_id AS reply_gif, p.deleted_at AS reply_deleted_at,
      pu.id AS reply_uid, pu.username AS reply_username, pu.display_name AS reply_display_name, pu.color AS reply_color, pu.avatar AS reply_avatar,
      (SELECT COUNT(*) FROM message_hearts h WHERE h.message_id = m.id) AS heart_count,
      EXISTS(SELECT 1 FROM message_hearts h WHERE h.message_id = m.id AND h.user_id = ?) AS hearted_by_me
    FROM messages m JOIN users u ON u.id = m.user_id
    LEFT JOIN messages p ON p.id = m.reply_to AND p.room_id = m.room_id
    LEFT JOIN users pu ON pu.id = p.user_id
    LEFT JOIN voice_notes v ON v.message_id = m.id
    LEFT JOIN voice_notes pv ON pv.message_id = p.id
    WHERE m.room_id = ? AND (? IS NULL OR m.id < ?)
    ORDER BY m.id DESC LIMIT ?`),
  messageById: db.prepare(`SELECT m.id, m.room_id, m.user_id, m.text, m.image, m.gif_id, m.deleted_at, m.created_at AS ts,
      r.slug, u.username, u.display_name, u.color, u.avatar,
      (SELECT filename FROM voice_notes WHERE message_id = m.id) AS voice_file
    FROM messages m JOIN rooms r ON r.id = m.room_id JOIN users u ON u.id = m.user_id WHERE m.id = ?`),
  replyTarget: db.prepare('SELECT 1 FROM messages WHERE id = ? AND room_id = ?'),
  heartUsers: db.prepare(`SELECT u.id, u.username, u.color FROM message_hearts h JOIN users u ON u.id = h.user_id
    WHERE h.message_id = ? ORDER BY h.created_at, u.username COLLATE NOCASE`),
  listUsers: db.prepare(`SELECT id, username, display_name AS displayName, color, created_at, disabled_at FROM users ORDER BY username COLLATE NOCASE`),
  members: db.prepare(`SELECT u.id, u.username, COALESCE(NULLIF(u.display_name, ''), u.username) AS displayName,
      u.color, u.avatar, u.disabled_at IS NOT NULL AS disabled,
      COALESCE(u.last_active_at, (SELECT MAX(last_seen) FROM sessions WHERE user_id = u.id)) AS lastActive,
      (? OR u.id = ? OR EXISTS (
        SELECT 1 FROM user_rooms a JOIN user_rooms b ON b.room_id = a.room_id
        JOIN rooms r ON r.id = a.room_id WHERE a.user_id = ? AND b.user_id = u.id AND r.active = 1
      )) AS canViewProfile
    FROM users u WHERE u.disabled_at IS NULL OR ?`),
  activity: db.prepare('UPDATE users SET last_active_at = ? WHERE id = ? AND (last_active_at IS NULL OR last_active_at < ?)'),
  roomUsers: db.prepare(`SELECT DISTINCT u.id, u.username, COALESCE(NULLIF(u.display_name, ''), u.username) AS displayName, u.color FROM users u
    JOIN user_rooms ur ON ur.user_id = u.id JOIN rooms r ON r.id = ur.room_id
    WHERE ur.room_id = ? AND r.active = 1 AND u.disabled_at IS NULL ORDER BY u.username COLLATE NOCASE`),
  listUserRooms: db.prepare(`SELECT r.slug, r.name, r.icon FROM user_rooms ur JOIN rooms r ON r.id = ur.room_id
    WHERE ur.user_id = ? AND r.active = 1 ORDER BY r.position`),
  roomsInactive: db.prepare('SELECT id, slug, name, description, icon, origin, position FROM rooms WHERE active = 0 ORDER BY position, id'),
  notificationPrefs: db.prepare('SELECT rooms, mentions FROM notification_preferences WHERE user_id = ?'),
  saveNotificationPrefs: db.prepare(`INSERT INTO notification_preferences (user_id, rooms, mentions, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET rooms = excluded.rooms, mentions = excluded.mentions, updated_at = excluded.updated_at`),
  savePushSubscription: db.prepare('INSERT OR REPLACE INTO push_subscriptions (session_hash, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)'),
  deletePushSubscription: db.prepare('DELETE FROM push_subscriptions WHERE session_hash = ?'),
  deletePushEndpoint: db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?'),
  pushTargets: db.prepare(`SELECT p.endpoint, p.p256dh, p.auth, u.id AS userId, u.username FROM push_subscriptions p
    JOIN sessions s ON s.token_hash = p.session_hash JOIN users u ON u.id = s.user_id
    WHERE u.id != ? AND u.disabled_at IS NULL AND u.must_change_password = 0 AND s.last_seen > ?`),
  roomForDeletion: db.prepare('SELECT id, slug, origin FROM rooms WHERE slug = ?'),
  roomMessagesForDeletion: db.prepare('SELECT m.id, COALESCE(m.image, v.filename) AS file FROM messages m LEFT JOIN voice_notes v ON v.message_id = m.id WHERE m.room_id = ?'),
  deleteRoomMessages: db.prepare('DELETE FROM messages WHERE room_id = ?'),
  deleteRoomAccess: db.prepare('DELETE FROM user_rooms WHERE room_id = ?'),
  deleteRoom: db.prepare('DELETE FROM rooms WHERE id = ?'),
  hasRoomAccess: db.prepare(`SELECT 1 FROM user_rooms ur JOIN rooms r ON r.id = ur.room_id
    WHERE ur.user_id = ? AND r.slug = ? AND r.active = 1`),
  grantRoomAccess: db.prepare(`INSERT OR IGNORE INTO user_rooms (user_id, room_id, created_at)
    SELECT ?, id, ? FROM rooms WHERE slug = ? AND active = 1`),
  revokeRoomAccess: db.prepare(`DELETE FROM user_rooms WHERE user_id = ? AND room_id =
    (SELECT id FROM rooms WHERE slug = ? AND active = 1)`),
  userById: db.prepare('SELECT id, username, display_name AS displayName, disabled_at FROM users WHERE id = ?'),
  disableUser: db.prepare('UPDATE users SET disabled_at = ? WHERE id = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  userMessages: db.prepare(`SELECT m.id, COALESCE(m.image, v.filename) AS file, r.slug FROM messages m JOIN rooms r ON r.id = m.room_id
    LEFT JOIN voice_notes v ON v.message_id = m.id WHERE m.user_id = ?`),
  clearDeletedByUser: db.prepare('UPDATE messages SET deleted_by = NULL WHERE deleted_by = ?'),
  deleteUserMessages: db.prepare('DELETE FROM messages WHERE user_id = ?'),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  insertGeneralAccess: db.prepare(`INSERT OR IGNORE INTO user_rooms (user_id, room_id, created_at)
    SELECT ?, id, ? FROM rooms WHERE active = 1 ORDER BY (slug = 'general') DESC, position, id LIMIT 1`),
  createRoom: db.prepare(`INSERT INTO rooms (slug, name, description, icon, position, active, origin)
    VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), -1) + 1 FROM rooms WHERE active = 1), 1, 'admin')`),
  deactivateRoom: db.prepare('UPDATE rooms SET active = 0, disabled_by_admin = 1 WHERE slug = ? AND active = 1'),
  restoreRoom: db.prepare('UPDATE rooms SET active = 1, disabled_by_admin = 0 WHERE slug = ? AND active = 0'),
  deleteHearts: db.prepare('DELETE FROM message_hearts WHERE message_id = ? AND user_id = ?'),
  insertHeart: db.prepare('INSERT OR IGNORE INTO message_hearts (message_id, user_id, created_at) VALUES (?, ?, ?)'),
  heartCount: db.prepare('SELECT COUNT(*) AS count FROM message_hearts WHERE message_id = ?'),
  userHeart: db.prepare('SELECT 1 FROM message_hearts WHERE message_id = ? AND user_id = ?'),
  markDeleted: db.prepare('UPDATE messages SET text = \'\', image = NULL, gif_id = NULL, deleted_at = ?, deleted_by = ? WHERE id = ? AND deleted_at IS NULL'),
  clearMessageHearts: db.prepare('DELETE FROM message_hearts WHERE message_id = ?'),
  imageVisible: db.prepare(`SELECT 1 FROM messages m JOIN rooms r ON r.id = m.room_id
    WHERE m.image = ? AND m.deleted_at IS NULL AND r.active = 1 AND
      (? = 1 OR EXISTS(SELECT 1 FROM user_rooms ur WHERE ur.user_id = ? AND ur.room_id = r.id)) LIMIT 1`),
  userProfile: db.prepare('SELECT id, username, display_name, color, bio, avatar FROM users WHERE id = ?'),
  updateProfile: db.prepare('UPDATE users SET bio = ?, avatar = ?, display_name = ? WHERE id = ?'),
  sharedRoom: db.prepare(`SELECT 1 FROM user_rooms a JOIN user_rooms b ON b.room_id = a.room_id
    JOIN rooms r ON r.id = a.room_id WHERE a.user_id = ? AND b.user_id = ? AND r.active = 1 LIMIT 1`),
  profileImageVisible: db.prepare(`SELECT 1 FROM users owner WHERE owner.avatar = ? AND
    (? = 1 OR owner.id = ? OR EXISTS(SELECT 1 FROM user_rooms a JOIN user_rooms b ON b.room_id = a.room_id
      JOIN rooms r ON r.id = a.room_id WHERE a.user_id = ? AND b.user_id = owner.id AND r.active = 1)) LIMIT 1`),
};

function colorFor(username) {
  const h = crypto.createHash('sha256').update(username.toLowerCase()).digest();
  return `hsl(${((h[0] << 8) | h[1]) % 360}, 62%, 58%)`;
}

function reactionsFor(messageId) {
  const rows = db.prepare('SELECT emoji, user_id FROM message_reactions WHERE message_id = ? ORDER BY created_at, emoji').all(messageId);
  const grouped = new Map();
  for (const row of rows) {
    if (!grouped.has(row.emoji)) grouped.set(row.emoji, { emoji: row.emoji, count: 0, userIds: [] });
    const reaction = grouped.get(row.emoji);
    reaction.count++; reaction.userIds.push(row.user_id);
  }
  return [...grouped.values()];
}

function toPublic(row, slug) {
  const deleted = !!row.deleted_at;
  return {
    id: row.id,
    room: slug,
    text: deleted ? '' : row.text,
    image: !deleted && row.image ? `/uploads/${row.image}` : null,
    voice: !deleted && row.duration_ms ? { durationMs: row.duration_ms, peaks: JSON.parse(row.peaks) } : null,
    gifId: !deleted ? row.gif_id || null : null,
    ts: row.ts,
    deleted,
    pinned: !deleted && !!row.pinned,
    reactions: deleted ? [] : reactionsFor(row.id),
    hearts: Number(row.heart_count || 0),
    heartedByMe: !!row.hearted_by_me,
    user: { id: row.uid, username: row.username, displayName: row.display_name || row.username, color: row.color, avatar: row.avatar ? `/profile-uploads/${row.avatar}` : null },
    replyTo: row.reply_id ? {
      id: row.reply_id,
      deleted: !!row.reply_deleted_at,
      text: row.reply_deleted_at ? '' : row.reply_text,
      image: !row.reply_deleted_at && row.reply_image ? `/uploads/${row.reply_image}` : null,
      voice: !row.reply_deleted_at && row.reply_voice_ms ? { durationMs: row.reply_voice_ms } : null,
      gifId: !row.reply_deleted_at ? row.reply_gif || null : null,
      user: { id: row.reply_uid, username: row.reply_username, displayName: row.reply_display_name || row.reply_username, color: row.reply_color, avatar: row.reply_avatar ? `/profile-uploads/${row.reply_avatar}` : null },
    } : null,
  };
}

module.exports = {
  uploadsDir,
  getRooms: () => q.roomsActive.all(),
  getInactiveRooms: () => q.roomsInactive.all(),
  getRoomsForUser(userId) {
    return db.prepare(`SELECT r.id, r.slug, r.name, r.description, r.icon FROM user_rooms ur
      JOIN rooms r ON r.id = ur.room_id WHERE ur.user_id = ? AND r.active = 1 ORDER BY r.position`).all(userId);
  },
  getRoom: (slug) => q.roomBySlug.get(String(slug)),
  getAnyRoom: (slug) => db.prepare('SELECT id, slug, name, description, icon, origin, active, position FROM rooms WHERE slug = ?').get(String(slug)),
  updateRoom(slug, changes) {
    return db.transaction(() => {
      const room = db.prepare('SELECT id, slug FROM rooms WHERE slug = ?').get(slug);
      if (!room) return null;
      db.prepare('UPDATE rooms SET slug = ?, name = ?, description = ?, icon = ? WHERE id = ?')
        .run(changes.slug, changes.name, changes.description, changes.icon, room.id);
      if (slug !== changes.slug) {
        for (const row of db.prepare('SELECT user_id, rooms FROM notification_preferences').all()) {
          let selected; try { selected = JSON.parse(row.rooms); } catch { continue; }
          if (Array.isArray(selected) && selected.includes(slug)) db.prepare('UPDATE notification_preferences SET rooms = ? WHERE user_id = ?')
            .run(JSON.stringify([...new Set(selected.map((value) => value === slug ? changes.slug : value))]), row.user_id);
        }
      }
      return db.prepare('SELECT id, slug, name, description, icon, active, position FROM rooms WHERE id = ?').get(room.id);
    })();
  },
  reorderRooms(slugs) {
    return db.transaction(() => {
      const active = q.roomsActive.all();
      if (slugs.length !== active.length || new Set(slugs).size !== slugs.length || active.some((room) => !slugs.includes(room.slug))) return false;
      const update = db.prepare('UPDATE rooms SET position = ? WHERE slug = ?');
      slugs.forEach((slug, index) => update.run(index, slug));
      return true;
    })();
  },
  hasRoomAccess: (userId, slug) => !!q.hasRoomAccess.get(userId, String(slug)),
  listUsers: () => q.listUsers.all().map((u) => ({ ...u, rooms: q.listUserRooms.all(u.id) })),
  listMembers: (viewerId, admin) => q.members.all(+admin, viewerId, viewerId, +admin),
  recordActivity: (id, at) => q.activity.run(at, id, at),
  listRoomUsers: (roomId) => q.roomUsers.all(roomId),
  getUserById: (id) => q.userById.get(id),
  getRawProfile: (id) => q.userProfile.get(id),
  getProfile(id) {
    const user = q.userProfile.get(id);
    if (!user) return null;
    return { id: user.id, username: user.username, displayName: user.display_name || user.username, color: user.color, bio: user.bio, avatar: user.avatar ? `/profile-uploads/${user.avatar}` : null };
  },
  canViewProfile(viewerId, targetId, admin) {
    return viewerId === targetId || admin || !!q.sharedRoom.get(viewerId, targetId);
  },
  profileImageIsVisible(name, viewerId, admin) { return !!q.profileImageVisible.get(name, admin ? 1 : 0, viewerId, viewerId); },
  updateProfile(id, bio, avatar, displayName) { return q.updateProfile.run(bio, avatar, displayName, id).changes > 0; },
  canReplyTo(messageId, roomId) { return !!q.replyTarget.get(messageId, roomId); },
  listHeartUsers(messageId) { return q.heartUsers.all(messageId); },
  setUserDisabled(id, disabled) {
    const ts = disabled ? Date.now() : null;
    q.disableUser.run(ts, id);
    if (disabled) q.deleteUserSessions.run(id);
    return q.userById.get(id);
  },
  deleteUserAccount(id) {
    const user = q.userById.get(id);
    if (!user) return null;
    const avatar = q.userProfile.get(id)?.avatar || null;
    return db.transaction(() => {
      const messages = q.userMessages.all(id);
      q.clearDeletedByUser.run(id);
      q.deleteUserMessages.run(id);
      const result = q.deleteUser.run(id);
      return result.changes ? {
        messages,
        files: [...messages.map((message) => message.file), avatar].filter(Boolean),
      } : null;
    })();
  },
  setRoomAccess(userId, slug, granted) {
    if (granted) return q.grantRoomAccess.run(userId, Date.now(), slug).changes > 0;
    return q.revokeRoomAccess.run(userId, slug).changes > 0;
  },
  createRoom(room) {
    const result = q.createRoom.run(room.slug, room.name, room.description, room.icon);
    return db.prepare('SELECT id, slug, name, description, icon FROM rooms WHERE id = ?').get(Number(result.lastInsertRowid));
  },
  deactivateRoom(slug) {
    return db.transaction(() => {
      const room = db.prepare('SELECT id FROM rooms WHERE slug = ? AND active = 1').get(slug);
      if (!room) return false;
      db.prepare('DELETE FROM user_rooms WHERE room_id = ?').run(room.id);
      return q.deactivateRoom.run(slug).changes > 0;
    })();
  },
  deleteRoomPermanently(slug) {
    return db.transaction(() => {
      const room = q.roomForDeletion.get(slug);
      if (!room) return null;
      const messages = q.roomMessagesForDeletion.all(room.id);
      q.deleteRoomMessages.run(room.id);
      q.deleteRoomAccess.run(room.id);
      q.deleteRoom.run(room.id);
      return { slug: room.slug, ids: messages.map((message) => message.id), files: messages.map((message) => message.file).filter(Boolean) };
    })();
  },
  restoreRoom: (slug) => q.restoreRoom.run(slug).changes > 0,
  getMaintenance() {
    const row = db.prepare("SELECT value FROM site_settings WHERE key = 'maintenance'").get();
    try { const state = JSON.parse(row?.value || '{}'); return { enabled: !!state.enabled, by: typeof state.by === 'string' ? state.by : null }; }
    catch { return { enabled: false, by: null }; }
  },
  setMaintenance(enabled, by) {
    const value = { enabled, by: enabled ? by : null };
    db.prepare("INSERT INTO site_settings (key, value) VALUES ('maintenance', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(value));
    return value;
  },
  getUserByName: (name) => q.userByName.get(name),
  // Record initialization even on an existing installation. Never recreate the
  // first administrator account after a reset, rename, or removal of the last user.
  initializeAdmin: db.transaction((username, passwordHash) => {
    const marker = 'initial-admin-v1';
    if (db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(marker)) return false;
    const creating = !!username && !db.prepare('SELECT 1 FROM users LIMIT 1').get();
    if (creating) {
      const account = module.exports.createUser(username, passwordHash());
      db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(account.id);
    }
    db.prepare('INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)').run(marker, Date.now());
    return creating;
  }).immediate,
  createUser(username, passHash) {
    const info = q.insertUser.run(username, passHash, colorFor(username), Date.now());
    q.insertGeneralAccess.run(Number(info.lastInsertRowid), Date.now());
    return { id: Number(info.lastInsertRowid), username, color: colorFor(username) };
  },
  setPassword: (id, hash, mustChange = false) => q.setPass.run(hash, mustChange ? 1 : 0, id).changes > 0,
  getPasswordHash(id) { return db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(id)?.pass_hash || null; },
  getNotificationPreferences(userId) {
    const row = q.notificationPrefs.get(userId);
    let rooms = [];
    try { rooms = row ? JSON.parse(row.rooms) : []; } catch { rooms = []; }
    return { rooms: Array.isArray(rooms) ? rooms.filter((slug) => typeof slug === 'string') : [], mentions: row ? !!row.mentions : true };
  },
  setNotificationPreferences(userId, rooms, mentions) { q.saveNotificationPrefs.run(userId, JSON.stringify(rooms), mentions ? 1 : 0, Date.now()); },
  getVapidKeys() {
    const row = db.prepare("SELECT value FROM site_settings WHERE key = 'vapid'").get();
    return row ? JSON.parse(row.value) : null;
  },
  saveVapidKeys({ publicKey, privateKey }) {
    db.prepare("INSERT INTO site_settings (key, value) VALUES ('vapid', ?)").run(JSON.stringify({ publicKey, privateKey }));
    return { publicKey, privateKey };
  },
  // One subscription per session. A browser that signs in again moves its endpoint to the new session.
  savePushSubscription: (sessionHash, { endpoint, p256dh, auth }) => q.savePushSubscription.run(sessionHash, endpoint, p256dh, auth, Date.now()),
  deletePushSubscription: (sessionHash) => q.deletePushSubscription.run(sessionHash).changes > 0,
  deletePushEndpoint: (endpoint) => q.deletePushEndpoint.run(endpoint).changes > 0,
  listPushTargets: (exceptUserId) => q.pushTargets.all(exceptUserId, Date.now() - config.sessionMaxAgeMs),
  revokeUserSessions: (id) => q.deleteUserSessions.run(id).changes,
  createSession: (hash, userId) => q.insertSession.run(hash, userId, Date.now(), Date.now()),
  getSession: (hash) => q.getSession.get(hash, Date.now() - config.sessionMaxAgeMs),
  touchSession: (hash) => q.touchSession.run(Date.now(), hash),
  purgeExpiredSessions() {
    db.prepare('DELETE FROM sessions WHERE last_seen <= ?').run(Date.now() - config.sessionMaxAgeMs);
  },
  deleteSession: (hash) => q.deleteSession.run(hash),
  insertVoice: db.transaction((room, user, filename, replyTo, voice) => {
    const info = q.insertMessage.run(room.id, user.id, '', null, Date.now(), replyTo);
    const id = Number(info.lastInsertRowid);
    q.insertVoice.run(id, filename, voice.durationMs, JSON.stringify(voice.peaks));
    return toPublic(q.messages.get(user.id, room.id, id + 1, id + 1, 1), room.slug);
  }),
  insertMessage(room, user, text, image, replyTo = null, gifId = null) {
    const ts = Date.now();
    const info = q.insertMessage.run(room.id, user.id, text, image || null, ts, replyTo);
    const id = Number(info.lastInsertRowid);
    if (gifId) db.prepare('UPDATE messages SET gif_id = ? WHERE id = ?').run(gifId, id);
    const row = q.messages.get(user.id, room.id, id + 1, id + 1, 1);
    return toPublic(row, room.slug);
  },
  getMessage: (id) => q.messageById.get(id),
  imageIsVisible: (name, userId, admin) => !!q.imageVisible.get(name, admin ? 1 : 0, userId),
  markMessageDeleted(id, userId) {
    const message = q.messageById.get(id);
    if (!message || message.deleted_at) return null;
    db.transaction(() => {
      q.markDeleted.run(Date.now(), userId, id);
      q.clearMessageHearts.run(id);
      db.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(id);
      db.prepare('DELETE FROM message_pins WHERE message_id = ?').run(id);
      db.prepare('DELETE FROM voice_notes WHERE message_id = ?').run(id);
    })();
    return { ...message, deleted_at: Date.now() };
  },
  toggleHeart(messageId, userId) {
    const result = module.exports.toggleReaction(messageId, userId, '❤️');
    return { active: result.active, count: result.reactions.find((reaction) => reaction.emoji === '❤️')?.count || 0 };
  },
  getReactions: reactionsFor,
  toggleReaction(messageId, userId, emoji) {
    return db.transaction(() => {
      const existing = db.prepare('SELECT 1 FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(messageId, userId, emoji);
      if (existing) db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(messageId, userId, emoji);
      else db.prepare('INSERT INTO message_reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(messageId, userId, emoji, Date.now());
      if (emoji === '❤️') {
        if (existing) q.deleteHearts.run(messageId, userId);
        else q.insertHeart.run(messageId, userId, Date.now());
      }
      return { active: !existing, reactions: reactionsFor(messageId) };
    })();
  },
  getUnread: (userId) => new Map(q.unread.all(userId).map(({ slug, unread, firstUnread }) => [slug, { unread, firstUnread }])),
  markRead: (userId, roomId, messageId) => q.markRead.run(userId, messageId, roomId).changes > 0,
  // Messages and reactions store custom emoji as :name:
  listCustomEmojis: () => db.prepare('SELECT name, file FROM custom_emojis ORDER BY name').all()
    .map(({ name, file }) => ({ name, url: `/uploads/emojis/${file}` })),
  hasCustomEmoji: (name) => !!db.prepare('SELECT 1 FROM custom_emojis WHERE name = ?').get(name),
  customEmojiFileExists: (file) => !!db.prepare('SELECT 1 FROM custom_emojis WHERE file = ?').get(file),
  addCustomEmoji: (name, file) => db.prepare('INSERT INTO custom_emojis (name, file, created_at) VALUES (?, ?, ?)').run(name, file, Date.now()),
  deleteCustomEmoji(name) {
    return db.transaction(() => {
      const row = db.prepare('SELECT file FROM custom_emojis WHERE name = ?').get(name);
      if (!row) return null;
      db.prepare('DELETE FROM custom_emojis WHERE name = ?').run(name);
      db.prepare('DELETE FROM message_reactions WHERE emoji = ?').run(`:${name}:`);
      return row.file;
    })();
  },
  listReactionUsers(messageId, emoji) {
    return db.prepare(`SELECT u.id, u.username, COALESCE(NULLIF(u.display_name, ''), u.username) AS displayName, u.color
      FROM message_reactions r JOIN users u ON u.id = r.user_id WHERE r.message_id = ? AND r.emoji = ? ORDER BY r.created_at`).all(messageId, emoji);
  },
  setPinned(messageId, userId, pinned) {
    if (pinned) db.prepare('INSERT OR IGNORE INTO message_pins (message_id, pinned_by, created_at) VALUES (?, ?, ?)').run(messageId, userId, Date.now());
    else db.prepare('DELETE FROM message_pins WHERE message_id = ?').run(messageId);
  },
  listPins(room, userId) {
    const ids = db.prepare(`SELECT p.message_id FROM message_pins p JOIN messages m ON m.id = p.message_id
      WHERE m.room_id = ? AND m.deleted_at IS NULL ORDER BY p.created_at DESC`).all(room.id);
    return ids.map(({ message_id: id }) => q.messages.get(userId, room.id, id + 1, id + 1, 1)).filter(Boolean).map((row) => toPublic(row, room.slug));
  },
  deleteMessagePermanently(id) {
    const message = q.messageById.get(id);
    if (!message) return null;
    db.prepare('DELETE FROM messages WHERE id = ?').run(id);
    return message;
  },
  // Newest messages first
  listMessages: (room, userId, before, limit) => q.messages.all(userId, room.id, before, before, limit).map((r) => toPublic(r, room.slug)),
  close: () => db.close(),
};
