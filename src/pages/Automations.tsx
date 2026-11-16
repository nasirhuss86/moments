import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertCircle, CheckCircle2, Clock3, Copy, Download, FileAudio, FileVideo,
  Globe, KeyRound, LoaderCircle, LockKeyhole, Magnet, Play, Plus, RefreshCw,
  Save, Settings2, Square, Trash2, Upload, Workflow, X,
} from '../components/ui/icons';
import type { AppIcon } from '../components/ui/icons';
import { PageHeader } from '../components/layout/PageHeader';
import { Button, IconButton } from '../components/ui/Button';
import { Select } from '../components/ui/Select';
import { useUi } from '../stores/ui';
import { keystore } from '../services/vault';
import { createApiKey, revokeApiKey } from '../services/developer';
import {
  cancelAutomationJob,
  deleteColabSettings,
  deleteYoutubeCookies,
  deleteAutomationJob,
  createAutomation,
  deleteAutomation,
  fetchColabSetupToken,
  fetchAutomations,
  queueAutomationJob,
  resumeAutomationJob,
  saveColabSettings,
  setColabRuntimeState,
  saveYoutubeCookies,
  updateAutomation,
  type AutomationConfig,
  type AutomationData,
  type AutomationItem,
  type AutomationJobItem,
  type AutomationOutputMode,
  type AutomationSourceType,
} from '../services/automations';
import { cn, formatBytes } from '../utils/format';

type FormValues = {
  name: string;
  sourceType: AutomationSourceType;
  outputMode: AutomationOutputMode;
  embedMetadata: boolean;
  includeSubtitles: boolean;
};

const EMPTY_FORM: FormValues = {
  name: '',
  sourceType: 'yt-dlp',
  outputMode: 'original',
  embedMetadata: true,
  includeSubtitles: false,
};

function sourceLabel(source: AutomationSourceType) {
  if (source === 'torrent') return 'Torrent / magnet';
  if (source === 'direct') return 'Direct media URL';
  return 'Website via yt-dlp';
}

function outputLabel(output: AutomationOutputMode) {
  if (output === 'audio_mp3') return 'Extract MP3 audio';
  if (output === 'video_best') return 'Best available video';
  return 'Keep source files';
}

function sourceHint(source: AutomationSourceType) {
  if (source === 'torrent') return 'Paste a magnet link or a public .torrent URL.';
  if (source === 'direct') return 'Paste a direct HTTP or HTTPS media file URL.';
  return 'Paste a video or playlist URL supported by yt-dlp. Add a cookies.txt file for sites that require sign-in.';
}

function StatusBadge({ job }: { job: AutomationJobItem }) {
  const running = job.status === 'running';
  const queued = job.status === 'queued';
  const done = job.status === 'done';
  const Icon = running ? LoaderCircle : queued ? Clock3 : done ? CheckCircle2 : AlertCircle;
  const label = running ? 'Running' : queued ? 'Queued' : done ? 'Complete' : job.status === 'cancelled' ? 'Cancelled' : 'Failed';
  return (
    <span className={cn(
      'inline-flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[11.5px] font-semibold',
      running ? 'bg-primary-soft text-primary' : queued ? 'bg-[#f4b942]/15 text-[#a97100] dark:text-[#f4c660]' : done ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-danger/10 text-danger',
    )}>
      <Icon size={13} className={running ? 'animate-spin' : ''} aria-hidden />{label}
    </span>
  );
}

function sourceFavicon(sourceUrl: string) {
  try {
    const url = new URL(sourceUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return new URL('/favicon.ico', url.origin).toString();
  } catch {
    return null;
  }
}

function SourceIcon({ sourceUrl, fallback: Fallback }: { sourceUrl: string; fallback: AppIcon }) {
  const favicon = sourceFavicon(sourceUrl);
  return (
    <span className="relative flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-primary-soft text-primary">
      <Fallback size={19} aria-hidden />
      {favicon && <img src={favicon} alt="" aria-hidden className="absolute inset-0 size-full rounded-[13px] bg-white p-2 object-contain" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}
    </span>
  );
}

function AutomationBuilder({
  initial,
  saving,
  onCancel,
  onSubmit,
}: {
  initial?: AutomationItem;
  saving: boolean;
  onCancel: () => void;
  onSubmit: (values: FormValues & { cookiesText?: string; clearCookies?: boolean }) => Promise<void>;
}) {
  const [values, setValues] = useState<FormValues>(initial ? { name: initial.name, ...initial.config } : EMPTY_FORM);
  const [cookieFile, setCookieFile] = useState<File | null>(null);
  const [clearCookies, setClearCookies] = useState(false);
  const [formError, setFormError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError('');
    if (!values.name.trim()) return setFormError('Give this automation a name.');
    try {
      const cookiesText = cookieFile ? await cookieFile.text() : undefined;
      await onSubmit({ ...values, name: values.name.trim(), cookiesText, clearCookies });
    } catch (error) {
      setFormError((error as Error).message || 'Could not save this automation.');
    }
  };

  const fieldClass = 'mt-1.5 h-11 w-full rounded-[14px] border border-line bg-surface px-3.5 text-[14px] text-fg outline-none transition focus:border-primary/50 focus:ring-2 focus:ring-primary/15';

  return (
    <form onSubmit={(event) => void submit(event)} className="rounded-[22px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[17px] font-bold tracking-[-0.02em] text-fg">{initial ? 'Edit automation' : 'Create an automation'}</h2>
          <p className="mt-1 text-[13px] text-muted">Choose a source and processing profile. You can reuse it for many jobs.</p>
        </div>
        <IconButton icon={X} label="Close" size="sm" onClick={onCancel} />
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <label className="block text-[13px] font-semibold text-fg sm:col-span-2">
          Automation name
          <input className={fieldClass} maxLength={100} value={values.name} onChange={(e) => setValues({ ...values, name: e.target.value })} placeholder="My video archive" />
        </label>
        <label className="block text-[13px] font-semibold text-fg">
          Source connector
          <Select
            label="Source connector"
            className="mt-1.5"
            value={values.sourceType}
            options={[
              { value: 'yt-dlp', label: 'Website / YouTube (yt-dlp)' },
              { value: 'torrent', label: 'Torrent / magnet' },
              { value: 'direct', label: 'Direct media URL' },
            ]}
            onChange={(sourceType) => {
            setValues({ ...values, sourceType, outputMode: sourceType === 'yt-dlp' ? values.outputMode : values.outputMode === 'video_best' ? 'original' : values.outputMode, includeSubtitles: sourceType === 'yt-dlp' && values.includeSubtitles });
            }}
          />
        </label>
        <label className="block text-[13px] font-semibold text-fg">
          Output
          <Select
            label="Output format"
            className="mt-1.5"
            value={values.outputMode}
            options={[
              { value: 'original', label: 'Keep source files' },
              { value: 'audio_mp3', label: 'Extract MP3 audio' },
              ...(values.sourceType === 'yt-dlp' ? [{ value: 'video_best' as const, label: 'Best available video (website sources)' }] : []),
            ]}
            onChange={(outputMode) => setValues({ ...values, outputMode })}
          />
        </label>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <label className="flex min-h-11 items-center gap-2.5 rounded-[14px] bg-fg/[0.035] px-3.5 text-[13px] font-medium text-fg">
          <input type="checkbox" checked={values.embedMetadata} onChange={(e) => setValues({ ...values, embedMetadata: e.target.checked })} className="accent-primary" />
          Keep available media metadata
        </label>
        <label className="flex min-h-11 items-center gap-2.5 rounded-[14px] bg-fg/[0.035] px-3.5 text-[13px] font-medium text-fg">
          <input type="checkbox" checked={values.includeSubtitles} disabled={values.sourceType !== 'yt-dlp'} onChange={(e) => setValues({ ...values, includeSubtitles: e.target.checked })} className="accent-primary" />
          Include available subtitles
        </label>
      </div>

      {values.sourceType !== 'direct' && (
        <label className="mt-4 block text-[13px] font-semibold text-fg">
          Source cookies (optional)
          <input type="file" accept=".txt,text/plain" onChange={(e) => { setCookieFile(e.target.files?.[0] || null); setClearCookies(false); }} className="mt-1.5 block w-full rounded-[14px] border border-line bg-surface px-3 py-2.5 text-[13px] text-muted file:mr-3 file:rounded-full file:border-0 file:bg-primary-soft file:px-3 file:py-1.5 file:text-[12px] file:font-semibold file:text-primary" />
          <span className="mt-1 block text-[12px] font-normal text-muted">Optional per-pipeline fallback for authenticated sources. Saved shared YouTube cookies take priority for YouTube jobs.</span>
          {initial?.hasCookies && !cookieFile && (
            <span className="mt-2 flex items-center gap-2 text-[12px] font-medium text-muted">
              <KeyRound size={14} className="text-primary" /> A cookies file is saved.
              <button type="button" className="text-danger underline underline-offset-2" onClick={() => setClearCookies(true)}>Remove it</button>
            </span>
          )}
          {clearCookies && <span className="mt-1 block text-[12px] font-medium text-danger">Saved site cookies will be removed when you save.</span>}
        </label>
      )}

      <div className="mt-4 rounded-[15px] bg-primary-soft/55 p-3.5 text-[12.5px] leading-relaxed text-muted">
        <p className="font-semibold text-fg">Processing and encryption</p>
        Source URLs, cookies, and a dedicated write key are encrypted at rest. When a job starts, the service temporarily processes the media, then encrypts it before upload to your library. Automation uploads do not use device-only encryption.
      </div>
      {formError && <p role="alert" className="mt-3 text-[13px] font-medium text-danger">{formError}</p>}
      <div className="mt-4 flex justify-end gap-2">
        <Button onClick={onCancel} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="primary" icon={initial ? Settings2 : Plus} disabled={saving}>
          {saving ? 'Saving…' : initial ? 'Save changes' : 'Create automation'}
        </Button>
      </div>
    </form>
  );
}

function JobCard({
  job,
  onResume,
  onCancel,
  onDelete,
}: {
  job: AutomationJobItem;
  onResume: () => void;
  onCancel: () => void;
  onDelete: () => void;
}) {
  let sourceText = job.sourceUrl;
  try { sourceText = new URL(job.sourceUrl).hostname; } catch { /* magnet and unusual source links */ }
  const percent = Math.max(0, Math.min(100, job.progress));
  const active = job.status === 'queued' || job.status === 'running';
  const terminal = job.status === 'done' || job.status === 'failed' || job.status === 'cancelled';
  return (
    <article className="rounded-[18px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-4.5">
      <div className="flex items-start gap-3">
        <SourceIcon sourceUrl={job.sourceUrl} fallback={job.automationName.toLowerCase().includes('music') ? FileAudio : FileVideo} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="max-w-full truncate text-[14px] font-bold text-fg">{job.jobName}</h3>
            <StatusBadge job={job} />
          </div>
          <p className="mt-1 truncate text-[12px] text-muted">
            {job.automationName}
            {job.category && <><span className="px-1 text-subtle">|</span>{job.category}</>}
            {job.label && <><span className="px-1 text-subtle">|</span>{job.label}</>}
            <span className="px-1 text-subtle">|</span> {sourceText}
          </p>
        </div>
        {active && <IconButton icon={X} label="Cancel job" size="sm" onClick={onCancel} />}
        {(job.status === 'failed' || job.status === 'cancelled') && <Button size="sm" icon={RefreshCw} onClick={onResume}>Resume</Button>}
        {terminal && <IconButton icon={Trash2} label="Delete job history" size="sm" variant="danger" onClick={onDelete} />}
      </div>
      {active && (
        <div className="mt-3.5">
          <div className="mb-1.5 flex justify-between gap-3 text-[11.5px] text-muted">
            <span className="min-w-0 flex-1 break-words">{job.stage || 'Waiting for service'}{job.detail && job.stage ? <span className="text-subtle"> · {job.detail}</span> : ''}</span>
            <span className="shrink-0 tabular-nums">{percent}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-primary-soft">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500" style={{ width: (job.status === 'queued' ? 4 : percent) + '%' }} />
          </div>
        </div>
      )}
      {job.error && <p className="mt-3 rounded-xl bg-danger/8 px-3 py-2 text-[12px] leading-relaxed text-danger">{job.error}</p>}
      {job.results.length > 0 && (
        <div className="mt-3.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <span className="text-[12px] font-semibold text-muted">{job.results.length} file{job.results.length === 1 ? '' : 's'} added</span>
          <span className="text-[12px] text-subtle">{formatBytes(job.results.reduce((n, item) => n + item.size, 0))}</span>
          <Link to="/library" className="ml-auto text-[12px] font-semibold text-primary hover:underline">Open library</Link>
        </div>
      )}
    </article>
  );
}

function AutomationCard({
  automation,
  jobs,
  onEdit,
  onDelete,
  onQueue,
  onResume,
  onCancel,
  onDeleteJob,
}: {
  automation: AutomationItem;
  jobs: AutomationJobItem[];
  onEdit: () => void;
  onDelete: () => void;
  onQueue: (url: string, name: string, category: string, label: string) => Promise<void>;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onDeleteJob: (id: string) => void;
}) {
  const [queueOpen, setQueueOpen] = useState(false);
  const [sourceUrl, setSourceUrl] = useState('');
  const [jobName, setJobName] = useState('');
  const [category, setCategory] = useState('');
  const [label, setLabel] = useState('');
  const [queueError, setQueueError] = useState('');
  const [queueing, setQueueing] = useState(false);
  const config: AutomationConfig = automation.config;
  const Icon = config.sourceType === 'torrent' ? Magnet : config.sourceType === 'direct' ? Upload : Globe;
  const latestJob = jobs.reduce<AutomationJobItem | null>((latest, job) => !latest || job.createdAt > latest.createdAt ? job : latest, null);
  const pipelineFavicon = latestJob ? sourceFavicon(latestJob.sourceUrl) : null;

  const submitJob = async (event: FormEvent) => {
    event.preventDefault();
    setQueueError('');
    if (!sourceUrl.trim() || !jobName.trim()) return setQueueError('Enter a source URL and job name.');
    try {
      setQueueing(true);
      await onQueue(sourceUrl.trim(), jobName.trim(), category.trim(), label.trim());
      setSourceUrl('');
      setJobName('');
      setCategory('');
      setLabel('');
      setQueueOpen(false);
    } catch (error) {
      setQueueError((error as Error).message);
    } finally {
      setQueueing(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-[22px] bg-surface shadow-[0_0_0_1px_var(--border)]">
      <div className="flex flex-wrap items-center gap-3.5 p-4 sm:p-5">
        <span className="relative flex size-11 shrink-0 items-center justify-center rounded-[15px] bg-primary-soft text-primary"><Icon size={20} />{pipelineFavicon && <img src={pipelineFavicon} alt="" aria-hidden className="absolute inset-0 size-full rounded-[15px] bg-white p-2.5 object-contain" loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={(event) => { event.currentTarget.style.display = 'none'; }} />}</span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-bold text-fg">{automation.name}</h2>
          <p className="mt-1 text-[12px] text-muted">{sourceLabel(config.sourceType)} <span className="px-1 text-subtle">·</span> {outputLabel(config.outputMode)}</p>
        </div>
        {automation.apiKeyRevoked && <span className="rounded-full bg-danger/10 px-2.5 py-1 text-[11px] font-semibold text-danger">Upload key revoked</span>}
        <Button size="sm" icon={Play} variant="primary" onClick={() => setQueueOpen((open) => !open)} disabled={!automation.enabled || automation.apiKeyRevoked}>Add job</Button>
        <IconButton icon={Settings2} label="Edit automation" size="sm" onClick={onEdit} />
        <IconButton icon={Trash2} label="Delete automation" size="sm" variant="danger" onClick={onDelete} />
      </div>
      {queueOpen && (
        <form onSubmit={(event) => void submitJob(event)} className="border-t border-line bg-fg/[0.02] p-4 sm:p-5">
          <p className="text-[12.5px] leading-relaxed text-muted">{sourceHint(config.sourceType)}</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(200px,0.65fr)]">
            <input className="h-10 min-w-0 rounded-[13px] border border-line bg-surface px-3 text-[13px] text-fg outline-none focus:border-primary/50" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} placeholder={config.sourceType === 'torrent' ? 'magnet:?xt=…' : 'https://…'} />
            <input className="h-10 min-w-0 rounded-[13px] border border-line bg-surface px-3 text-[13px] text-fg outline-none focus:border-primary/50" value={jobName} onChange={(e) => setJobName(e.target.value)} maxLength={100} placeholder="Job name / ID" />
          </div>
          <div className="mt-2 grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <input aria-label="Category" className="h-10 min-w-0 rounded-[13px] border border-line bg-surface px-3 text-[13px] text-fg outline-none focus:border-primary/50" value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} placeholder="Category (optional)" />
            <input aria-label="Label" className="h-10 min-w-0 rounded-[13px] border border-line bg-surface px-3 text-[13px] text-fg outline-none focus:border-primary/50" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder="Label (optional)" />
            <Button size="sm" type="submit" variant="primary" icon={Plus} disabled={queueing}>{queueing ? 'Queueing…' : 'Queue job'}</Button>
          </div>
          {queueError && <p role="alert" className="mt-2 text-[12px] text-danger">{queueError}</p>}
        </form>
      )}
      <div className="border-t border-line px-4 py-3 sm:px-5">
        <p className="text-[11.5px] text-muted">{automation.hasCookies ? 'Site cookies saved for this automation' : 'No site cookies saved'} <span className="px-1 text-subtle">·</span> Upload key {automation.apiKeyPrefix}…</p>
        {jobs.length > 0 && (
          <div className="mt-3 flex flex-col gap-2.5">
            {jobs.slice(0, 3).map((job) => (
              <div key={job.id} className="flex items-center gap-2 text-[12px]">
                <span className="min-w-0 flex-1 truncate text-fg">{job.jobName}</span>
                <StatusBadge job={job} />
                {(job.status === 'queued' || job.status === 'running') && <button type="button" className="text-danger" onClick={() => onCancel(job.id)}>Cancel</button>}
                {(job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') && <button type="button" className="text-muted hover:text-danger" onClick={() => onDeleteJob(job.id)}>Delete</button>}
                {(job.status === 'failed' || job.status === 'cancelled') && <button type="button" className="text-primary" onClick={() => onResume(job.id)}>Resume</button>}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function ReauthNotice({ title, reason, at }: { title: string; reason: string | null; at: number | null }) {
  return (
    <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-[14px] border border-danger/25 bg-danger/[0.06] p-3 text-[12.5px] leading-relaxed text-fg">
      <AlertCircle size={16} className="mt-0.5 shrink-0 text-danger" />
      <p><span className="font-semibold">{title}</span>{reason ? ' ' + reason : ''}{at ? ' (detected ' + new Date(at).toLocaleString() + ')' : ''} Paste a fresh export below and save it; jobs that failed for this reason can then be resumed.</p>
    </div>
  );
}

function YoutubeDownloadCookies({
  settings,
  onSaved,
  toast,
}: {
  settings: NonNullable<AutomationData['youtubeCookies']>;
  onSaved: () => Promise<void>;
  toast: (message: string) => void;
}) {
  const [cookiesText, setCookiesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fieldClass = 'mt-1.5 w-full rounded-[14px] border border-line bg-surface px-3.5 py-2.5 text-[12px] font-mono text-fg outline-none transition focus:border-primary/50 focus:ring-2 focus:ring-primary/15';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!cookiesText.trim()) return;
    setError('');
    setSaving(true);
    try {
      await saveYoutubeCookies(cookiesText.trim());
      setCookiesText('');
      await onSaved();
      toast('Shared YouTube download cookies saved');
    } catch (reason) {
      setError((reason as Error).message || 'Could not save YouTube download cookies.');
    } finally {
      setSaving(false);
    }
  };

  const clear = async () => {
    if (!window.confirm('Clear the shared YouTube cookies? New YouTube jobs will use pipeline cookies if available.')) return;
    setError('');
    setSaving(true);
    try {
      await deleteYoutubeCookies();
      setCookiesText('');
      await onSaved();
      toast('Shared YouTube download cookies cleared');
    } catch (reason) {
      setError((reason as Error).message || 'Could not clear YouTube download cookies.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mt-5 rounded-[20px] border border-line bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-fg/[0.045] text-primary"><KeyRound size={19} /></span>
        <div>
          <h2 className="text-[15px] font-bold text-fg">YouTube download cookies</h2>
          <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted">Paste your YouTube cookies.txt text once. It is encrypted at rest and automatically passed to yt-dlp for every YouTube job in this workspace.</p>
          {settings.configured && <p className="mt-1 text-[12px] font-medium text-muted">{settings.cookieCount} cookies saved{settings.updatedAt ? ' - updated ' + new Date(settings.updatedAt).toLocaleString() : ''}</p>}
        </div>
      </div>
      {settings.reauthRequired && <ReauthNotice title="YouTube cookies need updating." reason={settings.reauthReason} at={settings.reauthAt} />}
      <form onSubmit={(event) => void save(event)} className="mt-4 grid gap-3">
        <label className="block text-[12.5px] font-semibold text-fg">
          Netscape-format cookie file contents
          <textarea className={cn(fieldClass, 'min-h-32 resize-y')} value={cookiesText} onChange={(event) => setCookiesText(event.target.value)} placeholder={settings.configured ? 'Cookies are saved securely. Paste a fresh cookies.txt export here to replace them.' : 'Paste the full contents of your YouTube cookies.txt export here.'} spellCheck={false} />
          <span className="mt-1 block font-normal leading-relaxed text-muted">Use Netscape cookies.txt text, not Cookie-Editor JSON. These are the YouTube cookies yt-dlp uses. Google sign-in cookies below are only for keeping the Colab browser connected.</span>
        </label>
        {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" size="sm" icon={Save} disabled={saving || !cookiesText.trim()}>{saving ? 'Saving...' : 'Save YouTube cookies'}</Button>
          {settings.configured && <Button type="button" size="sm" icon={Trash2} onClick={() => void clear()} disabled={saving}>Clear saved cookies</Button>}
        </div>
      </form>
    </section>
  );
}

function ColabKeeperSettings({
  settings,
  online,
  onSaved,
  toast,
}: {
  settings: NonNullable<AutomationData['colabSettings']>;
  online: boolean;
  onSaved: () => Promise<void>;
  toast: (message: string) => void;
}) {
  const [notebookUrl, setNotebookUrl] = useState(settings.notebookUrl);
  const [cookiesJson, setCookiesJson] = useState('');
  const [saving, setSaving] = useState(false);
  const [copying, setCopying] = useState(false);
  const [runtimeBusy, setRuntimeBusy] = useState(false);
  const [error, setError] = useState('');
  const connected = online && settings.runtimeState === 'running';

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      await saveColabSettings(notebookUrl.trim(), cookiesJson.trim() || undefined);
      setCookiesJson('');
      await onSaved();
      toast('Colab browser connection saved');
    } catch (reason) {
      setError((reason as Error).message || 'Could not save the Colab browser connection.');
    } finally {
      setSaving(false);
    }
  };

  const copySetupCell = async () => {
    setError('');
    setCopying(true);
    try {
      const setup = await fetchColabSetupToken();
      const cell = [`API_URL = ${JSON.stringify(setup.apiUrl)}`, `RUNNER_TOKEN = ${JSON.stringify(setup.token)}`].join('\n');
      await navigator.clipboard.writeText(cell);
      toast('Connection details copied');
    } catch (reason) {
      setError((reason as Error).message || 'Could not copy the setup cell.');
    } finally {
      setCopying(false);
    }
  };

  const changeRuntimeState = async (runtimeState: 'running' | 'stopped') => {
    if (runtimeState === 'stopped' && !window.confirm('Stop the shared download runtime? This will interrupt active downloads and uploads; queued jobs can resume after you start it again.')) return;
    setError('');
    setRuntimeBusy(true);
    try {
      await setColabRuntimeState(runtimeState);
      await onSaved();
      toast(runtimeState === 'running' ? 'Download runtime start requested' : 'Download runtime stop requested');
    } catch (reason) {
      setError((reason as Error).message || 'Could not change the download runtime state.');
    } finally {
      setRuntimeBusy(false);
    }
  };

  const removeSettings = async () => {
    if (!window.confirm('Disconnect the Colab browser and remove its Google sign-in cookies? Shared YouTube download cookies will stay saved.')) return;
    setError('');
    setSaving(true);
    try {
      await deleteColabSettings();
      setNotebookUrl('');
      setCookiesJson('');
      await onSaved();
      toast('Colab browser connection removed');
    } catch (reason) {
      setError((reason as Error).message || 'Could not remove the Colab browser connection.');
    } finally {
      setSaving(false);
    }
  };

  const fieldClass = 'mt-1.5 w-full rounded-[14px] border border-line bg-surface px-3.5 py-2.5 text-[13px] text-fg outline-none transition focus:border-primary/50 focus:ring-2 focus:ring-primary/15';

  return (
    <section className="mt-5 rounded-[20px] border border-line bg-surface p-4 shadow-[0_0_0_1px_var(--border)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[13px] bg-fg/[0.045] text-primary"><LockKeyhole size={19} /></span>
          <div>
          <h2 className="text-[15px] font-bold text-fg">Colab browser connection</h2>
            <p className="mt-1 max-w-2xl text-[12.5px] leading-relaxed text-muted">Keep the private Colab notebook signed in. YouTube download cookies for yt-dlp are saved separately above.</p>
          </div>
        </div>
        <span className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[11.5px] font-semibold', connected ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-[#f4b942]/15 text-[#996600] dark:text-[#f4c660]')}>
          <span className={cn('size-1.5 rounded-full', connected ? 'bg-emerald-500' : 'bg-[#e2a524]')} />
          {settings.runtimeState === 'stopped' ? 'Stopped' : connected ? 'Connected' : settings.reauthRequired ? 'Google sign-in needed' : settings.configured ? 'Waiting for connection' : 'Setup needed'}
        </span>
      </div>
      {settings.reauthRequired && <ReauthNotice title="Google sign-in cookies for Colab need updating." reason={settings.reauthReason} at={settings.reauthAt} />}

      <div className="mt-4 grid gap-3 rounded-[15px] bg-fg/[0.035] p-3.5 text-[12px] leading-relaxed text-muted sm:grid-cols-3">
        <p><span className="font-semibold text-fg">1.</span> Download the template, use Colab’s Upload tab to open it, then save a private copy to Google Drive.</p>
        <p><span className="font-semibold text-fg">2.</span> Copy the two connection values below into the setup cell in your saved copy. The runner code is embedded in the template.</p>
        <p><span className="font-semibold text-fg">3.</span> Paste its private URL and provide Google sign-in cookies for the Colab browser.</p>
      </div>

      <form onSubmit={(event) => void save(event)} className="mt-4 grid gap-3">
        <label className="block text-[12.5px] font-semibold text-fg">
          Your private setup URL
          <input className={fieldClass} type="url" required value={notebookUrl} onChange={(event) => setNotebookUrl(event.target.value)} placeholder="https://colab.research.google.com/drive/…" />
        </label>
        <label className="block text-[12.5px] font-semibold text-fg">
          Google sign-in for Colab {settings.configured && <span className="font-normal text-muted">· {settings.cookieCount} cookies saved</span>}
          <textarea className={cn(fieldClass, 'min-h-28 resize-y font-mono text-[11.5px]')} value={cookiesJson} onChange={(event) => setCookiesJson(event.target.value)} placeholder={settings.configured ? 'Already saved securely. Paste a fresh Cookie-Editor JSON or Netscape cookies.txt export to replace it.' : 'Paste Cookie-Editor JSON or Netscape cookies.txt for your Google sign-in.'} spellCheck={false} />
          <span className="mt-1 block font-normal leading-relaxed text-muted">Supported formats: Cookie-Editor JSON and Netscape cookies.txt. These cookies authenticate the headless browser with Colab only; yt-dlp uses the separate shared YouTube cookies field above. This export is encrypted at rest and cleared from this form after saving.</span>
        </label>
        {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" size="sm" icon={Save} disabled={saving || !notebookUrl.trim()}>{saving ? 'Saving…' : 'Save connection'}</Button>
          <Button type="button" size="sm" icon={copying ? undefined : Copy} onClick={() => void copySetupCell()} disabled={copying}>{copying ? 'Copying…' : 'Copy connection details'}</Button>
          <a className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-muted transition hover:bg-fg/[0.05] hover:text-fg" href="/moments_youtube_setup.ipynb" download="moments_youtube_setup.ipynb">
            Download setup template <Download size={13} />
          </a>
          {settings.configured && <button type="button" className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-muted transition hover:bg-danger/10 hover:text-danger" onClick={() => void removeSettings()} disabled={saving}><Trash2 size={13} /> Disconnect</button>}
        </div>
      </form>
      {settings.configured && <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[15px] bg-fg/[0.035] p-3.5">
        <div className="min-w-0 text-[12px] leading-relaxed text-muted">
          <p className="font-semibold text-fg">Shared download runtime</p>
          <p>Videos, direct links, and torrents use this session. Stopping it interrupts active transfers; jobs are requeued after the session returns.</p>
        </div>
        <Button type="button" size="sm" icon={settings.runtimeState === 'stopped' ? Play : Square} variant={settings.runtimeState === 'stopped' ? 'primary' : undefined} onClick={() => void changeRuntimeState(settings.runtimeState === 'stopped' ? 'running' : 'stopped')} disabled={runtimeBusy}>
          {runtimeBusy ? 'Updating…' : settings.runtimeState === 'stopped' ? 'Start runtime' : 'Stop runtime'}
        </Button>
      </div>}
    </section>
  );
}

export default function Automations() {
  const toast = useUi((state) => state.toast);
  const [data, setData] = useState<AutomationData>({ runnerOnline: false, colabRunnerOnline: false, colabConfigured: false, colabRuntimeState: 'running', isAdmin: false, colabSettings: null, youtubeCookies: null, automations: [], jobs: [] });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [builder, setBuilder] = useState<'new' | string | null>(null);
  const [saving, setSaving] = useState(false);
  const [params, setParams] = useSearchParams();
  // Opened from the command palette ("New automation").
  useEffect(() => {
    if (params.get('new') !== '1') return;
    setBuilder('new');
    setParams((p) => { p.delete('new'); return p; }, { replace: true });
  }, [params, setParams]);
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback(async (quiet = false) => {
    try {
      if (!quiet) setRefreshing(true);
      const next = await fetchAutomations();
      setData(next);
      setLoadError('');
    } catch (error) {
      if (!quiet) setLoadError((error as Error).message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 2000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const submitBuilder = async (values: FormValues & { cookiesText?: string; clearCookies?: boolean }) => {
    setSaving(true);
    try {
      if (builder === 'new') {
        let generatedKey: Awaited<ReturnType<typeof createApiKey>> | null = null;
        try {
          generatedKey = await createApiKey(`Automation - ${values.name}`.slice(0, 100), 'write', keystore.vault());
          await createAutomation({ ...values, apiKey: generatedKey.apiKey });
        } catch (error) {
          if (generatedKey?.key.id) await revokeApiKey(generatedKey.key.id).catch(() => {});
          throw error;
        }
        toast('Automation created');
      } else if (builder) {
        await updateAutomation(builder, values);
        toast('Automation updated');
      } else {
        return;
      }
      setBuilder(null);
      await refresh(true);
    } finally {
      setSaving(false);
    }
  };

  const queueJob = async (automationId: string, sourceUrl: string, name: string, category: string, label: string) => {
    await queueAutomationJob(automationId, sourceUrl, name, category, label);
    toast('Job added to the queue');
    await refresh(true);
  };

  const resumeJob = async (id: string) => {
    try { await resumeAutomationJob(id); toast('Job queued to resume'); await refresh(true); }
    catch (error) { toast((error as Error).message); }
  };

  const cancelJob = async (id: string) => {
    try { await cancelAutomationJob(id); toast('Job cancelled'); await refresh(true); }
    catch (error) { toast((error as Error).message); }
  };

  const removeJob = async (job: AutomationJobItem) => {
    if (!window.confirm('Delete job history for ' + job.jobName + '? Uploaded files will stay in your library.')) return;
    try { await deleteAutomationJob(job.id); toast('Job history deleted'); await refresh(true); }
    catch (error) { toast((error as Error).message); }
  };

  const removeAutomation = async (automation: AutomationItem) => {
    if (!window.confirm(`Delete “${automation.name}”? This also revokes its dedicated upload API key and removes its completed job history.`)) return;
    try { await deleteAutomation(automation.id); toast('Automation deleted'); await refresh(true); }
    catch (error) { toast((error as Error).message); }
  };

  const selected = builder && builder !== 'new' ? data.automations.find((a) => a.id === builder) : undefined;
  const activeJobs = data.jobs.filter((job) => job.status === 'queued' || job.status === 'running');
  const completedCount = data.jobs.filter((job) => job.status === 'done').length;
  const downloadsReady = data.colabRunnerOnline && data.colabRuntimeState !== 'stopped';

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        className="pt-4 lg:pt-3"
        title="Automations"
        subtitle="Build reusable download pipelines that save into Moments."
        actions={<Button size="sm" icon={RefreshCw} onClick={() => void refresh()} disabled={refreshing} className={cn(refreshing && '[&_svg]:animate-spin')}>Refresh</Button>}
      />

      <div className="mt-5 flex flex-wrap items-center gap-2.5">
        <span className={cn('inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-[12px] font-semibold', downloadsReady ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'bg-[#f4b942]/15 text-[#996600] dark:text-[#f4c660]')}>
          <span className={cn('size-1.5 rounded-full', downloadsReady ? 'bg-emerald-500' : 'bg-[#e2a524]')} />
          {downloadsReady ? 'Downloads ready' : data.colabConfigured ? 'Downloads waiting' : 'Downloads not connected'}
        </span>
        <span className="text-[12px] text-muted">{activeJobs.length} active <span className="px-1 text-subtle">|</span> {completedCount} completed</span>
      </div>

      {!downloadsReady && (
        <div className="mt-4 flex gap-3 rounded-[17px] border border-[#e5a622]/20 bg-[#e5a622]/[0.07] p-3.5 text-[12.5px] leading-relaxed text-muted">
          <AlertCircle size={17} className="mt-0.5 shrink-0 text-[#b8800c]" />
          <div>
            <p>Jobs are queued until automations are available again.</p>
          </div>
        </div>
      )}

      <div className="mt-5 flex items-start gap-3.5 rounded-[18px] bg-surface p-4 shadow-[0_0_0_1px_var(--border)]">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-[12px] bg-primary-soft text-primary"><Workflow size={18} /></span>
        <div className="text-[12.5px] leading-relaxed text-muted">
          <p className="font-semibold text-fg">Supported pipeline steps</p>
          Downloads need an active account connection. Pipelines support video sites, torrents, and direct media, plus MP3 extraction, metadata, subtitles, and encrypted library uploads.
        </div>
      </div>

      {data.isAdmin && data.youtubeCookies && <YoutubeDownloadCookies settings={data.youtubeCookies} onSaved={() => refresh(true)} toast={toast} />}
      {data.isAdmin && data.colabSettings && <ColabKeeperSettings settings={data.colabSettings} online={data.colabRunnerOnline} onSaved={() => refresh(true)} toast={toast} />}

      {loadError && <p role="alert" className="mt-4 rounded-[14px] bg-danger/10 px-4 py-3 text-[13px] text-danger">{loadError}</p>}

      <div className="mt-5 flex items-center justify-between gap-3">
        <h2 className="text-[15px] font-bold text-fg">Your pipelines <span className="ml-1 font-medium text-muted">({data.automations.length})</span></h2>
        <Button size="sm" variant="primary" icon={Plus} onClick={() => setBuilder('new')} disabled={Boolean(builder)}>Create automation</Button>
      </div>

      {builder && (
        <div className="mt-4">
          <AutomationBuilder key={builder} initial={selected} saving={saving} onCancel={() => setBuilder(null)} onSubmit={submitBuilder} />
        </div>
      )}

      <div className="mt-4 flex flex-col gap-3.5">
        {loading ? (
          <div className="rounded-[20px] bg-surface p-8 text-center text-[13px] text-muted">Loading automations…</div>
        ) : data.automations.length === 0 && !builder ? (
          <div className="rounded-[22px] bg-surface px-5 py-10 text-center shadow-[0_0_0_1px_var(--border)]">
            <span className="mx-auto flex size-12 items-center justify-center rounded-[16px] bg-primary-soft text-primary"><Workflow size={22} /></span>
            <h3 className="mt-4 text-[16px] font-bold text-fg">No automations yet</h3>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-muted">Create a reusable source and processing profile, then queue videos, playlists, torrents, or direct media links whenever you need them.</p>
            <Button variant="primary" icon={Plus} className="mt-4" onClick={() => setBuilder('new')}>Create your first automation</Button>
          </div>
        ) : data.automations.map((automation) => (
          <AutomationCard
            key={automation.id}
            automation={automation}
            jobs={data.jobs.filter((job) => job.automationId === automation.id)}
            onEdit={() => setBuilder(automation.id)}
            onDelete={() => void removeAutomation(automation)}
            onQueue={(url, name, category, label) => queueJob(automation.id, url, name, category, label)}
            onResume={(id) => void resumeJob(id)}
            onCancel={(id) => void cancelJob(id)}
            onDeleteJob={(id) => { const job = data.jobs.find((item) => item.id === id); if (job) void removeJob(job); }}
          />
        ))}
      </div>

      <section className="mt-8">
        <h2 className="text-[15px] font-bold text-fg">Recent jobs</h2>
        <p className="mt-1 text-[12.5px] text-muted">Queue status, current pipeline stage, and uploaded items.</p>
        {data.jobs.length === 0 ? (
          <div className="mt-3 rounded-[18px] bg-surface p-5 text-[13px] text-muted shadow-[0_0_0_1px_var(--border)]">Jobs will appear here after you add one to a pipeline.</div>
        ) : (
          <div className="mt-3 flex flex-col gap-2.5">
            {data.jobs.map((job) => <JobCard key={job.id} job={job} onResume={() => void resumeJob(job.id)} onCancel={() => void cancelJob(job.id)} onDelete={() => void removeJob(job)} />)}
          </div>
        )}
      </section>
      <p className="mt-5 text-center text-[11.5px] leading-relaxed text-muted">Moments can use saved source cookies and the upload key while jobs run. Delete an automation to revoke its dedicated upload key.</p>
    </div>
  );
}
