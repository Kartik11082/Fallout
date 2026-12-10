import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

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
  },
})
