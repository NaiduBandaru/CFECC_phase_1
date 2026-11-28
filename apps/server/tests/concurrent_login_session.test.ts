import { describe, it, expect, beforeAll } from 'vitest';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { initDatabase, executeRawSql } from '../src/db/index.js';
import { seedDatabase } from '../src/db/seed.js';
import { config } from '../src/config/index.js';
import { authenticateToken } from '../src/middleware/auth.js';
import type { Request, Response } from 'express';

describe('Single Active Session & Concurrent Login Invalidation Tests', () => {
  let testUserId: number;

  beforeAll(async () => {
    await initDatabase();
    await seedDatabase();

    const userRes = await executeRawSql(`
      SELECT id, username, email, full_name, role_id
      FROM users
      WHERE username = 'admin'
      LIMIT 1;
    `);
    expect(userRes.rows.length).toBeGreaterThan(0);
    testUserId = userRes.rows[0].id;
  });

  it('1. Generates and stores unique session ID upon System 1 login', async () => {
    const session1 = crypto.randomUUID();
    await executeRawSql(
      `UPDATE users SET current_session_id = $1, last_login_at = NOW() WHERE id = $2`,
      [session1, testUserId]
    );

    const check = await executeRawSql(`SELECT current_session_id FROM users WHERE id = $1`, [testUserId]);
    expect(check.rows[0].current_session_id).toBe(session1);
  });

  it('2. System 1 token is valid while session remains active', async () => {
    const session1 = crypto.randomUUID();
    await executeRawSql(`UPDATE users SET current_session_id = $1 WHERE id = $2`, [session1, testUserId]);

    const token1 = jwt.sign(
      {
        id: testUserId,
        username: 'admin',
        roleId: 1,
        roleCode: 'SUPER_ADMIN',
        sessionId: session1,
      },
      config.jwtSecret,
      { expiresIn: '24h' }
    );

    let nextCalled = false;
    const req = {
      headers: { authorization: `Bearer ${token1}` },
    } as unknown as Request;

    const res = {
      status: (code: number) => ({
        json: (data: any) => data,
      }),
    } as unknown as Response;

    const next = () => {
      nextCalled = true;
    };

    await authenticateToken(req, res, next);
    expect(nextCalled).toBe(true);
    expect((req as any).user?.sessionId).toBe(session1);
  });

  it('3. Invalidation: System 2 login updates session, System 1 receives CONCURRENT_LOGIN_DETECTED', async () => {
    const session1 = crypto.randomUUID();
    const session2 = crypto.randomUUID();

    // System 1 token
    const tokenSystem1 = jwt.sign(
      {
        id: testUserId,
        username: 'admin',
        roleId: 1,
        roleCode: 'SUPER_ADMIN',
        sessionId: session1,
      },
      config.jwtSecret,
      { expiresIn: '24h' }
    );

    // System 2 logs in later -> overrides current_session_id
    await executeRawSql(`UPDATE users SET current_session_id = $1 WHERE id = $2`, [session2, testUserId]);

    let statusCode: number | null = null;
    let responseBody: any = null;
    let nextCalled = false;

    const reqSystem1 = {
      headers: { authorization: `Bearer ${tokenSystem1}` },
    } as unknown as Request;

    const resSystem1 = {
      status: (code: number) => {
        statusCode = code;
        return {
          json: (data: any) => {
            responseBody = data;
            return data;
          },
        };
      },
    } as unknown as Response;

    const next = () => {
      nextCalled = true;
    };

    await authenticateToken(reqSystem1, resSystem1, next);

    expect(nextCalled).toBe(false);
    expect(statusCode).toBe(401);
    expect(responseBody?.code).toBe('CONCURRENT_LOGIN_DETECTED');
    expect(responseBody?.message).toContain('Another system or browser logged into your account');
  });

  it('4. System 2 token remains fully valid with new session ID', async () => {
    const currentSessionRes = await executeRawSql(`SELECT current_session_id FROM users WHERE id = $1`, [testUserId]);
    const activeSessionId = currentSessionRes.rows[0].current_session_id;

    const tokenSystem2 = jwt.sign(
      {
        id: testUserId,
        username: 'admin',
        roleId: 1,
        roleCode: 'SUPER_ADMIN',
        sessionId: activeSessionId,
      },
      config.jwtSecret,
      { expiresIn: '24h' }
    );

    let nextCalled = false;
    const reqSystem2 = {
      headers: { authorization: `Bearer ${tokenSystem2}` },
    } as unknown as Request;

    const resSystem2 = {
      status: (code: number) => ({
        json: (data: any) => data,
      }),
    } as unknown as Response;

    const next = () => {
      nextCalled = true;
    };

    await authenticateToken(reqSystem2, resSystem2, next);
    expect(nextCalled).toBe(true);
    expect((reqSystem2 as any).user?.sessionId).toBe(activeSessionId);
  });
});
