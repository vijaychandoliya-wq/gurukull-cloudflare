import type { Schema, Template } from '@pdfme/common';

export type CertificateTemplateCategory = 'Official pdfme' | 'Academic' | 'Award' | 'Formal' | 'Custom';

export interface CertificateTemplateEntry {
  id: string;
  name: string;
  description: string;
  category: CertificateTemplateCategory;
  orientation: 'landscape' | 'portrait';
  accentColor: string;
  secondaryColor: string;
  backgroundColor: string;
  source: string;
  tags: readonly string[];
  template: Template;
  savedDesignId?: string;
  isOverride?: boolean;
  isCustom?: boolean;
  updatedAt?: number;
}

export interface SavedCertificateDesignDto {
  id: string;
  key: string;
  name: string;
  description?: string | null;
  category: CertificateTemplateCategory;
  orientation: 'landscape' | 'portrait';
  accentColor?: string;
  backgroundColor?: string;
  template: Template;
  isOverride: boolean;
  updatedAt: number;
}

const zeroBox = { top: 0, right: 0, bottom: 0, left: 0 };

function rect(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  opts: {
    color?: string;
    borderColor?: string;
    borderWidth?: number;
    radius?: number;
    opacity?: number;
  } = {},
): Schema {
  return {
    name,
    type: 'rectangle',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: opts.opacity ?? 1,
    borderWidth: opts.borderWidth ?? 0,
    borderColor: opts.borderColor ?? '#000000',
    color: opts.color ?? '',
    radius: opts.radius ?? 0,
    readOnly: true,
  } as Schema;
}

function hLine(
  name: string,
  x: number,
  y: number,
  width: number,
  color: string,
  thickness = 0.5,
  opacity = 1,
): Schema {
  return {
    name,
    type: 'line',
    position: { x, y },
    width,
    height: thickness,
    rotate: 0,
    opacity,
    color,
    readOnly: true,
  } as Schema;
}

function txt(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  content: string,
  opts: {
    fontSize?: number;
    fontColor?: string;
    alignment?: 'left' | 'center' | 'right';
    verticalAlignment?: 'top' | 'middle' | 'bottom';
    lineHeight?: number;
    characterSpacing?: number;
    backgroundColor?: string;
    opacity?: number;
  } = {},
): Schema {
  return {
    name,
    type: 'text',
    content,
    position: { x, y },
    width,
    height,
    rotate: 0,
    alignment: opts.alignment ?? 'center',
    verticalAlignment: opts.verticalAlignment ?? 'middle',
    fontSize: opts.fontSize ?? 12,
    textFormat: 'plain',
    overflow: 'visible',
    fontVariantFallback: 'synthetic',
    lineHeight: opts.lineHeight ?? 1.25,
    characterSpacing: opts.characterSpacing ?? 0,
    fontColor: opts.fontColor ?? '#111827',
    backgroundColor: opts.backgroundColor ?? '',
    borderColor: '#000000',
    borderWidth: zeroBox,
    padding: zeroBox,
    opacity: opts.opacity ?? 1,
    strikethrough: false,
    underline: false,
  } as Schema;
}

function qr(
  name: string,
  x: number,
  y: number,
  size: number,
  barColor = '#111827',
  backgroundColor = '#ffffff',
  content = 'VERIFY:CERT-SERIAL-NO',
): Schema {
  return {
    name,
    type: 'qrcode',
    content,
    position: { x, y },
    width: size,
    height: size,
    rotate: 0,
    opacity: 1,
    barColor,
    backgroundColor,
    readOnly: true,
  } as Schema;
}

function svgEmblem(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
  svgMarkup: string,
): Schema {
  return {
    name,
    type: 'svg',
    content: svgMarkup,
    position: { x, y },
    width,
    height,
    rotate: 0,
    readOnly: true,
  } as Schema;
}

function logoImg(
  name: string,
  x: number,
  y: number,
  width: number,
  height: number,
): Schema {
  return {
    name,
    type: 'image',
    content: '',
    position: { x, y },
    width,
    height,
    rotate: 0,
    opacity: 1,
  } as Schema;
}

function cornerOrnamentSvg(color: string, flipX = false, flipY = false): string {
  const sx = flipX ? -1 : 1;
  const sy = flipY ? -1 : 1;
  const tx = flipX ? 60 : 0;
  const ty = flipY ? 60 : 0;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 60"><g transform="translate(${tx},${ty}) scale(${sx},${sy})" fill="none" stroke="${color}" stroke-width="3"><path d="M4 56 L4 4 L56 4"/><path d="M12 40 L12 12 L40 12" stroke-width="1.5"/><circle cx="12" cy="12" r="3" fill="${color}"/></g></svg>`;
}

const A4_LANDSCAPE = { width: 297, height: 210, padding: [10, 10, 10, 10] as [number, number, number, number] };
const A4_PORTRAIT = { width: 210, height: 297, padding: [10, 10, 10, 10] as [number, number, number, number] };

/**
 * Complete catalog of self-contained, CSP-safe certificate templates:
 * - All 4 official pdfme/pdfme MIT playground certificate designs (adapted to pure vector shapes)
 * - 6 Gurukull school-ready variants (landscape & portrait A4)
 * Zero external image/font URLs, zero dummy student or school records.
 */
export const CERTIFICATE_TEMPLATES: readonly CertificateTemplateEntry[] = [
  // ── 1. Official pdfme: Certificate Black ──────────────────────────────────
  {
    id: 'pdfme-certificate-black',
    name: 'Certificate Black',
    description: 'High-contrast formal dark theme adapted from the official pdfme playground.',
    category: 'Official pdfme',
    orientation: 'landscape',
    accentColor: '#d0bf78',
    secondaryColor: '#c9bf7f',
    backgroundColor: '#111827',
    source: 'pdfme/pdfme (MIT) vector adaptation',
    tags: ['Certificate', 'Award', 'Dark', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#111827' }),
          rect('outerFrame', 10, 10, 277, 190, { borderColor: '#d0bf78', borderWidth: 1.4 }),
          rect('innerFrame', 14.5, 14.5, 268, 181, { borderColor: '#c4bb77', borderWidth: 0.4, opacity: 0.8 }),
          svgEmblem('cornerTL', 16, 16, 18, 18, cornerOrnamentSvg('#d0bf78', false, false)),
          svgEmblem('cornerTR', 263, 16, 18, 18, cornerOrnamentSvg('#d0bf78', true, false)),
          svgEmblem('cornerBL', 16, 176, 18, 18, cornerOrnamentSvg('#d0bf78', false, true)),
          svgEmblem('cornerBR', 263, 176, 18, 18, cornerOrnamentSvg('#d0bf78', true, true)),
          logoImg('schoolLogo', 139.5, 18, 18, 18),
          txt('schoolName', 40, 38, 217, 9, 'SCHOOL NAME', { fontSize: 13, fontColor: '#f3f4f6', characterSpacing: 2.5 }),
          txt('certificateTitle', 35, 49, 227, 16, 'CERTIFICATE OF EXCELLENCE', { fontSize: 25, fontColor: '#d0bf78', characterSpacing: 3.5 }),
          hLine('titleRule', 96, 67, 105, '#d0bf78', 0.6),
          txt('studentName', 28, 74, 241, 24, 'Student Name', { fontSize: 40, fontColor: '#c4bb77' }),
          txt('className', 60, 100, 177, 8, 'Class / Section', { fontSize: 11, fontColor: '#e5e7eb', characterSpacing: 0.8 }),
          txt('bodyText', 32, 112, 233, 24, 'In recognition of dedicated effort and achievement as certified by the school.', { fontSize: 13, fontColor: '#f9fafb', lineHeight: 1.5 }),
          hLine('sigLineLeft', 36, 152, 76, '#c9bf7f', 0.5),
          txt('signatoryName', 32, 155, 84, 9, 'Signatory Name', { fontSize: 14, fontColor: '#c9bf7f' }),
          txt('signatoryTitle', 32, 165, 84, 7, 'Signatory Title', { fontSize: 10, fontColor: '#e5e7eb' }),
          hLine('sigLineRight', 185, 152, 76, '#c9bf7f', 0.5),
          txt('coSignatoryName', 181, 155, 84, 9, 'Principal / Authority', { fontSize: 14, fontColor: '#c9bf7f' }),
          txt('coSignatoryTitle', 181, 165, 84, 7, 'Authorized Signatory', { fontSize: 10, fontColor: '#e5e7eb' }),
          txt('serialNo', 38, 181, 66, 7, 'Serial No', { fontSize: 8.5, fontColor: '#d1d5db', alignment: 'left' }),
          txt('issueDate', 193, 181, 66, 7, 'Issue Date', { fontSize: 8.5, fontColor: '#d1d5db', alignment: 'right' }),
          txt('admissionNo', 108, 181, 81, 7, 'Admission No', { fontSize: 8.5, fontColor: '#d1d5db' }),
          qr('qrCode', 137.5, 145, 22, '#111827', '#f9fafb'),
        ],
      ],
    },
  },

  // ── 2. Official pdfme: Certificate Blue ───────────────────────────────────
  {
    id: 'pdfme-certificate-blue',
    name: 'Certificate Blue',
    description: 'Polished royal blue layout with stacked right-column signatories (official pdfme style).',
    category: 'Official pdfme',
    orientation: 'landscape',
    accentColor: '#004aad',
    secondaryColor: '#1b4a9b',
    backgroundColor: '#ffffff',
    source: 'pdfme/pdfme (MIT) vector adaptation',
    tags: ['Certificate', 'Award', 'Blue', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#ffffff' }),
          rect('leftBar', 0, 0, 10, 210, { color: '#004aad' }),
          rect('accentStripe', 10, 0, 2.5, 210, { color: '#93c5fd' }),
          rect('outerBorder', 18, 12, 267, 186, { borderColor: '#cbd5e1', borderWidth: 0.6 }),
          rect('topCornerBand', 215, 0, 82, 10, { color: '#1b4a9b' }),
          logoImg('schoolLogo', 218, 24, 46, 46),
          txt('schoolName', 24, 24, 175, 10, 'SCHOOL NAME', { fontSize: 13, fontColor: '#1e3a8a', alignment: 'left', characterSpacing: 1.8 }),
          txt('certificateTitle', 24, 42, 175, 16, 'CERTIFICATE OF COMPLETION', { fontSize: 23, fontColor: '#004aad', alignment: 'left', characterSpacing: 2.2 }),
          hLine('titleDivider', 24, 62, 120, '#004aad', 0.9),
          txt('studentName', 24, 78, 176, 24, 'Student Name', { fontSize: 38, fontColor: '#1b4a9b', alignment: 'left' }),
          txt('className', 24, 106, 170, 8, 'Class / Section', { fontSize: 11, fontColor: '#334155', alignment: 'left' }),
          txt('bodyText', 24, 118, 172, 28, 'For successfully fulfilling the requirements specified by the school record.', { fontSize: 13, fontColor: '#111827', alignment: 'left', lineHeight: 1.5 }),
          txt('admissionNo', 24, 164, 80, 7, 'Admission No', { fontSize: 9.5, fontColor: '#475569', alignment: 'left' }),
          txt('serialNo', 24, 173, 85, 7, 'Serial No', { fontSize: 9.5, fontColor: '#475569', alignment: 'left' }),
          txt('issueDate', 24, 182, 85, 7, 'Issue Date', { fontSize: 9.5, fontColor: '#475569', alignment: 'left' }),
          rect('colDivider', 206, 78, 0.5, 102, { color: '#cbd5e1' }),
          txt('signatoryName', 212, 92, 66, 9, 'Signatory Name', { fontSize: 13, fontColor: '#474b4e' }),
          hLine('sigLine1', 216, 103, 58, '#004aad', 0.5),
          txt('signatoryTitle', 212, 105, 66, 8, 'Signatory Title', { fontSize: 9.5, fontColor: '#212121' }),
          txt('coSignatoryName', 212, 130, 66, 9, 'Principal / Authority', { fontSize: 13, fontColor: '#474b4e' }),
          hLine('sigLine2', 216, 141, 58, '#004aad', 0.5),
          txt('coSignatoryTitle', 212, 143, 66, 8, 'Authorized Signatory', { fontSize: 9.5, fontColor: '#212121' }),
          qr('qrCode', 234, 160, 22, '#004aad', '#ffffff'),
        ],
      ],
    },
  },

  // ── 3. Official pdfme: Certificate Gold ───────────────────────────────────
  {
    id: 'pdfme-certificate-gold',
    name: 'Certificate Gold',
    description: 'Warm gold presentation layout with left ornamental ribbon column (official pdfme style).',
    category: 'Official pdfme',
    orientation: 'landscape',
    accentColor: '#af8c4d',
    secondaryColor: '#7c5f2c',
    backgroundColor: '#fffdf7',
    source: 'pdfme/pdfme (MIT) vector adaptation',
    tags: ['Certificate', 'Award', 'Gold', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#fffdf7' }),
          rect('leftGoldPanel', 0, 0, 88, 210, { color: '#1f2937' }),
          rect('goldBand', 88, 0, 5, 210, { color: '#af8c4d' }),
          rect('goldThinLine', 96, 12, 189, 186, { borderColor: '#af8c4d', borderWidth: 0.7 }),
          txt('leftBrandLabel', 10, 96, 68, 18, 'OFFICIAL\nCERTIFICATE', { fontSize: 13, fontColor: '#e7d4a5', characterSpacing: 2, lineHeight: 1.4 }),
          qr('qrCode', 31, 146, 26, '#1f2937', '#fffdf7'),
          txt('serialNo', 10, 178, 68, 8, 'Serial No', { fontSize: 8.5, fontColor: '#d1d5db' }),
          logoImg('schoolLogo', 110, 20, 18, 18),
          txt('schoolName', 132, 24, 142, 10, 'SCHOOL NAME', { fontSize: 12.5, fontColor: '#374151', alignment: 'left', characterSpacing: 2 }),
          txt('certificateTitle', 110, 46, 164, 20, 'Certificate of Honor', { fontSize: 29, fontColor: '#af8c4d', alignment: 'left' }),
          hLine('titleRule', 110, 69, 96, '#af8c4d', 0.8),
          txt('studentName', 110, 84, 164, 22, 'Student Name', { fontSize: 34, fontColor: '#af8c4d', alignment: 'left' }),
          txt('className', 110, 109, 164, 8, 'Class / Section', { fontSize: 10.5, fontColor: '#4b5563', alignment: 'left' }),
          txt('bodyText', 110, 122, 164, 24, 'Presented in accordance with approved school wording and official records.', { fontSize: 13, fontColor: '#1f2937', alignment: 'left', lineHeight: 1.45 }),
          hLine('sigLine1', 110, 164, 62, '#af8c4d', 0.6),
          txt('signatoryName', 110, 166, 62, 9, 'Signatory Name', { fontSize: 13, fontColor: '#af8c4d' }),
          txt('signatoryTitle', 110, 176, 62, 7, 'Signatory Title', { fontSize: 9.5, fontColor: '#374151' }),
          hLine('sigLine2', 202, 164, 62, '#af8c4d', 0.6),
          txt('issueDate', 202, 166, 62, 9, 'Issue Date', { fontSize: 12, fontColor: '#1f2937' }),
          txt('admissionNo', 202, 176, 62, 7, 'Admission No', { fontSize: 9.5, fontColor: '#374151' }),
        ],
      ],
    },
  },

  // ── 4. Official pdfme: Certificate White ──────────────────────────────────
  {
    id: 'pdfme-certificate-white',
    name: 'Certificate White',
    description: 'Minimal editorial certificate with charcoal hairline framing (official pdfme style).',
    category: 'Official pdfme',
    orientation: 'landscape',
    accentColor: '#474747',
    secondaryColor: '#545454',
    backgroundColor: '#ffffff',
    source: 'pdfme/pdfme (MIT) vector adaptation',
    tags: ['Certificate', 'Minimal', 'Light', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#ffffff' }),
          rect('outerBorder', 12, 12, 273, 186, { borderColor: '#474747', borderWidth: 0.9 }),
          rect('innerBorder', 16, 16, 265, 178, { borderColor: '#9ca3af', borderWidth: 0.35 }),
          logoImg('schoolLogo', 139.5, 20, 18, 18),
          txt('schoolName', 42, 40, 213, 9, 'SCHOOL NAME', { fontSize: 12, fontColor: '#545454', characterSpacing: 3 }),
          txt('certificateTitle', 38, 51, 221, 16, 'CERTIFICATE', { fontSize: 28, fontColor: '#474747', characterSpacing: 4 }),
          hLine('topLine', 112, 69, 73, '#474747', 0.5),
          txt('studentName', 44, 78, 209, 22, 'Student Name', { fontSize: 36, fontColor: '#474747' }),
          txt('className', 56, 102, 185, 8, 'Class / Section', { fontSize: 10.5, fontColor: '#6b7280' }),
          txt('bodyText', 46, 114, 205, 24, 'Approved school wording verifying the details recorded in this certificate.', { fontSize: 13, fontColor: '#474747', lineHeight: 1.4 }),
          hLine('sigLine1', 48, 154, 62, '#545454', 0.5),
          txt('signatoryName', 46, 156, 66, 9, 'Signatory Name', { fontSize: 13, fontColor: '#545454' }),
          txt('signatoryTitle', 46, 166, 66, 8, 'Signatory Title', { fontSize: 10, fontColor: '#474747' }),
          hLine('sigLine2', 187, 154, 62, '#545454', 0.5),
          txt('issueDate', 185, 156, 66, 9, 'Issue Date', { fontSize: 12, fontColor: '#545454' }),
          txt('serialNo', 185, 166, 66, 8, 'Serial No', { fontSize: 9.5, fontColor: '#474747' }),
          txt('admissionNo', 105, 179, 87, 7, 'Admission No', { fontSize: 8.5, fontColor: '#6b7280' }),
          qr('qrCode', 138.5, 146, 20, '#374151', '#ffffff'),
        ],
      ],
    },
  },

  // ── 5. Classic Border Certificate (Landscape) ─────────────────────────────
  {
    id: 'classic-border-landscape',
    name: 'Classic Border Certificate',
    description: 'Traditional navy and gold double-frame certificate with corner ornaments and seal.',
    category: 'Formal',
    orientation: 'landscape',
    accentColor: '#18345c',
    secondaryColor: '#b08d3c',
    backgroundColor: '#fefdf9',
    source: 'Gurukull vector design',
    tags: ['Formal', 'Border', 'Navy', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#fefdf9' }),
          rect('outerBorder', 8, 8, 281, 194, { borderColor: '#18345c', borderWidth: 2.2 }),
          rect('middleBorder', 12, 12, 273, 186, { borderColor: '#b08d3c', borderWidth: 0.9 }),
          rect('innerBorder', 14.5, 14.5, 268, 181, { borderColor: '#18345c', borderWidth: 0.4 }),
          svgEmblem('cornerTL', 16, 16, 16, 16, cornerOrnamentSvg('#b08d3c', false, false)),
          svgEmblem('cornerTR', 265, 16, 16, 16, cornerOrnamentSvg('#b08d3c', true, false)),
          svgEmblem('cornerBL', 16, 178, 16, 16, cornerOrnamentSvg('#b08d3c', false, true)),
          svgEmblem('cornerBR', 265, 178, 16, 16, cornerOrnamentSvg('#b08d3c', true, true)),
          logoImg('schoolLogo', 140.5, 16, 16, 16),
          txt('serialNo', 36, 18, 68, 6, 'Serial No', { fontSize: 8.5, fontColor: '#4b5563', alignment: 'left' }),
          txt('admissionNo', 193, 18, 68, 6, 'Admission No', { fontSize: 8.5, fontColor: '#4b5563', alignment: 'right' }),
          txt('schoolName', 36, 34, 225, 10, 'SCHOOL NAME', { fontSize: 17, fontColor: '#18345c', characterSpacing: 1.5 }),
          hLine('headerRule', 72, 46, 153, '#b08d3c', 0.7),
          txt('certificateTitle', 36, 49, 225, 14, 'CERTIFICATE OF ACHIEVEMENT', { fontSize: 21, fontColor: '#18345c', characterSpacing: 2 }),
          txt('studentName', 36, 70, 225, 20, 'Student Name', { fontSize: 32, fontColor: '#18345c' }),
          hLine('nameRule', 78, 92, 141, '#18345c', 0.5),
          txt('className', 56, 95, 185, 8, 'Class / Section', { fontSize: 11, fontColor: '#374151' }),
          txt('bodyText', 38, 108, 221, 26, 'This certificate is issued in accordance with official school records and approved wording.', { fontSize: 12.5, fontColor: '#1f2937', lineHeight: 1.5 }),
          hLine('sigLineLeft', 36, 158, 68, '#18345c', 0.6),
          txt('signatoryName', 36, 160, 70, 8, 'Signatory Name', { fontSize: 11.5, fontColor: '#18345c' }),
          txt('signatoryTitle', 36, 169, 70, 7, 'Signatory Title', { fontSize: 9, fontColor: '#4b5563' }),
          txt('issueDate', 199, 146, 60, 8, 'Issue Date', { fontSize: 10.5, fontColor: '#1f2937', alignment: 'right' }),
          qr('qrCode', 239, 156, 20, '#18345c', '#ffffff'),
        ],
      ],
    },
  },

  // ── 6. Certificate of Completion (Landscape) ──────────────────────────────
  {
    id: 'certificate-of-completion',
    name: 'Certificate of Completion',
    description: 'Academic green framed layout ideal for course, term, or program completion.',
    category: 'Academic',
    orientation: 'landscape',
    accentColor: '#21583f',
    secondaryColor: '#a3b18a',
    backgroundColor: '#f9fbf9',
    source: 'Gurukull vector design',
    tags: ['Academic', 'Completion', 'Green', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#f9fbf9' }),
          rect('topBand', 0, 0, 297, 14, { color: '#21583f' }),
          rect('bottomBand', 0, 196, 297, 14, { color: '#21583f' }),
          rect('outerBorder', 12, 20, 273, 170, { borderColor: '#21583f', borderWidth: 0.9 }),
          logoImg('schoolLogo', 137.5, 25, 22, 22),
          txt('schoolName', 36, 54, 225, 10, 'SCHOOL NAME', { fontSize: 14, fontColor: '#21583f', characterSpacing: 2 }),
          txt('certificateTitle', 36, 66, 225, 14, 'CERTIFICATE OF COMPLETION', { fontSize: 22, fontColor: '#14532d', characterSpacing: 2 }),
          txt('studentName', 36, 88, 225, 18, 'Student Name', { fontSize: 30, fontColor: '#111827' }),
          txt('className', 56, 108, 185, 8, 'Class / Section', { fontSize: 10.5, fontColor: '#374151' }),
          txt('bodyText', 38, 120, 221, 24, 'Has completed the prescribed course requirements as recorded by the institution.', { fontSize: 12.5, fontColor: '#1f2937', lineHeight: 1.45 }),
          hLine('sigLine', 30, 162, 68, '#21583f', 0.6),
          txt('signatoryName', 28, 164, 72, 8, 'Signatory Name', { fontSize: 11.5, fontColor: '#21583f' }),
          txt('signatoryTitle', 28, 173, 72, 7, 'Signatory Title', { fontSize: 9, fontColor: '#4b5563' }),
          txt('serialNo', 110, 166, 77, 7, 'Serial No', { fontSize: 9, fontColor: '#374151' }),
          txt('issueDate', 110, 174, 77, 7, 'Issue Date', { fontSize: 9, fontColor: '#374151' }),
          txt('admissionNo', 210, 152, 60, 7, 'Admission No', { fontSize: 8.5, fontColor: '#374151', alignment: 'right' }),
          qr('qrCode', 248, 160, 22, '#21583f', '#ffffff'),
        ],
      ],
    },
  },

  // ── 7. Award / Merit Certificate (Landscape) ──────────────────────────────
  {
    id: 'award-merit-landscape',
    name: 'Award / Merit Certificate',
    description: 'Crimson and gold merit design with ribbon medallion and dual signatory block.',
    category: 'Award',
    orientation: 'landscape',
    accentColor: '#8b2435',
    secondaryColor: '#c59b27',
    backgroundColor: '#fffdfb',
    source: 'Gurukull vector design',
    tags: ['Award', 'Merit', 'Crimson', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#fffdfb' }),
          rect('outerBorder', 10, 10, 277, 190, { borderColor: '#8b2435', borderWidth: 1.8 }),
          rect('innerBorder', 14, 14, 269, 182, { borderColor: '#c59b27', borderWidth: 0.7 }),
          rect('headerAccent', 14, 14, 269, 6, { color: '#8b2435' }),
          logoImg('schoolLogo', 140.5, 22, 16, 16),
          txt('serialNo', 24, 22, 68, 6, 'Serial No', { fontSize: 8.5, fontColor: '#6b7280', alignment: 'left' }),
          txt('admissionNo', 205, 22, 68, 6, 'Admission No', { fontSize: 8.5, fontColor: '#6b7280', alignment: 'right' }),
          txt('schoolName', 32, 40, 233, 9, 'SCHOOL NAME', { fontSize: 15, fontColor: '#8b2435', characterSpacing: 2 }),
          txt('certificateTitle', 32, 50, 233, 14, 'AWARD OF MERIT', { fontSize: 23, fontColor: '#8b2435', characterSpacing: 3 }),
          hLine('titleLine', 92, 66, 113, '#c59b27', 0.9),
          txt('studentName', 32, 74, 233, 20, 'Student Name', { fontSize: 34, fontColor: '#1f2937' }),
          txt('className', 56, 97, 185, 8, 'Class / Section', { fontSize: 11, fontColor: '#4b5563' }),
          txt('bodyText', 38, 109, 221, 22, 'Awarded for notable performance and contribution as confirmed by school authorities.', { fontSize: 12.5, fontColor: '#1f2937', lineHeight: 1.45 }),
          hLine('sigLeft', 32, 160, 68, '#8b2435', 0.6),
          txt('signatoryName', 30, 162, 72, 8, 'Signatory Name', { fontSize: 11.5, fontColor: '#8b2435' }),
          txt('signatoryTitle', 30, 171, 72, 7, 'Signatory Title', { fontSize: 9, fontColor: '#4b5563' }),
          hLine('sigRight', 197, 160, 68, '#8b2435', 0.6),
          txt('issueDate', 195, 162, 72, 8, 'Issue Date', { fontSize: 11, fontColor: '#1f2937' }),
          qr('qrCode', 249, 171, 18, '#8b2435', '#ffffff'),
        ],
      ],
    },
  },

  // ── 8. Participation Certificate (Landscape) ──────────────────────────────
  {
    id: 'participation-certificate',
    name: 'Participation Certificate',
    description: 'Modern teal geometric sidebar layout for events, clubs, and workshops.',
    category: 'Award',
    orientation: 'landscape',
    accentColor: '#17686b',
    secondaryColor: '#0f766e',
    backgroundColor: '#ffffff',
    source: 'Gurukull vector design',
    tags: ['Participation', 'Modern', 'Teal', 'Landscape'],
    template: {
      basePdf: A4_LANDSCAPE,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 297, 210, { color: '#ffffff' }),
          rect('sideStripe', 0, 0, 18, 210, { color: '#17686b' }),
          rect('sideAccent', 18, 0, 3, 210, { color: '#5eead4' }),
          rect('softPanel', 28, 16, 255, 178, { color: '#f8fafc', borderColor: '#cbd5e1', borderWidth: 0.6, radius: 3 }),
          logoImg('schoolLogo', 40, 23, 17, 17),
          txt('schoolName', 61, 26.5, 167, 10, 'SCHOOL NAME', { fontSize: 13.5, fontColor: '#17686b', alignment: 'left', characterSpacing: 1.5 }),
          txt('certificateTitle', 40, 44, 194, 16, 'CERTIFICATE OF PARTICIPATION', { fontSize: 22, fontColor: '#0f172a', alignment: 'left', characterSpacing: 1.2 }),
          hLine('accentRule', 40, 64, 90, '#17686b', 1.1),
          txt('studentName', 40, 78, 224, 20, 'Student Name', { fontSize: 32, fontColor: '#17686b', alignment: 'left' }),
          txt('className', 40, 102, 180, 8, 'Class / Section', { fontSize: 11, fontColor: '#334155', alignment: 'left' }),
          txt('bodyText', 40, 114, 224, 26, 'For active participation in the school activity documented on this certificate.', { fontSize: 13, fontColor: '#1e293b', alignment: 'left', lineHeight: 1.5 }),
          hLine('sigRule', 40, 160, 70, '#17686b', 0.6),
          txt('signatoryName', 40, 162, 70, 8, 'Signatory Name', { fontSize: 11.5, fontColor: '#0f172a', alignment: 'left' }),
          txt('signatoryTitle', 40, 171, 70, 7, 'Signatory Title', { fontSize: 9.5, fontColor: '#475569', alignment: 'left' }),
          txt('serialNo', 132, 163, 68, 7, 'Serial No', { fontSize: 9, fontColor: '#475569', alignment: 'left' }),
          txt('issueDate', 132, 171, 68, 7, 'Issue Date', { fontSize: 9, fontColor: '#475569', alignment: 'left' }),
          txt('admissionNo', 132, 155, 68, 7, 'Admission No', { fontSize: 9, fontColor: '#475569', alignment: 'left' }),
          qr('qrCode', 246, 156, 24, '#17686b', '#ffffff'),
        ],
      ],
    },
  },

  // ── 9. Transfer / Bonafide Certificate (Portrait A4) ──────────────────────
  {
    id: 'transfer-bonafide-portrait',
    name: 'Transfer / Bonafide Certificate',
    description: 'Formal portrait A4 letterhead layout with structured student record metadata.',
    category: 'Academic',
    orientation: 'portrait',
    accentColor: '#18345c',
    secondaryColor: '#64748b',
    backgroundColor: '#ffffff',
    source: 'Gurukull vector design',
    tags: ['Bonafide', 'Transfer', 'Portrait', 'Official'],
    template: {
      basePdf: A4_PORTRAIT,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 210, 297, { color: '#ffffff' }),
          rect('outerBorder', 10, 10, 190, 277, { borderColor: '#18345c', borderWidth: 1.4 }),
          rect('headerBand', 10, 10, 190, 8, { color: '#18345c' }),
          logoImg('schoolLogo', 94, 24, 22, 22),
          txt('schoolName', 22, 56, 166, 12, 'SCHOOL NAME', { fontSize: 18, fontColor: '#18345c', characterSpacing: 1.2 }),
          hLine('headerRule', 22, 71, 166, '#18345c', 0.7),
          txt('certificateTitle', 22, 78, 166, 14, 'BONAFIDE / TRANSFER CERTIFICATE', { fontSize: 17, fontColor: '#18345c', characterSpacing: 1.5 }),
          rect('metaBox', 22, 98, 166, 28, { color: '#f8fafc', borderColor: '#cbd5e1', borderWidth: 0.5, radius: 1.5 }),
          txt('serialNo', 26, 103, 76, 8, 'Serial No', { fontSize: 10, fontColor: '#334155', alignment: 'left' }),
          txt('issueDate', 108, 103, 76, 8, 'Issue Date', { fontSize: 10, fontColor: '#334155', alignment: 'right' }),
          txt('admissionNo', 26, 114, 76, 8, 'Admission No', { fontSize: 10, fontColor: '#334155', alignment: 'left' }),
          txt('className', 108, 114, 76, 8, 'Class / Section', { fontSize: 10, fontColor: '#334155', alignment: 'right' }),
          txt('studentName', 24, 142, 162, 14, 'Student Name', { fontSize: 22, fontColor: '#0f172a' }),
          hLine('nameRule', 46, 158, 118, '#94a3b8', 0.5),
          txt('bodyText', 24, 166, 162, 52, 'This is to certify that the particulars recorded above correspond to the official school register.', { fontSize: 12, fontColor: '#1f2937', alignment: 'left', lineHeight: 1.7 }),
          hLine('sigLine', 24, 248, 66, '#18345c', 0.6),
          txt('signatoryName', 24, 251, 66, 8, 'Signatory Name', { fontSize: 11, fontColor: '#18345c', alignment: 'left' }),
          txt('signatoryTitle', 24, 260, 66, 7, 'Signatory Title', { fontSize: 9, fontColor: '#475569', alignment: 'left' }),
          qr('qrCode', 160, 242, 26, '#18345c', '#ffffff'),
        ],
      ],
    },
  },

  // ── 10. Royal Honors Certificate (Portrait A4) ────────────────────────────
  {
    id: 'royal-portrait-honors',
    name: 'Royal Honors Certificate',
    description: 'Elegant portrait A4 violet and gold ceremonial certificate with crest emblem.',
    category: 'Formal',
    orientation: 'portrait',
    accentColor: '#56367d',
    secondaryColor: '#c4a44a',
    backgroundColor: '#fdfcff',
    source: 'Gurukull vector design',
    tags: ['Formal', 'Portrait', 'Violet', 'Honors'],
    template: {
      basePdf: A4_PORTRAIT,
      schemas: [
        [
          rect('bgCanvas', 0, 0, 210, 297, { color: '#fdfcff' }),
          rect('outerBorder', 10, 10, 190, 277, { borderColor: '#56367d', borderWidth: 2 }),
          rect('innerBorder', 15, 15, 180, 267, { borderColor: '#c4a44a', borderWidth: 0.7 }),
          svgEmblem('cornerTL', 16, 16, 16, 16, cornerOrnamentSvg('#56367d', false, false)),
          svgEmblem('cornerTR', 178, 16, 16, 16, cornerOrnamentSvg('#56367d', true, false)),
          svgEmblem('cornerBL', 16, 265, 16, 16, cornerOrnamentSvg('#56367d', false, true)),
          svgEmblem('cornerBR', 178, 265, 16, 16, cornerOrnamentSvg('#56367d', true, true)),
          logoImg('schoolLogo', 92, 32, 26, 26),
          txt('schoolName', 26, 68, 158, 12, 'SCHOOL NAME', { fontSize: 17, fontColor: '#56367d', characterSpacing: 2 }),
          txt('certificateTitle', 24, 88, 162, 16, 'CERTIFICATE OF HONORS', { fontSize: 21, fontColor: '#56367d', characterSpacing: 2.2 }),
          hLine('ruleTop', 62, 108, 86, '#c4a44a', 0.8),
          txt('studentName', 26, 124, 158, 18, 'Student Name', { fontSize: 30, fontColor: '#1f2937' }),
          txt('className', 36, 146, 138, 8, 'Class / Section', { fontSize: 10.5, fontColor: '#4b5563' }),
          txt('bodyText', 28, 160, 154, 42, 'Recognized by the school with approved certificate wording and official records.', { fontSize: 12.5, fontColor: '#1f2937', lineHeight: 1.6 }),
          hLine('sigLine', 30, 244, 62, '#56367d', 0.6),
          txt('signatoryName', 28, 246, 66, 8, 'Signatory Name', { fontSize: 11, fontColor: '#56367d' }),
          txt('signatoryTitle', 28, 255, 66, 7, 'Signatory Title', { fontSize: 9, fontColor: '#4b5563' }),
          txt('admissionNo', 112, 238, 46, 7, 'Admission No', { fontSize: 8.5, fontColor: '#4b5563', alignment: 'right' }),
          txt('serialNo', 112, 246, 46, 7, 'Serial No', { fontSize: 8.5, fontColor: '#4b5563', alignment: 'right' }),
          txt('issueDate', 112, 254, 46, 7, 'Issue Date', { fontSize: 9, fontColor: '#1f2937', alignment: 'right' }),
          qr('qrCode', 162, 242, 20, '#56367d', '#ffffff'),
        ],
      ],
    },
  },
];

export function getTemplateById(id: string): CertificateTemplateEntry | undefined {
  return CERTIFICATE_TEMPLATES.find((entry) => entry.id === id);
}

/**
 * Builds a clean, uncluttered blank A4 starter template for "+ New Design".
 */
export function buildBlankStarterTemplate(options: {
  orientation: 'landscape' | 'portrait';
  includeLogo?: boolean;
  accentColor?: string;
}): Template {
  const isLandscape = options.orientation === 'landscape';
  const basePdf = isLandscape ? A4_LANDSCAPE : A4_PORTRAIT;
  const accent = options.accentColor ?? '#1e3a8a';
  const centerW = basePdf.width - 48;
  const logoSize = 24;
  const logoX = (basePdf.width - logoSize) / 2;
  const logoY = isLandscape ? 20 : 28;
  const schoolNameY = options.includeLogo !== false ? logoY + logoSize + 6 : isLandscape ? 26 : 36;
  const studentNameY = isLandscape ? 82 : 112;
  const bodyY = isLandscape ? 112 : 148;
  const bodyH = isLandscape ? 32 : 48;

  const fields: Schema[] = [
    rect('bgCanvas', 0, 0, basePdf.width, basePdf.height, { color: '#ffffff' }),
    rect('outerBorder', 12, 12, basePdf.width - 24, basePdf.height - 24, {
      borderColor: accent,
      borderWidth: 1,
    }),
  ];

  if (options.includeLogo !== false) {
    fields.push(logoImg('schoolLogo', logoX, logoY, logoSize, logoSize));
  }

  fields.push(
    txt('schoolName', 24, schoolNameY, centerW, 11, 'SCHOOL NAME', {
      fontSize: 15,
      fontColor: accent,
      characterSpacing: 1.8,
    }),
    txt('certificateTitle', 24, schoolNameY + 18, centerW, 14, 'CERTIFICATE', {
      fontSize: 22,
      fontColor: '#0f172a',
      characterSpacing: 2,
    }),
    txt('studentName', 24, studentNameY, centerW, 20, 'Student Name', {
      fontSize: 32,
      fontColor: accent,
    }),
    txt('bodyText', 28, bodyY, basePdf.width - 56, bodyH, 'Approved school wording goes here.', {
      fontSize: 13,
      fontColor: '#1f2937',
      lineHeight: 1.5,
    }),
    txt('serialNo', 24, basePdf.height - 34, 70, 7, 'Serial No', {
      fontSize: 9,
      fontColor: '#475569',
      alignment: 'left',
    }),
    txt('issueDate', basePdf.width - 94, basePdf.height - 34, 70, 7, 'Issue Date', {
      fontSize: 9,
      fontColor: '#475569',
      alignment: 'right',
    }),
  );

  return {
    basePdf,
    schemas: [fields],
  };
}

/**
 * Merges D1-persisted school certificate designs with the built-in catalog.
 * - School overrides replace the matching built-in template in-place.
 * - New custom designs are appended with `isCustom: true`.
 */
export function mergeCertificateTemplates(
  builtIns: readonly CertificateTemplateEntry[],
  savedDesigns: readonly SavedCertificateDesignDto[],
): CertificateTemplateEntry[] {
  const byKey = new Map<string, SavedCertificateDesignDto>();
  for (const saved of savedDesigns) {
    if (saved && typeof saved.key === 'string' && saved.template) {
      byKey.set(saved.key, saved);
    }
  }

  const seenKeys = new Set<string>();
  const merged: CertificateTemplateEntry[] = builtIns.map((builtIn) => {
    const override = byKey.get(builtIn.id);
    if (!override) return builtIn;
    seenKeys.add(builtIn.id);
    return {
      ...builtIn,
      name: override.name || builtIn.name,
      description: override.description ?? builtIn.description,
      category: override.category || builtIn.category,
      orientation: override.orientation || builtIn.orientation,
      accentColor: override.accentColor || builtIn.accentColor,
      backgroundColor: override.backgroundColor || builtIn.backgroundColor,
      source: 'School customized',
      template: override.template,
      savedDesignId: override.id,
      isOverride: true,
      isCustom: false,
      updatedAt: override.updatedAt,
    };
  });

  for (const saved of savedDesigns) {
    if (!saved || typeof saved.key !== 'string' || !saved.template || seenKeys.has(saved.key)) {
      continue;
    }
    merged.push({
      id: saved.key,
      name: saved.name || 'Custom Design',
      description: saved.description || 'Custom school certificate design.',
      category: saved.category || 'Custom',
      orientation: saved.orientation || 'landscape',
      accentColor: saved.accentColor || '#1e3a8a',
      secondaryColor: '#64748b',
      backgroundColor: saved.backgroundColor || '#ffffff',
      source: 'Custom school design',
      tags: ['Custom', saved.orientation === 'portrait' ? 'Portrait' : 'Landscape'],
      template: saved.template,
      savedDesignId: saved.id,
      isOverride: false,
      isCustom: true,
      updatedAt: saved.updatedAt,
    });
  }

  return merged;
}
