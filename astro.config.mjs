// @ts-check
import { defineConfig } from 'astro/config';

// https://astro.build/config
export default defineConfig({
  site: 'https://albertbiney.com',
  redirects: {
    '/moving-images': '/',
    '/moving-images/[slug]': '/work/[slug]',
  },
});
