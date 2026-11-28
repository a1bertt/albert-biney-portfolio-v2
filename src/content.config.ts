import { defineCollection, z } from "astro:content";
import { file } from "astro/loaders";

const mediaUrl = z
  .string()
  .url()
  .regex(/^https:\/\/media\.albertbiney\.com\/(work|stills|moving-images)\//);

// Every image and video on the site is one item in Work. Items appear on the
// homepage in the order they are listed in src/content/work.json.
const work = defineCollection({
  loader: file("src/content/work.json"),
  schema: z.discriminatedUnion("type", [
    z.object({
      type: z.literal("image"),
      src: mediaUrl,
      alt: z.string(),
    }),
    z.object({
      type: z.literal("video"),
      // Full video, played in the viewer.
      src: mediaUrl,
      // Optional shorter loop shown in the grid; defaults to the full video.
      preview: mediaUrl.optional(),
      poster: mediaUrl,
      alt: z.string(),
    }),
  ]),
});

export const collections = {
  work,
};
