import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { describe, expect, it } from 'vitest';
import {
  MAX_TEMPLATE_JSON_BYTES,
  registerCertificateDesigns,
} from '../src/certificate-designs.js';
import { digest, signJwt } from '../src/security.js';
import type { AppEnv } from '../src/context.js';

const JWT_SECRET = 'test-jwt-secret-that-is-at-least-32-bytes-long!';

function createD1Adapter(sqlite: DatabaseSync) {
  function wrap(sql: string, args: unknown[] = []) {
    return {
      bind(...values: unknown[]) {
        return wrap(sql, values);
      },
      async first<T = unknown>() {
        const row = sqlite.prepare(sql).get(...(args as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = unknown>() {
        const results = sqlite.prepare(sql).all(...(args as any[]));
        return { success: true, results: results as T[] };
      },
      async run() {
        const info = sqlite.prepare(sql).run(...(args as any[]));
        return {
          success: true,
          meta: { changes: Number(info.changes ?? 0) },
        };
      },
    };
  }
  return {
    prepare(sql: string) {
      return wrap(sql);
    },
    async batch(stmts: Array<{ all: () => Promise<any> }>) {
      const out = [];
      for (const s of stmts) out.push(await s.all());
      return out;
    },
  };
}

function createMigratedDb() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON;');
  const dir = new URL('../../../migrations/', import.meta.url);
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  expect(files.length).toBe(42);
  expect(files[files.length - 1]).toBe('0042_certificate_designs.sql');
  for (const file of files) {
    sqlite.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  return sqlite;
}

async function seedTenantUser(
  sqlite: DatabaseSync,
  opts: {
    schoolId: string;
    schoolCode: string;
    slug: string;
    schoolName: string;
    userId: string;
    userType: 'admin' | 'teacher';
    fullName: string;
    email: string;
  },
) {
  const now = Math.floor(Date.now() / 1000);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO schools(id, code, slug, name, status, timezone, currency, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'active', 'Asia/Kolkata', 'INR', ?, ?)`,
    )
    .run(opts.schoolId, opts.schoolCode, opts.slug, opts.schoolName, now, now);

  sqlite
    .prepare(
      `INSERT INTO users(id, school_id, email, mobile, password_hash, hash_algorithm, full_name, user_type, status, created_at, updated_at)
       VALUES (?, ?, ?, NULL, '$2a$12$000000000000000000000u0000000000000000000000000000000', 'bcrypt', ?, ?, 'active', ?, ?)`,
    )
    .run(opts.userId, opts.schoolId, opts.email, opts.fullName, opts.userType, now, now);

  sqlite
    .prepare(
      `INSERT OR IGNORE INTO user_roles(school_id, user_id, role) VALUES (?, ?, ?)`,
    )
    .run(opts.schoolId, opts.userId, opts.userType);

  const sid = `sess-${opts.userId}`;
  const token = await signJwt(
    {
      sub: opts.userId,
      sid,
      schoolId: opts.schoolId,
      schoolCode: opts.schoolCode,
      userType: opts.userType,
      fullName: opts.fullName,
      iat: now,
      exp: now + 3600,
      iss: 'gurukull-edge',
      aud: 'gurukull-clients',
      authMethod: 'password',
    },
    JWT_SECRET,
  );
  const tokenDigest = await digest(token);
  sqlite
    .prepare(
      `INSERT INTO sessions(id, school_id, user_id, token_digest, device_id, platform, expires_at, revoked_at, created_at)
       VALUES (?, ?, ?, ?, 'test-device', 'web', ?, NULL, ?)`,
    )
    .run(sid, opts.schoolId, opts.userId, tokenDigest, now + 3600, now);

  return { token, schoolCode: opts.schoolCode };
}

function createTestApp() {
  const app = new Hono<AppEnv>();
  registerCertificateDesigns(app);
  app.onError((err, c) => {
    if (err instanceof HTTPException) {
      const response = err.getResponse();
      return c.newResponse(response.body, response);
    }
    return c.json({ error: 'SERVICE_UNAVAILABLE', detail: String(err) }, 503);
  });
  return app;
}

const sampleTemplate = {
  basePdf: { width: 297, height: 210, padding: [10, 10, 10, 10] },
  schemas: [
    [
      {
        name: 'title',
        type: 'text',
        content: 'Certificate of Achievement',
        position: { x: 20, y: 20 },
        width: 257,
        height: 20,
      },
    ],
  ],
};

async function setup() {
  const sqlite = createMigratedDb();
  const DB = createD1Adapter(sqlite);
  const app = createTestApp();
  const env = { DB, JWT_SECRET, ENVIRONMENT: 'local' } as any;

  const schoolAAdmin = await seedTenantUser(sqlite, {
    schoolId: 'school-a',
    schoolCode: 'SCHA',
    slug: 'school-a',
    schoolName: 'School A',
    userId: 'user-a-admin',
    userType: 'admin',
    fullName: 'Admin A',
    email: 'admin@a.test',
  });
  const schoolATeacher = await seedTenantUser(sqlite, {
    schoolId: 'school-a',
    schoolCode: 'SCHA',
    slug: 'school-a',
    schoolName: 'School A',
    userId: 'user-a-teacher',
    userType: 'teacher',
    fullName: 'Teacher A',
    email: 'teacher@a.test',
  });
  const schoolBAdmin = await seedTenantUser(sqlite, {
    schoolId: 'school-b',
    schoolCode: 'SCHB',
    slug: 'school-b',
    schoolName: 'School B',
    userId: 'user-b-admin',
    userType: 'admin',
    fullName: 'Admin B',
    email: 'admin@b.test',
  });

  const call = (
    path: string,
    opts: {
      method?: string;
      auth?: { token: string; schoolCode: string };
      body?: unknown;
    } = {},
  ) => {
    const headers: Record<string, string> = {};
    if (opts.auth) {
      headers.Authorization = `Bearer ${opts.auth.token}`;
      headers['x-school-code'] = opts.auth.schoolCode;
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return app.request(
      `http://localhost${path}`,
      {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      },
      env,
    );
  };

  return { sqlite, app, env, schoolAAdmin, schoolATeacher, schoolBAdmin, call };
}

describe('certificate-designs API (42 migrations in node:sqlite)', () => {
  it('returns 401 when unauthenticated on all endpoints', async () => {
    const { sqlite, call } = await setup();
    try {
      expect((await call('/api/admin/certificate-designs')).status).toBe(401);
      expect(
        (await call('/api/admin/certificate-designs', { method: 'POST', body: {} })).status,
      ).toBe(401);
      expect(
        (await call('/api/admin/certificate-designs/some-id', { method: 'PUT', body: {} })).status,
      ).toBe(401);
      expect(
        (await call('/api/admin/certificate-designs/some-id', { method: 'DELETE' })).status,
      ).toBe(401);
    } finally {
      sqlite.close();
    }
  });

  it('allows non-admin read but returns 403 on non-admin writes', async () => {
    const { sqlite, call, schoolATeacher } = await setup();
    try {
      const readRes = await call('/api/admin/certificate-designs', { auth: schoolATeacher });
      expect(readRes.status).toBe(200);
      expect(await readRes.json()).toEqual({ data: [] });

      const createRes = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolATeacher,
        body: {
          name: 'Blocked',
          category: 'Custom',
          orientation: 'landscape',
          template: sampleTemplate,
        },
      });
      expect(createRes.status).toBe(403);

      const updateRes = await call('/api/admin/certificate-designs/x', {
        method: 'PUT',
        auth: schoolATeacher,
        body: { name: 'Blocked' },
      });
      expect(updateRes.status).toBe(403);

      const deleteRes = await call('/api/admin/certificate-designs/x', {
        method: 'DELETE',
        auth: schoolATeacher,
      });
      expect(deleteRes.status).toBe(403);
    } finally {
      sqlite.close();
    }
  });

  it('supports create custom design, override built-in upsert, update, and delete/reset', async () => {
    const { sqlite, call, schoolAAdmin, schoolATeacher } = await setup();
    try {
      // 1. Create NEW custom design
      const createRes = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolAAdmin,
        body: {
          key: 'annual-sports-gold',
          name: 'Annual Sports Gold',
          description: 'School custom sports award',
          category: 'Award',
          orientation: 'landscape',
          accentColor: '#b45309',
          backgroundColor: '#fffbeb',
          template: sampleTemplate,
          isOverride: false,
        },
      });
      expect(createRes.status).toBe(201);
      const created = ((await createRes.json()) as any).data;
      expect(created.key).toBe('annual-sports-gold');
      expect(created.isOverride).toBe(false);
      expect(created.accentColor).toBe('#b45309');
      expect(created.backgroundColor).toBe('#fffbeb');
      expect(created.template).toEqual(sampleTemplate);
      expect(typeof created.updatedAt).toBe('number');

      // Duplicate key for non-override returns 409
      const dupRes = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolAAdmin,
        body: {
          key: 'annual-sports-gold',
          name: 'Duplicate',
          category: 'Award',
          orientation: 'landscape',
          template: sampleTemplate,
          isOverride: false,
        },
      });
      expect(dupRes.status).toBe(409);

      // 2. Save / override built-in pdfme-certificate-blue
      const overrideRes1 = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolAAdmin,
        body: {
          key: 'pdfme-certificate-blue',
          name: 'Blue Certificate (Custom)',
          category: 'Official pdfme',
          orientation: 'landscape',
          accentColor: '#1e3a8a',
          backgroundColor: '#ffffff',
          templateJson: JSON.stringify(sampleTemplate),
          isOverride: true,
        },
      });
      expect(overrideRes1.status).toBe(200);
      const override1 = ((await overrideRes1.json()) as any).data;
      expect(override1.key).toBe('pdfme-certificate-blue');
      expect(override1.isOverride).toBe(true);

      // Re-saving same built-in key upserts the existing row
      const overrideRes2 = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolAAdmin,
        body: {
          key: 'pdfme-certificate-blue',
          name: 'Blue Certificate v2',
          category: 'Official pdfme',
          orientation: 'landscape',
          accentColor: '#0f172a',
          backgroundColor: '#f8fafc',
          template: { ...sampleTemplate, schemas: [[{ name: 'updated', type: 'text', content: 'v2' }]] },
          isOverride: true,
        },
      });
      expect(overrideRes2.status).toBe(200);
      const override2 = ((await overrideRes2.json()) as any).data;
      expect(override2.id).toBe(override1.id);
      expect(override2.name).toBe('Blue Certificate v2');

      // Teacher in same school sees both designs
      const listRes = await call('/api/admin/certificate-designs', { auth: schoolATeacher });
      expect(listRes.status).toBe(200);
      const listData = ((await listRes.json()) as any).data;
      expect(listData.length).toBe(2);

      // 3. Update existing custom design
      const updateRes = await call(`/api/admin/certificate-designs/${created.id}`, {
        method: 'PUT',
        auth: schoolAAdmin,
        body: {
          name: 'Annual Sports Platinum',
          accentColor: '#334155',
        },
      });
      expect(updateRes.status).toBe(200);
      const updated = ((await updateRes.json()) as any).data;
      expect(updated.id).toBe(created.id);
      expect(updated.name).toBe('Annual Sports Platinum');
      expect(updated.accentColor).toBe('#334155');
      expect(updated.template).toEqual(sampleTemplate);

      // 4. Delete custom design
      const delCustom = await call(`/api/admin/certificate-designs/${created.id}`, {
        method: 'DELETE',
        auth: schoolAAdmin,
      });
      expect(delCustom.status).toBe(200);
      expect((await delCustom.json()) as any).toMatchObject({
        data: { id: created.id, key: 'annual-sports-gold', deleted: true, wasOverride: false },
      });

      // 5. Reset built-in override
      const delOverride = await call(`/api/admin/certificate-designs/${override1.id}`, {
        method: 'DELETE',
        auth: schoolAAdmin,
      });
      expect(delOverride.status).toBe(200);
      expect((await delOverride.json()) as any).toMatchObject({
        data: { id: override1.id, key: 'pdfme-certificate-blue', deleted: true, wasOverride: true },
      });

      // Empty again
      const afterRes = await call('/api/admin/certificate-designs', { auth: schoolAAdmin });
      expect(await afterRes.json()).toEqual({ data: [] });
    } finally {
      sqlite.close();
    }
  });

  it('enforces strict tenant isolation between school-a and school-b', async () => {
    const { sqlite, call, schoolAAdmin, schoolBAdmin } = await setup();
    try {
      const bCreate = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolBAdmin,
        body: {
          key: 'school-b-private',
          name: 'School B Only',
          category: 'Formal',
          orientation: 'portrait',
          template: sampleTemplate,
          school_id: 'school-a', // ignored; session controls tenant
        },
      });
      expect(bCreate.status).toBe(201);
      const bDesign = ((await bCreate.json()) as any).data;

      // school-a cannot see school-b's design
      const aList = await call('/api/admin/certificate-designs', { auth: schoolAAdmin });
      expect(aList.status).toBe(200);
      expect(await aList.json()).toEqual({ data: [] });

      // school-a cannot update school-b's design
      const aUpdate = await call(`/api/admin/certificate-designs/${bDesign.id}`, {
        method: 'PUT',
        auth: schoolAAdmin,
        body: { name: 'Hacked' },
      });
      expect(aUpdate.status).toBe(404);

      // school-a cannot delete school-b's design
      const aDelete = await call(`/api/admin/certificate-designs/${bDesign.id}`, {
        method: 'DELETE',
        auth: schoolAAdmin,
      });
      expect(aDelete.status).toBe(404);

      // school-b still has its unchanged design
      const bList = await call('/api/admin/certificate-designs', { auth: schoolBAdmin });
      const bData = ((await bList.json()) as any).data;
      expect(bData).toHaveLength(1);
      expect(bData[0].name).toBe('School B Only');
    } finally {
      sqlite.close();
    }
  });

  it('rejects oversized templates (> 500 KB) and SVG/XSS payloads', async () => {
    const { sqlite, call, schoolAAdmin } = await setup();
    try {
      const hugeTemplateJson = JSON.stringify({
        basePdf: { width: 297, height: 210, padding: [10, 10, 10, 10] },
        schemas: [[{ name: 'pad', type: 'text', content: 'A'.repeat(MAX_TEMPLATE_JSON_BYTES + 10) }]],
      });
      const hugeRes = await call('/api/admin/certificate-designs', {
        method: 'POST',
        auth: schoolAAdmin,
        body: {
          name: 'Too Large',
          category: 'Custom',
          orientation: 'landscape',
          templateJson: hugeTemplateJson,
        },
      });
      expect(hugeRes.status).toBe(413);

      const xssPayloads = [
        { label: 'script tag', svg: '<svg><script>alert(1)</script></svg>' },
        { label: 'css import', svg: '<svg><style>@import "https://evil.test/x.css";</style></svg>' },
        { label: 'javascript url', svg: '<svg><a href="javascript:alert(1)">x</a></svg>' },
        { label: 'inline event handler', svg: '<svg onload="alert(1)"></svg>' },
        { label: 'external url()', svg: '<svg style="background:url(https://evil.test/bg.png)"></svg>' },
      ];
      for (const payload of xssPayloads) {
        const res = await call('/api/admin/certificate-designs', {
          method: 'POST',
          auth: schoolAAdmin,
          body: {
            name: payload.label,
            category: 'Custom',
            orientation: 'landscape',
            template: {
              basePdf: { width: 297, height: 210, padding: [10, 10, 10, 10] },
              schemas: [[{ name: 'bg', type: 'svg', content: payload.svg }]],
            },
          },
        });
        expect(res.status, `expected 422 for ${payload.label}`).toBe(422);
      }
    } finally {
      sqlite.close();
    }
  });
});
