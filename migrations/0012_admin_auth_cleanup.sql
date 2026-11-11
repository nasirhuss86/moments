-- Revoke legacy shared admin-password sessions and remove their stored credentials.
DELETE FROM admin_sessions;
DELETE FROM settings WHERE key IN ('admin_username', 'admin_password_hash', 'admin_salt');