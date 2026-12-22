import { checkTemplate, type Plugins, type Schema, type Template } from '@pdfme/common';
import {
  barcodes,
  checkbox,
  circleMark,
  date,
  dateTime,
  ellipse,
  image,
  line,
  list,
  multiVariableText,
  radioGroup,
  rectangle,
  select,
  signature,
  svg,
  table,
  text,
  time,
} from '@pdfme/schemas';

/**
 * Standard Gurukull certificate placeholders.
 * Values are neutral labels only — never dummy student or school records.
 */
export const DRAFT_FIELDS = [
  'schoolName',
  'certificateTitle',
  'studentName',
  'className',
  'admissionNo',
  'issueDate',
  'bodyText',
  'signatoryName',
  'signatoryTitle',
  'serialNo',
  'qrCode',
] as const;

export const MAX_DRAFT_BYTES = 500_000;
export const MAX_DRAFT_PAGES = 4;
export const MAX_FIELDS_PER_PAGE = 120;
export const MIN_PAGE_MM = 50;
export const MAX_PAGE_MM = 420;
export const DRAFT_STORAGE_KEY = 'gurukull.certificate.designer.draft.v2';

/**
 * Full suite of @pdfme/schemas@6.2.8 plugins enabled in the designer,
 * form/viewer preview, and PDF generator.
 * All plugins operate client-side without external CDN fetches.
 */
export const CERTIFICATE_PLUGINS: Plugins = {
  Text: text,
  MultiVariableText: multiVariableText,
  Table: table,
  List: list,
  Line: line,
  Rectangle: rectangle,
  Ellipse: ellipse,
  Image: image,
  SVG: svg,
  Signature: signature,
  QR: barcodes.qrcode,
  Code128: barcodes.code128,
  EAN13: barcodes.ean13,
  Date: date,
  DateTime: dateTime,
  Time: time,
  Select: select,
  RadioGroup: radioGroup,
  Checkbox: checkbox,
  CircleMark: circleMark,
};

export const ALLOWED_SCHEMA_TYPES = new Set<string>([
  'text',
  'multiVariableText',
  'table',
  'list',
  'line',
  'rectangle',
  'ellipse',
  'image',
  'svg',
  'signature',
  'qrcode',
  'code128',
  'ean13',
  'date',
  'dateTime',
  'time',
  'select',
  'radioGroup',
  'checkbox',
  'circleMark',
]);

const REMOTE_URL_PATTERN = /(^|[\s"'=(])(?:https?:)?\/\//i;
const EXTERNAL_SVG_REF_PATTERN = /\b(?:href|xlink:href|src)\s*=\s*["']\s*(?:https?:)?\/\//i;

function isRemoteUrlString(value: unknown): boolean {
  return typeof value === 'string' && REMOTE_URL_PATTERN.test(value.trim()) && /^(?:https?:)?\/\//i.test(value.trim());
}

function validateSchemaEntry(schema: unknown, seenNames: Set<string>): void {
  if (!schema || typeof schema !== 'object') {
    throw new Error('Each schema field must be an object.');
  }
  const s = schema as Schema & Record<string, unknown>;
  if (typeof s.name !== 'string' || !s.name.trim()) {
    throw new Error('Every field must have a non-empty name.');
  }
  if (seenNames.has(s.name)) {
    throw new Error(`Duplicate field name: "${s.name}".`);
  }
  seenNames.add(s.name);

  if (typeof s.type !== 'string' || !ALLOWED_SCHEMA_TYPES.has(s.type)) {
    throw new Error(`Unsupported field type: "${String(s.type)}".`);
  }
  if (typeof s.width !== 'number' || typeof s.height !== 'number' || s.width <= 0 || s.height <= 0) {
    throw new Error(`Field "${s.name}" must have positive width and height.`);
  }

  // CSP safety: never permit external image/SVG URLs to be fetched at runtime.
  if (s.type === 'image' && isRemoteUrlString(s.content)) {
    throw new Error(`Field "${s.name}" cannot reference an external image URL.`);
  }
  if (s.type === 'svg' && typeof s.content === 'string') {
    if (isRemoteUrlString(s.content) || EXTERNAL_SVG_REF_PATTERN.test(s.content)) {
      throw new Error(`Field "${s.name}" cannot reference external SVG resources.`);
    }
  }
}

export function initialDraft(landscape = false): Template {
  const width = landscape ? 297 : 210;
  const height = landscape ? 210 : 297;
  const textField = (
    name: string,
    y: number,
    h: number,
    size: number,
    content: string,
    color = '#18345c',
  ): Schema =>
    ({
      name,
      type: 'text',
      content,
      position: { x: 24, y },
      width: width - 48,
      height: h,
      alignment: 'center',
      verticalAlignment: 'middle',
      fontSize: size,
      fontColor: color,
      lineHeight: 1.3,
    }) as Schema;

  return {
    basePdf: { width, height, padding: [10, 10, 10, 10] },
    schemas: [
      [
        {
          name: 'outerBorder',
          type: 'rectangle',
          position: { x: 10, y: 10 },
          width: width - 20,
          height: height - 20,
          borderWidth: 1.5,
          borderColor: '#18345c',
          color: '#ffffff',
          radius: 0,
          opacity: 1,
          readOnly: true,
        } as Schema,
        textField('schoolName', 24, 14, 22, 'School Name', '#18345c'),
        textField('certificateTitle', 44, 14, 20, 'Certificate Title', '#18345c'),
        textField('studentName', 74, 16, 24, 'Student Name', '#111827'),
        textField('className', 94, 9, 12, 'Class / Section', '#374151'),
        textField('bodyText', 108, 26, 12, 'Approved certificate wording goes here.', '#1f2937'),
        textField('serialNo', height - 56, 8, 10, 'Serial No', '#4b5563'),
        textField('issueDate', height - 45, 8, 10, 'Issue Date', '#4b5563'),
        textField('signatoryName', height - 34, 8, 11, 'Signatory Name', '#18345c'),
        textField('signatoryTitle', height - 25, 7, 9, 'Signatory Title', '#6b7280'),
      ],
    ],
  } as Template;
}

/**
 * Validates and parses a certificate layout template JSON string.
 * Allows all enabled @pdfme/schemas plugins while enforcing CSP safety:
 * - blank-page basePdf dimensions only (no remote PDF URLs)
 * - no external image/SVG URLs
 * - bounded JSON size, page count, and field count
 * - unique non-empty field names and positive dimensions
 */
export function parseDraft(input: string): Template {
  if (input.length > MAX_DRAFT_BYTES) {
    throw new Error('The draft file is too large.');
  }
  const value: unknown = JSON.parse(input);
  checkTemplate(value);
  const t = value as Template;

  if (!t.basePdf || typeof t.basePdf !== 'object' || !('width' in t.basePdf) || !('height' in t.basePdf)) {
    throw new Error('Only blank-page vector layouts are supported in this designer (no external PDF URLs).');
  }
  if (
    t.basePdf.width > MAX_PAGE_MM ||
    t.basePdf.height > MAX_PAGE_MM ||
    t.basePdf.width < MIN_PAGE_MM ||
    t.basePdf.height < MIN_PAGE_MM
  ) {
    throw new Error(`Page size must be between ${MIN_PAGE_MM} mm and ${MAX_PAGE_MM} mm.`);
  }
  if (!Array.isArray(t.schemas) || t.schemas.length < 1 || t.schemas.length > MAX_DRAFT_PAGES) {
    throw new Error(`Template must contain between 1 and ${MAX_DRAFT_PAGES} pages.`);
  }

  for (const page of t.schemas) {
    if (!Array.isArray(page) || page.length > MAX_FIELDS_PER_PAGE) {
      throw new Error(`Each page may contain at most ${MAX_FIELDS_PER_PAGE} fields.`);
    }
    const seenNames = new Set<string>();
    for (const schema of page) {
      validateSchemaEntry(schema, seenNames);
    }
  }

  return t;
}

function humanizeFieldName(name: string): string {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * Produces neutral placeholder inputs for Form/Viewer preview and proof PDFs.
 * Uses each field's configured `content` when present (e.g., decorative SVGs,
 * QR placeholder strings, label text) so rendered proofs match the template
 * without inventing real student or school data.
 */
export function draftInputs(template: Template): Record<string, string> {
  const entries: [string, string][] = [];
  for (const field of template.schemas.flat()) {
    const f = field as Schema & { content?: unknown };
    if (typeof f.content === 'string' && f.content.length > 0) {
      entries.push([f.name, f.content]);
    } else if (f.type === 'qrcode') {
      entries.push([f.name, 'VERIFY:CERT-SERIAL-NO']);
    } else if (f.type === 'code128' || f.type === 'ean13') {
      entries.push([f.name, f.type === 'ean13' ? '0000000000000' : 'CERT-SERIAL-NO']);
    } else if (f.type === 'rectangle' || f.type === 'line' || f.type === 'ellipse') {
      entries.push([f.name, '']);
    } else if (f.type === 'checkbox') {
      entries.push([f.name, 'false']);
    } else {
      entries.push([f.name, humanizeFieldName(f.name)]);
    }
  }
  return Object.fromEntries(entries);
}

export function isTemplateDirty(a: Template, b: Template): boolean {
  try {
    return JSON.stringify(a) !== JSON.stringify(b);
  } catch {
    return true;
  }
}

export type SavedLocalDraft = {
  templateId: string;
  savedAt: string;
  template: Template;
};

export function saveLocalDraft(templateId: string, template: Template): SavedLocalDraft | null {
  try {
    const payload: SavedLocalDraft = {
      templateId,
      savedAt: new Date().toISOString(),
      template,
    };
    window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    return payload;
  } catch {
    return null;
  }
}

export function loadLocalDraft(): SavedLocalDraft | null {
  try {
    const raw = window.localStorage.getItem(DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedLocalDraft>;
    if (!parsed || typeof parsed.templateId !== 'string' || typeof parsed.savedAt !== 'string' || !parsed.template) {
      return null;
    }
    const template = parseDraft(JSON.stringify(parsed.template));
    return { templateId: parsed.templateId, savedAt: parsed.savedAt, template };
  } catch {
    return null;
  }
}

export function clearLocalDraft(): void {
  try {
    window.localStorage.removeItem(DRAFT_STORAGE_KEY);
  } catch {
    // Ignore locked-down storage errors.
  }
}
