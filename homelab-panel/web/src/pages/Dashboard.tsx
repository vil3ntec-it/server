// ---------------------------------------------------------------------------
//  داشبورد — کارِ صاحبِ سامانه، نه حالِ سرور
//
//  خواستهٔ صاحب سامانه (۱۴۰۵/۰۷/۱۳، بارِ دوم): «داشبورد متفاوت باشه؛ توی
//  برنامه یک مانیتورینگ است، چرا باید دوباره توی داشبورد ببینم؟ داشبورد برای
//  دیدنِ درآمد و فروشِ من از اشتراک‌های هر برنامه و دیدنِ اشتراک‌های مردم و
//  پشتیبانی و غیره است، نه این‌ها.»
//
//  پس CPU و RAM و دیسک و دما از این صفحه رفتند — همه در «مانیتورینگ» بودند و
//  هستند (`/monitoring`). این‌جا فقط چیزهایی است که هر روز صبح پرسیده می‌شود:
//
//    · هر برنامه چند اشتراکِ فعال دارد، چندتا رو به پایان، این ماه چقدر فروخت
//    · درآمدِ امروز / این ماه / امسال، و نمودارِ دوازده ماه
//    · کدام اشتراک‌ها تا سی روزِ دیگر تمام می‌شوند
//    · چه گفت‌وگوهای پشتیبانی بازند
//    · کدهای شش‌رقمیِ امروز رفتند یا نه
//
//  ⛔ **هیچ عددی این‌جا حساب نمی‌شود** — همه از سرورِ حساب می‌آید
//     (`/api/account-admin/*`)، همان قاعدهٔ همهٔ صفحه‌های مشتری و پول.
//  ⛔ **هیچ نبضی ندارد**: هر بخش با موضوعِ زندهٔ خودش تازه می‌شود
//     (`sales` · `customers` · `support` · `codes`)، همان `useLive`.
//  ⚠️ نیامده «—» است، نه صفر: صفرِ دروغ بدتر از خالی است.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Archive, ChevronLeft, Clock, Fuel, Hash, MessagesSquare, Store, Wallet } from 'lucide-react';
import { moduleMenu } from '../modules/registry';
import { api } from '../api';
import { useLive } from '../useLive';
import { Badge, Card, Skeleton } from '../components/ui';
import { Cell, Notice, Row, Stat, Table } from '../control/ui';
import {
  APP_LABEL, CloudProblem, PageHead, day, daysTone, fa, moment, money, useLoad, type AppId,
} from './account/shared';
import Revenue from './account/Revenue';
import { subsPath } from './account/subsPath';
import type { Expiring, SalesSummary, Thread } from './account/types';

type CodeLite = { app: string; status: string; createdAt: number; sendState: string; logOnly?: boolean };

const APPS: AppId[] = ['pump', 'shop'];
const ICON: Record<AppId, typeof Fuel> = { pump: Fuel, shop: Store };

/** جمعِ یک بخش از پاسخِ فروش، به ازای هر ارز — شکلِ بالادست فرض نمی‌شود. */
function sumOf(rev: SalesSummary['revenue'] | undefined, period: string, app?: AppId): Record<string, number> {
  const out: Record<string, number> = {};
  const bucket = rev?.[period] || {};
  for (const a of app ? [app] : APPS) {
    for (const [cur, n] of Object.entries(bucket[a] || {})) out[cur] = (out[cur] || 0) + Number(n || 0);
  }
  return out;
}

/** «۱۲٬۰۰۰ افغانی · ۳۰۰ دالر» — و «—» وقتی هیچ. */
function moneyList(sums: Record<string, number>): string {
  const parts = Object.entries(sums).filter(([, n]) => n > 0).map(([cur, n]) => money(n, cur));
  return parts.length ? parts.join(' · ') : '—';
}

export default function Dashboard() {
  const summary = useLoad<SalesSummary>('/api/account-admin/sales/summary', [], 'sales');
  const expiring = useLoad<{ expiring: Expiring[]; days: number }>('/api/account-admin/sales/expiring?days=30', [], 'customers');
  const threads = useLoad<{ threads: Thread[]; unread: number }>('/api/account-admin/support/threads?limit=100', [], 'support');

  /*
   *  کدها از دفترِ خودِ پنل و دفترِ سرورِ حساب، همان `/api/codes-admin/live`
   *  که صفحهٔ «کدهای شش‌رقمی» می‌خواند — یک منبع، یک حقیقت.
   */
  const [codes, setCodes] = useState<CodeLite[] | null>(null);
  const loadCodes = useCallback(() => {
    api<{ items: CodeLite[] }>('/api/codes-admin/live')
      .then((r) => setCodes(Array.isArray(r.items) ? r.items : []))
      .catch(() => setCodes([]));
  }, []);
  useEffect(loadCodes, [loadCodes]);
  useLive('codes', loadCodes);

  const s = summary.data;
  const counts = s?.counts || {};
  const exp = Array.isArray(expiring.data?.expiring) ? expiring.data!.expiring : [];
  const open = useMemo(
    () => (Array.isArray(threads.data?.threads) ? threads.data!.threads : [])
      .filter((t) => t.status !== 'closed')
      .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0)),
    [threads.data]
  );
  const codeStats = useMemo(() => {
    const since = Date.now() - 24 * 3600 * 1000;
    const all = codes || [];
    const today = all.filter((c) => Number(c.createdAt || 0) >= since);
    return {
      live: all.filter((c) => c.status === 'live').length,
      today: today.length,
      failed: today.filter((c) => c.sendState === 'failed' || c.logOnly).length,
    };
  }, [codes]);

  /** ارزهایی که واقعاً در دوازده ماهِ اخیر دیده شده‌اند — نمودار برای هر کدام. */
  const currencies = useMemo(() => Array.from(new Set(
    (s?.series || []).flatMap((b) => [...Object.keys(b.shop || {}), ...Object.keys(b.pump || {})])
  )), [s]);

  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-4">
      <PageHead title="مرکز فرمان" actions={
        <nav aria-label="دسترسی سریع" className="flex flex-wrap items-center gap-2">
          {[
            ...moduleMenu('daily').filter((item) => item.key === 'navShops').map((item) => ({
              to: item.to, icon: item.icon, title: 'مدیریت دکان‌ها',
            })),
            { to: '/monitoring', icon: Activity, title: 'وضعیت سرور' },
            { to: '/control/storage?tab=backups', icon: Archive, title: 'پشتیبان‌ها' },
          ].map(({ to, icon: Icon, title }) => (
            <Link key={to} to={to} className="btn btn-sm"><Icon size={15} aria-hidden />{title}</Link>
          ))}
        </nav>
      } />

      {summary.error && <CloudProblem code={summary.code} message={summary.error} onRetry={summary.reload} />}

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)]">
        <Card className="income-panel min-w-0" title="درآمد اشتراک‌ها" icon={<Wallet size={17} />}
          action={<Link className="btn btn-sm" to="/sales">فروش و پرداخت‌ها</Link>}>
          {summary.busy && !s ? <Skeleton rows={3} /> : (
            <>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4">
                <div className="col-span-full rounded-xl bg-surface-sunken px-4 py-3">
                  <dt className="text-sm text-ink-soft">این ماه</dt>
                  <dd className="tnum mt-1 break-words text-3xl font-semibold text-ink">{moneyList(sumOf(s?.revenue, 'month'))}</dd>
                </div>
                {[['امروز', 'today'], ['امسال', 'year']].map(([label, period]) => (
                  <div key={period}>
                    <dt className="text-xs text-ink-soft">{label}</dt>
                    <dd className="tnum mt-1 break-words text-base font-semibold">{moneyList(sumOf(s?.revenue, period))}</dd>
                  </div>
                ))}
              </dl>
              {currencies.length > 0 ? (
                <div className="mt-4 grid gap-3 border-t border-line pt-3">
                  {currencies.map((cur) => <Revenue key={cur} series={s?.series || []} currency={cur} />)}
                </div>
              ) : s && <p className="mt-4 border-t border-line pt-3 text-xs text-ink-soft">نمودار ماهانه هنوز داده‌ای ندارد.</p>}
            </>
          )}
        </Card>

        <Card className="min-w-0" title="اشتراک‌های برنامه‌ها" icon={<Store size={17} />}>
          {summary.busy && !s ? <Skeleton rows={3} /> : (
            <div className="divide-y divide-line">
              {APPS.map((app) => {
                const Icon = ICON[app];
                const c = counts[app];
                const soon = exp.filter((e) => e.app === app).length;
                return (
                  <section key={app} className="py-4 first:pt-0 last:pb-0">
                    <Link to={subsPath(app)} className="mb-3 flex min-h-9 items-center gap-2 rounded-md text-sm font-semibold hover:text-accent">
                      <Icon size={16} className="text-accent" /><span>{APP_LABEL[app]}</span>
                      <ChevronLeft size={15} aria-hidden className="ms-auto" />
                    </Link>
                    <dl className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
                      {[
                        ['فعال', fa(c?.active)],
                        ['پایان تا ۳۰ روز', expiring.data ? fa(soon) : '—'],
                        ['تعلیق یا منقضی', c ? fa((c.suspended || 0) + (c.expired || 0)) : '—'],
                        ['حساب‌ها', fa(c?.tenants)],
                      ].map(([label, count]) => (
                        <div key={label}><dt className="text-xs text-ink-soft">{label}</dt><dd className="tnum text-lg font-semibold">{count}</dd></div>
                      ))}
                    </dl>
                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
                      <span>فروش این ماه <b className="tnum text-ink">{moneyList(sumOf(s?.revenue, 'month', app))}</b></span>
                      <span>فروش امسال <b className="tnum text-ink">{moneyList(sumOf(s?.revenue, 'year', app))}</b></span>
                    </p>
                  </section>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        {/* ── رو به پایان ───────────────────────────────────────────────── */}
        <Card
          className="min-w-0"
          title={`رو به پایان — ${fa(expiring.data?.days || 30)} روزِ آینده`}
          icon={<Clock className="h-4 w-4" />}
          action={<Link className="btn btn-sm" to="/sales?tab=expiring">همه</Link>}
        >
          {expiring.error ? <CloudProblem code={expiring.code} message={expiring.error} onRetry={expiring.reload} />
            : expiring.busy && !expiring.data ? <Skeleton rows={4} />
            : exp.length === 0 ? <Notice tone="good">هیچ اشتراکی تا سی روزِ آینده تمام نمی‌شود.</Notice> : (
              <Table head={['مشتری', 'بخش', 'پلن', 'مانده', 'پایان']}>
                {exp.slice(0, 8).map((e) => {
                  const tone = daysTone(e.daysLeft, false, e.status);
                  return (
                    <Row key={`${e.app}-${e.subscriptionId}`}>
                      <Cell>
                        <p className="font-medium text-ink">{e.tenantName || e.ownerName || '—'}</p>
                        <p className="text-[11px] text-ink-muted">{e.ownerEmail || e.ownerPhone || '—'}</p>
                      </Cell>
                      <Cell><Badge tone={e.app === 'pump' ? 'info' : 'neutral'}>{APP_LABEL[e.app]}</Badge></Cell>
                      <Cell>{e.plan || '—'}</Cell>
                      <Cell><Badge tone={tone.tone}>{tone.text}</Badge></Cell>
                      <Cell className="tnum">{day(e.endsAt)}</Cell>
                    </Row>
                  );
                })}
              </Table>
            )}
          {exp.length > 8 && <p className="mt-2 text-[11px] text-ink-muted">و {fa(exp.length - 8)} تای دیگر — در «اشتراک‌ها».</p>}
        </Card>

        {/* ── پشتیبانی ─────────────────────────────────────────────────── */}
        <Card
          title="گفت‌وگوهای باز پشتیبانی"
          icon={<MessagesSquare className="h-4 w-4" />}
          action={<Link className="btn btn-sm" to="/support">صندوق</Link>}
        >
          {threads.error ? <CloudProblem code={threads.code} message={threads.error} onRetry={threads.reload} />
            : threads.busy && !threads.data ? <Skeleton rows={4} />
            : open.length === 0 ? <Notice tone="good">گفت‌وگوی بازی نیست.</Notice> : (
              <ul className="divide-y divide-line">
                {open.slice(0, 6).map((t) => (
                  <li key={t.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-sm font-medium text-ink">{t.accountName || t.shopName || t.stationName || t.who || '—'}</p>
                      <div className="flex items-center gap-1.5">
                        {Number(t.unreadAdmin) > 0 && <Badge tone="warn">{fa(t.unreadAdmin)} نخوانده</Badge>}
                        <Badge tone={t.app === 'pump' ? 'info' : 'neutral'}>{APP_LABEL[(t.app === 'pump' ? 'pump' : 'shop') as AppId]}</Badge>
                      </div>
                    </div>
                    <p className="mt-1 truncate text-xs text-ink-muted" dir="auto">{t.lastMessage || '—'}</p>
                    <p className="text-[11px] text-ink-muted">{moment(t.updatedAt)}</p>
                  </li>
                ))}
              </ul>
            )}
          {Number(threads.data?.unread) > 0 && (
            <p className="mt-2 text-[11px]" style={{ color: 'var(--status-warning)' }}>{fa(threads.data!.unread)} پیامِ نخوانده در کل</p>
          )}
        </Card>
      </div>

      {/* ── کدهای شش‌رقمی ─────────────────────────────────────────────────── */}
      <Card title="کدهای شش‌رقمی" icon={<Hash className="h-4 w-4" />} action={<Link className="btn btn-sm" to="/codes">همهٔ کدها</Link>}>
        {codes === null ? <Skeleton rows={1} /> : (
          <div className="grid grid-cols-3 gap-3">
            <Stat label="کدهای فعال" value={fa(codeStats.live)} />
            <Stat label="ساخته‌شده در ۲۴ ساعت" value={fa(codeStats.today)} />
            <Stat label="ارسال ناموفق در ۲۴ ساعت" value={fa(codeStats.failed)} tone={codeStats.failed > 0 ? 'bad' : undefined} />
          </div>
        )}
      </Card>
    </div>
  );
}
