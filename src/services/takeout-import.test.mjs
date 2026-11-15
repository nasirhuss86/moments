import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { extractArchiveParts } from './takeout-import.ts';

function zipFile(name, entries) {
  return new File([zipSync(Object.fromEntries(Object.entries(entries).map(([path, value]) => [path, typeof value === 'string' ? strToU8(value) : value])))], name, { type: 'application/zip' });
}

test('Google Takeout split ZIPs match sidecars and return metadata overrides', async () => {
  const archives = [
    zipFile('takeout-001.zip', { 'Takeout/Google Photos/Trip/IMG_1001.JPG': new Uint8Array([1, 2, 3]) }),
    zipFile('takeout-002.zip', { 'Takeout/Google Photos/Trip/IMG_1001.JPG.supplemental-metadata.json': JSON.stringify({
      photoTakenTime: { timestamp: '1700000000' }, geoData: { latitude: 37.422, longitude: -122.084 }, description: 'Mountain walk',
    }) }),
  ];
  const result = await extractArchiveParts(archives, 'takeout');
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].file.name, 'IMG_1001.JPG');
  assert.equal(result.files[0].file.size, 3);
  assert.deepEqual(result.files[0].metadata, {
    takenAt: '2023-11-14T22:13:20.000Z', gps: { lat: 37.422, lng: -122.084 }, description: 'Mountain walk',
  });
});

test('Apple privacy ZIP imports media and reports that CSV metadata is not interpreted', async () => {
  const result = await extractArchiveParts([zipFile('apple.zip', { 'Photos/IMG_1.JPG': new Uint8Array([4]), 'Photos/Metadata.csv': 'filename,date' })], 'apple');
  assert.equal(result.files.length, 1);
  assert.deepEqual(result.files[0].metadata, {});
  assert.match(result.note, /CSV metadata/);
});