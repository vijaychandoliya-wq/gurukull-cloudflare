import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App,
  Badge,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Segmented,
  Select,
  Space,
  Tag,
  Typography,
  theme as antdTheme,
  type ThemeConfig,
} from 'antd';
import {
  DeleteOutlined,
  DownloadOutlined,
  EyeOutlined,
  FilePdfOutlined,
  FormOutlined,
  LayoutOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { cloneDeep, type Schema, type Template } from '@pdfme/common';
import { generate } from '@pdfme/generator';
import { Designer, Form as PdfmeForm } from '@pdfme/ui';
import { useTheme } from '../../theme/ThemeProvider';
import { useAuth } from '../../context/AuthContext';
import { apiClient } from '../../services/api';
import { fetchLogoDataUrl } from '../../utils/schoolLogo';
import {
  CERTIFICATE_PLUGINS,
  DEFAULT_TEMPLATE_ID,
  applySchoolLogoToTemplate,
  clearLocalDraft,
  draftInputs,
  isTemplateDirty,
  loadLocalDraft,
  parseDraft,
  reconcileDraftInputs,
  saveLocalDraft,
  stripInjectedSchoolLogo,
  type SavedLocalDraft,
} from './pdfmeDraft';
import {
  CERTIFICATE_TEMPLATES,
  buildBlankStarterTemplate,
  getTemplateById,
  mergeCertificateTemplates,
  type CertificateTemplateCategory,
  type CertificateTemplateEntry,
  type SavedCertificateDesignDto,
} from './pdfmeTemplates';

type DesignerMode = 'design' | 'form' | 'preview';
type CategoryFilter = 'All' | CertificateTemplateCategory;

const CATEGORY_FILTERS: CategoryFilter[] = ['All', 'Official pdfme', 'Academic', 'Award', 'Formal', 'Custom'];
const DESIGN_CATEGORIES: CertificateTemplateCategory[] = ['Custom', 'Official pdfme', 'Academic', 'Award', 'Formal'];
const IMPORTED_TEMPLATE_ID = 'imported';

function extractOrientation(template: Template): 'landscape' | 'portrait' {
  const base = template.basePdf as { width?: number; height?: number } | undefined;
  if (base && typeof base.width === 'number' && typeof base.height === 'number') {
    return base.width >= base.height ? 'landscape' : 'portrait';
  }
  return 'landscape';
}

function generateCustomDesignKey(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `custom-${slug || 'design'}-${rand}`;
}

function extractApiError(err: unknown, fallback: string): string {
  const anyErr = err as { response?: { data?: { error?: string; message?: string } }; message?: string };
  return anyErr?.response?.data?.error || anyErr?.response?.data?.message || anyErr?.message || fallback;
}

function hasCustomSchoolLogo(template: Template, injectedLogo: string | null): boolean {
  const logoField = template.schemas.flat().find((f) => f.type === 'image' && f.name === 'schoolLogo') as
    | (Schema & { content?: unknown })
    | undefined;
  const content = typeof logoField?.content === 'string' ? logoField.content.trim() : '';
  return content.length > 0 && content !== (injectedLogo ?? '');
}

function toReadOnlyPreviewTemplate(template: Template, inputs: Record<string, string>): Template {
  const cloned = cloneDeep(template);
  cloned.schemas = cloned.schemas.map((page) =>
    page.map((field) => {
      const f = field as Schema & { content?: unknown };
      if (f.type === 'table') {
        return { ...f, readOnly: true } as Schema;
      }
      const hasValue = Object.prototype.hasOwnProperty.call(inputs, f.name);
      return {
        ...f,
        readOnly: true,
        content: hasValue ? inputs[f.name] : typeof f.content === 'string' ? f.content : '',
      } as Schema;
    }),
  );
  return cloned;
}

function downloadBlob(data: Blob, filename: string): void {
  const url = URL.createObjectURL(data);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildPdfmeTheme(isDark: boolean): Record<string, unknown> {
  // @pdfme/ui calls structuredClone on options; keep theme plain JSON (no algorithm fns, v2).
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
  const { schoolLogo } = useAuth();
  const isDark = resolvedTheme === 'dark';

  const containerRef = useRef<HTMLDivElement>(null);
  const designerRef = useRef<Designer | null>(null);
  const formRef = useRef<PdfmeForm | null>(null);
  const previewRef = useRef<PdfmeForm | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoDataUrlRef = useRef<string | null>(null);

  const initialEntry = getTemplateById(DEFAULT_TEMPLATE_ID) ?? CERTIFICATE_TEMPLATES[0];
  const initialTpl = useMemo(() => cloneDeep(initialEntry.template), [initialEntry]);

  const templateRef = useRef<Template>(initialTpl);
  const baselineTemplateRef = useRef<Template>(initialTpl);
  const inputsRef = useRef<Record<string, string>>(draftInputs(initialTpl));
  const activeTemplateIdRef = useRef<string>(initialEntry.id);

  const [activeTemplateId, setActiveTemplateId] = useState<string>(initialEntry.id);
  const [templateVersion, setTemplateVersion] = useState<number>(0);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('All');
  const [mode, setMode] = useState<DesignerMode>('design');
  const modeRef = useRef<DesignerMode>('design');
  const [galleryOpen, setGalleryOpen] = useState<boolean>(true);
  const [dirty, setDirty] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [savingDesign, setSavingDesign] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [savedDraft, setSavedDraft] = useState<SavedLocalDraft | null>(() => loadLocalDraft());
  const [savedDesigns, setSavedDesigns] = useState<SavedCertificateDesignDto[]>([]);
  const [newDesignModalOpen, setNewDesignModalOpen] = useState<boolean>(false);
  const [saveAsModalOpen, setSaveAsModalOpen] = useState<boolean>(false);
  const [newDesignForm] = Form.useForm<{
    name: string;
    category: CertificateTemplateCategory;
    orientation: 'landscape' | 'portrait';
    includeLogo: boolean;
  }>();
  const [saveAsForm] = Form.useForm<{
    name: string;
    category: CertificateTemplateCategory;
  }>();

  const pdfmeTheme = useMemo(() => buildPdfmeTheme(isDark), [isDark]);

  const allTemplates = useMemo(
    () => mergeCertificateTemplates(CERTIFICATE_TEMPLATES, savedDesigns),
    [savedDesigns],
  );

  const filteredTemplates = useMemo(
    () =>
      categoryFilter === 'All'
        ? allTemplates
        : allTemplates.filter((t) => t.category === categoryFilter),
    [categoryFilter, allTemplates],
  );

  const activeEntry = useMemo(
    () =>
      activeTemplateId === IMPORTED_TEMPLATE_ID
        ? undefined
        : allTemplates.find((t) => t.id === activeTemplateId) ?? getTemplateById(activeTemplateId),
    [activeTemplateId, allTemplates],
  );

  const fetchSavedDesigns = async (): Promise<SavedCertificateDesignDto[]> => {
    const res = await apiClient.get('/api/admin/certificate-designs');
    const rows = Array.isArray(res?.data?.data) ? (res.data.data as SavedCertificateDesignDto[]) : [];
    setSavedDesigns(rows);
    return rows;
  };

  useEffect(() => {
    let cancelled = false;
    void apiClient
      .get('/api/admin/certificate-designs')
      .then((res) => {
        if (cancelled) return;
        const rows = Array.isArray(res?.data?.data) ? (res.data.data as SavedCertificateDesignDto[]) : [];
        setSavedDesigns(rows);
        const override = rows.find((r) => r.key === activeTemplateIdRef.current && r.template);
        if (override && !dirty) {
          applyTemplateToWorkspace(override.template, override.key, true);
        }
      })
      .catch(() => {
        // Keep built-in templates available if API cannot be reached.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    activeTemplateIdRef.current = activeTemplateId;
  }, [activeTemplateId]);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  // Seed uploaded school logo into Design, Form, Preview, and Generate PDF without marking drafts dirty.
  useEffect(() => {
    let cancelled = false;
    const applyLoadedLogo = (dataUrl: string | null) => {
      if (cancelled) return;
      const prevInjected = logoDataUrlRef.current;
      if (prevInjected === dataUrl) return;
      logoDataUrlRef.current = dataUrl;

      const currentRaw = designerRef.current ? designerRef.current.getTemplate() : templateRef.current;
      if (hasCustomSchoolLogo(currentRaw, prevInjected)) return;

      const clean = stripInjectedSchoolLogo(currentRaw, prevInjected);
      const nextTemplate = applySchoolLogoToTemplate(clean, dataUrl);
      templateRef.current = nextTemplate;
      inputsRef.current = { ...inputsRef.current, schoolLogo: dataUrl ?? '' };

      if (modeRef.current === 'design' && designerRef.current) {
        designerRef.current.updateTemplate(nextTemplate);
      } else {
        setTemplateVersion((v) => v + 1);
      }
    };

    if (!schoolLogo) {
      applyLoadedLogo(null);
      return () => {
        cancelled = true;
      };
    }

    void fetchLogoDataUrl(schoolLogo)
      .then(applyLoadedLogo)
      .catch(() => applyLoadedLogo(null));

    return () => {
      cancelled = true;
    };
  }, [schoolLogo]);

  const syncTemplateFromActiveInstance = (): Template => {
    if (designerRef.current) {
      const prevTemplate = templateRef.current;
      const raw = designerRef.current.getTemplate();
      inputsRef.current = reconcileDraftInputs(prevTemplate, raw, inputsRef.current);
      templateRef.current = cloneDeep(raw);
    }
    return templateRef.current;
  };

  const getValidatedCurrentTemplate = (): Template => {
    const raw = syncTemplateFromActiveInstance();
    const portable = stripInjectedSchoolLogo(raw, logoDataUrlRef.current);
    return parseDraft(JSON.stringify(portable));
  };

  // Mount/switch @pdfme/ui Designer or Form (editable / read-only preview) instance when mode changes.
  useEffect(() => {
    const domContainer = containerRef.current;
    if (!domContainer) return;

    const currentTemplate = cloneDeep(templateRef.current);
    const mergedInputs = { ...draftInputs(currentTemplate), ...inputsRef.current };
    const currentInputs = [mergedInputs];
    const commonOptions = {
      theme: pdfmeTheme,
      sidebarOpen: typeof window === 'undefined' ? true : window.innerWidth >= 960,
    };

    if (mode === 'design') {
      const instance = new Designer({
        domContainer,
        template: currentTemplate,
        plugins: CERTIFICATE_PLUGINS,
        options: commonOptions,
      });
      instance.onChangeTemplate((updated) => {
        inputsRef.current = reconcileDraftInputs(templateRef.current, updated, inputsRef.current);
        templateRef.current = cloneDeep(updated);
        const portable = stripInjectedSchoolLogo(updated, logoDataUrlRef.current);
        setDirty(isTemplateDirty(portable, baselineTemplateRef.current));
      });
      instance.onSaveTemplate((updated) => {
        inputsRef.current = reconcileDraftInputs(templateRef.current, updated, inputsRef.current);
        templateRef.current = cloneDeep(updated);
        const portable = stripInjectedSchoolLogo(updated, logoDataUrlRef.current);
        const saved = saveLocalDraft(activeTemplateIdRef.current, portable);
        if (saved) {
          baselineTemplateRef.current = cloneDeep(portable);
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
          const latest = instance.getTemplate();
          inputsRef.current = reconcileDraftInputs(templateRef.current, latest, inputsRef.current);
          templateRef.current = cloneDeep(latest);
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

    // Read-only Preview via PdfmeForm (avoids deprecated @pdfme/ui Viewer warning).
    const instance = new PdfmeForm({
      domContainer,
      template: toReadOnlyPreviewTemplate(currentTemplate, mergedInputs),
      inputs: currentInputs,
      plugins: CERTIFICATE_PLUGINS,
      options: { theme: pdfmeTheme },
    });
    previewRef.current = instance;
    return () => {
      instance.destroy();
      previewRef.current = null;
    };
    // Re-create on mode/theme change, or when Form/Preview loads a different template.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, pdfmeTheme, templateVersion]);

  const applyTemplateToWorkspace = (nextTemplate: Template, nextTemplateId: string, markClean = true) => {
    const cleanClone = stripInjectedSchoolLogo(cloneDeep(nextTemplate), logoDataUrlRef.current);
    const keepCustomLogo = hasCustomSchoolLogo(cleanClone, logoDataUrlRef.current);
    const displayClone = keepCustomLogo ? cleanClone : applySchoolLogoToTemplate(cleanClone, logoDataUrlRef.current);
    templateRef.current = displayClone;
    if (markClean) {
      baselineTemplateRef.current = cloneDeep(cleanClone);
      setDirty(false);
    } else {
      setDirty(isTemplateDirty(cleanClone, baselineTemplateRef.current));
    }
    inputsRef.current = draftInputs(displayClone, keepCustomLogo ? null : logoDataUrlRef.current);
    activeTemplateIdRef.current = nextTemplateId;
    setActiveTemplateId(nextTemplateId);
    setError('');

    if (mode === 'design' && designerRef.current) {
      designerRef.current.updateTemplate(displayClone);
    } else {
      // Re-mount Form/Preview in the current mode with the newly selected template.
      setTemplateVersion((v) => v + 1);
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
        const prevTemplate = templateRef.current;
        const raw = designerRef.current.getTemplate();
        parseDraft(JSON.stringify(stripInjectedSchoolLogo(raw, logoDataUrlRef.current)));
        inputsRef.current = reconcileDraftInputs(prevTemplate, raw, inputsRef.current);
        templateRef.current = cloneDeep(raw);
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
      const saved = saveLocalDraft(activeTemplateIdRef.current, validated);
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
      applyTemplateToWorkspace(parsed, IMPORTED_TEMPLATE_ID, false);
      setDirty(true);
      message.success(`Imported "${file.name}".`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The draft file could not be imported.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResetTemplate = () => {
    const builtIn = getTemplateById(activeTemplateId);
    const target = builtIn ?? activeEntry ?? initialEntry;
    applyTemplateToWorkspace(target.template, target.id, true);
    message.info(`Reset to "${target.name}".`);
  };

  const handleSaveAndApplyDesign = async () => {
    if (!activeEntry || activeTemplateId === IMPORTED_TEMPLATE_ID) {
      saveAsForm.setFieldsValue({ name: '', category: 'Custom' });
      setSaveAsModalOpen(true);
      return;
    }

    try {
      setSavingDesign(true);
      setError('');
      const validated = getValidatedCurrentTemplate();
      const payload = {
        name: activeEntry.name,
        description: activeEntry.description,
        category: activeEntry.category,
        orientation: extractOrientation(validated),
        accentColor: activeEntry.accentColor,
        backgroundColor: activeEntry.backgroundColor,
        templateJson: JSON.stringify(validated),
      };

      if (activeEntry.savedDesignId) {
        await apiClient.put(`/api/admin/certificate-designs/${encodeURIComponent(activeEntry.savedDesignId)}`, payload);
      } else {
        await apiClient.post('/api/admin/certificate-designs', {
          ...payload,
          key: activeEntry.id,
          isOverride: true,
        });
      }

      await fetchSavedDesigns();
      baselineTemplateRef.current = cloneDeep(validated);
      setDirty(false);
      message.success(`Saved & applied "${activeEntry.name}" for your school.`);
    } catch (e) {
      setError(extractApiError(e, 'Could not save and apply the certificate design.'));
    } finally {
      setSavingDesign(false);
    }
  };

  const handleCreateNewDesign = async (values: {
    name: string;
    category: CertificateTemplateCategory;
    orientation: 'landscape' | 'portrait';
    includeLogo: boolean;
  }) => {
    try {
      setSavingDesign(true);
      setError('');
      const trimmedName = values.name.trim();
      const starter = buildBlankStarterTemplate({
        orientation: values.orientation,
        includeLogo: values.includeLogo,
        accentColor: '#1e3a8a',
      });
      const key = generateCustomDesignKey(trimmedName);

      await apiClient.post('/api/admin/certificate-designs', {
        key,
        name: trimmedName,
        description: 'Custom school certificate design.',
        category: values.category,
        orientation: values.orientation,
        accentColor: '#1e3a8a',
        backgroundColor: '#ffffff',
        templateJson: JSON.stringify(starter),
        isOverride: false,
      });

      await fetchSavedDesigns();
      setNewDesignModalOpen(false);
      newDesignForm.resetFields();
      applyTemplateToWorkspace(starter, key, true);
      message.success(`Created "${trimmedName}".`);
    } catch (e) {
      setError(extractApiError(e, 'Could not create the new design.'));
    } finally {
      setSavingDesign(false);
    }
  };

  const handleSaveAsNewDesign = async (values: {
    name: string;
    category: CertificateTemplateCategory;
  }) => {
    try {
      setSavingDesign(true);
      setError('');
      const validated = getValidatedCurrentTemplate();
      const trimmedName = values.name.trim();
      const key = generateCustomDesignKey(trimmedName);
      const orientation = extractOrientation(validated);

      await apiClient.post('/api/admin/certificate-designs', {
        key,
        name: trimmedName,
        description: activeEntry?.description || 'Custom school certificate design.',
        category: values.category,
        orientation,
        accentColor: activeEntry?.accentColor || '#1e3a8a',
        backgroundColor: activeEntry?.backgroundColor || '#ffffff',
        templateJson: JSON.stringify(validated),
        isOverride: false,
      });

      await fetchSavedDesigns();
      setSaveAsModalOpen(false);
      saveAsForm.resetFields();
      applyTemplateToWorkspace(validated, key, true);
      message.success(`Saved new design "${trimmedName}".`);
    } catch (e) {
      setError(extractApiError(e, 'Could not save as a new design.'));
    } finally {
      setSavingDesign(false);
    }
  };

  const handleResetToBuiltInDefault = async () => {
    if (!activeEntry?.savedDesignId || !activeEntry.isOverride) return;
    try {
      setSavingDesign(true);
      setError('');
      await apiClient.delete(`/api/admin/certificate-designs/${encodeURIComponent(activeEntry.savedDesignId)}`);
      await fetchSavedDesigns();
      const builtIn = getTemplateById(activeEntry.id) ?? initialEntry;
      applyTemplateToWorkspace(builtIn.template, builtIn.id, true);
      message.success(`Reset "${builtIn.name}" to default.`);
    } catch (e) {
      setError(extractApiError(e, 'Could not reset this design to default.'));
    } finally {
      setSavingDesign(false);
    }
  };

  const handleDeleteCustomDesign = async () => {
    if (!activeEntry?.savedDesignId || !activeEntry.isCustom) return;
    try {
      setSavingDesign(true);
      setError('');
      const deletedName = activeEntry.name;
      await apiClient.delete(`/api/admin/certificate-designs/${encodeURIComponent(activeEntry.savedDesignId)}`);
      await fetchSavedDesigns();
      applyTemplateToWorkspace(initialEntry.template, initialEntry.id, true);
      message.success(`Deleted "${deletedName}".`);
    } catch (e) {
      setError(extractApiError(e, 'Could not delete this custom design.'));
    } finally {
      setSavingDesign(false);
    }
  };

  const handleGeneratePdf = async () => {
    try {
      setBusy(true);
      setError('');
      const validated = getValidatedCurrentTemplate();
      const useInjectedLogo = !hasCustomSchoolLogo(templateRef.current, logoDataUrlRef.current);
      const baseInputs = draftInputs(validated, useInjectedLogo ? logoDataUrlRef.current : null);
      const inputs = [{ ...baseInputs, ...inputsRef.current }];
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
        message="School certificate designer (saved to your school)"
        description="Edit any template or create a new custom design, then click Save & Apply Design to immediately use it across certificate printing. Your uploaded school logo is injected automatically and never stored inside the layout JSON."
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
            <Tag color="blue">{allTemplates.length} templates</Tag>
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
            const needsConfirm = dirty && !isActive;
            const cardBody = (
              <button
                type="button"
                aria-pressed={isActive}
                onClick={needsConfirm ? undefined : () => handleSelectGalleryTemplate(entry)}
                style={{
                  width: '100%',
                  textAlign: 'left',
                  font: 'inherit',
                  color: 'inherit',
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
                    {entry.isOverride && (
                      <Tag color="gold" style={{ marginInlineEnd: 0, fontSize: 11 }}>Customized</Tag>
                    )}
                    {entry.isCustom && (
                      <Tag color="green" style={{ marginInlineEnd: 0, fontSize: 11 }}>Custom</Tag>
                    )}
                  </Space>
                  <Typography.Text type="secondary" style={{ fontSize: 11.5, lineHeight: 1.35 }}>
                    {entry.description}
                  </Typography.Text>
                </Space>
              </button>
            );

            if (needsConfirm) {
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
              {activeEntry
                ? `${activeEntry.name} (${activeEntry.source})`
                : activeTemplateId === IMPORTED_TEMPLATE_ID
                  ? 'Imported JSON layout (unsaved local draft)'
                  : `Custom layout (${activeTemplateId})`}
            </Typography.Text>
          </Space>

          <Space wrap size="small">
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                newDesignForm.setFieldsValue({
                  name: '',
                  category: 'Custom',
                  orientation: 'landscape',
                  includeLogo: true,
                });
                setNewDesignModalOpen(true);
              }}
            >
              New Design
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={savingDesign}
              onClick={() => void handleSaveAndApplyDesign()}
            >
              Save &amp; Apply Design
            </Button>
            <Button
              onClick={() => {
                saveAsForm.setFieldsValue({
                  name: activeEntry ? `${activeEntry.name} Copy` : '',
                  category: 'Custom',
                });
                setSaveAsModalOpen(true);
              }}
            >
              Save as New Design
            </Button>
            {activeEntry?.isOverride && activeEntry.savedDesignId && (
              <Popconfirm
                title="Reset to default?"
                description="This removes your school's customized layout for this built-in template."
                okText="Reset to default"
                cancelText="Cancel"
                onConfirm={() => void handleResetToBuiltInDefault()}
              >
                <Button icon={<ReloadOutlined />} loading={savingDesign}>
                  Reset to default
                </Button>
              </Popconfirm>
            )}
            {activeEntry?.isCustom && activeEntry.savedDesignId && (
              <Popconfirm
                title={`Delete "${activeEntry.name}"?`}
                description="This permanently removes this custom design from your school."
                okText="Delete design"
                okButtonProps={{ danger: true }}
                cancelText="Cancel"
                onConfirm={() => void handleDeleteCustomDesign()}
              >
                <Button danger icon={<DeleteOutlined />} loading={savingDesign}>
                  Delete design
                </Button>
              </Popconfirm>
            )}
            <Button onClick={handleSaveDraft}>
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
                Revert edits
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
              icon={<FilePdfOutlined />}
              loading={busy}
              onClick={() => void handleGeneratePdf()}
            >
              Generate PDF
            </Button>
          </Space>
        </div>
      </Card>

      {/* New Design Modal */}
      <Modal
        title="Create New Certificate Design"
        open={newDesignModalOpen}
        onCancel={() => setNewDesignModalOpen(false)}
        okText="Create Design"
        confirmLoading={savingDesign}
        onOk={() => void newDesignForm.submit()}
        destroyOnClose
      >
        <Form
          form={newDesignForm}
          layout="vertical"
          initialValues={{ name: '', category: 'Custom', orientation: 'landscape', includeLogo: true }}
          onFinish={(values) => void handleCreateNewDesign(values)}
        >
          <Form.Item
            name="name"
            label="Design Name"
            rules={[
              { required: true, message: 'Enter a design name.' },
              { max: 80, message: 'Keep the name under 80 characters.' },
            ]}
          >
            <Input placeholder="e.g. Annual Sports Merit" maxLength={80} />
          </Form.Item>
          <Form.Item name="category" label="Category" rules={[{ required: true }]}>
            <Select options={DESIGN_CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Form.Item>
          <Form.Item name="orientation" label="Orientation" rules={[{ required: true }]}>
            <Radio.Group>
              <Radio.Button value="landscape">Landscape A4</Radio.Button>
              <Radio.Button value="portrait">Portrait A4</Radio.Button>
            </Radio.Group>
          </Form.Item>
          <Form.Item name="includeLogo" valuePropName="checked" style={{ marginBottom: 0 }}>
            <Checkbox>Include school logo slot</Checkbox>
          </Form.Item>
        </Form>
      </Modal>

      {/* Save as New Design Modal */}
      <Modal
        title="Save as New Design"
        open={saveAsModalOpen}
        onCancel={() => setSaveAsModalOpen(false)}
        okText="Save Design"
        confirmLoading={savingDesign}
        onOk={() => void saveAsForm.submit()}
        destroyOnClose
      >
        <Form
          form={saveAsForm}
          layout="vertical"
          initialValues={{ name: '', category: 'Custom' }}
          onFinish={(values) => void handleSaveAsNewDesign(values)}
        >
          <Form.Item
            name="name"
            label="Design Name"
            rules={[
              { required: true, message: 'Enter a design name.' },
              { max: 80, message: 'Keep the name under 80 characters.' },
            ]}
          >
            <Input placeholder="e.g. School Blue Variant" maxLength={80} />
          </Form.Item>
          <Form.Item name="category" label="Category" rules={[{ required: true }]}>
            <Select options={DESIGN_CATEGORIES.map((c) => ({ value: c, label: c }))} />
          </Form.Item>
        </Form>
      </Modal>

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
