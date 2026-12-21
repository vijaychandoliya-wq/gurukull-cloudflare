import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import app from '../src/index.js';
import { digest, signJwt } from '../src/security.js';
import type { AgUiEvent } from '../src/agent/contract.js';

const JWT_SECRET = 'agent-test-secret-with-at-least-32-bytes-len';

function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:');
  const migrationsDir = new URL('../../../migrations/', import.meta.url);
  const files = readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  expect(files.length).toBeGreaterThanOrEqual(40);
  for (const name of files) {
    sqlite.exec(readFileSync(new URL(name, migrationsDir), 'utf8'));
  }

  let writeCount = 0;
  const isWriteSql = (sql: string) => /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(sql);

  const makeStmt = (sql: string, bound: unknown[] = []) => ({
    bind: (...args: unknown[]) => makeStmt(sql, args),
    first: async <T = unknown>() => {
      if (isWriteSql(sql)) writeCount++;
      const row = sqlite.prepare(sql).get(...(bound as any[]));
      return (row ?? null) as T | null;
    },
    all: async <T = unknown>() => {
      if (isWriteSql(sql)) writeCount++;
      const results = sqlite.prepare(sql).all(...(bound as any[]));
      return { success: true, results: results as T[], meta: {} };
    },
    run: async () => {
      if (isWriteSql(sql)) writeCount++;
      sqlite.prepare(sql).run(...(bound as any[]));
      return { success: true, results: [], meta: {} };
    },
    _exec: () => {
      if (isWriteSql(sql)) writeCount++;
      if (/^\s*SELECT\b/i.test(sql)) {
        const results = sqlite.prepare(sql).all(...(bound as any[]));
        return { success: true, results, meta: {} };
      }
      sqlite.prepare(sql).run(...(bound as any[]));
      return { success: true, results: [], meta: {} };
    },
  });

  const DB = {
    prepare: (sql: string) => makeStmt(sql),
    batch: async (stmts: Array<ReturnType<typeof makeStmt>>) => stmts.map((s) => s._exec()),
  } as unknown as D1Database;

  return {
    sqlite,
    DB,
    resetWriteCount: () => {
      writeCount = 0;
    },
    getWriteCount: () => writeCount,
  };
}

async function seedSession(
  sqlite: DatabaseSync,
  opts: { schoolId: string; schoolCode: string; userId: string; userType: 'admin' | 'teacher' | 'parent' },
) {
  const now = Math.floor(Date.now() / 1000);
  const sid = `sid_${opts.userId}`;
  const token = await signJwt(
    {
      sub: opts.userId,
      sid,
      schoolId: opts.schoolId,
      schoolCode: opts.schoolCode,
      userType: opts.userType,
      fullName: `User ${opts.userId}`,
      iat: now,
      exp: now + 3600,
      iss: 'gurukull-edge',
      aud: 'gurukull-clients',
    },
    JWT_SECRET,
  );
  const tokenDigest = await digest(token);
  sqlite
    .prepare(
      `INSERT INTO sessions (id, school_id, user_id, token_digest, platform, expires_at, created_at)
       VALUES (?, ?, ?, ?, 'web', ?, ?)`,
    )
    .run(sid, opts.schoolId, opts.userId, tokenDigest, now + 3600, now);
  return token;
}

function seedTwoSchools(sqlite: DatabaseSync) {
  const now = Math.floor(Date.now() / 1000);
  for (const s of [
    { id: 'school-a', code: 'SCHOOLA', slug: 'school-a', name: 'School Alpha' },
    { id: 'school-b', code: 'SCHOOLB', slug: 'school-b', name: 'School Beta' },
  ]) {
    sqlite
      .prepare(
        `INSERT INTO schools (id, code, slug, name, status, timezone, currency, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', 'Asia/Kolkata', 'INR', ?, ?)`,
      )
      .run(s.id, s.code, s.slug, s.name, now, now);
    sqlite
      .prepare(
        `INSERT INTO academic_years (id, school_id, name, starts_on, ends_on, is_current)
         VALUES (?, ?, '2026-27', '2026-04-01', '2027-03-31', 1)`,
      )
      .run(`ay-${s.id}`, s.id);
    sqlite
      .prepare(
        `INSERT INTO classes (id, school_id, name, code, sort_order, created_at, updated_at) VALUES (?, ?, 'Class 5', '5', 1, ?, ?)`,
      )
      .run(`cls-${s.id}`, s.id, now, now);
    sqlite
      .prepare(
        `INSERT INTO sections (id, school_id, class_id, name, sort_order, created_at, updated_at) VALUES (?, ?, ?, 'A', 1, ?, ?)`,
      )
      .run(`sec-${s.id}`, s.id, `cls-${s.id}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO users (id, school_id, email, password_hash, hash_algorithm, full_name, user_type, status, created_at, updated_at)
         VALUES (?, ?, ?, 'hash', 'pbkdf2_sha256', ?, 'admin', 'active', ?, ?)`,
      )
      .run(`admin-${s.id}`, s.id, `admin@${s.slug}.test`, `Admin ${s.code}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO users (id, school_id, email, password_hash, hash_algorithm, full_name, user_type, status, created_at, updated_at)
         VALUES (?, ?, ?, 'hash', 'pbkdf2_sha256', ?, 'teacher', 'active', ?, ?)`,
      )
      .run(`teacher-${s.id}`, s.id, `teacher@${s.slug}.test`, `Teacher ${s.code}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO users (id, school_id, email, password_hash, hash_algorithm, full_name, user_type, status, created_at, updated_at)
         VALUES (?, ?, ?, 'hash', 'pbkdf2_sha256', ?, 'student', 'active', ?, ?)`,
      )
      .run(`stu-user-${s.id}`, s.id, `stu@${s.slug}.test`, `StudentOf${s.code}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO user_profiles (id, user_id, school_id, blood_group, dob, created_at, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?, ?)`,
      )
      .run(`prof-${s.id}`, `stu-user-${s.id}`, s.id, now, now);
    sqlite
      .prepare(
        `INSERT INTO students (id, school_id, user_id, class_id, section_id, academic_year_id, admission_no, roll_no, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, '1', 'active', ?, ?)`,
      )
      .run(`stu-${s.id}`, s.id, `stu-user-${s.id}`, `cls-${s.id}`, `sec-${s.id}`, `ay-${s.id}`, `ADM-${s.code}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO attendance (id, school_id, student_id, class_id, section_id, date_timestamp, calendar_date, session, status, recorded_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, '2026-10-12', 'morning', ?, ?, 1, ?, ?)`,
      )
      .run(
        `att-${s.id}`,
        s.id,
        `stu-${s.id}`,
        `cls-${s.id}`,
        `sec-${s.id}`,
        now,
        s.id === 'school-a' ? 'present' : 'absent',
        `admin-${s.id}`,
        now,
        now,
      );
    sqlite
      .prepare(
        `INSERT INTO exams (id, school_id, academic_year_id, name, term, starts_on, ends_on, status, absent_totals, percentage_decimals, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'Term 1', '2026-10-15', '2026-10-20', 'active', 'exclude', 2, ?, ?, ?)`,
      )
      .run(`exam-${s.id}`, s.id, `ay-${s.id}`, `ExamOf${s.code}`, `admin-${s.id}`, now, now);
    sqlite
      .prepare(
        `INSERT INTO leave_types (id, school_id, academic_year_id, name, max_days, status, version)
         VALUES (?, ?, ?, 'Casual', 12, 'active', 1)`,
      )
      .run(`lt-${s.id}`, s.id, `ay-${s.id}`);
    sqlite
      .prepare(
        `INSERT INTO staff_leaves (id, school_id, academic_year_id, user_id, leave_type_id, starts_on, ends_on, session, reason, status, created_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '2026-10-22', '2026-10-23', 'whole_day', ?, 'pending', ?, 1, ?, ?)`,
      )
      .run(`lv-${s.id}`, s.id, `ay-${s.id}`, `teacher-${s.id}`, `lt-${s.id}`, `ReasonOf${s.code}`, `teacher-${s.id}`, now, now);
    sqlite
      .prepare(`INSERT INTO library_categories (id, school_id, name, version) VALUES (?, ?, 'Science', 1)`)
      .run(`lcat-${s.id}`, s.id);
    sqlite
      .prepare(`INSERT INTO library_books (id, school_id, category_id, title, author, isbn, version) VALUES (?, ?, ?, ?, 'Author', ?, 1)`)
      .run(`lbk-${s.id}`, s.id, `lcat-${s.id}`, `BookOf${s.code}`, s.id === 'school-a' ? '9780306406157' : '9780140449136');
    sqlite
      .prepare(`INSERT INTO library_copies (id, school_id, book_id, accession_no, version) VALUES (?, ?, ?, ?, 1)`)
      .run(`lcp-${s.id}`, s.id, `lbk-${s.id}`, `ACC-${s.code}`);
    sqlite
      .prepare(`INSERT INTO library_cards (id, school_id, user_id, card_no, issued_on, version) VALUES (?, ?, ?, ?, '2026-04-01', 1)`)
      .run(`lca-${s.id}`, s.id, `stu-user-${s.id}`, `CARD-${s.code}`);
    sqlite
      .prepare(
        `INSERT INTO library_loans (id, school_id, academic_year_id, copy_id, card_id, issue_date, due_date, status, created_by, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, '2026-09-01', '2026-09-15', 'issued', ?, 1, ?, ?)`,
      )
      .run(`lln-${s.id}`, s.id, `ay-${s.id}`, `lcp-${s.id}`, `lca-${s.id}`, `admin-${s.id}`, now, now);
  }
}

function parseSse(raw: string): AgUiEvent[] {
  return raw
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data: '))
    .map((block) => JSON.parse(block.slice(6)) as AgUiEvent);
}

describe('POST /api/admin/agent/run', () => {
  let ctx: ReturnType<typeof createSqliteD1>;
  let adminAToken: string;
  let teacherAToken: string;

  beforeEach(async () => {
    ctx = createSqliteD1();
    seedTwoSchools(ctx.sqlite);
    adminAToken = await seedSession(ctx.sqlite, {
      schoolId: 'school-a',
      schoolCode: 'SCHOOLA',
      userId: 'admin-school-a',
      userType: 'admin',
    });
    teacherAToken = await seedSession(ctx.sqlite, {
      schoolId: 'school-a',
      schoolCode: 'SCHOOLA',
      userId: 'teacher-school-a',
      userType: 'teacher',
    });
    ctx.resetWriteCount();
  });

  afterEach(() => {
    ctx.sqlite.close();
  });

  const runAgent = (body: unknown, token?: string) =>
    app.request(
      'https://api.gurukull.in/api/admin/agent/run',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      },
      { JWT_SECRET, DB: ctx.DB } as any,
    );

  it('rejects unauthenticated requests with 401', async () => {
    const res = await runAgent({ prompt: 'module status' });
    expect(res.status).toBe(401);
  });

  it('rejects non-admin requests with 403', async () => {
    const res = await runAgent({ prompt: 'module status' }, teacherAToken);
    expect(res.status).toBe(403);
  });

  it('rejects empty prompts with 422', async () => {
    const res = await runAgent({ prompt: '   ' }, adminAToken);
    expect(res.status).toBe(422);
  });

  it('streams valid AG-UI SSE event sequence for key intents and enforces tenant isolation', async () => {
    const expectedOrder = [
      'RUN_STARTED',
      'STEP_STARTED',
      'TOOL_CALL_START',
      'TOOL_CALL_ARGS',
      'TOOL_CALL_END',
      'TOOL_CALL_RESULT',
      'STEP_FINISHED',
      'TEXT_MESSAGE_START',
      'TEXT_MESSAGE_CONTENT',
      'TEXT_MESSAGE_END',
      'ACTIVITY_SNAPSHOT',
      'RUN_FINISHED',
    ];

    // 1. Attendance — school A has 1 present, 0 absent (school B has 1 absent)
    const attRes = await runAgent(
      { prompt: 'attendance summary', school_id: 'school-b' },
      adminAToken,
    );
    expect(attRes.status).toBe(200);
    expect(attRes.headers.get('Content-Type')).toContain('text/event-stream');
    expect(attRes.headers.get('Cache-Control')).toBe('no-store');
    expect(attRes.headers.get('X-Content-Type-Options')).toBe('nosniff');
    const attRaw = await attRes.text();
    const attEvents = parseSse(attRaw);
    expect(attEvents.map((e) => e.type)).toEqual(expectedOrder);
    expect(attRaw).not.toContain('SCHOOLB');
    const attResult = attEvents.find((e) => e.type === 'TOOL_CALL_RESULT');
    expect(attResult && JSON.parse(attResult.content)).toMatchObject({ present: 1, absent: 0, total: 1 });
    const attChart = attEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT')?.content.components.find((c) => c.type === 'Chart');
    expect(attChart?.props).toMatchObject({ chartType: 'pie' });
    expect((attChart?.props.data as unknown[]).length).toBeLessThanOrEqual(50);

    // 2. Fee readiness
    const feeRes = await runAgent({ prompt: 'fee readiness' }, adminAToken);
    expect(feeRes.status).toBe(200);
    const feeEvents = parseSse(await feeRes.text());
    expect(feeEvents.map((e) => e.type)).toEqual(expectedOrder);
    const feeSnapshot = feeEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT');
    expect(feeSnapshot?.activityType).toBe('a2ui_surface');
    expect(feeSnapshot?.content.components.some((c) => c.type === 'KeyValueList')).toBe(true);

    // 3. ID cards — school A sees StudentOfSCHOOLA only, never StudentOfSCHOOLB
    const idRes = await runAgent({ prompt: 'missing blood group on id cards' }, adminAToken);
    const idRaw = await idRes.text();
    const idEvents = parseSse(idRaw);
    expect(idEvents.map((e) => e.type)).toEqual(expectedOrder);
    expect(idRaw).toContain('StudentOfSCHOOLA');
    expect(idRaw).not.toContain('StudentOfSCHOOLB');

    // 4. Exams — school A sees ExamOfSCHOOLA only, never ExamOfSCHOOLB
    const examRes = await runAgent({ prompt: 'exam overview' }, adminAToken);
    const examRaw = await examRes.text();
    const examEvents = parseSse(examRaw);
    expect(examEvents.map((e) => e.type)).toEqual(expectedOrder);
    expect(examRaw).toContain('ExamOfSCHOOLA');
    expect(examRaw).not.toContain('ExamOfSCHOOLB');
    const examChart = examEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT')?.content.components.find((c) => c.type === 'Chart');
    expect(examChart?.props).toMatchObject({ chartType: 'column' });
    expect((examChart?.props.data as unknown[]).length).toBeLessThanOrEqual(50);

    // 5. Module overview
    const ovRes = await runAgent({ prompt: 'module status' }, adminAToken);
    const ovEvents = parseSse(await ovRes.text());
    expect(ovEvents.map((e) => e.type)).toEqual(expectedOrder);
    const ovSnapshot = ovEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT');
    expect(ovSnapshot?.content.components.some((c) => c.type === 'DataTable')).toBe(true);
    const ovChart = ovSnapshot?.content.components.find((c) => c.type === 'Chart');
    expect(ovChart?.props).toMatchObject({ chartType: 'bar' });
    expect((ovChart?.props.data as unknown[]).length).toBeLessThanOrEqual(50);
  });

  it('supports Phase 2 pending leaves and library loans with strict tenant isolation', async () => {
    const leaveRes = await runAgent({ prompt: 'pending leaves', school_id: 'school-b' }, adminAToken);
    expect(leaveRes.status).toBe(200);
    const leaveRaw = await leaveRes.text();
    const leaveEvents = parseSse(leaveRaw);
    expect(leaveEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT')?.content.surfaceId).toBe('pending-leaves');
    expect(leaveRaw).toContain('ReasonOfSCHOOLA');
    expect(leaveRaw).not.toContain('ReasonOfSCHOOLB');
    expect(leaveRaw).toContain('/leaves');

    const libRes = await runAgent({ prompt: 'library loans overdue', school_id: 'school-b' }, adminAToken);
    expect(libRes.status).toBe(200);
    const libRaw = await libRes.text();
    const libEvents = parseSse(libRaw);
    expect(libEvents.find((e) => e.type === 'ACTIVITY_SNAPSHOT')?.content.surfaceId).toBe('library-loans');
    expect(libRaw).toContain('BookOfSCHOOLA');
    expect(libRaw).not.toContain('BookOfSCHOOLB');
    expect(libRaw).toContain('/library');
    const libResult = libEvents.find((e) => e.type === 'TOOL_CALL_RESULT');
    expect(libResult && JSON.parse(libResult.content)).toMatchObject({ activeLoans: 1, overdueLoans: 1 });
  });

  it('drafts homework via ActionConfirmForm with zero database writes', async () => {
    const beforeCount = (ctx.sqlite.prepare('SELECT COUNT(*) AS cnt FROM homeworks').get() as { cnt: number }).cnt;
    ctx.resetWriteCount();

    const res = await runAgent({ prompt: 'draft homework for algebra chapter 3' }, adminAToken);
    expect(res.status).toBe(200);
    const events = parseSse(await res.text());
    const snapshot = events.find((e) => e.type === 'ACTIVITY_SNAPSHOT');
    expect(snapshot?.content.surfaceId).toBe('draft-homework');

    const form = snapshot?.content.components.find((c) => c.type === 'ActionConfirmForm');
    expect(form).toBeDefined();
    expect(form?.props).toMatchObject({
      method: 'POST',
      endpoint: '/api/admin/homework',
    });

    const afterCount = (ctx.sqlite.prepare('SELECT COUNT(*) AS cnt FROM homeworks').get() as { cnt: number }).cnt;
    expect(afterCount).toBe(beforeCount);
    expect(ctx.getWriteCount()).toBe(0);
  });

  it('drafts a notice via ActionConfirmForm with zero database writes', async () => {
    const beforeCount = (ctx.sqlite.prepare('SELECT COUNT(*) AS cnt FROM notices').get() as { cnt: number }).cnt;
    ctx.resetWriteCount();

    const res = await runAgent(
      { prompt: 'draft a notice for parents about annual sports day' },
      adminAToken,
    );
    expect(res.status).toBe(200);
    const events = parseSse(await res.text());
    const snapshot = events.find((e) => e.type === 'ACTIVITY_SNAPSHOT');
    expect(snapshot?.content.surfaceId).toBe('draft-notice');

    const form = snapshot?.content.components.find((c) => c.type === 'ActionConfirmForm');
    expect(form).toBeDefined();
    expect(form?.props).toMatchObject({
      method: 'POST',
      endpoint: '/api/admin/notices',
    });
    const initial = form?.props.initialValues as Record<string, string>;
    expect(initial).toHaveProperty('title');
    expect(initial).toHaveProperty('content');
    expect(initial.audience).toBe('parents');
    expect(initial).toHaveProperty('expiresAt');

    const afterCount = (ctx.sqlite.prepare('SELECT COUNT(*) AS cnt FROM notices').get() as { cnt: number }).cnt;
    expect(afterCount).toBe(beforeCount);
    expect(ctx.getWriteCount()).toBe(0);
  });
});
