import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { read, inferenceMode } from './model.js';
import { verifyDocument } from './engine.js';
import { prepareDocument } from './document.js';
import { decide, inferFieldType, normalizeAnswer, score } from './verify.js';

const SWEEP_THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.92, 0.94, 0.96];

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

function correctAnswer(answer, row) {
  const references = Array.isArray(row.truth_answers) ? row.truth_answers : row.truth === null || row.truth === undefined ? [] : [row.truth];
  const type = inferFieldType(row.question);
  return references.some(reference => normalizeAnswer(answer, type) === normalizeAnswer(reference, type));
}

function decideAgreement(readings, question) {
  if (readings.some(reading => reading.missing || !reading.answer)) return { answer: null, status: 'ABSTAIN' };
  const fieldType = inferFieldType(question);
  const answers = readings.map(reading => normalizeAnswer(reading.answer, fieldType));
  if (answers.every(answer => answer === answers[0])) return { answer: readings[0].answer, status: 'ACCEPT' };
  return { answer: readings[0].answer, status: 'REVIEW' };
}

async function loadRows(inputFile, split) {
  const source = await fs.readFile(inputFile, 'utf8');
  const rows = source.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const selected = split === 'all' ? rows : rows.filter(row => row.split === split);
  if (!selected.length) throw new Error(`No rows found for split '${split}' in ${inputFile}.`);
  return selected;
}

async function evaluate(inputFile, split, outputFile) {
  if (inferenceMode() === 'mock') throw new Error('Benchmark evaluation rejects mock inference. Configure a real PATRAM_URL and set PATRAM_MOCK=0 or leave it unset.');
  if (inferenceMode() !== 'patram') throw new Error('Set PATRAM_URL to a real Patram 1.5 inference endpoint before evaluation.');
  const modelName = process.env.PATRAM_MODEL || 'bharatgenai/Patram1.5-7B';
  if (!/patram/i.test(modelName)) throw new Error('Evaluation only permits a Patram model; set PATRAM_MODEL to the Patram 1.5 model served by your endpoint.');
  const rows = await loadRows(inputFile, split);
  const baseDir = path.dirname(path.resolve(inputFile));
  const outcomes = [];

  for (const [index, row] of rows.entries()) {
    if (!row.question || !row.image_path) throw new Error(`Row ${row.id ?? index + 1} must include question and image_path.`);
    const imagePath = path.resolve(baseDir, row.image_path);
    const buffer = await fs.readFile(imagePath);
    const extension = path.extname(imagePath).toLowerCase();
    const mimeType = extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.webp' ? 'image/webp' : 'image/png';
    const pages = await prepareDocument({ mimeType, data: buffer.toString('base64') });
    const durations = [];
    const readPass = async (inputPages, question, pass, options) => {
      const started = performance.now();
      const reading = await read(inputPages, question, pass, options);
      const duration = performance.now() - started;
      durations[pass] = duration;
      return { ...reading, latency_ms: duration };
    };
    const proposed = await verifyDocument(pages, row.question, { readPass });
    const readings = proposed.readings;
    const baseline = readings[0]?.answer && !readings[0].missing
      ? { answer: readings[0].answer, status: 'ACCEPT' }
      : { answer: null, status: 'ABSTAIN' };
    const agreement = decideAgreement(readings, row.question);
    const expected = { truth: row.truth ?? null, truth_answers: row.truth_answers, question: row.question };
    outcomes.push({
      id: row.id ?? row.question_id ?? String(index + 1),
      split: row.split ?? split,
      corruption: row.corruption ?? 'public_benchmark',
      severity: row.severity ?? 'unspecified',
      question: row.question,
      expected,
      baseline: { ...baseline, correct: correctAnswer(baseline.answer, row), latency_ms: durations[0] ?? null },
      prompt_agreement: { ...agreement, correct: correctAnswer(agreement.answer, row), latency_ms: durations.reduce((sum, value) => sum + (value ?? 0), 0) },
      proposed: { ...proposed, correct: correctAnswer(proposed.answer, row), latency_ms: durations.reduce((sum, value) => sum + (value ?? 0), 0) }
    });
    console.log(`Evaluated ${index + 1}/${rows.length}: ${row.id ?? row.question_id ?? index + 1}`);
  }

  const comparisons = Object.fromEntries(['baseline', 'prompt_agreement', 'proposed'].map(name => [name, {
    metrics: score(outcomes.map(outcome => ({ ...outcome[name], truth: outcome.expected.truth, truth_answers: outcome.expected.truth_answers, question: outcome.question })))
  }]));
  const byCorruption = {};
  for (const outcome of outcomes) {
    (byCorruption[outcome.corruption] ??= []).push({ ...outcome.proposed, truth: outcome.expected.truth, truth_answers: outcome.expected.truth_answers, question: outcome.question });
  }
  const thresholdSweep = SWEEP_THRESHOLDS.map(threshold => ({
    threshold,
    ...score(outcomes.map(outcome => {
      const decision = decide(...outcome.proposed.readings, { thresholds: { accept: threshold }, targetedReading: outcome.proposed.targeted_reading });
      return { ...decision, truth: outcome.expected.truth, truth_answers: outcome.expected.truth_answers, question: outcome.question };
    }))
  }));
  const failures = outcomes.flatMap(outcome => {
    const failureKind = outcome.proposed.status === 'ACCEPT' && !outcome.proposed.correct ? 'incorrect accepted answer' : outcome.proposed.correct && outcome.proposed.status !== 'ACCEPT' ? 'correct answer sent to human path' : null;
    if (!failureKind) return [];
    return [{
      id: outcome.id,
      corruption: outcome.corruption,
      severity: outcome.severity,
      status: outcome.proposed.status,
      kind: failureKind,
      answer: outcome.proposed.answer,
      expected: outcome.expected.truth ?? outcome.expected.truth_answers?.join(' | ') ?? null,
      description: `${failureKind}; ${outcome.proposed.decision_reason}`
    }];
  }).slice(0, 25);

  const report = {
    available: true,
    generated_at: new Date().toISOString(),
    inference_mode: 'patram',
    model: modelName,
    dataset: path.basename(path.dirname(path.resolve(inputFile))) === 'stress-set' ? 'synthetic stress set' : 'DocVQA or compatible JSONL',
    input_manifest: path.basename(inputFile),
    split,
    examples: rows.length,
    configured_accept_threshold: Number.isFinite(Number(process.env.ACCEPT_THRESHOLD)) ? Number(process.env.ACCEPT_THRESHOLD) : 0.9,
    comparisons,
    by_corruption: Object.fromEntries(Object.entries(byCorruption).map(([name, cases]) => [name, { total: cases.length, ...score(cases) }])),
    threshold_sweep: thresholdSweep,
    failures,
    metric_denominators: {
      exact_match_accuracy: 'Correct answers divided by all answerable questions, including REVIEW and ABSTAIN outcomes.',
      accepted_answer_accuracy: 'Correct ACCEPT outcomes divided by all ACCEPT outcomes; unanswerable ACCEPT outcomes count as incorrect.',
      accepted_answer_error_rate: 'Incorrect ACCEPT outcomes divided by all ACCEPT outcomes.',
      coverage: 'ACCEPT outcomes divided by all questions, including unanswerable questions.',
      review_rate: 'REVIEW outcomes divided by all questions.',
      abstention_rate: 'ABSTAIN outcomes divided by all questions.',
      false_acceptance_rate: 'Unanswerable questions marked ACCEPT divided by all unanswerable questions.',
      false_rejection_rate: 'Answerable questions marked REVIEW or ABSTAIN divided by all answerable questions.',
      mean_latency_ms: 'Arithmetic mean of model inference latency per example for the named strategy; preprocessing excluded.'
    },
    warning: 'Three prompt variants share one model and are not independent proof. Verification scores are heuristic checks, not calibrated probabilities. Choose thresholds on dev only; do not tune against evaluation split.'
  };

  await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
  await fs.writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ output: outputFile, examples: rows.length, comparisons, failures: failures.length }, null, 2));
}

const input = argument('--input');
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!input) {
    console.error('Usage: npm run evaluate -- --input data/stress-set/manifest.jsonl --split dev|evaluation --output data/evaluation-report.json');
    process.exitCode = 2;
  } else {
    try {
      await evaluate(input, argument('--split', 'evaluation'), argument('--output', 'data/evaluation-report.json'));
    } catch (error) {
      console.error(`Evaluation stopped: ${error.message}`);
      process.exitCode = 1;
    }
  }
}