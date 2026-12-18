'use strict';
const fs = require('node:fs');
const config = require('./config');

const names = JSON.parse(fs.readFileSync(config.adminsFile, 'utf8'));
if (!Array.isArray(names) || names.length === 0 ||
    names.some(name => typeof name !== 'string' || !/^[A-Za-z0-9_.-]{3,20}$/.test(name))) {
  throw new Error('admins.json must list at least one valid administrator username.');
}
const adminNames = new Set(names.map(name => name.toLowerCase()));
const isAdmin = user => !!user && adminNames.has(user.username.toLowerCase());
module.exports = { adminNames, isAdmin, initialAdmin: adminNames.values().next().value };
