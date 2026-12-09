import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  test: {
    environment: "jsdom",
    css: false,
    // The longest tests type a whole form with userEvent; on a loaded machine they passed 5 s
    // (WR-10). They still fail if the state they wait for never comes.
    testTimeout: 20_000,
    setupFiles: ["src/test/setup.ts"],
    // Public values only; the real ones come from admin/.env.local (never committed).
    env: {
      VITE_SUPABASE_URL: "http://localhost:54321",
      VITE_SUPABASE_ANON_KEY: "test-anon-key",
      VITE_API_BASE_URL: "http://api.test",
    },
  },
});
