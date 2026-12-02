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
      proxy.on("error", (err, req, res) => {
        if (err?.code === "ECONNRESET" || err?.code === "EPIPE") return;
        const safePath = String(req?.url || "").split("?")[0];
        console.error(`[vite-proxy] ${safePath}: ${err?.message || err}`);
        if (
          err?.code === "ECONNREFUSED" &&
          res &&
          !res.headersSent &&
          typeof res.writeHead === "function"
        ) {
          res.writeHead(503, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              success: false,
              message: "Backend chưa sẵn sàng (cổng 8080). Vui lòng kiểm tra terminal backend.",
            }),
          );
        }
      });
    },
  },
};

export default defineConfig({
  server: { proxy: apiProxy },
  preview: { proxy: apiProxy },
});
