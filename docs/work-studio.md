# Work Studio

A local CMS for the Work page. It runs only on your machine.

```sh
npm run dev:studio
```

Then open http://localhost:4330. Run `npm run dev` in another terminal to preview the site.

## How Work is stored

Every image and video on the site is a single item on the Work page. There are no projects, categories or sub-pages. The items live in `src/content/work.json`. The live site shuffles them into a random order on every visit; the file order is only the studio's editing order and what shows if JavaScript is off:

```json
{ "id": "isaac-01", "type": "image", "src": "https://media.albertbiney.com/...", "alt": "Isaac, image 1" }
{ "id": "jade-video", "type": "video", "src": "https://media.albertbiney.com/.../full.mp4", "poster": "https://media.albertbiney.com/.../cover.jpg", "alt": "Jade" }
```

A video can also have a `preview`: a shorter loop played in the grid instead of the full video.

## One-time setup

Uploads go to the `albert-biney-media` R2 bucket through wrangler, so sign in once:

```sh
npx wrangler login
```

The studio shows a warning at the top if wrangler is not signed in.

## Using it

- **Add**: drop images or videos onto the box at the top (or click it). Images are resized to 1600px JPEGs; videos are compressed to 1280px H.264 MP4 and get a poster frame. Files go to `work/` on R2 and the new items appear at the top of the Work page.
- **Describe**: the text under each item is its alt text. It starts as the file name, so replace it with a short description.
- **Reorder**: drag items, or use the arrows (⇤ moves an item to the start). This sets the file order only; the live site shows items in random order.
- **Remove**: "Remove" takes the item off the site. Undo is offered for a few seconds. The file stays on R2.
- **Preview loop**: on a video, "Add loop" uploads a shorter clip to play in the grid.

Every change saves to `src/content/work.json` straight away.

## Publishing

The studio never commits or deploys. Review the change with `git diff src/content/work.json`, then commit and push to `main` as usual. Uploaded media is live on `media.albertbiney.com` immediately, but the site only changes once `work.json` is pushed.

## Trying it without uploading

`STUDIO_DRY_RUN=1 npm run dev:studio` processes files into `.studio/` (git-ignored) and skips R2. Items it adds point at R2 URLs that will not exist, so discard them with git afterwards.
