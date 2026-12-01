// Deploys the built site to Cloudflare Pages via wrangler (OAuth locally,
// CLOUDFLARE_API_TOKEN in CI). Called by CI after the ingest job commits
// new corpus, and manually: pnpm --filter @dante/site exec node scripts/deploy.mjs
import { execSync } from "node:child_process";
import { join } from "node:path";

const dist = join(import.meta.dirname, "..", "..", "site", "dist");
const wrangler = join(import.meta.dirname, "..", "..", "worker", "node_modules", ".bin", "wrangler");
execSync(`"${wrangler}" pages deploy "${dist}" --project-name project-dante-site --branch main`, {
  stdio: "inherit",
});
console.log("site: deployed to https://project-dante-site.dante-worker.workers.dev");
