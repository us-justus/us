import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  claimFailureResponse,
  feedbackRecoveryView,
  providerFailurePlan,
} from "./reply-state.ts";
import { sendFeedbackReplyEmail } from "./reply-email.ts";

describe("feedback reply — claim failure mapping", () => {
  it("refuses resolved feedback before any send", () => {
    const r = claimFailureResponse("resolved");
    assert.equal(r.status, 409);
    assert.equal(r.reason, "resolved");
    assert.match(r.error, /resolved/i);
  });

  it("refuses an existing reply", () => {
    const r = claimFailureResponse("already_replied");
    assert.equal(r.status, 409);
    assert.equal(r.reason, "already_replied");
  });

  it("refuses a concurrent in-flight claim", () => {
    const r = claimFailureResponse("in_progress");
    assert.equal(r.status, 409);
    assert.equal(r.reason, "in_progress");
    assert.match(r.error, /already being processed/i);
  });

  it("fails closed on unknown claim failures", () => {
    const r = claimFailureResponse("something-else");
    assert.equal(r.status, 500);
    assert.equal(r.reason, "error");
  });
});

describe("feedback reply — provider failure settlement", () => {
  it("releases the claim for definite config failures", () => {
    const p = providerFailurePlan({
      kind: "config_error",
      detail: "missing",
    });
    assert.equal(p.settle, "RELEASED");
    assert.equal(p.status, 502);
    assert.equal(p.emailSent, false);
  });

  it("releases the claim for permanent provider rejections", () => {
    const p = providerFailurePlan({
      kind: "permanent_failure",
      detail: "http 422",
    });
    assert.equal(p.settle, "RELEASED");
  });

  it("keeps a 5xx claim unconfirmed because acceptance is uncertain", () => {
    const p = providerFailurePlan({
      kind: "temporary_failure",
      detail: "http 503",
      ambiguous: true,
    });
    assert.equal(p.settle, "UNCONFIRMED");
    assert.equal(p.unconfirmed, true);
  });

  it("still releases a definite provider 4xx rejection", () => {
    const p = providerFailurePlan({
      kind: "permanent_failure",
      detail: "http 422",
    });
    assert.equal(p.settle, "RELEASED");
  });

  it("keeps ambiguous timeouts unconfirmed to prevent a duplicate send", () => {
    const p = providerFailurePlan({
      kind: "temporary_failure",
      detail: "brevo request timed out",
      ambiguous: true,
    });
    assert.equal(p.settle, "UNCONFIRMED");
    assert.equal(p.unconfirmed, true);
    assert.equal(p.emailSent, false);
    assert.match(p.error, /could not be confirmed/i);
  });
});

describe("feedback reply provider response classification", () => {
  async function withBrevoEnv<T>(run: () => Promise<T>): Promise<T> {
    const previous = {
      key: process.env.BREVO_API_KEY,
      email: process.env.BREVO_SENDER_EMAIL,
    };
    process.env.BREVO_API_KEY = "test-key";
    process.env.BREVO_SENDER_EMAIL = "sender@example.com";
    try {
      return await run();
    } finally {
      if (previous.key === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = previous.key;
      if (previous.email === undefined) delete process.env.BREVO_SENDER_EMAIL;
      else process.env.BREVO_SENDER_EMAIL = previous.email;
    }
  }

  it("marks HTTP 5xx ambiguous and a provider 4xx as definite rejection", async () => {
    const originalFetch = globalThis.fetch;
    try {
      await withBrevoEnv(async () => {
        globalThis.fetch = async () => new Response("server error", { status: 503 });
        const uncertain = await sendFeedbackReplyEmail({ to: "student@example.com", username: null, replyBody: "hello" });
        assert.deepEqual(uncertain, { kind: "temporary_failure", detail: "http 503", ambiguous: true });
        globalThis.fetch = async () => new Response("rejected", { status: 422 });
        const rejected = await sendFeedbackReplyEmail({ to: "student@example.com", username: null, replyBody: "hello" });
        assert.equal(rejected.kind, "permanent_failure");
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("marks a connection failure ambiguous", async () => {
    const originalFetch = globalThis.fetch;
    try {
      await withBrevoEnv(async () => {
        globalThis.fetch = async () => { throw new TypeError("connection reset"); };
        const result = await sendFeedbackReplyEmail({ to: "student@example.com", username: null, replyBody: "hello" });
        assert.equal(result.kind, "temporary_failure");
        if (result.kind === "temporary_failure") assert.equal(result.ambiguous, true);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("feedback reply — recovery state projection", () => {
  it("offers recovery for a lease-less or unconfirmed attempt", () => {
    for (const state of ["SENDING", "UNCONFIRMED"]) {
      assert.deepEqual(feedbackRecoveryView(state), {
        state,
        recoverable: true,
        reason: null,
      });
    }
  });

  it("blocks recovery while a SENDING attempt holds a live delivery lease", () => {
    const now = 1_800_000_000_000;
    assert.deepEqual(feedbackRecoveryView("SENDING", now + 60_000, now), {
      state: "SENDING",
      recoverable: false,
      reason: "in_progress",
    });
  });

  it("offers recovery for a SENDING attempt whose lease has expired", () => {
    const now = 1_800_000_000_000;
    assert.deepEqual(feedbackRecoveryView("SENDING", now - 60_000, now), {
      state: "SENDING",
      recoverable: true,
      reason: null,
    });
  });

  it("treats a missing lease as recoverable for a SENDING attempt", () => {
    assert.deepEqual(feedbackRecoveryView("SENDING", null, 1_800_000_000_000), {
      state: "SENDING",
      recoverable: true,
      reason: null,
    });
  });

  it("hides recovery for terminal attempts and missing attempts", () => {
    assert.deepEqual(feedbackRecoveryView("SENT"), {
      state: "SENT",
      recoverable: false,
      reason: null,
    });
    assert.deepEqual(feedbackRecoveryView("RELEASED"), {
      state: "RELEASED",
      recoverable: false,
      reason: null,
    });
    assert.deepEqual(feedbackRecoveryView(null), {
      state: null,
      recoverable: false,
      reason: null,
    });
    assert.deepEqual(feedbackRecoveryView(undefined), {
      state: null,
      recoverable: false,
      reason: null,
    });
  });

  it("fails closed on unknown states instead of enabling recovery", () => {
    assert.equal(feedbackRecoveryView("CLAIM_TOKEN"), null);
    assert.equal(feedbackRecoveryView({ state: "UNCONFIRMED" }), null);
    assert.equal(feedbackRecoveryView(1), null);
  });
});
