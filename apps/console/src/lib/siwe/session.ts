/**
 * The one SIWE implementation now lives in `packages/siwe` (#1256), because VouchGuard signs pass holders in with the
 * same message, the same field checks and the same ECDSA recovery. This file is a re-export, not a copy: a change to the
 * verifier that skipped one surface would be how one of them quietly stops verifying.
 */
export * from "@paystage/siwe/session";
