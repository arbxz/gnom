import type { AssistantDone, AssistantEvent, Assistants } from "./types";

/** Every tool in src-tauri/src/mcp.rs: while it runs, and once done. */
const WORK: Record<string, { now: string; did: string }> = {
  scan: { now: "Scanning", did: "Scanned for dev junk" },
  scan_folders: { now: "Scanning chosen folders", did: "Scanned chosen folders" },
  list_junk: { now: "Reading the last scan", did: "Read the last scan" },
  containers: { now: "Checking containers", did: "Checked containers" },
};

export const NOBODY: Assistants = { connected: [], recent: [] };

export function doing(e: AssistantEvent): string {
  const text = WORK[e.tool]?.now ?? "Working";
  return e.detail ? `${text}, ${e.detail}` : text;
}

export function didWhat(e: AssistantEvent): string {
  return WORK[e.tool]?.did ?? e.tool;
}

const names = (a: Assistants) => [...new Set(a.connected.map((c) => c.client))];

/** The title bar's words: who is connected, and what they are doing now. */
export function headline(a: Assistants): { who: string; work: string | null } {
  const n = names(a);
  const work = a.connected.flatMap((c) => c.current);
  return {
    who: n.length === 0 ? "No assistant" : n.length === 1 ? n[0] : `${n.length} assistants`,
    work: work.length ? doing(work[0]) : null,
  };
}

/**
 * What is worth a card since the last look: a client that joined, and a finished scan of the
 * user's own folders, since that one changed the saved results. `before` is null on the first
 * look, when finished scans are history rather than news.
 */
export function news(before: Assistants | null, now: Assistants): { joined: string[]; scans: AssistantDone[] } {
  const known = new Set(names(before ?? NOBODY));
  const seen = new Set(before?.recent.map((e) => e.id));
  return {
    joined: names(now).filter((n) => !known.has(n)),
    scans: before ? now.recent.filter((e) => e.tool === "scan" && e.ok && !seen.has(e.id)).reverse() : [],
  };
}

/** The command that connects Claude Code to this copy of gnom. */
export function connectCommand(program: string): string {
  return `claude mcp add --scope user gnom -- "${program}" mcp`;
}
