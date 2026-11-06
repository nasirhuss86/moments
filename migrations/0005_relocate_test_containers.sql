-- Containers created by development/test runs live in archive.org's test collection,
-- which archive.org empties after ~30 days. Seal them and move their contents.
ALTER TABLE storage_items ADD COLUMN relocate INTEGER NOT NULL DEFAULT 0;
UPDATE storage_items SET sealed = 1, relocate = 1
 WHERE identifier LIKE 'moments-smoketest-%' OR identifier LIKE 'moments-uitest-%' OR identifier LIKE 'moments-test-%';
