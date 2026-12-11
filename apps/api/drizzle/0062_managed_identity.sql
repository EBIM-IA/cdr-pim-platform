-- Managed users are durable, while credential reset and access revocation invalidate sessions.
CREATE TABLE identity_users (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('ADMINISTRADOR', 'COMPRAS', 'VENTAS')),
  active boolean NOT NULL DEFAULT true,
  password_digest text,
  totp_ciphertext text NOT NULL,
  last_totp_step bigint,
  enrollment_hash text UNIQUE,
  enrollment_expires_at timestamptz,
  session_version integer NOT NULL DEFAULT 1 CHECK (session_version > 0),
  CONSTRAINT identity_users_enrollment_shape CHECK (
    (password_digest IS NOT NULL AND enrollment_hash IS NULL AND enrollment_expires_at IS NULL)
    OR (password_digest IS NULL AND enrollment_hash IS NOT NULL AND enrollment_expires_at IS NOT NULL)
  )
);
