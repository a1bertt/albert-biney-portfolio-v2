// Local CMS for the Work page. Run with `npm run dev:studio`.
//
// Work is a flat list of images and videos kept in src/content/work.json, in
// the order they appear on the site. The studio adds, removes and reorders
// items in that file. Uploaded files are turned into web proxies, uploaded to
// the R2 media bucket with wrangler, and referenced by their
// https://media.albertbiney.com URL. Nothing is committed or deployed:
// review the change in git and push as usual.

import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const STUDIO_DIR = path.join(ROOT, "scripts", "studio");
const WORK_FILE = path.join(ROOT, "src", "content", "work.json");
const CACHE_DIR = path.join(ROOT, ".studio");
const WRANGLER = path.join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "wrangler.cmd" : "wrangler");

const PORT = Number(process.env.STUDIO_PORT ?? 4330);
const BUCKET = process.env.R2_BUCKET ?? "albert-biney-media";
const MEDIA_ORIGIN = "https://media.albertbiney.com";
// STUDIO_DRY_RUN=1 skips the R2 upload and keeps files in .studio/ only (for trying the studio out).
const DRY_RUN = process.env.STUDIO_DRY_RUN === "1";

const LONGEST_IMAGE_EDGE = 1600;
const IMAGE_QUALITY = 82;
const VIDEO_EDGE = 1280;
const IMAGE_EXTENSIONS = new Set([".avif", ".jpeg", ".jpg", ".png", ".webp", ".tif", ".tiff", ".heic"]);
const VIDEO_EXTENSIONS = new Set([".m4v", ".mov", ".mp4", ".webm"]);
const MEDIA_URL = /^https:\/\/media\.albertbiney\.com\/(work|stills|moving-images)\//;

// ---------- work.json ----------

async function readItems() {
  return JSON.parse(await fs.readFile(WORK_FILE, "utf8"));
}

function cleanItem(item, index) {
  const where = `Item ${index + 1}`;
  if (!item || typeof item !== "object") throw new Error(`${where} is not an object`);
  const id = String(item.id ?? "").trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) throw new Error(`${where} has an invalid id`);
  const alt = String(item.alt ?? "").trim();
  const check = (value, label) => {
    if (!MEDIA_URL.test(String(value ?? ""))) throw new Error(`${where} (${id}) has an invalid ${label} URL`);
    return value;
  };

  if (item.type === "image") return { id, type: "image", src: check(item.src, "image"), alt };
  if (item.type === "video") {
    const clean = { id, type: "video", src: check(item.src, "video") };
    if (item.preview && item.preview !== item.src) clean.preview = check(item.preview, "preview");
    clean.poster = check(item.poster, "poster");
    clean.alt = alt;
    return clean;
  }
  throw new Error(`${where} (${id}) must be an image or a video`);
}

async function writeItems(input) {
  if (!Array.isArray(input)) throw new Error("Expected a list of items");
  const items = input.map(cleanItem);
  const ids = new Set();
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`Duplicate id ${item.id}`);
    ids.add(item.id);
  }
  // Write to a temp file and rename, so a crash never leaves a half-written file.
  const tmp = `${WORK_FILE}.tmp`;
  await fs.writeFile(tmp, `${JSON.stringify(items, null, 2)}\n`);
  await fs.rename(tmp, WORK_FILE);
  return items;
}

// ---------- media processing ----------

async function wrangler(args) {
  if (DRY_RUN) return "";
  try {
    const { stdout } = await execFileAsync(WRANGLER, args, { cwd: ROOT, maxBuffer: 10 * 1024 * 1024, shell: process.platform === "win32" });
    return stdout;
  } catch (error) {
    const output = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
    if (/not logged in|login|authenticat|CLOUDFLARE_API_TOKEN/i.test(output)) {
      throw new Error("Wrangler is not signed in to Cloudflare. Run `npx wrangler login` in the repo, then try again.");
    }
    throw new Error(output.split("\n").slice(-6).join("\n") || error.message);
  }
}

async function putObject(localPath, key, contentType) {
  await wrangler(["r2", "object", "put", `${BUCKET}/${key}`, "--file", localPath, "--content-type", contentType, "--remote"]);
  return `${MEDIA_ORIGIN}/${key}`;
}

function toSlug(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Every new file goes straight into work/ on R2 (no subfolders), named after
// the original file plus a short random suffix so names never collide.
function newName(originalName) {
  return `${toSlug(path.parse(originalName).name).slice(0, 40) || "item"}-${randomBytes(3).toString("hex")}`;
}

function cachePath(key) {
  return path.join(CACHE_DIR, "media", key);
}

async function processImage(source, originalName) {
  const id = newName(originalName);
  const key = `work/${id}.jpg`;
  const output = cachePath(key);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await sharp(source)
    .rotate()
    .resize({ width: LONGEST_IMAGE_EDGE, height: LONGEST_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: IMAGE_QUALITY, mozjpeg: true })
    .toFile(output);
  return { id, url: await putObject(output, key, "image/jpeg") };
}

async function processVideo(source, originalName) {
  if (!ffmpegPath) throw new Error("ffmpeg-static is missing. Run `npm install` first.");
  const id = newName(originalName);
  const videoKey = `work/${id}.mp4`;
  const posterKey = `work/${id}-poster.jpg`;
  const videoOut = cachePath(videoKey);
  const posterOut = cachePath(posterKey);
  await fs.mkdir(path.dirname(videoOut), { recursive: true });

  await execFileAsync(ffmpegPath, [
    "-y", "-i", source,
    "-vf", `scale=${VIDEO_EDGE}:${VIDEO_EDGE}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-c:a", "aac", "-b:a", "128k",
    videoOut,
  ], { maxBuffer: 20 * 1024 * 1024 });

  const frame = path.join(CACHE_DIR, "tmp", `${id}-frame.png`);
  await execFileAsync(ffmpegPath, ["-y", "-ss", "0.5", "-i", videoOut, "-frames:v", "1", frame]).catch(() =>
    execFileAsync(ffmpegPath, ["-y", "-i", videoOut, "-frames:v", "1", frame])
  );
  await sharp(frame).jpeg({ quality: IMAGE_QUALITY, mozjpeg: true }).toFile(posterOut);
  await fs.rm(frame, { force: true });

  return {
    id,
    url: await putObject(videoOut, videoKey, "video/mp4"),
    poster: await putObject(posterOut, posterKey, "image/jpeg"),
  };
}

async function handleUpload(req, params) {
  const originalName = params.get("name") ?? "upload";
  const extension = path.extname(originalName).toLowerCase();
  const isVideo = VIDEO_EXTENSIONS.has(extension);
  if (!isVideo && !IMAGE_EXTENSIONS.has(extension)) throw new Error(`${originalName}: not an image or video this studio can use`);
  if (params.get("kind") === "preview" && !isVideo) throw new Error("A preview clip has to be a video");

  const tmp = path.join(CACHE_DIR, "tmp", `${randomBytes(6).toString("hex")}${extension}`);
  await fs.mkdir(path.dirname(tmp), { recursive: true });
  await pipeline(req, createWriteStream(tmp));
  try {
    if (isVideo) return { type: "video", ...(await processVideo(tmp, originalName)) };
    return { type: "image", ...(await processImage(tmp, originalName)) };
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

// ---------- http ----------

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "content-type": type, "cache-control": "no-store" });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
}

async function readJson(req) {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

async function servePreview(res, key) {
  // Show freshly uploaded files from the local cache; fall back to the live CDN.
  const local = cachePath(key);
  if (!local.startsWith(path.join(CACHE_DIR, "media") + path.sep)) return send(res, 400, { error: "Bad key" });
  try {
    await fs.access(local);
    res.writeHead(200, { "content-type": local.endsWith(".mp4") ? "video/mp4" : "image/jpeg" });
    createReadStream(local).pipe(res);
  } catch {
    res.writeHead(302, { location: `${MEDIA_ORIGIN}/${key}` });
    res.end();
  }
}

async function wranglerStatus() {
  if (DRY_RUN) return { ok: true, message: "Dry run: uploads stay in .studio/ and are not sent to R2." };
  try {
    const out = await wrangler(["whoami"]);
    if (/not authenticated|not logged in/i.test(out)) throw new Error("not logged in");
    return { ok: true, message: `Uploads go to R2 bucket ${BUCKET}.` };
  } catch {
    return { ok: false, message: "Wrangler is not signed in to Cloudflare, so uploads will fail. Run `npx wrangler login` in the repo, then reload." };
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === "GET" && url.pathname === "/") {
      return send(res, 200, await fs.readFile(path.join(STUDIO_DIR, "index.html"), "utf8"), "text/html; charset=utf-8");
    }
    if (req.method === "GET" && url.pathname.startsWith("/preview/")) {
      return servePreview(res, decodeURIComponent(url.pathname.slice("/preview/".length)));
    }
    if (req.method === "GET" && url.pathname === "/api/status") return send(res, 200, await wranglerStatus());
    if (req.method === "GET" && url.pathname === "/api/items") {
      return send(res, 200, { mediaOrigin: MEDIA_ORIGIN, items: await readItems() });
    }
    if (req.method === "PUT" && url.pathname === "/api/items") {
      return send(res, 200, { items: await writeItems((await readJson(req)).items) });
    }
    if (req.method === "POST" && url.pathname === "/api/upload") return send(res, 200, await handleUpload(req, url.searchParams));
    send(res, 404, { error: "Not found" });
  } catch (error) {
    console.error(error);
    send(res, 400, { error: error.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n  Work studio running at http://localhost:${PORT}\n`);
  console.log(`  Items: ${path.relative(ROOT, WORK_FILE)}  ·  Media: ${DRY_RUN ? "dry run (local only)" : `R2 bucket ${BUCKET}`}`);
  console.log("  Run `npm run dev` alongside it to preview the site.\n");
});
