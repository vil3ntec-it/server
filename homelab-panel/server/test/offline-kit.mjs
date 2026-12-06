import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

test('Windows transfer kit restores with its bundled runtime', { skip: process.platform !== 'win32' }, t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'offline-kit-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  function file(name, value) {
    const dest = path.join(tmp, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, value);
  }
  const data = path.join(tmp, 'data');
  const runtime = path.join(tmp, 'program');
  file('data/ControlCenter.home.json', '{}');
  file('profile/Control Center/desktop.json', JSON.stringify({ dataDir: data }));
  file('program/Control Center.exe', 'fixture');
  file('program/resources/server/src/index.js', '//fixture');
  const db = new DatabaseSync(path.join(data, 'panel.db'));
  db.exec('CREATE TABLE settings(key TEXT PRIMARY KEY,value TEXT)');
  file('library/Backups/manual.txt', 'saved library');
  db.prepare('INSERT INTO settings VALUES(?,?)').run('library_root', JSON.stringify(path.join(tmp,'library')));
  db.close();
  const env = { ...process.env, APPDATA: path.join(tmp, 'profile'), VILL3N_MOVE_PASSPHRASE: 'only-a-test-passphrase' };
  const run = (node, args, input) => {
    const r = spawnSync(node, args, { env, input: input + '\n', encoding: 'utf8', timeout: 90000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  const scripts = path.resolve(import.meta.dirname, '../scripts');
  // Invoke the kit from a different installed copy than the one selected for transfer.
  file('other install/Control Center.exe', 'other installation');
  const installedScripts = path.join(tmp, 'other install/resources/server/scripts');
  fs.mkdirSync(installedScripts, { recursive: true });
  for (const name of ['offline-kit.mjs', 'move-server.mjs', 'offline-host.mjs']) {
    fs.copyFileSync(path.join(scripts, name), path.join(installedScripts, name));
  }
  run(process.execPath, [path.join(installedScripts, 'offline-kit.mjs'), 'create', runtime], tmp);
  const kit = path.join(tmp, fs.readdirSync(tmp).find(n => n.startsWith('ControlCenter-Transfer-')));
  const dest = path.join(tmp, 'new host');
  fs.renameSync(data, data + '-old');
  fs.renameSync(runtime, runtime + '-old');
  run(path.join(kit, 'node.exe'), [path.join(kit, 'offline-kit.mjs'), 'restore'], dest);
  assert.ok(fs.existsSync(path.join(dest, 'Start Server.cmd')));
  assert.equal(fs.readFileSync(path.join(dest, 'offline-host/program/Control Center.exe'), 'utf8'), 'fixture');
  assert.ok(fs.existsSync(path.join(dest, 'offline-host-tools/node.exe')));
});
