# us — V1 Product & Engineering Specification

> **us**
>
> *just us.*

> **Status correction (2026-11-22):** The launch system described in
> §14.1–§14.4 was removed by migration
> `20261012000001_remove_launch_system.sql`. There is no launch state,
> countdown, launch gate, or 3D launch experience. The product runs
> permanently in its waiting experience; Discover, Like/Pass, Match, and Chat
> are not built. Later §14 "STEP" notes are historical implementation logs;
> the current code, migrations, and `AGENTS.md` enforcement rules win where
> they conflict.

## 1. Product

us is a private, campus-only dating web app.

Students from the same college can:

1. Verify that they belong to the campus.
2. Create a simple dating profile.
3. Discover other verified students.
4. Like or pass on profiles.
5. Match when the like is mutual.
6. Start a private conversation.

### Core match message

> **it's a match.**
>
> *you both liked each other.*

The V1 product intentionally does not attempt to become a social network.
The core loop is:

**Discover → Like → Match → Chat**

The core loop is the intended product direction, not a current feature set.
The current product runs permanently in its waiting experience (see §14):
verification, username, profile, permanent #spot, search, invites, and
account tools. There is no launch state.

---

# 2. Product Identity

## Name

**us**

## Tagline

**just us.**

## Match copy

**it's a match.**

*you both liked each other.*

## Brand principles

The interface should feel:

- Minimal
- Romantic
- Warm
- Private
- Exclusive
- Modern
- Youthful without being gimmicky
- Premium rather than over-designed

The product must NOT feel:

- Corporate
- Generic
- Like a template
- Like a "vibe-coded" project
- Overly colorful
- Over-animated
- Like a direct Tinder clone

---

# 3. V1 Scope

## Included

### Authentication / verification

- USN — mandatory private campus identity, immutable after verification
- Email — REQUIRED for every account and must be VERIFIED. Every user
  supplies a real email address and completes verification before
  registration can finish. There is NO skip-email path. Verified emails
  enable cross-device sign-in + recovery + account email follow-up. Legacy
  skipped-email rows may still exist in staging history (a server-attached
  confirmed internal sign-in identity `u-<uidhex>@us.signin.invalid`,
  derived from the authenticated UID only, never displayed); no NEW
  skipped-email accounts are ever created.
- Password — required for permanent authentication. Supabase Auth owns
  passwords; USN is never a password. Verified-email accounts verify then
  set it via `updateUser()` on the same UID (never `signUp`). The legacy
  skipped-email password endpoint (POST /api/onboarding/password attaching
  an internal identity) is DISABLED (410) — it creates nothing.
- USN format validation using college-specific regex
- Internal anonymous user ID (onboarding identity; UID preserved on
  conversion — never `signUp`, never a second user, never profile migration)
- Onboarding (normal student): USN → email (REQUIRED) → email
  verification (REQUIRED) → password → profile → photos → complete. Email
  verification is canonical Supabase Auth state
  (`auth.users.email_confirmed_at IS NOT NULL`, via `/auth/confirm`) — not a
  custom flag, not a client param. Completion additionally requires a real
  non-internal verified Auth email plus profile + photos. Account-email
  follow-up eligibility is therefore: completed onboarding AND real verified
  email AND active account AND not already sent (the account-email follow-up
  itself is not part of the current implementation).
- First-year / email-first onboarding (Slice 2 — IMPLEMENTED, email now
  required on BOTH tracks): students without a USN yet enter via a quiet
  "don't have a USN yet? continue with email" affordance on
  `/onboarding/usn`. Email is REQUIRED and verified, then the password step
  converts the CURRENT anonymous user via `updateUser()` — same
  `auth.users.id`, never `signUp`, no second user, no profile migration.
  USN stays absent (NULL); verification → password → profile → photos →
  complete is the shared tail. There is no skip-email path on either track.
- Login: USN-or-email + password (Slice 3 — IMPLEMENTED). The single
  `/login` identifier accepts either a USN (the normal student path,
  unchanged: server-side USN → auth-email mapping via the password-gated
  `resolve_login_email()` RPC, email never leaves the server, then
  server-side USN verification against the authenticated user) or a
  verified account email (first-year / no-USN accounts, or normal accounts
  preferring email: direct Supabase Auth sign-in, no USN required, no
  fake/internal USN synthesized). Classification is server-side; both
  authenticate through Supabase Auth on the same UID architecture (never
  `signUp`, no second user, no migration); one generic failure message, so
  login never reveals whether a USN or an email exists. The existing
  DB-backed rate limiter gates both identifier types (`ip-usn:` /
  `ip-email:` hashed buckets, same RPC, raw identifiers never stored).
  Password recovery uses the verified account email (Supabase-owned) and is
  unchanged.
  Only legacy anonymous accounts with no password fail generically;
  recovery for them is email-add-in-Settings while signed in on the
  original device, never SMS/OTP workarounds.
- Verification data (USN, email, auth IDs, metadata) must never appear on
  public profiles

### Profile

A profile contains:

- Nickname
- Age
- Year
- Branch
- Gender (public; exactly Male or Female when selected)
- Profile photos
- Optional short bio/interests

#### Authenticated profile behavior

- `/profile` keeps the identity hierarchy quiet: `YOUR PROFILE`, nickname +
  age, `@username · spot #n`, then branch + year. It has no decorative
  eyebrow dot, gear link, or duplicate edit-profile block.
- The photo carousel retains the existing `profile_photos` model and swipe /
  tap zones. Photos render in a stable 4:5 rounded portrait crop with
  `object-fit: cover` and a face-forward object position; tapping the active
  photo opens a full-screen contained image viewer. The viewer is modal,
  closes by its 44px close control, backdrop, or Escape, honors safe areas,
  and returns focus to the photo control.
- The authenticated header keeps the `us` wordmark centered independently of
  its side controls. Only `/profile` renders the top-right settings gear and
  account drawer; `/home` and other routes do not. The bottom-navigation
  avatar is a separate Profile link to `/profile`.
- The settings/account drawer enters from the right side of the viewport. It
  uses a subtle backdrop, native dialog
  focus containment and background inertness, Escape/backdrop/touch-swipe
  dismissal, safe-area padding, and reduced-motion handling. It offers
  Profile, Edit profile, Settings & privacy, and the existing sign-out
  action; profile data is fetched from the existing authenticated
  `/api/profile` route only when opened. The drawer is restrained to 360px on
  desktop and 88vw on smaller screens. The same header alignment applies at
  mobile and desktop widths.
- Profile editing, settings, and sign-out continue to use their existing
  routes and action. The drawer does not add account or profile persistence.

### Discovery

- One profile card at a time
- Swipe right → Like
- Swipe left → Pass
- Like/pass buttons as secondary controls
- Only eligible campus users appear
- Previously processed profiles should not reappear unnecessarily

### Matching

A match occurs when:

```text
User A likes User B
        +
User B likes User A
        ↓
      MATCH
```

---

# 4. Engineering Principles

## 4.1 Mobile-first is a product requirement

`us` is used on phones over variable campus networks. Every screen must be
designed, built, and verified at 360px / 390px / 430px widths first; desktop
is a centered, max-width-constrained presentation of the same mobile
experience — never a stretched layout, never a separate design.

Reason: the entire core loop (onboarding → discover → swipe → match → chat)
happens on mobile. Desktop-first UI ships touch, safe-area, and keyboard
bugs that only surface on physical devices.

## 4.2 Performance is a product requirement

Registration latency, swipe frame rate, and image loading are product quality,
not implementation detail. A slow registration or a janky swipe loses users
the same way a broken feature does.

## 4.3 Measured optimization only

Never optimize from assumptions. The onboarding pipeline is instrumented with
safe development-only `[perf]` logs (`src/lib/utils/perf.ts`) that record
operation names and durations only — never passwords, tokens, keys, USNs,
emails, or user data. Example: `[perf] onboarding.usn 210ms`.

Every budget in §10 is labeled TARGET unless it has been measured on a
physical device over LAN. Do not present a target as a measured result.

## 4.4 Privacy separation is fundamental

Public profile data: nickname, age, year, branch, gender, photos, bio,
interests. Gender is public by explicit disclosure in onboarding and profile
editing.

Private verification data: USN, email, Supabase auth/user ID, verification
metadata. Private data must never appear in profile cards, discovery
responses, public APIs, URLs, chat, or client-visible identifiers. RLS must
never be weakened to make a feature work; the smallest secure change wins.

---

# 5. Auth / Session Architecture

## 5.1 Product state model (source of truth)

Raw Supabase auth (`is_anonymous`) is internal identity only — it must NEVER
decide navigation or messaging directly. Product state is determined by
whether a session exists, whether onboarding is complete, and whether the
account is permanent. Implemented in `src/lib/auth/product-state.ts`
(`getProductSession()` / `guardProductSession()`); the header resolves it via
`GET /api/account/state`.

- PUBLIC — no session (first visit, logged-out permanent user, landing).
  Sees landing, login, sign-up/enter, public info only. Header shows `us` +
  `log in` + `enter`. Never discover/matches/chat/profile/settings.
  `ENTER` → `/onboarding` (the sign-up flow; anonymous auth is established
  internally, never presented as "anonymous login").   `LOG IN` → `/login`
  (USN-or-email + password; verified server-side).
- ONBOARDING — session exists, step != complete (`/onboarding/*`: usn →
  email → password → profile → photos). Minimal header (`us` + progress
  context + back nav). Never product nav, never "account isn't secured yet"
  messaging. EMAIL IS REQUIRED AND MUST BE VERIFIED FOR EVERY USER on both
  tracks — normal: USN → email → verification → password → profile → photos
  → complete; first-year (no USN yet — Slice 2, IMPLEMENTED): email-first
  entry (POST `/api/onboarding/email` `{ emailFirst: true }` ensures a
  verification row without a USN) → REQUIRED email → verification → password
  on the same UID → the same profile/photos tail. The password step links the
  supplied email to the current anonymous user, verifies it (canonical
  `auth.users.email_confirmed_at`, via `/auth/confirm`), and sets the
  password — same `auth.uid()`, same data. A missing email (including any
  legacy `email_skipped` row) resolves to the `email` step; a recorded-but-
  unverified email resolves to `password` (verify there); only a REAL
  verified Auth email (non-internal, confirmed) reaches profile/photos/
  complete. The legacy skip path is removed: POST `/api/onboarding/email`
  `{ skip: true }` → 410, POST `/api/onboarding/password` (internal
  identity) → 410, `isEmailSkipAllowed()` → false, no new internal
  identities are minted. `getOnboardingState()` reads row-exists-without-USN
  as the email-first track via the pure `decideOnboardingTrack()` helper —
  first-year users are never bounced to `usn`, no migration, no client-only
  flags. Email-based login is implemented (Slice 3): `/login` accepts
  USN-or-email, so first-year accounts (no USN) sign back in through it with
  their verified email + password.
- CAMPUS PRODUCT SESSION — legacy state only (onboarding complete on a
  still-anonymous account; no new accounts may enter this state since email
  verification is required for completion). Full product nav
  (discover/matches/chat/profile/settings). The "secure your account" message
  belongs HERE (Settings), as an account/security action.
- PERMANENT ACCOUNT — verified email + password, non-anonymous. Full product
  nav; Settings shows verified email, change password, sign out. Sign-out →
  `/` with public navigation restored.

Protected routes (`/profile`, `/profile/edit`, `/settings`, `/search`,
`/home`, and the account APIs) enforce this server-side: public → `/login`,
onboarding-incomplete → the `stepPath()` step, campus/permanent → allowed.
Hiding navigation alone is never sufficient; browser back after logout must
still hit the server guard (no cached authenticated content).

There is no launch mapping. `campus` / `permanent` sessions are the current
product states; onboarding, login, and account semantics are unchanged.

## 5.2 Session mechanics

- Anonymous Supabase Auth is the V1 session foundation; the email/password
  upgrade converts the CURRENT user via `updateUser()` (UID preserved) and
  must never mint a second identity (`signUp` is forbidden for conversion).
- Login accepts USN-or-email + password (Slice 3): `POST /api/auth/login`
  classifies the identifier server-side. Valid USNs take the existing
  password-gated `resolve_login_email()` RPC (email returned solely on valid
  password, never to the client), signs in with Supabase Auth, then confirms
  the submitted USN belongs to the authenticated user (`verification_records.user_id`,
  server-derived — client user IDs never trusted, USN never returned).
  Valid non-internal emails sign in directly with Supabase Auth (Supabase
  verifies the password; no USN resolver, no USN required), then the route
  confirms the authenticated email matches the submitted one. Every
  credential failure returns one generic message; USN is never a
  password and never authenticates alone. Legacy skipped-email accounts
  that previously set a password still sign in via their internal identity
  on the USN path (login resolver unchanged), but they are NOT completed
  onboarding users — the state machine routes them to `email` until they
  supply + verify a real email. Only legacy anonymous accounts with no
  password fail generically, recovered by adding an email in Settings while
  signed in on the original device.
- `ensureAnonymousSession()` (`src/lib/auth/session.ts`) is the single place
  that may establish a session. Pages use `useAnonymousSession()`; pages that
  must never create a session (`/login`, `/settings`, `/auth/*`) use
  `useExistingSession()`.
- Login-entry invariant: an anonymous Supabase session is an onboarding
  identity, never a sign-in. `/login` MUST render its credential form
  whenever the server-decided account kind (`GET /api/account/state` →
  `account.kind`) is `anonymous` or there is no session — regardless of
  browser session presence or `user.is_anonymous`. Resume navigation on
  `/login` is permitted only for a server-confirmed non-anonymous account,
  routed by the server-derived onboarding step. Raw `user.is_anonymous` must
  never be the login-entry navigation authority. WHY: `/api/account/state`
  intentionally reports `signedIn: true` for anonymous Auth identities (they
  are valid onboarding sessions), so consumers MUST inspect `account.kind`
  before treating an existing session as a returning account — otherwise
  anonymous holders are diverted to onboarding (`/login` →
  `/onboarding/email`) without ever seeing the credential form. Pure helper
  `decideLoginEntry()` (`src/lib/auth/login-entry-decision.ts`); `/login`
  resolves the kind once per entry and reuses the snapshot for resume (no
  second fetch); unknown/failed resolutions fail open to the form.
- `supabase.auth.getSession()` reads local storage only (no network);
  `supabase.auth.getUser()` costs a network round-trip. Never call `getUser()`
  when `getSession()` already shows there is no local session — go straight
  to `signInAnonymously()`.
- Never run the full session bootstrap twice on one user gesture (e.g. mount
  hook + submit handler). Gate the action on the hook status instead; API
  routes 401 safely if the session is ever missing.
- Middleware calls `auth.getUser()` on every request; route handlers and
  `getOnboardingState()` must therefore reuse the already-known user
  instead of re-validating (see §6).

---

# 6. Request / Waterfall Rules

Onboarding and account flows are sequential-request sensitive: each step is
Browser → Next.js → Supabase, so every redundant hop adds a full RTT.

- `getOnboardingState()` is the single source of onboarding truth (DB, never
  localStorage alone). Layouts must not fetch it when their child pages
  already do — one resolution per navigation, not two.
- Never issue the same query twice in one resolution (past bug: duplicate
  `profiles` lookup when email was skipped).
- Never call `auth.getUser()` twice on one request. `GET /api/account/state`
  passes its already-authenticated user into `getOnboardingState(user)`.
- Post-login server-side state resolution must reuse the authenticated
  identity AND the authenticated Supabase client/session from the sign-in
  operation — never reconstruct authentication from the pre-login request
  cookies within the same login request. Concretely, `POST /api/auth/login`
  passes the client that performed `signInWithPassword()` into
  `getOnboardingState(user, supabase)` (`getOnboardingState` accepts an
  optional injected client; all other callers keep the cookie-derived
  default). Failure mode (fixed 2026-10-08, regression:
  `src/lib/auth/login-fresh-device.test.ts`): resolving state on a second,
  freshly-created cookie client (Client B) sees only the incoming request
  cookies. On a fresh device there are none, so Client B reads
  `verification_records` as anon → RLS yields zero rows without error →
  `vr === null` → track decision `fresh` → step `usn` → `/onboarding/usn`
  for an existing complete account — while the same login on the original
  device works because its request still carries the old session cookies.
  Passing the `user` alone is not sufficient: the user object fixes identity
  for pure checks but every DB read still authenticates as the client's
  session.
- `GET /api/account/state` has one ambient owner: SiteChrome resolves it once
  per authenticated navigation for the header/nav snapshot (`status`, `unread`,
  `primaryAvatarUrl`, `chatUnread`). Product pages never re-resolve it for
  guard purposes — the server page guard is authoritative and page payloads
  (e.g. `/api/profile` 401) surface auth failures themselves. Skipped where
  the snapshot is discarded (`/`, `/login`, `/auth/*`, `/onboarding/*`).
  Fresh reads after a mutation (password set, verify-continue) are intentional
  and stay with the mutating page; onboarding flows keep their own
  step-routing reads (`useOnboardingSession`, password `resolveState`) and
  `/login` keeps its destination read (it needs `next`, which the snapshot
  does not carry).
- Prefer `Promise.all` for independent queries (discover exclusions already
  do this). Sequential `await` is only for genuinely dependent steps.
- Photo `display_order` compaction must batch each phase with `Promise.all`
  (2 batches, not 2N sequential updates); the two phases themselves stay
  sequential to respect the `(profile_id, display_order)` unique constraint.
- Match detection is one lookup per like (the OR covers both orderings); no
  fallback second query. Duplicate-action tolerance checks `error.code ===
  "23505"` first, message match second.
- No `router.refresh()` after mutations; navigate or revalidate deliberately.
  No API → API → Supabase chains: route handlers talk to Supabase directly.

---

# 7. Image Strategy

Photos dominate bandwidth, decode cost, and layout stability. Rules:

- Reserve space for every image with aspect-ratio boxes (`aspect-[3/4]` cards,
  `aspect-[3/4]` grids) so images never cause layout shift.
- Current card photo: `loading="eager"` + `fetchPriority="high"` +
  `decoding="async"`. All other photos: `loading="lazy"` + `decoding="async"`.
- Discover stack: CURRENT card highest priority; NEXT card preloaded (link
  preload of its first photo while the current card is viewed); FAR cards
  never eagerly loaded.
- One photo-indicator system per card (top progress bars). No duplicate
  indicator sets.
- No client-trust shortcuts: keep server-side MIME/size limits
  (`MAX_PHOTOS = 6`, `MAX_PHOTO_BYTES = 5 MB`, JPG/PNG/WEBP). Client-side
  crop → resize → encode before upload is built (`src/lib/photos/process.ts`:
  3:4 portrait crop matching the `aspect-[3/4]` surfaces, 1440px long-edge
  ceiling, downscale-only (never upscales small sources), high-quality
  JPEG/WebP at 0.88 with a controlled 0.88→0.8→0.72 step-down if the result
  still exceeds the server ceiling, EXIF-orientation-aware, metadata-stripped;
  `src/lib/photos/compress.ts` remains as the fallback optimizer at the same
  quality) — server validation stays authoritative regardless.
- Crop-first uploads (`PhotoCropDialog` + `usePhotoUploadQueue`): each pick
  opens a native 3:4 crop editor (drag, pinch/wheel zoom, preview of the
  exact upload bytes, cancel/re-edit — nothing uploads until confirmed), then
  tiles show selected → optimizing → uploading → uploaded/failed
  (retry/remove). Preprocessed files upload directly with no second encode
  pass. Uploads run sequentially in the background without blocking the
  page; one failure never stalls the queue. Object URLs are revoked on
  success/remove/unmount.
- `next.config.ts` declares Supabase Storage remote patterns with
  AVIF/WebP formats so a future `next/image` migration needs no config change.
- Never sacrifice perceived quality of the current card to save bytes; save
  bytes on cards the user cannot see yet.

---

# 8. Swipe Performance

Target: 60 FPS during drag on low-end mobile.

- Swipe physics live in Motion values + CSS transforms only
  (`useMotionValue` / `useTransform` in `DiscoverDeck`). No React state
  updates per pointer movement, no `setInterval`, no polling, no layout reads
  in the gesture path.
- Swipe configuration is centralized in `src/lib/discover/constants.ts`
  (`SWIPE_THRESHOLD`, `SWIPE_VELOCITY_THRESHOLD`, `MAX_ROTATION`,
  `EXIT_DISTANCE`, `SPRING_CONFIG`). No magic numbers in components.
- Dismissal decides on distance AND velocity (fast flick dismisses below the
  distance threshold; slow drag must cross it).
- UI responds instantly: card animation starts before persistence;
  user-action persistence is fire-and-forget async. Never gate animation on
  network.
- No network requests during pointer movement.
- Card exit animation completion and stack advancement are one event — no
  extra timeout gaps between exit and promotion.
- Avoid per-card GPU overdraw: no `backdrop-blur` inside stacked cards
  (interest pills use translucent solid backgrounds).
- Three.js must never drive swipe mechanics (§9).

---

# 9. Animation / Three.js Policy

Three.js is NOT part of the product. No Three.js code may be added without a
measured, reviewed decision, and then only under all of these constraints:

- Subtle atmospheric/background use only; never load-bearing for onboarding,
  profile editing, discovery, swiping, matching, messaging, or auth.
- Low object count, low GPU cost, no heavy post-processing.
- Never blocks interaction; static fallback always rendered first.
- Full `prefers-reduced-motion` support (JS animations included — Motion
  animations do not inherit the CSS reset; use `useReducedMotion()`).
- Automatic reduction on mobile / low-power devices.
- Zero regression to core-UI budgets (§10) on a physical device.

If a proposed effect cannot meet all of the above, it ships as static CSS or
not at all. Decorative animation must never compromise the core loop.

---

# 10. Mobile UX Standards

- Minimum touch target 44px on all interactive elements.
- Respect safe areas: `viewportFit: "cover"` + `env(safe-area-inset-*)`
  padding on fixed overlays and bottom-anchored actions.
- No horizontal overflow at 360px. No in-flow layout shifts: overlays and
  menus render absolutely positioned, never pushing page content.
- Keyboard-safe forms: focused inputs and primary actions stay visible;
  `inputMode` set for numeric fields; visible focus states everywhere.
- Mobile-first breakpoints: base styles target ~360px; `sm:` only refines.
  Card widths capped (`max-w-[380px]` discover, `max-w-[560px]` forms).
- `touch-action: pan-y` on the swipe surface: horizontal gesture captured,
  vertical scroll preserved; never block all browser gestures.
- Every network operation has loading, success, and failure states with
  human-readable errors (never raw DB/SQL errors, stack traces, or IDs).
- Gestures are primary but never exclusive: Like/Pass buttons, desktop arrow
  keys, and accessible labels (`"Like Maya"` / `"Pass Maya"`) always exist.
- Typography-led, minimal, calm. No excessive gradients, glassmorphism,
  shadows, confetti, or particle effects.

---

# 11. Performance Budgets

All values TARGET unless labeled MEASURED. Measure on a physical phone over
LAN (dev) and re-label with measured numbers when available.

- Onboarding step API (USN / email / profile save): Target: p50 < 600ms.
- Photo upload (one, ≤5 MB, campus Wi-Fi): Target: p50 < 3s including metadata write.
- Discover readiness (navigation → first card interactive): Target: < 2s.
- Swipe frame rate during drag: Target: 60 FPS, zero dropped-frame jank on target devices.
- Initial client JS (all route chunks, gzip): Measured (build 2026-09-29): ~311 KB total; Target: keep total under 350 KB gzip, per-route addition under 20 KB gzip.
- Layout stability: Target: CLS 0 from images and menus (aspect boxes + absolute overlays).
- Registration end-to-end (first paint → discover, excl. user think time): Target: < 8s on campus Wi-Fi. Not yet measured — read `[perf]` logs on device and record here.

---

# 12. Cloudflare Deployment Principles

Cloudflare Workers (via OpenNext) is the production runtime. Do not add
Cloudflare-specific code without a measured reason. Assessment from the
audit (still governs what belongs at the edge; §12.1 governs how deploys
stay healthy):

- GOOD EDGE CANDIDATES: static asset caching/CDN, image resizing/derivation
  (thumbnails + responsive variants at the edge), rate limiting, bot rules.
- SUPABASE-BOUND OPERATIONS (stay close to Supabase, do not proxy for
  "speed"): Auth validation (`getUser`), RLS-guarded writes (USN upsert,
  profile upsert, likes/passes), realtime session refresh. Proxying these
  through an edge worker adds a hop without removing the Supabase RTT.
- NO BENEFIT / NOT WORTH MOVING: the Next.js → Supabase request path itself
  (bottleneck is Supabase RTT + sequential queries, fixed by §6, not by edge
  execution), SMS/phone flows (out of V1 scope), local session reads.
- Cloudflare does not fix sequential waterfalls or oversized images. Apply
  §6 and §7 first; re-measure; only then evaluate edge moves.

## 12.1 Deployment success is not application health — IMPLEMENTED (Oct 2026 /inside 500)

A successful Cloudflare deployment (build clean, worker uploaded, traffic
at 100%) does NOT prove the application works. `GET /inside` returned HTTP
500 (Next.js redacted Server Components error) on a deploy whose only
source change was presentational invite UI, while typecheck, lint, unit
tests, local preview, and sibling live routes were all green — and a clean
rebuild + redeploy of the SAME commit restored it with no code, secret,
database, or auth change. The deployed server bundle, not the source, was
at fault; its exact inner trigger was unrecoverable from redacted logs.

Rules (mandatory for every production release):

- After every production deploy, smoke-test the LIVE deployment over HTTP
  (`node scripts/smoke-prod.mjs`, wired as `pnpm release:smoke`):
  `GET /` → 200, `GET /login` → 200, `GET /inside` → 200 containing the
  admin-login UI (`inside.` + `identifier`), `GET /api/account/state` →
  200, unauthenticated `GET /api/inside/health` → 403. Any 5xx is a hard
  failure. No admin credentials, no `ADMIN_SECRET_KEY`, no writes.
  (`/api/inside/*` passing proves the gate loads — it does NOT prove the
  `/inside` page renders. The page check is the load-bearing one.)
- Release success = live smoke PASS. Worker-upload success, version
  creation, and traffic cutover are never release success on their own.
- Release sequence: staging first — deploy the exact commit to the staging
  Worker (staging Supabase credentials) and pass the same smoke checks;
  then `pnpm release:build` (frozen-lockfile install → tests → Next type
  generation → tsc → lint → OpenNext build) → upload/cutover → record the
  commit SHA + Worker version ID → `pnpm release:smoke` → PASS = healthy;
  FAIL = record the live version ID and roll back manually
  (`pnpm release:rollback` prints the exact command; the operator confirms
  the target) → smoke again after rollback.
- On smoke FAIL, do not start by editing auth, secrets, admin_users, or
  the database. First re-verify determinism (clean tree, frozen lockfile,
  recorded toolchain in `package.json`) and rebuild + redeploy the same
  commit. Rollback restores code, never secret values.
- Determinism floor: `packageManager` (pnpm 11.21.0) is the only pnpm
  selector in the repository. Node is pinned exactly in `.nvmrc` +
  `.node-version` and mirrored by `engines.node` (24.22.1, the Cloudflare
  build-image default). Every install is `pnpm install --frozen-lockfile`
  (verified on pnpm 11.21.0 — project `.npmrc` was empirically found NOT to
  enforce it, so enforcement lives in the release script flag and CI, not in
  config). Any `pnpm-workspace.yaml` resolution config (`overrides`, etc.)
  must land in the SAME commit as the regenerated `pnpm-lock.yaml`, or a
  frozen install fails with `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH`. Never
  upgrade the toolchain as part of a release.
- Turbopack's persistent build cache is OFF by design:
  `experimental.turbopackFileSystemCacheForBuild: false` in
  `next.config.ts`. Next 16.3+ persists Turbopack's database under
  `.next/cache/turbopack`, and Cloudflare Workers Builds caches
  `.next/cache` project-wide. A partially restored cache (a `.meta` whose
  referenced `.sst` is missing) makes Turbopack panic with
  `TurbopackInternalError` / `Failed to lookup task ids` instead of treating
  it as a cache miss, which fails the deploy until someone clears the cache.
  Builds are ~20s clean, so reliability beats the cache. A build must always
  succeed with `.next` deleted; CI asserts no `.next/cache/turbopack`
  directory is ever written and that repeated builds emit no Turbopack error.
- Pre-merge gate: `.github/workflows/ci.yml` (single job `validate`) runs
  frozen install → lockfile-unchanged assertion → `next typegen` →
  `tsc --noEmit` → lint → `test:inside` → clean OpenNext build (asserting
  `.open-next/worker.js` and `.open-next/assets/_next` exist) → two
  consecutive rebuilds → one rebuild with a deliberately corrupted
  `.next/cache/turbopack` present, on every PR to `main`, every push to
  `main`, and on demand. A merge that cannot build must not be mergeable.
- Deploy the exact verified commit once: Cloudflare build command is
  `pnpm exec opennextjs-cloudflare build`, deploy command is
  `pnpm exec opennextjs-cloudflare deploy` (one install, one build, one
  deploy — install runs with `SKIP_DEPENDENCY_INSTALL=1` so Cloudflare's
  automatic install cannot race it). Never deploy a commit other than the
  one that passed CI and staging; never run two production deploys at once.
- Stale deployment documentation is itself a reliability defect: this
  section previously claimed Cloudflare was "planned, not yet implemented"
  while production was already live.

### Framework and adapter compatibility is a release invariant (Dec 2026 production incident)

Production incident (Dec 2026): production ran Next.js 16.4.5 with
`@opennextjs/cloudflare` 1.20.8. Next.js 16.4 loads
`.next/server/preview-props.json` during server initialization
(`NextNodeServer.getPreviewProps()`, reached from the `Server` constructor).
OpenNext 1.20.8's build-time manifest inlining did not include
`preview-props.json`, so the generated Worker threw
`Unexpected loadManifest(/.next/server/preview-props.json) call!` during
Worker initialization — before the homepage could render — and Cloudflare
returned Error 1101 / HTTP 500 for every request.

Why existing checks did not catch it: the OpenNext peer-dependency range
allowed the Next.js/OpenNext combination, dependency installation succeeded,
and ordinary compilation/type checking passed. None of that proves the
generated Worker can start. The incompatibility only became clear when the
generated Worker was actually executed. A permissive peer range is not proof
of runtime compatibility.

Root cause: the framework and its Cloudflare adapter were not upgraded and
validated as a compatible pair. This was a framework/adapter integration
incompatibility, not a generic Next.js defect.

Confirmed fix: `@opennextjs/cloudflare` was upgraded from 1.20.8 to 1.20.20
(preview-props inlining first shipped in 1.20.12,
opennextjs-cloudflare#1356), and `scripts/verify-opennext-manifests.mjs`
was added. The guard runs after the clean OpenNext build in CI (`validate`)
and in `pnpm release:build`, and fails when a manifest produced by Next.js
is not correctly inlined into the generated Worker handler (it currently
checks `/server/preview-props.json` specifically, and passes when that
manifest is not generated by the installed Next.js version). Known
limitation: the Cloudflare Workers Builds build command is
`opennextjs-cloudflare build`, which does not run the guard — the pre-merge
protection is the CI/`release:build` execution above, so bypassing CI loses
it.

Rules (mandatory):

- **Treat framework + adapter as one compatibility set.** Next.js and
  `@opennextjs/cloudflare` are coupled dependencies. Never upgrade Next.js
  independently without verifying the adapter supports that exact version;
  peer-dependency compatibility never proves runtime compatibility.
- **Inspect upstream compatibility before upgrades.** Before merging
  Next.js, OpenNext, Wrangler, or related build-dependency upgrades, read
  the release notes and peer ranges, check known compatibility issues and
  whether the adapter handles new framework manifests/startup behavior, and
  upgrade related dependencies together when required.
- **Preserve the manifest regression guard.** Keep
  `scripts/verify-opennext-manifests.mjs` and run it after every clean
  OpenNext build. Never remove, bypass, or weaken it merely to make CI
  pass; extend it when a new Next.js startup manifest appears.
- **Validate the actual generated Worker.** A successful `next build`,
  TypeScript check, or dependency install is not sufficient. Build the
  clean OpenNext artifact, run the guard, and where practical execute the
  Worker locally or in the Cloudflare preview environment.
- **Staging verification before merge.** For Next.js, OpenNext, Wrangler,
  or generated-Worker changes: deploy the exact PR commit to staging,
  confirm the Worker starts, request `/` and `/login` (both HTTP 200) with
  no startup exceptions in Worker logs, and confirm the manifest guard
  passed. A successful upload or preview deployment alone is not
  application health (§12.1).
- **Preserve CI enforcement.** The CI workflow must execute the manifest
  guard after the clean OpenNext build, and framework/adapter changes must
  not silently bypass it. Where a build path (Cloudflare Workers Builds,
  above) does not run the guard, that limitation stands documented here
  and the CI check remains the blocking pre-merge gate.

---

# 13. Brand System Application (Steps 2–3 learnings)

Warm coral system, sampled from `src/app/favicon.ico` (`#FF6666` field,
`#FFCCCC` detail). Tokens live in `src/app/globals.css`; no parallel color
system may be created.

## 13.1 Token contract

- `--paper` / `--paper-2`: surfaces (warm cream). Page background stays cream.
- `--ink`: primary actions + headings (dark editorial). Primary CTAs
  (e.g. ENTER) stay dark — never coral-filled.
- `--accent` (`#FF6666`): decorative/interactive only. Contrast is
  insufficient for body text — never links, errors, or paragraph text on
  light backgrounds. Uses: tiny dots/markers, focus rings/borders, icon-fill
  accents.
- `--accent-deep` (`#A53A32`): the text-safe deeper coral, with a restrained
  warm red undertone at the deeper end of the same coral spectrum. Links on
  hover, readable error text, selected-step text, and muted ambient strokes.
- `--accent-soft` (`#FFCCCC`) + `--accent-wash` (`#FFF0EE`): borders and
  subtle emphasis backgrounds (selected pills, error/notice boxes, hover
  washes).
- `--accent-hover` / `--accent-foreground`: the coral-filled interactive
  state (e.g. Like button) + its text.

Usage ratio: ink = primary actions; paper = surfaces; coral = primary trademark
accent; deep = readable coral with a restrained red undertone; wash =
selected/error/subtle emphasis. Red never becomes a competing primary color.
Reuse these tokens everywhere; do not add arbitrary accent colors, neon, or
bright red treatments. Never make
every interactive element coral — the product should read as editorial
fashion/relationship, not generic pink dating app.

## 13.2 Applied patterns (landing, header, onboarding)

- Inputs: cream surface, thin warm border, dark text; focus is
  `border-accent` + soft coral ring (grey focus borders removed).
- Errors AND notices: boxed `border-accent-soft bg-accent-wash` with
  `text-accent-deep` (or `text-ink` for neutral notices). No green/red
  one-off boxes; bright coral never used as body text.
- Secondary actions: transparent/cream + warm border + dark text; coral only
  on hover/focus (`hover:bg-accent-wash hover:border-accent-soft
  hover:text-accent-deep`).
- Progress/context text stays understated; coral allowed only as a tiny
  step marker dot — no large progress bars.
- Hamburger/menu buttons stay cream/unfilled; coral appears only as hover
  wash and focus ring.
- Every interactive element keeps a visible coral keyboard-focus outline
  (global `:focus-visible`); components must not opt out with
  `focus-visible:outline-none`.
- 44px minimum touch targets everywhere, including icon-only buttons
  (photo remove ×) and in-card retry/remove actions.

## 13.3 Scope discipline

Steps 2–3 covered tokens, landing, header, and onboarding only. Discover,
Matches/Chat, profile editing, settings, auth/session, Supabase/RLS,
routing, and image logic were not redesigned; only token-substitution
edits that clearly conflicted (error boxes, focus states) were carried
over where the new system already existed. Later visual steps must follow
§13.1–§13.2 rather than inventing new hex values.

## 13.4 Landing warm-coral treatment (Step 4B learnings)

The landing (`/`) now reads as warm coral/blush in the first viewport via
surface color only — no layout, copy, typography, spacing, or CTA-hierarchy
changes:

- Hero root is `bg-accent-wash` (dominant blush field; `--accent` never used
  as a full-screen background). Dark `us` wordmark + ink copy keep excellent
  contrast on the wash.
- The tiny `bg-accent` dot before "campus-only · verified · private" was
  retained as the single high-intensity brand accent — no other coral
  decoration was added (no gradients, glass, shadows, blobs, or graphics).
- Primary "ENTER THE CAMPUS →" CTA stays `bg-ink` (dark); secondary "log in"
  stays `bg-paper` so it reads as a light surface on the wash. Its hover was
  retargeted `hover:bg-accent-wash` → `hover:bg-paper-2` because the old hover
  washed out to the page background in the new context (border + deep-text
  hover states unchanged).
- Blush→cream transition is one band only: footer strip is `bg-paper` with a
  `border-accent-soft` top rule (inner divider `bg-accent-soft`). Sections
  were not given individual colors.
- Landing header blends with the hero (`bg-accent-wash/80`, existing blur
  kept, `border-transparent`); non-landing header untouched. Global
  `themeColor` was deliberately left as paper — it is shared browser chrome,
  not a landing surface. Mobile menu overlay stays `bg-paper` (secondary
  surface on wash).
- Verification: `npm run lint` clean; `npm run build` clean (23 pages);
  SSR HTML of `/` (HTTP 200) contains the wash field, dark CTA, retained
  coral dot, and intact copy. Only color-token classes changed, so 360/390/
  430/desktop layout, 44px targets, focus rings, and overflow behavior are
  unchanged by construction.

## 13.5 Global consistency pass (Step 5 learnings)

Visual-only pass over `/login`, `/onboarding/*`, `/discover`, `/matches`,
`/chat`, `/profile`, `/profile/edit`, `/settings`, `/settings/account`,
plus shared header/buttons/inputs/shells/empty-loading-error states.
No auth/session/routing/Supabase/RLS/API/swipe-physics/matching/messaging
logic changed; no dependencies added; no new color system created.

- Classification used for every hardcoded color: (1) brand/UI color →
  migrated to the §13.1 token; (2) genuine semantic state → none found
  worth keeping (all green success boxes migrated — success is conveyed
  by copy, not hue); (3) intentional image/photo overlay → preserved
  (white text on photo gradients, white progress dots, translucent
  interest pills, dark pass stamp); (4) primary dark CTA (`bg-ink`,
  `hover:bg-black`) → preserved; (5) canvas JPEG fill / browser chrome /
  third-party SVG → left alone.
- Green → brand migration (7 files): `border-green-200 bg-green-50
  text-green-800` success/notice boxes in login reset-sent,
  change-password-form, settings/account (verified + pending + done),
  profile/edit saved, and auth/update-password all became
  `border-accent-soft bg-accent-wash text-accent-deep` (neutral notices
  use `text-ink` on the same wash, matching the onboarding password
  pattern). No green/red/blue state colors remain in `src/`.
- Input language unified to onboarding: every product form input is now
  `bg-paper border-line text-ink` with `focus:border-accent
  focus:ring-2 focus:ring-accent-soft` (grey `focus:border-ink-faint`
  removed from login, profile/edit, settings/account,
  change-password-form, update-password). Update-password inputs also
  fixed `text-[15px]` → `text-base` (16px+ mobile rule).
- Pure-white UI surfaces → tokens: discover card `bg-white` → `bg-paper`,
  pass-button `bg-white` → `bg-paper`, like stamp `bg-white/90` →
  `bg-paper/90`, pass stamp `border-white/20 text-white` →
  `border-paper/20 text-paper` (same look, token-correct). Card keeps
  its `border-line` + soft ink shadow; the card was deliberately NOT
  turned pink — coral appears only on like stamp, Like button, and
  focus/selection.
- Discover (most important route): swipe physics, thresholds, springs,
  mechanics, and image strategy untouched. Empty state kept editorial
  and gained the shared caption/divider language (`discover` eyebrow +
  `bg-line-strong` rule). Match overlay moved `bg-paper` →
  `bg-accent-wash` (important-surface blush) with coral period retained
  and `hover:text-accent-deep` on keep-discovering.
- Touch targets (44px): profile/edit photo delete × `h-8 w-8` → `h-11
  w-11`, reorder arrows and retry/remove `h-8` → `min-h-[44px]`,
  profile top edit link / settings shortcuts / placeholder back link /
  back-nav links gained `min-h-[44px]` + `items-center`. Swipe actions
  were already 56px; only focus rings added.
- Focus: every keyboard-interactive element touched now carries the
  coral treatment (`focus-visible:outline-accent` or the accent
  border+ring on inputs); photo carousel prev/next zones gained a
  focus outline; no component opts out with `focus-visible:outline-none`.
- Secondary-action hover unified to `hover:bg-accent-wash
  hover:border-accent-soft hover:text-accent-deep` (replacing scattered
  `hover:bg-paper-2` / `hover:text-ink`); dark primary CTAs unchanged.
- Login feels like onboarding: same `max-w-[560px]` shell with unified
  `py-10 sm:py-14` spacing, coral-dot eyebrow (`welcome back`),
  identical input/focus/error language, dark primary CTA.
- Intentionally preserved route differences: landing keeps the dominant
  `bg-accent-wash` hero (product routes stay paper/paper-2, blush only
  on the match overlay); profile keeps `px-4` photo bleed + white-on-photo
  overlay type; matches/chat placeholders keep minimal editorial form
  with `href="/"` untouched (routing freeze); settings keeps the
  structured `bg-paper-2` account card + `bg-line` dividers without
  becoming a SaaS dashboard.

---

# 14. Waiting-Experience Architecture (current)

Status labels: IMPLEMENTED = live in code/migrations; DESIGNED = schema +
conventions decided, UI/APIs deferred; PLANNED = documented intent only;
REMOVED = deleted by an applied migration.

## 14.1 Product phases — IMPLEMENTED (current)

- PUBLIC → ONBOARDING → CAMPUS PRODUCT SESSION → PERMANENT ACCOUNT. Account
  state stays separate: `anonymous` / `permanent-unverified` /
  `permanent-verified` (via `getAccountState()`). No combined enum.
- The waiting experience includes: USN verification, permanent account,
  username, profile, permanent #spot, profile/photos, search, friend
  discovery, public profile/invite link, invite/referral, and account tools.
- Discover, swiping, likes, passes, matching, chat, countdown, and the 3D
  launch experience are **not built**. There is no launch state to unlock
  them. The UI still uses the word "pre-launch" in places; that is product
  copy for the waiting experience, not a state machine.

## 14.2 Launch state — REMOVED

- Migration `20261012000001_remove_launch_system.sql` dropped
  `public.launch_config`, removed the launch-only audit actions, and deleted
  the launch helpers/routes.
- There is no `getLaunchState()`, no `guardLaunch()`, no `launchAt`, and no
  countdown. Do not reintroduce launch gating without a new approved spec.

## 14.3 Product-state integration — IMPLEMENTED (current)

- `getProductSession()` / `guardProductSession()` /
  `destinationForStep()` / `stepPath()` are preserved; login semantics are
  unchanged. `getOnboardingState()` keeps the email-first track —
  row-exists-without-USN resolves past `usn` via the pure
  `decideOnboardingTrack()` helper; email is REQUIRED on both tracks
  (no row → `usn`; missing email including legacy skip → `email`;
  recorded email → shared tail after the real-verified Auth gate).
- `/api/account/state` returns account/onboarding state and safe display
  fields only. It does not return any product-phase field.
- No private fields are exposed (never USN, email from profile tables,
  auth IDs, or verification metadata).

## 14.4 Route gating — IMPLEMENTED (current)

- Protected product routes resolve the product session server-side and
  redirect public → `/login`, incomplete → `stepPath()`, and suspended →
  `/suspended`.
- `/discover`, `/matches`, and `/chat` do not exist. There is no
  `swipeAction()` and no user-action gate. Direct URL access cannot reach an
  unbuilt feature.

## 14.5 Permanent user identity — IMPLEMENTED (preserved)

- `auth.users.id` is the stable internal identity. `profiles.user_id`,
  `verification_records.user_id`, likes/passes/matches/messages, and future
  username/invite ownership all key off it — never username, email, USN,
  or nickname as a foreign key.

```text
auth.users.id
    ↓
stable user identity
    ↓
profile
    ↓
username / #spot / photos
    ↓
likes / passes
    ↓
match
    ↓
persistent messages
```

- `username ≠ primary relational identity`: renaming `@atharva` →
  `@atharvapatil` leaves #spot, profile, photos, likes, passes, matches,
  chat history, and invite ownership unchanged.

## 14.6 Username — IMPLEMENTED (STEP 2)

- `profiles.username TEXT NULL` with `profiles_username_format` check
  (`^[A-Za-z0-9_]{3,30}$`) and partial unique index
  `idx_profiles_username_lower ON (lower(username)) WHERE username IS NOT NULL`
  → unique, case-insensitive, URL-safe, suitable for `/u/[username]`.
- Chosen over a separate handles table: profiles already carries the
  `user_id UNIQUE` stable key and the public/private RLS split, so a new
  table adds joins without safety benefit. Lookup key only, never FK.
- Exposes no USN/email/auth ID.
- Normalization (single rule, `src/lib/validation/username.ts`, shared by
  client + server): trim surrounding whitespace, reject whitespace inside,
  preserve display casing. Uniqueness is case-insensitive via the index.
- Persistence: username is collected in the EXISTING onboarding profile step
  (`/onboarding/profile` → `POST /api/onboarding/profile`) — no new
  onboarding step, no `getOnboardingState`/`stepPath` change. That endpoint
  is the single username writer; `PATCH /api/profile` rejects `username` /
  `spot` keys so there is never a competing write path.
- Taken-ness: friendly indexed pre-check first (equality lookup, never
  `COUNT(*)`), the unique index authoritative — a `23505` race returns a
  clean 409 ("taken") with no DB detail. No frontend availability check
  is treated as truth.
- Editing rule (product decision, STEP 2): IMMUTABLE after initial set.
  Exact-casing refresh of the same name is allowed; a different name is
  rejected 409 server-side. A full username-change UX is deferred — #spot
  permanence never depends on the name either way.
- NOT YET IMPLEMENTED: username search, public `/u/[username]` profile
  page, friend search, invite links.

## 14.7 #spot — IMPLEMENTED (STEP 2, assignment wired)

- `profiles.spot INT NULL` (`profiles_spot_positive` check, partial unique
  index `idx_profiles_spot_unique`). Immutable once assigned, survives
  logout/login, username and profile changes.
- Atomic allocation via `public.campus_spot_allocator` (singleton
  `next_spot`) + `SECURITY DEFINER allocate_campus_spot()` (single
  `UPDATE … RETURNING`, row-locked). Never `COUNT(*) + 1`, never
  client-generated. Table has no grants/policies (server-only); `EXECUTE`
  granted to `authenticated` for the function only. No new allocator, no
  new privileged function, no RLS change in STEP 2.
- Assignment wiring: `POST /api/onboarding/profile` persists username +
  profile fields with `spot NULL` — profile creation never allocates, never
  touches `campus_spot_claims` or the allocator counter, so abandoned
  profile-only users consume no spot. The permanent spot is minted only at
  the completion boundary: after the first durable `profile_photos` row
  commits, `POST`/`GET /api/onboarding/photos` invokes the idempotent
  `finalize_onboarding_completion()`, which reuses the existing spot/claim
  when one exists and otherwise allocates exactly one number via
  `allocate_campus_spot()` (NULL → spot guarded write). A retry reuses the
  existing spot; a `23505` username race at profile time costs no number
  (spots are unique, never reassigned, never renumbered, never reclaimed).
- Surfaced minimally: waiting-experience panel on `/` (`@username` + `#spot`,
  current eligible waiting-student count, waiting-feature messaging) and one
  identity line on `/profile`. The count is the live aggregate of active
  profiles with at least one photo; it does not affect the permanent spot. `/`
  renders the panel for campus/permanent sessions. There is no redirect and
  no `/discover` route (it is unbuilt).

## 14.8 Profile/photos — IMPLEMENTED (gender added)

- Profile fields: nickname/age/year/branch/gender/bio/interests +
  `profile_photos` with server MIME/size limits. No image-compression
  behavior changed.
- Gender is collected during new-user profile onboarding and limited to
  exactly `Male` or `Female`. The database column stays nullable so existing
  profiles with `gender = NULL` remain valid; the SQL check permits only
  `NULL`, `Male`, or `Female`. There is no `Prefer not to say` option.
- Gender is intentionally public: `/u/[username]` and `/api/search` display
  it, with an explicit disclosure beside the onboarding and profile-edit
  selectors.
- `GET /api/profile` returns the signed-in user's own profile fields,
  including username/spot and gender. `PATCH /api/profile` updates gender
  only when the key is explicitly supplied and the value is exactly `Male` or
  `Female`; when omitted, the stored value (including `NULL`) is preserved.
  It still rejects `username`/`spot` keys.
- Legacy completed users with `gender = NULL` stay complete and can edit
  unrelated fields without selecting a gender.
- Migration `20261026000001_add_profile_gender.sql` must be applied before
  code that reads or writes gender. The `public.discoverable_profiles` view is
  service-role-only; client reads stay on the guarded search and public-profile
  routes.

## 14.9 Likes/passes — DATA MODEL PRESENT (no user-facing flow)

- `likes` / `passes` keyed by `from_user_id → auth.users.id` exist as durable
  data; no user-facing swipe/like/pass flow exists yet, so no launch check is
  wired to them. A future server-gated implementation must enforce product
  gating server-side before exposing any user action. Data model unchanged.

## 14.10 Match — IMPLEMENTED (existing persistence preserved)

- `matches(user_a_id, user_b_id)` via the `create_match_if_mutual()`
  trigger; match lifecycle stays like → mutual like → MATCH → chat.
  Messages link `match_id` + `sender_id → auth.users.id` (never username,
  email, USN).
- Chat UI + realtime are NOT BUILT (the post-launch slice never shipped; the
  launch system was removed, and no chat implementation landed).

### Existing completed users at matching time

- Existing completed users are never forced through onboarding again;
  usernames, #spots, profiles, photos, likes, and matches stay as they are.
- Existing completed profiles with `gender = NULL` remain complete and can
  edit unrelated profile fields without supplying a gender. New onboarding
  requires exactly `Male` or `Female`; profile edits accept them but never
  coerce or infer a value. The only selectable values are `Male` and
  `Female`; there is no `Prefer not to say` option.
- When a future matching feature ships, prompt completed users whose gender is
  still `NULL` to select `Male` or `Female` before matching is enabled. That
  prompt is not part of any current change, and it must not modify existing
  data or re-run onboarding.
- Gender and discovery preferences are never inferred from names, photos,
  USN, or any other profile data. `NULL` means unanswered.
- The future access guard must be backed by a real server-side check in the
  future matching implementation; client-side UI alone is insufficient.
  Server-side matching access stays denied until the required gender is set.
  (This guard is a prerequisite of the future matching implementation, not a
  feature of the removed launch system, which no longer exists.)
- Discovery preferences (`interested_in` / who the user wants to meet) and
  matching logic are out of scope for this change. No matching preferences
  ship now.

## 14.11 Persistent chat history — DESIGNED

- `messages(match_id, sender_id, body, created_at)` with match-scoped RLS
  already exists and is untouched. History/realtime UI NOT BUILT.

## 14.12 Search — IMPLEMENTED (STEP 3B)

- Username-prefix search only (`GET /api/search?q=…`): nickname search was
  never explicitly approved, so username stays the single lookup key.
- Server-backed, bounded (`SEARCH_LIMIT = 20`, `SEARCH_MIN = 2`), prefix
  match with LIKE-escaped input (no substring/fuzzy scan, no pg_trgm).
  Case-insensitive via the existing `idx_profiles_username_lower` — no
  migration, no new index, no RLS change (runs under the existing
  authenticated "discover profiles select" policy).
- Auth: completed campus/permanent sessions only (public → 401, incomplete
  → 403, single `getUser()` reused). No launch gate; search is
  product-guarded by session state only. Self excluded server-side via
  `auth.uid()`; blocks in either direction and `is_active = false` rows
  excluded.
- Response projects public fields only (`username`, `spot`, `nickname`,
  `age`, `year`, `branch`, `gender`) — `user_id` resolved internally and
  stripped. Gender is public by explicit disclosure and may be `NULL` for
  legacy profiles. Never USN/email/phone/auth ID/verification metadata. No
  `SELECT *`.
- UI: `/search` (debounced 250ms, stale responses ignored, idle/searching/
  results/empty/error states, 44px targets, mobile-first) → minimal public
  `/u/[username]` (server-resolved, public fields + photos only, username-only
  URL).
- Client: no search dependency, no polling, no photos in result rows.

## 14.13 Invite architecture — IMPLEMENTED (STEP 3D)

- Stable user-linked invite: `invites` table keyed on `inviter_user_id →
  auth.users.id` (never username, #spot, USN, or email). One active invite
  per user (partial unique index `idx_invites_inviter_active`).
- Opaque token: `encode(gen_random_bytes(16), 'hex')` — 32-char hex string.
  Never encodes USN, email, auth ID, or private data. URL format:
  `/invite/<token>`.
- Invite creation: `GET /api/invite` → `get_or_create_invite()` RPC
  (concurrency-safe via `ON CONFLICT DO NOTHING`). Same user → same URL.
- Invite landing: `/invite/[token]` server-resolved via `resolve_invite_token()`
  RPC. Returns only public inviter fields (username, spot, nickname). Never
  returns inviter_user_id, USN, email, or verification metadata.
- Attribution: `POST /api/invite/enter` sets HttpOnly cookie `us_invite` (7-day
  max-age, SameSite=Lax). Cookie survives onboarding flow. Read + cleared in
  `POST /api/onboarding/profile` after profile save.
- Referral recording: `record_referral()` RPC called once at profile completion.
  `referrals` table with `invitee_user_id UNIQUE` (idempotent, immutable).
  Self-referrals rejected.
- RLS: `invites` has authenticated-only policies (own select/insert/update).
  No anon select policy — token resolution is server-side only. `referrals`
  has inviter/invitee select policies. No public access.
- Invite availability: the invite route is NOT gated by a launch state and
  is product-guarded by the invite resolver; Discover/Matches/Chat remain
  unbuilt (not server-locked — they simply do not exist).
- Sharing: polished share-card sheet (STEP 3D.1: `InviteShareCard` preview
  with dynamic username/#spot, canvas-rendered PNG for native file share,
  Web Share → clipboard → legacy → manual fallbacks). No sharing dependency.
- Migration: `supabase/migrations/20261001000003_invites.sql` — CREATED, NOT
  YET APPLIED to hosted Supabase.

## 14.14 Image crop/compression pipeline — IMPLEMENTED (MVP-1)

- SELECT → crop (3:4, `PhotoCropDialog`) → DONE → preview → upload.
  `src/lib/photos/process.ts` does crop + resize + encode in one Canvas pass
  (long edge ≤1440, quality 0.88 start, never upscales, JPEG in → JPEG out,
  PNG/WebP in → WebP out, EXIF-orientation-aware via `createImageBitmap`
  `from-image` + `<img>` fallback, unsupported formats fail gracefully).
  Output must fit `MAX_PHOTO_BYTES`; the queue uploads preprocessed files
  directly (no second encode). Shared by `/onboarding/photos` and
  `/profile/edit`; multi-picks are framed one at a time (bounded memory).
- Storage model unchanged: `profile_photos` + `profile-photos` bucket +
  public URLs; reorder/delete/display untouched; onboarding upload now also
  cleans up its storage object when the DB insert fails (profile route
  already did). No migration, no new bucket, no new dependency.
- Measured (synthetic gradient+noise images via platform JPEG encoder at
  q88, estimates not device results): 3024×4032 → 1080×1440 in 0.40MB;
  landscape 3:4 center-crop → 1080×1440 in 0.18MB; 800×600 small source →
  450×600 no-upscale in 0.15MB. No universal ratio claimed.

## 14.15 Performance/load principles — unchanged (§4–§12 apply)

- Mobile-first, measure-before-optimizing (`[perf]` labels + durations),
  transform/opacity animations, bounded discover batches, paginated +
  debounced search, optimized images without visible quality loss.
- Waiting-experience load: no unbounded queries, no duplicate auth per
  request, no per-user polling, lightweight pages. DB/storage/API
  bottlenecks must be measured before any future feature ships.

## 14.16 STEP 2 learnings (username + permanent #spot)

- Extending the existing profile step beat a new onboarding step: the
  profiles row (keyed on `user_id`) is created there already, so username
  + spot rode the same upsert with zero `getOnboardingState`/`stepPath`/
  guard changes and no extra navigation round-trip.
- One writer per field held up: `POST /api/onboarding/profile` owns
  username + spot (first set), `PATCH /api/profile` owns legacy fields
  and hard-rejects identity keys. No competing endpoint was needed, so no
  new `SECURITY DEFINER` and no RLS change.
- Pre-check-then-index pattern: a cheap indexed equality lookup catches
  the common taken-name case before a spot number is consumed; the unique
  index stays authoritative and a `23505` race maps to a clean 409. The
  worst case is a gap in spot numbering — acceptable because spots are
  never sequential-by-count, only unique + permanent.
- Prefill on the onboarding profile page (`GET /api/profile`) gave
  pre-Step-2 complete users a claim path with no new route: they land on
  the same form, see their existing values, and add only a username.
- `/` needed to stop blindly redirecting complete sessions to /discover
  while PRE_LAUNCH (redirect loop via the launch guard); rendering a
  minimal identity panel there was the smallest correct pre-launch
  experience. Post-launch redirect behavior is unchanged.

### Spot-completion learning (allocation follows durable completion, never creation)

- `#spot` is an entry/completion number, not a profile-creation number:
  allocate only after the owned profile row AND the first durable
  `profile_photos` row both exist for the requesting user — the same tail
  `getOnboardingState()` uses for `complete` and `get_waitlist_count()`
  uses for waiting. Profile-only rows must not consume sequence numbers,
  because abandonment turns queue order into gaps.
- Completion requires durable profile + first durable photo + permanent
  spot. A profile with photos but a NULL spot is not fully complete: it
  resolves to the existing `photos` step (retryable finalization, no new
  route) until the spot exists, so a successful photo can never strand a
  completed user without a spot.
- Waiting remains independent from spot ownership: waiting is the
  active + >=1-photo aggregate (`get_waitlist_count()`), ownership is the
  per-user permanent number. Suspension flips waiting, never ownership; no
  spot predicate was added to any waiting, email-audience, or admin count.
- Allocation is idempotent and retry-safe: `finalize_onboarding_completion()`
  returns the existing spot/claim before touching the allocator, concurrent
  finalizes collapse to one number (claim `ON CONFLICT DO NOTHING` +
  NULL->spot guarded update + re-select), and natural re-entry (photo POST
  success, photos GET while spotless) retries without a client "finish"
  button. The photo itself is never rolled back to save a number.
- Existing spots are permanent: never renumbered, reassigned, reclaimed, or
  reset. Gaps remain the accepted price of uniqueness + permanence; the
  allocator counter is monotonic and profile-creation 409s no longer cost a
  number because creation no longer allocates.
- Allocator changes require a data-safety proof: no reset of `next_spot`,
  no backfill touching existing `spot` values, admin callers still refused
  (route 403 + `is_admin()` 42501 in both allocator functions), and the
  `guard_profile_security_fields()` NULL->set-with-claim rule intact.
- Production lesson: do not move spot allocation by merely moving a
  client-side call site. The completion boundary must be server-owned and
  retry-safe — verify + allocate + persist in one transaction, short-circuit
  when the spot exists, and converge on re-entry — so a successful photo
  cannot permanently leave a completed user without a spot.

> **Historical STEP logs:** the STEP 2/3 notes below record the implementation
> sequence. Their references to PRE_LAUNCH/LAUNCHED, countdown, and a future
> `/discover` are superseded by §14.1–§14.4; current routes and behavior are
> described there.

### STEP 2 status (vs. the STEP 2 brief)

IMPLEMENTED: username schema (reused), username validation/normalization
(shared helper), username persistence (single writer), case-insensitive
uniqueness (index-authoritative), #spot schema (reused), atomic allocator
(reused), idempotent assignment, profile/user linking (`user_id`),
pre-launch identity panel, PATCH guard, immutability rule.

NOT YET IMPLEMENTED: username search, public `/u/[username]` page, friend
search, invite links, countdown, Three.js, post-launch chat UI/realtime,
image compression, username-change UX (deferred product decision).

### STEP 3A status (pre-launch home)

IMPLEMENTED: real PRE_LAUNCH product home on `/` (server-rendered identity
`@username` + `#spot` from the profiles row — never client-generated,
never USN/email/auth ID); route behavior public → existing landing,
onboarding-incomplete → existing `stepPath()` step, completed + PRE_LAUNCH
→ pre-launch home, completed + LAUNCHED → existing `/discover` redirect;
minimal “you’re in” confirmation with username and real campus `#spot`, a
concise launch-email message, and a subtle share action using the existing
invite share sheet. Search and Profile are the only PRE_LAUNCH bottom-nav
destinations, in that order; Settings remains inside Profile. No
post-launch feature-status rows or unsupported waiting count appear on the
home. A dedicated, subtle pre-launch heart atmosphere sits behind the
wordmark and disappears after launch; it is separate from the public landing
animation. Profile/settings remain accessible during PRE_LAUNCH (no launch gate
on identity/account pages; profile back link returns home pre-launch,
`/discover` post-launch). Launch state stays server-authoritative
(`getLaunchState()`; no countdown, no polling, no client-clock logic).

NOT YET IMPLEMENTED: search, invites, countdown, Three.js, post-launch
chat UI/realtime, image compression.

### STEP 3B status (pre-launch search)

IMPLEMENTED: server-bounded username-prefix search (`GET /api/search`,
limit 20, min length 2, LIKE-escaped, case-insensitive on the existing
username index), authenticated-only access (completed sessions; survives
launch), public-field-only projection (no USN/email/auth ID, no
`SELECT *`), self/block/inactive exclusion server-side, debounced client
search (`/search` in pre-launch + post-launch nav, stale-guard, full
state set), minimal public `/u/[username]` profile (server-resolved,
username-only URL, public fields + photos).

NOT YET IMPLEMENTED: nickname search (never approved — username-only by
default), invite links, referral tracking, countdown, Three.js, image
compression, post-launch chat UI/realtime.

### STEP 3B learnings (search)

- Username-only held up: SPEC.md §14.12 never approved nickname search, so
  the single lookup key kept the query a bounded prefix scan on the
  existing `idx_profiles_username_lower` — no migration, no pg_trgm, no new
  RLS policy (existing authenticated discover policy sufficed).
- LIKE-escaping is load-bearing: `_` is a legal username char but a LIKE
  wildcard, so the onboarding pre-check pattern had to be reused in both
  the search API and the `/u/[username]` resolver.
- Internal-IDs-in, public-fields-out: `user_id` is selected only to exclude
  self/blocks server-side and is stripped before responding; the block
  exclusion reuses the discover two-direction model with zero block-system
  redesign.
- No launch gate on discovery-of-people: search and `/u/[username]` are
  product-guarded but launch-independent, so the feature survives launch
  while Discover/Matches/Chat stay server-locked.
- Supabase builder reassignment (`let q = …; q = q.not(…)`) blows the
  generated-type budget (TS2589) — two terminal chains (blocked / unblocked
  branch) type-check cleanly.

### STEP 3D.1 learnings (invite share card)

- Props-down beat a new fetch: username/#spot flow PrelaunchPanel →
  InviteButton → sheet, so the card preview renders with zero network and
  zero extra auth calls; only Share/Copy taps touch `/api/invite`.
- Fetch-on-tap beat fetch-on-open: the stable invite URL is fetched lazily
  on the first Share/Copy tap and cached (one invite per inviter, token
  immutable), so opening the sheet costs no request. This also kept effects
  free of state writes — the initial fetch-on-open design failed
  `react-hooks/set-state-in-effect` and `react-hooks/refs` lint, and the
  event-driven version is lint-clean with less code.
- Fixed-export canvas: a deterministic 1080×1350 PNG is HiDPI by
  construction (no DPR branching, no layout-dependent sizing), uses system
  serif/sans only (no remote fonts, no network, no library), and mirrors
  the React preview; the token and all private data stay out of the image.
- Fallback chain preserved exactly: native file share → native URL/text
  share → Clipboard API → legacy textarea+execCommand → manual readonly
  field, with the absolutize-against-origin fix kept for LAN + production.
- Reuse without building the feature: share primitives (absolutize, legacy
  copy, share text, capability detection, clipboard fallbacks) live
  UI-agnostic in `share-button.tsx`, so a future Settings "share my
  profile" reuses them; nothing Settings-specific shipped.

### STEP 3D3 status (persistent notifications)

IMPLEMENTED: `notifications` table (migration
`supabase/migrations/20261002000005_notifications.sql` — CREATED, NOT YET
APPLIED to hosted Supabase); recipient-only RLS (own select, own
update-state, no insert/delete policies) + immutability trigger (only
`read_at`/`deleted_at` may change); idempotent `create_notification()`
`SECURITY DEFINER` RPC (LIKE/MATCH/MESSAGE check, reference required,
self-notification rejected, `ON CONFLICT DO NOTHING` + reselect);
`swipeAction()` wiring (non-mutual → LIKE for recipient; mutual → one MATCH
per member, no LIKE for that event; retries reuse the existing like id);
`GET /api/notifications` (bounded, newest-first, soft-deleted excluded,
actor resolved to public username/nickname — raw actor_id never leaves the
server), `PATCH`/`DELETE /api/notifications/[id]`,
`POST /api/notifications` read-all; `/notifications` history page
(product-guarded + launch-gated like matches/chat) with read-all-on-open
and per-row soft-delete; header bell with unread badge (count rides the
existing `/api/account/state` resolution — no second fetch); MATCH CTA
`continue the conversation →` → `/chat/[matchId]` (minimal guarded
placeholder, not a chat system — no per-match route existed); LIKE links
to the existing `/u/[username]` when known. Deleting a notification never
touches the underlying like/match.

NOT YET IMPLEMENTED: MESSAGE notifications (type reserved, nothing
generates them); Supabase Realtime subscription (the project has no
realtime usage, so the spec conditional does not trigger — DB is the
source of truth, fresh state resolves per navigation); browser/OS push
(`push_subscriptions` future layer reads this same table).

### STEP 3D3 learnings (notifications)

- Server-boundary beat trigger injection: the match trigger stays
  untouched because creating the LIKE notice in a likes-trigger would race
  the match-trigger (LIKE row lands before the MATCH rows are known).
  Deciding in `swipeAction()` — match lookup first, then exactly one of
  LIKE-for-recipient vs MATCH-pair — makes mutual-suppression trivial and
  keeps notification failures from ever failing the swipe (try/catch,
  best-effort; the like/match is never gated on the notice).
- RPC-over-policy for creation: with no INSERT policy, direct client
  forging is denied at the DB (`permission denied` verified), while the
  `SECURITY DEFINER` function lets the authenticated server action notify
  the *other* user — the same shape as the invite RPCs, no service role.
  Column immutability needed a trigger (RLS policies alone cannot freeze
  `actor_id`/`type`/`reference_id` while allowing `read_at`/`deleted_at`).
- Badge-on-existing-resolution beat a new fetch: `unreadCount` rides
  `GET /api/account/state` (one `Promise.all` entry, same `getUser()`),
  so the header badge costs zero extra round-trips and one resolution
  per navigation is preserved (§6). The count query degrades to 0 when
  the migration is not applied yet, like the launch pre-migration
  fallback.
- Pre-migration degradation everywhere: every notifications read path
  (page helper, list API, badge count, swipe wiring) treats a missing
  table/function as empty/success rather than 500ing or breaking the
  swipe — verified against scratch postgres (idempotent LIKE retry
  returns the same id; MATCH pair creates exactly two rows; invalid
  type/self/null-ref rejected; type/actor rewrites rejected; direct
  INSERT denied; recipient sees only own rows).
- CTA needed a route, not a system: no `/chat/[matchId]` existed, so the
  MATCH action would have 404ed. A guarded placeholder (membership
  checked server-side under matches RLS, outsiders → `/matches`) fixes
  navigation without building any chat logic.

### STEP 3D4 status (chat MVP)

IMPLEMENTED: `/chat/[matchId]` conversation (server product + launch
guards, explicit match membership, other-participant public fields +
primary photo only, bounded 50-message history); `sendMessageAction()`
server mutation (product + launch checks, UUID-shape validation, trim /
reject-empty / reject->1000, sender from auth, generic failure, no new
API route); `Conversation` client island (optimistic send, single
`chat:<matchId>` INSERT subscription, echo reconciliation + ID dedupe,
near-bottom scroll, reduced-motion, visibility refetch, `removeChannel`
cleanup); `loading.tsx` (static skeleton) / `error.tsx` (generic +
retry); additive migration `20261004000001_chat_mvp.sql` (Realtime
publication + composite index) applied LOCAL + STAGING
(`us-justus-staging`), prod untouched; `pnpm lint` + `pnpm build` clean.

NOT YET RUN: live A↔B realtime, C-outsider, device keyboard/360-430px,
regression (§29–§30 of spec/3D4.md) — they require the running staging
app with two matched accounts. KNOWN POST-MVP: no server rate limiting
(submit-disabled only); block/unmatch revocation; keyset pagination UI.

### STEP 3D4 learnings (chat MVP)

- Publication name verified, not assumed: `pg_publication` shows exactly
  one publication (`supabase_realtime`) on local Supabase;
  `pg_publication_tables` confirms `public.messages` membership after the
  migration — the same check re-run on staging after push.
- Explicit-ownership + unchanged-RLS: page and action both query matches
  with `id` + `user_a/user_b = auth.uid()` OR (never RLS alone for page
  logic); `pg_policies` on both envs shows exactly the two original
  message policies, table columns and RLS flag untouched.
- Server page + one client island: `/chat/[matchId]` stays a Server
  Component (guards, membership, participant, history); realtime,
  composer, and optimistic state live only in `Conversation`. No
  whole-page client conversion, no new API route — visibility refetch
  reuses the RLS-scoped select directly.
- Echo reconciliation in two layers: the server-action result replaces
  the temp-ID row; the realtime INSERT dedupes by ID first, then falls
  back to matching a pending same-body row from self — rapid consecutive
  sends never duplicate.
- `react-hooks/immutability` is load-bearing: accumulating a day label
  with `let` in render fails lint; index-compared day labels
  (`days[i-1] !== days[i]`) are lint-clean with no extra state.
- Local-first migration discipline: `migration list` parity before/after,
  apply + verify locally (publication, index, policies, columns), then
  `db push` to the verified linked target (`us-justus-staging` /
  `ietruyukgqwkmsyfvxxi` — never prod). `db query --linked` can
  transiently fail with an access-token error; retry succeeds — verify,
  don't assume the first error is real.
- Validation: `pnpm lint` clean; `pnpm build` clean (`/chat/[matchId]`
  dynamic); local + staging DB checks pass; two-account live E2E NOT yet
  run.
- Validation: `npm run lint` clean; `npm run build` clean (new routes
  `/notifications`, `/chat/[matchId]`, `/api/notifications`,
  `/api/notifications/[id]`); two-account E2E (like → LIKE notice,
  mutual → MATCH pair, retry dedupe, offline persistence) NOT yet run —
  it requires the hosted migration applied plus two signed-in accounts.

### STEP 3D5 status (chat unread activity)

IMPLEMENTED: `chat_read_state` table (migration
`supabase/migrations/20261005000001_chat_read_state.sql` — applied LOCAL +
STAGING (`us-justus-staging`), prod untouched); recipient-only RLS (own
select, own update-state, no insert/delete policies) + identity immutability
trigger + `updated_at` via the existing `handle_updated_at()`;
`mark_chat_seen(p_match_id)` `SECURITY DEFINER` RPC (auth + explicit match
membership inside, latest-message resolution, idempotent upsert) and
`has_unread_chat()` `SECURITY DEFINER` RPC (single existence check over the
caller's matches); `src/lib/chat/read-state.ts` server helpers (`getSeenMap`
batched, `hasUnreadChat`, `getChatMatchIds`, `markConversationSeen`);
`getConversations()` extended with `unread` (latest id vs cursor, own-only
and never-messaged never unread, graceful pre-migration degradation — no
N+1, sorting/limits/photo loading unchanged); `/chat/[matchId]` marks seen
server-side on successful load (`Promise.all` with history, best-effort);
`markConversationSeenAction()` for live arrivals while viewing;
`/api/account/state` additionally returns `chatUnread` (boolean dot, never
a count) + `chatMatchIds` (listener scoping, match IDs only); header 💬 dot
(same `h-1.5 w-1.5 rounded-full bg-accent` language as the 🔔 dot) via
`NavSnapshot.chatUnread`; inbox rows show the same dot + medium preview
(no counts, no wash, no layout shift — fixed dot slot); `ChatActivityListener`
in the product shell (one filtered `match_id=eq.<id>` binding per known
match, payload never read, tripwire re-resolves account state) plus
`us:chat-activity` window signal from the inbox listener and the open
conversation island; `pnpm lint` + `pnpm build` clean.

NOT YET RUN: live A↔B↔C staging E2E (dot appear/clear, cross-session
persistence, outsider isolation, rapid-message dedupe) — it requires the
running staging app with two matched accounts plus a third outsider.

### STEP 3D5 learnings (chat unread — WHY this architecture)

- Chat and 🔔 notifications are intentionally separate systems that must
  never be merged: `notifications.type = 'MESSAGE'` is reserved and unused,
  `create_notification()` is untouched, `sendMessageAction()` creates no
  notification, and `unreadCount` remains exclusively notification state.
  Chat unread is per-user/per-match read cursors; a notification row must
  never represent chat state.
- Realtime is delivery/activity, never persistent read state. The 💬 dot
  needs both: Realtime (`chat:<matchId>`, `chat:inbox`, `chat:activity` —
  all filtered per-match bindings, payload content never consumed by chrome
  code) makes the UI react immediately; `chat_read_state` remembers what was
  seen across sessions (close/reopen preserves unread). Neither replaces
  the other.
- ID comparison beat timestamps for derivation: unread = latest.id <>
  cursor, gated on latest.sender <> viewer. No clock skew, no ordering
  ambiguity, and the sender's own messages can never read as unread.
- RPC-over-policy beat client writes (same shape as notifications):
  `mark_chat_seen()` verifies auth + membership inside the function and
  resolves latest itself, so the write path is server-controlled with no
  INSERT policy and no service role. The RPC additionally guards
  `auth.uid() IS NULL`, so even an anonymous EXECUTE attempt fails closed
  (verified: anon `has_unread_chat()` → `false`, anon `mark_chat_seen()` →
  `not authenticated`).
- Badge-on-existing-resolution beat a new fetch again (§6 preserved):
  `chatUnread` + `chatMatchIds` ride `GET /api/account/state` (one
  `Promise.all` entry each, same `getUser()`), so the header costs zero
  extra round-trips and one resolution per navigation is preserved. No
  polling, no `setInterval`, no new global API route.
- Read = open-with-successful-load only. Inbox presence never marks read;
  the global dot clears only when no unread conversation remains. While a
  conversation is open, live arrivals from the other user re-mark seen
  (the viewer is reading) — otherwise the dot would stick on a conversation
  being read.
- Subtle-by-construction UI: the existing accent-dot language
  (`bg-accent`, `bg-accent-wash/40`, medium-ink preview from the
  notifications list) was reused for both the header dot and inbox rows;
  no counts, no new colors, no geometry changes (fixed dot slot, 44px
  targets and 360/390/430 shells unchanged).

### DEFERRED / FUTURE AUTH CLEANUP — UPDATE-PASSWORD FORM (do NOT implement in Step 4)

- Current: `src/app/auth/update-password/page.tsx` uses a div + onClick
  submission pattern rather than a real HTML form. Enter handling is
  currently only present for the confirm-password field.
- Future change: convert the update-password password UI to a proper
  `<form onSubmit>` with the primary action as `type="submit"`, show/hide
  controls remaining `type="button"`, Enter submission from both password
  fields, existing validation preserved, existing loading/disabled behavior
  preserved, explicit duplicate-submit protection, and no UI redesign.
- Preserved Step 4 decision: the `router.refresh()` in update-password was
  removed because navigation to `/onboarding` already causes a fresh server
  render using the current session cookies.

### EMAIL VERIFICATION status (staging slice — ownership proof only)

IMPLEMENTED: `verification_records.email_verified_at` trust timestamp
(NULL = untrusted, non-null = inbox ownership cryptographically proven) +
`email_verification_tokens` hash-only table + `mint/consume` `SECURITY
DEFINER` RPCs (service-role only) + trust guard trigger (migration
`supabase/migrations/20261008000001_email_verification_trust.sql` — applied
LOCAL + STAGING (`us-justus-staging`), prod untouched);
`src/lib/email-verification/tokens.ts` (256-bit `randomBytes` → base64url,
SHA-256 hex persisted, plaintext memory-only) + `worker.ts`
(`requestEmailVerification` intake, `runVerificationTick` delivery);
`POST /api/verification/request` (bind + enqueue, 401/400/429); `/auth/verify`
(token-only URL → atomic consume → redirect `/onboarding`,
`getOnboardingState()` decides next; one generic failure card for every
failure mode). Brevo queue (`queue.ts`) UNTOUCHED — delivery guarantees
preserved. Verified: 38/38 local domain checks, 9/9 local HTTP checks,
17/17 staging checks incl. one real Brevo send (201 + provider id),
live click → `/onboarding`, replay dead, resend throttled; `tsc` + `eslint`
clean. Proof users/rows deleted; baselines restored.

NOT YET IMPLEMENTED: persistent worker runner (ticks driven externally, as
with the queue slice); `auth.users.email` linkage (deliberate — see below);
cross-account email uniqueness policy; resend UX wiring (backend resend-safe:
explicit POST + 60s cooldown); login/recovery changes (unverified addresses
must never be trusted for recovery).

### EMAIL VERIFICATION learnings (ownership slice)

- Just-in-time minting solved queue retry without plaintext storage: the
  queue stores no tokens and SHA-256 is irreversible, so the worker mints a
  FRESH token per actual send attempt (after the queue's expiry/cooldown
  gates, inside the sender wrapper) and holds the URL in closure memory
  only. Retries never reconstruct — they mint successors that invalidate
  predecessors. Only the latest delivered link is valid.
- Accepted-then-lost is inherent and documented: if Brevo accepts but the
  lease-guarded finalize fails, the retry sends a successor that kills the
  first link (at-most-once DB finalize vs at-least-once delivery). Proven
  by corrupting the lease mid-send → `lease_lost` → successor valid,
  first link dead.
- `email_verified_at`, not the legacy boolean: the old `email_verified`
  column is dead/untrusted and left untouched. RLS policies alone cannot
  freeze one column while allowing row edits, so a trigger rejects
  anon/authenticated writes to the trust timestamp (service-role server
  paths allowed) — verified: client self-certify blocked, legit email edit
  still allowed.
- `auth.users.email` deliberately untouched in this slice: `updateUser()`
  would fire Supabase's own email, and `admin.updateUserById(...,
  email_confirm:true)` would falsely certify ownership. Association is
  `verification_records.user_id` (same UID, no `signUp`); Auth linkage
  waits for the full-architecture slice.
- `redirect()` must never sit in `try/catch`: it throws NEXT_REDIRECT, so
  the catch swallowed the success redirect and rendered the failure page.
  Resolve success first, redirect after (caught live by the HTTP proof).
- Failure-status mapping matters: unauthenticated intake is 401,
  cooldown 429 (with `Retry-After`), validation 400 — the worker returns a
  `code` so the route maps without a second `getUser()`.
- Proof-harness discipline for global-claim queues: ticks claim the OLDEST
  pending job, so every test request must be followed by its tick (or an
  explicit sink drain) or later tests silently process earlier tests' jobs
  — two false failures traced to exactly this before the fix.
- Query-token URLs surface in Next RSC flight data and dev access logs as
  part of the request URL (standard for this link class, same as
  Supabase's own `token_hash` links). Accepted: single-use + 15-min TTL
  means the address-bar secret gains nothing new; the failure page never
  echoes it as visible content.
- Local-first migration discipline held again: `migration list` parity,
  local apply + full suite, then `db push` to the verified linked staging
  ref (`ietruyukgqwkmsyfvxxi` — never prod `drhticapxbhpqosrkngy`).

### INSIDE STEP 1 status (admin security hardening)

IMPLEMENTED (hardening only — no UI, no audit log, no new auth system,
no RLS change, prod untouched): rate-limit on `POST /api/inside/login`
reusing `check_login_rate_limit` (distinct `admin-ip:*` buckets, hashed
only, throttle-before-key-check, targeted-bucket reset on success);
Origin-vs-Host check (`src/lib/inside/origin.ts`) on login/logout
(foreign/malformed rejected; absent Origin allowed, auth authoritative);
`inside_admin` cookie verified as-is (HttpOnly, Secure-in-prod, Lax,
Path=/ — required for `/api/inside/*`; no `__Host-`, incompatible with
http dev) with construction extracted to `src/lib/inside/cookie.ts`;
config oracle closed (missing ADMIN_SECRET_KEY / service-role → generic
401, server-only logs, no secrets); migration
`supabase/migrations/20261009000001_inside_admin_rpc_least_privilege.sql`
— CREATED, NOT YET APPLIED (revokes `authenticated` EXECUTE on both
login resolvers; `is_admin`/admin RPCs keep session-client grants with
internal fail-closed checks). Verified: `pnpm test:inside` 39/39,
`tsc` + `eslint` clean, `next build` clean.

NOT YET RUN: live throttle enforcement, de-admined-cookie rejection
end-to-end, and the migration apply — they require the running staging
app + DB (local container down at the time; staging push deliberately
withheld). Student login route untouched (additive-only helper change).

### INSIDE STEP 1 learnings (hardening)

- Reuse-over-rebuild for the limiter: same RPC, same sha256 construction,
  only the key PREFIXES differ (`admin-ip:` vs `ip:`) so admin/student
  floods behind campus NAT never share a bucket; thresholds/window/
  fail-open stay authoritative in the DB function, shared by both callers.
- No canonical-URL config existed, so the check compares Origin against
  the request's own Host (x-forwarded-host first) — correct in dev/LAN/
  staging/prod with nothing hardcoded; absent Origin is allowed (curl/
  tests/server callers) because a browser attacker cannot strip it, and
  auth never leans on it.
- Cookie scope was already minimal-correct: Path=/inside would break
  `/api/inside/*`, and `__Host-` demands Secure which http dev cannot set.
  Extracting pure construction into a dependency-free module made flags
  unit-testable without a request context.
- Config-oracle fix has one deliberate exception: downstream DB outages
  keep the product-style 503 availability signal; only the config class
  (missing secret / missing service-role) collapses to generic 401.
- Grant narrowing needed a trace first, not a blanket revoke: both
  resolvers are service-role-only in practice (verified via callers), so
  `authenticated` was revoked there; `is_admin`/admin RPCs must keep it
  (session-client gate) with internal re-checks as defense-in-depth.
- Zero-dep tests via `node --test` on dependency-free modules; explicit
  `.ts` import extensions (node resolution) required
  `allowImportingTsExtensions` in tsconfig (noEmit-compatible; build
  verified). Route-level properties that need a request context are
  guarded by static source tests (Origin wiring, GENERIC-always-401,
  no secret interpolation in logs) until a live harness exists.

### INSIDE production-incident learning (Oct 2026 /inside 500 after deploy)

- Deploy timing is not causation: the deploy that broke `GET /inside`
  contained only presentational invite-UI changes
  (`src/app/invite/[token]/page.tsx`, no shared imports), and the same
  commit served `/inside` correctly after a clean rebuild + redeploy.
  Verify cross-route impact through imports and live behavior, never
  through deploy adjacency.
- When a critical route fails immediately after deployment while the same
  commit works locally (`next dev`, OpenNext preview, `next start`) and
  sibling live routes are healthy, do NOT modify auth, database,
  admin_users, secrets, or the admin gate first. Suspect the deployed
  artifact/runtime: confirm the live version ID, compare live static-asset
  hashes against a clean local build, check worker logs for that route,
  and prefer a clean rebuild + redeploy of the same commit before any code
  change. See the release + smoke discipline in §12.1.

### SLICE 2 status (first-year / email-first onboarding) — IMPLEMENTED

IMPLEMENTED: email-first track reachable from a quiet secondary affordance
on `/onboarding/usn` ("don't have a USN yet? continue with email" —
subordinate text action, never a competing CTA, USN validation/privacy
unchanged). Entry is `POST /api/onboarding/email` `{ emailFirst: true }`
(insert-if-missing verification row, never clobbers usn/email, same UID —
no `signUp`, no second user, no migration). State machine
(`getOnboardingState()` + pure `decideOnboardingTrack()`,
`src/lib/onboarding/track-decision.ts`): no row → `usn` (fresh); USN present
→ normal track (email REQUIRED — missing/legacy-skipped email resolves to
`email`, recorded email → shared tail); row without USN → email-first track
(email REQUIRED, skip rejected 410 and resolves to `email` — never `usn`).
Shared tail for both tracks: verified email → password via the existing
`updateUser()` conversion (same `auth.users.id`) → profile → photos →
complete (profile/photos POSTs additionally enforce
`requireVerifiedEmailForWrite()` so direct-API bypasses fail). Existing
`verified=1` / `link-expired` handling reused untouched. Email form renders
no skip affordance and required copy for every account (`emailRequired`
always true; own-row booleans only — the USN value never leaves the
server). UPDATE (email-required correction): the legacy skip path is
removed on BOTH tracks — POST `/api/onboarding/email` `{ skip: true }` →
410, POST `/api/onboarding/password` (internal identity) → 410,
`isEmailSkipAllowed()` → false, `getOnboardingState()` requires a REAL
verified Auth email (`email_confirmed_at IS NOT NULL`, non-internal) with
no profile grandfathering. Guards strengthened: `/onboarding/usn` forwards
non-`usn` steps to `stepPath()`; email/profile/photos pages keep the
complete-only guard; server state stays authoritative (no localStorage, no
client-only flags). Tests: `src/lib/onboarding/track-decision.test.ts`
(updated: skip never honored), `src/lib/onboarding/email-required.test.ts`
(8 product cases) wired into `pnpm test:inside`; `tsc` + `eslint` +
production build clean.

Email replacement after a rejected/duplicate address (QUICK FIX): a duplicate
email stays rejected at the Auth-link step with the clear "This email can't be
used right now. Try another." message, but the password step now offers a quiet
"use a different email" action (`/onboarding/email?edit=1`) in the unverified
link/pending phases only. The email entry stays editable and a resubmit
replaces the address on the SAME UID via the existing upsert (never `signUp`,
never a second row); verification + password remain required. Guards unchanged
(email page keeps the complete-only guard; no localStorage bypass). Tests:
`src/lib/onboarding/email-edit.test.ts` (7 cases) wired into `pnpm test:inside`.

NOT YET IMPLEMENTED at Slice 2 time (reported gap, not worked around):
email-based login — since closed by SLICE 3 below (the account itself was
already fully represented by the existing account/session model,
`permanent-verified`, same UID).

### SLICE 2 learnings (email-first without a migration)

- Row-existence beat a new column: the marker "email-first entered" is a
  verification row without a USN (insert-if-missing on entry), so no
  migration, no RLS change, no config change was needed — the pre-launch
  "no DB change" boundary held. The pure `decideOnboardingTrack()` helper
  keeps the rule unit-testable like `decideUsnMutation()`.
- Skip-rejection beat skip-tolerance: allowing `email_skipped` without a USN
  would strand first-year users in the `noemail`/internal-identity path with
  no USN to sign in with. The API rejects it (400) AND the state machine
  resolves such rows to `email`, so refresh/re-entry converges even if one
  ever exists.
- Page-guard asymmetry was load-bearing: `/onboarding/usn` strictly requires
  step `usn` (forwards everyone else), while email/profile/photos only guard
  `complete` — so the email-first user can sit on the email step with server
  step `email`, and refresh/re-entry/verification-return all converge via
  the same server truth. No guard was weakened; none needed strengthening.
- Shared password phase held up: the existing link → pending → password
  `updateUser()` conversion needed zero changes for first-year — the track
  difference is entirely "is an email required and is a USN present",
  resolved before the password gate, which is identical for both tracks.

### SLICE 3 status (email login for first-year accounts) — IMPLEMENTED

IMPLEMENTED: the existing `/login` experience now accepts USN **or** email
in one identifier field (`USN or email` label, `1AY22CS001 or
you@campus.edu` placeholder — no second field, no mode toggle).
Classification is server-side (`classifyLoginIdentifier()`,
`src/lib/auth/login-identifier.ts`): valid USNs take the existing USN path
exactly (`resolve_login_email()` → Supabase sign-in → `verification_records`
USN ownership check); valid non-internal emails sign in directly with
Supabase Auth (password verified by Supabase, no USN resolver, no USN
required, no fake/internal USN). Internal sign-in identities are never valid
login input. A completed first-year account (verified email + password, no
USN) signs in and resolves through the existing onboarding/product-state
machinery to the waiting-experience home (`/`); incomplete accounts land on
their existing onboarding step; no new product surface was reintroduced. The
existing rate limiter
gates both identifier types before credential work (`ip-usn:` / `ip-email:`
hashed buckets via the same `check_login_rate_limit` /
`clear_login_rate_limit` RPCs — raw IP/email/password never stored, same
limits, fail-open preserved); safe-`next` handling is untouched; every
credential failure returns the unchanged generic message (no enumeration of
USN or email existence). No migration, no RLS change, no new auth system,
no `signUp` (verified by source scan). Recovery is unchanged:
`resetPasswordForEmail` on the verified account email (Supabase-owned) works
for first-year accounts as-is. Tests:
`src/lib/auth/login-email.test.ts` (classifier, both paths, no-USN auth,
no-`signUp()` scan, generic-failure/enumeration tripwires, both-bucket rate
limiting, safe-`next`, product-state destination → `/`, UI shape) wired into
`pnpm test:inside`; `tsc` + `eslint` + production build clean.

### SLICE 3 learnings (email login without a migration)

- Classify-server-side beat two-fields-or-toggle: one input keeps the UI
  quiet and pushes the USN/email split to the pure `classifyLoginIdentifier()`
  helper, which is unit-testable like `decideOnboardingTrack()`. The client
  drops its USN-format gate (it only requires non-empty input) so emails are
  never blocked client-side; uppercase display styling was removed for the
  same reason (server normalizes either way).
- Prefix-not-migration for the limiter: the DB function treats bucket keys
  as opaque text, so `ip-email:` buckets reuse the same RPC, limits, window,
  and fail-open semantics with zero DB change — the "no DB change" boundary
  held again.
- Shared-tail beat duplicated destinations: both paths converge on one
  `respondWithDestination()` (existing `getOnboardingState()` +
  `resolveLoginNext()`), so first-year completion
  cannot drift from normal-account routing.

### Settings IA (account/settings refinement) — IMPLEMENTED

`/settings` is account/settings only — it answers "what can I configure
about my account", never "where else can I go". Final structure:

```text
SETTINGS → your account.
├── ACCOUNT card (secured / almost secured / isn't secured yet,
│   verified email + password sign-in state, secure-account CTA for
│   anonymous/unverified via /settings/account)
├── change password → (/settings/password, permanent verified only)
├── feedback → (canonical /feedback page, all complete sessions)
└── sign out
```

- REMOVED from Settings: `view profile →`, `edit profile →`,
  `manage account →`. Profile/Edit profile live in the account drawer
  + profile routes; Settings no longer duplicates them.
- REMOVED the inline `ChangePasswordForm` from the main page. Change
  password is a dedicated destination: `/settings/password`
  (server-guarded via `getProductSession()`/`guardProductSession()`,
  campus/anonymous → `/settings/account`; reuses `ChangePasswordForm`
  unchanged — same validation, loading/error/success, Supabase
  `updateUser()` behavior; no second implementation).
- Feedback is a link to the EXISTING canonical implementation —
  `src/app/feedback/page.tsx` + `FeedbackClient`
  (`src/app/feedback/client.tsx`) over `POST`/`GET /api/feedback`
  (`{ category: BUG|FEATURE|ACCOUNT|SAFETY|OTHER, message ≤2000 }`,
  session-derived identity, 5/hour throttle). No duplicate form, no
  duplicate API, no second table, no submission-logic copy. The Settings
  entry was renamed `send feedback →` to `feedback →` to read as a
  first-class destination.
- `/settings/account` is UNCHANGED: it remains the anonymous →
  permanent secure-account conversion flow (email → verify → password),
  still the `?next=` target of `/auth/confirm` and the secure/finish
  CTA destination. Only its redundant listing as `manage account →`
  on secured accounts was removed.
- Drawer unchanged: Profile / Edit profile / Settings & privacy /
  sign out. Bottom-nav, `useExistingSession()` discipline, and the
  single `/api/account/state` snapshot are untouched; the new password
  page adds zero client fetches (server guard + form island only).
- `safeNextPath()` allowlists `/settings/password` alongside the rest
  of the settings section (login `?next=` returns there correctly).
