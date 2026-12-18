// Renders the installer images from the HTML pages next to this file, at the
// exact sizes each installer wants, into images/. Run it after changing a page:
//   node installer/render.mjs   (after pnpm install: the fonts come from node_modules)
// It needs Google Chrome (CHROME=/path/to/chrome to pick another). The output
// is committed, so builds and CI never render anything.
//
// NSIS only reads BMP, so they come out as 24-bit BMP.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "images");

// page, width, height, output file
const IMAGES = [
  ["nsis-header.html", 150, 57, "nsis-header.bmp"],
  ["sidebar.html", 164, 314, "nsis-sidebar.bmp"],
];

const chrome =
  process.env.CHROME ??
  {
    darwin: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    win32: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  }[process.platform] ??
  "google-chrome";

function screenshot(page, width, height) {
  const dir = mkdtempSync(join(tmpdir(), "gnom-installer-"));
  const file = join(dir, "shot.png");
  try {
    execFileSync(
      chrome,
      [
        "--headless=new",
        "--disable-gpu",
        "--hide-scrollbars",
        "--force-device-scale-factor=1",
        "--allow-file-access-from-files",
        "--virtual-time-budget=3000",
        `--user-data-dir=${join(dir, "profile")}`,
        `--window-size=${width},${height}`,
        `--screenshot=${file}`,
        pathToFileURL(join(here, page)).href,
      ],
      { stdio: "ignore" },
    );
    return readFileSync(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Decodes an 8-bit, non-interlaced RGB or RGBA PNG (what Chrome writes). */
export function decodePng(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
  let pos = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const data = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const [depth, color, , , interlace] = body.subarray(8, 13);
      channels = { 2: 3, 6: 4 }[color];
      if (depth !== 8 || !channels || interlace) {
        throw new Error(`unsupported PNG (depth ${depth}, color ${color}, interlace ${interlace})`);
      }
    } else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const px = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0;
      const b = y > 0 ? px[(y - 1) * stride + x] : 0;
      const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels] : 0;
      let v = line[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`bad PNG filter ${filter}`);
      px[y * stride + x] = v & 0xff;
    }
  }
  return { width, height, channels, px };
}

/** Writes a bottom-up 24-bit BMP, flattening any alpha onto white. */
export function encodeBmp({ width, height, channels, px }) {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const bmp = Buffer.alloc(size);
  bmp.write("BM", 0, "latin1");
  bmp.writeUInt32LE(size, 2);
  bmp.writeUInt32LE(54, 10);
  bmp.writeUInt32LE(40, 14);
  bmp.writeInt32LE(width, 18);
  bmp.writeInt32LE(height, 22);
  bmp.writeUInt16LE(1, 26);
  bmp.writeUInt16LE(24, 28);
  bmp.writeUInt32LE(row * height, 34);
  bmp.writeInt32LE(2835, 38); // 72 dpi
  bmp.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const dst = 54 + (height - 1 - y) * row;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * channels;
      const alpha = channels === 4 ? px[s + 3] / 255 : 1;
      const mix = (v) => Math.round(v * alpha + 255 * (1 - alpha));
      bmp[dst + x * 3] = mix(px[s + 2]);
      bmp[dst + x * 3 + 1] = mix(px[s + 1]);
      bmp[dst + x * 3 + 2] = mix(px[s]);
    }
  }
  return bmp;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(out, { recursive: true });
  for (const [page, width, height, name] of IMAGES) {
    const png = screenshot(page, width, height);
    const image = decodePng(png);
    if (image.width !== width || image.height !== height) {
      throw new Error(`${page} rendered at ${image.width}x${image.height}, wanted ${width}x${height}`);
    }
    writeFileSync(join(out, name), encodeBmp(image));
    console.log(`${name}  ${width}x${height}`);
  }
}
