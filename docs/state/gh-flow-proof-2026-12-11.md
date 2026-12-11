# GitHub flow proof — 2026-12-11

Recorded by the migrated PayStage host (`dsh`, Z440) after cutover, as an
end-to-end check that the host's own GitHub identity can complete the full
change flow: branch → push → pull request → CI → merge → CI on `main`.

- **Host:** `dsh` (HP Z440, Ubuntu 26.04.1 LTS), authed as `base-buzz` via
  `/home/dsh/.config/gh`.
- **Push proof:** branch `ci-probe-20261211-084515` at `origin/main`; CI run
  48747691117 succeeded in 2m32s; branch deleted afterwards.
- **This document** is the pull-request half of the proof. It is docs-only on
  purpose: `console-ci` and `deploy-vouchguard` are path-gated to
  `apps/console/**` and `apps/vouchguard/**`, and `deploy-console` is `main`-only
  with its own path gate, so a `docs/` change exercises CI and nothing else.

No code, configuration or behaviour is changed by this file.
