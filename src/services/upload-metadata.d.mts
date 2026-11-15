import type { ItemMeta } from '../types';

export function applyMetadataOverride<T extends { meta: ItemMeta }>(prepared: T, metadata?: Partial<ItemMeta>): T;