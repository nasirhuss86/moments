import type { GlassPrefs } from '../utils/glass/prefs';

export type Category = 'screenshots' | 'other';

export type Filter = 'all' | 'recent' | 'favorites' | 'videos' | 'screenshots' | 'located' | `year-${number}`;

export type GalleryLayout = 'mosaic' | 'timeline' | 'studio';
export type ThemePref = 'light' | 'dark' | 'system';
export type SecureVaultAutoLock = '1' | '5' | '15' | '60' | 'leave';

/** User preferences, stored on the account and cached locally. */
export interface Preferences {
  appearance: {
    theme: ThemePref;
    galleryLayout: GalleryLayout;
    developerOptions?: boolean;
    /** Liquid-glass look (Settings → Glass). */
    glass: GlassPrefs;
  };
  security: {
    secureVaultAutoLock: SecureVaultAutoLock;
  };
  notifications: {
    /** Notification types hidden from the bell (and not fetched). */
    muted: NotificationKind[];
  };
}

/** Kinds of notification a user can turn off in Settings. */
export type NotificationKind =
  | 'album_activity'
  | 'share_viewed'
  | 'share_downloaded'
  | 'guest_upload'
  | 'automation_done'
  | 'automation_failed'
  | 'cookies_reauth'
  | 'security'
  | 'webhook_disabled'
  | 'vault_expiring';

export interface Parts {
  thumb: number;
  preview: number;
  orig: number;
}

/** How the encrypted bytes of an item can be fetched (and which key opens them). */
export type Access =
  | { type: 'own' }
  | { type: 'secure' }
  | { type: 'album'; albumId: string }
  | { type: 'share'; shareId: string; access: string | null; allowDownload: boolean; secure?: boolean; viewToken?: string | null; watermark?: boolean };

/** Decrypted metadata stored (encrypted) with every item. */
export interface ItemMeta {
  title: string;
  fileName: string;
  mimeType: string;
  width?: number;
  height?: number;
  takenAt?: string;
  sourceModifiedAt?: string;
  durationSec?: number;
  gps?: { lat: number; lng: number };
  location?: string;
  description?: string;
  /** Name a guest typed on a "Collect photos" link (decrypted by the owner on accept). */
  uploadedBy?: string;
  camera?: string;
  lens?: string;
  exposure?: string;
  dhash?: string;
  /** Library files: folder name. */
  folder?: string;
  thumbType?: string;
  previewType?: string;
}

export interface Photo {
  id: string;
  title: string;
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
  takenAt: string;
  addedAt: string;
  sourceModifiedAt?: string;
  bytes: number;
  category: Category;
  tags: string[];
  isFavorite: boolean;
  isVideo?: boolean;
  durationSec?: number;
  deletedAt?: string | null;
  location?: string;
  description?: string;
  gps?: { lat: number; lng: number };
  camera?: string;
  lens?: string;
  exposure?: string;
  dhash?: string;
  contentHash?: string | null;
  parts: Parts;
  thumbType?: string;
  previewType?: string;
  access: Access;
  ownerId?: string;
  addedByName?: string;
  /** Placeholder tiles for layout previews (hue). */
  sample?: number;
}

export interface Album {
  id: string;
  title: string;
  description?: string;
  coverPhotoId?: string;
  /** The album's cover photo, which may belong to another member. */
  cover?: Photo;
  photoIds: string[];
  createdAt: string;
  role: 'owner' | 'editor' | 'viewer';
  ownerId: string;
  ownerName: string;
  memberCount: number;
  itemCount: number;
}

export type FileKind = 'document' | 'video' | 'image' | 'audio' | 'archive' | 'other';

export interface LibraryFile {
  id: string;
  name: string;
  kind: FileKind;
  mimeType: string;
  bytes: number;
  folder: string;
  updatedAt: string;
  sourceModifiedAt?: string;
  parts: Parts;
  /** Key access context when the file is opened from a shared album. */
  access?: Access;
  deletedAt?: string | null;
}

export interface Account {
  id: string;
  username: string;
  /** Same as username (kept so existing UI can show a display name). */
  name: string;
  isAdmin: boolean;
  createdAt: number;
  usage: { items: number; bytes: number };
  canPublish: boolean;
}

export type UploadStatus = 'queued' | 'preparing' | 'uploading' | 'done' | 'error' | 'cancelled' | 'duplicate';

export interface UploadItem {
  id: string;
  fileName: string;
  bytes: number;
  mimeType: string;
  previewUrl?: string;
  status: UploadStatus;
  /** 0–1 */
  progress: number;
  error?: string;
  albumId?: string;
}
