# The Missing Masterpiece — Badya University art hunt 🎨

A phone-first art treasure hunt for **Badya University**: 18 campus stops, tiered performance dares with video proof, five art crews on five different routes, a mid-hunt **Curator's Workshop Challenge**, secret missions, a live scoreboard, a host broadcast/pause system, and a fountain finale where the letters spell the missing sculpture.

Players need nothing but a phone and this site. No printing, no props, no purchases.

This repository is a full art-themed rebuild of [ATM29/Arkan-Plaza-treasure](https://github.com/ATM29/Arkan-Plaza-treasure), moved off Supabase onto a Vercel-native stack.

## Stack

| Layer | Choice | Why |
|---|---|---|
| Pages | Static HTML + one inline script each (`index.html`, `join.html`, `scoreboard.html`, `game.html`) | Same zero-build shape as the original; `/play` and `/host` are rewrites of `game.html`. |
| API | Vercel Functions in `api/*.js` (Node 20, ESM) | The database URL never reaches a browser; one route per concern. |
| Database | [Neon](https://neon.tech) serverless Postgres over the HTTP driver (`@neondatabase/serverless`) | No connection pools to exhaust in serverless; triggers and RPCs stay authoritative. |
| Media | [Vercel Blob](https://vercel.com/storage/blob) browser-direct uploads with `handleUpload` | 50 MB proof videos go straight from the phone to Blob, bypassing the 4.5 MB function body limit. |
| Tests | PGlite (in-memory Postgres) + Node `vm` harness | The real `db/schema.sql` and the real page scripts are exercised with no cloud accounts. |

No Supabase, no service-role keys in the browser, no build step for the pages.

## Repository layout

```
api/                 Vercel Functions
  snapshot.js        GET  every table the phones need + server time
  join.js            POST roster actions (join, leave, move, remove, lock, start)
  game.js            POST every player/host mutation (22 actions)
  upload.js          POST Blob browser-upload handshake
  upload-token.js    POST mint the client token (folder + size + MIME checks)
lib/backend.js       Neon client, JSON helpers, snapshot payload
db/schema.sql        The only database file: tables, guards, triggers, RPCs, 5 seeded crews
game.html            The whole game (player mode + host mission control)
join.html            Roster page (players join, host locks/balances)
scoreboard.html      Live board for a projector
index.html           Landing page
badya-host-guide.html Generated host guide + full answer key (spoilers)
art-theme.css        Gallery skin shared by the pages
masterpiece-scene.svg Illustrated empty-frame scene on the join gate
data/dare-options.json 54 authored dares (18 stops × 3 difficulties)
data/art-teams.json    The five crews (mirrors the rows in db/schema.sql)
assets/vercel-blob.js  Vendored browser client for @vercel/blob (regenerate with npm run build:blob)
scripts/             Generator scripts + the local dev harness (not deployed)
tests/               Read-only content suite + isolated Postgres suite
```

## Setup, in order

### 1. Create the Neon database

1. In Vercel: **Storage → Create Database → Neon**. Connect it to this project. Neon injects a connection string as `DATABASE_URL` (older integrations: `POSTGRES_URL`, `NEON_DATABASE_URL` or a prefixed variant); `lib/backend.js` accepts any of them. **Redeploy afterwards** — existing deployments do not see new environment variables.
2. Install the tables. Either open the Neon SQL Editor (or `psql "$DATABASE_URL"`) and run **all of `db/schema.sql`**, or just open **`/api/setup`** on the deployed site — the first call reports the state, and an empty database installs itself from the file (a database that already holds data needs `POST {"pinHash": "…"}`). The file is idempotent and non-destructive, so re-running it is safe and never resets progress.
3. Confirm you see five crews:
   ```sql
   select id, name from public.teams order by name;
   ```

### 2. Create the Blob store

1. In Vercel: **Storage → Create → Blob**. Connect it to this project. Vercel injects `BLOB_READ_WRITE_TOKEN`.
2. Nothing else to configure; `api/upload-token.js` only allows the `proof/`, `mission/` and `host-broadcast/` folders, image/video content types, and 50 MB per file.

### 3. Deploy

Push the branch and import the repository in Vercel (framework preset: **Other**, no build command, output directory: repository root). `vercel.json` pins the function runtime, the `/play` and `/host` rewrites, no-store caching for `/api/*` and long caching for `/assets/*`.

Or deploy from a terminal: `npx vercel --prod`.

### 4. Host PIN

The default host PIN is **`palette`**. Change it before the event:

```sql
update public.settings
   set value = encode(sha256('your-new-pin'::bytea), 'hex')
 where key = 'host_pin_sha256';
```

The PIN is required by the server for host-only actions (starting the hunt, reviewing proof, locking the roster, awarding or clearing points). Pages send the **hash** the panel already verified, never the PIN itself. Team members still self-report their own riddles and proof, so this is a gate for a trusted group rather than full authentication — do not reuse a real password.

## Game-day links

| Page | Path |
|---|---|
| Players | `/play` |
| Host mission control | `/host` |
| Join a crew | `/join.html` |
| Live scoreboard | `/scoreboard.html` |
| Host guide + answers | `/badya-host-guide.html` |
| Deployment health check | `/api/health` |

`/host` and `/play` both load `game.html`; the mode is derived from the path (`vercel.json` rewrites keep `?mode=host|play` working too). Player mode hides the Host tab; host mode opens the PIN-gated panel after a crew is chosen.

## How a hunt runs

1. **Join:** players open `/join.html`, type their name and pick a crew (max 10 per crew). The host reviews and balances crews from the same page, then locks the roster.
2. **Start:** the host taps *Start the hunt* in `/host` (or on the join page's host panel). Every crew starts at the same instant on a different first clue.
3. **18 stops:** each crew has a fixed route. At every stop they solve a riddle, choose **one** of three dares (Cheeky / Ridiculous / Absolutely Shameless: 10 / 20 / 30 seconds of video, 3 / 4 / 5 checklist items), and upload video proof. The host approves or rejects with a comment; one original attempt plus two retries. Three rejections close that dare for zero dare points, but the letter is still released.
4. **Workshop:** after 12 stops the Curator's Workshop opens: draw one of six cards (two phone riddles, two art quizzes, two witnessed performances). +10, plus +3 under two minutes.
5. **Finale:** collect all 18 letters, walk back to Stop 1 (the Main Fountain) and type the three-word phrase. First three crews home get +10 / +6 / +3.

Optional layers: **secret missions** (+3 each), **Gallery Wall** creativity bonuses at stops 2, 8 and 14 (+1 per criterion), one **Golden Double** per crew (doubles approved dare points only, must be committed before solving that riddle), **Palette hints** (one free, then −2), and **host broadcasts** that pause all normal play behind a video request worth +1–100 points.

## Scoring reference

| Action | Points |
|---|---|
| Act I riddle (stops 1–12) / approved dare | +5 / +5, +10 or +15 |
| Act II riddle (stops 13–18) / approved dare | +8 / +8, +13 or +18 |
| Workshop pass / speed bonus under 2:00 | +10 / +3 |
| Finish 1st / 2nd / 3rd | +10 / +6 / +3 |
| Hint after the free allowance | −2 |
| Golden Double (one per crew) | + approved dare value again |
| Secret mission approved | +3 (max 9) |
| Gallery Wall at stops 2, 8, 14 | +1 per criterion (max +9) |
| Broadcast response approved | host-set +1–100, not doubled |

## Regenerating content

```bash
npm run check          # generators in sync + content + Postgres + route suites
npm run check:ui       # content/render suite only (no database)
npm run check:db       # isolated Postgres suite only (needs .cache/pglite)
npm run check:api      # real api/*.js handlers against a throwaway database
node scripts/generate-dares.cjs            # embed data/dare-options.json into game.html
node scripts/generate-guide.cjs            # rebuild badya-host-guide.html from game.html
node scripts/update-route-contract.cjs     # only after an intentional route/copy change
```

`npm run check` fails if `game.html` and `data/dare-options.json` or the host guide drift apart, if a letter slot changes, if a route stops being a permutation with five distinct venues per clue position, or if the SQL guards regress.

## Local development

```bash
npm install
npm install --prefix .cache @electric-sql/pglite   # local database engine (not deployed)
npm run dev                                        # http://localhost:4321
```

`npm run dev` starts a tiny Node server that:
- serves the static pages and applies the same `/play` and `/host` rewrites as `vercel.json`;
- mounts `scripts/pgless-proxy.mjs` at `/sql`, which speaks Neon's SQL-over-HTTP protocol on top of PGlite. It seeds `db/schema.sql` into `.dev-data/pg` on first run, so the **real** API routes run unchanged;
- mounts `scripts/blob-stub.mjs` for `/api/upload*` and serves saved files from `/dev-media/*`, so capture/upload flows can be exercised without a Blob store.

Any `DATABASE_URL` that starts with `postgres://local` selects this mode (`.env.local` does it for you). Real proof uploads can only be tested on the deployed site, because the browser talks to `blob.vercel-storage.com` directly.

## Security and privacy notes

- The database URL and the Blob token exist only as Vercel environment variables; browsers never receive either.
- The host PIN is hashed with SHA-256 in `settings`. The browser compares the hash to unlock the panel, and `api/game.js` + `api/join.js` re-check the same hash on every host-only action (403 otherwise). Proof, riddles and missions are still reported by the phones themselves, so players are trusted not to lie about their own progress.
- `npm run check` includes `tests/api-routes.test.mjs`, which invokes the real handlers against a throwaway database and asserts the 403 gate, the RESET confirmation and the 409 mapping.
- Upload folder, content type and size are enforced server-side when minting the upload token.
- Proof media is public-by-URL (Blob `access: 'public'`). Tell players before they record, ask consent before filming anyone, and never require a pose someone is uncomfortable with.
- `db/schema.sql` has no `grant` statements or RLS policies: with Neon, only your Vercel project holds the connection string.

## Credits

Concept, structure and feature set ported from [ATM29/Arkan-Plaza-treasure](https://github.com/ATM29/Arkan-Plaza-treasure). Badya University venue research, art copy, dares, crews and artwork are new for this build.
