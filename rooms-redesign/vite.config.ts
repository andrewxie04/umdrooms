import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import { inspectAttr } from 'kimi-plugin-inspect-react'
import { localFunctions } from './vite-local-functions'

// https://vite.dev/config/
export default defineConfig(({ command }) => ({
  base: './',
  plugins: [
    command === 'serve' ? inspectAttr() : null,
    react(),
    localFunctions((process.env.LOCAL_FUNCTIONS || '').split(',').filter(Boolean)),
  ].filter(Boolean),
  server: {
    port: 3000,
    // Dev-only: real room/schedule data. The Netlify functions don't exist in
    // vite dev (404 -> "everything available" fallback) and the live functions
    // send no CORS headers, so proxy them server-side to production. Same-origin
    // from the browser's perspective, zero app-code changes.
    proxy: {
      '/.netlify/functions': {
        target: 'https://umdrooms.com',
        changeOrigin: true,
        secure: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replaceAll("\\", "/");
          if (
            normalized.includes("map-places.generated.json") ||
            normalized.includes("residence-halls.generated.json")
          ) {
            return "campus-places";
          }
          if (!normalized.includes("/node_modules/")) return;
          if (
            normalized.includes("/node_modules/react/") ||
            normalized.includes("/node_modules/react-dom/") ||
            normalized.includes("/node_modules/scheduler/")
          ) {
            return "vendor-react";
          }
          if (
            normalized.includes("/node_modules/framer-motion/") ||
            normalized.includes("/node_modules/motion-dom/") ||
            normalized.includes("/node_modules/motion-utils/")
          ) {
            return "vendor-motion";
          }
          if (normalized.includes("/node_modules/three/build/")) {
            return "vendor-three";
          }
          if (
            normalized.includes("/node_modules/date-fns/") ||
            normalized.includes("/node_modules/date-fns-tz/")
          ) {
            return "vendor-date";
          }
          if (
            normalized.includes("/node_modules/lucide-react/") ||
            normalized.includes("/node_modules/@radix-ui/react-slot/") ||
            normalized.includes("/node_modules/tailwind-merge/") ||
            normalized.includes("/node_modules/clsx/") ||
            normalized.includes("/node_modules/class-variance-authority/") ||
            normalized.includes("/node_modules/zustand/")
          ) {
            return "vendor-ui";
          }
        },
      },
    },
  },
}));
