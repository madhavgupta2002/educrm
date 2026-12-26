import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The staff bundle is named so the public gateway can refuse to serve it.
export default defineConfig({
  plugins: [react()],
  build: {
    assetsInlineLimit: 0, chunkSizeWarningLimit: 900,
    rollupOptions: {
      input: { staff: 'index.html', site: 'site.html', phone: 'phone.html', join: 'join.html' },
      output: { entryFileNames: 'assets/[name]-[hash].js', chunkFileNames: 'assets/shared-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' },
    },
  },
});
