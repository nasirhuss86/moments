import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, ChevronDown, CreditCard, FileText, Fingerprint, KeyRound, Loader2, LockKeyhole, Plus, Search, Shield, Star, Trash2, UserRound, Wifi } from '../ui/icons';
import type { AppIcon } from '../ui/icons';
import { Button } from '../ui/Button';
import { useUi } from '../../stores/ui';
import { useSession } from '../../stores/session';
import { useSecureVault } from '../../services/secureVault';
import { analyzePasswordHealth, checkPwnedPassword, openSecretEnvelope, searchSecretEntries, type SecretEntry, type SecretKind } from '../../services/secrets';
import { createSecretRecord, loadSecretRecords, restoreSecretRecord, trashSecretRecord, type SecretRecord } from '../../services/secretRepository';
import { randomToken } from '../../services/vault';
import { SecretDetailSheet, type DecryptedSecret } from './SecretDetailSheet';
import { createEmptySecret, SecretEditorSheet } from './SecretEditorSheet';
import { SecretExportSheet, SecretImportSheet } from './SecretTransfers';
import { SecureDocuments } from './SecureDocuments';

export type SecureVaultTab = 'Passwords' | 'Documents' | 'Health';
const TYPE_OPTIONS: Array<[SecretKind, string, AppIcon]> = [
  ['login', 'Login', KeyRound], ['api_key', 'API key / secret', Shield], ['ssh_key', 'SSH key', Fingerprint],
  ['secure_note', 'Secure note', FileText], ['payment_card', 'Payment card', CreditCard], ['identity', 'Identity', UserRound],
  ['wifi', 'Wi-Fi', Wifi], ['recovery_codes', 'Recovery codes', LockKeyhole],
];
function subtitle(entry: SecretEntry) {
  switch (entry.type) {
    case 'login': return entry.usernames.find(Boolean) || entry.urls[0]?.url || 'Login';
    case 'api_key': return [entry.service, entry.environment === 'custom' ? entry.customEnvironment : entry.environment].filter(Boolean).join(' · ') || 'API key';
    case 'ssh_key': return entry.hosts[0] || 'SSH key';
    case 'secure_note': return 'Secure note';
    case 'payment_card': return entry.cardholder || `•••• ${entry.number.replace(/\D/g, '').slice(-4)}`;
    case 'identity': return entry.legalName || entry.email || 'Identity';
    case 'wifi': return entry.ssid || 'Wi-Fi network';
    case 'recovery_codes': return entry.service || 'Recovery codes';
  }
}
function localDate(time: number) { return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }

function HealthPanel({ rows, onSelect }: { rows: DecryptedSecret[]; onSelect: (row: DecryptedSecret) => void }) {
  const [checking, setChecking] = useState(false);
  const [results, setResults] = useState<Record<string, number | 'error'>>({});
  const [checked, setChecked] = useState(false);
  const report = useMemo(() => analyzePasswordHealth(rows.map(({ record, entry }) => ({ entry, createdAt: record.createdAt }))), [rows]);
  const checkBreaches = async () => {
    setChecking(true); setResults({});
    const unique = new Map<string, string[]>();
    for (const row of rows) if (row.entry.type === 'login' && row.entry.password) unique.set(row.entry.password, [...(unique.get(row.entry.password) ?? []), row.record.id]);
    const result: Record<string, number | 'error'> = {};
    for (const [password, ids] of unique) {
      try {
        const count = await checkPwnedPassword(password);
        for (const id of ids) result[id] = count;
      } catch {
        for (const id of ids) result[id] = 'error';
      }
    }
    setResults(result); setChecked(true); setChecking(false);
  };
  const categories: Array<[string, ReturnType<typeof analyzePasswordHealth>['weak']]> = [
    ['Weak passwords', report.weak], ['Reused passwords', report.reused], ['Older than one year', report.old],
    ['Logins without TOTP', report.noTotp], ['API keys expiring within 30 days', report.expiringApiKeys],
  ];
  return <div className="mt-7 space-y-5">
    <div><h2 className="text-[18px] font-bold text-fg">Password health</h2><p className="mt-1 text-sm text-muted">Checks run locally over decrypted entries while your Secure Vault is open.</p></div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{categories.map(([label, values]) => <div key={label} className="rounded-2xl border border-line bg-surface p-4"><p className="text-sm text-muted">{label}</p><p className="mt-2 text-2xl font-bold text-fg">{values.length}</p></div>)}</div>
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div className="flex items-center gap-2"><Activity size={18} className="text-primary" /><h3 className="font-semibold text-fg">Opt-in breach check</h3></div><Button icon={checking ? Loader2 : Shield} disabled={checking || rows.every((row) => row.entry.type !== 'login' || !row.entry.password)} onClick={() => void checkBreaches()}>{checking ? 'Checking…' : checked ? 'Check again' : 'Check passwords'}</Button></div>
      <p className="mt-2 text-[13px] leading-relaxed text-muted">Only when you press this button, Moments sends the first 5 characters of each password’s SHA-1 hash to Have I Been Pwned. The password and full hash stay in this browser.</p>
      {checked && <div className="mt-4 space-y-2">{rows.filter((row) => row.entry.type === 'login' && row.entry.password).map((row) => <button key={row.record.id} type="button" onClick={() => onSelect(row)} className="flex w-full items-center justify-between gap-3 rounded-xl bg-surface-2 px-3.5 py-3 text-left"><span className="min-w-0 truncate text-sm font-medium text-fg">{row.entry.name}</span><span className={`shrink-0 text-xs font-semibold ${results[row.record.id] === 'error' ? 'text-danger' : results[row.record.id] ? 'text-danger' : 'text-emerald-500'}`}>{results[row.record.id] === 'error' ? 'Unavailable' : typeof results[row.record.id] === 'number' && Number(results[row.record.id]) > 0 ? `${results[row.record.id]} breach matches` : 'No matches'}</span></button>)}</div>}
    </section>
    <div className="rounded-xl bg-surface-2 p-3 text-xs leading-relaxed text-muted"><AlertTriangle size={15} className="mr-1 inline text-amber-500" />Health results are estimates. A strong password does not guarantee that an account has two-factor protection or has never been exposed.</div>
  </div>;
}

export function PasswordManager({ activeTab }: { activeTab: SecureVaultTab }) {
  const key = useSecureVault((state) => state.key);
  const toast = useUi((state) => state.toast);
  const account = useSession((state) => state.account);
  const [rows, setRows] = useState<DecryptedSecret[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [trashView, setTrashView] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const [typeFilter, setTypeFilter] = useState<SecretKind | 'all'>('all');
  const [folderFilter, setFolderFilter] = useState('all');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [sort, setSort] = useState<'name' | 'used' | 'changed'>('name');
  const [lastUsed, setLastUsed] = useState<Record<string, number>>({});
  const [selected, setSelected] = useState<DecryptedSecret | null>(null);
  const [editor, setEditor] = useState<{ record: SecretRecord | null; entry: SecretEntry } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [exportMode, setExportMode] = useState<'encrypted' | 'csv' | null>(null);

  useEffect(() => {
    if (activeTab !== 'Passwords') return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const editing = target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
      if (event.key === '/' && !editing && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeTab]);

  useEffect(() => {
    if (!key) { setRows([]); setLoading(false); return; }
    let active = true;
    setLoading(true); setLoadError('');
    void (async () => {
      try {
        const records = await loadSecretRecords(trashView);
        const opened = await Promise.all(records.map(async (record) => ({ record, entry: await openSecretEnvelope(record, key) })));
        if (active) setRows(opened);
      } catch {
        if (active) { setRows([]); setLoadError('Secure entries could not be opened. Check your connection or unlock the vault again.'); }
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [key, reload, trashView]);

  const folders = useMemo(() => [...new Set(rows.map((row) => row.entry.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);
  const filtered = useMemo(() => {
    let list = searchSecretEntries(rows, query);
    if (typeFilter !== 'all') list = list.filter((row) => row.entry.type === typeFilter);
    if (folderFilter !== 'all') list = list.filter((row) => row.entry.folder === folderFilter);
    if (favoriteOnly) list = list.filter((row) => row.entry.favorite);
    return [...list].sort((a, b) => sort === 'name'
      ? a.entry.name.localeCompare(b.entry.name)
      : sort === 'used' ? (lastUsed[b.record.id] ?? 0) - (lastUsed[a.record.id] ?? 0)
        : b.record.updatedAt - a.record.updatedAt);
  }, [rows, query, typeFilter, folderFilter, favoriteOnly, sort, lastUsed]);

  const [params, setParams] = useSearchParams();
  useEffect(() => {
    if (activeTab !== 'Passwords' || loading || !key) return;
    const wanted = params.get('entry');
    const isNew = params.get('new') === 'password';
    if (!wanted && !isNew) return;
    if (isNew) setEditor({ record: null, entry: createEmptySecret() });
    const row = wanted ? rows.find((r) => r.record.id === wanted) : null;
    if (row) selectRow(row);
    setParams((p) => { p.delete('entry'); p.delete('new'); return p; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params, loading, key, activeTab, rows]);

  const refresh = () => setReload((value) => value + 1);
  const selectRow = (row: DecryptedSecret) => { setSelected(row); setLastUsed((value) => ({ ...value, [row.record.id]: Date.now() })); };
  const updatedRow = (record: SecretRecord, entry: SecretEntry) => {
    const next = { record, entry };
    setRows((current) => current.some((row) => row.record.id === record.id) ? current.map((row) => row.record.id === record.id ? next : row) : [next, ...current]);
    setSelected(next);
  };
  const trashRow = async (row: DecryptedSecret) => {
    if (trashView) return;
    try {
      await trashSecretRecord(row.record);
      setRows((current) => current.filter((item) => item.record.id !== row.record.id));
      setSelected(null); toast('Entry moved to trash for 30 days.');
    } catch (cause) { toast((cause as Error).message || 'The entry could not be moved to trash.'); }
  };
  const restoreRow = async (row: DecryptedSecret) => {
    try {
      await restoreSecretRecord(row.record);
      setRows((current) => current.filter((item) => item.record.id !== row.record.id));
      setSelected(null); toast('Entry restored.');
    } catch (cause) { toast((cause as Error).message || 'The entry could not be restored.'); }
  };
  const importEntries = async (entries: SecretEntry[]) => {
    if (!key) throw new Error('Secure Vault locked. Unlock it and try again.');
    let added = 0;
    for (const entry of entries) {
      const record = await createSecretRecord(`s_${randomToken(16)}`, entry, key);
      setRows((current) => [{ record, entry }, ...current]); added++;
    }
    toast(`${added} ${added === 1 ? 'entry' : 'entries'} imported and encrypted.`);
  };
  const copyDone = () => toast('Copied. Moments will try to clear the clipboard in 30 seconds.');

  if (activeTab === 'Documents') return <SecureDocuments />;

  if (activeTab === 'Health') return <HealthPanel rows={rows} onSelect={(row) => selectRow(row)} />;

  return <div className="mt-7 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-[18px] font-bold text-fg">Passwords & secrets</h2><p className="mt-1 text-sm text-muted">Encrypted in this browser; the server stores ciphertext only.</p></div><div className="flex flex-wrap gap-2">
      {!trashView && <><Button icon={Plus} variant="primary" onClick={() => setEditor({ record: null, entry: createEmptySecret() })}>New entry</Button><Button onClick={() => setImportOpen(true)}>Import</Button><Button onClick={() => setExportMode('encrypted')}>Export encrypted</Button><Button variant="danger" onClick={() => setExportMode('csv')}>Export CSV</Button></>}
      <Button icon={trashView ? KeyRound : Trash2} onClick={() => { setTrashView((value) => !value); setSelected(null); }}>{trashView ? 'Back to passwords' : 'Trash'}</Button>
    </div></div>

    <div className="grid gap-3 rounded-2xl border border-line bg-surface p-3 sm:grid-cols-[minmax(180px,1fr)_auto_auto] sm:p-4">
      <label className="relative min-w-0"><Search size={17} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" /><input ref={searchRef} className="input w-full pl-10" placeholder="Search names, usernames, URLs, tags…  /" value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" /></label>
      <select className="input min-w-0" value={typeFilter} onChange={(event) => setTypeFilter(event.target.value as SecretKind | 'all')}><option value="all">All types</option>{TYPE_OPTIONS.map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}</select>
      <select className="input min-w-0" value={folderFilter} onChange={(event) => setFolderFilter(event.target.value)}><option value="all">All folders</option>{folders.map((folder) => <option key={folder} value={folder}>{folder}</option>)}</select>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3"><button type="button" aria-pressed={favoriteOnly} onClick={() => setFavoriteOnly((value) => !value)} className={`inline-flex h-9 items-center gap-2 rounded-xl px-3 text-xs font-semibold ${favoriteOnly ? 'bg-primary-soft text-primary' : 'bg-surface-2 text-muted hover:text-fg'}`}><Star size={14} weight={favoriteOnly ? 'Filled' : 'Outline'} />Favourites</button><label className="ml-auto flex items-center gap-2 text-xs text-muted"><span>Sort</span><select className="input h-9 py-1.5" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}><option value="name">Name</option><option value="used">Recently used</option><option value="changed">Recently changed</option></select></label><span className="text-xs text-muted">{filtered.length} {filtered.length === 1 ? 'entry' : 'entries'}</span></div>
    </div>

    {loadError && <div role="alert" className="rounded-2xl border border-danger/20 bg-danger/10 p-4 text-sm text-danger">{loadError} <button type="button" onClick={refresh} className="ml-2 font-semibold underline">Retry</button></div>}
    {loading ? <div className="flex items-center justify-center gap-2 rounded-2xl border border-line bg-surface p-10 text-sm text-muted"><Loader2 size={18} className="animate-spin" />Decrypting entries in memory…</div> : filtered.length === 0 ? <div className="rounded-[24px] border border-dashed border-line bg-surface p-9 text-center"><span className="mx-auto grid size-12 place-items-center rounded-2xl bg-primary-soft text-primary"><KeyRound size={22} /></span><h3 className="mt-4 font-semibold text-fg">{trashView ? 'Trash is empty' : rows.length ? 'No matching entries' : 'Your password manager is ready'}</h3><p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted">{trashView ? 'Deleted entries stay here for 30 days and can be restored.' : rows.length ? 'Change the search or filters to see other entries.' : 'Add a login, API key, secure note, card, identity, Wi-Fi network or recovery codes.'}</p>{!trashView && rows.length === 0 && <Button className="mt-5" variant="primary" icon={Plus} onClick={() => setEditor({ record: null, entry: createEmptySecret() })}>Add first entry</Button>}</div> : <div className="overflow-hidden rounded-[22px] border border-line bg-surface divide-y divide-line">
      {filtered.map((row) => { const [kind, label, Icon] = TYPE_OPTIONS.find(([type]) => type === row.entry.type)!; return <button key={row.record.id} type="button" onClick={() => selectRow(row)} className="group flex w-full min-w-0 items-center gap-3.5 px-3.5 py-3.5 text-left transition-colors hover:bg-fg/[0.035] sm:px-5"><span className="grid size-10 shrink-0 place-items-center rounded-[14px] bg-primary-soft text-primary"><Icon size={19} /></span><span className="min-w-0 flex-1"><span className="flex min-w-0 items-center gap-2"><span className="truncate text-[14px] font-semibold text-fg">{row.entry.name}</span>{row.entry.favorite && <Star size={13} className="shrink-0 text-amber-500" weight="Filled" />}<span className="hidden rounded-full bg-surface-2 px-2 py-0.5 text-[10px] font-medium text-muted sm:inline">{label}</span></span><span className="mt-1 block truncate text-[12px] text-muted">{subtitle(row.entry)}{row.entry.folder ? ` · ${row.entry.folder}` : ''}</span></span><span className="hidden shrink-0 text-[11px] text-subtle sm:block">{localDate(row.record.updatedAt)}</span><ChevronDown size={16} className="-rotate-90 shrink-0 text-subtle transition-transform group-hover:translate-x-0.5" /><span className="sr-only">Open {kind.replaceAll('_', ' ')} details</span></button>; })}
    </div>}

    <SecretDetailSheet selected={selected} open={Boolean(selected)} inTrash={trashView} onClose={() => setSelected(null)} onEdit={(value) => { setSelected(null); setEditor(value); }} onTrash={trashRow} onRestore={restoreRow} onChanged={(value) => updatedRow(value.record, value.entry)} onCopied={copyDone} />
    {editor && <SecretEditorSheet open initial={editor.entry} record={editor.record} onClose={() => setEditor(null)} onSaved={updatedRow} onKeepTheirs={updatedRow} />}
    <SecretImportSheet open={importOpen} existing={rows.map((row) => row.entry)} onClose={() => setImportOpen(false)} onImport={importEntries} />
    {exportMode && <SecretExportSheet open mode={exportMode} entries={rows.map((row) => row.entry)} account={account} onClose={() => setExportMode(null)} onDone={() => toast('Secure Vault export ready.')} />}
  </div>;
}
