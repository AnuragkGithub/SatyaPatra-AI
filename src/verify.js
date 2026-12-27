const CURRENCY = /[₹$€£,\s]/g;

export function inferFieldType(question = '') {
	const text = String(question).toLowerCase();
	if (/amount|price|cost|fee|salary|income|total|balance|rupees|\bpay\b/.test(text)) return 'amount';
	if (/date|when|\bday\b|\byear\b|\bmonth\b/.test(text)) return 'date';
	if (/number|id\b|identifier|reference|account|application|\bpan\b|\bcode\b/.test(text)) return 'identifier';
	if (/name|who|whose/.test(text)) return 'name';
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
	match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
	if (match) return match.slice(1).map(Number);
	const parsed = Date.parse(text);
	if (!Number.isNaN(parsed)) {
		const date = new Date(parsed);
		return [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
	}
	return null;
}

export function normalizeAnswer(value, fieldType = 'text') {
	const text = String(value ?? '').normalize('NFKC').trim();
	if (fieldType === 'amount') {
		const numeric = text.replace(CURRENCY, '').replace(/[^\d.+-]/g, '');
		const parsed = Number(numeric);
		return Number.isFinite(parsed) ? String(parsed) : compact(text);
	}
	if (fieldType === 'date') {
		const parts = dateParts(text);
		if (parts && parts[1] >= 1 && parts[1] <= 12 && parts[2] >= 1 && parts[2] <= 31) {
			return `${String(parts[0]).padStart(4, '0')}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
		}
	}
	if (fieldType === 'name') return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('en').replace(/[^\p{L}\p{N}]/gu, '');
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
	const text = String(evidence ?? '');
	if (fieldType === 'amount') {
		const target = normalizeAnswer(answer, fieldType);
		return Boolean(target && (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).some(value => normalizeAnswer(value, fieldType) === target));
	}
	if (fieldType === 'date') {
		const target = normalizeAnswer(answer, fieldType);
		const candidates = text.match(/\b(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{1,2}-\d{1,2})\b/g) ?? [];
		return Boolean(target && candidates.some(value => normalizeAnswer(value, fieldType) === target)) || text.toLocaleLowerCase('en').includes(String(answer ?? '').toLocaleLowerCase('en'));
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
	if (fieldType === 'amount' && !/[\d]/.test(text)) return { valid: false, reason: 'Amount has no digits' };
	if (fieldType === 'date') {
		const parts = dateParts(text);
		if (!parts || parts[1] < 1 || parts[1] > 12 || parts[2] < 1 || parts[2] > 31) return { valid: false, reason: 'Date is not a valid calendar date' };
		const [year, month, day] = parts;
		const date = new Date(Date.UTC(year, month - 1, day));
		if (date.getUTCFullYear() !== year || date.getUTCMonth() + 1 !== month || date.getUTCDate() !== day) return { valid: false, reason: 'Date is not a valid calendar date' };
	}
	if (fieldType === 'identifier' && !/[\p{L}\d]/u.test(text)) return { valid: false, reason: 'Identifier has no letters or digits' };
	return { valid: true, reason: 'Field format is plausible' };
}

export function decide(...readings) {
	const finalArgument = readings.at(-1);
	const options = finalArgument && typeof finalArgument === 'object' && ('thresholds' in finalArgument || 'targetedReading' in finalArgument) ? readings.pop() : {};
	const values = readings.slice(0, 3);
	const configuredThreshold = Number(options.thresholds?.accept ?? process.env.ACCEPT_THRESHOLD ?? 0.9);
	const threshold = Number.isFinite(configuredThreshold) ? Math.max(0, Math.min(1, configuredThreshold)) : 0.9;
	const checks = [];
	if (values.length < 3 || values.some(value => !value || value.missing || !String(value.answer ?? '').trim())) {
		checks.push({ name: 'missing_value', passed: true, detail: 'At least one pass reports missing or has no answer' });
		return { answer: null, status: 'ABSTAIN', confidence_score: 0, evidence: [], verification_checks: checks, decision_reason: 'The requested value is missing or unreadable', review_required: false };
	}

	const answer = String(values[0].answer).trim();
	const fieldType = inferFieldType(values[0].question ?? '');
	const normalized = values.map(value => normalizeAnswer(value.answer, fieldType));
	const counts = new Map();
	for (const value of normalized) counts.set(value, (counts.get(value) ?? 0) + 1);
	const [selectedValue, agreementCount] = [...counts.entries()].sort((left, right) => right[1] - left[1])[0];
	const agreement = agreementCount >= 2;
	const fullAgreement = agreementCount === values.length;
	const selectedAnswer = values[normalized.indexOf(selectedValue)].answer.trim();
	checks.push({ name: 'pass_agreement', passed: fullAgreement, detail: `${agreementCount} of ${values.length} extraction passes returned the same normalized answer` });

	const support = values.map(value => supportsAnswer(value.answer, evidenceText(value), fieldType));
	const selectedSupportCount = support.filter((supported, index) => supported && normalized[index] === selectedValue).length;
	checks.push({ name: 'evidence_support', passed: selectedSupportCount >= 2, detail: `${selectedSupportCount} passes support the majority answer in cited evidence` });

	const targeted = options.targetedReading;
	const targetedMatches = Boolean(targeted && !targeted.missing && !targeted.uncertain && normalizeAnswer(targeted.answer, fieldType) === selectedValue && supportsAnswer(targeted.answer, evidenceText(targeted), fieldType));
	if (!fullAgreement) checks.push({ name: 'targeted_crop_reread', passed: targetedMatches, detail: targetedMatches ? 'Targeted crop reread confirmed the majority answer with supporting text' : targeted ? 'Targeted crop reread did not confirm the majority answer' : 'A targeted crop reread is required to resolve pass disagreement' });

	const field = validateField(selectedAnswer, fieldType);
	checks.push({ name: 'field_validation', passed: field.valid, detail: field.reason });

	const uncertain = values.some(value => value.uncertain === true);
	checks.push({ name: 'uncertainty', passed: !uncertain, detail: uncertain ? 'At least one pass marked the evidence uncertain' : 'No pass marked the evidence uncertain' });

	const contradictions = [...values, ...(targeted ? [targeted] : [])].flatMap(value => Array.isArray(value.contradictions) ? value.contradictions : []);
	const noContradictions = contradictions.length === 0;
	checks.push({ name: 'contradictions', passed: noContradictions, detail: noContradictions ? 'No explicit contradictions reported' : `${contradictions.length} contradictory evidence item(s) reported` });

	const score = selectedSupportCount === 0 ? 0 : Math.max(0, Math.min(1,
		(agreement ? 0.35 : 0) +
		(selectedSupportCount / values.length) * 0.35 +
		(field.valid ? 0.15 : 0) +
		(!uncertain ? 0.05 : 0) +
		(noContradictions ? 0.05 : 0) +
		(!fullAgreement && targetedMatches ? 0.1 : 0)
	));
	let status = 'REVIEW';
	let decisionReason = 'Evidence or verification checks need human review';
	if (!selectedSupportCount) {
		status = 'ABSTAIN';
		decisionReason = 'No extraction pass supplied evidence supporting its answer';
	} else if (agreement && selectedSupportCount >= 2 && (fullAgreement || targetedMatches) && field.valid && !uncertain && noContradictions && score >= threshold) {
		status = 'ACCEPT';
		decisionReason = fullAgreement ? 'Agreement, evidence support, and deterministic field checks passed' : 'Majority answer was confirmed by targeted crop re-reading and deterministic field checks';
	} else if (!field.valid || !selectedSupportCount) {
		status = 'ABSTAIN';
		decisionReason = 'The answer is malformed or unsupported by the cited evidence';
	}

	return {
		answer: status === 'ABSTAIN' ? null : selectedAnswer,
		status,
		confidence_score: Number(score.toFixed(4)),
		evidence: [...values.map((value, index) => ({ pass: index + 1, page_number: value.page_number ?? null, text: evidenceText(value), location: value.evidence_location ?? null, supported: support[index] })), ...(targeted ? [{ pass: 'targeted_crop', page_number: targeted.page_number ?? null, text: evidenceText(targeted), location: targeted.evidence_location ?? null, supported: targetedMatches }] : [])],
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
	const references = row => Array.isArray(row.truth_answers) ? row.truth_answers : row.truth === null || row.truth === undefined ? [] : [row.truth];
	const answerable = rows.filter(row => references(row).length > 0);
	const isCorrect = row => row.correct ?? references(row).some(reference => normalizeAnswer(row.answer, inferFieldType(row.question)) === normalizeAnswer(reference, inferFieldType(row.question)));
	const correctAccepted = accepted.filter(isCorrect).length;
	const wrongAccepted = accepted.length - correctAccepted;
	const rejectedAnswerable = answerable.filter(row => row.status !== 'ACCEPT' && row.status !== 'accept').length;
	const unanswerable = rows.filter(row => row.truth === null || row.truth === undefined);
	const falseAccepts = accepted.filter(row => row.truth === null || row.truth === undefined).length;
	const latencies = rows.filter(row => row.latency_ms !== null && row.latency_ms !== undefined).map(row => Number(row.latency_ms)).filter(Number.isFinite);
	const answerableExact = answerable.filter(isCorrect).length;
	return {
		total,
		answerable: answerable.length,
		accepted: accepted.length,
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
