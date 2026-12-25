// Record local liveness without posting a recurring green message.
// A power/network cut requires an independent observer (outage workflow).
import { getSetting, setSetting } from '../db.js';

const KEY = 'support_tg_beat';
let target = null;
let lastBeat = 0;
const interval = () => Number(process.env.HLP_TG_HEARTBEAT_MS ?? 60000);
export async function beat(tg, tok, chatId) {
  const now = Date.now();
  if (!interval() || now - lastBeat < interval()) return;
  lastBeat = now;
  const previous = getSetting(KEY, {}) || {};
  target = { tg, tok, chatId };
  if (previous.msgId && String(previous.chatId) === String(chatId)) {
    await tg(tok, 'deleteMessage', { chat_id: chatId, message_id: previous.msgId }).catch(() => {});
  }
  setSetting(KEY, { chatId, at: now });
}

export async function markOffline() {
  if (!target || !interval() || getSetting('support_tg_prefs', {})?.alerts === false) return;
  const { tg, tok, chatId } = target;
  target = null;
  if (String(getSetting(KEY, {})?.chatId) !== String(chatId)) return;
  await tg(tok, 'sendMessage', { chat_id: chatId, text: '🔴 مرکز فرمان در حال خاموش شدن است.' }, 2500).catch(() => {});
}
