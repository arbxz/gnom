// @ts-expect-error node types aren't installed
import { createHash } from "node:crypto";
// @ts-expect-error node types aren't installed
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (file: string): string => readFileSync(`src/sheet/${file}`, "utf8");

describe("the shared styles", () => {
  it.each(["tokens.css", "parts.css"])("%s is an unedited copy from arbxz/shadowscript-theme", (file) => {
    const css = read(file);
    const cut = css.indexOf("\n");
    const hash = createHash("sha256").update(css.slice(cut + 1)).digest("hex");
    expect(css.slice(0, cut)).toContain(`sha256:${hash}`);
  });
});
