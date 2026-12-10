import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "jsdom",
    // in game a page is served from https://cfx-nui-<resource>/
    environmentOptions: { jsdom: { url: "https://cfx-nui-test-resource/index.html" } },
  },
});
