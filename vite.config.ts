import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

function copyStaticMediaForBuild(): Plugin {
  return {
    name: "kyorp-copy-static-media",
    apply: "build",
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

      // Copy brand logo and hero video (both encoded-space and no-space filenames)
      copyIfExists("logo.jpeg", "logo.jpeg");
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
  plugins: [react(), tailwindcss(), copyStaticMediaForBuild()],
  publicDir: false,
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
