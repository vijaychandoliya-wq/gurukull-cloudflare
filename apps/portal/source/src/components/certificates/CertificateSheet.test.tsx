// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@pdfme/pdf-lib';
import {
  CertificateSheet,
  buildIssuedCertificatePayload,
  buildPdfmePreviewTheme,
  formatVoidLabel,
  type CertificateRecord,
} from './CertificateSheet';
import { DEFAULT_TEMPLATE_ID, resolveTemplateId } from './pdfmeDraft';
import { CERTIFICATE_TEMPLATES, getTemplateById } from './pdfmeTemplates';
import {
  disposeCertificatePrint,
  downloadCertificatePdf,
  generateCertificatePdf,
  openCertificatePdfForPrint,
} from './printCertificate';

const sampleSnapshot: CertificateRecord = {
  id: 'cert-1',
  schoolName: 'In-memory School',
  schoolAddress: 'Test Street, City',
  headerTitle: 'Transfer Certificate',
  subheader: 'Issued Copy',
  studentName: 'Test Student',
  className: 'Class X - A',
  rollNumber: '12',
  academicYear: '2026-27',
  admissionNo: 'ADM-001',
  certificateNo: 'TC-2026-001',
  issueDate: '2026-11-05',
  bodyContent: 'Approved wording <script>example</script> for verification.',
  footerLeft: 'Principal',
  footerRight: 'Class Teacher',
  status: 'void',
  voidReason: 'Spelling correction',
};

describe('pdfme-backed CertificateSheet', () => {
  it('resolves legacy ?design= aliases and unknown IDs to valid pdfme templates', () => {
    expect(resolveTemplateId('classic')).toBe('classic-border-landscape');
    expect(resolveTemplateId('gold')).toBe('pdfme-certificate-gold');
    expect(resolveTemplateId('academic')).toBe('certificate-of-completion');
    expect(resolveTemplateId('crimson')).toBe('award-merit-landscape');
    expect(resolveTemplateId('minimal')).toBe('pdfme-certificate-white');
    expect(resolveTemplateId('royal')).toBe('royal-portrait-honors');
    expect(resolveTemplateId('modern')).toBe('participation-certificate');
    expect(resolveTemplateId('deco')).toBe('pdfme-certificate-black');
    expect(resolveTemplateId('botanical')).toBe('certificate-of-completion');
    expect(resolveTemplateId('traditional')).toBe('transfer-bonafide-portrait');
    expect(resolveTemplateId('invalid-unknown')).toBe(DEFAULT_TEMPLATE_ID);
    expect(resolveTemplateId(null)).toBe(DEFAULT_TEMPLATE_ID);
    expect(getTemplateById(resolveTemplateId('classic'))?.id).toBe('classic-border-landscape');
  });

  it('keeps pdfme preview theme strictly plain JSON for structuredClone safety', () => {
    for (const isDark of [false, true]) {
      const theme = buildPdfmePreviewTheme(isDark);
      expect(() => structuredClone(theme)).not.toThrow();
    }
  });

  it('renders real snapshot fields, inert script text, and VOID banner across all 10 pdfme templates', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      expect(CERTIFICATE_TEMPLATES).toHaveLength(10);
      expect(new Set(CERTIFICATE_TEMPLATES.map((t) => t.id)).size).toBe(10);

      for (const entry of CERTIFICATE_TEMPLATES) {
        await act(async () => {
          root.render(<CertificateSheet record={sampleSnapshot} templateEntry={entry} />);
        });
        const article = host.querySelector('article');
        expect(article?.dataset.templateId).toBe(entry.id);
        expect(article?.dataset.orientation).toBe(entry.orientation);
        expect(host.querySelector('[data-testid="void-banner"]')?.textContent).toContain('VOID — Spelling correction');
        expect(host.querySelector('[data-testid="certificate-body-text"]')?.textContent).toBe(sampleSnapshot.bodyContent);
        expect(host.textContent).toContain(sampleSnapshot.schoolName!);
        expect(host.textContent).toContain(sampleSnapshot.studentName!);
        expect(host.textContent).toContain(sampleSnapshot.certificateNo!);
        expect(host.textContent).toContain(sampleSnapshot.footerLeft!);
        expect(host.querySelector('script')).toBeNull();
      }
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      window.matchMedia = origMatchMedia;
    }
  });

  it('bakes readOnly snapshot data and permanent VOID markings into payload for issued vs voided records', () => {
    const entry = CERTIFICATE_TEMPLATES[0];
    const voidPayload = buildIssuedCertificatePayload(sampleSnapshot, entry.template);
    const voidSchemas = voidPayload.template.schemas[0];
    expect(voidSchemas.every((s) => s.readOnly === true)).toBe(true);
    expect(voidPayload.inputs.schoolName).toContain('In-memory School');
    expect(voidPayload.inputs.bodyText).toBe(sampleSnapshot.bodyContent);
    expect(voidPayload.inputs.serialNo).toContain('TC-2026-001');
    expect(voidPayload.inputs.__voidBannerText).toBe('VOID — Spelling correction');
    expect(voidSchemas.some((s) => s.name === '__voidWatermark')).toBe(true);

    const activePayload = buildIssuedCertificatePayload({ ...sampleSnapshot, status: 'issued', voidReason: null }, entry.template);
    expect(activePayload.template.schemas[0].some((s) => s.name === '__voidBannerText')).toBe(false);
    expect(activePayload.template.schemas[0].some((s) => s.name === '__voidWatermark')).toBe(false);
    expect(formatVoidLabel({ status: 'void', voidReason: ' ' })).toBe('VOID');
  });

  it('generates valid PDFs with VOID markings for both landscape and portrait templates', async () => {
    const landscape = getTemplateById('pdfme-certificate-black')!;
    const portrait = getTemplateById('transfer-bonafide-portrait')!;

    for (const entry of [landscape, portrait]) {
      const bytes = await generateCertificatePdf(sampleSnapshot, entry);
      const pdf = await PDFDocument.load(bytes);
      expect(pdf.getPageCount()).toBe(1);
      const { width, height } = pdf.getPage(0).getSize();
      expect(entry.orientation === 'landscape' ? width > height : height > width).toBe(true);
    }
  });

  it('rejects empty wording before generating a PDF', async () => {
    await expect(
      generateCertificatePdf({ ...sampleSnapshot, bodyContent: '   ' }, CERTIFICATE_TEMPLATES[0]),
    ).rejects.toThrow('wording');
  });

  it('downloads and opens generated PDFs safely without blob iframes', async () => {
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const origOpen = window.open;
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    URL.createObjectURL = vi.fn(() => {
      const url = `blob:test/${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    try {
      await downloadCertificatePdf(sampleSnapshot, CERTIFICATE_TEMPLATES[0]);
      expect(clickSpy).toHaveBeenCalledOnce();
      expect(createdUrls).toHaveLength(1);

      window.open = vi.fn(() => ({} as Window));
      const openedResult = await openCertificatePdfForPrint(sampleSnapshot, CERTIFICATE_TEMPLATES[0]);
      expect(openedResult).toBe('opened');
      expect(window.open).toHaveBeenCalledWith(createdUrls[1], '_blank', 'noopener,noreferrer');

      window.open = vi.fn(() => null);
      const fallbackResult = await openCertificatePdfForPrint(sampleSnapshot, CERTIFICATE_TEMPLATES[0]);
      expect(fallbackResult).toBe('downloaded');
      expect(clickSpy).toHaveBeenCalledTimes(2);

      disposeCertificatePrint();
      expect(revokedUrls.length).toBeGreaterThanOrEqual(1);
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      window.open = origOpen;
      disposeCertificatePrint();
    }
  });
});
