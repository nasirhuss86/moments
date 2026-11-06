-- Lets the owner list and re-copy their links: {title, shareKey} encrypted with the owner's vault key.
ALTER TABLE shares ADD COLUMN owner_meta TEXT;
