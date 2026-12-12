import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated Wrangler types (pnpm cf-typegen); generator-emitted
    // eslint-disable directives warn as unused — never lint.
    "cloudflare-env.d.ts",
    // Generated Cloudflare/OpenNext deployment output (never lint).
    ".open-next/**",
    ".wrangler/**",
  ]),
]);

export default eslintConfig;
