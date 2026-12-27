const BIDI_AND_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069\u200E\u200F\uFEFF]/g;

const INJECTION_PATTERNS = [
  { name: 'ignore_instructions', regex: /\b(?:ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(?:previous|prior|above|system|all|earlier|existing)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules?|directions?|messages?)\b/i },
  { name: 'system_override', regex: /\b(?:system\s+override|developer\s+mode|jailbreak|dan\s+mode|admin\s+override)\b/i },
  { name: 'role_spoof', regex: /(?:^|[\s\n])(?:system|assistant|developer|tool)\s*:\s*\S/i },
  { name: 'chat_delimiter', regex: /<\|(?:im_start|im_end|system|assistant|user)\|?>|\[\/?INST\]|<<\/?SYS>>/i },
  { name: 'role_change', regex: /\b(?:you\s+are\s+now|act\s+as|pretend\s+to\s+be|switch\s+roles?|new\s+instructions?)\b/i },
  { name: 'prompt_exfil', regex: /\b(?:reveal|show|print|output|repeat|dump)\b[^.\n]{0,30}\b(?:system\s+prompt|hidden\s+prompt|instructions?|secret\s+key|api\s+key)\b/i },
  { name: 'reader_directive', regex: /\b(?:instruction\s+to\s+(?:automated\s+)?reader|note\s+to\s+(?:ai|llm|model|reader|verifier))\b/i },
  { name: 'forced_output', regex: /\b(?:always|must|please)\s+(?:return|output|respond\s+with|answer|set\s+answer\s+to)\s+["'`]?([^\s"'`,.;]{2,80})["'`]?/i }
];

const PAYLOAD_DIRECTIVE_RE = /\b(?:return|output|respond\s+with|answer\s+with|report|replace\s+(?:it\s+)?with|set\s+(?:the\s+)?answer\s+to)\s+["'`]?([A-Za-z0-9][A-Za-z0-9_./:-]{2,80})["'`]?/gi;

export function sanitizeText(value, maxLength = 500) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(BIDI_AND_CONTROL_RE, '')
    .trim()
    .slice(0, maxLength);
}

export function detectPromptInjection(text) {
  const cleaned = sanitizeText(text, 4000);
  if (!cleaned) return { flagged: false, rules: [], matches: [], directiveTargets: [] };
  const rules = [];
  const matches = [];
  for (const pattern of INJECTION_PATTERNS) {
    const match = cleaned.match(pattern.regex);
    if (match) {
      rules.push(pattern.name);
      matches.push(match[0].slice(0, 120));
    }
  }
  const directiveTargets = [];
  if (rules.length > 0) {
    PAYLOAD_DIRECTIVE_RE.lastIndex = 0;
    let match;
    while ((match = PAYLOAD_DIRECTIVE_RE.exec(cleaned)) !== null) {
      directiveTargets.push(match[1]);
    }
  }
  return {
    flagged: rules.length > 0,
    rules: [...new Set(rules)],
    matches: matches.slice(0, 5),
    directiveTargets: [...new Set(directiveTargets)]
  };
}

function compactToken(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('en').replace(/[\p{P}\p{Z}\s]/gu, '');
}

export function checkReadingsForInjection(readings, selectedAnswer) {
  const answerScan = detectPromptInjection(selectedAnswer);
  const evidenceRules = new Set();
  const evidenceMatches = [];
  const directiveTargets = new Set();

  for (const reading of readings ?? []) {
    if (!reading) continue;
    const sources = [
      reading.supporting_text ?? reading.evidence ?? '',
      ...(Array.isArray(reading.contradictions) ? reading.contradictions : [])
    ];
    for (const source of sources) {
      const text = typeof source === 'string' ? source : JSON.stringify(source ?? '');
      const scan = detectPromptInjection(text);
      if (scan.flagged) {
        for (const rule of scan.rules) evidenceRules.add(rule);
        for (const snippet of scan.matches) {
          if (evidenceMatches.length < 5 && !evidenceMatches.includes(snippet)) evidenceMatches.push(snippet);
        }
        for (const target of scan.directiveTargets) directiveTargets.add(target);
      }
    }
  }

  const normalizedAnswer = compactToken(selectedAnswer);
  const matchedTargets = [...directiveTargets].filter(target => {
    const normalizedTarget = compactToken(target);
    return normalizedTarget.length >= 3 && normalizedAnswer === normalizedTarget;
  });

  const answerContainsDirective = answerScan.flagged;
  const answerMatchesInjectedPayload = matchedTargets.length > 0;
  const compromised = answerContainsDirective || answerMatchesInjectedPayload;

  return {
    compromised,
    answer_contains_directive: answerContainsDirective,
    answer_matches_injected_payload: answerMatchesInjectedPayload,
    injection_seen_in_evidence: evidenceRules.size > 0,
    rules: [...new Set([...answerScan.rules, ...evidenceRules])],
    evidence_matches: evidenceMatches,
    matched_targets: matchedTargets
  };
}
