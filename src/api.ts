import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import type { RequestOptions as HTTPSOptions } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

const maxResponseBytes = 2 * 1024 * 1024;
const timeoutMs = 20_000;

export class APIError extends Error {}

function retryAdvice(value: string | undefined): string {
  const raw = value?.trim() ?? "";
  let seconds: number | undefined;
  if (/^\d+$/.test(raw)) seconds = Number(raw);
  else if (/^[A-Z][a-z]{2}, /.test(raw)) {
    const date = Date.parse(raw);
    if (Number.isFinite(date) && new Date(date).toUTCString() === raw) {
      seconds = Math.max(0, Math.ceil((date - Date.now()) / 1000));
    }
  }
  return seconds !== undefined && Number.isSafeInteger(seconds)
    ? ` Retry-After: ${seconds} seconds.`
    : "";
}

export interface RequestOptions {
  method?: "GET" | "POST";
  body?: unknown;
  idempotencyKey?: string;
}

export interface APIResponse {
  body: unknown;
  replayed: boolean;
}

export type APIRequest = (path: string, options?: RequestOptions) => Promise<APIResponse>;

function isPublicAddress(address: string): boolean {
  try {
    return ipaddr.process(address).range() === "unicast";
  } catch {
    return false;
  }
}

async function lookupAddresses(hostname: string): Promise<{ address: string; family: number }[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      lookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("DNS timeout")), 5000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createAPIRequest(
  env: NodeJS.ProcessEnv = process.env,
  dependencies: { resolve?: typeof lookupAddresses; send?: typeof httpsRequest } = {},
): APIRequest {
  return async (path, options = {}) => {
    const apiKey = env.ONECLICK_API_KEY?.trim();
    if (!apiKey) throw new APIError("Set ONECLICK_API_KEY in the MCP server environment before calling tools.");
    if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new APIError("ONECLICK_API_KEY must contain printable ASCII characters without spaces.");

    let url: URL;
    try {
      url = new URL(env.ONECLICK_BASE_URL || "https://oneclick-baas.com");
    } catch {
      throw new APIError("ONECLICK_BASE_URL must be a valid public HTTPS origin.");
    }
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new APIError("ONECLICK_BASE_URL must be a public HTTPS origin without credentials, path, query or fragment.");
    }
    const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
    let postgresHost = (env.POSTGRES_HOST || "").trim().toLowerCase().replace(/\.$/, "");
    if (postgresHost.includes("://")) {
      try {
        postgresHost = new URL(postgresHost).hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
      } catch {
        throw new APIError("POSTGRES_HOST is invalid.");
      }
    }
    if (hostname === "localhost" || hostname.endsWith(".localhost") || (postgresHost && hostname === postgresHost)) {
      throw new APIError("ONECLICK_BASE_URL cannot point to localhost or the internal PostgreSQL host.");
    }
    let addresses: { address: string; family: number }[];
    try {
      addresses = isIP(hostname) ? [{ address: hostname, family: isIP(hostname) }] : await (dependencies.resolve ?? lookupAddresses)(hostname);
    } catch {
      throw new APIError("ONECLICK_BASE_URL DNS lookup failed.");
    }
    const address = addresses[0];
    if (!address || addresses.some((item) => !isPublicAddress(item.address))) {
      throw new APIError("ONECLICK_BASE_URL must resolve only to public IP addresses.");
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${apiKey}`, Accept: "application/json" };
    const body = options.body === undefined ? undefined : JSON.stringify(options.body);
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (options.idempotencyKey !== undefined) headers["Idempotency-Key"] = options.idempotencyKey;

    return await new Promise<APIResponse>((resolve, reject) => {
      const requestOptions: HTTPSOptions = {
        protocol: "https:",
        hostname,
        port: url.port || "443",
        family: address.family,
        path,
        method: options.method ?? "GET",
        headers,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      };
      const req = (dependencies.send ?? httpsRequest)(requestOptions, (res) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          res.resume();
          if (status === 429 || status === 503) {
            const reason = status === 429 ? "Request limit reached. Check the project quota." : "Service unavailable.";
            const advice = retryAdvice(res.headers["retry-after"]);
            const caution = options.method === "POST"
              ? " The operation may have taken effect. Verify its outcome before resubmitting."
              : " Avoid immediate retries.";
            reject(new APIError(`OneClick API returned HTTP ${status}. ${reason}${advice}${caution}`));
            return;
          }
          if (status === 401) {
            reject(new APIError("OneClick API returned HTTP 401. Check that ONECLICK_API_KEY is the active project API key and the project and subscription are active."));
            return;
          }
          if (status === 403) {
            reject(new APIError("OneClick API returned HTTP 403. The project API key may not permit this operation."));
            return;
          }
          reject(new APIError(`OneClick API returned HTTP ${status}.${options.method === "POST" && status >= 500 ? " The operation may have taken effect." : ""}`));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxResponseBytes) {
            res.destroy();
            reject(new APIError("OneClick API response exceeded the size limit."));
          } else {
            chunks.push(chunk);
          }
        });
        res.on("error", () => reject(new APIError("Could not read the OneClick API response.")));
        res.on("end", () => {
          try {
            const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            resolve({ body: parsed, replayed: res.headers["idempotency-replayed"] === "true" });
          } catch {
            reject(new APIError("OneClick API returned invalid JSON."));
          }
        });
      });
      const timer = setTimeout(() => req.destroy(new Error("timeout")), timeoutMs);
      req.on("close", () => clearTimeout(timer));
      req.on("error", () => reject(new APIError("OneClick API request failed or timed out; a write may have taken effect.")));
      req.end(body);
    });
  };
}
