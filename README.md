# SatyaPatra — Zero Silent Errors

**BharatGen Patram 1.5 Track 3 Hackathon Project**

SatyaPatra is a selective document-verification layer for **BharatGen Patram 1.5** built purely in **Node.js, JavaScript, HTML, and CSS** (zero Python application code). It maximizes accepted correct answers while minimizing silently incorrect answers by combining three independently worded extraction prompts, evidence verification, deterministic field-specific validation, prompt-injection defense, and targeted cropped re-reading before issuing `ACCEPT`, `REVIEW`, or `ABSTAIN`.

> **Honesty notice:** Prompt variants share one Patram 1.5 model and are not independent proof. Verification scores are heuristic checks, not empirically calibrated probabilities. **No benchmark score is claimed or bundled** until real Patram 1.5 inference completes; the evaluator explicitly refuses mock mode and non-Patram models.

## Architecture at a Glance

```mermaid
flowchart LR
    U[Document PNG / JPEG / WebP / PDF] --> P[prepareDocument<br/>Sharp + PDF.js]
    Q[User Question] --> E[verifyDocument]
    P --> E
    E --> M1[Prompt 1<br/>System-hardened]
    E --> M2[Prompt 2<br/>System-hardened]
    E --> M3[Prompt 3<br/>System-hardened]
    M1 --> V[Deterministic Verifier<br/>Agreement · Evidence · Field · Injection]
    M2 --> V
    M3 --> V
    V -->|Suspicious + Valid bbox| C[Sharp Padded Crop<br/>+15% context margin]
    C --> M4[Targeted Crop Re-read]
    M4 --> V
    V --> D{Decision Gate}
    D --> A[ACCEPT]
    D --> R[REVIEW]
    D --> S[ABSTAIN]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full sequence diagram, score formula, state machine, and security design.

## Features Implemented

1. **Three independent extraction prompts** (`src/model.js`) behind an untrusted-data system message and post-image instruction reminder.
2. **Answer agreement, evidence verification, and field-specific validation** (`src/verify.js`) with field-aware normalization and validators for Indian currency (`₹`, `Rs.`, `INR`, `/-`), timezone-safe dates (`14/05/2026`, `14 May 2026`), Devanagari/Hindi question inference, `PAN`, `IFSC`, `GSTIN`, `PIN code`, `email`, `phone`, `percentage`, `identifier`, and `name`.
3. **Targeted cropped re-reading** (`src/document.js`, `src/engine.js`) with multi-format bounding-box normalization (`{x,y,width,height}`, `0..1`, `{x1,y1,x2,y2}`, `[x1,y1,x2,y2]`) and 15% clamped padding so edge characters are not clipped.
4. **Three final statuses (`ACCEPT`, `REVIEW`, `ABSTAIN`)** with structured reasons, verification score, check-by-check breakdown, per-pass readings, and clickable evidence citations.
5. **Defense-in-depth prompt-injection protection** (`src/security.js`, `src/model.js`, `src/verify.js`) including Unicode bidi/control-char stripping, instruction-hierarchy system prompt, post-image reminder, directive-payload matching, and XSS-safe DOM rendering (`textContent`).
6. **Interactive verification & failure-analysis dashboard** (`public/index.html`, `public/styles.css`, `public/app.js`) with document upload, preview with evidence bounding-box overlay, synthetic stress-set explorer, session audit log, JSON export, report uploader, interactive risk/coverage threshold slider, corruption slice table, and filterable failure analysis.
7. **Deterministic synthetic stress suite** (`src/generate-stress.js`) — **76 fixed-seed documents** across **13 categories**: `clean`, `blur`, `skew`, `low_contrast`, `photocopy`, `handwriting` (stylized cursive fonts with slant & jitter — not real human handwriting), `partial_page`, `missing_field`, `conflicting_values`, `similar_numbers`, `multilingual` (Hindi/English), `prompt_injection`, and `unanswerable`.
8. **Public benchmark converter** (`src/load-docvqa.js`) for authorized local DocVQA annotation files and images (does not download or redistribute gated benchmark data).
9. **Reproducible comparison evaluator** (`src/evaluate.js`) comparing `baseline` (single-pass auto-accept), `prompt_agreement` (3-pass agreement only), `proposed_no_crop` (ablation without targeted crop), and `proposed` (full system), measuring exact match, accepted-answer accuracy, accepted-answer error rate, coverage, review rate, abstention rate, false acceptance, false rejection, silent errors, and mean latency.
10. **Threshold-based risk-versus-coverage sweep** across 15 thresholds (`0.00` to `1.00`) with a `dev`-only threshold selector (`selectThreshold`) and offline `--rescore` support for saved real Patram prediction files.

## Requirements

- **Node.js >= 20** (tested on Node `v22.21.1`)
- An authorized **BharatGen Patram 1.5** OpenAI-compatible `/v1/chat/completions` endpoint supporting image inputs (e.g., local vLLM serving `bharatgenai/Patram1.5-7B`).
- No Python application code is used anywhere in this repository.

## Quick Start

```sh
npm ci
cp .env.example .env
# Edit .env with your authorized PATRAM_URL, PATRAM_MODEL, and optional PATRAM_KEY
npm start
```

Open `http://localhost:3000`.

Without live Patram access, you can launch the explicitly labelled development mock to exercise the UI, upload flow, stress-set explorer, and JSON export:

```sh
PATRAM_MOCK=1 npm start
```

Mock mode always marks output `mock`, flags uncertainty, and returns `ABSTAIN`. The evaluation CLI strictly refuses mock mode.

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Start dashboard and verification API server |
| `npm test` | Run all unit and integration tests (`node --test`) |
| `npm run test:e2e` | Run pipeline & HTTP API integration tests |
| `npm run stress:generate` | Regenerate deterministic 76-image stress set (`data/stress-set/`) |
| `npm run docvqa:convert -- --annotations PATH --images DIR --split train --output data/docvqa-train.jsonl` | Convert authorized local DocVQA annotations to JSONL |
| `npm run evaluate -- --input data/stress-set/manifest.jsonl --split dev --output data/dev-report.json --save-predictions data/dev-preds.jsonl` | Evaluate dev split and save raw readings |
| `npm run evaluate -- --input data/stress-set/manifest.jsonl --split evaluation --threshold <DEV_T> --output data/evaluation-report.json` | Evaluate frozen threshold on held-out evaluation split |
| `npm run evaluate -- --rescore data/dev-preds.jsonl --split dev --threshold <T> --output data/dev-rescore.json` | Re-score saved real Patram predictions offline |

## API Endpoints

- `GET /api/health` — Inference mode, configured model, default threshold, and stress-set count (never leaks `PATRAM_KEY`).
- `GET /api/metrics?split=dev|evaluation` — Serves generated report JSON or `{ available: false }` when no real report exists.
- `GET /api/stress-set?corruption=&split=` — Lists synthetic stress-set metadata and image URLs.
- `GET /api/stress-set/image/:id` — Serves the synthetic PNG for a validated manifest ID (path-traversal protected).
- `POST /api/verify` — Runs verification on `{ document: { data, mimeType? }, question, acceptThreshold? }` or `{ stressId, question?, acceptThreshold? }`.

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — System architecture, state machine, score formula, and security model.
- [docs/SUBMISSION.md](docs/SUBMISSION.md) — Two-page hackathon submission write-up (with results table ready for live Patram numbers).
- [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) — Three-minute timed demo script and judge Q&A notes.
- [docs/PLAN.md](docs/PLAN.md) — Design decisions, verified sources, metric denominators, and known limitations.

## Known Limitations

- All three extraction passes share one Patram 1.5 model and can share correlated visual failures.
- Model-reported supporting text and bounding boxes can be inaccurate; crop re-reading is skipped when no valid box is returned.
- Synthetic handwriting uses stylized cursive fonts with jitter and slant, not real human handwriting scans.
- Public DocVQA access requires RRC login and acceptance of download terms; benchmark files are not bundled.
- Verification scores are deterministic heuristics, not calibrated probabilities.
- Live Patram 1.5 inference requires an authorized endpoint / GPU access, which was not available in this local environment.
