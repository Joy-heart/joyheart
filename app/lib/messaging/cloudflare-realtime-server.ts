/**
 * Server-only Cloudflare Realtime transport.
 *
 * Never import this module from a Client Component. The SFU App Secret and
 * TURN key secret are used only in backend-to-Cloudflare requests.
 */
export type RealtimeEnvironment = {
  CLOUDFLARE_REALTIME_APP_ID?: string;
  CLOUDFLARE_REALTIME_APP_TOKEN?: string;
  TURN_TOKEN_ID?: string;
  TURN_TOKEN?: string;
};

export type CloudflareIceServer = {
  urls: string | string[];
  username?: string;
  credential?: string;
};

export type CloudflareTurnCredentials = {
  iceServers: CloudflareIceServer[];
};

const REALTIME_API = "https://rtc.live.cloudflare.com/v1";
const TURN_CREDENTIAL_TTL_SECONDS = 60 * 60 * 3;
const PROVIDER_REQUEST_TIMEOUT_MS = 25_000;

function required(value: string | undefined, name: string): string {
  if (!value || !value.trim()) throw new Error(`Missing server configuration: ${name}`);
  return value.trim();
}

async function cloudflareJson<T>(
  url: string,
  token: string,
  init: RequestInit,
  fetcher: typeof fetch,
): Promise<T> {
  const response = await fetcher(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      ...init.headers,
    },
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(PROVIDER_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    // Keep a bounded, redacted provider response in Worker logs only. Never
    // return this body to members or log authorization/session credentials.
    const rawBody = await response.text().catch(() => "");
    const safeBody = rawBody
      .replace(/("?(?:authorization|token|secret|credential|password|sessionid|session_id|sdp)"?\\s*[:=]\\s*")[^"]*"/gi, '$1[redacted]"')
      .replace(/Bearer\\s+[A-Za-z0-9._~-]+/gi, "Bearer [redacted]")
      .slice(0, 800);
    console.error("[JoyHeart calls] Cloudflare Realtime request failed", {
      method: init.method ?? "GET",
      httpStatus: response.status,
      responseBody: safeBody || "[empty response body]",
    });
    throw new Error(`Cloudflare Realtime request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

/** Generate expiring ICE credentials. Permanent TURN secrets never leave this module. */
export async function createTurnIceServers(
  env: RealtimeEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<CloudflareTurnCredentials> {
  const keyId = required(env.TURN_TOKEN_ID, "TURN_TOKEN_ID");
  const keySecret = required(env.TURN_TOKEN, "TURN_TOKEN");
  const result = await cloudflareJson<CloudflareTurnCredentials>(
    `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
    keySecret,
    {
      method: "POST",
      body: JSON.stringify({ ttl: TURN_CREDENTIAL_TTL_SECONDS }),
    },
    fetcher,
  );
  if (!Array.isArray(result.iceServers) || result.iceServers.length === 0) {
    throw new Error("Cloudflare TURN returned no ICE servers");
  }
  return result;
}

/** Authenticated SFU API helper. Call only after application-level authorization. */
export async function cloudflareSfuRequest<T>(
  path: string,
  init: RequestInit,
  env: RealtimeEnvironment = process.env,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const appId = required(env.CLOUDFLARE_REALTIME_APP_ID, "CLOUDFLARE_REALTIME_APP_ID");
  const appSecret = required(env.CLOUDFLARE_REALTIME_APP_TOKEN, "CLOUDFLARE_REALTIME_APP_TOKEN");
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("..")) {
    throw new Error("Invalid Realtime API path");
  }
  return cloudflareJson<T>(
    `${REALTIME_API}/apps/${encodeURIComponent(appId)}${path}`,
    appSecret,
    init,
    fetcher,
  );
}
