# Campus Rooms

A study room booking web app built for the Introduction to Software Engineering course. Students can sign in, see the available rooms, make a booking, and cancel their own bookings.

The app is a local project. SQLite stores the data and the frontend and API run on the same server.

## Run locally

You need Node.js 24 or newer and npm. SQLite is built into the runtime, so no separate database or container is required.

```bash
npm install
npm run build
npm start
```

Open http://127.0.0.1:3000.

For development with automatic reload:

```bash
npm run dev
```

Vite serves the frontend on http://127.0.0.1:5173 and proxies `/api` to the Express server on port 3000.

### Demo accounts

| Account | Role | Email | Password |
| --- | --- | --- | --- |
| Alice | Student | alice@demo.itse.test | DemoPass123! |
| Bob | Student | bob@demo.itse.test | DemoPass123! |
| Morgan | Staff | staff@demo.itse.test | DemoPass123! |

The staff account is added to an existing local database at the next start. Schema additions for roles and cancellation reasons are applied in place. A room name is unique regardless of letter case.

The database is created and seeded on first start. To delete it and start again, run `npm run db:reset`. Stop the server before resetting.

## What the app does

- Signs students in with an email and password. The session is kept in an HttpOnly cookie.
- Shows the active rooms with their location and capacity.
- Lets a student choose a room, date, start time and end time.
- Rejects bookings for inactive or unknown rooms, invalid times, and overlaps. If the time is already taken, the form keeps what the student entered.
- Lists the signed-in student's bookings, including cancelled ones.
- Lets a student cancel their own booking after an inline confirmation. The record stays as cancelled and the time can be booked again.
- Gives staff a separate workspace for adding and editing rooms, hiding or restoring rooms, scheduling maintenance closures and cancelling reservations with a required reason.
- Cancels overlapping upcoming reservations when a room is taken offline or a maintenance window is created, and keeps the reason visible in the student's history.
- Records staff writes in an append-only audit log. SQLite triggers reject direct update or delete attempts against audit rows, and room/maintenance checks prevent a new active booking from overlapping a closure.

All times are entered and displayed in Europe/Oslo. The API stores UTC timestamps. A booking uses a half-open interval, so 10:00-11:00 and 11:00-12:00 can follow each other without overlapping. When Oslo clocks spring forward, a wall-clock time that does not exist is rejected instead of shifted. When clocks fall back, a repeated local time uses its earlier occurrence (UTC+02:00) and the confirmation says so.

The overlap checks for bookings and maintenance are enforced in SQLite with immediate transactions and triggers. They do not rely only on a check in the browser or in a route handler. A staff account cannot create or cancel personal student bookings; student accounts receive `403` from `/api/staff/*`.

Email reminders, university login and production deployment are not part of this version.

## Configuration

All settings have defaults. Put overrides in a local `.env` file when needed.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | Port for the production server |
| `DATABASE_PATH` | `./data/campus.db` | SQLite file path |
| `SESSION_TTL_HOURS` | `8` | How long a login session lasts |
| `COOKIE_SECURE` | `false` | Set to `true` when the app is served over HTTPS |

The runtime database and `.env` should not be committed.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Run the API and Vite development server |
| `npm run build` | Type-check and build the client and server into `dist/` |
| `npm start` | Run the built server |
| `npm test` | Run the Vitest suite |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run db:reset` | Recreate the local database |
| `npm run test:api` | Run API and concurrency tests |
| `npm run test:ui` | Run React UI tests |

## Automated verification

Every pushed branch, pull request targeting `main`, and manual run uses the [Verify build](.github/workflows/verify.yml) workflow. It runs on Ubuntu with the tested Node.js 24.22.3 release and performs these checks in order:

1. `npm ci` installs the exact dependency tree from `package-lock.json`.
2. `npm run typecheck` checks all TypeScript sources.
3. `npm test -- --reporter=verbose` runs the API, staff workflow, concurrency, time-zone and React UI tests.
4. `npm run build` creates both production bundles.
5. A shell check confirms the client HTML, JavaScript and CSS assets and the compiled server entry exist and are non-empty.
6. The `dist/` output is attached to the run as the `campus-rooms-build-<commit>` artifact for seven days.

The workflow is a regression gate, not a replacement for the browser walkthrough. The React tests use a mocked `fetch`; a green run proves that the production bundles were created, not that they were deployed or manually exercised in a browser.

## Project layout

```text
src/
  client/
    App.tsx              page shell and navigation
    api.ts               fetch helper and Oslo time helpers
    components/          login, rooms, booking form, bookings, help, staff workspace
    styles.css
  server/
    index.ts             server startup
    app.ts               Express routes and session handling
    database.ts          schema, seed data and SQLite setup
tests/
  api.test.ts            HTTP integration tests
  staff.test.ts          roles, room maintenance, closures, staff cancellation and audit checks
  concurrency.test.ts    overlap checks with two app instances
  time.test.ts           Oslo time conversion and formatting
  ui.test.tsx            student React workflows with a mocked fetch
  staff-ui.test.tsx      rendered staff workflow with a stateful API stub
  session-hygiene.test.ts expired-session row cleanup
docs/
  architecture.md        components, data model and booking rules
  api-contract.md        endpoints and response formats
  setup-guide.md         setup, reset and troubleshooting
  verification-checklist.md  checks and manual test steps
  diagrams/              six final-system diagrams and their reproducible generator
scripts/reset-db.mjs     removes and recreates the database
```

The client uses React 19 and Vite. The server uses Express 5 and the built-in `node:sqlite` module. Luxon handles time zones.

See [docs/setup-guide.md](docs/setup-guide.md) for configuration and troubleshooting, [docs/architecture.md](docs/architecture.md) for the design, [docs/diagrams](docs/diagrams/README.md) for the diagrams and [docs/api-contract.md](docs/api-contract.md) for the API.
