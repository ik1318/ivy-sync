import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Never ship source maps: they expose the original source to anyone with dev tools open.
  // Fonts must stay real files: the Content-Security-Policy only allows fonts from our own origin, not data: URIs.
  build: { sourcemap: false, assetsInlineLimit: 0 },
})
