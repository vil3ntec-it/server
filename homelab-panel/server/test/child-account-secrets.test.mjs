import test from 'node:test';
import assert from 'node:assert/strict';
import { childBaseEnv } from '../src/lib/child-env.js';

test('site and terminal child environments exclude account and backup credentials', () => {
  const keys = ['API_SECRET', 'OTP_SECRET', 'JWT_SECRET', 'BACKUP_PASSPHRASE', 'BACKUP_SECRETS_KEY', 'LICENSE_PRIVATE_KEY', 'ADMIN_BOOTSTRAP_PASSWORD'];
  const previous = new Map(keys.map(k => [k, process.env[k]]));
  try {
    for (const key of keys) process.env[key] = 'synthetic-secret-for-regression';
    const env = childBaseEnv({ PORT: '58511' });
    for (const key of keys) assert.equal(Object.hasOwn(env, key), false, `${key} must not reach unrelated child processes`);
    assert.equal(env.PORT, '58511');
    const pathKey = Object.keys(process.env).find(key => key.toUpperCase() === 'PATH');
    if (pathKey) assert.equal(env[pathKey], process.env[pathKey]);
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('sensitive variable names are filtered regardless of inherited casing', () => {
  const key = 'Backup_Secrets_Key';
  const previous = process.env[key];
  try {
    process.env[key] = 'fixture';
    assert.equal(Object.keys(childBaseEnv()).some(k => k.toUpperCase() === key.toUpperCase()), false);
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});
