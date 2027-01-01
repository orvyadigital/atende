import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 900,
    rollupOptions: { input: { main: 'client/index.html', widget: 'client/widget.html' } },
  },
  server: { port: 5173, proxy: { '/api': 'http://localhost:3000', '/demo': 'http://localhost:3000', '/uploads': 'http://localhost:3000' } },
})
