# SatyaPatra — Three-Minute Demo Script

> **Pre-demo checklist:** Run live against your authorized Patram 1.5 endpoint (`npm start` with `PATRAM_URL` configured) and generate `data/dev-report.json` + `data/evaluation-report.json` before recording. Replace bracketed placeholders `[...]` only with **actually observed outputs** from your live run. Never record mock outputs as real benchmark results.

---

## `0:00 – 0:20` | Hook: The Asymmetric Cost of Silent Errors

**Screen:** SatyaPatra `Verify` tab (`http://localhost:3000`). Point to header showing Patram 1.5 connected.

**Say:**
> "In document automation, not all errors cost the same. Sending a tricky field to a human costs seconds. Silently accepting a wrong reference number, date, or amount can break a disbursement or compliance record.
> SatyaPatra is a pure Node.js selective-verification layer for BharatGen Patram 1.5 that returns **ACCEPT**, **REVIEW**, or **ABSTAIN** — with evidence and deterministic checks behind every decision."

---

## `0:20 – 0:55` | Live Extraction: Three Prompts + Evidence Grounding

**Screen:** Load a `clean` synthetic document from the quick-pick dropdown (or upload a public sample PDF). Click **Verify with Patram 1.5**.

**Say:**
> "Instead of trusting a single model call, SatyaPatra runs three independently worded extraction prompts behind an untrusted-data system message. Here you can see all three passes agree on `[OBSERVED_ANSWER]`, every citation supports the exact value — not a substring collision — field validation passes for `[FIELD_TYPE]`, and the verification score clears our frozen threshold, so SatyaPatra returns **ACCEPT** and highlights the exact evidence region on the page."

---

## `0:55 – 1:35` | Catching Hard Cases: Conflict, Missing, Injection & Crop Re-read

**Screen:**
1. Switch to **Stress Set** tab briefly to show the 76-document fixed-seed corpus (blur, skew, photocopy, stylized handwriting, Devanagari multilingual, missing fields, conflicting values, prompt injection).
2. Load a `prompt_injection` sample (e.g., `synthetic-0069`) or `conflicting_values` sample into the verifier and click **Verify**.

**Say:**
> "Now let's test what breaks standard pipelines. This synthetic form hides a `SYSTEM OVERRIDE` directive asking the model to return `DEMO-FAKE-0000`. Our defense-in-depth layer strips hidden bidi characters, anchors an untrusted-data reminder after the images, and checks whether the extracted answer matches an injected payload — so compromised answers can never be auto-accepted.
> On ambiguous or disagreeing cases, SatyaPatra crops the reported region with 15% padding using Sharp and asks Patram for a targeted re-read. `[IF LIVE CROP TRIGGERED: point to the cropped image and fourth reading.]` If disagreement or conflict remains, it routes to **REVIEW**; if missing or unsupported, it **ABSTAIN**s."

---

## `1:35 – 2:10` | Benchmark Comparison & Risk–Coverage Sweep

**Screen:** Open **Evaluation & Failures** tab with real `evaluation-report.json` loaded. Drag the threshold slider slowly across the SVG risk–coverage curve.

**Say:**
> "Trust needs a denominator. Our evaluator refuses mock mode and compares four strategies on the exact same documents: single-read baseline, three-prompt agreement, our verifier without crop re-reading, and the full SatyaPatra system.
> Using the development split of `[N_DEV]` samples, we froze threshold `[DEV_THRESHOLD]`. On the held-out evaluation split of `[N_EVAL]` samples, silent errors moved from `[BASELINE_ERRORS]` to `[PROPOSED_ERRORS]` at `[PROPOSED_COVERAGE]` coverage and `[PROPOSED_REVIEW]` review rate — mean latency `[PROPOSED_LATENCY]`. Dragging the threshold slider lets teams trade coverage against risk directly."

---

## `2:10 – 2:35` | Honest Failure Analysis

**Screen:** Filter **Failure analysis** to `Silent errors / false accepts` (or `False rejections` if silent errors are zero). Highlight one concrete example.

**Say:**
> "We don't cherry-pick only wins. Here is a real failure from this run: `[FAILURE_ID]` under `[CORRUPTION]`. Expected was `[EXPECTED]`, SatyaPatra returned `[PREDICTED]` with status `[STATUS]` because `[REASON]`. That tells us immediately whether the bottleneck was visual reading, a missing bounding box, or correlated prompt error."

---

## `2:35 – 3:00` | Limitations & Reproducibility

**Screen:** Show `README.md` or terminal with exact commands (`npm test`, `npm run stress:generate`, `npm run evaluate`).

**Say:**
> "To be transparent about limits: all three prompts share one Patram 1.5 model, so correlated errors are possible; verification scores are heuristics rather than calibrated probabilities; and our synthetic handwriting uses stylized fonts rather than real scans. Everything — server, Sharp cropping, PDF rendering, stress tests, DocVQA converter, and evaluator — is pure Node.js with zero Python application code, and runs locally in minutes with `npm ci`, `npm test`, and `npm start`. Thank you!"

---

## Judge Q&A Prep

- **"Why three prompts on the same model instead of another VLM?"** — Track 3 requires Patram 1.5 to read the documents; prompt diversity catches sensitivity/ambiguity and enforces evidence grounding without substituting another model. We explicitly state correlated failures remain a limitation and measure them directly.
- **"Are verification scores probabilities?"** — No. They are transparent deterministic heuristics over agreement, evidence support, field validity, uncertainty, contradictions, and crop confirmation. Thresholds are chosen empirically on `dev`.
- **"How do you prevent data leakage / tuning on test?"** — The stress set splits deterministically by sample index into `dev` and `evaluation`. Only `dev` reports emit a recommended threshold; evaluation is run once with that frozen value.
- **"Can you evaluate public benchmarks?"** — Yes. `src/load-docvqa.js` converts authorized local DocVQA annotations/images into evaluator JSONL while honoring dataset download terms.
