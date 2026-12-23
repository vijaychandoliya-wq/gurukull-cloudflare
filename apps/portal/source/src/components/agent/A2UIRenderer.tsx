import React, { useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Flex,
  Form,
  Input,
  InputNumber,
  Select,
  Statistic,
  Table,
  Tag,
  Typography,
  theme,
} from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useNavigate } from 'react-router-dom';
import { apiClient } from '../../services/api';
import {
  ALLOWED_A2UI_TYPES,
  isSafeApiEndpoint,
  isSafeInternalRoute,
  type A2UIChartDatum,
  type A2UIComponentNode,
  type A2UIFormField,
  type A2UIKeyValueItem,
  type A2UISurface,
  type A2UITableColumn,
} from './contract';

export interface A2UIRendererProps {
  surface: A2UISurface;
  onNavigate?: (path: string) => void;
  onActionSuccess?: (endpoint: string, response: unknown) => void;
}

function getProps(node: A2UIComponentNode): Record<string, unknown> {
  if (node.props && typeof node.props === 'object') {
    return node.props;
  }
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key !== 'id' && key !== 'type' && key !== 'props') {
      rest[key] = value;
    }
  }
  return rest;
}

function getChildIds(node: A2UIComponentNode, props: Record<string, unknown>): string[] {
  const raw = props.children ?? node.children;
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string');
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  return '—';
}

function mapTagColor(status: unknown): string | undefined {
  switch (String(status || '').toLowerCase()) {
    case 'success':
    case 'ok':
    case 'ready':
    case 'active':
    case 'complete':
    case 'completed':
    case 'present':
      return 'success';
    case 'warning':
    case 'pending':
    case 'partial':
    case 'incomplete':
    case 'late':
      return 'warning';
    case 'error':
    case 'danger':
    case 'failed':
    case 'missing':
    case 'absent':
    case 'blocked':
      return 'error';
    case 'info':
    case 'processing':
      return 'processing';
    default:
      return 'default';
  }
}

function mapAlertType(value: unknown): 'info' | 'success' | 'warning' | 'error' {
  switch (String(value || '').toLowerCase()) {
    case 'success':
      return 'success';
    case 'warning':
      return 'warning';
    case 'error':
    case 'danger':
      return 'error';
    default:
      return 'info';
  }
}

const CHART_MAX_POINTS = 50;

const CHART_PALETTE = [
  '#1677ff',
  '#52c41a',
  '#faad14',
  '#ff4d4f',
  '#722ed1',
  '#13c2c2',
  '#eb2f96',
  '#2f54eb',
];

const ChartBlock: React.FC<{ props: Record<string, unknown> }> = ({ props }) => {
  const { token } = theme.useToken();
  const title = typeof props.title === 'string' ? props.title : undefined;
  const xLabel = typeof props.xLabel === 'string' ? props.xLabel : undefined;
  const yLabel = typeof props.yLabel === 'string' ? props.yLabel : undefined;
  const rawType = String(props.chartType || 'column').toLowerCase();
  const chartType: 'column' | 'bar' | 'pie' =
    rawType === 'bar' || rawType === 'pie' ? rawType : 'column';

  const rawData = Array.isArray(props.data) ? props.data : [];
  const data: A2UIChartDatum[] = rawData
    .filter(
      (d): d is A2UIChartDatum =>
        !!d &&
        typeof d === 'object' &&
        typeof (d as A2UIChartDatum).label === 'string' &&
        typeof (d as A2UIChartDatum).value === 'number' &&
        Number.isFinite((d as A2UIChartDatum).value)
    )
    .slice(0, CHART_MAX_POINTS)
    .map((d) => ({ label: d.label, value: Math.max(0, d.value) }));

  if (data.length === 0) {
    return (
      <Card variant="outlined" size="small" title={title}>
        <Typography.Text type="secondary">No chart data available</Typography.Text>
      </Card>
    );
  }

  const maxVal = Math.max(1, ...data.map((d) => d.value));
  const total = data.reduce((sum, d) => sum + d.value, 0);

  if (chartType === 'pie') {
    const size = 160;
    const radius = 64;
    const cx = size / 2;
    const cy = size / 2;
    let cumulative = 0;
    const safeTotal = total || 1;

    return (
      <Card variant="outlined" size="small" title={title}>
        <Flex gap={16} wrap align="center" data-a2ui-chart="pie" data-chart-points={data.length}>
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            role="img"
            aria-label={title || 'Pie chart'}
            style={{ flexShrink: 0 }}
          >
            {data.map((d, idx) => {
              const color = CHART_PALETTE[idx % CHART_PALETTE.length];
              const fraction = d.value / safeTotal;
              if (fraction <= 0) return null;
              if (fraction >= 0.9999) {
                cumulative += fraction;
                return <circle key={`${d.label}-${idx}`} cx={cx} cy={cy} r={radius} fill={color} />;
              }
              const startAngle = cumulative * 2 * Math.PI - Math.PI / 2;
              cumulative += fraction;
              const endAngle = cumulative * 2 * Math.PI - Math.PI / 2;
              const x1 = cx + radius * Math.cos(startAngle);
              const y1 = cy + radius * Math.sin(startAngle);
              const x2 = cx + radius * Math.cos(endAngle);
              const y2 = cy + radius * Math.sin(endAngle);
              const largeArc = fraction > 0.5 ? 1 : 0;
              const pathD = `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
              return (
                <path
                  key={`${d.label}-${idx}`}
                  d={pathD}
                  fill={color}
                  stroke={token.colorBgContainer}
                  strokeWidth={1.5}
                />
              );
            })}
            <circle cx={cx} cy={cy} r={28} fill={token.colorBgContainer} />
            <text
              x={cx}
              y={cy + 4}
              textAnchor="middle"
              fill={token.colorText}
              fontSize={12}
              fontWeight={600}
            >
              {total}
            </text>
          </svg>
          <Flex vertical gap={4} style={{ flex: 1, minWidth: 120 }}>
            {data.map((d, idx) => {
              const pct = total > 0 ? Math.round((d.value / total) * 100) : 0;
              return (
                <Flex key={`${d.label}-${idx}`} align="center" justify="space-between" gap={8}>
                  <Flex align="center" gap={6} style={{ minWidth: 0 }}>
                    <span
                      style={{
                        width: 10,
                        height: 10,
                        borderRadius: 2,
                        background: CHART_PALETTE[idx % CHART_PALETTE.length],
                        flexShrink: 0,
                      }}
                    />
                    <Typography.Text ellipsis style={{ fontSize: 12 }}>
                      {d.label}
                    </Typography.Text>
                  </Flex>
                  <Typography.Text type="secondary" style={{ fontSize: 12, flexShrink: 0 }}>
                    {d.value} ({pct}%)
                  </Typography.Text>
                </Flex>
              );
            })}
          </Flex>
        </Flex>
      </Card>
    );
  }

  if (chartType === 'bar') {
    return (
      <Card variant="outlined" size="small" title={title}>
        <Flex vertical gap={8} role="img" aria-label={title || 'Bar chart'} data-a2ui-chart="bar" data-chart-points={data.length}>
          {data.map((d, idx) => {
            const pct = Math.max(2, Math.round((d.value / maxVal) * 100));
            return (
              <Flex key={`${d.label}-${idx}`} vertical gap={2}>
                <Flex justify="space-between" gap={8}>
                  <Typography.Text ellipsis style={{ fontSize: 12 }}>
                    {d.label}
                  </Typography.Text>
                  <Typography.Text strong style={{ fontSize: 12, flexShrink: 0 }}>
                    {d.value}
                  </Typography.Text>
                </Flex>
                <div
                  style={{
                    width: '100%',
                    height: 10,
                    borderRadius: 4,
                    background: token.colorFillSecondary,
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${d.value === 0 ? 0 : pct}%`,
                      height: '100%',
                      borderRadius: 4,
                      background: CHART_PALETTE[idx % CHART_PALETTE.length],
                    }}
                  />
                </div>
              </Flex>
            );
          })}
          {(xLabel || yLabel) && (
            <Typography.Text type="secondary" style={{ fontSize: 11 }}>
              {[xLabel, yLabel].filter(Boolean).join(' · ')}
            </Typography.Text>
          )}
        </Flex>
      </Card>
    );
  }

  // Column chart (default)
  const height = 160;
  const plotBottom = 128;
  const plotTop = 22;
  const usableHeight = plotBottom - plotTop;
  const colWidth = 36;
  const gap = 14;
  const svgWidth = Math.max(220, data.length * (colWidth + gap) + gap);

  return (
    <Card variant="outlined" size="small" title={title}>
      <div style={{ overflowX: 'auto' }} data-a2ui-chart="column" data-chart-points={data.length}>
        <svg
          width={svgWidth}
          height={height}
          viewBox={`0 0 ${svgWidth} ${height}`}
          role="img"
          aria-label={title || 'Column chart'}
          style={{ display: 'block', minWidth: '100%' }}
        >
          <line
            x1={0}
            y1={plotBottom}
            x2={svgWidth}
            y2={plotBottom}
            stroke={token.colorBorderSecondary}
            strokeWidth={1}
          />
          {data.map((d, idx) => {
            const x = gap + idx * (colWidth + gap);
            const barHeight = d.value === 0 ? 0 : Math.max(4, Math.round((d.value / maxVal) * usableHeight));
            const y = plotBottom - barHeight;
            const shortLabel = d.label.length > 8 ? `${d.label.slice(0, 7)}…` : d.label;
            return (
              <g key={`${d.label}-${idx}`}>
                <rect
                  x={x}
                  y={y}
                  width={colWidth}
                  height={barHeight}
                  rx={4}
                  fill={CHART_PALETTE[idx % CHART_PALETTE.length]}
                />
                <text
                  x={x + colWidth / 2}
                  y={Math.max(12, y - 5)}
                  textAnchor="middle"
                  fill={token.colorText}
                  fontSize={11}
                  fontWeight={500}
                >
                  {d.value}
                </text>
                <text
                  x={x + colWidth / 2}
                  y={plotBottom + 16}
                  textAnchor="middle"
                  fill={token.colorTextSecondary}
                  fontSize={10}
                >
                  {shortLabel}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
      {(xLabel || yLabel) && (
        <Typography.Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
          {[xLabel, yLabel].filter(Boolean).join(' · ')}
        </Typography.Text>
      )}
    </Card>
  );
};

interface ActionConfirmFormBlockProps {
  props: Record<string, unknown>;
  onActionSuccess?: (endpoint: string, response: unknown) => void;
}

const ActionConfirmFormBlock: React.FC<ActionConfirmFormBlockProps> = ({
  props,
  onActionSuccess,
}) => {
  const [form] = Form.useForm();
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const endpoint = props.endpoint;
  if (!isSafeApiEndpoint(endpoint)) {
    return null;
  }

  const rawMethod = String(props.method || 'POST').toUpperCase();
  const method: 'POST' | 'PUT' | 'PATCH' =
    rawMethod === 'PUT' || rawMethod === 'PATCH' ? rawMethod : 'POST';

  const title = typeof props.title === 'string' ? props.title : 'Confirm action';
  const description = typeof props.description === 'string' ? props.description : undefined;
  const submitLabel = typeof props.submitLabel === 'string' ? props.submitLabel : 'Submit';
  const successMessage =
    typeof props.successMessage === 'string'
      ? props.successMessage
      : 'Action submitted successfully.';

  const rawFields = Array.isArray(props.fields) ? props.fields : [];
  const fields: A2UIFormField[] = rawFields.filter(
    (f): f is A2UIFormField =>
      !!f &&
      typeof f === 'object' &&
      typeof (f as A2UIFormField).name === 'string' &&
      typeof (f as A2UIFormField).label === 'string'
  );

  const initialValues: Record<string, unknown> =
    props.initialValues && typeof props.initialValues === 'object'
      ? { ...(props.initialValues as Record<string, unknown>) }
      : {};

  const handleFinish = async (values: Record<string, unknown>) => {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiClient.request({
        url: endpoint,
        method,
        data: values,
      });
      setSubmitted(true);
      onActionSuccess?.(endpoint, response?.data);
    } catch (err: any) {
      const serverMsg =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        'Could not complete the requested action.';
      setErrorMessage(String(serverMsg));
    } finally {
      setSubmitting(false);
    }
  };

  if (submitted) {
    return <Alert type="success" showIcon message={title} description={successMessage} />;
  }

  return (
    <Card variant="outlined" size="small" title={title}>
      {description && (
        <Typography.Paragraph type="secondary" style={{ marginBottom: 12 }}>
          {description}
        </Typography.Paragraph>
      )}
      {errorMessage && (
        <Alert
          type="error"
          showIcon
          message={errorMessage}
          style={{ marginBottom: 12 }}
        />
      )}
      <Form
        form={form}
        layout="vertical"
        initialValues={initialValues}
        onFinish={handleFinish}
      >
        {fields.map((field) => {
          const rules = field.required
            ? [{ required: true, message: `${field.label} is required` }]
            : undefined;
          const fieldType = field.type || 'text';

          let control: React.ReactNode;
          if (fieldType === 'textarea') {
            control = (
              <Input.TextArea
                rows={3}
                placeholder={field.placeholder}
              />
            );
          } else if (fieldType === 'select') {
            const options = Array.isArray(field.options)
              ? field.options.filter(
                  (opt) =>
                    opt &&
                    typeof opt === 'object' &&
                    typeof opt.label === 'string' &&
                    (typeof opt.value === 'string' || typeof opt.value === 'number')
                )
              : [];
            control = <Select options={options} placeholder={field.placeholder} />;
          } else if (fieldType === 'number') {
            control = (
              <InputNumber style={{ width: '100%' }} placeholder={field.placeholder} />
            );
          } else if (fieldType === 'date') {
            control = <Input type="date" placeholder={field.placeholder} />;
          } else {
            control = <Input placeholder={field.placeholder} />;
          }

          return (
            <Form.Item key={field.name} name={field.name} label={field.label} rules={rules}>
              {control}
            </Form.Item>
          );
        })}
        <Flex justify="flex-end" gap={8}>
          <Button type="primary" htmlType="submit" loading={submitting}>
            {submitLabel}
          </Button>
        </Flex>
      </Form>
    </Card>
  );
};

export const A2UIRenderer: React.FC<A2UIRendererProps> = ({
  surface,
  onNavigate,
  onActionSuccess,
}) => {
  const navigate = useNavigate();

  const nodeMap = useMemo(() => {
    const map = new Map<string, A2UIComponentNode>();
    if (!surface || !Array.isArray(surface.components)) return map;
    for (const node of surface.components) {
      if (node && typeof node.id === 'string' && typeof node.type === 'string') {
        map.set(node.id, node);
      }
    }
    return map;
  }, [surface]);

  const handleNavigate = (to: string) => {
    if (!isSafeInternalRoute(to)) return;
    if (onNavigate) {
      onNavigate(to);
    } else {
      navigate(to);
    }
  };

  const renderNode = (id: string, visited: Set<string>): React.ReactNode => {
    if (visited.has(id)) return null;
    const node = nodeMap.get(id);
    if (!node) return null;
    if (!ALLOWED_A2UI_TYPES.has(node.type)) {
      // Strict allowlist: unknown component types are silently ignored.
      return null;
    }

    const nextVisited = new Set(visited);
    nextVisited.add(id);
    const props = getProps(node);
    const childIds = getChildIds(node, props);
    const renderChildren = () =>
      childIds.map((childId) => (
        <React.Fragment key={childId}>{renderNode(childId, nextVisited)}</React.Fragment>
      ));

    switch (node.type) {
      case 'Column':
      case 'Stack': {
        const gap = typeof props.gap === 'number' || typeof props.gap === 'string' ? props.gap : 12;
        return (
          <Flex vertical gap={gap} style={{ width: '100%' }}>
            {renderChildren()}
          </Flex>
        );
      }

      case 'Row': {
        const gap = typeof props.gap === 'number' || typeof props.gap === 'string' ? props.gap : 12;
        const wrap = props.wrap === false ? false : true;
        return (
          <Flex gap={gap} wrap={wrap} align="stretch" style={{ width: '100%' }}>
            {renderChildren()}
          </Flex>
        );
      }

      case 'Card': {
        const title = typeof props.title === 'string' ? props.title : undefined;
        return (
          <Card variant="outlined" size="small" title={title} style={{ width: '100%' }}>
            <Flex vertical gap={10}>
              {renderChildren()}
            </Flex>
          </Card>
        );
      }

      case 'Text': {
        const content = typeof props.text === 'string' ? props.text : '';
        const variant = String(props.variant || 'body');
        if (variant === 'heading') {
          return (
            <Typography.Title level={4} style={{ margin: 0 }}>
              {content}
            </Typography.Title>
          );
        }
        if (variant === 'subheading') {
          return (
            <Typography.Title level={5} style={{ margin: 0 }}>
              {content}
            </Typography.Title>
          );
        }
        if (variant === 'caption' || variant === 'secondary') {
          return <Typography.Text type="secondary">{content}</Typography.Text>;
        }
        if (variant === 'danger' || variant === 'error') {
          return <Typography.Text type="danger">{content}</Typography.Text>;
        }
        if (variant === 'success') {
          return <Typography.Text type="success">{content}</Typography.Text>;
        }
        if (variant === 'warning') {
          return <Typography.Text type="warning">{content}</Typography.Text>;
        }
        return <Typography.Text strong={props.strong === true}>{content}</Typography.Text>;
      }

      case 'Metric': {
        const label =
          typeof props.label === 'string'
            ? props.label
            : typeof props.title === 'string'
              ? props.title
              : '';
        const rawValue = props.value;
        const value =
          typeof rawValue === 'number' || typeof rawValue === 'string' ? rawValue : '—';
        const prefix = typeof props.prefix === 'string' ? props.prefix : undefined;
        const suffix = typeof props.suffix === 'string' ? props.suffix : undefined;
        return (
          <Statistic
            title={label}
            value={value}
            prefix={prefix}
            suffix={suffix}
          />
        );
      }

      case 'StatusTag': {
        const label =
          typeof props.label === 'string'
            ? props.label
            : typeof props.text === 'string'
              ? props.text
              : '';
        const color = mapTagColor(props.status ?? props.color);
        return <Tag color={color}>{label}</Tag>;
      }

      case 'Alert': {
        const type = mapAlertType(props.type);
        const message =
          typeof props.title === 'string'
            ? props.title
            : typeof props.message === 'string'
              ? props.message
              : '';
        const description =
          typeof props.description === 'string' ? props.description : undefined;
        return (
          <Alert
            type={type}
            showIcon
            message={message}
            description={description}
          />
        );
      }

      case 'DataTable': {
        const rawColumns = Array.isArray(props.columns) ? props.columns : [];
        const cols: ColumnsType<Record<string, unknown>> = rawColumns
          .filter(
            (c): c is A2UITableColumn =>
              !!c &&
              typeof c === 'object' &&
              typeof (c as A2UITableColumn).key === 'string' &&
              typeof (c as A2UITableColumn).title === 'string'
          )
          .map((c) => ({
            key: c.key,
            title: c.title,
            dataIndex: c.dataIndex || c.key,
            align: c.align,
            render: (val: unknown) => formatCellValue(val),
          }));

        const rawRows = Array.isArray(props.rows)
          ? props.rows
          : Array.isArray(props.dataSource)
            ? props.dataSource
            : [];
        const rows = rawRows
          .filter((r): r is Record<string, unknown> => !!r && typeof r === 'object')
          .map((r, idx) => ({
            ...r,
            __a2uiRowKey: typeof r.id === 'string' || typeof r.id === 'number' ? String(r.id) : String(idx),
          }));
        const emptyText =
          typeof props.emptyText === 'string' ? props.emptyText : 'No records found';

        return (
          <Table<Record<string, unknown>>
            size="small"
            columns={cols}
            dataSource={rows}
            rowKey="__a2uiRowKey"
            pagination={false}
            scroll={{ x: 'max-content' }}
            locale={{ emptyText }}
          />
        );
      }

      case 'KeyValueList': {
        const rawItems = Array.isArray(props.items) ? props.items : [];
        const items: A2UIKeyValueItem[] = rawItems.filter(
          (item): item is A2UIKeyValueItem =>
            !!item &&
            typeof item === 'object' &&
            typeof (item as A2UIKeyValueItem).label === 'string'
        );
        const column = typeof props.column === 'number' ? props.column : 1;

        return (
          <Descriptions
            size="small"
            bordered
            column={column}
            items={items.map((item, idx) => ({
              key: item.key || `${item.label}-${idx}`,
              label: item.label,
              children: formatCellValue(item.value),
            }))}
          />
        );
      }

      case 'Chart':
        return <ChartBlock props={props} />;

      case 'ActionLink': {
        const label = typeof props.label === 'string' ? props.label : 'Open';
        const target = props.to ?? props.href ?? props.path;
        if (!isSafeInternalRoute(target)) {
          return null;
        }
        return (
          <Button type="link" size="small" onClick={() => handleNavigate(target)}>
            {label}
          </Button>
        );
      }

      case 'ActionConfirmForm':
        return (
          <ActionConfirmFormBlock
            props={props}
            onActionSuccess={onActionSuccess}
          />
        );

      default:
        return null;
    }
  };

  if (!surface || !surface.rootId || nodeMap.size === 0) {
    return null;
  }

  return (
    <div data-a2ui-surface={surface.surfaceId}>
      {renderNode(surface.rootId, new Set<string>())}
    </div>
  );
};

export default A2UIRenderer;
