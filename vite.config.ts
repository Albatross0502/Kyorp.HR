import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

const PWA_ICON_FILES = [
  "pwa-192x192.png",
  "pwa-512x512.png",
  "pwa-maskable-512x512.png",
  "apple-touch-icon.png",
] as const;

function disableViteWsClientPlugin(): Plugin {
  let wsDisabled = false;
  return {
    name: "kyorp-disable-vite-ws-client",
    apply: "serve",
    enforce: "post",
    configResolved(config) {
      wsDisabled = config.server.ws === false;
    },
    transform(code, id) {
      if (!wsDisabled) return null;
      const cleanId = id.split("?")[0];
      if (
        !cleanId.endsWith("/@vite/client") &&
        !cleanId.endsWith("/vite/dist/client/client.mjs")
      ) {
        return null;
      }
      return {
        code: code
          .replace("transport.connect(createHMRHandler(handleMessage));", "/* ws disabled */")
          .replace("await wsTransport.disconnect();", "/* ws disabled */")
          .replace("wsTransport.send(data);", "/* ws disabled */"),
        map: null,
      };
    },
  };
}

function copyStaticMediaForBuild(): Plugin {
  return {
    name: "kyorp-copy-static-media",
    configureServer(server) {
      const pwaDir = path.resolve(process.cwd(), "pwa-assets");
      server.middlewares.use((req, res, next) => {
        const cleanUrl = (req.url ?? "").split("?")[0].replace(/^\/+/, "");
        if ((PWA_ICON_FILES as readonly string[]).includes(cleanUrl)) {
          const iconPath = path.join(pwaDir, cleanUrl);
          if (fs.existsSync(iconPath)) {
            res.setHeader("Content-Type", "image/png");
            fs.createReadStream(iconPath).pipe(res);
            return;
          }
        }
        if (cleanUrl === "manifest.webmanifest") {
          res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
          res.end(
            JSON.stringify({
              id: "/",
              name: "KYORP — Key to Original Purity",
              short_name: "KYORP",
              description:
                "Premium Indian science-backed health, wellness, beauty, and personal care ecosystem.",
              theme_color: "#121D17",
              background_color: "#000000",
              display: "standalone",
              start_url: "/",
              scope: "/",
              icons: [
                { src: "/pwa-192x192.png", sizes: "192x192", type: "image/png", purpose: "any" },
                { src: "/pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
                {
                  src: "/pwa-maskable-512x512.png",
                  sizes: "512x512",
                  type: "image/png",
                  purpose: "maskable",
                },
              ],
            }),
          );
          return;
        }
        next();
      });
    },
    buildStart() {
      // Nothing needed during buildStart; files copied in closeBundle
    },
    closeBundle() {
      const rootDir = process.cwd();
      const distDir = path.resolve(rootDir, "dist");
      if (!fs.existsSync(distDir)) return;

      const copyIfExists = (srcRel: string, destRel = srcRel) => {
        const srcPath = path.resolve(rootDir, srcRel);
        if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) return;
        const destPath = path.resolve(distDir, destRel);
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.copyFileSync(srcPath, destPath);
      };

      // Copy brand logo, PWA icons, and hero video (both encoded-space and no-space filenames)
      copyIfExists("logo.jpeg", "logo.jpeg");
      for (const iconFile of PWA_ICON_FILES) {
        copyIfExists(path.join("pwa-assets", iconFile), iconFile);
      }
      copyIfExists("video .mp4", "video .mp4");
      copyIfExists("video .mp4", "video.mp4");

      // Copy only media files referenced by src/data/imageMap.ts (skips .docx and unused duplicates)
      const imageMapPath = path.resolve(rootDir, "src/data/imageMap.ts");
      if (fs.existsSync(imageMapPath)) {
        const source = fs.readFileSync(imageMapPath, "utf8");
        const matches = [...source.matchAll(/"([^"]+\.(?:jpeg|jpg|png|webp|mp4))"/gi)].map((m) => m[1]);
        for (const name of new Set(matches)) {
          if (name === "logo.jpeg" || name === "video .mp4") continue;
          const relPath = name.startsWith("image/") ? name : path.join("image", name);
          copyIfExists(relPath, relPath);
        }
      }

      // Emit Netlify SPA fallback rules so drag-and-drop dist deploys also work
      fs.writeFileSync(path.resolve(distDir, "_redirects"), "/* /index.html 200\n", "utf8");
    },
  };
}

export default defineConfig({
  base: "/",
  plugins: [
    react(),
    tailwindcss(),
    copyStaticMediaForBuild(),
    disableViteWsClientPlugin(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["apple-touch-icon.png", "pwa-192x192.png", "pwa-512x512.png", "logo.jpeg"],
      manifest: {
        id: "/",
        name: "KYORP — Key to Original Purity",
        short_name: "KYORP",
        description:
          "Premium Indian science-backed health, wellness, beauty, and personal care ecosystem.",
        theme_color: "#121D17",
        background_color: "#000000",
        display: "standalone",
        start_url: "/",
        scope: "/",
        icons: [
          {
            src: "/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        globPatterns: ["**/*.{js,css,html,woff,woff2}"],
        globIgnores: ["image/**", "*.mp4", "video*.mp4"],
        navigateFallback: "/index.html",
        runtimeCaching: [
          {
            urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "google-fonts-cache",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
          {
            urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
            handler: "CacheFirst",
            options: {
              cacheName: "gstatic-fonts-cache",
              expiration: {
                maxEntries: 10,
                maxAgeSeconds: 60 * 60 * 24 * 365,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  publicDir: false,
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    hmr: false,
    ws: false,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "firebase", test: /node_modules[\\/](firebase|@firebase)/ },
            { name: "react-vendor", test: /node_modules[\\/](react|react-dom|scheduler)/ },
            { name: "icons", test: /node_modules[\\/]lucide-react/ },
          ],
        },
      },
    },
  },
});
