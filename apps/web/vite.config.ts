import { readFileSync, writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

const server = "http://localhost:8080";

/** Writes .br and .gz next to each text file, for the server to send as they are. */
const compress: Plugin = {
  name: "compress",
  apply: "build",
  // Only now are the files final: Vite still changes the scripts in generateBundle.
  writeBundle({ dir }, bundle) {
    for (const name of Object.keys(bundle)) {
      if (!/\.(js|css)$/.test(name)) continue;
      const path = `${dir}/${name}`;
      const raw = readFileSync(path);
      writeFileSync(`${path}.br`, brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }));
      writeFileSync(`${path}.gz`, gzipSync(raw, { level: 9 }));
    }
  },
};

/** Has the page ask for the handwriting right away: the board waits for it. */
const preloadFonts: Plugin = {
  name: "preload-fonts",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (_, ctx) =>
      Object.keys(ctx.bundle ?? {})
        .filter((name) => /caveat-brush-latin.*\.woff2$/.test(name))
        .map((name) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: true, href: `/${name}` },
          injectTo: "head-prepend",
        })),
  },
};

export default defineConfig({
  plugins: [react(), preloadFonts, compress],
  server: {
    // Run the server with PUBLIC_URL=http://localhost:5173.
    proxy: { "/api": { target: server, ws: true }, "/auth": server },
  },
});
