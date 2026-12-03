// Offline Windows host export. Only registered local workloads and the selected
// Control Center installation are inputs. This module is never exposed as an HTTP route.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DatabaseSync } from 'node:sqlite';

function contains(root, item) {
  const rel = path.relative(root, item);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel));
}

function registeredRoots(snapshot) {
  // This is the private export snapshot. Never record paths in the live database.
  const db = new DatabaseSync(snapshot);
  try {
    const has = (name) => db.prepare('SELECT 1 FROM sqlite_master WHERE type=? AND name=?').get('table', name);
    const roots = [];
    const externalServices = [];
    if (has('settings')) {
      const saved = db.prepare("SELECT value FROM settings WHERE key='library_root'").get();
      if (!saved || !JSON.parse(saved.value)) {
        // Match storage/library.js even when the owner never changed the default.
        const drive = process.platform === 'win32'
          ? ['D:/', 'E:/', 'F:/', 'G:/'].find(root => fs.existsSync(root))
          : undefined;
        const library = process.env.HLP_LIBRARY_ROOT || path.join(drive || os.homedir(), 'HomeServer');
        if (process.env.HLP_LIBRARY_ROOT || fs.existsSync(library)) {
          db.prepare("INSERT OR REPLACE INTO settings (key,value) VALUES ('library_root',?)").run(JSON.stringify(library));
        }
      }
      for (const row of db.prepare("SELECT value FROM settings WHERE key IN ('cc_storage_root','sites_root','library_root')").all()) {
        const value = JSON.parse(row.value);
        if (value) roots.push(value);
      }
    }
    if (has('sites')) {
      for (const site of db.prepare('SELECT * FROM sites').all()) {
        roots.push(site.root_path);
        if (site.kind === 'external') externalServices.push(site.slug);
      }
    }
    if (has('cc_projects')) {
      const external = db.prepare("SELECT name FROM cc_projects WHERE db_kind IN ('postgres','mysql','mongo')").all();
      if (external.length) throw Error('پایگاه دادهٔ جداگانه نیاز به انتقال دارد: ' + external.map(row => row.name).join('، '));
      roots.push(...db.prepare('SELECT storage_path AS p FROM cc_projects WHERE storage_path IS NOT NULL').all().map(row => row.p));
    }
    return { roots: roots.filter(Boolean), externalServices };
  } finally { db.close(); }
}

export function collectOfflineHost({ src, snapshot, out, appDir, overlay, extraRoots = [], items, remap }) {
  const { roots, externalServices } = registeredRoots(snapshot);
  const dirs = [];
  const stamps = new Map();
  function stamp(file) {
    const stat = fs.lstatSync(file);
    return [stat.size, stat.mtimeMs, stat.ctimeMs].join(':');
  }
  const cwd = fs.realpathSync(src);
  const output = path.resolve(fs.realpathSync(path.dirname(out)), path.basename(out));
  const app = fs.realpathSync(appDir);
  if (!fs.existsSync(path.join(app, 'Control Center.exe')) || !fs.existsSync(path.join(app, 'resources', 'server', 'src', 'index.js'))) {
    throw Error('پوشهٔ نصب مرکز فرمان پیدا نشد.');
  }
  const external = [];
  for (const value of [...roots, ...extraRoots]) {
    if (!path.isAbsolute(value)) throw Error('مسیر مطلق نیست: ' + value);
    const root = path.resolve(value);
    if (fs.realpathSync(root).toLowerCase() !== root.toLowerCase()) throw Error('مسیر پیوندی به بررسی نیاز دارد: ' + root);
    if (!contains(cwd, root)) external.push(root);
  }
  const top = [];
  for (const root of external.sort((a, b) => a.length - b.length)) {
    if (!top.some(parent => contains(parent, root))) top.push(root);
  }

  function addTree(root, rel, skip) {
    if (contains(root, output)) throw Error('فایل خروجی باید بیرون از پوشه‌های مبدأ باشد.');
    function walk(dir, base) {
      dirs.push(base);
      stamps.set(dir, stamp(dir));
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const file = path.join(dir, e.name);
        if (skip?.(file)) continue;
        const name = base ? base + '/' + e.name : e.name;
        if (e.isDirectory() && !e.isSymbolicLink()) walk(file, name);
        else if (e.isFile()) {
          stamps.set(file, stamp(file));
          items.push({ name: 'data/' + name, file, stable: true });
        }
        else throw Error('پیوند یا فایل ویژه باید جدا بررسی شود: ' + file);
      }
    }
    walk(root, rel);
  }
  const prefix = 'offline-host';
  if (fs.existsSync(path.join(cwd, prefix)) && !contains(path.join(cwd, prefix), app)) {
    throw Error('نام offline-host در پوشهٔ داده از قبل استفاده شده است.');
  }
  if (!contains(cwd, app) && (fs.existsSync(path.join(cwd, 'offline-host-tools')) || fs.existsSync(path.join(cwd, 'Start Server.cmd')))) throw Error('نام ابزار اجرای مقصد از قبل در مبدأ استفاده شده است.');
  addTree(cwd, '', file => {
    const rel = path.relative(cwd, file);
    return ['panel.db', 'panel.db-shm', 'panel.db-wal', 'panel.db-journal', 'panel.pid', 'restart.flag', '.ready-probe'].includes(rel)
      || /^\.vmove-(?:panel|ready-|importing-)/.test(rel);
  });
  if (!contains(cwd, app)) addTree(app, prefix + '/program');
  if (overlay && !contains(cwd, fs.realpathSync(overlay))) addTree(fs.realpathSync(overlay), prefix + '/desktop/app-update');
  let index = 0;
  const includedRoots = [];
  top.forEach(root => {
    if (contains(root, cwd) || contains(root, app) || root === path.parse(root).root) throw Error('ریشهٔ مشترک یا دیسک کامل قابل افزودن نیست: ' + root);
    let rel;
    do { rel = prefix + '/projects/' + index++; } while (fs.existsSync(path.join(cwd, rel)));
    includedRoots.push({ source: root, relative: rel });
    addTree(root, rel);
    remap(snapshot, root, path.join(cwd, rel));
  });
  return {
    metadata: { directories: dirs.filter(Boolean), externalServices, includedRoots, program: contains(cwd, app) ? path.relative(cwd, app) : prefix + '/program' },
    verify() {
      for (const [file, before] of stamps) if (before !== stamp(file)) throw Error('فایل یا پوشه هنگام ساخت بسته تغییر کرد: ' + file);
    },
  };
}
