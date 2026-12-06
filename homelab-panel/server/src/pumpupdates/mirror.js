// ---------------------------------------------------------------------------
//  آینهٔ به‌روزرسانیِ برنامهٔ پمپ — برنامه از همین سرور آپدیت می‌گیرد
//
//  خواستهٔ صاحب سامانه (۱۴۰۵/۰۷/۱۹): «کاری کن که از سرور آپدیت بگیره برنامه و
//  سرور هم از گیت‌هاب نسخه‌های جدیدِ پمپ رو بگیره، که درجا که توی گیت‌هاب
//  آپدیت رو گذاشتم سرور ببینه و به برنامه بگه.»
//
//      گیت‌هاب ──(هر ۲ دقیقه، با ETag)──▶ همین سرور: <dataDir>/pump-updates/<نسخه>/
//      برنامهٔ پمپ ──GET /api/pump-updates/latest──▶ همین سرور (از راهِ تونل)
//
//  ⛔ **برنامه دیگر لازم نیست گیت‌هاب را بشناسد**، و مخزنِ کد می‌تواند خصوصی
//  شود: این سرور با توکنِ گاوصندوقِ پنل («github:update-token») می‌خواند.
//
//  ⛔ **هیچ فایلی بی سنجش منتشر نمی‌شود**: اول `SHA256SUMS.txt`، بعد هر بسته با
//  همان هش سنجیده می‌شود؛ یکی نخورد ⇒ نسخهٔ قبلی سرِ جایش می‌ماند. و برنامه
//  خودش دوباره همان هش (و اگر کلید دارد، امضای فهرست) را می‌سنجد — پس این
//  آینه فقط رساننده است، نه جای اعتماد.
//
//  ⛔ **فایل نیمه‌کاره هرگز دیده نمی‌شود**: دانلود در پوشهٔ `.part` است و
//  `current.json` فقط وقتی (اتمی) نوشته می‌شود که همه‌چیز سالم باشد.
//
//  ⚠️ فقط آن‌چه برنامه به کار می‌برد گرفته می‌شود: نصاب (هر دو معماری در یک
//  فایل)، بسته‌های کوچکِ «PumpYaqobi-app-<پایه>.zip» و فهرستِ چک‌سام. زیپ‌های
//  کاملِ ۱۲۰ مگابایتی گرفته نمی‌شوند — برنامه نصاب را بر آن‌ها ترجیح می‌دهد.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { config } from '../config.js';
import { get as httpGet, getJson } from '../update/http.js';
import { githubToken } from '../update/github.js';
import { checkQuota, observeQuota, quotaScope } from '../update/github-quota.js';
import { LAYOUT } from '../update/layout.js';

/**
 * روشن است؟ پیش‌فرض: برنامهٔ ویندوز (`packaged`) و نصبِ یک‌دستوره
 * (`HLP_PUMP_MIRROR=1` در core.env). در نصب از روی مخزن و همهٔ آزمون‌ها
 * خاموش — وگرنه هر آزمونی ۱۷۰ مگابایت از گیت‌هاب می‌کشید.
 */
export function mirrorEnabled() {
  const env = process.env.HLP_PUMP_MIRROR;
  if (env === '0') return false;
  if (env === '1') return true;
  return LAYOUT === 'packaged';
}

/** مخزنِ انتشارِ برنامهٔ پمپ — فقط همین سرور می‌داندش، نه برنامه. */
export function pumpRepo() {
  return String(process.env.HLP_PUMP_REPO || 'vil3ntec-it/pump-staion-yaqobi').trim();
}

//  ⚠️ `HLP_GITHUB_API` فقط برای آزمون است (همان قلابِ update/github.js).
function api() {
  return (process.env.HLP_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');
}

export function mirrorDir() {
  return path.join(config.dataDir, 'pump-updates');
}

export const SUMS = 'SHA256SUMS.txt';
const VERSION = /^\d+(?:\.\d+){1,3}$/;
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

/** کدام فایل‌های انتشار گرفته می‌شوند. */
export function wanted(name) {
  if (!SAFE_NAME.test(name)) return false;
  if (name === SUMS || name === `${SUMS}.sig` || name === 'version.txt') return true;
  if (/^PumpYaqobi-app-[A-Za-z0-9]+\.zip$/.test(name)) return true;   // بستهٔ کوچک
  if (/^PumpYaqobi-Setup(-[A-Za-z0-9]+)?\.exe$/.test(name)) return true;
  return false;
}

export function normalizeVersion(tag) {
  const v = String(tag || '').replace(/^v/i, '').trim();
  return VERSION.test(v) ? v : '';
}

/** «hash  name» ⇒ Map(name → hash کوچک) */
export function parseSums(text) {
  const out = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})\s+\*?(.+?)\s*$/.exec(line);
    if (m) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

function headers(extra = {}) {
  const h = {
    accept: 'application/vnd.github+json',
    'user-agent': 'control-center-pump-mirror',
    'x-github-api-version': '2022-11-28',
    ...extra,
  };
  const token = githubToken();
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

async function readJson(file) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
}

async function writeJsonAtomic(file, value) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o644 });
  await fsp.rename(tmp, file);
}

async function sha256Of(file) {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/** نسخه‌ای که همین حالا سرو می‌شود (یا null). */
export async function current() {
  const cur = await readJson(path.join(mirrorDir(), 'current.json'));
  if (!cur || !normalizeVersion(cur.version) || !Array.isArray(cur.assets)) return null;
  return cur;
}

// ---------------------------------------------------------------------------
//  🚦 درِ پخش — «آپدیت روی سرور باشد ولی تا خودم نخواهم به هیچ برنامه‌ای نرود»
//
//  خواستهٔ صاحب سامانه (۱۴۰۵/۰۷/۱۹). دو حالت، در `release.json`:
//
//      auto  هر نسخهٔ سالمی که از گیت‌هاب رسید همان لحظه به برنامه‌ها می‌رود
//            (رفتارِ ۱.۵۰.۳۰ — پیش‌فرض، تا هیچ نصبی بی‌خبر از کار نیفتد)
//      hold  نسخهٔ تازه گرفته و سنجیده می‌شود ولی برنامه‌ها همان «منتشرشده» را
//            می‌بینند، تا مدیر خودش «انتشار» را بزند
//
//  ⛔ «آن‌چه برنامه‌ها می‌بینند» فقط از `served()` می‌آید — هم `/latest` و هم
//  درِ فایل‌ها. نسخهٔ نگه‌داشته از درِ عمومی **دانلود هم نمی‌شود**؛ فقط از
//  درِ پنل (برای آزمودن روی کامپیوترِ خودِ مدیر).
// ---------------------------------------------------------------------------
export const MODES = Object.freeze(['auto', 'hold']);

/** حالِ درِ پخش. */
export async function releaseState() {
  const r = (await readJson(path.join(mirrorDir(), 'release.json'))) || {};
  return {
    mode: MODES.includes(r.mode) ? r.mode : 'auto',
    published: normalizeVersion(r.published) || null,
    previous: normalizeVersion(r.previous) || null,
    at: r.at || null,
    by: r.by || null,
    stable: normalizeVersion(r.stable) || null,
    stablePrevious: normalizeVersion(r.stablePrevious) || null,
    stableAt: r.stableAt || null,
    stableBy: r.stableBy || null,
    candidate: r.candidate && normalizeVersion(r.candidate.version)
      ? { version: normalizeVersion(r.candidate.version), since: r.candidate.since || null, crashes: Number(r.candidate.crashes) || 0,
          installs: Number(r.candidate.installs) || 0 }
      : null,
  };
}

async function writeRelease(next) {
  await fsp.mkdir(mirrorDir(), { recursive: true });
  await writeJsonAtomic(path.join(mirrorDir(), 'release.json'), next);
}

/** فهرستِ یک نسخهٔ گرفته‌شده (یا null). */
export async function manifestOf(version) {
  if (!normalizeVersion(version)) return null;
  const m = await readJson(path.join(mirrorDir(), version, 'manifest.json'));
  if (m && m.version === version && Array.isArray(m.assets)) return m;
  //  ⚠️ نسخه‌ای که پیش از ۱.۵۰.۳۱ گرفته شده فقط در current.json فهرست دارد
  const cur = await current();
  return cur && cur.version === version ? cur : null;
}

/**
 * نسخه‌ای که برنامه‌ها همین حالا می‌بینند (یا null = «هیچ چیزی بیرون نمی‌رود»).
 */
export async function served() {
  const r = await releaseState();
  if (r.mode === 'auto') return current();
  return r.published ? manifestOf(r.published) : null;
}

// ---------------------------------------------------------------------------
//  🛤️ دو کانال — شورا، ت۱ (۱۴۰۵/۰۷/۲۰)
//
//  «هر مرج یک نسخه است و همه همان لحظه می‌گیرند — برای حسابداری زیاد.»
//
//      آزمایشی  (‎?channel=testing‎) همان رفتارِ امروز: تازه‌ترین نسخهٔ سالم
//      پایدار   (پیش‌فرض — برنامه‌ای که هیچ کانالی نمی‌گوید همین است)
//
//  ⛔ **نسخهٔ پایدار فقط از «نامزد» می‌آید**: نخستین نسخهٔ تازه‌ای که پس از
//  پایدارِ امروز رسید نامزد می‌شود و **هفت روز ثابت می‌ماند** — نسخه‌های تازه‌تر
//  جایش را نمی‌گیرند. پس پایدار هفته‌ای حداکثر یک بار عوض می‌شود، هر قدر هم
//  نسخه بیاید.
//  ⛔ **هفت روز بی گزارشِ کرش** (`client_errors`ِ سرورِ حساب با همان نسخه):
//  صفر ⇒ پایدار می‌شود؛ بیش از صفر ⇒ کنار می‌رود و تازه‌ترین نامزد می‌شود؛
//  نتوانستیم بپرسیم (سرورِ حساب خاموش) ⇒ **پایدار نمی‌شود**، دورِ بعد دوباره.
//  ⛔ **«صفر کرش» به‌تنهایی کافی نیست** (شورا، د۶): نسخه‌ای که هیچ‌کس نصبش
//  نکرده هم صفر کرش دارد. دستِ‌کم `minInstalls()` دستگاهِ واقعی باید با همان
//  نسخه با سرورِ حساب همگام شده باشند (‎sync_devices.app_version‎). و هر دو عدد
//  **شمرده** می‌شوند (‎COUNT‎ روی سرورِ حساب)، نه از فهرستِ ۵۰۰تاییِ آخرین خطاها
//  که نسخهٔ کهنه را از قلم می‌انداخت. سرورِ حسابِ کهنه که این در را ندارد ⇒
//  «نتوانستیم بپرسیم» ⇒ پایدار نمی‌شود (دکمهٔ «پایدار کن» در پنل سرِ جایش).
//  ⛔ **پخشِ خاموش هر دو کانال را می‌بندد** (۱.۵۰.۳۱ سرِ جایش): در حالتِ
//  «hold» هر دو همان «منتشرشده» را می‌بینند.
//  ⚠️ نخستین بار پایدار همان تازه‌ترینِ امروز است — هیچ نصبی عقب نمی‌رود.
// ---------------------------------------------------------------------------
export const CHANNELS = Object.freeze(['stable', 'testing']);

/** روزهای ماندن روی آزمایشی (‎HLP_PUMP_STABLE_DAYS‎ فقط برای آزمون). */
export function stableDays() {
  const n = Number(process.env.HLP_PUMP_STABLE_DAYS);
  return Number.isFinite(n) && n >= 0 ? n : 7;
}

/** کمینهٔ دستگاه‌های واقعی روی نامزد (‎HLP_PUMP_STABLE_MIN_INSTALLS‎). */
export function minInstalls() {
  const n = Number(process.env.HLP_PUMP_STABLE_MIN_INSTALLS);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 3;
}

/**
 * حالِ یک نسخه: ‎{ crashes, installs }‎ — یا null وقتی نشد پرسید.
 * ‎installs‎ = دستگاه‌هایی که با همین نسخه همگام شده‌اند؛ ‎crashes‎ = گزارش‌های خطا.
 */
export async function versionHealth(version) {
  try {
    const file = process.env.HLP_PUMP_CRASHES_FILE;          // فقط آزمون
    if (file) {
      const m = await readJson(file);
      if (!m) return null;                                  // «سرورِ حساب نرسید»
      const v = m[version] ?? m['*'] ?? 0;
      if (v && typeof v === 'object') {
        return { crashes: Number(v.crashes) || 0, installs: Number(v.installs) || 0 };
      }
      return { crashes: Number.isFinite(Number(v)) ? Number(v) : 0, installs: 0 };
    }
    const { cloudRaw } = await import('../stations/cloud.js');
    const out = await cloudRaw('GET', '/api/admin/sync/version-health', { query: { app: 'pump', version } });
    const crashes = Number(out?.crashes);
    const installs = Number(out?.installs);
    if (!Number.isFinite(crashes) || !Number.isFinite(installs)) return null;
    return { crashes, installs };
  } catch {
    return null;
  }
}

/** آن‌چه یک کانال همین حالا می‌بیند (یا null). */
//  ⛔ از ۱۴۰۵/۰۷/۲۲ هر دو کانال **همان نسخهٔ منتشرشده** را می‌بینند — خواستهٔ
//  صاحب سامانه: «درجا که توی گیت‌هاب گذاشتم سرور ببینه و به برنامه بگه».
//  نگه‌داشتنِ هفت‌روزه بن‌بست بود: «کمینهٔ نصب» از دستگاه‌هایی شمرده می‌شد که
//  روی همان کانالِ پایدار بودند و نامزد را هرگز نمی‌گرفتند، پس پایدار هیچ‌وقت
//  جلو نمی‌رفت و برنامه‌ها روی نسخهٔ کهنه «به‌روز است» می‌گفتند. کنترلِ مدیر
//  همان «پخشِ خاموش» و «کامپیوترهای آزمایشی» است. ⛔ دوباره جدایش نکنید.
export async function servedFor(_channel = 'stable') {
  return served();
}

// ---------------------------------------------------------------------------
//  🧪 کامپیوترهای آزمایشی (۱۴۰۵/۰۷/۲۱)
//
//  «نسخهٔ آزمایشی را دونه‌دونه دستی نصب می‌کنم؛ همین را توی برنامه آپدیت بشه،
//  و اگر خواستم بعداً با روشن کردن به همه برود.»
//
//  فهرستِ کدِ چند پمپِ ثبت‌شده (کامپیوترهای خودِ مدیر)، در ‎testers.json‎ کنارِ
//  ‎release.json‎. برنامهٔ پمپی که با **رمزِ برنامهٔ همان پمپ** (نه رمزِ خواندنِ
//  کیو‌آر) بپرسد و کدش در این فهرست باشد، تازه‌ترین نسخهٔ سالمِ روی سرور
//  (‎current()‎) را می‌گیرد — پخشِ خاموش و کانالِ پایدار برایش نیست.
//  ⛔ بقیه — رمزِ غلط، رمزِ خواندن، پمپِ بیرونِ فهرست — مو‌به‌مو همان پاسخِ
//  همیشگی را می‌گیرند، نه خطایی که بگوید کدام کد هست.
//  ⛔ سنجیدنِ رمز کارِ درِ عمومی است (‎routes/pump-updates.js‎)؛ این‌جا فقط
//  فهرست نگه داشته می‌شود.
// ---------------------------------------------------------------------------
export const MAX_TESTERS = 50;
const TESTER_CODE = /^[a-z0-9_-]{1,48}$/;

/** فهرستِ پمپ‌های آزمایشی. */
export async function testerState() {
  const t = (await readJson(path.join(mirrorDir(), 'testers.json'))) || {};
  const codes = Array.isArray(t.codes) ? t.codes.filter((c) => typeof c === 'string' && TESTER_CODE.test(c)) : [];
  return { codes: [...new Set(codes)].slice(0, MAX_TESTERS), at: t.at || null, by: t.by || null };
}

export async function testers() { return (await testerState()).codes; }

/** فهرست را عوض می‌کند (کدها پیش از این در روتر با دفترِ پمپ‌ها سنجیده شده‌اند). */
export async function setTesters(codes, { by = null } = {}) {
  if (!Array.isArray(codes)) throw Object.assign(new Error('bad_testers'), { status: 400 });
  const clean = [...new Set(codes.map((c) => String(c || '').trim().toLowerCase()))];
  if (clean.some((c) => !TESTER_CODE.test(c))) throw Object.assign(new Error('bad_station_code'), { status: 400 });
  if (clean.length > MAX_TESTERS) throw Object.assign(new Error('too_many_testers'), { status: 400 });
  await fsp.mkdir(mirrorDir(), { recursive: true });
  await writeJsonAtomic(path.join(mirrorDir(), 'testers.json'), { codes: clean, at: new Date().toISOString(), by: by || 'admin' });
  return testerState();
}

/** آن‌چه یک پمپِ آزمایشی می‌بیند: تازه‌ترین نسخهٔ سنجیده‌شده (یا null). */
export async function servedForTester() {
  return current();
}

/**
 * گامِ کانالِ پایدار — پس از هر دورِ آینه (حتی «چیزی عوض نشده»: زمان می‌گذرد).
 * ⛔ هیچ فایلی این‌جا دانلود یا پاک نمی‌شود؛ فقط ‎release.json‎.
 */
export async function advanceStable({ now = Date.now(), log = () => {} } = {}) {
  const r = await releaseState();
  const cur = await current();
  if (!cur) return r;
  const iso = new Date(now).toISOString();
  const next = { ...r };
  const save = async () => { await writeRelease(next); return releaseState(); };

  if (!r.stable || !(await manifestOf(r.stable))) {
    next.stable = cur.version; next.stableAt = iso; next.stableBy = 'first'; next.candidate = null;
    return save();
  }
  if (cur.version === r.stable || compareVersions(cur.version, r.stable) < 0) {
    if (r.candidate) { next.candidate = null; return save(); }
    return r;
  }
  const cand = r.candidate;
  if (!cand || compareVersions(cand.version, r.stable) <= 0 || !(await manifestOf(cand.version))) {
    next.candidate = { version: cur.version, since: iso, crashes: 0 };
    return save();
  }
  const age = now - Date.parse(cand.since || iso);
  if (age < stableDays() * 86_400_000) return r;
  const health = await versionHealth(cand.version);
  if (health === null) return r;                        // نپرسیدیم ⇒ پایدار نمی‌شود
  const { crashes, installs } = health;
  if (crashes === 0 && installs < minInstalls()) {
    //  ⛔ د۶: کسی هنوز نصبش نکرده ⇒ «بی کرش» معنایی ندارد؛ نامزد می‌ماند
    if (cand.installs === installs && cand.crashes === 0) return r;
    next.candidate = { ...cand, crashes: 0, installs };
    log(`نسخهٔ ${cand.version} هنوز روی ${installs} دستگاه است (کمینه ${minInstalls()}) و پایدار نشد`);
    return save();
  }
  if (crashes === 0) {
    next.stablePrevious = r.stable; next.stable = cand.version; next.stableAt = iso; next.stableBy = 'auto';
    next.candidate = cur.version !== cand.version ? { version: cur.version, since: iso, crashes: 0 } : null;
    log(`نسخهٔ ${cand.version} هفت روز بی کرش ماند و پایدار شد`);
    return save();
  }
  //  کرش داشت ⇒ کنار، و تازه‌ترین نامزد (اگر همان است، می‌ماند و شمرده می‌شود)
  next.candidate = cur.version !== cand.version
    ? { version: cur.version, since: iso, crashes: 0 }
    : { ...cand, crashes, installs };
  log(`نسخهٔ ${cand.version} ${crashes} گزارشِ کرش داشت و پایدار نشد`);
  return save();
}

/** «همین را پایدار کن» از پنل — فقط نسخهٔ گرفته‌شده. */
export async function promoteStable(version, { by = null } = {}) {
  const v = normalizeVersion(version);
  if (!v || !(await manifestOf(v))) throw Object.assign(new Error('version_not_mirrored'), { status: 404 });
  const r = await releaseState();
  const next = { ...r, stableAt: new Date().toISOString(), stableBy: by || 'admin' };
  if (r.stable !== v) { next.stablePrevious = r.stable; next.stable = v; }
  if (r.candidate && compareVersions(r.candidate.version, v) <= 0) next.candidate = null;
  await writeRelease(next);
  return releaseState();
}

/** حالت را عوض می‌کند. نگه داشتن همان نسخهٔ امروز را «منتشرشده» قفل می‌کند. */
export async function setMode(mode, { by = null } = {}) {
  if (!MODES.includes(mode)) throw Object.assign(new Error('bad_mode'), { status: 400 });
  const r = await releaseState();
  const cur = await current();
  const next = { ...r, mode, at: new Date().toISOString(), by };
  if (mode === 'hold') {
    //  ⛔ آن‌چه برنامه‌ها امروز می‌گیرند همان بماند — نه بیشتر، نه کمتر
    if (r.mode === 'auto') {
      const now = cur?.version || null;
      if (now !== r.published) { next.previous = r.published; next.published = now; }
    }
  } else if (cur && cur.version !== r.published) {
    next.previous = r.published;
    next.published = cur.version;
  }
  await writeRelease(next);
  return releaseState();
}

/** یک نسخهٔ گرفته‌شده را برای همهٔ برنامه‌ها منتشر می‌کند (یا عقب می‌برد). */
export async function publish(version, { by = null } = {}) {
  const v = normalizeVersion(version);
  const m = v ? await manifestOf(v) : null;
  if (!m) throw Object.assign(new Error('version_not_mirrored'), { status: 404 });
  const r = await releaseState();
  const next = { ...r, at: new Date().toISOString(), by };
  if (r.published !== v) { next.previous = r.published; next.published = v; }
  //  ⚠️ در حالتِ خودکار، انتشارِ نسخه‌ای جز تازه‌ترین یعنی «عقب بردن» —
  //  پس خودکار خاموش می‌شود، وگرنه دورِ بعدِ آینه همان را برمی‌گرداند.
  const cur = await current();
  if (r.mode === 'auto' && cur && cur.version !== v) next.mode = 'hold';
  await writeRelease(next);
  return releaseState();
}

/** نسخه‌های روی دیسک (تازه‌ترین اول). */
export async function versions() {
  const out = [];
  let entries = [];
  try { entries = await fsp.readdir(mirrorDir(), { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (!e.isDirectory() || !normalizeVersion(e.name)) continue;
    const m = await manifestOf(e.name);
    if (!m) continue;
    out.push({
      version: m.version,
      name: m.name || null,
      notes: m.notes || '',
      publishedAt: m.publishedAt || null,
      mirroredAt: m.mirroredAt || null,
      assets: m.assets.map((a) => ({ name: a.name, size: a.size })),
    });
  }
  return out.sort((a, b) => compareVersions(b.version, a.version));
}

export function compareVersions(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** حالِ آینه — برای کارِ اتوماسیون و صفحهٔ پنل. */
export async function status() {
  const cur = await current();
  const st = (await readJson(path.join(mirrorDir(), 'state.json'))) || {};
  const r = await releaseState();
  const out = await served();
  const stv = await servedFor('stable');
  return {
    stable: stv?.version || null,
    stableAt: r.stableAt,
    stableBy: r.stableBy,
    candidate: null,
    stableDays: stableDays(),
    minInstalls: minInstalls(),
    repo: pumpRepo(),
    enabled: mirrorEnabled(),
    version: cur?.version || null,
    publishedAt: cur?.publishedAt || null,
    mirroredAt: cur?.mirroredAt || null,
    checkedAt: st.checkedAt || null,
    error: st.error || null,
    syncing: syncProgress(),
    mode: r.mode,
    served: out?.version || null,
    previous: r.previous,
    releaseAt: r.at,
    releaseBy: r.by,
    waiting: !!(cur && out?.version !== cur.version && r.mode === 'hold'),
    testers: (await testerState()).codes,
  };
}

/**
 * پیشرفتِ دورِ جاری — برای پنل (‎status().syncing‎).
 * ⛔ (۱۴۰۵/۰۷/۲۰) گزارشِ صاحب سامانه: «میزنم از گیت‌هاب بپرس و همون جا میمونه و
 * دیگه نه دکمه کار میکنه نه اپدیتی رو نشون میده». دکمه منتظرِ دانلودِ کاملِ
 * نصابِ ۱۶۰ مگابایتی می‌ماند و هیچ نشانه‌ای نبود؛ حالا پنل همین را می‌خواند.
 */
let progress = null;

/** پوشهٔ دانلودِ ادامه‌دار یک نسخه — جدا از ‎.part‎، تا شکست آن را پاک نکند. */
function resumeDir(version) {
  return path.join(mirrorDir(), '.dl', version);
}

/**
 * یک فایلِ انتشار را دانلود می‌کند (با توکن، اگر هست) و اندازه را می‌سنجد.
 * ⛔ **ادامه‌دار**: اینترنتِ خانه وسطِ ۱۶۰ مگابایت قطع می‌شود و هر دور از صفر
 * شروع می‌کرد ⇒ نسخهٔ تازه هرگز نمی‌رسید. تکهٔ گرفته‌شده در ‎.dl/<نسخه>/‎ می‌ماند
 * و دورِ بعد با ‎Range‎ از همان‌جا ادامه می‌دهد؛ سرورِ بی‌Range (۲۰۰) ⇒ از نو.
 */
async function download(asset, file, version) {
  //  ⛔ درِ API دارایی، نه `browser_download_url`: همین در برای مخزنِ **خصوصی**
  //  هم کار می‌کند (با توکن). تغییرِ مسیرِ بعدی توکن را نمی‌برد (http.js).
  const url = asset.url || asset.browser_download_url;
  const keep = version ? path.join(resumeDir(version), asset.name) : file;
  await fsp.mkdir(path.dirname(keep), { recursive: true });
  let have = 0;
  try { have = (await fsp.stat(keep)).size; } catch { have = 0; }
  if (asset.size && have > asset.size) { await fsp.rm(keep, { force: true }); have = 0; }
  if (progress) Object.assign(progress, { file: asset.name, got: have, total: asset.size || 0 });

  if (!asset.size || have < asset.size) {
    const h = headers({ accept: 'application/octet-stream' });
    if (have > 0) h.range = `bytes=${have}-`;
    const res = await httpGet(url, { headers: h, timeout: 120_000 });
    if (res.status === 416 && have > 0) {
      res.stream.resume();
    } else {
      if (res.status < 200 || res.status >= 300) {
        res.stream.resume();
        throw new Error(`download_http_${res.status}:${asset.name}`);
      }
      const append = res.status === 206 && have > 0;
      if (!append) have = 0;
      res.stream.on('data', (c) => { if (progress) progress.got = (have += c.length); });
      await pipeline(res.stream, fs.createWriteStream(keep, { flags: append ? 'a' : 'w' }));
    }
  }
  const size = (await fsp.stat(keep)).size;
  if (asset.size && size !== asset.size) {
    if (size > asset.size) await fsp.rm(keep, { force: true });
    throw new Error(`size_mismatch:${asset.name}`);
  }
  if (keep !== file) await fsp.copyFile(keep, file);
}

/**
 * یک دور: «نسخهٔ تازه‌ای روی گیت‌هاب هست؟ بگیر، بسنج، منتشر کن.»
 *
 * ⛔ هیچ‌وقت نسخهٔ سالمِ قبلی را خراب نمی‌کند: هر شکستی فقط در `state.json`
 * می‌نشیند و بارِ بعد دوباره.
 */
//  ⛔ (۱۴۰۵/۰۷/۲۳) **یک دور در هر لحظه، برای همهٔ درها.** گزارشِ صاحب سامانه با عکس:
//  «ENOENT: …\pump-updates\3.1.265.part\PumpYaqobi-Setup.exe» و نسخهٔ تازه هیچ‌وقت نرسید.
//  کارِ دودقیقه‌ایِ اتوماسیون و دکمهٔ «بررسی»ِ پنل هر کدام قفلِ **خودشان** را داشتند، پس دورِ دوم
//  وسطِ دانلودِ ۱۵۵ مگابایتیِ اولی پوشهٔ `.part` را پاک و از نو می‌ساخت و هر دو می‌افتادند — روی
//  اینترنتِ خانه، که دانلود بیش از دو دقیقه طول می‌کشد، **همیشه**. حالا هر صداکننده به همان یک دور
//  می‌پیوندد.
let inflight = null;
export function syncOnce({ log = () => {} } = {}) {
  if (!inflight) {
    progress = { startedAt: new Date().toISOString(), version: null, file: null, got: 0, total: 0 };
    inflight = syncCore({ log }).finally(() => { inflight = null; progress = null; });
  }
  return inflight;
}

/** دورِ جاری (یا null) — پنل بی منتظر ماندن پیشرفت را می‌خواند. */
export function syncProgress() {
  return progress ? { ...progress } : null;
}

async function syncCore({ log = () => {} } = {}) {
  const dir = mirrorDir();
  await fsp.mkdir(dir, { recursive: true });
  const stateFile = path.join(dir, 'state.json');
  const state = (await readJson(stateFile)) || {};
  const cur = await current();

  const note = async (patch) => {
    Object.assign(state, patch, { checkedAt: new Date().toISOString() });
    await writeJsonAtomic(stateFile, state);
  };

  const h = headers();
  const scope = quotaScope(api(), h.authorization);
  const repo = pumpRepo();
  if (!h.authorization && state.missingRepo === repo && state.missingUntil > Date.now()) {
    throw new Error('not_found_or_private_without_token');
  }
  if (state.etag && cur) h['if-none-match'] = state.etag;
  let res;
  try {
    checkQuota(scope);
    res = await getJson(`${api()}/repos/${repo}/releases/latest`, { headers: h, timeout: 20_000 });
    observeQuota(scope, res.status, res.headers, res.json?.message);
  } catch (e) {
    if (e.retryAt && state.error !== e.message) await note({ error: e.message });
    throw e;
  }
  delete state.missingRepo;
  delete state.missingUntil;
  if (res.status === 304) {
    await note({ error: null });
    return { changed: false, version: cur?.version || null };
  }
  if (res.status < 200 || res.status >= 300 || !res.json) {
    const why = res.status === 404 ? 'not_found_or_private_without_token' : `github_http_${res.status}`;
    if (res.status === 404 && !h.authorization) {
      state.missingRepo = repo;
      state.missingUntil = Date.now() + 10 * 60_000;
    }
    await note({ error: why });
    throw new Error(why);
  }

  const rel = res.json;
  const version = normalizeVersion(rel.tag_name);
  if (!version) {
    await note({ error: 'no_version_tag' });
    return { changed: false, version: cur?.version || null };
  }
  const etag = res.headers?.etag || null;

  if (cur && cur.version === version && cur.tag === rel.tag_name) {
    await note({ etag, error: null });
    return { changed: false, version };
  }

  //  ══ ۲) فهرستِ چک‌سام — بی آن هیچ چیزی منتشر نمی‌شود ═════════════════
  //  ⚠️ کوچک‌ها اول: بسته‌های چندمگابایتی پیش از نصابِ ۱۶۰ مگابایتی تمام شوند
  const assets = (rel.assets || []).filter((a) => a && wanted(a.name))
    .sort((a, b) => (a.size || 0) - (b.size || 0));
  if (progress) progress.version = version;
  const sumsAsset = assets.find((a) => a.name === SUMS);
  if (!sumsAsset) {
    await note({ error: 'no_checksums' });
    throw new Error('no_checksums');
  }

  const part = path.join(dir, `${version}.part`);
  await fsp.rm(part, { recursive: true, force: true });
  await fsp.mkdir(part, { recursive: true });

  try {
    log(`نسخهٔ ${version} — گرفتنِ فهرستِ چک‌سام`);
    await download(sumsAsset, path.join(part, SUMS));      // فهرست هر بار تازه
    const sums = parseSums(await fsp.readFile(path.join(part, SUMS), 'utf8'));
    if (sums.size === 0) throw new Error('empty_checksums');

    const manifest = [];
    for (const a of assets) {
      const file = path.join(part, a.name);
      if (a.name !== SUMS) {
        log(`گرفتنِ ${a.name} (${Math.round((a.size || 0) / 1048576)} MB)`);
        await download(a, file, version);
      }
      const size = (await fsp.stat(file)).size;
      let sha = null;
      if (sums.has(a.name)) {
        sha = await sha256Of(file);
        if (sha !== sums.get(a.name)) {
          //  تکهٔ خراب نباید دورِ بعد ادامه داده شود
          await fsp.rm(path.join(resumeDir(version), a.name), { force: true });
          throw new Error(`checksum_mismatch:${a.name}`);
        }
      } else if (/\.(zip|exe)$/i.test(a.name)) {
        //  ⛔ بسته‌ای که در فهرست نیست منتشر نمی‌شود — برنامه هم نصبش نمی‌کرد.
        await fsp.rm(file, { force: true });
        continue;
      }
      manifest.push({ name: a.name, size, sha256: sha });
    }
    if (!manifest.some((m) => /\.(zip|exe)$/i.test(m.name))) throw new Error('no_packages');

    //  ══ ۳) جابه‌جاییِ اتمی ════════════════════════════════════════════════
    const next = {
      version,
      tag: rel.tag_name,
      name: rel.name || `v${version}`,
      notes: rel.body || '',
      publishedAt: rel.published_at || null,
      mirroredAt: new Date().toISOString(),
      assets: manifest,
    };
    await writeJsonAtomic(path.join(part, 'manifest.json'), next);
    const final = path.join(dir, version);
    await fsp.rm(final, { recursive: true, force: true });
    await fsp.rename(part, final);
    await writeJsonAtomic(path.join(dir, 'current.json'), next);
    await note({ etag, error: null });
    await fsp.rm(path.join(dir, '.dl'), { recursive: true, force: true });

    //  ══ درِ پخش: خودکار ⇒ همین حالا منتشر؛ نگه‌داشته ⇒ فقط آماده ════════
    const rel0 = await releaseState();
    if (rel0.mode === 'auto' && rel0.published !== version) {
      await writeRelease({ ...rel0, previous: rel0.published, published: version, at: new Date().toISOString(), by: 'auto' });
    }
    const rel1 = await releaseState();

    //  ══ ۴) نگه‌داری: تازه‌ترین، منتشرشده و یکی پیش از آن ══════════════════
    //  ⛔ نسخهٔ منتشرشده هرگز پاک نمی‌شود، وگرنه در حالتِ نگه‌داشته برنامه‌ها
    //  فهرستی می‌گرفتند که فایلش نیست.
    const keep = new Set([version, cur?.version, rel1.published, rel1.previous,
      rel1.stable, rel1.stablePrevious, rel1.candidate?.version].filter(Boolean));
    for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === '.dl') continue;
      const v = entry.name.replace(/\.part$/, '');
      if (entry.name.endsWith('.part') || !keep.has(v)) {
        await fsp.rm(path.join(dir, entry.name), { recursive: true, force: true });
      }
    }
    log(rel1.mode === 'auto'
      ? `نسخهٔ ${version} آماده شد و به برنامه‌ها می‌رود`
      : `نسخهٔ ${version} روی سرور آماده است — پخش خاموش است، تا «انتشار» را نزنید به هیچ برنامه‌ای نمی‌رود`);
    return { changed: true, version, from: cur?.version || null, held: rel1.mode === 'hold' };
  } catch (e) {
    await fsp.rm(part, { recursive: true, force: true }).catch(() => {});
    await note({ error: String(e.message || e) });
    throw e;
  }
}

/**
 * مسیرِ یک فایل — فقط اگر واقعاً در فهرستِ همان نسخه باشد.
 * ⛔ نام و نسخه از درخواست می‌آیند؛ هیچ‌کدام بی سنجش به مسیر نمی‌رسد.
 *
 * ⛔ درِ عمومی (`any: false`) فقط نسخهٔ منتشرشده و یکی پیش از آن را می‌دهد
 * (دانلودی که وسطِ انتشارِ تازه شروع شده نشکند). نسخهٔ نگه‌داشته فقط از درِ
 * پنل (`any: true`)، برای آزمودن روی کامپیوترِ خودِ مدیر.
 */
export async function filePath(version, name, { any = false, tester = false } = {}) {
  if (!normalizeVersion(version) || !SAFE_NAME.test(String(name || ''))) return null;
  if (name === 'manifest.json') return null;
  if (!any) {
    const r = await releaseState();
    const out = await served();
    const st = await servedFor('stable');
    const allowed = new Set([out?.version, st?.version].filter(Boolean));
    //  ⚠️ «یکی پیش از آن» فقط وقتی از منتشرشده کهنه‌تر است — پس از عقب بردن،
    //  نسخهٔ تازه‌ترِ کنارگذاشته از این در بیرون نمی‌رود.
    if (r.previous && out && compareVersions(r.previous, out.version) < 0) allowed.add(r.previous);
    if (r.mode === 'auto' && r.stablePrevious && st && compareVersions(r.stablePrevious, st.version) < 0) allowed.add(r.stablePrevious);
    //  🧪 پمپِ آزمایشیِ سنجیده‌شده (روتر رمزش را سنجیده) — فقط تازه‌ترین نسخه
    if (tester) {
      const t = await servedForTester();
      if (t) allowed.add(t.version);
    }
    if (!allowed.has(version)) return null;
  }
  const m = await manifestOf(version);
  if (!m || !m.assets.some((a) => a.name === name)) return null;
  const file = path.join(mirrorDir(), version, name);
  try { await fsp.access(file); } catch { return null; }
  return file;
}
