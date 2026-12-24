-- admin_documents — the admin Documents page's read into `loop.documents` (#1639).
--
-- Applied BY HAND, like every file in this directory: the app never executes DDL, and `supabase/` stays
-- untracked (`scripts/check-migrations-private.mjs`). Paste this into the private migration stream.
--
-- **Why a view instead of exposing `loop`.** The `loop` schema is deliberately unexposed through
-- PostgREST, so the console cannot select `loop.documents` with the service key. This view is the narrow
-- door: it names the columns the Documents page renders and the revision count it prints. The revokes
-- keep anon and authenticated out even if the project grants default privileges on new public objects.
--
-- `bytes` is the stored UTF-8 octet length, not a character count (loop-api's older `length(body)` was
-- characters). A missing `updated_at` stays null rather than becoming now().

create or replace view public.admin_documents as
select d.slug,
       d.title,
       d.body,
       d.updated_at,
       (select count(*) from loop.document_revisions r where r.document_id = d.id)::int as revisions,
       octet_length(d.body)::int as bytes
  from loop.documents d;

comment on view public.admin_documents is
  'Read-only mirror of loop.documents for the admin Documents page (#1639). Service role only; loop.* stays off REST.';

revoke all on public.admin_documents from anon, authenticated;
grant select on public.admin_documents to service_role;
