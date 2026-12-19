'use strict';

// Offline conversion only. Back up the entire installation before running.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: same } = require('node:util');
const Database = require('better-sqlite3-multiple-ciphers');
const { dataDir, dbKeyFile } = require('../src/config');
const { openEncrypted, isPlaintext, withKey, readKey } = require('../src/encrypted-db');
const file = path.join(dataDir, 'chat.db');

function check(db) {
  if (db.pragma('integrity_check', { simple: true }) !== 'ok' || db.pragma('foreign_key_check').length) {
    throw new Error('Database integrity check failed.');
  }
}

function compare(source, result) {
  check(result);
  const schema = db => db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY type, name').all();
  const objects = schema(source);
  if (!same(objects, schema(result))) throw new Error('Schema mismatch.');
  for (const pragma of ['user_version', 'application_id']) {
    if (!same(source.pragma(pragma), result.pragma(pragma))) throw new Error(pragma + ' changed.');
  }
  for (const { type, name } of objects) {
    if (type !== 'table') continue;
    if (!/^\w+$/.test(name)) throw new Error('Unexpected table name.');
    const rows = db => db.prepare('SELECT rowid, * FROM "' + name + '" ORDER BY rowid').raw().safeIntegers().iterate();
    const right = rows(result);
    for (const row of rows(source)) {
      if (!same(row, right.next().value)) throw new Error('Data mismatch in ' + name);
    }
    if (!right.next().done) throw new Error('Extra rows in ' + name);
  }
}

function sync(file) {
  const fd = fs.openSync(file, process.platform === 'win32' ? 'r+' : 'r');
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function migrate() {
  process.umask(0o077);
  if (fs.readdirSync(dataDir).some(name => name.startsWith('.encrypt-'))) {
    throw new Error('Found a previous migration directory. Check for active jobs and protect any leftover plaintext before retrying.');
  }
  if (!isPlaintext(file)) {
    const db = openEncrypted(file, dbKeyFile, { readonly: true });
    try { check(db); } finally { db.close(); }
    console.log('Already encrypted. The database and key match.');
    return;
  }
  readKey(dbKeyFile, dataDir).fill(0);
  const work = fs.mkdtempSync(path.join(dataDir, '.encrypt-'));
  const stage = path.join(work, 'chat.db');
  try {
    const source = new Database(file, { fileMustExist: true, timeout: 1000 });
    try {
      source.pragma('trusted_schema = OFF');
      source.pragma('temp_store = MEMORY');
      source.pragma('locking_mode = EXCLUSIVE');
      // Let SQLite checkpoint committed WAL frames before copying the main file.
      if (source.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
        throw new Error('Stop all chat processes before migration.');
      }
      source.exec('BEGIN EXCLUSIVE');
      check(source);
      if (!source.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='users'").get()) {
        throw new Error('Expected a multiuse-webchat database.');
      }
      fs.copyFileSync(file, stage, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(stage, 0o600);
      const copy = new Database(stage, { fileMustExist: true });
      try {
        copy.pragma('temp_store = MEMORY');
        // Only the disposable copy is rekeyed.
        withKey(copy, dbKeyFile, dataDir, true);
      } finally { copy.close(); }
      const result = openEncrypted(stage, dbKeyFile, { readonly: true });
      try { compare(source, result); } finally { result.close(); }
    } finally { source.close(); }

    for (const suffix of ['-wal', '-journal', '-shm']) {
      if (fs.existsSync(file + suffix) || fs.existsSync(stage + suffix)) {
        throw new Error('SQLite sidecar still present. Check for running processes.');
      }
    }
    sync(stage);
    fs.renameSync(stage, file);
    if (process.platform !== 'win32') sync(dataDir);
    console.log('Encrypted chat.db. Verified schema, all rows, integrity and foreign keys.');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

migrate();
