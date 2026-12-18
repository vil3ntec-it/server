// The updater compares numeric components. Keep build identity outside the version.
export function nextVersion(base, previous, unchanged) {
  if (!/^\d+\.\d+\.\d+$/.test(base)) throw Error('Invalid account server version');
  if (!previous) return base;
  const match = previous.match(/^(\d+)\.(\d+)\.(\d+)(?:\.\d{12})?$/);
  if (!match) throw Error('Invalid previous release version');
  const old = match.slice(1).map(Number);
  const wanted = base.split('.').map(Number);
  const difference = wanted.map((n, i) => n - old[i]).find(n => n !== 0);
  if (difference > 0) return base;
  if (!unchanged || previous !== old.join('.')) old[2]++;
  return old.join('.');
}
