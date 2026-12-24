import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';
import { DEMO_PASSWORD, DEMO_ROOMS, DEMO_STUDENTS } from '../src/server/database';

const NOW = Date.UTC(2030, 0, 15, 8, 0, 0);
const ALICE = DEMO_STUDENTS[0];
const BOB = DEMO_STUDENTS[1];
const FJORD = DEMO_ROOMS[0].id;
const BIRCH = DEMO_ROOMS[1].id;
const cleanup: Array<() => void> = [];

afterEach(() => {
  for (const action of cleanup.splice(0)) action();
});

function sharedFileApps() {
  const directory = mkdtempSync(join(tmpdir(), 'itse-race-'));
  const filename = join(directory, 'shared.db');
  const first = createApp({ databasePath: filename, now: () => NOW, staticDir: null });
  const second = createApp({ databasePath: filename, now: () => NOW, staticDir: null });
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  // LIFO order: close both SQLite handles before removing the directory.
  cleanup.push(() => first.close(), () => second.close());
  const closeInOrder = async () => {
    first.close();
    second.close();
  };
  return { first, second, closeInOrder };
}

async function login(app: Parameters<typeof request.agent>[0], email: string) {
  const agent = request.agent(app);
  await agent.post('/api/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

function slot(roomId: string, startHour = 10, endHour = 11) {
  return {
    roomId,
    startsAt: new Date(Date.UTC(2030, 0, 16, startHour)).toISOString(),
    endsAt: new Date(Date.UTC(2030, 0, 16, endHour)).toISOString(),
  };
}

describe('database-enforced concurrency', () => {
  it('lets exactly one of two simultaneous overlapping requests create a booking', async () => {
    const { first, second, closeInOrder } = sharedFileApps();
    try {
      const alice = await login(first.app, ALICE.email);
      const bob = await login(second.app, BOB.email);
      const responses = await Promise.all([
        alice.post('/api/bookings').send(slot(FJORD, 10, 11)),
        bob.post('/api/bookings').send(slot(FJORD, 10, 11)),
      ]);
      expect(responses.map((response) => response.status).sort()).toEqual([201, 409]);
      const loser = responses.find((response) => response.status === 409)!;
      expect(loser.body.error.code).toBe('booking_overlap');
      const winner = responses.find((response) => response.status === 201)!;
      const rows = first.db
        .prepare('SELECT student_id, status FROM bookings WHERE room_id = ?')
        .all(FJORD) as Array<{ student_id: string; status: string }>;
      expect(rows).toEqual([{ student_id: winner.body.booking.studentId, status: 'active' }]);
    } finally {
      await closeInOrder();
    }
  });

  it('allows concurrent non-conflicting requests to both commit', async () => {
    const { first, second, closeInOrder } = sharedFileApps();
    try {
      const alice = await login(first.app, ALICE.email);
      const bob = await login(second.app, BOB.email);
      const responses = await Promise.all([
        alice.post('/api/bookings').send(slot(FJORD, 10, 11)),
        bob.post('/api/bookings').send(slot(BIRCH, 10, 11)),
      ]);
      expect(responses.map((response) => response.status)).toEqual([201, 201]);
      const count = first.db.prepare('SELECT COUNT(*) AS count FROM bookings').get() as { count: number };
      expect(count.count).toBe(2);
    } finally {
      await closeInOrder();
    }
  });

  it('also rejects an overlap written outside the HTTP layer', async () => {
    const { first, closeInOrder } = sharedFileApps();
    try {
      first.db
        .prepare(
          `INSERT INTO bookings (id, room_id, student_id, starts_at, ends_at, status, created_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
        )
        .run('seed-booking', FJORD, ALICE.id, Date.UTC(2030, 0, 16, 10), Date.UTC(2030, 0, 16, 11), NOW);
      expect(() =>
        first.db
          .prepare(
            `INSERT INTO bookings (id, room_id, student_id, starts_at, ends_at, status, created_at)
             VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          )
          .run('duplicate-booking', FJORD, BOB.id, Date.UTC(2030, 0, 16, 10, 30), Date.UTC(2030, 0, 16, 11, 30), NOW),
      ).toThrow(/booking_overlap/);
    } finally {
      await closeInOrder();
    }
  });
});
