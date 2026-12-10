import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Where the exported data lives. In production the page and /data share one origin
// (CloudFront), so nothing is needed. In `npm run dev`, /data is forwarded there.
const DATA_ORIGIN = process.env.DATA_ORIGIN ?? 'https://d19zrg0bl8qncx.cloudfront.net'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
  ],
  server: {
    // The Ask box imports ask/functions.json and CONTEXT.md from the repo root. Only those
    // are allowed: the dev server must not serve anything else outside frontend/
    fs: { allow: ['.', '../ask', '../CONTEXT.md'] },
    proxy: {
      '/data': { target: DATA_ORIGIN, changeOrigin: true },
      '/exports': { target: DATA_ORIGIN, changeOrigin: true },
    },
  },
})
