import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { requireInsideAdmin } from "@/lib/inside/auth";
import { verifySameOrigin } from "@/lib/inside/origin";
import { insideMutationRateLimit } from "@/lib/inside/mutation-rate-limit";
import { readJsonBounded } from "@/lib/http/read-json-bounded";
import { STALE_SENDING_MS } from "@/lib/inside/email-queue-send-runner";

const GENERIC = "Not available.";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type ReconciliationRow = {
  queueId: string;
  status: "SENDING";
  attempts: number;
  updatedAt: string;
  reason: "unconfirmed" | "interrupted";
};

function isReconciliationRow(value: unknown): value is ReconciliationRow {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.queueId === "string" &&
    UUID.test(row.queueId) &&
    row.status === "SENDING" &&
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

/**
 * GET /api/inside/email-queue/reconcile — interrupted-send review surface.
 *
 * Lists only queue metadata for SENDING rows that have gone stale
 * (`STALE_SENDING_MS`) and therefore need a human decision. Recipient
 * addresses are never selected or returned. The exact updated_at value is
 * the version token the admin must send back.
 */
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

  // Human review covers only stale uncertain sends; live claims self-heal.
  const staleRows = rows.filter((row) => {
    const updated = Date.parse(row.updatedAt);
    return Number.isFinite(updated) && Date.now() - updated >= STALE_SENDING_MS;
  });

  return NextResponse.json({ rows: staleRows });
}

/**
 * POST /api/inside/email-queue/reconcile — record an explicit admin
 * decision about an interrupted send.
 *
 * The decision never sends email. The version-checked RPC (with atomic
 * audit) commits report-adjacent queue state plus the WAITLIST_EMAIL_RECONCILED
 * audit event together; an idempotent no-op records nothing.
 */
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

  // changed === true means the version-checked RPC transaction committed the
  // queue decision plus its audit event; changed === false is an idempotent
  // no-op that records nothing.
  return NextResponse.json({
    ok: true,
    changed: result.changed,
    status: result.status,
  });
}
