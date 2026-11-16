import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from '../../../src/components/ui/icons';
import type { HealthItem, HealthReport } from '../shared/protocol';
import { send } from './rpc';

function Section({ title, hint, items, tone = 'warn' }: { title: [string, string]; hint: string; items: (HealthItem & { count?: number })[]; tone?: 'warn' | 'info' }) {
  const [open, setOpen] = useState(false);
  if (!items.length) return null;
  return (
    <li className="px-3 py-2.5">
      <button type="button" className="flex w-full items-center gap-2.5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className={`flex size-8 shrink-0 items-center justify-center rounded-[10px] ${tone === 'warn' ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300' : 'bg-primary-soft text-primary'}`}><AlertTriangle size={15} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-semibold text-fg">{items.length} {items.length === 1 ? title[0] : title[1]}</span>
          <span className="block text-[12px] text-muted">{hint}</span>
        </span>
      </button>
      {open && <ul className="mt-2 flex flex-col gap-1 pl-10 text-[12.5px] text-fg">{items.map((i) => <li key={i.id} className="truncate">{i.name}{i.count ? <span className="text-danger"> · {i.count.toLocaleString()} breaches</span> : null}</li>)}</ul>}
    </li>
  );
}

/** Vault health: weak, reused, old and breached passwords, and sites offering 2FA you haven't set up. */
export function Health() {
  const [report, setReport] = useState<HealthReport | null>(null);
  const [busy, setBusy] = useState<'basic' | 'breaches' | null>(null);
  const [error, setError] = useState('');
  const run = async (withBreaches: boolean) => {
    setBusy(withBreaches ? 'breaches' : 'basic'); setError('');
    const r = await send({ type: 'health.run', breaches: withBreaches });
    setBusy(null);
    if (r.ok && r.health) setReport(r.health); else if (!r.ok) setError(r.error);
  };
  useEffect(() => { void run(false); }, []);
  const issues = report ? report.weak.length + report.reused.length + report.old.length + report.twoFactorAvailable.length + (report.breached?.length ?? 0) : 0;
  return (
    <div className="flex flex-col gap-3">
      {!report && <div className="flex justify-center py-8"><Loader2 className="animate-spin text-muted" /></div>}
      {report && (
        <div className="flex items-center gap-3 rounded-2xl border border-line p-3">
          <span className={`flex size-10 items-center justify-center rounded-[12px] ${issues ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-600'}`}>{issues ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}</span>
          <div>
            <p className="text-[14px] font-semibold text-fg">{issues ? `${issues} thing${issues === 1 ? '' : 's'} to improve` : 'Looking good'}</p>
            <p className="text-[12px] text-muted">{report.total} logins checked on this device</p>
          </div>
        </div>
      )}
      {report && issues > 0 && (
        <ul className="divide-y divide-line rounded-2xl border border-line">
          <Section title={['breached password', 'breached passwords']} hint="Seen in public data breaches. Change these first." items={report.breached ?? []} />
          <Section title={['reused password', 'reused passwords']} hint="One leak would unlock several accounts." items={report.reused} />
          <Section title={['weak password', 'weak passwords']} hint="Short or simple. Use a generated one." items={report.weak} />
          <Section title={['site offers 2FA you haven’t set up', 'sites offer 2FA you haven’t set up']} hint="Scan their QR code from the 2FA codes tab." items={report.twoFactorAvailable} tone="info" />
          <Section title={['password older than a year', 'passwords older than a year']} hint="Consider rotating important ones." items={report.old} tone="info" />
        </ul>
      )}
      <button type="button" disabled={!!busy} onClick={() => void run(true)} className="flex h-10 items-center justify-center gap-2 rounded-full border border-line text-[13.5px] font-semibold text-fg hover:bg-fg/[0.05] disabled:opacity-60">
        {busy === 'breaches' ? <Loader2 size={15} className="animate-spin" /> : <ShieldCheck size={15} />} Check all for breaches
      </button>
      <p className="text-center text-[11.5px] leading-relaxed text-subtle">Breach checks send only the first 5 characters of each password’s SHA-1 hash to Have I Been Pwned. Your passwords never leave this browser.</p>
      {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
    </div>
  );
}
