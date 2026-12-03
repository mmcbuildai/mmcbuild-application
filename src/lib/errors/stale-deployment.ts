import { unstable_isUnrecognizedActionError } from "next/navigation";

/**
 * A Server Action call fails with Next.js's `UnrecognizedActionError` when the
 * browser is still running a bundle from a PREVIOUS deployment: every
 * production build mints new encrypted action IDs, so a tab left open across a
 * deploy keeps a stale ID that the current server no longer recognises. This
 * is deployment skew, not a bug in the action itself — the same click on a
 * freshly-loaded page succeeds.
 *
 * WHY THIS EXISTS (Karen, SCRUM Sentry alert MMCBUILD-APPLICATION-7, 2026-12-02/03)
 * `RunOptimisationButton` (and every other button that calls a Server Action
 * directly inside `startTransition` with no local try/catch) let this error
 * escape uncaught. With no `error.tsx` anywhere under `(dashboard)`, that left
 * Next's own unstyled default error page as the only thing between a deploy
 * and a customer's screen. Worse: her retry ("tried a different plan, got the
 * same message") could never have worked — the stale JS chunk is still the
 * one running, so every action it dispatches resolves to the same dead ID
 * until a HARD reload fetches the current bundle. The fix is in
 * `(dashboard)/error.tsx`: detect this specific error and make recovery a
 * real reload, not React's `reset()` (which re-renders the boundary but
 * leaves the stale bundle in place — an identical failure, immediately).
 */
export function isStaleActionError(error: unknown): boolean {
  return unstable_isUnrecognizedActionError(error);
}

/** User-facing copy — honest about the cause, not a generic "went wrong". */
export const STALE_DEPLOYMENT_USER_MESSAGE =
  "A new version of MMC Build has been released since this page loaded. " +
  "Please refresh the page and try again — your work up to this point is " +
  "unaffected.";
