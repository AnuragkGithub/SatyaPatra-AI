import http from 'node:http';
import fs from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { inferenceMode } from './model.js';
import { verifyDocument } from './engine.js';
import { prepareDocument } from './document.js';

const MAX_REQUEST_BYTES = 22 * 1024 * 1024;

async function readJson(request) {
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

function json(response, status, body) {
	response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
	response.end(JSON.stringify(body));
}

export function createAppServer() {
	const server = http.createServer(async (request, response) => {
	try {
		if (request.method === 'GET' && request.url === '/api/health') {
			return json(response, 200, { status: 'ok', inference_mode: inferenceMode(), model: process.env.PATRAM_MODEL || 'bharatgenai/Patram1.5-7B' });
		}
		if (request.method === 'GET' && request.url === '/api/metrics') {
			try {
				const report = await fs.readFile(new URL('../data/evaluation-report.json', import.meta.url), 'utf8');
				return json(response, 200, JSON.parse(report));
			} catch {
				return json(response, 200, { available: false, message: 'No measured evaluation report is available yet. Run the real-model evaluator with Patram configured.' });
			}
		}
		if (request.method === 'POST' && request.url === '/api/verify') {
			const body = await readJson(request);
			const question = String(body.question ?? '').trim();
			if (!question || question.length > 500) throw new Error('Enter a question of 1 to 500 characters.');
			const document = body.document ?? { data: body.image };
			const pages = await prepareDocument(document);
			const result = await verifyDocument(pages, question);
			return json(response, 200, { ...result, inference_mode: inferenceMode() });
		}
		if (request.method === 'GET' && request.url === '/') {
			const html = await fs.readFile(new URL('../public/index.html', import.meta.url));
			response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
			return response.end(html);
		}
		return json(response, 404, { error: 'Not found.' });
	} catch (error) {
		const status = /too large/i.test(error.message) ? 413 : /not configured|PATRAM_URL/i.test(error.message) ? 503 : 400;
		return json(response, status, { error: error.message });
	}
	});
	return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const port = Number(process.env.PORT) || 3000;
	createAppServer().listen(port, () => console.log(`SatyaPatra listening at http://localhost:${port} (${inferenceMode()} inference)`));
}
