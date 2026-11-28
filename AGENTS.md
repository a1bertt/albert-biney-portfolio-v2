# AGENTS.md

## Project Summary

This repository is the Astro implementation of Albert Biney's portfolio platform: a minimal, editorial, image-first photography website for stills and moving-image work. The site should feel restrained, precise, and visually confident, with the interface acting as a quiet frame for the work rather than a decorative brand layer.

The homepage is the WORK page: every image and video on the site, shown together in one grid. There are no project pages. There is no separate marketing landing page in V1.

## Tech Stack

- Astro
- TypeScript
- Astro content collections
- A JSON content collection for Work items
- Custom CSS only

Do not add Tailwind CSS. Do not introduce utility-first CSS frameworks, component CSS frameworks, or generated design-system packages unless explicitly requested.

## Repo Structure

- `src/pages/` contains route files.
- `src/layouts/BaseLayout.astro` contains the shared page shell, metadata defaults, fixed left-side navigation, and main content frame.
- `src/content.config.ts` defines Astro content collections.
- `src/content/work.json` lists every Work item (image or video). The site shows them in random order; file order is the fallback without JavaScript.
- `scripts/studio/` is the local Work Studio CMS (`npm run dev:studio`, see `docs/work-studio.md`).
- `src/styles/` contains global styling and design tokens.
- `src/types/` contains shared TypeScript types.
- `docs/design-specification.md` is the source of truth for visual direction and product intent.
- `public/` is for lightweight static assets only, such as favicons. Do not place final high-resolution image sets or videos here.

Use lowercase hyphenated names for new files and folders.

## Routes

Maintain these public routes:

- `/` for the WORK page and homepage (every image and video)
- `/info` for biography, contact, and professional context

The old `/moving-images` and `/work/[slug]` project routes redirect to `/` (see `astro.config.mjs`).

Keep navigation labels concise and uppercase. The only nav link is `INFO`; `ALBERT BINEY` links to the Work page.

## Layout Direction

Use a fixed left-side vertical navigation system, similar in structure to the Aitor Sola reference. Do not use a top horizontal navbar.

`ALBERT BINEY` should sit at the top left as the site identity. It links to the Work page (there is no separate WORK link). `INFO` sits in the bottom-left corner of the sidebar. Email and Instagram live on the INFO page, not in the sidebar.

Main page content scrolls vertically to the right of the fixed sidebar. WORK and INFO should both sit within this same fixed-sidebar layout system.

WORK is the homepage. It shows every item from `src/content/work.json`, shuffled into a random order on each visit (file order without JavaScript), with no nesting: images open in a viewer, and videos play a muted loop in the grid and open full in the viewer.

## Content Rules

Use the `work` content collection for Work data. Each item in `src/content/work.json` is an image (`id`, `type: "image"`, `src`, `alt`) or a video (`id`, `type: "video"`, `src`, optional `preview`, `poster`, `alt`), validated by `src/content.config.ts`. Do not reintroduce projects, categories or nested media.

Do not hard-code item lists in page components; derive them from the collection. Array order is the studio's editing order and the no-JavaScript fallback; the live grid is shuffled.

Prefer editing Work through the studio (`npm run dev:studio`).

## Visual Direction

The visual language is minimal, editorial, restrained, and image-first. Borrow from gallery walls, contact sheets, and printed lookbooks rather than startup landing pages or generic portfolio templates.

The fixed sidebar should behave as a quiet frame for the work. It should feel precise and stable, not like a decorative brand panel.

Avoid:

- Decorative gradients
- Loud accent colors
- Heavy parallax
- Dramatic hover scaling
- Oversized cursor effects
- Full-screen intro animations
- Decorative loading screens
- Startup-style hero sections
- Generic agency-template language

Motion should be subtle, functional, and respectful of `prefers-reduced-motion`.

## Typography

Proxima Nova is the primary typeface for identity, navigation, project titles, metadata, captions, buttons, and interface text.

Cormorant Garamond is a restrained secondary typeface for selected editorial emphasis, mainly on the INFO page or carefully controlled lines.

Do not use Cormorant Garamond for navigation or large blocks of body text. Typography should feel controlled, not romantic, theatrical, or faux-luxury.

## Media Rules

Cloudflare R2 is the source of truth for media, served from `https://media.albertbiney.com`. New Work media goes in the flat `work/` folder (the studio does this); older items still point at `stills/` and `moving-images/`. See `docs/future-r2-migration.md` and `docs/work-studio.md`.

Do not add image loaders, path generators, CDN wrappers, media host environment variables, or media service abstractions.

All meaningful images need descriptive alt text. Use empty alt text only for genuinely decorative imagery.

## CSS Rules

Keep styling in `src/styles/`.

Use shared tokens for color, typography, spacing, sizing, and motion wherever practical. Avoid one-off values in components unless the exception is intentional and local.

Custom CSS is the styling system. Keep selectors understandable and aligned with the existing global style approach.

The interface palette should remain narrow: black, off-white/white, and subtle greys. Let the photography provide the color.

## Accessibility Rules

- Use semantic HTML for navigation, main content, sections, lists, figures, and links.
- Ensure all project cards and media links are keyboard reachable.
- Preserve visible focus states that are restrained but easy to see.
- Write useful alt text for meaningful images.
- Keep text contrast sufficient.
- Ensure lightbox or modal interactions can be opened, navigated, and closed by keyboard.
- Avoid motion that cannot be paused if it becomes distracting.
- Respect `prefers-reduced-motion` where motion is added.

## Build Rules

Always run this before finishing a task:

```sh
npm run build
```

If the build cannot run, report the reason clearly in the final response.

## Change Discipline

Make small, focused changes that satisfy the task. Do not rewrite unrelated files, reformat the repo broadly, or change visual direction without a clear reason.

Before changing architecture, check `docs/design-specification.md` and the existing Astro/content collection patterns.

Prefer simple static Astro patterns and minimal client-side JavaScript. Add abstractions only when they reduce real duplication or match an established local pattern.
