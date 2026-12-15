# Lane brief template — every lane, including the UI checklist

This is the template a lane brief must carry (#1199). A brief that drops the UI checklist is not a
valid brief: the operator should refuse it and regenerate it. The generated brief in
`/work/.wt/<lane>/BRIEF.md` comes from `bin/lane-spawn.mjs` (ops); the same checklist is kept here so
the requirement is reviewable in the paystage tree.

## Header

- **Row:** #<row id> — <title>
- **Repo / worktree / branch:** <repo> · <worktree> · <branch>
- **Claim lease:** <expires>

## Done when

<verbatim done-when from the row>

## Rules

- No push. Commit on the lane branch in this worktree only.
- Do not move the row in `docs/backlog.md`; the store is the state.
- Commit early; never leave an uncommitted tree.
- Propose the row with `bin/lane-propose.mjs` after the last commit with the named checks green.

## UI checklist — required on every lane that touches UI

A `.tsx`, `.css`, `.html` file or a rendered page means this checklist is **not optional** (rule 42).
Every UI lane attaches a 1624x1050 and a 390x844 screenshot to its report and names what a stranger would see at a glance.
The lane cannot be briefed without it.

- [ ] **Attaches screenshots to the report:** a **1624×1050** and a **390×844** screenshot rendered
      from this worktree into `artefacts/` (never `/tmp`).
- [ ] **Name what a stranger would see at a glance** in one sentence — not what the code does.
- [ ] **Send each screenshot to both** `google/gemini-3-flash-preview` and
      `z-ai/glm-5.3-flash-ultrafast` through the gateway (`bin/with-secret OPENGATEWAY_KEY`,
      `POST https://apis.opengateway.ai/v1/chat/completions` with a base64 `image_url`), asking for
      every visual defect: clipping, mid-word truncation, repeated empty cards, misaligned columns,
      text overflowing its container. If a named model returns 404, add
      `deepseek/deepseek-v4.1-flash-ultrafast` (or the documented fallback) and say which answered.
- [ ] **Quote both models before and after** in the report; report disagreement as the finding.
- [ ] **Get a second and third opinion** (rule 43) on anything complicated with
      `bin/with-secret OPENGATEWAY_KEY node /work/.wt/ops-run/bin/ask-model.mjs --question "…" [--context file]`.
- [ ] **Fix every defect named**, re-shoot at both sizes, and re-run the models.
- [ ] **Run the design lint:** `node scripts/check-design.mjs` (table cells ≤ 40 chars, enum columns
      hold enums, no repeated absence sentence, every card has a title and meta, body text ≥ 12px).
- [ ] **Update/verify the visual baseline:** `node scripts/check-visual.mjs` — a Pixel diff above 2%
      against the committed admin and property baselines breaks the build.
- [ ] **Cannot render it?** Say so and render against fixtures (`ADMIN_FIXTURES=1` or the local
      PostgREST fixture); "I could not see it" is a valid report; "it looks fine" without looking is not.

## Before finishing — `RESULT.txt`

Write `RESULT.txt` with all seven keys: `ROW`, `SHA`, `CHANGED`, `TESTS`, `FAILED`, `UNVERIFIED`,
`ANOMALY` (each value one line; `ANOMALY: none` is a real answer).

## Checks

- `npm ci` if `node_modules` is absent
- `npm run build`
- `npm run typecheck`
- `npm test`
- `node scripts/check-design.mjs`
- `node scripts/check-visual.mjs` (when UI changed)
