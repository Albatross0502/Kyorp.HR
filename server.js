import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { createApiRouter } from "./server/api.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const distDir = path.join(__dirname, "dist");

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

const { router: apiRouter } = createApiRouter();
app.use("/api", apiRouter);

app.use("/image", express.static(path.join(__dirname, "image"), { maxAge: "7d" }));
app.get("/logo.jpeg", (_req, res) => res.sendFile(path.join(__dirname, "logo.jpeg")));
app.get("/video.mp4", (_req, res) => res.sendFile(path.join(__dirname, "video .mp4")));
app.get("/video%20.mp4", (_req, res) => res.sendFile(path.join(__dirname, "video .mp4")));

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

if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16) {
  console.warn("[KYORP] Notice: SESSION_SECRET is not set (16+ chars); admin sessions will reset on restart.");
}
if (!process.env.ADMIN_PASSCODE || process.env.ADMIN_PASSCODE.trim().length === 0) {
  console.warn("[KYORP] Notice: ADMIN_PASSCODE is not set; using claimed database admin credentials if configured.");
}

app.listen(PORT, HOST, () => {
  console.log(`KYORP production server running at http://${HOST}:${PORT}`);
});
