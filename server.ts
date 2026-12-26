import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createServer as createViteServer } from "vite";
import { createApiRouter } from "./server/api.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const isProd = process.env.NODE_ENV === "production";

async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    next();
  });

  // Mount Phase 2 backend REST API backed by SQLite
  const { router: apiRouter } = createApiRouter();
  app.use("/api", apiRouter);

  // Serve existing media assets directly from repository root without duplicating 340+ images
  app.use("/image", express.static(path.join(__dirname, "image"), { maxAge: isProd ? "7d" : 0 }));
  app.get("/logo.jpeg", (_req, res) => {
    res.sendFile(path.join(__dirname, "logo.jpeg"));
  });
  app.get("/video.mp4", (_req, res) => {
    res.sendFile(path.join(__dirname, "video .mp4"));
  });
  app.get("/video%20.mp4", (_req, res) => {
    res.sendFile(path.join(__dirname, "video .mp4"));
  });

  if (isProd) {
    const distDir = path.join(__dirname, "dist");
    app.use(
      express.static(distDir, {
        maxAge: "1y",
        immutable: true,
        setHeaders(res, filePath) {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          }
        },
      }),
    );
    app.use((req, res) => {
      if (req.method === "GET" || req.method === "HEAD") {
        res.setHeader("Cache-Control", "no-cache");
        return res.sendFile(path.join(distDir, "index.html"));
      }
      return res.status(404).json({ error: "Not found" });
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`KYORP frontend server (${isProd ? "prod" : "dev"}) running at http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
