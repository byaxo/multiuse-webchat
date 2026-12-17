'use strict';
const path = require('path');

const root = path.join(__dirname, '..');
const num = (v, d) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : d;
};

module.exports = {
  root,
  appName: (process.env.APP_NAME || 'multiuse-webchat').slice(0, 40),
  host: process.env.BIND_HOST || '127.0.0.1',
  port: num(process.env.PORT, 3000),
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  roomsFile: path.resolve(process.env.ROOMS_FILE || path.join(root, 'rooms.json')),
  adminsFile: path.resolve(process.env.ADMINS_FILE || path.join(root, 'admins.json')),
  allowRegister: (process.env.ALLOW_REGISTER || 'true').toLowerCase() !== 'false',
  inviteCode: process.env.INVITE_CODE || '',
  maxUploadMb: num(process.env.MAX_UPLOAD_MB, 10),
  maxProfileImageMb: num(process.env.MAX_PROFILE_IMAGE_MB, 5),
  // Trust only the configured proxy hops.
  trustProxy: (() => {
    const v = (process.env.TRUST_PROXY || 'false').toLowerCase();
    if (v === 'false' || v === '0') return false;
    if (v === 'true') throw new Error('Specify the trusted proxy hop count instead of trusting every client.');
    const n = parseInt(v, 10);
    if (!Number.isSafeInteger(n) || n < 1 || String(n) !== v) throw new Error('Invalid TRUST_PROXY value');
    return n;
  })(),
  // Optional client IP header supplied by a trusted proxy.
  clientIpHeader: (process.env.CLIENT_IP_HEADER || '').toLowerCase().trim(),
  minPasswordLength: 8,
  cookieName: 'multiuse-webchat.sid',
  // Session lifetime
  sessionMaxAgeMs: 30 * 24 * 3600 * 1000,
};
