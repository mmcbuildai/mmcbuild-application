import { describe, it, expect } from "vitest";
import { isStaleActionError, STALE_DEPLOYMENT_USER_MESSAGE } from "@/lib/errors/stale-deployment";
// Internal module, imported ONLY to construct a real fixture — production
// code must keep using the public `next/navigation` export (see the source
// file's header). Both paths resolve the same class instance, so a value
// built here is indistinguishable from the one Next's router throws.
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";

/**
 * Regression cover for the Karen / SCRUM Sentry incident (MMCBUILD-APPLICATION-7,
 * 2026-12-02/03): a Server Action call that fails with Next's
 * UnrecognizedActionError (stale client bundle from a prior deployment) must
 * be classified as a stale-deployment error, not a generic failure — see
 * (dashboard)/error.tsx, which branches recovery (hard reload vs React
 * reset()) on exactly this classifier.
 */
describe("isStaleActionError", () => {
  it("flags Next's UnrecognizedActionError (the exact Sentry error class)", () => {
    const err = new UnrecognizedActionError(
      'Server Action "00c6a2c4310c48f7e3350e1d1ecbaa671808d3ed40" was not found on the server.',
    );
    expect(isStaleActionError(err)).toBe(true);
  });

  it("does not flag an ordinary Error", () => {
    expect(isStaleActionError(new Error("Failed to create design check"))).toBe(false);
  });

  it("does not flag a non-error value", () => {
    expect(isStaleActionError(null)).toBe(false);
    expect(isStaleActionError(undefined)).toBe(false);
    expect(isStaleActionError({ message: "not an Error instance" })).toBe(false);
  });
});

describe("STALE_DEPLOYMENT_USER_MESSAGE", () => {
  it("tells the user to refresh and reassures them nothing was lost", () => {
    expect(STALE_DEPLOYMENT_USER_MESSAGE).toMatch(/refresh/i);
    expect(STALE_DEPLOYMENT_USER_MESSAGE).toMatch(/unaffected/i);
  });
});
