# SatyaPatra: Zero Silent Errors

## Write-up Draft

### Problem

Document automation has an asymmetric failure cost: sending a correct answer for human review costs time, but silently accepting a wrong identifier, date, or amount can trigger downstream harm. SatyaPatra is a selective verification layer for BharatGen Patram 1.5. It returns `ACCEPT`, `REVIEW`, or `ABSTAIN`, and records the evidence and checks behind that decision.

### Method

For each question, SatyaPatra sends three independently worded prompts to Patram 1.5. A fixed system instruction treats all document text as untrusted data and requests an answer, supporting quotation, page, optional normalized bounding box, missing/uncertain flags, and contradictions. The verifier normalizes names, dates, amounts, identifiers, and text; checks whether the answer appears as a whole token/value in cited evidence; runs deterministic format checks; and compares the passes. If the result is suspicious and a valid evidence location exists, Node.js image processing crops that page region and asks Patram for a targeted re-read.

The result is accepted only when evidence, agreement, field checks, uncertainty checks, and the configured verification-score threshold pass. Missing or unsupported answers abstain; unresolved conflict or uncertainty goes to review. The score is a heuristic, not a calibrated probability. Multiple prompts are not independent evidence: they share the same model and can share the same failure.

### Evaluation

The reproducible Node.js evaluator compares (1) one extraction, automatically accepted when present, (2) three-prompt agreement, and (3) multi-pass selective verification. All approaches use the same documents and questions. The synthetic stress set is generated from a fixed seed with ground truth written before inference. It covers blur, skew, contrast loss, photocopying, partial pages, missing and conflicting fields, similar-looking characters, multilingual labels, prompt injection, and unanswerable questions. Public DocVQA files can be converted after authorized RRC access and review of dataset terms.

**Results placeholder:** insert only measured development/evaluation results here. Report accepted-answer accuracy/error, coverage, review/abstention, false acceptance/rejection, latency, corruption-specific metrics, and concrete failures. State model endpoint/version, dataset split, threshold chosen on development data, sample counts, and hardware. Do not include results from mock mode or tune on the final evaluation split.

### Limitations

The system depends on Patram's visual reading and its model-reported evidence locations. A wrong quotation or crop can mislead verification; disagreement is not guaranteed to expose a shared model failure. Keyword-based field typing is limited, the generated pages are not real-world scans or handwriting, and public DocVQA access is gated by its terms. This is a testable selective-verification design, not a claim of research novelty or zero errors.

### Reproduction

Install with `npm ci`, configure an authorized Patram endpoint, run `npm test`, generate the stress set, run the development split to select a threshold, freeze it, then run the evaluation split. The README contains exact commands and denominator definitions. The report is generated from the actual endpoint response; no scores are bundled.

## Three-Minute Video Storyboard

- `0:00–0:20`: State the silent-error problem and show the ACCEPT / REVIEW / ABSTAIN outcomes.
- `0:20–0:55`: Upload one synthetic document, ask a field question, show three extraction passes and cited evidence.
- `0:55–1:25`: Show a conflict or unreadable/missing field and how the system chooses REVIEW or ABSTAIN; display a targeted crop only if the live run produced one.
- `1:25–2:05`: Show the actual generated comparison report and risk/coverage plot. State the exact split, threshold-selection procedure, denominators, and measured sample counts.
- `2:05–2:35`: Show one real failure from the run, including expected answer, decision, and why the check missed it or routed it for review.
- `2:35–3:00`: Explain limitations: same-model correlated failures, uncalibrated verification score, and synthetic/public-data scope; show repository reproduction commands.

Record this only after real Patram inference has run. Replace storyboard outcome references with observed outputs; never edit in fabricated scores or latency. No video has been recorded by this repository change.