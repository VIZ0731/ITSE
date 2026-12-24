import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DEMO_PASSWORD = 'DemoPass123!';
export const DEMO_STUDENTS = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'alice@demo.itse.test',
    fullName: 'Alice Demo',
  },
  {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'bob@demo.itse.test',
    fullName: 'Bob Demo',
  },
] as const;

export const DEMO_ROOMS = [
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    name: 'Fjord Study Room',
    capacity: 4,
    location: 'Demo library, floor 1',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    name: 'Birch Group Room',
    capacity: 6,
    location: 'Demo library, floor 2',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
    name: 'Aurora Meeting Room',
    capacity: 8,
    location: 'Demo student centre, floor 1',
    isActive: true,
  },
  {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
    name: 'Closed Archive Room',
    capacity: 2,
    location: 'Demo basement',
    isActive: false,
  },
] as const;

export type BookingStatus = 'active' | 'cancelled';

export interface Student {
  id: string;
  email: string;
  fullName: string;
}

export interface Room {
  id: string;
  name: string;
  capacity: number;
  location: string;
  isActive: boolean;
}

export interface BookingRow {
  id: string;
  room_id: string;
  room_name: string;
  room_location: string;
  student_id: string;
  starts_at: number;
  ends_at: number;
  status: BookingStatus;
  created_at: number;
  cancelled_at: number | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK (capacity > 0),
  location TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
);

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE RESTRICT,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE RESTRICT,
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at INTEGER NOT NULL,
  cancelled_at INTEGER,
  CHECK (ends_at > starts_at),
  CHECK (
    (status = 'active' AND cancelled_at IS NULL) OR
    (status = 'cancelled' AND cancelled_at IS NOT NULL)
  )
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_room_status_time
  ON bookings(room_id, status, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_bookings_student_start
  ON bookings(student_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);

CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM bookings AS existing
  WHERE existing.room_id = NEW.room_id
    AND existing.status = 'active'
    AND existing.starts_at < NEW.ends_at
    AND existing.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;

CREATE TRIGGER IF NOT EXISTS bookings_no_overlap_update
BEFORE UPDATE OF room_id, starts_at, ends_at, status ON bookings
WHEN NEW.status = 'active' AND EXISTS (
  SELECT 1 FROM bookings AS existing
  WHERE existing.room_id = NEW.room_id
    AND existing.id <> NEW.id
    AND existing.status = 'active'
    AND existing.starts_at < NEW.ends_at
    AND existing.ends_at > NEW.starts_at
)
BEGIN
  SELECT RAISE(ABORT, 'booking_overlap');
END;
`;

export function hashPassword(password: string, salt = randomBytes(16)): string {
  const derived = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const candidate = scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function openDatabase(filename: string): DatabaseSync {
  if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  if (filename !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  seedDemoData(db);
  return db;
}

function seedDemoData(db: DatabaseSync): void {
  const studentCount = (db.prepare('SELECT COUNT(*) AS count FROM students').get() as { count: number }).count;
  const roomCount = (db.prepare('SELECT COUNT(*) AS count FROM rooms').get() as { count: number }).count;
  if (studentCount === 0) {
    const insert = db.prepare(
      'INSERT INTO students (id, email, full_name, password_hash) VALUES (?, ?, ?, ?)',
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const student of DEMO_STUDENTS) {
        insert.run(student.id, student.email, student.fullName, hashPassword(DEMO_PASSWORD));
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  if (roomCount === 0) {
    const insert = db.prepare(
      'INSERT INTO rooms (id, name, capacity, location, is_active) VALUES (?, ?, ?, ?, ?)',
    );
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const room of DEMO_ROOMS) {
        insert.run(room.id, room.name, room.capacity, room.location, room.isActive ? 1 : 0);
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
}

export function findStudentByCredentials(
  db: DatabaseSync,
  email: string,
  password: string,
): Student | undefined {
  const row = db
    .prepare('SELECT id, email, full_name, password_hash FROM students WHERE email = ?')
    .get(email.trim().toLowerCase()) as (StudentRow & { password_hash: string }) | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) return undefined;
  return { id: row.id, email: row.email, fullName: row.full_name };
}

interface StudentRow {
  id: string;
  email: string;
  full_name: string;
}

export function createSession(
  db: DatabaseSync,
  studentId: string,
  ttlMs: number,
  now: number,
): string {
  const token = randomBytes(32).toString('hex');
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now);
  db.prepare('INSERT INTO sessions (token_hash, student_id, expires_at) VALUES (?, ?, ?)').run(
    hashToken(token),
    studentId,
    now + ttlMs,
  );
  return token;
}

export function findStudentBySession(
  db: DatabaseSync,
  token: string,
  now: number,
): Student | undefined {
  const row = db
    .prepare(
      `SELECT s.id, s.email, s.full_name
       FROM sessions AS session
       JOIN students AS s ON s.id = session.student_id
       WHERE session.token_hash = ? AND session.expires_at > ?`,
    )
    .get(hashToken(token), now) as StudentRow | undefined;
  return row ? { id: row.id, email: row.email, fullName: row.full_name } : undefined;
}

export function deleteSession(db: DatabaseSync, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
