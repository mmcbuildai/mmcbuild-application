import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// The stuck-job reaper moved from an Inngest */5 cron (43,200 executions/month — 86% of the Hobby
// cap) to a Vercel cron at /api/cron/reap-stuck-jobs. The route's whole security surface is its
// bearer check, so assert the refusals first: unset secret is a 503 (fail closed), a wrong or
// missing bearer is a 401, and neither touches the database.
const reap = vi.hoisted(() =>
  vi.fn(async () => ({
    reaped: { compliance_checks: 2 },
    total: 2,
    staleMinutes: 15,
  })),
);
vi.mock("@/lib/jobs/reap-stuck-jobs", () => ({ reapStuckJobs: reap }));

import { GET } from "@/app/api/cron/reap-stuck-jobs/route";

function request(headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/cron/reap-stuck-jobs", { headers });
}

describe("GET /api/cron/reap-stuck-jobs — the Vercel-cron reaper", () => {
  const original = process.env.CRON_SECRET;

  beforeEach(() => {
    reap.mockClear();
  });

  afterEach(() => {
    if (original === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = original;
  });

  it("refuses fail-closed when CRON_SECRET is not configured (503) and never reaps", async () => {
    delete process.env.CRON_SECRET;
    const res = await GET(request({ authorization: "Bearer anything" }));
    expect(res.status).toBe(503);
    expect(reap).not.toHaveBeenCalled();
  });

  it("refuses a missing or wrong bearer with 401 and never reaps", async () => {
    process.env.CRON_SECRET = "s3cret";
    expect((await GET(request())).status).toBe(401);
    expect((await GET(request({ authorization: "Bearer nope" }))).status).toBe(401);
    expect(reap).not.toHaveBeenCalled();
  });

  it("reaps and returns the report on the right bearer (what Vercel cron sends)", async () => {
    process.env.CRON_SECRET = "s3cret";
    const res = await GET(request({ authorization: "Bearer s3cret" }));
    expect(res.status).toBe(200);
    expect(reap).toHaveBeenCalledTimes(1);
    expect(await res.json()).toEqual({
      reaped: { compliance_checks: 2 },
      total: 2,
      staleMinutes: 15,
    });
  });
});
