import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The console is served by the Express app at /app. In development, Vite serves it on :5173
// and forwards API calls to the Express server on :3000 (same origin, so the login cookie works).
export default defineConfig({
  base: '/app/',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/uploads': 'http://localhost:3000',
      '/login.html': 'http://localhost:3000',
      '/index.html': 'http://localhost:3000',
      '/student.html': 'http://localhost:3000',
      '/assets': 'http://localhost:3000',
      '/mimir.jpg': 'http://localhost:3000'
    }
  },
  build: {
    outDir: '../public/app',
    emptyOutDir: true
  }
});
