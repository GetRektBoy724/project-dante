import { AwsClient } from "aws4fetch";

/**
 * S3-compatible bulk PUT for R2.
 *
 * The corpus mirror uses `wrangler r2 object put` per object, which spawns a
 * process (1.5–4 s) for every write — fine for ~1,100 bundles, impossible for
 * ~79,000 symbol objects (33–88 h). This talks to R2's S3 endpoint directly
 * with bounded concurrency and per-object retry.
 */

export interface BulkPutJob {
  key: string;
  body: Uint8Array;
  contentType?: string;
  contentEncoding?: string;
}

export interface BulkPutOptions {
  /** R2 S3 endpoint, e.g. https://<account-id>.r2.cloudflarestorage.com */
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  concurrency?: number;
  attempts?: number;
  /** Called after each successful PUT — the only place progress may be recorded. */
  onPushed?: (key: string) => void;
}

export interface BulkPutResult {
  pushed: number;
  failed: Array<{ key: string; error: string }>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryable(status: number): boolean {
  return status === 0 || status === 429 || status >= 500;
}

export async function bulkPut(jobs: BulkPutJob[], opts: BulkPutOptions): Promise<BulkPutResult> {
  const client = new AwsClient({
    accessKeyId: opts.accessKeyId,
    secretAccessKey: opts.secretAccessKey,
    service: "s3",
    region: "auto",
  });
  const concurrency = Math.max(1, Math.min(opts.concurrency ?? 32, jobs.length || 1));
  const attempts = Math.max(1, opts.attempts ?? 4);
  const base = opts.endpoint.replace(/\/+$/, "");
  const result: BulkPutResult = { pushed: 0, failed: [] };
  let next = 0;

  const worker = async (): Promise<void> => {
    for (;;) {
      const job = jobs[next++];
      if (!job) return;
      let lastError = "";
      for (let attempt = 1; attempt <= attempts; attempt++) {
        let status = 0;
        try {
          const res = await client.fetch(`${base}/${opts.bucket}/${job.key}`, {
            method: "PUT",
            headers: {
              "content-type": job.contentType ?? "application/octet-stream",
              ...(job.contentEncoding ? { "content-encoding": job.contentEncoding } : {}),
            },
            body: job.body,
          });
          status = res.status;
          if (res.ok) {
            lastError = "";
            break;
          }
          lastError = `HTTP ${status}: ${(await res.text()).slice(0, 200)}`;
          if (!isRetryable(status)) break;
        } catch (e) {
          lastError = e instanceof Error ? e.message : String(e);
        }
        if (attempt < attempts) await sleep(500 * 2 ** (attempt - 1));
      }
      if (lastError) {
        result.failed.push({ key: job.key, error: lastError });
      } else {
        result.pushed++;
        opts.onPushed?.(job.key);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));
  return result;
}
