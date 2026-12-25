import { useState } from 'react';
import { Link2 } from 'lucide-react';
import { api, Card, Notice, StateLoading, useLoad, useTx, useApp } from '../host';

const endpoint = '/api/account-admin/profile-links';
const networks = [
  { id: 'youtube', label: 'YouTube', color: '#E31826', path: 'M22.8 6.4Q22.4 4.3 20.3 4Q12 3 3.7 4Q1.6 4.3 1.2 6.4Q0.3 12 1.2 17.6Q1.6 19.7 3.7 20Q12 21 20.3 20Q22.4 19.7 22.8 17.6Q23.7 12 22.8 6.4ZM10 8L17 12L10 16Z', placeholder: 'https://youtube.com/@name' },
  { id: 'instagram', label: 'Instagram', color: '#C62876', path: 'M8 1H16Q23 1 23 8V16Q23 23 16 23H8Q1 23 1 16V8Q1 1 8 1ZM8 3H16Q21 3 21 8V16Q21 21 16 21H8Q3 21 3 16V8Q3 3 8 3ZM12 6.4A5.6 5.6 0 1 0 12 17.6A5.6 5.6 0 1 0 12 6.4ZM12 8.5A3.5 3.5 0 1 0 12 15.5A3.5 3.5 0 1 0 12 8.5ZM18 4.8A1.3 1.3 0 1 0 18 7.4A1.3 1.3 0 1 0 18 4.8Z', placeholder: 'https://instagram.com/name' },
  { id: 'telegram', label: 'Telegram', color: '#1687C4', path: 'M1 11L21 3Q23 2 22.5 4.5L19 20Q18.7 22 17 21L11 16L8 19L8.5 14L19 6L6 13.5L1 12Q0 11.5 1 11Z', placeholder: 'https://t.me/name' },
  { id: 'tiktok', label: 'TikTok', color: '#151922', path: 'M13 1H17Q17.6 6 22 6V10Q19 10 17 8.5V16A7 7 0 1 1 10.5 9V13A3.1 3.1 0 1 0 13 16Z', placeholder: 'https://tiktok.com/@name' },
];
type Links = Record<string, string>;

export default function ProfileLinksCard() {
  const tx = useTx();
  const { can } = useApp();
  const load = useLoad<{ links: Links }>(endpoint);
  const [draft, setDraft] = useState<Links | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(false);
  const links = draft ?? load.data?.links ?? {};
  const save = async () => {
    if (!draft || saving) return;
    setSaving(true);
    setError(false);
    try {
      const data = await api<{ links: Links }>(endpoint, { method: 'PUT', body: { links: draft } });
      if (!data.links) throw new Error();
      await load.reload();
      setDraft(null);
      setSaved(true);
    } catch { setError(true); } finally { setSaving(false); }
  };
  return <Card title={tx('شبکه‌های اجتماعی پروفایل', 'Profile links', 'د پروفایل ټولنیزې شبکې')} icon={<Link2 size={16} />}>
    {load.error ? <Notice tone="bad">{tx('لینک‌ها بار نشدند', 'Could not load links', 'لینکونه نه دي پورته شوي')}</Notice> :
      !load.data ? <StateLoading /> : <form onSubmit={e => { e.preventDefault(); void save(); }}>
        <div className="grid gap-3 md:grid-cols-2">{networks.map(n =>
          <label key={n.id} className="grid min-w-0 gap-1">
            <span dir="ltr" className="flex items-center gap-2 text-sm font-medium">
              <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" className="rounded-md bg-white p-0.5"><path d={n.path} fill={n.color} fillRule="evenodd" /></svg>
              {n.label}
            </span>
            <input dir="ltr" className="input w-full" type="url" maxLength={512} placeholder={n.placeholder}
              disabled={saving || !can('admin')} value={links[n.id] || ''} onChange={e => {
                setSaved(false); setError(false); setDraft({ ...links, [n.id]: e.target.value });
              }} />
          </label>
        )}</div>
        <p className="my-2 text-xs text-ink-muted">{tx('برای پنهان کردن یک آیکون، لینک آن را پاک و ذخیره کنید.', 'Clear a link and save to hide its icon.', 'د نښې پټولو لپاره لینک پاک او خوندي کړئ.')}</p>
        {error && <Notice tone="bad">{tx('ذخیره نشد. لینک هر صفحه را با https بررسی کنید.', 'Not saved. Check each HTTPS profile link.', 'خوندي نه شو. د پاڼې لینک وګورئ.')}</Notice>}
        {saved && <Notice tone="good">{tx('لینک‌ها روی سرور ذخیره شدند', 'Profile links saved', 'لینکونه خوندي شول')}</Notice>}
        {can('admin') && <button className="btn btn-primary" disabled={!draft || saving}>{tx('ذخیرهٔ لینک‌ها', 'Save links', 'لینکونه خوندي کړئ')}</button>}
      </form>}
  </Card>;
}
