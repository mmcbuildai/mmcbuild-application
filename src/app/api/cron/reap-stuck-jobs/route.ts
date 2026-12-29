import { NextResponse } from "next/server";
import { reapStuckJobs } from "@/lib/jobs/reap-stuck-jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Vercel cron (every 5 min): the stuck-job reaper.
 *
 * Moved here FROM Inngest on 2026-12-30 — see src/lib/jobs/reap-stuck-jobs.ts. It was 43,200 of
 * the 50,000 monthly Inngest executions (86%), and a backstop for jobs Inngest lost must not stop
 * when Inngest does.
 *
 * Auth: Vercel sends `Authorization: Bearer $CRON_SECRET` when CRON_SECRET is set on the project.
 * Fail closed — an unset secret refuses (503), a wrong one is 401.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "Cron not configured" }, { status: 503 });
  }
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await reapStuckJobs();
  return NextResponse.json(result);
}
