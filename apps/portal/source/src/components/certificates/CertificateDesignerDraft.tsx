import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Popconfirm,
  Segmented,
  Space,
  Tag,
  Typography,
  theme as antdTheme,
  type ThemeConfig,
} from 'antd';
import {
  DownloadOutlined,
  EyeOutlined,
  FilePdfOutlined,
  FormOutlined,
  LayoutOutlined,
  ReloadOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { cloneDeep, type Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { Designer, Form as PdfmeForm, Viewer } from '@pdfme/ui';
import { useTheme } from '../../theme/ThemeProvider';
import {
  CERTIFICATE_PLUGINS,
  clearLocalDraft,
  draftInputs,
  isTemplateDirty,
  loadLocalDraft,
  parseDraft,
  saveLocalDraft,
  type SavedLocalDraft,
} from './pdfmeDraft';
import {
  CERTIFICATE_TEMPLATES,
  getTemplateById,
  type CertificateTemplateCategory,
  type CertificateTemplateEntry,
} from './pdfmeTemplates';

type DesignerMode = 'design' | 'form' | 'preview';
type CategoryFilter = 'All' | CertificateTemplateCategory;

const CATEGORY_FILTERS: CategoryFilter[] = ['All', 'Official pdfme', 'Academic', 'Award', 'Formal'];
const DEFAULT_TEMPLATE_ID = CERTIFICATE_TEMPLATES[0].id;

function downloadBlob(data: Blob, filename: string): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildPdfmeTheme(isDark: boolean): Record<string, unknown> {
  // @pdfme/ui calls structuredClone on options, so theme must be plain JSON only (no algorithm functions).
  const config: ThemeConfig = {
    token: {
      colorPrimary: '#2563eb',
      colorPrimaryBg: isDark ? '#1e293b' : '#eaf2ff',
      colorBgBase: isDark ? '#0f172a' : '#ffffff',
      colorBgContainer: isDark ? '#111827' : '#ffffff',
      colorTextBase: isDark ? '#ededed' : '#172033',
      colorBorder: isDark ? '#334155' : '#d0d5dd',
    },
  };
  return config as unknown as Record<string, unknown>;
}

function TemplateMiniPreview({ entry }: { entry: CertificateTemplateEntry }) {
  const isLandscape = entry.orientation === 'landscape';
  const isDarkBg = entry.backgroundColor.toLowerCase() === '#111827';
  const lineColor = isDarkBg ? 'rgba(255,255,255,0.65)' : 'rgba(17,24,39,0.28)';

  return (
    <div
      aria-hidden="true"
      style={{
        height: 76,
        borderRadius: 6,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: isDarkBg ? '#0b1120' : '#f1f5f9',
        padding: 6,
      }}
    >
      <div
        style={{
          width: isLandscape ? 92 : 48,
          height: isLandscape ? 64 : 64,
          background: entry.backgroundColor,
          border: `2px solid ${entry.accentColor}`,
          boxShadow: `inset 0 0 0 2px ${entry.secondaryColor}`,
          borderRadius: 2,
          padding: '8px 6px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          boxSizing: 'border-box',
        }}
      >
        <div
          style={{
            width: '55%',
            height: 3,
            borderRadius: 1,
            background: entry.accentColor,
          }}
        />
        <div style={{ width: '80%', display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'center' }}>
          <div style={{ width: '75%', height: 4, borderRadius: 1, background: entry.accentColor, opacity: 0.85 }} />
          <div style={{ width: '92%', height: 2, borderRadius: 1, background: lineColor }} />
          <div style={{ width: '68%', height: 2, borderRadius: 1, background: lineColor }} />
        </div>
        <div style={{ width: '85%', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ width: '35%', height: 2, background: entry.secondaryColor }} />
          <div style={{ width: 6, height: 6, border: `1px solid ${entry.accentColor}` }} />
        </div>
      </div>
    </div>
  );
}

/**
 * Full pdfme playground-grade certificate designer & previewer.
 * All templates, shapes, SVGs, QR codes, and fonts operate locally (CSP-safe).
 * Drafts persist locally in the browser and never fabricate official school records.
 */
export default function CertificateDesignerDraft() {
  const { message } = App.useApp();
  const { token } = antdTheme.useToken();
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const containerRef = useRef<HTMLDivElement>(null);
  const designerRef = useRef<Designer | null>(null);
  const formRef = useRef<PdfmeForm | null>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const initialEntry = getTemplateById(DEFAULT_TEMPLATE_ID) ?? CERTIFICATE_TEMPLATES[0];
  const initialTpl = useMemo(() => cloneDeep(initialEntry.template), [initialEntry]);

  const templateRef = useRef<Template>(initialTpl);
  const baselineTemplateRef = useRef<Template>(initialTpl);
  const inputsRef = useRef<Record<string, string>>(draftInputs(initialTpl));

  const [activeTemplateId, setActiveTemplateId] = useState<string>(initialEntry.id);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [mode, setMode] = useState<DesignerMode>('design');
  const [galleryOpen, setGalleryOpen] = useState<boolean>(true);
  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [savedDraft, setSavedDraft] = useState<SavedLocalDraft | null>(() => loadLocalDraft());

  const pdfmeTheme = useMemo(() => buildPdfmeTheme(isDark), [isDark]);

  const filteredTemplates = useMemo(
    () =>
      categoryFilter === 'All'
        ? CERTIFICATE_TEMPLATES
        : CERTIFICATE_TEMPLATES.filter((t) => t.category === categoryFilter),
    [categoryFilter],
  );

  const activeEntry = useMemo(
    () => getTemplateById(activeTemplateId) ?? CERTIFICATE_TEMPLATES[0],
    [activeTemplateId],
  );

  const syncTemplateFromActiveInstance = (): Template => {
    if (designerRef.current) {
      const raw = designerRef.current.getTemplate();
      templateRef.current = cloneDeep(raw);
    }
    return templateRef.current;
  };

  const getValidatedCurrentTemplate = (): Template => {
    const raw = syncTemplateFromActiveInstance();
    return parseDraft(JSON.stringify(raw));
  };

  // Mount/switch @pdfme/ui Designer, Form, or Viewer instance when mode changes.
  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    const currentTemplate = cloneDeep(templateRef.current);
    const currentInputs = [{ ...draftInputs(currentTemplate), ...inputsRef.current }];
    const commonOptions = {
      theme: pdfmeTheme,
      sidebarOpen: true,
    };

    if (mode === 'design') {
      const instance = new Designer({
        domContainer,
        template: currentTemplate,
        plugins: CERTIFICATE_PLUGINS,
        options: commonOptions,
      });
      instance.onChangeTemplate((updated) => {
        templateRef.current = cloneDeep(updated);
        inputsRef.current = { ...draftInputs(updated), ...inputsRef.current };
        setDirty(isTemplateDirty(updated, baselineTemplateRef.current));
      });
      instance.onSaveTemplate((updated) => {
        templateRef.current = cloneDeep(updated);
        const saved = saveLocalDraft(activeTemplateId, updated);
        if (saved) {
          baselineTemplateRef.current = cloneDeep(updated);
          setSavedDraft(saved);
          setDirty(false);
          message.success('Draft saved locally in this browser.');
        } else {
          setError('Could not save draft in browser storage. Use Export JSON to keep a copy.');
        }
      });
      designerRef.current = instance;
      return () => {
        try {
          templateRef.current = cloneDeep(instance.getTemplate());
        } catch {
          // Ignore unmount read errors if pdfme already disposed state.
        }
        instance.destroy();
        designerRef.current = null;
      };
    }

    if (mode === 'form') {
      const instance = new PdfmeForm({
        domContainer,
        template: currentTemplate,
        inputs: currentInputs,
        plugins: CERTIFICATE_PLUGINS,
        options: { theme: pdfmeTheme },
      });
      instance.onChangeInput(({ name, value }) => {
        inputsRef.current = { ...inputsRef.current, [name]: value };
      });
      formRef.current = instance;
      return () => {
        instance.destroy();
        formRef.current = null;
      };
    }

    const instance = new Viewer({
      domContainer,
      template: currentTemplate,
      inputs: currentInputs,
      plugins: CERTIFICATE_PLUGINS,
      options: { theme: pdfmeTheme },
    });
    viewerRef.current = instance;
    return () => {
      instance.destroy();
      viewerRef.current = null;
    };
    // Re-create only when mode or theme changes; template updates use updateTemplate().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pdfmeTheme]);

  const applyTemplateToWorkspace = (nextTemplate: Template, nextTemplateId: string, markClean = true) => {
    const safeClone = cloneDeep(nextTemplate);
    templateRef.current = safeClone;
    if (markClean) {
      baselineTemplateRef.current = cloneDeep(safeClone);
      setDirty(false);
    } else {
      setDirty(isTemplateDirty(safeClone, baselineTemplateRef.current));
    }
    inputsRef.current = draftInputs(safeClone);
    setActiveTemplateId(nextTemplateId);
    setError('');

    if (designerRef.current) {
      designerRef.current.updateTemplate(safeClone);
    } else {
      // Force Form/Viewer to reflect the newly selected template.
      setMode('design');
    }
  };

  const handleSelectGalleryTemplate = (entry: CertificateTemplateEntry) => {
    applyTemplateToWorkspace(entry.template, entry.id, true);
    message.success(`Loaded "${entry.name}".`);
  };

  const handleModeChange = (nextMode: DesignerMode) => {
    try {
      setError('');
      if (mode === 'design' && designerRef.current) {
        const latest = parseDraft(JSON.stringify(designerRef.current.getTemplate()));
        templateRef.current = latest;
        inputsRef.current = { ...draftInputs(latest), ...inputsRef.current };
      }
      setMode(nextMode);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Fix template validation issues before switching modes.');
    }
  };

  const handleSaveDraft = () => {
    try {
      setError('');
      const validated = getValidatedCurrentTemplate();
      const saved = saveLocalDraft(activeTemplateId, validated);
      if (!saved) {
        setError('Browser storage is unavailable. Use Export JSON to save your layout.');
        return;
      }
      baselineTemplateRef.current = cloneDeep(validated);
      setSavedDraft(saved);
      setDirty(false);
      message.success('Draft saved locally in this browser.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the draft.');
    }
  };

  const handleRestoreSavedDraft = () => {
    if (!savedDraft) return;
    applyTemplateToWorkspace(savedDraft.template, savedDraft.templateId, true);
    message.success('Restored locally saved draft.');
  };

  const handleClearSavedDraft = () => {
    clearLocalDraft();
    setSavedDraft(null);
    message.info('Removed locally saved draft.');
  };

  const handleExportJson = () => {
    try {
      setError('');
      const validated = getValidatedCurrentTemplate();
      const filename = `${activeTemplateId}-layout.json`;
      downloadBlob(new Blob([JSON.stringify(validated, null, 2)], { type: 'application/json' }), filename);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The draft could not be exported.');
    }
  };

  const handleImportJson = async (file?: File) => {
    if (!file) return;
    try {
      setError('');
      if (file.size > 500_000) {
        throw new Error('The draft file is too large (maximum 500 KB).');
      }
      const parsed = parseDraft(await file.text());
      applyTemplateToWorkspace(parsed, activeTemplateId, false);
      setDirty(true);
      message.success(`Imported "${file.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The draft file could not be imported.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResetTemplate = () => {
    applyTemplateToWorkspace(activeEntry.template, activeEntry.id, true);
    message.info(`Reset to "${activeEntry.name}".`);
  };

  const handleGeneratePdf = async () => {
    try {
      setBusy(true);
      setError('');
      const validated = getValidatedCurrentTemplate();
      const inputs = [{ ...draftInputs(validated), ...inputsRef.current }];
      const bytes = await generate({
        template: validated,
        inputs,
        plugins: CERTIFICATE_PLUGINS,
      });
      downloadBlob(
        new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }),
        `${activeTemplateId}-proof.pdf`,
      );
      message.success('Generated PDF proof.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not generate PDF.');
    } finally {
      setBusy(false);
    }
  };

  const canvasBg = isDark ? '#0b1120' : '#f1f5f9';

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Alert
        type="info"
        showIcon
        message="Local pdfme certificate designer (CSP-safe)"
        description="Includes all 4 official pdfme playground certificate styles plus school-ready portrait and landscape layouts. Drafts save only in this browser and do not create or alter official certificates. Placeholder labels are shown instead of student data."
      />

      {error && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => setError('')}
          message="Could not process the certificate layout"
          description={error}
        />
      )}

      {/* Template Gallery */}
      <Card
        size="small"
        title={
          <Space wrap size="small">
            <LayoutOutlined />
            <span>Template Gallery</span>
            <Tag color="blue">{CERTIFICATE_TEMPLATES.length} templates</Tag>
            {dirty && <Badge status="warning" text="Unsaved changes" />}
          </Space>
        }
        extra={
          <Space wrap size="small">
            <Segmented<CategoryFilter>
              size="small"
              value={categoryFilter}
              onChange={(val) => setCategoryFilter(val)}
              options={CATEGORY_FILTERS}
            />
            <Button size="small" type="text" onClick={() => setGalleryOpen((open) => !open)}>
              {galleryOpen ? 'Hide gallery' : 'Show gallery'}
            </Button>
          </Space>
        }
        styles={{
          body: galleryOpen
            ? {
                padding: 12,
                background: token.colorBgLayout,
              }
            : { display: 'none' },
        }}
      >
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
            gap: 12,
          }}
        >
          {filteredTemplates.map((entry) => {
            const isActive = entry.id === activeTemplateId;
            const cardBody = (
              <div
                role="button"
                tabIndex={0}
                aria-pressed={isActive}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === ' ') && (!dirty || isActive)) {
                    e.preventDefault();
                    handleSelectGalleryTemplate(entry);
                  }
                }}
                onClick={() => {
                  if (!dirty || isActive) handleSelectGalleryTemplate(entry);
                }}
                style={{
                  border: `1.5px solid ${isActive ? token.colorPrimary : token.colorBorderSecondary}`,
                  borderRadius: 10,
                  padding: 10,
                  background: token.colorBgContainer,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                  transition: 'border-color 0.15s ease, box-shadow 0.15s ease',
                  boxShadow: isActive ? `0 0 0 2px ${isDark ? 'rgba(37,99,235,0.35)' : 'rgba(37,99,235,0.16)'}` : 'none',
                }}
              >
                <TemplateMiniPreview entry={entry} />
                <Space direction="vertical" size={4} style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                    <Typography.Text strong style={{ fontSize: 13, lineHeight: 1.3 }}>
                      {entry.name}
                    </Typography.Text>
                    {isActive && <Tag color="blue" style={{ marginInlineEnd: 0 }}>Active</Tag>}
                  </div>
                  <Space size={[4, 4]} wrap>
                    <Tag style={{ marginInlineEnd: 0, fontSize: 11 }}>{entry.category}</Tag>
                    <Tag color={entry.orientation === 'landscape' ? 'geekblue' : 'purple'} style={{ marginInlineEnd: 0, fontSize: 11 }}>
                      {entry.orientation === 'landscape' ? 'A4 Landscape' : 'A4 Portrait'}
                    </Tag>
                  </Space>
                  <Typography.Text type="secondary" style={{ fontSize: 11.5, lineHeight: 1.35 }}>
                    {entry.description}
                  </Typography.Text>
                </Space>
              </div>
            );

            if (dirty && !isActive) {
              return (
                <Popconfirm
                  key={entry.id}
                  title={`Switch to "${entry.name}"?`}
                  description="You have unsaved changes. Save draft or Export JSON first if you want to keep them."
                  okText="Switch"
                  cancelText="Cancel"
                  onConfirm={() => handleSelectGalleryTemplate(entry)}
                >
                  {cardBody}
                </Popconfirm>
              );
            }
            return <div key={entry.id}>{cardBody}</div>;
          })}
        </div>
      </Card>

      {/* Toolbar */}
      <Card size="small" styles={{ body: { padding: '10px 14px' } }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <Space wrap size="small">
            <Segmented<DesignerMode>
              value={mode}
              onChange={(val) => handleModeChange(val)}
              options={[
                { value: 'design', label: 'Design', icon: <LayoutOutlined /> },
                { value: 'form', label: 'Form', icon: <FormOutlined /> },
                { value: 'preview', label: 'Preview', icon: <EyeOutlined /> },
              ]}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {activeEntry.name} ({activeEntry.source})
            </Typography.Text>
          </Space>

          <Space wrap size="small">
            <Button icon={<SaveOutlined />} onClick={handleSaveDraft}>
              Save draft
            </Button>
            {savedDraft && (
              <>
                <Popconfirm
                  title="Restore saved draft?"
                  description={`Saved ${new Date(savedDraft.savedAt).toLocaleString()}.`}
                  onConfirm={handleRestoreSavedDraft}
                >
                  <Button size="small">Restore saved</Button>
                </Popconfirm>
                <Popconfirm
                  title="Remove locally saved draft?"
                  onConfirm={handleClearSavedDraft}
                >
                  <Button size="small" danger type="text">
                    Clear saved
                  </Button>
                </Popconfirm>
              </>
            )}
            <Popconfirm
              title="Reset to template default?"
              description="Export or save your draft first if you want to keep current edits."
              onConfirm={handleResetTemplate}
              disabled={!dirty}
            >
              <Button icon={<ReloadOutlined />} onClick={() => !dirty && handleResetTemplate()}>
                Reset template
              </Button>
            </Popconfirm>
            <Button icon={<UploadOutlined />} onClick={() => fileInputRef.current?.click()}>
              Import JSON
            </Button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => void handleImportJson(e.target.files?.[0])}
            />
            <Button icon={<DownloadOutlined />} onClick={handleExportJson}>
              Export JSON
            </Button>
            <Button
              type="primary"
              icon={<FilePdfOutlined />}
              loading={busy}
              onClick={() => void handleGeneratePdf()}
            >
              Generate PDF
            </Button>
          </Space>
        </div>
      </Card>

      {/* Canvas Container */}
      <Card
        styles={{
          body: {
            padding: 0,
            overflow: 'hidden',
            background: canvasBg,
            borderRadius: token.borderRadiusLG,
          },
        }}
      >
        <div
          ref={containerRef}
          style={{
            height: 760,
            minWidth: 0,
            width: '100%',
            background: canvasBg,
          }}
          aria-label={
            mode === 'design'
              ? 'Certificate layout designer'
              : mode === 'form'
                ? 'Certificate placeholder form'
                : 'Certificate preview viewer'
          }
        />
      </Card>
    </Space>
  );
}
