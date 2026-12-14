import { describe, expect, it } from "vitest";
import { platformOf, trashNameOf } from "./platform";

describe("platformOf", () => {
  it("reads WKWebView on macOS as mac", () => {
    expect(platformOf("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)")).toBe("mac");
  });

  it("reads WebView2 on Windows as windows", () => {
    expect(
      platformOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0"),
    ).toBe("windows");
  });

  it("falls back to drawn caption buttons anywhere else", () => {
    expect(platformOf("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15")).toBe("windows");
    expect(platformOf("")).toBe("windows");
  });
});

describe("trashNameOf", () => {
  it("uses each system's own name for the bin", () => {
    expect(trashNameOf("mac")).toBe("Trash");
    expect(trashNameOf("windows")).toBe("Recycle Bin");
  });
});
