import React, { useState, useEffect } from 'react';
import { 
  KeyRound, 
  Plus, 
  Trash2, 
  Copy, 
  Check, 
  Code2, 
  Terminal, 
  ShieldCheck, 
  Play, 
  UploadCloud, 
  ExternalLink, 
  Lock, 
  AlertCircle,
  Eye,
  File as FileIcon,
  Image as ImageIcon,
  Video,
  Radio,
} from '../ui/icons';
import { useSession } from '../../stores/session';
import { useLibrary } from '../../stores/library';
import { useUi } from '../../stores/ui';
import type { ApiKeyItem } from '../../services/developer';
import { fetchApiKeys, createApiKey, revokeApiKey } from '../../services/developer';
import { keystore } from '../../services/vault';
import { Button } from '../ui/Button';
import { Select } from '../ui/Select';
import { Sheet } from '../ui/Sheet';
import { Send } from '../ui/icons';
import { WebhooksPanel } from './WebhooksPanel';
import { cn } from '../../utils/format';

interface DeveloperPortalProps {
  onClose?: () => void;
}

export function DeveloperPortal({ onClose }: DeveloperPortalProps) {

  const photos = useLibrary((s) => s.photos);
  const toast = useUi((s) => s.toast);

  const [activeTab, setActiveTab] = useState<'keys' | 'webhooks' | 'embed' | 'upload' | 'security'>('keys');
  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  
  // Create Key Modal State
  const [createOpen, setCreateOpen] = useState(false);
  const [keyName, setKeyName] = useState('');
  const [permissions, setPermissions] = useState<'full' | 'read' | 'write'>('full');
  const [creating, setCreating] = useState(false);
  const [newlyCreatedKey, setNewlyCreatedKey] = useState<string | null>(null);

  // Embed Generator State
  const [selectedPhotoId, setSelectedPhotoId] = useState<string>(photos[0]?.id || '');
  const [selectedKeyForEmbed, setSelectedKeyForEmbed] = useState<string>('');
  const [embedCodeType, setEmbedCodeType] = useState<'html' | 'url' | 'js' | 'curl'>('html');
  const [copiedEmbed, setCopiedEmbed] = useState(false);

  // Upload Tester State
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<any>(null);

  const loadKeys = async () => {
    try {
      setLoadingKeys(true);
      const list = await fetchApiKeys();
      setKeys(list);
      if (list.length > 0 && !selectedKeyForEmbed) {
        setSelectedKeyForEmbed(list[0].prefix);
      }
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setLoadingKeys(false);
    }
  };

  useEffect(() => {
    void loadKeys();
  }, []);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    let vaultKey: CryptoKey;
    try {
      vaultKey = keystore.vault();
    } catch {
      toast('Vault is locked. Please unlock or sign in again.');
      return;
    }
    if (!keyName.trim()) {
      toast('Please provide a name for the API key');
      return;
    }

    try {
      setCreating(true);
      const res = await createApiKey(keyName.trim(), permissions, vaultKey);
      setNewlyCreatedKey(res.apiKey);
      setKeyName('');
      await loadKeys();
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeKey = async (id: string) => {
    if (!confirm('Are you sure you want to revoke this API key? Any website or video embed using it will immediately stop working.')) return;
    try {
      await revokeApiKey(id);
      toast('API key revoked');
      await loadKeys();
    } catch (err) {
      toast((err as Error).message);
    }
  };

  const activeKeys = keys.filter((k) => !k.revoked);
  const selectedPhoto = photos.find((p) => p.id === selectedPhotoId) || photos[0];
  const origin = window.location.origin;
  const demoApiKey = newlyCreatedKey || (activeKeys[0] ? `${activeKeys[0].prefix}••••••••••••••••` : 'mom_live_your_api_key_here');
  
  const directMediaUrl = selectedPhoto 
    ? `${origin}/api/v1/media/${selectedPhoto.id}?key=${demoApiKey}`
    : `${origin}/api/v1/media/sample_id?key=${demoApiKey}`;

  const getEmbedSnippet = () => {
    if (!selectedPhoto) return 'No media selected in library';
    if (embedCodeType === 'html') {
      if (selectedPhoto.isVideo) {
        return `<video controls autoplay playsinline style="width: 100%; max-width: 800px; border-radius: 16px;">\n  <source src="${directMediaUrl}" type="video/mp4" />\n  Your browser does not support the video tag.\n</video>`;
      }
      return `<img src="${directMediaUrl}" alt="${selectedPhoto.title || 'Photo'}" style="width: 100%; max-width: 800px; border-radius: 16px;" />`;
    }
    if (embedCodeType === 'url') {
      return directMediaUrl;
    }
    if (embedCodeType === 'js') {
      return `// Fetch decrypted media with Bearer token authentication\nfetch('${origin}/api/v1/media/${selectedPhoto.id}', {\n  headers: {\n    'Authorization': 'Bearer ${demoApiKey}'\n  }\n})\n.then(response => response.blob())\n.then(blob => {\n  const url = URL.createObjectURL(blob);\n  const video = document.querySelector('#my-video');\n  video.src = url;\n});`;
    }
    if (embedCodeType === 'curl') {
      return `curl -X GET "${directMediaUrl}" \\\n  --output "${selectedPhoto.title || 'media_file'}"`;
    }
    return '';
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedEmbed(true);
    setTimeout(() => setCopiedEmbed(false), 2000);
    toast('Copied to clipboard');
  };

  // Test API Upload handler
  const handleTestUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) return;
    if (!newlyCreatedKey && activeKeys.length === 0) {
      toast('Please create an API key first');
      return;
    }

    const keyToUse = newlyCreatedKey || prompt('Enter your full API key for upload test:', '');
    if (!keyToUse) return;

    try {
      setUploading(true);
      const formData = new FormData();
      formData.append('file', uploadFile);

      const res = await fetch(`${origin}/api/v1/upload`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${keyToUse}`,
        },
        body: formData,
      });

      const json = await res.json();
      setUploadResult(json);
      if (res.ok) {
        toast('Uploaded successfully via API!');
      } else {
        toast(`Upload failed: ${json.error || 'Unknown error'}`);
      }
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-col gap-6 w-full max-w-4xl mx-auto py-2">
      
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-[24px] bg-gradient-to-r from-primary/10 via-violet-500/10 to-indigo-500/10 border border-primary/20 backdrop-blur-xl">
        <div className="flex items-center gap-3.5">
          <div className="size-12 rounded-2xl bg-primary text-white flex items-center justify-center shadow-lg shadow-primary/25 shrink-0">
            <Code2 size={24} />
          </div>
          <div>
            <h2 className="text-xl font-bold tracking-tight text-fg flex items-center gap-2">
              Developer Portal & API
              <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded-full bg-primary/15 text-primary">v1</span>
            </h2>
            <p className="text-xs sm:text-sm text-muted mt-0.5">
              Programmatic uploads, secure API keys, and authenticated embeds for external websites.
            </p>
          </div>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => { setNewlyCreatedKey(null); setCreateOpen(true); }}>
          Generate API Key
        </Button>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-black/5 dark:bg-white/5 border border-[var(--border)] overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveTab('keys')}
          className={cn(
            'flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap',
            activeTab === 'keys' ? 'bg-surface shadow-sm text-fg font-bold' : 'text-muted hover:text-fg'
          )}
        >
          <KeyRound size={16} />
          API Keys ({activeKeys.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('webhooks')}
          className={cn(
            'flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap',
            activeTab === 'webhooks' ? 'bg-surface shadow-sm text-fg font-bold' : 'text-muted hover:text-fg'
          )}
        >
          <Send size={16} />
          Webhooks
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('embed')}
          className={cn(
            'flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap',
            activeTab === 'embed' ? 'bg-surface shadow-sm text-fg font-bold' : 'text-muted hover:text-fg'
          )}
        >
          <Play size={16} />
          Media Embed & Stream Generator
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('upload')}
          className={cn(
            'flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap',
            activeTab === 'upload' ? 'bg-surface shadow-sm text-fg font-bold' : 'text-muted hover:text-fg'
          )}
        >
          <UploadCloud size={16} />
          Upload API & Console
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('security')}
          className={cn(
            'flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-all whitespace-nowrap',
            activeTab === 'security' ? 'bg-surface shadow-sm text-fg font-bold' : 'text-muted hover:text-fg'
          )}
        >
          <ShieldCheck size={16} />
          Decryption & Access Control
        </button>
      </div>

      {/* ---------------- Tab 1: API Keys ---------------- */}
      {activeTab === 'keys' && (
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-fg">Active API Keys</h3>
            <span className="text-xs text-muted">Use API keys to authenticate embeds and programmatic uploads</span>
          </div>

          {loadingKeys ? (
            <div className="flex items-center justify-center p-12 text-muted text-sm">
              Loading API keys…
            </div>
          ) : keys.length === 0 ? (
            <div className="flex flex-col items-center justify-center p-12 rounded-3xl bg-surface/50 border border-[var(--border)] text-center gap-3">
              <div className="size-12 rounded-2xl bg-black/5 dark:bg-white/5 flex items-center justify-center text-muted">
                <KeyRound size={22} />
              </div>
              <p className="text-sm font-semibold text-fg">No API keys generated yet</p>
              <p className="text-xs text-muted max-w-sm">
                Generate an API key to embed your videos and photos on external websites or upload files programmatically.
              </p>
              <Button variant="primary" icon={Plus} size="sm" onClick={() => { setNewlyCreatedKey(null); setCreateOpen(true); }}>
                Generate First API Key
              </Button>
            </div>
          ) : (
            <div className="grid gap-3">
              {keys.map((k) => (
                <div
                  key={k.id}
                  className={cn(
                    'flex flex-col sm:flex-row sm:items-center justify-between p-4 sm:p-5 rounded-2xl border transition-all gap-4',
                    k.revoked
                      ? 'bg-black/2 dark:bg-white/2 border-[var(--border)] opacity-60'
                      : 'bg-surface border-[var(--border)] shadow-sm hover:border-primary/40'
                  )}
                >
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="size-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0 mt-0.5">
                      <KeyRound size={18} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-sm text-fg truncate">{k.name}</span>
                        <span className={cn(
                          'text-[10px] font-mono uppercase font-bold px-2 py-0.5 rounded-full',
                          k.revoked 
                            ? 'bg-red-500/10 text-red-500' 
                            : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        )}>
                          {k.revoked ? 'Revoked' : k.permissions}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-xs text-muted font-mono mt-1">
                        <span>{k.prefix}••••••••••••••••</span>
                        <span>·</span>
                        <span>Created {new Date(k.createdAt).toLocaleDateString()}</span>
                        {k.lastUsedAt && (
                          <>
                            <span>·</span>
                            <span>Last used {new Date(k.lastUsedAt).toLocaleDateString()}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {!k.revoked && (
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setSelectedKeyForEmbed(k.prefix);
                          setActiveTab('embed');
                        }}
                      >
                        Use for Embed
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        icon={Trash2}
                        className="text-red-500 hover:bg-red-500/10 hover:text-red-600"
                        onClick={() => void handleRevokeKey(k.id)}
                      >
                        Revoke
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'webhooks' && <WebhooksPanel />}

      {/* ---------------- Tab 2: Embed & Stream Generator ---------------- */}
      {activeTab === 'embed' && (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-base font-bold text-fg">External Media Embed Generator</h3>
            <p className="text-xs sm:text-sm text-muted">
              Select any photo or video from your library to generate ready-to-use HTML embed codes, video player tags, or direct stream URLs.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Left Column: Media Selector & Options */}
            <div className="flex flex-col gap-4 p-5 rounded-3xl bg-surface border border-[var(--border)] shadow-sm">
              <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
                Select Photo or Video to Embed
                <Select
                  label="Select photo or video to embed"
                  value={selectedPhotoId}
                  onChange={setSelectedPhotoId}
                  compact
                  options={photos.map((p) => ({
                    value: p.id,
                    icon: p.isVideo ? Video : ImageIcon,
                    label: p.title || p.id,
                    detail: (Math.round(p.bytes / 1024 / 1024 * 10) / 10) + ' MB',
                  }))}
                />
              </label>

              {/* Code Snippet Type Picker */}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-fg">Embed Code Format</span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEmbedCodeType('html')}
                    className={cn(
                      'p-2.5 rounded-xl text-left border text-xs font-medium transition',
                      embedCodeType === 'html' ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-[var(--border)] text-muted hover:text-fg'
                    )}
                  >
                    HTML &lt;video&gt; / &lt;img&gt;
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmbedCodeType('url')}
                    className={cn(
                      'p-2.5 rounded-xl text-left border text-xs font-medium transition',
                      embedCodeType === 'url' ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-[var(--border)] text-muted hover:text-fg'
                    )}
                  >
                    Direct Decrypt URL
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmbedCodeType('js')}
                    className={cn(
                      'p-2.5 rounded-xl text-left border text-xs font-medium transition',
                      embedCodeType === 'js' ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-[var(--border)] text-muted hover:text-fg'
                    )}
                  >
                    JavaScript / Fetch
                  </button>
                  <button
                    type="button"
                    onClick={() => setEmbedCodeType('curl')}
                    className={cn(
                      'p-2.5 rounded-xl text-left border text-xs font-medium transition',
                      embedCodeType === 'curl' ? 'border-primary bg-primary/10 text-primary font-bold' : 'border-[var(--border)] text-muted hover:text-fg'
                    )}
                  >
                    cURL Command
                  </button>
                </div>
              </div>

              {/* Security info box */}
              <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2.5">
                <ShieldCheck size={18} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                <p>
                  <strong>Protected Decryption:</strong> If an unauthorized visitor tries to access the video link without your API key, Moments will immediately block their request with <strong>401 Unauthorized</strong>.
                </p>
              </div>
            </div>

            {/* Right Column: Code Snippet & Copy */}
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-fg">Generated Embed Code</span>
                <Button
                  variant="glass"
                  size="sm"
                  icon={copiedEmbed ? Check : Copy}
                  onClick={() => copyToClipboard(getEmbedSnippet())}
                >
                  {copiedEmbed ? 'Copied!' : 'Copy Code'}
                </Button>
              </div>

              <div className="relative rounded-2xl bg-[#111118] border border-white/10 p-4 font-mono text-xs text-white/90 overflow-x-auto min-h-40 flex flex-col justify-between shadow-lg">
                <pre className="whitespace-pre-wrap break-all leading-relaxed">{getEmbedSnippet()}</pre>
                <div className="pt-3 border-t border-white/10 flex items-center justify-between text-[11px] text-white/50">
                  <span>Method: GET /api/v1/media/:id</span>
                  <span>Auth: Query Param or Bearer Token</span>
                </div>
              </div>

              {/* Live Preview Box */}
              {selectedPhoto && (
                <div className="p-4 rounded-2xl bg-surface border border-[var(--border)] shadow-sm flex flex-col gap-2">
                  <span className="text-xs font-semibold text-fg flex items-center gap-1.5">
                    <Eye size={14} /> Live Sandbox Embed Preview
                  </span>
                  <div className="rounded-xl overflow-hidden bg-black flex items-center justify-center max-h-56">
                    {selectedPhoto.isVideo ? (
                      <video
                        src={directMediaUrl}
                        controls
                        playsInline
                        className="max-h-56 w-full object-contain"
                      />
                    ) : (
                      <img
                        src={directMediaUrl}
                        alt=""
                        className="max-h-56 w-full object-contain"
                      />
                    )}
                  </div>
                </div>
              )}
            </div>

          </div>
        </div>
      )}

      {/* ---------------- Tab 3: Upload API & Console ---------------- */}
      {activeTab === 'upload' && (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-1">
            <h3 className="text-base font-bold text-fg">Programmatic Upload API</h3>
            <p className="text-xs sm:text-sm text-muted">
              Upload photos, videos, and files directly to Moments from your backend, CLI, scripts, or apps via standard HTTP multipart POST.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            
            {/* Documentation & Snippets */}
            <div className="flex flex-col gap-4">
              <div className="p-5 rounded-3xl bg-surface border border-[var(--border)] shadow-sm flex flex-col gap-3">
                <h4 className="text-sm font-bold text-fg flex items-center gap-2">
                  <Terminal size={16} /> API Specification
                </h4>
                <div className="space-y-2 text-xs text-muted">
                  <p><strong className="text-fg">Endpoint:</strong> <code className="bg-black/5 dark:bg-white/10 px-1.5 py-0.5 rounded font-mono">POST /api/v1/upload</code></p>
                  <p><strong className="text-fg">Header:</strong> <code className="bg-black/5 dark:bg-white/10 px-1.5 py-0.5 rounded font-mono">Authorization: Bearer mom_live_...</code></p>
                  <p><strong className="text-fg">Body:</strong> Multipart form-data with <code className="bg-black/5 dark:bg-white/10 px-1.5 py-0.5 rounded font-mono">file: File</code></p>
                  <p><strong className="text-fg">Optional:</strong> <code className="bg-black/5 dark:bg-white/10 px-1.5 py-0.5 rounded font-mono">albumId</code> (adds uploaded file directly into album)</p>
                </div>
              </div>

              {/* cURL Snippet */}
              <div className="p-4 rounded-2xl bg-[#111118] border border-white/10 font-mono text-xs text-white/90 shadow-md">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10 text-white/50 text-[11px]">
                  <span>cURL Upload Command</span>
                  <button type="button" onClick={() => copyToClipboard(`curl -X POST "${origin}/api/v1/upload" \\\n  -H "Authorization: Bearer ${demoApiKey}" \\\n  -F "file=@/path/to/myvideo.mp4"`)} className="hover:text-white">
                    Copy
                  </button>
                </div>
                <pre className="whitespace-pre-wrap">{`curl -X POST "${origin}/api/v1/upload" \\
  -H "Authorization: Bearer ${demoApiKey}" \\
  -F "file=@/path/to/myvideo.mp4"`}</pre>
              </div>

              {/* JS Snippet */}
              <div className="p-4 rounded-2xl bg-[#111118] border border-white/10 font-mono text-xs text-white/90 shadow-md">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/10 text-white/50 text-[11px]">
                  <span>JavaScript / Node.js</span>
                  <button type="button" onClick={() => copyToClipboard(`const formData = new FormData();\nformData.append('file', fileInput.files[0]);\n\nconst res = await fetch('${origin}/api/v1/upload', {\n  method: 'POST',\n  headers: { 'Authorization': 'Bearer ${demoApiKey}' },\n  body: formData\n});\nconst json = await res.json();\nconsole.log(json.item.mediaUrl);`)} className="hover:text-white">
                    Copy
                  </button>
                </div>
                <pre className="whitespace-pre-wrap">{`const formData = new FormData();
formData.append('file', fileInput.files[0]);

const res = await fetch('${origin}/api/v1/upload', {
  method: 'POST',
  headers: { 'Authorization': 'Bearer ${demoApiKey}' },
  body: formData
});
const json = await res.json();
console.log(json.item.mediaUrl);`}</pre>
              </div>
            </div>

            {/* Interactive Upload Tester Console */}
            <div className="flex flex-col gap-4 p-5 rounded-3xl bg-surface border border-[var(--border)] shadow-sm">
              <h4 className="text-sm font-bold text-fg flex items-center gap-2">
                <UploadCloud size={16} /> Interactive Test Console
              </h4>
              <p className="text-xs text-muted">
                Test the upload endpoint right now directly from your browser.
              </p>

              <form onSubmit={handleTestUpload} className="flex flex-col gap-4">
                <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
                  Choose a file to test upload
                  <input
                    type="file"
                    onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                    className="text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-xl file:border-0 file:bg-primary file:text-white file:font-semibold hover:file:bg-primary-hover cursor-pointer"
                  />
                </label>

                {uploadFile && (
                  <div className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--border)] bg-fg/[0.035] px-3 py-2 text-xs text-muted">
                    <FileIcon size={15} className="shrink-0 text-primary" aria-hidden />
                    <span className="min-w-0 flex-1 truncate" title={uploadFile.name}>{uploadFile.name}</span>
                    <span className="shrink-0 text-[11px]">{Math.round(uploadFile.size / 1024)} KB</span>
                  </div>
                )}

                <Button
                  type="submit"
                  variant="primary"
                  disabled={!uploadFile || uploading}
                  icon={uploading ? undefined : UploadCloud}
                >
                  {uploading ? 'Uploading & Encrypting…' : 'Execute Test Upload'}
                </Button>
              </form>

              {uploadResult && (
                <div className="flex flex-col gap-2 mt-2">
                  <span className="text-xs font-semibold text-fg">API Response:</span>
                  <div className="p-3 rounded-2xl bg-[#111118] border border-white/10 font-mono text-xs text-emerald-400 overflow-x-auto max-h-48">
                    <pre>{JSON.stringify(uploadResult, null, 2)}</pre>
                  </div>
                </div>
              )}
            </div>

          </div>
        </div>
      )}

      {/* ---------------- Tab 4: Security & Access Control ---------------- */}
      {activeTab === 'security' && (
        <div className="flex flex-col gap-4 p-6 rounded-3xl bg-surface border border-[var(--border)] shadow-sm">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-2xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <ShieldCheck size={20} />
            </div>
            <div>
              <h3 className="text-base font-bold text-fg">Zero-Knowledge Decryption & Access Control</h3>
              <p className="text-xs text-muted">How Moments protects your embedded media from unauthorized scrapers</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-2">
            <div className="p-4 rounded-2xl bg-black/4 dark:bg-white/4 border border-[var(--border)] flex flex-col gap-2">
              <div className="flex items-center gap-2 text-red-500 font-bold text-xs uppercase tracking-wider">
                <Lock size={14} /> Without API Key
              </div>
              <p className="text-xs text-muted leading-relaxed">
                If anyone tries to load <code className="bg-black/10 dark:bg-white/10 px-1 py-0.5 rounded font-mono">/api/v1/media/:id</code> without passing your API key, Moments immediately denies the request with an <strong>HTTP 401 Unauthorized</strong>.
              </p>
            </div>

            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex flex-col gap-2">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 font-bold text-xs uppercase tracking-wider">
                <Check size={14} /> With Valid API Key
              </div>
              <p className="text-xs text-muted leading-relaxed">
                When your website embeds <code className="bg-black/10 dark:bg-white/10 px-1 py-0.5 rounded font-mono">?key=YOUR_KEY</code>, Moments validates the hash, securely unwraps the item key, and streams decrypted video/photos with HTTP 206 Partial Content Range support.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-primary/5 border border-primary/15 text-xs text-fg/80 leading-relaxed">
            <strong>Revocation Control:</strong> When you revoke an API key from this panel, any website or video player utilizing that key is immediately blocked worldwide.
          </div>
        </div>
      )}

      {/* ---------------- Create API Key Modal ---------------- */}
      <Sheet open={createOpen} onClose={() => setCreateOpen(false)} title="Generate New API Key" size="md">
        {newlyCreatedKey ? (
          <div className="flex flex-col gap-4 py-2">
            <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-800 dark:text-emerald-300 flex items-start gap-3">
              <Check size={20} className="shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
              <div>
                <p className="font-bold text-sm">API Key Generated Successfully!</p>
                <p className="text-xs mt-1 text-emerald-700 dark:text-emerald-400">
                  Make sure to copy your API key now. For your security, you will not be able to view it again after closing this window.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 p-3 rounded-2xl bg-[#111118] border border-white/10 font-mono text-xs text-white">
              <span className="flex-1 truncate">{newlyCreatedKey}</span>
              <Button
                variant="glass"
                size="sm"
                icon={Copy}
                onClick={() => copyToClipboard(newlyCreatedKey)}
              >
                Copy
              </Button>
            </div>

            <Button variant="primary" onClick={() => setCreateOpen(false)}>
              Done
            </Button>
          </div>
        ) : (
          <form onSubmit={handleCreateKey} className="flex flex-col gap-4 py-2">
            <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
              Key Name / Description
              <input
                type="text"
                placeholder="e.g. My Portfolio Website, Blog Video Embed"
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                required
                className="w-full h-10 px-3 rounded-xl bg-black/4 dark:bg-white/5 border border-[var(--border)] text-xs text-fg focus:outline-none focus:ring-2 focus:ring-primary/40"
              />
            </label>

            <label className="flex flex-col gap-1.5 text-xs font-semibold text-fg">
              Permissions
              <Select
                label="API key permissions"
                value={permissions}
                onChange={setPermissions}
                compact
                options={[
                  { value: 'full', label: 'Full Access (Read, Stream & Upload)' },
                  { value: 'read', label: 'Read & Stream Only (Best for Website Embeds)' },
                  { value: 'write', label: 'Upload Only (Best for CI / Automated Scripts)' },
                ]}
              />
            </label>

            <p className="text-xs text-muted">
              Moments will use your active vault key to create an encrypted access envelope for this API key.
            </p>

            <div className="flex items-center justify-end gap-2 pt-2">
              <Button variant="ghost" type="button" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button variant="primary" type="submit" disabled={creating}>
                {creating ? 'Generating Key…' : 'Generate Key'}
              </Button>
            </div>
          </form>
        )}
      </Sheet>

    </div>
  );
}
