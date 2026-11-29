import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_REVOCATION_TTL_MS,
  revocationExpiry,
} from "./session-revocation.ts";

const ROOT = new URL("../../../", import.meta.url);
const LOGOUT = "src/app/api/inside/logout/route.ts";
const AUTH = "src/lib/inside/auth.ts";
const MIGRATION =
  "supabase/migrations/20261128000002_inside_session_revocation_hardening.sql";

function src(path: string): string {
  return readFileSync(new URL(path, ROOT), "utf8");
}

function code(body: string): string {
  return body
    .split("\n")
    .filter((line) => {
      const text = line.trim();
      return !text.startsWith("//") && !text.startsWith("*") && !text.startsWith("--");
    })
    .join("\n");
}

describe("inside logout — server-bounded revocation expiry", () => {
  it("keeps a cookie expiry inside the session TTL", () => {
    const now = Date.parse("2026-11-27T00:00:00Z");
    assert.equal(
      revocationExpiry(now + 60_000, now),
      new Date(now + 60_000).toISOString(),
    );
  });

  it("caps a longer expiry at the session TTL", () => {
    const now = Date.parse("2026-11-27T00:00:00Z");
    assert.equal(
      revocationExpiry(now + MAX_REVOCATION_TTL_MS * 10, now),
      new Date(now + MAX_REVOCATION_TTL_MS).toISOString(),
    );
  });

  it("refuses expired, missing, or non-numeric expiries", () => {
    const now = Date.parse("2026-11-27T00:00:00Z");
    assert.equal(revocationExpiry(now, now), null);
    assert.equal(revocationExpiry(now - 1, now), null);
    assert.equal(revocationExpiry(Number.NaN, now), null);
    assert.equal(revocationExpiry(Number.POSITIVE_INFINITY, now), null);
  });
});

describe("inside logout — route wiring", () => {
  it("verifies the signed admin session before writing a revocation", () => {
    const body = code(src(LOGOUT));
    assert.ok(body.includes("requireInsideAdmin()"));
    assert.ok(
      body.indexOf("requireInsideAdmin()") < body.indexOf('rpc("revoke_inside_session"'),
      "the gate must precede revocation",
    );
    assert.ok(body.includes("if (!gate)"), "invalid sessions must skip revocation");
  });

  it("derives retention server-side and never trusts the raw cookie expiry", () => {
    const body = code(src(LOGOUT));
    assert.ok(body.includes("revocationExpiry(exp, Date.now())"));
    assert.ok(!body.includes("p_expires_at: new Date("), "no raw cookie-derived Date");
    assert.ok(body.includes("p_expires_at: expiresAt"));
  });

  it("records the logout event after revocation with the verified actor", () => {
    const body = code(src(LOGOUT));
    assert.ok(body.includes("recordInsideAuditEventForVerifiedActor"));
    assert.ok(body.includes('"ADMIN_LOGOUT"'));
    assert.ok(
      body.indexOf('rpc("revoke_inside_session"') <
        body.indexOf("await recordInsideAuditEventForVerifiedActor"),
      "revocation must precede the post-revocation audit",
    );
    assert.ok(!body.includes('recordInsideAuditEvent("ADMIN_LOGOUT")'));
  });

  it("fails closed when revocation fails, but always clears an invalid cookie", () => {
    const body = code(src(LOGOUT));
    assert.ok(body.includes("Could not end the admin session."));
    assert.ok(body.includes("status: 503"));
    const failureAt = body.indexOf("Could not end the admin session.");
    const failureReturn = body.indexOf("return NextResponse.json", failureAt);
    const failureRegion = body.slice(failureAt, failureReturn);
    assert.ok(failureAt >= 0);
    assert.ok(
      !failureRegion.includes("clearInsideCookieHeader()"),
      "revocation failure must not clear the cookie",
    );
    const invalid = body.indexOf("if (!gate)");
    assert.ok(invalid >= 0);
    assert.ok(
      body.slice(invalid, invalid + 300).includes("clearInsideCookieHeader()"),
      "invalid sessions clear without touching the database",
    );
  });
});

describe("inside revocation — database hardening", () => {
  const migration = code(src(MIGRATION));

  it("purges expired rows and caps retention at 12 hours", () => {
    assert.match(
      migration,
      /delete from public\.inside_session_revocations\s+where expires_at <= now\(\)/i,
    );
    assert.match(migration, /now\(\) \+ interval '12 hours'/i);
    assert.match(migration, /v_expires_at <= now\(\)/i);
  });

  it("indexes the purge and keeps the table server-only", () => {
    assert.match(
      migration,
      /create index if not exists inside_session_revocations_expires_at_idx/i,
    );
    assert.match(migration, /revoke all on function public\.revoke_inside_session/i);
    assert.match(
      migration,
      /grant execute on function public\.revoke_inside_session\(text, timestamptz\) to service_role/i,
    );
  });

  it("removes the authenticated boolean oracle", () => {
    assert.match(
      migration,
      /revoke all on function public\.is_inside_session_revoked\(text\) from public, anon, authenticated/i,
    );
    assert.match(
      migration,
      /grant execute on function public\.is_inside_session_revoked\(text\) to service_role/i,
    );
    assert.doesNotMatch(
      migration,
      /grant execute on function public\.is_inside_session_revoked\(text\) to authenticated/i,
    );
  });

  it("drops the unused actor helper", () => {
    assert.match(
      migration,
      /drop function if exists public\.inside_admin_actor_ok\(uuid\)/i,
    );
  });

  it("the gate checks revocation with the service-role client", () => {
    const auth = code(src(AUTH));
    assert.ok(auth.includes("createServiceRoleClient"));
    assert.ok(auth.includes('service.rpc(\n    "is_inside_session_revoked"'));
    assert.ok(
      auth.indexOf("createServiceRoleClient") <
        auth.indexOf('"is_inside_session_revoked"'),
    );
  });
});
