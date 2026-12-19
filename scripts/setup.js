'use strict';

// Only this explicit one-off command displays a generated password.
// Never print credentials from the long-running server.
const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { initialAdmin } = require('../src/admins');
require('../src/encrypted-db').initialize(require('../src/config'));
const db = require('../src/db');

try {
  const password = crypto.randomBytes(24).toString('base64url');
  const created = db.initializeAdmin(initialAdmin, () => bcrypt.hashSync(password, 10));
  if (created) {
    console.log('Username: ' + initialAdmin);
    console.log('Temporary password: ' + password);
    console.log('Keep it private. Change it at first sign-in. It cannot be displayed again.');
  } else {
    console.log('Already initialized. No accounts or passwords were changed.');
  }
} finally {
  db.close();
}
