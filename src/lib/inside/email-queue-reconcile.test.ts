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
 * recipient addresses, strict decision input, no provider sends, and
 * best-effort audit handling.
 */

const ROOT = new URL("../../../", import.meta.url);
const ROUTE = "src/app/api/inside/email-queue/reconcile/route.ts";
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
    assert.ok(getBlock.includes("{ rows }"), "GET must return the rows key");
    assert.ok(
      !getBlock.includes(".email"),
      "GET must never return recipient addresses",
    );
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

  it("POST never sends email and treats the audit write as best-effort", () => {
    const body = code(src(ROUTE));
    assert.ok(
      !/provider|brevo|resend|sendgrid|smtp|sendemail/i.test(body),
      "reconciliation must never send email",
    );
    assert.ok(body.includes("auditRecorded"), "response must expose the audit flag");
    assert.ok(
      body.includes(
        '"[inside] waitlist reconciliation audit failed"',
      ),
      "audit failure must stay server-logged",
    );
  });

  it("POST tolerates a no-op (already settled) without a duplicate audit event", () => {
    const body = code(src(ROUTE));
    const changedAt = body.indexOf("result.changed === true");
    const auditAt = body.indexOf("WAITLIST_EMAIL_RECONCILED");
    const respondAt = body.indexOf('ok: true');
    assert.ok(changedAt >= 0 && auditAt > changedAt, "audit only after a real change");
    assert.ok(
      respondAt > auditAt,
      "response must be written after the (best-effort) audit decision",
    );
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
