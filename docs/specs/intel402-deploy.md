# Deploying intel402.xyz — the blocker, named

2026-12-01. `apps/intel402` had **no deploy workflow** until today: the site was published by hand, so every commit to it sat in the repository while the live
site kept old words. It still says *"Not yet live — specified, not deployed"* while the three routes have answered 402 since `ee34c83`.

## What I tried

A `deploy-intel402.yml` workflow running `wrangler pages deploy apps/intel402 --project-name=intel402`, mirroring `deploy-vouchguard.yml`. It failed on its
first run, and the error is specific:

```
🎢 Unable to get membership roles. Make sure you have permissions to read the account.
##[error]Process completed with exit code 1.
```

**The repository's `CLOUDFLARE_API_TOKEN` is scoped to Workers, not Pages.** `deploy-console` and `deploy-vouchguard` succeed because they deploy Workers;
`wrangler pages deploy` needs Pages:Edit *and* account read, and the token has neither. So the workflow was reverted — a workflow that always fails is worse
than no workflow, because it trains people to ignore a red.

## What would unblock it

1. **Add Pages:Edit (and Account:Read) to the existing token**, or create a second token `CLOUDFLARE_PAGES_TOKEN` and use it in this workflow only. That is
   an account-scoped credential change — the operator's.
2. **or** serve the site from the console Worker as a host-scoped rewrite, as `402board.com` is. That needs `intel402.xyz` released from the Pages project
   first, which is the trap that took `402board.com` to NXDOMAIN for a day.

Until one of those happens the site is deployed by hand, and the honest thing is for this file to say so rather than for a green tick to imply otherwise.
