# Sourced by .githooks/pre-push and scripts/pre-push-git-env.test.mjs.
#
# A pre-push hook inherits the repo-location environment of the `git push` that invoked
# it (GIT_DIR when the caller had it set, plus GIT_WORK_TREE, GIT_INDEX_FILE and
# GIT_COMMON_DIR). A child process that creates a throwaway repository and commits with
# `git -C <tmp>` then writes the commit into the pushed repository instead: on
# 2026-12-27 bin/close-shipped.test.mjs committed 00fad49b8 (a stray file.txt) to the
# pushed branch and main while ci-local ran from the hook.
#
# The hook resolves its own root and cd's there before sourcing this file, and every
# later git call discovers the repository from cwd, so unsetting the variables is safe.
# Keep this sourced (not executed): `unset` must change the hook shell that launches
# every check and test.
unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE GIT_COMMON_DIR
# The same leak, lower frequency: object writes and receive-pack quarantine pointers.
# pre-push is a client-side hook and runs with no quarantine of its own.
unset GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_QUARANTINE_PATH
