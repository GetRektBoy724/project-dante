import { z } from "zod";

/**
 * The ONE module that knows msdl.microsoft.com's symsrv path scheme.
 * If Microsoft changes it, this file is the blast radius.
 *
 * PE path:  {name}/{TIMESTAMP}{IMAGESIZE}/{name}
 * PDB path: {pdbName}/{GUID}{AGE}/{pdbName}
 */

const SYMSRV = "https://msdl.microsoft.com/download/symbols";

export interface SymsrvBudget {
  /** Max bytes per run across all downloads. */
  maxBytes: number;
  /** Max wall-clock ms per run. */
  maxMs: number;
  /** Max attempts per URL. */
  maxAttempts: number;
}

export const DEFAULT_BUDGET: SymsrvBudget = {
  maxBytes: 1_000_000_000,
  maxMs: 10 * 60_000,
  maxAttempts: 3,
};

export class BudgetExceededError extends Error {}

/**
 * The symbol server does not serve this artifact (404, or a 0-byte body).
 * This is a property of the build, not a defect in the pipeline: callers
 * must record it and move on, never treat it as a failed ingest.
 */
export class ArtifactUnavailableError extends Error {
  constructor(
    readonly url: string,
    readonly status: number,
  ) {
    super(`artifact unavailable (HTTP ${status}): ${url}`);
  }
}

export class SymsrvClient {
  private bytesUsed = 0;
  private readonly start = Date.now();

  constructor(
    private readonly budget: SymsrvBudget = DEFAULT_BUDGET,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  /** Exponential backoff; hard failure once the budget is exhausted. */
  async head(url: string): Promise<{ ok: boolean; status: number; bytes: Uint8Array }> {
    return this.attempt(url, "HEAD");
  }

  async get(url: string): Promise<Uint8Array> {
    const { ok, status, bytes } = await this.attempt(url, "GET");
    // A 4xx is the artifact's absence, not a transport fault: returning the
    // empty body here made the PE parser report "bad e_lfanew" and the
    // ingest treat a build Microsoft does not host as a pipeline failure.
    if (!ok) throw new ArtifactUnavailableError(url, status);
    return bytes;
  }

  private async attempt(url: string, method: "HEAD" | "GET"): Promise<{ ok: boolean; status: number; bytes: Uint8Array }> {
    let lastStatus = 0;
    for (let attempt = 1; attempt <= this.budget.maxAttempts; attempt++) {
      this.checkBudget(0);

      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method,
          redirect: "follow",
          headers: { "User-Agent": "project-dante/0.1 (+github)" },
        });
      } catch (e) {
        // network errors (connect timeouts, resets) back off like 5xx
        lastStatus = 0;
        if (attempt < this.budget.maxAttempts) {
          await this.sleep(500 * 2 ** (attempt - 1));
          continue;
        }
        throw new Error(`network failure fetching ${url}: ${(e as Error).message}`);
      }
      lastStatus = res.status;

      if (res.ok) {
        if (method === "GET") {
          const body = new Uint8Array(await res.arrayBuffer());
          this.checkBudget(body.byteLength);
          this.bytesUsed += body.byteLength;
          return { ok: true, status: res.status, bytes: body };
        }
        return { ok: true, status: res.status, bytes: new Uint8Array() };
      }

      // 4xx (except 429) won't improve with retries; 5xx/429 back off.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
      if (attempt < this.budget.maxAttempts) {
        await this.sleep(500 * 2 ** (attempt - 1));
      }
    }
    return { ok: false, status: lastStatus, bytes: new Uint8Array() };
  }

  private checkBudget(incomingBytes: number): void {
    if (this.bytesUsed + incomingBytes > this.budget.maxBytes) {
      throw new BudgetExceededError(
        `byte budget exceeded: ${this.bytesUsed + incomingBytes} > ${this.budget.maxBytes}`,
      );
    }
    if (Date.now() - this.start > this.budget.maxMs) {
      throw new BudgetExceededError("time budget exceeded");
    }
  }
}

export function peUrl(name: string, timestamp: number, imageSize: number): string {
  // Convention: timestamp hex uppercase, image-size hex lowercase
  // (matches msdl's own path form, e.g. .../EE8E2F4Fc7000/ntoskrnl.exe).
  return `${SYMSRV}/${name}/${timestamp.toString(16).toUpperCase()}${imageSize
    .toString(16)}/${name}`;
}

export function pdbUrl(pdbName: string, guid: string, age: number): string {
  return `${SYMSRV}/${pdbName}/${guid.replace(/-/g, "").toUpperCase()}${age}/${pdbName}`;
}

export const PdbDebugEntry = z.object({
  /** PDB name from the debug directory entry, e.g. "ntoskrnl.pdb". */
  pdbName: z.string(),
  /** RSDS GUID with dashes. */
  guid: z.string(),
  age: z.number().int().nonnegative(),
});
export type PdbDebugEntry = z.infer<typeof PdbDebugEntry>;
