import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import app from '../src/index.js';
import { setupRequestAllowed } from '../src/admin-access.js';
import { digest, signJwt } from '../src/security.js';

const SECRET = 'boundary-secret-with-at-least-32-bytes';

// Pure in-memory boundary images (never persisted outside this test run).
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00,
  0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const SVG_BYTES = new TextEncoder().encode(
  '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
);

function createLiveDb() {
  const database = new DatabaseSync(':memory:');
  const dir = new URL('../../../migrations/', import.meta.url);
  for (const name of readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort()) {
    database.exec(readFileSync(new URL(name, dir), 'utf8'));
  }

  const insertSchool = database.prepare(
    `INSERT INTO schools(id,slug,name,code,status,timezone,currency,created_at,updated_at)
     VALUES(?,?,?,?,?,?,?,unixepoch(),unixepoch())`
  );
  insertSchool.run('school-a', 'school-a', 'Alpha Boundary', 'ALPHA', 'active', 'Asia/Kolkata', 'INR');
  insertSchool.run('school-b', 'school-b', 'Beta Boundary', 'BETA', 'active', 'Asia/Kolkata', 'INR');
  insertSchool.run('school-s', 'school-s', 'Suspended Boundary', 'SUSP', 'suspended', 'Asia/Kolkata', 'INR');
  insertSchool.run('school-c', 'school-c', 'Setup Boundary', 'SETUP', 'configuration_needed', 'Asia/Kolkata', 'INR');

  const insertUser = database.prepare(
    `INSERT INTO users(id,school_id,password_hash,full_name,user_type,status,created_at,updated_at)
     VALUES(?,?,?,?,?,?,unixepoch(),unixepoch())`
  );
  insertUser.run('admin-a', 'school-a', '!', 'Admin A', 'admin', 'active');
  insertUser.run('teacher-a', 'school-a', '!', 'Teacher A', 'teacher', 'active');
  insertUser.run('parent-a', 'school-a', '!', 'Parent A', 'parent', 'active');
  insertUser.run('student-a', 'school-a', '!', 'Student A', 'student', 'active');
  insertUser.run('admin-b', 'school-b', '!', 'Admin B', 'admin', 'active');
  insertUser.run('admin-c', 'school-c', '!', 'Admin C', 'admin', 'active');

  return database;
}

function makeD1Adapter(database: DatabaseSync) {
  const execStmt = (sql: string, args: unknown[]) => {
    const trimmed = sql.trim();
    if (/^INSERT|^UPDATE|^DELETE/i.test(trimmed)) {
      const info = database.prepare(sql).run(...(args as any[]));
      return { success: true, results: [], meta: info };
    }
    return { success: true, results: database.prepare(sql).all(...(args as any[])) };
  };
  const make = (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...values: unknown[]) => {
        args = values;
        return stmt;
      },
      first: async () => database.prepare(sql).get(...(args as any[])) ?? null,
      all: async () => ({
        success: true,
        results: database.prepare(sql).all(...(args as any[])),
      }),
      run: async () => {
        try {
          return execStmt(sql, args);
        } catch {
          return { success: false, results: [] };
        }
      },
      _sql: sql,
      _args: () => args,
    };
    return stmt;
  };
  return {
    prepare: make,
    batch: async (statements: any[]) =>
      statements.map((stmt) => {
        try {
          return execStmt(stmt._sql, stmt._args());
        } catch {
          return { success: false, results: [] };
        }
      }),
  } as unknown as D1Database;
}

function makeR2Store() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string }>();
  return {
    objects,
    put: async (
      key: string,
      value: Uint8Array,
      opts?: { httpMetadata?: { contentType?: string } }
    ) => {
      objects.set(key, {
        bytes: new Uint8Array(value),
        contentType: opts?.httpMetadata?.contentType,
      });
      return { size: value.byteLength };
    },
    get: async (key: string) => {
      const entry = objects.get(key);
      if (!entry) return null;
      return {
        body: entry.bytes,
        httpMetadata: entry.contentType ? { contentType: entry.contentType } : {},
      };
    },
    delete: async (key: string) => {
      objects.delete(key);
    },
  };
}

async function issueSession(
  database: DatabaseSync,
  opts: {
    userId: string;
    schoolId: string;
    schoolCode: string;
    userType: 'admin' | 'teacher' | 'parent' | 'student';
    purpose?: 'school_setup';
  }
) {
  const now = Math.floor(Date.now() / 1000);
  const sid = crypto.randomUUID();
  const token = await signJwt(
    {
      sub: opts.userId,
      sid,
      schoolId: opts.schoolId,
      schoolCode: opts.schoolCode,
      userType: opts.userType,
      fullName: 'Boundary User',
      iat: now,
      exp: now + 3600,
      iss: 'gurukull-edge',
      aud: 'gurukull-clients',
      ...(opts.purpose ? { purpose: opts.purpose } : {}),
    },
    SECRET
  );
  database
    .prepare(
      `INSERT INTO sessions(id,school_id,user_id,token_digest,platform,expires_at,created_at)
       VALUES(?,?,?,?,'web',?,?)`
    )
    .run(sid, opts.schoolId, opts.userId, await digest(token), now + 3600, now);
  return token;
}

function makeEnv(database: DatabaseSync, r2: ReturnType<typeof makeR2Store>) {
  return {
    DB: makeD1Adapter(database),
    R2_MEDIA: r2,
    JWT_SECRET: SECRET,
  } as any;
}

const api = (path: string, env: any, init?: RequestInit) =>
  app.request(`https://api.gurukull.in${path}`, init ?? {}, env);

describe('school logo upload and serving API (real schema, in-memory boundary)', () => {
  it('enforces 401 when unauthenticated and 403 for non-admin roles', async () => {
    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);

    expect((await api('/api/admin/school/logo', env)).status).toBe(401);
    expect(
      (
        await api('/api/admin/school/logo', env, {
          method: 'POST',
          headers: { 'Content-Type': 'image/png' },
          body: PNG_BYTES,
        })
      ).status
    ).toBe(401);
    expect(
      (await api('/api/admin/school/logo', env, { method: 'DELETE' })).status
    ).toBe(401);

    for (const [userId, userType] of [
      ['teacher-a', 'teacher'],
      ['parent-a', 'parent'],
      ['student-a', 'student'],
    ] as const) {
      const token = await issueSession(database, {
        userId,
        schoolId: 'school-a',
        schoolCode: 'ALPHA',
        userType,
      });
      const headers = { Authorization: `Bearer ${token}` };
      expect((await api('/api/admin/school/logo', env, { headers })).status).toBe(403);
      expect(
        (
          await api('/api/admin/school/logo', env, {
            method: 'POST',
            headers: { ...headers, 'Content-Type': 'image/png' },
            body: PNG_BYTES,
          })
        ).status
      ).toBe(403);
      expect(
        (await api('/api/admin/school/logo', env, { method: 'PUT', headers: { ...headers, 'Content-Type': 'image/png' }, body: PNG_BYTES })).status
      ).toBe(403);
      expect(
        (await api('/api/admin/school/logo', env, { method: 'DELETE', headers })).status
      ).toBe(403);
    }
    expect(r2.objects.size).toBe(0);
  });

  it('accepts valid PNG, JPEG and WebP magic bytes via POST and PUT, replaces old R2 key and metadata cleanly', async () => {
    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);
    const token = await issueSession(database, {
      userId: 'admin-a',
      schoolId: 'school-a',
      schoolCode: 'ALPHA',
      userType: 'admin',
    });
    const auth = { Authorization: `Bearer ${token}` };

    // Initially unset
    const unsetRes = await api('/api/admin/school/logo', env, { headers: auth });
    expect(unsetRes.status).toBe(200);
    expect(await unsetRes.json()).toEqual({ status: 'success', data: null });
    expect((await api('/api/public/school-logo/ALPHA', env)).status).toBe(404);

    const seenKeys: string[] = [];
    const seenUrls: string[] = [];
    const cases: Array<[string, string, Uint8Array, string]> = [
      ['POST', 'image/png', PNG_BYTES, 'png'],
      ['PUT', 'image/jpeg', JPEG_BYTES, 'jpg'],
      ['POST', 'image/webp', WEBP_BYTES, 'webp'],
    ];

    for (const [method, mime, bytes, ext] of cases) {
      const uploadRes = await api('/api/admin/school/logo', env, {
        method,
        headers: { ...auth, 'Content-Type': mime },
        body: bytes,
      });
      expect(uploadRes.status).toBe(200);
      const body = (await uploadRes.json()) as any;
      expect(body.status).toBe('success');
      expect(body.data.contentType).toBe(mime);
      expect(typeof body.data.updatedAt).toBe('number');
      expect(body.data.url).toMatch(/^\/api\/public\/school-logo\/ALPHA\?v=[a-f0-9]+$/);
      seenUrls.push(body.data.url);

      const schoolRow = database
        .prepare('SELECT logo_r2_key FROM schools WHERE id = ?')
        .get('school-a') as { logo_r2_key: string };
      expect(schoolRow.logo_r2_key).toMatch(
        new RegExp(`^school-a/branding/logo-[0-9a-f-]+\\.${ext}$`)
      );
      seenKeys.push(schoolRow.logo_r2_key);

      // Only the current logo remains in R2 and files table
      expect(r2.objects.size).toBe(1);
      expect(r2.objects.has(schoolRow.logo_r2_key)).toBe(true);
      const fileRows = database
        .prepare('SELECT access_scope, entity_type, entity_id, mime_type, state, file_name FROM files WHERE school_id = ?')
        .all('school-a') as any[];
      expect(fileRows).toHaveLength(1);
      expect(fileRows[0]).toMatchObject({
        access_scope: 'public',
        entity_type: 'school_logo',
        entity_id: 'school-a',
        mime_type: mime,
        state: 'verified',
        file_name: `logo.${ext}`,
      });

      // Public route serves real bytes with proper security & cache headers
      const publicRes = await api(body.data.url.replace('/ALPHA?', '/alpha?'), env);
      expect(publicRes.status).toBe(200);
      expect(publicRes.headers.get('content-type')).toBe(mime);
      expect(publicRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(publicRes.headers.get('cache-control')).toBe('public, max-age=300');
      expect(publicRes.headers.get('content-disposition')).toBe('inline');
      expect(new Uint8Array(await publicRes.arrayBuffer())).toEqual(bytes);
    }

    // All three uploads produced distinct keys and cache-busted URLs
    expect(new Set(seenKeys).size).toBe(3);
    expect(new Set(seenUrls).size).toBe(3);
  });

  it('rejects SVG, mismatched MIME/magic bytes, invalid bytes, empty bodies, and oversized files before any write', async () => {
    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);
    const token = await issueSession(database, {
      userId: 'admin-a',
      schoolId: 'school-a',
      schoolCode: 'ALPHA',
      userType: 'admin',
    });
    const auth = { Authorization: `Bearer ${token}` };

    const svgMime = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/svg+xml' },
      body: SVG_BYTES,
    });
    expect(svgMime.status).toBe(422);

    const svgDisguisedAsPng = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: SVG_BYTES,
    });
    expect(svgDisguisedAsPng.status).toBe(422);

    const gifMime = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/gif' },
      body: new TextEncoder().encode('GIF89a'),
    });
    expect(gifMime.status).toBe(422);

    const fakeExtensionMime = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: JPEG_BYTES,
    });
    expect(fakeExtensionMime.status).toBe(422);

    const garbage = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/webp' },
      body: new TextEncoder().encode('not-a-webp-image'),
    });
    expect(garbage.status).toBe(422);

    const empty = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: new Uint8Array(),
    });
    expect(empty.status).toBe(422);

    const oversized = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: new Uint8Array(512 * 1024 + 1),
    });
    expect(oversized.status).toBe(413);

    expect(r2.objects.size).toBe(0);
    expect(
      database.prepare('SELECT COUNT(*) AS n FROM files WHERE school_id = ?').get('school-a')
    ).toEqual({ n: 0 });
    expect(
      database.prepare('SELECT logo_r2_key FROM schools WHERE id = ?').get('school-a')
    ).toEqual({ logo_r2_key: null });
  });

  it('propagates versioned logo URL across discovery, school details, admin school, id-cards, and cleans up on DELETE', async () => {
    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);
    const token = await issueSession(database, {
      userId: 'admin-a',
      schoolId: 'school-a',
      schoolCode: 'ALPHA',
      userType: 'admin',
    });
    const auth = { Authorization: `Bearer ${token}` };

    const uploadRes = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: PNG_BYTES,
    });
    const expectedUrl = ((await uploadRes.json()) as any).data.url as string;

    const adminLogo = (await (
      await api('/api/admin/school/logo', env, { headers: auth })
    ).json()) as any;
    expect(adminLogo.data.url).toBe(expectedUrl);

    const discovery = (await (await api('/api/v3/discovery/alpha', env)).json()) as any;
    expect(discovery.logo).toBe(expectedUrl);

    const schoolDetails = (await (
      await api('/api/v2/school/details', env, { headers: auth })
    ).json()) as any;
    expect(schoolDetails.data.logo).toBe(expectedUrl);

    const adminSchool = (await (
      await api('/api/admin/school', env, { headers: auth })
    ).json()) as any;
    expect(adminSchool.data.logo).toBe(expectedUrl);

    const idCards = (await (
      await api('/api/admin/id-cards/options', env, { headers: auth })
    ).json()) as any;
    expect(idCards.data.school.logo).toBe(expectedUrl);

    // DELETE cleans up DB pointer, files metadata, and R2 object
    const delRes = await api('/api/admin/school/logo', env, {
      method: 'DELETE',
      headers: auth,
    });
    expect(delRes.status).toBe(200);
    expect(r2.objects.size).toBe(0);
    expect(
      database.prepare('SELECT logo_r2_key FROM schools WHERE id = ?').get('school-a')
    ).toEqual({ logo_r2_key: null });
    expect(
      database.prepare('SELECT COUNT(*) AS n FROM files WHERE school_id = ?').get('school-a')
    ).toEqual({ n: 0 });
    expect((await api('/api/public/school-logo/ALPHA', env)).status).toBe(404);
    expect(((await (await api('/api/v3/discovery/ALPHA', env)).json()) as any).logo).toBeNull();
    expect(
      ((await (await api('/api/v2/school/details', env, { headers: auth })).json()) as any).data.logo
    ).toBeNull();
    expect(
      ((await (await api('/api/admin/id-cards/options', env, { headers: auth })).json()) as any).data.school.logo
    ).toBeNull();
  });

  it('enforces strict tenant isolation and blocks suspended or cross-prefix logo access', async () => {
    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);
    const tokenA = await issueSession(database, {
      userId: 'admin-a',
      schoolId: 'school-a',
      schoolCode: 'ALPHA',
      userType: 'admin',
    });
    const tokenB = await issueSession(database, {
      userId: 'admin-b',
      schoolId: 'school-b',
      schoolCode: 'BETA',
      userType: 'admin',
    });

    const uploadB = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenB}`, 'Content-Type': 'image/jpeg' },
      body: JPEG_BYTES,
    });
    expect(uploadB.status).toBe(200);
    const urlB = ((await uploadB.json()) as any).data.url as string;
    const keyB = (
      database.prepare('SELECT logo_r2_key FROM schools WHERE id = ?').get('school-b') as {
        logo_r2_key: string;
      }
    ).logo_r2_key;

    // School A cannot spoof x-school-code: BETA to overwrite or delete school B's logo
    expect(
      (
        await api('/api/admin/school/logo', env, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenA}`,
            'x-school-code': 'BETA',
            'Content-Type': 'image/png',
          },
          body: PNG_BYTES,
        })
      ).status
    ).toBe(400);
    expect(
      (
        await api('/api/admin/school/logo', env, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tokenA}`, 'x-school-code': 'BETA' },
        })
      ).status
    ).toBe(400);

    // School A deleting its own logo leaves school B's logo untouched
    expect(
      (
        await api('/api/admin/school/logo', env, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${tokenA}` },
        })
      ).status
    ).toBe(200);
    expect(r2.objects.has(keyB)).toBe(true);
    expect((await api(urlB, env)).status).toBe(200);

    // Cross-tenant R2 prefix tampering fails closed with 404
    database
      .prepare('UPDATE schools SET logo_r2_key = ? WHERE id = ?')
      .run(keyB, 'school-a');
    expect((await api('/api/public/school-logo/ALPHA', env)).status).toBe(404);

    // Suspended school returns 404 even if an R2 object exists
    const suspendedKey = 'school-s/branding/logo-11111111-1111-1111-1111-111111111111.png';
    await r2.put(suspendedKey, PNG_BYTES, { httpMetadata: { contentType: 'image/png' } });
    database
      .prepare('UPDATE schools SET logo_r2_key = ? WHERE id = ?')
      .run(suspendedKey, 'school-s');
    expect((await api('/api/public/school-logo/SUSP', env)).status).toBe(404);
  });

  it('allows setup-session admins to manage logo during onboarding', async () => {
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      expect(setupRequestAllowed(method, '/api/admin/school/logo')).toBe(true);
    }

    const database = createLiveDb();
    const r2 = makeR2Store();
    const env = makeEnv(database, r2);
    const setupToken = await issueSession(database, {
      userId: 'admin-c',
      schoolId: 'school-c',
      schoolCode: 'SETUP',
      userType: 'admin',
      purpose: 'school_setup',
    });

    const uploadRes = await api('/api/admin/school/logo', env, {
      method: 'POST',
      headers: { Authorization: `Bearer ${setupToken}`, 'Content-Type': 'image/png' },
      body: PNG_BYTES,
    });
    expect(uploadRes.status).toBe(200);
    const url = ((await uploadRes.json()) as any).data.url as string;
    expect((await api(url, env)).status).toBe(200);
  });
});
