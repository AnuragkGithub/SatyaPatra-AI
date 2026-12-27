# Implementation and Evaluation Plan

## Implemented

1. Read Patram's official model card and Track 3 requirements supplied in the project brief. Keep the Node.js/OpenAI-compatible inference boundary configurable; do not switch VLMs.
2. Run three differently worded extraction passes behind one system prompt that treats document contents as untrusted. Normalize field answers; check evidence support, field format, missing values, reported uncertainty, contradictions, and a configurable accept threshold.
3. On suspicious results with a valid model-reported location, crop the original page with Sharp and ask one targeted follow-up. Treat the crop result as another check, not independent model evidence.
4. Build a deterministic synthetic corpus with labels written before model inference. Add the authorized-local DocVQA annotation converter.
5. Evaluate a single-read baseline, prompt agreement, and proposed verification on the same rows. Report denominator-defined metrics, latency, risk/coverage threshold sweeps, corruption slices, and failures.
6. Provide the browser audit UI, mock-safe development mode, unit/integration/API tests, and CI.

## Verified Sources and Access

- Patram 1.5 model card: https://huggingface.co/bharatgenai/Patram1.5-7B
- BharatGen Patram 1.5 announcement and inference notes: https://bharatgen.com/blogs/introducing-patram-1-5
- Official DocVQA dataset format/access page: https://www.docvqa.org/datasets
- Competition requirements: Track 3 brief supplied with this project. A separate publicly accessible competition rules page was not located during this implementation; use the organizer's latest instructions if they differ.

The DocVQA site requires RRC login and acceptance of the dataset download terms. No public benchmark has been downloaded or evaluated here. The Patram model is gated on Hugging Face; the official announcement refers to a hosted API waitlist. A real authorized model endpoint and GPU/inference access remain necessary to collect actual measurements.

## Metric Definitions

- Exact-match accuracy: matching answers / answerable questions; `REVIEW` and `ABSTAIN` count wrong.
- Accepted-answer accuracy: correct `ACCEPT` outcomes / all `ACCEPT` outcomes.
- Accepted-answer error: incorrect `ACCEPT` outcomes / all `ACCEPT` outcomes.
- Coverage: `ACCEPT` / all questions, including unanswerable questions.
- Review rate and abstention rate: each decision state / all questions.
- False acceptance: unanswerable questions marked `ACCEPT` / all unanswerable questions.
- False rejection: answerable questions marked `REVIEW` or `ABSTAIN` / all answerable questions.
- Mean latency: model inference time per example for each strategy; image preprocessing excluded.

Select a threshold using the development split only, freeze it, then run the evaluation split. A threshold sweep on the evaluation split is diagnostic and must not be used for selection. Current confidence values are deterministic verification scores, not calibrated probabilities.

## Known Limitations

- All three prompts use the same Patram model and may share correlated errors.
- Model-reported supporting text and coordinates can be hallucinated; crop rereading is optional when coordinates are missing and can itself fail.
- Field detection is question-keyword based; answer normalization is not a full entity resolver, and exact match can penalize valid paraphrases.
- The synthetic set does not represent real handwriting, production scans, or the full range of Indian languages and document types.
- DocVQA terms and source rights must be reviewed before access and any redistribution; the repository includes only a converter.
- No Patram inference, benchmark score, confidence calibration, GPU latency, final screenshot, or real failure rate is claimed until measured.
