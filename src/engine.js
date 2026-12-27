import { read as patramRead } from './model.js';
import { cropEvidence } from './document.js';
import { decide, inferFieldType, normalizeAnswer } from './verify.js';

const configuredThreshold = Number(process.env.ACCEPT_THRESHOLD);

export async function verifyDocument(pages, question, { readPass = patramRead, acceptThreshold = Number.isFinite(configuredThreshold) ? configuredThreshold : 0.9 } = {}) {
  const startedTotal = performance.now();
  const readings = [];
  const passLatencies = [];

  for (let pass = 0; pass < 3; pass += 1) {
    const started = performance.now();
    const reading = await readPass(pages.map(page => ({ dataUrl: page.dataUrl })), question, pass);
    const elapsed = Number.isFinite(reading?.latency_ms) ? reading.latency_ms : Math.round(performance.now() - started);
    passLatencies.push(elapsed);
    readings.push({ ...reading, question, latency_ms: elapsed });
  }

  let targetedReading;
  let croppedEvidence;
  const thresholds = { accept: acceptThreshold };
  const preliminary = decide(...readings, { thresholds, question });

  if (preliminary.status !== 'ACCEPT' && readings.every(reading => !reading.missing)) {
    const fieldType = inferFieldType(question);
    const answerCounts = new Map();
    for (const reading of readings) {
      const normalized = normalizeAnswer(reading.answer, fieldType);
      answerCounts.set(normalized, (answerCounts.get(normalized) ?? 0) + 1);
    }
    const majority = [...answerCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0];
    const candidate =
      readings.find(reading => normalizeAnswer(reading.answer, fieldType) === majority && reading.evidence_location) ??
      readings.find(reading => reading.evidence_location);
    const pageNumber = candidate?.page_number ?? 1;
    const sourcePage = pages[pageNumber - 1];
    if (candidate && sourcePage) {
      const crop = await cropEvidence(sourcePage, candidate.evidence_location);
      if (crop) {
        croppedEvidence = {
          data_url: crop.dataUrl,
          page_number: pageNumber,
          width: crop.width,
          height: crop.height,
          location: crop.location,
          padded_location: crop.padded_location
        };
        const started = performance.now();
        const rawTargeted = await readPass([{ dataUrl: crop.dataUrl }], question, 3, { cropPage: pageNumber });
        const elapsed = Number.isFinite(rawTargeted?.latency_ms) ? rawTargeted.latency_ms : Math.round(performance.now() - started);
        passLatencies.push(elapsed);
        targetedReading = { ...rawTargeted, page_number: pageNumber, question, latency_ms: elapsed };
      }
    }
  }

  const decision = decide(...readings, { thresholds, question, targetedReading });
  return {
    ...decision,
    question,
    readings,
    targeted_reading: targetedReading ?? null,
    cropped_evidence: croppedEvidence ?? null,
    pass_latencies_ms: passLatencies,
    total_latency_ms: Math.round(performance.now() - startedTotal),
    page_count: pages.length
  };
}
