// @ts-check
import { defineConfig } from 'astro/config';

// Old project pages. Work is now a single page, so these all point home.
const retiredPaths = [
  '/moving-images',
  '/moving-images/moving-jade',
  '/moving-images/moving-amaira',
  '/work/moving-jade',
  '/work/stills-papa',
  '/work/stills-ayak',
  '/work/stills-caleb',
  '/work/stills-chichi',
  '/work/stills-kiara',
  '/work/stills-malachi',
  '/work/stills-maniah',
  '/work/stills-sagar',
  '/work/stills-oly',
  '/work/stills-xavier',
  '/work/moving-amaira',
  '/work/stills-ellie',
  '/work/stills-zikry',
  '/work/stills-isaac',
  '/work/stills-jen',
  '/work/stills-samiswa',
  '/work/stills-annabella',
  '/work/stills-eunsol',
  '/work/stills-wyn',
  '/work/stills-kunle',
];

// https://astro.build/config
export default defineConfig({
  site: 'https://albertbiney.com',
  redirects: Object.fromEntries(retiredPaths.map((path) => [path, '/'])),
});
