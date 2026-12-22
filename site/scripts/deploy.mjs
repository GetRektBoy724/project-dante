// Deploys the built site to Cloudflare Pages via wrangler (OAuth locally,
// CLOUDFLARE_API_TOKEN in CI). Called by CI after the ingest job commits
// new corpus, and manually: pnpm --filter @dante/site exec node scripts/deploy.mjs
import { execSync } from "node:child_process";
import { join } from "node:path";

const dist = join(import.meta.dirname, "..", "..", "site", "dist");
const wrangler = join(import.meta.dirname, "..", "..", "worker", "node_modules", ".bin", "wrangler");

// create the project if it does not exist yet (idempotent; first CI run with
// a fresh token may not see projects created under a different auth session)
try {
  execSync(`"${wrangler}" pages project list 2>/dev/null | grep -q project-dante-site`, { stdio: "pipe" });
} catch {
  execSync(`"${wrangler}" pages project create project-dante-site --production-branch main`, { stdio: "inherit" });
}

execSync(`"${wrangler}" pages deploy "${dist}" --project-name project-dante-site --branch main`, {
  stdio: "inherit",
});
// the site serves the custom apex domain (Pages custom domain, bound in the
// dashboard once); the pages.dev subdomain rides along with the project
console.log("site: deployed to https://project-dante.com (Cloudflare Pages)");
