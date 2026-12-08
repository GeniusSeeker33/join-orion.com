import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "../../test-results/recruitment-ui",
  use: { baseURL: "http://127.0.0.1:5186" },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1 --port 5186 --strictPort",
    url: "http://127.0.0.1:5186",
    cwd: new URL("../../", import.meta.url).pathname,
    reuseExistingServer: false,
    env: {
      VITE_MARKETING_DEV_SUPABASE_URL: "https://ats-test.supabase.co",
      VITE_MARKETING_DEV_SUPABASE_PUBLISHABLE_KEY: "ats-test-key",
      VITE_SUPABASE_URL: "https://recruitment-test.supabase.co",
      VITE_SUPABASE_ANON_KEY: "recruitment-test-key",
    },
  },
});
