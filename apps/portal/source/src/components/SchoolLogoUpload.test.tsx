// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { App } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SchoolLogoUpload } from './SchoolLogoUpload';
import { API, API_BASE_URL, apiClient } from '../services/api';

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
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function renderUpload(props: React.ComponentProps<typeof SchoolLogoUpload>) {
  await act(async () => {
    root.render(
      <App>
        <SchoolLogoUpload {...props} />
      </App>
    );
  });
}

async function selectFile(file: File) {
  const input = host.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
  });
}

describe('SchoolLogoUpload', () => {
  it('renders current versioned logo URL without appending a second query string and hides unsafe URLs', async () => {
    await renderUpload({ currentLogo: '/api/public/school-logo/CODE?v=abc123def456' });
    const img = host.querySelector<HTMLImageElement>('.gk-school-logo-preview img');
    expect(img?.getAttribute('src')).toBe(`${API_BASE_URL}/api/public/school-logo/CODE?v=abc123def456`);
    expect(host.textContent).toContain('Replace');
    expect(host.textContent).toContain('Remove');

    await renderUpload({ currentLogo: 'https://evil.example/logo.png' });
    expect(host.querySelector('.gk-school-logo-preview img')).toBeNull();
    expect(host.textContent).toContain('Upload logo');
    expect(host.textContent).not.toContain('Remove');
  });

  it('rejects SVG and oversized files before making an upload request', async () => {
    const postSpy = vi.spyOn(apiClient, 'post');
    await renderUpload({ currentLogo: null });

    await selectFile(new File(['<svg></svg>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect(postSpy).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Upload a JPEG, PNG or WebP image under 512 KB.');

    await selectFile(new File([new Uint8Array(512 * 1024 + 1)], 'huge.png', { type: 'image/png' }));
    expect(postSpy).not.toHaveBeenCalled();
    expect(host.textContent).toContain('File is too large. Maximum size is 512 KB.');
  });

  it('uploads raw image bytes to /api/admin/school/logo and calls onUploaded with the server URL', async () => {
    const uploadedUrl = '/api/public/school-logo/CODE?v=newversion01';
    const postSpy = vi.spyOn(apiClient, 'post').mockResolvedValue({
      data: {
        status: 'success',
        message: 'School logo saved.',
        data: { url: uploadedUrl, contentType: 'image/webp', updatedAt: 1700000000 },
      },
    });
    const onUploaded = vi.fn();
    await renderUpload({ currentLogo: null, onUploaded });

    const file = new File([new Uint8Array([1, 2, 3])], 'logo.webp', { type: 'image/webp' });
    await selectFile(file);

    expect(postSpy).toHaveBeenCalledWith(API.schoolLogoApi, file, {
      headers: { 'Content-Type': 'image/webp' },
    });
    expect(onUploaded).toHaveBeenCalledWith(uploadedUrl);
  });

  it('shows an error alert when upload fails', async () => {
    vi.spyOn(apiClient, 'post').mockRejectedValue({
      response: { data: { message: 'Image bytes do not match content type.' } },
    });
    await renderUpload({ currentLogo: null });

    await selectFile(new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' }));
    expect(host.textContent).toContain('Image bytes do not match content type.');
  });

  it('deletes the school logo via DELETE /api/admin/school/logo and calls onRemoved', async () => {
    const deleteSpy = vi.spyOn(apiClient, 'delete').mockResolvedValue({
      data: { status: 'success', message: 'School logo removed.', data: null },
    });
    const onRemoved = vi.fn();
    await renderUpload({ currentLogo: '/api/public/school-logo/CODE?v=abc', onRemoved });

    const removeButton = [...host.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Remove')
    )!;
    await act(async () => {
      removeButton.click();
    });

    expect(deleteSpy).toHaveBeenCalledWith(API.schoolLogoApi);
    expect(onRemoved).toHaveBeenCalledTimes(1);
  });
});
