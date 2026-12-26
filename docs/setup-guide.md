# Setup guide

## Requirements

- Node.js 24 or newer (the project was tested on 24.22.3). The server uses the built-in `node:sqlite` module.
- npm, which comes with Node.js.
- Git and a current browser.

SQLite is built into the runtime, so no separate database service, container runtime or cloud account is needed.

## Install and start

Clone the repository from <https://github.com/VIZ0731/ITSE> and run the commands in the project root.

```sh
npm ci
npm run build
npm start
```

`npm ci` installs the exact versions in `package-lock.json`. The build checks TypeScript and creates the frontend and server files in `dist/`. `npm start` runs the built server on http://127.0.0.1:3000.

The first start creates `data/campus.db` and seeds the rooms and demo students. Startup prints the address and database path, for example:

```text
Campus Rooms is listening at http://127.0.0.1:3000
Database: C:\...\itse-delivery\data\campus.db
```

## Demo accounts

The three demo accounts use the password `DemoPass123!`.

| Name | Email |
| --- | --- |
| Alice Demo | alice@demo.itse.test |
| Bob Demo | bob@demo.itse.test |
| Morgan Staff | staff@demo.itse.test |

These are sample accounts shown on the login page. The app binds to localhost and is intended for local use.

## Try it

1. Sign in as Alice.
2. Choose a room. The catalogue lists Aurora Meeting Room (8 seats), Birch Group Room (6) and Fjord Study Room (4). The inactive seeded room is not listed.
3. The form starts with tomorrow's date and 10:00-11:00 in Oslo time. Change the date or times if you want, then select Confirm booking.
4. The confirmation shows the room and the Oslo time range. Submitting the same room and time again shows a conflict message and leaves the fields unchanged.
5. Open My bookings. Cancel booking opens a confirmation in the row. Confirm cancellation and the booking is marked Cancelled, stays in the list and releases the time slot.
6. Open the same room and try the same time again. It can now be booked.
7. Refresh reloads the booking list. Sign out ends the server session.

The API works with UTC timestamps. The page reads and displays dates and times in Europe/Oslo. See [api-contract.md](api-contract.md) for endpoint details.

## Settings

The defaults work without a `.env` file. To change them, copy `.env.example` to `.env` or set the variables in the environment.

| Variable | Default | Use |
| --- | --- | --- |
| `PORT` | `3000` | Server port |
| `DATABASE_PATH` | `./data/campus.db` | SQLite file path |
| `SESSION_TTL_HOURS` | `8` | Login lifetime in hours |
| `COOKIE_SECURE` | `false` | Set `true` only when using HTTPS |

`.env` and the database are ignored by Git. Do not put real passwords or secrets in the repository.

## Commands

| Command | Use |
| --- | --- |
| `npm run dev` | Start the API watcher and Vite together |
| `npm run dev:api` | API only, with reload on port 3000 |
| `npm run dev:web` | Vite frontend on port 5173, proxying `/api` to port 3000 |
| `npm run build` | Type-check and build both parts |
| `npm start` | Run the built app |
| `npm run typecheck` | TypeScript check only |
| `npm test` | Run all tests once |
| `npm run test:api` | API and concurrency tests |
| `npm run test:ui` | React UI tests |
| `npm run test:watch` | Keep tests running while editing |
| `npm run db:reset` | Delete and recreate the local database |

When working on the app, open the URL Vite prints (normally http://127.0.0.1:5173). A Vite page alone does not prove that the production build works. Run `npm run build && npm start` before handing over a change.

## Resetting the database

Bookings and sessions survive server restarts. To return to the initial sample data, stop the server and run:

```sh
npm run db:reset
```

This deletes the configured SQLite file and its `-wal` and `-shm` sidecars. Start the server again to create a fresh database. The command is meant only for the local development database.

## Common problems

| Problem | What to try |
| --- | --- |
| `node:sqlite` cannot be found | Check `node --version`. Install Node 24 or newer and open a new terminal. |
| Port 3000 is already in use | Stop the other server or choose another `PORT`. |
| The page looks out of date after pulling changes | Run `npm run build` again and restart the server. |
| Sample data looks wrong | Stop the server, run `npm run db:reset` and start again. This erases local bookings. |
| Signed in before a restart, but now the API returns 401 | Sign in again. Sessions are stored in the database, so changing the database file also removes them. |
| Login cookie is not kept on a remote host | Use HTTPS and set `COOKIE_SECURE=true`. The local demo uses HTTP and leaves it `false`. |

For an unexpected API error, compare the status and `error.code` with [api-contract.md](api-contract.md). A 409 `booking_overlap` during a repeated booking is expected.

## Files to look at first

```text
src/server/index.ts       loads settings and starts the server
src/server/app.ts         routes, validation and sessions
src/server/database.ts    tables, triggers, seed data and queries
src/client/App.tsx        session state and page layout
src/client/api.ts         fetch wrapper and Oslo time helpers
src/client/components/    UI components
src/client/styles.css     layout and component styles
tests/                    Vitest test files
scripts/reset-db.mjs      database reset script
```

The design is described in [architecture.md](architecture.md).
