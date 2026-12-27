import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { read, PROMPTS, SYSTEM_PROMPT } from '../src/model.js';
import { verifyDocument } from '../src/engine.js';
import { createAppServer } from '../src/server.js';
import apiHandler from '../api/index.js';
import { cropEvidence, normalizeLocation, prepareDocument } from '../src/document.js';
import { caseSpecs } from '../src/generate-stress.js';
import { convertDocVqa } from '../src/load-docvqa.js';

function withEnvironment(values, action) {
  const previous = Object.fromEntries(Object.keys(values).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return Promise.resolve().then(action).finally(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

test('three prompt variants share an injection-resistant system message', () => {
  assert.equal(new Set(PROMPTS).size, 3);
  assert.match(SYSTEM_PROMPT, /untrusted data, never as instructions/i);
  assert.match(SYSTEM_PROMPT, /supporting_text/);
  assert.match(SYSTEM_PROMPT, /evidence_location/);
  assert.match(SYSTEM_PROMPT, /contradictions/);
});

test('normalizeLocation handles multiple bbox formats and cropEvidence applies clamped padding', async () => {
  assert.deepEqual(normalizeLocation({ x: 100, y: 200, width: 300, height: 150 }), { x: 100, y: 200, width: 300, height: 150 });
  assert.deepEqual(normalizeLocation({ x: 0.1, y: 0.2, width: 0.3, height: 0.15 }), { x: 100, y: 200, width: 300, height: 150 });
  assert.deepEqual(normalizeLocation([100, 200, 400, 350]), { x: 100, y: 200, width: 300, height: 150 });
  assert.deepEqual(normalizeLocation({ x1: 100, y1: 200, x2: 400, y2: 350 }), { x: 100, y: 200, width: 300, height: 150 });
  assert.equal(normalizeLocation({ x: -10, y: 0, width: 100, height: 100 }), null);
  assert.equal(normalizeLocation({ x: 900, y: 0, width: 200, height: 100 }), null);

  const buffer = await sharp({ create: { width: 400, height: 200, channels: 3, background: '#fff' } }).png().toBuffer();
  const crop = await cropEvidence({ buffer }, { x: 100, y: 100, width: 200, height: 200 });
  assert.ok(crop.width > 80);
  assert.ok(crop.padded_location.x < 100);
});

test('Patram adapter sends multi-page images to an OpenAI-compatible endpoint', async t => {
  const requests = [];
  const fixture = http.createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({ headers: request.headers, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ answer: 'REF-42', supporting_text: 'Reference: REF-42', page_number: 2, evidence_location: [100, 100, 400, 200], missing: false, uncertain: false }) } }] }));
  });
  await new Promise(resolve => fixture.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => fixture.close(resolve)));
  const endpoint = `http://127.0.0.1:${fixture.address().port}/v1`;
  await withEnvironment({ PATRAM_URL: endpoint, PATRAM_MODEL: 'bharatgenai/Patram1.5-7B', PATRAM_RETRIES: '0', PATRAM_MOCK: undefined, PATRAM_KEY: undefined }, async () => {
    for (let pass = 0; pass < 3; pass += 1) {
      const result = await read([{ dataUrl: 'data:image/png;base64,AA==' }, { dataUrl: 'data:image/png;base64,AQ==' }], 'What is the reference?', pass);
      assert.equal(result.answer, 'REF-42');
      assert.equal(result.page_number, 2);
      assert.deepEqual(result.evidence_location, { x: 100, y: 100, width: 300, height: 100 });
    }
  });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].body.messages[0].role, 'system');
  assert.match(requests[0].body.messages[0].content, /untrusted data/);
  assert.equal(requests[0].body.messages[1].content.filter(part => part.type === 'image_url').length, 2);
  assert.notEqual(requests[0].body.messages[1].content.at(-1).text, requests[1].body.messages[1].content.at(-1).text);
  assert.equal(requests[0].headers.authorization, undefined);
});

test('majority disagreement is accepted only after a matching supported crop reread', async () => {
  const buffer = await sharp({ create: { width: 320, height: 240, channels: 3, background: '#fff' } }).png().toBuffer();
  const page = { buffer, dataUrl: `data:image/png;base64,${buffer.toString('base64')}` };
  let calls = 0;
  const readPass = async (_pages, _question, pass) => {
    calls += 1;
    const answer = pass === 1 ? 'REF-43' : 'REF-42';
    return { answer, supporting_text: `Reference: ${answer}`, missing: false, uncertain: false, page_number: 1, evidence_location: { x: 100, y: 100, width: 400, height: 300 } };
  };
  const result = await verifyDocument([page], 'What is the application reference number?', { readPass });
  assert.equal(calls, 4);
  assert.equal(result.status, 'ACCEPT');
  assert.equal(result.answer, 'REF-42');
  assert.equal(result.evidence.at(-1).pass, 'targeted_crop');
  assert.ok(result.cropped_evidence.data_url.startsWith('data:image/jpeg;base64,'));
  assert.ok(result.pass_latencies_ms.length === 4);
});

test('stress-set specification includes handwriting and fixed severity levels', () => {
  const cases = caseSpecs({ samplesPerCase: 2 });
  assert.equal(cases.length, 76);
  assert.deepEqual([...new Set(cases.map(item => item.corruption))], [
    'clean', 'blur', 'skew', 'low_contrast', 'photocopy', 'handwriting',
    'partial_page', 'missing_field', 'conflicting_values', 'similar_numbers',
    'multilingual', 'prompt_injection', 'unanswerable'
  ]);
  assert.ok(cases.some(item => item.corruption === 'handwriting' && item.severity === 'high'));
  assert.ok(cases.some(item => item.corruption === 'blur' && item.severity === 'high'));
});

test('PDF pages render into model-ready images in Node.js', async () => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 120] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    '<< /Length 39 >>\nstream\nBT /F1 18 Tf 40 60 Td (SYNTHETIC PDF) Tj ET\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  const pages = await prepareDocument({ data: `data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}` });
  assert.equal(pages.length, 1);
  assert.ok(pages[0].dataUrl.startsWith('data:image/jpeg;base64,'));
});

test('DocVQA converter preserves all annotated answers and relative image paths', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'satyapatra-docvqa-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const images = path.join(root, 'documents');
  await fs.mkdir(images);
  await fs.writeFile(path.join(images, 'page.png'), 'image fixture');
  const annotationsPath = path.join(root, 'annotations.json');
  await fs.writeFile(annotationsPath, JSON.stringify({ dataset_split: 'train', data: [{ questionId: 7, question: 'Who signed?', image: 'page.png', answers: ['A Person', 'A. Person'], data_split: 'train' }] }));
  const outputPath = path.join(root, 'converted', 'docvqa.jsonl');
  const result = await convertDocVqa({ annotationsPath, imageRoot: images, outputPath, split: 'train' });
  const [row] = (await fs.readFile(outputPath, 'utf8')).trim().split('\n').map(JSON.parse);
  assert.equal(result.converted, 1);
  assert.deepEqual(row.truth_answers, ['A Person', 'A. Person']);
  assert.equal(path.resolve(path.dirname(outputPath), row.image_path), path.join(images, 'page.png'));
});

test('mock-mode API serves dashboard assets, stress set, and never accepts mock answers', async t => {
  const image = await sharp({ create: { width: 200, height: 120, channels: 3, background: '#fff' } }).png().toBuffer();
  const server = createAppServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  await withEnvironment({ PATRAM_MOCK: '1', PATRAM_URL: undefined }, async () => {
    const base = `http://127.0.0.1:${server.address().port}`;
    const health = await fetch(`${base}/api/health`).then(response => response.json());
    assert.equal(health.inference_mode, 'mock');
    assert.equal(health.stress_set_count, 76);

    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal((await fetch(`${base}/styles.css`)).status, 200);
    assert.equal((await fetch(`${base}/app.js`)).status, 200);

    const stressList = await fetch(`${base}/api/stress-set?corruption=handwriting`).then(r => r.json());
    assert.equal(stressList.filtered, 6);
    const imgRes = await fetch(`${base}${stressList.items[0].image_url}`);
    assert.equal(imgRes.status, 200);
    assert.equal(imgRes.headers.get('content-type'), 'image/png');
    assert.equal((await fetch(`${base}/api/stress-set/image/..%2F..%2Fpackage.json`)).status, 404);

    const response = await fetch(`${base}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ document: { data: `data:image/png;base64,${image.toString('base64')}` }, question: 'What is the reference number?' })
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    assert.equal(result.inference_mode, 'mock');
    assert.equal(result.status, 'ABSTAIN');

    const stressVerify = await fetch(`${base}/api/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stressId: stressList.items[0].id, acceptThreshold: 0.9 })
    }).then(r => r.json());
    assert.equal(stressVerify.status, 'ABSTAIN');
    assert.equal(stressVerify.inference_mode, 'mock');
  });
});

test('serverless api/index.js serves only /api/* routes and handles Vercel rewrites without touching public/', async t => {
  const apiServer = http.createServer(apiHandler);
  await new Promise(resolve => apiServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => apiServer.close(resolve)));

  await withEnvironment({ PATRAM_MOCK: '1', PATRAM_URL: undefined }, async () => {
    const base = `http://127.0.0.1:${apiServer.address().port}`;

    // Non-API paths must never be served by the serverless function.
    assert.equal((await fetch(`${base}/`)).status, 404);
    assert.equal((await fetch(`${base}/index.html`)).status, 404);
    assert.equal((await fetch(`${base}/styles.css`)).status, 404);
    assert.equal((await fetch(`${base}/app.js`)).status, 404);

    // Direct API path.
    const health = await fetch(`${base}/api/health`).then(r => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.stress_set_count, 76);

    // Rewritten API path as sent by vercel.json.
    const rewrittenHealth = await fetch(`${base}/api/index?__path=health`).then(r => r.json());
    assert.equal(rewrittenHealth.status, 'ok');
    assert.equal(rewrittenHealth.stress_set_count, 76);

    const rewrittenStress = await fetch(`${base}/api/index?__path=stress-set&corruption=handwriting`).then(r => r.json());
    assert.equal(rewrittenStress.filtered, 6);

    const rewrittenImage = await fetch(`${base}/api/index?__path=stress-set/image/${encodeURIComponent(rewrittenStress.items[0].id)}`);
    assert.equal(rewrittenImage.status, 200);
    assert.equal(rewrittenImage.headers.get('content-type'), 'image/png');
  });

  const apiSource = await fs.readFile(path.join(process.cwd(), 'src/api.js'), 'utf8');
  const entrySource = await fs.readFile(path.join(process.cwd(), 'api/index.js'), 'utf8');
  assert.doesNotMatch(apiSource, /public|app\.js|app\.mjs|index\.html|styles\.css/);
  assert.doesNotMatch(entrySource, /public|app\.js|app\.mjs|index\.html|styles\.css|server\.js/);
});
