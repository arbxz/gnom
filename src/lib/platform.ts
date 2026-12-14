/**
 * Which window chrome to draw. macOS keeps its own traffic lights over the title
 * bar (see tauri.macos.conf.json); everywhere else the frame is off and the app
 * draws Windows-style caption buttons.
 */
export type Platform = "mac" | "windows";

export function platformOf(userAgent: string): Platform {
  return /Macintosh|Mac OS X/.test(userAgent) ? "mac" : "windows";
}

export const platform: Platform = platformOf(typeof navigator === "undefined" ? "" : navigator.userAgent);

/** What the system calls the bin deleted files go to first. */
export function trashNameOf(p: Platform): string {
  return p === "mac" ? "Trash" : "Recycle Bin";
}

export const trashName = trashNameOf(platform);
