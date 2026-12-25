// ---------------------------------------------------------------------------
//  درِ سرورِ حساب — از تونل تا shop/server، با سرورِ واقعیِ همین پنل
//      node test/account-gateway.mjs
//
//  چرا این آزمون هست: تونل «api.<دامنه>» را به پورتِ عمومیِ همین پنل می‌آورد،
//  ولی حساب و اشتراکِ هر چهار برنامه روی shop/server است. تا پیش از این در،
//  هر لاگینی از راهِ تونل «not found» می‌گرفت — و هیچ آزمونی نمی‌گرفتش، چون
//  هیچ آزمونی از دیدِ برنامه‌ها به این پورت نگاه نمی‌کرد.
//
//  این‌جا خودِ index.js بالا می‌آید (نه یک اپِ ساختگی) تا ترتیبِ واقعیِ
//  میان‌افزارها سنجیده شود: CORS، درِ مدیر، express.json، روترِ عمومی.
//  سرورِ حساب یک سرویسِ ساختگی روی پورتِ آزاد است که هرچه دید را پس می‌دهد.
// ---------------------------------------------------------------------------
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { accountRoute, ACCOUNT_PREFIXES } from '../src/api/account-proxy.js';

const PANEL = Number(process.env.TEST_PORT || 4861);
const PUBLIC = PANEL + 1;
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'acct-gw-'));

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✅' : '❌'} ${name}${ok || !extra ? '' : ' — ' + String(extra).slice(0, 220)}`);
};

// ── ۱) قاعدهٔ مسیرها — بی هیچ سروری ─────────────────────────────────────────
console.log('\n── قاعدهٔ «چه چیزی مالِ سرورِ حساب است» ──');
for (const [p, want] of [
  ['/api/auth/register/start', true],
  ['/api/auth/login?x=1', true],
  ['/api/pump/me', true],
  ['/api/pump/device/bind', true],
  ['/api/me/backups', true],
  ['/api/health', true],
  ['/api/config', true],
  ['/api/admin/pump/subscriptions', true],
  ['/api/v1/auth/login', true],
  ['/api/v1/admin/login', true],
  ['/api/v1/shop/sync/push', true],
  //  وب‌هوکِ حساب‌پی (shop PAY-21) و جدولِ تعطیلات (shop LOC-04)
  ['/api/payments/webhook/hesabpay/t0k', true],
  ['/api/v1/payments/webhook/hesabpay', true],
  ['/api/calendar/holidays?year=1405', true],
  ['/admin/', true],
  ['/admin', true],
  ['/admin/app.js', true],
  //  مالِ خودِ این سرور
  ['/api/v1/health', false],
  ['/api/v1/ready', false],
  ['/api/v1/app/config', false],
  ['/api/app/ping', false],
  ['/api/stations/p1/live', false],
  ['/api/v1/stations/p1/live', false],
  ['/api/messenger/topics', false],
  ['/api/notify/subscribe', false],
  ['/api/admin-gate/enroll', false],
  ['/api', false],
  ['/api/v1', false],
  ['/health', false],
  ['/', false],
  ['/ai/support/health', false],
  //  خصوصیِ پنل — روی پورتِ عمومی «نبوده» است و به آن‌طرف هم نمی‌رود
  ['/api/control/overview', false],
  ['/api/account-admin/shop-accounts', false],
  ['/api/files/list', false],
  ['/api/sites', false],
  ['/api/settings', false],
  ['/adminx', false],
  ['/r/01234567/0123456789abcdefghijklmnop', true],
  ['/r/receipt.js', true],
  ['/kit/kit.css', true],
  ['/store/my-shop', true],
  ['/storefront-local', false],
  ['/legal/privacy', true],
  ['/portal/', true],
  ['/portal/portal.js', true],
  ['/portal/portal.css', true],
  ['/portal-private', false],
  ['/market', true],
  ['/market/?lang=fa', true],
  ['/market/market.js', true],
  ['/market-private', false],
  ['/legal-private', false],
]) {
  check(`${p} ⇒ ${want ? 'سرورِ حساب' : 'همین سرور'}`, accountRoute(p) === want);
}
check('پیشوندهای shop/server همه هستند',
  ['auth', 'me', 'shop', 'pump', 'admin', 'plans', 'health', 'config', 'license', 'support', 'events', 'vip', 'billing']
    .every((k) => ACCOUNT_PREFIXES.includes(k)));

// ── ۲) سرورِ حسابِ ساختگی ───────────────────────────────────────────────────
const seen = [];
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    seen.push({ method: req.method, url: req.url, headers: req.headers, size: body.length,
      sha: crypto.createHash('sha256').update(body).digest('hex') });
    //  همان شکلِ پاسخ‌های shop/server
    res.setHeader('content-type', 'application/json; charset=utf-8');
    //  ⚠️ عمداً CORS می‌دهد — باید دور ریخته شود، وگرنه دو Allow-Origin روی هم می‌نشیند
    res.setHeader('access-control-allow-origin', '*');
    const p = req.url.split('?')[0];
    if (p === '/api/health') return res.end(JSON.stringify({ ok: true, server: 'online', version: '2.5.5' }));
    if (p === '/api/auth/login') {
      res.statusCode = 401;
      return res.end(JSON.stringify({ error: { code: 'bad_credentials', message: 'ایمیل/شماره یا رمز درست نیست' } }));
    }
    if (p === '/api/auth/register/start') {
      res.statusCode = 201;
      return res.end(JSON.stringify({ ok: true, echo: body.toString('utf8'), appId: req.headers['x-app-id'] || null }));
    }
    if (p === '/admin/' || p === '/admin') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      return res.end('<html><body>پنلِ مدیریتِ سرورِ حساب</body></html>');
    }
    if (p === '/r/shop-tag/receipt-token') {
      res.setHeader('content-type', 'text/html; charset=utf-8');
      res.setHeader('cache-control', 'no-store');
      return res.end('<script src="/r/receipt.js"></script>');
    }
    if (['/market', '/market/', '/market/market.js', '/legal/privacy', '/portal/', '/portal/portal.js', '/portal/portal.css'].includes(p)) return res.end('public-page');
    if (p === '/r/receipt.js' || p === '/kit/kit.css' || p === '/store/shop-qr') return res.end('asset');
    if (p === '/api/me/backups') return res.end(JSON.stringify({ ok: true, bytes: body.length }));
    res.statusCode = 404;
    res.end(JSON.stringify({ error: { code: 'not_found', message: 'این مسیر وجود ندارد' } }));
  });
});
//  سوکتِ زندهٔ همگام‌سازی — همان دستِ دادنِ ‎ws‎ و یک قابِ «changed»
const seenUpgrades = [];
const upSockets = [];
fake.on('upgrade', (req, socket) => {
  seenUpgrades.push({ url: req.url, headers: req.headers });
  upSockets.push(socket);
  const key = req.headers['sec-websocket-key'] || '';
  const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
    + `Sec-WebSocket-Accept: ${accept}\r\nAccess-Control-Allow-Origin: *\r\n\r\n`);
  const payload = Buffer.from(JSON.stringify({ event: 'changed', cursor: 7 }));
  socket.write(Buffer.concat([Buffer.from([0x81, payload.length]), payload]));
  socket.on('error', () => {});
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));
const FAKE_URL = `http://127.0.0.1:${fake.address().port}`;

// ── ۳) خودِ پنل، با درِ سرورِ حساب روشن ────────────────────────────────────
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.js'], {
  env: { ...process.env, HLP_PORT: String(PANEL), HLP_HOST: '127.0.0.1',
         HLP_DATA_DIR: path.join(tmp, 'data'), HLP_SITES_ROOT: path.join(tmp, 'sites'),
         HLP_SITESYNC: '1', HLP_SITESYNC_PORT: String(PUBLIC),
         HLP_TUNNEL: '0', HLP_AI_ENABLED: '0', HLP_ACCOUNT_API: FAKE_URL },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => (out += d));
server.stderr.on('data', (d) => (out += d));

const hit = async (port, p, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers, body });
  const raw = res.headers.raw ? res.headers.raw() : null;
  return { status: res.status, text: await res.text(), headers: res.headers, raw };
};

try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PANEL}/health`)).ok) break; } catch { /* هنوز */ }
    await new Promise((r) => setTimeout(r, 250));
  }

  console.log('\n── از راهِ پورتِ عمومی (همان چیزی که تونل می‌بیند) ──');

  for (const p of ['/market', '/market/', '/market/market.js', '/legal/privacy', '/portal/', '/portal/portal.js', '/portal/portal.css']) {
    const result = await hit(PUBLIC, p);
    check(p + ' public GET', result.status === 200 && result.text === 'public-page');
    const head = await hit(PUBLIC, p, { method: 'HEAD' });
    check(p + ' public HEAD', head.status === 200);
    const post = await hit(PUBLIC, p, { method: 'POST' });
    check(p + ' rejects writes', post.status === 405);
  }
  const receiptPage = await hit(PUBLIC, '/r/shop-tag/receipt-token');
  check('صفحهٔ QR از پورت عمومی به سرور حساب می‌رسد', receiptPage.status === 200 && receiptPage.text.includes('/r/receipt.js'));
  check('صفحهٔ QR در درگاه کش نمی‌شود', receiptPage.headers.get('cache-control') === 'no-store');
  for (const path of ['/r/receipt.js', '/kit/kit.css', '/store/shop-qr']) {
    check(`مسیر عمومی ${path}`, (await hit(PUBLIC, path)).status === 200);
    check(`نوشتن از ${path} پذیرفته نمی‌شود`, (await hit(PUBLIC, path, { method: 'POST' })).status === 405);
  }

  // سلامتِ سرورِ حساب — همان چیزی که برنامهٔ پمپ سرِ هر ۴۰۴ می‌پرسد
  {
    const r = await hit(PUBLIC, '/api/health');
    const j = JSON.parse(r.text);
    check('GET /api/health به سرورِ حساب می‌رسد', r.status === 200 && j.version === '2.5.5', r.text.slice(0, 100));
    const acao = r.headers.get('access-control-allow-origin');
    check('فقط یک Allow-Origin — مالِ همین پورت، نه آن‌طرف', acao !== null && !String(acao).includes(','), String(acao));
  }

  // ثبت‌نامِ سه‌پله‌ای — بدنه، هدرِ برنامه و IP همه باید برسند
  {
    const body = JSON.stringify({ name: 'حاجی', email: 'h@example.com', password: 'Salam12345', app: 'pump' });
    const r = await hit(PUBLIC, '/api/auth/register/start', {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-app-id': 'tohid-pump-app', cookie: 'panel=SECRET' },
    });
    const j = JSON.parse(r.text);
    check('POST /api/auth/register/start ⇒ ۲۰۱ از سرورِ حساب', r.status === 201, r.text.slice(0, 120));
    check('بدنهٔ JSON دست‌نخورده می‌رسد', j.echo === body, j.echo);
    check('هدرِ X-App-Id می‌رسد', j.appId === 'tohid-pump-app', String(j.appId));
    const last = seen.at(-1);
    check('کوکیِ پنل به سرورِ حساب درز نمی‌کند', last && !last.headers.cookie);
    check('IPِ واقعی در X-Forwarded-For می‌رود', last && typeof last.headers['x-forwarded-for'] === 'string' && last.headers['x-forwarded-for'].length > 0);
  }

  // خطای خودِ سرورِ حساب همان‌طور برمی‌گردد — رمزِ غلط ۴۰۱ است، نه ۵۰۲
  {
    const r = await hit(PUBLIC, '/api/auth/login', {
      method: 'POST', body: JSON.stringify({ email: 'a@b.co', password: 'x', app: 'pump' }),
      headers: { 'content-type': 'application/json' },
    });
    const j = JSON.parse(r.text);
    check('رمزِ غلط ⇒ ۴۰۱ با پیامِ خودِ سرورِ حساب', r.status === 401 && j.error?.code === 'bad_credentials', r.text.slice(0, 120));
  }

  // برنامهٔ دکان و اپِ مدیرش با /api/v1 حرف می‌زنند — همان‌جا می‌روند
  {
    const before = seen.length;
    await hit(PUBLIC, '/api/v1/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    await hit(PUBLIC, '/api/v1/admin/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    const paths = seen.slice(before).map((s) => s.url);
    check('/api/v1/auth/login و /api/v1/admin/login هر دو به سرورِ حساب می‌روند',
      paths.includes('/api/v1/auth/login') && paths.includes('/api/v1/admin/login'), paths.join(' '));
  }

  // رشتهٔ پرسش گم نمی‌شود
  {
    await hit(PUBLIC, '/api/plans?app=pump');
    check('رشتهٔ پرسش می‌رسد', seen.at(-1)?.url === '/api/plans?app=pump', seen.at(-1)?.url);
  }

  // پنلِ مدیریتِ سرورِ حساب — همان‌جا که اشتراک داده می‌شود
  {
    const r = await hit(PUBLIC, '/admin/');
    check('GET /admin/ پنلِ مدیریتِ سرورِ حساب را می‌آورد', r.status === 200 && r.text.includes('پنلِ مدیریت'), r.text.slice(0, 80));
  }

  // پشتیبانِ چند مگابایتی جریانی رد می‌شود
  {
    const big = Buffer.alloc(2 * 1024 * 1024, 7);
    const r = await hit(PUBLIC, '/api/me/backups', { method: 'POST', body: big, headers: { 'content-type': 'application/octet-stream' } });
    const j = JSON.parse(r.text);
    check('بدنهٔ ۲ مگابایتی سالم می‌رسد', r.status === 200 && j.bytes === big.length, r.text.slice(0, 80));
  }

  // پیش‌پروازِ CORS — اپِ کارمندان از مرورگر X-App-Id می‌فرستد
  {
    const res = await fetch(`http://127.0.0.1:${PUBLIC}/api/auth/login`, {
      method: 'OPTIONS',
      headers: { origin: 'https://yaqobipump.top', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-app-id' },
    });
    const allow = String(res.headers.get('access-control-allow-headers') || '');
    check('پیش‌پروازِ CORS با X-App-Id پذیرفته می‌شود', res.status === 204 && /x-app-id/i.test(allow), `${res.status} ${allow}`);
    /*
     *  ⛔ و بقیهٔ سرآیندهای قراردادِ ورود و Sync v1. درگاه هر
     *  `access-control-*`ی را که سرورِ حساب بدهد دور می‌ریزد، پس این
     *  فهرست **تنها** چیزی است که مرورگر می‌بیند: سرآیندی که این‌جا
     *  نباشد، هرچقدر هم در `shop/server` مجاز شده باشد، از تونل
     *  «net::ERR_FAILED» می‌گیرد.
     */
    for (const h of ['x-app', 'x-device', 'x-app-version', 'x-request-id', 'idempotency-key', 'x-workspace-id', 'x-branch-id']) {
      check(`پیش‌پرواز ${h} را هم می‌پذیرد`,
        new RegExp(`(^|,\\s*)${h}(\\s*,|$)`, 'i').test(allow), allow);
    }
  }

  /*
   *  ⛔ و «پیش‌پرواز پذیرفت» با «به سرورِ حساب رسید» یکی نیست.
   *
   *  بندِ بالا فقط `Access-Control-Allow-Headers` را می‌سنجد — یعنی آن‌چه
   *  به **مرورگر** گفته می‌شود. ولی درگاه سرآیندها را با یک فهرستِ سفیدِ
   *  جدا (`PASS_HEADERS`) رد می‌کند، و سرآیندی که آن‌جا نباشد بی‌صدا
   *  **دور ریخته می‌شود**: درخواست ۲۰۰ می‌گیرد و سرورِ حساب هویتِ دستگاه
   *  را اصلاً نمی‌بیند. بدترین شکلِ خرابی، چون هیچ خطایی هیچ‌جا نیست.
   *
   *  این‌ها را خودِ سرورِ حساب می‌خواند:
   *    x-app · x-device · x-request-id ⇒ routes/app-auth.js (ورودِ کدِ ایمیلی)
   *    x-app · x-device               ⇒ routes/errors.js · lib/sync-v1-live.js
   *    x-app                          ⇒ lib/sync-v1-auth.js
   *    idempotency-key                ⇒ routes/data.js (شناسهٔ عملیات)
   */
  console.log('\n── سرآیندهای قرارداد واقعاً می‌رسند، نه فقط اعلام می‌شوند ──');
  {
    const sent = {
      'content-type': 'application/json',
      'x-app': 'shop',
      'x-app-id': 'tohid-shop-app',
      'x-device': 'dastgah-e-azmoon',
      'x-app-version': '2.8.1',
      'x-app-platform': 'web',
      'x-request-id': 'req-42',
      'idempotency-key': 'op-42',
      'x-workspace-id': 'workspace-example',
      'x-branch-id': 'branch-example',
    };
    await hit(PUBLIC, '/api/auth/register/start', { method: 'POST', body: '{}', headers: sent });
    const got = (seen.at(-1) || {}).headers || {};
    for (const h of Object.keys(sent)) {
      if (h === 'content-type') continue;
      check(`${h} به سرورِ حساب می‌رسد`, got[h] === sent[h], `${h}=${got[h] === undefined ? 'نرسید' : got[h]}`);
    }
  }

  /*
   *  ⛔ وب‌هوکِ حساب‌پی از تونل به سرورِ حساب می‌رسد — امضا و بدنهٔ خام دست‌نخورده.
   *
   *  سرورِ حساب (shop `routes/payments-webhook.js`) اعتبار را **فقط** از HMACِ
   *  بدنهٔ خام با سرآیندِ امضا می‌گیرد. درگاهی که سرآیند را دور بریزد یا بدنه را
   *  دوباره بسازد، هر پرداختِ واقعی را ۴۰۱ می‌کند و هیچ خطایی هیچ‌جا دیده نمی‌شود.
   */
  console.log('\n── وب‌هوکِ حساب‌پی: امضا و بدنهٔ خام می‌رسند ──');
  {
    const raw = '{"session_id":"s-1","status":"paid","amount":"150.50"}  \n';
    const sha = crypto.createHash('sha256').update(raw).digest('hex');
    for (const h of ['x-hesab-signature', 'x-signature', 'x-hesabpay-signature']) {
      seen.length = 0;
      await hit(PUBLIC, '/api/payments/webhook/hesabpay/t0k', {
        method: 'POST', body: raw, headers: { 'content-type': 'application/json', [h]: 'sha256=ab12' },
      });
      const got = seen.at(-1) || {};
      check(`${h}: وب‌هوک به سرورِ حساب رسید`, got.url === '/api/payments/webhook/hesabpay/t0k', got.url || 'نرسید');
      check(`${h}: سرآیندِ امضا رسید`, (got.headers || {})[h] === 'sha256=ab12', (got.headers || {})[h] || 'نرسید');
      check(`${h}: بدنهٔ خام بایت‌به‌بایت همان است`, got.sha === sha, `${got.size} بایت`);
    }
    seen.length = 0;
    await hit(PUBLIC, '/api/calendar/holidays?year=1405');
    check('جدولِ تعطیلات (/api/calendar) هم به سرورِ حساب می‌رسد',
      (seen.at(-1) || {}).url === '/api/calendar/holidays?year=1405', (seen.at(-1) || {}).url || 'نرسید');
  }

  /*
   *  ⛔ هر پیشوندی که `apiRouter`ِ سرورِ حساب سوار می‌کند
   *  (`shop/server/src/app.js`) باید از این در رد شود. پیشوندی که در
   *  `ACCOUNT_PREFIXES` نباشد از تونل «not found» می‌گیرد و **هیچ
   *  آزمونی در ریپوی shop آن را نمی‌بیند** — چون آن‌جا سالم است.
   */
  /*
   *  ⛔ و این بند **خودنگهدار** است: فهرستِ سرآیندها را از خودِ پاسخِ
   *  پیش‌پرواز می‌خواند، نه از یک کپیِ دستی. پس هر سرآیندی که فردا به
   *  `Access-Control-Allow-Headers`ِ `src/index.js` اضافه شود، همین‌جا
   *  خودش خواسته می‌شود که به سرورِ حساب هم برسد — و اگر به
   *  `PASS_HEADERS`ِ درگاه اضافه نشده باشد، همین‌جا سرخ می‌شود.
   *
   *  ⚠️ سه‌تا عمداً استثنا هستند: کلیدهای خودِ پنل. این‌ها رازِ همین
   *  سرورند و **نباید** به سرورِ حساب برسند — همان قاعدهٔ کوکی.
   */
  console.log('\n── هر سرآیندی که به مرورگر اعلام می‌شود، واقعاً هم می‌رسد ──');
  {
    const KELIDE_PANEL = ['x-api-key', 'x-read-key', 'x-local-key', 'x-admin-gate'];
    const res = await fetch(`http://127.0.0.1:${PUBLIC}/api/auth/register/start`, {
      method: 'OPTIONS',
      headers: {
        origin: 'https://yaqobipump.top',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    const elan = String(res.headers.get('access-control-allow-headers') || '')
      .split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
    check('پیش‌پرواز فهرستی می‌دهد', elan.length > 0, String(elan));

    for (const h of elan) {
      if (h === 'content-type' || h === 'authorization') continue;
      const sent = { 'content-type': 'application/json', [h]: 'mehr-' + h };
      await hit(PUBLIC, '/api/auth/register/start', { method: 'POST', body: '{}', headers: sent });
      const got = ((seen.at(-1) || {}).headers || {})[h];
      if (KELIDE_PANEL.includes(h)) {
        check(`${h} کلیدِ خودِ پنل است و درز نمی‌کند`, got === undefined, String(got));
      } else {
        check(`${h} به سرورِ حساب می‌رسد`, got === sent[h], got === undefined ? 'نرسید' : String(got));
      }
    }
  }

  console.log('\n── هر پیشوندِ سرورِ حساب از در رد می‌شود ──');
  {
    const PISHVAND = [
      //  ‎terms‎ دیگر پیشوندِ جدا نیست (shop: ‎/api/auth/terms‎ زیرِ ‎auth‎)
      'health', 'ready', 'config', 'plans', 'auth', 'sync', 'errors',
      'location', 'me', 'shop', 'pump', 'events', 'admin', 'license',
      'support', 'visit', 'vip', 'billing', 'portal', 'downloads',
    ];
    for (const pre of PISHVAND) {
      const before = seen.length;
      await hit(PUBLIC, `/api/${pre}/__probe`);
      check(`/api/${pre} به سرورِ حساب می‌رود`, seen.length > before, 'به سرورِ حساب نرفت');
    }
  }

  console.log('\n── مسیرهای خودِ این سرور دست‌نخورده‌اند ──');
  {
    const before = seen.length;
    const health = await hit(PUBLIC, '/api/v1/health');
    const hj = JSON.parse(health.text);
    check('/api/v1/health مالِ همین سرور است', health.status === 200 && hj.service === 'control-center', health.text.slice(0, 80));
    const ping = await hit(PUBLIC, '/api/app/ping');
    check('/api/app/ping مالِ همین سرور است', ping.status !== 404 && ping.status !== 503, `${ping.status}`);
    const cfg = await hit(PUBLIC, '/api/v1/app/config');
    check('/api/v1/app/config مالِ همین سرور است', cfg.status !== 404 && cfg.status !== 503, `${cfg.status}`);
    const st = await hit(PUBLIC, '/api/stations/nope/live?token=x');
    check('/api/stations/… مالِ همین سرور است', st.status !== 503, `${st.status}`);
    const ctl = await hit(PUBLIC, '/api/control/overview');
    check('مرکز فرمان روی پورتِ عمومی همچنان «نبوده» است', ctl.status === 404, `${ctl.status} ${ctl.text.slice(0, 60)}`);
    check('هیچ‌کدام به سرورِ حساب نرفتند', seen.length === before, seen.slice(before).map((s) => s.url).join(' '));
    const idx = JSON.parse((await hit(PUBLIC, '/api')).text);
    check('فهرستِ /api درِ سرورِ حساب را می‌گوید', idx.endpoints.some((e) => String(e.what).includes('سرورِ حساب')));
  }

  console.log('\n── پنلِ خصوصی هیچ تغییری نکرده ──');
  {
    const setup = await hit(PANEL, '/api/auth/setup', {
      method: 'POST', body: JSON.stringify({ username: 'admin', password: 'ControlCenter!2026' }),
      headers: { 'content-type': 'application/json' },
    });
    check('/api/auth/setup روی پورتِ پنل همان پنل است، نه سرورِ حساب',
      setup.status === 200 && !seen.some((s) => s.url === '/api/auth/setup'), `${setup.status} ${setup.text.slice(0, 80)}`);
  }

  console.log('\n── رمزِ غلطِ یک نفر، بقیه را قفل نمی‌کند ──');
  {
    //  ⛔ شمارندهٔ درِ مدیر روی همهٔ پورتِ عمومی نشسته بود و هر ۴۰۱ را شکست
    //  می‌شمرد: بیست رمزِ غلط در ده دقیقه = ۴۲۹ برای کلِ api.<دامنه>.
    let last = 0;
    for (let i = 0; i < 25; i++) {
      const r = await hit(PUBLIC, '/api/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
      last = r.status;
    }
    check('۲۵ رمزِ غلطِ پشتِ سرِ هم ⇒ همچنان ۴۰۱ از سرورِ حساب، نه ۴۲۹', last === 401, String(last));
    const h = await hit(PUBLIC, '/api/v1/health');
    check('و مسیرهای خودِ سرور هم قفل نشدند', h.status === 200, String(h.status));
    const live = await hit(PUBLIC, '/api/stations/nope/live?token=x');
    check('و دادهٔ زندهٔ پمپ هم', live.status !== 429, String(live.status));
    //  ولی خودِ در همان‌قدر سخت‌گیر مانده: بیست کلیدِ غلط ⇒ ۴۲۹
    let gate = 0;
    for (let i = 0; i < 22; i++) {
      const r = await hit(PUBLIC, '/api/admin-gate/control/overview', { headers: { 'x-admin-gate': 'kelide-ghalat-' + i } });
      gate = r.status;
    }
    check('حدسِ کلیدِ درِ مدیر همچنان بعد از بیست تلاش ۴۲۹ می‌گیرد', gate === 429, String(gate));
  }

  console.log('\n── سوکتِ زندهٔ همگام‌سازی از پورتِ عمومی (۱۴۰۵/۰۷/۲۲) ──');
  {
    //  ⛔ پیش از این ‎/api/sync/v1/live‎ به دفترِ سرورِ سایت می‌رفت و کامپیوترِ دیگر
    //  هر تغییر را سی ثانیه بعد می‌دید — سنجهٔ ‎livesync‎ِ ریپوی پمپ گرفتش.
    const upgrade = (p, extra = '') => new Promise((resolve) => {
      const sock = net.connect(PUBLIC, '127.0.0.1');
      let got = Buffer.alloc(0);
      const done = () => { sock.destroy(); resolve(got.toString('latin1')); };
      sock.on('connect', () => sock.write(`GET ${p} HTTP/1.1\r\nHost: api.example\r\nUpgrade: websocket\r\n`
        + 'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n'
        + `Authorization: Bearer pd_test_token_123456789\r\nCookie: hlp_session=secret\r\n${extra}\r\n`));
      sock.on('data', (d) => { got = Buffer.concat([got, d]); if (got.includes(Buffer.from('changed'))) done(); });
      sock.on('error', done);
      setTimeout(done, 3000);
    });
    const before = seenUpgrades.length;
    const txt = await upgrade('/api/sync/v1/live?device_id=pc-1&app=pump');
    check('ارتقا به ‎101‎ و قابِ «changed» از سرورِ حساب می‌رسد',
      txt.startsWith('HTTP/1.1 101') && txt.includes('"changed"'), txt.slice(0, 120));
    const up = seenUpgrades[before];
    check('و همان مسیر و توکن به سرورِ حساب رسید', up?.url === '/api/sync/v1/live?device_id=pc-1&app=pump'
      && up?.headers.authorization === 'Bearer pd_test_token_123456789', JSON.stringify(up?.url));
    check('⛔ کوکی رد نشد', up && up.headers.cookie === undefined, String(up?.headers.cookie));
    check('⛔ ‎access-control-*‎ِ آن‌طرف دور ریخته شد', !/access-control-allow-origin/i.test(txt), txt.slice(0, 200));
    for (const p of ['/api/v1/sync/v1/live', '/api/sync/live']) {
      const t = await upgrade(p);
      check(`${p} هم به سرورِ حساب می‌رسد`, t.startsWith('HTTP/1.1 101'), t.slice(0, 60));
    }
    const n = seenUpgrades.length;
    await upgrade('/api/pump/me');
    check('⛔ ارتقای مسیرِ دیگرِ سرورِ حساب رد نمی‌شود', seenUpgrades.length === n, String(seenUpgrades.length - n));
    for (const so of upSockets) so.destroy();
  }

  console.log('\n── سرورِ حساب خاموش ──');
  {
    fake.closeAllConnections?.();
    await new Promise((r) => fake.close(r));
    const r = await hit(PUBLIC, '/api/auth/login', { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } });
    const j = JSON.parse(r.text);
    check('۵۰۳ با کدِ account_server_down و راهِ درست کردنش',
      r.status === 503 && j.error?.code === 'account_server_down' && /سرورِ حساب/.test(j.error?.message || '') && !/docker/.test(j.error?.message || ''), r.text.slice(0, 160));
    const h = await hit(PUBLIC, '/api/v1/health');
    check('و سرورِ خانگی خودش سالم می‌ماند', h.status === 200, `${h.status}`);
    const ws = await new Promise((resolve) => {
      const sock = net.connect(PUBLIC, '127.0.0.1');
      let got = '';
      sock.on('connect', () => sock.write('GET /api/sync/v1/live HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\n'
        + 'Connection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n'));
      sock.on('data', (d) => (got += d));
      sock.on('close', () => resolve(got));
      sock.on('error', () => resolve(got));
      setTimeout(() => { sock.destroy(); resolve(got); }, 3000);
    });
    check('سوکتِ زنده با سرورِ حسابِ خاموش ⇒ ‎503‎ و بستن، نه آویزان', ws.startsWith('HTTP/1.1 503'), ws.slice(0, 60));
  }
} catch (e) {
  check('خطای غیرمنتظره', false, e.stack || e.message);
} finally {
  server.kill();
  await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {});
}

console.log(`\n${fail ? '❌' : '✅'} ${pass} سبز · ${fail} سرخ`);
if (fail) { console.log(out.slice(-1500)); process.exit(1); }
