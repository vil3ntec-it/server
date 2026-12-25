// Independent of the panel machine. Never use the administrative bot token here.
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export async function inspect(previous, probe, alert, pause = sleep) {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await probe().catch(() => false)) return 'up';
    if (attempt < 2) await pause(15000);
  }
  if (previous !== 'down') await alert();
  return 'down';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { KARMOD_MONITOR_TOKEN: token, KARMOD_MONITOR_CHAT: chat } = process.env;
  if (!token || !chat) {
    console.log('No independent notification bot configured.');
  } else {
    if (!/^[1-9]\d+$/.test(chat) || !/^\d+:[\w-]+$/.test(token)) throw Error('Invalid monitor configuration');
    let previous = '';
    try { previous = readFileSync('.availability', 'utf8'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const next = await inspect(previous, async () => {
      const r = await fetch('https://api.vill3n.top/api/ready', { redirect: 'error', signal: AbortSignal.timeout(10000) });
      return r.ok && (await r.json()).ok === true;
    }, async () => {
      const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(12000),
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: '🔴 کارمود از بیرون در دسترس نیست. سرور یا اینترنت آن را بررسی کنید.' }),
      }).catch(() => null);
      if (!r?.ok || !(await r.json()).ok) throw Error('Alert not delivered');
    });
    if (next !== previous) {
      // Also runnable on a second host from a persistent directory.
      writeFileSync('.availability', next);
      if (process.env.GITHUB_OUTPUT) writeFileSync(process.env.GITHUB_OUTPUT, 'changed=yes\n', { flag: 'a' });
    }
  }
}
