import { read as patramRead } from './model.js';
import { cropEvidence } from './document.js';
import { decide, inferFieldType, normalizeAnswer } from './verify.js';

const configuredThreshold = Number(process.env.ACCEPT_THRESHOLD);

export async function verifyDocument(pages, question, { readPass = patramRead, acceptThreshold = Number.isFinite(configuredThreshold) ? configuredThreshold : 0.9 } = {}) {
  const readings = [];
  for (let pass = 0; pass < 3; pass += 1) {
    readings.push({ ...(await readPass(pages.map(page => ({ dataUrl: page.dataUrl })), question, pass)), question });
  }

  let targetedReading;
  let croppedEvidence;
  const thresholds = { accept: acceptThreshold };
  const preliminary = decide(...readings, { thresholds });
  if (preliminary.status !== 'ACCEPT' && readings.every(reading => !reading.missing)) {
    const fieldType = inferFieldType(question);
    const answerCounts = new Map();
    for (const reading of readings) {
      const normalized = normalizeAnswer(reading.answer, fieldType);
      answerCounts.set(normalized, (answerCounts.get(normalized) ?? 0) + 1);
    }
    const majority = [...answerCounts.entries()].sort((left, right) => right[1] - left[1])[0]?.[0];
    const candidate = readings.find(reading => normalizeAnswer(reading.answer, fieldType) === majority && reading.evidence_location);
    const pageNumber = candidate?.page_number ?? 1;
    const sourcePage = pages[pageNumber - 1];
    if (candidate && sourcePage) {
      const crop = await cropEvidence(sourcePage, candidate.evidence_location);
      if (crop) {
        croppedEvidence = { data_url: crop.dataUrl, page_number: pageNumber };
        targetedReading = { ...(await readPass([{ dataUrl: crop.dataUrl }], question, 3, { cropPage: pageNumber })), page_number: pageNumber, question };
      }
    }
  }

  return {
    ...decide(...readings, { thresholds, targetedReading }),
    readings,
    targeted_reading: targetedReading ?? null,
    cropped_evidence: croppedEvidence ?? null
  };
}