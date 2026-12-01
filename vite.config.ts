import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  // Televisions run older browsers.
  build: { target: ['es2020', 'chrome87', 'safari14', 'firefox90'], outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 700 },
  server: {
    proxy: { '/api': 'http://127.0.0.1:8484' },
  },
});
