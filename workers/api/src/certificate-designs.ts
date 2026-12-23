import { z } from 'zod';
import type { Hono } from 'hono';
import { boundedBytes, db, requireAuth, requireRole, type ApiContext, type AppEnv } from './context.js';
import { fail } from './security.js';
import { nullableText, parse, requiredText } from './management-common.js';

export const MAX_TEMPLATE_JSON_BYTES = 500_000;
const MAX_REQUEST_BODY_BYTES = 550 * 1024;

export const designCategories = [
  'Official pdfme',
  'Academic',
  'Award',
  'Formal',
  'Custom',
] as const;

export const designOrientations = ['landscape', 'portrait'] as const;

const hexColorSchema = z.string().trim().regex(/^#[0-9a-fA-F]{3,8}$/, 'Must be a valid hex color');
const keySchema = z.string().trim().min(1).max(120).regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/, 'Key must be a slug or identifier');

const UNSAFE_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /<script/i, reason: 'Script tags are not allowed in certificate templates' },
  { pattern: /@import/i, reason: 'CSS @import rules are not allowed in certificate templates' },
  { pattern: /javascript:/i, reason: 'javascript: URLs are not allowed in certificate templates' },
  { pattern: /(?:^|[\s"'</])on[a-z]+\s*=/i, reason: 'Inline event handlers are not allowed in certificate templates' },
  { pattern: /url\s*\(\s*['"]?\s*https?:\/\//i, reason: 'External url(http/https) references are not allowed in certificate templates' },
];

const encoder = new TextEncoder();

export function findUnsafeTemplateContent(value: unknown, depth = 0): string | null {
  if (depth > 40) return 'Template nesting depth exceeded';
  if (typeof value === 'string') {
    for (const { pattern, reason } of UNSAFE_PATTERNS) {
      if (pattern.test(value)) return reason;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findUnsafeTemplateContent(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const keyHit = findUnsafeTemplateContent(k, depth + 1);
      if (keyHit) return keyHit;
      const valHit = findUnsafeTemplateContent(v, depth + 1);
      if (valHit) return valHit;
    }
  }
  return null;
}

export function validateAndSerializeTemplate(raw: {
  template?: unknown;
  templateJson?: unknown;
}): { templateJson: string; template: Record<string, unknown> } {
  let templateJson: string;
  let parsed: unknown;

  if (typeof raw.templateJson === 'string') {
    templateJson = raw.templateJson;
    if (encoder.encode(templateJson).byteLength > MAX_TEMPLATE_JSON_BYTES) {
      fail(413, 'TEMPLATE_TOO_LARGE', `Template JSON must be <= ${MAX_TEMPLATE_JSON_BYTES} bytes.`);
    }
    try {
      parsed = JSON.parse(templateJson);
    } catch {
      fail(422, 'INVALID_TEMPLATE_JSON', 'templateJson must be valid JSON.');
    }
  } else if (raw.template !== undefined) {
    if (!raw.template || typeof raw.template !== 'object' || Array.isArray(raw.template)) {
      fail(422, 'INVALID_TEMPLATE', 'template must be a JSON object.');
    }
    parsed = raw.template;
    try {
      templateJson = JSON.stringify(raw.template);
    } catch {
      fail(422, 'INVALID_TEMPLATE', 'template could not be serialized to JSON.');
    }
    if (encoder.encode(templateJson).byteLength > MAX_TEMPLATE_JSON_BYTES) {
      fail(413, 'TEMPLATE_TOO_LARGE', `Template JSON must be <= ${MAX_TEMPLATE_JSON_BYTES} bytes.`);
    }
  } else {
    fail(422, 'TEMPLATE_REQUIRED', 'Provide template or templateJson.');
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    fail(422, 'INVALID_TEMPLATE', 'Template must be a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;
  if ('schemas' in obj && !Array.isArray(obj.schemas)) {
    fail(422, 'INVALID_TEMPLATE', 'template.schemas must be an array.');
  }
  if ('basePdf' in obj && typeof obj.basePdf !== 'string' && (typeof obj.basePdf !== 'object' || obj.basePdf === null)) {
    fail(422, 'INVALID_TEMPLATE', 'template.basePdf must be a string or object.');
  }

  const unsafeRaw = findUnsafeTemplateContent(templateJson);
  if (unsafeRaw) {
    fail(422, 'UNSAFE_TEMPLATE_CONTENT', unsafeRaw);
  }
  const unsafeParsed = findUnsafeTemplateContent(obj);
  if (unsafeParsed) {
    fail(422, 'UNSAFE_TEMPLATE_CONTENT', unsafeParsed);
  }

  return { templateJson, template: obj };
}

const createDesignSchema = z.object({
  key: keySchema.optional(),
  name: requiredText(160),
  description: nullableText(500).optional(),
  category: z.enum(designCategories).default('Custom'),
  orientation: z.enum(designOrientations),
  accentColor: hexColorSchema.default('#1e3a8a'),
  backgroundColor: hexColorSchema.default('#ffffff'),
  template: z.unknown().optional(),
  templateJson: z.string().optional(),
  isOverride: z.boolean().default(false),
});

const updateDesignSchema = z.object({
  key: keySchema.optional(),
  name: requiredText(160).optional(),
  description: nullableText(500).optional(),
  category: z.enum(designCategories).optional(),
  orientation: z.enum(designOrientations).optional(),
  accentColor: hexColorSchema.optional(),
  backgroundColor: hexColorSchema.optional(),
  template: z.unknown().optional(),
  templateJson: z.string().optional(),
});

interface DesignRow {
  id: string;
  school_id: string;
  key: string;
  name: string;
  description: string | null;
  category: string;
  orientation: string;
  accent_color: string;
  background_color: string;
  template_json: string;
  is_override: number;
  updated_at: number;
}

function serializeDesign(row: DesignRow) {
  let template: unknown = null;
  try {
    template = JSON.parse(row.template_json);
  } catch {
    template = null;
  }
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    category: row.category,
    orientation: row.orientation,
    accentColor: row.accent_color,
    backgroundColor: row.background_color,
    template,
    isOverride: row.is_override === 1,
    updatedAt: row.updated_at,
  };
}

async function readDesignBody(c: ApiContext): Promise<Record<string, unknown>> {
  const type = c.req.header('content-type') || '';
  if (!type.includes('application/json')) {
    fail(415, 'UNSUPPORTED_CONTENT_TYPE');
  }
  const text = new TextDecoder().decode(await boundedBytes(c, MAX_REQUEST_BODY_BYTES));
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      fail(400, 'INVALID_BODY');
    }
    return body as Record<string, unknown>;
  } catch {
    fail(400, 'INVALID_BODY');
  }
}

const SELECT_COLUMNS = `id, school_id, key, name, description, category, orientation, accent_color, background_color, template_json, is_override, updated_at`;

export function registerCertificateDesigns(app: Hono<AppEnv>) {
  app.get('/api/admin/certificate-designs', requireAuth, async (c) => {
    const u = c.get('user');
    const result = await db(c)
      .prepare(
        `SELECT ${SELECT_COLUMNS} FROM certificate_designs WHERE school_id = ? ORDER BY updated_at DESC, name ASC`,
      )
      .bind(u.school_id)
      .all<DesignRow>();
    if (!result.success) fail(503, 'CERTIFICATE_DESIGN_READ_FAILED');
    return c.json({ data: result.results.map(serializeDesign) });
  });

  app.post('/api/admin/certificate-designs', requireAuth, async (c) => {
    const u = requireRole(c, 'admin');
    const input = parse(createDesignSchema, await readDesignBody(c));
    const { templateJson } = validateAndSerializeTemplate(input);

    if (input.isOverride && !input.key) {
      fail(422, 'KEY_REQUIRED', 'key is required when overriding a built-in certificate design.');
    }

    const key = input.key || `custom-${crypto.randomUUID()}`;
    const id = crypto.randomUUID();
    const now = Math.floor(Date.now() / 1000);
    const description = input.description ?? null;

    if (input.isOverride) {
      const saved = await db(c)
        .prepare(
          `INSERT INTO certificate_designs(
            id, school_id, key, name, description, category, orientation,
            accent_color, background_color, template_json, is_override,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(school_id, key) DO UPDATE SET
            name = excluded.name,
            description = excluded.description,
            category = excluded.category,
            orientation = excluded.orientation,
            accent_color = excluded.accent_color,
            background_color = excluded.background_color,
            template_json = excluded.template_json,
            is_override = 1,
            updated_at = excluded.updated_at
          RETURNING ${SELECT_COLUMNS}`,
        )
        .bind(
          id,
          u.school_id,
          key,
          input.name,
          description,
          input.category,
          input.orientation,
          input.accentColor,
          input.backgroundColor,
          templateJson,
          u.id,
          now,
          now,
        )
        .first<DesignRow>();
      if (!saved) fail(503, 'CERTIFICATE_DESIGN_WRITE_FAILED');
      return c.json({ data: serializeDesign(saved) }, 200);
    }

    try {
      const saved = await db(c)
        .prepare(
          `INSERT INTO certificate_designs(
            id, school_id, key, name, description, category, orientation,
            accent_color, background_color, template_json, is_override,
            created_by, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
          RETURNING ${SELECT_COLUMNS}`,
        )
        .bind(
          id,
          u.school_id,
          key,
          input.name,
          description,
          input.category,
          input.orientation,
          input.accentColor,
          input.backgroundColor,
          templateJson,
          u.id,
          now,
          now,
        )
        .first<DesignRow>();
      if (!saved) fail(503, 'CERTIFICATE_DESIGN_WRITE_FAILED');
      return c.json({ data: serializeDesign(saved) }, 201);
    } catch (err) {
      if (String(err).includes('UNIQUE constraint')) {
        fail(409, 'DUPLICATE_DESIGN_KEY', 'A certificate design with this key already exists for this school.');
      }
      throw err;
    }
  });

  app.put('/api/admin/certificate-designs/:id', requireAuth, async (c) => {
    const u = requireRole(c, 'admin');
    const id = c.req.param('id')!;
    const input = parse(updateDesignSchema, await readDesignBody(c));

    const existing = await db(c)
      .prepare(`SELECT ${SELECT_COLUMNS} FROM certificate_designs WHERE school_id = ? AND id = ?`)
      .bind(u.school_id, id)
      .first<DesignRow>();
    if (!existing) fail(404, 'CERTIFICATE_DESIGN_NOT_FOUND');

    const hasTemplateUpdate = input.template !== undefined || input.templateJson !== undefined;
    const templateJson = hasTemplateUpdate
      ? validateAndSerializeTemplate(input).templateJson
      : existing.template_json;

    const now = Math.floor(Date.now() / 1000);
    const nextKey = input.key ?? existing.key;
    const nextName = input.name ?? existing.name;
    const nextDescription = input.description !== undefined ? input.description : existing.description;
    const nextCategory = input.category ?? existing.category;
    const nextOrientation = input.orientation ?? existing.orientation;
    const nextAccentColor = input.accentColor ?? existing.accent_color;
    const nextBackgroundColor = input.backgroundColor ?? existing.background_color;

    try {
      const updated = await db(c)
        .prepare(
          `UPDATE certificate_designs
           SET key = ?, name = ?, description = ?, category = ?, orientation = ?,
               accent_color = ?, background_color = ?, template_json = ?, updated_at = ?
           WHERE school_id = ? AND id = ?
           RETURNING ${SELECT_COLUMNS}`,
        )
        .bind(
          nextKey,
          nextName,
          nextDescription,
          nextCategory,
          nextOrientation,
          nextAccentColor,
          nextBackgroundColor,
          templateJson,
          now,
          u.school_id,
          id,
        )
        .first<DesignRow>();
      if (!updated) fail(404, 'CERTIFICATE_DESIGN_NOT_FOUND');
      return c.json({ data: serializeDesign(updated) });
    } catch (err) {
      if (String(err).includes('UNIQUE constraint')) {
        fail(409, 'DUPLICATE_DESIGN_KEY', 'A certificate design with this key already exists for this school.');
      }
      throw err;
    }
  });

  app.delete('/api/admin/certificate-designs/:id', requireAuth, async (c) => {
    const u = requireRole(c, 'admin');
    const id = c.req.param('id')!;

    const deleted = await db(c)
      .prepare(
        `DELETE FROM certificate_designs WHERE school_id = ? AND id = ? RETURNING id, key, is_override`,
      )
      .bind(u.school_id, id)
      .first<{ id: string; key: string; is_override: number }>();
    if (!deleted) fail(404, 'CERTIFICATE_DESIGN_NOT_FOUND');

    return c.json({
      data: {
        id: deleted.id,
        key: deleted.key,
        deleted: true,
        wasOverride: deleted.is_override === 1,
      },
    });
  });
}
