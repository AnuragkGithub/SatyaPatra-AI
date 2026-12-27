import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { decide, normalizeAnswer, score, supportsAnswer, validateField } from '../src/verify.js';

const reading = (answer, options = {}) => ({
	answer,
	supporting_text: options.supporting_text ?? `The form states ${answer}.`,
	missing: options.missing ?? false,
	uncertain: options.uncertain ?? false,
	contradictions: options.contradictions ?? []
});

test('agreement with supporting evidence accepts', () => {
	assert.equal(decide(reading('SP-123'), reading('SP-123'), reading('SP-123')).status, 'ACCEPT');
});

test('identical unsupported answers abstain', () => {
	const result = decide(
		reading('SP-123', { supporting_text: 'No identifier appears here.' }),
		reading('SP-123', { supporting_text: 'No identifier appears here.' }),
		reading('SP-123', { supporting_text: 'No identifier appears here.' })
	);
	assert.equal(result.status, 'ABSTAIN');
	assert.equal(result.review_required, false);
	assert.equal(result.confidence_score, 0);
});

test('disagreement requires review', () => {
	assert.equal(decide(reading('SP-123'), reading('SP-124'), reading('SP-123')).status, 'REVIEW');
});

test('missing values abstain', () => {
	assert.equal(decide(reading('123'), reading('', { missing: true }), reading('123')).status, 'ABSTAIN');
});

test('uncertain evidence requires review', () => {
	assert.equal(decide(reading('123'), reading('123', { uncertain: true }), reading('123')).status, 'REVIEW');
});

test('reported contradictions require review', () => {
	assert.equal(decide(reading('123', { contradictions: ['another field says 128'] }), reading('123'), reading('123')).status, 'REVIEW');
});

test('date, amount, and name normalization is field-aware', () => {
	assert.equal(normalizeAnswer('03/04/2025', 'date'), '2025-04-03');
	assert.equal(normalizeAnswer('₹ 1,250.00', 'amount'), '1250');
	assert.equal(normalizeAnswer('José Álvarez', 'name'), 'josealvarez');
});

test('invalid calendar dates fail deterministic field checks', () => {
	assert.equal(validateField('31/02/2025', 'date').valid, false);
});

test('evidence support does not accept an identifier substring collision', () => {
	assert.equal(supportsAnswer('REF-12', 'The printed reference is REF-123.', 'identifier'), false);
	assert.equal(supportsAnswer('REF-123', 'The printed reference is REF-123.', 'identifier'), true);
});

test('decision threshold is configurable', () => {
	const result = decide(reading('123'), reading('123'), reading('123'), { thresholds: { accept: 0.96 } });
	assert.equal(result.status, 'REVIEW');
});

test('silent errors are measured for accepted answers', () => {
	const result = score([{ status: 'ACCEPT', correct: false }]);
	assert.equal(result.silent_errors, 1);
	assert.equal(result.silentErrors, 1);
});

test('false rejection counts answerable REVIEW and ABSTAIN outcomes', () => {
	const result = score([
		{ status: 'REVIEW', answer: '123', truth: '123' },
		{ status: 'ABSTAIN', answer: null, truth: '456' },
		{ status: 'ACCEPT', answer: '789', truth: '789' }
	]);
	assert.equal(result.false_rejection_rate, 2 / 3);
});
