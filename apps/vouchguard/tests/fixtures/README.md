# Test fixtures

`pass-signing-test.p12.b64` is a **throwaway self-signed** PKCS#12 certificate generated for the route
tests. It is not an Apple identity, it is not a secret, and its password is the literal `fixture-pass`
in `tests/pkpass-route.test.ts`.

It is base64 rather than a `.p12` only because the repo's `.gitignore` blocks `*.p12` — a rule that
matters and should not be weakened for one test. The test decodes it into memory and passes it through
`APPLE_PASS_P12_BASE64`, which is exactly the shape the Worker receives.

Generated with the same `pkijs` recipe as `packages/pass/tests/pass.test.ts` (`makeP12`), using
`UID=pass.app.vouchguard`, `OU=ZRQ9JYR5S2`, and the password `fixture-pass`. It is rotated by regenerating
the `.b64`; nothing reads it outside the tests.

Do not replace it with a real Pass Type ID certificate.
