import base from "./vite.config";
import { mergeConfig } from "vite";
export default mergeConfig(base, { server: { proxy: { "/v1": { target: "http://127.0.0.1:8788", ws: true, changeOrigin: false } } } });
