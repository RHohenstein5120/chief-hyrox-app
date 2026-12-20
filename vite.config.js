import { defineConfig } from "vite";

export default defineConfig({
  base: "/chief-hyrox-app/",
  publicDir: "public",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
  },
});
