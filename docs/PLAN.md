# Implementation and Evaluation Plan

## Implemented

1. Keep the Node.js/OpenAI-compatible Patram 1.5 inference boundary configurable; do not substitute another VLM.
2. Run three differently worded extraction prompts behind a hardened untrusted-data system prompt plus a post-image instruction reminder.
3. Add deterministic prompt-injection defense (`src/security.js`): strip control/Unicode bidi override characters, detect override/role-spoof/delimiter/exfiltration/forced-output phrases, block auto-`ACCEPT` on compromised answers, and log audit warnings when untrusted text was safely ignored.
4. Normalize answers across English and Hindi/Devanagari questions, Indian currency formats (`₹`, `Rs.`, `INR`, `/-`), and timezone-safe dates. Run deterministic validators for `amount`, `date`, `identifier`, `pan`, `ifsc`, `gstin`, `pin_code`, `email`, `phone`, `percentage`, `name`, and `text`.
5. Normalize multi-format model bounding boxes (`{x,y,width,height}`, `0..1`, `{x1,y1,x2,y2}`, `[x1,y1,x2,y2]`), apply 15% clamped padding with Sharp, and run one targeted crop re-read on suspicious results.
6. Expand the deterministic synthetic stress set (`src/generate-stress.js`) to **76 documents across 13 categories**, adding stylized `handwriting` alongside `clean`, `blur`, `skew`, `low_contrast`, `photocopy`, `partial_page`, `missing_field`, `conflicting_values`, `similar_numbers`, `multilingual`, `prompt_injection`, and `unanswerable`.
7. Upgrade the reproducible evaluator (`src/evaluate.js`) to compare `baseline`, `prompt_agreement`, `proposed_no_crop`, and `proposed`; add 15-point risk/coverage threshold sweep, `dev`-only threshold recommendation, corruption/severity slices, `--limit`, `--threshold`, `--save-predictions`, and offline `--rescore`. Refuse mock and non-Patram inference.
8. Upgrade the browser dashboard (`public/index.html`, `public/styles.css`, `public/app.js`) with document preview + evidence bounding-box overlay, stress-set explorer, session audit log, JSON export, report split toggle + JSON upload, interactive threshold slider over the risk/coverage SVG chart, and filterable failure analysis.
9. Write full documentation: `README.md`, `docs/ARCHITECTURE.md`, `docs/SUBMISSION.md`, `docs/DEMO_SCRIPT.md`, and `docs/PLAN.md`.
10. Pass all 23 unit and integration tests (`npm test`).

## Verified Sources and Access

- Patram 1.5 model card: https://huggingface.co/bharatgenai/Patram1.5-7B
- BharatGen Patram 1.5 announcement and inference notes: https://bharatgen.com/blogs/introducing-patram-1-5
- Official DocVQA dataset format/access page: https://www.docvqa.org/datasets

No public benchmark has been downloaded or evaluated in this environment. Real authorized Patram 1.5 inference access (`PATRAM_URL` / GPU) remains necessary to collect measured benchmark scores, latency, and real failure examples.

## Metric Definitions

- Exact-match accuracy: matching answers / answerable questions; `REVIEW` and `ABSTAIN` count wrong.
- Accepted-answer accuracy: correct `ACCEPT` outcomes / all `ACCEPT` outcomes.
- Accepted-answer error: incorrect `ACCEPT` outcomes / all `ACCEPT` outcomes.
- Coverage: `ACCEPT` / all questions, including unanswerable questions.
- Review rate and abstention rate: each decision state / all questions.
- False acceptance: unanswerable questions marked `ACCEPT` / all unanswerable questions.
- False rejection: answerable questions marked `REVIEW` or `ABSTAIN` / all answerable questions.
- Silent errors: count of incorrect `ACCEPT` outcomes.
- Mean latency: model inference time per example for each strategy; image preprocessing excluded.

## Known Limitations

- All three prompts use the same Patram model and may share correlated errors.
- Model-reported supporting text and coordinates can be hallucinated; crop re-reading is optional when coordinates are missing and can itself fail.
- Field detection is question-keyword based; exact match can penalize valid paraphrases.
- Synthetic handwriting uses stylized system cursive fonts with slant/jitter, not real human handwriting scans.
- DocVQA terms and source rights must be reviewed before access and any redistribution; the repository includes only a converter.
- No live Patram inference, benchmark score, confidence calibration, GPU latency, or real failure rate is claimed until measured.
