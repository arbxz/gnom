import { describe, expect, it } from "vitest";
import { INTRO_STEPS, shouldShowIntro, stepTo } from "./intro";
import { DEFAULT_SETTINGS } from "./settings";

describe("shouldShowIntro", () => {
  it("shows on a first run", () => {
    expect(shouldShowIntro(DEFAULT_SETTINGS, false)).toBe(true);
  });

  it("stays closed once seen", () => {
    expect(shouldShowIntro({ introSeen: true }, false)).toBe(false);
  });

  it("skips people who already have a saved scan", () => {
    expect(shouldShowIntro({ introSeen: false }, true)).toBe(false);
  });
});

describe("stepTo", () => {
  it("moves between the first and last step and no further", () => {
    expect(stepTo(0, 1)).toBe(1);
    expect(stepTo(0, -1)).toBe(0);
    expect(stepTo(INTRO_STEPS - 1, 1)).toBe(INTRO_STEPS - 1);
  });
});
