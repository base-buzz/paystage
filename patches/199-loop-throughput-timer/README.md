# #199 — hourly loop-throughput scoreboard timer (ops patch)

Row #199's report script lives in paystage at `bin/loop-throughput.mjs`. The hourly cron is a host
object (systemd timer in `base-buzz/paystage-ops`), and a paystage lane cannot write
`/work/.wt/ops-run`, so this patch carries the timer units and the host-queue install card.

## Provenance

| Fact | Value |
|---|---|
| Row source | `public.backlog_rows#199` ("a report script (cron, hourly) prints lane starts, tokens, rows proposed, rows merged, tokens per merged row and the top failure reasons by provider, from loop.events + lane-run logs; it is the scoreboard and is sent to gb each hour; numbers are reproducible from a command") |
| Target repo | `base-buzz/paystage-ops` |
| Patch base | ops `origin/main` `7fa0168462ed789d9a3326ddb4bfb1b9919a45a5` (2026-12-30) |
| Patch | `patches/199-loop-throughput-timer/loop-throughput-timer.patch` (`git format-patch` mbox, one commit) |
| Script | `bin/loop-throughput.mjs` in paystage (merged by this row) |
| Lane worktree | `/work/.wt/paystage-199`, branch `lane/199-recordseal-loop-scoreboard-hourly-throughput` |

## Apply

```sh
cd /work/.wt/ops-run
git checkout -b lane/199-loop-throughput-timer origin/main
git am /work/.wt/paystage-199/patches/199-loop-throughput-timer/loop-throughput-timer.patch
```

Then install the timer on the host (the `host-queue.md` card added by the patch repeats these):

```sh
sudo install -m 0644 /work/.wt/ops-run/systemd/paystage-loop-throughput.service /etc/systemd/system/paystage-loop-throughput.service
sudo install -m 0644 /work/.wt/ops-run/systemd/paystage-loop-throughput.timer   /etc/systemd/system/paystage-loop-throughput.timer
sudo systemctl enable --now paystage-loop-throughput.timer
systemctl list-timers paystage-loop-throughput.timer --no-pager | head -3
```

## What it adds

- `systemd/paystage-loop-throughput.service` — runs
  `/work/.wt/ops-run/bin/loop-db-env.sh /usr/bin/node /work/paystage/bin/loop-throughput.mjs --hours 1 --send`
  from `/work/paystage` as `dsh`;
- `systemd/paystage-loop-throughput.timer` — `OnCalendar=hourly`, `Persistent=true`;
- a `docs/state/host-queue.md` install/verify card for the host.

The script itself is verified in paystage (`node --test bin/loop-throughput.test.mjs` and a live
`node bin/loop-throughput.mjs --hours 1` run). The timer is not installed from a lane; until the host
runs the card, the hourly send is UNVERIFIED.
