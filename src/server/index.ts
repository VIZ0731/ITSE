import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';
import { createApp } from './app.js';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  loadEnvFile(envPath);
}

const port = Number.parseInt(process.env.PORT ?? '3000', 10);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}
const ttlHours = Number(process.env.SESSION_TTL_HOURS ?? '8');
if (!Number.isFinite(ttlHours) || ttlHours <= 0) {
  throw new Error('SESSION_TTL_HOURS must be a positive number.');
}

const databasePath = resolve(process.cwd(), process.env.DATABASE_PATH ?? 'data/campus.db');
const app = createApp({
  databasePath,
  sessionTtlMs: ttlHours * 60 * 60 * 1000,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  staticDir: resolve(process.cwd(), 'dist/client'),
});
const server = app.app.listen(port, '127.0.0.1', () => {
  console.log(`Campus Rooms is listening at http://127.0.0.1:${port}`);
  console.log(`Database: ${databasePath}`);
});

function shutdown(): void {
  server.close(() => {
    app.close();
    process.exit(0);
  });
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
