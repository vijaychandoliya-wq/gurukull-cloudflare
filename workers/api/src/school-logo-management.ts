import type { Hono } from 'hono';
import {
  boundedBytes,
  db,
  requireAuth,
  requireRole,
  schoolByCode,
  type ApiContext,
  type AppEnv,
} from './context.js';
import { digest, fail } from './security.js';

export const MAX_LOGO_BYTES = 512 * 1024;
const ALLOWED_LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const PUBLIC_SERVABLE_STATUSES = new Set([
  'active',
  'configuration_needed',
  'administrator_pending',
]);

type LogoMime = 'image/png' | 'image/jpeg' | 'image/webp';
type LogoExt = 'png' | 'jpg' | 'webp';

export function detectImageFormat(
  bytes: Uint8Array
): { mime: LogoMime; extension: LogoExt } | null {
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', extension: 'png' };
  }
  // JPEG signature: FF D8 FF
  if (
    bytes.byteLength >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { mime: 'image/jpeg', extension: 'jpg' };
  }
  // WebP signature: "RIFF" ???? "WEBP"
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', extension: 'webp' };
  }
  return null;
}

function mimeFromKey(key: string): LogoMime {
  const lower = key.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

function safeLogoMime(candidate: string | null | undefined, key: string): LogoMime {
  if (candidate && ALLOWED_LOGO_MIMES.has(candidate)) {
    return candidate as LogoMime;
  }
  return mimeFromKey(key);
}

export function schoolLogoVersion(logoR2Key: string): string {
  const match = logoR2Key.match(/logo-([0-9a-f-]+)\.[a-z]+$/i);
  if (match) return match[1].replace(/-/g, '').slice(0, 12);
  let hash = 2166136261;
  for (let i = 0; i < logoR2Key.length; i++) {
    hash ^= logoR2Key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

export function schoolLogoUrl(school: {
  code: string;
  logo_r2_key?: string | null;
}): string | null {
  if (!school.logo_r2_key) return null;
  const code = encodeURIComponent(school.code.toUpperCase());
  const version = schoolLogoVersion(school.logo_r2_key);
  return `/api/public/school-logo/${code}?v=${version}`;
}

async function uploadSchoolLogo(c: ApiContext) {
  const actor = requireRole(c, 'admin');
  if (!c.env.R2_MEDIA) fail(503, 'STORAGE_UNAVAILABLE');

  const declaredMime = (c.req.header('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  if (!ALLOWED_LOGO_MIMES.has(declaredMime)) {
    fail(
      422,
      'LOGO_TYPE_NOT_ALLOWED',
      'Upload a PNG, JPEG or WebP image for the school logo.'
    );
  }

  const bytes = await boundedBytes(c, MAX_LOGO_BYTES);
  if (!bytes.byteLength) {
    fail(422, 'EMPTY_LOGO', 'Choose a logo image before uploading.');
  }

  const detected = detectImageFormat(bytes);
  if (!detected) {
    fail(
      422,
      'INVALID_LOGO_IMAGE',
      'The uploaded file is not a valid PNG, JPEG or WebP image.'
    );
  }
  if (detected.mime !== declaredMime) {
    fail(
      422,
      'LOGO_MIME_MISMATCH',
      'The image content does not match its declared file type.'
    );
  }

  const previous = await db(c)
    .prepare('SELECT code, logo_r2_key FROM schools WHERE id = ?')
    .bind(actor.school_id)
    .first<{ code: string; logo_r2_key: string | null }>();
  if (!previous) fail(404, 'SCHOOL_NOT_FOUND');

  const fileId = crypto.randomUUID();
  const key = `${actor.school_id}/branding/logo-${fileId}.${detected.extension}`;
  const now = Math.floor(Date.now() / 1000);
  const checksum = await digest(bytes);

  await c.env.R2_MEDIA.put(key, bytes, {
    httpMetadata: { contentType: detected.mime },
  });

  try {
    // `files.access_scope` is CHECK-constrained to ('public','school_private',
    // 'student_private','staff_private'). School logos are intentionally served
    // via the public same-origin branding route, so 'public' is accurate.
    const statements = [
      db(c)
        .prepare(
          `INSERT INTO files(id,school_id,uploaded_by,r2_key,file_name,mime_type,size_bytes,checksum_sha256,access_scope,entity_type,entity_id,created_at,state)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'verified')`
        )
        .bind(
          fileId,
          actor.school_id,
          actor.id,
          key,
          `logo.${detected.extension}`,
          detected.mime,
          bytes.byteLength,
          checksum,
          'public',
          'school_logo',
          actor.school_id,
          now
        ),
      db(c)
        .prepare('UPDATE schools SET logo_r2_key = ?, updated_at = ? WHERE id = ?')
        .bind(key, now, actor.school_id),
    ];
    if (previous.logo_r2_key && previous.logo_r2_key !== key) {
      statements.push(
        db(c)
          .prepare('DELETE FROM files WHERE school_id = ? AND r2_key = ?')
          .bind(actor.school_id, previous.logo_r2_key)
      );
    }

    const writes = await db(c).batch(statements);
    if (writes.some((write) => !write.success)) {
      throw new Error('LOGO_METADATA_WRITE_FAILED');
    }
  } catch (error) {
    await c.env.R2_MEDIA.delete(key).catch(() => undefined);
    if (error instanceof Error && error.message === 'LOGO_METADATA_WRITE_FAILED') {
      fail(
        503,
        'LOGO_SAVE_FAILED',
        'The logo was uploaded but its school record could not be saved. Try again.'
      );
    }
    throw error;
  }

  if (
    previous.logo_r2_key &&
    previous.logo_r2_key !== key &&
    previous.logo_r2_key.startsWith(`${actor.school_id}/`)
  ) {
    await c.env.R2_MEDIA.delete(previous.logo_r2_key).catch(() => undefined);
  }

  return c.json({
    status: 'success',
    message: 'School logo saved.',
    data: {
      url: schoolLogoUrl({ code: previous.code, logo_r2_key: key }),
      contentType: detected.mime,
      updatedAt: now,
    },
  });
}

export function registerSchoolLogoManagement(app: Hono<AppEnv>) {
  // Public same-origin branding endpoint (no auth/cookies required for <img>, favicon, /login, or pdfme fetch).
  app.get('/api/public/school-logo/:schoolCode', async (c) => {
    const code = c.req.param('schoolCode').trim().toUpperCase();
    const school = await schoolByCode(c, code);
    if (!PUBLIC_SERVABLE_STATUSES.has(school.status) || !school.logo_r2_key) {
      fail(404, 'LOGO_NOT_FOUND');
    }
    if (!school.logo_r2_key.startsWith(`${school.id}/`)) {
      fail(404, 'LOGO_NOT_FOUND');
    }
    if (!c.env.R2_MEDIA) fail(503, 'STORAGE_UNAVAILABLE');
    const object = await c.env.R2_MEDIA.get(school.logo_r2_key);
    if (!object) fail(404, 'LOGO_NOT_FOUND');

    const contentType = safeLogoMime(
      object.httpMetadata?.contentType,
      school.logo_r2_key
    );
    c.header('Content-Type', contentType);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Cache-Control', 'public, max-age=300');
    c.header('Content-Disposition', 'inline');
    return c.body(object.body);
  });

  app.get('/api/admin/school/logo', requireAuth, async (c) => {
    const actor = requireRole(c, 'admin');
    const row = await db(c)
      .prepare(
        `SELECT s.code, s.logo_r2_key, s.updated_at, f.mime_type
         FROM schools s
         LEFT JOIN files f ON f.school_id = s.id AND f.r2_key = s.logo_r2_key AND f.state = 'verified'
         WHERE s.id = ?`
      )
      .bind(actor.school_id)
      .first<{
        code: string;
        logo_r2_key: string | null;
        updated_at: number | null;
        mime_type: string | null;
      }>();
    if (!row?.logo_r2_key) {
      return c.json({ status: 'success', data: null });
    }
    return c.json({
      status: 'success',
      data: {
        url: schoolLogoUrl(row),
        contentType: safeLogoMime(row.mime_type, row.logo_r2_key),
        updatedAt: row.updated_at ?? null,
      },
    });
  });

  app.on(['POST', 'PUT'], '/api/admin/school/logo', requireAuth, uploadSchoolLogo);

  app.delete('/api/admin/school/logo', requireAuth, async (c) => {
    const actor = requireRole(c, 'admin');
    const row = await db(c)
      .prepare('SELECT logo_r2_key FROM schools WHERE id = ?')
      .bind(actor.school_id)
      .first<{ logo_r2_key: string | null }>();
    const previousKey = row?.logo_r2_key ?? null;
    const now = Math.floor(Date.now() / 1000);

    const statements = [
      db(c)
        .prepare('UPDATE schools SET logo_r2_key = NULL, updated_at = ? WHERE id = ?')
        .bind(now, actor.school_id),
    ];
    if (previousKey) {
      statements.push(
        db(c)
          .prepare('DELETE FROM files WHERE school_id = ? AND r2_key = ?')
          .bind(actor.school_id, previousKey)
      );
    }

    const writes = await db(c).batch(statements);
    if (writes.some((write) => !write.success)) {
      fail(503, 'LOGO_DELETE_FAILED');
    }
    if (
      previousKey &&
      c.env.R2_MEDIA &&
      previousKey.startsWith(`${actor.school_id}/`)
    ) {
      await c.env.R2_MEDIA.delete(previousKey).catch(() => undefined);
    }
    return c.json({
      status: 'success',
      message: 'School logo removed.',
      data: null,
    });
  });
}
