import { describe, it, expect } from "vitest";
import { isOperatorEmail } from "@/lib/auth/operator";

// Regression (found 2026-12-02, via the daily founder report's manual re-run
// after #204 replaced the seat_type-based "real user" filter with this
// allowlist): Karthik has two personal Gmail dogfooding accounts, both
// self-signed-up with the org name "MMC Build". Neither was on the allowlist,
// so his own Comply run counted as a customer's in "Engagement — Real Users".
describe("isOperatorEmail", () => {
  it("covers Karthik's staff email and both personal dogfooding accounts", () => {
    expect(isOperatorEmail("karthik.rao@mmcbuild.com.au")).toBe(true);
    expect(isOperatorEmail("rao.kar@gmail.com")).toBe(true);
    expect(isOperatorEmail("a.karthik.rao@gmail.com")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isOperatorEmail("Rao.Kar@Gmail.com")).toBe(true);
  });

  it("does not treat an arbitrary customer email as an operator", () => {
    expect(isOperatorEmail("jeremy@simplelifegroup.ca")).toBe(false);
  });

  it("treats a missing email as not an operator", () => {
    expect(isOperatorEmail(null)).toBe(false);
    expect(isOperatorEmail(undefined)).toBe(false);
  });
});
