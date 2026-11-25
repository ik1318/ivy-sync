import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Never ship source maps: they expose the original source to anyone with dev tools open.
  build: { sourcemap: false },
})
