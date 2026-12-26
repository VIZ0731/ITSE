import { afterEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../src/server/app';
import { DEMO_PASSWORD, DEMO_STAFF, DEMO_STUDENTS } from '../src/server/database';

const NOW = Date.UTC(2030, 0, 15, 8, 0, 0);
const TTL = 8 * 60 * 60 * 1000;
let ctx: ReturnType<typeof createApp> | undefined;

afterEach(() => {
  ctx?.close();
  ctx = undefined;
});

function sessionCount(): number {
  return (ctx!.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count;
}

async function login(email: string, password = DEMO_PASSWORD) {
  const agent = request.agent(ctx!.app);
  await agent.post('/api/auth/login').send({ email, password }).expect(200);
  return agent;
}

describe('expired session cleanup', () => {
  it('removes all expired rows when a stale cookie is presented', async () => {
    let clock = NOW;
    ctx = createApp({ now: () => clock, staticDir: null });
    const alice = await login(DEMO_STUDENTS[0].email);
    const bob = await login(DEMO_STUDENTS[1].email);
    expect(sessionCount()).toBe(2);

    clock = NOW + TTL;
    expect(sessionCount()).toBe(2);
    await alice.get('/api/auth/me').expect(401);

    expect(sessionCount()).toBe(0);
    await bob.get('/api/auth/me').expect(401);
  });

  it('purges stale rows on a new login without revoking the new session', async () => {
    let clock = NOW;
    ctx = createApp({ now: () => clock, staticDir: null });
    const oldCookie = await login(DEMO_STUDENTS[0].email);
    expect(sessionCount()).toBe(1);

    clock = NOW + TTL + 1;
    const staff = await login(DEMO_STAFF.email);
    expect(sessionCount()).toBe(1);
    await oldCookie.get('/api/auth/me').expect(401);
    const current = await staff.get('/api/auth/me').expect(200);
    expect(current.body.student.email).toBe(DEMO_STAFF.email);
  });

  it('sweeps rows left by an earlier process when a database is reopened', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'campus-sessions-'));
    const databasePath = join(dir, 'campus.db');
    try {
      ctx = createApp({ databasePath, now: () => NOW, staticDir: null });
      await login(DEMO_STUDENTS[0].email);
      expect(sessionCount()).toBe(1);
      ctx.close();
      ctx = undefined;

      ctx = createApp({ databasePath, now: () => NOW + TTL, staticDir: null });
      expect(sessionCount()).toBe(0);
    } finally {
      ctx?.close();
      ctx = undefined;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
