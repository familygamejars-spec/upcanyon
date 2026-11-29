import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: process.env.SITE_URL || 'https://upcanyon.pages.dev',
  output: 'static',
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  vite: {
    plugins: [tailwindcss()],
    // Data lives in /data at the repo root, outside the Astro root.
    server: { fs: { allow: ['..'] } },
  },
});
