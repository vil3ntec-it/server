import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
test('corrupt persistent keys fail closed without replacing or moving the original', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dailyshop-secrets-test-'));
  const account = path.join(dir, 'account-server');
  fs.mkdirSync(account);
  const file = path.join(account, 'secrets.json');
  const original = '{"apiSecret":"existing-test-secret","hesabpayCredKey":"existing-key"';
  fs.writeFileSync(file, original);
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const sup = await import('./src/account/supervisor.js');
    try { sup.ensureSecrets(); process.exitCode = 2; }
    catch (e) { if (!e.message.includes('secrets.json')) throw e; }
  `], {
    cwd: root, encoding: 'utf8', timeout: 30000, windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
      TEMP: dir, TMP: dir, APPDATA: dir, LOCALAPPDATA: dir,
      NODE_ENV: 'test', HLP_DATA_DIR: dir, HLP_SITES_ROOT: path.join(dir, 'sites'),
      HLP_ACCOUNT_API: 'http://127.0.0.1:9', HLP_ACCOUNT_AUTOSTART: '0',
      HLP_TUNNEL: '0', HLP_AI_ENABLED: '0', HLP_AUTOMATION: '0',
      HLP_STATIONS: '0', HLP_TG_WATCH_MS: '0', HLP_TG_LONGPOLL: '0'
    }
  });
  assert.equal(child.status, 0, `must reject corrupt keys: ${child.stderr}`);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.deepEqual(fs.readdirSync(account), ['secrets.json']);
});
