import { describe, expect, it } from 'vitest';
import { checkTemplate } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { PDFDocument } from '@pdfme/pdf-lib';
import {
  ALLOWED_SCHEMA_TYPES,
  CERTIFICATE_PLUGINS,
  DRAFT_FIELDS,
  MAX_DRAFT_BYTES,
  draftInputs,
  initialDraft,
  isTemplateDirty,
  parseDraft,
} from './pdfmeDraft';
import { CERTIFICATE_TEMPLATES, getTemplateById } from './pdfmeTemplates';

describe('certificate template gallery', () => {
  it('includes all 4 official pdfme certificate templates plus school-ready variants', () => {
    const ids = new Set(CERTIFICATE_TEMPLATES.map((t) => t.id));
    expect(ids.size).toBe(CERTIFICATE_TEMPLATES.length);
    expect(ids.has('pdfme-certificate-black')).toBe(true);
    expect(ids.has('pdfme-certificate-blue')).toBe(true);
    expect(ids.has('pdfme-certificate-gold')).toBe(true);
    expect(ids.has('pdfme-certificate-white')).toBe(true);
    expect(CERTIFICATE_TEMPLATES.some((t) => t.orientation === 'portrait')).toBe(true);
    expect(CERTIFICATE_TEMPLATES.some((t) => t.orientation === 'landscape')).toBe(true);
    expect(getTemplateById('pdfme-certificate-blue')?.category).toBe('Official pdfme');
    expect(getTemplateById('nonexistent')).toBeUndefined();
  });

  it('validates every template has valid basePdf, schema arrays, unique names, positive dimensions, CSP safety, and clean JSON round-trip', () => {
    for (const entry of CERTIFICATE_TEMPLATES) {
      const json = JSON.stringify(entry.template);
      expect(json.length).toBeLessThan(MAX_DRAFT_BYTES);

      // CSP safety: no external URLs inside template assets (allow standard SVG XML namespace).
      const withoutXmlns = json.replace(/xmlns=\\"http:\/\/www\.w3\.org\/2000\/svg\\"/g, '');
      expect(withoutXmlns).not.toMatch(/https?:\/\//i);

      // checkTemplate and parseDraft round-trip
      expect(() => checkTemplate(entry.template)).not.toThrow();
      const roundTripped = parseDraft(json);
      expect(roundTripped.schemas).toHaveLength(1);
      expect(roundTripped.schemas[0].length).toBeGreaterThan(0);

      // basePdf orientation matches declared metadata
      const base = roundTripped.basePdf as { width: number; height: number };
      expect(base.width).toBeGreaterThan(0);
      expect(base.height).toBeGreaterThan(0);
      if (entry.orientation === 'landscape') {
        expect(base.width).toBeGreaterThan(base.height);
      } else {
        expect(base.height).toBeGreaterThan(base.width);
      }

      // Unique non-empty field names, positive dimensions, allowed types
      const seen = new Set<string>();
      for (const field of roundTripped.schemas[0]) {
        expect(field.name.trim().length).toBeGreaterThan(0);
        expect(seen.has(field.name)).toBe(false);
        seen.add(field.name);
        expect(ALLOWED_SCHEMA_TYPES.has(field.type)).toBe(true);
        expect(field.width).toBeGreaterThan(0);
        expect(field.height).toBeGreaterThan(0);
      }

      // Core Gurukull placeholders are present
      for (const placeholder of ['schoolName', 'certificateTitle', 'studentName', 'bodyText', 'issueDate', 'serialNo', 'qrCode']) {
        expect(seen.has(placeholder), `${entry.id} missing ${placeholder}`).toBe(true);
      }
    }
  });
});

describe('certificate layout drafts & PDF generation', () => {
  it('exposes expected Gurukull draft placeholders and full pdfme plugin set', () => {
    expect(DRAFT_FIELDS).toContain('studentName');
    expect(DRAFT_FIELDS).toContain('qrCode');
    expect(Object.keys(CERTIFICATE_PLUGINS)).toEqual(
      expect.arrayContaining([
        'Text',
        'MultiVariableText',
        'Table',
        'Line',
        'Rectangle',
        'Ellipse',
        'Image',
        'SVG',
        'QR',
      ]),
    );
  });

  it('round trips portrait and landscape initial drafts and generates readable PDFs with plugins', async () => {
    for (const landscape of [false, true]) {
      const template = parseDraft(JSON.stringify(initialDraft(landscape)));
      const bytes = await generate({
        template,
        inputs: [draftInputs(template)],
        plugins: CERTIFICATE_PLUGINS,
      });
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(1);
      const { width, height } = pdf.getPage(0).getSize();
      expect(landscape ? width > height : height > width).toBe(true);
    }
  });

  it('generates real PDFs for official landscape and portrait gallery templates', async () => {
    const sampleIds = ['pdfme-certificate-black', 'transfer-bonafide-portrait'];
    for (const id of sampleIds) {
      const entry = getTemplateById(id)!;
      const template = parseDraft(JSON.stringify(entry.template));
      const bytes = await generate({
        template,
        inputs: [draftInputs(template)],
        plugins: CERTIFICATE_PLUGINS,
      });
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(1);
      const { width, height } = pdf.getPage(0).getSize();
      expect(entry.orientation === 'landscape' ? width > height : height > width).toBe(true);
    }
  });

  it('accepts valid vector/QR/image data-URI schemas', () => {
    const base = initialDraft(true);
    const valid = {
      ...base,
      schemas: [
        [
          ...base.schemas[0],
          {
            name: 'verifyQr',
            type: 'qrcode',
            content: 'VERIFY:CERT-SERIAL-NO',
            position: { x: 20, y: 20 },
            width: 24,
            height: 24,
          },
          {
            name: 'badgeSvg',
            type: 'svg',
            content: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
            position: { x: 50, y: 20 },
            width: 20,
            height: 20,
          },
        ],
      ],
    };
    expect(() => parseDraft(JSON.stringify(valid))).not.toThrow();
  });

  it('rejects malformed, remote URL, unknown plugin, duplicate name, invalid size, and oversized drafts', () => {
    expect(() => parseDraft('{')).toThrow();
    const base = initialDraft();
    expect(() => parseDraft(JSON.stringify({ ...base, basePdf: 'https://example.com/a.pdf' }))).toThrow();
    expect(() =>
      parseDraft(
        JSON.stringify({
          ...base,
          schemas: [[{ name: 'logo', type: 'image', content: 'https://example.com/logo.png', position: { x: 0, y: 0 }, width: 20, height: 20 }]],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseDraft(
        JSON.stringify({
          ...base,
          schemas: [[{ name: 'custom', type: 'unknownWidget', position: { x: 0, y: 0 }, width: 20, height: 20 }]],
        }),
      ),
    ).toThrow();
    expect(() =>
      parseDraft(
        JSON.stringify({
          ...base,
          schemas: [
            [
              { name: 'dup', type: 'text', position: { x: 0, y: 0 }, width: 20, height: 10 },
              { name: 'dup', type: 'text', position: { x: 0, y: 20 }, width: 20, height: 10 },
            ],
          ],
        }),
      ),
    ).toThrow();
    expect(() => parseDraft(JSON.stringify({ ...base, basePdf: { width: 10, height: 10, padding: [0, 0, 0, 0] } }))).toThrow();
    expect(() => parseDraft(' '.repeat(MAX_DRAFT_BYTES + 1))).toThrow();
  });

  it('detects template changes accurately with isTemplateDirty', () => {
    const a = initialDraft(false);
    const b = initialDraft(false);
    const c = initialDraft(true);
    expect(isTemplateDirty(a, b)).toBe(false);
    expect(isTemplateDirty(a, c)).toBe(true);
  });
});
