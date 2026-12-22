import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Alert, App, Button, Card, Form, Input, Modal, Space, Table, Typography } from 'antd';
import { ArrowLeftOutlined, LayoutOutlined } from '@ant-design/icons';
import type { CertificateRecord } from '../components/certificates/CertificateSheet';
import { ModuleTabs } from '../components/portal/ModuleTabs';
import { useAuth } from '../context/AuthContext';
import { apiClient } from '../services/api';
import { useTheme } from '../theme/ThemeProvider';
import { displayValue, humanize } from '../ux/format';
import { WorkflowPage, type WorkflowSpec } from './SchoolWorkflowPages';

const CertificateDesignerDraft = lazy(() => import('../components/certificates/CertificateDesignerDraft'));
const CertificatePrintWorkspace = lazy(() => import('../components/certificates/CertificateSheet'));

const templates: WorkflowSpec = {
  path: 'certificate-templates',
  title: 'Certificate templates',
  archive: true,
  columns: ['name', 'type', 'headerTitle', 'version'],
  notice:
    'Enter actual school wording as plain text. Supported placeholders: {STUDENT_NAME}, {CLASS}, {ROLL_NO}, {ADMISSION_NO}, {ACADEMIC_YEAR}, {SCHOOL_NAME}, {SCHOOL_ADDRESS}, {ISSUE_DATE}, {CERTIFICATE_NO}, {REASON}. No templates, conduct claims, logos or signatures are fabricated.',
  fields: [
    { name: 'name', label: 'Actual template name', required: true, max: 100 },
    { name: 'type', label: 'Certificate type', required: true, type: 'select', options: 'types' },
    { name: 'headerTitle', label: 'Actual document title', required: true, max: 200 },
    { name: 'subheader', label: 'Subheading', max: 300 },
    { name: 'bodyContent', label: 'Actual school-approved wording / placeholders', required: true, type: 'long', max: 10000 },
    { name: 'footerLeft', label: 'Left authorized-signature label, if used', max: 150 },
    { name: 'footerRight', label: 'Right authorized-signature label, if used', max: 150 },
  ],
};

const issues: WorkflowSpec = {
  path: 'certificates',
  title: 'Certificates',
  addLabel: 'Issue actual certificate',
  canEdit: () => false,
  columns: ['certificateNo', 'studentName', 'templateName', 'type', 'issueDate', 'status', 'voidReason'],
  notice:
    'Enter the school’s actual certificate number and issue date. The actual student, school and template wording are frozen at issuance. Corrections void the original; issue a new number separately. Print views are authenticated. No signature or PDF upload is fabricated.',
  fields: [
    { name: 'studentId', label: 'Actual student', required: true, type: 'select', options: 'students' },
    { name: 'templateId', label: 'Actual template', required: true, type: 'select', options: 'templates' },
    { name: 'certificateNo', label: 'Actual certificate number', required: true, max: 100 },
    { name: 'issueDate', label: 'Actual issue date', required: true, type: 'date' },
    { name: 'reason', label: 'Actual reason / achievement (required when used by wording)', type: 'long', max: 1000 },
  ],
};

export function CertificateManagementPage() {
  const [selected, setSelected] = useState<any>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const key = useRef('');
  const reload = useRef<() => Promise<void>>(async () => {});
  const { message } = App.useApp();

  const save = async () => {
    try {
      const v = await form.validateFields();
      setSaving(true);
      const r = await apiClient.post(
        `/api/admin/certificates/${selected.id}/void`,
        { version: selected.version, reason: v.reason },
        { headers: { 'Idempotency-Key': key.current } },
      );
      message.success(r.data.message);
      setSelected(undefined);
      await reload.current();
    } catch (e: any) {
      if (!e.errorFields) {
        setError(e.response?.data?.message || 'Void failed. Refresh if the record changed.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <ModuleTabs
        items={[
          {
            key: 'issues',
            label: 'Issued certificates',
            children: (
              <WorkflowPage
                spec={issues}
                renderActions={(row, refresh) => (
                  <Space>
                    <Link to={`/certificates/${row.id}/print`}>View / print</Link>
                    <Button
                      disabled={row.status === 'void'}
                      onClick={() => {
                        setSelected(row);
                        form.resetFields();
                        setError('');
                        key.current = crypto.randomUUID();
                        reload.current = refresh;
                      }}
                    >
                      Void
                    </Button>
                  </Space>
                )}
              />
            ),
          },
          {
            key: 'templates',
            label: 'Actual templates',
            children: (
              <Space direction="vertical" size="middle" style={{ width: '100%' }}>
                <Card size="small">
                  <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
                    <Typography.Text>
                      Design visual pdfme certificate layouts using the 10 built-in A4 templates and live PDF preview.
                    </Typography.Text>
                    <Link to="/certificates?tab=designer">
                      <Button icon={<LayoutOutlined />}>Open pdfme Design Studio</Button>
                    </Link>
                  </Space>
                </Card>
                <WorkflowPage spec={templates} />
              </Space>
            ),
          },
          {
            key: 'designer',
            label: 'Certificate Designer',
            children: (
              <Suspense fallback={<span>Loading designer…</span>}>
                <CertificateDesignerDraft />
              </Suspense>
            ),
          },
        ]}
      />
      <Modal
        title="Void certificate; preserve original"
        open={!!selected}
        onCancel={() => !saving && setSelected(undefined)}
        onOk={save}
        confirmLoading={saving}
      >
        {error && <Alert type="error" showIcon message={error} />}
        <Form form={form} layout="vertical" disabled={saving}>
          <Form.Item name="reason" label="Actual reason" rules={[{ required: true }]}>
            <Input.TextArea maxLength={1000} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

export function CertificatePrintPage() {
  const { id } = useParams();
  const [query, setQuery] = useSearchParams();
  const { hasRole, user } = useAuth();
  const { resolvedTheme } = useTheme();
  const admin = hasRole('schooladmin', 'superadmin');
  const studentId = query.get('studentId') || (hasRole('student') ? user?.id : undefined);

  const [record, setRecord] = useState<CertificateRecord>();
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiClient
      .get(`/api/${admin ? 'admin/certificates/' : 'portal/student-certificates/'}${id}`, {
        params: admin ? {} : { studentId },
      })
      .then((r) => {
        if (!cancelled) {
          setRecord(r.data.data);
          setError('');
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setRecord(undefined);
          setError(e.response?.data?.message || 'Actual certificate could not be loaded.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [id, admin, studentId]);

  const handleSelectDesign = (templateId: string) => {
    const next = new URLSearchParams(query);
    next.set('design', templateId);
    setQuery(next, { replace: true });
  };

  return (
    <Space direction="vertical" size="large" style={{ width: '100%' }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <Typography.Title level={2} style={{ margin: 0 }}>
          Certificate preview
        </Typography.Title>
        <Link to="/certificates">
          <Button icon={<ArrowLeftOutlined />}>Back to certificates</Button>
        </Link>
      </Space>

      {error && <Alert type="error" showIcon message={error} />}

      <Suspense fallback={<Card loading />}>
        <CertificatePrintWorkspace
          record={record}
          designParam={query.get('design')}
          onSelectDesign={handleSelectDesign}
          onError={setError}
          isDark={resolvedTheme === 'dark'}
        />
      </Suspense>
    </Space>
  );
}

export function StudentCertificates({ studentId }: { studentId: string }) {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setRows([]);
    apiClient
      .get('/api/portal/student-certificates', { params: { studentId, page, per_page: 20 } })
      .then((r) => {
        if (!cancelled) {
          setRows(r.data.data);
          setTotal(r.data.total);
          setError('');
        }
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e.response?.data?.message || 'Certificate records could not be loaded.');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [studentId, page]);

  return (
    <Card title="Actual certificates">
      {error && <Alert type="error" showIcon message={error} />}
      <Table
        rowKey="id"
        dataSource={rows}
        pagination={{ current: page, pageSize: 20, total, onChange: setPage }}
        columns={[
          ...['certificateNo', 'templateName', 'type', 'issueDate', 'status', 'voidReason'].map((k) => ({
            title: humanize(k),
            dataIndex: k,
            render: (v: unknown) => displayValue(k, v),
          })),
          {
            title: 'Document',
            render: (_: unknown, row: any) => (
              <Link to={`/certificates/${row.id}/print?studentId=${encodeURIComponent(studentId)}`}>
                View / print
              </Link>
            ),
          },
        ]}
      />
    </Card>
  );
}
