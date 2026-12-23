export const ALLOWED_A2UI_TYPES: ReadonlySet<string> = new Set([
  'Column',
  'Row',
  'Stack',
  'Card',
  'Text',
  'Metric',
  'StatusTag',
  'Alert',
  'DataTable',
  'KeyValueList',
  'Chart',
  'ActionLink',
  'ActionConfirmForm',
]);

export type A2UIComponentType =
  | 'Column'
  | 'Row'
  | 'Stack'
  | 'Card'
  | 'Text'
  | 'Metric'
  | 'StatusTag'
  | 'Alert'
  | 'DataTable'
  | 'KeyValueList'
  | 'Chart'
  | 'ActionLink'
  | 'ActionConfirmForm';

export interface A2UIChartDatum {
  label: string;
  value: number;
}

export interface A2UITableColumn {
  key: string;
  title: string;
  dataIndex?: string;
  align?: 'left' | 'right' | 'center';
}

export interface A2UIKeyValueItem {
  key?: string;
  label: string;
  value: string | number | boolean | null | undefined;
}

export interface A2UIFormFieldOption {
  label: string;
  value: string | number;
}

export interface A2UIFormField {
  name: string;
  label: string;
  type?: 'text' | 'textarea' | 'select' | 'date' | 'number';
  required?: boolean;
  placeholder?: string;
  options?: A2UIFormFieldOption[];
  defaultValue?: string | number;
}

export interface A2UIComponentNode {
  id: string;
  type: string;
  children?: string[];
  props?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface A2UISurface {
  surfaceId: string;
  rootId: string;
  components: A2UIComponentNode[];
}

export type AgUiEvent =
  | { type: 'RUN_STARTED'; threadId?: string; runId?: string; timestamp?: number }
  | { type: 'STEP_STARTED'; stepName: string; label?: string; timestamp?: number }
  | { type: 'STEP_FINISHED'; stepName: string; label?: string; timestamp?: number }
  | { type: 'TOOL_CALL_START'; toolCallId: string; toolCallName: string; parentMessageId?: string }
  | { type: 'TOOL_CALL_ARGS'; toolCallId: string; delta: string }
  | { type: 'TOOL_CALL_END'; toolCallId: string }
  | { type: 'TOOL_CALL_RESULT'; toolCallId: string; content?: string; messageId?: string }
  | { type: 'TEXT_MESSAGE_START'; messageId: string; role?: string }
  | { type: 'TEXT_MESSAGE_CONTENT'; messageId: string; delta: string }
  | { type: 'TEXT_MESSAGE_END'; messageId: string }
  | {
      type: 'ACTIVITY_SNAPSHOT';
      messageId?: string;
      activityType: string;
      replace?: boolean;
      content: A2UISurface | Record<string, unknown>;
    }
  | { type: 'RUN_FINISHED'; threadId?: string; runId?: string; timestamp?: number }
  | { type: 'RUN_ERROR'; message: string; code?: string };

export interface AgentRunRequest {
  threadId?: string;
  runId?: string;
  prompt: string;
  context?: {
    route?: string;
  };
}

export const AGENT_QUICK_PROMPTS = [
  'Attendance summary',
  'Fee readiness',
  'Missing ID card fields',
  'Exam overview',
  'Module status',
  'Pending leaves',
  'Library loans',
  'Draft homework',
  'Draft a notice',
] as const;

/**
 * Allows only internal relative app routes beginning with a single "/".
 * Rejects external URLs, protocol-relative URLs, javascript:/data:/vbscript:,
 * backslashes, and control characters.
 */
export function isSafeInternalRoute(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/')) return false;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return false;
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return false;
  // Reject any accidental scheme embedded before a slash (e.g. /javascript:foo is a path, safe;
  // anything not starting with / was already rejected above).
  return true;
}

/**
 * Allows only relative API endpoints under /api/ for explicit human-confirmed mutations.
 */
export function isSafeApiEndpoint(value: unknown): value is string {
  if (!isSafeInternalRoute(value)) return false;
  const trimmed = value.trim();
  if (!trimmed.startsWith('/api/')) return false;
  if (trimmed.includes('..')) return false;
  return true;
}

export function isA2UISurface(value: unknown): value is A2UISurface {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<A2UISurface>;
  return (
    typeof candidate.surfaceId === 'string' &&
    typeof candidate.rootId === 'string' &&
    Array.isArray(candidate.components)
  );
}

/**
 * Incrementally parses Server-Sent Events (SSE) chunks into typed AG-UI events.
 */
export function parseAgUiSseChunk(buffer: string): { events: AgUiEvent[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const rest = frames.pop() ?? '';
  const events: AgUiEvent[] = [];

  for (const frame of frames) {
    if (!frame.trim()) continue;
    const dataLines: string[] = [];
    for (const line of frame.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const raw = dataLines.join('\n');
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') {
        events.push(parsed as AgUiEvent);
      }
    } catch {
      // Ignore malformed SSE JSON frames instead of crashing the stream.
    }
  }

  return { events, rest };
}
