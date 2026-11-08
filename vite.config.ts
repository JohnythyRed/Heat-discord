import { defineConfig } from 'vite';

// Relativní base, aby build fungoval i na GitHub Pages v podsložce.
export default defineConfig({
  base: './',
});
