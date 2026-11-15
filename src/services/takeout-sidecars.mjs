const decoder = new TextDecoder();

function cleanPath(value) {
  return String(value || '').replaceAll('\\', '/').replace(/^\/+/, '').replace(/\/+/g, '/');
}

function directoryOf(path) {
  const index = path.lastIndexOf('/');
  return index < 0 ? '' : path.slice(0, index).toLowerCase();
}

function basenameOf(path) {
  return path.slice(path.lastIndexOf('/') + 1);
}

function mediaStem(path) {
  return basenameOf(cleanPath(path)).toLowerCase();
}

function sidecarStem(path) {
  return basenameOf(cleanPath(path))
    .replace(/\.supplemental-metadata\.json$/i, '')
    .replace(/\.json$/i, '')
    .toLowerCase();
}

function removeDuplicateMarker(name) {
  return name
    .replace(/\s*\(\d+\)(?=\.[^.]+$)/i, '')
    .replace(/\s*\(\d+\)$/i, '');
}

function prefixLength(left, right) {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left[index] === right[index]) index++;
  return index;
}

/** Match a media path to one sidecar in the same directory. Ambiguous fuzzy matches are ignored. */
export function findTakeoutSidecar(mediaPath, sidecarPaths) {
  const media = cleanPath(mediaPath);
  const wantedDirectory = directoryOf(media);
  const wanted = mediaStem(media);
  const wantedWithoutDuplicate = removeDuplicateMarker(wanted);
  const ranked = [];

  for (const candidatePath of sidecarPaths || []) {
    const candidate = cleanPath(candidatePath);
    if (directoryOf(candidate) !== wantedDirectory) continue;
    const stem = sidecarStem(candidate);
    const withoutDuplicate = removeDuplicateMarker(stem);
    let score = null;
    if (stem === wanted) score = 0;
    else if (stem === wantedWithoutDuplicate) score = 1;
    else if (withoutDuplicate === wanted) score = 2;
    else if (withoutDuplicate === wantedWithoutDuplicate) score = 3;
    else {
      const common = prefixLength(stem, wanted);
      const shorter = Math.min(stem.length, wanted.length);
      if (common >= 28 && common / shorter >= 0.72) score = 1000 - common;
    }
    if (score !== null) ranked.push({ path: candidatePath, score });
  }

  ranked.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
  if (!ranked.length) return null;
  if (ranked.length > 1 && ranked[0].score >= 1000 && ranked[0].score === ranked[1].score) return null;
  return ranked[0].path;
}

/** Extract only the Google Photos fields Moments stores in encrypted item metadata. */
export function parseTakeoutSidecar(input) {
  let value;
  try {
    value = typeof input === 'string' ? JSON.parse(input) : input;
  } catch {
    return {};
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};

  const result = {};
  const timestamp = value.photoTakenTime?.timestamp;
  const numericTimestamp = typeof timestamp === 'number' || (typeof timestamp === 'string' && /^\d+(?:\.\d+)?$/.test(timestamp))
    ? Number(timestamp)
    : NaN;
  if (Number.isFinite(numericTimestamp) && numericTimestamp > 0) {
    const millis = numericTimestamp < 100_000_000_000 ? numericTimestamp * 1000 : numericTimestamp;
    const date = new Date(millis);
    if (!Number.isNaN(date.getTime())) result.takenAt = date.toISOString();
  }

  const geo = value.geoData && typeof value.geoData === 'object' ? value.geoData : value.geoDataExif;
  const latitude = Number(geo?.latitude);
  const longitude = Number(geo?.longitude);
  if (Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180) {
    result.gps = { lat: latitude, lng: longitude };
  }

  if (typeof value.description === 'string' && value.description.trim()) {
    result.description = value.description.trim().slice(0, 5000);
  }
  return result;
}

export async function readTakeoutSidecar(stream) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    const bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    size += bytes.byteLength;
    if (size > 1_000_000) throw new Error('Takeout metadata sidecar is too large');
    chunks.push(bytes);
  }
  const merged = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return parseTakeoutSidecar(decoder.decode(merged));
}
