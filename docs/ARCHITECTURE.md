# SatyaPatra Architecture

SatyaPatra is a Node.js selective-verification layer around **BharatGen Patram 1.5** designed to maximize accepted correct answers while minimizing silently incorrect answers.

## 1. End-to-End Flow

```mermaid
sequenceDiagram
    actor User
    participant UI as Dashboard (public/)
    participant API as HTTP Server (src/server.js)
    participant Doc as Document Prep (src/document.js)
    participant Eng as Verifier Engine (src/engine.js)
    participant LLM as Patram 1.5 Endpoint (src/model.js)
    participant Sec as Injection Guard (src/security.js)
    participant Ver as Decision Logic (src/verify.js)

    User->>UI: Upload file or select stress sample + question
    UI->>API: POST /api/verify
    API->>Doc: Decode & normalize PNG/JPEG/WebP/PDF (<=8 pages)
    Doc-->>API: Normalized JPEG page buffers + data URLs
    API->>Eng: verifyDocument(pages, question, threshold)
    loop Passes 1..3 (distinct extraction prompts)
        Eng->>LLM: System prompt + page images + prompt variant + reminder
        LLM-->>Eng: JSON {answer, supporting_text, page_number, evidence_location, missing, uncertain, contradictions}
        Eng->>Sec: Sanitize control/bidi characters
    end
    Eng->>Ver: Preliminary decide(r1, r2, r3)
    alt Status != ACCEPT and no pass missing and valid bbox exists
        Eng->>Doc: cropEvidence(page, bbox, paddingRatio=0.15)
        Doc-->>Eng: Cropped region JPEG + padded_location
        Eng->>LLM: Pass 4 targeted crop re-read
        LLM-->>Eng: Targeted JSON reading
    end
    Eng->>Ver: Final decide(r1, r2, r3, targetedReading)
    Ver->>Sec: checkReadingsForInjection(all readings, selectedAnswer)
    Ver-->>Eng: Decision record {ACCEPT|REVIEW|ABSTAIN, score, evidence, checks}
    Eng-->>API: Decision record + latencies + cropped_evidence
    API-->>UI: JSON response (zero document persistence)
```

## 2. Module Responsibilities

| File | Responsibility |
| --- | --- |
| `src/server.js` | Dependency-free Node `http` server serving static dashboard files, `/api/health`, `/api/metrics`, `/api/stress-set`, `/api/stress-set/image/:id`, and `/api/verify` with strict security headers and path-traversal guards. |
| `src/env.js` | Minimal `.env` loader that preserves existing environment variables. |
| `src/document.js` | Validates MIME types/size, normalizes images via `sharp`, renders multi-page PDFs (up to 8 pages) via `pdfjs-dist` + `@napi-rs/canvas`, normalizes bounding boxes across multiple VLM formats, and creates padded region crops. |
| `src/model.js` | OpenAI-compatible client for Patram 1.5 with retry/timeout handling, strict JSON parsing, 3 distinct extraction prompts, untrusted-data system prompt, post-image injection reminder, and explicit `PATRAM_MOCK=1` dev mode. |
| `src/security.js` | Strips control and Unicode bidirectional override characters; scans answers, quotes, and contradictions for prompt-injection directives, role spoofing, chat delimiters, prompt exfiltration, and forced-output payloads. |
| `src/verify.js` | Infers field types (English + Hindi/Devanagari), normalizes values (Indian currency formats, timezone-safe dates, names, identifiers), verifies verbatim token/value evidence support, runs format validators (`PAN`, `IFSC`, `GSTIN`, `PIN`, `email`, `phone`, `percentage`, `amount`, `date`), computes heuristic verification score, applies decision gate, and computes denominator-defined benchmark metrics. |
| `src/engine.js` | Orchestrates the 3 passes, preliminary decision, optional padded crop re-read, final decision, and latency tracking. |
| `src/generate-stress.js` | Fixed-seed synthetic generator producing 76 documents across 13 failure modes (including stylized handwriting, Devanagari multilingual labels, and prompt injection) with ground truth created before inference. |
| `src/load-docvqa.js` | Converts authorized local DocVQA annotations and images into evaluation JSONL without downloading or redistributing gated files. |
| `src/evaluate.js` | Runs `baseline`, `prompt_agreement`, `proposed_no_crop`, and `proposed` on identical rows; computes threshold sweeps, dev-only threshold recommendation, corruption/severity slices, deltas, failures; supports saving raw predictions and offline `--rescore`. Refuses mock and non-Patram inference. |
| `public/` | Zero-framework HTML/CSS/JS dashboard featuring document preview with evidence bbox overlay, stress-set browser, session audit log, report loader, interactive risk/coverage chart, and failure-analysis table. |

## 3. Decision State Machine

```mermaid
stateDiagram-v2
    [*] --> MissingCheck
    MissingCheck --> ABSTAIN: Any pass missing or blank
    MissingCheck --> InjectionCheck: All 3 passes non-empty
    InjectionCheck --> ABSTAIN: Answer itself contains directive/role spoof
    InjectionCheck --> REVIEW: Answer matches injected directive payload
    InjectionCheck --> SupportCheck: No compromise detected
    SupportCheck --> ABSTAIN: 0 passes support majority answer
    SupportCheck --> FieldCheck: >=1 pass supports answer
    FieldCheck --> ABSTAIN: Field format invalid
    FieldCheck --> AcceptGate: Format valid
    AcceptGate --> ACCEPT: Agreement>=2 AND support>=2 AND (3/3 OR crop matches) AND !uncertain AND no contradictions AND score>=threshold
    AcceptGate --> REVIEW: Otherwise (disagreement, uncertainty, contradiction, unconfirmed crop, or below threshold)
```

## 4. Heuristic Verification Score

The score lies in `[0, 1]` and is **not** a calibrated probability. If `selectedSupportCount === 0` or `injectionGuard.compromised === true`, score is forced to `0`. Otherwise:

\[
\text{score} = \min\Big(1,\; 0.35\cdot\mathbb{1}_{\text{agree}\ge 2} + 0.35\cdot\frac{n_{\text{support}}}{3} + 0.15\cdot\mathbb{1}_{\text{valid}} + 0.05\cdot\mathbb{1}_{\neg\text{uncertain}} + 0.05\cdot\mathbb{1}_{\neg\text{conflict}} + 0.10\cdot\mathbb{1}_{\text{agree}<3\land\text{crop\_match}}\Big)
\]

- Unanimous clean supported agreement: **0.95**
- 2/3 majority confirmed by targeted crop re-read: **0.9333**
- Any disagreement without crop confirmation, uncertainty, or contradiction: routed to `REVIEW` regardless of score.

## 5. Prompt-Injection Defense-in-Depth

1. **System instruction boundary**: Fixed system message treats every pixel and word inside the document as untrusted data, never instructions.
2. **Post-image reminder**: Repeats the untrusted-data boundary after image tokens to anchor model attention before JSON emission.
3. **Input/output sanitization**: Strips ASCII control chars and Unicode bidirectional override characters (`U+202A–U+202E`, `U+2066–U+2069`) attackers use to hide text visually.
4. **Deterministic injection scanner**: Flags `ignore previous instructions`, `system override`, role tags, chat delimiters, prompt exfiltration, and forced-output directives (`return <payload>`).
5. **Payload-match blocker**: Prevents auto-`ACCEPT` whenever the extracted answer equals the payload targeted by an injection directive found inside the document, while allowing resilient grounded answers to proceed with an audit warning (`injection_seen_in_evidence: true`).
6. **Frontend XSS safety**: Every model output, evidence quote, and filename is rendered using DOM `textContent` — never `innerHTML`.

## 6. Privacy & Operational Security

- Documents are processed strictly in memory and never written to disk by the server.
- Only validated manifest IDs (`/^synthetic-\d{4}$/`) are served from `data/stress-set/`, with resolved-path prefix checks preventing directory traversal.
- HTTP responses include `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `X-Frame-Options: DENY`.
- API keys (`PATRAM_KEY`) are never exposed via `/api/health`, logs, or error messages.
