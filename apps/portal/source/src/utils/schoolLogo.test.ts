// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_URL } from '../services/api';
import {
  DEFAULT_FAVICON_DATA_URL,
  applyFavicon,
  fetchLogoDataUrl,
  resolveSafeLogoUrl,
} from './schoolLogo';

const expectedLogoUrl = (path: string) => `${API_BASE_URL}${path}`;

const ONE_BY_ONE_PNG_BYTES = Uint8Array.from([
  137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
  0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0, 5,
  0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
]);

describe('resolveSafeLogoUrl', () => {
  it('accepts same-origin relative paths, blob URLs, and raster data URLs', () => {
    expect(resolveSafeLogoUrl('/api/public/school-logo/RAJESH?v=123')).toBe(
      expectedLogoUrl('/api/public/school-logo/RAJESH?v=123')
    );
    expect(resolveSafeLogoUrl('blob:https://rajesh.gurukull.in/abc')).toBe(
      'blob:https://rajesh.gurukull.in/abc'
    );
    expect(resolveSafeLogoUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(resolveSafeLogoUrl('data:image/webp;base64,AAAA')).toBe('data:image/webp;base64,AAAA');
  });

  it('rejects unsafe, external, protocol-relative, and SVG URLs', () => {
    expect(resolveSafeLogoUrl(null)).toBeNull();
    expect(resolveSafeLogoUrl('')).toBeNull();
    expect(resolveSafeLogoUrl('javascript:alert(1)')).toBeNull();
    expect(resolveSafeLogoUrl('//evil.example/logo.png')).toBeNull();
    expect(resolveSafeLogoUrl('https://evil.example/logo.png')).toBeNull();
    expect(resolveSafeLogoUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
  });
});

describe('applyFavicon', () => {
  beforeEach(() => {
    document.head.innerHTML = `<link id="gk-favicon" rel="icon" type="image/svg+xml" href="${DEFAULT_FAVICON_DATA_URL}" />`;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates #gk-favicon to a versioned school logo URL and clears SVG type hint', () => {
    applyFavicon('/api/public/school-logo/RAJESH?v=99');
    const link = document.getElementById('gk-favicon') as HTMLLinkElement;
    expect(link.getAttribute('href')).toBe(expectedLogoUrl('/api/public/school-logo/RAJESH?v=99'));
    expect(link.getAttribute('type')).toBeNull();
  });

  it('restores the default Gurukull SVG favicon on null or unsafe URLs', () => {
    applyFavicon('/api/public/school-logo/RAJESH?v=99');
    applyFavicon(null);
    const link = document.getElementById('gk-favicon') as HTMLLinkElement;
    expect(link.getAttribute('href')).toBe(DEFAULT_FAVICON_DATA_URL);
    expect(link.getAttribute('type')).toBe('image/svg+xml');

    applyFavicon('/api/public/school-logo/RAJESH?v=100');
    applyFavicon('https://evil.example/icon.png');
    expect(link.getAttribute('href')).toBe(DEFAULT_FAVICON_DATA_URL);
  });

  it('creates #gk-favicon when absent from the document head', () => {
    document.head.innerHTML = '';
    applyFavicon('/api/public/school-logo/RAJESH?v=1');
    const link = document.getElementById('gk-favicon') as HTMLLinkElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute('rel')).toBe('icon');
    expect(link.getAttribute('href')).toBe(expectedLogoUrl('/api/public/school-logo/RAJESH?v=1'));
  });
});

describe('fetchLogoDataUrl', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('returns null for empty or unsafe URLs without fetching', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(await fetchLogoDataUrl(null)).toBeNull();
    expect(await fetchLogoDataUrl('https://evil.example/logo.png')).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('returns PNG and JPEG data URLs directly and normalizes image/jpg', async () => {
    expect(await fetchLogoDataUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(await fetchLogoDataUrl('data:image/jpg;base64,BBBB')).toBe(
      'data:image/jpeg;base64,BBBB'
    );
  });

  it('fetches PNG and JPEG blobs and encodes them as base64 data URIs', async () => {
    const pngBlob = new Blob([ONE_BY_ONE_PNG_BYTES], { type: 'image/png' });
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      blob: async () => pngBlob,
      headers: new Headers({ 'content-type': 'image/png' }),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchLogoDataUrl('/api/public/school-logo/RAJESH?v=1');
    expect(fetchSpy).toHaveBeenCalledWith(expectedLogoUrl('/api/public/school-logo/RAJESH?v=1'), {
      credentials: 'same-origin',
    });
    expect(result).toMatch(/^data:image\/png;base64,/);
  });

  it('rejects HTTP errors and SVG responses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }).mockResolvedValueOnce({
        ok: true,
        blob: async () => new Blob(['<svg></svg>'], { type: 'image/svg+xml' }),
        headers: new Headers({ 'content-type': 'image/svg+xml' }),
      })
    );

    expect(await fetchLogoDataUrl('/api/public/school-logo/MISSING')).toBeNull();
    expect(await fetchLogoDataUrl('/api/public/school-logo/SVG')).toBeNull();
  });

  it('converts WebP blobs to PNG data URIs via canvas so pdfme stays compatible', async () => {
    const webpBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => webpBlob,
        headers: new Headers({ 'content-type': 'image/webp' }),
      })
    );

    const closeSpy = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn().mockResolvedValue({ width: 16, height: 16, close: closeSpy })
    );

    const drawImage = vi.fn();
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue({ drawImage } as unknown as CanvasRenderingContext2D);
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,CONVERTEDPNG==');

    const result = await fetchLogoDataUrl('/api/public/school-logo/RAJESH?v=webp');
    expect(result).toBe('data:image/png;base64,CONVERTEDPNG==');
    expect(getContextSpy).toHaveBeenCalledWith('2d');
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(toDataUrlSpy).toHaveBeenCalledWith('image/png');
    expect(closeSpy).toHaveBeenCalledTimes(1);
  });

  it('returns null cleanly when WebP canvas context is unavailable', async () => {
    const webpBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'image/webp' });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        blob: async () => webpBlob,
        headers: new Headers({ 'content-type': 'image/webp' }),
      })
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);

    expect(await fetchLogoDataUrl('/api/public/school-logo/RAJESH?v=webp')).toBeNull();
  });
});
