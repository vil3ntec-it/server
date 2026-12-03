import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { askPassphrase, checkPassphrase, compareManifest, exportData, importData, panelRunning } from './move-server.mjs';

const here = import.meta.dirname;
const cmd = (name, args) => '@echo off\r\nchcp 65001 >nul\r\n"%~dp0' + name + '" "%~dp0' + args + '\r\nif errorlevel 1 pause\r\n';
const toolsDir = 'offline-host-tools';
async function question(message) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(message + ' ')).trim().replace(/^"(.*)"$/, '$1'); }
  finally { rl.close(); }
}

async function make() {
  const home = path.join(process.env.APPDATA, 'Control Center');
  const installed = path.resolve(here, '../../..');
  const program = fs.existsSync(path.join(installed, 'Control Center.exe')) ? installed :
    (process.argv[3] || await question('پوشهٔ نصب مرکز فرمان کجاست؟'));
  let data;
  if (program) {
    let dir = path.resolve(program);
    for (let i = 0; i < 3; i++, dir = path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, 'ControlCenter.home.json'))) { data = dir; break; }
    }
  }
  data ||= JSON.parse(fs.readFileSync(path.join(home, 'desktop.json'), 'utf8')).dataDir;
  if (!program || !data) throw Error('پوشهٔ نصب و پوشهٔ داده لازم است.');
  console.log('پوشهٔ داده:', data);
  if (panelRunning(data)) {
    await question('از کنار ساعت از مرکز فرمان خارج شوید، برنامه‌های سرور را ببندید و اینتر بزنید.');
    if (panelRunning(data)) throw Error('پنل هنوز روشن است.');
  }
  const parent = await question('مسیر یک پوشهٔ موجود برای ذخیرهٔ بسته (مثلاً روی دیسک بیرونی):');
  if (!parent) throw Error('پوشهٔ خروجی انتخاب نشد.');
  const extraRoots = [];
  if (process.stdin.isTTY) {
    for (;;) {
      const folder = await question('اگر برنامه یا فایل‌های سرور دیگری بیرون از پنل دارید، مسیر پوشه‌اش را بدهید. برای ادامه اینتر بزنید:');
      if (!folder) break;
      extraRoots.push(fs.realpathSync(folder));
    }
  }
  const pass = await askPassphrase('رمز فایل (دست‌کم ۱۲ حرف): ');
  checkPassphrase(pass);
  if (await askPassphrase('تکرار رمز: ') !== pass) throw Error('دو رمز یکی نیستند.');
  if (path.basename(process.execPath).toLowerCase() !== 'node.exe') throw Error('برای ساخت ابزار مستقل مقصد، Node.js ویندوز لازم است.');
  const folder = await fsp.mkdtemp(path.join(fs.realpathSync(parent), 'ControlCenter-Transfer-'));
  const file = path.join(folder, 'server.vmove');
  try {
    const restoredOverlay = path.join(data, 'offline-host', 'desktop', 'app-update');
    const overlay = fs.existsSync(restoredOverlay) ? restoredOverlay : path.join(home, 'app-update');
    console.log('در حال ساخت بستهٔ رمزدار…');
    const { manifest } = await exportData({ dataDir: data, out: file, pass, offlineApp: program, extraRoots, overlay: fs.existsSync(overlay) ? overlay : '' });
    await fsp.copyFile(process.execPath, path.join(folder, 'node.exe'));
    for (const name of ['offline-kit.mjs', 'move-server.mjs']) await fsp.copyFile(path.join(here, name), path.join(folder, name));
    await fsp.writeFile(path.join(folder, 'Restore.cmd'), cmd('node.exe', 'offline-kit.mjs" restore'));
    console.log('پوشهٔ انتقال:', folder, '\nتعداد فایل‌ها:', manifest.files.length);
    if (manifest.offlineHost.externalServices.length) console.log('سرویس‌های بیرونی ثبت‌شده که اجرای جداگانه‌شان باید بررسی شود:', manifest.offlineHost.externalServices.join('، '));
    if (manifest.outside.length) console.log('مسیرهای تنظیم‌شدهٔ بیرون از بسته:', manifest.outside.map(v => v.path).join('، '));
    console.log('کل این پوشه را ببرید و روی ویندوز مقصد Restore.cmd را باز کنید.');
  } catch (e) {
    await fsp.rm(folder, { recursive: true, force: true });
    throw e;
  }
}

async function restore() {
  const input = await question('مسیر پوشهٔ خالی برای سرور در این کامپیوتر:');
  if (!input) throw Error('پوشهٔ مقصد انتخاب نشد.');
  const target = path.resolve(input);
  const pass = await askPassphrase('رمز بسته: ');
  console.log('در حال بازیابی و بررسی فایل‌ها…');
  const result = await importData({ file: path.join(here, 'server.vmove'), dataDir: target, pass, requireOfflineHost: true });
  const metadata = result.manifest.offlineHost;
  const compare = compareManifest({ manifest: result.manifest, dataDir: target, checkAccount: false });
  if (!compare.same) throw Error('تطبیق فایل‌های مقصد ناموفق بود: ' + compare.diffs.slice(0, 3).join('، '));
  const bin = path.join(target, toolsDir);
  await fsp.mkdir(bin, { recursive: true });
  for (const name of ['node.exe', 'offline-kit.mjs', 'move-server.mjs']) await fsp.copyFile(path.join(here, name), path.join(bin, name));
  await fsp.writeFile(path.join(bin, 'program.json'), JSON.stringify(metadata.program));
  if (!fs.existsSync(path.join(target, 'ControlCenter.home.json'))) await fsp.writeFile(path.join(target, 'ControlCenter.home.json'), '{}');
  await fsp.writeFile(path.join(target, 'Start Server.cmd'), cmd(toolsDir + '\\node.exe', toolsDir + '\\offline-kit.mjs" start'));
  for (const entry of metadata.includedRoots || []) console.log(entry.source, '→', path.join(target, entry.relative));
  if (metadata.externalServices?.length) console.log('سرویس‌هایی که پنل فقط نشانی‌شان را دارد:', metadata.externalServices.join('، '));
  console.log('فایل‌های مقصد تطبیق داده شدند. برای اجرا:', path.join(target, 'Start Server.cmd'));
}

function start() {
  const data = path.dirname(here);
  const rel = JSON.parse(fs.readFileSync(path.join(here, 'program.json'), 'utf8'));
  const program = path.resolve(data, rel, 'Control Center.exe');
  const inside = path.relative(data, program);
  if (!inside || inside.startsWith('..') || path.isAbsolute(inside)) throw Error('مسیر اجرای برنامه نامعتبر است.');
  const child = spawn(program, ['--user-data-dir=' + path.join(data, 'offline-host', 'desktop')], {
    cwd: path.dirname(program), detached: true, stdio: 'ignore',
    env: { ...process.env, PATH: here + path.delimiter + process.env.PATH },
  });
  child.on('error', e => { console.error(e.message); process.exitCode = 1; });
  child.unref();
}
try {
  if (process.platform !== 'win32') throw Error('این بستهٔ آفلاین برای ویندوز است.');
  if (process.argv[2] === 'restore') await restore();
  else if (process.argv[2] === 'start') start();
  else if (process.argv[2] === 'create') await make();
  else throw Error('create | restore | start');
} catch (e) { console.error(e.message); process.exitCode = 1; }
