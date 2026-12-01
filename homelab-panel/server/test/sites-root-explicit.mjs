import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'panel-root-explicit-'));
process.env.HLP_DATA_DIR = path.join(tmp, 'data');
process.env.HLP_SITES_ROOT = path.join(tmp, 'selected-sites');
const { config, ensureDirs } = await import('../src/config.js');
ensureDirs();
const { db, getSetting, setSetting } = await import('../src/db.js');
const { pinSitesRoot, legacySitesRoot } = await import('../src/sites/portable.js');
const { sitesRoot } = await import('../src/sites/root.js');

test.after(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('an explicit sites root is not replaced by content in the legacy location', (t) => {
  const legacy = legacySitesRoot();
  const read = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...args) =>
    path.resolve(String(dir)) === path.resolve(legacy) ? ['old-site'] : read(dir, ...args));
  assert.equal(pinSitesRoot().pinned, false);
  assert.equal(getSetting('sites_root', null), null);
  assert.equal(sitesRoot(), config.sitesRoot);
});

test('legacy default migration still works without an explicit root', (t) => {
  const legacy = legacySitesRoot();
  const read = fs.readdirSync;
  t.mock.method(fs, 'readdirSync', (dir, ...args) =>
    path.resolve(String(dir)) === path.resolve(legacy) ? ['old-site'] : read(dir, ...args));
  const explicit = process.env.HLP_SITES_ROOT;
  delete process.env.HLP_SITES_ROOT;
  try {
    assert.equal(pinSitesRoot().pinned, true);
    assert.equal(getSetting('sites_root', null), path.resolve(legacy));
  } finally {
    process.env.HLP_SITES_ROOT = explicit;
    setSetting('sites_root', null);
  }
});

test('a previously selected root remains unchanged', () => {
  const selected = path.join(tmp, 'saved-sites');
  fs.mkdirSync(selected);
  setSetting('sites_root', selected);
  assert.equal(pinSitesRoot().reason, 'already_set');
  assert.equal(sitesRoot(), selected);
});
