import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { requireInsideAdmin } from "@/lib/inside/auth";
import { recordInsideAuditEvent } from "@/lib/inside/audit";
import { verifySameOrigin } from "@/lib/inside/origin";
import { insideMutationRateLimit } from "@/lib/inside/mutation-rate-limit";
import { readJsonBounded } from "@/lib/http/read-json-bounded";

/**
 * Explicit review for interrupted waitlist-email rows (F-13 follow-up).
 *
 * GET lists only queue metadata for rows left in SENDING: queue id,
 * updated_at, attempts, and a classified reason. Recipient addresses are
 * never selected or returned. The exact updated_at value is the version
 * token the admin must send back.
 *
 * POST records an explicit admin decision:
 *   - `sent`     -> SENT, only after the admin verified provider delivery;
 *   - `not_sent` -> FAILED/temporary, only after the admin verified no
 *                   delivery happened. A later explicit send may retry it.
 *
 * This route NEVER calls the email provider and never sends a message.
 * The database function locks the row and rejects a stale updated_at, so
 * two admins cannot overwrite each other. The audit event is best-effort:
 * the durable queue state is already committed and reverting it could
 * cause a duplicate delivery.
 */
const GENERIC = "Not available.";
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReconciliationRow = {
  queueId: string;
  updatedAt: string;
  attempts: number;
  reason: "unconfirmed" | "interrupted";
};

function isReconciliationRow(value: unknown): value is ReconciliationRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.queueId === "string" &&
    UUID.test(row.queueId) &&
    typeof row.updatedAt === "string" &&
    row.updatedAt.length > 0 &&
    row.updatedAt.length <= 64 &&
    Number.isFinite(Date.parse(row.updatedAt)) &&
    typeof row.attempts === "number" &&
    Number.isInteger(row.attempts) &&
    row.attempts >= 0 &&
    (row.reason === "unconfirmed" || row.reason === "interrupted")
  );
}

function rpcError(code?: string): NextResponse {
  if (code === "42501") {
    return NextResponse.json({ error: GENERIC }, { status: 403 });
  }
  if (code === "02000") {
    return NextResponse.json(
      { error: "That queue row no longer exists." },
      { status: 404 },
    );
  }
  if (code === "40001") {
    return NextResponse.json(
      { error: "That queue row changed during review. Refresh and check again." },
      { status: 409 },
    );
  }
  if (code === "22000") {
    return NextResponse.json(
      { error: "Invalid reconciliation decision." },
      { status: 400 },
    );
  }
  return NextResponse.json(
    { error: "Could not review interrupted sends." },
    { status: 500 },
  );
}

export async function GET() {
  const gate = await requireInsideAdmin();
  if (!gate) return NextResponse.json({ error: GENERIC }, { status: 403 });

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return NextResponse.json(
      { error: "Could not load interrupted sends." },
      { status: 500 },
    );
  }

  const { data, error } = await service.rpc(
    "admin_list_waitlist_email_reconciliation",
    { p_actor_id: gate.userId },
  );
  if (error) return rpcError(error.code);
  if (!Array.isArray(data)) {
    return NextResponse.json(
      { error: "Could not load interrupted sends." },
      { status: 500 },
    );
  }

  // Explicit allowlist: never serialize raw rows from a future SQL version.
  const rows = data.filter(isReconciliationRow).map((row) => ({
    queueId: row.queueId,
    updatedAt: row.updatedAt,
    attempts: row.attempts,
    reason: row.reason,
  }));
  if (rows.length !== data.length) {
    return NextResponse.json(
      { error: "Could not load interrupted sends." },
      { status: 500 },
    );
  }

  return NextResponse.json({ rows });
}

export async function POST(req: Request) {
  if (!verifySameOrigin(req).ok) {
    return NextResponse.json({ error: GENERIC }, { status: 403 });
  }
  const gate = await requireInsideAdmin();
  if (!gate) return NextResponse.json({ error: GENERIC }, { status: 403 });
  const rate = await insideMutationRateLimit(req, gate.userId);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: GENERIC },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSeconds ?? 60) } },
    );
  }

  const parsed = await readJsonBounded<Record<string, unknown>>(req, 16_384);
  if (!parsed) {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }
  const { queueId, outcome, expectedUpdatedAt } = parsed as {
    queueId?: unknown;
    outcome?: unknown;
    expectedUpdatedAt?: unknown;
  };
  if (typeof queueId !== "string" || !UUID.test(queueId)) {
    return NextResponse.json({ error: "Pass a valid queue id." }, { status: 400 });
  }
  if (outcome !== "sent" && outcome !== "not_sent") {
    return NextResponse.json(
      { error: 'Pass outcome as "sent" or "not_sent".' },
      { status: 400 },
    );
  }
  if (
    typeof expectedUpdatedAt !== "string" ||
    expectedUpdatedAt.length === 0 ||
    expectedUpdatedAt.length > 64 ||
    !Number.isFinite(Date.parse(expectedUpdatedAt))
  ) {
    return NextResponse.json(
      { error: "Pass the reviewed queue timestamp." },
      { status: 400 },
    );
  }

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return NextResponse.json(
      { error: "Could not record the review." },
      { status: 500 },
    );
  }

  const { data, error } = await service.rpc(
    "admin_reconcile_waitlist_email_queue",
    {
      p_queue_id: queueId,
      p_outcome: outcome,
      p_expected_updated_at: expectedUpdatedAt,
      p_actor_id: gate.userId,
    },
  );
  if (error) return rpcError(error.code);

  const result = data as {
    ok?: unknown;
    changed?: unknown;
    status?: unknown;
  } | null;
  if (
    result?.ok !== true ||
    typeof result.changed !== "boolean" ||
    typeof result.status !== "string"
  ) {
    return NextResponse.json(
      { error: "Could not record the review." },
      { status: 500 },
    );
  }

  // No-op when another admin already settled the row: no duplicate event.
  let auditRecorded = true;
  if (result.changed === true) {
    const audited = await recordInsideAuditEvent("WAITLIST_EMAIL_RECONCILED", {
      targetType: "waitlist_email_queue",
      targetId: queueId,
      metadata: {
        outcome,
        status: result.status,
      },
    });
    auditRecorded = audited.ok;
    if (!audited.ok) {
      console.error("[inside] waitlist reconciliation audit failed");
    }
  }

  return NextResponse.json({
    ok: true,
    changed: result.changed,
    status: result.status,
    auditRecorded,
  });
}
