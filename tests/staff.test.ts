import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server/app';
import { DEMO_PASSWORD, DEMO_ROOMS, DEMO_STAFF, DEMO_STUDENTS } from '../src/server/database';

const NOW = Date.UTC(2030, 0, 15, 8, 0, 0);
const FJORD = DEMO_ROOMS[0].id;
const BIRCH = DEMO_ROOMS[1].id;
const ARCHIVE = DEMO_ROOMS[3].id;
const ALICE = DEMO_STUDENTS[0];
const BOB = DEMO_STUDENTS[1];

function at(day: number, hour: number, minute = 0): string {
  return new Date(Date.UTC(2030, 0, day, hour, minute)).toISOString();
}

function booking(roomId: string, day: number, startHour: number, endHour: number, minutes = 0) {
  return {
    roomId,
    startsAt: at(day, startHour, minutes),
    endsAt: at(day, endHour, minutes),
  };
}

let nowValue = NOW;
let ctx: ReturnType<typeof createApp>;

beforeEach(() => {
  nowValue = NOW;
  ctx = createApp({ databasePath: ':memory:', now: () => nowValue, staticDir: null });
});

afterEach(() => ctx.close());

async function signInAs(email: string) {
  const agent = request.agent(ctx.app);
  await agent.post('/api/auth/login').send({ email, password: DEMO_PASSWORD }).expect(200);
  return agent;
}

async function createBookingAs(email: string, body: Record<string, unknown>) {
  return signInAs(email).then((agent) => agent.post('/api/bookings').send(body));
}

describe('staff identity and role boundaries', () => {
  it('returns the staff role on login and limits management routes to staff accounts', async () => {
    const staff = await signInAs(DEMO_STAFF.email);
    const me = await staff.get('/api/auth/me').expect(200);
    expect(me.body.student).toEqual({
      id: DEMO_STAFF.id,
      email: DEMO_STAFF.email,
      fullName: DEMO_STAFF.fullName,
      role: 'staff',
    });

    for (const path of ['/api/staff/rooms', '/api/staff/closures', '/api/staff/bookings', '/api/staff/audit']) {
      await request(ctx.app).get(path).expect(401);
      await (await signInAs(ALICE.email)).get(path).expect(403);
    }
    await (await signInAs(ALICE.email)).post('/api/staff/rooms').send({ name: 'Nope', capacity: 2, location: 'Somewhere' }).expect(403);

    const denied = await staff.post('/api/bookings').send(booking(FJORD, 16, 10, 11)).expect(403);
    expect(denied.body.error.code).toBe('forbidden');
    await staff.get('/api/bookings/me').expect(403);
    await staff.patch('/api/bookings/anything/cancel').expect(403);
  });
});

describe('staff room maintenance data', () => {
  it('creates and edits a room through validation and records both changes', async () => {
    const staff = await signInAs(DEMO_STAFF.email);
    const created = await staff
      .post('/api/staff/rooms')
      .send({ name: 'Cedar Seminar Room', capacity: 12, location: 'Demo library, room 204' })
      .expect(201);
    expect(created.body.room).toMatchObject({ name: 'Cedar Seminar Room', capacity: 12, isActive: true });
    const roomId = created.body.room.id as string;

    const duplicate = await staff
      .post('/api/staff/rooms')
      .send({ name: 'cedar seminar room', capacity: 8, location: 'Another floor' })
      .expect(409);
    expect(duplicate.body.error.code).toBe('room_name_taken');
    const invalid = await staff.post('/api/staff/rooms').send({ name: 'X', capacity: 0, location: '' }).expect(400);
    expect(invalid.body.error.code).toBe('validation_error');
    expect(invalid.body.error.details.map((entry: { field: string }) => entry.field)).toEqual(['name', 'capacity', 'location']);

    const updated = await staff
      .patch(`/api/staff/rooms/${roomId}`)
      .send({ capacity: 16, location: 'Demo library, third floor' })
      .expect(200);
    expect(updated.body.room).toMatchObject({ name: 'Cedar Seminar Room', capacity: 16, location: 'Demo library, third floor' });

    const listed = await staff.get('/api/staff/rooms').expect(200);
    expect(listed.body.rooms.map((room: { name: string }) => room.name)).toContain('Cedar Seminar Room');
    expect(listed.body.rooms.some((room: { id: string }) => room.id === ARCHIVE)).toBe(true);

    const audit = await staff.get('/api/staff/audit').expect(200);
    expect(audit.body.events.map((event: { action: string }) => event.action)).toEqual(['room.updated', 'room.created']);
    expect(audit.body.events[0]).toMatchObject({
      actor: { id: DEMO_STAFF.id, fullName: DEMO_STAFF.fullName, email: DEMO_STAFF.email },
      entityType: 'room',
      entityId: roomId,
    });
    expect(audit.body.events[0].details.changed).toEqual(['capacity', 'location']);
  });

  it('takes a room offline, cancels upcoming bookings with a reason, and restores only the catalogue entry', async () => {
    const booked = await createBookingAs(ALICE.email, booking(FJORD, 16, 10, 11));
    expect(booked.status).toBe(201);
    const staff = await signInAs(DEMO_STAFF.email);
    const offline = await staff.patch(`/api/staff/rooms/${FJORD}/status`).send({ isActive: false }).expect(200);
    expect(offline.body).toMatchObject({ room: { id: FJORD, isActive: false }, cancelledBookings: 1 });

    const history = await (await signInAs(ALICE.email)).get('/api/bookings/me').expect(200);
    expect(history.body.bookings[0]).toMatchObject({
      status: 'cancelled',
      cancelledAt: new Date(NOW).toISOString(),
      cancellationReason: 'Room taken offline by staff.',
    });
    await signInAs(ALICE.email).then((agent) => agent.post('/api/bookings').send(booking(FJORD, 17, 10, 11)).expect(404));

    const restored = await staff.patch(`/api/staff/rooms/${FJORD}/status`).send({ isActive: true }).expect(200);
    expect(restored.body).toMatchObject({ room: { isActive: true }, cancelledBookings: 0 });
    await signInAs(ALICE.email).then((agent) => agent.post('/api/bookings').send(booking(FJORD, 17, 10, 11)).expect(201));
    const unchanged = await signInAs(ALICE.email).then((agent) => agent.get('/api/bookings/me').expect(200));
    expect(unchanged.body.bookings.filter((row: { status: string }) => row.status === 'cancelled')).toHaveLength(1);

    const audit = await staff.get('/api/staff/audit').expect(200);
    const actions = audit.body.events.map((event: { action: string }) => event.action);
    expect(actions.filter((action: string) => action === 'room.status_changed')).toHaveLength(2);
    expect(actions.filter((action: string) => action === 'booking.cancelled')).toHaveLength(1);
    const cancellation = audit.body.events.find((event: { action: string }) => event.action === 'booking.cancelled');
    expect(cancellation.details).toMatchObject({ roomId: FJORD, cause: 'room_deactivated', reason: 'Room taken offline by staff.' });
  });

  it('rejects staff writes that try to alter the audit trail directly', async () => {
    const staff = await signInAs(DEMO_STAFF.email);
    await staff.post('/api/staff/rooms').send({ name: 'Maple Study Room', capacity: 5, location: 'Demo centre, room 14' }).expect(201);
    expect(() => ctx.db.prepare("UPDATE audit_events SET summary = 'tampered'").run()).toThrow(/audit_immutable/);
    expect(() => ctx.db.prepare('DELETE FROM audit_events').run()).toThrow(/audit_immutable/);
    const audit = await staff.get('/api/staff/audit').expect(200);
    expect(audit.body.events).toHaveLength(1);
    expect(audit.body.events[0].summary).toBe('Created room Maple Study Room.');
  });
});

describe('maintenance windows and staff cancellation', () => {
  it('schedules maintenance transactionally, cancels only overlapping active bookings, and blocks new ones', async () => {
    const aliceBooking = await createBookingAs(ALICE.email, booking(FJORD, 16, 10, 11));
    const bobOverlap = await createBookingAs(BOB.email, booking(FJORD, 16, 11, 12));
    const bobLater = await createBookingAs(BOB.email, booking(FJORD, 16, 12, 13));
    expect([aliceBooking.status, bobOverlap.status, bobLater.status]).toEqual([201, 201, 201]);
    const staff = await signInAs(DEMO_STAFF.email);
    const created = await staff
      .post('/api/staff/closures')
      .send({ roomId: FJORD, startsAt: at(16, 10, 15), endsAt: at(16, 11, 15), reason: 'Projector replacement' })
      .expect(201);
    expect(created.body.cancelledBookings).toBe(2);
    expect(created.body.closure).toMatchObject({
      roomId: FJORD,
      roomName: 'Fjord Study Room',
      reason: 'Projector replacement',
      createdByName: DEMO_STAFF.fullName,
    });

    const aliceHistory = await (await signInAs(ALICE.email)).get('/api/bookings/me').expect(200);
    expect(aliceHistory.body.bookings[0].cancellationReason).toBe('Projector replacement');
    const staffBookings = await staff.get('/api/staff/bookings').expect(200);
    expect(staffBookings.body.bookings.filter((row: { status: string }) => row.status === 'active').map((row: { id: string }) => row.id)).toEqual([bobLater.body.booking.id]);
    expect(staffBookings.body.bookings.find((row: { id: string }) => row.id === bobLater.body.booking.id)).toMatchObject({ studentName: BOB.fullName, studentEmail: BOB.email });

    const blocked = await createBookingAs(ALICE.email, booking(FJORD, 16, 10, 11));
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('room_maintenance');
    expect(blocked.body.error.message).toContain('Projector replacement');
    const adjacent = await createBookingAs(BOB.email, { roomId: FJORD, startsAt: at(16, 11, 15), endsAt: at(16, 12) });
    expect(adjacent.status).toBe(201);

    const overlappingClosure = await staff
      .post('/api/staff/closures')
      .send({ roomId: FJORD, startsAt: at(16, 11), endsAt: at(16, 12), reason: 'Cleaning' })
      .expect(409);
    expect(overlappingClosure.body.error.code).toBe('maintenance_overlap');
    await staff.post('/api/staff/closures').send({ roomId: ARCHIVE, startsAt: at(16, 13), endsAt: at(16, 14), reason: 'Cleaning' }).expect(409);
    const badTimes = await staff.post('/api/staff/closures').send({ roomId: FJORD, startsAt: at(14, 10), endsAt: at(14, 11), reason: 'Too late to schedule' }).expect(400);
    expect(badTimes.body.error.code).toBe('invalid_interval');

    const audit = await staff.get('/api/staff/audit').expect(200);
    const actions = audit.body.events.map((event: { action: string }) => event.action);
    expect(actions.filter((action: string) => action === 'booking.cancelled')).toHaveLength(2);
    expect(actions.filter((action: string) => action === 'maintenance.scheduled')).toHaveLength(1);
    const scheduled = audit.body.events.find((event: { action: string }) => event.action === 'maintenance.scheduled');
    expect(scheduled.details).toMatchObject({ roomId: FJORD, reason: 'Projector replacement', cancelledBookingIds: [aliceBooking.body.booking.id, bobOverlap.body.booking.id] });
  });

  it('removing a window reopens the slot without restoring cancelled history; ended windows cannot be removed', async () => {
    const staff = await signInAs(DEMO_STAFF.email);
    const created = await staff
      .post('/api/staff/closures')
      .send({ roomId: FJORD, startsAt: at(16, 10), endsAt: at(16, 11), reason: 'Window cleaning' })
      .expect(201);
    expect(created.body.cancelledBookings).toBe(0);
    const closureId = created.body.closure.id as string;
    const revoked = await staff.patch(`/api/staff/closures/${closureId}/revoke`).expect(200);
    expect(revoked.body.closure.revokedAt).toBe(new Date(NOW).toISOString());
    await staff.patch(`/api/staff/closures/${closureId}/revoke`).expect(200);
    const afterRevoke = await createBookingAs(ALICE.email, booking(FJORD, 16, 10, 11));
    expect(afterRevoke.status).toBe(201);

    const later = await staff
      .post('/api/staff/closures')
      .send({ roomId: BIRCH, startsAt: at(15, 9), endsAt: at(15, 10), reason: 'Ventilation service' })
      .expect(201);
    nowValue = Date.UTC(2030, 0, 15, 10, 30, 0);
    const ended = await staff.patch(`/api/staff/closures/${later.body.closure.id}/revoke`).expect(409);
    expect(ended.body.error.code).toBe('closure_ended');
    const audit = await staff.get('/api/staff/audit').expect(200);
    expect(audit.body.events.filter((event: { action: string }) => event.action === 'maintenance.revoked')).toHaveLength(1);
  });

  it('requires a reason for staff cancellation, is idempotent, and exposes the reason in student history', async () => {
    const alice = await signInAs(ALICE.email);
    const booked = await alice.post('/api/bookings').send(booking(FJORD, 16, 10, 11)).expect(201);
    const id = booked.body.booking.id as string;
    const staff = await signInAs(DEMO_STAFF.email);
    const invalid = await staff.patch(`/api/staff/bookings/${id}/cancel`).send({ reason: ' ' }).expect(400);
    expect(invalid.body.error.details[0].field).toBe('reason');
    const cancelled = await staff.patch(`/api/staff/bookings/${id}/cancel`).send({ reason: 'Class needs the room' }).expect(200);
    expect(cancelled.body.booking).toMatchObject({
      status: 'cancelled',
      cancellationReason: 'Class needs the room',
      studentName: ALICE.fullName,
      studentEmail: ALICE.email,
    });
    await staff.patch(`/api/staff/bookings/${id}/cancel`).send({ reason: 'Second attempt' }).expect(200);
    const history = await alice.get('/api/bookings/me').expect(200);
    expect(history.body.bookings[0].cancellationReason).toBe('Class needs the room');
    const audit = await staff.get('/api/staff/audit').expect(200);
    const cancellation = audit.body.events.filter((event: { action: string }) => event.action === 'booking.cancelled');
    expect(cancellation).toHaveLength(1);
    expect(cancellation[0].details).toMatchObject({ reason: 'Class needs the room', cause: 'staff_cancellation', studentId: ALICE.id });
    await staff.patch('/api/staff/bookings/00000000-0000-4000-8000-000000000000/cancel').send({ reason: 'Missing booking' }).expect(404);
  });
});
