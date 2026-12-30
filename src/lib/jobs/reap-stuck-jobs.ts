import { createAdminClient } from "@/lib/supabase/admin";
import { db } from "@/lib/supabase/db";

/**
 * Reaper — the backstop for AI jobs that never finish.
 *
 * Inngest's per-function `onFailure` only fires when a run reaches a TERMINAL
 * failure after its retries. It CANNOT catch a job that is lost entirely —
 * platform-killed mid-step, dropped before ack, or hung past the invocation
 * limit. Those leave the run-table row frozen at "processing" forever, so the
 * UI poller spins with no error (Karen's 9-minute Comply spinner, 2026-06-20;
 * a Build check sat "processing" for 26h with no completion).
 *
 * This sweep flips any row that started but never completed within the stale
 * window to "error", with an honest summary the user sees. It is enum-safe
 * across the three tables (all use queued/processing/completed/error) and
 * idempotent (only touches rows that are still open AND older than the window).
 *
 * MOVED OFF INNGEST TO A VERCEL CRON (2026-12-30). It ran as an Inngest cron
 * every 5 minutes with four `step.run`s — and Inngest counts executions as
 * runs × (steps + 1): 8,640 runs × 5 = 43,200 executions/month, 86% of the
 * Hobby plan's 50,000, which paused the whole Inngest account when it was hit.
 * A backstop for jobs INNGEST lost should not also stop when Inngest does.
 *
 * Threshold must exceed the slowest legitimate run: Comply's worst case is the
 * 300s function timeout x (1 + retries) ≈ 10 min, so 15 min leaves margin.
 */
const STALE_MINUTES = 15;

const RUN_TABLES = ["compliance_checks", "design_checks", "cost_estimates"] as const;

export interface ReapStuckJobsResult {
  reaped: Record<string, number>;
  total: number;
  staleMinutes: number;
}

export async function reapStuckJobs(): Promise<ReapStuckJobsResult> {
  const cutoff = new Date(Date.now() - STALE_MINUTES * 60_000).toISOString();
  const reaped: Record<string, number> = {};

  for (const table of RUN_TABLES) {
    const admin = createAdminClient();
    const { data, error } = await admin
      .from(table)
      .update({
        status: "error",
        summary:
          "Timed out — the job did not complete (no worker result). Please re-run.",
        completed_at: new Date().toISOString(),
      } as never)
      .is("completed_at", null)
      .in("status", ["queued", "processing"])
      .lt("created_at", cutoff)
      .select("id");

    if (error) {
      console.error(`[reapStuckJobs] ${table} sweep failed: ${error.message}`);
      reaped[table] = 0;
      continue;
    }
    reaped[table] = (data ?? []).length;
  }

  // test_3d_jobs (the Build 3D preview) uses different columns than the three
  // RUN_TABLES — `finished_at` not `completed_at`, an `error` text column not
  // `summary`, and status enum done/error/queued/processing — so it gets its
  // own sweep. Build previews were leaving ghosts stuck at "processing" for
  // weeks (4 found 2026-06-27) because the client poll only times out the UI,
  // never the DB row.
  //
  // Unlike the single-function RUN_TABLES above, test-3d extraction is a
  // MULTI-STEP pipeline (CloudConvert DWG→PDF, then classify → extract →
  // decompose, each its own invocation) that can legitimately run past the
  // 15-min window in wall-clock. Reaping on `created_at` (total age) therefore
  // FALSELY killed still-progressing heavy terrace jobs (SCRUM-309). So this
  // sweep keys off the `updated_at` HEARTBEAT (bumped on every stage update by
  // the 00075 trigger) — a job is only reaped when it has made NO progress for
  // the stale window, i.e. it is genuinely dead, not merely slow.
  {
    // test_3d_jobs isn't in the generated Supabase types — address it via the
    // loose db() helper (cast to any), the same way build/actions.ts does.
    const { data, error } = await db()
      .from("test_3d_jobs")
      .update({
        status: "error",
        error:
          "Timed out — the job did not complete (no worker result). Please re-run.",
        finished_at: new Date().toISOString(),
      } as never)
      .is("finished_at", null)
      .in("status", ["queued", "processing"])
      .lt("updated_at", cutoff)
      .select("id");

    if (error) {
      console.error(`[reapStuckJobs] test_3d_jobs sweep failed: ${error.message}`);
      reaped["test_3d_jobs"] = 0;
    } else {
      reaped["test_3d_jobs"] = (data ?? []).length;
    }
  }

  const total = Object.values(reaped).reduce((a, b) => a + b, 0);
  if (total > 0) {
    console.warn(`[reapStuckJobs] reaped ${total} stuck job(s):`, reaped);
  }
  return { reaped, total, staleMinutes: STALE_MINUTES };
}
