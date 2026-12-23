'use strict';

// Push notifications against disposable data and a local stand-in for the push services.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const ece = require('http_ece');

const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'multiuse-webchat-push-'));
const password = crypto.randomBytes(18).toString('hex');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
const env = {
  ...process.env, BIND_HOST: '127.0.0.1', APP_NAME: 'Push test', DATA_DIR: path.join(temp, 'data'),
  ROOMS_FILE: path.join(temp, 'rooms.json'), ADMINS_FILE: path.join(temp, 'admins.json'), DB_KEY_FILE: path.join(temp, 'sqlite.key'),
  ALLOW_REGISTER: 'true', INVITE_CODE: '', PUBLIC_ORIGIN: '', TRUST_PROXY: 'false', CLIENT_IP_HEADER: '', GIPHY_API_KEY: '',
  BOOTSTRAP_PASSWORD: password, PUSH_CONTACT: '',
};
let server, origin, logs = '';
const received = [];
let answer = 201;
const pushService = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  received.push({ host: req.headers['x-push-host'], path: req.url, headers: req.headers, body: Buffer.concat(chunks) });
  res.writeHead(answer).end();
});

async function start() {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  env.PORT = String(listener.address().port);
  await new Promise(resolve => listener.close(resolve));
  origin = 'http://127.0.0.1:' + env.PORT;
  server = spawn(process.execPath, ['--require', path.join(__dirname, 'push-service-stub.js'), 'server.js'], { cwd: root, env, windowsHide: true });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { logs += data; });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error('Server exited');
    try { if ((await fetch(origin + '/healthz')).ok) return; } catch {}
    await delay(100);
  }
  throw Error('Server did not start');
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const exit = once(server, 'exit');
  server.kill();
  await exit;
}

function client() {
  let cookie = '';
  return async (method, url, body, status = 200) => {
    const form = body instanceof FormData;
    const response = await fetch(origin + url, {
      method, redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { cookie, ...(form || !body ? {} : { 'Content-Type': 'application/json' }) },
      body: form ? body : body && JSON.stringify(body),
    });
    const result = await response.json().catch(() => ({}));
    assert.equal(response.status, status, `${method} ${url}: ${JSON.stringify(result)}`);
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return result;
  };
}

function device(name, host = 'fcm.googleapis.com') {
  const ecdh = crypto.createECDH('prime256v1');
  const p256dh = ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const pathname = '/send/' + name;
  return {
    subscription: { endpoint: `https://${host}${pathname}`, keys: { p256dh: p256dh.toString('base64url'), auth: auth.toString('base64url') } },
    host, pathname,
    open: body => JSON.parse(ece.decrypt(body, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') })),
  };
}

async function post(user, text, room = 'general') {
  const form = new FormData();
  form.set('text', text);
  form.set('image', new Blob([png]), 'test.png');
  await user('POST', `/api/rooms/${room}/image`, form);
}
// Wait for the expected number of deliveries, then a moment longer for unexpected ones.
async function deliveries(count) {
  for (let i = 0; i < 50 && received.length < count; i++) await delay(50);
  await delay(250);
  const batch = received.splice(0);
  assert.equal(batch.length, count, 'push deliveries: ' + batch.map(item => item.path));
  return batch;
}

async function testServer() {
  await start();
  const admin = client(), sam = client(), eve = client();
  await admin('POST', '/api/login', { username: 'admin', password });
  await admin('POST', '/api/password/change', { currentPassword: password, newPassword: password + '!' });
  await sam('POST', '/api/register', { username: 'sam', password });
  await eve('POST', '/api/register', { username: 'eve', password });
  const phone = device('phone'), laptop = device('laptop', 'updates.push.services.mozilla.com');
  assert.equal((await sam('GET', '/api/notifications')).pushKey, null);
  await sam('POST', '/api/push/subscription', phone.subscription, 503);
  await stop();

  const invalid = spawnSync(process.execPath, ['server.js'], { cwd: root, env: { ...env, PUSH_CONTACT: 'someone' }, encoding: 'utf8', timeout: 15000 });
  assert.match(invalid.stderr, /PUSH_CONTACT must be/);

  env.PUSH_CONTACT = 'mailto:operator@example.test';
  await start();
  const { pushKey } = await sam('GET', '/api/notifications');
  assert.equal(Buffer.from(pushKey, 'base64url').length, 65);
  await client()('POST', '/api/push/subscription', phone.subscription, 401);
  for (const endpoint of ['http://fcm.googleapis.com/send/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com.example.test/x', 'https://evilpush.apple.com.test/x', 'https://notpush.apple.com/x', 'https://fcm.googleapis.com:8443/x', 'https://user@fcm.googleapis.com/x', 'nonsense']) {
    await sam('POST', '/api/push/subscription', { ...phone.subscription, endpoint }, 400);
  }
  await sam('POST', '/api/push/subscription', { ...phone.subscription, keys: { p256dh: 'AAAA', auth: 'AAAA' } }, 400);
  await sam('POST', '/api/push/subscription', phone.subscription);
  await eve('POST', '/api/push/subscription', laptop.subscription);

  // Mentions are on by default, channels are chosen by each person.
  await post(admin, 'Nobody in particular');
  await deliveries(0);
  await post(admin, 'Lunch, @"SAM"?');
  const [mention] = await deliveries(1);
  assert.equal(mention.host, phone.host);
  assert.equal(mention.path, phone.pathname);
  assert.match(mention.headers.authorization, new RegExp(`^vapid t=.+, k=${pushKey}$`));
  assert(!mention.body.includes('Lunch'), 'push services only see encrypted content');
  const note = phone.open(mention.body);
  assert.deepEqual({ ...note, tag: '' }, { title: 'You were mentioned in General', body: 'admin: Lunch, @"SAM"?', tag: '', room: 'general' });
  assert.match(note.tag, /^chat-message-\d+$/);
  await post(admin, 'Hello @everyone');
  assert.deepEqual((await deliveries(2)).map(item => item.path).sort(), [laptop.pathname, phone.pathname]);
  await sam('PUT', '/api/notifications', { rooms: ['general'], mentions: false });
  await post(eve, '');
  const [channel] = await deliveries(1);
  assert.match(phone.open(channel.body).title, / General$/);
  assert.equal(phone.open(channel.body).body, 'eve: sent an image');
  await post(eve, '😀'.repeat(400));
  assert.equal([...phone.open((await deliveries(1))[0].body).body].length, 180);
  await post(sam, 'My own message');
  await deliveries(0);

  // Channel access is checked for each message.
  const { users } = await admin('GET', '/api/admin/overview');
  const id = name => users.find(user => user.username === name).id;
  await admin('DELETE', `/api/admin/users/${id('sam')}/rooms/general`);
  await post(admin, 'Private now');
  await deliveries(0);
  await admin('PUT', `/api/admin/users/${id('sam')}/rooms/general`);
  await admin('PUT', '/api/admin/maintenance', { enabled: true });
  await post(admin, 'During maintenance');
  await deliveries(0);
  await admin('PUT', '/api/admin/maintenance', { enabled: false });

  // The key pair and subscriptions survive a restart.
  await stop();
  await start();
  assert.equal((await sam('GET', '/api/notifications')).pushKey, pushKey);
  await post(admin, 'After a restart');
  await deliveries(1);

  // Turning it off, an expired endpoint, signing out and a password reset all stop delivery.
  await sam('DELETE', '/api/push/subscription');
  await post(admin, 'Turned off');
  await deliveries(0);
  await sam('POST', '/api/push/subscription', phone.subscription);
  answer = 500;
  await post(admin, 'Temporary failure');
  await deliveries(1);
  assert.match(logs, /push: fcm\.googleapis\.com 500/);
  assert(!logs.includes(phone.pathname), 'endpoints stay out of the logs');
  answer = 410;
  await post(admin, 'Subscription gone');
  await deliveries(1);
  answer = 201;
  await post(admin, 'No longer subscribed');
  await deliveries(0);
  await sam('POST', '/api/push/subscription', phone.subscription);
  await sam('POST', '/api/logout');
  await post(admin, 'Signed out');
  await deliveries(0);
  await sam('POST', '/api/login', { username: 'sam', password });
  await sam('POST', '/api/push/subscription', phone.subscription);
  await post(admin, 'Signed in again');
  await deliveries(1);
  await admin('POST', `/api/admin/users/${id('sam')}/password/reset`);
  await post(admin, 'Password reset');
  await deliveries(0);
  const manifest = await (await fetch(origin + '/manifest.webmanifest')).json();
  assert.equal(manifest.name, 'Push test');
  assert.equal(manifest.display, 'standalone');
  console.log('PASS push opt-in, recipients, encryption, access changes, restart and expired subscriptions');
}

async function testBrowser() {
  env.PUSH_CONTACT = 'mailto:operator@example.test';
  await start();
  const admin = client();
  await admin('POST', '/api/login', { username: 'admin', password });
  await admin('POST', '/api/password/change', { currentPassword: password, newPassword: password + '!' });
  const phone = device('browser');
  const browser = await require('playwright-core').chromium.launch({ executablePath: process.env.BROWSER_PATH, headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1120, height: 720 }, permissions: ['notifications'] });
    // The browser's own push service needs the internet. Replace only the subscription.
    await context.addInitScript(({ endpoint, keys }) => {
      const load = () => JSON.parse(localStorage.getItem('fake-push') || 'null');
      const wrap = saved => saved && {
        options: { applicationServerKey: Uint8Array.from(saved.key).buffer },
        toJSON: () => ({ endpoint, keys }),
        unsubscribe: async () => { localStorage.removeItem('fake-push'); return true; },
      };
      PushManager.prototype.getSubscription = async () => wrap(load());
      PushManager.prototype.subscribe = async ({ userVisibleOnly, applicationServerKey }) => {
        if (!userVisibleOnly) throw Error('userVisibleOnly is required');
        localStorage.setItem('fake-push', JSON.stringify({ key: [...applicationServerKey] }));
        return wrap(load());
      };
    }, phone.subscription);
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    const signIn = async (mode) => {
      await page.goto(origin + '/login');
      if (mode) await page.click(`[data-mode="${mode}"]`);
      await page.fill('#username', 'sam');
      await page.fill('#password', password);
      await page.click('#submit');
      await page.waitForSelector('#rooms .room');
    };
    const button = page.locator('#notifications-permission');
    const turned = text => button.filter({ hasText: text }).waitFor();
    await signIn('register');
    await page.click('#notification-open');
    await turned('Turn on notifications');
    await button.click();
    await turned('Turn off notifications when closed');
    if (process.env.SCREENSHOT) await page.screenshot({ path: process.env.SCREENSHOT });
    await page.click('#notifications-close');

    // The page leaves the notification to the service worker, so nobody gets it twice.
    const shown = () => page.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map(n => ({ title: n.title, body: n.body, room: n.data.room })));
    await post(admin, 'Hi @"sam"');
    const [sent] = await deliveries(1);
    await page.locator('#messages .row').first().waitFor();
    assert.deepEqual(await shown(), []);

    // Close the chat and hand the decrypted payload to the real service worker.
    const other = await context.newPage();
    const session = await context.newCDPSession(other);
    const registration = new Promise(resolve => session.on('ServiceWorker.workerRegistrationUpdated', ({ registrations }) => {
      const match = registrations.find(entry => entry.scopeURL === origin + '/');
      if (match) resolve(match.registrationId);
    }));
    await other.goto(origin + '/healthz');
    await session.send('ServiceWorker.enable');
    const registrationId = await registration;
    await page.goto('about:blank');
    await session.send('ServiceWorker.deliverPushMessage', { origin, registrationId, data: JSON.stringify(phone.open(sent.body)) });
    await delay(500);
    await other.close();
    await page.goto(origin);
    await page.waitForSelector('#rooms .room');
    assert.deepEqual(await shown(), [{ title: 'You were mentioned in General', body: 'admin: Hi @"sam"', room: 'general' }]);

    // Signing in again on this browser keeps the choice. Turning it off removes it.
    await deliveries(0);
    await page.click('#logout');
    await page.waitForURL('**/login');
    await post(admin, 'Signed out @"sam"');
    await deliveries(0);
    await signIn();
    await page.click('#notification-open');
    await turned('Turn off notifications when closed');
    await post(admin, 'Back @"sam"');
    await deliveries(1);
    await button.click();
    await turned('Turn on notifications');
    await post(admin, 'Off @"sam"');
    await deliveries(0);
    assert.equal(await page.evaluate(() => localStorage.getItem('fake-push')), null);
    assert.deepEqual(errors, []);
    console.log('PASS push switch, service worker notification with the chat closed, sign-out and opt-out');
  } finally { await browser.close(); }
}

async function main() {
  fs.writeFileSync(env.ADMINS_FILE, '["admin"]');
  fs.writeFileSync(env.ROOMS_FILE, JSON.stringify([{ slug: 'general', name: 'General' }, { slug: 'other', name: 'Other' }]));
  fs.writeFileSync(env.DB_KEY_FILE, crypto.randomBytes(32), { mode: 0o400 });
  pushService.listen(0, '127.0.0.1');
  await once(pushService, 'listening');
  env.PUSH_STUB_PORT = String(pushService.address().port);
  await (process.argv.includes('--browser') ? testBrowser() : testServer());
}

main().catch(e => { console.error(e, logs); process.exitCode = 1; }).finally(async () => {
  await stop();
  pushService.close();
  assert(path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('multiuse-webchat-push-'));
  fs.rmSync(temp, { recursive: true, force: true });
});
