-- Keep receipt immutable. No historical batch is eligible until an administrator selects a scope.
CREATE TABLE ax_catalog_control (
  id text PRIMARY KEY CHECK (id='default'),
  enabled boolean NOT NULL DEFAULT false,
  start_at timestamptz,
  revision integer NOT NULL DEFAULT 0,
  updated_by text,
  updated_at timestamptz,
  CHECK (NOT enabled OR (start_at IS NOT NULL AND updated_by IS NOT NULL))
);
INSERT INTO ax_catalog_control(id) VALUES ('default');

-- One transactional receipt per applied batch. Positions correspond to the immutable inbound rows.
CREATE TABLE ax_catalog_results (
  batch_id uuid PRIMARY KEY REFERENCES ax_inbound_batches(id) ON DELETE CASCADE,
  processed_at timestamptz NOT NULL DEFAULT now(),
  processed_by text NOT NULL,
  automatic boolean NOT NULL,
  created_count integer NOT NULL,
  updated_count integer NOT NULL,
  review_count integer NOT NULL,
  outcomes jsonb NOT NULL CHECK (jsonb_typeof(outcomes) = 'array')
);

-- This watermark is independent of local edits and publication dates.
CREATE TABLE ax_catalog_versions (
  product_id uuid PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE,
  batch_id uuid NOT NULL REFERENCES ax_catalog_results(batch_id) ON DELETE CASCADE,
  modified_at timestamptz NOT NULL,
  fingerprint text NOT NULL,
  managed_brand text,
  managed_description text
);

-- Detect case collisions without scanning the entire catalog per batch.
CREATE INDEX products_ax_code_idx ON products (upper(btrim(sku)));
