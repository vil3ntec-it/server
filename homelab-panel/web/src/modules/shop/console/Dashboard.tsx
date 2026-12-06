// ---------------------------------------------------------------------------
//  ۴.۱ — داشبوردِ بخشِ «فروشگاه»: یک کارت برای هر ماژولِ دیدنی، خلاصهٔ هشدارها، پیوندِ سریع — و زیرش نمای امروزِ
//  میز (مشتری، اشتراک‌دار، آنلاین، رو به پایان با ایمیل، پشتیبانی) همان‌طور که صاحبِ سامانه خواسته بود.
//
//  ⛔ هر عدد از ‎/console/summary‎ (سرورِ حساب یا پایگاهِ پنل) با **منبع** و **زمان**؛ نیامده/خطا ⇒ «—» با کد، نه صفر.
//  ⛔ کارتِ هر ماژول جدا نگهبان دارد — یکی بشکند، بقیه سرِ جایشان‌اند.
//  ⛔ ماژولی که هنوز ساخته نشده صادقانه «ساخته نشده» است، بی دکمه و بی عدد.
// ---------------------------------------------------------------------------
import { Link } from 'react-router-dom';
import './dashboard.css';
import { AlertTriangle, BellRing, Info, OctagonAlert } from 'lucide-react';

import { Card, fmtTime, Guarded, type Load, StateLoading, type Tx, useLoad, usePick, useTx } from '../host';
import { Problem } from '../ShopConsole';
import { minutesAgo, shown } from '../consoleData';
import { Dash } from '../ShopDesk';
import { SHELL_API, type ModuleProps, type ServerModule, type Tri } from './contract';
import { WEB_MODULES } from './registry';

type Metric = { id: string; label: Tri; value: unknown; unit?: string; kind?: 'status' | 'time' };
type AlertRow = { level: 'bad' | 'warn' | 'info'; text: Tri; link?: string; module: string; source?: string; at?: number };
type Item = {
  module: string; ok: boolean; reason?: 'no_summary' | 'not_built' | 'error'; source?: string; at?: number | null;
  receivedAt?: number; metrics?: Metric[]; alerts?: AlertRow[]; error?: { code: string; message: string };
};
type Summary = { items: Item[]; alerts: AlertRow[]; fetchedAt: number };

const LEVEL = {
  bad: { color: 'var(--status-critical)', Icon: OctagonAlert },
  warn: { color: 'var(--status-warning)', Icon: AlertTriangle },
  info: { color: 'var(--accent)', Icon: Info },
} as const;

function statusText(tx: Tx, v: unknown) {
  if (v === 'ok') return tx('سالم', 'OK', 'روغ');
  if (v === 'warn') return tx('هشدار', 'Warning', 'خبرتیا');
  if (v === 'down') return tx('از کار افتاده', 'Down', 'ولاړ');
  return '—';
}

function value(tx: Tx, m: Metric) {
  if (m.kind === 'status') return statusText(tx, m.value);
  if (m.kind === 'time') return fmtTime(m.value);
  if (typeof m.value === 'string') return m.value || '—';
  const n = shown(m.value);
  return n === '—' ? n : `${n}${m.unit ? ` ${m.unit}` : ''}`;
}

/** «منبع · سنجیدهٔ آن‌جا / رسیده به پنل · چند دقیقه پیش» */
function Stamp({ item }: { item: Item }) {
  const tx = useTx();
  const at = item.at || item.receivedAt || null;
  const ago = at ? minutesAgo(at, Date.now()) : null;
  return (
    <p className="mt-2 text-xs leading-relaxed text-ink-muted">
      {tx('منبع', 'Source', 'سرچینه')}: <code dir="ltr" className="font-mono">{item.source || '—'}</code> ·{' '}
      {item.at ? tx('سنجیدهٔ منبع', 'measured at source', 'په سرچینه کې') : tx('رسیده به پنل', 'received by panel', 'پینل ته رسېدلی')} {fmtTime(at)}
      {ago !== null && ` (${tx('{n} دقیقه پیش', '{n} min ago', '{n} دقیقې مخکې', { n: shown(ago) })})`}
    </p>
  );
}

function ModuleRow({ info, item }: { info: ServerModule; item: Item | undefined }) {
  const tx = useTx();
  const pick = usePick();
  const def = WEB_MODULES.get(info.id);
  const Icon = def?.icon;
  const title = pick(info.label);
  const link = info.built && def ? `/shop?tab=${info.id}` : null;
  const details = item?.ok && item.reason !== 'no_summary' && Boolean(item.metrics?.length);
  return (
    <div className="py-3 first:pt-1 last:pb-1">
      <div className="flex min-w-0 items-center gap-3">
        {Icon && <Icon aria-hidden size={17} className="shrink-0 text-accent" />}
        {link
          ? <Link to={link} className="min-w-0 break-words font-medium hover:text-accent hover:underline">{title}</Link>
          : <span className="min-w-0 break-words font-medium">{title}</span>}
        {!info.built && <span className="ms-auto text-xs text-ink-soft">{tx('در دست ساخت', 'In development', 'تر جوړېدو لاندې')}</span>}
      </div>
      {!info.built ? null : !item ? <StateLoading /> : item.reason === 'error' || !item.ok && item.reason !== 'no_summary' ? (
        <p className="mt-2 text-sm text-ink-soft">
          {tx('داده در دسترس نیست', 'Data unavailable', 'معلومات نشته')} <code dir="ltr">{item.error?.code}</code>
          {item.error?.message && <span className="block">{item.error.message}</span>}
        </p>
      ) : details ? (
        <details className="mt-1 ps-7">
          <summary className="w-fit cursor-pointer py-1 text-xs text-ink-soft hover:text-accent">
            {tx('آمار بخش', 'Section metrics', 'د برخې شمېرې')}
          </summary>
          <dl className="my-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
            {item.metrics?.map((m) => (
              <div key={m.id} className="min-w-0">
                <dt className="break-words text-xs text-ink-soft">{pick(m.label)}</dt>
                <dd className="tnum break-words text-base font-semibold" dir="auto">{value(tx, m)}</dd>
              </div>
            ))}
          </dl>
          <Stamp item={item} />
        </details>
      ) : item.ok && item.reason !== 'no_summary' ? <Stamp item={item} /> : null}
    </div>
  );
}

function Alerts({ load, modules }: { load: Load<Summary>; modules: ServerModule[] }) {
  const tx = useTx();
  const pick = usePick();
  const d = load.data;
  const alerts = Array.isArray(d?.alerts) ? d!.alerts : [];
  const failed = (Array.isArray(d?.items) ? d!.items : []).filter((x) => x.reason === 'error');
  const label = (id: string) => pick(modules.find((m) => m.id === id)?.label) || id;
  return (
    <Card title={tx('هشدارها', 'Alerts', 'خبرتیاوې')} icon={<BellRing size={15} />}>
      {load.error ? <Problem load={load as Load<unknown>} /> : !d ? <StateLoading /> : (
        <>
          {alerts.length === 0 ? (
            <p className="text-xs text-ink-muted">{tx('از منابعی که سنجیده شد هشداری نیست.', 'No alerts from the sources that were checked.', 'له کتل شویو سرچینو څخه خبرتیا نشته.')}</p>
          ) : (
            <ul className="space-y-1.5">
              {alerts.map((a, i) => {
                const lv = LEVEL[a.level] || LEVEL.info;
                return (
                  <li key={`${a.module}-${i}`} className="flex items-start gap-2 text-sm">
                    <lv.Icon size={15} className="mt-0.5 shrink-0" style={{ color: lv.color }} />
                    <span className="min-w-0 flex-1">
                      {a.link ? <Link className="hover:underline" to={a.link}>{pick(a.text)}</Link> : pick(a.text)}
                      <span className="block text-xs text-ink-muted">{label(a.module)} · <code dir="ltr">{a.source}</code> · {fmtTime(a.at)}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {/* ⛔ «هشداری نیست» فقط برای منابعی که واقعاً جواب دادند — نسنجیده‌ها گفته می‌شوند، نه سبزِ دروغ */}
          {failed.length > 0 && (
            <details className="mt-2 text-sm">
              <summary className="w-fit cursor-pointer rounded py-1 font-medium" style={{ color: 'var(--status-warning)' }}>
                {tx('وضعیت {n} بخش مشخص نیست', '{n} sections could not be checked', 'د {n} برخو حالت معلوم نه دی', { n: shown(failed.length) })}
              </summary>
              <ul className="mt-1 space-y-1 ps-4 text-xs text-ink-soft">
                {failed.map((f) => <li key={f.module}>{label(f.module)} <code dir="ltr">{f.error?.code}</code></li>)}
              </ul>
            </details>
          )}
          <p className="mt-2 text-xs text-ink-muted">{tx('منبع: ‎/console/summary‎ · دریافت', 'Source: /console/summary · received', 'سرچینه: /console/summary · ترلاسه')} {fmtTime(d.fetchedAt)}</p>
        </>
      )}
    </Card>
  );
}

export default function ConsoleDashboard(_props: ModuleProps) {
  const tx = useTx();
  const pick = usePick();
  const mods = useLoad<{ modules: ServerModule[] }>(SHELL_API.modules);
  //  ⚠️ زنده: با هر خبرِ «مشتری/فروش/پشتیبانی» ِ سرورِ حساب دوباره خوانده می‌شود (نه نبضِ کور)
  const sum = useLoad<Summary>(SHELL_API.summary, [], ['customers', 'sales', 'support']);
  const modules = (Array.isArray(mods.data?.modules) ? mods.data!.modules : []).filter((m) => m.id !== 'dash');
  const items = Array.isArray(sum.data?.items) ? sum.data!.items : [];

  return (
    <div className="space-y-4">
      <Alerts load={sum} modules={modules} />
      <div className="shop-dashboard-today">
      <Guarded name={tx('نمای امروز', 'Today', 'نن ورځ')}>
        <Dash />
      </Guarded>
      </div>

      <Card title={tx('بخش‌های فروشگاه', 'Shop sections', 'د پلورنځي برخې')}>
        {mods.error ? <Problem load={mods as Load<unknown>} /> : !mods.data ? <StateLoading /> : (
          <div className="grid gap-x-6 md:grid-cols-2">
            {modules.map((m) => (
              <Guarded key={m.id} name={pick(m.label)} compact>
                <div className="border-b border-line">
                  <ModuleRow info={m} item={sum.error ? { module: m.id, ok: false, reason: 'error', error: { code: sum.code, message: '' } } : items.find((x) => x.module === m.id)} />
                </div>
              </Guarded>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
