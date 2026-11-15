/** Preserve the prepared media result while applying trusted archive metadata overrides. */
export function applyMetadataOverride(prepared, metadata) {
  if (!metadata || !Object.keys(metadata).length) return prepared;
  return { ...prepared, meta: { ...prepared.meta, ...metadata } };
}