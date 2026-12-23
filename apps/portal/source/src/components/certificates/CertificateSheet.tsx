import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, App, Button, Card, Descriptions, Segmented, Space, Tag, Typography, theme as antdTheme } from 'antd';
import { DownloadOutlined, PrinterOutlined } from '@ant-design/icons';
import { cloneDeep, type Schema, type Template } from '@pdfme/common';
import { Form as PdfmeForm } from '@pdfme/ui';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../services/api';
import { fetchLogoDataUrl } from '../../utils/schoolLogo';
import {
  CERTIFICATE_PLUGINS,
  mapCertificateRecordToPdfmeInputs,
  resolveTemplateId,
  type CertificateRecordLike,
} from './pdfmeDraft';
import {
  CERTIFICATE_TEMPLATES,
  getTemplateById,
  mergeCertificateTemplates,
  type CertificateTemplateCategory,
  type CertificateTemplateEntry,
  type SavedCertificateDesignDto,
} from './pdfmeTemplates';

export type CertificateRecord = CertificateRecordLike;

type CategoryFilter = 'All' | CertificateTemplateCategory;

const CATEGORY_FILTERS: readonly CategoryFilter[] = ['All', 'Official pdfme', 'Academic', 'Award', 'Formal', 'Custom'];
const SHAPE_SCHEMA_TYPES = new Set<string>(['rectangle', 'line', 'ellipse']);

export function isVoidCertificate(record: CertificateRecord | null | undefined): boolean {
  return record?.status === 'void';
}

export function formatVoidLabel(record: CertificateRecord): string {
  const reason = typeof record.voidReason === 'string' ? record.voidReason.trim() : '';
  return reason ? `VOID — ${reason}` : 'VOID';
}

export function buildPdfmePreviewTheme(isDark: boolean): Record<string, unknown> {
  // @pdfme/ui calls structuredClone on options; keep theme strictly plain JSON.
  return {
    token: {
      colorPrimary: '#2563eb',
      colorPrimaryBg: isDark ? '#1e293b' : '#eaf2ff',
      colorBgBase: isDark ? '#0f172a' : '#ffffff',
      colorBgContainer: isDark ? '#111827' : '#ffffff',
      colorTextBase: isDark ? '#ededed' : '#172033',
      colorBorder: isDark ? '#334155' : '#d0d5dd',
    },
  };
}

/**
 * Prepares a read-only pdfme Template and matching input map for an issued
 * certificate record. Values are baked into schema.content with readOnly=true
 * so both @pdfme/ui Form preview and @pdfme/generator PDF output render the
 * exact immutable snapshot, including non-removable VOID markings.
 */
export function buildIssuedCertificatePayload(
  record: CertificateRecord,
  template: Template,
  logoDataUrl?: string | null,
): { template: Template; inputs: Record<string, string> } {
  const cloned = cloneDeep(template);
  const inputs = mapCertificateRecordToPdfmeInputs(record, cloned, logoDataUrl);
  const base = cloned.basePdf as { width: number; height: number };

  for (const pageSchemas of cloned.schemas) {
    for (const schema of pageSchemas) {
      const s = schema as Schema & { content?: string; readOnly?: boolean };
      s.readOnly = true;
      if (
        !SHAPE_SCHEMA_TYPES.has(s.type) &&
        s.type !== 'table' &&
        Object.prototype.hasOwnProperty.call(inputs, s.name)
      ) {
        s.content = inputs[s.name];
      }
    }
  }

  if (isVoidCertificate(record)) {
    const voidLabel = formatVoidLabel(record);
    const page = cloned.schemas[0] ?? [];
    const bannerWidth = Math.max(40, base.width - 24);
    const bannerX = (base.width - bannerWidth) / 2;
    const bannerY = Math.max(6, Math.round(base.height * 0.035));
    const watermarkWidth = Math.min(140, Math.max(60, base.width - 24));

    const voidSchemas: Schema[] = [
      {
        name: '__voidBannerBg',
        type: 'rectangle',
        position: { x: bannerX, y: bannerY },
        width: bannerWidth,
        height: 14,
        rotate: 0,
        opacity: 0.94,
        borderWidth: 1.2,
        borderColor: '#b91c1c',
        color: '#fef2f2',
        radius: 1,
        readOnly: true,
      } as Schema,
      {
        name: '__voidBannerText',
        type: 'text',
        content: voidLabel,
        position: { x: bannerX + 3, y: bannerY + 1 },
        width: bannerWidth - 6,
        height: 12,
        alignment: 'center',
        verticalAlignment: 'middle',
        fontSize: 11,
        fontColor: '#991b1b',
        lineHeight: 1.2,
        readOnly: true,
      } as Schema,
      {
        name: '__voidWatermark',
        type: 'text',
        content: 'VOID',
        position: { x: (base.width - watermarkWidth) / 2, y: (base.height - 46) / 2 },
        width: watermarkWidth,
        height: 46,
        rotate: 335,
        alignment: 'center',
        verticalAlignment: 'middle',
        fontSize: 56,
        fontColor: '#b91c1c',
        opacity: 0.16,
        lineHeight: 1,
        readOnly: true,
      } as Schema,
    ];

    page.push(...voidSchemas);
    cloned.schemas[0] = page;
    inputs.__voidBannerBg = '';
    inputs.__voidBannerText = voidLabel;
    inputs.__voidWatermark = 'VOID';
  }

  return { template: cloned, inputs };
}

function CertificateTemplateMiniPreview({ entry }: { entry: CertificateTemplateEntry }) {
  const isLandscape = entry.orientation === 'landscape';
  const isDarkBg = entry.backgroundColor.toLowerCase() === '#111827';
  const lineColor = isDarkBg ? 'rgba(255,255,255,0.65)' : 'rgba(17,24,39,0.28)';

  return (
    <div
      aria-hidden="true"
      style={{
        height: 62,
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: isDarkBg ? '#0b1120' : '#f1f5f9',
        padding: 4,
      }}
    >
      <div
        style={{
          width: isLandscape ? 78 : 40,
          height: 52,
          background: entry.backgroundColor,
          border: `2px solid ${entry.accentColor}`,
          boxShadow: `inset 0 0 0 2px ${entry.secondaryColor}`,
          borderRadius: 2,
          padding: '6px 5px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          boxSizing: 'border-box',
        }}
      >
        <div style={{ width: '55%', height: 2.5, borderRadius: 1, background: entry.accentColor }} />
        <div style={{ width: '82%', display: 'flex', flexDirection: 'column', gap: 2.5, alignItems: 'center' }}>
          <div style={{ width: '74%', height: 3.5, borderRadius: 1, background: entry.accentColor, opacity: 0.85 }} />
          <div style={{ width: '92%', height: 2, borderRadius: 1, background: lineColor }} />
          <div style={{ width: '66%', height: 2, borderRadius: 1, background: lineColor }} />
        </div>
        <div style={{ width: '85%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ width: '35%', height: 2, background: entry.secondaryColor }} />
          <div style={{ width: 5, height: 5, border: `1px solid ${entry.accentColor}` }} />
        </div>
      </div>
    </div>
  );
}

export function CertificateTemplateGallery({
  selectedId,
  onSelect,
  templates = CERTIFICATE_TEMPLATES,
}: {
  selectedId: string;
  onSelect: (templateId: string) => void;
  templates?: readonly CertificateTemplateEntry[];
}) {
  const { token } = antdTheme.useToken();
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');

  const visibleTemplates = useMemo(
    () =>
      categoryFilter === 'All'
        ? templates
        : templates.filter((entry) => entry.category === categoryFilter),
    [categoryFilter, templates],
  );

  return (
    <Card
      size="small"
      title={`Choose a pdfme design (${visibleTemplates.length} of ${templates.length})`}
      extra={
        <Segmented
          size="small"
          aria-label="Filter certificate designs by category"
          options={CATEGORY_FILTERS.map((category) => ({ label: category, value: category }))}
          value={categoryFilter}
          onChange={(value) => setCategoryFilter(value as CategoryFilter)}
        />
      }
    >
      <div
        role="group"
        aria-label="Certificate design gallery"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(175px, 1fr))',
          gap: 10,
        }}
      >
        {visibleTemplates.map((entry) => {
          const isSelected = entry.id === selectedId;
          return (
            <button
              key={entry.id}
              type="button"
              aria-pressed={isSelected}
              data-template-option={entry.id}
              onClick={() => onSelect(entry.id)}
              style={{
                appearance: 'none',
                textAlign: 'left',
                cursor: 'pointer',
                width: '100%',
                borderRadius: 8,
                padding: 8,
                background: isSelected ? token.colorPrimaryBg : token.colorBgContainer,
                border: `${isSelected ? 2 : 1}px solid ${isSelected ? token.colorPrimary : token.colorBorder}`,
                color: token.colorText,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                transition: 'border-color 0.15s ease, background 0.15s ease',
              }}
            >
              <CertificateTemplateMiniPreview entry={entry} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                <Typography.Text strong ellipsis style={{ fontSize: 12 }}>
                  {entry.name}
                </Typography.Text>
              </div>
              <Space size={4} wrap>
                <Tag color={entry.orientation === 'landscape' ? 'blue' : 'purple'} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                  {entry.orientation === 'landscape' ? 'Landscape' : 'Portrait'}
                </Tag>
                <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{entry.category}</Tag>
                {entry.isOverride && (
                  <Tag color="gold" style={{ marginInlineEnd: 0, fontSize: 11 }}>Customized</Tag>
                )}
              </Space>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * Renders an issued certificate via @pdfme/ui Form in strictly read-only mode
 * (zero iframe / object URL usage so default-src 'self' CSP stays intact),
 * paired with a permanent VOID banner when applicable and the exact frozen
 * snapshot wording so long text is never silently lost.
 */
export function CertificateSheet({
  record,
  templateEntry,
  logoDataUrl,
  isDark = false,
}: {
  record: CertificateRecord;
  templateEntry: CertificateTemplateEntry;
  logoDataUrl?: string | null;
  isDark?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [previewError, setPreviewError] = useState<string>('');

  const payload = useMemo(
    () => buildIssuedCertificatePayload(record, templateEntry.template, logoDataUrl),
    [record, templateEntry, logoDataUrl],
  );
  const pdfmeTheme = useMemo(() => buildPdfmePreviewTheme(isDark), [isDark]);
  const voided = isVoidCertificate(record);
  const voidLabel = voided ? formatVoidLabel(record) : '';
  const hasLongBody = (record.bodyContent?.length ?? 0) > 450;

  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    let instance: PdfmeForm | null = null;
    try {
      setPreviewError('');
      instance = new PdfmeForm({
        domContainer,
        template: payload.template,
        inputs: [payload.inputs],
        plugins: CERTIFICATE_PLUGINS,
        options: { theme: pdfmeTheme },
      });
    } catch {
      setPreviewError('Interactive pdfme preview could not initialize in this browser. Use Download PDF or inspect the frozen wording below.');
    }

    return () => {
      try {
        instance?.destroy();
      } catch {
        // Ignore cleanup errors from partially initialized preview containers.
      }
    };
  }, [payload, pdfmeTheme]);

  return (
    <article
      data-template-id={templateEntry.id}
      data-orientation={templateEntry.orientation}
      style={{ display: 'flex', flexDirection: 'column', gap: 16, width: '100%' }}
    >
      {voided && (
        <Alert
          type="error"
          showIcon
          role="alert"
          data-testid="void-banner"
          message={voidLabel}
          description="This certificate has been voided and is retained for audit only. Both the preview and exported PDF carry a permanent VOID stamp."
        />
      )}

      {hasLongBody && (
        <Alert
          type="info"
          showIcon
          message="Long certificate wording detected"
          description="If lines look compact in a single-page landscape layout, try a Portrait template or review the complete frozen wording panel below."
        />
      )}

      {previewError && <Alert type="warning" showIcon message={previewError} />}

      <div
        data-testid="pdfme-preview-frame"
        style={{
          position: 'relative',
          width: '100%',
          minHeight: templateEntry.orientation === 'landscape' ? 460 : 620,
          borderRadius: 8,
          overflow: 'auto',
          border: `1px solid ${isDark ? '#334155' : '#d0d5dd'}`,
          background: isDark ? '#0b1120' : '#f1f5f9',
        }}
      >
        <div
          ref={containerRef}
          aria-label={`${templateEntry.name} certificate preview`}
          style={{ width: '100%', minHeight: templateEntry.orientation === 'landscape' ? 460 : 620 }}
        />
      </div>

      <Card size="small" title="Issued snapshot record (frozen wording)" data-testid="certificate-snapshot-summary">
        <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} bordered>
          <Descriptions.Item label="School">
            {record.schoolName || '—'}
            {record.schoolAddress && (
              <>
                <br />
                {record.schoolAddress}
              </>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="Document title">{record.headerTitle || '—'}</Descriptions.Item>
          <Descriptions.Item label="Certificate number">{record.certificateNo || '—'}</Descriptions.Item>
          <Descriptions.Item label="Student">{record.studentName || '—'}</Descriptions.Item>
          <Descriptions.Item label="Class">{record.className || '—'}</Descriptions.Item>
          <Descriptions.Item label="Issue date">{record.issueDate || '—'}</Descriptions.Item>
          <Descriptions.Item label="Status">
            {voided ? <Tag color="error">{voidLabel}</Tag> : <Tag color="success">{record.status || 'issued'}</Tag>}
          </Descriptions.Item>
          <Descriptions.Item label="Signatory (left)">{record.footerLeft || '—'}</Descriptions.Item>
          <Descriptions.Item label="Signatory (right)">{record.footerRight || '—'}</Descriptions.Item>
        </Descriptions>
        <div style={{ marginTop: 12 }}>
          <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 4 }}>
            Approved wording
          </Typography.Text>
          <div
            data-testid="certificate-body-text"
            style={{
              whiteSpace: 'pre-wrap',
              overflowWrap: 'anywhere',
              padding: 12,
              borderRadius: 6,
              border: `1px solid ${isDark ? '#334155' : '#e5e7eb'}`,
              background: isDark ? '#0f172a' : '#fafafa',
            }}
          >
            {record.bodyContent || '—'}
          </div>
        </div>
      </Card>
    </article>
  );
}

/**
 * Self-contained lazy-loaded print workspace so CertificateManagementPages
 * never pulls @pdfme/* packages into the portal's eager main entry bundle.
 */
export function CertificatePrintWorkspace({
  record,
  designParam,
  onSelectDesign,
  onError,
  isDark = false,
}: {
  record?: CertificateRecord;
  designParam: string | null;
  onSelectDesign: (templateId: string) => void;
  onError: (msg: string) => void;
  isDark?: boolean;
}) {
  const { message } = App.useApp();
  const { schoolLogo } = useAuth();
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [savedDesigns, setSavedDesigns] = useState<SavedCertificateDesignDto[]>([]);
  const [busyAction, setBusyAction] = useState<'download' | 'print' | null>(null);
  const disposeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    let cancelled = false;
    void apiClient
      .get('/api/admin/certificate-designs')
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res?.data?.data) ? (res.data.data as SavedCertificateDesignDto[]) : [];
        setSavedDesigns(rows);
      })
      .catch(() => {
        if (!cancelled) setSavedDesigns([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!schoolLogo) {
      setLogoDataUrl(null);
      return () => {
        cancelled = true;
      };
    }
    void fetchLogoDataUrl(schoolLogo)
      .then((dataUrl) => {
        if (!cancelled) setLogoDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setLogoDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [schoolLogo]);

  useEffect(() => () => {
    disposeRef.current?.();
  }, []);

  const allTemplates = useMemo(
    () => mergeCertificateTemplates(CERTIFICATE_TEMPLATES, savedDesigns),
    [savedDesigns],
  );

  const trimmedParam = typeof designParam === 'string' ? designParam.trim() : '';
  const directMatch = trimmedParam ? allTemplates.find((t) => t.id === trimmedParam) : undefined;
  const resolvedDesignId = directMatch ? directMatch.id : resolveTemplateId(designParam);
  const templateEntry =
    directMatch ??
    allTemplates.find((t) => t.id === resolvedDesignId) ??
    getTemplateById(resolvedDesignId) ??
    allTemplates[0] ??
    CERTIFICATE_TEMPLATES[0];
  const canExport = Boolean(record?.bodyContent?.trim());

  const handleDownload = async () => {
    if (!record) return;
    try {
      setBusyAction('download');
      onError('');
      const mod = await import('./printCertificate');
      disposeRef.current = mod.disposeCertificatePrint;
      await mod.downloadCertificatePdf(record, templateEntry, logoDataUrl);
      message.success('PDF downloaded.');
    } catch (e: any) {
      onError(e.message || 'PDF generation failed. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenForPrint = async () => {
    if (!record) return;
    try {
      setBusyAction('print');
      onError('');
      const mod = await import('./printCertificate');
      disposeRef.current = mod.disposeCertificatePrint;
      const result = await mod.openCertificatePdfForPrint(record, templateEntry, logoDataUrl);
      if (result === 'downloaded') {
        message.info('Popup was blocked, so the PDF was downloaded instead.');
      }
    } catch (e: any) {
      onError(e.message || 'PDF printing could not start. Please try again.');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <CertificateTemplateGallery
        selectedId={templateEntry.id}
        onSelect={onSelectDesign}
        templates={allTemplates}
      />

      {!canExport && record && (
        <Alert
          type="warning"
          showIcon
          message="Certificate wording is missing"
          description="Update the school-approved template and issue a corrected certificate. A design adds layout, not certificate wording."
        />
      )}

      <Space wrap>
        <Button
          type="primary"
          icon={<DownloadOutlined />}
          loading={busyAction === 'download'}
          disabled={!canExport || busyAction !== null}
          onClick={handleDownload}
        >
          Download PDF
        </Button>
        <Button
          icon={<PrinterOutlined />}
          loading={busyAction === 'print'}
          disabled={!canExport || busyAction !== null}
          onClick={handleOpenForPrint}
        >
          Open PDF to print
        </Button>
        <Typography.Text type="secondary">
          Generates an A4 {templateEntry.orientation} PDF using pdfme ({templateEntry.name}).
        </Typography.Text>
      </Space>

      {record && (
        <CertificateSheet
          record={record}
          templateEntry={templateEntry}
          logoDataUrl={logoDataUrl}
          isDark={isDark}
        />
      )}
    </Space>
  );
}

export default CertificatePrintWorkspace;
