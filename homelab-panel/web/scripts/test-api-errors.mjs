import assert from 'node:assert/strict';
import test from 'node:test';
import { api, ApiError, fetchBlobUrl, streamApi } from '../src/api.ts';

test('HTTP errors keep their code and surface only readable strings across clients', async t => {
  t.mock.method(globalThis, 'fetch', () => Response.json(body, { status: 403 }));
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  let body;
  for (const [reply, code, message] of [
    [{ error: 'forbidden', detail: { role: 'operator', needed: 'admin' } }, 'forbidden', 'forbidden'],
    [{ error: 'denied', detail: { message: 'Details from server' } }, 'denied', 'Details from server'],
    [{ error: 'denied', detail: {}, message: 'Reason from server' }, 'denied', 'Reason from server'],
    [{ error: 'denied', detail: 'Original reason' }, 'denied', 'Original reason'],
    [{ error: {}, message: [], detail: { message: {} } }, 'request_failed', 'request_failed'],
  ]) {
    body = reply;
    for (const call of [() => api('/test'), () => fetchBlobUrl('/test'), () => streamApi('/test', {}, () => {})]) {
      await assert.rejects(call, err => err instanceof ApiError && err.status === 403 && err.code === code && err.message === message);
    }
  }
});
