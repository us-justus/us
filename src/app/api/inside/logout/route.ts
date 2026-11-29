import { NextResponse } from "next/server";
import {
  clearInsideCookieHeader,
  requireInsideAdmin,
} from "@/lib/inside/auth";
import { recordInsideAuditEventForVerifiedActor } from "@/lib/inside/audit";
import { verifySameOrigin } from "@/lib/inside/origin";
import { cookies } from "next/headers";
import { INSIDE_COOKIE } from "@/lib/inside/cookie";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { revocationExpiry } from "@/lib/inside/session-revocation";

/**
 * POST /api/inside/logout — revokes the current signed inside cookie and
 * clears it.
 *
 * Origin-vs-Host checked first so a foreign site cannot log an admin out
 * via credentialed cross-site POST (annoyance-grade CSRF, rejected with a
 * generic 403 before the cookie is touched).
 *
 * Revocation input is never trusted blindly: requireInsideAdmin() verifies
 * the signature, server-side expiry, live Supabase session, and current
 * admin membership before any row is written. A missing, forged, expired,
 * or already-revoked cookie only clears the cookie and writes nothing, so
 * an unauthenticated caller cannot grow the revocation table.
 *
 * The retention expiry is derived server-side from the signed cookie expiry
 * and capped at the session TTL (`revocationExpiry`), never accepted from
 * the client. The database also caps it defensively and purges expired rows
 * on every revocation.
 *
 * Audit ordering: the session must be revoked first, so the audit helper
 * cannot re-run the gate (it would see the revoked token). The route passes
 * the actor id it already verified through requireInsideAdmin() to
 * recordInsideAuditEventForVerifiedActor(), which re-checks admin_users
 * membership before inserting. Audit failure is best-effort: logout still
 * clears the cookie.
 */
export async function POST(req: Request) {
  if (!verifySameOrigin(req).ok) {
    return NextResponse.json({ error: "Not available." }, { status: 403 });
  }

  const gate = await requireInsideAdmin();
  if (!gate) {
    // No valid, signed, live admin session: idempotent clear only.
    const res = NextResponse.json({ ok: true });
    res.headers.append("Set-Cookie", clearInsideCookieHeader());
    return res;
  }

  const raw = (await cookies()).get(INSIDE_COOKIE)?.value;
  const exp = raw ? Number(raw.split(".")[1]) : Number.NaN;
  const expiresAt = revocationExpiry(exp, Date.now());
  if (!raw || !expiresAt) {
    // Defensive: the gate above already proved these properties.
    const res = NextResponse.json({ ok: true });
    res.headers.append("Set-Cookie", clearInsideCookieHeader());
    return res;
  }

  try {
    const service = createServiceRoleClient();
    const { error } = await service.rpc("revoke_inside_session", {
      p_token: raw,
      p_expires_at: expiresAt,
    });
    if (error) {
      return NextResponse.json(
        { error: "Could not end the admin session." },
        { status: 503 },
      );
    }
  } catch {
    return NextResponse.json(
      { error: "Could not end the admin session." },
      { status: 503 },
    );
  }

  // The session is now revoked, so a second gate check would fail. The
  // actor id is the one requireInsideAdmin() verified above; the helper
  // re-checks current admin membership before writing.
  try {
    const audited = await recordInsideAuditEventForVerifiedActor(
      gate.userId,
      "ADMIN_LOGOUT",
    );
    if (!audited.ok) {
      console.error("[inside] logout audit failed");
    }
  } catch {
    console.error("[inside] logout audit failed");
  }

  const res = NextResponse.json({ ok: true });
  res.headers.append("Set-Cookie", clearInsideCookieHeader());
  return res;
}
