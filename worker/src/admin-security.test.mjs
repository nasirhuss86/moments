import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const routes = readFileSync(new URL('./routes/admin.ts', import.meta.url), 'utf8');

test('admin routes require the signed-in administrator role', () => {
  assert.match(routes, /admin\.use\(['"]\/admin\/\*['"],\s*requireAuth,\s*requireAdmin\)/);
  assert.doesNotMatch(routes, /defaultPass\s*=\s*['"]admin['"]/);
  assert.doesNotMatch(routes, /\/admin\/auth\/login/);
});

test('admin users expose their own storage identifiers', () => {
  assert.match(routes, /FROM storage_items[\s\S]*owner_id/);
  assert.match(routes, /storageUnits:/);
});

const adminUi = readFileSync(new URL('../../src/pages/Admin.tsx', import.meta.url), 'utf8');

test('admin UI uses Moments account authorization instead of shared admin credentials', () => {
  assert.doesNotMatch(adminUi, /\/admin\/auth\//);
  assert.doesNotMatch(adminUi, /Default initial credentials/);
  assert.match(adminUi, /me\?\.isAdmin/);
});

test('admin UI displays account IDs and per-user storage identifiers', () => {
  assert.match(adminUi, /storageUnits/);
  assert.match(adminUi, /u\.id/);
});
