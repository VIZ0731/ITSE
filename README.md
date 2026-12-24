# Campus Rooms

A full-stack study-room booking demo built for the Introduction to Software Engineering course project.

Students sign in, browse the active rooms, reserve a room for a local Oslo date and time, review their own bookings, and cancel a reservation without erasing its history. The key invariant is enforced in the database: **two active bookings for the same room may never overlap**.

> This is a self-contained course demo with sample rooms and local demo accounts. It is not connected to a university identity provider, a production calendar, or a deployed Kreosoft environment.

## What is implemented

| Capability | Implementation |
| --- | --- |
| Student authentication | Email/password login, salted `scrypt` password hashes, opaque random session tokens, revocable sign-out |
| Room catalogue | Three active sample rooms and one inactive room, shown in a responsive catalogue |
| Create booking | Room, date, start time, and end time; frontend converts Europe/Oslo wall time to UTC, server validates again |
| Conflict handling | `409 booking_overlap`, clear message, and the form keeps the student's entries |
| My bookings | Student-scoped list, active/cancelled states, chronological order, explicit no-bookings state |
| Cancel booking | Inline confirmation, ownership check, soft cancellation, idempotent repeat cancellation, slot released for rebooking |
| Persistence | SQLite file with schema, indexes, foreign keys, a check constraint, and overlap-prevention triggers |
| Failure states | Session restore error, loading/empty/error room states, pending submissions, login and API errors |
| Accessibility | Native labels and controls, visible focus, `aria-current`, summary `role="status"`, error `role="alert"`, responsive navigation with Escape to close |

## Quick start

Prerequisites: Node.js 24+ (developed and tested on Node.js 24.22.3 with npm 11) and npm. The server uses Node's built-in `node:sqlite` module, so there is no separate database to install.

```sh
npm install
npm run build
npm start
```

Open <http://127.0.0.1:3000>. A local database is created automatically at `data/campus.db` with fresh sample data.

For two-process development with API watch and Vite HMR:

```sh
npm run dev
```

The API runs on port `3000`; Vite serves the frontend on port `5173` and proxies `/api` to the API. The production build and start command above are the verified delivery path.

To restore an empty sample database, stop the server and run `npm run db:reset`. The next start recreates the schema and seed data.

### Demo accounts

Both accounts use the password `DemoPass123!`.

| Name | Email |
| --- | --- |
| Alice Demo | `alice@demo.itse.test` |
| Bob Demo | `bob@demo.itse.test` |

The accounts are visible on the login screen. They are fixtures for demonstrating and evaluating the workflow, not production credentials.

### Sample rooms

| Room | Capacity | Location | Status |
| --- | --- | --- | --- |
| Aurora Meeting Room | 8 | Demo student centre, floor 1 | Active |
| Birch Group Room | 6 | Demo library, floor 2 | Active |
| Fjord Study Room | 4 | Demo library, floor 1 | Active |
| Closed Archive Room | 2 | Demo basement | Inactive; never listed or bookable |

## Using the application

1. Sign in with either demo student.
2. On **Rooms**, choose **Reserve this room** on a card.
3. Pick a local Oslo date, start time, and end time. The initial suggestion is tomorrow, 10:00–11:00.
4. Choose **Confirm booking**. A green status message confirms the room and formatted Oslo time.
5. Open **My bookings** to see the reservation. **Refresh** reloads it from the server.
6. Choose **Cancel booking**, then either **Keep booking** or **Confirm cancellation**. Cancelled reservations remain visible with a muted **Cancelled** badge; they are not deleted.
7. **Sign out** calls the server to revoke the session and returns to the login screen.

If a requested interval overlaps an active booking, the server returns a conflict. The student stays on the form with all values preserved. Cancelling the earlier booking frees the slot for someone else.

All displayed booking times are Europe/Oslo local time. In January that is UTC+1; in July it is UTC+2. The API transports UTC instants as ISO-8601 strings.

## Configuration

Copy `.env.example` to `.env` if you want to change defaults. Both the server start and `db:reset` load a `.env` file from the project root when it exists. You can also export these variables in your shell or configure them in your process manager.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | API/production HTTP port |
| `DATABASE_PATH` | `./data/campus.db` | SQLite file path; `:memory:` is supported for tests |
| `SESSION_TTL_HOURS` | `8` | Absolute session lifetime in hours |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS so the cookie carries `Secure` |

There are no real secrets in this repository. The sample accounts are intentionally public.

## Architecture

```text
React 19 SPA (TypeScript, Vite, Luxon)
        │  same-origin fetch / JSON
        ▼
Express 5 API ──► node:sqlite (synchronous SQLite, WAL for file databases)
        │
        ├── students, sessions
        ├── rooms
        └── bookings + overlap-prevention triggers
```

The production build emits the Vite SPA to `dist/client`, bundles the server to `dist/server/index.js`, and Express serves both `/api` and the static SPA. There is no ORM, no background worker, and no external service dependency.

```text
src/
  client/
    api.ts                  API client, shared types, Oslo time helpers
    App.tsx                 session restore, workspace shell, navigation
    components/
      LoginScreen.tsx       credential form + visible demo accounts
      RoomCatalogue.tsx     loading/error/empty/cards
      BookingForm.tsx       reservation form and validation feedback
      MyBookings.tsx        history, inline cancel confirmation
      HelpPanel.tsx         in-app booking guidance
    styles.css              palette, responsive layouts, focus and motion rules
  server/
    database.ts             schema, triggers, seed data, sessions, password hashing
    app.ts                  HTTP routes, validation, authorization, error shape
    index.ts                process entry, environment configuration, shutdown
scripts/reset-db.mjs        delete local SQLite files so the next start reseeds
tests/                      API, concurrency, time-zone, and React workflow tests
docs/                       architecture decisions, API contract, traceability
```

### Booking invariant

Intervals are half-open: `[starts_at, ends_at)`. Two active bookings conflict when they are for the same room and `existing.starts_at < requested.ends_at` **and** `existing.ends_at > requested.starts_at`.

Consequences:

- Adjacent intervals such as 10:00–12:00 and 12:00–14:00 are allowed.
- Identical, partially overlapping, contained, and enclosing active intervals are rejected.
- Cancelled bookings never block a slot.
- The same time in a different room is allowed.

The rule is not implemented as a JavaScript "check then hope nothing changes" guard. SQLite `BEFORE INSERT` and `BEFORE UPDATE` triggers call `RAISE(ABORT, 'booking_overlap')` whenever an active write would overlap. The create route also wraps its transaction in `BEGIN IMMEDIATE`, so overlapping writers are serialized and a losing request receives `409 booking_overlap` with no second row. The API maps the trigger error; the UI handles it. See [docs/architecture.md](docs/architecture.md) for decisions and trade-offs.

## API contract

All endpoints except health and login require the `itse_session` cookie. Success and error bodies are JSON.

| Method | Path | Result |
| --- | --- | --- |
| `GET` | `/api/health` | `200 { "status": "ok" }` |
| `POST` | `/api/auth/login` | `200 { student }` and `Set-Cookie`; `401 invalid_credentials` |
| `GET` | `/api/auth/me` | `200 { student }`; `401 unauthenticated` |
| `POST` | `/api/auth/logout` | `204`, revokes the session and clears the cookie |
| `GET` | `/api/rooms` | `200 { rooms }`, active rooms only, name order |
| `POST` | `/api/bookings` | `201 { booking }` or `400 validation_error`, `400 invalid_interval`, `404 room_not_found`, `409 booking_overlap` |
| `GET` | `/api/bookings/me` | `200 { bookings }`, caller only, cancelled included, ascending by start |
| `PATCH` | `/api/bookings/:id/cancel` | `200 { booking }`, idempotent for an already cancelled booking; `403 forbidden`, `404 booking_not_found` |

Create-booking body:

```json
{
  "roomId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
  "startsAt": "2030-01-16T09:00:00.000Z",
  "endsAt": "2030-01-16T10:00:00.000Z"
}
```

`startsAt` and `endsAt` must be ISO instants with `Z` or an explicit offset. Local wall times without a zone are rejected rather than guessed. The start must be in the future and the end must be later than the start. A booking with status `active` and a later cancellation changes only to `cancelled` with a `cancelledAt` timestamp; the row stays in the student's history.

Errors use one envelope:

```json
{ "error": { "code": "booking_overlap", "message": "This room is already booked during that time." } }
```

Validation errors also include `details`, a list of field-level messages. The full request/response examples and status table are in [docs/api-contract.md](docs/api-contract.md).

## Security and privacy choices

- Passwords are never stored in plaintext. Each demo password uses a random salt and `scrypt`; verification uses a timing-safe comparison.
- Session tokens are generated from 32 random bytes. Only their SHA-256 digest is stored in SQLite. A successful login creates a fresh token; logout deletes it server-side.
- The cookie is `HttpOnly` and `SameSite=Lax`. `Secure` is configurable and should be enabled on HTTPS.
- Booking list and cancellation queries are scoped to the authenticated student. Cancelling someone else's booking returns `403`; nonexistent IDs return `404`.
- The server never trusts frontend time conversion or validation. Room state, UUID shape, timestamp shape, ordering, ownership, and overlap are checked server-side.
- API errors do not leak SQL, stack traces, password hashes, or session tokens. Malformed JSON returns a controlled `invalid_json` response.

Deliberately out of scope for this local demonstration: production identity provider/SSO, email verification, password reset, rate limiting, multi-tenant administration, a room-management UI, notifications, payment, deployment hardening, and horizontal scaling. The demo accounts and their shared password are visible by design. SQLite is appropriate for this single-service coursework scope; a distributed production service would need a shared database and an equivalent transactional constraint.

## Verification

```sh
npm run typecheck
npm test
npm run build
```

The automated suite runs with Vitest and covers:

- **API and persistence:** cookie/session lifecycle, logout revocation, malformed JSON, validation, inactive/unknown rooms, ownership, idempotent cancellation, slot reuse, history retention across a database reopen.
- **Concurrency:** two independent Express apps sharing one SQLite file send overlapping requests at the same time; exactly one receives `201` and the other `409`. Non-conflicting requests both commit. A raw SQL insert that bypasses the HTTP layer is also rejected by the trigger.
- **Time zone:** winter UTC+1, summer UTC+2, invalid form values, and same-day versus midnight-crossing display.
- **Browser workflows with a mocked API:** login error and recovery, sign-out, pending/disabled form state, local end-before-start validation, a real `409` response preserving all fields, successful booking, navigation to My bookings, Keep booking, confirmed cancellation, retained cancelled history, and refresh.

The production bundle was also started locally and exercised in Microsoft Edge against the real Express/SQLite server: sign-in, catalogue load, selection of Fjord Study Room, booking confirmation, a repeat request showing the overlap message with inputs unchanged, and My bookings showing both an active and a cancelled record. HTTP checks confirmed the compiled HTML, JS, CSS, static fallback, session cookie, booking creation, overlap rejection, cancellation, and history.

The mock-API browser tests do not replace the live check, and neither is a substitute for testing on a deployed Kreosoft URL. Deployment to Kreosoft has not been performed by this repository's build.

## Further documentation

- [Architecture and decisions](docs/architecture.md)
- [API contract and examples](docs/api-contract.md)
- [Requirements traceability and verification checklist](docs/verification-checklist.md)
- [Setup guide](docs/setup-guide.md)
