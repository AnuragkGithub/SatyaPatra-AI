import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferenceMode } from './model.js';
import { verifyDocument } from './engine.js';
import { prepareDocument } from './document.js';

const MAX_REQUEST_BYTES = 22 * 1024 * 1024;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const BASE_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY'
};

export async function resolveExistingDir(...candidates) {
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      // try next candidate
    }
  }
  return candidates[0];
}

async function getDataDirs() {
  const dataDir = await resolveExistingDir(path.join(MODULE_ROOT, 'data'), path.join(process.cwd(), 'data'));
  const stressDir = path.join(dataDir, 'stress-set');
  return { dataDir, stressDir, stressManifest: path.join(stressDir, 'manifest.jsonl') };
}

async function readJson(request) {
  // Support serverless platforms (e.g. Vercel) that pre-parse JSON request bodies.
  if (request.body !== undefined && request.body !== null) {
    if (typeof request.body === 'object' && !Buffer.isBuffer(request.body)) return request.body;
    const text = Buffer.isBuffer(request.body) ? request.body.toString('utf8') : String(request.body);
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('Request body must be valid JSON.');
    }
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_REQUEST_BYTES) throw new Error('Request is too large; maximum upload is 15 MB.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('Request body must be valid JSON.');
  }
}

export function sendJson(response, status, body) {
  response.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function loadStressManifest(manifestPath) {
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    return raw.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  } catch {
    return [];
  }
}

function safeStressImagePath(stressDir, relativePath) {
  const resolved = path.resolve(stressDir, relativePath);
  if (!resolved.startsWith(stressDir + path.sep)) return null;
  return resolved;
}

async function fileExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

function resolveApiUrl(rawUrl) {
  const url = new URL(rawUrl ?? '/', 'http://localhost');
  if (url.pathname === '/api/index' && url.searchParams.has('__path')) {
    const subPath = url.searchParams.get('__path') || '';
    url.pathname = `/api/${subPath.replace(/^\/+/, '')}`;
    url.searchParams.delete('__path');
  }
  return url;
}

export async function handleApiRequest(request, response) {
  try {
    const url = resolveApiUrl(request.url);
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) {
      return sendJson(response, 404, { error: 'Not found.' });
    }

    const { dataDir, stressDir, stressManifest } = await getDataDirs();

    if (request.method === 'GET' && pathname === '/api/health') {
      const manifest = await loadStressManifest(stressManifest);
      const threshold = Number(process.env.ACCEPT_THRESHOLD);
      return sendJson(response, 200, {
        status: 'ok',
        inference_mode: inferenceMode(),
        model: process.env.PATRAM_MODEL || 'bharatgenai/Patram1.5-7B',
        endpoint_configured: Boolean(process.env.PATRAM_URL),
        accept_threshold: Number.isFinite(threshold) ? threshold : 0.9,
        stress_set_count: manifest.length
      });
    }

    if (request.method === 'GET' && pathname === '/api/metrics') {
      const splitParam = url.searchParams.get('split') || 'evaluation';
      const evalPath = path.join(dataDir, 'evaluation-report.json');
      const devPath = path.join(dataDir, 'dev-report.json');
      const availableSplits = [];
      if (await fileExists(devPath)) availableSplits.push('dev');
      if (await fileExists(evalPath)) availableSplits.push('evaluation');
      const targetPath = splitParam === 'dev' ? devPath : evalPath;
      if (await fileExists(targetPath)) {
        const report = JSON.parse(await fs.readFile(targetPath, 'utf8'));
        return sendJson(response, 200, { ...report, available_splits: availableSplits });
      }
      return sendJson(response, 200, {
        available: false,
        split: splitParam,
        available_splits: availableSplits,
        message: `No measured ${splitParam} report is available yet. Run the real-model evaluator with Patram 1.5 configured.`
      });
    }

    if (request.method === 'GET' && pathname === '/api/stress-set') {
      const corruptionFilter = url.searchParams.get('corruption');
      const splitFilter = url.searchParams.get('split');
      const all = await loadStressManifest(stressManifest);
      const corruptions = [...new Set(all.map(item => item.corruption))];
      const items = all
        .filter(item => (!corruptionFilter || item.corruption === corruptionFilter) && (!splitFilter || item.split === splitFilter))
        .map(item => ({
          id: item.id,
          split: item.split,
          corruption: item.corruption,
          severity: item.severity,
          question: item.question,
          truth: item.truth,
          synthetic_handwriting: Boolean(item.synthetic_handwriting),
          image_url: `/api/stress-set/image/${encodeURIComponent(item.id)}`
        }));
      return sendJson(response, 200, { total: all.length, filtered: items.length, corruptions, items });
    }

    if (request.method === 'GET' && pathname.startsWith('/api/stress-set/image/')) {
      const id = decodeURIComponent(pathname.slice('/api/stress-set/image/'.length));
      if (!/^synthetic-\d{4}$/.test(id)) return sendJson(response, 404, { error: 'Stress-set image not found.' });
      const manifest = await loadStressManifest(stressManifest);
      const entry = manifest.find(item => item.id === id);
      if (!entry) return sendJson(response, 404, { error: 'Stress-set image not found.' });
      const imagePath = safeStressImagePath(stressDir, entry.image_path);
      if (!imagePath) return sendJson(response, 400, { error: 'Invalid image path.' });
      const buffer = await fs.readFile(imagePath);
      response.writeHead(200, { ...BASE_HEADERS, 'Content-Type': 'image/png' });
      return response.end(buffer);
    }

    if (request.method === 'POST' && pathname === '/api/verify') {
      const body = await readJson(request);
      let document = body.document ?? (body.image ? { data: body.image } : null);
      let question = String(body.question ?? '').trim();

      if (body.stressId) {
        const stressId = String(body.stressId);
        if (!/^synthetic-\d{4}$/.test(stressId)) throw new Error('Invalid stress-set sample ID.');
        const manifest = await loadStressManifest(stressManifest);
        const entry = manifest.find(item => item.id === stressId);
        if (!entry) throw new Error(`Stress-set sample '${stressId}' was not found.`);
        const imagePath = safeStressImagePath(stressDir, entry.image_path);
        if (!imagePath) throw new Error('Invalid stress-set image path.');
        const buffer = await fs.readFile(imagePath);
        document = { mimeType: 'image/png', data: buffer.toString('base64') };
        if (!question) question = entry.question;
      }

      if (!document || !document.data) throw new Error('Upload a document or select a synthetic stress-set sample.');
      if (!question || question.length > 500) throw new Error('Enter a question of 1 to 500 characters.');

      const configuredThreshold = Number(process.env.ACCEPT_THRESHOLD);
      const requestedThreshold = body.acceptThreshold !== undefined && body.acceptThreshold !== null && body.acceptThreshold !== ''
        ? Number(body.acceptThreshold)
        : (Number.isFinite(configuredThreshold) ? configuredThreshold : 0.9);
      if (!Number.isFinite(requestedThreshold) || requestedThreshold < 0 || requestedThreshold > 1) {
        throw new Error('Accept threshold must be a number between 0 and 1.');
      }

      const pages = await prepareDocument(document);
      const result = await verifyDocument(pages, question, { acceptThreshold: requestedThreshold });
      return sendJson(response, 200, {
        ...result,
        threshold_used: requestedThreshold,
        inference_mode: inferenceMode(),
        model: process.env.PATRAM_MODEL || 'bharatgenai/Patram1.5-7B'
      });
    }

    return sendJson(response, 404, { error: 'Not found.' });
  } catch (error) {
    const status = /too large/i.test(error.message) ? 413 : /not configured|PATRAM_URL/i.test(error.message) ? 503 : 400;
    return sendJson(response, status, { error: error.message });
  }
}

export default handleApiRequest;
