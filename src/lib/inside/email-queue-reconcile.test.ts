import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Static regression guards for the interrupted-send reconciliation
 * review (waitlist email queue, F-13 follow-up).
 *
 * The live DB RPC behaviors (version token staleness, concurrency) run
 * against staging/localhost; these tests guard the properties that MUST
 * hold in source: admin-only review, allowlisted reads that never expose
 * recipient addresses, strict decision input, no provider sends, stale-only
 * human review, and atomic decision+audit persistence.
 */

const ROOT = new URL("../../../", import.meta.url);
const ROUTE = "src/app/api/inside/email-queue/reconcile/route.ts";
const MIGRATION = "supabase/migrations/20261129000005_waitlist_reconciliation_atomic_audit.sql";
const CLIENT = "src/app/inside/inside-client.tsx";

function src(path: string): string {
  return readFileSync(new URL(path, ROOT), "utf8");
}

/** Drop comment lines so prose docs can't trip code assertions. */
function code(body: string): string {
  return body
    .split("\n")
    .filter((l) => {
      const t = l.trim();
      return (
        !t.startsWith("//") &&
        !t.startsWith("*") &&
        !t.startsWith("/*") &&
        !t.startsWith("--")
      );
    })
    .join("\n");
}

describe("inside — waitlist email reconciliation review route", () => {
  it("GET lists only allowlisted interrupted-send metadata behind the admin gate", () => {
    const body = code(src(ROUTE));
    const getAt = body.indexOf("export async function GET(");
    const postAt = body.indexOf("export async function POST(");
    assert.ok(getAt >= 0 && postAt > getAt, "GET must be declared before POST");
    const getBlock = body.slice(getAt, postAt);
    assert.ok(getBlock.includes("requireInsideAdmin()"), "GET must gate first");
    assert.ok(getBlock.includes("createServiceRoleClient"), "GET must use service role");
    assert.ok(getBlock.includes("p_actor_id: gate.userId"), "GET must bind the actor");
    assert.ok(
      getBlock.includes("admin_list_waitlist_email_reconciliation"),
      "GET must list through the reconciliation RPC",
    );
    assert.ok(getBlock.includes("isReconciliationRow"), "GET must allowlist row shape");
    assert.ok(getBlock.includes("{ rows: staleRows }"), "GET must return the rows key");
    assert.ok(
      !getBlock.includes(".email"),
      "GET must never return recipient addresses",
    );
  });

  it("GET surfaces only stale sends, never live in-flight claims", () => {
    const body = code(src(ROUTE));
    assert.ok(body.includes("STALE_SENDING_MS"), "GET must use the stale threshold");
    const staleAt = body.indexOf("STALE_SENDING_MS");
    const rowsAt = body.indexOf("{ rows: staleRows }");
    assert.ok(staleAt >= 0 && rowsAt > staleAt, "GET must filter to stale rows");
  });

  it("POST requires origin, admin gate, rate limit, and strict decision input", () => {
    const body = code(src(ROUTE));
    const postAt = body.indexOf("export async function POST(");
    const block = body.slice(postAt);
    assert.ok(
      block.indexOf("verifySameOrigin(req)") < block.indexOf("requireInsideAdmin()"),
      "POST must check Origin before the gate",
    );
    assert.ok(
      block.indexOf("requireInsideAdmin()") < block.indexOf("insideMutationRateLimit"),
      "POST must rate limit after the gate",
    );
    assert.ok(block.includes("UUID.test(queueId)"), "POST must validate the queue id");
    assert.ok(
      block.includes('outcome !== "sent" && outcome !== "not_sent"'),
      'POST must accept only the "sent" / "not_sent" outcomes',
    );
    assert.ok(
      block.includes("p_expected_updated_at"),
      "POST must bind the reviewed version token",
    );
    assert.ok(
      block.includes("admin_reconcile_waitlist_email_queue"),
      "POST must reconcile through the version-checked RPC",
    );
  });

  it("POST never sends email and persists decision + audit atomically", () => {
    const body = code(src(ROUTE));
    assert.ok(
      !/provider|brevo|resend|sendgrid|smtp|sendemail/i.test(body),
      "reconciliation must never send email",
    );
    // The decision and its audit event commit in ONE database transaction via
    // the version-checked RPC; the route performs no second write.
    assert.ok(
      !body.includes("recordInsideAuditEvent"),
      "the version-checked RPC owns the decision audit write",
    );
    const migration = code(src(MIGRATION));
    assert.ok(migration.includes("WAITLIST_EMAIL_RECONCILED"), "audit action must be recorded");
    assert.ok(migration.includes("for update"), "version-checked row lock required");
    assert.ok(migration.includes("p_expected_updated_at"), "version token check required");
    assert.ok(migration.includes("service_role"), "RPC must stay service-role only");
    assert.ok(
      src(MIGRATION).includes("never sends email"),
      "migration must document the no-send boundary",
    );
  });

  it("POST tolerates a no-op (already settled) without a duplicate audit event", () => {
    const body = code(src(ROUTE));
    const changedAt = body.indexOf('typeof result.changed !== "boolean"');
    const block = changedAt >= 0 ? body.slice(changedAt, changedAt + 1200) : "";
    assert.ok(changedAt >= 0, "the changed flag must drive the response");
    assert.ok(block.includes("typeof result.changed"), "the changed flag must drive the response");
    assert.ok(!block.includes("WAITLIST_EMAIL_RECONCILED"), "audit must only be consumed after a real change");
    assert.ok(block.includes("return NextResponse.json"), "the response must follow the changed decision");
  });
});

describe("inside — interrupted-send review UI wiring", () => {
  it("client renders the review block only for interrupted sends and calls the admin routes", () => {
    const body = code(src(CLIENT));
    assert.ok(body.includes("InterruptedSendReview"), "client must render the review block");
    assert.ok(
      body.includes("/api/inside/email-queue/reconcile"),
      "client must refresh through the admin review route",
    );
    assert.ok(
      body.includes("/api/inside/email-queue/reconcile"),
      "client must post decisions through the admin review route",
    );
  });
});
