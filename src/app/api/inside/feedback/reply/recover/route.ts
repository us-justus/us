import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { requireInsideAdmin } from "@/lib/inside/auth";
import { recordInsideAuditEvent } from "@/lib/inside/audit";
import { verifySameOrigin } from "@/lib/inside/origin";
import { insideMutationRateLimit } from "@/lib/inside/mutation-rate-limit";
import { readJsonBounded } from "@/lib/http/read-json-bounded";
import { feedbackRecoveryView } from "@/lib/feedback/reply-state";

/**
 * GET /api/inside/feedback/reply/recover?feedbackId=… exposes the safe
 * attempt state for an admin recovery review. Only state/recoverable leave
 * the server: no claim token, stored reply body, actor, provider id, or
 * recipient is ever projected.
 *
 * POST /api/inside/feedback/reply/recover — explicit recovery for a reply
 * whose provider outcome was never recorded (F-12).
 *
 * Body: { feedbackId: string, outcome: "sent" | "not_sent" }.
 *
 * This route NEVER calls Brevo. `sent` records the reply body already
 * stored on the claim (after the admin verified delivery) and marks it
 * SENT. `not_sent` releases the claim so a normal reply retry is allowed.
 * The claim table is server-only; no provider id/recipient/actor is
 * accepted from the client.
 */
const GENERIC = "Not available.";
const FEEDBACK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: Request) {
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

  const feedbackId = new URL(req.url).searchParams.get("feedbackId")?.trim() ?? "";
  if (!FEEDBACK_ID.test(feedbackId)) {
    return NextResponse.json({ error: "Pass a valid feedbackId." }, { status: 400 });
  }

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return NextResponse.json({ error: "Could not read the reply state." }, { status: 500 });
  }

  const { data, error } = await service
    .from("feedback_reply_attempts")
    .select("state, lease_expires_at")
    .eq("feedback_id", feedbackId)
    .maybeSingle();
  if (error) {
    if (error.code === "42501") {
      return NextResponse.json({ error: GENERIC }, { status: 403 });
    }
    return NextResponse.json(
      { error: "Could not read the reply state." },
      { status: 500 },
    );
  }

  const row = (data as { state?: unknown; lease_expires_at?: unknown } | null) ?? null;
  const lease =
    typeof row?.lease_expires_at === "string" ? row.lease_expires_at : null;
  const view = feedbackRecoveryView(row?.state, lease, Date.now());
  if (!view) {
    return NextResponse.json(
      { error: "Could not read the reply state." },
      { status: 500 },
    );
  }
  return NextResponse.json({
    state: view.state,
    recoverable: view.recoverable,
    reason: view.reason,
    leaseExpiresAt: view.state === "SENDING" ? lease : null,
  });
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
  if (!parsed) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  const { feedbackId, outcome } = parsed as {
    feedbackId?: unknown;
    outcome?: unknown;
  };
  if (typeof feedbackId !== "string" || !feedbackId.trim()) {
    return NextResponse.json({ error: "Pass a feedbackId." }, { status: 400 });
  }
  const id = feedbackId.trim();
  if (!FEEDBACK_ID.test(id)) {
    return NextResponse.json({ error: "Pass a valid feedbackId." }, { status: 400 });
  }
  if (outcome !== "sent" && outcome !== "not_sent") {
    return NextResponse.json(
      { error: 'Pass outcome as "sent" or "not_sent".' },
      { status: 400 },
    );
  }

  let service: ReturnType<typeof createServiceRoleClient>;
  try {
    service = createServiceRoleClient();
  } catch {
    return NextResponse.json({ error: "Could not recover the reply." }, { status: 500 });
  }

  const { data, error } = await service.rpc("admin_recover_feedback_reply", {
    p_feedback_id: id,
    p_outcome: outcome,
    p_actor_id: gate.userId,
  });
  if (error) {
    if (error.code === "02000") {
      return NextResponse.json({ error: "Reply attempt not found." }, { status: 404 });
    }
    if (error.code === "42501") {
      return NextResponse.json({ error: GENERIC }, { status: 403 });
    }
    return NextResponse.json({ error: "Could not recover the reply." }, { status: 500 });
  }
  const result = data as {
    ok?: unknown;
    state?: unknown;
    changed?: unknown;
    reason?: unknown;
  } | null;
  if (result?.ok !== true) {
    const reason = typeof result?.reason === "string" ? result.reason : "error";
    // An active delivery lease (SENDING with a live lease) is not yet an
    // admin decision — never allow marking or releasing it.
    if (reason === "in_progress") {
      return NextResponse.json(
        { error: "That reply is still being processed — check before retrying." },
        { status: 409 },
      );
    }
    if (reason === "claim_lost") {
      return NextResponse.json(
        { error: "That reply attempt is no longer recoverable." },
        { status: 404 },
      );
    }
    return NextResponse.json({ error: "Could not recover the reply." }, { status: 500 });
  }
  if (outcome === "sent" && result.changed === true) {
    const { data: fb } = await service
      .from("feedback")
      .select("id, category")
      .eq("id", id)
      .maybeSingle();
    const audited = await recordInsideAuditEvent("FEEDBACK_REPLIED", {
      targetType: "feedback",
      targetId: id,
      metadata: {
        ...(typeof (fb as { category?: unknown } | null)?.category === "string"
          ? { category: (fb as { category: string }).category }
          : {}),
        recovered: true,
      },
    });
    if (!audited.ok) {
      console.error("[inside] feedback reply recovery audit failed");
    }
  }

  return NextResponse.json({
    ok: true,
    state: result.state,
    changed: result.changed === true,
  });
}
