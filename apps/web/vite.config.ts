import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Must match PORT in the repo-root .env (3000 by default).
//
// Deliberately not read from .env with Vite's loadEnv(): Vite also takes NODE_ENV from any .env it
// loads, and ours says "development". Every build would then be a development build: React's
// dev bundle (about 85% bigger) and dev-only behaviour in "production". Found by comparing bundle
// sizes, not by reading docs.
const API_PORT = 3000;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The browser calls /api/... on this server and Vite forwards it to the API. Same origin
    // means no CORS in development. The API still has its CORS allowlist for other setups.
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${API_PORT}`,
        // The API has no /api prefix: /api/health here is /health there.
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
