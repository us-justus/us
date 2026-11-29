import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildReportOnlyCsp, parseSupabaseOrigin } from "./csp.ts";

describe("report-only CSP", () => {
  it("accepts an exact HTTPS Supabase origin in production", () => {
    assert.equal(
      parseSupabaseOrigin("https://ietruyukgqwkmsyfvxxi.supabase.co"),
      "https://ietruyukgqwkmsyfvxxi.supabase.co",
    );
  });

  it("accepts the documented loopback HTTP development origins only when enabled", () => {
    assert.equal(
      parseSupabaseOrigin("http://127.0.0.1:54321", true),
      "http://127.0.0.1:54321",
    );
    assert.equal(
      parseSupabaseOrigin("http://localhost:54321", true),
      "http://localhost:54321",
    );
    assert.equal(
      parseSupabaseOrigin("http://[::1]:54321", true),
      "http://[::1]:54321",
    );
  });

  it("rejects loopback HTTP unless local HTTP is explicitly enabled", () => {
    assert.throws(() => parseSupabaseOrigin("http://127.0.0.1:54321"));
    assert.throws(() => parseSupabaseOrigin("http://localhost:54321"));
  });

  it("rejects remote HTTP even when local HTTP is enabled", () => {
    for (const value of [
      "http://supabase.test",
      "http://192.168.1.20:54321",
      "http://10.0.0.5:54321",
      "http://127.0.0.1.example.com:54321",
      "http://localhost.example.com:54321",
    ]) {
      assert.throws(() => parseSupabaseOrigin(value, true));
    }
  });

  it("rejects malformed or non-origin values", () => {
    for (const value of [
      undefined,
      "",
      "https://supabase.test/path",
      "https://user:pass@supabase.test",
      "https://supabase.test?x=1",
      "https://supabase.test#x",
      "ftp://supabase.test",
    ]) {
      assert.throws(() => parseSupabaseOrigin(value, true));
    }
  });

  it("contains only the verified application origins and stays report-only", () => {
    const policy = buildReportOnlyCsp("https://supabase.test");
    assert.match(
      policy,
      /connect-src 'self' https:\/\/supabase\.test wss:\/\/supabase\.test/,
    );
    assert.match(policy, /img-src 'self' data: blob: https:\/\/supabase\.test/);
    assert.ok(!policy.includes("unsafe-eval"));
    assert.ok(!policy.includes("*") && !policy.includes("report-uri"));
  });

  it("derives ws:// for a loopback development origin", () => {
    const policy = buildReportOnlyCsp("http://127.0.0.1:54321");
    assert.match(
      policy,
      /connect-src 'self' http:\/\/127\.0\.0\.1:54321 ws:\/\/127\.0\.0\.1:54321/,
    );
  });
});
