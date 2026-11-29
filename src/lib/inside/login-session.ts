/**
 * Inside-admin credential verification without touching the product session.
 *
 * The product session is cookie-backed. Calling signInWithPassword() on that
 * client replaces the browser's existing session even when the account is
 * not an inside admin. This module verifies credentials on an isolated,
 * non-persisting client first, checks admin membership there, and only then
 * persists the verified session into the cookie client.
 *
 * No I/O beyond the injected clients, so the rejected-login behavior is
 * unit-testable without a request context.
 */

export type InsideCredentialSession = {
  access_token: string;
  refresh_token: string;
};

export type InsideVerifierClient = {
  auth: {
    signInWithPassword(input: {
      email: string;
      password: string;
    }): Promise<{
      data: {
        user: { id: string } | null;
        session: InsideCredentialSession | null;
      };
      error: unknown;
    }>;
  };
  rpc(
    name: string,
    args?: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: unknown }>;
};

export type InsideCookieClient = {
  auth: {
    setSession(session: InsideCredentialSession): Promise<{ error: unknown }>;
  };
};

export type InsideLoginResult =
  | { ok: true; userId: string }
  | { ok: false; reason: "credentials" | "not-admin" | "persist" };

export async function authenticateInsideAdmin(input: {
  email: string;
  password: string;
  verifier: InsideVerifierClient;
  cookieClient: InsideCookieClient;
}): Promise<InsideLoginResult> {
  const { data, error } = await input.verifier.auth.signInWithPassword({
    email: input.email,
    password: input.password,
  });
  if (error || !data.user || !data.session) {
    return { ok: false, reason: "credentials" };
  }

  // Authorization runs on the same isolated client so its JWT is the
  // just-authenticated user. A non-admin rejection leaves the existing
  // product-session cookies untouched.
  const { data: admin, error: adminError } = await input.verifier.rpc("is_admin");
  if (adminError || admin !== true) {
    return { ok: false, reason: "not-admin" };
  }

  // Only a fully authorized admin may replace the product session.
  const { error: persistError } = await input.cookieClient.auth.setSession(
    data.session,
  );
  if (persistError) {
    return { ok: false, reason: "persist" };
  }

  return { ok: true, userId: data.user.id };
}
