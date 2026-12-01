import { defineConfig } from "vite";

const apiTarget = process.env.VITE_API_TARGET || "http://127.0.0.1:8080";

const apiProxy = {
  "/api": {
    target: apiTarget,
    changeOrigin: true,
    timeout: 0,
    proxyTimeout: 0,
    rewrite: (path) => path.replace(/^\/api/, ""),
    configure: (proxy) => {
      proxy.on("error", (err, req) => {
        if (err?.code === "ECONNRESET" || err?.code === "EPIPE") return;
        console.error(`[vite-proxy] ${req?.url || ""}: ${err?.message || err}`);
      });
    },
  },
};

export default defineConfig({
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
});
