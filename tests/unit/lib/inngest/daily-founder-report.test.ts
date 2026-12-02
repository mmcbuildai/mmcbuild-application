import { describe, it, expect, vi } from "vitest";

// Regression (found live 2026-12-02, from a client report that the daily
// report always shows 0 signups/runs even when real customers are signing
// up and using the product): the report's "real user" filter used to be
// `profiles.seat_type !== "internal"`. seat_type is a PER-ORG role, and its
// column default is 'internal'; the only signup path this product has
// (`provisionUser`'s self_signup branch) creates the owner profile without
// setting seat_type at all, so every real customer's own account fell to
// that default. Confirmed against production: 3 real Oct/Nov 2026 signups
// (none of them platform staff) were all stored as seat_type: 'internal',
// and so were silently excluded from every daily report since. The fix
// replaces seat_type with an email-based check — the same allowlist
// (`isOperatorEmail`) every other cross-org surface in this app already
// gates real-vs-staff on — plus the synthetic E2E test domain.
//
// Keep the module import cheap: stub the Inngest client (createFunction runs
// at module load) and the other deps the function file imports.
vi.mock("../client", () => ({
  inngest: { createFunction: () => ({ id: "daily-founder-report" }) },
}));
vi.mock("@/lib/supabase/db", () => ({ db: () => ({}) }));
vi.mock("@/lib/email/resend", () => ({ sendEmail: vi.fn() }));
vi.mock("@/lib/reporting/daily-report-pdf", () => ({
  generateDailyReportPdf: () => Buffer.from(""),
}));

import { isRealCustomerEmail } from "@/lib/inngest/functions/daily-founder-report";

describe("isRealCustomerEmail", () => {
  it("excludes platform operators (the allowlist every other cross-org surface uses)", () => {
    expect(isRealCustomerEmail("dennis@corporateaisolutions.com")).toBe(false);
    expect(isRealCustomerEmail("karen.engel@mmcbuild.com.au")).toBe(false);
    // Case-insensitive, matching isOperatorEmail.
    expect(isRealCustomerEmail("Karthik.Rao@MMCBuild.com.au")).toBe(false);
  });

  it("excludes synthetic E2E test accounts", () => {
    expect(isRealCustomerEmail("e2e-builder@e2e-test.mmcbuild.local")).toBe(false);
  });

  it("counts a normal self-signed-up customer as real — regardless of seat_type", () => {
    // These are the exact three real Oct/Nov 2026 signups that production
    // had silently stopped reporting.
    expect(isRealCustomerEmail("ivan.a.moiseenko@gmail.com")).toBe(true);
    expect(isRealCustomerEmail("pochtasosveta@gmail.com")).toBe(true);
    expect(isRealCustomerEmail("jeremy@simplelifegroup.ca")).toBe(true);
  });

  it("treats a missing email as not real — never guesses", () => {
    expect(isRealCustomerEmail(null)).toBe(false);
    expect(isRealCustomerEmail(undefined)).toBe(false);
    expect(isRealCustomerEmail("")).toBe(false);
  });
});
