import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The backend URL is configurable; the browser only ever talks to /api (no keys in the frontend).
const backend = process.env.VITE_BACKEND_URL ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  // host: true -> listen on all interfaces so the app is reachable via the machine's LAN IP
  server: { port: 5173, host: true, proxy: { "/api": { target: backend, changeOrigin: true } } },
  preview: { port: 4173, proxy: { "/api": { target: backend, changeOrigin: true } } },
});
