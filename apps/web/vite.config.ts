import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Single origin (ARCH 4.2): the browser only talks to this origin; /v1 and /v1/ws are proxied to the API.
export default defineConfig({
  plugins: [react()],
  define: { "process.env": {} },
  server: {
    proxy: { "/v1": { target: "http://127.0.0.1:8787", ws: true, changeOrigin: false } },
    headers: { "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" },
  },
});
