# #1234 — GNU time outside the systemd scope, so the OOM proof is deterministic

The row's implementation lives in `base-buzz/paystage-ops` (ops main `6e497ba97`, originally
lane branch `lane/1234-cgroup-caps` `429feaf09`): `bin/build-guard.mjs` wraps every build in
`systemd-run --user --scope -p MemoryMax=… -p MemorySwapMax=0`, `bin/loop-guard-exec.mjs` pins
the loop in its own cgroup with a verified `memory.min`, `bin/lane-spawn.mjs` refuses lanes on
the 1-minute `/proc/loadavg` ceiling, and `bin/check-memory-cap.mjs` is the real-kill proof.

**The remaining defect (found in this paystage lane, attempt 1, reproduced in attempt 2).**
`check-memory-cap.mjs` is flaky on this host: attempt 1 recorded 4 failures in 8 runs,
attempt 2 reproduced 2 failures in 3 runs, each with
`build-guard exited 143 · no kill line was printed`, while the journal recorded
`Failed with result 'oom-kill'` at 128M peak. The cause is `bin/build-guard.mjs`: it puts GNU
`/usr/bin/time` *inside* the systemd scope as the scope's process:

    systemd-run --user --scope -p MemoryMax=… -- /usr/bin/time -v -o … -- node …

When the kernel OOM-kills the build, systemd stops the failed scope and sends SIGTERM to the
remaining processes. That races with `/usr/bin/time` writing its report and exiting `128+9=137`:
if SIGTERM wins, `build-guard` sees `143` and does not print the enforcement line, so the proof
fails even though the cap killed the build. A direct scope without `/usr/bin/time` returns 137
on 5/5 runs; a scope with `-p KillMode=process` returned 137 on 5/5 too, but loses control-group
cleanup of a build's children.

**The patch.** Keep GNU time *outside* the scope. The scope runs only the build command, so the
kernel OOM kill is deterministic and `systemd-run` returns 137; GNU time wraps `systemd-run` and
still reports the build's peak RSS (`Maximum resident set size` 536892 KB for a 480 MB allocator
under a 1 GB cap). Applied to a scratch copy of this exact ops tree, 5/5 runs returned 137 with
the enforcement line and peak RSS `0.2GB`; the unpatched tree failed 2 of 3 runs in the same
shape (143, no enforcement line). The cgroup2 and degraded paths are unchanged.

```sh
cd /work/.wt/ops-run   # or any ops checkout at origin/main
git apply /work/.wt/paystage-1234/patches/1234-memory-cap-oom-race/build-guard-oom-race.patch
node bin/check-memory-cap.mjs   # repeat several times; expected 0 every time
node --test bin/lib/mem-cap.test.mjs bin/lane-spawn-load.test.mjs
```

Not applied to the ops tree from this lane: the lane's writable worktree is
`/work/.wt/paystage-1234`, which owns paystage only (same constraint as `patches/1167-backlog-filed-at`).
