# docs/MOAT.md — what is public, what is private, and why

This repository is **open source on purpose**: the guards, the console and the packages are the distribution. The moat is not the code — it is **who we
target, what we measured about them, and what we plan next**. This file is the rule, and `scripts/check-moat.mjs` is the check. A `.gitignore` is a hope; a
check is a rule.

## 1 · Public by default

- Product code: `apps/`, `packages/`, `scripts/` (the checks and the methodology that ships).
- The honesty surface: `SECURITY.md`, `docs/LIMITS.md`, `docs/PROVENANCE.md`, `docs/BLOCKED.md`, `CHANGELOG.md`, `README*`.
- **Specs for surfaces that already ship** — `docs/specs/hosted-*`, `pass.md`, `mandate.md`, and the rest.
- `packages/preflight/KNOWN_DRAINERS.md` — **deliberately public.** A safety list only we can read protects only our users. Its moat is freshness and
  citations, not secrecy.
- Post-mortems and plans **after** the work has shipped.

## 2 · Never commit — store only

These live in Supabase (`loop.documents`, `public.*`) and are **rendered** if a file is needed, never the source:

| what | where it lives now |
|---|---|
| target lists (prospects, holders, alpha manifest) | `loop.documents` / `public.holder_prospects` |
| our scoring models and their weights (`harvest-models*`) | `loop.documents` |
| completed landscape scans (socrata, breadth probes) | `loop.documents` |
| pitches and call scripts | `loop.documents` |
| forward-looking plans (`docs/plan/*` before shipment) | `loop.documents` under `docs/plan/…` |
| competitive gap analysis (`fork-shortlist`, `coinbase-gap`) | `loop.documents` |
| the internal backlog, decisions, research findings | the ops repo (private) and `loop.documents` |

## 3 · Rules the check enforces

1. **No private-listed path may be staged.** The list is in `scripts/moat-paths.json`; the check reads it.
2. **No bulk file in the tree.** Anything over **256 KB** under `docs/` fails unless it is in the allowlist — bulk data is the usual way strategy leaks, and
   a 1.2 MB JSON is a dataset, not a document.
3. **The clone stays code-sized.** `git ls-files | xargs du -ch` over **30 MB** is a red.
4. **A findings file is a render.** Research writes to `loop.documents`; a markdown file in the tree is generated from it.
5. **Forward-looking plans are published after the fact**, never before.

## 4 · The honest caveat

Files already committed remain in history. Deleting them at `HEAD` stops new clones from *checking them out*; it does not remove them from `git log`. A
history rewrite changes every sha — every link, every cited commit, every fork — and is an operator decision, not a maintenance task. What this file and its
check prevent is **the next one**.
