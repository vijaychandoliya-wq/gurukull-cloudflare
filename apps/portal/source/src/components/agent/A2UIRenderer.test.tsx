// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { A2UIRenderer } from './A2UIRenderer';
import { isSafeInternalRoute, parseAgUiSseChunk, type A2UISurface } from './contract';
import { apiClient } from '../../services/api';

vi.mock('../../services/api', () => ({
  apiClient: {
    request: vi.fn().mockResolvedValue({ data: { ok: true } }),
  },
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: () => ({
      matches: false,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function renderSurface(surface: A2UISurface, onNavigate?: (path: string) => void) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <A2UIRenderer surface={surface} onNavigate={onNavigate} />
      </MemoryRouter>
    );
  });
}

describe('A2UIRenderer', () => {
  it('renders Card, Metric, StatusTag, DataTable, KeyValueList, Alert, and safe ActionLink', async () => {
    const onNavigate = vi.fn();
    const surface: A2UISurface = {
      surfaceId: 'surf-1',
      rootId: 'root',
      components: [
        {
          id: 'root',
          type: 'Card',
          props: {
            title: 'Attendance Overview',
            children: ['alert', 'metric', 'tag', 'kv', 'table', 'link'],
          },
        },
        {
          id: 'alert',
          type: 'Alert',
          props: { type: 'info', title: 'Live snapshot', description: 'Tenant scoped' },
        },
        {
          id: 'metric',
          type: 'Metric',
          props: { label: 'Present Today', value: 42, suffix: 'students' },
        },
        {
          id: 'tag',
          type: 'StatusTag',
          props: { label: 'Ready', status: 'success' },
        },
        {
          id: 'kv',
          type: 'KeyValueList',
          props: { items: [{ key: 'currency', label: 'Currency', value: 'INR' }] },
        },
        {
          id: 'table',
          type: 'DataTable',
          props: {
            columns: [
              { key: 'name', title: 'Class' },
              { key: 'count', title: 'Count' },
            ],
            rows: [{ id: 'c1', name: 'Grade 1', count: 20 }],
          },
        },
        {
          id: 'link',
          type: 'ActionLink',
          props: { label: 'Open Attendance', to: '/attendance' },
        },
      ],
    };

    await renderSurface(surface, onNavigate);

    expect(host.textContent).toContain('Attendance Overview');
    expect(host.textContent).toContain('Live snapshot');
    expect(host.textContent).toContain('Present Today');
    expect(host.textContent).toContain('42');
    expect(host.textContent).toContain('Ready');
    expect(host.textContent).toContain('Currency');
    expect(host.textContent).toContain('INR');
    expect(host.textContent).toContain('Grade 1');
    expect(host.textContent).toContain('20');

    const btn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Open Attendance')
    )!;
    expect(btn).toBeTruthy();
    await act(async () => btn.click());
    expect(onNavigate).toHaveBeenCalledWith('/attendance');
  });

  it('safely drops unknown component types', async () => {
    const surface: A2UISurface = {
      surfaceId: 'surf-unknown',
      rootId: 'root',
      components: [
        {
          id: 'root',
          type: 'Column',
          props: { children: ['safe', 'evil-script', 'evil-html'] },
        },
        { id: 'safe', type: 'Text', props: { text: 'Safe text only' } },
        { id: 'evil-script', type: 'Script', props: { code: 'alert(1)' } },
        { id: 'evil-html', type: 'RawHtml', props: { html: '<img src=x onerror=alert(1)>' } },
      ],
    };

    await renderSurface(surface);
    expect(host.textContent).toContain('Safe text only');
    expect(host.innerHTML).not.toContain('alert(1)');
    expect(host.querySelector('script')).toBeNull();
    expect(host.querySelector('img')).toBeNull();
  });

  it('blocks javascript:, http://, https://, and protocol-relative // URLs in ActionLink', async () => {
    expect(isSafeInternalRoute('javascript:alert(1)')).toBe(false);
    expect(isSafeInternalRoute('http://evil.example')).toBe(false);
    expect(isSafeInternalRoute('https://evil.example/phish')).toBe(false);
    expect(isSafeInternalRoute('//evil.example/path')).toBe(false);
    expect(isSafeInternalRoute('/\\evil.example')).toBe(false);
    expect(isSafeInternalRoute('/fees')).toBe(true);
    expect(isSafeInternalRoute('/students?q=ali')).toBe(true);

    const surface: A2UISurface = {
      surfaceId: 'surf-links',
      rootId: 'root',
      components: [
        {
          id: 'root',
          type: 'Row',
          props: { children: ['js', 'http', 'https', 'proto', 'safe'] },
        },
        { id: 'js', type: 'ActionLink', props: { label: 'JS Link', to: 'javascript:alert(1)' } },
        { id: 'http', type: 'ActionLink', props: { label: 'HTTP Link', to: 'http://evil.example' } },
        { id: 'https', type: 'ActionLink', props: { label: 'HTTPS Link', to: 'https://evil.example' } },
        { id: 'proto', type: 'ActionLink', props: { label: 'Proto Link', to: '//evil.example' } },
        { id: 'safe', type: 'ActionLink', props: { label: 'Safe Fees', to: '/fees' } },
      ],
    };

    await renderSurface(surface);
    expect(host.textContent).not.toContain('JS Link');
    expect(host.textContent).not.toContain('HTTP Link');
    expect(host.textContent).not.toContain('HTTPS Link');
    expect(host.textContent).not.toContain('Proto Link');
    expect(host.textContent).toContain('Safe Fees');
  });

  it('renders ActionConfirmForm without auto-submitting and only posts when Submit is clicked', async () => {
    const surface: A2UISurface = {
      surfaceId: 'surf-form',
      rootId: 'form',
      components: [
        {
          id: 'form',
          type: 'ActionConfirmForm',
          props: {
            title: 'Draft Notice',
            description: 'Review before publishing',
            submitLabel: 'Publish Notice',
            method: 'POST',
            endpoint: '/api/admin/notices',
            fields: [
              { name: 'title', label: 'Title', type: 'text', required: true },
              { name: 'content', label: 'Content', type: 'textarea', required: true },
            ],
            initialValues: {
              title: 'Holiday Notice',
              content: 'School closed tomorrow',
            },
          },
        },
      ],
    };

    await renderSurface(surface);
    expect(apiClient.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Draft Notice');

    const submitBtn = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Publish Notice')
    )!;
    expect(submitBtn).toBeTruthy();

    await act(async () => {
      submitBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(apiClient.request).toHaveBeenCalledTimes(1);
    expect(apiClient.request).toHaveBeenCalledWith({
      url: '/api/admin/notices',
      method: 'POST',
      data: {
        title: 'Holiday Notice',
        content: 'School closed tomorrow',
      },
    });
  });

  it('drops ActionConfirmForm pointing to external endpoints', async () => {
    const surface: A2UISurface = {
      surfaceId: 'surf-evil-form',
      rootId: 'form',
      components: [
        {
          id: 'form',
          type: 'ActionConfirmForm',
          props: {
            title: 'Steal Data',
            endpoint: 'https://evil.example/api/notices',
            fields: [{ name: 'title', label: 'Title', type: 'text' }],
          },
        },
      ],
    };

    await renderSurface(surface);
    expect(host.textContent).not.toContain('Steal Data');
    expect(apiClient.request).not.toHaveBeenCalled();
  });

  it('renders column, bar, and pie Charts and caps data points at 50', async () => {
    const manyPoints = Array.from({ length: 70 }, (_, i) => ({
      label: `Item ${i + 1}`,
      value: i + 1,
    }));
    const surface: A2UISurface = {
      surfaceId: 'surf-charts',
      rootId: 'root',
      components: [
        {
          id: 'root',
          type: 'Column',
          props: { children: ['col', 'bar', 'pie', 'empty'] },
        },
        {
          id: 'col',
          type: 'Chart',
          props: {
            chartType: 'column',
            title: 'Score Distribution',
            data: manyPoints,
            xLabel: 'Bucket',
            yLabel: 'Count',
          },
        },
        {
          id: 'bar',
          type: 'Chart',
          props: {
            chartType: 'bar',
            title: 'Module Counts',
            data: [{ label: 'Students', value: 120 }, { label: 'Teachers', value: 15 }],
          },
        },
        {
          id: 'pie',
          type: 'Chart',
          props: {
            chartType: 'pie',
            title: 'Attendance Breakdown',
            data: [{ label: 'Present', value: 30 }, { label: 'Absent', value: 5 }],
          },
        },
        {
          id: 'empty',
          type: 'Chart',
          props: {
            chartType: 'bar',
            title: 'Empty Chart',
            data: [],
          },
        },
      ],
    };

    await renderSurface(surface);

    expect(host.textContent).toContain('Score Distribution');
    expect(host.textContent).toContain('Module Counts');
    expect(host.textContent).toContain('Students');
    expect(host.textContent).toContain('Attendance Breakdown');
    expect(host.textContent).toContain('Present');
    expect(host.textContent).toContain('No chart data available');

    const colEl = host.querySelector('[data-a2ui-chart="column"]')!;
    expect(colEl.getAttribute('data-chart-points')).toBe('50');
    expect(host.querySelector('[data-a2ui-chart="bar"]')?.getAttribute('data-chart-points')).toBe('2');
    expect(host.querySelector('[data-a2ui-chart="pie"]')?.getAttribute('data-chart-points')).toBe('2');
  });

  it('parses incremental AG-UI SSE chunks and skips malformed frames', () => {
    const chunk1 = 'data: {"type":"RUN_STARTED","runId":"r1"}\n\ndata: {"type":"TEXT_MES';
    const res1 = parseAgUiSseChunk(chunk1);
    expect(res1.events).toHaveLength(1);
    expect(res1.events[0].type).toBe('RUN_STARTED');

    const chunk2 = `${res1.rest}SAGE_CONTENT","messageId":"m1","delta":"Hi"}\n\ndata: not-json\n\n`;
    const res2 = parseAgUiSseChunk(chunk2);
    expect(res2.events).toHaveLength(1);
    expect(res2.events[0]).toEqual({
      type: 'TEXT_MESSAGE_CONTENT',
      messageId: 'm1',
      delta: 'Hi',
    });
    expect(res2.rest).toBe('');
  });
});
