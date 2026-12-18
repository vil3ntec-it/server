type Challenge = { status: string; expiresAt: number };

export function secondsRemaining(item: Challenge, now: number) {
  if (item.status !== 'live' || !Number.isFinite(item.expiresAt)) return 0;
  return Math.max(0, Math.ceil((item.expiresAt - now) / 1000));
}

export function codeLabel(item: Challenge, now: number) {
  if (item.status === 'used') return 'codesUsed';
  if (item.status === 'replaced') return 'codesReplaced';
  return secondsRemaining(item, now) ? 'codesActiveHidden' : 'codesExpired';
}
