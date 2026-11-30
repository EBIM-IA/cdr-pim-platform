-- Keep the contract diagnostics with the batch, including the exact number
-- of affected records even when the positions stored per warning are capped.
ALTER TABLE ax_inbound_batches
  ADD COLUMN contract_warnings jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN warning_record_count integer NOT NULL DEFAULT 0;
