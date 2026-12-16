import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: { port: 3000, watch: { ignored: ['**/scripts/**', '**/dist/**'] } },
  build: { chunkSizeWarningLimit: 1500 },
});
