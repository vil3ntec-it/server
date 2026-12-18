import { useEffect, useRef, useState } from 'react';
import { api, Card, Notice, useLoad, useTx } from '../host';

type Metric = 'buyers' | 'payments' | 'active' | 'shops' | 'custom';
type Goal = {
  enabled: boolean; target: number; description: string; buyers: number; remaining: number;
  metric?: Metric; current?: number; title?: string; unit?: string; metrics?: Metric[];
};
type Result = { goal: Goal; canEdit: boolean };
const path = '/api/account-admin/console/subscriber-goal';

export default function SubscriberGoal() {
  const tx = useTx();
  const load = useLoad<Result>(path);
  if (!load.data?.goal) return <Card title={tx('هدف KARMOD3', 'KARMOD3 goal', 'د KARMOD3 هدف')}>
    {load.error ? <><Notice tone="bad">{load.error}</Notice><button className="btn" onClick={load.reload}>{tx('تلاش دوباره', 'Retry', 'بیا هڅه')}</button></> : <p>{tx('در حال دریافت هدف…', 'Loading goal…', 'هدف لوستل کېږي…')}</p>}
  </Card>;
  return <GoalForm initial={load.data} />;
}

function GoalForm({ initial }: { initial: Result }) {
  const tx = useTx();
  const [saved, setSaved] = useState(initial.goal);
  const [canEdit, setCanEdit] = useState(initial.canEdit);
  const [enabled, setEnabled] = useState(saved.enabled);
  const [metric, setMetric] = useState<Metric>(saved.metric ?? 'buyers');
  const [target, setTarget] = useState(String(saved.target));
  const [description, setDescription] = useState(saved.description);
  const [title, setTitle] = useState(saved.title ?? '');
  const [unit, setUnit] = useState(saved.unit ?? '');
  const [current, setCurrent] = useState(String(saved.metric === 'custom' ? saved.current : 0));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [stale, setStale] = useState(false);
  const generation = useRef(0);
  const labels = {
    buyers: tx('خریداران یکتای اشتراک', 'Unique subscription buyers', 'د ګډون بېلابېل پېرودونکي'),
    payments: tx('تعداد پرداخت‌های اشتراک', 'Subscription payments', 'د ګډون تادیات'),
    active: tx('دکان‌های دارای اشتراک فعال', 'Shops with active subscriptions', 'د فعال ګډون لرونکي دوکانونه'),
    shops: tx('دکان‌های فعال', 'Active shops', 'فعال دوکانونه'),
    custom: tx('هدف دلخواه با پیشرفت دستی', 'Custom goal with manual progress', 'په لاسي ډول ټاکل شوی هدف'),
  };
  const hints = {
    buyers: tx('خرید تأییدشده یا رسید پرداخت معتبر. هر صاحب دکان یک بار شمرده می‌شود، حتی اگر تمدید کند.', 'Approved purchase or valid receipt. Renewals count once per owner.', 'تایید شوی پېرود یا معتبر رسید. هر مالک یوازې یو ځل شمېرل کېږي.'),
    payments: tx('هر رسید پرداخت مثبت، از جمله تمدید، یک بار شمرده می‌شود. رسید حذف‌شده حساب نمی‌شود.', 'Every positive receipt, including renewals. Deleted receipts are excluded.', 'هر مثبت رسید د تمدید په ګډون شمېرل کېږي، حذف شوي رسیدونه نه حسابېږي.'),
    active: tx('اشتراک فعال با کد یا فعال‌سازی مدیر هم حساب می‌شود. با پایان مهلت، عدد کم می‌شود.', 'Includes code and admin activations. Drops after the grace period.', 'د کوډ او مدیر فعالول هم حسابېږي. د مهلت په پای کې شمېر کمېږي.'),
    shops: tx('همهٔ دکان‌های فعال به جز دکان‌های آزمایشی، با اشتراک یا بدون آن.', 'Active non-test shops, with or without a subscription.', 'ټول فعال غیر ازمایښتي دوکانونه، له ګډون سره یا پرته له هغه.'),
    custom: tx('عنوان، واحد و عدد فعلی را خودتان تعیین می‌کنید. خرید اشتراک آن را تغییر نمی‌دهد.', 'Set your own title, unit and current value. Purchases do not change it.', 'عنوان، واحد او اوسنی شمېر پخپله وټاکئ. پېرود یې نه بدلوي.'),
  };

  // Only refresh the published summary. An unfinished edit stays intact.
  async function refresh() {
    const id = ++generation.current;
    try {
      const result = await api<Result>(path);
      if (generation.current !== id) return;
      setSaved(result.goal); setCanEdit(result.canEdit); setStale(false);
    } catch { if (generation.current === id) setStale(true); }
  }
  useEffect(() => {
    if (pending) return;
    const tick = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => { generation.current++; clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, [pending]);

  const value = saved.current ?? saved.buyers;
  return <Card title={tx('هدف KARMOD3', 'KARMOD3 goal', 'د KARMOD3 هدف')}>
    <div className="mb-4 grid gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong dir="auto">{saved.title || labels[saved.metric ?? 'buyers']}</strong>
        <button type="button" className="btn" disabled={pending} onClick={refresh}>{tx('تازه‌کردن آمار', 'Refresh count', 'شمېر تازه کړئ')}</button>
      </div>
      <progress className="w-full" max={saved.target} value={Math.min(saved.target, value)} aria-label={labels[saved.metric ?? 'buyers']} />
      <p role="status"><bdi>{value} / {saved.target}</bdi> {saved.unit} · {tx('باقی‌مانده', 'Remaining', 'پاتې')} {saved.remaining} · {saved.enabled ? tx('روشن', 'Visible', 'ښکاره') : tx('خاموش', 'Hidden', 'پټ')}</p>
      {stale && <Notice tone="bad">{tx('آمار تازه نشد. آخرین مقدار دریافت‌شده را می‌بینید.', 'Refresh failed. Showing the last known count.', 'شمېر تازه نه شو. وروستی شمېر ښودل کېږي.')}</Notice>}
      {!saved.metrics && <Notice tone="bad">{tx('برای انتخاب نوع هدف، سرور حساب را به‌روز کنید.', 'Update the account server for more goal types.', 'د نورو هدفونو لپاره سرور تازه کړئ.')}</Notice>}
    </div>
    <form className="grid gap-4" onChange={() => { setDone(false); setError(''); }} onSubmit={async e => {
      e.preventDefault();
      if (pending || !canEdit) return;
      generation.current++;
      setPending(true); setError(''); setDone(false);
      try {
        const body = { enabled, target: Number(target), description, metric,
          ...(metric === 'custom' ? { title, unit, current: Number(current) } : {}) };
        const result = await api<Result>(path, { method: 'PUT', body });
        setSaved(result.goal); setCanEdit(result.canEdit); setStale(false);
        setDescription(result.goal.description); setDone(true);
      } catch (err) {
        setError(err instanceof Error ? err.message : tx('ذخیره نشد', 'Save failed', 'خوندي نه شو'));
      } finally { setPending(false); }
    }}>
      <fieldset disabled={pending || !canEdit} className="grid min-w-0 gap-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} />{tx('نمایش نوار هدف در داشبورد', 'Show goal on the dashboard', 'په ډشبورډ کې هدف ښکاره کړئ')}</label>
        <label className="grid gap-1">{tx('مبنای پیشرفت', 'Measure progress by', 'د پرمختګ معیار')}
          <select className="input" value={metric} onChange={e => setMetric(e.target.value as Metric)}>
            {(saved.metrics ?? ['buyers'] as Metric[]).map(m => <option key={m} value={m}>{labels[m]}</option>)}
          </select>
        </label>
        <p className="text-sm">{hints[metric]}</p>
        {metric === 'custom' && <>
          <label className="grid gap-1">{tx('عنوان روی نوار', 'Dashboard title', 'د هدف عنوان')}<input className="input" required maxLength={60} value={title} onChange={e => setTitle(e.target.value)} /></label>
          <label className="grid gap-1">{tx('واحد شمارش', 'Unit', 'واحد')}<input className="input" required maxLength={20} value={unit} onChange={e => setUnit(e.target.value)} /></label>
          <label className="grid gap-1">{tx('عدد فعلی', 'Current value', 'اوسنی شمېر')}<input className="input" type="number" dir="ltr" required min={0} max={10000000} step={1} value={current} onChange={e => setCurrent(e.target.value)} /></label>
        </>}
        <label className="grid gap-1">{tx('عدد هدف', 'Target', 'د هدف شمېر')}<input className="input" type="number" dir="ltr" required min={1} max={10000000} step={1} value={target} onChange={e => setTarget(e.target.value)} /></label>
        <label className="grid gap-1">{tx('توضیح هدف برای مشتریان', 'Goal description for customers', 'پېرودونکو ته د هدف تشریح')}<textarea className="input" rows={3} maxLength={500} value={description} onChange={e => setDescription(e.target.value)} /></label>
        {canEdit && <button className="btn btn-primary justify-self-start" type="submit">{tx('ذخیرهٔ هدف', 'Save goal', 'هدف خوندي کول')}</button>}
      </fieldset>
      {error && <Notice tone="bad">{error}</Notice>}
      {done && <p role="status">{tx('هدف ذخیره شد.', 'Goal saved.', 'هدف خوندي شو.')}</p>}
    </form>
  </Card>;
}
