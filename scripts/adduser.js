'use strict';
// Run with a username only. Never put a password on the command line.
const fs = require('node:fs');
const { Writable } = require('node:stream');
const readline = require('node:readline/promises');
const bcrypt = require('bcryptjs');
const config = require('../src/config');

async function promptPassword() {
  if (!process.stdin.isTTY) return fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  const silent = new Writable({ write(chunk, encoding, done) { done(); } });
  const reader = readline.createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    process.stdout.write('New password (hidden): ');
    const first = await reader.question('');
    process.stdout.write('\nRepeat password (hidden): ');
    if (first !== await reader.question('')) throw new Error('Passwords do not match.');
    return first;
  } finally { reader.close(); process.stdout.write('\n'); }
}

async function main() {
  const username = process.argv[2];
  if (process.argv.length !== 3 || !/^[A-Za-z0-9_.-]{3,20}$/.test(username)) {
    throw new Error('Usage: npm run adduser -- USERNAME (3–20 letters, digits, underscores, dots or hyphens)');
  }
  const password = await promptPassword();
  if ([...password].length < config.minPasswordLength || Buffer.byteLength(password) > 72 || /[\r\n]/.test(password) || password === 'ChangeMe-Now!') {
    throw new Error('Choose a private password of at least 15 characters and at most 72 bytes.');
  }
  const db = require('../src/db');
  try {
    db.initializeAdmin(require('../src/admins').initialAdmin, () => {
      throw new Error('Initialize this installation with scripts/setup.js first.');
    });
    const hash = bcrypt.hashSync(password, 10);
    const existing = db.getUserByName(username);
    if (existing) {
      db.setPassword(existing.id, hash);
      db.revokeUserSessions(existing.id);
      console.log('Password updated and sessions revoked. Restart the server to disconnect live clients.');
    } else {
      db.createUser(username, hash);
      console.log('Account created.');
    }
  } finally { db.close(); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
