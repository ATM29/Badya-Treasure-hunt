# START HERE — The Missing Masterpiece (Badya University)

You have the full art hunt. This file is the short path from a fresh clone to a live game. The deep reference is [README.md](README.md).

---

## What you need

| Thing | Where it comes from |
|---|---|
| A Vercel project connected to this repository | vercel.com → Add New → Project |
| A Neon Postgres database | Vercel → Storage → Create Database → Neon (injects `DATABASE_URL`) |
| A Vercel Blob store | Vercel → Storage → Create → Blob (injects `BLOB_READ_WRITE_TOKEN`) |
| Optional: a local checkout | `npm install && npm install --prefix .cache @electric-sql/pglite && npm run dev` |

Nothing else. No Supabase project, no keys in the HTML, no build step.

---

## 1. Connect the database (5 minutes)

1. Open the Vercel project → **Storage** → **Create Database** → **Neon** → connect it to the project.
   Neon's integration adds the connection string automatically. Depending on the integration version it is called `DATABASE_URL`, `POSTGRES_URL`, `NEON_DATABASE_URL` or a prefixed variant — `lib/backend.js` accepts any of them, so no renaming is needed.
   **Redeploy after connecting**, because environment variables are only read by new deployments (Deployments → ⋯ → Redeploy).
2. Install the tables — no SQL editor needed. Open **`/api/setup`** on the deployed site: the first visit reports what is missing, and an empty database installs `db/schema.sql` itself. (To re-apply on a database that already has data, send `POST {"pinHash": "<sha256 of the host PIN>"}`; the file is idempotent and never resets scores or progress.)
   Prefer the SQL editor? Pasting all of [`db/schema.sql`](db/schema.sql) into **Neon → SQL Editor** does the same thing.
   - It creates the tables, the guard triggers, the RPCs and the five art crews.
   - It is idempotent: running it twice changes nothing and never wipes a game in progress.
3. Sanity check:

```sql
select id, name from public.teams order by name;         -- 5 crews
select key, value from public.settings;                  -- roster_locked=false, hunt_started_at=''
```

If `teams` is empty, the schema did not run — paste it again and read the error.

---

### Check it from the browser

Open **`/api/health`** on the deployed site. It answers with:

```json
{"ok":true,"database":{"configured":true,"variablesFound":["DATABASE_URL"],...},
 "blob":{"configured":true},
 "schema":{"installed":true,"crews":5,"hostPinSet":true},"error":null}
```

- `database.configured: false` → no Neon connection string on this deployment (connect the store, then **redeploy**).
- `schema.installed: false` → the database is reachable but `db/schema.sql` has not been run.
- `schema.crews: 0` → the schema ran against an empty database; run it again.
- `blob.configured: false` → uploads will fail; connect a Blob store.
- `error` is a one-line plain-English explanation of the first thing to fix.

## 2. Connect file storage (2 minutes)

1. Vercel project → **Storage** → **Create** → **Blob** → connect it to the project.
   `BLOB_READ_WRITE_TOKEN` is added for you.
2. That's it. `api/upload-token.js` allows only `proof/`, `mission/` and `host-broadcast/` folders, image/video files, and 50 MB per upload.

---

## 3. Deploy

- **From GitHub:** the project is already connected — every push to this branch builds. Framework preset **Other**, no build command, root directory as-is. `vercel.json` handles the rest.
- **From a terminal:**

```bash
npm i -g vercel
vercel --prod
```

Open the deployment URL. The landing page should show four buttons and no error banner.

---

## 4. Set the host PIN

The default is **`palette`**. Change it before the event:

```sql
update public.settings
   set value = encode(sha256('your-new-pin'::bytea), 'hex')
 where key = 'host_pin_sha256';
```

The PIN unlocks `/host`, the host panel on `join.html` and the award/clear buttons on `/scoreboard.html`. The server enforces it: reviewing proof, starting the hunt, locking the roster, awarding points and wiping scores all fail with 403 without it. Use a fresh word, not a real password.

---

## 5. Test the deployment (5 minutes, before game day)

Do this with two phones and one laptop:

1. **Laptop:** open `/join.html`, expand *Host controls*, unlock with the PIN, tap **Start the hunt**.
2. **Phone A:** open `/join.html`, join *Azure Frescoes*. It should jump into the game automatically once the hunt starts.
3. **Phone B:** open `/play`, pick a different crew.
4. Solve the first riddle on Phone A (the answer key is in [`badya-host-guide.html`](badya-host-guide.html)).
5. Choose a dare, record a 10-second video, submit it.
6. **Laptop:** open `/host`, unlock, scroll to *Art dare proof review*, approve the proof. Points appear on the scoreboard.
7. **Laptop:** open `/scoreboard.html` — the board should show the crew with the new total within 5 seconds.
8. When you are done testing, reset the game from `/host` → **Reset whole game** (type `RESET`). This clears scores, letters, workshop progress, finishes and broadcasts but keeps the roster and the five crews.

If uploads fail on the real site, check that the Blob store is connected and that `BLOB_READ_WRITE_TOKEN` exists in the production environment.

---

## 6. Run the checks (optional)

```bash
npm run check       # content + render + isolated Postgres + API route suites
```

The first time, install the local Postgres engine:

```bash
npm install --prefix .cache @electric-sql/pglite
```

`npm run check` verifies 800+ content/render assertions, 90 database assertions and 10 route tests: retries, Double rules, scoring, missions, finishes, broadcast pause, deadline handling, rollback atomicity, the host PIN gate and the RESET confirmations. Nothing touches a real database.

---

## 7. Local development

```bash
npm install
npm install --prefix .cache @electric-sql/pglite
npm run dev          # http://localhost:4321
```

`.env.local` points `DATABASE_URL` at `postgres://local@127.0.0.1:4321/badya`, which switches the dev server into local mode:

- `/sql` speaks Neon's HTTP protocol on top of PGlite (seeded from `db/schema.sql` into `.dev-data/pg`);
- `/api/upload*` and `/dev-media/*` act as a Blob stand-in, so capture and submit flows work in the browser.

The real API routes are the ones running — nothing in `api/` is mocked.

---

## 8. Game-day card

| | |
|---|---|
| Players | `/play` |
| Host | `/host` |
| Roster | `/join.html` |
| Big screen | `/scoreboard.html` |
| Answers | `/badya-host-guide.html` |
| Host PIN | `palette` (change it) |
| Safety word | `MOSAIC` |
| Phrase | **mosaic marble statue** |

Read the story aloud from the host guide, agree the safety word, explain that proof is video and that the host checks the checklist, then start all five crews together.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `The database is not configured yet.` | No Neon connection string reached the function. Storage → connect (or create) the Neon database, then **redeploy** — env vars are not picked up by an existing deployment. If it is already connected, check Deployments → the function's Environment Variables for `DATABASE_URL`/`POSTGRES_URL`. |
| `{"ok":false,"error":"…does not exist"}` from an API route | `db/schema.sql` was not run, or ran against a different database. Paste it in the Neon SQL Editor. |
| Uploads fail with "Failed to retrieve the client token" | Blob store not connected, or `BLOB_READ_WRITE_TOKEN` is missing for the environment. |
| Host PIN does not work | Compare `select value from settings where key='host_pin_sha256'` with `sha256` of what you typed. Reset with the SQL in step 4. |
| Joining says "roster is locked" | The host locked it. Unlock from the host panel on `join.html`. |
| Everyone sees "The Curator's Broadcast is active" | A broadcast is open. End it from `/host`, or let it reach its deadline. |
| Nothing updates on the scoreboard | The board polls every 5 seconds; check the API is reachable and the browser tab is not offline. |
| `npm run check` fails on `data/dare-options.json` | `node scripts/generate-dares.cjs` then re-run. |
| `npm run check` fails on the host guide | `node scripts/generate-guide.cjs` then re-run. |
