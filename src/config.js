'use strict';
const path = require('node:path');
const root = path.join(__dirname, '..');

function positiveInt(key, fallback, max) {
  const raw = process.env[key] || String(fallback);
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) {
    throw new Error(`${key} must be an integer between 1 and ${max}.`);
  }
  return Number(raw);
}

const register = (process.env.ALLOW_REGISTER || 'false').toLowerCase();
if (!['false', 'true'].includes(register)) throw new Error('ALLOW_REGISTER must be true or false.');
const trust = (process.env.TRUST_PROXY || 'false').toLowerCase();
const trustProxy = ['false', '0'].includes(trust) ? false : positiveInt('TRUST_PROXY', 1, 16);
const clientIpHeader = (process.env.CLIENT_IP_HEADER || '').trim().toLowerCase();
if (clientIpHeader && (!trustProxy || !/^[a-z0-9-]+$/.test(clientIpHeader))) {
  throw new Error('CLIENT_IP_HEADER requires a trusted proxy and a valid header name.');
}
const publicOrigin = (process.env.PUBLIC_ORIGIN || '').trim();
if (publicOrigin) {
  let parsed;
  try { parsed = new URL(publicOrigin); } catch { /* Report a configuration error without logging the value. */ }
  if (!trustProxy || parsed?.protocol !== 'https:' || publicOrigin !== parsed.origin) {
    throw new Error('Set PUBLIC_ORIGIN to an HTTPS origin without a trailing slash and set TRUST_PROXY to the number of trusted hops.');
  }
}

// Push services require a contact for the server operator. No contact, no push.
const pushContact = (process.env.PUSH_CONTACT || publicOrigin).trim();
if (pushContact && !/^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s/]+\S*)$/.test(pushContact)) {
  throw new Error('PUSH_CONTACT must be a mailto: address or an HTTPS URL.');
}

module.exports = {
  root,
  appName: (process.env.APP_NAME || 'multiuse-chat').slice(0, 40),
  host: process.env.BIND_HOST || '127.0.0.1',
  port: positiveInt('PORT', 3000, 65535),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  dbKeyFile: path.resolve(process.env.DB_KEY_FILE || path.join(root, 'secrets', 'sqlite.key')),
  roomsFile: path.resolve(process.env.ROOMS_FILE || path.join(root, 'rooms.json')),
  adminsFile: path.resolve(process.env.ADMINS_FILE || path.join(root, 'admins.json')),
  allowRegister: register === 'true',
  inviteCode: process.env.INVITE_CODE || '',
  maxUploadMb: positiveInt('MAX_UPLOAD_MB', 10, 25),
  maxProfileImageMb: positiveInt('MAX_PROFILE_IMAGE_MB', 5, 10),
  trustProxy, clientIpHeader, publicOrigin, pushContact,
  minPasswordLength: 15,
  cookieName: 'multiuse-webchat.sid',
  sessionMaxAgeMs: 30 * 24 * 3600 * 1000,
};
