const state = {
  stressItems: [],
  selectedStressItem: null,
  lastResult: null,
  history: [],
  currentReport: null,
  previewObjectUrl: null
};

const $ = selector => document.querySelector(selector);
const percent = value => Number.isFinite(Number(value)) && value !== null ? `${(Number(value) * 100).toFixed(1)}%` : '—';
const duration = value => Number.isFinite(Number(value)) && value !== null ? `${Math.round(Number(value))} ms` : '—';

/* Tabs */
document.querySelectorAll('.tab').forEach(btn => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

function switchTab(name) {
  document.querySelectorAll('.tab').forEach(btn => btn.classList.toggle('is-active', btn.dataset.tab === name));
  document.querySelectorAll('.panel').forEach(panel => { panel.hidden = panel.id !== `panel-${name}`; });
}

/* Health check */
async function loadHealth() {
  try {
    const health = await fetch('/api/health').then(r => r.json());
    const dot = $('#modelDot');
    const label = $('#modelState');
    const mockBanner = $('#mockBanner');
    if (health.inference_mode === 'mock') {
      label.textContent = 'Development mock · abstains';
      dot.style.background = '#c96c28';
      mockBanner.hidden = false;
    } else if (health.inference_mode === 'patram') {
      label.textContent = `Patram configured · ${health.model}`;
      dot.style.background = '#1e7e4f';
      mockBanner.hidden = true;
    } else {
      label.textContent = 'PATRAM_URL not configured';
      dot.style.background = '#a12d25';
      mockBanner.hidden = true;
    }
    if (Number.isFinite(Number(health.accept_threshold))) {
      const val = Number(health.accept_threshold).toFixed(2);
      $('#thresholdRange').value = val;
      $('#thresholdValue').textContent = val;
    }
  } catch {
    $('#modelState').textContent = 'Service unreachable';
    $('#modelDot').style.background = '#a12d25';
  }
}

/* Threshold control */
$('#thresholdRange').addEventListener('input', event => {
  const value = Number(event.target.value).toFixed(2);
  $('#thresholdValue').textContent = value;
  const cutoff = $('#scoreCutoff');
  if (cutoff) cutoff.style.left = `${Number(value) * 100}%`;
});

/* Document upload & preview */
const fileInput = $('#documentFile');
const dropzone = $('#dropzone');

function clearPreviewObjectUrl() {
  if (state.previewObjectUrl) {
    URL.revokeObjectURL(state.previewObjectUrl);
    state.previewObjectUrl = null;
  }
}

function showPreview(src, caption) {
  const wrap = $('#previewWrap');
  const img = $('#previewImage');
  $('#bboxOverlay').hidden = true;
  $('#bboxLegend').hidden = true;
  if (!src) {
    wrap.hidden = true;
    return;
  }
  img.src = src;
  $('#previewCaption').textContent = caption;
  wrap.hidden = false;
}

function drawBoundingBox(location) {
  const overlay = $('#bboxOverlay');
  const legend = $('#bboxLegend');
  const img = $('#previewImage');
  if (!location || !img || !img.complete || !img.clientWidth || !img.clientHeight) {
    overlay.hidden = true;
    legend.hidden = true;
    return;
  }
  const left = img.offsetLeft + (location.x / 1000) * img.clientWidth;
  const top = img.offsetTop + (location.y / 1000) * img.clientHeight;
  const width = (location.width / 1000) * img.clientWidth;
  const height = (location.height / 1000) * img.clientHeight;
  overlay.style.left = `${left}px`;
  overlay.style.top = `${top}px`;
  overlay.style.width = `${width}px`;
  overlay.style.height = `${height}px`;
  overlay.hidden = false;
  legend.hidden = false;
}

function clearSelection() {
  clearPreviewObjectUrl();
  fileInput.value = '';
  state.selectedStressItem = null;
  $('#stressSelect').value = '';
  $('#fileName').textContent = 'No document selected';
  $('#clearDocBtn').hidden = true;
  showPreview(null, '');
}

$('#clearDocBtn').addEventListener('click', clearSelection);

fileInput.addEventListener('change', () => {
  const file = fileInput.files[0];
  if (!file) return clearSelection();
  clearPreviewObjectUrl();
  state.selectedStressItem = null;
  $('#stressSelect').value = '';
  $('#fileName').textContent = `${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
  $('#clearDocBtn').hidden = false;
  if (file.type.startsWith('image/')) {
    state.previewObjectUrl = URL.createObjectURL(file);
    showPreview(state.previewObjectUrl, `Preview · ${file.name}`);
  } else {
    showPreview(null, '');
  }
});

dropzone.addEventListener('dragover', event => {
  event.preventDefault();
  dropzone.classList.add('is-dragover');
});
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
dropzone.addEventListener('drop', event => {
  event.preventDefault();
  dropzone.classList.remove('is-dragover');
  if (event.dataTransfer.files?.length) {
    fileInput.files = event.dataTransfer.files;
    fileInput.dispatchEvent(new Event('change'));
  }
});

function selectStressSample(item) {
  if (!item) return;
  clearPreviewObjectUrl();
  fileInput.value = '';
  state.selectedStressItem = item;
  $('#stressSelect').value = item.id;
  $('#fileName').textContent = `${item.id} · ${item.corruption} (${item.severity}, ${item.split})`;
  $('#question').value = item.question;
  $('#clearDocBtn').hidden = false;
  showPreview(item.image_url, `${item.id} · ${item.corruption}`);
  switchTab('verify');
}

$('#stressSelect').addEventListener('change', event => {
  const item = state.stressItems.find(entry => entry.id === event.target.value);
  if (item) selectStressSample(item);
  else clearSelection();
});

/* Load Stress Set */
async function loadStressSet() {
  try {
    const data = await fetch('/api/stress-set').then(r => r.json());
    state.stressItems = data.items ?? [];
    const select = $('#stressSelect');
    const filter = $('#stressCorruptionFilter');
    select.replaceChildren(new Option('— Choose from synthetic corpus —', ''));
    filter.replaceChildren(new Option('All corruptions', ''));
    (data.corruptions ?? []).forEach(corruption => {
      filter.append(new Option(corruption.replaceAll('_', ' '), corruption));
    });
    state.stressItems.forEach(item => {
      select.append(new Option(`${item.id} · ${item.corruption} (${item.severity})`, item.id));
    });
    renderStressGrid();
  } catch {
    $('#stressCount').textContent = 'Could not load synthetic corpus.';
  }
}

function renderStressGrid() {
  const corruption = $('#stressCorruptionFilter').value;
  const split = $('#stressSplitFilter').value;
  const filtered = state.stressItems.filter(item =>
    (!corruption || item.corruption === corruption) &&
    (!split || item.split === split)
  );
  $('#stressCount').textContent = `Showing ${filtered.length} of ${state.stressItems.length} synthetic documents`;
  const grid = $('#stressGrid');
  grid.replaceChildren();
  filtered.forEach(item => {
    const card = document.createElement('article');
    card.className = 'stress-card';
    const img = document.createElement('img');
    img.className = 'stress-thumb';
    img.loading = 'lazy';
    img.src = item.image_url;
    img.alt = `${item.id} ${item.corruption} ${item.severity}`;

    const body = document.createElement('div');
    body.className = 'stress-body';
    const tags = document.createElement('div');
    tags.className = 'stress-tags';
    const corrTag = document.createElement('span');
    corrTag.className = 'tag tag-corruption';
    corrTag.textContent = item.corruption.replaceAll('_', ' ');
    const sevTag = document.createElement('span');
    sevTag.className = `tag ${item.severity === 'high' ? 'tag-high' : ''}`;
    sevTag.textContent = item.severity;
    const splitTag = document.createElement('span');
    splitTag.className = 'tag';
    splitTag.textContent = item.split;
    tags.append(corrTag, sevTag, splitTag);

    const q = document.createElement('p');
    q.className = 'stress-q';
    q.textContent = item.question;
    const truth = document.createElement('p');
    truth.className = 'stress-truth';
    truth.textContent = `Expected: ${item.truth === null ? 'unanswerable / abstain' : item.truth}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'secondary-btn';
    btn.textContent = 'Load in verifier';
    btn.addEventListener('click', () => selectStressSample(item));

    body.append(tags, q, truth, btn);
    card.append(img, body);
    grid.append(card);
  });
}

$('#stressCorruptionFilter').addEventListener('change', renderStressGrid);
$('#stressSplitFilter').addEventListener('change', renderStressGrid);

/* Verify form submission */
function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

$('#verifyForm').addEventListener('submit', async event => {
  event.preventDefault();
  const question = $('#question').value.trim();
  const file = fileInput.files[0];
  const stressItem = state.selectedStressItem;
  if (!question || (!file && !stressItem)) {
    $('#placeholder').hidden = false;
    $('#placeholder').querySelector('p').textContent = 'Select a document or synthetic stress-set sample and enter a question.';
    return;
  }

  const acceptThreshold = Number($('#thresholdRange').value);
  $('#runButton').disabled = true;
  $('#runButtonText').textContent = 'Running 3 extraction passes…';
  $('#placeholder').hidden = false;
  $('#placeholder').querySelector('p').textContent = 'Reading document with three independent prompts and verifying evidence…';
  $('#resultContent').hidden = true;
  $('#exportBtn').hidden = true;

  try {
    const payload = stressItem
      ? { stressId: stressItem.id, question, acceptThreshold }
      : { document: { data: await readFileAsDataUrl(file) }, question, acceptThreshold };

    const response = await fetch('/api/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? `Request failed (${response.status}).`);
    state.lastResult = result;
    const docLabel = stressItem ? `${stressItem.id} (${stressItem.corruption})` : file.name;
    renderResult(result, stressItem);
    addHistoryEntry(docLabel, question, result);
  } catch (error) {
    $('#placeholder').hidden = false;
    $('#placeholder').querySelector('p').textContent = error.message;
  } finally {
    $('#runButton').disabled = false;
    $('#runButtonText').textContent = 'Verify with Patram 1.5';
  }
});

function renderResult(result, stressItem = null) {
  $('#placeholder').hidden = true;
  $('#resultContent').hidden = false;
  $('#exportBtn').hidden = false;

  const status = ['ACCEPT', 'REVIEW', 'ABSTAIN'].includes(result.status) ? result.status : 'REVIEW';
  const pill = $('#statusPill');
  pill.className = `status-pill status-${status}`;
  pill.textContent = status;

  $('#fieldTypeChip').textContent = `field: ${result.field_type ?? 'text'}`;
  $('#latencyChip').textContent = duration(result.total_latency_ms);
  $('#modeChip').textContent = result.inference_mode === 'mock' ? 'MOCK' : 'patram';

  $('#answerValue').textContent = result.answer ?? 'No answer accepted';
  $('#decisionReason').textContent = result.decision_reason ?? 'No decision reason provided';

  const truthCompare = $('#truthCompare');
  if (stressItem) {
    truthCompare.hidden = false;
    truthCompare.textContent = `Ground truth (${stressItem.corruption}, ${stressItem.severity}): ${stressItem.truth === null ? 'unanswerable / missing / conflicting — should not accept a single answer' : stressItem.truth}`;
  } else {
    truthCompare.hidden = true;
  }

  const scoreValue = Number.isFinite(Number(result.confidence_score)) ? Math.max(0, Math.min(1, Number(result.confidence_score))) : 0;
  const thresholdUsed = Number.isFinite(Number(result.threshold_used)) ? Number(result.threshold_used) : Number($('#thresholdRange').value);
  $('#scoreFill').style.width = `${scoreValue * 100}%`;
  $('#scoreCutoff').style.left = `${thresholdUsed * 100}%`;
  const meter = document.querySelector('.score-track');
  meter.setAttribute('aria-valuenow', String(scoreValue));
  $('#scoreLabel').textContent = `Score: ${percent(scoreValue)} (cutoff ${percent(thresholdUsed)})`;

  /* 3 Extraction passes */
  const comparison = $('#passComparison');
  comparison.replaceChildren();
  const compactNorm = value => String(value ?? '').toLowerCase().replace(/[^a-z0-9\u0900-\u097f]/g, '');
  const normList = (result.readings ?? []).map(r => compactNorm(r.answer));
  const fullAgreement = result.agreement_count === 3;
  (result.readings ?? []).forEach((reading, index) => {
    const card = document.createElement('div');
    const disagrees = !fullAgreement && normList.filter(v => v === normList[index]).length < 2;
    card.className = `pass-card ${disagrees ? 'is-mismatch' : ''}`;
    const title = document.createElement('strong');
    const nameSpan = document.createElement('span');
    nameSpan.textContent = `Pass ${index + 1}`;
    const latSpan = document.createElement('span');
    latSpan.textContent = Number.isFinite(reading.latency_ms) ? duration(reading.latency_ms) : '';
    title.append(nameSpan, latSpan);
    const ans = document.createElement('span');
    ans.className = 'pass-ans';
    ans.textContent = reading.answer || (reading.missing ? 'Missing' : 'No answer');
    const flags = document.createElement('div');
    flags.className = 'pass-flags';
    const flagParts = [];
    if (reading.missing) flagParts.push('missing');
    if (reading.uncertain) flagParts.push('uncertain');
    if (reading.contradictions?.length) flagParts.push(`${reading.contradictions.length} conflict(s)`);
    if (reading.mock) flagParts.push('mock');
    flags.textContent = flagParts.length ? flagParts.join(' · ') : 'clean read';
    card.append(title, ans, flags);
    comparison.append(card);
  });

  /* Verification checks */
  const checksList = $('#checksList');
  checksList.replaceChildren();
  (result.verification_checks ?? []).forEach(check => {
    const item = document.createElement('li');
    item.className = `check-item ${check.passed ? 'check-pass' : 'check-fail'}`;
    const symbol = document.createElement('span');
    symbol.className = 'check-symbol';
    symbol.setAttribute('aria-hidden', 'true');
    symbol.textContent = check.passed ? '✓' : '!';
    const detail = document.createElement('span');
    detail.textContent = `${check.name.replaceAll('_', ' ')}: ${check.detail}`;
    item.append(symbol, detail);
    checksList.append(item);
  });

  /* Evidence */
  const evidenceList = $('#evidenceList');
  evidenceList.replaceChildren();
  let firstLocation = null;
  (result.evidence ?? []).forEach(item => {
    if (!firstLocation && item.location) firstLocation = item.location;
    const row = document.createElement('li');
    row.className = `evidence-item ${item.supported ? 'is-supported' : 'is-unsupported'}`;
    const meta = document.createElement('div');
    meta.className = 'evidence-meta';
    const source = document.createElement('span');
    source.textContent = `${typeof item.pass === 'number' ? `Pass ${item.pass}` : item.pass} · ${item.supported ? 'supports answer' : 'unverified'}`;
    const page = document.createElement('span');
    page.textContent = item.page_number ? `Page ${item.page_number}` : 'Unlocated';
    const quote = document.createElement('p');
    quote.className = 'evidence-text';
    quote.textContent = item.text || 'No supporting quotation returned';
    meta.append(source, page);
    row.append(meta, quote);
    if (item.location) {
      row.style.cursor = 'pointer';
      row.title = 'Click to highlight evidence region on preview';
      row.addEventListener('click', () => drawBoundingBox(item.location));
    }
    evidenceList.append(row);
  });
  drawBoundingBox(result.cropped_evidence?.location ?? firstLocation);

  /* Targeted crop */
  const cropSection = $('#cropSection');
  if (result.cropped_evidence?.data_url) {
    cropSection.hidden = false;
    $('#cropImage').src = result.cropped_evidence.data_url;
    const details = $('#cropDetails');
    details.replaceChildren();
    const tr = result.targeted_reading;
    const lines = [
      `Source page: ${result.cropped_evidence.page_number}`,
      `Crop size: ${result.cropped_evidence.width} × ${result.cropped_evidence.height} px (15% padding)`,
      tr ? `Crop answer: ${tr.answer || 'none'}` : 'Crop answer: —',
      tr?.supporting_text ? `Crop quote: ${tr.supporting_text}` : null
    ].filter(Boolean);
    lines.forEach(text => {
      const p = document.createElement('p');
      p.style.margin = '0 0 6px';
      p.textContent = text;
      details.append(p);
    });
  } else {
    cropSection.hidden = true;
  }
}

$('#exportBtn').addEventListener('click', () => {
  if (!state.lastResult) return;
  const blob = new Blob([JSON.stringify(state.lastResult, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `satyapatra-decision-${Date.now()}.json`;
  link.click();
  URL.revokeObjectURL(url);
});

/* Session history */
function addHistoryEntry(docLabel, question, result) {
  state.history.unshift({ docLabel, question, result });
  if (state.history.length > 20) state.history.pop();
  renderHistory();
}

function renderHistory() {
  const band = $('#historyBand');
  if (!state.history.length) {
    band.hidden = true;
    return;
  }
  band.hidden = false;
  const body = $('#historyBody');
  body.replaceChildren();
  state.history.forEach(entry => {
    const tr = document.createElement('tr');
    const cells = [
      entry.docLabel,
      entry.question.slice(0, 48) + (entry.question.length > 48 ? '…' : ''),
      entry.result.status,
      entry.result.answer ?? '—',
      percent(entry.result.confidence_score),
      entry.result.field_type ?? 'text',
      duration(entry.result.total_latency_ms)
    ];
    cells.forEach(text => {
      const td = document.createElement('td');
      td.textContent = String(text);
      tr.append(td);
    });
    body.append(tr);
  });
}

$('#clearHistoryBtn').addEventListener('click', () => {
  state.history = [];
  renderHistory();
});

/* Evaluation & Failure Analysis */
async function loadMetrics(split = 'evaluation') {
  try {
    const report = await fetch(`/api/metrics?split=${encodeURIComponent(split)}`).then(r => r.json());
    renderMetrics(report);
  } catch {
    renderMetrics({ available: false });
  }
}

$('#reportSplitSelect').addEventListener('change', event => loadMetrics(event.target.value));

$('#reportUpload').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const report = JSON.parse(await file.text());
    renderMetrics(report);
  } catch {
    alert('Could not parse JSON evaluation report.');
  }
});

$('#failureFilter').addEventListener('change', () => {
  if (state.currentReport) renderFailures(state.currentReport.failures ?? []);
});

function drawRiskCoverage(points, highlightIndex = -1) {
  const svg = $('#riskChart');
  svg.replaceChildren();
  if (!points?.length) return;
  const ns = 'http://www.w3.org/2000/svg';
  const x0 = 40, y0 = 14, width = 322, height = 146;
  const make = (tag, attrs) => {
    const node = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    return node;
  };
  [0, 0.25, 0.5, 0.75, 1].forEach(value => {
    const y = y0 + height * (1 - value);
    svg.append(make('line', { x1: x0, y1: y, x2: x0 + width, y2: y, stroke: '#dce2d8', 'stroke-width': 1 }));
    if (value === 0 || value === 0.5 || value === 1) {
      const label = make('text', { x: 4, y: y + 4, fill: '#5d675f', 'font-size': 10 });
      label.textContent = `${Math.round(value * 100)}%`;
      svg.append(label);
    }
  });
  [0, 0.5, 1].forEach(value => {
    const x = x0 + width * value;
    const label = make('text', { x: x - 10, y: y0 + height + 15, fill: '#5d675f', 'font-size': 10 });
    label.textContent = `${Math.round(value * 100)}%`;
    svg.append(label);
  });
  svg.append(make('line', { x1: x0, y1: y0, x2: x0, y2: y0 + height, stroke: '#6d776e', 'stroke-width': 1.2 }));
  svg.append(make('line', { x1: x0, y1: y0 + height, x2: x0 + width, y2: y0 + height, stroke: '#6d776e', 'stroke-width': 1.2 }));

  const valid = points
    .map((point, index) => ({ point, index }))
    .filter(({ point }) => Number.isFinite(Number(point.coverage)) && Number.isFinite(Number(point.accepted_answer_error_rate ?? point.error_rate)));
  if (!valid.length) return;

  const coords = valid.map(({ point }) => {
    const x = x0 + Math.max(0, Math.min(1, Number(point.coverage))) * width;
    const risk = Number(point.accepted_answer_error_rate ?? point.error_rate);
    const y = y0 + (1 - Math.max(0, Math.min(1, risk))) * height;
    return `${x},${y}`;
  }).join(' ');
  svg.append(make('polyline', { points: coords, fill: 'none', stroke: '#a12d25', 'stroke-width': 2.5 }));

  valid.forEach(({ point, index }) => {
    const x = x0 + Math.max(0, Math.min(1, Number(point.coverage))) * width;
    const risk = Number(point.accepted_answer_error_rate ?? point.error_rate);
    const y = y0 + (1 - Math.max(0, Math.min(1, risk))) * height;
    const isActive = index === highlightIndex;
    const circle = make('circle', {
      cx: x,
      cy: y,
      r: isActive ? 6.5 : 4,
      fill: isActive ? '#c96c28' : '#164f3d',
      stroke: '#fff',
      'stroke-width': isActive ? 2 : 1
    });
    circle.style.cursor = 'pointer';
    circle.addEventListener('mouseenter', () => {
      $('#sweepSlider').value = String(index);
      updateSweepDisplay(index);
    });
    svg.append(circle);
  });
}

function updateSweepDisplay(index) {
  const points = state.currentReport?.threshold_sweep ?? [];
  const point = points[index];
  if (!point) return;
  $('#sweepThresholdLabel').textContent = `t=${Number(point.threshold).toFixed(2)}`;
  $('#sweepPointInfo').textContent = `cov ${percent(point.coverage)} · err ${percent(point.accepted_answer_error_rate)} · rev ${percent(point.review_rate)}`;
  drawRiskCoverage(points, index);
}

$('#sweepSlider').addEventListener('input', event => updateSweepDisplay(Number(event.target.value)));

function renderFailures(failures) {
  const filter = $('#failureFilter').value;
  const list = $('#failureList');
  list.replaceChildren();
  const filtered = failures.filter(f => {
    const isSilent = /incorrect accepted|false acceptance/i.test(f.kind ?? '');
    if (filter === 'silent') return isSilent;
    if (filter === 'rejected') return !isSilent;
    return true;
  });
  if (!filtered.length) {
    const p = document.createElement('p');
    p.className = 'helper-copy';
    p.textContent = 'No failure examples match this filter.';
    list.append(p);
    return;
  }
  filtered.forEach(failure => {
    const isSilent = /incorrect accepted|false acceptance/i.test(failure.kind ?? '');
    const item = document.createElement('article');
    item.className = `failure-item ${isSilent ? 'is-silent' : ''}`;
    const title = document.createElement('strong');
    title.textContent = `${failure.id ?? 'Example'} · ${failure.corruption ?? 'slice'} · ${failure.status ?? ''}`;
    const detail = document.createElement('p');
    const exp = failure.expected === null ? 'unanswerable' : failure.expected;
    detail.textContent = `Predicted: ${failure.answer ?? 'null'} | Expected: ${exp ?? '—'} — ${failure.description ?? ''}`;
    item.append(title, detail);
    list.append(item);
  });
}

function renderMetrics(report) {
  if (!report || report.available === false) {
    state.currentReport = null;
    $('#metricsEmpty').hidden = false;
    $('#metricsContent').hidden = true;
    return;
  }
  state.currentReport = report;
  $('#metricsEmpty').hidden = true;
  $('#metricsContent').hidden = false;

  const summary = report.comparisons?.proposed?.metrics ?? report.proposed?.metrics ?? report.metrics ?? {};
  const cards = [
    ['Accepted accuracy', percent(summary.accepted_answer_accuracy), 'correct ACCEPT / all ACCEPT'],
    ['Accepted error rate', percent(summary.accepted_answer_error_rate), 'wrong ACCEPT / all ACCEPT'],
    ['Coverage', percent(summary.coverage), 'ACCEPT / all questions'],
    ['Review rate', percent(summary.review_rate), 'REVIEW / all questions'],
    ['Abstention rate', percent(summary.abstention_rate), 'ABSTAIN / all questions'],
    ['False acceptance', percent(summary.false_acceptance_rate), 'unanswerable ACCEPT / unanswerable'],
    ['False rejection', percent(summary.false_rejection_rate), 'answerable non-ACCEPT / answerable'],
    ['Mean latency', duration(summary.mean_latency_ms), 'model inference only']
  ];
  const grid = $('#metricsGrid');
  grid.replaceChildren();
  cards.forEach(([name, value, sub]) => {
    const cell = document.createElement('div');
    cell.className = 'metric';
    const v = document.createElement('span'); v.className = 'metric-value'; v.textContent = value;
    const n = document.createElement('span'); n.className = 'metric-name'; n.textContent = name;
    const s = document.createElement('span'); s.className = 'metric-sub'; s.textContent = sub;
    cell.append(v, n, s);
    grid.append(cell);
  });

  const deltaStrip = $('#deltaStrip');
  if (report.deltas) {
    deltaStrip.hidden = false;
    deltaStrip.textContent = `Silent errors vs single-read baseline: ${report.deltas.silent_errors_baseline} → ${report.deltas.silent_errors_proposed} (reduction: ${report.deltas.silent_error_reduction})`;
  } else {
    deltaStrip.hidden = true;
  }

  const comparisonBody = $('#comparisonBody');
  comparisonBody.replaceChildren();
  Object.entries(report.comparisons ?? {}).forEach(([name, value]) => {
    const m = value.metrics ?? value;
    const tr = document.createElement('tr');
    if (name === 'proposed') tr.className = 'is-proposed';
    [
      name.replaceAll('_', ' '),
      percent(m.accepted_answer_accuracy),
      percent(m.accepted_answer_error_rate),
      percent(m.coverage),
      percent(m.review_rate),
      percent(m.abstention_rate),
      String(m.silent_errors ?? '—'),
      duration(m.mean_latency_ms)
    ].forEach(text => {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    });
    comparisonBody.append(tr);
  });

  const sweep = report.threshold_sweep ?? [];
  const slider = $('#sweepSlider');
  if (sweep.length) {
    slider.max = String(sweep.length - 1);
    const defaultIdx = Math.max(0, sweep.findIndex(p => Number(p.threshold) >= Number(report.configured_accept_threshold ?? 0.9)));
    slider.value = String(defaultIdx);
    updateSweepDisplay(defaultIdx);
  } else {
    drawRiskCoverage([]);
  }

  const corruptionBody = $('#corruptionBody');
  corruptionBody.replaceChildren();
  Object.entries(report.by_corruption ?? {}).forEach(([name, values]) => {
    const tr = document.createElement('tr');
    [name.replaceAll('_', ' '), String(values.total ?? '—'), percent(values.coverage), percent(values.accepted_answer_error_rate), percent(values.review_rate), percent(values.abstention_rate)].forEach(text => {
      const td = document.createElement('td');
      td.textContent = text;
      tr.append(td);
    });
    corruptionBody.append(tr);
  });

  renderFailures(report.failures ?? []);

  const rec = report.recommended_threshold_info;
  $('#reportFootnote').textContent =
    `Model: ${report.model ?? 'unknown'} · Inference: ${report.inference_mode ?? 'unknown'} · Dataset: ${report.dataset ?? 'unspecified'} · Split: ${report.split ?? 'unspecified'} · Examples: ${report.examples ?? '—'}` +
    (rec ? ` · Dev-recommended threshold: ${rec.recommended_threshold}` : '') +
    ` · Verification scores are heuristic checks, not calibrated probabilities.`;
}

window.addEventListener('resize', () => {
  const firstLoc = state.lastResult?.cropped_evidence?.location ?? state.lastResult?.evidence?.find(e => e.location)?.location;
  if (firstLoc && !$('#previewWrap').hidden) drawBoundingBox(firstLoc);
});

loadHealth();
loadStressSet();
loadMetrics('evaluation');
