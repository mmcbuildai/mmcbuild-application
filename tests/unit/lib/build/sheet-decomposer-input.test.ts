import { describe, it, expect, vi } from "vitest";

// full-house-extractor.ts is `import "server-only"`, which throws outside an
// RSC context — stub it so the pure helper below can be imported in Node.
vi.mock("server-only", () => ({}));

import { selectDecomposerInputBase64 } from "@/lib/build/spatial/full-house-extractor";
import type { FloorPagePlan } from "@/lib/build/spatial/floor-page-select";

/**
 * Regression cover for the Karen "We can't process this design" incident
 * (2026-12-02/03, Sentry MMCBUILD-APPLICATION-7's sibling report). The
 * sheet-decomposer fallback always rasterises PAGE 1 of whatever PDF bytes it
 * is given (rasterizePdfToPng hardcodes `pages: "1"`). Handing it the
 * original multi-page document meant it analysed page 1 (the site plan on
 * Karen's upload) instead of the floor-plan page the standard extractor had
 * actually failed on (page 2) — so the fallback rejected a site plan as not
 * being a floor plan, which is correct for page 1 and useless for the task.
 *
 * selectDecomposerInputBase64 is the fix: hand the decomposer the SAME
 * isolated single-page slice the standard extractor already failed on
 * (page 1 of that slice IS the floor plan), falling back to the full
 * document only when no specific floor page was ever identified.
 */
describe("selectDecomposerInputBase64", () => {
  const floorPages: FloorPagePlan[] = [
    { pageNumber: 2, storey: 0 },
    { pageNumber: 3, storey: 1 },
  ];
  const floorPageBase64s = ["GROUND_FLOOR_PAGE_2_SLICE", "UPPER_FLOOR_PAGE_3_SLICE"];
  const fullDocument = "FULL_22_PAGE_DOCUMENT";

  it("picks the isolated slice for the storey that failed, not the full document", () => {
    expect(
      selectDecomposerInputBase64(floorPages, floorPageBase64s, 0, fullDocument),
    ).toBe("GROUND_FLOOR_PAGE_2_SLICE");
  });

  it("picks the correct slice for an upper storey, not always the ground floor", () => {
    expect(
      selectDecomposerInputBase64(floorPages, floorPageBase64s, 1, fullDocument),
    ).toBe("UPPER_FLOOR_PAGE_3_SLICE");
  });

  it("falls back to the full document when no floor page matches the failed storey", () => {
    // e.g. the classifier found zero floor-plan pages at all, so floorPages is
    // empty and there is nothing better to hand the decomposer.
    expect(selectDecomposerInputBase64([], [], 0, fullDocument)).toBe(fullDocument);
  });

  it("falls back to the full document when the matching slice is null", () => {
    // singlePagePdfBase64 returns null on an out-of-range page — degrade to
    // the full document rather than crash on a missing slice.
    expect(
      selectDecomposerInputBase64(floorPages, [null, "UPPER_FLOOR_PAGE_3_SLICE"], 0, fullDocument),
    ).toBe(fullDocument);
  });

  it("falls back to the full document when failedStorey is undefined (no floor plan result at all)", () => {
    expect(
      selectDecomposerInputBase64(floorPages, floorPageBase64s, undefined, fullDocument),
    ).toBe(fullDocument);
  });
});
