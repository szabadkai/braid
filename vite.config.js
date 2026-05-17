import { defineConfig } from "vite";

export default defineConfig({
  base: "/braid/",
  assetsInclude: ["**/*.stl"],
  build: {
    chunkSizeWarningLimit: 600,
  },
});
