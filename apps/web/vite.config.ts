import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Single origin (ARCH 4.2): the browser only talks to this origin; /v1 and /v1/ws are proxied to the API.
// The wallet adapter's stylesheet @imports Google Fonts. No third-party resources are loaded (SEC 9, CSP), and a blocked
// @import makes Chrome fail the whole stylesheet, which stopped the app from starting. Strip it at build time.
const noThirdPartyCss = {
  name: "strip-third-party-css-imports",
  enforce: "pre" as const,
  transform(code: string, id: string) {
    if (!id.includes("wallet-adapter-react-ui") || !id.endsWith(".css")) return null;
    return { code: code.replace(/@import\s+url\([^)]*\)\s*;?/g, ""), map: null };
  },
};

export default defineConfig({
  plugins: [noThirdPartyCss, react()],
  define: { "process.env": {} },
  server: {
    proxy: { "/v1": { target: "http://127.0.0.1:8787", ws: true, changeOrigin: false } },
    headers: { "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" },
  },
});
