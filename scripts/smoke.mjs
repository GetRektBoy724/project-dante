#!/usr/bin/env node
/**
 * Browser smoke test: the user journeys the curl-based monitor cannot see.
 *
 * The monitor probes HTTP contracts; this drives a real Chromium through the
 * SPA — bundle evaluation, client-side brotli decode, routing, binary
 * threading — the exact surfaces where "works in curl, broken in the
 * browser" bugs live (the CF Content-Encoding strip shipped precisely this
 * way).
 *
 * Every journey here has broken at least once in production:
 *   - build pages       (the brotli decode bug: every build page 404ed)
 *   - binary carryover  (the chooser wiring; a version that exists in two
 *                        binaries silently resolving to the wrong one)
 *   - symbol pages      (the RVA index per-binary lookup)
 *   - diff/timeline     (the tools pages' data paths)
 *
 * Runs from CI after every site deploy and from monitor.yml on schedule:
 *   node scripts/smoke.mjs
 *
 * Environment:
 *   DANTE_SITE   site origin (default: production)
 *   SMOKE_BINARY a non-default binary present in the index (default: win32k.sys)
 */
import process from "node:process";
import { fileURLToPath } from "node:url";

const SITE = (process.env.DANTE_SITE ?? "https://project-dante.com").replace(/\/$/, "");
const BINARY = process.env.SMOKE_BINARY ?? "win32k.sys";

const failures = [];

function record(ok, label, detail) {
  const tag = ok ? "ok " : "FAIL";
  console.log(`${tag.padEnd(5)} ${label}${detail ? " — " + detail : ""}`);
  if (!ok) failures.push(label);
}

/** Resolves playwright-core lazily so local runs without it fail loudly. */
async function launch() {
  const { chromium } = await import("playwright-core");
  // CI installs the browser through the playwright-core package; local runs
  // may point CHROME at a system chromium
  const executablePath = process.env.CHROME;
  return chromium.launch(
    executablePath ? { executablePath, headless: true } : { headless: true },
  );
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function runJourneys(browser) {
  failures.length = 0;
  const page = await browser.newPage();
  // the page's own context: the /inspect journey cuts the network on it
  const context = page.context();
  page.setDefaultTimeout(30_000);

  // surface console/page errors as context for failures
  const pageErrors = [];
  page.on("pageerror", (e) => pageErrors.push(String(e).slice(0, 200)));

  const text = (sel) => page.locator(sel).first().textContent().catch(() => null);
  const present = (sel) => page.locator(sel).first().count().then((n) => n > 0);
  const p_url = (pg) => pg.url();

  // ---- journey 1: the corpus index and binary tabs ----------------------
  await page.goto(`${SITE}/`, { waitUntil: "networkidle" });
  record(await present("nav a") && (await text("#app h2"))?.includes("builds"), "home renders the build list", await text("#app h2") ?? "");
  const tabs = (await text("#app .seg")) ?? "";
  record(tabs.includes(BINARY), "binary segmented control lists the non-default binary", tabs.slice(0, 90));
  // the newest kernel build is the home page's first row — the corpus grows,
  // the smoke follows it instead of pinning a build that ages out of the tip
  const newestHref = await page.locator("#app tbody tr a").first().getAttribute("href");
  const NEWEST = newestHref?.match(/\/build\/([^?]+)/)?.[1] ?? null;
  record(NEWEST != null, "newest kernel build resolved from the index", NEWEST ?? newestHref ?? "none");

  // ---- journey 2: a kernel build page (client brotli decode) -------------
  await page.goto(`${SITE}/build/${NEWEST}`, { waitUntil: "networkidle" });
  await sleep(500);
  const buildH2 = (await text("#app h2")) ?? "";
  const buildMeta = (await text("#app .meta")) ?? "";
  record(buildH2.includes(NEWEST) && /types/.test(buildMeta), "newest build page decodes and renders", `${buildH2} | ${buildMeta}`.slice(0, 90));
  const typeCount = await page.locator("#app tbody tr").count();
  record(typeCount >= 100, "build page lists its types (first page)", `${typeCount} rows`);

  // ---- journey 3: a type page (fields table + rendered C) ----------------
  await page.locator("#app tbody tr a").first().click();
  await page.waitForLoadState("networkidle");
  await sleep(500);
  const typeH2 = (await text("#app h2")) ?? "";
  record(typeH2.length > 1 && !typeH2.includes("did not load"), "type page renders", typeH2.slice(0, 70));
  record(await present("#app pre"), "type page shows rendered C");

  // ---- journey 4: binary threading through the second binary ------------
  await page.goto(`${SITE}/?binary=${encodeURIComponent(BINARY)}`, { waitUntil: "networkidle" });
  await sleep(500);
  const binMeta = (await text("#app .meta")) ?? "";
  record(binMeta.includes(BINARY), "binary tab filters the build list", binMeta.slice(0, 70));
  const firstBuild = await page.locator("#app tbody tr a").first().getAttribute("href");
  record(firstBuild?.includes("binary=") ?? false, "build links carry the binary", firstBuild ?? "");

  if (firstBuild) {
    await page.goto(`${SITE}${firstBuild}`, { waitUntil: "networkidle" });
    await sleep(800);
    const wbMeta = (await text("#app .meta")) ?? "";
    record(wbMeta.includes(BINARY), "the second binary's build page renders", wbMeta.slice(0, 70));

    // symbols for that build — binary must survive this hop too
    const symHref = await page.locator('#app a[href*="/symbols/"]').first().getAttribute("href");
    record(symHref?.includes("binary=") ?? false, "symbols link carries the binary", symHref ?? "");
    if (symHref) {
      await page.goto(`${SITE}${symHref}`, { waitUntil: "networkidle" });
      await sleep(800);
      const symMeta = (await text("#app .meta")) ?? "";
      record(symMeta.includes(BINARY) && /symbols/.test(symMeta), "symbols page renders for the second binary", symMeta.slice(0, 70));
      const symRows = await page.locator("#app tbody tr").count();
      record(symRows > 0, "symbols page lists rows", `${symRows} rows`);
      const firstName = (await page.locator("#app tbody tr a").first().textContent()) ?? "";
      record(!/^__|@@/.test(firstName), "symbols list is de-noised by default (no compiler-generated rows on page 1)", firstName.slice(0, 50));
    }
  }

  // ---- journey 5: the arm64 arch dimension -------------------------------
  // arm64 is reached through explicit arch links; its newest build must
  // render through the same brotli decode path as the kernel's x64 one
  await page.goto(`${SITE}/?arch=arm64`, { waitUntil: "networkidle" });
  await sleep(600);
  const armMeta = (await text("#app .meta")) ?? "";
  record(armMeta.includes("arm64"), "arch tab filters the build list to arm64", armMeta.slice(0, 70));
  // home carries two segmented controls (binary, arch); the arch one is the second
  const armSeg = await page.locator("#app .seg").allTextContents();
  const archSeg = armSeg.find((s) => s.includes("arm64")) ?? "";
  record(archSeg.includes("x64") && archSeg.includes("arm64"), "arch segmented control offers both arches", archSeg.slice(0, 60));
  const armBuild = await page.locator("#app tbody tr a").first().getAttribute("href");
  record(armBuild?.includes("arch=" + "arm64") ?? false, "arm64 build links carry the arch", armBuild ?? "");

  // the cascade's binary pick must persist: choosing win32k.sys narrows the
  // versions (regression: a redraw-on-own-change reset the pick to the kernel)
  await page.goto(`${SITE}/`, { waitUntil: "networkidle" });
  await page.selectOption("#d-binary", BINARY);
  await page.waitForTimeout(300);
  const pickedBack = await page.locator("#d-binary").inputValue();
  record(pickedBack === BINARY, "descent binary pick persists after change", pickedBack);
  const cascadeVersions = await page.locator("#d-version option").count();
  record(cascadeVersions < 400, "descent versions narrowed to the picked binary", `${cascadeVersions} versions`);
  await page.click("#d-types");
  await page.waitForTimeout(1200);
  const cascadeUrl = p_url(page);
  record(cascadeUrl.includes(BINARY), "descent browses the picked binary", cascadeUrl.slice(0, 80));

  if (armBuild) {
    await page.goto(`${SITE}${armBuild}`, { waitUntil: "networkidle" });
    await sleep(800);
    const abMeta = (await text("#app .meta")) ?? "";
    record(abMeta.includes("arm64") && !abMeta.includes("did not load"), "an arm64 build page decodes and renders", abMeta.slice(0, 80));
    const armRows = await page.locator("#app tbody tr").count();
    record(armRows > 0, "arm64 build lists its types", `${armRows} rows`);
  }

  // ---- journey 6: a symbol page (per-binary RVA index) -------------------
  await page.goto(`${SITE}/symbol/PsActiveProcessHead`, { waitUntil: "networkidle" });
  await sleep(800);
  const psH2 = (await text("#app h2")) ?? "";
  const psMeta = (await text("#app .meta")) ?? "";
  record(psH2.includes("PsActiveProcessHead") && psMeta.includes("ntoskrnl.exe"), "symbol page renders from the RVA index", `${psH2} | ${psMeta}`.slice(0, 90));
  record(await present("#app tbody"), "symbol page shows its run history");

  // ---- journey 7: the tools ------------------------------------------------
  await page.goto(`${SITE}/diff`, { waitUntil: "networkidle" });
  await sleep(2500);
  record(await present("#from") && await present("#to"), "diff controls render");
  record(await present("#result") && !((await text("#result")) ?? "").includes("loading"), "diff computes a result", ((await text("#result")) ?? "").slice(0, 60) ?? "");

  await page.goto(`${SITE}/timeline`, { waitUntil: "networkidle" });
  await sleep(3500);
  const tlResult = (await text("#tresult")) ?? "";
  record(!tlResult.includes("loading") && tlResult.length > 10, "timeline computes over the default range", tlResult.slice(0, 60));

  // ---- journey 6: /inspect — a local PDB parse, offline ----------------
  // The file goes in through a file input: pushing its bytes through the
  // automation bridge took over 30 s on its own and made a half-second parse
  // look like it blew the budget.
  await page.goto(`${SITE}/inspect`, { waitUntil: "networkidle" });
  const fixture = fileURLToPath(new URL("../shared/test/fixtures/pdb/03459a542f8a.pdb", import.meta.url));
  // the "not corpus validated" badge is on the page from the start, so a
  // result is only reached once the reading line is gone and types are listed
  const parsed = () => page.waitForFunction(
    () => !/reading /i.test(document.body.textContent ?? "") && document.querySelectorAll("#app tbody tr").length > 0,
    null, { timeout: 60_000 },
  );
  // one fresh input per parse: setting the same path on a used input fires no change
  const dropFile = async () => {
    await page.evaluate(() => {
      const input = document.createElement("input");
      input.type = "file";
      input.id = "smoke-file";
      input.addEventListener("change", () => {
        const dt = new DataTransfer();
        dt.items.add(input.files[0]);
        document.querySelector("#drop")?.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      });
      document.body.appendChild(input);
    });
    await page.setInputFiles("#smoke-file", fixture);
    await page.evaluate(() => document.querySelector("#smoke-file")?.remove());
  };

  // The page downloads the wasm decoder on its FIRST parse and keeps it, so
  // the first (online) parse only warms it; the offline parse that follows is
  // the real test of whether parsing itself needs the network.
  let inspectError = null;
  try { await dropFile(); await parsed(); } catch (e) { inspectError = e.message; }
  const onlineBody = (await text("#app")) ?? "";
  record(inspectError === null && /what this file is/i.test(onlineBody), "a dropped PDB parses and is identified", inspectError ?? onlineBody.replace(/\s+/g, " ").slice(0, 80));

  // Count the fetches the page itself starts, which an offline context does
  // not suppress: counting only network events would pass trivially offline.
  await page.evaluate(() => {
    window.__fetches = 0;
    const original = window.fetch;
    window.fetch = (...args) => { window.__fetches++; return original(...args); };
  });
  await context.setOffline(true);
  let offlineError = null;
  try { await dropFile(); await parsed(); } catch (e) { offlineError = e.message; } finally {
    await context.setOffline(false);
  }
  const fetchesWhileOffline = await page.evaluate(() => window.__fetches);
  record(offlineError === null, "a second PDB parses with the network cut", offlineError ?? "parsed");
  record(fetchesWhileOffline === 0, "the offline parse started zero fetches", `${fetchesWhileOffline} fetch(es)`);

  record(pageErrors.length === 0, "no uncaught page errors", pageErrors.slice(0, 2).join(" | ") || "none");
}

async function main() {
  const browser = await launch().catch((e) => {
    console.error(`smoke: cannot launch a browser — ${e.message}`);
    process.exit(1);
  });

  // Cloudflare Pages' deploy returns before every edge PoP has the new
  // bundle; a smoke run inside that window saw a stale/mixed site where
  // binary= filtering didn't answer (the redesign merge's first CI run
  // failed five assertions that passed minutes later). One settled retry
  // on failure covers the race without masking real regressions: a run
  // that fails twice is still red.
  await runJourneys(browser);
  if (failures.length > 0) {
    console.log(`\nsmoke: ${failures.length} failure(s) — retrying once after a settle (deploy propagation can lag the deploy step)`);
    await sleep(20_000);
    await runJourneys(browser);
  }

  await browser.close();

  if (failures.length > 0) {
    console.error(`\nsmoke: ${failures.length} failure(s): ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\nsmoke: all journeys passed");
}

main().catch((e) => {
  console.error(`smoke: crashed — ${e.message}`);
  process.exit(1);
});
