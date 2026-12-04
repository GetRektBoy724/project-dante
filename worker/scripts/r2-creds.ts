import { createHash } from "node:crypto";

/**
 * Resolves R2 S3 credentials for the bulk pusher.
 *
 * Precedence: explicit R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY / R2_ENDPOINT
 * (a dashboard-minted R2 token), else derivation from the CI's existing
 * CLOUDFLARE_API_TOKEN — an API token's S3 pair is (token id, SHA-256 hex of
 * the token value), so the pipeline needs no extra secrets. Returns null when
 * neither is available; callers skip the bulk step rather than fail.
 */

export interface R2S3Credentials {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
}

export interface ResolveOptions {
  fetchImpl?: typeof fetch;
  env?: Record<string, string | undefined>;
}

interface CfEnvelope<T> {
  success?: boolean;
  result?: T;
}

const API = "https://api.cloudflare.com/client/v4";

export async function resolveR2S3Credentials(opts: ResolveOptions = {}): Promise<R2S3Credentials | null> {
  const env = opts.env ?? process.env;
  const fetchImpl = opts.fetchImpl ?? fetch;

  const explicitEndpoint = env.R2_ENDPOINT;
  const explicitKey = env.R2_ACCESS_KEY_ID;
  const explicitSecret = env.R2_SECRET_ACCESS_KEY;
  if (explicitEndpoint && explicitKey && explicitSecret) {
    return { endpoint: explicitEndpoint, accessKeyId: explicitKey, secretAccessKey: explicitSecret };
  }

  const token = env.CLOUDFLARE_API_TOKEN;
  if (!token) return null;
  const headers = { Authorization: `Bearer ${token}` };

  let accountId = env.R2_ACCOUNT_ID ?? env.CLOUDFLARE_ACCOUNT_ID ?? "";
  if (!accountId) {
    const res = await fetchImpl(`${API}/accounts`, { headers });
    if (!res.ok) return null;
    const body = (await res.json()) as CfEnvelope<Array<{ id: string }>>;
    accountId = body.result?.[0]?.id ?? "";
  }
  if (!accountId) return null;

  let tokenId = "";
  for (const url of [
    `${API}/accounts/${accountId}/tokens/verify`,
    `${API}/user/tokens/verify`,
  ]) {
    const res = await fetchImpl(url, { headers });
    if (!res.ok) continue;
    const body = (await res.json()) as CfEnvelope<{ id: string }>;
    if (body.result?.id) {
      tokenId = body.result.id;
      break;
    }
  }
  if (!tokenId) return null;

  return {
    endpoint: explicitEndpoint || `https://${accountId}.r2.cloudflarestorage.com`,
    accessKeyId: tokenId,
    secretAccessKey: createHash("sha256").update(token).digest("hex"),
  };
}
