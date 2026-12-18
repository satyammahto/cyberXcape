# TECH ARENA 2.0 — CYBERXCAPE

A two-stage competition website with a full admin panel.

- **Stage 1 · Quiz.** Multiple-choice questions on a timer. Grading happens on the server, with optional negative marking and a speed bonus.
- **Stage 2 · Programs.** Squads that qualify fix JavaScript functions. The server runs their code against hidden test cases in a locked-down sandbox.
- **Admin panel.** Dashboard and live control, participants (with a per-answer drill-down), a question editor, a program editor, results with CSV export, a winners podium and settings.
- **Database.** Supabase Postgres when configured, otherwise a local JSON file.

---

## Quick start (local)

```bash
npm install
cp .env.example .env        # then edit ADMIN_PASSWORD and CYBERXCAPE_HMAC_SECRET
npm run dev                 # http://localhost:3000
```

- Participants: open `/` and enter the access code (default `CYBER26`) plus a team name.
- Admin: open `/#admin`. Sign in with `ADMIN_ID` / `ADMIN_PASSWORD` from `.env`.

Without Supabase settings the app saves to `.cyberxcape-state.json`. That's fine for testing, but **the file is wiped on every restart of a Cloud Run / AI Studio deployment**. Use Supabase for the real event.

## Connect Supabase

1. Create a project at [supabase.com](https://supabase.com) (the free plan is enough).
2. Open **SQL Editor → New query**, paste all of [`supabase/schema.sql`](supabase/schema.sql), then click **Run**.
3. Open **Project Settings → API keys** and copy:
   - the Project URL → `SUPABASE_URL`
   - the **service_role / secret** key → `SUPABASE_SERVICE_ROLE_KEY`
4. Restart the server. The log should say `Storage: Supabase`, and the admin dashboard shows a **Supabase** badge.

On first boot the server copies the default 15 questions and 4 programs into the database. After that, the admin panel is the source of truth.

**Security:** only the Express server talks to the database. Every table has Row Level Security on and no policies, so the public anon key can't read or write anything. Keep the service_role key on the server and never put it in frontend code.

### Tables

| Table | What it holds |
|---|---|
| `arena_settings` | One row: phase, timers, access code, cutoff, max squads, shuffle flags (question/options/programs), max strikes, speed bonuses, logos |
| `arena_questions` | Stage 1 MCQs: prompt, options, correct index, points, negative marks, option shuffle lock, active flag, order |
| `arena_challenges` | Stage 2 programs: description, starter code, reference solution, test cases (JSON), points |
| `arena_teams` | Squads: members, solo or duo, 4-digit join PIN, status, strikes and violation log, timestamps, saved answers/code |
| `arena_results` | Graded result per squad: stage scores, correct count, tests passed, times, HMAC proofs, total |
| `arena_runtime` | Single-row runtime lock (`id = 1`) used to detect if multiple server containers are sharing the database |

You can browse or export any of these from the Supabase Table Editor.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `ADMIN_ID` | no | Default `ADMIN` |
| `ADMIN_PASSWORD` | **yes in production** | With `NODE_ENV=production` and no password set, admin login stays disabled |
| `CYBERXCAPE_HMAC_SECRET` | **yes in production** | Long random string. Signs sessions and score proofs. If it changes, saved results show as "Unverified" |
| `SUPABASE_URL` | recommended | e.g. `https://abcd.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | recommended | service_role / secret key (server only) |
| `PORT` | no | Default 3000 |

## How an event runs

```
Squads join with the access code ─► Waiting room
Admin: Start Stage 1 ─────────────► Quiz (timer starts, answers autosave)
Admin: End Stage 1 & qualify ─────► Server grades, applies cutoff → QUALIFIED / DISQUALIFIED
Admin: Start Stage 2 ─────────────► Qualified squads only: programs, "Test" runs visible cases
Admin: End Stage 2 ───────────────► All code graded on hidden cases → Results + Winners
```

- **Anti-cheat:** tab switches, window blur and leaving fullscreen each add a strike. The 3rd strike disqualifies the squad. Admins can re-qualify a squad.
- **Scoring:**
  - Stage 1 gives each question's points for a correct answer, takes away its negative marks for a wrong one, and gives 0 for a skip.
  - Stage 2 gives each program's points in proportion to the hidden tests passed.
  - Both stages add a speed bonus (adjustable in Settings, 0 turns it off).
  - The overall ranking goes by status first, then total score, then fastest total time.
- **Reset:** "Reset scores" keeps the squads and clears their progress. "Wipe squads" removes everyone for a new event.

## Admin panel

| Section | What you can do |
|---|---|
| Dashboard | Stage timer, start or end each stage, cutoff, live stats, top 5, proctoring feed, waiting room, reset or wipe |
| Participants | Search and filter, admit or pause, qualify or disqualify, remove; **View** opens every answer (picked vs correct), each program's code with **Run all tests**, and the strike log |
| Stage 1 · Quiz | Add, edit, duplicate, hide or delete questions, 2–6 options, points, negative marks, lock option order; import from PDF or bulk JSON |
| Stage 2 · Programs | Add or edit programs: description, starter code, reference solution, test cases (JSON args → expected, visible or hidden); **Run reference solution** checks your tests |
| Results | Overall, Stage 1 or Stage 2 ranking, integrity check (HMAC proof), Regrade Stage 1/2, per-question accuracy chart, Leaderboard / Answer Matrix / Stage 2 Tests CSV exports |
| Winners | Podium of the top 3 eligible squads |
| Settings | Access code, max squads, max anti-cheat strikes, durations, cutoff, question/option/program shuffle flags, speed bonuses, logos |

While a stage is live you can still fix the wording of its questions or programs. Adding, removing or hiding them is blocked until that stage ends, so squads' saved answers stay valid.

## Importing questions from a PDF

In **Admin → Stage 1 · Quiz → Import from PDF**, organizers can upload any PDF up to **15 MB** (verified by MIME type and `%PDF-` magic header) and review/edit every extracted question before saving it to the quiz bank.

- **With `GEMINI_API_KEY` set:** the server uses Gemini (`ai.interactions.create`) to extract questions, options, categories, and answers cleanly — including multi-column or scanned image PDFs. If Gemini returns an error, it automatically falls back to the built-in parser.
- **Without `GEMINI_API_KEY`:** the built-in rule-based parser handles standard text PDFs using:
  - Question prefixes: `1.`, `1)`, `Q1)`, `Q1.`, `Question 1:`
  - Options: `A)`, `(a)`, `a.`, `A.` (single-column or inline on one line)
  - Answers: inline lines (`Answer: B`, `Ans - C`) or a trailing `Answer Key:` block (`1-B, 2-D`)
- **Review step:** questions missing a detected answer or matching existing prompts are flagged in the preview modal so you can pick the right option, edit wording, adjust default points/negative marks, or delete rows before confirming import.

See [`DEPLOY.md`](DEPLOY.md) for production Cloud Run single-instance settings.

## Architecture

```
Browser (React + Vite) ── fetch / Server-Sent Events ──► Express server (server/app.ts)
                                                          ├─ grading + HMAC proofs   (server/engine.ts)
                                                          ├─ program sandbox          (server/runner.ts → sandbox-child.cjs)
                                                          └─ persistence              (server/store.ts)
                                                               ├─ Supabase Postgres (arena_* tables)
                                                               └─ or local JSON file
```

- Live state is kept in the server's memory and written through to the store. Drafts are debounced, and stage changes are written right away. On SIGTERM the server flushes before it exits. **Run one server instance per event** (on Cloud Run, set min = max instances = 1).
- Participants never receive correct answers or hidden test cases.
- **Program sandbox:** each grading run starts a separate Node process with no environment variables (so no secrets), Node's permission model (no file writes, child processes or workers), a 64 MB heap, a 200 ms limit per test case and a hard kill. It needs **Node 22+**.

## Scripts

```bash
npm run dev     # server + Vite dev middleware
npm run build   # build the frontend into dist/
npm start       # production (set NODE_ENV=production; Node 22.18+ runs the .ts server directly)
npm test        # server tests (grading, sandbox, admin API, stage flow)
npm run lint    # TypeScript check
```
