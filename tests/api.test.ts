import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';
import { DEMO_PASSWORD, DEMO_ROOMS, DEMO_STUDENTS } from '../src/server/database';

const NOW = Date.UTC(2030, 0, 15, 8, 0, 0);
const FJORD = DEMO_ROOMS[0].id;
const BIRCH = DEMO_ROOMS[1].id;
const ARCHIVE = DEMO_ROOMS[3].id;
const ALICE = DEMO_STUDENTS[0];
const BOB = DEMO_STUDENTS[1];

function at(day: number, hour: number, minute = 0): string {
  return new Date(Date.UTC(2030, 0, day, hour, minute)).toISOString();
}

let ctx: ReturnType<typeof createApp>;

beforeEach(() => {
  ctx = createApp({ databasePath: ':memory:', now: () => NOW, staticDir: null });
});

afterEach(() => ctx.close());

async function signInAs(email: string = ALICE.email) {
  const agent = request.agent(ctx.app);
  await agent.post('/api/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

function validBooking(overrides: Record<string, unknown> = {}) {
  return { roomId: FJORD, startsAt: at(16, 10), endsAt: at(16, 12), ...overrides };
}

describe('service and authentication', () => {
  it('reports health without exposing a session', async () => {
    const response = await request(ctx.app).get('/api/health').expect(200);
    expect(response.body).toEqual({ status: 'ok' });
    expect(response.headers['x-powered-by']).toBeUndefined();
  });

  it('requires a session for rooms, bookings, and cancellation', async () => {
    const api = request(ctx.app);
    await api.get('/api/rooms').expect(401);
    await api.get('/api/bookings/me').expect(401);
    await api.post('/api/bookings').send(validBooking()).expect(401);
    await api.patch('/api/bookings/any-id/cancel').expect(401);
    const me = await api.get('/api/auth/me').expect(401);
    expect(me.body.error.code).toBe('unauthenticated');
  });

  it('rejects bad credentials with a generic error and validates required fields', async () => {
    const api = request(ctx.app);
    const wrong = await api
      .post('/api/auth/login')
      .send({ email: ALICE.email, password: 'not-the-password' })
      .expect(401);
    expect(wrong.body.error.code).toBe('invalid_credentials');
    expect(wrong.headers['set-cookie']).toBeUndefined();
    await api.post('/api/auth/login').send({ email: ALICE.email }).expect(400);
    await api.post('/api/auth/login').send({ email: BOB.email, password: DEMO_PASSWORD }).expect(200);
  });

  it('creates an HttpOnly same-site cookie, restores the student, and revokes it on logout', async () => {
    const agent = request.agent(ctx.app);
    const login = await agent
      .post('/api/auth/login')
      .send({ email: ALICE.email.toUpperCase(), password: DEMO_PASSWORD })
      .expect(200);
    expect(login.body.student).toEqual({ id: ALICE.id, email: ALICE.email, fullName: ALICE.fullName, role: 'student' });
    expect(login.body.student.password_hash).toBeUndefined();
    const cookie = String(login.headers['set-cookie']);
    expect(cookie).toMatch(/^itse_session=[a-f0-9]{64}/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).not.toContain('Secure');
    const me = await agent.get('/api/auth/me').expect(200);
    expect(me.body.student.email).toBe(ALICE.email);
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/auth/me').expect(401);
  });

  it('rejects malformed JSON with the public error shape', async () => {
    const response = await request(ctx.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(response.body).toEqual({
      error: { code: 'invalid_json', message: 'Request body must be valid JSON.' },
    });
  });
});

describe('room catalogue and booking validation', () => {
  it('returns only active rooms in a deterministic order', async () => {
    const agent = await signInAs();
    const response = await agent.get('/api/rooms').expect(200);
    expect(response.body.rooms.map((room: { name: string }) => room.name)).toEqual([
      'Aurora Meeting Room',
      'Birch Group Room',
      'Fjord Study Room',
    ]);
    expect(response.body.rooms.every((room: { isActive: boolean }) => room.isActive)).toBe(true);
    expect(response.body.rooms.some((room: { id: string }) => room.id === ARCHIVE)).toBe(false);
  });

  it('creates a normalized booking owned by the authenticated student', async () => {
    const agent = await signInAs();
    const response = await agent
      .post('/api/bookings')
      .send(validBooking({ startsAt: '2030-01-16T11:00:00+01:00', endsAt: '2030-01-16T12:00:00Z' }))
      .expect(201);
    expect(response.body.booking).toMatchObject({
      roomId: FJORD,
      roomName: 'Fjord Study Room',
      studentId: ALICE.id,
      startsAt: '2030-01-16T10:00:00.000Z',
      endsAt: '2030-01-16T12:00:00.000Z',
      status: 'active',
      cancelledAt: null,
    });
    expect(response.body.booking.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('keeps explicit Oslo offsets distinct for a spring transition and a repeated autumn wall time', async () => {
    const agent = await signInAs();
    const spring = await agent
      .post('/api/bookings')
      .send({ roomId: FJORD, startsAt: '2030-03-31T01:30:00+01:00', endsAt: '2030-03-31T03:30:00+02:00' })
      .expect(201);
    expect(spring.body.booking).toMatchObject({
      startsAt: '2030-03-31T00:30:00.000Z',
      endsAt: '2030-03-31T01:30:00.000Z',
      status: 'active',
    });

    const earlier = await agent
      .post('/api/bookings')
      .send({ roomId: BIRCH, startsAt: '2030-10-27T02:30:00+02:00', endsAt: '2030-10-27T02:45:00+02:00' })
      .expect(201);
    expect(earlier.body.booking).toMatchObject({
      startsAt: '2030-10-27T00:30:00.000Z',
      endsAt: '2030-10-27T00:45:00.000Z',
    });

    const later = await agent
      .post('/api/bookings')
      .send({ roomId: BIRCH, startsAt: '2030-10-27T02:30:00+01:00', endsAt: '2030-10-27T02:45:00+01:00' })
      .expect(201);
    expect(later.body.booking).toMatchObject({
      startsAt: '2030-10-27T01:30:00.000Z',
      endsAt: '2030-10-27T01:45:00.000Z',
    });
  });

  it.each([
    ['an empty body', {}],
    ['a non-UUID room', validBooking({ roomId: 'not-a-room' })],
    ['a timestamp without a timezone', validBooking({ startsAt: '2030-01-16T10:00' })],
    ['a date instead of an instant', validBooking({ endsAt: '2030-01-16' })],
    ['numeric timestamps', validBooking({ startsAt: Date.UTC(2030, 0, 16, 10) })],
  ])('returns 400 validation_error for %s', async (_label, payload) => {
    const agent = await signInAs();
    const response = await agent.post('/api/bookings').send(payload).expect(400);
    expect(response.body.error.code).toBe('validation_error');
    expect(response.body.error.details.length).toBeGreaterThan(0);
  });

  it.each([
    ['past start', { startsAt: at(14, 10), endsAt: at(16, 12) }],
    ['equal start and end', { startsAt: at(16, 10), endsAt: at(16, 10) }],
    ['end before start', { startsAt: at(16, 12), endsAt: at(16, 10) }],
  ])('returns 400 invalid_interval for %s', async (_label, overrides) => {
    const agent = await signInAs();
    const response = await agent.post('/api/bookings').send(validBooking(overrides)).expect(400);
    expect(response.body.error.code).toBe('invalid_interval');
  });

  it('returns 404 for an unknown or inactive room without creating a record', async () => {
    const agent = await signInAs();
    const inactive = await agent.post('/api/bookings').send(validBooking({ roomId: ARCHIVE })).expect(404);
    expect(inactive.body.error.code).toBe('room_not_found');
    const unknown = await agent
      .post('/api/bookings')
      .send(validBooking({ roomId: '99999999-9999-4999-8999-999999999999' }))
      .expect(404);
    expect(unknown.body.error.code).toBe('room_not_found');
    const mine = await agent.get('/api/bookings/me').expect(200);
    expect(mine.body.bookings).toEqual([]);
  });
});

describe('overlap rule and cancellation lifecycle', () => {
  it.each([
    ['identical interval', 10, 0, 12],
    ['partial overlap at the start', 9, 0, 11],
    ['partial overlap at the end', 11, 0, 13],
    ['contained interval', 10, 0, 11],
    ['enclosing interval', 8, 0, 14],
    ['one-minute overlap', 11, 59, 13],
  ])('rejects %s with 409 and leaves one active record', async (_label, start, startMinute, end) => {
    const alice = await signInAs();
    const bob = await signInAs(BOB.email);
    await alice.post('/api/bookings').send(validBooking({ startsAt: at(16, 10), endsAt: at(16, 12) })).expect(201);
    const conflict = await bob
      .post('/api/bookings')
      .send({ roomId: FJORD, startsAt: at(16, start, startMinute), endsAt: at(16, end) })
      .expect(409);
    expect(conflict.body.error.code).toBe('booking_overlap');
    const records = await bob.get('/api/bookings/me').expect(200);
    expect(records.body.bookings).toHaveLength(0);
  });

  it('allows adjacent intervals and simultaneous bookings in different rooms', async () => {
    const agent = await signInAs();
    await agent.post('/api/bookings').send({ roomId: FJORD, startsAt: at(16, 10), endsAt: at(16, 12) }).expect(201);
    await agent.post('/api/bookings').send({ roomId: FJORD, startsAt: at(16, 8), endsAt: at(16, 10) }).expect(201);
    await agent.post('/api/bookings').send({ roomId: FJORD, startsAt: at(16, 12), endsAt: at(16, 14) }).expect(201);
    await agent.post('/api/bookings').send({ roomId: BIRCH, startsAt: at(16, 10), endsAt: at(16, 12) }).expect(201);
    const response = await agent.get('/api/bookings/me').expect(200);
    expect(response.body.bookings.map((b: { startsAt: string }) => b.startsAt)).toEqual([
      at(16, 8),
      at(16, 10),
      at(16, 10),
      at(16, 12),
    ]);
  });

  it('lists only the caller bookings and enforces ownership on cancellation', async () => {
    const alice = await signInAs();
    const bob = await signInAs(BOB.email);
    const later = await alice.post('/api/bookings').send({ roomId: FJORD, startsAt: at(17, 14), endsAt: at(17, 15) }).expect(201);
    const earlier = await alice.post('/api/bookings').send({ roomId: BIRCH, startsAt: at(16, 9), endsAt: at(16, 10) }).expect(201);
    await bob.post('/api/bookings').send({ roomId: FJORD, startsAt: at(16, 15), endsAt: at(16, 16) }).expect(201);

    const forbidden = await bob.patch(`/api/bookings/${later.body.booking.id}/cancel`).expect(403);
    expect(forbidden.body.error.code).toBe('forbidden');
    const aliceList = await alice.get('/api/bookings/me').expect(200);
    expect(aliceList.body.bookings.map((b: { id: string }) => b.id)).toEqual([earlier.body.booking.id, later.body.booking.id]);
    expect(aliceList.body.bookings.every((b: { studentId: string }) => b.studentId === ALICE.id)).toBe(true);
    const stillActive = await aliceList.body.bookings.find((b: { id: string }) => b.id === later.body.booking.id);
    expect(stillActive.status).toBe('active');
  });

  it('keeps a cancelled record, releases its overlap, and treats repeated cancel as idempotent', async () => {
    const alice = await signInAs();
    const bob = await signInAs(BOB.email);
    const created = await alice.post('/api/bookings').send(validBooking()).expect(201);
    const id = created.body.booking.id;
    await bob.post('/api/bookings').send(validBooking()).expect(409);
    const cancelled = await alice.patch(`/api/bookings/${id}/cancel`).expect(200);
    expect(cancelled.body.booking.status).toBe('cancelled');
    expect(cancelled.body.booking.cancelledAt).toBe(new Date(NOW).toISOString());
    const again = await alice.patch(`/api/bookings/${id}/cancel`).expect(200);
    expect(again.body.booking.cancelledAt).toBe(cancelled.body.booking.cancelledAt);
    const list = await alice.get('/api/bookings/me').expect(200);
    expect(list.body.bookings).toHaveLength(1);
    expect(list.body.bookings[0].status).toBe('cancelled');
    const rebooked = await bob.post('/api/bookings').send(validBooking()).expect(201);
    expect(rebooked.body.booking.id).not.toBe(id);
    const missing = await bob
      .patch('/api/bookings/99999999-9999-4999-8999-999999999999/cancel')
      .expect(404);
    expect(missing.body.error.code).toBe('booking_not_found');
  });
});

describe('persistence', () => {
  it('retains bookings and invalidates a session after logout across a restart', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'itse-api-'));
    const filename = join(directory, 'campus.db');
    try {
      let first = createApp({ databasePath: filename, now: () => NOW, staticDir: null });
      const agent = request.agent(first.app);
      await agent.post('/api/auth/login').send({ email: ALICE.email, password: DEMO_PASSWORD }).expect(200);
      const created = await agent.post('/api/bookings').send(validBooking()).expect(201);
      await agent.post('/api/auth/logout').expect(204);
      first.close();

      let second = createApp({ databasePath: filename, now: () => NOW, staticDir: null });
      await agent.get('/api/bookings/me').expect(401);
      await request(second.app).post('/api/auth/login').send({ email: ALICE.email, password: DEMO_PASSWORD }).expect(200);
      const fresh = request.agent(second.app);
      await fresh.post('/api/auth/login').send({ email: ALICE.email, password: DEMO_PASSWORD }).expect(200);
      const records = await fresh.get('/api/bookings/me').expect(200);
      expect(records.body.bookings.map((b: { id: string }) => b.id)).toEqual([created.body.booking.id]);
      second.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
