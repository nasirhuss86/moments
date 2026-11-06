import { useEffect, useMemo, useRef, useState } from 'react';
import { unzipSync, strFromU8 } from 'fflate';
import { FileArchive, Folder, Presentation } from 'lucide-react';
import { cn, formatBytes } from '../../utils/format';
import { isHeic, isRaw, isTiff, toDisplayable } from '../../services/convert';
import { CustomVideoPlayer } from '../ui/CustomVideoPlayer';
import { CustomAudioPlayer } from '../ui/CustomAudioPlayer';

/**
 * Renderers for the in-app file previewer. Everything runs on decrypted bytes
 * in this browser; nothing is sent anywhere to be converted.
 */

export type PreviewKind =
  | 'image'
  | 'convertible-image'
  | 'svg'
  | 'pdf'
  | 'video'
  | 'audio'
  | 'markdown'
  | 'csv'
  | 'json'
  | 'text'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'zip'
  | 'font'
  | 'binary';

const TEXT_EXT =
  /\.(txt|log|ini|cfg|conf|env|yml|yaml|toml|xml|html?|css|scss|less|js|jsx|ts|tsx|mjs|cjs|py|rb|go|rs|java|kt|swift|c|h|cpp|hpp|cs|php|sh|bash|zsh|ps1|bat|sql|graphql|vue|svelte|lua|r|dart|gradle|properties|srt|vtt|tex|gitignore|dockerfile|makefile|jsonl|ndjson|ipynb|eml|ics|vcf|rst|adoc|asciidoc|diff|patch|gpx|kml|m3u|m3u8)$/i;

export function previewKind(name: string, mime: string): PreviewKind {
  const n = name.toLowerCase();
  if (isHeic(n, mime) || isTiff(n, mime) || isRaw(n)) return 'convertible-image';
  if (n.endsWith('.svg') || mime === 'image/svg+xml') return 'svg';
  if (/^image\/(png|jpe?g|gif|webp|avif|bmp|apng|x-icon|vnd.microsoft.icon)$/.test(mime) || /\.(png|jpe?g|gif|webp|avif|bmp|apng|ico)$/.test(n)) return 'image';
  if (mime === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv|mkv|avi|wmv|flv|3gp|3g2|mts|m2ts|mpg|mpeg|mxf|vob)$/.test(n)) return 'video';
  if (mime.startsWith('audio/') || /\.(mp2|mp3|m4a|m4b|aac|wav|wave|ogg|oga|flac|opus|weba|aif|aiff|amr|wma|mid|midi)$/.test(n)) return 'audio';
  if (/\.(md|markdown|mdx)$/.test(n)) return 'markdown';
  if (/\.(csv|tsv)$/.test(n) || mime === 'text/csv') return 'csv';
  if (n.endsWith('.json') || mime === 'application/json') return 'json';
  if (n.endsWith('.docx')) return 'docx';
  if (/\.(xlsx|xlsm)$/.test(n)) return 'xlsx';
  if (n.endsWith('.pptx')) return 'pptx';
  if (/\.(zip|jar|apk|epub|odt|ods|odp)$/.test(n) || /^(application\/zip|application\/x-zip-compressed)$/.test(mime)) return 'zip';
  if (/\.(ttf|otf|woff2?)$/.test(n) || mime.startsWith('font/')) return 'font';
  if (mime.startsWith('text/') || TEXT_EXT.test(n) || /^(readme|license|changelog|makefile|dockerfile)$/i.test(n)) return 'text';
  return 'binary';
}

function useObjectUrl(blob: Blob | null) {
  const url = useMemo(() => (blob ? URL.createObjectURL(blob) : null), [blob]);
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);
  return url;
}

const MAX_TEXT = 2 * 1024 * 1024;

function useText(blob: Blob) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void blob
      .slice(0, MAX_TEXT)
      .text()
      .then((t) => alive && setText(t));
    return () => {
      alive = false;
    };
  }, [blob]);
  return { text, truncated: blob.size > MAX_TEXT };
}

export function Truncated({ show }: { show: boolean }) {
  if (!show) return null;
  return <p className="mb-3 rounded-xl bg-surface-2 px-3 py-2 text-[12.5px] text-muted">Showing the first 2 MB. Download the file to see everything.</p>;
}

// --- media ---------------------------------------------------------------------------

export function ImageView({ blob, name }: { blob: Blob; name: string }) {
  const url = useObjectUrl(blob);
  const [zoom, setZoom] = useState(false);
  if (!url) return null;
  return (
    <div className={cn('flex size-full items-center justify-center', zoom ? 'overflow-auto' : 'overflow-hidden')}>
      <img
        src={url}
        alt={name}
        onClick={() => setZoom((z) => !z)}
        className={cn('select-none rounded-lg shadow-[0_20px_60px_-20px_rgb(0_0_0/0.6)]', zoom ? 'max-w-none cursor-zoom-out' : 'max-h-full max-w-full cursor-zoom-in object-contain')}
      />
    </div>
  );
}

export function ConvertedImageView({ blob, name }: { blob: Blob; name: string }) {
  const [out, setOut] = useState<Blob | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    void toDisplayable(blob, name).then((b) => alive && setOut(b));
    return () => {
      alive = false;
    };
  }, [blob, name]);
  if (out === undefined) return <Busy text="Converting on this device…" />;
  if (!out) return <BinaryView blob={blob} name={name} reason="This image variant can’t be converted in the browser." />;
  return <ImageView blob={out} name={name} />;
}

export function PdfView({ blob }: { blob: Blob }) {
  const url = useObjectUrl(new Blob([blob], { type: 'application/pdf' }));
  if (!url) return null;
  return <iframe src={url} title="PDF preview" className="size-full rounded-xl bg-white" />;
}

export function VideoView({ blob }: { blob: Blob }) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url) return null;
  if (failed) return <Message title="This video format can’t play in the browser" body="Download it to watch in a video player." />;
  return (
    <div className="flex size-full items-center justify-center p-2 sm:p-4">
      <CustomVideoPlayer
        src={url}
        autoPlay
        onError={() => setFailed(true)}
        className="max-h-[82vh] max-w-full rounded-2xl shadow-2xl"
      />
    </div>
  );
}
export function AudioView({ blob, name }: { blob: Blob; name: string }) {
  const url = useObjectUrl(blob);
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);
  if (!url) return null;
  if (failed) return <Message title="This audio format can’t play in the browser" body="Download it to listen in an audio player." />;
  return (
    <div className="flex size-full items-center justify-center p-4">
      <CustomAudioPlayer src={url} name={name} autoPlay onError={() => setFailed(true)} className="w-full" />
    </div>
  );
}
export function SvgView({ blob, name }: { blob: Blob; name: string }) {
  // Rendering through <img> keeps any scripts inside the SVG from running.
  return <ImageView blob={new Blob([blob], { type: 'image/svg+xml' })} name={name} />;
}

// --- text ----------------------------------------------------------------------------

export function TextView({ blob }: { blob: Blob }) {
  const { text, truncated } = useText(blob);
  if (text === null) return <Busy />;
  const lines = text.split('\n');
  return (
    <div className="size-full overflow-auto rounded-xl bg-surface p-4 shadow-[0_0_0_1px_var(--border)]">
      <Truncated show={truncated} />
      <table className="font-mono text-[12.5px] leading-[1.65] text-fg">
        <tbody>
          {lines.slice(0, 20000).map((l, i) => (
            <tr key={i}>
              <td className="select-none pr-4 text-right align-top text-subtle tabular-nums">{i + 1}</td>
              <td className="whitespace-pre-wrap break-all">{l || ' '}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function JsonView({ blob }: { blob: Blob }) {
  const { text, truncated } = useText(blob);
  const pretty = useMemo(() => {
    if (text === null) return null;
    try {
      return JSON.stringify(JSON.parse(text), null, 2);
    } catch {
      return text;
    }
  }, [text]);
  if (pretty === null) return <Busy />;
  return <TextView blob={new Blob([truncated ? text! : pretty])} />;
}

/** RFC 4180-ish CSV parser (quotes, escaped quotes, newlines in quotes). */
function parseCsv(text: string, sep: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (rows.length >= 5000) break;
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function Table({ rows, header = true }: { rows: string[][]; header?: boolean }) {
  const width = Math.min(60, Math.max(0, ...rows.map((r) => r.length)));
  const [head, ...body] = header ? rows : [[], ...rows];
  return (
    <div className="size-full overflow-auto rounded-xl bg-surface shadow-[0_0_0_1px_var(--border)]">
      <table className="min-w-full border-collapse text-[13px] text-fg">
        {header && (
          <thead className="sticky top-0 bg-surface-2">
            <tr>
              <th className="w-10 border-b border-line px-2 py-2 text-right text-[11px] font-semibold text-subtle" />
              {Array.from({ length: width }, (_, i) => (
                <th key={i} className="whitespace-nowrap border-b border-l border-line px-3 py-2 text-left font-semibold">
                  {head[i] ?? ''}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {body.map((r, ri) => (
            <tr key={ri} className="odd:bg-fg/[0.015]">
              <td className="border-b border-line px-2 py-1.5 text-right text-[11px] tabular-nums text-subtle">{ri + 1}</td>
              {Array.from({ length: width }, (_, i) => (
                <td key={i} className="max-w-[320px] truncate border-b border-l border-line px-3 py-1.5" title={r[i]}>
                  {r[i] ?? ''}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function CsvView({ blob, name }: { blob: Blob; name: string }) {
  const { text, truncated } = useText(blob);
  const rows = useMemo(() => (text === null ? null : parseCsv(text, name.toLowerCase().endsWith('.tsv') ? '\t' : text.split('\n')[0].includes(';') && !text.split('\n')[0].includes(',') ? ';' : ',')), [text, name]);
  if (!rows) return <Busy />;
  return (
    <div className="flex size-full flex-col">
      <Truncated show={truncated || rows.length >= 5000} />
      <Table rows={rows} />
    </div>
  );
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Small, safe Markdown renderer: everything is escaped first, then a few constructs are formatted. */
export function renderMarkdown(src: string): string {
  const inline = (t: string) =>
    esc(t)
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let code = false;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  for (const line of src.split('\n')) {
    if (line.startsWith('```')) {
      closeList();
      out.push(code ? '</code></pre>' : '<pre><code>');
      code = !code;
      continue;
    }
    if (code) {
      out.push(`${esc(line)}\n`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const ul = /^\s*[-*+]\s+(.*)$/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    } else if (ul || ol) {
      const want = ul ? 'ul' : 'ol';
      if (list !== want) {
        closeList();
        out.push(`<${want}>`);
        list = want;
      }
      out.push(`<li>${inline((ul ?? ol)![1])}</li>`);
    } else if (/^>\s?/.test(line)) {
      closeList();
      out.push(`<blockquote>${inline(line.replace(/^>\s?/, ''))}</blockquote>`);
    } else if (/^(-{3,}|\*{3,})$/.test(line.trim())) {
      closeList();
      out.push('<hr />');
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  if (code) out.push('</code></pre>');
  return out.join('');
}

export function MarkdownView({ blob }: { blob: Blob }) {
  const { text, truncated } = useText(blob);
  if (text === null) return <Busy />;
  return (
    <div className="size-full overflow-auto rounded-xl bg-surface p-6 shadow-[0_0_0_1px_var(--border)] sm:p-10">
      <Truncated show={truncated} />
      <article className="md-preview mx-auto max-w-[72ch]" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />
    </div>
  );
}

// --- office ----------------------------------------------------------------------------

export function DocxView({ blob }: { blob: Blob }) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        if (!ref.current) return;
        ref.current.innerHTML = '';
        await renderAsync(blob, ref.current, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true, experimental: true, useBase64URL: true });
        if (alive) setState('ok');
      } catch {
        if (alive) setState('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [blob]);
  return (
    <div className="relative size-full overflow-auto rounded-xl bg-[#e9e8ef] dark:bg-[#2a2935]">
      {state === 'loading' && <Busy />}
      {state === 'error' && <Message title="This document couldn’t be displayed" body="Download it to open in a word processor." />}
      <div ref={ref} className="docx-host" />
    </div>
  );
}

function xml(text: string) {
  return new DOMParser().parseFromString(text, 'application/xml');
}

function colIndex(ref: string) {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  return [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
}

/** Minimal .xlsx reader: shared strings, inline strings and values for every sheet. */
function readXlsx(bytes: Uint8Array) {
  const files = unzipSync(bytes, { filter: (f) => f.name.startsWith('xl/') });
  const shared = files['xl/sharedStrings.xml']
    ? [...xml(strFromU8(files['xl/sharedStrings.xml'])).getElementsByTagName('si')].map((si) => [...si.getElementsByTagName('t')].map((t) => t.textContent ?? '').join(''))
    : [];
  const wb = xml(strFromU8(files['xl/workbook.xml']));
  const rels = files['xl/_rels/workbook.xml.rels'] ? xml(strFromU8(files['xl/_rels/workbook.xml.rels'])) : null;
  const target = (rid: string | null) => {
    const r = rels && [...rels.getElementsByTagName('Relationship')].find((x) => x.getAttribute('Id') === rid);
    const t = r?.getAttribute('Target') ?? '';
    return t.startsWith('/') ? t.slice(1) : `xl/${t}`;
  };
  return [...wb.getElementsByTagName('sheet')].slice(0, 20).map((sh, i) => {
    const path = target(sh.getAttribute('r:id')) || `xl/worksheets/sheet${i + 1}.xml`;
    const doc = files[path] ? xml(strFromU8(files[path])) : null;
    const rows: string[][] = [];
    if (doc) {
      for (const row of [...doc.getElementsByTagName('row')].slice(0, 2000)) {
        const r: string[] = [];
        for (const c of row.getElementsByTagName('c')) {
          const t = c.getAttribute('t');
          const v = c.getElementsByTagName('v')[0]?.textContent ?? '';
          const val = t === 's' ? (shared[Number(v)] ?? '') : t === 'inlineStr' ? [...c.getElementsByTagName('t')].map((x) => x.textContent).join('') : t === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : v;
          r[colIndex(c.getAttribute('r') ?? 'A')] = val;
        }
        rows[Number(row.getAttribute('r') ?? rows.length + 1) - 1] = Array.from(r, (x) => x ?? '');
      }
    }
    return { name: sh.getAttribute('name') ?? `Sheet ${i + 1}`, rows: Array.from(rows, (x) => x ?? []) };
  });
}

export function XlsxView({ blob }: { blob: Blob }) {
  const [sheets, setSheets] = useState<{ name: string; rows: string[][] }[] | null | 'error'>(null);
  const [tab, setTab] = useState(0);
  useEffect(() => {
    let alive = true;
    void blob.arrayBuffer().then((b) => {
      try {
        const s = readXlsx(new Uint8Array(b));
        if (alive) setSheets(s);
      } catch {
        if (alive) setSheets('error');
      }
    });
    return () => {
      alive = false;
    };
  }, [blob]);
  if (sheets === null) return <Busy />;
  if (sheets === 'error' || !sheets.length) return <Message title="This spreadsheet couldn’t be read" body="Download it to open in a spreadsheet app." />;
  return (
    <div className="flex size-full flex-col gap-3">
      {sheets.length > 1 && (
        <div className="no-scrollbar flex shrink-0 gap-1.5 overflow-x-auto">
          {sheets.map((s, i) => (
            <button key={s.name + i} type="button" onClick={() => setTab(i)} className={cn('glass h-8 shrink-0 px-3.5 text-[13px] font-medium', i === tab && 'glass-active')}>
              {s.name}
            </button>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1">
        <Table rows={sheets[tab].rows} header={false} />
      </div>
    </div>
  );
}

/** .pptx: slide text and pictures, in order. */
function readPptx(bytes: Uint8Array) {
  const files = unzipSync(bytes, { filter: (f) => f.name.startsWith('ppt/slides/') || f.name.startsWith('ppt/media/') });
  const slides = Object.keys(files)
    .map((n) => /^ppt\/slides\/slide(\d+)\.xml$/.exec(n))
    .filter((m): m is RegExpExecArray => Boolean(m))
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  return slides.map(([path, num]) => {
    const doc = xml(strFromU8(files[path]));
    const paras = [...doc.getElementsByTagName('a:p')].map((p) => [...p.getElementsByTagName('a:t')].map((t) => t.textContent ?? '').join('')).filter((t) => t.trim());
    const relsFile = files[`ppt/slides/_rels/slide${num}.xml.rels`];
    const images: Blob[] = [];
    if (relsFile) {
      for (const r of xml(strFromU8(relsFile)).getElementsByTagName('Relationship')) {
        const t = r.getAttribute('Target') ?? '';
        const m = /media\/(.+)$/.exec(t);
        const data = m && files[`ppt/media/${m[1]}`];
        if (data && /\.(png|jpe?g|gif|webp|svg)$/i.test(m![1])) images.push(new Blob([data as Uint8Array<ArrayBuffer>], { type: m![1].endsWith('svg') ? 'image/svg+xml' : `image/${m![1].split('.').pop()!.replace('jpg', 'jpeg')}` }));
      }
    }
    return { title: paras[0] ?? `Slide ${num}`, body: paras.slice(1), images: images.slice(0, 4) };
  });
}

function SlideImages({ images }: { images: Blob[] }) {
  const urls = useMemo(() => images.map((b) => URL.createObjectURL(b)), [images]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  if (!urls.length) return null;
  return (
    <div className="mt-4 flex flex-wrap gap-2">
      {urls.map((u) => (
        <img key={u} src={u} alt="" className="max-h-40 rounded-lg object-contain" />
      ))}
    </div>
  );
}

export function PptxView({ blob }: { blob: Blob }) {
  const [slides, setSlides] = useState<ReturnType<typeof readPptx> | null | 'error'>(null);
  useEffect(() => {
    let alive = true;
    void blob.arrayBuffer().then((b) => {
      try {
        const s = readPptx(new Uint8Array(b));
        if (alive) setSlides(s);
      } catch {
        if (alive) setSlides('error');
      }
    });
    return () => {
      alive = false;
    };
  }, [blob]);
  if (slides === null) return <Busy />;
  if (slides === 'error' || !slides.length) return <Message title="This presentation couldn’t be read" body="Download it to open in a presentation app." />;
  return (
    <div className="size-full overflow-auto">
      <ol className="mx-auto flex max-w-3xl flex-col gap-4 pb-4">
        {slides.map((s, i) => (
          <li key={i} className="aspect-[16/9] overflow-hidden rounded-[18px] bg-white p-6 text-[#171727] shadow-[0_10px_30px_-12px_rgb(0_0_0/0.4)] sm:p-9">
            <p className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-[#77778b]">
              <Presentation size={13} /> Slide {i + 1}
            </p>
            <h3 className="mt-2 text-[20px] font-bold leading-tight sm:text-[26px]">{s.title}</h3>
            <ul className="mt-3 list-disc space-y-1 pl-5 text-[14px] sm:text-[16px]">
              {s.body.slice(0, 12).map((b, j) => (
                <li key={j}>{b}</li>
              ))}
            </ul>
            <SlideImages images={s.images} />
          </li>
        ))}
      </ol>
    </div>
  );
}

// --- archives, fonts, raw bytes -----------------------------------------------------------

export function ZipView({ blob, onOpenEntry }: { blob: Blob; onOpenEntry: (name: string, data: Blob) => void }) {
  const [entries, setEntries] = useState<{ name: string; data: Uint8Array }[] | null | 'error'>(null);
  useEffect(() => {
    let alive = true;
    void blob.arrayBuffer().then((b) => {
      try {
        const files = unzipSync(new Uint8Array(b));
        if (alive) setEntries(Object.entries(files).map(([name, data]) => ({ name, data })).sort((a, z) => a.name.localeCompare(z.name)));
      } catch {
        if (alive) setEntries('error');
      }
    });
    return () => {
      alive = false;
    };
  }, [blob]);
  if (entries === null) return <Busy text="Reading archive…" />;
  if (entries === 'error') return <Message title="This archive couldn’t be opened" body="It may be encrypted or use an unsupported compression method." />;
  const total = entries.reduce((n, e) => n + e.data.length, 0);
  return (
    <div className="flex size-full flex-col overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--border)]">
      <p className="flex shrink-0 items-center gap-2 border-b border-line px-4 py-3 text-[13px] font-semibold text-fg">
        <FileArchive size={16} className="text-primary" /> {entries.filter((e) => !e.name.endsWith('/')).length} files · {formatBytes(total)} unpacked
      </p>
      <ul className="min-h-0 flex-1 overflow-auto py-1">
        {entries.map((e) => {
          const dir = e.name.endsWith('/');
          const depth = e.name.replace(/\/$/, '').split('/').length - 1;
          return (
            <li key={e.name}>
              <button
                type="button"
                disabled={dir}
                onClick={() => onOpenEntry(e.name.split('/').pop() || e.name, new Blob([e.data as Uint8Array<ArrayBuffer>]))}
                className="flex w-full items-center gap-2.5 px-4 py-1.5 text-left text-[13px] transition-colors hover:enabled:bg-fg/[0.04]"
                style={{ paddingLeft: 16 + depth * 16 }}
              >
                {dir ? <Folder size={15} className="shrink-0 text-primary" /> : <span className="size-[15px] shrink-0" />}
                <span className={cn('min-w-0 flex-1 truncate', dir ? 'font-semibold text-fg' : 'text-fg')}>{e.name.replace(/\/$/, '').split('/').pop()}</span>
                {!dir && <span className="shrink-0 text-[12px] tabular-nums text-muted">{formatBytes(e.data.length)}</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function FontView({ blob, name }: { blob: Blob; name: string }) {
  const [family, setFamily] = useState<string | null | 'error'>(null);
  useEffect(() => {
    let alive = true;
    const fam = `preview-${Math.random().toString(36).slice(2)}`;
    void blob
      .arrayBuffer()
      .then((b) => new FontFace(fam, b).load())
      .then((f) => {
        document.fonts.add(f);
        if (alive) setFamily(fam);
      })
      .catch(() => alive && setFamily('error'));
    return () => {
      alive = false;
    };
  }, [blob]);
  if (family === null) return <Busy />;
  if (family === 'error') return <BinaryView blob={blob} name={name} reason="This font couldn’t be loaded." />;
  return (
    <div className="size-full overflow-auto rounded-xl bg-surface p-8 text-fg shadow-[0_0_0_1px_var(--border)]" style={{ fontFamily: family }}>
      {[64, 40, 28, 20, 15].map((sz) => (
        <p key={sz} className="mb-5 break-words leading-tight" style={{ fontSize: sz }}>
          The quick brown fox jumps over the lazy dog
        </p>
      ))}
      <p className="text-[22px] tracking-wide">ABCDEFGHIJKLMNOPQRSTUVWXYZ</p>
      <p className="text-[22px] tracking-wide">abcdefghijklmnopqrstuvwxyz 0123456789 !?&amp;@#</p>
    </div>
  );
}

/** Fallback for anything else: offset / hex / ASCII of the first 4 KB. */
export function BinaryView({ blob, name, reason }: { blob: Blob; name: string; reason?: string }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  useEffect(() => {
    let alive = true;
    void blob
      .slice(0, 4096)
      .arrayBuffer()
      .then((b) => alive && setBytes(new Uint8Array(b)));
    return () => {
      alive = false;
    };
  }, [blob]);
  const rows = [];
  if (bytes) {
    for (let i = 0; i < bytes.length; i += 16) {
      const chunk = [...bytes.subarray(i, i + 16)];
      rows.push(
        <tr key={i}>
          <td className="pr-4 text-subtle">{i.toString(16).padStart(8, '0')}</td>
          <td className="pr-4">{chunk.map((b) => b.toString(16).padStart(2, '0')).join(' ')}</td>
          <td className="text-muted">{chunk.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('')}</td>
        </tr>,
      );
    }
  }
  const ext = name.includes('.') ? name.split('.').pop()!.toUpperCase() : 'This file';
  return (
    <div className="flex size-full flex-col overflow-hidden rounded-xl bg-surface shadow-[0_0_0_1px_var(--border)]">
      <p className="shrink-0 border-b border-line px-4 py-3 text-[13px] text-muted">
        {reason ?? `${ext} files don’t have a visual preview.`} Showing the first {formatBytes(Math.min(4096, blob.size))} of raw data.
      </p>
      <div className="min-h-0 flex-1 overflow-auto p-4">
        <table className="font-mono text-[12px] leading-[1.7] text-fg">
          <tbody>{rows}</tbody>
        </table>
      </div>
    </div>
  );
}

export function Busy({ text = 'Loading preview…' }: { text?: string }) {
  return (
    <div className="flex size-full items-center justify-center">
      <span className="glass h-9 gap-2 px-4 text-[13px] font-medium text-muted">
        <span className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" /> {text}
      </span>
    </div>
  );
}

export function Message({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex size-full items-center justify-center p-6 text-center">
      <div>
        <p className="text-[16px] font-semibold text-fg">{title}</p>
        <p className="mt-1 text-[14px] text-muted">{body}</p>
      </div>
    </div>
  );
}
