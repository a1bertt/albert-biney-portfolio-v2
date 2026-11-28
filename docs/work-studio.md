# Work Studio

A local CMS for adding, editing, reordering and removing work. It runs only on your machine.

```sh
npm run dev:studio
```

Then open http://localhost:4330. Run `npm run dev` in another terminal to preview the site.

## One-time setup

Uploads go to the `albert-biney-media` R2 bucket through wrangler, so sign in once:

```sh
npx wrangler login
```

The studio shows a warning in the sidebar if wrangler is not signed in.

## What it does

- **Add work**: give it a title and year, drop in images and/or videos, pick a cover, save. A new entry is written to `src/content/projects/<title-slug>.md`.
- **Images** are resized to 1600px JPEGs (same settings as `create-stills-project`) and uploaded to `stills/<work>/proxies/`. Drag tiles or use the arrows to reorder, "Remove" to drop one from the page.
- **Videos** are compressed to 1280px H.264 MP4 (same settings as `create-moving-project`), uploaded to `moving-images/<work>/proxies/`, and get a poster frame. Add a short preview clip if the hover preview should differ from the full video.
- **Order**: drag works in the sidebar or use the arrows. This rewrites only the `sortOrder` line of each entry.
- **Remove work** deletes the entry file. Tick the box to also delete its media from R2 (media still used by another entry is kept).

Entries with videos get `category: "moving-image"`, others `category: "stills"`, so they validate against the current schema.

## Publishing

The studio never commits or deploys. Review the changes with `git status`, then commit and push to `main` as usual. Uploaded media is live on `media.albertbiney.com` immediately, but the site only changes once the entry is pushed.

## Trying it without uploading

`STUDIO_DRY_RUN=1 npm run dev:studio` processes files into `.studio/` (git-ignored) and skips R2. Entries it saves still point at R2 URLs that will not exist, so discard them with git afterwards.
