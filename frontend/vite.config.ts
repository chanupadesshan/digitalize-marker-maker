import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000' } },
  build: {
    outDir: 'dist',
    // The sheet tab code is copied into new tabs with Function.toString(), so keep function source readable.
    minify: false,
    rollupOptions: {
      input: { index: resolve(__dirname, 'index.html'), nesting: resolve(__dirname, 'nesting.html'), login: resolve(__dirname, 'login.html'), sheet: resolve(__dirname, 'sheet.html') },
    },
  },
});
