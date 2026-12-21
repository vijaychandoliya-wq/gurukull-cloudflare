import { z } from 'zod';

export const AgentRunRequestSchema = z.object({
  threadId: z.string().min(1).max(128).optional(),
  runId: z.string().min(1).max(128).optional(),
  prompt: z.string().trim().min(1).max(1000),
  context: z
    .object({
      route: z.string().max(200).optional(),
    })
    .optional(),
});

export type AgentRunRequest = z.infer<typeof AgentRunRequestSchema>;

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
  | 'ActionLink'
  | 'ActionConfirmForm'
  | 'Chart';

export interface A2UIChartDatum {
  label: string;
  value: number;
}

export interface A2UIChartProps {
  chartType: 'column' | 'bar' | 'pie';
  title?: string;
  data: A2UIChartDatum[];
  xLabel?: string;
  yLabel?: string;
}

export interface A2UIColumn {
  key: string;
  title: string;
}

export interface A2UIKeyValueItem {
  key: string;
  label: string;
  value: string | number | null;
}

export interface A2UIFormField {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'select' | 'datetime';
  required?: boolean;
  maxLength?: number;
  options?: Array<{ label: string; value: string }>;
}

export interface A2UIComponentBase {
  id: string;
  type: A2UIComponentType;
  props: Record<string, unknown>;
}

export interface A2UISurface {
  surfaceId: string;
  rootId: string;
  components: A2UIComponentBase[];
}

export type AgUiEvent =
  | { type: 'RUN_STARTED'; threadId: string; runId: string; timestamp: number }
  | { type: 'STEP_STARTED'; stepName: string; timestamp: number }
  | {
      type: 'TOOL_CALL_START';
      toolCallId: string;
      toolCallName: string;
      parentMessageId: string;
    }
  | { type: 'TOOL_CALL_ARGS'; toolCallId: string; delta: string }
  | { type: 'TOOL_CALL_END'; toolCallId: string }
  | {
      type: 'TOOL_CALL_RESULT';
      messageId: string;
      toolCallId: string;
      content: string;
      role: 'tool';
    }
  | { type: 'STEP_FINISHED'; stepName: string; timestamp: number }
  | { type: 'TEXT_MESSAGE_START'; messageId: string; role: 'assistant' }
  | { type: 'TEXT_MESSAGE_CONTENT'; messageId: string; delta: string }
  | { type: 'TEXT_MESSAGE_END'; messageId: string }
  | {
      type: 'ACTIVITY_SNAPSHOT';
      messageId: string;
      activityType: 'a2ui_surface';
      replace: true;
      content: A2UISurface;
    }
  | { type: 'RUN_FINISHED'; threadId: string; runId: string; timestamp: number }
  | { type: 'RUN_ERROR'; message: string; code: string; timestamp: number };

export type AgentIntent =
  | 'attendance'
  | 'fees'
  | 'id_cards'
  | 'exams'
  | 'draft_notice'
  | 'pending_leaves'
  | 'draft_homework'
  | 'library_loans'
  | 'overview';

export interface AgentRouteResult {
  intent: AgentIntent;
  toolName: string;
  stepName: string;
  toolArgs: Record<string, unknown>;
  toolResult: Record<string, unknown>;
  message: string;
  surface: A2UISurface;
}
