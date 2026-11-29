const SUPABASE_ORIGIN_ERROR =
  "NEXT_PUBLIC_SUPABASE_URL must be an absolute HTTPS origin (HTTP is allowed only for loopback development)";

/**
 * Loopback hosts accepted for the documented local Supabase stack
 * (`http://127.0.0.1:54321`). Everything else must be HTTPS: this is a
 * build/config-time value, never user input, and a remote HTTP origin must
 * never enter the CSP.
 */
const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase());
}

export function parseSupabaseOrigin(
  value: string | undefined,
  allowLocalHttp = false,
): string {
  if (!value) throw new Error(SUPABASE_ORIGIN_ERROR);
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(SUPABASE_ORIGIN_ERROR);
  }
  const localHttp =
    allowLocalHttp && url.protocol === "http:" && isLoopbackHost(url.hostname);
  if (
    (url.protocol !== "https:" && !localHttp) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(SUPABASE_ORIGIN_ERROR);
  }
  return url.origin;
}

export function buildReportOnlyCsp(supabaseOrigin: string): string {
  // Supabase Realtime uses a WebSocket at the same host. Derive it from the
  // already-validated origin instead of accepting a second config value;
  // HTTPS maps to WSS, local HTTP maps to WS.
  const realtimeOrigin = supabaseOrigin
    .replace(/^https:/, "wss:")
    .replace(/^http:/, "ws:");
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: " + supabaseOrigin,
    "font-src 'self'",
    "connect-src 'self' " + supabaseOrigin + " " + realtimeOrigin,
  ].join("; ");
}
