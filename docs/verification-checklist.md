# Verification notes

Last checked locally: 25 December 2026, on Windows with Node.js 24.22.3.

This page lists what was actually run. The app is a local course project; these checks do not cover a production deployment.

## Automated checks

| Command | Result |
| --- | --- |
| `npm run typecheck` | Passed with no TypeScript errors |
| `npm test` | 4 test files passed, 38 tests passed |
| `npm run build` | Typecheck, Vite client build and esbuild server build passed |

The 38 tests are split as follows:

- `tests/api.test.ts`: 26 tests for sign-in, sessions, room listing, booking validation, overlap responses, ownership, cancellation, history and file persistence.
- `tests/concurrency.test.ts`: 3 tests. Two app instances share a temporary SQLite file and send overlapping requests together. One succeeds and one gets a conflict. A direct SQL insert is also rejected.
- `tests/time.test.ts`: 4 tests for Oslo winter and summer conversion, invalid input and date formatting.
- `tests/ui.test.tsx`: 5 tests with Testing Library and a mocked `fetch`. They cover login and logout, room loading and error states, local time validation, a 409 response keeping the form values, disabled controls while submitting, creating and cancelling a booking, and refreshing history.

The UI tests run in jsdom with mocked network calls. They do not test CSS layout or real HTTP.

## Continuous integration

The [Verify build workflow](../.github/workflows/verify.yml) repeats the three automated checks on Ubuntu using Node.js 24.22.3. It installs from the lockfile, then runs typecheck, all four test files and the production build as separate steps. After the build it checks that the client HTML, JavaScript and CSS assets and the compiled server entry are present and non-empty. The `dist/` directory is uploaded as a run artifact and expires after seven days.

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
- room administration, payments, approvals, recurring bookings or email reminders;
- load, soak or multi-browser testing;
- CSRF tokens, rate limiting or production security headers;
- special handling for every daylight-saving gap or repeated local time.

Those items were outside the scope of this local demo. SQLite, sample accounts and the seeded rooms are deliberate choices described in [architecture.md](architecture.md).
