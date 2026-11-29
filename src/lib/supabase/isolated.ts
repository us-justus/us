import "server-only";
import { createClient } from "@supabase/supabase-js";

/**
 * Non-persisting Supabase client for pre-session credential checks.
 *
 * It must never write cookies: a rejected inside-admin login must not
 * replace the browser's existing product session. The caller persists the
 * session explicitly only after admin authorization succeeds.
 */
export function createIsolatedAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("missing Supabase configuration");
  }
  return createClient(url, anonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false,
    },
  });
}
