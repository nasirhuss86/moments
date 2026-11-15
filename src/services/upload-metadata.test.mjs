import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMetadataOverride } from './upload-metadata.mjs';

test('archive metadata replaces EXIF fields while preserving prepared media metadata', () => {
  const prepared = { kind: 'photo', contentHash: 'hash', thumb: 'thumbnail', meta: { fileName: 'IMG.jpg', mimeType: 'image/jpeg', takenAt: 'device-date', width: 1200 } };
  assert.deepEqual(applyMetadataOverride(prepared, { takenAt: 'takeout-date', gps: { lat: 1, lng: 2 }, description: 'Caption' }), {
    kind: 'photo', contentHash: 'hash', thumb: 'thumbnail', meta: { fileName: 'IMG.jpg', mimeType: 'image/jpeg', takenAt: 'takeout-date', width: 1200, gps: { lat: 1, lng: 2 }, description: 'Caption' },
  });
});