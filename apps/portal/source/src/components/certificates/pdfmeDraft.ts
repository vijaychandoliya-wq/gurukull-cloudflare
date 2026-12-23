import { checkTemplate, cloneDeep, type Plugins, type Schema, type Template } from '@pdfme/common';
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
import { CERTIFICATE_TEMPLATES, getTemplateById } from './pdfmeTemplates';

export const DEFAULT_TEMPLATE_ID = CERTIFICATE_TEMPLATES[0].id;

export const LEGACY_DESIGN_MAP: Readonly<Record<string, string>> = {
  classic: 'classic-border-landscape',
  gold: 'pdfme-certificate-gold',
  academic: 'certificate-of-completion',
  crimson: 'award-merit-landscape',
  minimal: 'pdfme-certificate-white',
  royal: 'royal-portrait-honors',
  modern: 'participation-certificate',
  deco: 'pdfme-certificate-black',
  botanical: 'certificate-of-completion',
  traditional: 'transfer-bonafide-portrait',
};

/**
 * Resolves a pdfme template ID or legacy `?design=` query parameter to a valid
 * template ID in CERTIFICATE_TEMPLATES, falling back to DEFAULT_TEMPLATE_ID.
 */
export function resolveTemplateId(idOrLegacy?: string | null): string {
  if (typeof idOrLegacy !== 'string') return DEFAULT_TEMPLATE_ID;
  const trimmed = idOrLegacy.trim();
  if (!trimmed) return DEFAULT_TEMPLATE_ID;
  if (getTemplateById(trimmed)) return trimmed;
  const normalized = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(LEGACY_DESIGN_MAP, normalized)) {
    return LEGACY_DESIGN_MAP[normalized];
  }
  return DEFAULT_TEMPLATE_ID;
}

export interface CertificateRecordLike {
  id?: string | null;
  certificateNo?: string | null;
  issueDate?: string | null;
  studentName?: string | null;
  admissionNo?: string | null;
  rollNumber?: string | null;
  className?: string | null;
  academicYear?: string | null;
  schoolName?: string | null;
  schoolAddress?: string | null;
  templateName?: string | null;
  type?: string | null;
  headerTitle?: string | null;
  subheader?: string | null;
  bodyContent?: string | null;
  footerLeft?: string | null;
  footerRight?: string | null;
  reason?: string | null;
  issuedBy?: string | null;
  status?: string | null;
  voidReason?: string | null;
}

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

const DIRECT_URL_PATTERN = /^(?:https?:)?\/\//i;
const EXTERNAL_SVG_REF_PATTERN = /\b(?:href|xlink:href|src)\s*=\s*["']?\s*(?:https?:)?\/\//i;
const SVG_DANGEROUS_PATTERN =
  /<\s*script\b|@import\b|javascript\s*:|\bon\w+\s*=|url\s*\(\s*["']?\s*(?:https?:)?\/\//i;

function isRemoteUrlString(value: unknown): boolean {
  return typeof value === 'string' && DIRECT_URL_PATTERN.test(value.trim());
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
    if (
      isRemoteUrlString(s.content) ||
      EXTERNAL_SVG_REF_PATTERN.test(s.content) ||
      SVG_DANGEROUS_PATTERN.test(s.content)
    ) {
      throw new Error(`Field "${s.name}" contains unsafe or external SVG content.`);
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
 * Normalizes an optional school logo data URI for pdfme `image` schemas.
 * Rejects non-image/remote strings so CSP stays strict and empty values stay `''`.
 */
export function normalizeSchoolLogoDataUrl(logoDataUrl?: string | null): string {
  if (typeof logoDataUrl !== 'string') return '';
  const trimmed = logoDataUrl.trim().replace(/^data:image\/jpg;base64,/i, 'data:image/jpeg;base64,');
  return /^data:image\/(?:png|jpeg);base64,/i.test(trimmed) ? trimmed : '';
}

/**
 * Returns a cloned template with every `schoolLogo` image field seeded to the
 * provided data URI (or cleared to `''` when absent / matching a replaced logo).
 */
export function applySchoolLogoToTemplate(template: Template, logoDataUrl?: string | null): Template {
  const normalized = normalizeSchoolLogoDataUrl(logoDataUrl);
  const cloned = cloneDeep(template);
  cloned.schemas = cloned.schemas.map((page) =>
    page.map((field) => {
      if (field.type === 'image' && field.name === 'schoolLogo') {
        return { ...field, content: normalized } as Schema;
      }
      return field;
    }),
  );
  return cloned;
}

/**
 * Removes an auto-injected session logo from `schoolLogo` before validation,
 * dirty-checking, local draft persistence, or JSON export so large base64 logos
 * never exceed draft byte limits or leak between schools. Custom designer-picked
 * logos (different from `injectedLogoDataUrl`) are preserved untouched.
 */
export function stripInjectedSchoolLogo(template: Template, injectedLogoDataUrl?: string | null): Template {
  const normalized = normalizeSchoolLogoDataUrl(injectedLogoDataUrl);
  if (!normalized) return template;
  const cloned = cloneDeep(template);
  cloned.schemas = cloned.schemas.map((page) =>
    page.map((field) => {
      const f = field as Schema & { content?: unknown };
      if (f.type === 'image' && f.name === 'schoolLogo' && f.content === normalized) {
        return { ...f, content: '' } as Schema;
      }
      return field;
    }),
  );
  return cloned;
}

/**
 * Produces neutral placeholder inputs for Form/Viewer preview and proof PDFs.
 * Uses each field's configured `content` when present (e.g., decorative SVGs,
 * QR placeholder strings, label text) so rendered proofs match the template
 * without inventing real student or school data.
 */
export function draftInputs(template: Template, logoDataUrl?: string | null): Record<string, string> {
  const normalizedLogo = normalizeSchoolLogoDataUrl(logoDataUrl);
  const entries: [string, string][] = [];
  for (const field of template.schemas.flat()) {
    const f = field as Schema & { content?: unknown };
    if (f.type === 'image' && f.name === 'schoolLogo' && normalizedLogo) {
      entries.push([f.name, normalizedLogo]);
    } else if (typeof f.content === 'string' && f.content.length > 0) {
      entries.push([f.name, f.content]);
    } else if (f.type === 'qrcode') {
      entries.push([f.name, 'VERIFY:CERT-SERIAL-NO']);
    } else if (f.type === 'code128' || f.type === 'ean13') {
      entries.push([f.name, f.type === 'ean13' ? '0000000000000' : 'CERT-SERIAL-NO']);
    } else if (
      f.type === 'rectangle' ||
      f.type === 'line' ||
      f.type === 'ellipse' ||
      f.type === 'image' ||
      f.type === 'signature' ||
      f.type === 'svg'
    ) {
      entries.push([f.name, '']);
    } else if (f.type === 'checkbox') {
      entries.push([f.name, 'false']);
    } else {
      entries.push([f.name, humanizeFieldName(f.name)]);
    }
  }
  return Object.fromEntries(entries);
}

function fieldContentKey(field: Schema): string | undefined {
  const content = (field as Schema & { content?: unknown }).content;
  return typeof content === 'string' ? content : undefined;
}

/**
 * Reconciles Form input values when the template is updated in Designer mode:
 * - Fields whose `content` changed in Designer take the new template value (including clearing to `''`).
 * - Newly added fields receive their safe `draftInputs()` default.
 * - Untouched fields keep the user's existing Form input value.
 * - Removed fields are dropped.
 */
export function reconcileDraftInputs(
  prevTemplate: Template,
  nextTemplate: Template,
  currentInputs: Record<string, string>,
): Record<string, string> {
  const nextDefaults = draftInputs(nextTemplate);
  const prevContents = new Map<string, string | undefined>();
  for (const field of prevTemplate.schemas.flat()) {
    prevContents.set(field.name, fieldContentKey(field));
  }
  const merged: Record<string, string> = {};
  for (const field of nextTemplate.schemas.flat()) {
    const hasPrev = prevContents.has(field.name);
    const unchangedContent = hasPrev && prevContents.get(field.name) === fieldContentKey(field);
    if (unchangedContent && Object.prototype.hasOwnProperty.call(currentInputs, field.name)) {
      merged[field.name] = currentInputs[field.name];
    } else {
      merged[field.name] = nextDefaults[field.name];
    }
  }
  return merged;
}

function cleanText(value?: string | null): string {
  return typeof value === 'string' ? value.trim() : '';
}

/**
 * Maps an existing D1 `certificate_issues` snapshot record into pdfme inputs
 * for the selected template without fabricating missing fields or altering
 * the immutable snapshot.
 */
export function mapCertificateRecordToPdfmeInputs(
  record: CertificateRecordLike,
  template: Template,
  logoDataUrl?: string | null,
): Record<string, string> {
  const base = draftInputs(template, logoDataUrl);
  const fieldNames = new Set(template.schemas.flat().map((f) => f.name));
  const hasCoSignatory = fieldNames.has('coSignatoryName');

  const schoolName = cleanText(record.schoolName);
  const schoolAddress = cleanText(record.schoolAddress);
  const studentName = cleanText(record.studentName);
  const className = cleanText(record.className);
  const rollNumber = cleanText(record.rollNumber);
  const academicYear = cleanText(record.academicYear);
  const admissionNo = cleanText(record.admissionNo);
  const issueDate = cleanText(record.issueDate);
  const certificateNo = cleanText(record.certificateNo);

  const tokens: Record<string, string> = {
    SCHOOL_NAME: schoolName,
    SCHOOL_ADDRESS: schoolAddress,
    ACADEMIC_YEAR: academicYear,
    STUDENT_NAME: studentName,
    ADMISSION_NO: admissionNo,
    CLASS: className,
    ROLL_NUMBER: rollNumber,
    ISSUE_DATE: issueDate,
    CERTIFICATE_NO: certificateNo,
  };
  const interpolate = (text: string) =>
    text.replace(/\{([A-Z_]+)\}/g, (match, key) => (Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : match));

  const headerTitle = interpolate(cleanText(record.headerTitle));
  const subheader = interpolate(cleanText(record.subheader));
  const bodyContent = interpolate(cleanText(record.bodyContent));
  const footerLeft = interpolate(cleanText(record.footerLeft));
  const footerRight = interpolate(cleanText(record.footerRight));

  const semanticValues: Record<string, string> = {
    schoolName: [schoolName, schoolAddress].filter(Boolean).join('  •  '),
    certificateTitle: [headerTitle, subheader].filter(Boolean).join('\n'),
    studentName,
    className: [className, rollNumber ? `Roll ${rollNumber}` : '', academicYear].filter(Boolean).join('  •  '),
    admissionNo: admissionNo ? `Admission No: ${admissionNo}` : '',
    issueDate: issueDate ? `Date: ${issueDate}` : '',
    bodyText: bodyContent,
    serialNo: certificateNo ? `Serial No: ${certificateNo}` : '',
    qrCode: certificateNo,
    signatoryName: footerLeft,
    signatoryTitle: !hasCoSignatory && footerRight ? footerRight : '',
    coSignatoryName: hasCoSignatory ? footerRight : '',
    coSignatoryTitle: '',
  };

  for (const field of template.schemas.flat()) {
    if (Object.prototype.hasOwnProperty.call(semanticValues, field.name)) {
      base[field.name] = semanticValues[field.name];
    }
  }
  return base;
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
