-- #937: name the signed mandate a VouchGuard pass records.
--
-- `vouchguard_passes` was designed as a local record (#607), and #1036/#1079 made it a
-- real signed card. What it still could not say is *which signed authority* the card
-- represents. Without that, the card's QR pointed at the row's UUID, and
-- `paystage.xyz/m/<uuid>` answered "malformed" instead of a verdict.
--
-- Hand-applied, like `pass_limits.sql`. `mandate_serial` is the `vch_…` serial the hosted
-- mint route wrote to `public.mandates`; the QR and the VERIFY field use it. A row issued
-- by the dashboard form keeps `null` and is honestly labelled as having no verification
-- page. The partial unique index is one pass per mandate, not one row per serial: the
-- same authority must not produce two different cards.

alter table public.vouchguard_passes
  add column if not exists mandate_serial text;

create unique index if not exists vouchguard_passes_mandate_serial_idx
  on public.vouchguard_passes (mandate_serial)
  where mandate_serial is not null;
