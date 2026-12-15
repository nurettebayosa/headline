import { defineConfig } from "vite";
import { resolve } from "node:path";

export default defineConfig({
  build: {
    target: "es2022",
    rollupOptions: {
      input: { main: resolve(import.meta.dirname, "index.html"), board: resolve(import.meta.dirname, "board.html"), card: resolve(import.meta.dirname, "card.html") },
    },
  },
});
