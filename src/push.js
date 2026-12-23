'use strict';

// Web Push for people whose chat is closed. Subscriptions belong to a session,
// so signing out, a password change or a suspension also stops the notifications.
const config = require('./config');

// Clients choose the endpoint. Only contact the push services used by browsers,
// never an arbitrary address on the server's network.
const PUSH_HOSTS = ['fcm.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];
const OPTIONS = { TTL: 24 * 3600, urgency: 'high', timeout: 10000 };

function decode(value, length) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,100}={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === length ? bytes : null;
}

function parseSubscription(body) {
  const { endpoint, keys } = body || {};
  if (typeof endpoint !== 'string' || endpoint.length > 2048) return null;
  let url;
  try { url = new URL(endpoint); } catch { return null; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password ||
      !PUSH_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`))) return null;
  const p256dh = decode(keys?.p256dh, 65);
  const secret = decode(keys?.auth, 16);
  if (!p256dh || p256dh[0] !== 4 || !secret) return null;
  return { endpoint: url.href, p256dh: p256dh.toString('base64url'), auth: secret.toString('base64url') };
}

// Keep these rules and texts in step with maybeNotify() in public/app.js.
const mentionsEveryone = (text) => /@everyone\b/i.test(text);
const isMentioned = (text, username) => text.toLowerCase().includes(`@"${username.toLowerCase()}"`) || mentionsEveryone(text);

function notificationFor(room, message, mentioned) {
  const title = mentioned
    ? `${mentionsEveryone(message.text) ? 'Everyone was mentioned' : 'You were mentioned'} in ${room.name}`
    : `${room.icon} ${room.name}`;
  const content = message.text || (message.voice ? 'sent a voice note' : message.image ? 'sent an image' : message.gifId ? 'sent a GIF' : 'sent a message');
  return {
    title,
    body: [...`${message.user.displayName}: ${content}`].slice(0, 180).join(''),
    tag: `chat-message-${message.id}`,
    room: room.slug,
  };
}

module.exports = function createPush(db, isAdmin) {
  let webpush = null;
  let vapidDetails = null;

  // Create the VAPID key pair once and keep it in the encrypted database.
  // Browsers tie each subscription to the public key.
  async function init() {
    if (!config.pushContact) return;
    webpush = await import('web-push');
    const { publicKey, privateKey } = db.getVapidKeys() || db.saveVapidKeys(webpush.generateVAPIDKeys());
    vapidDetails = { subject: config.pushContact, publicKey, privateKey };
  }

  async function deliver(target, payload) {
    try {
      await webpush.sendNotification({ endpoint: target.endpoint, keys: { p256dh: target.p256dh, auth: target.auth } }, payload, { ...OPTIONS, vapidDetails });
    } catch (e) {
      // The browser dropped this subscription.
      if (e.statusCode === 404 || e.statusCode === 410) db.deletePushEndpoint(target.endpoint);
      // Endpoints are secret. Only log the push service and the reason.
      else console.error('push:', new URL(target.endpoint).hostname, e.statusCode || e.code || e.message);
    }
  }

  function notify(message) {
    if (!vapidDetails) return;
    const room = db.getRoom(message.room);
    if (!room) return;
    const maintenance = db.getMaintenance().enabled;
    for (const target of db.listPushTargets(message.user.id)) {
      const admin = isAdmin(target);
      if (!admin && (maintenance || !db.hasRoomAccess(target.userId, room.slug))) continue;
      const preferences = db.getNotificationPreferences(target.userId);
      const mentioned = preferences.mentions && isMentioned(message.text, target.username);
      if (!mentioned && !preferences.rooms.includes(room.slug)) continue;
      deliver(target, JSON.stringify(notificationFor(room, message, mentioned)))
        .catch((e) => console.error('push cleanup:', e.code || e.name));
    }
  }

  return { init, notify, parseSubscription, get publicKey() { return vapidDetails?.publicKey || null; } };
};
