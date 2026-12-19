'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { dataDir, dbKeyFile } = require('../src/config');
const { isPlaintext } = require('../src/encrypted-db');

const file = path.join(dataDir, 'chat.db');
if (fs.existsSync(file) && !isPlaintext(file)) {
  throw new Error('Already encrypted or invalid. Restore the original key.');
}
fs.mkdirSync(path.dirname(dbKeyFile), { recursive: true, mode: 0o700 });
fs.writeFileSync(dbKeyFile, randomBytes(32), { flag: 'wx', mode: 0o400 });
console.log('SQLite key created. Back it up separately from the database.');
