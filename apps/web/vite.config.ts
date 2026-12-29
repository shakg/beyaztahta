import react from "@vitejs/plugin-react";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { defineConfig, type Plugin } from "vite";

const server = "http://localhost:8080";

/** Writes .br and .gz next to each text file, for the server to send as they are. */
const compress: Plugin = {
  name: "compress",
  apply: "build",
  enforce: "post",
  generateBundle(_, bundle) {
    for (const [name, file] of Object.entries(bundle)) {
      if (!/\.(js|css|svg)$/.test(name)) continue;
      const raw = Buffer.from(file.type === "chunk" ? file.code : file.source);
      const br = brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } });
      this.emitFile({ type: "asset", fileName: `${name}.br`, source: br });
      this.emitFile({ type: "asset", fileName: `${name}.gz`, source: gzipSync(raw, { level: 9 }) });
    }
  },
};

/** Has the page ask for the fonts right away, not once the script gets to them. */
const preloadFonts: Plugin = {
  name: "preload-fonts",
  apply: "build",
  transformIndexHtml: {
    order: "post",
    handler: (_, ctx) =>
      Object.keys(ctx.bundle ?? {})
        .filter((name) => /(caveat-brush-latin|sans-latin-wght).*\.woff2$/.test(name))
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
