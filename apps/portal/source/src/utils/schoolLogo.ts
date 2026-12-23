import { API_BASE_URL } from '../services/api';

/**
 * Default Gurukull monogram favicon used when no school logo is active or after sign-out.
 * Keep in sync with `<link id="gk-favicon">` in `index.html`.
 */
export const DEFAULT_FAVICON_DATA_URL =
  'data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2214%22%20fill%3D%22%232563eb%22%2F%3E%3Ctext%20x%3D%2232%22%20y%3D%2242%22%20text-anchor%3D%22middle%22%20font-family%3D%22Inter%2Csystem-ui%2Csans-serif%22%20font-size%3D%2228%22%20font-weight%3D%22700%22%20fill%3D%22%23ffffff%22%3EGK%3C%2Ftext%3E%3C%2Fsvg%3E';

const FAVICON_LINK_ID = 'gk-favicon';
const RASTER_DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i;
const PNG_OR_JPEG_DATA_URL_RE = /^data:image\/(png|jpeg);base64,/i;
const SUPPORTED_RASTER_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

/**
 * Resolves a logo URL returned by the API into a safe URL for `<img>`, `<link rel="icon">`,
 * and `fetch()`. Accepts only same-origin relative paths (not protocol-relative `//`),
 * `blob:` URLs, or base64 PNG/JPEG/WebP data URLs. Rejects SVGs and external origins.
 */
export function resolveSafeLogoUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('blob:') || RASTER_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    if (API_BASE_URL) {
      return `${API_BASE_URL.replace(/\/+$/, '')}${trimmed}`;
    }
    return trimmed;
  }

  if (API_BASE_URL && trimmed.startsWith(`${API_BASE_URL.replace(/\/+$/, '')}/`)) {
    return trimmed;
  }

  return null;
}

/**
 * Updates the document favicon (`#gk-favicon`) to the school's logo URL, or restores
 * the default Gurukull monogram icon when `url` is null/empty/unsafe.
 */
export function applyFavicon(url: string | null | undefined): void {
  if (typeof document === 'undefined') return;

  let link = document.getElementById(FAVICON_LINK_ID) as HTMLLinkElement | null;
  if (!link) {
    link = document.querySelector<HTMLLinkElement>('link[rel~="icon"]');
    if (link) {
      link.id = FAVICON_LINK_ID;
    } else if (document.head) {
      link = document.createElement('link');
      link.id = FAVICON_LINK_ID;
      link.rel = 'icon';
      document.head.appendChild(link);
    }
  }
  if (!link) return;

  const safeUrl = resolveSafeLogoUrl(url);
  if (!safeUrl) {
    link.setAttribute('type', 'image/svg+xml');
    link.setAttribute('href', DEFAULT_FAVICON_DATA_URL);
    return;
  }

  // Clear SVG type hint so browsers decode PNG/JPEG/WebP icons using response MIME type.
  link.removeAttribute('type');
  link.setAttribute('href', safeUrl);
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read logo bytes as a data URL.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader failed for logo blob.'));
    reader.readAsDataURL(blob);
  });
}

function normalizeMime(raw: string | null | undefined): string {
  return (raw || '').split(';', 1)[0].trim().toLowerCase();
}

async function convertWebpBlobToPngDataUrl(blob: Blob): Promise<string | null> {
  if (typeof document === 'undefined') return null;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      canvas.width = bitmap.width || 1;
      canvas.height = bitmap.height || 1;
      ctx.drawImage(bitmap, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      return dataUrl.startsWith('data:image/png;base64,') ? dataUrl : null;
    } finally {
      if (typeof bitmap.close === 'function') bitmap.close();
    }
  }

  if (typeof Image === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }

  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('Could not decode WebP logo image.'));
      element.src = objectUrl;
    });
    canvas.width = img.naturalWidth || img.width || 1;
    canvas.height = img.naturalHeight || img.height || 1;
    ctx.drawImage(img, 0, 0);
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.startsWith('data:image/png;base64,') ? dataUrl : null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function normalizeDataUrlForPdfme(dataUrl: string): Promise<string | null> {
  const normalized = dataUrl.replace(/^data:image\/jpg;base64,/i, 'data:image/jpeg;base64,');
  if (PNG_OR_JPEG_DATA_URL_RE.test(normalized)) {
    return normalized;
  }
  if (/^data:image\/webp;base64,/i.test(normalized)) {
    try {
      const response = await fetch(normalized);
      const blob = await response.blob();
      return await convertWebpBlobToPngDataUrl(blob);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Fetches a school logo URL and returns a PNG or JPEG base64 data URI suitable for
 * `@pdfme/generator`. WebP images are converted to PNG via `<canvas>` so pdfme never
 * fails on WebP input. Returns `null` if unset, unsafe, non-raster, or unavailable.
 */
export async function fetchLogoDataUrl(url: string | null | undefined): Promise<string | null> {
  const safeUrl = resolveSafeLogoUrl(url);
  if (!safeUrl) return null;

  if (safeUrl.startsWith('data:')) {
    return normalizeDataUrlForPdfme(safeUrl);
  }

  try {
    const response = await fetch(safeUrl, { credentials: 'same-origin' });
    if (!response.ok) return null;

    const blob = await response.blob();
    const mime = normalizeMime(blob.type) || normalizeMime(response.headers?.get?.('content-type'));
    if (!SUPPORTED_RASTER_MIMES.has(mime)) {
      return null;
    }

    if (mime === 'image/webp') {
      return await convertWebpBlobToPngDataUrl(blob);
    }

    const rawDataUrl = await readBlobAsDataUrl(blob);
    const targetMime = mime === 'image/png' ? 'image/png' : 'image/jpeg';
    if (rawDataUrl.startsWith(`data:${targetMime};base64,`)) {
      return rawDataUrl;
    }
    const commaIndex = rawDataUrl.indexOf(',');
    if (commaIndex === -1) return null;
    return `data:${targetMime};base64,${rawDataUrl.slice(commaIndex + 1)}`;
  } catch {
    return null;
  }
}
