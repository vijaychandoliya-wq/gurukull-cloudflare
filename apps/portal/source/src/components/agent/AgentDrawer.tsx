import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Drawer,
  Flex,
  Input,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import {
  CheckCircleOutlined,
  LoadingOutlined,
  RobotOutlined,
  SendOutlined,
  StopOutlined,
  ClearOutlined,
} from '@ant-design/icons';
import { useLocation } from 'react-router-dom';
import {
  API_BASE_URL,
  SCHOOL_CODE_KEY,
  TOKEN_KEY,
  clearPortalSession,
} from '../../services/api';
import { useLanguage } from '../../i18n/LanguageProvider';
import { A2UIRenderer } from './A2UIRenderer';
import {
  AGENT_QUICK_PROMPTS,
  isA2UISurface,
  parseAgUiSseChunk,
  type A2UISurface,
  type AgUiEvent,
} from './contract';

export interface AgentDrawerProps {
  open: boolean;
  onClose: () => void;
  onNavigate?: (path: string) => void;
}

interface StepState {
  name: string;
  label: string;
  status: 'running' | 'done';
}

interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  steps?: StepState[];
  surfaces?: A2UISurface[];
  error?: string;
  streaming?: boolean;
}

function buildAgentUrl(): string {
  const path = '/api/admin/agent/run';
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL.replace(/\/+$/, '')}${path}`;
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const schoolCode = localStorage.getItem(SCHOOL_CODE_KEY);
    if (token) headers.Authorization = `Bearer ${token}`;
    if (schoolCode) headers['x-school-code'] = schoolCode;
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
  return headers;
}

export const AgentDrawer: React.FC<AgentDrawerProps> = ({
  open,
  onClose,
  onNavigate,
}) => {
  const { direction } = useLanguage();
  const location = useLocation();
  const [prompt, setPrompt] = useState('');
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [running, setRunning] = useState(false);
  const [threadId] = useState(() => `thread-${Date.now()}`);
  const abortRef = useRef<AbortController | null>(null);
  const finishedRef = useRef(true);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages]);

  const stopRun = useCallback(() => {
    if (!finishedRef.current && abortRef.current) {
      abortRef.current.abort();
    }
    abortRef.current = null;
    finishedRef.current = true;
    setRunning(false);
    setMessages((prev) =>
      prev.map((m) => (m.streaming ? { ...m, streaming: false } : m))
    );
  }, []);

  useEffect(() => {
    return () => {
      if (!finishedRef.current) {
        abortRef.current?.abort();
      }
      abortRef.current = null;
    };
  }, []);

  const applyEvent = useCallback((assistantId: string, event: AgUiEvent) => {
    setMessages((prev) =>
      prev.map((msg) => {
        if (msg.id !== assistantId) return msg;

        switch (event.type) {
          case 'STEP_STARTED': {
            const existing = msg.steps ?? [];
            const label = event.label || event.stepName;
            const nextSteps: StepState[] = existing.some((s) => s.name === event.stepName)
              ? existing.map((s) =>
                  s.name === event.stepName ? { ...s, label, status: 'running' } : s
                )
              : [...existing, { name: event.stepName, label, status: 'running' }];
            return { ...msg, steps: nextSteps };
          }

          case 'STEP_FINISHED': {
            const existing = msg.steps ?? [];
            const nextSteps: StepState[] = existing.map((s) =>
              s.name === event.stepName ? { ...s, status: 'done' } : s
            );
            return { ...msg, steps: nextSteps };
          }

          case 'TEXT_MESSAGE_CONTENT':
            return { ...msg, text: `${msg.text}${event.delta || ''}` };

          case 'ACTIVITY_SNAPSHOT': {
            if (event.activityType !== 'a2ui_surface' || !isA2UISurface(event.content)) {
              return msg;
            }
            const current = msg.surfaces ?? [];
            const nextSurfaces =
              event.replace === false
                ? [...current, event.content]
                : [
                    ...current.filter((s) => s.surfaceId !== event.content.surfaceId),
                    event.content,
                  ];
            return { ...msg, surfaces: nextSurfaces };
          }

          case 'RUN_ERROR':
            finishedRef.current = true;
            return {
              ...msg,
              error: event.message || 'Assistant encountered an error.',
              streaming: false,
            };

          case 'RUN_FINISHED':
            finishedRef.current = true;
            return {
              ...msg,
              steps: (msg.steps ?? []).map((s) => ({ ...s, status: 'done' })),
              streaming: false,
            };

          default:
            return msg;
        }
      })
    );
  }, []);

  const sendPrompt = useCallback(
    async (rawPrompt: string) => {
      const cleaned = rawPrompt.trim();
      if (!cleaned) return;

      if (!finishedRef.current) {
        abortRef.current?.abort();
      }
      const controller = new AbortController();
      abortRef.current = controller;
      finishedRef.current = false;

      const userMsgId = `u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const assistantMsgId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const runId = `run-${Date.now()}`;

      setPrompt('');
      setRunning(true);
      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', text: cleaned },
        {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          steps: [],
          surfaces: [],
          streaming: true,
        },
      ]);

      try {
        const response = await fetch(buildAgentUrl(), {
          method: 'POST',
          headers: buildAuthHeaders(),
          credentials: 'same-origin',
          signal: controller.signal,
          body: JSON.stringify({
            threadId,
            runId,
            prompt: cleaned,
            context: { route: location.pathname },
          }),
        });

        if (response.status === 401) {
          clearPortalSession();
          window.location.assign('/login');
          return;
        }

        if (!response.ok) {
          let detail = `Request failed (${response.status}).`;
          try {
            const payload = await response.json();
            if (payload?.message || payload?.error) {
              detail = String(payload.message || payload.error);
            }
          } catch {
            // Keep default status message.
          }
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, error: detail, streaming: false } : m
            )
          );
          return;
        }

        if (!response.body) {
          const text = await response.text();
          const { events } = parseAgUiSseChunk(`${text}\n\n`);
          for (const ev of events) applyEvent(assistantMsgId, ev);
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, streaming: false } : m
            )
          );
          return;
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseAgUiSseChunk(buffer);
          buffer = parsed.rest;
          for (const ev of parsed.events) {
            applyEvent(assistantMsgId, ev);
          }
        }

        if (buffer.trim()) {
          const parsed = parseAgUiSseChunk(`${buffer}\n\n`);
          for (const ev of parsed.events) {
            applyEvent(assistantMsgId, ev);
          }
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  steps: (m.steps ?? []).map((s) => ({ ...s, status: 'done' })),
                  streaming: false,
                }
              : m
          )
        );
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  error: 'Could not reach the school assistant. Please try again.',
                  streaming: false,
                }
              : m
          )
        );
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        finishedRef.current = true;
        setRunning(false);
      }
    },
    [applyEvent, location.pathname, threadId]
  );

  const handleClose = () => {
    stopRun();
    onClose();
  };

  return (
    <Drawer
      title={
        <Space size={8}>
          <RobotOutlined />
          <span>School Assistant</span>
        </Space>
      }
      placement={direction === 'rtl' ? 'left' : 'right'}
      width={520}
      open={open}
      onClose={handleClose}
      extra={
        messages.length > 0 && (
          <Button
            type="text"
            size="small"
            icon={<ClearOutlined />}
            onClick={() => {
              stopRun();
              setMessages([]);
            }}
          >
            Clear
          </Button>
        )
      }
      styles={{
        body: {
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: 16,
        },
      }}
    >
      <Flex wrap gap={6} aria-label="Quick prompts">
        {AGENT_QUICK_PROMPTS.map((chip) => (
          <Button
            key={chip}
            size="small"
            disabled={running}
            onClick={() => void sendPrompt(chip)}
          >
            {chip}
          </Button>
        ))}
      </Flex>

      <Flex
        vertical
        gap={12}
        style={{
          flex: 1,
          minHeight: 200,
          overflowY: 'auto',
          paddingBlock: 4,
        }}
      >
        {messages.length === 0 && (
          <Alert
            type="info"
            showIcon
            message="Ask about your school's live data"
            description="Choose a quick prompt above or type a question. Queries stay strictly inside your school tenant and never modify records without your confirmation."
          />
        )}

        {messages.map((msg) => (
          <Flex
            key={msg.id}
            vertical
            gap={8}
            align={msg.role === 'user' ? 'flex-end' : 'stretch'}
          >
            {msg.role === 'user' ? (
              <Tag color="blue" style={{ padding: '4px 10px', marginInlineEnd: 0, whiteSpace: 'normal' }}>
                {msg.text}
              </Tag>
            ) : (
              <Flex vertical gap={8} style={{ width: '100%' }}>
                {msg.steps && msg.steps.length > 0 && (
                  <Flex wrap gap={6}>
                    {msg.steps.map((step) => (
                      <Tag
                        key={step.name}
                        icon={
                          step.status === 'running' ? (
                            <LoadingOutlined spin />
                          ) : (
                            <CheckCircleOutlined />
                          )
                        }
                        color={step.status === 'running' ? 'processing' : 'success'}
                      >
                        {step.label}
                      </Tag>
                    ))}
                  </Flex>
                )}

                {msg.streaming && !msg.text && !msg.error && (
                  <Space size={8}>
                    <Spin size="small" />
                    <Typography.Text type="secondary">Thinking…</Typography.Text>
                  </Space>
                )}

                {msg.text && (
                  <Typography.Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                    {msg.text}
                  </Typography.Paragraph>
                )}

                {msg.error && <Alert type="error" showIcon message={msg.error} />}

                {msg.surfaces &&
                  msg.surfaces.map((surface) => (
                    <A2UIRenderer
                      key={surface.surfaceId}
                      surface={surface}
                      onNavigate={(path) => {
                        onClose();
                        onNavigate?.(path);
                      }}
                    />
                  ))}
              </Flex>
            )}
          </Flex>
        ))}
        <div ref={bottomRef} />
      </Flex>

      <Flex gap={8} align="flex-end">
        <Input.TextArea
          aria-label="Ask School Assistant"
          placeholder="Ask about attendance, fee readiness, ID cards, exams, or draft a notice…"
          autoSize={{ minRows: 1, maxRows: 4 }}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onPressEnter={(e) => {
            if (!e.shiftKey) {
              e.preventDefault();
              if (!running && prompt.trim()) void sendPrompt(prompt);
            }
          }}
        />
        {running ? (
          <Button icon={<StopOutlined />} danger onClick={stopRun}>
            Stop
          </Button>
        ) : (
          <Button
            type="primary"
            icon={<SendOutlined />}
            disabled={!prompt.trim()}
            onClick={() => void sendPrompt(prompt)}
            aria-label="Send prompt"
          >
            Send
          </Button>
        )}
      </Flex>
    </Drawer>
  );
};

export default AgentDrawer;
