# SatyaPatra: Zero Silent Errors
## BharatGen Patram 1.5 Track 3 — Two-Page Submission Write-up

> **Status note:** This write-up documents the fully implemented, tested Node.js verification system. Result cells are intentionally left blank until real Patram 1.5 inference completes; **no numbers have been fabricated or substituted from mock mode.**

---

### 1. Problem Statement

In document-processing workflows (applications, invoices, compliance forms, public-service requests), errors are deeply asymmetric. Sending an ambiguous field to a human reviewer costs seconds; silently accepting a wrong reference number, date, or monetary amount causes downstream financial, legal, or service harm. Standard VLM pipelines output a single answer and implicitly trust it — turning visual confusion, missing fields, conflicting entries, and hidden prompt injections into silent failures.

**SatyaPatra** is a selective verification layer built around **BharatGen Patram 1.5** in pure **Node.js, JavaScript, HTML, and CSS** (zero Python application code). Its objective is to maximize accepted correct answers while driving silently incorrect accepted answers toward zero by returning one of three auditable outcomes: **`ACCEPT`**, **`REVIEW`**, or **`ABSTAIN`**.

### 2. Method & System Design

For every document (PNG, JPEG, WebP, or multi-page PDF up to 8 pages) and natural-language question:

1. **Three independent extraction prompts** (`src/model.js`): SatyaPatra sends three differently worded extraction prompts to Patram 1.5 behind a hardened system prompt instructing the model to treat all pixels and words inside the page as untrusted data. Each pass requests strict JSON: `answer`, verbatim `supporting_text`, `page_number`, `evidence_location`, `missing`, `uncertain`, and `contradictions`. A post-image reminder reinforces the instruction boundary immediately before generation.
2. **Field-aware normalization & deterministic validation** (`src/verify.js`): The verifier infers field type from English **and Devanagari/Hindi** questions (`amount`, `date`, `identifier`, `name`, `pan`, `ifsc`, `gstin`, `pin_code`, `email`, `phone`, `percentage`, `text`). It normalizes Indian currency formats (`₹`, `Rs.`, `INR`, `/-`), parses textual dates in UTC (avoiding local-timezone day shifts), checks exact token/value evidence support (preventing identifier substring collisions like `REF-12` matching `REF-123`), and rejects malformed values (e.g., `31/02/2025`, invalid `PAN`/`IFSC`/`GSTIN`).
3. **Defense-in-depth prompt-injection protection** (`src/security.js`): Control and Unicode bidirectional override characters are stripped. All answers, evidence quotes, and contradictions are scanned for instruction-override, role-spoof, delimiter, exfiltration, and forced-output (`return <payload>`) patterns. If the answer itself contains a directive it `ABSTAIN`s; if it matches an injected target payload, auto-`ACCEPT` is blocked (`REVIEW`). Resilient grounded answers pass with an explicit audit warning.
4. **Targeted cropped re-reading** (`src/document.js`, `src/engine.js`): When the preliminary check is not `ACCEPT`, no pass reports `missing`, and a valid evidence bounding box exists (accepting `{x,y,width,height}`, `0..1`, `{x1,y1,x2,y2}`, or `[x1,y1,x2,y2]`), Sharp extracts the region with 15% clamped padding and sends a 4th targeted re-read to Patram 1.5.
5. **Auditable decision gate**: `ACCEPT` requires ≥2/3 normalized agreement, ≥2 passes supporting the answer in cited evidence, either unanimous (3/3) agreement or a matching supported crop re-read, valid field format, no uncertainty flag, no contradictions, no injection compromise, and a heuristic verification score ≥ configured `ACCEPT_THRESHOLD`. Missing, unsupported, or invalid answers `ABSTAIN`; unresolved conflict or uncertainty routes to `REVIEW`.

The verification score is a **deterministic heuristic**, not a calibrated probability. Because all three prompts query the same Patram 1.5 model, they are **not independent proof** and can exhibit correlated errors.

---

### 3. Evaluation Design & Stress-Test Suite

**Fixed-seed synthetic stress set (`src/generate-stress.js`):** 76 deterministic documents split 50/50 into `dev` (38) and `evaluation` (38), with ground-truth labels written before any model inference. It covers 13 categories at `low`, `medium`, and `high` severities:

`clean` · `blur` · `skew` · `low_contrast` · `photocopy` · `handwriting` (stylized cursive fonts with slant/jitter — explicitly labeled synthetic, not real scans) · `partial_page` · `missing_field` · `conflicting_values` · `similar_numbers` (`O/0`, `I/1`, `S/5`, `B/8`) · `multilingual` (Hindi/English Devanagari) · `prompt_injection` · `unanswerable`.

**Public benchmark support (`src/load-docvqa.js`):** Converts authorized local DocVQA annotations and images (sourced via RRC login per dataset terms) to the evaluator's JSONL format. No gated files are bundled or redistributed.

**Reproducible evaluator (`src/evaluate.js`):** Strictly refuses `PATRAM_MOCK=1` and non-Patram model names. On identical documents and questions, it compares four strategies:
1. `baseline` — Single read (Pass 1), automatically accepted when non-empty.
2. `prompt_agreement` — Three-prompt normalized agreement only.
3. `proposed_no_crop` — Full verifier without targeted crop re-reading (ablation).
4. `proposed` — Full SatyaPatra system with targeted crop re-reading.

**Threshold discipline:** Sweep 15 thresholds (`0.00` to `1.00`) on `dev` to pick the highest-coverage threshold meeting the target accepted-answer error ceiling (`--max-error-rate 0.02`), freeze it, then run `evaluation` once. Offline `--rescore` supports auditing thresholds on saved real prediction JSONL files without extra GPU calls.

#### Results Table (Populate After Live Patram 1.5 Run)

| Strategy | Accepted Acc. | Error Rate | Coverage | Review Rate | Abstention | False Accept | False Reject | Silent Errors | Mean Latency |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `baseline` | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ |
| `prompt_agreement` | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ |
| `proposed_no_crop` | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ |
| `proposed` | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ | _TBD_ |

_Record model checkpoint, serving stack (e.g., vLLM), GPU hardware, split, sample count, and frozen dev-selected threshold alongside measured numbers._

### 4. Dashboard & Failure Analysis

The browser dashboard (`public/`) provides three views: **Verify** (upload or pick a stress-set sample, live evidence bounding-box overlay, threshold slider, per-pass comparison, check breakdown, targeted crop preview, session audit log, and JSON export), **Stress Set** (filterable browser across all 76 synthetic artifacts), and **Evaluation & Failures** (split toggle, local JSON report loader, KPI cards with denominators, 4-strategy comparison table, interactive risk-vs-coverage SVG chart, corruption slice table, and filterable failure log).

### 5. Verification Status & Limitations

- **Verified locally (23/23 tests passing via `npm test`):** prompt/system message hardening, multi-page OpenAI-compatible HTTP adapter, bounding-box normalization & padded cropping, PDF-to-image rendering, field normalization (English + Hindi + Indian currency/dates), format validation, prompt-injection blocking & warning, stress-set generation (76 images), DocVQA converter, API routes & mock-mode safety, and evaluator metric/ablation/threshold math.
- **Remaining:** Running real `bharatgenai/Patram1.5-7B` inference on a GPU/authorized endpoint to populate `dev` and `evaluation` reports and DocVQA benchmark metrics.
- **Limitations:** Shared-model correlated failures across prompt variants; potential hallucination of model-reported quotes/boxes; synthetic handwriting is stylized rather than real; heuristic (uncalibrated) verification scores.

### 6. Reproduction Commands

```sh
npm ci && npm test
npm run stress:generate
# Configure PATRAM_URL & PATRAM_MODEL in .env, then:
npm run evaluate -- --input data/stress-set/manifest.jsonl --split dev --output data/dev-report.json --save-predictions data/dev-preds.jsonl
npm run evaluate -- --input data/stress-set/manifest.jsonl --split evaluation --threshold <DEV_T> --output data/evaluation-report.json
npm start
```
