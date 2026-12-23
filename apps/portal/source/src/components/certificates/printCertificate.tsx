import { generate } from '@pdfme/generator';
import { buildIssuedCertificatePayload, type CertificateRecord } from './CertificateSheet';
import { CERTIFICATE_PLUGINS } from './pdfmeDraft';
import type { CertificateTemplateEntry } from './pdfmeTemplates';

const activeUrls = new Set<string>();

function sanitizeFilenameSegment(raw?: string | null): string {
  const cleaned = (raw ?? 'document').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
  return cleaned || 'document';
}

function trackObjectUrl(url: string, revokeAfterMs = 60_000): void {
  activeUrls.add(url);
  setTimeout(() => {
    if (activeUrls.delete(url)) {
      URL.revokeObjectURL(url);
    }
  }, revokeAfterMs);
}

export function disposeCertificatePrint(): void {
  for (const url of activeUrls) {
    URL.revokeObjectURL(url);
  }
  activeUrls.clear();
}

export async function generateCertificatePdf(
  record: CertificateRecord,
  templateEntry: CertificateTemplateEntry,
  logoDataUrl?: string | null,
): Promise<Uint8Array> {
  if (!record.bodyContent?.trim()) {
    throw new Error('Add the school-approved certificate wording before generating a PDF.');
  }
  const { template, inputs } = buildIssuedCertificatePayload(record, templateEntry.template, logoDataUrl);
  return generate({
    template,
    inputs: [inputs],
    plugins: CERTIFICATE_PLUGINS,
  });
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  trackObjectUrl(url, 5_000);
}

export async function downloadCertificatePdf(
  record: CertificateRecord,
  templateEntry: CertificateTemplateEntry,
  logoDataUrl?: string | null,
): Promise<void> {
  const bytes = await generateCertificatePdf(record, templateEntry, logoDataUrl);
  const filename = `certificate-${sanitizeFilenameSegment(record.certificateNo)}.pdf`;
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  triggerBlobDownload(blob, filename);
}

/**
 * Generates the real pdfme PDF and opens it in a standalone browser tab for
 * native viewing/printing without embedding a blob: iframe (respects default-src 'self' CSP).
 * Falls back to downloading the PDF if the browser blocks popups.
 */
export async function openCertificatePdfForPrint(
  record: CertificateRecord,
  templateEntry: CertificateTemplateEntry,
  logoDataUrl?: string | null,
): Promise<'opened' | 'downloaded'> {
  const bytes = await generateCertificatePdf(record, templateEntry, logoDataUrl);
  const blob = new Blob([new Uint8Array(bytes)], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (opened) {
    trackObjectUrl(url, 120_000);
    return 'opened';
  }
  URL.revokeObjectURL(url);
  triggerBlobDownload(blob, `certificate-${sanitizeFilenameSegment(record.certificateNo)}.pdf`);
  return 'downloaded';
}
