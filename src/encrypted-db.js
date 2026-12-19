'use strict';
const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3-multiple-ciphers');

function regularFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('Expected a regular file without links: ' + file);
  return stat;
}

function isPlaintext(file) {
  if (regularFile(file).size < 100) throw new Error('Empty or incomplete database. Check your backup.');
  const header = Buffer.alloc(16);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, header, 0, header.length, 0);
    return header.toString('latin1') === 'SQLite format 3\0';
  } finally { fs.closeSync(fd); }
}

function readKey(keyFile, dataDir) {
  if (!fs.existsSync(keyFile)) throw new Error('Missing SQLite key. Check DB_KEY_FILE and restore the original key for existing data.');
  const stat = regularFile(keyFile);
  if (stat.size !== 32) throw new Error('The SQLite key must contain exactly 32 binary bytes.');
  if (process.platform !== 'win32' && (stat.mode & 0o077)) throw new Error('Set the SQLite key permissions to 0400.');
  const rel = path.relative(fs.realpathSync(dataDir), fs.realpathSync(keyFile));
  if (!path.isAbsolute(rel) && !rel.startsWith('..' + path.sep)) {
    throw new Error('Keep the SQLite key outside the data directory.');
  }
  return fs.readFileSync(keyFile);
}

function withKey(db, keyFile, dataDir, rekey = false) {
  if (db.pragma('cipher', { simple: true }) !== 'chacha20') throw new Error('ChaCha20 support is required.');
  const key = readKey(keyFile, dataDir);
  try {
    if (rekey) db.rekey(key);
    else db.key(key);
  } finally { key.fill(0); }
  db.pragma('temp_store = MEMORY');
  db.pragma('schema_version');
}

function openEncrypted(file, keyFile, { readonly = false } = {}) {
  if (!fs.existsSync(file)) throw new Error('Missing chat.db. Check your data mount. For a new installation run scripts/setup.js.');
  if (isPlaintext(file)) throw new Error('Unencrypted chat.db. Back up your data, stop the chat and run scripts/encrypt-db.js.');
  const db = new Database(file, { fileMustExist: true, readonly });
  try {
    withKey(db, keyFile, path.dirname(file));
    return db;
  } catch (error) {
    db.close();
    if (error.code === 'SQLITE_NOTADB') throw new Error('Cannot open chat.db. Check the original SQLite key and database integrity.');
    throw error;
  }
}

// Only setup or an explicit unattended bootstrap may create a new database.
function initialize({ dataDir, dbKeyFile }) {
  const file = path.join(dataDir, 'chat.db');
  if (fs.existsSync(file)) return;
  if (['-wal', '-shm', '-journal'].some(s => fs.existsSync(file + s))) {
    throw new Error('Found SQLite sidecars without chat.db. Restore the complete backup.');
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.closeSync(fs.openSync(file, 'wx', 0o600));
  try {
    const db = new Database(file, { fileMustExist: true });
    try {
      withKey(db, dbKeyFile, dataDir);
      db.pragma('user_version = 0');
    } finally { db.close(); }
    if (isPlaintext(file)) throw new Error('SQLite encryption failed.');
  } catch (error) {
    fs.unlinkSync(file);
    throw error;
  }
}

module.exports = { initialize, openEncrypted, isPlaintext, withKey, readKey };
