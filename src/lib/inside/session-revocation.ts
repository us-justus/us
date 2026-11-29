import { INSIDE_SESSION_TTL_MS } from "./cookie.ts";

/**
 * Server-side retention bound for a revoked inside session.
 *
 * The cookie's signed expiry is trustworthy, but a revocation row never
 * needs to outlive the session it revokes. Cap it at the current session
 * TTL so a malformed or unexpectedly long-lived cookie cannot create an
 * unbounded retention row.
 */
export const MAX_REVOCATION_TTL_MS = INSIDE_SESSION_TTL_MS;

export function revocationExpiry(
  cookieExp: number,
  now: number,
): string | null {
  if (!Number.isFinite(cookieExp) || cookieExp <= now) return null;
  return new Date(
    Math.min(cookieExp, now + MAX_REVOCATION_TTL_MS),
  ).toISOString();
}
