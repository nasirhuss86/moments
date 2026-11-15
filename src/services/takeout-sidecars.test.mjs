import assert from 'node:assert/strict';
import test from 'node:test';
import { findTakeoutSidecar, parseTakeoutSidecar } from './takeout-sidecars.mjs';

test('matches standard and supplemental Google Takeout sidecars by archive path', () => {
  const entries = [
    'Takeout/Google Photos/Trip/IMG_1001.JPG.json',
    'Takeout/Google Photos/Trip/IMG_1002.JPG.supplemental-metadata.json',
  ];

  assert.equal(findTakeoutSidecar('Takeout/Google Photos/Trip/IMG_1001.JPG', entries), entries[0]);
  assert.equal(findTakeoutSidecar('Takeout/Google Photos/Trip/IMG_1002.JPG', entries), entries[1]);
});

test('matches duplicate suffixes and truncated names only when the match is unambiguous', () => {
  const sidecars = [
    'Photos/Long camera-generated image filename 2025.JPG(1).supplemental-metadata.json',
    'Photos/Shared-trip-export (1).jpg.json',
  ];

  assert.equal(
    findTakeoutSidecar('Photos/Long camera-generated image filename 2025.JPG', sidecars),
    sidecars[0],
  );
  assert.equal(findTakeoutSidecar('Photos/Shared-trip-export.jpg', sidecars), sidecars[1]);
  const truncatedMedia = 'Photos/Camera export from Saturday afternoon at the coast 2025-09-18.jpg';
  const truncatedSidecar = 'Photos/Camera export from Saturday afternoon at the coast 2025-09.supplemental-metadata.json';
  assert.equal(findTakeoutSidecar(truncatedMedia, [truncatedSidecar]), truncatedSidecar);
  assert.equal(
    findTakeoutSidecar('Photos/Long camera-generated image filename 2025.JPG', [
      ...sidecars,
      'Photos/Long camera-generated image filename 2025.JPG.json',
    ]),
    'Photos/Long camera-generated image filename 2025.JPG.json',
  );
  assert.equal(
    findTakeoutSidecar('Photos/Shared-trip-export-other.jpg', [
      'Photos/Shared-trip-export (1).jpg.json',
      'Photos/Shared-trip-export (2).jpg.json',
    ]),
    null,
  );
});

test('reads Takeout timestamp, GPS and description without changing absent metadata', () => {
  const metadata = parseTakeoutSidecar(JSON.stringify({
    photoTakenTime: { timestamp: '1700000000' },
    geoData: { latitude: 37.422, longitude: -122.084, altitude: 5 },
    description: 'Mountain walk',
  }));

  assert.equal(metadata.takenAt, '2023-11-14T22:13:20.000Z');
  assert.deepEqual(metadata.gps, { lat: 37.422, lng: -122.084 });
  assert.equal(metadata.description, 'Mountain walk');
  assert.deepEqual(parseTakeoutSidecar('{"title":"no metadata fields"}'), {});
});
