# @paystage/preflight — policy_path path traversal (CWE-22), reported and confirmed fixed

**Reported** 2026-12-10 by Tongzhao Liu against `0.2.3` and `0.6.1` (current npm at the time), with a working PoC.

**What was wrong.** `evaluate_mcp_payment` passed a caller-supplied `policy_path` to `loadPolicy()` with no containment, and the tool's
catch-all returned the parser's message verbatim — Node embeds a preview of the file's leading bytes, so a traversal path (`../../…/etc/passwd`)
read any file the Worker could reach, in-band.

**Fix** `86e3d8c`, released as **0.6.2** (tag `v2026.12.11-preflight-0.6.2-r3`, published 2026-12-11). Two independent halves:
1. the resolved path must stay inside the working directory, checked **before and after** `realpath`, so neither a missing file nor a symlink
   escapes (the first version of this check returned early on `ENOENT`; the test caught the bypass);
2. read/parse failures return fixed messages (`policy_path could not be read`, `policy_path is not a valid policy file`) with no content and no
   parser preview.

**Scope, stated plainly.** Containment and error sanitisation only. The tool still reads a policy file from inside the working directory — that is
the feature. No general "no file reads" policy was added.

**Reported range:** affects `<= 0.6.1`, fixed in `0.6.2`. Credit: Tongzhao Liu, in the 0.6.2 changelog entry.

**Confirmed by the reporter, 2026-12-10** (against the published 0.6.2 tarball, not a branch): the traversal payload now returns
`policy_path must name a file inside the working directory; the path resolves outside it` with no file content, and the reporter considers it
resolved. **Advisory closed on that confirmation**, not on our own test.
