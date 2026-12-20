'use strict';
const crypto = require('crypto');
const db = require('./db');
const config = require('./config');

const DAY = 24 * 3600 * 1000;
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

function sessionFromToken(token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const hash = sha(token);
  const row = db.getSession(hash);
  if (!row) return null;
  return { hash, lastSeen: row.last_seen, user: {
    id: row.id, username: row.username, color: row.color, bio: row.bio,
    displayName: row.display_name || row.username,
    mustChangePassword: !!row.must_change_password,
    avatar: row.avatar ? `/profile-uploads/${row.avatar}` : null,
  } };
}

function setCookie(req, res, token) {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: !!req.secure,
    maxAge: config.sessionMaxAgeMs,
    path: '/',
  });
}

// Refresh the activity timestamp at most once per day.
function attach(req, res, next) {
  const token = parseCookies(req.headers.cookie)[config.cookieName];
  const s = sessionFromToken(token);
  if (s) {
    req.user = s.user;
    req.tokenHash = s.hash;
    if (Date.now() - s.lastSeen > DAY) {
      db.touchSession(s.hash);
      setCookie(req, res, token);
    }
  }
  next();
}

function requireUser(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Sign in to continue' });
  next();
}

function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  db.createSession(sha(token), userId);
  setCookie(req, res, token);
}

function endSession(req, res) {
  if (req.tokenHash) db.deleteSession(req.tokenHash);
  res.clearCookie(config.cookieName, { path: '/' });
}

/* In-memory rate limits */
function makeLimiter(max, windowMs) {
  const hits = new Map();
  const prune = () => {
    const now = Date.now();
    for (const [k, e] of hits) if (now > e.reset) hits.delete(k);
  };
  setInterval(prune, 5 * 60 * 1000).unref();
  return {
    blocked(key) {
      const e = hits.get(key);
      if (!e) return false;
      if (Date.now() > e.reset) { hits.delete(key); return false; }
      return e.count >= max;
    },
    hit(key) {
      const e = hits.get(key);
      if (e && Date.now() <= e.reset) { e.count++; return; }
      if (hits.size > 50000) { prune(); if (hits.size > 50000) hits.clear(); } // Bound memory use.
      hits.set(key, { count: 1, reset: Date.now() + windowMs });
    },
    clear: (key) => hits.delete(key),
  };
}

const MIN = 60 * 1000;
const limits = {
  loginIp: makeLimiter(10, 15 * MIN),    // Failed logins per IP
  loginUser: makeLimiter(15, 15 * MIN),  // Failed logins per account
  registerIp: makeLimiter(5, 60 * MIN),  // Registrations and failed invite codes per IP
  passwordChange: makeLimiter(8, 15 * MIN),
  profileEdit: makeLimiter(12, MIN),
  resetPassword: makeLimiter(10, 15 * MIN),
  imageUpload: makeLimiter(20, 60 * MIN), // Uploads per user
  voiceUpload: makeLimiter(20, 10 * MIN), // Voice notes per user
  messageUser: makeLimiter(15, 10 * 1000), // Shared across connections
  reactionUser: makeLimiter(40, 10 * 1000),
};

// Use a custom header only when a trusted proxy overwrites it.
function clientIp(req) {
  if (config.trustProxy && config.clientIpHeader) {
    const v = req.headers[config.clientIpHeader];
    if (typeof v === 'string' && v.trim()) return v.split(',')[0].trim().slice(0, 64);
  }
  return req.ip || 'unknown';
}
const userKey = (name) => String(name).trim().toLowerCase().slice(0, 50);

module.exports = { attach, requireUser, startSession, endSession, parseCookies, sessionFromToken, limits, clientIp, userKey };
