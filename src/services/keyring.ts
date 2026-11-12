import type { Access, Photo } from '../types';

/**
 * In-memory item and album keys, unwrapped after sign-in. The same item can be
 * opened through different keys depending on how it was reached (your library,
 * a shared album, a public link), so keys are stored per access scope.
 */
const itemKeys = new Map<string, CryptoKey>();
const albumKeys = new Map<string, CryptoKey>();

export const scopeOf = (a: Access) => (a.type === 'own' ? 'own' : a.type === 'secure' ? 'secure' : a.type === 'album' ? `album:${a.albumId}` : `share:${a.shareId}`);

export const keyring = {
  setItem(access: Access, id: string, key: CryptoKey) {
    itemKeys.set(`${scopeOf(access)}|${id}`, key);
  },
  item(photo: Pick<Photo, 'id' | 'access'>): CryptoKey {
    const k = itemKeys.get(`${scopeOf(photo.access)}|${photo.id}`) ?? itemKeys.get(`own|${photo.id}`);
    if (!k) throw new Error('Missing key for this item');
    return k;
  },
  hasItem(photo: Pick<Photo, 'id' | 'access'>) {
    return itemKeys.has(`${scopeOf(photo.access)}|${photo.id}`) || itemKeys.has(`own|${photo.id}`);
  },
  deleteItem(access: Access, id: string) {
    itemKeys.delete(`${scopeOf(access)}|${id}`);
  },
  setAlbum(id: string, key: CryptoKey) {
    albumKeys.set(id, key);
  },
  album(id: string): CryptoKey {
    const k = albumKeys.get(id);
    if (!k) throw new Error('Missing album key');
    return k;
  },
  hasAlbum(id: string) {
    return albumKeys.has(id);
  },
  clear() {
    itemKeys.clear();
    albumKeys.clear();
  },
  clearSecure() {
    for (const key of itemKeys.keys()) if (key.startsWith('secure|')) itemKeys.delete(key);
  },
};
