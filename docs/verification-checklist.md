# Verification notes

Last checked locally: 26 December 2026, on Windows with Node.js 24.22.3.

This page lists what was actually run. The app is a local course project; these checks do not cover a production deployment.

## Automated checks

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed with no TypeScript errors |
| `npm test` | 7 test files passed, 54 tests passed |
| `npm run build` | Typecheck, Vite client build and esbuild server build passed |

The 54 tests are split as follows:

- `tests/api.test.ts`: 27 tests for sign-in, sessions, room listing, booking validation, overlap responses, ownership, cancellation, history, explicit-offset transition instants and file persistence.
- `tests/staff.test.ts`: 7 Express and SQLite integration tests for roles, room management, closures, staff cancellation and audit history.
- `tests/concurrency.test.ts`: 3 tests. Two app instances share a temporary SQLite file and send overlapping requests together. One succeeds and one gets a conflict. A direct SQL insert is also rejected.
- `tests/time.test.ts`: 6 tests for Oslo winter and summer conversion, invalid input, date formatting, rejection of the nonexistent spring time and selection of the earlier autumn occurrence.
- `tests/ui.test.tsx`: 7 tests with Testing Library and a mocked `fetch`. They cover login and logout, room loading and error states, local time validation, a 409 response keeping the form values, disabled controls while submitting, creating and cancelling a booking, refreshing history, blocking a spring-gap submission, and showing the repeated-hour confirmation with the earlier UTC instant.
- `tests/staff-ui.test.tsx`: 1 rendered staff workspace workflow using a stateful API stub. It covers adding and editing a room, taking a room offline, restoring it, scheduling maintenance, rejecting a spring DST gap before a request, staff cancellation with a reason, the student-visible reason and audit filtering.
- `tests/session-hygiene.test.ts`: 3 tests for expired-session cleanup. A stale cookie removes all expired rows even for other accounts, a new login purges stale rows without revoking the replacement session, and reopening a file database removes rows left by the previous process.

The UI tests run in jsdom with mocked network calls. They do not test CSS layout or real HTTP.

## Continuous integration

The [Verify build workflow](../.github/workflows/verify.yml) repeats the three automated checks on Ubuntu using Node.js 24.22.3. It installs from the lockfile, then runs typecheck, all seven test files and the production build as separate steps. After the build it checks that the client HTML, JavaScript and CSS assets and the compiled server entry are present and non-empty. The `dist/` directory is uploaded as a run artifact and expires after seven days.

The workflow covers every pushed branch and pull requests to `main`. A green run therefore protects the same check matrix from fresh-machine setup, but still does not turn the mocked UI tests into a real browser or HTTP test.

## Browser check

The built app was run with `npm start` on http://127.0.0.1:3000 and exercised in Microsoft Edge through a temporary automated browser profile. The pass checked:

1. Alice signs in with the demo account.
2. The room catalogue shows Aurora Meeting Room (8), Birch Group Room (6) and Fjord Study Room (4). The inactive room is absent.
3. Selecting Fjord opens the booking form. A booking for 15 January 2027, 10:00-11:00 Europe/Oslo is created and the confirmation is shown.
4. Submitting the same room and time again shows the overlap alert. The selected room, date, start and end remain unchanged.
5. My bookings shows the active Fjord record. Cancel booking opens the confirmation in the row.
6. Confirm cancellation changes the badge to Cancelled, keeps the history row and removes the cancel button.
7. Creating the same booking again succeeds after cancellation.
8. No page errors or 5xx responses were observed during this pass.

The screenshots kept with the project delivery show these states. This was one desktop browser and one viewport, not a cross-browser or mobile-device test.

## Oslo daylight-saving browser check

The compiled app was also exercised in headless Microsoft Edge on a fresh temporary database on 26 December 2026:

1. Fjord Study Room, 31 March 2030 at 02:30-03:30 was rejected with the inline message that Oslo clocks skip from 02:00 to 03:00 and that 02:30 does not exist. The form kept those values and the network log recorded zero `POST /api/bookings` requests. See [the spring-gap screenshot](evidence/oslo-spring-gap.png).
2. Fjord Study Room, 27 October 2030 at 02:30-02:45 was confirmed and the success message explicitly said that the earlier occurrence at UTC+02:00 was used for the repeated local time. See [the autumn screenshot](evidence/oslo-autumn-earlier.png).
3. A second request for the same Oslo wall time on the same room, this time with explicit `+01:00` offsets for 02:30-02:45, returned `201`. The two saved intervals were `00:30-00:45Z` and `01:30-01:45Z`, both active. This confirms the API keeps the two occurrences distinct rather than merging them by local text.

No page errors or 5xx responses occurred during this transition check.

## Other API checks

Earlier checks against the compiled server also covered a wrong password, a revoked session after logout, another student trying to cancel Alice's booking (403), and reading the same records after restarting the process. The same behaviour is covered by the API tests above.

## Manual check

To repeat the main flow from a fresh database:

1. Follow [setup-guide.md](setup-guide.md) to install, build and start the app.
2. Sign in as `alice@demo.itse.test` with `DemoPass123!`.
3. Pick a room and a future date and time in Oslo. Confirm the booking.
4. Confirm the same details again to see the overlap message and check that the inputs stay filled.
5. Try an interval that starts when the first one ends. It should be accepted.
6. Open My bookings. Choose Cancel booking, first select Keep booking and check that nothing changed. Then cancel and confirm.
7. Open the same room and time again. It should be bookable because cancelled records do not reserve the slot.
8. Sign out and sign in as Bob. Alice's bookings should not be listed.
9. Restart the server. The bookings should still be there.

Run `npm run db:reset` after testing if the sample data needs to be clean again.

## Not included

The project does not implement or claim:

- a public deployment or a service running on a university server;
- university SSO, registration, email verification, password reset or MFA;
- payments, approvals, recurring bookings or email reminders;
- load, soak or multi-browser testing;
- CSRF tokens, rate limiting or production security headers;
- a general time-zone policy outside the Europe/Oslo form. The Oslo spring gap and autumn repeated hour are handled and tested as described above, but arbitrary zones and offsets supplied by other API clients are outside this workflow.

Those items were outside the scope of this local demo. SQLite, sample accounts and the seeded rooms are deliberate choices described in [architecture.md](architecture.md).

## Staff workspace checks added 26 December 2026

The staff extension passes typecheck, production client/server builds and 54 tests in seven files: API 27, staff integration 7, concurrency 3, Oslo time 6, student UI 7, staff UI 1 and session hygiene 3. The seven integration cases use the real Express app and in-memory SQLite, not mocked repositories. They verify that staff cannot create personal bookings, students receive 403 from management routes, room validation and duplicate names, room deactivation cancelling only upcoming bookings, reasons retained in student history, audit immutability at the SQLite layer, maintenance cancellation and adjacent-interval rules, ended-window revocation refusal, idempotent staff cancellation and audit summaries/details. The rendered staff UI case drives the component through a stateful fetch stub; it protects interaction and disabled states but still does not exercise real HTTP or CSS.

### Expired-session hygiene

Sessions are valid only while `expires_at > now`. `deleteExpiredSessions()` removes rows with `expires_at <= now`. The sweep runs when the app opens a database, on login inside `createSession`, and during every `findStudentBySession` lookup. The last case means presenting any stale cookie also removes unrelated expired rows. Invalidating one expired row does not touch an unexpired row for another account, and opening an existing file database clears rows left behind by a previous process. Rows for accounts that never return and never cause another lookup are not removed until the next startup, login or authenticated lookup; there is no background timer.

### Real Edge visual smoke check

The production bundle was started as one compiled Node process on a fresh temporary SQLite database. I signed in through Microsoft Edge as `staff@demo.itse.test` and checked the rendered Staff workspace. The pass confirmed:

1. role-aware navigation shows only Staff workspace and the account is Morgan Staff; the Rooms tab reports 4 rooms and renders the add form plus existing room cards;
2. Maintenance renders its room, date, start, end and reason controls and explains the Oslo DST rule;
3. Reservations renders the status filter and its empty-state message on the fresh database;
4. Audit log renders its filter and explains append-only recording; it is empty before any staff write.

The four full-window captures are [Rooms](evidence/staff-workspace-edge.png), [Maintenance](evidence/staff-maintenance-edge.png), [Reservations](evidence/staff-reservations-edge.png) and [Audit log](evidence/staff-audit-edge.png). This was a visual and navigation smoke check in one desktop Edge viewport with no staff write performed in that browser session; state-changing staff behaviour is covered by the integration and rendered-component tests above. It is not a cross-browser or CSS regression matrix. Configuration, API examples and design notes are in [setup-guide.md](setup-guide.md), [api-contract.md](api-contract.md) and [architecture.md](architecture.md).
