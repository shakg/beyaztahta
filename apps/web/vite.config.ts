import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const server = "http://localhost:8080";

export default defineConfig({
  plugins: [react()],
  server: {
    // Run the server with PUBLIC_URL=http://localhost:5173.
    proxy: { "/api": { target: server, ws: true }, "/auth": server },
  },
});
