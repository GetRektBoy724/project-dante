import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: {
      // the live API predates /corpus-log; in dev, the two log routes fall
      // back to the local stub (node /tmp/opencode/dante-stub.mjs) so
      // /changelog works before the next deploy
      "/corpus-log": "http://localhost:8899",
      "/builds": "http://localhost:8899",
    },
  },
});
