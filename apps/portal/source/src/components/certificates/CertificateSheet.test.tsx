// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from '@pdfme/pdf-lib';
import {
  CertificatePrintWorkspace,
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

const mockUseAuth = vi.fn(() => ({ schoolLogo: null as string | null }));
const mockFetchLogoDataUrl = vi.fn(async (_url?: string | null) => null as string | null);
const mockApiGet = vi.fn(async (_url: string) => ({ data: { data: [] as unknown[] } }));

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../../services/api', () => ({
  API_BASE_URL: '',
  apiClient: {
    get: (url: string) => mockApiGet(url),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../../utils/schoolLogo', () => ({
  fetchLogoDataUrl: (url?: string | null) => mockFetchLogoDataUrl(url),
}));

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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

  it('generates valid PDFs with VOID markings for both landscape and portrait templates with or without schoolLogo', async () => {
    const landscape = getTemplateById('pdfme-certificate-black')!;
    const portrait = getTemplateById('transfer-bonafide-portrait')!;

    for (const entry of [landscape, portrait]) {
      for (const logo of [null, TINY_PNG_DATA_URL]) {
        const bytes = await generateCertificatePdf(sampleSnapshot, entry, logo);
        const pdf = await PDFDocument.load(bytes);
        expect(pdf.getPageCount()).toBe(1);
        const { width, height } = pdf.getPage(0).getSize();
        expect(entry.orientation === 'landscape' ? width > height : height > width).toBe(true);
      }
    }
  });

  it('bakes uploaded schoolLogo into readOnly issued payload and defaults to empty string when unset', () => {
    const entry = getTemplateById('pdfme-certificate-blue')!;
    const withLogo = buildIssuedCertificatePayload(sampleSnapshot, entry.template, TINY_PNG_DATA_URL);
    const logoSchema = withLogo.template.schemas[0].find((s) => s.name === 'schoolLogo') as
      | { content?: string; readOnly?: boolean }
      | undefined;
    expect(withLogo.inputs.schoolLogo).toBe(TINY_PNG_DATA_URL);
    expect(logoSchema?.content).toBe(TINY_PNG_DATA_URL);
    expect(logoSchema?.readOnly).toBe(true);

    const withoutLogo = buildIssuedCertificatePayload(sampleSnapshot, entry.template, null);
    const emptyLogoSchema = withoutLogo.template.schemas[0].find((s) => s.name === 'schoolLogo') as
      | { content?: string; readOnly?: boolean }
      | undefined;
    expect(withoutLogo.inputs.schoolLogo).toBe('');
    expect(emptyLogoSchema?.content).toBe('');
    expect(emptyLogoSchema?.readOnly).toBe(true);
  });

  it('fetches schoolLogo in CertificatePrintWorkspace and forwards the PNG data URI to download/print PDFs', async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const origMatchMedia = window.matchMedia;
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const mod = await import('./printCertificate');
    const downloadSpy = vi.spyOn(mod, 'downloadCertificatePdf').mockResolvedValue(undefined);
    const printSpy = vi.spyOn(mod, 'openCertificatePdfForPrint').mockResolvedValue('opened');

    mockUseAuth.mockReturnValue({ schoolLogo: '/api/public/school-logo/RAJESH?v=abc123' });
    mockFetchLogoDataUrl.mockResolvedValue(TINY_PNG_DATA_URL);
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
    URL.createObjectURL = vi.fn(() => 'blob:test/logo-pdf');
    URL.revokeObjectURL = vi.fn();

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <CertificatePrintWorkspace
            record={{ ...sampleSnapshot, status: 'issued', voidReason: null }}
            designParam="pdfme-certificate-black"
            onSelectDesign={vi.fn()}
            onError={vi.fn()}
          />,
        );
      });

      expect(mockFetchLogoDataUrl).toHaveBeenCalledWith('/api/public/school-logo/RAJESH?v=abc123');
      const buttons = Array.from(host.querySelectorAll('button'));
      const downloadBtn = buttons.find((b) => b.textContent?.includes('Download PDF'));
      const printBtn = buttons.find((b) => b.textContent?.includes('Open PDF to print'));
      expect(downloadBtn).toBeDefined();
      expect(printBtn).toBeDefined();

      await act(async () => {
        downloadBtn!.click();
      });
      await act(async () => {
        printBtn!.click();
      });

      expect(downloadSpy).toHaveBeenCalledWith(
        expect.objectContaining({ certificateNo: 'TC-2026-001' }),
        expect.objectContaining({ id: 'pdfme-certificate-black' }),
        TINY_PNG_DATA_URL,
      );
      expect(printSpy).toHaveBeenCalledWith(
        expect.objectContaining({ certificateNo: 'TC-2026-001' }),
        expect.objectContaining({ id: 'pdfme-certificate-black' }),
        TINY_PNG_DATA_URL,
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      downloadSpy.mockRestore();
      printSpy.mockRestore();
      clickSpy.mockRestore();
      mockUseAuth.mockReturnValue({ schoolLogo: null });
      mockFetchLogoDataUrl.mockResolvedValue(null);
      window.matchMedia = origMatchMedia;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      disposeCertificatePrint();
    }
  });

  it('loads school overrides and custom designs from /api/admin/certificate-designs in CertificatePrintWorkspace', async () => {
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

    const baseBlue = getTemplateById('pdfme-certificate-blue')!;
    mockApiGet.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 'override-1',
            key: 'pdfme-certificate-blue',
            name: 'Blue School Override',
            category: 'Official pdfme',
            orientation: 'landscape',
            accentColor: '#004aad',
            backgroundColor: '#ffffff',
            template: baseBlue.template,
            isOverride: true,
            updatedAt: 1700000000,
          },
          {
            id: 'custom-1',
            key: 'custom-merit-print',
            name: 'Custom Merit Print',
            category: 'Custom',
            orientation: 'landscape',
            accentColor: '#1e3a8a',
            backgroundColor: '#ffffff',
            template: baseBlue.template,
            isOverride: false,
            updatedAt: 1700000100,
          },
        ],
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(
          <CertificatePrintWorkspace
            record={{ ...sampleSnapshot, status: 'issued', voidReason: null }}
            designParam="custom-merit-print"
            onSelectDesign={vi.fn()}
            onError={vi.fn()}
          />,
        );
      });

      expect(mockApiGet).toHaveBeenCalledWith('/api/admin/certificate-designs');
      expect(host.textContent).toContain('Blue School Override');
      expect(host.textContent).toContain('Custom Merit Print');
      expect(host.querySelector('article')?.dataset.templateId).toBe('custom-merit-print');
      expect(host.textContent).toContain('Customized');
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
      mockApiGet.mockReset();
      mockApiGet.mockResolvedValue({ data: { data: [] } });
      window.matchMedia = origMatchMedia;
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
