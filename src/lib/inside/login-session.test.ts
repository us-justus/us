import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  authenticateInsideAdmin,
  type InsideCookieClient,
  type InsideCredentialSession,
  type InsideVerifierClient,
} from "./login-session.ts";

const ROOT = new URL("../../../", import.meta.url);
const ROUTE = "src/app/api/inside/login/route.ts";
const ISOLATED = "src/lib/supabase/isolated.ts";

function src(path: string): string {
  return readFileSync(new URL(path, ROOT), "utf8");
}

function verifier(input: {
  signInError?: unknown;
  user?: { id: string } | null;
  session?: InsideCredentialSession | null;
  admin?: unknown;
  adminError?: unknown;
}): InsideVerifierClient {
  return {
    auth: {
      async signInWithPassword() {
        return {
          data: {
            user: input.user === undefined ? { id: "admin-1" } : input.user,
            session:
              input.session === undefined
                ? { access_token: "access", refresh_token: "refresh" }
                : input.session,
          },
          error: input.signInError ?? null,
        };
      },
    },
    async rpc() {
      return {
        data: input.admin === undefined ? true : input.admin,
        error: input.adminError ?? null,
      };
    },
  };
}

function cookieClient(): {
  client: InsideCookieClient;
  persisted: InsideCredentialSession[];
} {
  const persisted: InsideCredentialSession[] = [];
  return {
    persisted,
    client: {
      auth: {
        async setSession(session) {
          persisted.push(session);
          return { error: null };
        },
      },
    },
  };
}

describe("inside login — rejected attempts preserve the product session", () => {
  it("does not persist a session when the account is not an inside admin", async () => {
    const cookie = cookieClient();
    const result = await authenticateInsideAdmin({
      email: "student@campus.edu",
      password: "correct-password",
      verifier: verifier({ admin: false }),
      cookieClient: cookie.client,
    });
    assert.deepEqual(result, { ok: false, reason: "not-admin" });
    assert.equal(cookie.persisted.length, 0, "cookie client must stay untouched");
  });

  it("does not persist a session when credentials are rejected", async () => {
    const cookie = cookieClient();
    const result = await authenticateInsideAdmin({
      email: "student@campus.edu",
      password: "wrong",
      verifier: verifier({ signInError: { message: "invalid" } }),
      cookieClient: cookie.client,
    });
    assert.deepEqual(result, { ok: false, reason: "credentials" });
    assert.equal(cookie.persisted.length, 0);
  });

  it("does not persist a session when admin lookup fails", async () => {
    const cookie = cookieClient();
    const result = await authenticateInsideAdmin({
      email: "admin@campus.edu",
      password: "correct-password",
      verifier: verifier({ adminError: { code: "PGRST000" } }),
      cookieClient: cookie.client,
    });
    assert.deepEqual(result, { ok: false, reason: "not-admin" });
    assert.equal(cookie.persisted.length, 0);
  });

  it("persists the verified session only after authorization succeeds", async () => {
    const cookie = cookieClient();
    const result = await authenticateInsideAdmin({
      email: "admin@campus.edu",
      password: "correct-password",
      verifier: verifier({}),
      cookieClient: cookie.client,
    });
    assert.deepEqual(result, { ok: true, userId: "admin-1" });
    assert.deepEqual(cookie.persisted, [
      { access_token: "access", refresh_token: "refresh" },
    ]);
  });

  it("reports persistence failure without claiming success", async () => {
    const cookie: InsideCookieClient = {
      auth: {
        async setSession() {
          return { error: { message: "cookie write failed" } };
        },
      },
    };
    const result = await authenticateInsideAdmin({
      email: "admin@campus.edu",
      password: "correct-password",
      verifier: verifier({}),
      cookieClient: cookie,
    });
    assert.deepEqual(result, { ok: false, reason: "persist" });
  });
});

describe("inside login — route wiring", () => {
  it("verifies on a non-persisting client before touching the cookie client", () => {
    const route = src(ROUTE);
    assert.ok(route.includes("createIsolatedAuthClient"));
    assert.ok(route.includes("authenticateInsideAdmin"));
    assert.ok(route.includes("cookieClient"));
    assert.ok(
      !route.includes("supabase.auth.signInWithPassword"),
      "the cookie-backed client must never sign in directly",
    );
    assert.ok(
      !route.includes("supabase.auth.getUser"),
      "the cookie-backed client must not be used for credential checks",
    );
    assert.ok(route.includes("recordInsideLoginSuccess(result.userId)"));
  });

  it("the isolated client never persists or refreshes a session", () => {
    const body = src(ISOLATED);
    assert.ok(body.includes("persistSession: false"));
    assert.ok(body.includes("autoRefreshToken: false"));
    assert.ok(body.includes("detectSessionInUrl: false"));
  });
});
