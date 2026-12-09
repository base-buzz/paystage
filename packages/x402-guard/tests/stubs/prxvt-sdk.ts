/**
 * Test stand-in for `@prxvt/sdk@1.0.2`.
 *
 * The real package is **not installed** in this repo (rule 12: a dependency is a decision, and this
 * proof does not need their dependency tree). It exposes one public method that matters here, per
 * `dist/PrivacySDK.d.ts`:
 *
 *   makePayment(note: string, recipient: string, amount: string): Promise<…>
 *
 * This stub has the same signature and records every call, so a test can assert that the guard's
 * decision was `do_not_pay` **before** this function ran. The vitest alias in `vitest.config.ts`
 * maps the specifier `@prxvt/sdk` to this file, which lets the composition module below import the
 * real specifier without pretending a package is installed.
 *
 * `stub: true` on the returned receipt is deliberate: nothing here proves px402's signing or ZK
 * path, only ordering.
 */
import { vi } from "vitest";

export interface Px402Receipt {
  ok: true;
  stub: true;
  note: string;
  recipient: string;
  amount: string;
}

export const makePayment = vi.fn(
  async (note: string, recipient: string, amount: string): Promise<Px402Receipt> => ({
    ok: true,
    stub: true,
    note,
    recipient,
    amount,
  }),
);
