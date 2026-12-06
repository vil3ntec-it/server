// ---------------------------------------------------------------------------
//  آزمونِ واقعیِ رابطِ مرکز فرمان با کرومیومِ بی‌سر
//      node test/control-ui.mjs
//
//  هر صفحه واقعاً باز می‌شود، در هر دو تمِ روشن و تیره بررسی می‌شود و
//  یک پروژه از صفر ساخته می‌شود — نه با درخواستِ API، بلکه با کلیک روی خودِ UI.
// ---------------------------------------------------------------------------
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const { chromium } = await (async () => {
  for (const spec of ['playwright-core', '../../../node_modules/playwright-core/index.mjs']) {
    try {
      return await import(spec.startsWith('.') ? new URL(spec, import.meta.url).href : spec);
    } catch { /* بعدی را امتحان کن */ }
  }
  throw new Error('playwright-core نصب نیست: در پوشهٔ server دستور «npm install --include=dev» را بزنید');
})();

const CHROME =
  process.env.CHROME_PATH ||
  ['/opt/pw-browsers/chromium-1194/chrome-linux/chrome', '/opt/pw-browsers/chromium/chrome'].find((p) => fs.existsSync(p));

const PORT = Number(process.env.TEST_PORT || 4796);
const BASE = `http://127.0.0.1:${PORT}`;
const tmp = await fsp.mkdtemp(path.join(os.tmpdir(), 'cc-ui-'));
const storageRoot = path.join(tmp, 'Projects');
const shots = process.env.CC_SHOTS || path.join(tmp, 'shots');
fs.mkdirSync(shots, { recursive: true });

let pass = 0;
let fail = 0;
const check = (name, ok, extra = '') => {
  if (ok) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}${extra ? ' — ' + String(extra).slice(0, 300) : ''}`);
  }
};

const server = spawn(
  process.execPath,
  ['--disable-warning=ExperimentalWarning', path.join(import.meta.dirname, '..', 'src', 'index.js')],
  {
    env: {
      ...process.env,
      HLP_PORT: String(PORT),
      HLP_HOST: '127.0.0.1',
      HLP_DATA_DIR: path.join(tmp, 'data'),
      HLP_SITES_ROOT: path.join(tmp, 'sites'),
      HLP_SITESYNC: '0',
      HLP_AI_ENABLED: '0',
      HLP_TUNNEL: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  }
);
let serverOut = '';
server.stdout.on('data', (d) => (serverOut += d));
server.stderr.on('data', (d) => (serverOut += d));

async function waitForServer(timeoutMs = 25000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      if ((await fetch(`${BASE}/health`)).ok) return true;
    } catch { /* هنوز */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

let browser;
const consoleErrors = [];

try {
  if (!(await waitForServer())) {
    console.log(serverOut.slice(-3000));
    throw new Error('سرور بالا نیامد');
  }
  if (!CHROME) throw new Error('کرومیوم پیدا نشد — CHROME_PATH را بگذارید');

  browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const context = await browser.newContext({ viewport: { width: 1400, height: 950 } });
  const page = await context.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(String(e.message)));

  console.log('\n── ورود ──');
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.fill('input[autocomplete="username"]', 'admin');
  await page.fill('input[type="password"]', 'ControlCenter!2026');
  await page.locator('form button.btn-primary').click();
  await page.waitForSelector('aside nav', { timeout: 20000 });
  check('حسابِ مدیر ساخته شد و پنل باز شد', true);

  // The feed has a pending build, but the panel denies the install to an operator.
  const updatePage = await page.context().newPage();
  await updatePage.route('**/api/control/update', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), pending: { latest: 'test', at: Date.now() } } });
  });
  let denial;
  await updatePage.route('**/api/control/update/install', route => route.fulfill({ status: 403, json: denial }));
  for (const [lang, button, message] of [
    ['fa', 'دانلود و نصب', 'برای نصب به‌روزرسانی، با حساب مالک مرکز فرمان وارد شوید.'],
    ['en', 'Download & install', 'Sign in as the Control Center owner to install this update.'],
  ]) {
    await page.evaluate(language => localStorage.setItem('hlp.lang', language), lang);
    for (denial of [
      { error: 'forbidden', detail: { role: 'operator', needed: 'admin' } },
      { error: 'owner_only', message: 'Owner access required' },
    ]) {
      await updatePage.goto(BASE + '/control/updates');
      await updatePage.getByRole('button', { name: button, exact: true }).click();
      await updatePage.getByText(message, { exact: true }).waitFor();
      check(`${denial.error} install notice in ${lang}`, true);
    }
  }
  await updatePage.close();
  await page.evaluate(() => localStorage.setItem('hlp.lang', 'fa'));

  console.log('\n── ناوبریِ مرکز فرمان ──');

  /*
   *  کارهای هر روز باید بدونِ باز کردنِ هیچ گروهی دمِ دست باشند — و مهم‌تر،
   *  بدونِ اسکرول. پیش از این نوزده آیتمِ همیشه‌باز بود و آخری‌ها زیرِ لبهٔ
   *  صفحه می‌ماندند؛ «آدرس اینترنتی» یکی از همان‌ها بود و صاحبِ سرور فکر
   *  می‌کرد اصلاً وجود ندارد.
   */
  const navBox = page.locator('aside nav').first();
  const firstText = await navBox.innerText();
  for (const label of ['مرکز فرمان', 'دستیار هوشمند', 'سایت‌ها', 'آدرس اینترنتی']) {
    check(`«${label}» بدونِ باز کردنِ گروه دیده می‌شود`, firstText.includes(label), firstText.slice(0, 200));
  }


  /*
   *  «مشتری‌ها و فروش» گروهِ بازِ منوست: اشتراک دادن، رسید بریدن و جوابِ
   *  پشتیبانی کارِ هر روزِ صاحبِ سامانه است. پس مثلِ بقیهٔ کارهای هر روز
   *  باید بی باز کردنِ هیچ گروهی دیده شود — و این سنجه **پیش از** باز
   *  کردنِ گروه‌های دیگر می‌دود، چون آن‌ها حالشان را در حافظهٔ مرورگر
   *  نگه می‌دارند و بعدش دیگر «حالتِ پیش‌فرض» نیست.
   */
  //  ⛔ «اشتراک‌ها» دیگر درِ منو ندارد (۱۴۰۵/۰۸/۰۹): اشتراکِ هر برنامه در
  //  «پمپ‌بنزین‌ها» و «فروشگاه‌ها» است، که هر دو در گروهِ بازِ «هر روز»اند
  for (const label of ['پمپ‌بنزین‌ها', 'فروشگاه‌ها', 'فروش', 'مرکز اعلان', 'پشتیبانی', 'وضعیت Sync']) {
    check(`«${label}» بدونِ باز کردنِ گروه دیده می‌شود`, firstText.includes(label), firstText.slice(0, 300));
  }
  check('⛔ «اشتراک‌ها»ی جدا در منو نیست', !/(^|\n)اشتراک‌ها(\n|$)/.test(firstText), firstText.slice(0, 300));

  const fits = await page.evaluate(() => {
    const box = document.querySelector('aside nav')?.parentElement;
    return box ? box.scrollHeight <= box.clientHeight : false;
  });
  check('کلِ منو در قاب جا می‌شود و اسکرول نمی‌خواهد', fits);

  // بقیه هست، فقط یک کلیک آن‌طرف‌تر
  for (const group of ['مرکز فرمان', 'زیرساخت', 'عملیات', 'تنظیم و نگهداری']) {
    await navBox.locator('button', { hasText: group }).first().click();
  }
  await page.waitForTimeout(300);
  const navText = await navBox.innerText();
  for (const label of ['سرورها', 'انبار', 'گاوصندوق', 'مانیتورینگ', 'لاگ‌ها', 'اتوماسیون', 'به‌روزرسانی', 'ترمینال']) {
    check(`«${label}» با باز کردنِ گروه می‌آید`, navText.includes(label), navText.slice(0, 200));
  }

  console.log('\n── صفحه‌ها در تمِ تیره ──');
  //  ‎/control‎ پشتِ کلیدِ commandCenter در features.ts خاموش است و به داشبورد برمی‌گردد
  const PAGES = [
    ['/control/servers', 'سرورها'],
    //  نشانی‌های قدیمی به تبِ همان موضوع می‌روند (pages/hubs.tsx)
    ['/control/networking', 'شبکه و آدرس‌ها'],
    ['/control/routing', 'مسیر دامنه‌ها'],
    ['/control/cloudflare', 'Cloudflare'],
    ['/network', 'شبکه'],
    ['/domains', 'دامنه'],
    ['/control/storage', 'انبار'],
    ['/control/vault', 'گاوصندوق'],
    ['/control/monitoring', 'پایش'],
    //  ⛔ مدیر (همین آزمون) دفترِ **یکپارچه** را می‌بیند — فاز ۱ (۶-۷)، `pages/hubs.tsx`؛ بقیه همان «دفتر رخدادها»
    //  (از ۱.۵۰.۷۴ ⇒ ‎/logs?tab=audit‎ ⇒ ‎/shop?tab=audit‎: همان ماژول در بخشِ فروشگاه)
    ['/control/audit', 'دفترِ رخدادِ یکپارچه'],
    ['/monitoring', 'مانیتورینگ'],
    ['/logs', 'لاگ'],
    ['/control/updates', 'به‌روزرسانی'],
    ['/assistant', 'دستیار هوشمند'],
    //  موتورِ اتوماسیون (بخشِ ۱۰): جدولِ کارها باید با نامِ کارهای واقعی بیاید
    ['/automation', 'پشتیبانِ روزانه'],
    /*
     *  مشتری، پول و پیام — بندهای ۱۱.۳ تا ۱۱.۵ و ۱۲ و ۱۶.
     *  ⚠️ این صفحه‌ها همه از **سرورِ حساب** می‌خوانند و در این آزمون هیچ
     *  سرورِ حسابی بالا نیست. پس عمداً سنجیده می‌شود که عنوان و قابِ صفحه
     *  بی داده هم بیاید و صفحه سفید نماند — همان چیزی که کاربر با مودمِ
     *  خاموش می‌بیند.
     */
    //  ⛔ بخشِ جدای اشتراک‌ها برداشته شد (۱۴۰۵/۰۸/۰۹): نشانیِ کهنه بی برنامه ⇒
    //  «کدام برنامه؟»، با برنامه ⇒ مستقیم زبانهٔ اشتراکِ همان بخش
    ['/subscriptions', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/subscriptions?app=pump', 'اشتراکِ پمپ‌بنزین'],
    ['/subscriptions?app=pump&tab=plans', 'پلن‌ها و قیمت‌ها'],
    ['/customers', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/customers?app=shop', 'اشتراکِ دکان'],
    /*
     *  میزِ فروشگاه — بندهای ۴.۱ تا ۴.۴. سه تب، و هر سه باید بی سرورِ
     *  حساب هم قاب و عنوانشان بیاید، نه صفحهٔ سفید.
     */
    ['/shop', 'فروشگاه‌ها'],
    ['/shop?tab=subs', 'اشتراک‌ها'],
    //  ⛔ اشتراکِ هر برنامه داخلِ بخشِ خودش، با همهٔ زبانه‌ها (۱۴۰۵/۰۸/۰۹)
    ['/stations#subs', 'اشتراکِ پمپ‌بنزین'],
    ['/shop?tab=subs#', 'اشتراکِ دکان'],
    ['/stations?view=codes#subs', 'کدهای اشتراک'],
    ['/stations?view=sales#subs', 'فروش و درآمد'],
    ['/shop?tab=subs&view=groups', 'سه گروه'],
    ['/shop?tab=subs&view=discounts', 'تخفیف‌ها و کمپین'],
    ['/stations#codes', 'رفتن به کدها'],
    ['/codes?app=pump', 'کدهای زنده — پمپ‌بنزین'],
    ['/shop?tab=codes', 'کدِ شاگرد'],
    //  🏪 فاز ۲ ِ پنلِ مرکزی — هر زبانه بی سرورِ حساب هم قاب و عنوانش می‌آید، نه صفحهٔ سفید
    ['/shop?tab=shops', 'فروشگاه‌ها'],
    //  ماژولِ ۴.۵: زبانه‌های مالیِ مرکزی (نه دیگر کارتِ «بعداً» ِ فاز ۲)
    ['/shop?tab=finance', 'بازپرداخت و اصلاحیه'],
    ['/shop?tab=versions', 'نسخه‌های برنامهٔ دکان روی دستگاه‌ها'],
    ['/shop?tab=health', 'زنجیرهٔ سابقه (SEC-02)'],
    ['/shop?tab=settings', 'تنظیماتِ زنده'],
    ['/shop?tab=integrations', 'سرویس‌های بیرونی'],
    //  ⛔ ۱.۵۰.۷۴ (۶-۷): مدیر در ماژولِ «دفترِ رخداد» دفترِ **یکپارچه** را می‌بیند (تا ۱.۵۰.۷۳ دو کارت؛ آن‌ها حالا مالِ viewer/operator اند)
    ['/shop?tab=audit', 'دفترِ رخدادِ یکپارچه'],
    //  و نشانیِ کهنهٔ «سرورِ حساب ← دفترِ ممیزی» برای مدیر به همان می‌رسد
    ['/account-server?tab=audit', 'دفترِ رخدادِ یکپارچه'],
    ['/sales', 'فروش'],
    ['/plans', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/plans?tab=discounts', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/notices', 'مرکز اعلان'],
    ['/support', 'پشتیبانی'],
    ['/sync', 'وضعیت Sync'],
    ['/logins', 'کدِ ایمیلیِ مشتری‌ها'],
    //  نشانیِ حدسی که هیچ‌وقت صفحهٔ جدا نداشت، به «کدام برنامه؟» می‌رود
    ['/discounts', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/discounts?app=pump', 'تخفیف‌ها و کمپین'],
    /*
     *  ⛔ دسترسی‌هایی که در ۱.۴۱.۰ با دفترِ قدیمی از پنل افتادند و در
     *     ۱.۴۷.۰ برگشتند. بی این چهار خط، همان اتفاق بی‌صدا دوباره
     *     می‌افتد: صفحه‌ای که در منو نیست، برای کاربر وجود ندارد.
     */
    ['/plans?tab=codes&app=shop', 'کدهای اشتراک'],
    //  درخواستِ خرید فقط مالِ دکان است ⇒ بی ‎?app=‎ هم مستقیم به فروشگاه
    ['/plans?tab=requests', 'درخواست‌های خرید'],
    ['/customers?tab=visitors&app=pump', 'بازدیدکننده‌ها'],
    //  شورا چ۳ — نماینده‌های فروش
    ['/subscriptions?tab=reps&app=shop', 'نماینده‌های فروش'],
    ['/account-server', 'برنامه‌های زیرِ مدیریت'],
    ['/account-server?tab=email', 'ایمیلِ سرورِ حساب'],
    ['/account-server?tab=status', 'وضعیتِ سرورِ حساب'],
    //  نشانی‌های قدیمی نباید بشکنند
    ['/vip-codes', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
    ['/vip-codes?app=pump', 'کدهای اشتراک'],
    ['/visitors', 'اشتراک‌ها حالا در بخشِ خودِ هر برنامه‌اند'],
  ];

  /*  صفحه‌هایی که از سرورِ حساب می‌خوانند — فقط این‌ها حق دارند ۴۰۹/۵۰۳ بدهند.  */
  const ACCOUNT_PAGES = new Set(['/subscriptions', '/subscriptions?app=pump', '/subscriptions?app=pump&tab=plans', '/codes?app=pump', '/stations#codes', '/shop', '/shop?tab=subs', '/stations#subs', '/shop?tab=subs#', '/shop?tab=codes', '/customers', '/customers?app=shop', '/sales', '/plans', '/plans?tab=discounts', '/notices', '/support', '/sync', '/logins', '/discounts', '/discounts?app=pump',
    '/stations?view=codes#subs', '/stations?view=sales#subs', '/shop?tab=subs&view=groups', '/shop?tab=subs&view=discounts',
    '/plans?tab=codes&app=shop', '/plans?tab=requests', '/customers?tab=visitors&app=pump', '/subscriptions?tab=reps&app=shop', '/account-server', '/account-server?tab=email', '/account-server?tab=status', '/account-server?tab=audit',
    '/vip-codes', '/vip-codes?app=pump', '/visitors',
    '/shop?tab=shops', '/shop?tab=finance', '/shop?tab=versions', '/shop?tab=health', '/shop?tab=settings', '/shop?tab=integrations', '/shop?tab=audit']);

  for (const [route, heading] of PAGES) {
    consoleErrors.length = 0;
    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    const body = await page.locator('main').innerText();
    const ok = body.includes(heading) && !body.includes('undefined');
    check(`صفحهٔ ${route}`, ok, body.slice(0, 160));
    /*
     *  ⚠️ صفحه‌های «مشتری و پول» از سرورِ حساب می‌خوانند و این‌جا هیچ
     *  سرورِ حسابی بالا نیست، پس مرورگر برای هر خواندن یک سطرِ
     *  «Failed to load resource … 409» در کنسول می‌گذارد. آن **جوابِ
     *  سرور** است، نه خطای جاوااسکریپت، و همان چیزی است که این صفحه‌ها
     *  باید آرام نشانش بدهند. هر چیزِ دیگری — از جمله ۵۰۰ و استثنای
     *  واقعی — همچنان سنجه را می‌شکند.
     */
    //  و فقط برای همان صفحه‌ها، نه برای همهٔ پنل: اگر روزی صفحهٔ دیگری
    //  ۴۰۹ بدهد باید دیده شود.
    const fromAccount = ACCOUNT_PAGES.has(route);
    const jsErrors = consoleErrors.filter((line) =>
      !(fromAccount && /Failed to load resource.*\b(409|503)\b/.test(line)));
    check(`${route} بدونِ خطای جاوااسکریپت`, jsErrors.length === 0, jsErrors.join(' | '));
  }


  /*
   *  ⛔ اشتراکِ هر برنامه داخلِ بخشِ خودش (۱۴۰۵/۰۸/۰۹): نشانیِ کهنه به همان
   *  بخش و زبانه می‌رسد، و عوض کردنِ زبانهٔ درونی `#subs`ِ پمپ‌بنزین‌ها را
   *  نمی‌اندازد (وگرنه تازه‌سازی به «حساب‌ها» برمی‌گشت).
   */
  console.log('\n── اشتراک‌ها در بخشِ هر برنامه ──');
  await page.goto(`${BASE}/subscriptions?app=pump&tab=reps`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  check('‎/subscriptions?app=pump&tab=reps‎ ⇒ ‎/stations?view=reps#subs‎',
    new URL(page.url()).pathname === '/stations' && page.url().includes('view=reps') && page.url().endsWith('#subs'), page.url());
  await page.locator('main button', { hasText: 'پلن‌ها و قیمت‌ها' }).first().click();
  await page.waitForTimeout(300);
  check('زبانهٔ درونی ‎?view=‎ را عوض می‌کند و ‎#subs‎ می‌ماند',
    page.url().includes('view=plans') && page.url().endsWith('#subs'), page.url());
  await page.goto(`${BASE}/customers?app=shop&q=a%40b.af`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(300);
  check('‎/customers?app=shop&q=…‎ ⇒ میزِ فروشگاه، زبانهٔ اشتراک، با همان جست‌وجو',
    new URL(page.url()).pathname === '/shop' && page.url().includes('tab=subs') && page.url().includes('q=a%40b.af')
      && (await page.locator('main input[placeholder="نام، ایمیل، شماره…"]').inputValue()) === 'a@b.af', page.url());

  console.log('\n── جست‌وجوی سراسری (Ctrl+K) ──');
  await page.keyboard.press('Control+KeyK');
  await page.waitForTimeout(300);
  const paletteOpen = await page.locator('input[placeholder]').count();
  check('پنجرهٔ جست‌وجو با Ctrl+K باز می‌شود', paletteOpen > 0);
  await page.keyboard.type('اعلان');
  await page.waitForTimeout(250);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => location.pathname === '/notices', null, { timeout: 8000 });
  check('تایپ و Enter مستقیم به همان بخش می‌برد', page.url().endsWith('/notices'), page.url());
  await page.keyboard.press('Control+KeyK');
  await page.waitForTimeout(200);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const closed = await page.evaluate(() => !document.querySelector('.fixed.inset-0.z-\\[70\\]'));
  check('Esc پنجره را می‌بندد', closed);

  console.log('\n── محلِ انبار از خودِ رابط ──');
  await page.goto(`${BASE}/control/storage`, { waitUntil: 'networkidle' });
  await page.fill('input[dir="ltr"]', storageRoot);
  await page.click('button:has-text("ذخیره")');
  await page.waitForTimeout(900);
  check('محلِ انبار از رابط تنظیم شد', fs.existsSync(storageRoot));

  //  ⛔ صفحهٔ «پروژه‌ها» در ۱.۵۰.۱۵ برداشته شد؛ نشانیِ قدیمی‌اش به «سرورها» می‌رود
  await page.goto(`${BASE}/control/projects`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  check('نشانیِ قدیمیِ پروژه‌ها به سرورها می‌رود', /\/control\/servers$/.test(page.url()), page.url());

  console.log('\n── تمِ روشن و تیره ──');
  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      localStorage.setItem('hlp.theme', JSON.stringify(value).replace(/"/g, ''));
    }, theme);
    await page.goto(`${BASE}/control`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(500);
    const applied = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    check(`تمِ ${theme} اعمال شد`, applied === theme, String(applied));

    // متن و پس‌زمینه باید واقعاً از هم جدا باشند (نه سفید روی سفید)
    const contrast = await page.evaluate(() => {
      const parse = (c) => (c.match(/\d+/g) || []).slice(0, 3).map(Number);
      const lum = ([r, g, b]) => {
        const f = (v) => {
          const x = v / 255;
          return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const body = getComputedStyle(document.body);
      const a = lum(parse(body.color));
      const b = lum(parse(body.backgroundColor));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
    check(`تمِ ${theme} کنتراستِ کافی دارد (${contrast.toFixed(1)}:1)`, contrast >= 7);

    await page.screenshot({ path: path.join(shots, `control-${theme}.png`), fullPage: true });
  }

  console.log('\n── تصویرِ صفحه‌های اصلی ──');
  for (const [route, name] of [['/control/servers', 'servers'], ['/control/routing', 'routing'], ['/control/monitoring', 'monitoring']]) {
    await page.goto(`${BASE}${route}`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true });
  }
  console.log('\n── موبایل ──');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/control`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('در موبایل نوار افقی نمی‌آید', overflow <= 2, String(overflow));
  await page.screenshot({ path: path.join(shots, 'control-mobile.png'), fullPage: true });

  console.log(`\n  📸 تصویرها: ${shots}`);
} catch (e) {
  fail++;
  console.log(`\n❌ خطای غیرمنتظره: ${e.stack}`);
  console.log(serverOut.slice(-2500));
} finally {
  try {
    await browser?.close();
  } catch { /* بسته شد */ }
  server.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 800));
  server.kill('SIGKILL');
  if (!process.env.CC_SHOTS) await fsp.rm(tmp, { recursive: true, force: true });
}

console.log('\n════════════════════════════════════');
console.log(`  موفق: ${pass}    ناموفق: ${fail}`);
console.log('════════════════════════════════════\n');
process.exit(fail ? 1 : 0);
