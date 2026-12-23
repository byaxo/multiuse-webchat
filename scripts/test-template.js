'use strict';

// All fixtures are isolated from the operator's data, settings and credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { openEncrypted } = require('../src/encrypted-db');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'multiuse-webchat-test-'));
let starter;
const password = require('node:crypto').randomBytes(18).toString('hex');
const env = {
  ...process.env, BIND_HOST: '127.0.0.1', APP_NAME: '', TRUST_PROXY: 'false',
  DATA_DIR: path.join(temp, 'data'), ROOMS_FILE: path.join(temp, 'rooms.json'),
  DB_KEY_FILE: path.join(temp, 'secrets', 'sqlite.key'),
  ADMINS_FILE: path.join(temp, 'admins.json'), ALLOW_REGISTER: '', INVITE_CODE: '', PUBLIC_ORIGIN: '',
  MAX_UPLOAD_MB: '10', MAX_PROFILE_IMAGE_MB: '5',
  BOOTSTRAP_PASSWORD: '', CLIENT_IP_HEADER: '', GIPHY_API_KEY: '',
};
let server, origin, logs = '';

async function start() {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  env.PORT = String(listener.address().port);
  await new Promise(resolve => listener.close(resolve));
  origin = 'http://127.0.0.1:' + env.PORT;
  server = spawn(process.execPath, ['server.js'], { cwd: root, env, windowsHide: true });
  for (const stream of [server.stdout, server.stderr]) stream.on('data', data => { logs += data; });
  for (let i = 0; i < 100; i++) {
    if (server.exitCode !== null) throw Error(logs);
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
  return async (url, body, status = 200, headers = {}) => {
    const response = await fetch(origin + url, {
      method: body ? 'POST' : 'GET', redirect: 'manual', signal: AbortSignal.timeout(10000),
      headers: { cookie, 'Content-Type': 'application/json', ...headers },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.status, status, url + ' returned ' + response.status);
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return response.json().catch(() => ({}));
  };
}

function checkDatabase() {
  const db = openEncrypted(path.join(env.DATA_DIR, 'chat.db'), env.DB_KEY_FILE, { readonly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) FROM users').pluck().get(), 1);
    const account = db.prepare('SELECT * FROM users').get();
    assert.equal(account.username, 'admin');
    assert.equal(account.must_change_password, 1);
    assert.ok(require('bcryptjs').compareSync(starter, account.pass_hash));
    for (const table of ['messages','sessions','message_reactions','message_pins','notification_preferences']) {
      assert.equal(db.prepare('SELECT count(*) FROM ' + table).pluck().get(), 0);
    }
    assert.deepEqual(fs.readdirSync(path.join(env.DATA_DIR, 'uploads')), []);
  } finally { db.close(); }
}

async function verifyUI() {
  const browser = await require('playwright-core').chromium.launch({
    executablePath: process.env.BROWSER_PATH, headless: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  });
  const errors = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 720 } });
    page.setDefaultTimeout(7500);
    page.on('pageerror', err => errors.push(err.message));
    await page.goto(origin);
    const appName = require('../package.json').name;
    assert.equal(await page.locator('#brand').textContent(), appName);
    await page.fill('#username','admin');
    await page.fill('#password',starter);
    await page.click('#submit');
    await page.waitForURL('**/change-password');
    await page.fill('#current-password',starter);
    await page.fill('#new-password',password);
    await page.fill('#confirm-password',password);
    await page.click('#submit');
    await page.waitForSelector('#admin-open');
    await page.waitForSelector('.empty');
    assert.equal(await page.locator('#brand').textContent(), appName);
    await page.click('#frost-open');
    assert.equal(await page.inputValue('#frost-range'), '16');
    await page.press('#frost-range', 'End');
    assert.equal(await page.textContent('#frost-value'), '40 px');
    await page.reload();
    await page.click('#frost-open');
    assert.equal(await page.inputValue('#frost-range'), '40');
    assert.match(await page.locator('.chat').evaluate(el => {
      const layer = getComputedStyle(el, '::before');
      return layer.content === 'none' ? getComputedStyle(el).backdropFilter : layer.filter;
    }), /blur\(40px\)/);
    await page.click('#frost-reset');
    assert.equal(await page.textContent('#frost-value'), '16 px');
    const swatches = page.locator('#wall-list');
    await swatches.getByText('Dusk').click();
    await page.click('#wall-remove');
    assert.equal(await swatches.getByText('Dusk').count(), 0);
    await page.click('#wall-restore');
    await swatches.getByText('Dusk').waitFor();
    const png = await page.screenshot({clip: {x: 0, y: 0, width: 90, height: 90}});
    await page.setInputFiles('#wall-file', { name: 'test.png', mimeType: 'image/png', buffer: png });
    await swatches.locator('[aria-pressed="true"]').filter({hasText: 'Photo 1'}).waitFor();
    await page.reload();
    await page.click('#frost-open');
    await swatches.locator('[aria-pressed="true"]').filter({hasText: 'Photo 1'}).waitFor();
    assert.match(await page.locator('body').evaluate(el => getComputedStyle(el).backgroundImage), /blob:/);
    page.once('dialog', dialog => dialog.accept());
    await page.click('#wall-remove');
    await swatches.getByText('Photo 1').waitFor({state: 'detached'});
    assert.equal(await swatches.locator('[aria-pressed="true"]').textContent(), 'Lagoon');
    await page.reload();
    await page.click('#frost-open');
    await swatches.getByText('Lagoon').waitFor();
    assert.equal(await swatches.getByText('Photo 1').count(), 0);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.click('#admin-open');
    await page.waitForSelector('#admin-users .admin-card');
    await page.click('#admin-close');
    await page.click('#me-avatar');
    await page.fill('#profile-display-name', 'Alex');
    await page.click('#profile-save');
    await page.waitForSelector('#profile-edit-dialog', {state:'hidden'});
    const member = await browser.newPage({ viewport: { width: 390, height: 844 } });
    member.setDefaultTimeout(7500);
    member.on('pageerror', err => errors.push(err.message));
    await member.goto(origin);
    await member.click('[data-mode="register"]');
    await member.fill('#username', 'Jamie');
    await member.fill('#password',password);
    await member.click('#submit');
    await member.waitForSelector('#mobile-room-toggle');
    await member.click('.theme-track');
    await member.click('#frost-open');
    const pane = await member.locator('#frost-panel').boundingBox();
    assert(pane && pane.x >= 0 && pane.x + pane.width <= member.viewportSize().width);
    assert(pane.y >= 0 && pane.y + pane.height <= member.viewportSize().height);
    await member.getByRole('button', {name:'Plain', exact:true}).click();
    assert(await member.locator('#wall-remove').isDisabled());
    await member.press('#frost-range', 'Home');
    assert.equal(await member.textContent('#frost-value'), '0 px');
    await member.click('#frost-reset');
    await member.press('#frost-range', 'Escape');
    await member.waitForSelector('#frost-panel', { state: 'hidden' });
    await member.click('.theme-track');
    await member.click('#mobile-room-toggle');
    await member.waitForSelector('#rooms .room');
    assert.equal(await member.locator('#rooms .room').count(),1);
    await member.click('#rooms .room');
    async function send(from, message) {
      await from.fill('#input',message);
      await from.click('#send');
      await page.getByText(message,{exact:true}).first().waitFor();
      await member.getByText(message,{exact:true}).first().waitFor();
    }
    await send(member, 'Anyone up for a Saturday hike?');
    await send(page, 'Count me in. How about the lake trail?');
    await send(member, 'Perfect! Let’s meet at the north gate at 10.');
    await page.locator('.message-more').last().click();
    await page.getByRole('menuitem',{name:'Pin message',exact:true}).click();
    await page.waitForSelector('.pin-label');
    await page.locator('.message-more').last().click();
    await page.getByRole('menuitem',{name:'React with an emoji',exact:true}).click();
    await page.fill('#emoji-search','red heart');
    await page.locator('.emoji-option[title="red heart"]').click();
    await page.waitForSelector('.reaction-count');
    await page.locator('.message-more').last().click();
    await page.getByRole('menuitem',{name:'Reply',exact:true}).click();
    await send(page,'I’ll bring coffee. ☕');
    await page.waitForSelector('.reply-quote');
    await send(member, 'And I’ll bring the map. See you there!');
    // Custom emoji: upload, pick in the composer, send, react and see it on another device.
    await page.click('#admin-open');
    await page.setInputFiles('#custom-emoji-form [name="image"]', path.join(root, 'public', 'icon-192.png'));
    assert.equal(await page.inputValue('#custom-emoji-form [name="name"]'), 'icon_192');
    await page.fill('#custom-emoji-form [name="name"]', 'compass');
    await page.click('#custom-emoji-form button[type="submit"]');
    await page.locator('#admin-emojis').getByText(':compass:').waitFor();
    await page.click('#admin-close');
    await member.fill('#input', 'Ready ');
    await member.click('#emojis-open');
    const panel = await member.locator('#emoji-dialog').boundingBox();
    assert(panel.x >= 0 && panel.y >= 0 && panel.x + panel.width <= member.viewportSize().width);
    assert(panel.y + panel.height <= (await member.locator('#composer').boundingBox()).y);
    await member.fill('#emoji-search', 'no such emoji');
    await member.locator('#emoji-status').getByText('No emoji found.').waitFor();
    await member.fill('#emoji-search', 'compass');
    await member.locator('.emoji-option[title="compass"]').first().click();
    assert.equal(await member.inputValue('#input'), 'Ready :compass:');
    await member.keyboard.press('Escape');
    await member.waitForSelector('#emoji-dialog', { state: 'hidden' });
    await member.click('#send');
    const ready = page.locator('#messages .row').filter({ hasText: 'Ready' });
    await ready.locator('img.custom-emoji[alt=":compass:"]').waitFor();
    assert(await ready.locator('img.custom-emoji').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
    await ready.locator('.message-more').click();
    await page.getByRole('menuitem',{name:'React with an emoji',exact:true}).click();
    await page.selectOption('#emoji-category', 'custom');
    await page.locator('.emoji-option').click();
    await member.locator('.reaction-count img.custom-emoji').waitFor();
    page.once('dialog', dialog => dialog.accept());
    await page.click('#admin-open');
    await page.click('#admin-emojis button');
    await page.locator('#admin-emojis').getByText('No custom emoji yet.').waitFor();
    await page.click('#admin-close');
    await member.getByText('Ready :compass:', { exact: true }).waitFor();
    assert.equal(await member.locator('#messages img.custom-emoji').count(), 0);
    page.once('dialog', dialog => dialog.accept());
    await ready.locator('.message-more').click();
    await page.getByRole('menuitem',{name:'Delete permanently',exact:true}).click();
    await ready.waitFor({ state: 'detached' });
    await page.click('#members-open');
    await page.locator('.member-row[data-status="online"]').filter({hasText: 'Jamie'}).waitFor();
    await page.click('#members-close');
    await page.waitForSelector('#typing-indicator', { state:'hidden',timeout:1200 });
    await page.waitForSelector('.toast', { state:'hidden' });
    await page.mouse.move(50,600);
    if (process.argv.includes('--preview')) {
      await page.screenshot({path:path.join(root, 'docs', 'chat.png')});
    }
    // Unread count and divider survive a reload and clear once the channel is read.
    await page.click('#admin-open');
    await page.fill('#room-form [name="slug"]', 'trips');
    await page.fill('#room-form [name="name"]', 'Trips');
    await Promise.all([page.waitForEvent('load'), page.click('#room-form button[type="submit"]')]);
    await page.locator('#rooms .room').filter({ hasText: 'Trips' }).click();
    await page.waitForSelector('.empty');
    for (const message of ['Bring a torch', 'And a raincoat']) {
      await member.fill('#input', message);
      await member.click('#send');
      await member.getByText(message, { exact: true }).waitFor();
    }
    const general = page.locator('#rooms .room').filter({ hasText: 'General' });
    await general.locator('.badge').getByText('2', { exact: true }).waitFor();
    await page.reload();
    await general.locator('.badge').getByText('2', { exact: true }).waitFor();
    await general.click();
    await page.waitForSelector('.new-line');
    assert.equal(await page.locator('.new-line').textContent(), 'New messages');
    assert.match(await page.locator('.new-line').evaluate(el => el.nextElementSibling.textContent), /Bring a torch/);
    await delay(700);
    await page.reload();
    await page.getByText('And a raincoat', { exact: true }).waitFor();
    assert.equal(await page.locator('.new-line').count(), 0);
    assert.equal(await general.locator('.badge').count(), 0);
    await member.click('#members-open');
    await member.getByRole('searchbox').fill('Alex');
    await member.locator('.member-row').filter({ hasText: 'Alex' }).waitFor();
    await member.click('#members-close');
    await member.click('#voice-start');
    await member.locator('#voice-clock').getByText(/0:0[1-9]/).waitFor();
    await member.click('#voice-stop');
    await member.click('#voice-review .voice-toggle');
    await member.waitForSelector('#voice-review .is-playing');
    await member.click('#voice-send');
    await page.click('#messages .voice-toggle');
    await page.waitForSelector('#messages .is-playing');
    await page.click('#messages .is-playing .voice-toggle');
    // Test a long conversation without generating traffic or touching real history.
    let historyRequests = 0;
    const now = Date.now();
    await page.route('**/api/rooms/*/messages?*', route => {
      historyRequests++;
      const before = Number(new URL(route.request().url()).searchParams.get('before')) || 251;
      const messages = Array.from({ length: 50 }, (_, index) => {
        const id = before - 50 + index;
        return { id, room: 'general', ts: now - (251 - id) * 1000, text: 'Row ' + id,
          user: { id: id % 2 + 5, username: 'User' + (id % 2), color: '#667788' } };
      });
      return route.fulfill({ json: { messages, hasMore: before > 51 } });
    });
    await page.reload();
    const feed = page.locator('#messages');
    const latest = feed.locator('[data-message-id="250"]');
    await latest.waitFor();
    for (let i = 1; i <= 4; i++) {
      await feed.evaluate(el => { el.scrollTop = 0; });
      await page.waitForFunction(count => document.querySelectorAll('#messages .history-page').length >= count, 4 * (i + 1));
    }
    await feed.evaluate(el => { el.scrollTop = 0; });
    const oldest = feed.locator('[data-message-id="1"]');
    await oldest.waitFor();
    await latest.waitFor({state:'detached'});
    assert(await feed.locator('.row').count() < 80);
    await feed.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await latest.waitFor();
    await oldest.waitFor({state:'detached'});
    await feed.evaluate(el => { el.scrollTop = 0; });
    await oldest.waitFor();
    assert.equal(historyRequests, 5);
    for (const app of [page,member]) {
      assert(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await app.locator('html').getAttribute('lang'),'en');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS Frosted Glass UI, desktop and mobile, onboarding, live chat, permissions, reactions, replies, pins, custom emoji, unread counts, members and voice notes');
  } finally { await browser.close(); }
}

async function main() {
  fs.copyFileSync(path.join(root, 'rooms.json'),env.ROOMS_FILE);
  fs.copyFileSync(path.join(root, 'admins.json'),env.ADMINS_FILE);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.ADMINS_FILE)), ['admin']);
  const invoke = (file, overrides = {}) => spawnSync(process.execPath, [file], {
    cwd: root, env: { ...env, ...overrides, PORT: '31498' }, encoding: 'utf8', windowsHide: true, timeout: 15000,
  });
  const uninitialized = invoke('server.js');
  assert.ifError(uninitialized.error);
  assert.equal(uninitialized.status, 1);
  assert.match(uninitialized.stderr, /scripts\/setup\.js/);
  const invalid = invoke('server.js', { ALLOW_REGISTER: 'typo' });
  assert.match(invalid.stderr, /ALLOW_REGISTER must be/);
  const key = invoke('scripts/create-key.js');
  assert.equal(key.status, 0, key.stderr);
  const setup = invoke('scripts/setup.js');
  assert.equal(setup.status, 0, setup.stderr);
  starter = /Temporary password: ([A-Za-z0-9_-]{32})/.exec(setup.stdout)?.[1];
  assert.ok(starter, 'only the one-off setup command prints a random password');
  const repeat = invoke('scripts/setup.js');
  assert.equal(repeat.status, 0);
  assert.match(repeat.stdout, /Already initialized/);
  assert(!repeat.stdout.includes('Temporary password:'));
  if (process.argv.includes('--browser')) env.ALLOW_REGISTER = 'true';
  await start();
  assert(!logs.includes(starter));
  checkDatabase();
  if (process.argv.includes('--browser')) return verifyUI();
  const first = client(), second = client();
  const credentials = { username:'admin', password:starter };
  assert.equal((await first('/api/config')).allowRegister,false);
  await first('/api/register',{username:'visitor',password},403);
  await first('/api/login',{username:'admin',password:'ChangeMe-Now!'},403);
  const configResponse = await fetch(origin + '/api/config');
  assert.match(configResponse.headers.get('cache-control'), /no-store/);
  assert.equal(configResponse.headers.get('x-content-type-options'), 'nosniff');
  await first('/api/login',credentials);
  await second('/api/login',credentials);
  assert.deepEqual((await first('/api/me')).rooms,[]);
  await first('/api/admin/overview',undefined,403);
  await first('/api/rooms/general/messages',undefined,403);
  await first('/api/password/change',{currentPassword:starter,newPassword:starter},400);
  await first('/api/password/change',{currentPassword:starter,newPassword:'too short'},400);
  await first('/api/password/change',{currentPassword:starter,newPassword:password});
  await second('/api/me',undefined,401);
  const admin = await first('/api/me');
  assert(admin.isAdmin);
  assert.equal(admin.appName, require('../package.json').name);
  assert.deepEqual(admin.rooms.map(room => room.slug),['general','announcements','projects','off-topic']);
  await stop();
  env.ALLOW_REGISTER = 'true';
  env.INVITE_CODE = 'group-settings-test';
  env.BOOTSTRAP_PASSWORD = 'new-test-override';
  await start();
  await second('/api/login',credentials,401);
  await second('/api/login',{username:'admin',password:env.BOOTSTRAP_PASSWORD},401);
  await second('/api/login',{username:'admin',password});
  assert.equal((await second('/api/me')).user.mustChangePassword,false);
  const member = client();
  await member('/api/register',{username:'visitor',password},403);
  await member('/api/register',{username:'ADMIN',password,invite:env.INVITE_CODE},409);
  await member('/api/register',{username:'visitor',password,invite:env.INVITE_CODE});
  assert.deepEqual((await member('/api/me')).rooms.map(room => room.slug),['general']);
  await member('/api/admin/overview',undefined,403);
  await stop();
  env.TRUST_PROXY = '1';
  env.PUBLIC_ORIGIN = 'https://chat.example.test';
  await start();
  const proxy = { Host: 'chat.example.test', Origin: env.PUBLIC_ORIGIN, 'X-Forwarded-Proto':'https' };
  const proxyRequest = (headers) => new Promise((resolve,reject) => {
    const req = require('node:http').request(origin + '/api/login', {
      method:'POST', headers: { 'Content-Type':'application/json', ...headers },
    }, res => { res.resume(); resolve(res); });
    req.on('error',reject);
    req.end(JSON.stringify({username:'admin',password}));
  });
  assert.equal((await proxyRequest({})).statusCode,403);
  const signedIn = await proxyRequest(proxy);
  assert.equal(signedIn.statusCode,200);
  const cookie = signedIn.headers['set-cookie'][0];
  for (const flag of ['Secure','HttpOnly','SameSite=Lax']) assert(cookie.includes(flag));
  await stop();
  env.PUBLIC_ORIGIN = '';
  env.TRUST_PROXY = 'false';
  env.INVITE_CODE = '';
  env.DATA_DIR = path.join(temp,'private');
  fs.writeFileSync(env.ADMINS_FILE,'["admin","owner"]');
  await start();
  const privateSetup = client();
  await privateSetup('/api/register',{username:'owner', password},409);
  await privateSetup('/api/login',credentials,401);
  await privateSetup('/api/login',{ username:'admin',password:env.BOOTSTRAP_PASSWORD });
  assert((await privateSetup('/api/me')).user.mustChangePassword);
  console.log('PASS fresh install, first password change, reserved accounts, channel access and restart');
}

main().catch(e => { console.error(e,logs); process.exitCode = 1; }).finally(async () => {
  await stop();
  assert(path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('multiuse-webchat-test-'));
  fs.rmSync(temp,{recursive:true,force:true});
});
