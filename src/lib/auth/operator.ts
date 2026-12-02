// Platform operator identity = an EMAIL allowlist, NOT an org role.
//
// This distinction is load-bearing: a supplier/tester who self-signs-up becomes
// the OWNER of their own personal org (see (auth)/actions.ts + auth/callback).
// So "owner/admin role" cannot mean "our staff" — every self-signup is an owner
// of something. Cross-org / platform-wide surfaces (e.g. the global beta-activity
// view) MUST gate on this allowlist, never on role, or they leak every tester's
// data to every self-signed-up supplier.
//
// Baked-in defaults so the gate works on deploy without a separate env step;
// ADMIN_EMAILS (comma-separated) extends it for any operators added later.
export const DEFAULT_OPERATOR_EMAILS = [
  "dennis@corporateaisolutions.com",
  "mcmdennis@gmail.com",
  "karen.engel@mmcbuild.com.au",
  "karthik.rao@mmcbuild.com.au",
  // Karen's other accounts — she reviews Beta Activity from these too, so they
  // need operator access or the all-orgs page bounces her to /dashboard.
  "karen.engel43@gmail.com",
  "karen.burns43@yahoo.com.au",
  // Karthik's own dogfooding accounts — both self-signed-up with the org name
  // "MMC Build", which is how one surfaced in "Engagement — Real Users" on the
  // daily founder report (found 2026-12-02, same day the seat_type-based real-
  // user filter was replaced with this allowlist in #204). Without these two
  // here, his own product usage counts as a customer's.
  "rao.kar@gmail.com",
  "a.karthik.rao@gmail.com",
];

/** The full, normalised operator allowlist (defaults + ADMIN_EMAILS env). */
export function operatorEmails(): string[] {
  return [
    ...DEFAULT_OPERATOR_EMAILS,
    ...(process.env.ADMIN_EMAILS ?? "").split(","),
  ]
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/** True if the given email is a platform operator (our staff), case-insensitive. */
export function isOperatorEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return operatorEmails().includes(email.toLowerCase());
}
