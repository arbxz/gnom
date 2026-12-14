import type { Settings } from "./settings";

/** How many steps the first-run introduction has. */
export const INTRO_STEPS = 4;

/**
 * Whether to open the first-run steps once the last scan has been looked up.
 * Someone who already has a saved scan used gnom before the steps existed, so
 * they skip them; Settings can still open them.
 */
export function shouldShowIntro(settings: Pick<Settings, "introSeen">, hasSavedScan: boolean): boolean {
  return !settings.introSeen && !hasSavedScan;
}

/** The next step, kept inside the first and last. */
export function stepTo(current: number, by: number): number {
  return Math.max(0, Math.min(INTRO_STEPS - 1, current + by));
}
