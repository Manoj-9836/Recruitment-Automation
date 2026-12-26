import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import profiles from "./recording/profiles.json";

// Only include the synthetic PDFs prepared for this cohort, never the upload tree.
const resumes = profiles.map((_, i) => {
  const name = "profile-" + String(i + 1).padStart(2, "0") + ".pdf";
  return { name, file: path.resolve(__dirname, "../.tmp/recording-kit/resumes", name) };
});
const withResumes = resumes.every(({ file }) => existsSync(file));

export default defineConfig({
  root: path.resolve(__dirname, "recording"),
  envDir: false,
  publicDir: path.resolve(__dirname, "public"),
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  define: { "import.meta.env.VITE_RECORDING_RESUMES": JSON.stringify(withResumes) },
  plugins: [
    react(),
    {
      name: "recording-resumes",
      buildStart() {
        if (!withResumes) return;
        for (const { name, file } of resumes) {
          this.emitFile({ type: "asset", fileName: "resumes/" + name, source: readFileSync(file) });
        }
      },
    },
  ],
  build: {
    outDir: path.resolve(__dirname, "../.tmp/recording-site"),
    emptyOutDir: true,
  },
  preview: {
    host: "127.0.0.1",
    port: 4174,
    strictPort: true,
    headers: {
      "Content-Security-Policy": "default-src 'self'; connect-src 'none'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; frame-ancestors 'none'; form-action 'none'; base-uri 'self'",
      "Cache-Control": "no-store",
    },
  },
});
