-- Keep one durable email intent per accepted AX batch with reception warnings.
-- Delivery is dispatched to SQS after the inbox transaction commits.
CREATE TABLE ax_alert_settings (
  id text PRIMARY KEY CHECK (id = 'default'),
  recipients text[] NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 0,
  updated_by text,
  updated_at timestamptz
);
INSERT INTO ax_alert_settings (id) VALUES ('default');

CREATE TABLE ax_alert_outbox (
  batch_id uuid PRIMARY KEY REFERENCES ax_inbound_batches(id) ON DELETE CASCADE,
  queued_at timestamptz NOT NULL,
  recipients text[] NOT NULL CHECK (cardinality(recipients) > 0),
  dispatched_at timestamptz,
  first_attempt_at timestamptz,
  lease_id uuid,
  lease_until timestamptz,
  sent_at timestamptz,
  failed_at timestamptz
);
CREATE INDEX ax_alert_outbox_dispatch_idx ON ax_alert_outbox(queued_at)
  WHERE dispatched_at IS NULL AND sent_at IS NULL AND failed_at IS NULL;
