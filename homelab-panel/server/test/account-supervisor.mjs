// ---------------------------------------------------------------------------
//  پنل خودش سرورِ حساب را بالا می‌آورد — با shop/server واقعی روی PGlite
//      node test/account-supervisor.mjs
//
//  چرا این آزمون هست: روی کامپیوترِ خانگی (ویندوز، بی داکر و بی PostgreSQL)
//  برنامهٔ پمپ، برنامهٔ دکان و اپِ مدیریت همه یک جمله می‌دیدند: «سرورِ حساب
//  روی سرورِ خانگی روشن نیست… docker compose up -d». این‌جا خودِ پنل بالا
//  می‌آید، سرورِ حسابِ واقعی را به عنوانِ فرزند روشن می‌کند (PGlite در پوشهٔ
//  داده)، و از راهِ پورتِ عمومی — همان چیزی که تونل می‌بیند — ثبت‌نام و ورود و
//  پلِ «پمپ‌ها» با مدیرِ خودساخته سنجیده می‌شود.
//
//  ⚠️ کدِ سرورِ حساب از ACCOUNT_SERVER_DIR (فقط همین سنجه می‌خواندش — CI آن را
//  می‌دهد) یا HLP_ACCOUNT_DIR می‌آید، یا از ریپوی خواهرِ shop کنارِ این ریپو
//  (../shop/server با node_modules). نبودش سنجه را «رد» می‌کند، نه قرمز.
//  ⚠️ خودِ ناظر ریپوی خواهر را خودکار پیدا نمی‌کند (وگرنه هر آزمونی که پنل را
//  بالا می‌آورد یک سرورِ حساب هم روشن می‌کرد)؛ این‌جا صریح داده می‌شود.
// ---------------------------------------------------------------------------
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const candidates = [
  process.env.ACCOUNT_SERVER_DIR,
  process.env.HLP_ACCOUNT_DIR,
  path.resolve(here, '..', '..', 'account-server'),
  path.resolve(here, '..', '..', '..', '..', 'shop', 'server'),
].filter(Boolean);
const ACCOUNT_DIR = candidates.find((d) => fs.existsSync(path.join(d, 'src', 'index.js')) && fs.existsSync(path.join(d, 'node_modules')));

if (!ACCOUNT_DIR) {
  console.log('⚠️  کدِ سرورِ حساب پیدا نشد (HLP_ACCOUNT_DIR یا ../shop/server با node_modules) — این سنجه رد شد.');
  process.exit(0);
}

const PANEL = Number(process.env.TEST_PORT || 4891);
const PUBLIC = PANEL + 1;
const ACCOUNT_PORT = PANEL + 2;
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'acct-sup-'));

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✅' : '❌'} ${name}${ok || !extra ? '' : ' — ' + String(extra).slice(0, 260)}`);
};

const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.js'], {
  env: { ...process.env, HLP_PORT: String(PANEL), HLP_HOST: '127.0.0.1',
         HLP_DATA_DIR: path.join(tmp, 'data'), HLP_SITES_ROOT: path.join(tmp, 'sites'),
         HLP_SITESYNC: '1', HLP_SITESYNC_PORT: String(PUBLIC),
         HLP_TUNNEL: '0', HLP_AI_ENABLED: '0',
         HLP_ACCOUNT_API: `http://127.0.0.1:${ACCOUNT_PORT}`,
         HLP_ACCOUNT_DIR: ACCOUNT_DIR, HLP_ACCOUNT_AUTOSTART: '1',
         HLP_ACCOUNT_ADMIN_USER: '', HLP_ACCOUNT_ADMIN_PASSWORD: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => (out += d));
server.stderr.on('data', (d) => (out += d));

const hit = async (port, p, { method = 'GET', body, headers = {} } = {}) => {
  const res = await fetch(`http://127.0.0.1:${port}${p}`, {
    method, headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* غیرِ JSON */ }
  return { status: res.status, json, text };
};

try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`http://127.0.0.1:${PANEL}/health`)).ok) break; } catch { /* هنوز */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  await hit(PANEL, '/api/auth/setup', { method: 'POST', body: { username: 'admin', password: 'Sup-1405-test' } });
  const login = await hit(PANEL, '/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'Sup-1405-test' } });
  const auth = { Authorization: `Bearer ${login.json?.token}` };
  check('ورود به پنل', Boolean(login.json?.token));

  console.log('\n── سرورِ حساب با پنل بالا می‌آید ──');
  let health = null;
  for (let i = 0; i < 160; i++) {
    const h = await hit(PUBLIC, '/api/health').catch(() => null);
    if (h?.status === 200 && h.json?.server === 'online') { health = h; break; }
    await new Promise((r) => setTimeout(r, 500));
  }
  check('از پورتِ عمومی، /api/health سرورِ حسابِ واقعی را می‌دهد', !!health, out.slice(-1200));
  //  ⛔ سرورِ حساب (ریپوی shop، دستهٔ ۶۳ ِ «هیچ جزئیاتِ فنی در صفحه») نسخهٔ خودش را دیگر به اینترنت نمی‌دهد:
  //  ‎/api/health‎ ِ عمومی فقط «آنلاین/وصل» است. نسخه را ناظرِ پنل از ‎package.json‎ ِ خودِ بسته می‌خواند، نه از درِ عمومی.
  check('⛔ و درِ عمومیِ ‎/api/health‎ نسخهٔ سرورِ حساب را لو نمی‌دهد', health?.json && !('version' in health.json), JSON.stringify(health?.json));
  check('دیتابیسش وصل است (PGlite)', health?.json?.database === 'connected');
  check('پوشهٔ دیتابیس داخلِ پوشهٔ دادهٔ پنل ساخته شد', fs.existsSync(path.join(tmp, 'data', 'account-server', 'pg')));
  const secrets = path.join(tmp, 'data', 'account-server', 'secrets.json');
  check('رازها یک‌جا و فقط‌خواندنیِ صاحبِ سرور', fs.existsSync(secrets) && (process.platform === 'win32' || (fs.statSync(secrets).mode & 0o077) === 0));

  console.log('\n── وضعیت از پنل ──');
  const st = await hit(PANEL, '/api/account-server/status', { headers: auth });
  check('ناظر می‌گوید نصب هست، روشن است و بالاست', st.json?.installed && st.json?.running && st.json?.up, JSON.stringify(st.json));
  check('راه‌انداز PGlite است', st.json?.driver === 'pglite');
  /*
   *  ⛔ (۱.۵۰.۶۲، ۶-۴) رمزِ ارشد دیگر در وضعیت نیست — فقط «تنظیم هست» و نام.
   *  خودِ رمز را مالکِ اصلی با نشستِ تازه از `admin-password/reveal` می‌بیند.
   */
  check('نامِ مدیرِ سرورِ حساب دیده می‌شود (خودساخته) و «رمز تنظیم هست»',
    st.json?.admin?.username === 'admin' && st.json?.admin?.passwordSet === true && st.json?.admin?.source === 'managed', JSON.stringify(st.json?.admin));
  check('⛔ ولی خودِ رمز در پاسخِ وضعیت نیست', st.json?.admin && !('password' in st.json.admin), JSON.stringify(st.json?.admin));
  const rev = await hit(PANEL, '/api/account-server/admin-password/reveal', { method: 'POST', body: {}, headers: auth });
  check('مالک (نشستِ تازه) رمز را یک بار می‌بیند', rev.status === 200 && (rev.json?.password || '').length >= 12, `${rev.status} ${rev.text.slice(0, 120)}`);
  //  و همان نام و رمز واقعاً درِ مدیرِ سرورِ حساب را باز می‌کند — از راهِ درگاه، مثلِ اپِ مدیریت
  const adminLogin = await hit(PUBLIC, '/api/admin/login', { method: 'POST', body: { username: rev.json?.username, password: rev.json?.password } });
  check('با همان نام و رمز، ورودِ مدیر به سرورِ حساب از پورتِ عمومی ۲۰۰ است', adminLogin.status === 200 && !!(adminLogin.json?.token || adminLogin.json?.accessToken), `${adminLogin.status} ${adminLogin.text.slice(0, 200)}`);
  check('ایمیلِ کدها این‌جا تنظیم نیست، پس mail=false', st.json?.mail === false);
  const noAuth = await hit(PANEL, '/api/account-server/status');
  check('بی ورود بسته است', noAuth.status === 401);
  const pub = await hit(PUBLIC, '/api/account-server/status');
  check('روی پورتِ عمومی نیست', pub.status === 404 || pub.status === 401, String(pub.status));

  console.log('\n── همان راهی که برنامه‌ها می‌روند: ثبت‌نام و ورود از راهِ درگاه ──');
  const start = await hit(PUBLIC, '/api/auth/register/start', {
    method: 'POST', body: { email: 'sup-test@example.com', password: 'Sup!12345', name: 'سنجه', app: 'pump' },
    headers: { 'X-App-Id': 'tohid-pump-app' },
  });
  check('ثبت‌نام بدون ارسال ایمیل، خطای تحویل می‌دهد', start.status === 502 && start.json?.error?.code === 'delivery_failed', `${start.status} ${start.text.slice(0, 200)}`);
  const bad = await hit(PUBLIC, '/api/auth/login', { method: 'POST', body: { email: 'nobody@example.com', password: 'Wrong!12345', app: 'pump' } });
  check('ورودِ غلط ۴۰۱ِ خودِ سرورِ حساب است، نه ۵۰۳ِ درگاه', bad.status === 401 && bad.json?.error?.code, `${bad.status} ${bad.text.slice(0, 200)}`);

  console.log('\n── پلِ «پمپ‌ها» با مدیرِ خودساخته وارد می‌شود ──');
  const cs = await hit(PANEL, '/api/stations-admin/cloud/status', { headers: auth });
  check('linked و auto بی هیچ تنظیمِ دستی', cs.json?.linked === true && cs.json?.auto === true && cs.json?.local === true, JSON.stringify(cs.json));
  const stats = await hit(PANEL, '/api/stations-admin/cloud/stats', { headers: auth });
  check('آمارِ پمپ‌ها از سرورِ حسابِ واقعی آمد', stats.status === 200 && typeof stats.json?.stats?.stations === 'number', `${stats.status} ${stats.text.slice(0, 200)}`);
  const users = await hit(PANEL, '/api/stations-admin/cloud/users?limit=5', { headers: auth });
  check('حساب‌های پمپ هم', users.status === 200, `${users.status} ${users.text.slice(0, 200)}`);
  //  دفترِ یکپارچه (۶-۷) دفترِ خودِ سرورِ حسابِ واقعی را هم می‌خواند
  const ua = await hit(PANEL, '/api/audit?source=account&limit=20', { headers: auth });
  check('دفترِ یکپارچه به دفترِ سرورِ حسابِ واقعی رسید', ua.status === 200 && ua.json?.sources?.account?.ok === true && (ua.json?.rows || []).length > 0
    && (ua.json?.rows || []).every((r) => r.source === 'account' && typeof r.at === 'number'), `${ua.status} ${ua.text.slice(0, 300)}`);
  const all = await hit(PANEL, '/api/audit?source=all&limit=200', { headers: auth });
  check('و «هر سه دفتر» ردیفِ پنل (نمایشِ رمز) و سرورِ حساب را با هم دارد',
    all.status === 200 && all.json.rows.some((r) => r.action === 'account.admin_password.reveal')
    && all.json.sources?.panel?.ok && all.json.sources?.account?.ok, `${all.status} ${all.text.slice(0, 300)}`);
  const adminPanel = await hit(PUBLIC, '/admin/');
  check('پنلِ مدیریتِ سرورِ حساب از پورتِ عمومی می‌آید', adminPanel.status === 200 && /<html/i.test(adminPanel.text), String(adminPanel.status));

  console.log('\n── عیب‌یابی ──');
  const diag = await hit(PANEL, '/api/diagnostics', { headers: auth });
  const row = (diag.json?.checks || []).find((c) => c.key === 'accountServer');
  /*
   *  ⛔ **«روشن است» سبز نیست** (از ۱۴۰۵/۰۷/۰۷). این سنجه تا دیروز `good`
   *  می‌خواست — و همان یک حرفِ سبز، بزرگ‌ترین بن‌بستِ این سامانه را پنهان
   *  می‌کرد: بی رباتِ ایمیل، کدِ شش‌رقمیِ ثبت‌نام و ورود ساخته می‌شود و به
   *  دستِ هیچ‌کس نمی‌رسد (نه ایمیل، نه در پاسخ، نه در لاگ)، و اکنون
   *  `register/start` خطای تحویل می‌دهد. شرحِ کامل در `routes/diagnostics.js`.
   *
   *  ⚠️ این‌جا SMTP تنظیم نیست، پس حالِ **درست** همان `warn` است — با نسخه،
   *  و با دلیلی که کارِ بعدیِ صاحبِ سرور را می‌گوید.
   */
  check('ردیفِ سرورِ حساب: بی رباتِ ایمیل هشدار می‌دهد، نه سبزِ دروغ',
    row?.state === 'warn' && /نسخهٔ/.test(row?.value || '') && /ایمیل/.test(row?.value || ''),
    JSON.stringify(row));
  check('و دلیلش می‌گوید کد به دستِ کسی نمی‌رسد',
    /به دستِ هیچ‌کس نمی‌رسد/.test(row?.hint || ''), String(row?.hint).slice(0, 140));

  console.log('\n── تحویل پیام ثبت‌نام ──');
  const messages = [];
  const mailbox = createServer(async (req, res) => {
    const body = [];
    for await (const part of req) body.push(part);
    messages.push(JSON.parse(Buffer.concat(body).toString('utf8')));
    res.writeHead(200, { 'content-type': 'application/json' }).end('{"accepted":true}');
  });
  await new Promise((resolve, reject) => mailbox.once('error', reject).listen(0, '127.0.0.1', resolve));
  try {
    const token = adminLogin.json.token || adminLogin.json.accessToken;
    const mail = await hit(PUBLIC, '/api/admin/email', { method: 'PUT', headers: { Authorization: 'Bearer ' + token },
      body: { provider: 'api', from: 'server@example.test', url: 'http://127.0.0.1:' + mailbox.address().port + '/messages' } });
    check('تنظیم سرویس تحویل محلی', mail.status === 200, String(mail.status));
    const address = 'supervisor-mail@example.test';
    const delivered = await hit(PUBLIC, '/api/auth/register/start', {
      method: 'POST', headers: { 'X-App-Id': 'tohid-pump-app' },
      body: { email: address, password: 'Sup!12345', name: 'سنجه', app: 'pump' },
    });
    check('ثبت‌نام موفق و تحویل کد شش‌رقمی به گیرنده', [200, 201].includes(delivered.status)
      && messages.some(m => m.to?.includes(address) && /[0-9]{6}/.test(m.text)), String(delivered.status));
  } finally {
    await new Promise(resolve => mailbox.close(resolve));
  }

  console.log('\n── سرورِ حساب می‌افتد و پنل برش می‌گرداند ──');
  const pid = st.json?.pid;
  process.kill(pid, 'SIGKILL');
  let back = null;
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 500));
    const s2 = await hit(PANEL, '/api/account-server/status', { headers: auth });
    if (s2.json?.running && s2.json?.up && s2.json?.pid !== pid) { back = s2.json; break; }
  }
  check('پروسهٔ تازه با pidِ تازه بالا آمد و جواب می‌دهد', !!back, out.slice(-600));
  check('شمارِ افتادن‌ها ثبت شد', (back?.restarts || 0) >= 1);
  const again = await hit(PUBLIC, '/api/health');
  check('و درگاه دوباره به آن می‌رسد', again.status === 200 && again.json?.server === 'online');
  const still = await hit(PANEL, '/api/stations-admin/cloud/stats', { headers: auth });
  check('پل هم بی دخالت دوباره وارد می‌شود (همان رازها، همان مدیر)', still.status === 200, `${still.status} ${still.text.slice(0, 200)}`);

  console.log('\n── حالتِ «سرورِ حساب هنوز بالا نیامده» پیامِ درست دارد ──');
  const stop = await hit(PANEL, '/api/account-server/stop', { method: 'POST', headers: auth });
  check('خاموش شد', stop.json?.ok === true);
  await new Promise((r) => setTimeout(r, 1500));
  const down = await hit(PUBLIC, '/api/auth/login', { method: 'POST', body: { email: 'x@example.com', password: 'Wrong!12345' } });
  check('۵۰۳ِ account_server_down — بی «docker compose»', down.status === 503 && down.json?.error?.code === 'account_server_down' && !/docker/.test(down.json?.error?.message || ''), `${down.status} ${down.text.slice(0, 260)}`);
  const restart = await hit(PANEL, '/api/account-server/start', { method: 'POST', headers: auth });
  check('دوباره روشن می‌شود', restart.json?.ok === true, JSON.stringify(restart.json));
} finally {
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 1500));
  await fsp.rm(tmp, { recursive: true, force: true });
}

console.log(`\n${pass} سبز، ${fail} سرخ`);
if (fail) { console.log(out.slice(-4000)); process.exit(1); }
