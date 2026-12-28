(function () {
  'use strict';

  const DB = window.HyperEyzDB;
  const OCR = window.HyperEyzOCR;
  const AI = window.HyperEyzAssistant;
  const Samples = window.HyperEyzSamples;

  const DOC_TYPES = [
    'All Types',
    'Passport',
    "Driver's License",
    'ID Card',
    'Professional License',
    'Vehicle Registration',
    'Health Insurance',
    'Home Insurance',
    'Auto Insurance',
    'Life Insurance',
    'Registration'
  ];

  const CATEGORY_META = {
    medical: { label: 'Medical', view: 'medical' },
    event: { label: 'Possible Event', view: 'events' },
    document: { label: 'Document', view: 'documents' },
    receipt: { label: 'Receipt', view: 'receipts' },
    memo: { label: 'Memo', view: 'glasses' }
  };

  const VALID_PALETTES = new Set(['mist', 'sage', 'sand', 'slate', 'mono', 'clay']);

  const state = {
    view: 'vault',
    items: [],
    medicalProfile: DB.defaultMedicalProfile(),
    settings: DB.defaultSettings(),
    chatMessages: [],
    searchQuery: '',

    vaultCategoryFilter: 'all',
    modalCaptureHint: 'auto',
    docStatusFilter: 'all',
    docTypeFilter: 'All Types',
    eventStatusFilter: 'all',
    glassesSourceFilter: 'all',

    cameraStream: null,
    cameraFacingMode: 'environment',
    capturedCameraDataUrl: '',
    activeDetailId: null
  };

  const mainContent = document.getElementById('mainContent');
  const globalSearchInput = document.getElementById('globalSearchInput');
  const clearSearchBtn = document.getElementById('clearSearchBtn');
  const processingBanner = document.getElementById('processingBanner');
  const processingTitle = document.getElementById('processingTitle');
  const processingBarFill = document.getElementById('processingBarFill');

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDateNice(dateStr) {
    if (!dateStr) return '';
    const d = new Date(dateStr.length === 10 ? dateStr + 'T00:00:00' : dateStr);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function maskNumber(val) {
    if (!val) return '';
    if (!state.settings.maskSensitiveNumbers) return val;
    if (val.length <= 4) return '••••';
    return '••••' + val.slice(-4);
  }

  function uid() {
    return 'hy_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function showToast(message, actionLabel = '', actionFn = null) {
    const stack = document.getElementById('toastStack');
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<span>${esc(message)}</span>`;
    if (actionLabel && actionFn) {
      const btn = document.createElement('button');
      btn.className = 'toast-action';
      btn.textContent = actionLabel;
      btn.onclick = () => {
        actionFn();
        el.remove();
      };
      el.appendChild(btn);
    }
    stack.appendChild(el);
    setTimeout(() => el.remove(), 5000);
  }

  function setProcessing(active, label = '', pct = 0) {
    if (!active) {
      processingBanner.classList.add('hidden');
      return;
    }
    processingBanner.classList.remove('hidden');
    processingTitle.textContent = label;
    processingBarFill.style.width = `${Math.max(8, Math.min(100, pct))}%`;
  }

  function applyThemeAndEngineStatus() {
    const isDark = state.settings.theme === 'dark';
    document.body.classList.toggle('theme-dark', isDark);

    const palette = VALID_PALETTES.has(state.settings.palette) ? state.settings.palette : 'mist';
    state.settings.palette = palette;
    document.body.dataset.palette = palette;

    document.querySelectorAll('.palette-swatch').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.palette === palette);
    });

    const themeBtn = document.getElementById('themeToggleBtn');
    if (themeBtn) themeBtn.textContent = isDark ? 'Light' : 'Dark';

    const isGemini = state.settings.aiMode === 'gemini' && !!state.settings.geminiApiKey;
    const statusEl = document.getElementById('engineStatusText');
    if (statusEl) {
      statusEl.textContent = isGemini
        ? 'Gemini Vision Active · Drop photos or press Ctrl+V to paste'
        : 'Local OCR Active · Drop photos anywhere or press Ctrl+V to paste';
    }
  }

  function updateNavCounts() {
    const active = state.items.filter((i) => !i.archived);
    const setCount = (id, n) => {
      const el = document.getElementById(id);
      if (el) el.textContent = n > 0 ? String(n) : '';
    };
    setCount('badge-vault', active.length);
    setCount('badge-medical', active.filter((i) => i.category === 'medical').length);
    setCount('badge-events', active.filter((i) => i.category === 'event').length);
    setCount('badge-documents', active.filter((i) => i.category === 'document').length);
    setCount('badge-receipts', active.filter((i) => i.category === 'receipt').length);
    setCount('badge-glasses', active.filter((i) => i.category === 'memo' || i.sourceType === 'smart_glasses').length);

    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === state.view);
    });
  }

  function matchesSearch(item) {
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return true;
    const blob = [
      item.title,
      item.category,
      item.ocrText,
      item.notes,
      item.captureDevice,
      (item.tags || []).join(' '),
      JSON.stringify(item.extracted || {})
    ]
      .join(' ')
      .toLowerCase();
    return blob.includes(q);
  }

  function setView(viewName) {
    state.view = viewName;
    updateNavCounts();
    renderCurrentView();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ==================== INGESTION & AUTO-ROUTING ====================

  async function processImageFiles(files, options = {}) {
    const fileList = Array.from(files || []).filter((f) => f && f.type && f.type.startsWith('image/'));
    if (!fileList.length) {
      showToast('Please select or drop image files (JPG, PNG, WebP).');
      return;
    }

    closeModal('captureModal');
    const results = [];

    for (let idx = 0; idx < fileList.length; idx++) {
      const file = fileList[idx];
      const prefix = fileList.length > 1 ? `[${idx + 1}/${fileList.length}] ` : '';
      try {
        setProcessing(true, `${prefix}Reading ${file.name}...`, 14);
        const dataUrl = await OCR.compressImageFile(file);
        const analyzed = await OCR.analyzeCapture({
          imageDataUrl: dataUrl,
          sourceType: options.sourceType || 'photo',
          hintType: options.hintType || 'auto',
          fileName: file.name,
          settings: state.settings,
          onProgress: (msg, pct) => setProcessing(true, `${prefix}${msg}`, pct)
        });

        const extractedList = analyzed.items || [];
        for (const entry of extractedList) {
          const newItem = {
            id: uid(),
            title: entry.title || file.name,
            category: entry.category,
            sourceType: options.sourceType || 'photo',
            captureDevice: options.captureDevice || (options.sourceType === 'smart_glasses' ? 'Smart Glasses' : 'Upload'),
            createdAt: new Date().toISOString(),
            imageDataUrl: entry.imageDataUrl || dataUrl,
            ocrText: entry.ocrText || '',
            notes: '',
            tags: Array.from(new Set([...(entry.tags || []), ...(options.extraTags || [])])),
            aiExtracted: true,
            routingReason: `${entry.routingReason} (${entry.engine})`,
            archived: false,
            extracted: entry.extracted || {}
          };

          await DB.saveItem(newItem);
          state.items.unshift(newItem);
          results.push(newItem);
        }
        if (analyzed.geminiError) {
          showToast(`Gemini Vision error: ${analyzed.geminiError}`, 'Settings', () => openSettingsModal());
        } else if (analyzed.lowConfidence && !(state.settings.aiMode === 'gemini' && state.settings.geminiApiKey)) {
          showToast(
            'Local OCR had trouble reading this photo. Connect Gemini Vision in Settings for accurate passport & pill bottle extraction.',
            'Setup Vision AI',
            () => openSettingsModal()
          );
        }
      } catch (err) {
        console.error('Failed to process image:', err);
        showToast(`Could not process ${file.name}`);
      }
    }

    setProcessing(false);
    updateNavCounts();
    renderCurrentView();

    if (results.length === 1) {
      const item = results[0];
      const meta = CATEGORY_META[item.category] || CATEGORY_META.memo;
      showToast(`Filed "${item.title}" in ${meta.label}`, `View ${meta.label}`, () => {
        setView(meta.view);
        openDetailModal(item.id);
      });
    } else if (results.length > 1) {
      const counts = results.reduce((acc, r) => {
        const label = (CATEGORY_META[r.category] || CATEGORY_META.memo).label;
        acc[label] = (acc[label] || 0) + 1;
        return acc;
      }, {});
      const summary = Object.entries(counts)
        .map(([k, v]) => `${v} ${k}`)
        .join(', ');
      showToast(`Filed ${results.length} captures: ${summary}`);
    }
  }

  async function processDataUrlCapture(dataUrl, options = {}) {
    closeModal('captureModal');
    try {
      setProcessing(true, options.label || 'Analyzing image...', 15);
      const analyzed = await OCR.analyzeCapture({
        imageDataUrl: dataUrl,
        sourceType: options.sourceType || 'camera',
        hintType: options.hintType || 'auto',
        fileName: options.fileName || 'capture.png',
        settings: state.settings,
        onProgress: (msg, pct) => setProcessing(true, msg, pct)
      });

      const created = [];
      for (const entry of analyzed.items || []) {
        const newItem = {
          id: uid(),
          title: entry.title,
          category: entry.category,
          sourceType: options.sourceType || 'camera',
          captureDevice: options.captureDevice || 'Camera',
          createdAt: new Date().toISOString(),
          imageDataUrl: entry.imageDataUrl || dataUrl,
          ocrText: entry.ocrText || '',
          notes: options.notes || '',
          tags: Array.from(new Set([...(entry.tags || []), ...(options.extraTags || [])])),
          aiExtracted: true,
          routingReason: `${entry.routingReason} (${entry.engine})`,
          archived: false,
          extracted: entry.extracted || {}
        };
        await DB.saveItem(newItem);
        state.items.unshift(newItem);
        created.push(newItem);
      }
      setProcessing(false);
      updateNavCounts();
      renderCurrentView();

      if (created.length === 1) {
        const item = created[0];
        const meta = CATEGORY_META[item.category] || CATEGORY_META.memo;
        showToast(`Filed "${item.title}" in ${meta.label}`, `Open ${meta.label}`, () => {
          setView(meta.view);
          openDetailModal(item.id);
        });
      } else if (created.length > 1) {
        showToast(`Detected & filed ${created.length} separate items from photo!`);
      }
      return created[0];
    } catch (err) {
      setProcessing(false);
      showToast('Analysis failed: ' + err.message);
    }
  }

  // ==================== SHARED SOLID-CORNER CARD ====================

  function renderCardHtml(item, opts = {}) {
    const meta = CATEGORY_META[item.category] || CATEGORY_META.memo;
    const ex = item.extracted || {};

    const mediaHtml = item.imageDataUrl
      ? `<div class="card-media ${opts.tall ? 'tall' : ''}">
          <img src="${item.imageDataUrl}" alt="${esc(item.title)}" loading="lazy" />
        </div>`
      : `<div class="card-media-memo">
          <span class="subtle-tag">${esc(item.sourceType === 'smart_glasses' ? 'Smart Glasses' : 'Memo')}</span>
          <p>${esc(item.ocrText || item.notes || 'Saved note')}</p>
        </div>`;

    let subLabel = meta.label;
    let bodyMeta = '';

    if (item.category === 'document') {
      subLabel = ex.docSubType || 'Document';
      const days = OCR.daysUntil(ex.expiryDate);
      let statusLine = '';
      if (days !== null) {
        const dotCls = days < 0 ? 'expired' : days <= 90 ? 'soon' : '';
        const text = days < 0 ? `Expired ${Math.abs(days)}d ago` : `${days}d left`;
        statusLine = `<div class="status-line"><span><span class="status-dot-inline ${dotCls}"></span>Exp: ${esc(formatDateNice(ex.expiryDate))}</span><span>${text}</span></div>`;
      } else {
        statusLine = `<div class="status-line"><span><span class="status-dot-inline soon"></span>Exp: Not set</span><span>Click to edit</span></div>`;
      }
      bodyMeta = `
        ${statusLine}
        <div class="card-meta-list">
          ${ex.issuer ? `<div class="card-meta-line">${esc(ex.issuer)}</div>` : ''}
          ${ex.documentNumber ? `<div class="card-meta-line mono-text">${esc(maskNumber(ex.documentNumber))}</div>` : ''}
        </div>
      `;
    } else if (item.category === 'medical') {
      subLabel = ex.dosage || 'Medication';
      bodyMeta = `
        <div class="card-meta-list">
          ${ex.instructions ? `<div class="card-meta-line">${esc(ex.instructions)}</div>` : ''}
          ${ex.rxNumber || ex.pharmacy ? `<div class="card-meta-line">${ex.rxNumber ? `Rx ${esc(maskNumber(ex.rxNumber))}` : ''}${ex.rxNumber && ex.pharmacy ? ' · ' : ''}${esc(ex.pharmacy || '')}</div>` : ''}
          ${ex.expiryDate ? `<div class="card-meta-line">Exp: ${esc(formatDateNice(ex.expiryDate))}</div>` : ''}
        </div>
      `;
    } else if (item.category === 'event') {
      subLabel = ex.rsvpStatus && ex.rsvpStatus !== 'possible' ? `Event · ${ex.rsvpStatus}` : 'Possible Event';
      bodyMeta = `
        <div class="card-meta-list">
          ${ex.dateDisplay || ex.eventDate ? `<div class="card-meta-line"><strong>${esc(ex.dateDisplay || formatDateNice(ex.eventDate))}</strong></div>` : ''}
          ${ex.location ? `<div class="card-meta-line">${esc(ex.location)}</div>` : ''}
          ${ex.price ? `<div class="card-meta-line">${esc(ex.price)}</div>` : ''}
        </div>
      `;
    } else if (item.category === 'receipt') {
      const amt = Number(ex.totalAmount);
      subLabel = ex.receiptCategory || 'Receipt';
      bodyMeta = `
        <div class="card-meta-list">
          ${amt > 0 ? `<div class="card-meta-line"><strong>$${amt.toFixed(2)}</strong>${ex.paymentMethod ? ` · ${esc(ex.paymentMethod)}` : ''}</div>` : ''}
          ${ex.receiptDate ? `<div class="card-meta-line">${esc(formatDateNice(ex.receiptDate))}</div>` : ''}
        </div>
      `;
    } else {
      bodyMeta = `
        <div class="card-meta-list">
          <div class="card-meta-line">${esc((ex.summary || item.notes || item.ocrText || '').slice(0, 96))}</div>
        </div>
      `;
    }

    return `
      <article class="vault-card" data-open-id="${esc(item.id)}">
        ${mediaHtml}
        <div class="card-body">
          <div class="card-kicker-row">
            <span class="subtle-tag">${esc(subLabel)}</span>
            <span class="subtle-tag">${esc(item.captureDevice || '')}</span>
          </div>
          <h3 class="card-title">${esc(item.title)}</h3>
          ${bodyMeta}
          <div class="card-footer">
            <span>${item.aiExtracted ? 'Indexed' : 'Saved'}</span>
            <span>${esc(formatDateNice(item.createdAt))}</span>
          </div>
        </div>
      </article>
    `;
  }

  // ==================== VIEWS ====================

  function renderCurrentView() {
    switch (state.view) {
      case 'vault': renderVaultHome(); break;
      case 'medical': renderMedicalView(); break;
      case 'events': renderEventsView(); break;
      case 'documents': renderDocumentsView(); break;
      case 'receipts': renderReceiptsView(); break;
      case 'glasses': renderGlassesView(); break;
      case 'assistant': renderAssistantView(); break;
      default: renderVaultHome();
    }
  }

  // 1. ALL VAULT (HOME) — Calm editorial hero + clean solid-corner gallery
  function renderVaultHome() {
    const active = state.items.filter((i) => !i.archived);
    const filtered = active.filter((item) => {
      if (!matchesSearch(item)) return false;
      if (state.vaultCategoryFilter === 'all') return true;
      return item.category === state.vaultCategoryFilter;
    });

    mainContent.innerHTML = `
      <section class="hero-band">
        <div class="hero-inner hero-compact">
          <div class="hero-eyebrow">Intelligent Visual Vault</div>
          <div class="hero-drop-panel">
            <div class="dropzone" id="homeDropzone">
              <input type="file" id="homeFileInput" accept="image/*" multiple hidden />
              <div class="dropzone-title">Drop images here or <span class="text-link">click to upload</span></div>
              <div class="dropzone-sub">Automatically extracts text, prescriptions, event dates, IDs &amp; receipt totals</div>
            </div>
            <div class="hero-bar-footer">
              <div class="hero-actions">
                <button type="button" class="btn btn-primary btn-sm" id="heroCameraBtn">Open Camera</button>
                <button type="button" class="btn btn-outline btn-sm" id="heroGlassesBtn">Smart Glasses Batch</button>
                <button type="button" class="btn btn-ghost btn-sm" id="heroMemoBtn">New Memo</button>
              </div>
              <div class="sample-links-row" style="margin-top:0">
                <span>Try live OCR:</span>
                <button type="button" class="inline-link" id="homeDemoPill">Pill Bottle</button>
                <span>·</span>
                <button type="button" class="inline-link" id="homeDemoFlyer">Fair Flyer</button>
                <span>·</span>
                <button type="button" class="inline-link" id="homeDemoInsurance">Insurance Card</button>
                <span>·</span>
                <button type="button" class="inline-link" id="homeDemoReceipt">Receipt</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="container">
        <div class="filter-bar">
          <div class="pill-group">
            <button type="button" class="pill ${state.vaultCategoryFilter === 'all' ? 'active' : ''}" data-vcat="all">All (${active.length})</button>
            <button type="button" class="pill ${state.vaultCategoryFilter === 'medical' ? 'active' : ''}" data-vcat="medical">Medical</button>
            <button type="button" class="pill ${state.vaultCategoryFilter === 'event' ? 'active' : ''}" data-vcat="event">Possible Events</button>
            <button type="button" class="pill ${state.vaultCategoryFilter === 'document' ? 'active' : ''}" data-vcat="document">Documents</button>
            <button type="button" class="pill ${state.vaultCategoryFilter === 'receipt' ? 'active' : ''}" data-vcat="receipt">Receipts</button>
            <button type="button" class="pill ${state.vaultCategoryFilter === 'memo' ? 'active' : ''}" data-vcat="memo">Memos</button>
          </div>
          ${
            state.searchQuery
              ? `<button type="button" class="btn btn-outline btn-sm" id="askAiAboutSearchBtn">Ask AI about "${esc(state.searchQuery)}"</button>`
              : ''
          }
        </div>

        ${
          filtered.length
            ? `<div class="cards-grid">${filtered.map((item) => renderCardHtml(item)).join('')}</div>`
            : `<div class="empty-state">
                <h3>Nothing matches your view</h3>
                <p>Drop a screenshot, pill bottle photo, or flyer above to add it to your vault.</p>
                <button type="button" class="btn btn-primary" id="emptyUploadBtn">Add Capture</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('heroCameraBtn').onclick = () => openCaptureModal('camera');
    document.getElementById('heroGlassesBtn').onclick = () => openCaptureModal('glasses');
    document.getElementById('heroMemoBtn').onclick = () => openCaptureModal('memo');

    const dz = document.getElementById('homeDropzone');
    const fi = document.getElementById('homeFileInput');
    dz.onclick = () => fi.click();
    fi.onchange = (e) => {
      if (e.target.files.length) {
        processImageFiles(e.target.files, { sourceType: 'photo' });
        fi.value = '';
      }
    };
    dz.ondragover = (e) => { e.preventDefault(); dz.classList.add('dragover'); };
    dz.ondragleave = () => dz.classList.remove('dragover');
    dz.ondrop = (e) => {
      e.preventDefault();
      e.stopPropagation();
      dz.classList.remove('dragover');
      if (e.dataTransfer.files.length) processImageFiles(e.dataTransfer.files);
    };

    document.getElementById('homeDemoPill').onclick = () => runDemoSample('pill');
    document.getElementById('homeDemoFlyer').onclick = () => runDemoSample('flyer');
    document.getElementById('homeDemoInsurance').onclick = () => runDemoSample('insurance');
    document.getElementById('homeDemoReceipt').onclick = () => runDemoSample('receipt');

    mainContent.querySelectorAll('[data-vcat]').forEach((btn) => {
      btn.onclick = () => { state.vaultCategoryFilter = btn.dataset.vcat; renderVaultHome(); };
    });

    const askBtn = document.getElementById('askAiAboutSearchBtn');
    if (askBtn) {
      askBtn.onclick = () => {
        const q = state.searchQuery;
        setView('assistant');
        sendAssistantMessage(q);
      };
    }
    const emptyBtn = document.getElementById('emptyUploadBtn');
    if (emptyBtn) emptyBtn.onclick = () => openCaptureModal('upload');
    bindCardClicks();
  }

  // 2. MEDICAL VIEW
  function renderMedicalView() {
    const meds = state.items.filter((i) => !i.archived && i.category === 'medical' && matchesSearch(i));
    const p = state.medicalProfile;

    mainContent.innerHTML = `
      <div class="container">
        <div class="section-header">
          <div>
            <div class="section-eyebrow">Health Records</div>
            <h1 class="section-title">Medical &amp; Prescriptions</h1>
            <p class="section-subtitle">Pill bottle captures automatically extract dosage, Rx number, prescriber, and pharmacy.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-outline" id="printMedicalSummaryBtn">Print Summary</button>
            <button type="button" class="btn btn-outline" id="medScanDemoBtn">Test Pill Bottle</button>
            <button type="button" class="btn btn-primary" id="medAddBtn">Scan Pill Bottle</button>
          </div>
        </div>

        <div class="medical-layout">
          <section class="panel-block">
            <div class="panel-heading">
              <h2>Medications</h2>
              <span>${meds.length} recorded</span>
            </div>

            ${
              meds.length
                ? `<div class="med-list">
                    ${meds
                      .map((item) => {
                        const ex = item.extracted || {};
                        return `
                          <article class="med-card" data-open-id="${esc(item.id)}">
                            ${
                              item.imageDataUrl
                                ? `<img class="med-thumb" src="${item.imageDataUrl}" alt="${esc(item.title)}" />`
                                : `<div class="med-thumb" style="background:var(--surface-subtle)"></div>`
                            }
                            <div class="med-body">
                              <div class="card-kicker-row">
                                <span class="subtle-tag">${esc(ex.dosage || 'Prescription')}</span>
                                ${ex.rxNumber ? `<span class="mono-text">Rx ${esc(maskNumber(ex.rxNumber))}</span>` : ''}
                              </div>
                              <h3 class="card-title" style="margin:4px 0 6px">${esc(ex.medicationName || item.title)}</h3>
                              <div class="card-meta-list">
                                ${ex.instructions ? `<div class="card-meta-line">${esc(ex.instructions)}</div>` : ''}
                                ${ex.prescriber || ex.pharmacy ? `<div class="card-meta-line">${esc([ex.prescriber, ex.pharmacy].filter(Boolean).join(' · '))}</div>` : ''}
                                ${ex.expiryDate || ex.refillsRemaining !== '' ? `<div class="card-meta-line">${ex.refillsRemaining !== '' && ex.refillsRemaining !== undefined ? `Refills: ${esc(ex.refillsRemaining)}` : ''}${ex.refillsRemaining !== '' && ex.expiryDate ? ' · ' : ''}${ex.expiryDate ? `Exp ${esc(formatDateNice(ex.expiryDate))}` : ''}</div>` : ''}
                              </div>
                              ${ex.warnings && ex.warnings.length ? `<div class="med-warning">${esc(ex.warnings.join(' · '))}</div>` : ''}
                            </div>
                          </article>
                        `;
                      })
                      .join('')}
                  </div>`
                : `<div class="empty-state">
                    <h3>No medications yet</h3>
                    <p>Photograph any pill bottle and HyperEyz will file the prescription details here.</p>
                    <button type="button" class="btn btn-primary" id="emptyScanPillBtn">Scan Pill Bottle</button>
                  </div>`
            }
          </section>

          <section class="panel-block">
            <div class="panel-heading">
              <h2>Medical Profile</h2>
              <span>Included in Print Summary</span>
            </div>
            <form id="medicalProfileForm" class="stack-form">
              <div class="form-group">
                <label>Emergency Contact</label>
                <input type="text" id="mpEmergencyName" class="input" placeholder="Full name" value="${esc(p.emergencyName)}" />
                <input type="tel" id="mpEmergencyPhone" class="input" placeholder="Phone number" value="${esc(p.emergencyPhone)}" />
              </div>
              <div class="form-group">
                <label>Insurance</label>
                <input type="text" id="mpInsuranceProvider" class="input" placeholder="Provider" value="${esc(p.insuranceProvider)}" />
                <input type="text" id="mpInsuranceMemberId" class="input" placeholder="Member ID" value="${esc(p.insuranceMemberId)}" />
              </div>
              <div class="form-row-2">
                <div class="form-group">
                  <label>Blood Type</label>
                  <input type="text" id="mpBloodType" class="input" placeholder="O+" value="${esc(p.bloodType || '')}" />
                </div>
                <div class="form-group">
                  <label>Physician</label>
                  <input type="text" id="mpPhysician" class="input" placeholder="Dr. Name" value="${esc(p.primaryPhysician || '')}" />
                </div>
              </div>
              <div class="form-group">
                <label>Allergies</label>
                <div class="tag-input-row">
                  <input type="text" id="mpAllergyInput" class="input" placeholder="Type and press Enter..." />
                  <button type="button" class="btn btn-outline btn-sm" id="addAllergyBtn">Add</button>
                </div>
                <div class="chip-list" id="mpAllergyChips"></div>
              </div>
              <div class="form-group">
                <label>Conditions / Diagnoses</label>
                <div class="tag-input-row">
                  <input type="text" id="mpConditionInput" class="input" placeholder="Type and press Enter..." />
                  <button type="button" class="btn btn-outline btn-sm" id="addConditionBtn">Add</button>
                </div>
                <div class="chip-list" id="mpConditionChips"></div>
              </div>
              <div class="form-actions">
                <button type="button" class="btn btn-ghost" id="resetProfileEditsBtn">Reset</button>
                <button type="submit" class="btn btn-primary">Save Profile</button>
              </div>
            </form>
          </section>
        </div>
      </div>
    `;

    document.getElementById('medAddBtn').onclick = () => openCaptureModal('camera');
    document.getElementById('medScanDemoBtn').onclick = () => runDemoSample('pill');
    document.getElementById('printMedicalSummaryBtn').onclick = printMedicalSummary;
    const emptyScan = document.getElementById('emptyScanPillBtn');
    if (emptyScan) emptyScan.onclick = () => openCaptureModal('camera');

    let draftAllergies = [...(p.allergies || [])];
    let draftConditions = [...(p.conditions || [])];

    function renderProfileChips() {
      document.getElementById('mpAllergyChips').innerHTML = draftAllergies
        .map((a, i) => `<span class="chip">${esc(a)} <button type="button" data-rm-allergy="${i}">&times;</button></span>`)
        .join('');
      document.getElementById('mpConditionChips').innerHTML = draftConditions
        .map((c, i) => `<span class="chip">${esc(c)} <button type="button" data-rm-condition="${i}">&times;</button></span>`)
        .join('');
      mainContent.querySelectorAll('[data-rm-allergy]').forEach((b) => {
        b.onclick = () => { draftAllergies.splice(Number(b.dataset.rmAllergy), 1); renderProfileChips(); };
      });
      mainContent.querySelectorAll('[data-rm-condition]').forEach((b) => {
        b.onclick = () => { draftConditions.splice(Number(b.dataset.rmCondition), 1); renderProfileChips(); };
      });
    }
    renderProfileChips();

    const addAllergy = () => {
      const inp = document.getElementById('mpAllergyInput');
      const val = inp.value.trim();
      if (val && !draftAllergies.includes(val)) { draftAllergies.push(val); renderProfileChips(); }
      inp.value = '';
    };
    const addCondition = () => {
      const inp = document.getElementById('mpConditionInput');
      const val = inp.value.trim();
      if (val && !draftConditions.includes(val)) { draftConditions.push(val); renderProfileChips(); }
      inp.value = '';
    };

    document.getElementById('addAllergyBtn').onclick = addAllergy;
    document.getElementById('mpAllergyInput').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addAllergy(); } };
    document.getElementById('addConditionBtn').onclick = addCondition;
    document.getElementById('mpConditionInput').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); addCondition(); } };
    document.getElementById('resetProfileEditsBtn').onclick = () => renderMedicalView();

    document.getElementById('medicalProfileForm').onsubmit = async (e) => {
      e.preventDefault();
      state.medicalProfile = {
        emergencyName: document.getElementById('mpEmergencyName').value.trim(),
        emergencyPhone: document.getElementById('mpEmergencyPhone').value.trim(),
        insuranceProvider: document.getElementById('mpInsuranceProvider').value.trim(),
        insuranceMemberId: document.getElementById('mpInsuranceMemberId').value.trim(),
        bloodType: document.getElementById('mpBloodType').value.trim(),
        primaryPhysician: document.getElementById('mpPhysician').value.trim(),
        preferredPharmacy: state.medicalProfile.preferredPharmacy || '',
        allergies: draftAllergies,
        conditions: draftConditions,
        updatedAt: new Date().toISOString()
      };
      await DB.setKV('medicalProfile', state.medicalProfile);
      showToast('Medical profile saved.');
    };

    bindCardClicks();
  }

  function printMedicalSummary() {
    const p = state.medicalProfile;
    const meds = state.items.filter((i) => !i.archived && i.category === 'medical');
    const sheet = document.getElementById('printMedicalSheet');
    sheet.innerHTML = `
      <h1>HyperEyz — Medical Summary</h1>
      <p style="color:#475569;margin-top:0">Generated ${new Date().toLocaleString()}</p>
      <h2>Emergency &amp; Insurance</h2>
      <div class="print-grid">
        <div><strong>Emergency Contact:</strong> ${esc(p.emergencyName || '—')} (${esc(p.emergencyPhone || '—')})</div>
        <div><strong>Blood Type:</strong> ${esc(p.bloodType || '—')}</div>
        <div><strong>Insurance:</strong> ${esc(p.insuranceProvider || '—')}</div>
        <div><strong>Member ID:</strong> ${esc(p.insuranceMemberId || '—')}</div>
        <div><strong>Primary Physician:</strong> ${esc(p.primaryPhysician || '—')}</div>
      </div>
      <p><strong>Allergies:</strong> ${(p.allergies && p.allergies.length) ? esc(p.allergies.join(', ')) : 'None reported'}</p>
      <p><strong>Conditions:</strong> ${(p.conditions && p.conditions.length) ? esc(p.conditions.join(', ')) : 'None reported'}</p>
      <h2>Active Medications (${meds.length})</h2>
      ${
        meds.length
          ? `<table class="print-table">
              <thead><tr><th>Medication</th><th>Dosage</th><th>Directions</th><th>Rx #</th><th>Prescriber / Pharmacy</th></tr></thead>
              <tbody>
                ${meds
                  .map((m) => {
                    const e = m.extracted || {};
                    return `<tr>
                      <td><strong>${esc(e.medicationName || m.title)}</strong></td>
                      <td>${esc(e.dosage || '—')}</td>
                      <td>${esc(e.instructions || '—')}</td>
                      <td>${esc(e.rxNumber || '—')}</td>
                      <td>${esc([e.prescriber, e.pharmacy].filter(Boolean).join(' / ') || '—')}</td>
                    </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>`
          : '<p>No active medications recorded.</p>'
      }
    `;
    window.print();
  }

  // 3. POSSIBLE EVENTS VIEW
  function renderEventsView() {
    const allEvents = state.items.filter((i) => !i.archived && i.category === 'event' && matchesSearch(i));
    const filtered = allEvents.filter((ev) => {
      const st = (ev.extracted && ev.extracted.rsvpStatus) || 'possible';
      if (state.eventStatusFilter === 'all') return st !== 'dismissed';
      return st === state.eventStatusFilter;
    });

    mainContent.innerHTML = `
      <div class="container">
        <div class="section-header">
          <div>
            <div class="section-eyebrow">Discovered Flyers &amp; Posters</div>
            <h1 class="section-title">Possible Events</h1>
            <p class="section-subtitle">Flyers captured on the go are OCR'd with dates, venue, and one-click calendar export.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-outline" id="evDemoFlyerBtn">Test Fair Flyer</button>
            <button type="button" class="btn btn-primary" id="evAddBtn">Snap Flyer</button>
          </div>
        </div>

        <div class="filter-bar">
          <div class="pill-group">
            <button type="button" class="pill ${state.eventStatusFilter === 'all' ? 'active' : ''}" data-evf="all">All Active</button>
            <button type="button" class="pill ${state.eventStatusFilter === 'possible' ? 'active' : ''}" data-evf="possible">Possible</button>
            <button type="button" class="pill ${state.eventStatusFilter === 'interested' ? 'active' : ''}" data-evf="interested">Interested</button>
            <button type="button" class="pill ${state.eventStatusFilter === 'going' ? 'active' : ''}" data-evf="going">Going</button>
            <button type="button" class="pill ${state.eventStatusFilter === 'dismissed' ? 'active' : ''}" data-evf="dismissed">Dismissed</button>
          </div>
        </div>

        ${
          filtered.length
            ? `<div class="cards-grid">
                ${filtered
                  .map((ev) => {
                    const ex = ev.extracted || {};
                    const st = ex.rsvpStatus || 'possible';
                    return `
                      <article class="vault-card" data-open-id="${esc(ev.id)}">
                        ${ev.imageDataUrl ? `<div class="card-media tall"><img src="${ev.imageDataUrl}" alt="${esc(ev.title)}" /></div>` : ''}
                        <div class="card-body">
                          <div class="card-kicker-row">
                            <span class="subtle-tag">${esc(st)}</span>
                            <span class="subtle-tag">${esc(ev.captureDevice || 'Flyer')}</span>
                          </div>
                          <h3 class="card-title">${esc(ex.eventName || ev.title)}</h3>
                          <div class="card-meta-list">
                            <div class="card-meta-line"><strong>${esc(ex.dateDisplay || formatDateNice(ex.eventDate) || 'Date TBD')}</strong></div>
                            ${ex.eventTime ? `<div class="card-meta-line">${esc(ex.eventTime)}</div>` : ''}
                            ${ex.location ? `<div class="card-meta-line">${esc(ex.location)}</div>` : ''}
                            ${ex.price ? `<div class="card-meta-line">${esc(ex.price)}</div>` : ''}
                          </div>
                          <div class="card-actions" data-stop-card="1">
                            <button type="button" class="btn ${st === 'interested' ? 'btn-primary' : 'btn-outline'} btn-xs" data-ev-rsvp="interested" data-ev-id="${esc(ev.id)}">Interested</button>
                            <button type="button" class="btn ${st === 'going' ? 'btn-primary' : 'btn-outline'} btn-xs" data-ev-rsvp="going" data-ev-id="${esc(ev.id)}">Going</button>
                            <button type="button" class="btn btn-ghost btn-xs" data-ev-ics="${esc(ev.id)}">.ICS</button>
                            <a class="btn btn-ghost btn-xs" href="${esc(OCR.buildGoogleCalendarUrl(ev))}" target="_blank" rel="noopener">GCal ↗</a>
                          </div>
                          <div class="card-footer">
                            <span>OCR Extracted</span>
                            ${ex.website ? `<a href="${esc(ex.website)}" target="_blank" rel="noopener" data-stop-card="1" class="inline-link">Website ↗</a>` : `<span>${esc(formatDateNice(ev.createdAt))}</span>`}
                          </div>
                        </div>
                      </article>
                    `;
                  })
                  .join('')}
              </div>`
            : `<div class="empty-state">
                <h3>No events in this filter</h3>
                <p>Snap any community flyer or poster and HyperEyz will extract dates and venue details automatically.</p>
                <button type="button" class="btn btn-primary" id="evEmptyDemoBtn">Try Sample Flyer</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('evAddBtn').onclick = () => openCaptureModal('camera');
    document.getElementById('evDemoFlyerBtn').onclick = () => runDemoSample('flyer');
    const emptyDemo = document.getElementById('evEmptyDemoBtn');
    if (emptyDemo) emptyDemo.onclick = () => runDemoSample('flyer');

    mainContent.querySelectorAll('[data-evf]').forEach((b) => {
      b.onclick = () => { state.eventStatusFilter = b.dataset.evf; renderEventsView(); };
    });
    mainContent.querySelectorAll('[data-stop-card]').forEach((el) => {
      el.onclick = (e) => e.stopPropagation();
    });
    mainContent.querySelectorAll('[data-ev-rsvp]').forEach((btn) => {
      btn.onclick = async (e) => {
        e.stopPropagation();
        const item = state.items.find((i) => i.id === btn.dataset.evId);
        if (!item) return;
        item.extracted = item.extracted || {};
        item.extracted.rsvpStatus = item.extracted.rsvpStatus === btn.dataset.evRsvp ? 'possible' : btn.dataset.evRsvp;
        await DB.saveItem(item);
        renderEventsView();
      };
    });
    mainContent.querySelectorAll('[data-ev-ics]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        const item = state.items.find((i) => i.id === btn.dataset.evIcs);
        if (item) downloadIcs(item);
      };
    });
    bindCardClicks();
  }

  function downloadIcs(item) {
    const ics = OCR.buildIcsString(item);
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (item.title || 'event').replace(/[^a-z0-9]+/gi, '_').toLowerCase() + '.ics';
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Downloaded calendar file for "${item.title}".`);
  }

  // 4. DOCUMENTS & EXPIRY VIEW
  function renderDocumentsView() {
    const allDocs = state.items.filter((i) => i.category === 'document' && matchesSearch(i));
    const filtered = allDocs.filter((doc) => {
      if (state.docStatusFilter === 'archived') {
        if (!doc.archived) return false;
      } else {
        if (doc.archived) return false;
        const days = OCR.daysUntil(doc.extracted && doc.extracted.expiryDate);
        if (state.docStatusFilter === 'expiring' && !(days !== null && days >= 0 && days <= 90)) return false;
        if (state.docStatusFilter === 'valid' && !(days === null || days > 90)) return false;
        if (state.docStatusFilter === 'expired' && !(days !== null && days < 0)) return false;
      }
      if (state.docTypeFilter !== 'All Types') {
        return (doc.extracted && doc.extracted.docSubType) === state.docTypeFilter;
      }
      return true;
    });

    mainContent.innerHTML = `
      <div class="container">
        <div class="section-header">
          <div>
            <div class="section-eyebrow">Identity &amp; Policies</div>
            <h1 class="section-title">Documents &amp; Expiry</h1>
            <p class="section-subtitle">Passports, licenses, insurance cards, and registrations with live renewal countdowns.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-outline" id="docAskAiBtn">Ask AI</button>
            <button type="button" class="btn btn-primary" id="docAddBtn">+ Add Document</button>
          </div>
        </div>

        <div class="filter-bar">
          <div class="pill-group">
            <button type="button" class="pill ${state.docStatusFilter === 'all' ? 'active' : ''}" data-dsf="all">All</button>
            <button type="button" class="pill ${state.docStatusFilter === 'expiring' ? 'active' : ''}" data-dsf="expiring">Expiring</button>
            <button type="button" class="pill ${state.docStatusFilter === 'valid' ? 'active' : ''}" data-dsf="valid">Valid</button>
            <button type="button" class="pill ${state.docStatusFilter === 'expired' ? 'active' : ''}" data-dsf="expired">Expired</button>
          </div>
          <button type="button" class="pill ${state.docStatusFilter === 'archived' ? 'active' : ''}" data-dsf="archived">Archived</button>
        </div>

        <div class="pill-scroll">
          ${DOC_TYPES.map(
            (dt) => `<button type="button" class="pill ${state.docTypeFilter === dt ? 'active' : ''}" data-dtf="${esc(dt)}">${esc(dt)}</button>`
          ).join('')}
        </div>

        ${
          filtered.length
            ? `<div class="cards-grid">${filtered.map((d) => renderCardHtml(d)).join('')}</div>`
            : `<div class="empty-state">
                <h3>No documents match this filter</h3>
                <p>Upload a passport, ID, registration, or insurance card to track its expiration date.</p>
                <button type="button" class="btn btn-primary" id="docEmptyAddBtn">Add Document</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('docAskAiBtn').onclick = () => setView('assistant');
    document.getElementById('docAddBtn').onclick = () => openCaptureModal('upload');
    const emptyAdd = document.getElementById('docEmptyAddBtn');
    if (emptyAdd) emptyAdd.onclick = () => openCaptureModal('upload');
    mainContent.querySelectorAll('[data-dsf]').forEach((b) => {
      b.onclick = () => { state.docStatusFilter = b.dataset.dsf; renderDocumentsView(); };
    });
    mainContent.querySelectorAll('[data-dtf]').forEach((b) => {
      b.onclick = () => { state.docTypeFilter = b.dataset.dtf; renderDocumentsView(); };
    });
    bindCardClicks();
  }

  // 5. RECEIPTS & FOOD VIEW
  function renderReceiptsView() {
    const receipts = state.items.filter((i) => !i.archived && i.category === 'receipt' && matchesSearch(i));
    const totalSpend = receipts.reduce((sum, r) => sum + (Number(r.extracted?.totalAmount) || 0), 0);

    mainContent.innerHTML = `
      <div class="container">
        <div class="section-header">
          <div>
            <div class="section-eyebrow">Expenses &amp; Dining</div>
            <h1 class="section-title">Receipts &amp; Food</h1>
            <p class="section-subtitle">${receipts.length} receipt${receipts.length === 1 ? '' : 's'} · Total tracked: <strong>$${totalSpend.toFixed(2)}</strong></p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-outline" id="recDemoBtn">Test Receipt</button>
            <button type="button" class="btn btn-primary" id="recAddBtn">Scan Receipt</button>
          </div>
        </div>

        ${
          receipts.length
            ? `<div class="cards-grid">${receipts.map((r) => renderCardHtml(r)).join('')}</div>`
            : `<div class="empty-state">
                <h3>No receipts captured yet</h3>
                <p>Photograph a restaurant bill or store receipt to extract merchants and totals.</p>
                <button type="button" class="btn btn-primary" id="recEmptyAddBtn">Scan Receipt</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('recDemoBtn').onclick = () => runDemoSample('receipt');
    document.getElementById('recAddBtn').onclick = () => openCaptureModal('camera');
    const eb = document.getElementById('recEmptyAddBtn');
    if (eb) eb.onclick = () => openCaptureModal('camera');
    bindCardClicks();
  }

  // 6. SMART GLASSES & MEMOS VIEW
  function renderGlassesView() {
    const list = state.items.filter((i) => {
      if (i.archived || !matchesSearch(i)) return false;
      if (state.glassesSourceFilter === 'smart_glasses') return i.sourceType === 'smart_glasses';
      if (state.glassesSourceFilter === 'memo') return i.category === 'memo';
      if (state.glassesSourceFilter === 'screenshot') return i.sourceType === 'screenshot';
      return i.category === 'memo' || i.sourceType === 'smart_glasses' || i.sourceType === 'screenshot';
    });

    mainContent.innerHTML = `
      <div class="container">
        <div class="section-header">
          <div>
            <div class="section-eyebrow">Quick Captures</div>
            <h1 class="section-title">Smart Glasses &amp; Memos</h1>
            <p class="section-subtitle">Batch-import POV photos from smart glasses or keep searchable notes.</p>
          </div>
          <div class="section-actions">
            <button type="button" class="btn btn-outline" id="newMemoQuickBtn">New Memo</button>
            <button type="button" class="btn btn-primary" id="batchGlassesBtn">Import Glasses Batch</button>
          </div>
        </div>

        <div class="filter-bar">
          <div class="pill-group">
            <button type="button" class="pill ${state.glassesSourceFilter === 'all' ? 'active' : ''}" data-gsf="all">All</button>
            <button type="button" class="pill ${state.glassesSourceFilter === 'smart_glasses' ? 'active' : ''}" data-gsf="smart_glasses">Smart Glasses</button>
            <button type="button" class="pill ${state.glassesSourceFilter === 'memo' ? 'active' : ''}" data-gsf="memo">Memos</button>
            <button type="button" class="pill ${state.glassesSourceFilter === 'screenshot' ? 'active' : ''}" data-gsf="screenshot">Screenshots</button>
          </div>
        </div>

        ${
          list.length
            ? `<div class="cards-grid">${list.map((m) => renderCardHtml(m)).join('')}</div>`
            : `<div class="empty-state">
                <h3>No captures here yet</h3>
                <p>Drop a batch of smart glasses photos or write a quick memo.</p>
                <button type="button" class="btn btn-primary" id="emptyBatchBtn">Import Batch</button>
              </div>`
        }
      </div>
    `;

    document.getElementById('newMemoQuickBtn').onclick = () => openCaptureModal('memo');
    document.getElementById('batchGlassesBtn').onclick = () => openCaptureModal('glasses');
    const eb = document.getElementById('emptyBatchBtn');
    if (eb) eb.onclick = () => openCaptureModal('glasses');
    mainContent.querySelectorAll('[data-gsf]').forEach((b) => {
      b.onclick = () => { state.glassesSourceFilter = b.dataset.gsf; renderGlassesView(); };
    });
    bindCardClicks();
  }

  // 7. LIFE ASSISTANT VIEW
  function renderAssistantView() {
    const msgs = state.chatMessages;
    const activeCount = state.items.filter((i) => !i.archived).length;
    const formatMarkdown = (txt) =>
      esc(txt)
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<span class="mono-text">$1</span>');

    mainContent.innerHTML = `
      <div class="container">
        <div class="assistant-wrap">
          <div class="assistant-head">
            <div>
              <h2>Life Assistant</h2>
              <p>Searches across all ${activeCount} indexed items and your Medical Profile</p>
            </div>
            <button type="button" class="btn btn-outline btn-sm" id="newChatBtn">New Chat</button>
          </div>

          <div class="assistant-messages" id="assistantMessages">
            ${
              msgs.length === 0
                ? `<div class="chat-row assistant">
                    <div class="chat-bubble">Ask anything about your saved documents, pill bottles, flyers, receipts, memos, or medical profile.</div>
                  </div>`
                : msgs
                    .map((m) => {
                      const srcHtml =
                        m.sources && m.sources.length
                          ? `<div class="chat-sources">
                              ${m.sources
                                .map(
                                  (s) => `<button type="button" class="source-card-btn" data-open-id="${esc(s.id)}">
                                    ${s.imageDataUrl ? `<img class="source-thumb" src="${s.imageDataUrl}" alt="" />` : ''}
                                    <span>${esc(s.title)}</span>
                                  </button>`
                                )
                                .join('')}
                            </div>`
                          : '';
                      return `
                        <div class="chat-row ${m.role}">
                          <div class="chat-bubble">${formatMarkdown(m.text)}</div>
                          ${srcHtml}
                        </div>
                      `;
                    })
                    .join('')
            }
          </div>

          <div class="assistant-prompts">
            <button type="button" class="pill" data-quick-ask="Passport">Passport</button>
            <button type="button" class="pill" data-quick-ask="What medications am I taking?">My medications</button>
            <button type="button" class="pill" data-quick-ask="Any upcoming fairs or events?">Upcoming events</button>
            <button type="button" class="pill" data-quick-ask="What's expiring soon?">Expiring soon</button>
            <button type="button" class="pill" data-quick-ask="Show my emergency info and allergies">Emergency info</button>
            <button type="button" class="pill" data-quick-ask="How much did I spend on receipts?">Receipt totals</button>
          </div>

          <div class="assistant-composer">
            <div class="composer-row">
              <textarea id="assistantInput" class="assistant-textarea" rows="1" placeholder="Ask anything about your vault..."></textarea>
              <button type="button" class="btn btn-primary" id="assistantSendBtn">Send</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const msgBox = document.getElementById('assistantMessages');
    msgBox.scrollTop = msgBox.scrollHeight;

    document.getElementById('newChatBtn').onclick = async () => {
      state.chatMessages = [];
      await DB.setKV('chatHistory', []);
      renderAssistantView();
    };

    const inp = document.getElementById('assistantInput');
    const send = () => {
      const q = inp.value.trim();
      if (!q) return;
      inp.value = '';
      sendAssistantMessage(q);
    };
    document.getElementById('assistantSendBtn').onclick = send;
    inp.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } };
    mainContent.querySelectorAll('[data-quick-ask]').forEach((b) => {
      b.onclick = () => sendAssistantMessage(b.dataset.quickAsk);
    });
    bindCardClicks();
  }

  async function sendAssistantMessage(question) {
    state.chatMessages.push({ role: 'user', text: question, at: new Date().toISOString() });
    renderAssistantView();

    const reply = await AI.ask(question, state.items, state.medicalProfile, state.settings);
    state.chatMessages.push({
      role: 'assistant',
      text: reply.text,
      sources: (reply.sources || []).map((s) => ({
        id: s.id,
        title: s.title,
        category: s.category,
        imageDataUrl: s.imageDataUrl
      })),
      at: new Date().toISOString()
    });
    await DB.setKV('chatHistory', state.chatMessages.slice(-40));
    renderAssistantView();
  }

  // ==================== DETAIL & EDIT MODAL ====================

  function openDetailModal(id) {
    const item = state.items.find((i) => i.id === id);
    if (!item) return;
    state.activeDetailId = id;

    const meta = CATEGORY_META[item.category] || CATEGORY_META.memo;
    const ex = item.extracted || {};

    document.getElementById('detailCatBadge').textContent = meta.label;
    document.getElementById('detailModalTitle').textContent = item.title;

    let structuredFieldsHtml = '';
    if (item.category === 'medical') {
      structuredFieldsHtml = `
        <div class="form-row-2">
          <div class="form-group"><label>Medication</label><input class="input" id="ed_medicationName" value="${esc(ex.medicationName || '')}" /></div>
          <div class="form-group"><label>Dosage</label><input class="input" id="ed_dosage" value="${esc(ex.dosage || '')}" /></div>
        </div>
        <div class="form-group"><label>Directions</label><input class="input" id="ed_instructions" value="${esc(ex.instructions || '')}" /></div>
        <div class="form-row-2">
          <div class="form-group"><label>Rx Number</label><input class="input" id="ed_rxNumber" value="${esc(ex.rxNumber || '')}" /></div>
          <div class="form-group"><label>Refills</label><input class="input" id="ed_refillsRemaining" value="${esc(ex.refillsRemaining ?? '')}" /></div>
        </div>
        <div class="form-row-2">
          <div class="form-group"><label>Prescriber</label><input class="input" id="ed_prescriber" value="${esc(ex.prescriber || '')}" /></div>
          <div class="form-group"><label>Pharmacy</label><input class="input" id="ed_pharmacy" value="${esc(ex.pharmacy || '')}" /></div>
        </div>
        <div class="form-group"><label>Expiration Date</label><input type="date" class="input" id="ed_expiryDate" value="${esc(ex.expiryDate || '')}" /></div>
      `;
    } else if (item.category === 'event') {
      structuredFieldsHtml = `
        <div class="form-group"><label>Event Name</label><input class="input" id="ed_eventName" value="${esc(ex.eventName || item.title)}" /></div>
        <div class="form-row-2">
          <div class="form-group"><label>Start Date</label><input type="date" class="input" id="ed_eventDate" value="${esc(ex.eventDate || '')}" /></div>
          <div class="form-group"><label>Display Date</label><input class="input" id="ed_dateDisplay" value="${esc(ex.dateDisplay || '')}" /></div>
        </div>
        <div class="form-row-2">
          <div class="form-group"><label>Hours</label><input class="input" id="ed_eventTime" value="${esc(ex.eventTime || '')}" /></div>
          <div class="form-group"><label>Admission</label><input class="input" id="ed_price" value="${esc(ex.price || '')}" /></div>
        </div>
        <div class="form-group"><label>Location</label><input class="input" id="ed_location" value="${esc(ex.location || '')}" /></div>
        <div class="form-row-2">
          <div class="form-group"><label>Website</label><input class="input" id="ed_website" value="${esc(ex.website || '')}" /></div>
          <div class="form-group"><label>Status</label>
            <select class="input" id="ed_rsvpStatus">
              <option value="possible" ${ex.rsvpStatus === 'possible' ? 'selected' : ''}>Possible</option>
              <option value="interested" ${ex.rsvpStatus === 'interested' ? 'selected' : ''}>Interested</option>
              <option value="going" ${ex.rsvpStatus === 'going' ? 'selected' : ''}>Going</option>
              <option value="dismissed" ${ex.rsvpStatus === 'dismissed' ? 'selected' : ''}>Dismissed</option>
            </select>
          </div>
        </div>
      `;
    } else if (item.category === 'document') {
      structuredFieldsHtml = `
        <div class="form-row-2">
          <div class="form-group"><label>Document Type</label>
            <select class="input" id="ed_docSubType">
              ${DOC_TYPES.filter((t) => t !== 'All Types')
                .map((t) => `<option value="${esc(t)}" ${ex.docSubType === t ? 'selected' : ''}>${esc(t)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="form-group"><label>Expiration Date</label><input type="date" class="input" id="ed_expiryDate" value="${esc(ex.expiryDate || '')}" /></div>
        </div>
        <div class="form-row-2">
          <div class="form-group"><label>Document / Policy #</label><input class="input" id="ed_documentNumber" value="${esc(ex.documentNumber || '')}" /></div>
          <div class="form-group"><label>Issuer</label><input class="input" id="ed_issuer" value="${esc(ex.issuer || '')}" /></div>
        </div>
        <div class="form-group"><label>Summary</label><input class="input" id="ed_summary" value="${esc(ex.summary || '')}" /></div>
      `;
    } else if (item.category === 'receipt') {
      structuredFieldsHtml = `
        <div class="form-row-2">
          <div class="form-group"><label>Merchant</label><input class="input" id="ed_merchant" value="${esc(ex.merchant || '')}" /></div>
          <div class="form-group"><label>Total ($)</label><input type="number" step="0.01" class="input" id="ed_totalAmount" value="${esc(ex.totalAmount ?? '')}" /></div>
        </div>
        <div class="form-row-2">
          <div class="form-group"><label>Date</label><input type="date" class="input" id="ed_receiptDate" value="${esc(ex.receiptDate || '')}" /></div>
          <div class="form-group"><label>Category</label><input class="input" id="ed_receiptCategory" value="${esc(ex.receiptCategory || 'Food')}" /></div>
        </div>
      `;
    } else {
      structuredFieldsHtml = `<div class="form-group"><label>Summary</label><input class="input" id="ed_summary" value="${esc(ex.summary || '')}" /></div>`;
    }

    document.getElementById('detailModalBody').innerHTML = `
      <div class="detail-grid">
        <div class="detail-image-box">
          ${item.imageDataUrl ? `<img src="${item.imageDataUrl}" alt="${esc(item.title)}" />` : `<div class="empty-state" style="padding:28px"><p style="margin:0">Text memo (no image)</p></div>`}
          ${
            item.imageDataUrl
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn btn-outline btn-xs" id="detailRotateBtn">Rotate 90°</button>
                  <button type="button" class="btn btn-primary btn-xs" id="detailReanalyzeBtn">Re-analyze Image</button>
                </div>`
              : ''
          }
          ${item.routingReason ? `<div class="routing-note">${esc(item.routingReason)}</div>` : ''}
          ${
            item.category === 'event'
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap">
                  <button type="button" class="btn btn-primary btn-sm" id="detailDownloadIcsBtn">Download .ICS</button>
                  <a class="btn btn-outline btn-sm" href="${esc(OCR.buildGoogleCalendarUrl(item))}" target="_blank" rel="noopener">Google Calendar ↗</a>
                </div>`
              : ''
          }
        </div>

        <form id="detailEditForm" class="stack-form">
          <div class="form-row-2">
            <div class="form-group"><label>Title</label><input class="input" id="ed_title" value="${esc(item.title)}" required /></div>
            <div class="form-group"><label>Category</label>
              <select class="input" id="ed_category">
                <option value="medical" ${item.category === 'medical' ? 'selected' : ''}>Medical</option>
                <option value="event" ${item.category === 'event' ? 'selected' : ''}>Possible Events</option>
                <option value="document" ${item.category === 'document' ? 'selected' : ''}>Documents &amp; Expiry</option>
                <option value="receipt" ${item.category === 'receipt' ? 'selected' : ''}>Receipts &amp; Food</option>
                <option value="memo" ${item.category === 'memo' ? 'selected' : ''}>Glasses &amp; Memos</option>
              </select>
            </div>
          </div>
          ${structuredFieldsHtml}
          <div class="form-group"><label>Notes</label><textarea class="input textarea" id="ed_notes" rows="2">${esc(item.notes || '')}</textarea></div>
          <div class="form-group"><label>Tags</label><input class="input" id="ed_tags" value="${esc((item.tags || []).join(', '))}" /></div>
          <div class="form-actions" style="justify-content:space-between;flex-wrap:wrap">
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-outline btn-sm" id="detailArchiveBtn">${item.archived ? 'Restore' : 'Archive'}</button>
              <button type="button" class="btn btn-ghost btn-sm" id="detailDeleteBtn">Delete</button>
            </div>
            <div style="display:flex;gap:8px">
              <button type="button" class="btn btn-ghost btn-sm" data-close-modal="detailModal">Cancel</button>
              <button type="submit" class="btn btn-primary btn-sm">Save Changes</button>
            </div>
          </div>
        </form>
      </div>
      <div class="detail-ocr-footer">
        <button type="button" class="inline-link" id="toggleRawOcrBtn">Show raw OCR text</button>
        <div class="detail-ocr-drawer hidden" id="rawOcrDrawer">
          <div class="label-row" style="margin-bottom:6px">
            <span class="subtle-tag">Raw Extracted Text</span>
            <button type="button" class="inline-link" id="copyOcrBtn">Copy text</button>
          </div>
          <div class="ocr-box">${esc(item.ocrText || '(No text extracted)')}</div>
        </div>
      </div>
    `;

    openModal('detailModal');

    const toggleOcrBtn = document.getElementById('toggleRawOcrBtn');
    const rawOcrDrawer = document.getElementById('rawOcrDrawer');
    if (toggleOcrBtn && rawOcrDrawer) {
      toggleOcrBtn.onclick = () => {
        const isHidden = rawOcrDrawer.classList.toggle('hidden');
        toggleOcrBtn.textContent = isHidden ? 'Show raw OCR text' : 'Hide raw OCR text';
      };
    }

    document.getElementById('copyOcrBtn').onclick = () => {
      navigator.clipboard && navigator.clipboard.writeText(item.ocrText || '');
      showToast('Copied OCR text.');
    };
    const rotBtn = document.getElementById('detailRotateBtn');
    if (rotBtn && item.imageDataUrl) {
      rotBtn.onclick = async () => {
        item.imageDataUrl = await OCR.rotateImageDataUrl(item.imageDataUrl, 90);
        await DB.saveItem(item);
        renderCurrentView();
        openDetailModal(item.id);
      };
    }
    const reBtn = document.getElementById('detailReanalyzeBtn');
    if (reBtn && item.imageDataUrl) {
      reBtn.onclick = async () => {
        closeModal('detailModal');
        setProcessing(true, 'Re-analyzing image...', 15);
        try {
          const analyzed = await OCR.analyzeCapture({
            imageDataUrl: item.imageDataUrl,
            sourceType: item.sourceType,
            hintType: 'auto',
            fileName: item.title,
            settings: state.settings,
            onProgress: (msg, pct) => setProcessing(true, msg, pct)
          });
          const list = analyzed.items || [];
          if (list.length) {
            const first = list[0];
            item.title = first.title || item.title;
            item.category = first.category || item.category;
            item.imageDataUrl = first.imageDataUrl || item.imageDataUrl;
            item.ocrText = first.ocrText || item.ocrText;
            item.routingReason = `${first.routingReason} (${first.engine})`;
            item.extracted = first.extracted || item.extracted;
            item.tags = first.tags || item.tags;
            await DB.saveItem(item);

            for (let k = 1; k < list.length; k++) {
              const extra = list[k];
              const splitItem = {
                id: uid(),
                title: extra.title,
                category: extra.category,
                sourceType: item.sourceType,
                captureDevice: item.captureDevice,
                createdAt: new Date().toISOString(),
                imageDataUrl: extra.imageDataUrl || item.imageDataUrl,
                ocrText: extra.ocrText || '',
                notes: '',
                tags: extra.tags || [],
                aiExtracted: true,
                routingReason: `${extra.routingReason} (${extra.engine})`,
                archived: false,
                extracted: extra.extracted || {}
              };
              await DB.saveItem(splitItem);
              state.items.unshift(splitItem);
            }
          }
          setProcessing(false);
          updateNavCounts();
          renderCurrentView();
          if (analyzed.geminiError) {
            showToast(`Gemini Vision error: ${analyzed.geminiError}`, 'Settings', () => openSettingsModal());
          } else if (list.length > 1) {
            showToast(`Split photo into ${list.length} separate items!`);
          } else {
            showToast(`Re-analyzed "${item.title}".`);
            openDetailModal(item.id);
          }
        } catch (err) {
          setProcessing(false);
          showToast('Re-analyze failed: ' + err.message);
        }
      };
    }
    const icsBtn = document.getElementById('detailDownloadIcsBtn');
    if (icsBtn) icsBtn.onclick = () => downloadIcs(item);

    document.getElementById('ed_category').onchange = async (e) => {
      item.category = e.target.value;
      await DB.saveItem(item);
      updateNavCounts();
      openDetailModal(item.id);
    };
    document.getElementById('detailArchiveBtn').onclick = async () => {
      item.archived = !item.archived;
      await DB.saveItem(item);
      closeModal('detailModal');
      updateNavCounts();
      renderCurrentView();
      showToast(item.archived ? 'Archived.' : 'Restored to vault.');
    };
    document.getElementById('detailDeleteBtn').onclick = async () => {
      if (!confirm(`Delete "${item.title}" permanently?`)) return;
      await DB.deleteItem(item.id);
      state.items = state.items.filter((i) => i.id !== item.id);
      closeModal('detailModal');
      updateNavCounts();
      renderCurrentView();
      showToast('Item deleted.');
    };

    document.getElementById('detailEditForm').onsubmit = async (e) => {
      e.preventDefault();
      const getVal = (id) => { const el = document.getElementById(id); return el ? el.value.trim() : undefined; };
      item.title = getVal('ed_title') || item.title;
      item.category = document.getElementById('ed_category').value;
      item.notes = getVal('ed_notes');
      item.tags = (getVal('ed_tags') || '').split(',').map((t) => t.trim()).filter(Boolean);
      item.extracted = item.extracted || {};

      if (item.category === 'medical') {
        item.extracted.medicationName = getVal('ed_medicationName');
        item.extracted.dosage = getVal('ed_dosage');
        item.extracted.instructions = getVal('ed_instructions');
        item.extracted.rxNumber = getVal('ed_rxNumber');
        item.extracted.refillsRemaining = getVal('ed_refillsRemaining');
        item.extracted.prescriber = getVal('ed_prescriber');
        item.extracted.pharmacy = getVal('ed_pharmacy');
        item.extracted.expiryDate = getVal('ed_expiryDate');
      } else if (item.category === 'event') {
        item.extracted.eventName = getVal('ed_eventName');
        item.extracted.eventDate = getVal('ed_eventDate');
        item.extracted.dateDisplay = getVal('ed_dateDisplay');
        item.extracted.eventTime = getVal('ed_eventTime');
        item.extracted.price = getVal('ed_price');
        item.extracted.location = getVal('ed_location');
        item.extracted.website = getVal('ed_website');
        item.extracted.rsvpStatus = getVal('ed_rsvpStatus');
      } else if (item.category === 'document') {
        item.extracted.docSubType = getVal('ed_docSubType');
        item.extracted.expiryDate = getVal('ed_expiryDate');
        item.extracted.documentNumber = getVal('ed_documentNumber');
        item.extracted.issuer = getVal('ed_issuer');
        item.extracted.summary = getVal('ed_summary');
      } else if (item.category === 'receipt') {
        item.extracted.merchant = getVal('ed_merchant');
        item.extracted.totalAmount = parseFloat(getVal('ed_totalAmount')) || 0;
        item.extracted.receiptDate = getVal('ed_receiptDate');
        item.extracted.receiptCategory = getVal('ed_receiptCategory');
      } else {
        item.extracted.summary = getVal('ed_summary');
      }

      await DB.saveItem(item);
      closeModal('detailModal');
      updateNavCounts();
      renderCurrentView();
      showToast('Changes saved.');
    };
  }

  function bindCardClicks() {
    mainContent.querySelectorAll('[data-open-id]').forEach((el) => {
      el.onclick = () => openDetailModal(el.dataset.openId);
    });
  }

  // ==================== DEMO SAMPLES ====================

  async function runDemoSample(kind) {
    if (kind === 'pill') {
      await processDataUrlCapture(Samples.generatePillBottleImage('amoxicillin'), {
        sourceType: 'camera',
        captureDevice: 'Camera',
        fileName: 'pill_bottle_amoxicillin.png',
        label: 'Reading pill bottle...'
      });
    } else if (kind === 'flyer') {
      await processDataUrlCapture(Samples.generateFairFlyerImage('autumn'), {
        sourceType: 'smart_glasses',
        captureDevice: 'Smart Glasses',
        fileName: 'town_fair_flyer.png',
        label: 'Reading fair flyer...'
      });
    } else if (kind === 'insurance') {
      await processDataUrlCapture(Samples.generateInsuranceCardImage(), {
        sourceType: 'photo',
        captureDevice: 'Camera',
        fileName: 'auto_insurance_card.png',
        label: 'Reading insurance card...'
      });
    } else if (kind === 'receipt') {
      await processDataUrlCapture(Samples.generateReceiptImage(), {
        sourceType: 'photo',
        captureDevice: 'Camera',
        fileName: 'bistro_receipt.png',
        label: 'Reading receipt...'
      });
    }
  }

  // ==================== CAMERA ====================

  async function startCamera() {
    stopCamera();
    const video = document.getElementById('cameraVideo');
    const placeholder = document.getElementById('cameraPlaceholder');
    const controls = document.getElementById('cameraControls');
    const review = document.getElementById('cameraReviewControls');
    const preview = document.getElementById('cameraPreviewImg');
    const statusMsg = document.getElementById('cameraStatusMsg');

    preview.classList.add('hidden');
    review.classList.add('hidden');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      statusMsg.textContent = 'Live camera requires localhost/HTTPS. Use "Use Device Camera" below.';
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: state.cameraFacingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      state.cameraStream = stream;
      video.srcObject = stream;
      video.classList.remove('hidden');
      placeholder.classList.add('hidden');
      controls.classList.remove('hidden');
    } catch (err) {
      statusMsg.textContent = `Camera unavailable (${err.name}). Use "Use Device Camera" below.`;
    }
  }

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    const video = document.getElementById('cameraVideo');
    if (video) { video.srcObject = null; video.classList.add('hidden'); }
    document.getElementById('cameraControls').classList.add('hidden');
    document.getElementById('cameraReviewControls').classList.add('hidden');
    document.getElementById('cameraPreviewImg').classList.add('hidden');
    document.getElementById('cameraPlaceholder').classList.remove('hidden');
  }

  function snapCameraFrame() {
    const video = document.getElementById('cameraVideo');
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    state.capturedCameraDataUrl = canvas.toDataURL('image/jpeg', 0.9);

    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
    video.classList.add('hidden');
    document.getElementById('cameraControls').classList.add('hidden');
    const preview = document.getElementById('cameraPreviewImg');
    preview.src = state.capturedCameraDataUrl;
    preview.classList.remove('hidden');
    document.getElementById('cameraReviewControls').classList.remove('hidden');
  }

  // ==================== MODALS & BACKUP ====================

  function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
  function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
    if (id === 'captureModal') stopCamera();
  }

  function switchCaptureMode(mode) {
    if (mode !== 'camera') stopCamera();
    document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.mode === mode));
    document.querySelectorAll('.capture-pane').forEach((p) => p.classList.toggle('hidden', p.id !== 'pane-' + mode));
  }

  function openCaptureModal(initialMode = 'upload') {
    openModal('captureModal');
    switchCaptureMode(initialMode);
  }

  function openSettingsModal() {
    document.getElementById('settingPalette').value = state.settings.palette || 'mist';
    document.getElementById('settingAiMode').value = state.settings.aiMode || 'local';
    document.getElementById('settingGeminiKey').value = state.settings.geminiApiKey || '';
    document.getElementById('settingGeminiKey').type = 'password';
    const visBtn = document.getElementById('toggleGeminiKeyVisBtn');
    if (visBtn) visBtn.textContent = 'Show';
    const resBox = document.getElementById('geminiTestResult');
    if (resBox) {
      resBox.className = 'test-key-banner hidden';
      resBox.textContent = '';
    }
    document.getElementById('settingMaskSensitive').checked = !!state.settings.maskSensitiveNumbers;
    openModal('settingsModal');
  }

  async function handleExportBackup() {
    const data = await DB.exportBackup();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `hypereyz-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported vault backup.');
  }

  // ==================== GLOBAL EVENTS & BOOT ====================

  function bindStaticEvents() {
    document.getElementById('brandHomeBtn').onclick = () => setView('vault');
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.onclick = () => setView(btn.dataset.view);
    });

    document.getElementById('topbarAddBtn').onclick = () => openCaptureModal('upload');
    document.getElementById('topbarCameraBtn').onclick = () => openCaptureModal('camera');
    document.getElementById('openSettingsBtn').onclick = openSettingsModal;
    document.getElementById('exportVaultBtn').onclick = handleExportBackup;
    document.getElementById('settingsExportBtn').onclick = handleExportBackup;

    document.getElementById('themeToggleBtn').onclick = async () => {
      state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
      await DB.setKV('settings', state.settings);
      applyThemeAndEngineStatus();
    };

    document.querySelectorAll('.palette-swatch').forEach((btn) => {
      btn.onclick = async () => {
        state.settings.palette = btn.dataset.palette;
        await DB.setKV('settings', state.settings);
        applyThemeAndEngineStatus();
      };
    });

    globalSearchInput.oninput = (e) => {
      state.searchQuery = e.target.value;
      clearSearchBtn.classList.toggle('hidden', !state.searchQuery);
      if (state.view !== 'assistant') renderCurrentView();
    };
    clearSearchBtn.onclick = () => {
      state.searchQuery = '';
      globalSearchInput.value = '';
      clearSearchBtn.classList.add('hidden');
      renderCurrentView();
    };

    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        globalSearchInput.focus();
      } else if (e.key === 'Escape') {
        ['captureModal', 'detailModal', 'settingsModal'].forEach(closeModal);
      }
    });

    document.addEventListener('paste', (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const imageFiles = [];
      for (const item of items) {
        if (item.type && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imageFiles.push(f);
        }
      }
      if (imageFiles.length) {
        e.preventDefault();
        processImageFiles(imageFiles, { sourceType: 'screenshot', captureDevice: 'Screenshot', hintType: 'screenshot' });
      }
    });

    let dragCounter = 0;
    const overlay = document.getElementById('globalDropOverlay');
    window.addEventListener('dragenter', (e) => {
      if (e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files')) {
        dragCounter++;
        overlay.classList.remove('hidden');
      }
    });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('dragleave', () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) overlay.classList.add('hidden');
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      overlay.classList.add('hidden');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        processImageFiles(e.dataTransfer.files, {
          sourceType: e.dataTransfer.files.length > 1 ? 'smart_glasses' : 'photo',
          captureDevice: e.dataTransfer.files.length > 1 ? 'Batch Drop' : 'Upload'
        });
      }
    });

    document.querySelectorAll('[data-close-modal]').forEach((b) => {
      b.onclick = () => closeModal(b.dataset.closeModal);
    });
    document.querySelectorAll('.modal-backdrop').forEach((bd) => {
      bd.onclick = (e) => { if (e.target === bd) closeModal(bd.id); };
    });

    document.querySelectorAll('.mode-tab').forEach((t) => {
      t.onclick = () => switchCaptureMode(t.dataset.mode);
    });
    document.querySelectorAll('#modalHintPills .pill').forEach((p) => {
      p.onclick = () => {
        state.modalCaptureHint = p.dataset.hint;
        document.querySelectorAll('#modalHintPills .pill').forEach((x) => x.classList.toggle('active', x === p));
      };
    });

    const mdz = document.getElementById('modalDropzone');
    const mfi = document.getElementById('modalFileInput');
    mdz.onclick = () => mfi.click();
    mfi.onchange = (e) => {
      if (e.target.files.length) { processImageFiles(e.target.files, { hintType: state.modalCaptureHint }); mfi.value = ''; }
    };
    mdz.ondragover = (e) => { e.preventDefault(); mdz.classList.add('dragover'); };
    mdz.ondragleave = () => mdz.classList.remove('dragover');
    mdz.ondrop = (e) => {
      e.preventDefault(); e.stopPropagation(); mdz.classList.remove('dragover');
      if (e.dataTransfer.files.length) processImageFiles(e.dataTransfer.files, { hintType: state.modalCaptureHint });
    };

    document.getElementById('demoPillBtn').onclick = () => runDemoSample('pill');
    document.getElementById('demoFlyerBtn').onclick = () => runDemoSample('flyer');
    document.getElementById('demoInsuranceBtn').onclick = () => runDemoSample('insurance');
    document.getElementById('demoReceiptBtn').onclick = () => runDemoSample('receipt');

    document.getElementById('startCameraBtn').onclick = startCamera;
    document.getElementById('stopCameraBtn').onclick = stopCamera;
    document.getElementById('snapPhotoBtn').onclick = snapCameraFrame;
    document.getElementById('retakePhotoBtn').onclick = startCamera;
    document.getElementById('flipCameraBtn').onclick = () => {
      state.cameraFacingMode = state.cameraFacingMode === 'environment' ? 'user' : 'environment';
      startCamera();
    };
    document.getElementById('confirmSnapBtn').onclick = () => {
      if (state.capturedCameraDataUrl) processDataUrlCapture(state.capturedCameraDataUrl, { sourceType: 'camera', captureDevice: 'Camera' });
    };
    document.getElementById('mobileCameraInput').onchange = (e) => {
      if (e.target.files.length) { processImageFiles(e.target.files, { sourceType: 'camera', captureDevice: 'Camera' }); e.target.value = ''; }
    };

    const gdz = document.getElementById('glassesDropzone');
    const gfi = document.getElementById('glassesFileInput');
    gdz.onclick = () => gfi.click();
    gfi.onchange = (e) => {
      if (e.target.files.length) {
        processImageFiles(e.target.files, { sourceType: 'smart_glasses', captureDevice: 'Smart Glasses', extraTags: ['smart glasses'] });
        gfi.value = '';
      }
    };
    gdz.ondragover = (e) => { e.preventDefault(); gdz.classList.add('dragover'); };
    gdz.ondragleave = () => gdz.classList.remove('dragover');
    gdz.ondrop = (e) => {
      e.preventDefault(); e.stopPropagation(); gdz.classList.remove('dragover');
      if (e.dataTransfer.files.length) {
        processImageFiles(e.dataTransfer.files, { sourceType: 'smart_glasses', captureDevice: 'Smart Glasses', extraTags: ['smart glasses'] });
      }
    };

    document.getElementById('simulateGlassesBatchBtn').onclick = async () => {
      closeModal('captureModal');
      await processDataUrlCapture(Samples.generatePillBottleImage('amoxicillin'), {
        sourceType: 'smart_glasses', captureDevice: 'Smart Glasses', extraTags: ['smart glasses'], label: '[1/2] Reading pill bottle...'
      });
      await processDataUrlCapture(Samples.generateFairFlyerImage('autumn'), {
        sourceType: 'smart_glasses', captureDevice: 'Smart Glasses', extraTags: ['smart glasses'], label: '[2/2] Reading fair flyer...'
      });
    };

    document.getElementById('voiceDictateBtn').onclick = () => {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (!SR) { showToast('Voice dictation is not supported in this browser.'); return; }
      const rec = new SR();
      rec.lang = 'en-US';
      rec.onresult = (ev) => {
        const ta = document.getElementById('memoContent');
        ta.value = (ta.value ? ta.value + ' ' : '') + ev.results[0][0].transcript;
      };
      rec.start();
      showToast('Listening...');
    };

    document.getElementById('memoForm').onsubmit = async (e) => {
      e.preventDefault();
      const titleInput = document.getElementById('memoTitle').value.trim();
      const content = document.getElementById('memoContent').value.trim();
      const source = document.getElementById('memoSource').value;
      const tagsRaw = document.getElementById('memoTags').value;
      if (!content) return;

      const parsed = OCR.classifyAndExtractFromText(content, { hintType: source === 'event' ? 'event' : 'auto', sourceType: source })[0];
      const userTags = tagsRaw.split(',').map((t) => t.trim()).filter(Boolean);

      const newItem = {
        id: uid(),
        title: titleInput || parsed.title,
        category: parsed.category,
        sourceType: source,
        captureDevice: source === 'smart_glasses' ? 'Smart Glasses' : 'Memo',
        createdAt: new Date().toISOString(),
        imageDataUrl: '',
        ocrText: content,
        notes: '',
        tags: Array.from(new Set([...parsed.tags, ...userTags])),
        aiExtracted: true,
        routingReason: parsed.routingReason,
        archived: false,
        extracted: parsed.extracted
      };
      await DB.saveItem(newItem);
      state.items.unshift(newItem);
      e.target.reset();
      closeModal('captureModal');
      updateNavCounts();
      renderCurrentView();
      const meta = CATEGORY_META[newItem.category] || CATEGORY_META.memo;
      showToast(`Saved "${newItem.title}" in ${meta.label}`, `View ${meta.label}`, () => setView(meta.view));
    };

    // Auto-select Gemini Vision when user enters an API key + Test Connection button
    document.getElementById('settingGeminiKey').addEventListener('input', (e) => {
      if (e.target.value.trim().length > 10) {
        document.getElementById('settingAiMode').value = 'gemini';
      }
    });

    const visBtn = document.getElementById('toggleGeminiKeyVisBtn');
    if (visBtn) {
      visBtn.onclick = () => {
        const inp = document.getElementById('settingGeminiKey');
        const nextType = inp.type === 'password' ? 'text' : 'password';
        inp.type = nextType;
        visBtn.textContent = nextType === 'text' ? 'Hide' : 'Show';
      };
    }

    const testKeyBtn = document.getElementById('testGeminiKeyBtn');
    if (testKeyBtn) {
      testKeyBtn.onclick = async () => {
        const key = document.getElementById('settingGeminiKey').value.trim();
        const resBox = document.getElementById('geminiTestResult');
        resBox.className = 'test-key-banner pending';
        resBox.textContent = 'Testing connection to Gemini Vision...';
        testKeyBtn.disabled = true;
        testKeyBtn.textContent = 'Testing...';
        try {
          const res = await OCR.testGeminiConnection(key, (stepMsg) => {
            resBox.textContent = stepMsg;
          });
          document.getElementById('settingAiMode').value = 'gemini';
          // Auto-save working key immediately!
          state.settings.aiMode = 'gemini';
          state.settings.geminiApiKey = key;
          state.settings.geminiModel = res.model;
          await DB.setKV('settings', state.settings);
          applyThemeAndEngineStatus();
          resBox.className = 'test-key-banner ok';
          resBox.textContent = `Connected & saved! Using ${res.model} for passports, pill bottles & flyers.`;
          showToast(`Gemini Vision connected (${res.model})!`);
        } catch (err) {
          resBox.className = 'test-key-banner err';
          resBox.textContent = `Connection failed: ${err.message}`;
        } finally {
          testKeyBtn.disabled = false;
          testKeyBtn.textContent = 'Test Key';
        }
      };
    }

    document.getElementById('settingsForm').onsubmit = async (e) => {
      e.preventDefault();
      state.settings.palette = document.getElementById('settingPalette').value;
      const key = document.getElementById('settingGeminiKey').value.trim();
      let mode = document.getElementById('settingAiMode').value;
      if (key && mode === 'local') mode = 'gemini';
      if (!key) mode = 'local';
      state.settings.aiMode = mode;
      state.settings.geminiApiKey = key;
      state.settings.maskSensitiveNumbers = document.getElementById('settingMaskSensitive').checked;
      await DB.setKV('settings', state.settings);
      applyThemeAndEngineStatus();
      closeModal('settingsModal');
      renderCurrentView();
      showToast(mode === 'gemini' ? 'Gemini Vision AI enabled.' : 'Settings saved.');
    };

    document.getElementById('importBackupInput').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const json = JSON.parse(await file.text());
        state.items = await DB.importBackup(json);
        if (json.medicalProfile) state.medicalProfile = json.medicalProfile;
        closeModal('settingsModal');
        updateNavCounts();
        renderCurrentView();
        showToast(`Imported ${state.items.length} items.`);
      } catch (err) {
        showToast('Could not import backup: ' + err.message);
      }
      e.target.value = '';
    };

    document.getElementById('resetDemoBtn').onclick = async () => {
      if (!confirm('Reset the vault back to the sample items?')) return;
      const res = await DB.resetDemoData();
      state.items = res.items;
      state.medicalProfile = res.profile;
      state.chatMessages = [];
      closeModal('settingsModal');
      updateNavCounts();
      renderCurrentView();
      showToast('Demo vault restored.');
    };
  }

  async function boot() {
    bindStaticEvents();
    const loaded = await DB.initAndSeedIfEmpty();
    state.items = loaded.items || [];
    state.medicalProfile = loaded.profile || DB.defaultMedicalProfile();
    state.settings = Object.assign(DB.defaultSettings(), loaded.settings || {});
    state.chatMessages = loaded.chats || [];
    applyThemeAndEngineStatus();
    updateNavCounts();
    renderCurrentView();
  }

  boot();
})();
