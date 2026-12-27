const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_PIXELS = 40_000_000;

let sharpLoader;
async function loadSharp() {
  if (sharpLoader === undefined) {
    sharpLoader = import('sharp')
      .then(mod => mod.default ?? mod)
      .catch(() => null);
  }
  return sharpLoader;
}

export function normalizeLocation(raw) {
  if (!raw) return null;
  let x; let y; let width; let height;

  if (Array.isArray(raw) && raw.length === 4 && raw.every(v => Number.isFinite(Number(v)))) {
    const [x1, y1, x2, y2] = raw.map(Number);
    x = x1;
    y = y1;
    width = x2 - x1;
    height = y2 - y1;
  } else if (typeof raw === 'object') {
    if ([raw.x, raw.y, raw.width, raw.height].every(v => v !== undefined && Number.isFinite(Number(v)))) {
      x = Number(raw.x);
      y = Number(raw.y);
      width = Number(raw.width);
      height = Number(raw.height);
    } else if ([raw.x1, raw.y1, raw.x2, raw.y2].every(v => v !== undefined && Number.isFinite(Number(v)))) {
      x = Number(raw.x1);
      y = Number(raw.y1);
      width = Number(raw.x2) - x;
      height = Number(raw.y2) - y;
    } else {
      return null;
    }
  } else {
    return null;
  }

  // Convert normalized 0..1 coordinates to 0..1000 space when clearly fractional.
  const maxCoord = Math.max(Math.abs(x), Math.abs(y), Math.abs(x + width), Math.abs(y + height));
  if (maxCoord > 0 && maxCoord <= 1.001) {
    x *= 1000;
    y *= 1000;
    width *= 1000;
    height *= 1000;
  }

  if (width <= 0 || height <= 0) return null;
  if (x < 0 || y < 0 || x + width > 1000 || y + height > 1000) return null;
  return {
    x: Number(x.toFixed(2)),
    y: Number(y.toFixed(2)),
    width: Number(width.toFixed(2)),
    height: Number(height.toFixed(2))
  };
}

function dataUrlBuffer(data, mimeType) {
  if (typeof data === 'string' && data.startsWith('data:')) {
    const match = data.match(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([\s\S]+)$/i);
    if (!match) throw new Error('Unsupported document encoding.');
    return { mimeType: match[1].toLowerCase(), buffer: Buffer.from(match[2], 'base64') };
  }
  if (typeof data !== 'string') throw new Error('Document data must be base64 encoded.');
  return { mimeType: String(mimeType ?? '').toLowerCase(), buffer: Buffer.from(data, 'base64') };
}

async function normalizeImage(buffer, mimeType = 'image/jpeg') {
  const sharp = await loadSharp();
  if (!sharp) {
    return {
      buffer,
      dataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      width: null,
      height: null
    };
  }
  let metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
  } catch {
    throw new Error('Could not decode the uploaded image.');
  }
  if (!metadata.width || !metadata.height || metadata.pages > 1) throw new Error('Upload a single-page PNG, JPEG, or WebP image.');
  const normalized = await sharp(buffer, { limitInputPixels: MAX_IMAGE_PIXELS })
    .rotate()
    .resize({ width: 2400, height: 3200, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 92 })
    .toBuffer();
  const normMeta = await sharp(normalized).metadata();
  return {
    buffer: normalized,
    dataUrl: `data:image/jpeg;base64,${normalized.toString('base64')}`,
    width: normMeta.width ?? metadata.width,
    height: normMeta.height ?? metadata.height
  };
}

async function renderPdf(buffer, maxPages) {
  let pdfjs;
  let createCanvas;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    ({ createCanvas } = await import('@napi-rs/canvas'));
  } catch {
    throw new Error('PDF rendering is unavailable in this environment. Upload PNG, JPEG, or WebP, or run locally with Node.js.');
  }
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, verbosity: 0 }).promise;
  } catch {
    throw new Error('Could not open this PDF. It may be encrypted, malformed, or unsupported.');
  }
  if (pdf.numPages > maxPages) throw new Error(`PDF has ${pdf.numPages} pages; the current limit is ${maxPages}.`);
  const pages = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 2400 / base.width, 3200 / base.height);
    const viewport = page.getViewport({ scale });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const pageBuffer = canvas.toBuffer('image/png');
    const normalized = await normalizeImage(pageBuffer, 'image/png');
    pages.push({ ...normalized, pageNumber });
  }
  return pages;
}

export async function prepareDocument(input, { maxBytes = 15 * 1024 * 1024, maxPages = 8 } = {}) {
  const { mimeType, buffer } = dataUrlBuffer(input.data, input.mimeType);
  if (!buffer.length || buffer.length > maxBytes) throw new Error(`Document must be between 1 byte and ${maxBytes} bytes.`);
  if (mimeType === 'application/pdf') return renderPdf(buffer, maxPages);
  if (!IMAGE_TYPES.has(mimeType)) throw new Error('Supported formats are PNG, JPEG, WebP, and PDF.');
  return [await normalizeImage(buffer, mimeType)];
}

export async function cropEvidence(page, rawLocation, { paddingRatio = 0.15 } = {}) {
  const sharp = await loadSharp();
  if (!sharp) return null;
  const location = normalizeLocation(rawLocation);
  if (!location) return null;
  const { width, height } = await sharp(page.buffer).metadata();
  if (!width || !height) return null;

  const padX = location.width * paddingRatio;
  const padY = location.height * paddingRatio;
  const paddedLocation = {
    x: Math.max(0, Number((location.x - padX).toFixed(2))),
    y: Math.max(0, Number((location.y - padY).toFixed(2))),
    width: 0,
    height: 0
  };
  paddedLocation.width = Math.min(1000 - paddedLocation.x, Number((location.width + padX * 2).toFixed(2)));
  paddedLocation.height = Math.min(1000 - paddedLocation.y, Number((location.height + padY * 2).toFixed(2)));

  const left = Math.max(0, Math.floor((paddedLocation.x / 1000) * width));
  const top = Math.max(0, Math.floor((paddedLocation.y / 1000) * height));
  const cropWidth = Math.min(width - left, Math.floor((paddedLocation.width / 1000) * width));
  const cropHeight = Math.min(height - top, Math.floor((paddedLocation.height / 1000) * height));
  if (cropWidth < 8 || cropHeight < 8) return null;

  const cropped = await sharp(page.buffer)
    .extract({ left, top, width: cropWidth, height: cropHeight })
    .jpeg({ quality: 95 })
    .toBuffer();

  return {
    buffer: cropped,
    dataUrl: `data:image/jpeg;base64,${cropped.toString('base64')}`,
    width: cropWidth,
    height: cropHeight,
    location,
    padded_location: paddedLocation
  };
}
