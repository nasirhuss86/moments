export interface CloudItem {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  modifiedTime: string | null;
  parentId: string | null;
  revision?: string | null;
  isFolder: boolean;
  path?: string;
}
export interface CloudPage { items: CloudItem[]; nextCursor: string | null }
export declare class ProviderHttpError extends Error {
  status: number;
  retryAfter: string | null;
  code?: string;
  constructor(provider: string, response: Response, payload?: unknown);
}
export declare function googleExportForMime(mimeType: string): { mimeType: string; extension: string } | null;
export declare function matchesCloudFileType(item: Pick<CloudItem, 'name' | 'mimeType'>, filter: string): boolean;
export declare function createCloudProviderAdapter(
  provider: 'google' | 'dropbox' | 'onedrive',
  fetchImpl?: typeof fetch,
): {
  listPage(accessToken: string, options?: { path?: string; cursor?: string | null }): Promise<CloudPage>;
  stat(accessToken: string, remoteId: string): Promise<CloudItem>;
  download(accessToken: string, remote: string | CloudItem, options?: object): Promise<{ response: Response; exportInfo: { mimeType: string; extension: string } | null; maxBytes: number | null }>;
  quota(accessToken: string): Promise<{ used: number; total: number | null; available: number | null }>;
  createFolder(accessToken: string, options: { name: string; parentId?: string }): Promise<CloudItem>;
  createUploadSession(accessToken: string, options: { name: string; size: number; parentId?: string; remoteId?: string; mimeType?: string; conflict?: 'skip' | 'rename' | 'overwrite' }): Promise<Record<string, unknown>>;
  uploadChunk(accessToken: string, session: Record<string, any>, bytes: Uint8Array, options: { offset: number; total: number; name?: string; parentId?: string; final?: boolean }): Promise<Record<string, any>>;
  refreshToken(options: { refreshToken: string; clientId: string; clientSecret?: string }): Promise<Record<string, any>>;
};

