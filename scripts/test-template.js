'use strict';

// All fixtures are isolated from the operator's data, settings and credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const Database = require('better-sqlite3');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'multiuse-webchat-test-'));
const starter = 'ChangeMe-Now!';
const password = require('node:crypto').randomBytes(18).toString('hex');
const env = {
  ...process.env, BIND_HOST: '127.0.0.1', APP_NAME: '', TRUST_PROXY: 'false',
  DATA_DIR: path.join(temp, 'data'), ROOMS_FILE: path.join(temp, 'rooms.json'),
  ADMINS_FILE: path.join(temp, 'admins.json'), ALLOW_REGISTER: 'true', INVITE_CODE: '',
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
  const db = new Database(path.join(env.DATA_DIR, 'chat.db'), { readonly: true });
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
    await page.locator('#presence').getByText(/Online \(2\).*Jamie/).waitFor();
    await page.waitForSelector('#typing-indicator', { state:'hidden',timeout:1200 });
    await page.waitForSelector('.toast', { state:'hidden' });
    await page.mouse.move(50,600);
    if (process.argv.includes('--preview')) {
      await page.screenshot({path:path.join(root, 'docs', 'chat.png')});
    }
    for (const app of [page,member]) {
      assert(await app.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      assert.equal(await app.locator('html').getAttribute('lang'),'en');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS desktop and mobile, onboarding, live chat, permissions, reactions, replies and pins');
  } finally { await browser.close(); }
}

async function main() {
  fs.copyFileSync(path.join(root, 'rooms.json'),env.ROOMS_FILE);
  fs.copyFileSync(path.join(root, 'admins.json'),env.ADMINS_FILE);
  assert.deepEqual(JSON.parse(fs.readFileSync(env.ADMINS_FILE)), ['admin']);
  await start();
  checkDatabase();
  if (process.argv.includes('--browser')) return verifyUI();
  const first = client(), second = client();
  const credentials = { username:'admin', password:starter };
  await first('/api/login',credentials,403,{'X-Forwarded-For':'127.0.0.1'});
  await first('/api/login',credentials);
  await second('/api/login',credentials);
  assert.deepEqual((await first('/api/me')).rooms,[]);
  await first('/api/admin/overview',undefined,403);
  await first('/api/rooms/general/messages',undefined,403);
  await first('/api/password/change',{currentPassword:starter,newPassword:starter},400);
  await first('/api/password/change',{currentPassword:starter,newPassword:password});
  await second('/api/me',undefined,401);
  const admin = await first('/api/me');
  assert(admin.isAdmin);
  assert.equal(admin.appName, require('../package.json').name);
  assert.deepEqual(admin.rooms.map(room => room.slug),['general','announcements','projects','off-topic']);
  await stop();
  env.BOOTSTRAP_PASSWORD = 'new-test-override';
  await start();
  await second('/api/login',credentials,401);
  await second('/api/login',{username:'admin',password:env.BOOTSTRAP_PASSWORD},401);
  await second('/api/login',{username:'admin',password});
  assert.equal((await second('/api/me')).user.mustChangePassword,false);
  const member = client();
  await member('/api/register',{username:'ADMIN', password},409);
  await member('/api/register',{username:'visitor', password});
  assert.deepEqual((await member('/api/me')).rooms.map(room => room.slug),['general']);
  await member('/api/admin/overview',undefined,403);
  await stop();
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
