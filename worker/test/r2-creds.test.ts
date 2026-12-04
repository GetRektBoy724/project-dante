import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { resolveR2S3Credentials } from "../scripts/r2-creds.js";

interface Reply {
  ok: boolean;
  json: () => Promise<unknown>;
}

function fetchStub(routes: Record<string, Reply>): { impl: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const impl = (async (input: string | URL | Request) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const reply = routes[url];
    if (!reply) return { ok: false, json: async () => ({}) };
    return reply;
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const OK = (body: unknown): Reply => ({ ok: true, json: async () => body });

describe("resolveR2S3Credentials", () => {
  it("returns explicit credentials without any network call", async () => {
    const { impl, calls } = fetchStub({});
    const creds = await resolveR2S3Credentials({
      fetchImpl: impl,
      env: {
        R2_ENDPOINT: "https://acc.r2.cloudflarestorage.com",
        R2_ACCESS_KEY_ID: "key",
        R2_SECRET_ACCESS_KEY: "secret",
        CLOUDFLARE_API_TOKEN: "ignored",
      },
    });
    expect(creds).toEqual({
      endpoint: "https://acc.r2.cloudflarestorage.com",
      accessKeyId: "key",
      secretAccessKey: "secret",
    });
    expect(calls).toEqual([]);
  });

  it("derives the S3 pair from CLOUDFLARE_API_TOKEN (token id + SHA-256 hex)", async () => {
    const token = "cf-api-token-value";
    const { impl } = fetchStub({
      "https://api.cloudflare.com/client/v4/accounts": OK({ result: [{ id: "acc123" }] }),
      "https://api.cloudflare.com/client/v4/accounts/acc123/tokens/verify": OK({ result: { id: "tok456" } }),
    });
    const creds = await resolveR2S3Credentials({ fetchImpl: impl, env: { CLOUDFLARE_API_TOKEN: token } });
    expect(creds).toEqual({
      endpoint: "https://acc123.r2.cloudflarestorage.com",
      accessKeyId: "tok456",
      secretAccessKey: createHash("sha256").update(token).digest("hex"),
    });
  });

  it("falls back to /user/tokens/verify when the account-scoped verify fails", async () => {
    const { impl } = fetchStub({
      "https://api.cloudflare.com/client/v4/accounts": OK({ result: [{ id: "acc123" }] }),
      "https://api.cloudflare.com/client/v4/user/tokens/verify": OK({ result: { id: "tokUser" } }),
    });
    const creds = await resolveR2S3Credentials({
      fetchImpl: impl,
      env: { CLOUDFLARE_API_TOKEN: "t" },
    });
    expect(creds?.accessKeyId).toBe("tokUser");
  });

  it("returns null when nothing is configured", async () => {
    const { impl } = fetchStub({});
    expect(await resolveR2S3Credentials({ fetchImpl: impl, env: {} })).toBeNull();
  });

  it("returns null when the token cannot list accounts", async () => {
    const { impl } = fetchStub({});
    expect(await resolveR2S3Credentials({ fetchImpl: impl, env: { CLOUDFLARE_API_TOKEN: "t" } })).toBeNull();
  });
});
