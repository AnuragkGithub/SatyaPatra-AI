import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { inferenceMode } from './model.js';
import { BASE_HEADERS, handleApiRequest, resolveExistingDir, sendJson } from './api.js';

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const STATIC_ASSETS = new Map([
  ['/', { filename: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/index.html', { filename: 'index.html', contentType: 'text/html; charset=utf-8' }],
  ['/styles.css', { filename: 'styles.css', contentType: 'text/css; charset=utf-8' }],
  ['/app.js', { filename: 'app.js', contentType: 'application/javascript; charset=utf-8' }]
]);

async function sendStatic(response, publicDir, filename, contentType) {
  const target = path.join(publicDir, filename);
  const content = await fs.readFile(target);
  response.writeHead(200, { ...BASE_HEADERS, 'Content-Type': contentType });
  response.end(content);
}

export async function handleRequest(request, response) {
  const url = new URL(request.url ?? '/', 'http://localhost');
  if (url.pathname.startsWith('/api/')) {
    return handleApiRequest(request, response);
  }

  try {
    const asset = request.method === 'GET' ? STATIC_ASSETS.get(url.pathname) : null;
    if (asset) {
      const publicDir = await resolveExistingDir(path.join(MODULE_ROOT, 'public'), path.join(process.cwd(), 'public'));
      return await sendStatic(response, publicDir, asset.filename, asset.contentType);
    }
    return sendJson(response, 404, { error: 'Not found.' });
  } catch (error) {
    return sendJson(response, 500, { error: error.message });
  }
}

export function createAppServer() {
  return http.createServer(handleRequest);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT) || 3000;
  createAppServer().listen(port, () => console.log(`SatyaPatra listening at http://localhost:${port} (${inferenceMode()} inference)`));
}
