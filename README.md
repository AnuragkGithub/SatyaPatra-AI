# SatyaPatra: Zero Silent Errors

SatyaPatra is a Node.js document-verification prototype for BharatGen Patram 1.5 Track 3. It runs three independently worded extraction prompts, checks field-aware agreement and cited evidence, validates dates and amounts, and returns `ACCEPT`, `REVIEW`, or `ABSTAIN`. A suspicious answer can trigger one targeted crop reread. Prompt variants share one model and are not independent proof.

## Requirements

- Node.js 20 or newer.
- A separately running, authorized Patram 1.5 inference server that exposes an OpenAI-compatible `/v1/chat/completions` endpoint and accepts image inputs.
- GPU/model access for actual inference and benchmark results. This repository does not include model weights or a hosted API credential.

The official [Patram 1.5 model card](https://huggingface.co/bharatgenai/Patram1.5-7B) describes the model as an image-text document model under Apache-2.0, with multi-image QA and abstention. The card documents local/vLLM inference; BharatGen's [model announcement](https://bharatgen.com/blogs/introducing-patram-1-5) says its hosted API is on a waitlist. Configure your authorized server endpoint; this app does not substitute another model.

## Run

```sh
npm ci
cp .env.example .env
# Edit .env with your authorized endpoint and model settings.
npm start
```

Open `http://localhost:3000`. Upload PNG, JPEG, WebP, or PDF (up to 15 MB; at most 8 PDF pages), enter a question, and inspect the decision record. Documents are sent to the configured inference endpoint and are not persisted by the app. Use synthetic or authorized public documents only; never use real Aadhaar, PAN, banking, or other sensitive personal records.

Without model access, start the explicitly labelled development mock:

```sh
PATRAM_MOCK=1 npm start
```

Mock output is marked `mock`, is uncertain, and abstains. The evaluation CLI refuses mock inference.

## Synthetic Stress Set

Generate the fixed-seed 70-document corpus (ground-truth labels are written before inference; clean samples include reference, amount, date, and name questions):

```sh
npm run stress:generate
```

The manifest is `data/stress-set/manifest.jsonl`, with `dev` and `evaluation` splits organized by corruption and severity. It covers clean pages, blur, skew, low contrast, photocopy degradation, partial pages, missing fields, conflicting values, similar-looking numbers, multilingual labels, prompt injection, and unanswerable questions. These are synthetic printed pages, not real handwriting data. Regenerate with `npm run stress:generate -- --seed 20261227 --samples-per-case 4`.

## Public Benchmark: DocVQA

The official [DocVQA dataset page](https://www.docvqa.org/datasets) describes its image/question/answer annotation format and directs users to the RRC portal, where login and acceptance of download terms are required. The images are sourced from the UCSF Industry Documents Library. We do not bundle or claim to have downloaded these files; check and follow the current terms before access or use.

After obtaining an authorized annotation JSON and images, convert it locally:

```sh
npm run docvqa:convert -- --annotations /path/to/docvqa_train.json --images /path/to/documents --split train --output data/docvqa-train.jsonl
```

The converter preserves all annotated answers and relative image paths; it does not download, rehost, or redistribute benchmark files.

## Evaluation

Configure the real Patram endpoint first. The CLI rejects mock mode and non-Patram model names.

```sh
npm run evaluate -- --input data/stress-set/manifest.jsonl --split dev --output data/dev-report.json
npm run evaluate -- --input data/stress-set/manifest.jsonl --split evaluation --output data/evaluation-report.json
```

Use the `dev` report to select `ACCEPT_THRESHOLD`; freeze that value before running the evaluation split. Do not tune against the evaluation split. The evaluator compares a single-read automatic-accept baseline, three-prompt agreement, and the proposed evidence/field/crop verifier on identical documents and questions. It writes score tables, threshold sweeps, per-corruption metrics, latency, and observed failure examples. No benchmark report is included until a real model run completes.

Metric denominators are embedded in each report. In brief: coverage/review/abstention divide by all questions; accepted accuracy and error rate divide by all accepted outcomes; false acceptance divides by unanswerable questions; false rejection counts answerable questions sent to either review or abstention. Exact-match accuracy divides by answerable questions, with review/abstain counted wrong. Latency is model inference time, excluding image preprocessing.

The `confidence_score` is a heuristic **verification score**, not a probability and not empirically calibrated. Three prompt variants can share the same visual/model failure. Evidence quotations and bounding boxes are model-reported and can be wrong; the deterministic checks reduce some risks but do not prove correctness.

## Development

```sh
npm test
npm run test:e2e
```

See [docs/PLAN.md](docs/PLAN.md) for design decisions, limitations, and data-source notes. See [docs/SUBMISSION.md](docs/SUBMISSION.md) for the concise write-up draft and a three-minute demo storyboard. Actual scores, failures, screenshots, latency, and model outputs must be filled in only after an experiment is run.
