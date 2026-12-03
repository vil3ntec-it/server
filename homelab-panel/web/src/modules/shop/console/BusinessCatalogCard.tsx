import { useState } from 'react';
import { Store } from 'lucide-react';
import { api, Card, Notice, SensitiveDialog, type SensitiveSubmit, StateLoading, useLoad, useTx } from '../host';

const endpoint = '/api/account-admin/console/business-catalog';
type Mode = 'public' | 'private' | 'hidden';
type Policy = { business_type: string; title: string; stable: Mode; preview: Mode; private_user_id: string | null; revision: number };
type Catalog = { types: Policy[]; canChange: boolean };

export default function BusinessCatalogCard() {
  const tx = useTx();
  const load = useLoad<Catalog>(endpoint);
  const [draft, setDraft] = useState<Policy | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const names = {
    public: tx('همه', 'Everyone', 'ټول'),
    private: tx('فقط حساب من', 'Only my account', 'یوازې زما حساب'),
    hidden: tx('پنهان', 'Hidden', 'پټ'),
  };
  const save = async (x: SensitiveSubmit) => {
    if (!draft) return;
    await api(endpoint + '/' + draft.business_type, { method: 'PUT', body: {
      ...x, confirm: true, stable: draft.stable, preview: draft.preview,
      private_user_id: draft.private_user_id?.trim() || null, revision: draft.revision,
    } });
    setConfirm(false);
    setDraft(null);
    setMessage(tx('ذخیره شد', 'Saved', 'خوندي شو') + ' · ' + draft.title);
    await load.reload();
  };
  return <Card title={tx('نمایش صنف‌های فروشگاه', 'Business type visibility', 'د کاروبارونو ښودنه')} icon={<Store size={16} />}>
    <p className="text-xs text-ink-muted">{tx('پنهان‌کردن فقط همین صنف را پس از اتصال از برنامه کنار می‌گذارد. دفترهای ثبت‌شده محفوظ می‌مانند.',
      'Hiding only affects this type after the app connects. Existing records are kept.', 'پټول له اتصال وروسته یوازې په دې صنف اغېز کوي. ثبت شوي معلومات خوندي پاتې کېږي.')}</p>
    {load.error ? <button className="btn btn-sm" onClick={() => void load.reload()}>{tx('خواندن دوباره', 'Retry', 'بیا هڅه')}</button> : !load.data ? <StateLoading /> :
      <ul>{load.data.types.map(row => <li className="py-2" key={row.business_type}>
        <strong>{row.title}</strong> · {tx('عادی', 'Standard', 'عادي')}: {names[row.stable]} · {tx('آزمایشی', 'Preview', 'ازمېښتي')}: {names[row.preview]}
        {load.data?.canChange && <button className="btn btn-sm mx-2" onClick={() => { setDraft({ ...row }); setMessage(''); }}>{tx('ویرایش', 'Edit', 'سمون')}</button>}
      </li>)}</ul>}
    {message && <Notice tone="good">{message}</Notice>}
    {draft && <fieldset className="grid gap-2"><legend>{draft.title}</legend>
      {(['stable', 'preview'] as const).map(k => <label key={k}>{k === 'stable' ? tx('نسخه عادی', 'Standard release', 'عادي نسخه') : tx('کانال آزمایشی', 'Preview channel', 'ازمېښتي چینل')}
        <select className="input mx-2" value={draft[k]} onChange={e => setDraft({ ...draft, [k]: e.target.value as Mode })}>
          {(Object.keys(names) as Mode[]).map(mode => <option key={mode} value={mode}>{names[mode]}</option>)}
        </select></label>)}
      {(draft.stable === 'private' || draft.preview === 'private') && <label>{tx('ایمیل یا شناسهٔ حساب من در دیلی‌شاپ', 'My Daily Shop email or user ID', 'زما د ډیلي شاپ برېښنالیک یا پېژند')}
        <input className="input mx-2" dir="ltr" value={draft.private_user_id || ''} onChange={e => setDraft({ ...draft, private_user_id: e.target.value })}/></label>}
      <div><button className="btn btn-sm" disabled={(draft.stable === 'private' || draft.preview === 'private') && !draft.private_user_id?.trim()} onClick={() => setConfirm(true)}>{tx('ذخیره', 'Save', 'خوندي کول')}</button>
        <button className="btn btn-sm" onClick={() => {setDraft(null); void load.reload();}}>{tx('انصراف', 'Cancel', 'لغوه')}</button></div>
    </fieldset>}
    {confirm && draft && <SensitiveDialog title={draft.title} effect={tx('تنظیم نمایش فقط برای همین صنف اعمال می‌شود.', 'Apply visibility to this type only.', 'بدلون یوازې په دې صنف عملي کېږي.')} needPassword
      onClose={() => setConfirm(false)} onUnknown={() => { void load.reload(); }} onSubmit={save} />}
  </Card>;
}
