import { defineConfig } from "vite";

// base "./" agar situs jalan di https://<user>.github.io/<nama-repo>/
// Mode pratinjau (npm run pratinjau) melayani data dari pratinjau/ (tidak di-commit).
export default defineConfig({
  base: "./",
  publicDir: process.env.PRATINJAU ? "pratinjau" : "public",
});
