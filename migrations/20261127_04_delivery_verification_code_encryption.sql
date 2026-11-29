BEGIN;

ALTER TABLE delivery_verification_codes
  ADD COLUMN code_ciphertext TEXT,
  ADD COLUMN code_iv TEXT,
  ADD COLUMN code_auth_tag TEXT;

COMMIT;
