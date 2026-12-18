// ---------------------------------------------------------------------------
//  هم‌خوانیِ نقش در پلِ سرورِ حساب — برای **همهٔ** مسیرهای پل، از روی خودِ کدِ سرورِ حساب
//      node test/bridge-roles.mjs            (ACCOUNT_SERVER_DIR=…/shop/server)
//
//  ممیزیِ پنلِ مرکزیِ مالک (`docs/OWNER-CONSOLE-AUDIT-fa.md` §۵-S3 و §۶-۸):
//  پل (`/api/account-admin/*` و `/api/stations-admin/cloud/*`) با حسابِ **ارشدِ** سرورِ حساب حرف
//  می‌زند، پس مرزِ نقش فقط در پنل است. سه جا جا افتاده بود (#109) و هر سه را آزمون‌هایی گرفتند که
//  مسیر به مسیر دستی نوشته شده بودند — یعنی مسیرِ تازهٔ فردا بی‌صدا از زیرشان رد می‌شد.
//
//  این سنجه دستی نیست:
//    ۱) جدولِ نقشِ سرورِ حساب را از **سورسِ خودش** می‌خواند (`src/app.js` ⇒ `routes/admin*.js`، هر
//       `requireSuperAdmin` روی هر مسیر، به ترتیبِ سوار شدن — همان «نخستین تطابق»ِ express).
//    ۲) فهرستِ مسیرهای پل را از **خودِ روترهای پنل** می‌گیرد (`router.stack`)، نه از یک کپی.
//    ۳) هر مسیرِ پل را با نقشِ admin می‌زند و می‌بیند **واقعاً** کدام مسیرِ سرورِ حساب صدا زده شد
//       (سرورِ حسابِ ساختگیِ ضبط‌کننده)؛ بعد همان را با operator و viewer.
//
//  قاعده‌ها (هر کدام یک بند):
//    ⛔ مقصدِ «فقط ارشد» ⇒ operator و viewer ۴۰۳ می‌گیرند و **هیچ** درخواستی به سرورِ حساب نمی‌رسد.
//    ⛔ viewer هیچ نوشتنی (غیرِ GET) به سرورِ حساب نمی‌رساند — جز فهرستِ کوتاه و دلیل‌دارِ `VIEWER_POST`.
//    ⛔ هر مقصدی که پل صدا می‌زند روی سرورِ حساب **هست** — جز مسیرهای فاز ۳ که پشتِ سنجشِ «توانایی»اند.
//    ⛔ هر مسیرِ پل دستِ‌کم یک مقصد دارد (وگرنه سنجه کورش است) — جز `LOCAL`ِ دلیل‌دار.
//  ⚠️ تنگ‌تر بودنِ پنل (admin در برابرِ مدیرِ عادیِ آن‌جا) مجاز است و سنجیده نمی‌شود.
//  ⚠️ بی کدِ سرورِ حساب (ACCOUNT_SERVER_DIR / HLP_ACCOUNT_DIR / ../shop/server) «رد شد» — نه سبز.
//     در CI همان کلونِ `vil3ntec-it/shop` است (`ci.yml`).
// ---------------------------------------------------------------------------
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SHOP = [
  process.env.ACCOUNT_SERVER_DIR,
  process.env.HLP_ACCOUNT_DIR,
  path.resolve(here, '..', '..', '..', '..', 'shop', 'server'),
].filter(Boolean).find((d) => fs.existsSync(path.join(d, 'src', 'app.js')) && fs.existsSync(path.join(d, 'src', 'routes', 'admin.js')));

if (!SHOP) {
  console.log('⚠️  کدِ سرورِ حساب پیدا نشد (ACCOUNT_SERVER_DIR، HLP_ACCOUNT_DIR یا ../shop/server) — این سنجه رد شد، نه سبز.');
  process.exit(0);
}

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? '✅' : '❌'} ${name}${ok || !extra ? '' : ' — ' + String(extra).slice(0, 1500)}`);
};

/* ───────────────────── ۱) جدولِ نقشِ سرورِ حساب، از سورس ───────────────────── */

const read = (rel) => fs.readFileSync(path.join(SHOP, 'src', rel), 'utf8');
//  توضیح‌ها بیرون، تا کدِ توضیح‌شده (مثلاً یک مسیرِ کنارگذاشته) خوانده نشود
//  اول توضیحِ تک‌خطی، بعد بلوکی: «`/shop/*`» درونِ یک توضیحِ ‎//‎ (app.js ِ سرورِ حساب، شعبه‌ها) آغازِ بلوک خوانده می‌شد و تا ‎*/‎ ِ
//  بعدی همه‌چیز — از جمله ‎api.use('/admin/trust', …)‎ — از جدولِ نقش می‌افتاد
const bare = (src) => src.replace(/(^|[^:'"`\\/*])\/\/[^\n]*/g, '$1').replace(/\/\*[\s\S]*?\*\//g, '');
const join = (a, b) => (`${a}${b === '/' ? '' : b}`) || '/';

const unparsed = [];
const shopRoutes = [];   // به ترتیبِ سوار شدن: { method, path, superOnly, file }

/** `${prefix}`ِ حلقهٔ `for (const [prefix, app] of [['/a', …], ['/b', …]])` ⇒ هر دو */
function expand(src, p) {
  const loop = /for\s*\(\s*const\s*\[\s*(\w+)\s*,[^\]]*\]\s*of\s*(\[[\s\S]*?\]\s*\])\s*\)/.exec(src);
  if (!loop || !p.includes(`\${${loop[1]}}`)) return null;
  const firsts = [...loop[2].matchAll(/\[\s*'([^']+)'/g)].map((m) => m[1]);
  const out = firsts.map((x) => p.replaceAll(`\${${loop[1]}}`, x));
  return out.some((x) => x.includes('${')) ? null : out;
}

function routesOf(rel, prefix, seen = new Set()) {
  if (seen.has(rel + prefix)) return;
  seen.add(rel + prefix);
  const src = bare(read(rel));
  let fileSuper = false;
  for (const m of src.matchAll(/\brouter\.(get|post|put|patch|delete|use)\(\s*(?:(['`])([^'`]*)\2\s*,?)?/g)) {
    const verb = m[1];
    const p = m[3];
    const rest = src.slice(m.index + m[0].length, m.index + m[0].length + 600);
    if (verb === 'use') {
      if (p === undefined) {
        if (/^\s*requireSuperAdmin\b/.test(rest)) fileSuper = true;
        continue;
      }
      //  هر `require` ِ پشتِ سرِ هم در همان ‎router.use‎ (مثلِ ‎'/shops/:id', require('./admin-shop-state'), require('./admin-access-grants'), …‎)
      //  — پیش‌تر فقط نخستین خوانده می‌شد و درهای دوم و سوم بی‌صدا از جدولِ نقش می‌افتادند (۱.۵۰.۹۶)
      for (const sub of rest.match(/^(?:\s*require\(\s*'\.\/[a-z0-9-]+'\s*\)\s*,?)+/)?.[0].matchAll(/require\(\s*'\.\/([a-z0-9-]+)'\s*\)/g) || []) {
        routesOf(`routes/${sub[1]}.js`, join(prefix, p), seen);
      }
      continue;
    }
    if (p === undefined) { unparsed.push(`${rel}: ${m[0]}`); continue; }
    const head = rest.split(/\basync\b|\bwrap\(|\(\s*req\s*,|\bfunction\b/)[0];
    //  `requireFinanceWriter` (مالیِ مرکزی، ماژولِ ۴.۵): مالی/ارشد — تنگ‌تر از مدیرِ عادی ⇒ در پنل هم admin
    const superOnly = fileSuper || /\b(requireSuperAdmin|requireFinanceWriter)\b/.test(head);
    const paths = p.includes('${') ? expand(src, p) : [p];
    if (!paths) { unparsed.push(`${rel}: ${p}`); continue; }
    for (const pp of paths) shopRoutes.push({ method: verb.toUpperCase(), path: join(prefix, pp), superOnly, file: rel });
  }
}

{
  const app = bare(read('app.js'));
  for (const m of app.matchAll(/\bapi\.use\(\s*'(\/admin[^']*)'\s*,\s*require\(\s*'\.\/routes\/([a-z0-9-]+)'\s*\)\s*\)/g)) {
    routesOf(`routes/${m[2]}.js`, `/api${m[1]}`);
  }
}
const toRe = (p) => new RegExp(`^${p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]\w*/g, '[^/]+')}/?$`);
for (const r of shopRoutes) r.re = toRe(r.path);
const shopRoleOf = (method, p) => shopRoutes.find((r) => r.method === method && r.re.test(p)) || null;

console.log(`\n── جدولِ نقشِ سرورِ حساب (${path.relative(process.cwd(), SHOP) || SHOP}) ──`);
check(`مسیرهای مدیرِ سرورِ حساب از سورس خوانده شد (${shopRoutes.length} مسیر، ${shopRoutes.filter((r) => r.superOnly).length} فقط ارشد)`,
  shopRoutes.length > 150 && shopRoutes.filter((r) => r.superOnly).length > 30, `${shopRoutes.length}`);
check('هیچ تعریفِ مسیری خوانده‌نشده نماند', unparsed.length === 0, unparsed.join(' · '));
//  لنگرهای شناخته — اگر خواندنِ سورس جایی بلغزد، همین‌جا سرخ می‌شود، نه بی‌صدا سبز
for (const [method, p, want] of [
  ['POST', '/api/admin/sync/conflicts/x/restore', true],
  ['GET', '/api/admin/sync/status', false],
  ['GET', '/api/admin/release/beta', true],
  ['POST', '/api/admin/pump/subscriptions/x/permanent', true],
  ['POST', '/api/admin/subscriptions/x/discount', true],
  ['POST', '/api/admin/pump/vip-codes', true],
  ['POST', '/api/admin/sms/test', true],
  ['POST', '/api/admin/email/test', false],
  ['GET', '/api/admin/shops/x/staff-codes', false],
  ['POST', '/api/admin/shops/x/staff-codes/reveal', true],
  //  ABUSE-01: خواندنِ پرونده از shop ‎claude/e-rows-25s‎ (‎trust-read.v1‎) برای هر نقشِ خواننده است ⇒ لنگر همان نوشتنِ همیشه‌ارشد
  ['POST', '/api/admin/trust/cases/x/decide', true],
  //  ۱.۵۰.۷۵ (ممیزی §۳-۴): کارکنان/دستگاه و بانکِ عکس
  ['GET', '/api/admin/shops/x/staff-perms', false],
  ['POST', '/api/admin/shops/x/staff-perms/devices/d1/disable', true],
  ['GET', '/api/admin/image-bank/review', false],
  ['POST', '/api/admin/image-bank/images/x/approve', true],
  ['POST', '/api/admin/image-bank/images/x/search', true],
  //  ۱.۵۰.۸۰ (S11، «هم‌ترازی»): نوشتنِ کانالِ آزمایشی و دانلود فقط ارشد؛ مصرفِ پیام و فهرستِ پشتیبانِ حساب مدیر؛
  //  حذفِ پشتیبانِ حساب فقط ارشد (پل نمی‌زندش — تصمیمِ مالک)
  ['PUT', '/api/admin/release/beta', true],
  ['PUT', '/api/admin/downloads', true],
  ['GET', '/api/admin/system/notify-usage', false],
  ['GET', '/api/admin/accounts/shop/x/backups', false],
  ['DELETE', '/api/admin/accounts/shop/x/backups/b1', true],
  //  ۱.۵۱.۲: کلیدِ پوش فقط ارشد؛ خواندنِ حالِ پوشیده مدیر
  ['PUT', '/api/admin/push', true],
  ['GET', '/api/admin/push', false],
]) {
  const r = shopRoleOf(method, p);
  check(`لنگر: ${method} ${p} ⇒ ${want ? 'فقط ارشد' : 'مدیر'}`, Boolean(r) && r.superOnly === want, r ? `${r.file} ${r.path} super=${r.superOnly}` : 'پیدا نشد');
}

/* ───────────────────── ۲) مسیرهای پل، از خودِ روترهای پنل ───────────────────── */

const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'bridge-roles-'));
process.env.HLP_DATA_DIR = path.join(tmp, 'unit');
process.env.HLP_ACCOUNT_API = '0';
const accountAdmin = (await import('../src/routes/account-admin.js')).default;
//  مالیِ مرکزی (ماژولِ ۴.۵) روترِ خودش را دارد و زیرِ ‎/console/finance‎ ِ همان پل سوار است
const accountFinance = (await import('../src/modules/shop/routes/account-finance.js')).default;
const { adminRouter: stationsAdmin } = await import('../src/routes/stations.js');
const listOf = (router, base, keep = () => true) => router.stack
  .filter((l) => l.route && keep(l.route.path))
  .flatMap((l) => Object.keys(l.route.methods).filter((x) => x !== '_all').map((m) => ({ method: m.toUpperCase(), path: l.route.path, base })));
const BRIDGE = [
  ...listOf(accountAdmin, '/api/account-admin'),
  ...listOf(accountFinance, '/api/account-admin/console/finance'),
  ...listOf(stationsAdmin, '/api/stations-admin', (p) => p.startsWith('/cloud/')),
];

/*
 *  مسیرهای پل که در این سنجه هیچ درخواستی به مسیرهای مدیرِ سرورِ حساب نمی‌زنند — با دلیل.
 *  ⚠️ سنجیده می‌شود که واقعاً نمی‌زنند؛ پلِ پنهان این‌جا جا نمی‌شود.
 */
const LOCAL = new Map([
  ['GET /api/stations-admin/cloud/status', 'حالِ اتصالِ خودِ پنل (گاوصندوق/ورودِ خودکار)'],
  ['POST /api/stations-admin/cloud/forget', 'پاک کردنِ توکنِ ذخیره‌شده در گاوصندوقِ پنل'],
  ['GET /api/stations-admin/cloud/mirror', 'حالِ آینهٔ محلی روی دیسکِ پنل'],
  ['POST /api/stations-admin/cloud/login', 'فقط ‎POST /api/admin/login‎ (ورودِ خودِ مدیر با نام و رمز؛ admin ِ پنل) — مسیرِ نقش‌دار نیست'],
  ['POST /api/stations-admin/cloud/mirror', 'با HLP_STATIONS=0 خاموش است (۵۰۳)؛ همان خواندنی‌های `cloudCall` را می‌زند که مسیرهای GETِ ‎/cloud/*‎ همین‌جا سنجیده‌اند'],
  //  چسبِ فاز ۳ — کلیدِ سرویس: بی کلیدِ ذخیره‌شده (همین سنجه) چیزی به سرورِ حساب نمی‌رود؛ با کلید هم فقط مالکِ
  //  admin (‎ownerOnly‎ + احرازِ دوباره) — مرزش را `account-admin.mjs` بند به بند می‌سنجد
  ['GET /api/account-admin/console/service-key', 'حالِ کلیدِ ذخیره‌شدهٔ خودِ پنل؛ بی کلید هیچ پرسشی به سرورِ حساب نمی‌رود (فقط admin)'],
  ['POST /api/account-admin/console/service-key/revoke', 'بی کلیدِ ذخیره‌شده ۴۰۴ ِ محلی؛ با کلید فقط مالک + رمز ⇒ درِ ابطالِ «فقط ارشد» (account-admin.mjs)'],
  //  پوستهٔ کنسول: فهرستِ ماژول‌ها از `console/modules.js` ِ خودِ پنل — بی هیچ پرسشی از سرورِ حساب
  ['GET /api/account-admin/console/modules', 'فهرستِ ماژول‌های همین نقش از فهرستِ خودِ پنل (console/modules.js)'],
  //  ماژول‌های عملیات: انتخابِ نوعِ هشدار برای رباتِ تلگرامِ مالک — فقط تنظیمِ خودِ پنل (‎console-ops.mjs‎)
  ['GET /api/account-admin/console/ops/alerts/telegram', 'نوع‌های برگزیدهٔ هشدار برای رباتِ مالک و حالِ ربات — تنظیمِ خودِ پنل'],
  ['PUT /api/account-admin/console/ops/alerts/telegram', 'ذخیرهٔ همان انتخاب در تنظیماتِ پنل (فقط admin)'],
  //  ۱.۵۱.۱: «حالتِ تغییر» ِ پرچم‌ها — فقط ستونِ نشستِ خودِ پنل (‎sessions.sudo_*‎)؛ رمز هرگز به سرورِ حساب نمی‌رود (‎console-flags-batch.mjs‎)
  ['GET /api/account-admin/console/flags/sudo', 'حالِ پنجرهٔ «حالتِ تغییر» ِ همین نشست — از پایگاهِ پنل (فقط admin)'],
  ['POST /api/account-admin/console/flags/sudo', 'باز کردنِ همان پنجره با رمز (و کدِ) پنل — احرازِ دوبارهٔ خودِ پنل (فقط admin)'],
  ['DELETE /api/account-admin/console/flags/sudo', 'بستنِ همان پنجره (فقط admin)'],
]);

/*
 *  مقصدهای **عمومیِ** سرورِ حساب (بیرون از ‎/api/admin‎، بی نشستِ مدیر) — نقشی ندارند که بسنجیم.
 */
const PUBLIC_UP = new Map([
  ['GET /api/pump/plans', 'پلن و قیمتِ عمومیِ پمپ — همان چیزی که برنامهٔ پمپ بی ورود می‌خواند'],
  //  ۱.۵۰.۸۰: نشانیِ دانلود و آخرین نسخه (‎portal.downloadsOf‎) — همان که پورتال و SDK بی ورود می‌خوانند؛ درِ خواندنیِ مدیر ندارد
  ['GET /api/downloads', 'نشانیِ دانلود و نسخهٔ هر برنامه — همان چیزی که پورتال و SDK بی ورود می‌خوانند'],
]);

/*
 *  POSTهایی که viewer می‌زند و به سرورِ حساب هم می‌رسند — فقط «نگاه»، با دلیل.
 *  ⛔ این فهرست جای «آزمون»ی که می‌فرستد نیست (ایمیل/پیامک/اعلانِ آزمایشی) — #109.
 */
const VIEWER_POST = new Map([
  ['POST /api/admin/notices/:id/preview', 'فقط متنِ اعلان را برای دیدن می‌سازد؛ نه می‌فرستد نه ذخیره می‌کند'],
]);

/*
 *  مقصدهای فاز ۳ (ریپوی shop) — هنوز روی سرورِ حساب نیستند؛ پل فقط وقتی صدایشان می‌زند که سرورِ حساب
 *  توانایی‌اش را در ‎GET /api/admin/me‎ (`capabilities`) اعلام کند. روزی که آمدند، نقششان هم مثلِ بقیه
 *  سنجیده می‌شود (این فهرست فقط «نبودن» را می‌بخشد، نه نقش را).
 */
const PHASE3 = ['GET /api/admin/shops/:id/health', 'GET /api/admin/shops/:id/holds', 'POST /api/admin/shops/:id/holds',
  'POST /api/admin/shops/:id/holds/:holdId/lift', 'GET /api/admin/flags', 'GET /api/admin/flags/history',
  'POST /api/admin/service-keys', 'POST /api/admin/service-keys/:id/revoke',
  //  پوستهٔ کنسول (shop، شاخهٔ claude/console-shell-api): `admin-sessions.v1` و `search.v1`
  'GET /api/admin/admins/:id/sessions', 'POST /api/admin/admins/:id/sessions/revoke', 'GET /api/admin/search',
  //  نوشتنِ پرچم (‎flags.v1‎ ِ #597) — پوسته فقط با همان توانایی صدایش می‌زند
  'PUT /api/admin/flags', 'DELETE /api/admin/flags',
  //  ۴.۶ و ۴.۷ (shop: claude/console-market-api) — پشتِ `market-admin.v1` و `delivery-watch.v1`
  'GET /api/admin/market/overview', 'GET /api/admin/market/sellers', 'GET /api/admin/market/orders',
  'GET /api/admin/market/commission', 'GET /api/admin/market/history', 'GET /api/admin/delivery/overview',
  'GET /api/admin/delivery/queue', 'GET /api/admin/delivery/events', 'GET /api/admin/delivery/connectivity',
  'GET /api/admin/delivery/report', 'GET /api/admin/delivery/thresholds', 'PUT /api/admin/delivery/thresholds',
  //  ماژول‌های عملیات (shop ‎claude/console-ops-api‎) و انتشارِ مرحله‌ایِ OPS-01 (shop #559) — پشتِ ‎ops.v1‎ و ‎release-stage.v1‎
  'GET /api/admin/ops/releases', 'GET /api/admin/ops/health', 'GET /api/admin/ops/integrations', 'GET /api/admin/ops/incidents',
  'GET /api/admin/ops/incidents/:id', 'POST /api/admin/ops/incidents/:id/status', 'POST /api/admin/ops/incidents/:id/priority',
  'POST /api/admin/ops/incidents/:id/notes', 'POST /api/admin/ops/incidents/:id/link', 'GET /api/admin/ops/alerts',
  'POST /api/admin/ops/alerts/evaluate', 'POST /api/admin/ops/alerts/:id/ack', 'POST /api/admin/ops/alerts/:id/resolve',
  'GET /api/admin/release/stage', 'PUT /api/admin/release/stage', 'DELETE /api/admin/release/stage',
  //  ماژولِ ۴.۵ (shop: claude/console-finance-api، پشتِ `finance.v1`) و تطبیقِ فروشِ آنلاینِ #411 (روی main ِ shop هست؛
  //  روی شاخه‌ای که هنوز #411 را ندارد «نبودن» بخشوده است، نه نقش)
  'GET /api/admin/finance/summary', 'GET /api/admin/finance/breakdown', 'GET /api/admin/finance/payments',
  'GET /api/admin/finance/payments/:id', 'GET /api/admin/finance/adjustments', 'POST /api/admin/finance/adjustments',
  'GET /api/admin/finance/receivables', 'GET /api/admin/finance/pending', 'GET /api/admin/finance/gateway',
  'GET /api/admin/finance/discrepancies', 'GET /api/admin/finance/history', 'GET /api/admin/finance/export',
  'GET /api/admin/system/reconciliation',
  //  ممیزی §۹ (۱.۵۰.۷۵؛ shop ‎claude/acct-console‎، #1024): پایانِ دوره از سرور (S15) و قراردادِ نسخه‌دار (S18)
  'GET /api/admin/subscriptions/period-end', 'GET /api/admin/contract',
  //  ۱.۵۰.۷۷ (shop ‎claude/acct-console-2‎، #1025، پشتِ `staff-perms.v1`): برگرداندنِ دستگاه برای مدیر
  'POST /api/admin/shops/:id/staff-perms/devices/:did/enable',
  //  ۱.۵۰.۷۸ (shop ‎claude/loc-04‎، LOC-04، پشتِ `holidays.v1`): جدولِ تعطیلاتِ رسمی
  'GET /api/admin/calendar/holidays', 'PUT /api/admin/calendar/holidays',
  //  ۱.۵۰.۸۹ (۴-۱ «ب»، پشتِ `synonyms.v1`): فهرستِ مرکزیِ مترادف — هنوز روی shop نیست
  'GET /api/admin/search/synonyms', 'PUT /api/admin/search/synonyms',
  //  ۱.۵۰.۹۰ (۲-۹، G1، پشتِ `support-access.v1`): اجازهٔ موقتِ پشتیبانی — هنوز روی shop نیست
  'GET /api/admin/shops/:id/access-grants', 'POST /api/admin/shops/:id/access-grants', 'POST /api/admin/shops/:id/access-grants/break-glass',
  'POST /api/admin/shops/:id/access-grants/:gid/revoke',
  //  ۱.۵۰.۹۶ (IMG-PRO-17، پشتِ `image-changes.v1`): دسته‌های تغییرِ عکسِ یک دکان و برگرداندن — shop ‎claude/e-rows-13x‎، هنوز روی main نیست
  'GET /api/admin/shops/:id/images/changes', 'GET /api/admin/shops/:id/images/changes/:cid', 'POST /api/admin/shops/:id/images/changes/:cid/rollback',
  //  ۱.۵۲.۰ («از پشتیبانی بخواه»، پشتِ `support-requests.v1`، shop ‎claude/e-support‎ — هنوز روی main نیست)
  'GET /api/admin/support-requests', 'GET /api/admin/support-requests/:id', 'GET /api/admin/support-requests/:id/sync-error',
  'POST /api/admin/support-requests/:id/resolve', 'POST /api/admin/support-requests/:id/fix/enable-flag',
  'POST /api/admin/support-requests/:id/fix/grant-subscription', 'POST /api/admin/support-requests/:id/fix/raise-device-limit',
  'POST /api/admin/support-requests/:id/fix/resend-email-code']
  .map((x) => { const [method, p] = x.split(' '); return { method, re: toRe(p), id: x }; });
const phase3Of = (method, p) => PHASE3.find((x) => x.method === method && x.re.test(p)) || null;

/* ───────────────────── ۳) سرورِ حسابِ ساختگیِ ضبط‌کننده ───────────────────── */

const NOW = Date.now();
const calls = [];
//  مسیرهایی که پنل خودش در پس‌زمینه می‌زند (دیدبانِ زنده)، نه در پاسخ به یک درخواست
const BACKGROUND = /^\/api\/admin\/stamps$/;
const sample = {
  ok: true,
  shop: { id: 'x1', name: 'دکان', status: 'active', ownerUserId: 'u1', createdAt: NOW },
  user: { id: 'u1', name: 'کاربر', email: 'a@b.af', status: 'active' },
  shops: [{ id: 'x1', name: 'دکان', status: 'active', owner_user_id: 'u1', owner_email: 'a@b.af', sub_status: 'active', ends_at: NOW + 9e8 }],
  stations: [{ id: 'x1', name: 'پمپ', status: 'active', owner_user_id: 'u1' }],
  users: [{ id: 'u1', name: 'کاربر', email: 'a@b.af' }],
  subscriptions: [{ id: 'x1', shop_id: 'x1', station_id: 'x1', plan: 'm1', status: 'active', starts_at: NOW - 9e8, ends_at: NOW + 9e8, features: [] }],
  subscription: { id: 'x1', plan: 'm1', status: 'active', ends_at: NOW + 9e8 },
  entitlement: { subscription: { id: 'x1', status: 'active', active: true }, trial: {} },
  plans: [{ code: 'm1', title: 'یک‌ماهه', amount: 1, unit: 'month', price: 1 }],
  config: { trial_days: '14', pump_trial_days: '30' },
  items: [], threads: [], messages: [], entries: [], codes: [], payments: [], requests: [], visitors: [], apps: [],
  notices: [], campaigns: [], reps: [], addons: [], errors: [], conflicts: [], devices: [], logins: [], series: [],
  thread: { id: 'x1', status: 'open' }, notice: { id: 'x1' }, payment: { id: 'x1' }, code: 'X', token: 'tok-1',
  total: 1, serverTime: NOW,
  //  S15: پایانِ دورهٔ ‎period-end‎ (تا مسیرِ اعطا/تمدید پس از آن هم دیده و سنجیده شود)
  endsAt: NOW + 9e8,
  //  پوستهٔ کنسول: کاتالوگِ پرچم (تا PUT/DELETE ِ «فقط ارشد» واقعاً دیده شود)، نوع‌های جست‌وجو، مدیرِ غیرِمالک
  known: [{ key: 'shop.receipt_v2', scope: 'shop', default: false }],
  kinds: ['shops', 'users', 'payments', 'orders', 'errors', 'admins'], results: {},
  admins: [{ id: 'x1', username: 'other', role: 'admin', status: 'active', is_owner: false }],
  sessions: [],
};
const fake = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (d) => chunks.push(d));
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;
    const j = (code, obj) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(obj)); };
    if (p === '/api/health') return j(200, { ok: true, server: 'online', version: '9.9.9' });
    if (p === '/api/admin/login') return j(200, { token: 'tok-1', expiresAt: NOW + 12 * 3600e3 });
    if (!BACKGROUND.test(p)) calls.push({ method: req.method, path: p });
    //  همهٔ تواناییِ فاز ۳ اعلام می‌شود تا مقصدِ آن مسیرها هم دیده و سنجیده شود
    if (p === '/api/admin/me') return j(200, { admin: { id: 'a1', username: 'boss', role: 'superadmin' }, capabilities: ['shop-health.v1', 'shop-holds.v1', 'flags.v1', 'actor.v1', 'service-key.v1', 'admin-sessions.v1', 'search.v1', 'market-admin.v1', 'delivery-watch.v1', 'ops.v1', 'release-stage.v1', 'finance.v1', 'sync-restore-once.v1', 'subscription-period.v1', 'admin-contract.v1', 'staff-perms.v1', 'image-bank.v1', 'idempotent-writes.v1', 'holidays.v1', 'synonyms.v1', 'support-access.v1', 'market-regions.v1', 'image-changes.v1', 'support-requests.v1'], serverTime: NOW });
    //  ۱.۵۰.۸۰: نوشتنِ کانالِ آزمایشی نسخهٔ دیده‌شده را با همین می‌سنجد (‎sample‎ نسخه ندارد) تا ‎PUT‎ ِ «فقط ارشد» هم دیده شود
    if (p === '/api/admin/release/beta' && req.method === 'GET') return j(200, { ...sample, version: 7 });
    if (/\/receipt$/.test(p)) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end('<html>رسید</html>'); }
    if (/^\/api\/admin\/support\/media\//.test(p)) { res.setHeader('content-type', 'image/png'); return res.end(Buffer.from([137, 80, 78, 71])); }
    return j(200, sample);
  });
});
await new Promise((r) => fake.listen(0, '127.0.0.1', r));

/* ───────────────────── ۴) پنلِ واقعی و سه نقش ───────────────────── */

const PANEL = Number(process.env.TEST_PORT || 4931);
const server = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.js'], {
  cwd: path.join(here, '..'),
  env: { ...process.env, NODE_ENV: 'test', HLP_PORT: String(PANEL), HLP_HOST: '127.0.0.1',
         HLP_DATA_DIR: path.join(tmp, 'data'), HLP_SITES_ROOT: path.join(tmp, 'sites'),
         HLP_SITESYNC: '0', HLP_TUNNEL: '0', HLP_AI_ENABLED: '0', HLP_AUTOMATION: '0', HLP_STATIONS: '0',
         HLP_ACCOUNT_AUTOSTART: '0', HLP_ACCOUNT_API: `http://127.0.0.1:${fake.address().port}`,
         HLP_ACCOUNT_ADMIN_USER: 'boss', HLP_ACCOUNT_ADMIN_PASSWORD: 'top-secret',
         //  سنجهٔ نقش است، نه سقفِ نرخ: هر مسیر × سه نقش × دو برنامه از یک IP — با ۱.۵۰.۷۴ از سقفِ ۱۲۰۰ در دقیقهٔ
         //  سطلِ عمومیِ ‎/api‎ گذشت و مسیرهای آخر ۴۲۹ می‌گرفتند (نه ۴۰۳ و نه مقصد)
         HLP_AUTH_RATE_LIMIT: '100000', HLP_RATE_API: '100000' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let out = '';
server.stdout.on('data', (d) => (out += d));
server.stderr.on('data', (d) => (out += d));

const BASE = `http://127.0.0.1:${PANEL}`;
async function hit(method, url, token, body, contentType = 'application/json') {
  const res = await fetch(BASE + url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body !== undefined ? { 'content-type': contentType } : {}) },
    body: body === undefined ? undefined : (Buffer.isBuffer(body) ? body : JSON.stringify(body)),
  });
  await res.arrayBuffer().catch(() => null);
  return res.status;
}

/** مقدارِ نمونه برای هر پارامترِ مسیر */
const PARAMS = { id: 'x1', code: 'm1', key: 'k1', mid: 'md1', deviceId: 'd1', action: 'revoke', addonId: 'ad1', did: 'd1' };
/** بدنهٔ پُر تا اعتبارسنجیِ پنل پیش از پل رد نکند */
const bodyFor = (app) => ({
  app, reason: 'سنجهٔ هم‌خوانیِ نقش', status: 'active', disabled: true, amount: 1, unit: 'month', plan: 'm1',
  days: 30, months: 1, email: 'a@b.af', to: 'a@b.af', target: 'a@b.af', title: 'آزمون', body: 'متن', subject: 'آزمون',
  percent: 10, value: 10, kind: 'percent', feature: 'cloud', price: 1, fullPrice: 1, currency: 'AFN', method: 'cash',
  paidAt: NOW, shopId: 'x1', stationId: 'x1', accountId: 'x1', tenantId: 'x1', userId: 'u1', subscriptionId: 'x1',
  computer: 'K7QW-2MZD-9XRT-B4NA', note: 'آزمون', label: 'آزمون', name: 'آزمون', commissionPct: 5, code: 'NOWRUZ',
  channels: ['inapp'], audience: { kind: 'all' }, filter: { kind: 'all' }, at: NOW + 3600e3, scheduleAt: NOW + 3600e3,
  pump_trial_days: 30, trial_days: 14, provider: 'log', enabled: false, username: 'boss', password: 'top-secret',
  slug: 'shop', url: 'https://x.af', until: NOW + 9e8, endsAt: NOW + 9e8, startsAt: NOW, maxUses: 1,
});
const SPECIAL = {
  'PUT /api/account-admin/console/subscriber-goal': { body: { enabled: true, metric: 'buyers', target: 1000, description: '' } },
  'POST /api/account-admin/plans': { body: { title: 'پلن آزمون', amount: 2, unit: 'week', price: 275, idempotencyKey: 'bridge-roles-plan-0001' } },
  'POST /api/account-admin/support/threads/:id/media': { body: Buffer.from([137, 80, 78, 71]), type: 'image/png', query: '&name=a.png' },
  //  ساختنِ کلیدِ سرویس: مالک با رمزِ درستِ خودش (احرازِ دوباره) تا مقصدِ «فقط ارشد» واقعاً دیده و سنجیده شود
  'POST /api/account-admin/console/service-key': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles' } },
  //  گذاشتنِ حالت: نوعِ معتبر و کلیدِ یکتایی (بدنهٔ همگانی `kind: 'percent'` دارد)
  'POST /api/account-admin/console/shops/:id/holds': { body: { kind: 'archived', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-0001' } },
  'POST /api/account-admin/console/shops/:id/holds/:holdId/lift': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true } },
  //  پوستهٔ کنسول: جست‌وجو یک ‎q‎ می‌خواهد؛ نوشتن‌ها (مالک + رمزِ پنل + دلیل + تأیید + کلیدِ یکتایی) تا مقصدِ «فقط ارشد» دیده شود
  'GET /api/account-admin/console/search': { query: '&q=ab' },
  'POST /api/account-admin/console/admins': { body: { username: 'bridge.role', role: 'viewer', adminPassword: 'Bridge-role-1405!', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-adm-0001', password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/admins/:id/update': { body: { role: 'viewer', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-adm-0002', password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/admins/:id/sessions/revoke': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-adm-0003', password: 'Bridge-1405-roles' } },
  'PUT /api/account-admin/console/flags': { body: { scope: 'all', key: 'shop.receipt_v2', value: true, reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, confirmKey: 'shop.receipt_v2', idempotencyKey: 'bridge-roles-flag-0001', password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/flags/reset': { body: { scope: 'all', key: 'shop.receipt_v2', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, confirmKey: 'shop.receipt_v2', idempotencyKey: 'bridge-roles-flag-0002', password: 'Bridge-1405-roles' } },
  //  ۱.۵۱.۱: تغییرِ دسته‌ای — scope ِ «همه»، متنِ تأیید و رمزِ پنل تا مقصدِ «فقط ارشد» (‎PUT /api/admin/flags‎) واقعاً دیده شود
  //  ۱.۵۱.۲: «اعلانِ گوشی» — کلیدِ ساختگیِ درست (همین لحظه) و رمزِ پنل تا مقصدِ «فقط ارشد» (‎PUT /api/admin/push‎) دیده شود
  'PUT /api/account-admin/console/push': { body: { enabled: true, serviceAccount: JSON.stringify({ type: 'service_account', project_id: 'bridge-roles-push',
    client_email: 'roles@bridge-roles-push.example', private_key: `TEST-ONLY-${Date.now().toString(36)}` }), password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/flags/batch': { body: { scope: 'all', changes: [{ key: 'shop.receipt_v2', value: true }], reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, confirmText: 'shop.receipt_v2', idempotencyKey: 'bridge-roles-flag-0003', password: 'Bridge-1405-roles' } },
  //  ۴.۶ و ۴.۷: کارِ حساس با رمزِ همان admin (احرازِ دوباره) تا مقصدِ «فقط ارشد» واقعاً دیده و سنجیده شود
  'POST /api/account-admin/console/market/trust/cases/:id/assign': { body: { confirm: true, idempotencyKey: 'bridge-roles-trust-0001' } },
  'POST /api/account-admin/console/market/trust/cases/:id/decide': { body: { outcome: 'upheld', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles', idempotencyKey: 'bridge-roles-trust-0002' } },
  'POST /api/account-admin/console/market/trust/cases/:id/appeal-decision': { body: { outcome: 'upheld', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles', idempotencyKey: 'bridge-roles-trust-0003' } },
  'POST /api/account-admin/console/market/trust/sanctions/:id/lift': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles', idempotencyKey: 'bridge-roles-trust-0004' } },
  //  S109: نشانِ «آزمایشی/تکراری» (۱.۵۰.۹۲) — بدنهٔ همگانی ‎kind‎ ِ معتبر ندارد
  'PUT /api/account-admin/console/market/census/:id': { body: { kind: 'test', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true } },
  'PUT /api/account-admin/console/delivery/thresholds': { body: { thresholds: { dispatchMin: 45 }, reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles' } },
  //  ماژول‌های عملیات: مقدارِ معتبرِ هر در (بدنهٔ همگانی `status: 'active'` دارد)
  'POST /api/account-admin/console/ops/incidents/:id/status': { body: { status: 'investigating', note: 'سنجه' } },
  'POST /api/account-admin/console/ops/incidents/:id/priority': { body: { priority: 'p2', reason: 'سنجه' } },
  //  انتشارِ مرحله‌ای: مالک با رمزِ درستِ خودش (احرازِ دوباره) تا مقصدِ «فقط ارشد» واقعاً دیده و سنجیده شود
  'PUT /api/account-admin/console/release/stage': { body: { tag: 'tohid-native', version: '2.14.5', percent: 10, reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/release/stage/end': { body: { tag: 'tohid-native', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, password: 'Bridge-1405-roles' } },
  //  بازگرداندنِ تعارض (۱.۵۰.۷۴): شناسهٔ تعارض فقط رقم است، و دلیل + تأیید + کلیدِ یکتاییِ رابط
  'POST /api/account-admin/sync/conflicts/:id/restore': { params: { id: '5' }, body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-sync-0001' } },
  //  پشتیبانِ دستیِ سرورِ حساب (۱.۵۰.۷۴): تأیید + دلیل + کلیدِ یکتاییِ رابط تا مقصدِ «فقط ارشد» دیده شود
  'POST /api/account-admin/console/backups': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-backup-0001' } },
  //  ممیزی §۳-۴ (۱.۵۰.۷۵): ازکارانداختنِ دستگاهِ کارمند و بازبینیِ بانکِ عکس — دلیل + تأیید + کلیدِ یکتاییِ رابط (هر در کلیدِ خودش)
  'POST /api/account-admin/console/shops/:id/staff/devices/:did/disable': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-dev-0001' } },
  //  ۱.۵۰.۷۷: برگرداندنِ دستگاه (پشتِ `staff-perms.v1`) — همان دلیل + تأیید + کلید
  'POST /api/account-admin/console/shops/:id/staff/devices/:did/enable': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-dev-0002' } },
  //  ۱.۵۰.۷۸: جدولِ تعطیلات (پشتِ `holidays.v1`) — دلیل + تأیید + کلید + نسخه و جدولِ درست
  'PUT /api/account-admin/console/calendar/holidays': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-hol-0001', version: 0,
    holidays: [{ date: '2026-03-21', name: { fa: 'نوروز' } }] } },
  //  ۱.۵۰.۸۹ (۴-۱ «ب»): فهرستِ مترادف (پشتِ `synonyms.v1`) — دلیل + تأیید + کلید + نسخه و گروه‌های درست
  'PUT /api/account-admin/console/search/synonyms': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-syn-0001', version: 0, groups: [['بوره', 'شکر']] } },
  //  ۱.۵۰.۹۰ (۲-۹): اجازهٔ موقتِ پشتیبانی — دلیل + تأیید + کلید؛ شکستنِ شیشه با رمزِ مالک و دلیلِ ۱۰+ نویسه
  'POST /api/account-admin/console/shops/:id/access-grants': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-acc-0001' } },
  'POST /api/account-admin/console/shops/:id/access-grants/break-glass': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-acc-0002', password: 'Bridge-1405-roles' } },
  'POST /api/account-admin/console/shops/:id/access-grants/:gid/revoke': { params: { gid: 'g1' }, body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-acc-0003' } },
  //  ۱.۵۲.۰ («از پشتیبانی بخواه»): «حل شد» و چهار «درستش کن» — دکانِ همان کارت + کلید (و تأیید برای پول)
  'POST /api/account-admin/console/support-requests/:id/resolve': { body: { shopId: 'x1', idempotencyKey: 'bridge-roles-srq-0001' } },
  'POST /api/account-admin/console/support-requests/:id/fix/enable-flag': { body: { shopId: 'x1', idempotencyKey: 'bridge-roles-srq-0002' } },
  'POST /api/account-admin/console/support-requests/:id/fix/grant-subscription': { body: { shopId: 'x1', confirm: true, days: 30, idempotencyKey: 'bridge-roles-srq-0003' } },
  'POST /api/account-admin/console/support-requests/:id/fix/raise-device-limit': { body: { shopId: 'x1', confirm: true, idempotencyKey: 'bridge-roles-srq-0004' } },
  'POST /api/account-admin/console/support-requests/:id/fix/resend-email-code': { body: { shopId: '', idempotencyKey: 'bridge-roles-srq-0005' } },
  'GET /api/account-admin/console/support-requests/:id/sync-error': { query: '&shopId=x1' },
  //  ۱.۵۰.۹۶ (IMG-PRO-17): برگرداندنِ دستهٔ عکس — دلیل + تأیید + کلید
  'POST /api/account-admin/console/shops/:id/images/changes/:cid/rollback': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-ichg-0001' } },
  //  ۱.۵۰.۸۰ (S11): کانالِ آزمایشی (نسخهٔ همان ‎GET‎ ِ بالا) و نشانیِ دانلود — دلیل + تأیید + کلید
  'PUT /api/account-admin/console/business-catalog/:type': { params: { type: 'mobile' }, body: { stable: 'hidden', preview: 'hidden', revision: 0, reason: 'تعمیر موبایل‌فروشی', confirm: true, idempotencyKey: 'business-roles-mobile-0001' } },
  'PUT /api/account-admin/console/release/beta': { body: { shops: ['x1'], version: 7, reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-beta-0001' } },
  'PUT /api/account-admin/console/downloads': { body: { app: 'shop', version: '2.14.6', reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-dl-0001' } },
  'POST /api/account-admin/console/image-bank/images/:id/approve': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-img-0001' } },
  'POST /api/account-admin/console/image-bank/images/:id/reject': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-img-0002' } },
  'POST /api/account-admin/console/image-bank/images/:id/archive': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-img-0003' } },
  'POST /api/account-admin/console/image-bank/images/:id/search': { body: { reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, enabled: false, idempotencyKey: 'bridge-roles-img-0004' } },
  'GET /api/account-admin/console/image-bank/file/:id/:version/:size': { params: { version: '1', size: 'thumb' } },
  //  ۱.۵۰.۸۸ (۳-۹): بارگذاری، ورودِ گروهی و ویرایشِ کالای بانک — هر در کلیدِ خودش و بدنهٔ معتبرِ خودش (عکسِ PNG ِ خام برای دو درِ بایت)
  'POST /api/account-admin/console/image-bank/products': { body: { name: 'سنجهٔ نقش', idempotencyKey: 'bridge-roles-ibp-0001' } },
  'POST /api/account-admin/console/image-bank/images': { body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]), type: 'image/png', query: '&idempotencyKey=bridge-roles-ibi-0001' },
  'PATCH /api/account-admin/console/image-bank/images/:id': { body: { role: 'main' } },
  'POST /api/account-admin/console/image-bank/batches': { body: { note: 'سنجهٔ نقش', idempotencyKey: 'bridge-roles-ibb-0001' } },
  'PUT /api/account-admin/console/image-bank/batches/:id/files/:name': { params: { name: 'a.png' }, body: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]), type: 'image/png' },
  'POST /api/account-admin/console/image-bank/batches/:id/rows': { body: { csv: 'name,image_path\nسنجه,a.png', dryRun: true } },
  'POST /api/account-admin/console/image-bank/batches/:id/status': { body: { status: 'paused', confirm: true } },
  //  سندِ اصلاحیِ مالی: بدنهٔ کامل و رمزِ درستِ مالک تا از احرازِ دوبارهٔ پنل بگذرد (بی کلیدِ سرویس ۴۰۹ می‌گیرد؛
  //  مقصدِ بالادستش را `account-finance.mjs` با کلیدِ سرویس می‌سنجد)
  'POST /api/account-admin/console/finance/adjustments': {
    body: { paymentId: 'x1', kind: 'refund', amount: 1, reason: 'سنجهٔ هم‌خوانیِ نقش', confirm: true, idempotencyKey: 'bridge-roles-fin-0001', password: 'Bridge-1405-roles' },
  },
};
const urlOf = (r, app) => {
  const own = SPECIAL[`${r.method} ${r.base}${r.path}`]?.params || {};
  const p = r.path.replace(/:([A-Za-z_]\w*)/g, (_, k) => (k === 'app' ? app : own[k] || PARAMS[k] || 'x1'));
  const extra = SPECIAL[`${r.method} ${r.base}${r.path}`]?.query || '';
  return `${r.base}${p}?app=${app}&version=2.14.4&scope=all&limit=5${extra}`;
};

const failures = { unmapped: [], missing: [], superLeak: [], viewerWrite: [], localLeak: [] };
const superReached = new Set();
const upstreamSeen = new Set();

try {
  for (let i = 0; i < 120; i++) {
    try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* هنوز */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  const login = async (username, password) => (await (await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  })).json())?.token;
  await fetch(`${BASE}/api/auth/setup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'Bridge-1405-roles' }) });
  const admin = await login('admin', 'Bridge-1405-roles');
  for (const [u, role] of [['op1', 'operator'], ['view1', 'viewer']]) {
    await fetch(`${BASE}/api/auth/users`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${admin}` },
      body: JSON.stringify({ username: u, password: `Bridge-${role}-1405`, role }) });
  }
  const tokens = { admin, operator: await login('op1', 'Bridge-operator-1405'), viewer: await login('view1', 'Bridge-viewer-1405') };
  check('سه نشست: admin · operator · viewer', Object.values(tokens).every(Boolean), JSON.stringify(Object.keys(tokens).filter((k) => !tokens[k])));

  console.log(`\n── ${BRIDGE.length} مسیرِ پل، هر کدام با سه نقش و دو بخش ──`);
  /** یک درخواست ⇒ وضعیت و درخواست‌هایی که همان لحظه به سرورِ حساب رسید (پشتِ سرِ هم، نه هم‌زمان) */
  const run = async (r, role, app) => {
    const before = calls.length;
    const sp = SPECIAL[`${r.method} ${r.base}${r.path}`];
    const body = r.method === 'GET' || r.method === 'DELETE' ? undefined : (sp?.body ?? bodyFor(app));
    const status = await hit(r.method, urlOf(r, app), tokens[role], body, sp?.type);
    await new Promise((res) => setTimeout(res, 5));
    return { status, up: calls.slice(before) };
  };

  for (const r of BRIDGE) {
    const id = `${r.method} ${r.base}${r.path}`;
    const upAll = [];
    for (const app of ['shop', 'pump']) {
      const a = await run(r, 'admin', app);
      upAll.push(...a.up);
    }
    if (LOCAL.has(id)) {
      if (upAll.length) failures.localLeak.push(`${id} ⇒ ${upAll.map((c) => `${c.method} ${c.path}`).join(', ')}`);
      continue;
    }
    if (!upAll.length) { failures.unmapped.push(id); continue; }

    let needsAdmin = false;
    for (const c of upAll) {
      if (PUBLIC_UP.has(`${c.method} ${c.path}`)) continue;
      const role = shopRoleOf(c.method, c.path);
      if (!role) {
        if (!phase3Of(c.method, c.path)) failures.missing.push(`${id} ⇒ ${c.method} ${c.path}`);
        continue;
      }
      upstreamSeen.add(`${role.method} ${role.path}`);
      if (role.superOnly) { needsAdmin = true; superReached.add(`${role.method} ${role.path}`); }
    }

    for (const role of ['operator', 'viewer']) {
      for (const app of ['shop', 'pump']) {
        const { status, up: upRaw } = await run(r, role, app);
        //  ‎GET /api/admin/me‎ فقط پرسشِ «توانایی» است (بی دادهٔ دکان): درِ پنل برای نقشِ پایین‌تر گاهی پیش از ۴۰۳ می‌پرسد سرورِ
        //  حساب نمای کم‌ترِ همان نقش را دارد یا نه (مثلاً ‎trust-read.v1‎) — هر درخواستِ دیگر همچنان نشت است
        const up = upRaw.filter((c) => !(c.method === 'GET' && c.path === '/api/admin/me'));
        if (needsAdmin && (status !== 403 || up.length)) {
          failures.superLeak.push(`${role} ${id} (${app}) ⇒ ${status} ${up.map((c) => `${c.method} ${c.path}`).join(', ')}`);
        }
        if (role === 'viewer') {
          const leaked = up.filter((c) => {
            if (c.method === 'GET') return false;
            const s = shopRoleOf(c.method, c.path);
            return !(s && VIEWER_POST.has(`${s.method} ${s.path}`));
          });
          if (leaked.length) failures.viewerWrite.push(`${id} (${app}) ⇒ ${status} ${leaked.map((c) => `${c.method} ${c.path}`).join(', ')}`);
        }
      }
    }
  }

  console.log(`\n── نتیجه: ${upstreamSeen.size} مقصدِ سرورِ حساب، ${superReached.size} از آن‌ها فقط ارشد ──`);
  check('⛔ هر مقصدِ «فقط ارشد» در پنل فقط admin است — operator و viewer ۴۰۳ و هیچ درخواستی به سرورِ حساب',
    failures.superLeak.length === 0, failures.superLeak.join('\n      '));
  check('⛔ viewer هیچ نوشتنی به سرورِ حساب نمی‌رساند (جز پیش‌نمایشِ دلیل‌دار)',
    failures.viewerWrite.length === 0, failures.viewerWrite.join('\n      '));
  check('⛔ هر مقصدِ پل روی سرورِ حساب هست (جز فاز ۳ ِ پشتِ «توانایی»)',
    failures.missing.length === 0, failures.missing.join('\n      '));
  check('هر مسیرِ پل دستِ‌کم یک مقصد دارد — سنجه هیچ مسیری را کور رد نکرد',
    failures.unmapped.length === 0, failures.unmapped.join(' · '));
  check('مسیرهای محلیِ دلیل‌دار واقعاً به سرورِ حساب نمی‌روند', failures.localLeak.length === 0, failures.localLeak.join(' · '));
  check('۱.۵۱.۲: درِ «اعلانِ گوشی» به مقصدِ «فقط ارشد» ِ ‎PUT /api/admin/push‎ رسید و سنجیده شد', superReached.has('PUT /api/admin/push'), [...superReached].join(' · '));
  check(`و سنجه دندان دارد: دستِ‌کم ده مقصدِ «فقط ارشد» از راهِ پل دیده و سنجیده شد (${superReached.size})`,
    superReached.size >= 10, [...superReached].join(' · '));
} catch (e) {
  check('خطای غیرمنتظره', false, e.stack || e.message);
} finally {
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = new Promise((resolve) => server.once('exit', resolve));
    server.kill('SIGTERM');
    await stopped;
  }
  fake.close();
  const { db } = await import('../src/db.js');
  db.close();
  await fsp.rm(tmp, { recursive: true, force: true });
}

if (fail) console.log('\n' + out.slice(-1500));
console.log(`\n${fail ? '❌' : '✅'} ${pass} سبز، ${fail} قرمز\n`);
process.exit(fail ? 1 : 0);
