# Design notes

## Overview

The production server is one Node.js process. Express serves the API under `/api` and the built React files from `dist/client`. SQLite is accessed directly with Node's built-in `node:sqlite` module. During development Vite runs the frontend on another port and proxies `/api` to Express.

The project uses one shared origin in production, so the browser sends the session cookie with ordinary same-origin `fetch` requests. The browser never talks to the database directly.

`createApp()` in `src/server/app.ts` takes the database path, an optional clock, session settings and static directory. Tests use it to create isolated apps with an in-memory database or a temporary file database.

## Database

The schema is created and seeded in `src/server/database.ts` when the server starts.

| Table | Fields |
| --- | --- |
| `students` | `id`, `email`, `full_name`, `password_hash`, `role` |
| `rooms` | `id`, `name`, `capacity`, `location`, `is_active` |
| `bookings` | `id`, `room_id`, `student_id`, `starts_at`, `ends_at`, `status`, `created_at`, `cancelled_at`, `cancellation_reason` |
| `sessions` | `token_hash`, `student_id`, `expires_at` |
| `room_closures` | `id`, `room_id`, `starts_at`, `ends_at`, `reason`, `created_by`, `created_at`, `revoked_at`, `revoked_by` |
| `audit_events` | `id`, `occurred_at`, `actor_id` plus actor name and email snapshots, `action`, `entity_type`, `entity_id`, `summary`, `details` |

Times are stored as Unix milliseconds in UTC. A booking is either `active` or `cancelled`. Check constraints reject an end time that is not after the start time, and require `cancelled_at` to be set exactly when the status is `cancelled`.

There is no separate migration CLI. `createApp()` checks the existing columns when it opens a database and adds `students.role` or `bookings.cancellation_reason` in place when needed. For a clean local database, stop the server and run `npm run db:reset`.

The seeded rooms are Aurora Meeting Room (8), Birch Group Room (6) and Fjord Study Room (4). A fourth inactive room is kept in the database but is not shown or bookable.

## Preventing double bookings

Two bookings conflict when they are for the same room, both are active, and their time intervals overlap. Intervals are half-open: a booking ending at 11:00 and another starting at 11:00 do not conflict. Cancelled bookings do not block a room and can still be seen in the student's history.

The check and the insert happen inside a `BEGIN IMMEDIATE` transaction. SQLite triggers `bookings_no_overlap_insert` and `bookings_no_overlap_update` abort a conflicting write with `booking_overlap`. The API turns that error into HTTP 409. If SQLite is busy, the API returns 503 `database_busy` so the request can be retried.

Checking only in React would be easy to bypass. Checking in a separate query before the insert could also race with a second request. The trigger makes every writer follow the same rule. With a file database the app uses WAL mode, foreign keys and a five-second busy timeout.

This design is enough for the local demo. A larger deployment would need a shared database and its own concurrency testing, but that was outside the course scope.

## Main flows

### Sign in

`POST /api/auth/login` checks the email and the salted scrypt password hash. On success the server creates a random token and stores only its SHA-256 hash in `sessions`. The raw token goes into an HttpOnly, SameSite=Lax cookie. Logout deletes the session row and clears the cookie.

`GET /api/auth/me` restores the signed-in student after a page reload. An expired or unknown session returns 401. No JWT, external identity provider or password reset flow is implemented. CSRF protection relies on SameSite cookies and same-origin JSON requests; that is adequate for the local demo but would need more work on a public server.

### Rooms and booking

`GET /api/rooms` returns active rooms. In the UI, selecting a room opens the booking form below the room cards. Switching rooms resets the form because it is keyed by room ID.

The form uses Europe/Oslo for date and time inputs. Before sending `POST /api/bookings`, the client resolves the wall-clock values with Luxon. A nonexistent spring-forward time is rejected in the form: it is not shifted forward or sent. A repeated autumn time uses its earlier occurrence (UTC+02:00), and the confirmation names that choice. Ordinary times convert directly to UTC instants. The server validates the fields, checks that the room exists and is active, checks that the start is in the future, and inserts the booking with the student ID taken from the session.

If the time overlaps another booking, the API returns 409 with code `booking_overlap`. The form shows an alert and keeps the selected room, date and times. Other errors show the API message or a generic network error. A successful booking shows a confirmation with the room and Oslo time range.

### Viewing and cancelling

`GET /api/bookings/me` returns only the current student's bookings in chronological order, including cancelled ones.

Cancellation uses `PATCH /api/bookings/:id/cancel`. The server checks that the booking belongs to the signed-in student. A different student's booking returns 403 and an unknown ID returns 404. An active booking is changed to `cancelled` and its cancelled time is recorded. Calling cancel again on the same booking returns 200 without changing anything. Cancelled rows are kept so history is not lost, and they no longer take part in overlap checks.

The cancel button opens an inline confirmation in the booking row instead of using `window.confirm`.

## Time handling

- API timestamps are ISO-8601 strings in UTC with `Z`.
- Form values are wall-clock dates and times in Europe/Oslo.
- Oslo uses UTC+1 in winter and UTC+2 in summer. The conversion uses the IANA rules supplied by Luxon.
- A booking is shown with one date if it stays on the same Oslo day, otherwise the start and end dates are both shown.

The server compares stored instants rather than local strings. Clients must send explicit offsets; a bare local datetime remains a validation error. That means an autumn local time sent with `+02:00` and the same wall time sent with `+01:00` are two different instants to the API.

The browser's resolution rules are explicit in `resolveOsloDateTime()` in `src/client/api.ts`:

- A time in the spring-forward gap has no occurrence and is rejected with an inline error. The form keeps its values so the student can choose another time.
- A time repeated when clocks fall back has two occurrences. The client selects the earlier one (`+02:00` before the change) and includes a visible note in the booking confirmation.
- A unique valid time has one occurrence and is converted normally.

The automated checks use the Oslo spring transition on 31 March 2030 and the autumn transition on 27 October 2030. Those dates exercise both UTC+1/UTC+2 offsets and the gap/repeated-hour rules. This is a policy for the Oslo booking form, not a claim to cover every time zone or every possible user-supplied offset.

## Frontend

The client is React 19 with local component state. No router or state management library is used. `App.tsx` holds the active view and shared rooms/session state; each feature is a component under `src/client/components`.

The interface uses a light grey page background, white panels, a dark blue-grey sidebar and a single blue accent. It uses system fonts and no external images or fonts. The layout is a three-column room list on wide screens, two columns below 900px and one column on phones. Below 760px the sidebar becomes a bar with an expandable menu. Form controls keep their visible labels and keyboard focus outlines.

## Errors and tests

API errors use `{ "error": { "code": "...", "message": "..." } }`. Unexpected exceptions are logged on the server and returned as `500 internal_error`.

Tests are in `tests/`:

- `api.test.ts` uses Supertest and an in-memory database for routes, validation, sessions, ownership and cancellation.
- `concurrency.test.ts` starts two apps on one temporary database and checks that only one of two overlapping requests succeeds. It also tries a direct SQL insert that would bypass the routes.
- `time.test.ts` checks Oslo conversions, formatting, rejection of the spring gap and selection of the earlier autumn occurrence.
- `ui.test.tsx` renders student components with Testing Library and mocked `fetch`. It covers login/logout, room errors, booking conflicts, pending submissions, cancellation, and the spring-gap and repeated-hour behaviour at form level.
- `staff-ui.test.tsx` renders the staff workspace against a stateful API stub and follows room maintenance, a rejected spring-gap closure, cancellation with a reason and audit filtering through the DOM.

The UI tests do not check CSS or a real network. Before delivery the built app was also run in Microsoft Edge against the real Express API. That was one local browser, not a cross-browser or load test.

## Staff workspace extension

`students.role` separates learners from staff. `requireLearner` guards personal booking routes and `requireStaff` guards `/api/staff/*`; the browser uses the same role only to choose navigation. `StaffWorkspace.tsx` owns four local-state tabs for rooms, maintenance, reservations and audit, and reloads the staff views after a write.

`room_closures` stores a room, half-open interval, required reason, creator and optional revocation. Triggers `bookings_no_closure_insert` and `bookings_no_closure_update` reject an active booking that intersects an unrevoked closure with `room_maintenance`. Closure creation and room deactivation run inside immediate transactions so cancelling affected bookings, writing their reason and appending audit records commit or roll back together. A cancelled row is retained; revocation never reopens it.

`audit_events` keeps an actor snapshot, action, entity reference, plain summary and JSON details. Application transactions append rows, while `audit_events_no_update` and `audit_events_no_delete` block mutation through SQLite. The log is an operational history of staff writes, not a tamper-proof external ledger: a database owner could still drop triggers or restore a file. `tests/staff.test.ts` covers roles, room changes, closures, staff cancellation and immutability; `tests/staff-ui.test.tsx` covers the rendered staff workflow against an API stub. The final local suite has 54 passing tests. A compiled-app visual smoke check in desktop Edge also opened all four staff tabs on a fresh database; its captures and scope are recorded in [verification-checklist.md](verification-checklist.md).

## Expired sessions

`sessions.expires_at` is checked on every authenticated lookup. Expired rows are deleted by `deleteExpiredSessions()` at database open, during login and whenever `findStudentBySession` runs. A stale cookie therefore cannot act and also triggers cleanup of other expired rows. The sweep is demand-driven and startup-bound rather than a background scheduler; a dormant database still holding expired rows is swept the next time the app opens it. `tests/session-hygiene.test.ts` covers stale-cookie cleanup, login cleanup without revoking the new session, and reopening a file database. The suite now has 54 passing tests.
