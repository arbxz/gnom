import { describe, expect, it } from "vitest";
import { connectCommand, didWhat, doing, headline, news, NOBODY } from "./assistants";
import type { AssistantDone, AssistantEvent, Assistants } from "./types";

const event = (id: string, tool: string, over: Partial<AssistantEvent> = {}): AssistantEvent => ({ id, tool, startedAt: 1, endedAt: null, ok: null, detail: null, ...over });
const done = (id: string, tool: string, ok = true): AssistantDone => ({ ...event(id, tool, { endedAt: 2, ok }), client: "Claude Code" });
const state = (clients: string[], recent: AssistantDone[] = [], current: AssistantEvent[] = []): Assistants => ({
  connected: clients.map((client, i) => ({ id: String(i), client, connectedAt: 1, current: i === 0 ? current : [] })),
  recent,
});

describe("headline", () => {
  it("names one assistant and counts several", () => {
    expect(headline(NOBODY)).toEqual({ who: "No assistant", work: null });
    expect(headline(state(["Claude Code", "Claude Code"])).who).toBe("Claude Code");
    expect(headline(state(["Claude Code", "Cursor"])).who).toBe("2 assistants");
  });

  it("says what is being done", () => {
    expect(headline(state(["Cursor"], [], [event("a", "scan", { detail: "1,200 files" })])).work).toBe("Scanning, 1,200 files");
  });

  it("copes with a tool it doesn't know", () => {
    expect(doing(event("a", "later"))).toBe("Working");
    expect(didWhat(event("a", "later"))).toBe("later");
  });
});

describe("news", () => {
  it("reports who was already connected on the first look, but not old scans", () => {
    expect(news(null, state(["Cursor"], [done("a", "scan")]))).toEqual({ joined: ["Cursor"], scans: [] });
  });

  it("reports each client once, and again after it leaves", () => {
    const on = state(["Cursor"]);
    expect(news(on, on).joined).toEqual([]);
    expect(news(on, state(["Cursor", "Claude Code"])).joined).toEqual(["Claude Code"]);
    expect(news(NOBODY, on).joined).toEqual(["Cursor"]);
  });

  it("reports only finished scans that changed the saved results, oldest first", () => {
    const now = state([], [done("e", "scan"), done("d", "list_junk"), done("c", "scan_folders"), done("b", "scan", false), done("a", "scan"), done("z", "scan")]);
    expect(news(state([], [done("z", "scan")]), now).scans.map((e) => e.id)).toEqual(["a", "e"]);
  });
});

it("quotes the program's path, which can hold spaces", () => {
  expect(connectCommand("C:\\Users\\A B\\gnom.exe")).toBe('claude mcp add --scope user gnom -- "C:\\Users\\A B\\gnom.exe" mcp');
});
