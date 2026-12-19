'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const Database = require('better-sqlite3-multiple-ciphers');
const { openEncrypted } = require('../src/encrypted-db');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'multiuse-webchat-encryption-'));
const data = path.join(dir, 'data');
const file = path.join(data, 'chat.db');
const key = path.join(dir, 'sqlite.key');
const wrong = path.join(dir, 'wrong.key');
const marker = crypto.randomBytes(24).toString('hex');
function run(script, success, keyFile = key, dataDir = data) {
  const result = spawnSync(process.execPath, ['scripts/' + script + '.js'], {
    cwd: path.join(__dirname, '..'), encoding: 'utf8', windowsHide: true, timeout: 15000,
    env: { ...process.env, DATA_DIR: dataDir, DB_KEY_FILE: keyFile, BOOTSTRAP_PASSWORD: '',
      TRUST_PROXY: 'false', CLIENT_IP_HEADER: '', PUBLIC_ORIGIN: '', ALLOW_REGISTER: 'false' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, success ? 0 : 1, result.stderr);
  return result.stdout;
}

try {
  fs.mkdirSync(data);
  run('setup', false);
  assert(!fs.existsSync(file));
  run('create-key', true);
  assert.equal(fs.statSync(key).size, 32);
  const originalKey = fs.readFileSync(key);
  run('create-key', false);
  assert(fs.readFileSync(key).equals(originalKey));

  // Simulate a stopped legacy database with committed rows still in the WAL.
  const source = path.join(dir, 'fixture.db');
  const db = new Database(source);
  try {
    db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT)');
    db.pragma('journal_mode = WAL');
    db.pragma('wal_autocheckpoint = 0');
    db.prepare('INSERT INTO users VALUES (42, ?)').run(marker);
    fs.copyFileSync(source, file);
    fs.copyFileSync(source + '-wal', file + '-wal');
  } finally { db.close(); }
  assert(fs.readFileSync(file + '-wal').includes(marker));
  assert(!fs.readFileSync(file).includes(marker));
  const before = fs.readFileSync(file);
  run('setup', false);
  run('encrypt-db', false, wrong);
  assert(fs.readFileSync(file).equals(before));
  fs.writeFileSync(wrong, Buffer.alloc(3), {mode: 0o600});
  run('encrypt-db', false, wrong);
  assert(fs.readFileSync(file + '-wal').includes(marker));
  assert.match(run('encrypt-db', true), /Verified schema/);
  const encrypted = fs.readFileSync(file);
  assert(!encrypted.includes(marker));
  assert(!encrypted.includes('SQLite format 3'));
  const plain = new Database(file, { readonly: true });
  try {
    assert.throws(() => plain.pragma('schema_version'), { code: 'SQLITE_NOTADB' });
  } finally { plain.close(); }
  fs.writeFileSync(wrong, crypto.randomBytes(32));
  run('setup', false, wrong);
  run('encrypt-db', false, wrong);
  assert.match(run('encrypt-db', true), /Already encrypted/);
  assert(fs.readFileSync(file).equals(encrypted));
  const live = openEncrypted(file, key);
  try {
    assert.equal(live.prepare('SELECT name FROM users WHERE id=42').pluck().get(), marker);
    live.pragma('journal_mode = WAL');
    live.pragma('wal_autocheckpoint = 0');
    live.prepare('INSERT INTO users VALUES (43, ?)').run(marker);
    const wal = fs.readFileSync(file + '-wal');
    assert(wal.length && !wal.includes(marker));
    const reader = openEncrypted(file, key, { readonly: true });
    try { assert.equal(reader.prepare('SELECT name FROM users WHERE id=43').pluck().get(), marker); }
    finally { reader.close(); }
  } finally { live.close(); }
  const busy = path.join(dir, 'busy');
  fs.mkdirSync(busy);
  const writer = new Database(path.join(busy, 'chat.db'));
  try {
    writer.exec('CREATE TABLE users (id INTEGER PRIMARY KEY)');
    writer.exec('BEGIN IMMEDIATE');
    run('encrypt-db', false, key, busy);
    writer.exec('INSERT INTO users VALUES (1)');
  } finally { writer.close(); }
  assert(!fs.readdirSync(data).some(s => s.startsWith('.encrypt-')));
  console.log('PASS offline encryption, WAL, busy database, key checks and repeat migration');
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
