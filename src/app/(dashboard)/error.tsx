"use client";

// Route-level error boundary for every authenticated page (Comply, Build,
// Quote, Direct, Train, Billing, Settings, Admin). Before this file existed,
// NOTHING under (dashboard) caught a client-side render/action error —
// global-error.tsx only catches a crash of the root layout itself, so any
// uncaught error here fell through to Next's unstyled default error page.
//
// The one case this specifically distinguishes: a Server Action rejected with
// Next's UnrecognizedActionError, which means the browser is still running a
// bundle from a deployment that is no longer live (see stale-deployment.ts
// for the full incident). React's own `reset()` cannot fix that — it
// re-renders this boundary with the SAME stale bundle, so the identical
// action dispatch fails again immediately. The only real recovery is a hard
// reload, which fetches the current deployment's JS and its current action
// IDs.
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";
import { Button } from "@/components/ui/button";
import { isStaleActionError, STALE_DEPLOYMENT_USER_MESSAGE } from "@/lib/errors/stale-deployment";

export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const staleDeployment = isStaleActionError(error);

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="max-w-md text-center">
        <h1 className="mb-2 text-xl font-semibold text-slate-900">
          {staleDeployment ? "A new version is available" : "Something went wrong"}
        </h1>
        <p className="mb-6 text-base leading-relaxed text-slate-600">
          {staleDeployment
            ? STALE_DEPLOYMENT_USER_MESSAGE
            : "This page hit an error. The error has been logged. You can try again, and if it keeps happening, please let the team know."}
        </p>
        <Button
          type="button"
          size="lg"
          className="min-h-11 w-full sm:w-auto"
          onClick={() => (staleDeployment ? window.location.reload() : reset())}
        >
          {staleDeployment ? "Refresh page" : "Try again"}
        </Button>
      </div>
    </div>
  );
}
