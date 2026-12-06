import { createHash } from 'node:crypto';
import { getSetting, setSetting } from '../db.js';

// The pump mirror, account bundle and panel share the same REST core budget.
// A new credential has its own budget; persist only the deadline and a digest.
export function quotaScope(api, authorization) {
  return 'cc_github_reset_' + createHash('sha256')
    .update(new URL(api).origin + '\n' + (authorization || '')).digest('hex');
}

function limited(until) {
  const time = new Date(until).toLocaleTimeString('fa', { hour: '2-digit', minute: '2-digit' });
  return Object.assign(new Error(`سهمیهٔ درخواست‌های گیت‌هاب موقتاً پر شده است. زمان بررسی دوباره: ${time}`), {
    code: 'github_rate_limited', retryAt: until,
  });
}

export function checkQuota(scope) {
  const until = Number(getSetting(scope, 0));
  if (until > Date.now()) throw limited(until);
}

export function observeQuota(scope, status, headers, message = '') {
  const header = (name) => headers?.get?.(name) ?? headers?.[name];
  const empty = header('x-ratelimit-remaining') === '0';
  const retry = header('retry-after');
  const denied = status === 429 || (status === 403 && (empty || retry || /rate limit|abuse detection/i.test(message)));
  if (!denied && !empty) return;

  const now = Date.now();
  const retryAt = retry && (/^\d+$/.test(retry) ? now + Number(retry) * 1000 : Date.parse(retry));
  const reset = empty && Number(header('x-ratelimit-reset')) * 1000;
  let until = Math.max(Number.isFinite(reset) ? reset : 0, Number.isFinite(retryAt) ? retryAt : 0);
  if (!Number.isFinite(new Date(until).getTime()) || until <= now) until = now + 60_000;
  until = Math.max(until, Number(getSetting(scope, 0)) || 0);
  setSetting(scope, until);
  if (denied) throw limited(until);
}
