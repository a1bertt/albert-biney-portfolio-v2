// Local CMS for the Work collection. Run with `npm run dev:studio`.
//
// Reads and writes the Markdown entries in src/content/projects/, turns
// uploaded images and videos into web proxies (same settings as the
// create-*-project scripts), uploads them to the R2 media bucket with
// wrangler, and writes the resulting https://media.albertbiney.com URLs
// into the entry. Nothing is committed or deployed: review the changes in
// git and push as usual.

import http from "node:http";
import fs from "node:fs/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { execFile } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import sharp from "sharp";
import ffmpegPath from "ffmpeg-static";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const STUDIO_DIR = path.join(ROOT, "scripts", "studio");
const CONTENT_DIR = path.join(ROOT, "src", "content", "projects");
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
const FIELD_ORDER = ["title", "slug", "year", "category", "sortOrder", "coverImage", "client", "credits", "images", "videos", "seo"];

// ---------- content entries ----------

function splitFrontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) throw new Error("Entry has no frontmatter block");
  return { data: yaml.load(match[1]) ?? {}, body: match[2] };
}

function orderFields(data) {
  const ordered = {};
  for (const key of FIELD_ORDER) if (data[key] !== undefined) ordered[key] = data[key];
  for (const key of Object.keys(data)) if (!(key in ordered)) ordered[key] = data[key];
  return ordered;
}

function serialize(data, body) {
  const front = yaml.dump(orderFields(data), { lineWidth: -1, quotingType: '"', forceQuotes: true, noRefs: true });
  // js-yaml quotes numbers when forceQuotes is set; keep sortOrder numeric for the schema.
  const fixed = front.replace(/^sortOrder: "(-?\d+(?:\.\d+)?)"$/m, "sortOrder: $1");
  return `---\n${fixed}---\n\n${body.trim() ? `${body.trim()}\n` : ""}`;
}

async function listEntries() {
  const files = (await fs.readdir(CONTENT_DIR)).filter((name) => /\.mdx?$/.test(name));
  const entries = [];
  for (const file of files) {
    try {
      const { data, body } = splitFrontmatter(await fs.readFile(path.join(CONTENT_DIR, file), "utf8"));
      entries.push({ file, data, body });
    } catch (error) {
      entries.push({ file, error: error.message, data: { title: file, sortOrder: Infinity } });
    }
  }
  return entries.sort((a, b) => (a.data.sortOrder ?? 0) - (b.data.sortOrder ?? 0) || a.file.localeCompare(b.file));
}

function safeFile(file) {
  if (typeof file !== "string" || !/^[a-z0-9][a-z0-9-]*\.mdx?$/i.test(file)) throw new Error("Invalid entry file name");
  return path.join(CONTENT_DIR, file);
}

function toSlug(value) {
  return String(value ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

// Media folder name for an entry: "stills-isaac" and "moving-jade" keep the
// folders they already use on R2 ("isaac", "jade").
function mediaFolder(slug) {
  return toSlug(slug).replace(/^(stills|moving)-/, "") || "untitled";
}

function cleanEntry(input) {
  const title = String(input.title ?? "").trim();
  if (!title) throw new Error("Title is required");
  const year = String(input.year ?? "").trim();
  if (!year) throw new Error("Year is required");
  const sortOrder = Number(input.sortOrder);
  if (!Number.isFinite(sortOrder)) throw new Error("Sort order must be a number");
  const coverImage = String(input.coverImage ?? "").trim();
  if (!coverImage) throw new Error("Add a cover image before saving");

  const images = (input.images ?? []).filter(Boolean);
  const videos = (input.videos ?? [])
    .map((video) => {
      const clean = {};
      for (const key of ["title", "previewUrl", "fullVideoUrl", "streamUrl", "posterImage"]) {
        if (typeof video[key] === "string" && video[key].trim()) clean[key] = video[key].trim();
      }
      return clean;
    })
    .filter((video) => video.previewUrl || video.fullVideoUrl || video.streamUrl);
  const credits = (input.credits ?? [])
    .map((credit) => ({ role: String(credit.role ?? "").trim(), name: String(credit.name ?? "").trim() }))
    .filter((credit) => credit.role && credit.name);
  const description = String(input.description ?? "").trim() || `${title}.`;

  const data = {
    ...(input.extra ?? {}),
    title,
    slug: input.slug,
    year,
    category: videos.length > 0 ? "moving-image" : "stills",
    sortOrder,
    coverImage,
    client: String(input.client ?? "").trim() || undefined,
    credits: credits.length > 0 ? credits : undefined,
    images,
    videos: videos.length > 0 ? videos : undefined,
    seo: { title: `${title} | Albert Biney`, description, ogImage: coverImage },
  };
  for (const key of Object.keys(data)) if (data[key] === undefined) delete data[key];
  return data;
}

async function saveEntry(input) {
  const entries = await listEntries();
  let file = input.file;
  let body = "";
  let existing = null;

  if (file) {
    existing = entries.find((entry) => entry.file === file);
    if (!existing) throw new Error(`${file} no longer exists`);
    body = existing.body ?? "";
    input.slug = existing.data.slug;
  } else {
    const base = toSlug(input.title);
    if (!base) throw new Error("Title is required");
    let slug = base;
    for (let n = 2; entries.some((entry) => entry.data.slug === slug || entry.file === `${slug}.md`); n += 1) slug = `${base}-${n}`;
    input.slug = slug;
    file = `${slug}.md`;
  }

  // Keep any frontmatter fields the studio does not edit.
  const known = new Set(FIELD_ORDER);
  input.extra = Object.fromEntries(Object.entries(existing?.data ?? {}).filter(([key]) => !known.has(key)));
  const data = cleanEntry(input);
  if (!body.trim()) body = String(input.description ?? "").trim() || `${data.title}.`;

  await fs.writeFile(safeFile(file), serialize(data, body));
  return { file, data };
}

async function reorder(files) {
  const entries = await listEntries();
  const byFile = new Map(entries.map((entry) => [entry.file, entry]));
  let changed = 0;
  for (const [index, file] of files.entries()) {
    const entry = byFile.get(file);
    if (!entry || entry.error) continue;
    const sortOrder = index + 1;
    if (entry.data.sortOrder === sortOrder) continue;
    // Edit just the sortOrder line so reordering leaves the rest of the file untouched.
    const target = safeFile(file);
    const source = await fs.readFile(target, "utf8");
    const updated = source.replace(/^sortOrder:.*$/m, `sortOrder: ${sortOrder}`);
    await fs.writeFile(target, updated === source ? serialize({ ...entry.data, sortOrder }, entry.body) : updated);
    changed += 1;
  }
  return changed;
}

function mediaKeys(data) {
  const urls = [data.coverImage, ...(data.images ?? []), data.seo?.ogImage];
  for (const video of data.videos ?? []) urls.push(video.previewUrl, video.fullVideoUrl, video.posterImage);
  return [...new Set(urls.filter((url) => typeof url === "string" && url.startsWith(`${MEDIA_ORIGIN}/`)))].map((url) =>
    url.slice(MEDIA_ORIGIN.length + 1)
  );
}

async function deleteEntry(file, deleteMedia) {
  const target = safeFile(file);
  const { data } = splitFrontmatter(await fs.readFile(target, "utf8"));
  const keys = deleteMedia ? mediaKeys(data) : [];
  // Only delete media no other entry still points at.
  const others = (await listEntries()).filter((entry) => entry.file !== file).flatMap((entry) => mediaKeys(entry.data));
  const toDelete = keys.filter((key) => !others.includes(key));
  const failures = [];
  for (const key of toDelete) {
    try {
      await wrangler(["r2", "object", "delete", `${BUCKET}/${key}`, "--remote"]);
    } catch (error) {
      failures.push(`${key}: ${error.message}`);
    }
  }
  await fs.unlink(target);
  return { deletedMedia: toDelete.length - failures.length, failures };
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
  const cached = path.join(CACHE_DIR, "media", key);
  await fs.mkdir(path.dirname(cached), { recursive: true });
  if (cached !== localPath) await fs.copyFile(localPath, cached);
  await wrangler(["r2", "object", "put", `${BUCKET}/${key}`, "--file", localPath, "--content-type", contentType, "--remote"]);
  return `${MEDIA_ORIGIN}/${key}`;
}

function baseName(fileName) {
  return toSlug(path.parse(fileName).name).slice(0, 40) || "file";
}

async function processImage(source, folder, originalName, kind) {
  const suffix = randomBytes(3).toString("hex");
  const name = kind === "cover" ? `cover-${suffix}.jpg` : `${baseName(originalName)}-${suffix}.jpg`;
  const key = kind === "cover" ? `stills/${folder}/${name}` : `stills/${folder}/proxies/${name}`;
  const output = path.join(CACHE_DIR, "media", key);
  await fs.mkdir(path.dirname(output), { recursive: true });
  await sharp(source)
    .rotate()
    .resize({ width: LONGEST_IMAGE_EDGE, height: LONGEST_IMAGE_EDGE, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality: IMAGE_QUALITY, mozjpeg: true })
    .toFile(output);
  return { url: await putObject(output, key, "image/jpeg") };
}

async function processVideo(source, folder, originalName) {
  if (!ffmpegPath) throw new Error("ffmpeg-static is missing. Run `npm install` first.");
  const name = `${baseName(originalName)}-${randomBytes(3).toString("hex")}`;
  const videoKey = `moving-images/${folder}/proxies/${name}.mp4`;
  const posterKey = `moving-images/${folder}/proxies/${name}-poster.jpg`;
  const videoOut = path.join(CACHE_DIR, "media", videoKey);
  const posterOut = path.join(CACHE_DIR, "media", posterKey);
  await fs.mkdir(path.dirname(videoOut), { recursive: true });

  await execFileAsync(ffmpegPath, [
    "-y", "-i", source,
    "-vf", `scale=${VIDEO_EDGE}:${VIDEO_EDGE}:force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    "-c:v", "libx264", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p",
    "-movflags", "+faststart", "-c:a", "aac", "-b:a", "128k",
    videoOut,
  ], { maxBuffer: 20 * 1024 * 1024 });

  const posterFrame = path.join(CACHE_DIR, "tmp", `${name}-frame.png`);
  await execFileAsync(ffmpegPath, ["-y", "-ss", "0.5", "-i", videoOut, "-frames:v", "1", posterFrame]).catch(() =>
    execFileAsync(ffmpegPath, ["-y", "-i", videoOut, "-frames:v", "1", posterFrame])
  );
  await sharp(posterFrame).jpeg({ quality: IMAGE_QUALITY, mozjpeg: true }).toFile(posterOut);
  await fs.rm(posterFrame, { force: true });

  return {
    url: await putObject(videoOut, videoKey, "video/mp4"),
    posterImage: await putObject(posterOut, posterKey, "image/jpeg"),
  };
}

async function handleUpload(req, params) {
  const kind = params.get("kind");
  const originalName = params.get("name") ?? "upload";
  const folder = mediaFolder(params.get("slug") || params.get("title") || "untitled");
  const extension = path.extname(originalName).toLowerCase();
  const isVideo = kind === "video";
  if (!["image", "cover", "video"].includes(kind)) throw new Error("Unknown upload kind");
  if (isVideo ? !VIDEO_EXTENSIONS.has(extension) : !IMAGE_EXTENSIONS.has(extension)) {
    throw new Error(`${originalName}: unsupported file type for ${kind}`);
  }

  const tmp = path.join(CACHE_DIR, "tmp", `${randomBytes(6).toString("hex")}${extension}`);
  await fs.mkdir(path.dirname(tmp), { recursive: true });
  await pipeline(req, createWriteStream(tmp));
  try {
    return isVideo ? await processVideo(tmp, folder, originalName) : await processImage(tmp, folder, originalName, kind);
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
  const local = path.join(CACHE_DIR, "media", key);
  if (!local.startsWith(path.join(CACHE_DIR, "media") + path.sep)) return send(res, 400, { error: "Bad key" });
  try {
    await fs.access(local);
    const type = local.endsWith(".mp4") ? "video/mp4" : "image/jpeg";
    res.writeHead(200, { "content-type": type });
    createReadStream(local).pipe(res);
  } catch {
    res.writeHead(302, { location: `${MEDIA_ORIGIN}/${key}` });
    res.end();
  }
}

async function wranglerStatus() {
  if (DRY_RUN) return { ok: true, dryRun: true, message: "Dry run: uploads stay in .studio/ and are not sent to R2." };
  try {
    const out = await wrangler(["whoami"]);
    if (/not authenticated|not logged in/i.test(out)) throw new Error("not logged in");
    return { ok: true, message: `Uploading to R2 bucket ${BUCKET}.` };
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
    if (req.method === "GET" && url.pathname === "/api/entries") {
      return send(res, 200, { mediaOrigin: MEDIA_ORIGIN, entries: await listEntries() });
    }
    if (req.method === "POST" && url.pathname === "/api/entries") return send(res, 200, await saveEntry(await readJson(req)));
    if (req.method === "POST" && url.pathname === "/api/reorder") {
      return send(res, 200, { changed: await reorder((await readJson(req)).files ?? []) });
    }
    if (req.method === "DELETE" && url.pathname === "/api/entries") {
      return send(res, 200, await deleteEntry(url.searchParams.get("file"), url.searchParams.get("media") === "1"));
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
  console.log(`  Entries: ${path.relative(ROOT, CONTENT_DIR)}  ·  Media: ${DRY_RUN ? "dry run (local only)" : `R2 bucket ${BUCKET}`}`);
  console.log("  Run `npm run dev` alongside it to preview the site.\n");
});
