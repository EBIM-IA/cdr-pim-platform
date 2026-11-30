-- AX can supply an article without a supplier code in the provider format.
ALTER TABLE ax_inbound_records ALTER COLUMN supplier_code DROP NOT NULL;
