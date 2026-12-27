import sharp from 'sharp';
import { createCanvas } from '@napi-rs/canvas';

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const MAX_IMAGE_PIXELS = 40_000_000;

function dataUrlBuffer(data, mimeType) {
  if (typeof data === 'string' && data.startsWith('data:')) {
    const match = data.match(/^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,([\s\S]+)$/i);
    if (!match) throw new Error('Unsupported document encoding.');
    return { mimeType: match[1].toLowerCase(), buffer: Buffer.from(match[2], 'base64') };
  }
  if (typeof data !== 'string') throw new Error('Document data must be base64 encoded.');
  return { mimeType: String(mimeType ?? '').toLowerCase(), buffer: Buffer.from(data, 'base64') };
}

async function normalizeImage(buffer) {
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
  return { buffer: normalized, dataUrl: `data:image/jpeg;base64,${normalized.toString('base64')}`, width: metadata.width, height: metadata.height };
}

async function renderPdf(buffer, maxPages) {
  let pdfjs;
  try {
    pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  } catch {
    throw new Error('PDF rendering is unavailable in this Node.js environment.');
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
    const normalized = await normalizeImage(pageBuffer);
    pages.push({ ...normalized, pageNumber });
  }
  return pages;
}

export async function prepareDocument(input, { maxBytes = 15 * 1024 * 1024, maxPages = 8 } = {}) {
  const { mimeType, buffer } = dataUrlBuffer(input.data, input.mimeType);
  if (!buffer.length || buffer.length > maxBytes) throw new Error(`Document must be between 1 byte and ${maxBytes} bytes.`);
  if (mimeType === 'application/pdf') return renderPdf(buffer, maxPages);
  if (!IMAGE_TYPES.has(mimeType)) throw new Error('Supported formats are PNG, JPEG, WebP, and PDF.');
  return [await normalizeImage(buffer)];
}

export async function cropEvidence(page, location) {
  if (!location || ![location.x, location.y, location.width, location.height].every(Number.isFinite)) return null;
  const { width, height } = await sharp(page.buffer).metadata();
  const left = Math.floor((location.x / 1000) * width);
  const top = Math.floor((location.y / 1000) * height);
  const cropWidth = Math.floor((location.width / 1000) * width);
  const cropHeight = Math.floor((location.height / 1000) * height);
  if (location.x < 0 || location.y < 0 || location.width <= 0 || location.height <= 0 || location.x + location.width > 1000 || location.y + location.height > 1000 || cropWidth < 8 || cropHeight < 8) return null;
  const cropped = await sharp(page.buffer).extract({ left, top, width: cropWidth, height: cropHeight }).jpeg({ quality: 94 }).toBuffer();
  return { buffer: cropped, dataUrl: `data:image/jpeg;base64,${cropped.toString('base64')}`, width: cropWidth, height: cropHeight };
}