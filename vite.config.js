import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

const backend = `http://localhost:${process.env.PORT ?? 8080}`;

export default defineConfig({
  root: 'web',
  plugins: [svelte()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    // `pnpm dev` serves the UI; API and card media come from `pnpm start`.
    proxy: { '/api': backend, '/media': backend },
  },
});
