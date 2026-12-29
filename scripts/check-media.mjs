#!/usr/bin/env node
// Finds images, videos, fonts, other binaries and inline base64 that are too heavy (arbxz-practices).
// Usage: node scripts/check-media.mjs [--fix] [path...]
//   no path   every file git tracks, plus new files it doesn't ignore
//   path...   these files or folders instead, e.g. dist, or a download of what's in blob storage
//   --fix     re-encodes what's over budget in place, same name and format, when that saves 10% or more.
//             Images need sharp in the project, MP4 needs ffmpeg on PATH. Only touches files git has a
//             copy of (committed or staged), so `git restore <file>` brings the original back.
// Whatever is still over budget is listed with what to do about it, and the exit code is 1.
// media-budget.json (optional): { "budgetsKB": { "image": 400 }, "allow": [{ "path": "public/hero.mp4", "reason": "..." }] }
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const KINDS = {
  image: { kb: 300, ext: ['png', 'jpg', 'jpeg', 'webp', 'avif', 'bmp', 'tif', 'tiff', 'heic'] },
  gif: { kb: 300, ext: ['gif'] },
  svg: { kb: 50, ext: ['svg'] },
  video: { kb: 5000, ext: ['mp4', 'm4v', 'webm', 'mov', 'avi', 'mkv'] },
  audio: { kb: 2000, ext: ['mp3', 'm4a', 'aac', 'ogg', 'opus', 'wav', 'flac', 'aiff'] },
  font: { kb: 100, ext: ['woff2', 'woff', 'ttf', 'otf'] },
  model: { kb: 3000, ext: ['glb', 'gltf', 'obj', 'fbx', 'stl', 'usdz'] },
  pdf: { kb: 2000, ext: ['pdf'] },
  binary: { kb: 2000, ext: ['wasm', 'zip', 'gz', 'tar', '7z', 'bin', 'psd', 'ai', 'sketch', 'onnx', 'sqlite', 'db'] },
  inline: { kb: 8, ext: [] }, // a base64 data: URI inside a text file
};
const TEXT = new Set(['html', 'css', 'scss', 'less', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'json', 'svg', 'astro', 'vue', 'svelte', 'md', 'mdx']);
const MAX_WIDTH = { image: 2560, video: 1920 };
const MIN_SAVING = 0.1;

const args = process.argv.slice(2);
const fix = args.includes('--fix');
const targets = args.filter((a) => a !== '--fix');
const die = (msg) => { console.error(`check-media: ${msg}`); process.exit(2); };
const unknown = targets.find((t) => t.startsWith('--'));
if (unknown) die(`unknown option ${unknown}`);

const config = fs.existsSync('media-budget.json') ? JSON.parse(fs.readFileSync('media-budget.json', 'utf8')) : {};
for (const [kind, kb] of Object.entries(config.budgetsKB ?? {})) {
  if (!Object.hasOwn(KINDS, kind) || !(kb > 0)) die(`media-budget.json: bad budget "${kind}": use a size in KB for one of ${Object.keys(KINDS).join(', ')}`);
  KINDS[kind].kb = kb;
}
const allow = config.allow ?? [];
for (const a of allow) if (!a.path || !a.reason) die('media-budget.json: every "allow" entry needs a "path" (file or folder) and a "reason"');
const allowed = (file) => allow.some((a) => { const p = a.path.replace(/\/+$/, ''); return file === p || file.startsWith(`${p}/`); });

const slash = (p) => p.split(path.sep).join('/');
const extOf = (file) => path.extname(file).slice(1).toLowerCase();
const kindOf = (file) => Object.keys(KINDS).find((k) => KINDS[k].ext.includes(extOf(file)));
const size = (bytes) => (bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const git = (...a) => {
  try {
    return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 }).split('\0').filter(Boolean);
  } catch {
    return null;
  }
};
const walk = (p) => {
  const stat = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!stat) die(`${p} not found`);
  if (stat.isFile()) return [p];
  if (!stat.isDirectory() || ['node_modules', '.git'].includes(path.basename(p))) return [];
  return fs.readdirSync(p).flatMap((name) => walk(path.join(p, name)));
};

function suggest(file, kind) {
  const ext = extOf(file);
  const out = file.slice(0, -ext.length - 1);
  switch (kind) {
    case 'image':
      if (['bmp', 'tif', 'tiff', 'heic'].includes(ext)) return `browsers don't reliably show .${ext}: export it as AVIF or WebP, and keep the original out of the site`;
      return ext === 'webp' || ext === 'avif'
        ? 'export it at no more than twice the size it is displayed at, and serve smaller widths with srcset/sizes'
        : `convert to AVIF or WebP (npx sharp-cli -i "${file}" -o "${out}.webp" -f webp -q 80) and update its references; use srcset/sizes so phones get a smaller file. If it's a logo or line art, redraw it as SVG`;
    case 'gif': return `an animated GIF is much smaller as video: ffmpeg -i "${file}" -movflags +faststart -pix_fmt yuv420p -vf "scale=trunc(iw/2)*2:trunc(ih/2)*2" "${out}.mp4", then <video autoplay muted loop playsinline> with a pause control. A still GIF should be PNG or WebP`;
    case 'svg': return `run npx svgo "${file}" and compare it by eye. If it holds a traced photo or an embedded bitmap, export it as AVIF or WebP instead`;
    case 'video':
      return ext === 'mp4' || ext === 'm4v'
        ? 'trim it, drop the audio track if it plays muted, lower the resolution to what is displayed, or host it on a streaming service (HLS). Give it a poster image and preload="none"'
        : `encode an MP4 (ffmpeg -i "${file}" -c:v libx264 -crf 24 -preset slow -pix_fmt yuv420p -movflags +faststart "${out}.mp4"; transparency is lost). Give it a poster image and preload="none"`;
    case 'audio': return `encode speech at about 64 kbps and music at 128 kbps: ffmpeg -i "${file}" -c:a aac -b:a 128k "${out}.m4a", and set preload="none"`;
    case 'font': return ext === 'woff2'
      ? 'subset it to the characters and weights the site uses (pyftsubset, or glyphhanger), or split it with unicode-range'
      : `convert to WOFF2 and subset it: pyftsubset "${file}" --unicodes="U+0000-00FF,U+0131,U+0152-0153,U+2000-206F,U+20AC" --layout-features="*" --flavor=woff2 (widen the range for other languages, and check the licence allows it)`;
    case 'model': return `compress geometry and textures: npx @gltf-transform/cli optimize "${ext === 'glb' || ext === 'gltf' ? file : `${out}.glb`}" "${out}.min.glb" --compress meshopt --texture-compress webp (the loader needs a meshopt decoder)${ext === 'glb' || ext === 'gltf' ? '' : '. Export it as GLB first'}; load it only when it scrolls into view`;
    case 'pdf': return `downsample its images: gs -sDEVICE=pdfwrite -dPDFSETTINGS=/ebook -o "${out}.min.pdf" "${file}" (check links and accessibility tags survive), and link to it rather than embedding it`;
    case 'inline': return 'move it to a file and reference that: base64 is a third larger, blocks the page it sits in and can\'t be cached on its own';
    default: return 'keep sources and archives out of the repo and the site bundle: use object storage or Git LFS, serve it with Brotli if it compresses, and fetch it only when needed';
  }
}

// Re-encoders return the path of a smaller candidate, or a string starting with "!" saying why not.
let sharp;
try {
  if (fix) sharp = createRequire(path.resolve('package.json'))('sharp');
} catch { /* reported per file */ }

async function encodeImage(file, out) {
  const ext = extOf(file);
  const encoder = { png: 'png', jpg: 'jpeg', jpeg: 'jpeg', webp: 'webp', avif: 'avif' }[ext];
  if (!encoder) return `!.${ext} can't be re-encoded in place`;
  if (!sharp) return '!sharp is not installed in this project (add it as a dev dependency)';
  const input = fs.readFileSync(file);
  // sharp would keep only the first frame of these two.
  if (ext === 'png' && input.includes('acTL')) return '!animated PNG';
  if (ext === 'avif' && input.subarray(0, 64).includes('avis')) return '!animated AVIF';
  const options = {
    png: { compressionLevel: 9, adaptiveFiltering: true }, // lossless; setting effort or quality would cut it to 256 colours
    jpeg: { quality: 80, mozjpeg: true },
    webp: input.includes('VP8L') ? { lossless: true } : { quality: 80 },
    avif: { quality: 55 },
  }[encoder];
  await sharp(input, { animated: ext === 'webp' })
    .rotate() // applies the EXIF orientation, which is dropped with the rest of the metadata
    .resize({ width: MAX_WIDTH.image, withoutEnlargement: true })
    .keepIccProfile()
    [encoder](options)
    .toFile(out);
  return out;
}

function encodeVideo(file, out) {
  if (!['mp4', 'm4v'].includes(extOf(file))) return `!.${extOf(file)} can't be re-encoded in place`;
  const input = path.resolve(file);
  let pixels;
  try {
    pixels = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=pix_fmt', '-of', 'csv=p=0', input], { encoding: 'utf8' }).trim();
  } catch (e) {
    return e.code === 'ENOENT' ? '!ffmpeg is not installed' : '!ffprobe could not read it';
  }
  if (!/^yuvj?420p\b/.test(pixels)) return `!its pixel format (${pixels}) would lose colour depth`;
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-y', '-i', input, '-map', '0:v:0', '-map', '0:a?', '-map', '0:s?', '-c', 'copy',
    '-c:v', 'libx264', '-crf', '24', '-preset', 'slow', '-pix_fmt', 'yuv420p', '-vf', `scale=trunc(min(${MAX_WIDTH.video}\\,iw)/2)*2:-2`,
    '-movflags', '+faststart', out], { stdio: ['ignore', 'ignore', 'pipe'] });
  return out;
}

const tracked = git('ls-files', '-z');
if (!tracked && !targets.length) die('not a git repository: pass the files or folders to check');
const files = [...new Set((targets.length ? targets.flatMap(walk) : [...tracked, ...(git('ls-files', '-o', '--exclude-standard', '-z') ?? [])]).map((f) => slash(path.normalize(f))))].sort();
const changed = new Set(fix ? git('ls-files', '-m', '-z') : []);
const restorable = new Set((tracked ?? []).filter((f) => !changed.has(f)));

const over = [];
let checked = 0;
let accepted = 0;
let saved = 0;
const tmp = fix ? fs.mkdtempSync(path.join(os.tmpdir(), 'check-media-')) : null;
try {
  for (const file of files) {
    const stat = fs.lstatSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    const ext = extOf(file);
    const kind = kindOf(file);
    if (kind) {
      checked++;
      const budget = KINDS[kind].kb * 1000;
      if (stat.size > budget) {
        if (allowed(file)) { accepted++; continue; }
        let bytes = stat.size;
        let why = '';
        if (fix && (kind === 'image' || kind === 'video')) {
          const out = path.join(tmp, `out.${ext}`);
          let result;
          if (!restorable.has(file)) result = '!git has no copy of this version: git add it first, then run --fix again';
          else {
            try {
              result = kind === 'image' ? await encodeImage(file, out) : encodeVideo(file, out);
            } catch (e) {
              result = `!the encoder failed: ${String(e.stderr || e.message).trim().split('\n')[0]}`;
            }
          }
          if (result.startsWith('!')) why = result.slice(1);
          else {
            const next = fs.statSync(out).size;
            if (next <= bytes * (1 - MIN_SAVING)) {
              fs.writeFileSync(file, fs.readFileSync(out));
              console.log(`check-media: optimized ${file}, ${size(bytes)} -> ${size(next)}`);
              saved += bytes - next;
              bytes = next;
              why = 'already re-encoded';
            } else why = 'already compressed, re-encoding saves under 10%';
          }
        }
        if (bytes > budget) over.push({ where: file, kind, bytes, budget, why });
      }
    }
    if (TEXT.has(ext)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/data:[\w.+-]+\/[\w.+-]+(?:;[\w=.+-]+)*;base64,([A-Za-z0-9+/]+)/g)) {
        checked++;
        const bytes = Math.floor(m[1].length * 0.75);
        const budget = KINDS.inline.kb * 1000;
        if (bytes <= budget) continue;
        if (allowed(file)) { accepted++; continue; }
        over.push({ where: `${file}:${text.slice(0, m.index).split('\n').length}`, kind: 'inline', bytes, budget, why: '' });
      }
    }
  }
} finally {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
}

if (saved) console.log(`check-media: saved ${size(saved)}. Look at the changed files before committing; git restore <file> undoes one`);
for (const o of over.sort((a, b) => b.bytes - a.bytes)) {
  console.error(`\n${o.where}  ${size(o.bytes)} (${o.kind} budget ${size(o.budget)})`);
  if (o.why) console.error(`  not optimized further: ${o.why}`);
  console.error(`  suggestion: ${suggest(o.where, o.kind)}`);
}
const tail = accepted ? `, ${accepted} accepted in media-budget.json` : '';
if (over.length) {
  console.error(`\ncheck-media: ${over.length} of ${checked} over budget${tail}.`);
  if (!fix && over.some((o) => o.kind === 'image' || o.kind === 'video')) console.error('Run it with --fix first, then follow the suggestions for what is left.');
  console.error('To keep one as it is, add its path and a reason to "allow" in media-budget.json.');
  process.exitCode = 1;
} else console.log(`check-media: ${checked} checked, ok${tail}`);
