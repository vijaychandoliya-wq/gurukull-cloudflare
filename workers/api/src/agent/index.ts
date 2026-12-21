import type { Hono } from 'hono';
import { db, readBody, requireAuth, requireRole, type AppEnv } from '../context.js';
import { fail } from '../security.js';
import { AgentRunRequestSchema, type AgUiEvent } from './contract.js';
import { routeAgentPrompt } from './router.js';

function encodeEvent(event: AgUiEvent): Uint8Array {
  return new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
}

export function registerAgent(app: Hono<AppEnv>) {
  app.post('/api/admin/agent/run', requireAuth, async (c) => {
    const user = requireRole(c, 'admin');
    const parsed = AgentRunRequestSchema.safeParse(await readBody(c));
    if (!parsed.success) {
      fail(422, 'INVALID_AGENT_REQUEST', 'Provide a non-empty prompt (max 1000 characters).');
    }

    const schoolId = user.school_id;
    const threadId = parsed.data.threadId || crypto.randomUUID();
    const runId = parsed.data.runId || crypto.randomUUID();
    const prompt = parsed.data.prompt;
    const database = db(c);

    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (event: AgUiEvent) => {
          controller.enqueue(encodeEvent(event));
        };

        try {
          send({ type: 'RUN_STARTED', threadId, runId, timestamp: Date.now() });

          const result = await routeAgentPrompt(database, schoolId, prompt);
          const messageId = `msg_${crypto.randomUUID()}`;
          const toolCallId = `tc_${crypto.randomUUID()}`;
          const activityId = `act_${crypto.randomUUID()}`;

          send({ type: 'STEP_STARTED', stepName: result.stepName, timestamp: Date.now() });
          send({
            type: 'TOOL_CALL_START',
            toolCallId,
            toolCallName: result.toolName,
            parentMessageId: messageId,
          });
          send({
            type: 'TOOL_CALL_ARGS',
            toolCallId,
            delta: JSON.stringify(result.toolArgs),
          });
          send({ type: 'TOOL_CALL_END', toolCallId });
          send({
            type: 'TOOL_CALL_RESULT',
            messageId: `tool_${crypto.randomUUID()}`,
            toolCallId,
            content: JSON.stringify(result.toolResult),
            role: 'tool',
          });
          send({ type: 'STEP_FINISHED', stepName: result.stepName, timestamp: Date.now() });

          send({ type: 'TEXT_MESSAGE_START', messageId, role: 'assistant' });
          send({ type: 'TEXT_MESSAGE_CONTENT', messageId, delta: result.message });
          send({ type: 'TEXT_MESSAGE_END', messageId });

          send({
            type: 'ACTIVITY_SNAPSHOT',
            messageId: activityId,
            activityType: 'a2ui_surface',
            replace: true,
            content: result.surface,
          });

          send({ type: 'RUN_FINISHED', threadId, runId, timestamp: Date.now() });
        } catch (err) {
          console.error(
            JSON.stringify({
              event: 'agent_run_failure',
              requestId: c.get('requestId'),
              error: err instanceof Error ? err.message : 'UNKNOWN_ERROR',
            }),
          );
          send({
            type: 'RUN_ERROR',
            message: 'Unable to complete assistant query right now.',
            code: 'AGENT_RUN_FAILED',
            timestamp: Date.now(),
          });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'x-request-id': c.get('requestId'),
      },
    });
  });
}
