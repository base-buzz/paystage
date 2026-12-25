-- #1026: signed lifecycle statements beside the receipt.
--
-- A receipt is signed before settlement, so the settled amount and tx hash cannot live inside its
-- payload without breaking the signature (see packages/receipt-verify/src/lifecycle.ts). They are
-- stored as a JSON array of signed statements, written by the settlement capture after the payment.
--
-- Additive and nullable: every existing bundle keeps serving its receipt unchanged, and
-- `/runs/:id?format=receipt` falls back to the bare receipt when this column is null.
ALTER TABLE evidence_bundles ADD COLUMN IF NOT EXISTS lifecycle text;
