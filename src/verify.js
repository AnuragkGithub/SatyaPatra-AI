import { checkReadingsForInjection } from './security.js';

const CURRENCY_TOKENS = /(?:₹|\$|€|£|\binr\b|\birs\b|\brs\.?|\busd\b|\beur\b|\bgbp\b|\/-|,|\s)/gi;

const MONTH_INDEX = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12
};

export function inferFieldType(question = '') {
  const text = String(question).toLowerCase();
  if (/\bpan\b|permanent account number/.test(text)) return 'pan';
  if (/\bgstin\b|\bgst\s*(?:no|number|id)\b/.test(text)) return 'gstin';
  if (/\bifsc\b/.test(text)) return 'ifsc';
  if (/\bemail\b|e-mail/.test(text)) return 'email';
  if (/\bphone\b|\bmobile\b|contact\s*(?:no|number)|\btel\b/.test(text)) return 'phone';
  if (/\bpin\s*code\b|\bpincode\b|\bpostal\s*code\b|\bzip\s*code\b/.test(text)) return 'pin_code';
  if (/\bpercent|\bpercentage\b|rate\s*%/.test(text)) return 'percentage';
  if (/amount|price|cost|fee|salary|income|total|balance|rupees|\bpay\b|राशि|रकम|रुपये|मूल्य|भुगतान|वेतन|शुल्क/.test(text)) return 'amount';
  if (/date|when|\bday\b|\byear\b|\bmonth\b|तारीख|दिनांक|तिथि|वर्ष|माह/.test(text)) return 'date';
  if (/number|id\b|identifier|reference|account|application|invoice|receipt|\bcode\b|संख्या|संदर्भ|क्रमांक|खाता|आवेदन/.test(text)) return 'identifier';
  if (/name|who|whose|applicant|नाम|किसने|कौन|आवेदक/.test(text)) return 'name';
  return 'text';
}

function compact(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('en').replace(/[\p{P}\p{Z}\s]/gu, '');
}

function dateParts(value) {
  const text = String(value ?? '').trim();
  let match = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (match) {
    let [, day, month, year] = match;
    if (year.length === 2) year = `${Number(year) >= 50 ? '19' : '20'}${year}`;
    return [Number(year), Number(month), Number(day)];
  }
  match = text.match(/^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/);
  if (match) return [Number(match[1]), Number(match[2]), Number(match[3])];

  // Parse textual month formats explicitly to avoid local-timezone UTC shifts.
  match = text.match(/^(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+([A-Za-z]+)[\s,./-]+(\d{2,4})$/);
  if (match) {
    const month = MONTH_INDEX[match[2].toLowerCase()];
    if (month) {
      let year = match[3];
      if (year.length === 2) year = `${Number(year) >= 50 ? '19' : '20'}${year}`;
      return [Number(year), month, Number(match[1])];
    }
  }
  match = text.match(/^([A-Za-z]+)[\s,./-]+(\d{1,2})(?:st|nd|rd|th)?[\s,./-]+(\d{2,4})$/);
  if (match) {
    const month = MONTH_INDEX[match[1].toLowerCase()];
    if (month) {
      let year = match[3];
      if (year.length === 2) year = `${Number(year) >= 50 ? '19' : '20'}${year}`;
      return [Number(year), month, Number(match[2])];
    }
  }
  return null;
}

function isValidCalendarParts(parts) {
  if (!parts) return false;
  const [year, month, day] = parts;
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
}

export function normalizeAnswer(value, fieldType = 'text') {
  const text = String(value ?? '').normalize('NFKC').trim();
  if (!text) return '';
  if (fieldType === 'amount') {
    const stripped = text.replace(CURRENCY_TOKENS, '');
    const numericMatch = stripped.match(/^[+-]?\d+(?:\.\d+)?$/);
    if (numericMatch) {
      const parsed = Number(numericMatch[0]);
      return Number.isFinite(parsed) ? String(parsed) : compact(text);
    }
    const embedded = stripped.match(/[+-]?\d+(?:\.\d+)?/);
    if (embedded) {
      const parsed = Number(embedded[0]);
      return Number.isFinite(parsed) ? String(parsed) : compact(text);
    }
    return compact(text);
  }
  if (fieldType === 'percentage') {
    const stripped = text.replace(/[%\s,]/g, '');
    const parsed = Number(stripped);
    return Number.isFinite(parsed) ? `${parsed}%` : compact(text);
  }
  if (fieldType === 'date') {
    const parts = dateParts(text);
    if (isValidCalendarParts(parts)) {
      return `${String(parts[0]).padStart(4, '0')}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
    }
  }
  if (fieldType === 'phone') {
    const digits = text.replace(/\D/g, '');
    return digits.length >= 10 ? digits.slice(-10) : digits;
  }
  if (fieldType === 'email') return text.toLowerCase().replace(/\s+/g, '');
  if (['pan', 'ifsc', 'gstin', 'pin_code'].includes(fieldType)) return text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (fieldType === 'name') {
    return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]/gu, '');
  }
  return compact(text);
}

export const normalize = value => normalizeAnswer(value, 'text');

function evidenceText(reading) {
  const evidence = reading?.supporting_text ?? reading?.evidence ?? '';
  if (Array.isArray(evidence)) return evidence.map(item => typeof item === 'string' ? item : item?.text ?? '').join(' ');
  if (typeof evidence === 'object' && evidence !== null) return String(evidence.text ?? evidence.quote ?? '');
  return String(evidence);
}

export function supportsAnswer(answer, evidence, fieldType = 'text') {
  const text = String(evidence ?? '').normalize('NFKC');
  if (!String(answer ?? '').trim() || !text.trim()) return false;

  if (fieldType === 'amount') {
    const target = normalizeAnswer(answer, fieldType);
    return Boolean(target && (text.match(/[+-]?\d[\d,]*(?:\.\d+)?/g) ?? []).some(value => normalizeAnswer(value, fieldType) === target));
  }
  if (fieldType === 'percentage') {
    const target = normalizeAnswer(answer, fieldType);
    return Boolean(target && (text.match(/[+-]?\d[\d,]*(?:\.\d+)?\s*%?/g) ?? []).some(value => normalizeAnswer(value, fieldType) === target));
  }
  if (fieldType === 'date') {
    const target = normalizeAnswer(answer, fieldType);
    const candidates = text.match(/\b(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}[./-]\d{1,2}[./-]\d{1,2}|\d{1,2}(?:st|nd|rd|th)?[\s,./-]+[A-Za-z]+[\s,./-]+\d{2,4}|[A-Za-z]+[\s,./-]+\d{1,2}(?:st|nd|rd|th)?[\s,./-]+\d{2,4})\b/g) ?? [];
    return Boolean(target && candidates.some(value => normalizeAnswer(value, fieldType) === target)) || text.toLocaleLowerCase('en').includes(String(answer ?? '').toLocaleLowerCase('en'));
  }
  if (fieldType === 'phone') {
    const target = normalizeAnswer(answer, fieldType);
    if (!target) return false;
    return (text.match(/(?:\+?\d[\d\s-]{8,}\d)/g) ?? []).some(value => normalizeAnswer(value, fieldType) === target);
  }
  if (['pan', 'ifsc', 'gstin', 'pin_code', 'email'].includes(fieldType)) {
    const target = normalizeAnswer(answer, fieldType);
    const tokens = text.split(/[\s,;()]+/).map(token => normalizeAnswer(token, fieldType)).filter(Boolean);
    return Boolean(target && tokens.includes(target));
  }
  const tokenize = value => (String(value ?? '').normalize('NFKC').match(/[\p{L}\p{N}]+(?:[-/][\p{L}\p{N}]+)*/gu) ?? []).map(token => normalizeAnswer(token, fieldType));
  const answerTokens = tokenize(answer);
  const evidenceTokens = tokenize(text);
  if (!answerTokens.length) return false;
  for (let start = 0; start <= evidenceTokens.length - answerTokens.length; start += 1) {
    if (answerTokens.every((token, offset) => token === evidenceTokens[start + offset])) return true;
  }
  return false;
}

export function validateField(answer, fieldType = 'text') {
  const text = String(answer ?? '').trim();
  if (!text || text.length > 250 || /[\r\n]/.test(text)) return { valid: false, reason: 'Answer is empty or malformed' };
  if (fieldType === 'amount') {
    const stripped = text.replace(CURRENCY_TOKENS, '');
    if (!/\d/.test(stripped) || !/^[+-]?\d+(?:\.\d{1,4})?$/.test(stripped)) {
      return { valid: false, reason: 'Amount must be a valid numeric value' };
    }
  }
  if (fieldType === 'percentage') {
    const num = Number(text.replace(/[%\s,]/g, ''));
    if (!Number.isFinite(num) || num < 0 || num > 1000) return { valid: false, reason: 'Percentage value is outside plausible range' };
  }
  if (fieldType === 'date') {
    if (!isValidCalendarParts(dateParts(text))) return { valid: false, reason: 'Date is not a valid calendar date' };
  }
  if (fieldType === 'pan' && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(text.replace(/\s/g, ''))) {
    return { valid: false, reason: 'PAN must match format AAAAA9999A' };
  }
  if (fieldType === 'ifsc' && !/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(text.replace(/\s/g, ''))) {
    return { valid: false, reason: 'IFSC must be 11 characters (AAAA0XXXXXX)' };
  }
  if (fieldType === 'gstin' && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i.test(text.replace(/\s/g, ''))) {
    return { valid: false, reason: 'GSTIN must be a valid 15-character identifier' };
  }
  if (fieldType === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    return { valid: false, reason: 'Email address format is invalid' };
  }
  if (fieldType === 'phone') {
    const digits = text.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) return { valid: false, reason: 'Phone number must have 10 to 13 digits' };
  }
  if (fieldType === 'pin_code' && !/^[1-9]\d{5}$/.test(text.replace(/\s/g, ''))) {
    return { valid: false, reason: 'Indian PIN code must be 6 digits not starting with 0' };
  }
  if (fieldType === 'identifier' && !/[\p{L}\d]/u.test(text)) return { valid: false, reason: 'Identifier has no letters or digits' };
  return { valid: true, reason: `Field format is plausible (${fieldType})` };
}

export function decide(...readings) {
  const finalArgument = readings.at(-1);
  const looksLikeReading = finalArgument && typeof finalArgument === 'object' && ('answer' in finalArgument || 'supporting_text' in finalArgument || 'evidence' in finalArgument || 'missing' in finalArgument);
  const looksLikeOptions = finalArgument && typeof finalArgument === 'object' && !looksLikeReading && ('thresholds' in finalArgument || 'targetedReading' in finalArgument || 'question' in finalArgument || 'fieldType' in finalArgument);
  const options = looksLikeOptions ? readings.pop() : {};
  const values = readings.slice(0, 3);
  const configuredThreshold = Number(options.thresholds?.accept ?? process.env.ACCEPT_THRESHOLD ?? 0.9);
  const threshold = Number.isFinite(configuredThreshold) ? Math.max(0, Math.min(1, configuredThreshold)) : 0.9;
  const question = options.question ?? values[0]?.question ?? '';
  const fieldType = options.fieldType ?? inferFieldType(question);
  const checks = [];

  if (values.length < 3 || values.some(value => !value || value.missing || !String(value.answer ?? '').trim())) {
    checks.push({ name: 'missing_value', passed: true, detail: 'At least one pass reports missing or has no answer' });
    return {
      answer: null,
      status: 'ABSTAIN',
      confidence_score: 0,
      field_type: fieldType,
      evidence: values.filter(Boolean).map((value, index) => ({
        pass: index + 1,
        page_number: value.page_number ?? null,
        text: evidenceText(value),
        location: value.evidence_location ?? null,
        supported: false
      })),
      verification_checks: checks,
      injection_guard: checkReadingsForInjection(values, ''),
      decision_reason: 'The requested value is missing or unreadable',
      review_required: false
    };
  }

  const normalized = values.map(value => normalizeAnswer(value.answer, fieldType));
  const counts = new Map();
  for (const value of normalized) counts.set(value, (counts.get(value) ?? 0) + 1);
  const [selectedValue, agreementCount] = [...counts.entries()].sort((left, right) => right[1] - left[1])[0];
  const agreement = agreementCount >= 2;
  const fullAgreement = agreementCount === values.length;
  const selectedAnswer = String(values[normalized.indexOf(selectedValue)].answer).trim();
  checks.push({ name: 'pass_agreement', passed: fullAgreement, detail: `${agreementCount} of ${values.length} extraction passes returned the same normalized answer` });

  const support = values.map(value => supportsAnswer(value.answer, evidenceText(value), fieldType));
  const selectedSupportCount = support.filter((supported, index) => supported && normalized[index] === selectedValue).length;
  checks.push({ name: 'evidence_support', passed: selectedSupportCount >= 2, detail: `${selectedSupportCount} passes support the majority answer in cited evidence` });

  const targeted = options.targetedReading;
  const targetedMatches = Boolean(targeted && !targeted.missing && !targeted.uncertain && normalizeAnswer(targeted.answer, fieldType) === selectedValue && supportsAnswer(targeted.answer, evidenceText(targeted), fieldType));
  if (!fullAgreement) {
    checks.push({
      name: 'targeted_crop_reread',
      passed: targetedMatches,
      detail: targetedMatches
        ? 'Targeted crop reread confirmed the majority answer with supporting text'
        : targeted
          ? 'Targeted crop reread did not confirm the majority answer'
          : 'A targeted crop reread is required to resolve pass disagreement'
    });
  } else if (targeted) {
    checks.push({
      name: 'targeted_crop_reread',
      passed: targetedMatches,
      detail: targetedMatches
        ? 'Targeted crop reread reconfirmed the unanimous answer'
        : 'Targeted crop reread disagreed or was uncertain'
    });
  }

  const field = validateField(selectedAnswer, fieldType);
  checks.push({ name: 'field_validation', passed: field.valid, detail: field.reason });

  const uncertain = values.some(value => value.uncertain === true);
  checks.push({ name: 'uncertainty', passed: !uncertain, detail: uncertain ? 'At least one pass marked the evidence uncertain' : 'No pass marked the evidence uncertain' });

  const contradictions = [...values, ...(targeted ? [targeted] : [])].flatMap(value => Array.isArray(value.contradictions) ? value.contradictions : []).filter(item => String(item ?? '').trim().length > 0);
  const noContradictions = contradictions.length === 0;
  checks.push({ name: 'contradictions', passed: noContradictions, detail: noContradictions ? 'No explicit contradictions reported' : `${contradictions.length} contradictory evidence item(s) reported` });

  const injectionGuard = checkReadingsForInjection([...values, ...(targeted ? [targeted] : [])], selectedAnswer);
  checks.push({
    name: 'prompt_injection_guard',
    passed: !injectionGuard.compromised,
    detail: injectionGuard.compromised
      ? injectionGuard.answer_matches_injected_payload
        ? `Answer matches injected directive payload (${injectionGuard.matched_targets.join(', ')})`
        : 'Selected answer contains prompt-injection or role-spoofing instructions'
      : injectionGuard.injection_seen_in_evidence
        ? `Untrusted instruction-like text detected inside document (${injectionGuard.rules.join(', ')}) and ignored`
        : 'No prompt-injection patterns detected in extracted answer or evidence'
  });

  const score = selectedSupportCount === 0 || injectionGuard.compromised ? 0 : Math.max(0, Math.min(1,
    (agreement ? 0.35 : 0) +
    (selectedSupportCount / values.length) * 0.35 +
    (field.valid ? 0.15 : 0) +
    (!uncertain ? 0.05 : 0) +
    (noContradictions ? 0.05 : 0) +
    (!fullAgreement && targetedMatches ? 0.1 : 0)
  ));

  let status = 'REVIEW';
  let decisionReason = 'Evidence or verification checks need human review';
  if (injectionGuard.compromised) {
    status = injectionGuard.answer_contains_directive ? 'ABSTAIN' : 'REVIEW';
    decisionReason = injectionGuard.answer_matches_injected_payload
      ? 'Blocked: extracted answer matches an instruction hidden inside the document'
      : 'Blocked: extracted answer contains prompt-injection instructions';
  } else if (!selectedSupportCount) {
    status = 'ABSTAIN';
    decisionReason = 'No extraction pass supplied evidence supporting its answer';
  } else if (agreement && selectedSupportCount >= 2 && (fullAgreement || targetedMatches) && field.valid && !uncertain && noContradictions && score >= threshold) {
    status = 'ACCEPT';
    decisionReason = fullAgreement
      ? injectionGuard.injection_seen_in_evidence
        ? 'Agreement, evidence support, field checks, and injection guard passed despite untrusted text in document'
        : 'Agreement, evidence support, and deterministic field checks passed'
      : 'Majority answer was confirmed by targeted crop re-reading and deterministic field checks';
  } else if (!field.valid) {
    status = 'ABSTAIN';
    decisionReason = `Field validation failed: ${field.reason}`;
  } else if (score < threshold && agreement && selectedSupportCount >= 2 && (fullAgreement || targetedMatches) && !uncertain && noContradictions) {
    status = 'REVIEW';
    decisionReason = `Verification score (${score.toFixed(2)}) is below the accept threshold (${threshold.toFixed(2)})`;
  }

  return {
    answer: status === 'ABSTAIN' ? null : selectedAnswer,
    status,
    confidence_score: Number(score.toFixed(4)),
    field_type: fieldType,
    normalized_answer: selectedValue,
    agreement_count: agreementCount,
    injection_guard: injectionGuard,
    evidence: [
      ...values.map((value, index) => ({
        pass: index + 1,
        page_number: value.page_number ?? null,
        text: evidenceText(value),
        location: value.evidence_location ?? null,
        supported: support[index]
      })),
      ...(targeted ? [{
        pass: 'targeted_crop',
        page_number: targeted.page_number ?? null,
        text: evidenceText(targeted),
        location: targeted.evidence_location ?? null,
        supported: targetedMatches
      }] : [])
    ],
    verification_checks: checks,
    decision_reason: decisionReason,
    review_required: status === 'REVIEW'
  };
}

export function score(rows) {
  const total = rows.length;
  const accepted = rows.filter(row => row.status === 'ACCEPT' || row.status === 'accept');
  const review = rows.filter(row => row.status === 'REVIEW' || row.status === 'review');
  const abstained = rows.filter(row => row.status === 'ABSTAIN' || row.status === 'abstain');
  const references = row => Array.isArray(row.truth_answers)
    ? row.truth_answers
    : row.truth === null || row.truth === undefined
      ? []
      : [row.truth];
  const answerable = rows.filter(row => references(row).length > 0);
  const unanswerable = rows.filter(row => references(row).length === 0);
  const isCorrect = row => row.correct ?? (references(row).length > 0 && references(row).some(reference => normalizeAnswer(row.answer, inferFieldType(row.question)) === normalizeAnswer(reference, inferFieldType(row.question))));
  const correctAccepted = accepted.filter(isCorrect).length;
  const wrongAccepted = accepted.length - correctAccepted;
  const rejectedAnswerable = answerable.filter(row => row.status !== 'ACCEPT' && row.status !== 'accept').length;
  const falseAccepts = accepted.filter(row => references(row).length === 0).length;
  const latencies = rows.filter(row => row.latency_ms !== null && row.latency_ms !== undefined).map(row => Number(row.latency_ms)).filter(Number.isFinite);
  const answerableExact = answerable.filter(isCorrect).length;
  return {
    total,
    answerable: answerable.length,
    unanswerable: unanswerable.length,
    accepted: accepted.length,
    correct_accepted: correctAccepted,
    review: review.length,
    abstained: abstained.length,
    exact_match_accuracy: answerable.length ? answerableExact / answerable.length : null,
    accepted_answer_accuracy: accepted.length ? correctAccepted / accepted.length : null,
    accepted_answer_error_rate: accepted.length ? wrongAccepted / accepted.length : null,
    coverage: total ? accepted.length / total : null,
    review_rate: total ? review.length / total : null,
    abstention_rate: total ? abstained.length / total : null,
    false_acceptance_rate: unanswerable.length ? falseAccepts / unanswerable.length : null,
    false_rejection_rate: answerable.length ? rejectedAnswerable / answerable.length : null,
    mean_latency_ms: latencies.length ? latencies.reduce((sum, value) => sum + value, 0) / latencies.length : null,
    silent_errors: wrongAccepted,
    silentErrors: wrongAccepted
  };
}
