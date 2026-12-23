import { describe, expect, it } from 'vitest';
import { checkTemplate } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { PDFDocument } from '@pdfme/pdf-lib';
import {
  ALLOWED_SCHEMA_TYPES,
  CERTIFICATE_PLUGINS,
  DEFAULT_TEMPLATE_ID,
  DRAFT_FIELDS,
  LEGACY_DESIGN_MAP,
  MAX_DRAFT_BYTES,
  applySchoolLogoToTemplate,
  draftInputs,
  initialDraft,
  isTemplateDirty,
  mapCertificateRecordToPdfmeInputs,
  normalizeSchoolLogoDataUrl,
  parseDraft,
  reconcileDraftInputs,
  resolveTemplateId,
  stripInjectedSchoolLogo,
} from './pdfmeDraft';
import {
  CERTIFICATE_TEMPLATES,
  buildBlankStarterTemplate,
  getTemplateById,
  mergeCertificateTemplates,
} from './pdfmeTemplates';

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
      for (const placeholder of ['schoolLogo', 'schoolName', 'certificateTitle', 'studentName', 'bodyText', 'issueDate', 'serialNo', 'qrCode']) {
        expect(seen.has(placeholder), `${entry.id} missing ${placeholder}`).toBe(true);
      }

      // Every template includes an empty schoolLogo image slot by default (no fake emblem).
      const logoField = roundTripped.schemas[0].find((f) => f.name === 'schoolLogo') as
        | { type: string; content?: string; width: number; height: number; position: { x: number; y: number } }
        | undefined;
      expect(logoField?.type, `${entry.id} schoolLogo type`).toBe('image');
      expect(logoField?.content ?? '', `${entry.id} schoolLogo default content`).toBe('');
      expect(logoField!.position.x, `${entry.id} schoolLogo x bounds`).toBeGreaterThanOrEqual(0);
      expect(logoField!.position.y, `${entry.id} schoolLogo y bounds`).toBeGreaterThanOrEqual(0);
      expect(logoField!.position.x + logoField!.width, `${entry.id} schoolLogo right bounds`).toBeLessThanOrEqual(base.width);
      expect(logoField!.position.y + logoField!.height, `${entry.id} schoolLogo bottom bounds`).toBeLessThanOrEqual(base.height);
    }
  });

  it('has no star/crest/ribbon/medallion/seal/emblem SVGs or seal rings and places Certificate Blue schoolLogo top-right', () => {
    const bannedFieldNames = new Set([
      'emblem',
      'goldRibbon',
      'sealRing',
      'sealStar',
      'crest',
      'ribbonBadge',
      'badge',
      'sealCircle',
      'sealInner',
    ]);
    for (const entry of CERTIFICATE_TEMPLATES) {
      for (const field of entry.template.schemas[0]) {
        expect(bannedFieldNames.has(field.name), `${entry.id} still has ${field.name}`).toBe(false);
        expect(field.type, `${entry.id} still has ellipse ${field.name}`).not.toBe('ellipse');
        if (field.type === 'svg' && typeof (field as { content?: unknown }).content === 'string') {
          expect((field as { content: string }).content, `${entry.id} svg ${field.name}`).not.toMatch(/<polygon\b/i);
        }
      }
    }

    const blue = getTemplateById('pdfme-certificate-blue')!;
    const blueFields = blue.template.schemas[0];
    const logo = blueFields.find((f) => f.name === 'schoolLogo')!;
    const schoolName = blueFields.find((f) => f.name === 'schoolName')!;
    const signatory = blueFields.find((f) => f.name === 'signatoryName')!;
    expect(logo.position).toEqual({ x: 218, y: 24 });
    expect(logo.width).toBe(46);
    expect(logo.height).toBe(46);
    expect(logo.position.y + logo.height).toBeLessThan(signatory.position.y);
    expect(schoolName.position.x).toBe(24);
    expect(schoolName.position.x + schoolName.width).toBeLessThan(logo.position.x);
  });

  it('builds clean blank A4 starter templates and merges saved D1 overrides/custom designs', () => {
    const landscape = buildBlankStarterTemplate({ orientation: 'landscape', includeLogo: true });
    expect(() => checkTemplate(landscape)).not.toThrow();
    expect((landscape.basePdf as { width: number; height: number }).width).toBe(297);
    expect(landscape.schemas[0].some((f) => f.name === 'schoolLogo')).toBe(true);
    expect(landscape.schemas[0].some((f) => f.name === 'schoolName')).toBe(true);
    expect(landscape.schemas[0].some((f) => f.name === 'studentName')).toBe(true);
    expect(landscape.schemas[0].some((f) => f.name === 'bodyText')).toBe(true);

    const portraitNoLogo = buildBlankStarterTemplate({ orientation: 'portrait', includeLogo: false });
    expect(() => checkTemplate(portraitNoLogo)).not.toThrow();
    expect((portraitNoLogo.basePdf as { width: number; height: number }).height).toBe(297);
    expect(portraitNoLogo.schemas[0].some((f) => f.name === 'schoolLogo')).toBe(false);

    const merged = mergeCertificateTemplates(CERTIFICATE_TEMPLATES, [
      {
        id: 'row-override',
        key: 'pdfme-certificate-blue',
        name: 'Certificate Blue (School)',
        category: 'Official pdfme',
        orientation: 'landscape',
        accentColor: '#004aad',
        backgroundColor: '#ffffff',
        template: landscape,
        isOverride: true,
        updatedAt: 1700000000,
      },
      {
        id: 'row-custom',
        key: 'custom-annual-merit',
        name: 'Annual Merit Custom',
        category: 'Custom',
        orientation: 'portrait',
        accentColor: '#1e3a8a',
        backgroundColor: '#ffffff',
        template: portraitNoLogo,
        isOverride: false,
        updatedAt: 1700000100,
      },
    ]);

    expect(merged).toHaveLength(CERTIFICATE_TEMPLATES.length + 1);
    const blue = merged.find((t) => t.id === 'pdfme-certificate-blue')!;
    expect(blue.isOverride).toBe(true);
    expect(blue.savedDesignId).toBe('row-override');
    expect(blue.name).toBe('Certificate Blue (School)');
    expect(blue.template).toBe(landscape);

    const custom = merged.find((t) => t.id === 'custom-annual-merit')!;
    expect(custom.isCustom).toBe(true);
    expect(custom.category).toBe('Custom');
    expect(custom.savedDesignId).toBe('row-custom');
  });

  it('has zero foreground bounding-box overlaps and no thick malformed lines across all 10 templates', () => {
    const backgroundTypes = new Set(['rectangle', 'line', 'ellipse']);
    for (const entry of CERTIFICATE_TEMPLATES) {
      const fields = entry.template.schemas[0];
      for (const field of fields) {
        if (field.type === 'line') {
          expect(
            field.width > 5 && field.height > 5,
            `${entry.id} line "${field.name}" has excessive thickness (${field.width}x${field.height}mm)`,
          ).toBe(false);
        }
      }
      const foreground = fields.filter((f) => !backgroundTypes.has(f.type));
      for (let i = 0; i < foreground.length; i += 1) {
        for (let j = i + 1; j < foreground.length; j += 1) {
          const a = foreground[i];
          const b = foreground[j];
          const overlapX = Math.min(a.position.x + a.width, b.position.x + b.width) - Math.max(a.position.x, b.position.x);
          const overlapY = Math.min(a.position.y + a.height, b.position.y + b.height) - Math.max(a.position.y, b.position.y);
          expect(
            overlapX > 0.01 && overlapY > 0.01,
            `${entry.id}: "${a.name}" (${a.type}) overlaps "${b.name}" (${b.type}) by ${overlapX.toFixed(1)}x${overlapY.toFixed(1)}mm`,
          ).toBe(false);
        }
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

  it('generates real PDFs for all 10 gallery templates with empty schoolLogo', async () => {
    expect(CERTIFICATE_TEMPLATES).toHaveLength(10);
    for (const entry of CERTIFICATE_TEMPLATES) {
      const template = parseDraft(JSON.stringify(entry.template));
      const inputs = draftInputs(template);
      expect(inputs.schoolLogo, entry.id).toBe('');
      const bytes = await generate({
        template,
        inputs: [inputs],
        plugins: CERTIFICATE_PLUGINS,
      });
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount(), entry.id).toBe(1);
      const { width, height } = pdf.getPage(0).getSize();
      expect(entry.orientation === 'landscape' ? width > height : height > width, entry.id).toBe(true);
    }
  });

  it('threads PNG schoolLogo data URI cleanly across all 10 templates and rejects remote/non-image URLs', async () => {
    expect(normalizeSchoolLogoDataUrl(null)).toBe('');
    expect(normalizeSchoolLogoDataUrl('')).toBe('');
    expect(normalizeSchoolLogoDataUrl('https://example.com/logo.png')).toBe('');
    expect(normalizeSchoolLogoDataUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(normalizeSchoolLogoDataUrl(TINY_PNG_DATA_URL)).toBe(TINY_PNG_DATA_URL);

    for (const entry of CERTIFICATE_TEMPLATES) {
      const template = parseDraft(JSON.stringify(entry.template));
      const inputs = draftInputs(template, TINY_PNG_DATA_URL);
      expect(inputs.schoolLogo, entry.id).toBe(TINY_PNG_DATA_URL);
      const mapped = mapCertificateRecordToPdfmeInputs({ schoolName: 'School Alpha' }, template, TINY_PNG_DATA_URL);
      expect(mapped.schoolLogo, entry.id).toBe(TINY_PNG_DATA_URL);
      const mappedEmpty = mapCertificateRecordToPdfmeInputs({ schoolName: 'School Alpha' }, template, null);
      expect(mappedEmpty.schoolLogo, entry.id).toBe('');

      const bytes = await generate({
        template,
        inputs: [inputs],
        plugins: CERTIFICATE_PLUGINS,
      });
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount(), entry.id).toBe(1);
      const { width, height } = pdf.getPage(0).getSize();
      expect(entry.orientation === 'landscape' ? width > height : height > width, entry.id).toBe(true);
    }

    const base = getTemplateById('pdfme-certificate-black')!.template;
    const injected = applySchoolLogoToTemplate(base, TINY_PNG_DATA_URL);
    expect((injected.schemas[0].find((f) => f.name === 'schoolLogo') as { content?: string }).content).toBe(
      TINY_PNG_DATA_URL,
    );
    const stripped = stripInjectedSchoolLogo(injected, TINY_PNG_DATA_URL);
    expect((stripped.schemas[0].find((f) => f.name === 'schoolLogo') as { content?: string }).content).toBe('');

    const customLogo =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const withCustom = applySchoolLogoToTemplate(base, customLogo);
    const preserved = stripInjectedSchoolLogo(withCustom, TINY_PNG_DATA_URL);
    expect((preserved.schemas[0].find((f) => f.name === 'schoolLogo') as { content?: string }).content).toBe(
      customLogo,
    );
  });

  it('returns empty string for empty image, signature, and svg fields and generates PDF without crashing', async () => {
    const base = initialDraft(true);
    const withEmptyMedia = parseDraft(
      JSON.stringify({
        ...base,
        schemas: [
          [
            ...base.schemas[0],
            { name: 'schoolLogo', type: 'image', content: '', position: { x: 20, y: 20 }, width: 20, height: 20 },
            { name: 'principalSig', type: 'signature', content: '', position: { x: 50, y: 20 }, width: 30, height: 15 },
            { name: 'blankSeal', type: 'svg', content: '', position: { x: 90, y: 20 }, width: 20, height: 20 },
          ],
        ],
      }),
    );
    const inputs = draftInputs(withEmptyMedia);
    expect(inputs.schoolLogo).toBe('');
    expect(inputs.principalSig).toBe('');
    expect(inputs.blankSeal).toBe('');
    const bytes = await generate({
      template: withEmptyMedia,
      inputs: [inputs],
      plugins: CERTIFICATE_PLUGINS,
    });
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
  });

  it('reconciles Designer content edits without clobbering untouched Form inputs', () => {
    const prev = initialDraft(true);
    const next = initialDraft(true);
    next.schemas[0] = next.schemas[0].map((f) =>
      f.name === 'certificateTitle' ? { ...f, content: 'MERIT AWARD' } : f,
    );
    next.schemas[0] = next.schemas[0].filter((f) => f.name !== 'serialNo');
    next.schemas[0].push({
      name: 'newSig',
      type: 'signature',
      content: '',
      position: { x: 10, y: 10 },
      width: 30,
      height: 15,
    } as typeof next.schemas[0][number]);

    const currentInputs = {
      ...draftInputs(prev),
      studentName: 'Entered Value',
      certificateTitle: 'Old Title',
    };
    const reconciled = reconcileDraftInputs(prev, next, currentInputs);
    expect(reconciled.studentName).toBe('Entered Value');
    expect(reconciled.certificateTitle).toBe('MERIT AWARD');
    expect(reconciled.serialNo).toBeUndefined();
    expect(reconciled.newSig).toBe('');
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

    // Unsafe SVG payloads must be rejected for CSP/XSS safety.
    const unsafeSvgs = [
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://evil.example/a.css";</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://evil.example/a.svg#g)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(//evil.example/a.svg#g)"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect width="5" height="5"/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="5" height="5"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.example/x.png"/></svg>',
    ];
    for (const markup of unsafeSvgs) {
      expect(
        () =>
          parseDraft(
            JSON.stringify({
              ...base,
              schemas: [[{ name: 'badSvg', type: 'svg', content: markup, position: { x: 0, y: 0 }, width: 20, height: 20 }]],
            }),
          ),
        markup,
      ).toThrow();
    }
  });

  it('resolves exact template IDs, all 10 legacy aliases, and falls back to DEFAULT_TEMPLATE_ID', () => {
    expect(DEFAULT_TEMPLATE_ID).toBe(CERTIFICATE_TEMPLATES[0].id);
    for (const entry of CERTIFICATE_TEMPLATES) {
      expect(resolveTemplateId(entry.id)).toBe(entry.id);
    }
    const legacyKeys = [
      'classic',
      'gold',
      'academic',
      'crimson',
      'minimal',
      'royal',
      'modern',
      'deco',
      'botanical',
      'traditional',
    ];
    for (const key of legacyKeys) {
      const resolved = resolveTemplateId(key);
      expect(resolved).toBe(LEGACY_DESIGN_MAP[key]);
      expect(getTemplateById(resolved), `alias ${key} -> ${resolved}`).toBeDefined();
    }
    expect(resolveTemplateId('  CLASSIC  ')).toBe('classic-border-landscape');
    expect(resolveTemplateId(null)).toBe(DEFAULT_TEMPLATE_ID);
    expect(resolveTemplateId('')).toBe(DEFAULT_TEMPLATE_ID);
    expect(resolveTemplateId('unknown-theme')).toBe(DEFAULT_TEMPLATE_ID);
    expect(resolveTemplateId('toString')).toBe(DEFAULT_TEMPLATE_ID);
  });

  it('maps D1 certificate snapshot fields cleanly without leaking placeholder titles', () => {
    const record = {
      schoolName: 'School Alpha',
      schoolAddress: 'Address Line',
      headerTitle: 'BONAFIDE CERTIFICATE',
      subheader: 'Official Extract',
      studentName: 'Recipient Name',
      className: 'Grade 1',
      rollNumber: '01',
      academicYear: '2026-27',
      admissionNo: 'ADM-001',
      issueDate: '2026-04-01',
      bodyContent: 'Approved certificate body text.',
      certificateNo: 'CERT-001',
      footerLeft: 'Class Teacher',
      footerRight: 'Principal',
      status: 'issued',
    };

    const dualTpl = getTemplateById('pdfme-certificate-black')!.template;
    const dualInputs = mapCertificateRecordToPdfmeInputs(record, dualTpl);
    expect(dualInputs.schoolName).toBe('School Alpha  •  Address Line');
    const interpolated = mapCertificateRecordToPdfmeInputs({ ...record, subheader: '{SCHOOL_NAME} • {ACADEMIC_YEAR}' }, dualTpl);
    expect(interpolated.certificateTitle).toBe('BONAFIDE CERTIFICATE\nSchool Alpha • 2026-27');
    expect(dualInputs.certificateTitle).toBe('BONAFIDE CERTIFICATE\nOfficial Extract');
    expect(dualInputs.studentName).toBe('Recipient Name');
    expect(dualInputs.className).toBe('Grade 1  •  Roll 01  •  2026-27');
    expect(dualInputs.admissionNo).toBe('Admission No: ADM-001');
    expect(dualInputs.issueDate).toBe('Date: 2026-04-01');
    expect(dualInputs.bodyText).toBe('Approved certificate body text.');
    expect(dualInputs.serialNo).toBe('Serial No: CERT-001');
    expect(dualInputs.qrCode).toBe('CERT-001');
    expect(dualInputs.signatoryName).toBe('Class Teacher');
    expect(dualInputs.coSignatoryName).toBe('Principal');
    expect(dualInputs.signatoryTitle).toBe('');
    expect(dualInputs.coSignatoryTitle).toBe('');

    const singleTpl = getTemplateById('classic-border-landscape')!.template;
    const singleInputs = mapCertificateRecordToPdfmeInputs(record, singleTpl);
    expect(singleInputs.signatoryName).toBe('Class Teacher');
    expect(singleInputs.signatoryTitle).toBe('Principal');
  });

  it('detects template changes accurately with isTemplateDirty', () => {
    const a = initialDraft(false);
    const b = initialDraft(false);
    const c = initialDraft(true);
    expect(isTemplateDirty(a, b)).toBe(false);
    expect(isTemplateDirty(a, c)).toBe(true);
  });
});
