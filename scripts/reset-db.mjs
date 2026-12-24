import { existsSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnvFile } from 'node:process';

const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  loadEnvFile(envPath);
}
const configured = process.env.DATABASE_PATH ?? './data/campus.db';
if (configured === ':memory:') {
  console.log('DATABASE_PATH is :memory:; nothing to reset on disk.');
  process.exit(0);
}

const target = resolve(process.cwd(), configured);
for (const file of [target, `${target}-wal`, `${target}-shm`]) {
  rmSync(file, { force: true });
}

console.log(`Removed the local database at ${target}.`);
console.log('The next server start will recreate the sample schema, rooms, and demo students.');
