import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// No CDN, no external assets: everything is bundled and served from our origin.
export default defineConfig({
  plugins: [tailwindcss(), react()],
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react-vendor", test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 20 },
            { name: "icons-vendor", test: /[\\/]node_modules[\\/]lucide-react[\\/]/, priority: 15 },
          ],
        },
      },
    },
  },
  server: { host: "127.0.0.1" },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
