# #1167 — `backlog_rows.filed_at`, backfilled, and written by `backlog-sync import`

The paystage Queue tab lives here, but `backlog_rows` and `backlog-sync.mjs` live in
`base-buzz/paystage-ops`. This lane's worktree owns paystage only, so the ops change is carried as a
patch and the live database migration was applied directly and verified. Nothing here is pushed.

## Applied to the live database (2026-12-14)

```sql
alter table public.backlog_rows add column if not exists filed_at timestamptz default now();
-- update the 1,038 rows present from the values computed below
alter table public.backlog_rows alter column filed_at set default now();
alter table public.backlog_rows alter column filed_at set not null;
```

Verified after the migration: `filed_at` exists with default `now()`, nullable `NO`; all **1,038**
rows carry a value; **307** distinct values; range `2026-11-28 20:25:41+00` to
`2026-12-14 21:48:40+00`. A conflict upsert that omits `filed_at` returned the existing value
unchanged (`#1280` → `2026-12-14 21:48:40+00`), so a re-import preserves filing time.

## Backfill method

`filed_at` is the earliest time an import carried that row, reconstructed from the first-parent
history of the ops repository's `docs/backlog.md` at `origin/main` **e41b3242** (721 commits from
`2026-11-28` to `2026-12-14`).

For each row id currently in `backlog_rows`:

1. Walk `git log e41b3242 --first-parent --reverse --format=%H\t%cI -- docs/backlog.md`.
2. In each commit's `docs/backlog.md`, find row blocks matching `^<id>\. `.
3. Record the first commit that carries the id; use its **commit time** (`%cI`, UTC), not author
   date, because rebased branch commits carry non-monotonic author times.
4. An id that vanished and returned as a different row takes the start of its current run:
   - `#2`: old `Writability is per-session…` → `an open row` at `f668d4e3` (`2026-12-12T09:23:42Z`)
   - `#783`: old differential block → `Build the live price index…` at `6d53a225` (`2026-12-05T02:11:28Z`)
   - `#927`: old `LOOP FIX…` → `Give the per-idea page design…` at `08d50266` (`2026-12-06T19:00:50Z`)
   - `#104` and `#527` disappeared only for same-row repair rewrites, so they keep their first
     appearance (`9fb336d8` / `ab33e565`, `2026-11-28`).
5. All 1,038 live ids had a mapping (the 9 historical ids no longer in the table were ignored).

Samples: `#1 2026-11-28T21:25:24Z`, `#1167 2026-12-13T19:13:12Z`, `#1280 2026-12-14T21:48:40Z`.

## What to apply in ops

```sh
cd /work/ops   # or the ops worktree at main
git apply docs/patches/1167-backlog-filed-at/backlog-sync.patch
git apply docs/patches/1167-backlog-filed-at/migrations.patch
node bin/backlog-sync.mjs check        # under bin/with-secret supabase
```

`backlog-sync.mjs` is patched so `import` reads the existing `id,filed_at` pairs in pages (PostgREST
returns at most 1,000 rows per response) before the upsert: existing rows keep their backfilled
`filed_at`, and rows new to the table are written with the import's timestamp. Without the patch the
live `default now()` still gives new rows a filing time and the upsert already preserves existing
values, but the script now writes the column explicitly as the row requires.
