import { defineConfig } from "vite";

const API = "https://api.project-dante.com";

export default defineConfig({
  server: {
    proxy: {
      // the site fetches these same-origin in dev (see API_BASE in store.ts);
      // the API's own CORS list allows localhost:5173, so proxying works
      "/builds": API,
      "/dump": API,
      "/corpus-log": API,
      "/rva-fn": API,
      "/pdb": API,
    },
  },
  worker: {
    format: "es",
  },
});
