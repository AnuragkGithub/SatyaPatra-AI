import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { read, inferenceMode } from './model.js';
import { verifyDocument } from './engine.js';
import { prepareDocument } from './document.js';
import { decide, inferFieldType, normalizeAnswer, score } from './verify.js';

export const SWEEP_THRESHOLDS = [0, 0.3, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.88, 0.9, 0.92, 0.94, 0.95, 0.96, 1.0];

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

export function correctAnswer(answer, row) {
  const references = Array.isArray(row.truth_answers)
    ? row.truth_answers
    : row.truth === null || row.truth === undefined
      ? []
      : [row.truth];
  if (references.length === 0) return false;
  const type = inferFieldType(row.question);
  return references.some(reference => normalizeAnswer(answer, type) === normalizeAnswer(reference, type));
}

export function decideAgreement(readings, question) {
  if (!readings?.length || readings.some(reading => !reading || reading.missing || !String(reading.answer ?? '').trim())) {
    return { answer: null, status: 'ABSTAIN' };
  }
  const fieldType = inferFieldType(question);
  const answers = readings.map(reading => normalizeAnswer(reading.answer, fieldType));
  if (answers.every(answer => answer === answers[0])) return { answer: String(readings[0].answer).trim(), status: 'ACCEPT' };
  return { answer: String(readings[0].answer).trim(), status: 'REVIEW' };
}

export function selectThreshold(thresholdSweep, maxErrorRate = 0.02) {
  const eligible = thresholdSweep.filter(point => {
    if (point.accepted === 0) return false;
    const errorRate = point.accepted_answer_error_rate;
    return Number.isFinite(errorRate) && errorRate <= maxErrorRate;
  });
  if (!eligible.length) {
    return {
      recommended_threshold: 1.0,
      max_error_rate: maxErrorRate,
      coverage: 0,
      accepted_answer_error_rate: null,
      note: `No threshold achieved accepted_answer_error_rate <= ${maxErrorRate} with non-zero coverage.`
    };
  }
  const best = eligible.sort((a, b) => (b.coverage - a.coverage) || (b.threshold - a.threshold))[0];
  return {
    recommended_threshold: best.threshold,
    max_error_rate: maxErrorRate,
    coverage: best.coverage,
    accepted_answer_error_rate: best.accepted_answer_error_rate,
    accepted: best.accepted,
    note: 'Select threshold strictly on the development split and freeze before running evaluation.'
  };
}

export function buildReport(outcomes, meta) {
  const strategyNames = ['baseline', 'prompt_agreement', 'proposed_no_crop', 'proposed'];
  const comparisons = Object.fromEntries(strategyNames.map(name => [name, {
    metrics: score(outcomes.map(outcome => ({
      ...outcome[name],
      truth: outcome.expected.truth,
      truth_answers: outcome.expected.truth_answers,
      question: outcome.question
    })))
  }]));

  const baselineMetrics = comparisons.baseline.metrics;
  const proposedMetrics = comparisons.proposed.metrics;
  const deltas = {
    silent_errors_baseline: baselineMetrics.silent_errors,
    silent_errors_proposed: proposedMetrics.silent_errors,
    silent_error_reduction: baselineMetrics.silent_errors - proposedMetrics.silent_errors,
    accepted_error_rate_delta: (baselineMetrics.accepted_answer_error_rate !== null && proposedMetrics.accepted_answer_error_rate !== null)
      ? Number((proposedMetrics.accepted_answer_error_rate - baselineMetrics.accepted_answer_error_rate).toFixed(4))
      : null,
    coverage_delta: (baselineMetrics.coverage !== null && proposedMetrics.coverage !== null)
      ? Number((proposedMetrics.coverage - baselineMetrics.coverage).toFixed(4))
      : null
  };

  const byCorruption = {};
  const bySeverity = {};
  for (const outcome of outcomes) {
    const scoredRow = {
      ...outcome.proposed,
      truth: outcome.expected.truth,
      truth_answers: outcome.expected.truth_answers,
      question: outcome.question
    };
    (byCorruption[outcome.corruption] ??= []).push(scoredRow);
    (bySeverity[outcome.severity ?? 'unspecified'] ??= []).push(scoredRow);
  }

  const thresholdSweep = SWEEP_THRESHOLDS.map(threshold => ({
    threshold,
    ...score(outcomes.map(outcome => {
      const decision = decide(...outcome.proposed.readings, {
        thresholds: { accept: threshold },
        question: outcome.question,
        targetedReading: outcome.proposed.targeted_reading
      });
      return {
        ...decision,
        truth: outcome.expected.truth,
        truth_answers: outcome.expected.truth_answers,
        question: outcome.question
      };
    }))
  }));

  const failures = outcomes.flatMap(outcome => {
    const expectedText = outcome.expected.truth ?? outcome.expected.truth_answers?.join(' | ') ?? null;
    const isUnanswerable = expectedText === null;
    let failureKind = null;
    if (outcome.proposed.status === 'ACCEPT' && !outcome.proposed.correct) {
      failureKind = isUnanswerable ? 'false acceptance (unanswerable)' : 'incorrect accepted answer (silent error)';
    } else if (outcome.proposed.correct && outcome.proposed.status !== 'ACCEPT') {
      failureKind = 'correct answer sent to human path';
    }
    if (!failureKind) return [];
    return [{
      id: outcome.id,
      corruption: outcome.corruption,
      severity: outcome.severity,
      status: outcome.proposed.status,
      kind: failureKind,
      question: outcome.question,
      answer: outcome.proposed.answer,
      expected: expectedText,
      confidence_score: outcome.proposed.confidence_score,
      description: `${failureKind}; ${outcome.proposed.decision_reason}`
    }];
  }).slice(0, 50);

  return {
    available: true,
    generated_at: new Date().toISOString(),
    inference_mode: 'patram',
    model: meta.model,
    dataset: meta.dataset,
    input_manifest: meta.inputManifest,
    split: meta.split,
    examples: outcomes.length,
    configured_accept_threshold: meta.acceptThreshold,
    recommended_threshold_info: meta.split === 'dev' ? selectThreshold(thresholdSweep, meta.maxErrorRate ?? 0.02) : null,
    deltas,
    comparisons,
    by_corruption: Object.fromEntries(Object.entries(byCorruption).map(([name, cases]) => [name, { total: cases.length, ...score(cases) }])),
    by_severity: Object.fromEntries(Object.entries(bySeverity).map(([name, cases]) => [name, { total: cases.length, ...score(cases) }])),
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
    warning: 'Three prompt variants share one model and are not independent proof. Verification scores are heuristic checks, not calibrated probabilities. Choose thresholds on dev only; do not tune against the evaluation split.'
  };
}

export function evaluateRowFromReadings(row, proposed, durations, acceptThreshold) {
  const readings = proposed.readings;
  const baseline = readings[0]?.answer && !readings[0].missing
    ? { answer: String(readings[0].answer).trim(), status: 'ACCEPT' }
    : { answer: null, status: 'ABSTAIN' };
  const agreement = decideAgreement(readings, row.question);
  const noCrop = decide(...readings, { thresholds: { accept: acceptThreshold }, question: row.question });
  const expected = { truth: row.truth ?? null, truth_answers: row.truth_answers, question: row.question };
  const threePassLatency = (durations[0] ?? 0) + (durations[1] ?? 0) + (durations[2] ?? 0);
  const totalLatency = durations.reduce((sum, value) => sum + (value ?? 0), 0);

  return {
    id: row.id ?? row.question_id ?? 'unknown',
    split: row.split ?? 'unspecified',
    corruption: row.corruption ?? 'public_benchmark',
    severity: row.severity ?? 'unspecified',
    question: row.question,
    expected,
    baseline: { ...baseline, correct: correctAnswer(baseline.answer, row), latency_ms: durations[0] ?? null },
    prompt_agreement: { ...agreement, correct: correctAnswer(agreement.answer, row), latency_ms: threePassLatency },
    proposed_no_crop: { ...noCrop, correct: correctAnswer(noCrop.answer, row), latency_ms: threePassLatency },
    proposed: { ...proposed, correct: correctAnswer(proposed.answer, row), latency_ms: totalLatency }
  };
}

async function loadRows(inputFile, split, limit) {
  const source = await fs.readFile(inputFile, 'utf8');
  const rows = source.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const selected = split === 'all' ? rows : rows.filter(row => row.split === split);
  if (!selected.length) throw new Error(`No rows found for split '${split}' in ${inputFile}.`);
  return Number.isFinite(limit) && limit > 0 ? selected.slice(0, limit) : selected;
}

async function evaluate(inputFile, split, outputFile, options = {}) {
  if (inferenceMode() === 'mock') throw new Error('Benchmark evaluation rejects mock inference. Configure a real PATRAM_URL and set PATRAM_MOCK=0 or leave it unset.');
  if (inferenceMode() !== 'patram') throw new Error('Set PATRAM_URL to a real Patram 1.5 inference endpoint before evaluation.');
  const modelName = process.env.PATRAM_MODEL || 'bharatgenai/Patram1.5-7B';
  if (!/patram/i.test(modelName)) throw new Error('Evaluation only permits a Patram model; set PATRAM_MODEL to the Patram 1.5 model served by your endpoint.');

  const acceptThreshold = Number.isFinite(options.threshold)
    ? Math.max(0, Math.min(1, options.threshold))
    : Number.isFinite(Number(process.env.ACCEPT_THRESHOLD))
      ? Number(process.env.ACCEPT_THRESHOLD)
      : 0.9;
  const rows = await loadRows(inputFile, split, options.limit);
  const baseDir = path.dirname(path.resolve(inputFile));
  const outcomes = [];
  const rawPredictions = [];

  for (const [index, row] of rows.entries()) {
    if (!row.question || !row.image_path) throw new Error(`Row ${row.id ?? index + 1} must include question and image_path.`);
    const imagePath = path.resolve(baseDir, row.image_path);
    const buffer = await fs.readFile(imagePath);
    const extension = path.extname(imagePath).toLowerCase();
    const mimeType = extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.webp' ? 'image/webp' : 'image/png';
    const pages = await prepareDocument({ mimeType, data: buffer.toString('base64') });
    const durations = [];
    const readPass = async (inputPages, question, pass, readOptions) => {
      const started = performance.now();
      const reading = await read(inputPages, question, pass, readOptions);
      const duration = Number.isFinite(reading.latency_ms) ? reading.latency_ms : (performance.now() - started);
      durations[pass] = duration;
      return { ...reading, latency_ms: duration };
    };
    const proposed = await verifyDocument(pages, row.question, { readPass, acceptThreshold });
    const outcome = evaluateRowFromReadings(row, proposed, durations, acceptThreshold);
    outcomes.push(outcome);
    rawPredictions.push({
      id: outcome.id,
      inference_mode: 'patram',
      model: modelName,
      row,
      durations,
      readings: proposed.readings,
      targeted_reading: proposed.targeted_reading
    });
    console.log(`Evaluated ${index + 1}/${rows.length}: ${outcome.id} -> ${proposed.status}`);
  }

  const report = buildReport(outcomes, {
    model: modelName,
    dataset: path.basename(path.dirname(path.resolve(inputFile))) === 'stress-set' ? 'synthetic stress set' : 'DocVQA or compatible JSONL',
    inputManifest: path.basename(inputFile),
    split,
    acceptThreshold,
    maxErrorRate: options.maxErrorRate
  });

  await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
  await fs.writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`);
  if (options.savePredictions) {
    await fs.mkdir(path.dirname(path.resolve(options.savePredictions)), { recursive: true });
    await fs.writeFile(options.savePredictions, `${rawPredictions.map(item => JSON.stringify(item)).join('\n')}\n`);
  }
  console.log(JSON.stringify({ output: outputFile, examples: rows.length, deltas: report.deltas, failures: report.failures.length }, null, 2));
}

async function rescorePredictions(predictionsFile, split, outputFile, options = {}) {
  const raw = await fs.readFile(predictionsFile, 'utf8');
  const lines = raw.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  if (!lines.length) throw new Error('Prediction file is empty.');
  if (lines.some(item => item.inference_mode === 'mock' || !/patram/i.test(String(item.model ?? '')))) {
    throw new Error('Rescore rejects mock or non-Patram prediction files.');
  }
  const acceptThreshold = Number.isFinite(options.threshold)
    ? Math.max(0, Math.min(1, options.threshold))
    : Number.isFinite(Number(process.env.ACCEPT_THRESHOLD))
      ? Number(process.env.ACCEPT_THRESHOLD)
      : 0.9;
  const outcomes = lines.map(item => {
    const decision = decide(...item.readings, { thresholds: { accept: acceptThreshold }, question: item.row.question, targetedReading: item.targeted_reading });
    const proposed = { ...decision, readings: item.readings, targeted_reading: item.targeted_reading };
    return evaluateRowFromReadings(item.row, proposed, item.durations ?? [], acceptThreshold);
  });
  const report = buildReport(outcomes, {
    model: lines[0].model,
    dataset: 'rescored Patram predictions',
    inputManifest: path.basename(predictionsFile),
    split,
    acceptThreshold,
    maxErrorRate: options.maxErrorRate
  });
  await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
  await fs.writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ output: outputFile, examples: outcomes.length, deltas: report.deltas }, null, 2));
}

const input = argument('--input');
const rescore = argument('--rescore');
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const options = {
    threshold: argument('--threshold') !== undefined ? Number(argument('--threshold')) : undefined,
    limit: argument('--limit') !== undefined ? Number(argument('--limit')) : undefined,
    maxErrorRate: argument('--max-error-rate') !== undefined ? Number(argument('--max-error-rate')) : 0.02,
    savePredictions: argument('--save-predictions')
  };
  if (!input && !rescore) {
    console.error('Usage: npm run evaluate -- --input data/stress-set/manifest.jsonl --split dev|evaluation --output data/evaluation-report.json [--threshold 0.9] [--limit N] [--save-predictions PATH]');
    process.exitCode = 2;
  } else {
    try {
      if (rescore) {
        await rescorePredictions(rescore, argument('--split', 'evaluation'), argument('--output', 'data/evaluation-report.json'), options);
      } else {
        await evaluate(input, argument('--split', 'evaluation'), argument('--output', 'data/evaluation-report.json'), options);
      }
    } catch (error) {
      console.error(`Evaluation stopped: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
