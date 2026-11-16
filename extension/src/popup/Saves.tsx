import { useEffect, useState } from 'react';
import { Camera, CheckCircle2, CloudUpload, Lock, Video, X } from '../../../src/components/ui/icons';
import { isPipelineSite } from '../shared/saving';
import type { SaveJob } from '../shared/protocol';
import { IconBtn, send } from './rpc';

const STATUS: Record<SaveJob['status'], string> = { queued: 'Waiting…', saving: 'Encrypting and uploading…', done: 'Saved', error: 'Failed', cancelled: 'Cancelled', duplicate: 'Already in your library' };

/** Recent "Save to Moments" jobs. Each says how the file travelled. */
export function Saves() {
  const [jobs, setJobs] = useState<SaveJob[] | null>(null);
  const [tabUrl, setTabUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { void chrome.tabs.query({ active: true, currentWindow: true }).then(([t]) => setTabUrl(t?.url ?? '')); }, []);
  const start = async (target: 'page' | 'pipeline') => {
    setError('');
    const r = await send({ type: 'saves.start', target, url: null, albumId: null });
    if (!r.ok) setError(r.error); else if (r.saves) setJobs(r.saves);
  };
  const web = /^https?:/.test(tabUrl);
  useEffect(() => {
    const load = () => void send({ type: 'saves.list' }).then((r) => { if (r.ok) setJobs(r.saves ?? []); });
    load();
    const t = setInterval(load, 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="flex flex-col gap-3">
      <p className="rounded-2xl bg-fg/[0.04] px-3 py-2.5 text-[12.5px] leading-relaxed text-muted">
        Right-click any image, video, file link or page and choose <b className="font-semibold text-fg">Save to Moments</b>. On YouTube, Instagram, TikTok and similar sites use <b className="font-semibold text-fg">Save this video with the Moments downloader</b>.
      </p>
      {web && (
        <div className="flex gap-2">
          <button type="button" className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-line text-[12.5px] font-semibold text-fg hover:bg-fg/[0.05]" onClick={() => void start('page')}><Camera size={14} /> Save a screenshot of this page</button>
          {isPipelineSite(tabUrl) && <button type="button" className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full border border-line text-[12.5px] font-semibold text-fg hover:bg-fg/[0.05]" onClick={() => void start('pipeline')}><Video size={14} /> Send to downloader</button>}
        </div>
      )}
      {error && <p role="alert" className="text-[12.5px] text-danger">{error}</p>}
      <ul className="max-h-[330px] divide-y divide-line overflow-y-auto rounded-2xl border border-line" aria-label="Recent saves">
        {jobs?.length === 0 && <li className="px-3 py-6 text-center text-[13px] text-muted">Nothing saved yet in this session.</li>}
        {jobs?.map((j) => {
          const active = j.status === 'queued' || j.status === 'saving';
          return (
            <li key={j.id} className="px-3 py-2.5" data-status={j.status}>
              <div className="flex items-center gap-2.5">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-soft text-primary">{j.status === 'done' ? <CheckCircle2 size={15} /> : <CloudUpload size={15} />}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium text-fg">{j.title}</span>
                  <span className={`block truncate text-[11.5px] ${j.status === 'error' ? 'text-danger' : 'text-muted'}`}>{j.status === 'error' && j.error ? j.error : `${STATUS[j.status]} · ${j.albumTitle}`}</span>
                </span>
                {active && <IconBtn label={`Cancel ${j.title}`} onClick={() => void send({ type: 'saves.cancel', id: j.id })}><X size={15} /></IconBtn>}
              </div>
              {active && <div className="mt-2 h-1 overflow-hidden rounded-full bg-fg/[0.08]"><div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${Math.round(j.progress * 100)}%` }} /></div>}
              <p className="mt-1 flex items-center gap-1 text-[11px] text-subtle">
                {j.path === 'e2e' ? <><Lock size={11} /> Encrypted on this device before upload.</> : 'Fetched by the Moments downloader, then encrypted. The downloader sees this file while saving it.'}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
