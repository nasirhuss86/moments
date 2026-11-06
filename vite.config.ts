import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [tailwindcss(), react()],
  server: {
    // The API (Cloudflare Worker) runs on :8790 during development (override with API_PORT).
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${process.env.API_PORT ?? 8790}`,
        changeOrigin: false,
        timeout: 180000,
        proxyTimeout: 180000,
      },
    },
  },
})
