import { describe, expect, it } from "vitest";
import { bytes, shortPath } from "./format";

describe("bytes", () => {
  it("shows zero and plain bytes without decimals", () => {
    expect(bytes(0)).toBe("0 B");
    expect(bytes(512)).toBe("512 B");
  });

  it("uses binary units with one decimal below 100", () => {
    expect(bytes(1536)).toBe("1.5 KB");
    expect(bytes(1.4 * 1024 ** 3)).toBe("1.4 GB");
  });

  it("rounds values of 100 or more", () => {
    expect(bytes(250 * 1024 ** 2)).toBe("250 MB");
  });

  it("stops at TB", () => {
    expect(bytes(2048 * 1024 ** 4)).toBe("2048 TB");
  });
});

describe("shortPath", () => {
  it("keeps short paths whole", () => {
    expect(shortPath("/Users/dev/app")).toBe("/Users/dev/app");
  });

  it("keeps the root and the last segments of long paths", () => {
    expect(shortPath("C:\\Users\\dev\\code\\client\\app")).toBe("C:\\…\\code\\client\\app");
  });
});
