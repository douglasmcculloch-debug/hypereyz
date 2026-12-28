(function (global) {
  'use strict';

  const TESSERACT_CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
  let tesseractLoadPromise = null;

  function loadTesseract() {
    if (global.Tesseract) return Promise.resolve(global.Tesseract);
    if (tesseractLoadPromise) return tesseractLoadPromise;

    tesseractLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = TESSERACT_CDN;
      script.async = true;
      script.onload = () => {
        if (global.Tesseract) resolve(global.Tesseract);
        else reject(new Error('Tesseract loaded without global object'));
      };
      script.onerror = () => reject(new Error('Offline or CDN unavailable for Tesseract.js'));
      document.head.appendChild(script);
    });
    return tesseractLoadPromise;
  }

  function loadImageEl(srcUrl) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = srcUrl;
    });
  }

  function compressImageFile(fileOrDataUrl, maxDim = 1600, quality = 0.88) {
    return new Promise((resolve, reject) => {
      const processUrl = (srcUrl) => {
        loadImageEl(srcUrl)
          .then((img) => {
            let { width, height } = img;
            if (width > maxDim || height > maxDim) {
              const ratio = Math.min(maxDim / width, maxDim / height);
              width = Math.round(width * ratio);
              height = Math.round(height * ratio);
            }
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);
            const mime = srcUrl.startsWith('data:image/png') ? 'image/png' : 'image/jpeg';
            resolve(canvas.toDataURL(mime, quality));
          })
          .catch(() => resolve(srcUrl));
      };

      if (typeof fileOrDataUrl === 'string') {
        processUrl(fileOrDataUrl);
      } else {
        const reader = new FileReader();
        reader.onload = () => processUrl(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(fileOrDataUrl);
      }
    });
  }

  // Rotate an image DataURL by 90, 180, or 270 degrees clockwise
  async function rotateImageDataUrl(srcUrl, degrees = 90) {
    const img = await loadImageEl(srcUrl);
    const normDeg = ((degrees % 360) + 360) % 360;
    const swap = normDeg === 90 || normDeg === 270;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? img.height : img.width;
    canvas.height = swap ? img.width : img.height;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normDeg * Math.PI) / 180);
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    return canvas.toDataURL('image/jpeg', 0.9);
  }

  // Enhance image for OCR (grayscale + contrast boost so passport waves/glare fade out)
  async function preprocessForOcr(srcUrl, degrees = 0) {
    const img = await loadImageEl(srcUrl);
    const normDeg = ((degrees % 360) + 360) % 360;
    const swap = normDeg === 90 || normDeg === 270;

    // Upscale smaller images slightly, cap huge ones at 1800px
    const maxDim = 1800;
    let w = img.width;
    let h = img.height;
    if (w > maxDim || h > maxDim) {
      const r = Math.min(maxDim / w, maxDim / h);
      w = Math.round(w * r);
      h = Math.round(h * r);
    }

    const canvas = document.createElement('canvas');
    canvas.width = swap ? h : w;
    canvas.height = swap ? w : h;
    const ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((normDeg * Math.PI) / 180);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);

    // Grayscale + gentle contrast stretch
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = imgData.data;
    const contrast = 1.38;
    const intercept = 128 * (1 - contrast);
    for (let i = 0; i < d.length; i += 4) {
      const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const v = Math.max(0, Math.min(255, gray * contrast + intercept));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);
    return canvas.toDataURL('image/png');
  }

  // Crop normalized [ymin, xmin, ymax, xmax] (0..1000) box from an image (for multi-bottle splits!)
  async function cropNormalizedBox(srcUrl, box) {
    if (!Array.isArray(box) || box.length !== 4) return srcUrl;
    try {
      const img = await loadImageEl(srcUrl);
      const [ymin, xmin, ymax, xmax] = box.map((n) => Math.max(0, Math.min(1000, Number(n) || 0)));
      const x = Math.max(0, Math.round((xmin / 1000) * img.width) - 12);
      const y = Math.max(0, Math.round((ymin / 1000) * img.height) - 12);
      const x2 = Math.min(img.width, Math.round((xmax / 1000) * img.width) + 12);
      const y2 = Math.min(img.height, Math.round((ymax / 1000) * img.height) + 12);
      const cw = x2 - x;
      const ch = y2 - y;
      if (cw < 40 || ch < 40) return srcUrl;

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      canvas.getContext('2d').drawImage(img, x, y, cw, ch, 0, 0, cw, ch);
      return canvas.toDataURL('image/jpeg', 0.9);
    } catch (e) {
      return srcUrl;
    }
  }

  // ==================== DATE & PASSPORT MRZ PARSING ====================

  const MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function parseDateString(str) {
    if (!str) return '';
    const norm = str.replace(/\b0CT/gi, 'OCT').replace(/\bN0V/gi, 'NOV').replace(/\b0EC/gi, 'DEC');

    // 1. ISO YYYY-MM-DD
    let m = norm.match(/\b(20\d{2}|19\d{2})[-\/](0?[1-9]|1[0-2])[-\/](0?[1-9]|[12]\d|3[01])\b/);
    if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;

    // 2. Passport / ICAO format: DD Mon YYYY (e.g. "01 May 2034", "07 Dec 1968", "15 AUG 2031")
    m = norm.match(
      /\b(0?[1-9]|[12]\d|3[01])\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(20\d{2}|19\d{2})\b/i
    );
    if (m) {
      const day = parseInt(m[1], 10);
      const month = MONTHS[m[2].toLowerCase()];
      const year = parseInt(m[3], 10);
      if (month && day >= 1 && day <= 31) return `${year}-${pad2(month)}-${pad2(day)}`;
    }

    // 3. MM/DD/YYYY or MM-DD-YYYY
    m = norm.match(/\b(0?[1-9]|1[0-2])[\/\-](0?[1-9]|[12]\d|3[01])[\/\-](20\d{2}|19\d{2}|\d{2})\b/);
    if (m) {
      const yr = m[3].length === 2 ? (parseInt(m[3], 10) > 50 ? '19' + m[3] : '20' + m[3]) : m[3];
      return `${yr}-${pad2(m[1])}-${pad2(m[2])}`;
    }

    // 4. Month DD, YYYY or Month DD, DD, DD, YYYY
    m = norm.match(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})\b(?:\s*[-–&,]\s*\d{1,2}\b)*,?\s*(20\d{2}|19\d{2})?/i
    );
    if (m) {
      const month = MONTHS[m[1].toLowerCase()];
      const day = parseInt(m[2], 10);
      const year = m[3] ? parseInt(m[3], 10) : new Date().getFullYear();
      if (month && day >= 1 && day <= 31) return `${year}-${pad2(month)}-${pad2(day)}`;
    }
    return '';
  }

  function findAllDates(text) {
    const found = [];
    const patterns = [
      /\b(?:20\d{2}|19\d{2})[-\/](?:0?[1-9]|1[0-2])[-\/](?:0?[1-9]|[12]\d|3[01])\b/g,
      /\b(?:0?[1-9]|[12]\d|3[01])\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(?:20\d{2}|19\d{2})\b/gi,
      /\b(?:0?[1-9]|1[0-2])[\/\-](?:0?[1-9]|[12]\d|3[01])[\/\-](?:20\d{2}|19\d{2}|\d{2})\b/g,
      /\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+\d{1,2}\b,?\s+(?:20\d{2}|19\d{2})\b/gi
    ];
    for (const re of patterns) {
      const matches = text.match(re) || [];
      for (const raw of matches) {
        const iso = parseDateString(raw);
        if (iso && !found.includes(iso)) found.push(iso);
      }
    }
    return found.sort();
  }

  // ICAO 9303 Passport MRZ Parser (2-line TD3 standard)
  function parsePassportMRZ(text) {
    const lines = (text || '')
      .split(/\r?\n/)
      .map((l) => l.replace(/\s+/g, '').toUpperCase())
      .filter((l) => l.length >= 20);

    let line1 = '';
    let line2 = '';

    for (const l of lines) {
      if (/^P[<A-Z][A-Z]{3}[A-Z<]+/.test(l) && l.includes('<<')) {
        line1 = l;
      } else if (/[A-Z0-9<]{9}\d?[A-Z]{3}\d{6}\d?[MFX<]\d{6}/.test(l)) {
        line2 = l;
      }
    }

    const out = {};
    if (line1) {
      const m1 = line1.match(/^P.[A-Z]{3}([A-Z<]+)/);
      if (m1) {
        const country = line1.slice(2, 5);
        if (country === 'USA') out.issuer = 'United States of America';
        else out.issuer = country;

        const nameParts = m1[1].split('<<');
        const surname = (nameParts[0] || '').replace(/</g, ' ').trim();
        const given = (nameParts[1] || '').replace(/</g, ' ').trim();
        if (surname || given) {
          out.holderName = toTitleCase(`${given} ${surname}`.trim());
        }
      }
    }

    if (line2) {
      const m2 = line2.match(/^([A-Z0-9<]{9})\d?([A-Z]{3})(\d{6})\d?([MFX<])(\d{6})/);
      if (m2) {
        out.documentNumber = m2[1].replace(/</g, '').trim();
        if (!out.issuer && m2[2] === 'USA') out.issuer = 'United States of America';

        const dobRaw = m2[3]; // YYMMDD
        const expRaw = m2[5]; // YYMMDD
        const nowYr2 = new Date().getFullYear() % 100;

        const dobYy = parseInt(dobRaw.slice(0, 2), 10);
        const dobCentury = dobYy <= nowYr2 ? '20' : '19';
        const dobIso = `${dobCentury}${dobRaw.slice(0, 2)}-${dobRaw.slice(2, 4)}-${dobRaw.slice(4, 6)}`;
        if (parseInt(dobRaw.slice(2, 4), 10) <= 12 && parseInt(dobRaw.slice(4, 6), 10) <= 31) {
          out.dob = dobIso;
        }

        const expIso = `20${expRaw.slice(0, 2)}-${expRaw.slice(2, 4)}-${expRaw.slice(4, 6)}`;
        if (parseInt(expRaw.slice(2, 4), 10) <= 12 && parseInt(expRaw.slice(4, 6), 10) <= 31) {
          out.expiryDate = expIso;
        }
      }
    }

    return out;
  }

  function toTitleCase(str) {
    if (!str) return '';
    return str
      .toLowerCase()
      .replace(/(?:^|\s|[-/—(])([a-z])/g, (m, c) => m.slice(0, -1) + c.toUpperCase())
      .replace(/\b(Usa|Md|Do|Id|Rx|Ppo|Hmo|Bbq|Dmv|Cvs)\b/g, (m) => m.toUpperCase());
  }

  function extractUrlsAndContacts(text) {
    const links = [];
    const urlMatches = text.match(/(?:https?:\/\/|www\.)[^\s,)]+/gi) || [];
    urlMatches.forEach((u) => {
      const href = u.startsWith('http') ? u : 'https://' + u;
      if (!links.find((l) => l.value === href)) {
        links.push({ type: 'url', label: u.replace(/^https?:\/\//i, ''), value: href });
      }
    });
    const phoneMatches = text.match(/(?:\+?1[-.\s]?)?(?:\(\d{3}\)|\d{3})[-.\s]\d{3}[-.\s]\d{4}/g) || [];
    phoneMatches.forEach((p) => {
      if (!links.find((l) => l.value === p)) {
        links.push({ type: 'phone', label: p, value: 'tel:' + p.replace(/[^\d+]/g, '') });
      }
    });
    const emailMatches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    emailMatches.forEach((e) => {
      if (!links.find((l) => l.value === 'mailto:' + e)) {
        links.push({ type: 'email', label: e, value: 'mailto:' + e });
      }
    });
    return links.slice(0, 6);
  }

  // ==================== CLASSIFIER & STRUCTURED PARSERS ====================

  function classifyAndExtractFromText(rawText, options = {}) {
    const text = (rawText || '').trim();
    const lower = text.toLowerCase();
    const hint = (options.hintType || '').toLowerCase();
    const fileName = (options.fileName || '').toLowerCase();
    const combined = lower + ' ' + fileName;

    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 1);

    let scores = {
      medical: 0,
      event: 0,
      document: 0,
      receipt: 0,
      project: 0,
      travel: 0,
      shopping: 0,
      coupon: 0,
      memo: 0.5
    };

    const medSignals = [
      [/\brx\s*#?|\brx\s*no/i, 5],
      [/\b(tablet|tablets|capsule|capsules|caplet|softgel|inhaler|ointment|mg|mcg|ml)\b/i, 3.5],
      [/\b(take\s+\d|by mouth|once daily|twice daily|every\s+\d+\s+hours|refills?)\b/i, 4],
      [/\b(pharmacy|cvs|walgreens|rite aid|walmart pharmacy|apothecary|pharmacist)\b/i, 4],
      [/\b(prescriber|dr\.|m\.?d\.?|ndc|dosage|prescription|medication|patient)\b/i, 2.5],
      [/\b(amoxicillin|lisinopril|atorvastatin|metformin|ibuprofen|omeprazole|levothyroxine|losartan|albuterol|sertraline|gabapentin|prednisone|azithromycin|metoprolol|amlodipine|vitamin|melatonin|acetaminophen|tylenol|advil|motrin|benadryl|zyrtec|claritin|allegra|fluticasone|synthroid|lipitor)\b/i, 5],
      [/pill|bottle|meds|rx/i, 1.5]
    ];
    medSignals.forEach(([re, w]) => { if (re.test(combined)) scores.medical += w; });

    const eventSignals = [
      [/\b(fair|festival|stampede|rodeo|concert|parade|expo|carnival|market|block party|fundraiser|gala|open house|workshop|live music|bluegrass|fireworks)\b/i, 4.5],
      [/\b(admission|tickets|free entry|free admission|all ages|kids free|doors open|presented by|live band|food trucks)\b/i, 3.5],
      [/\b(fairgrounds|town green|amphitheater|pavilion|community center|park|auditorium|arena|main street)\b/i, 3],
      [/\b(\d{1,2}:\d{2}\s*(?:am|pm)\s*[-–to]+\s*\d{1,2}:\d{2}\s*(?:am|pm))\b/i, 3],
      [/\b(friday|saturday|sunday|monday|tuesday|wednesday|thursday)\b/i, 1.5],
      [/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}/i, 2],
      [/flyer|poster|event/i, 2]
    ];
    eventSignals.forEach(([re, w]) => { if (re.test(combined)) scores.event += w; });
    if (hint === 'calendar' || hint === 'event') scores.event += 5;

    const docSignals = [
      [/\b(passport|passport no|nationality|p<usa|given names|surname|department of state|united states of america)\b/i, 6],
      [/\b(driver'?s?\s*license|operator'?s?\s*license|identification card|state id|dl#|class [a-d])\b/i, 5.5],
      [/\b(professional license|license\s*(?:no\.?|#|number)|lic\s*#|state board|department of consumer|department of health|board of|licensure|credential|certified|contractor|real estate|nursing|pharmacist license|cpa|bar number)\b/i, 5],
      [/\b(insurance|policy no|policy #|member id|group #|naic|insured|health plan|auto insurance|home insurance|life insurance)\b/i, 5],
      [/\b(vehicle registration|vin\b|license plate|dmv|registration confirmation|confirmation number)\b/i, 4.5],
      [/\b(warranty|extended coverage|protection plan|serial number|proof of purchase)\b/i, 4.5],
      [/\b(tax return|w-2|1099|deed|title|notary|contract|agreement|certificate)\b/i, 4.5],
      [/\b(date of expiration|expiration date|date of issue|valid through|valid thru|expires?|exp\.?\s*date)\b/i, 2.5]
    ];
    docSignals.forEach(([re, w]) => { if (re.test(combined)) scores.document += w; });

    const receiptSignals = [
      [/\b(subtotal|sales tax|tax|total\s*due|grand total|amount paid|gratuity|tip)\b/i, 4],
      [/\b(visa|mastercard|amex|discover|debit|change due|cashier|order #|receipt|invoice)\b/i, 3],
      [/\$\s*\d+\.\d{2}/, 2.5],
      [/\b(bistro|restaurant|cafe|coffee|pizza|burger|dinner|lunch|breakfast|bakery|kitchen|grocery|market|dining)\b/i, 2.5]
    ];
    receiptSignals.forEach(([re, w]) => { if (re.test(combined)) scores.receipt += w; });

    const travelSignals = [
      [/\b(boarding pass|flight|airline|departure|arrival|gate\b|seat\s*\d|itinerary|hotel|check-?in|check-?out|reservation|booking ref|airbnb|marriott|hilton|delta|united|american airlines|jetblue|southwest|rental car)\b/i, 5],
      [/\b(airport|terminal|confirmation code|pnr|baggage)\b/i, 3.5]
    ];
    travelSignals.forEach(([re, w]) => { if (re.test(combined)) scores.travel += w; });

    const couponSignals = [
      [/\b(coupon|promo code|discount code|voucher|gift card|redeem|%\s*off|\$\d+\s*off|save\s*\$|buy one get one|bogo|valid until|offer expires)\b/i, 5.5]
    ];
    couponSignals.forEach(([re, w]) => { if (re.test(combined)) scores.coupon += w; });

    const shoppingSignals = [
      [/\b(add to cart|wishlist|sku|upc|model #|in stock|shipping|price tag|size\s*(?:s|m|l|xl|\d+)|amazon|target|walmart|costco|best buy|home depot|lowes)\b/i, 4]
    ];
    shoppingSignals.forEach(([re, w]) => { if (re.test(combined)) scores.shopping += w; });

    const projectSignals = [
      [/\b(paint|swatch|benjamin moore|sherwin|lumber|dimensions|measurement|blueprint|renovation|remodel|project|diy|wiring|schematic|specs|material list)\b/i, 4.5]
    ];
    projectSignals.forEach(([re, w]) => { if (re.test(combined)) scores.project += w; });

    if (hint === 'memo') scores.memo += 6;

    let category = 'memo';
    let bestScore = scores.memo;
    for (const key of ['medical', 'event', 'document', 'coupon', 'travel', 'receipt', 'shopping', 'project']) {
      if (scores[key] > bestScore) {
        bestScore = scores[key];
        category = key;
      }
    }

    if (category === 'medical') return buildMedicalResults(text, lines);
    if (category === 'event') return [buildEventResult(text, lines)];
    if (category === 'document') return [buildDocumentResult(text, lines, lower)];
    if (category === 'coupon') return [buildCouponResult(text, lines)];
    if (category === 'travel') return [buildTravelResult(text, lines)];
    if (category === 'shopping') return [buildShoppingResult(text, lines)];
    if (category === 'project') return [buildProjectResult(text, lines)];
    if (category === 'receipt') return [buildReceiptResult(text, lines)];
    return [buildMemoResult(text, lines, options)];
  }

  // Supports splitting multiple Rx / drug labels found in one photo!
  function buildMedicalResults(text, lines) {
    // Check if there are multiple distinct RX# blocks in the text
    const rxBlocks = text.split(/(?=\bRX\s*(?:#|NO\.?|NUMBER)\s*[:\-]?\s*[A-Z0-9-]{4,})/i).filter((b) => b.trim().length > 12);
    if (rxBlocks.length > 1) {
      return rxBlocks.map((block) => buildSingleMedicalResult(block, block.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)));
    }
    return [buildSingleMedicalResult(text, lines)];
  }

  function buildSingleMedicalResult(text, lines) {
    const rxMatch = text.match(/\bRX\s*(?:#|NO\.?|NUMBER)?\s*[:\-]?\s*([A-Z0-9-]{4,14})/i);
    const dosageMatch = text.match(/([A-Za-z][A-Za-z0-9\- ]{2,28})\s+(\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu)(?:\s*(?:tablets?|capsules?|caplets?|softgels?|solution|cream|spray))?)/i);
    const instrMatch = text.match(/(take\s+[^\n.]+(?:\n[^\n.]{3,35})?)/i);
    const drMatch = text.match(/\b(DR\.?\s+[A-Z][A-Za-z.\s]{2,26}(?:,?\s*(?:MD|DO|NP|PA))?)/i);
    const pharmMatch = lines.find((l) => /pharmacy|cvs|walgreens|rite aid|apothecary/i.test(l));
    const qtyMatch = text.match(/\bQTY\s*[:#]?\s*(\d+)/i);
    const refillMatch = text.match(/\bREFILLS?\s*[:#]?\s*(\d+|NO|ZERO)/i);
    const expLine = lines.find((l) => /\b(exp|discard|expires)\b/i.test(l)) || '';
    const fillLine = lines.find((l) => /\b(filled|date filled)\b/i.test(l)) || '';
    const warningLines = lines.filter(
      (l) => /\b(warning|caution|avoid|may cause|dizziness|drowsiness|alcohol|finish all)\b/i.test(l) && !/^(for\s+\d|take\s+\d)/i.test(l)
    );

    let medName = 'Prescription Medication';
    let dosage = '';
    if (dosageMatch) {
      medName = dosageMatch[1].replace(/^(patient|name|rx|drug)\s*[:\-]?\s*/i, '').trim();
      medName = toTitleCase(medName);
      dosage = dosageMatch[2].trim();
    } else {
      const drugLine = lines.find((l) => /\b(mg|mcg|tablet|capsule)\b/i.test(l));
      if (drugLine) medName = toTitleCase(drugLine.slice(0, 42));
    }

    const title = dosage ? `${medName} ${dosage}` : medName;
    const expiryDate = parseDateString(expLine);
    const fillDate = parseDateString(fillLine);

    return {
      category: 'medical',
      title,
      ocrText: text,
      routingReason: 'Detected prescription label / pill bottle details — routed to Medical',
      tags: ['prescription', 'pill bottle', medName.toLowerCase(), pharmMatch ? 'pharmacy' : 'medical'].filter(Boolean),
      extracted: {
        medicationName: medName,
        dosage: dosage || 'See label',
        instructions: instrMatch ? instrMatch[1].replace(/\s+/g, ' ').trim() : 'Follow label directions',
        rxNumber: rxMatch ? rxMatch[1] : '',
        prescriber: drMatch ? toTitleCase(drMatch[1].trim()) : '',
        pharmacy: pharmMatch ? toTitleCase(pharmMatch) : '',
        quantity: qtyMatch ? qtyMatch[1] : '',
        refillsRemaining: refillMatch ? refillMatch[1] : '',
        fillDate,
        expiryDate,
        warnings: warningLines.map((w) => w.replace(/^warning\s*:\s*/i, '').trim()).slice(0, 3),
        active: true
      }
    };
  }

  function buildEventResult(text, lines) {
    const headlineLines = lines
      .filter((l) => !/^(www\.|http|admission|location|hours|friday|saturday|sunday|free )/i.test(l))
      .slice(0, 2);
    const eventName = toTitleCase(headlineLines.join(' — ') || 'Local Event Flyer').slice(0, 72);

    const multiDateMatch = text.match(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})\b(?:\s*[-–&,]\s*(\d{1,2})\b)*(?:,?\s*(20\d{2}))?/i
    );
    const startDate = parseDateString(text) || new Date(Date.now() + 1000 * 60 * 60 * 24 * 14).toISOString().slice(0, 10);
    let dateDisplay = startDate;
    if (multiDateMatch) {
      dateDisplay = toTitleCase(multiDateMatch[0].replace(/\s+/g, ' ').trim());
    }

    const timeMatches = text.match(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*[-–to]+\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi);
    const locLine =
      lines.find((l) => /location|fairgrounds|street|st\.|ave|park|green|hall|center|arena|pavilion|venue/i.test(l)) || '';
    const priceLine = lines.find((l) => /admission|free|ticket|\$\d+/i.test(l)) || '';
    const urlMatch = text.match(/(?:https?:\/\/|www\.)[^\s,)]+/i);

    const tags = ['possible event', 'flyer'];
    if (/fair/i.test(text)) tags.push('fair');
    if (/music|concert|bluegrass|band/i.test(text)) tags.push('music');
    if (/rodeo|stampede/i.test(text)) tags.push('rodeo');
    if (/free/i.test(text)) tags.push('free');

    return {
      category: 'event',
      title: eventName,
      ocrText: text,
      routingReason: 'Detected event flyer dates, venue, and schedule — routed to Possible Events',
      tags,
      extracted: {
        eventName,
        eventDate: startDate,
        eventDateEnd: startDate,
        dateDisplay,
        eventTime: timeMatches ? timeMatches.slice(0, 2).join('; ') : 'See flyer',
        location: locLine ? toTitleCase(locLine.replace(/^location\s*:\s*/i, '')) : 'See flyer image',
        price: priceLine ? toTitleCase(priceLine) : '',
        website: urlMatch ? (urlMatch[0].startsWith('http') ? urlMatch[0] : 'https://' + urlMatch[0].toLowerCase()) : '',
        rsvpStatus: 'possible'
      }
    };
  }

  function buildDocumentResult(text, lines, lower) {
    let docSubType = 'ID Card';
    if (/passport|p<usa|department of state/i.test(lower)) docSubType = 'Passport';
    else if (/driver'?s?\s*license|operator'?s?\s*license|dl#/i.test(lower)) docSubType = "Driver's License";
    else if (/professional license|state board|licensure|contractor|real estate|nursing|board of|credential|cpa|bar number/i.test(lower)) docSubType = 'Professional License';
    else if (/vehicle registration|vin\b|dmv/i.test(lower)) docSubType = 'Vehicle Registration';
    else if (/health insurance|health plan|ppo|hmo/i.test(lower)) docSubType = 'Health Insurance';
    else if (/home insurance|homeowner/i.test(lower)) docSubType = 'Home Insurance';
    else if (/auto insurance|vehicle.*policy|insured driver/i.test(lower)) docSubType = 'Auto Insurance';
    else if (/life insurance/i.test(lower)) docSubType = 'Life Insurance';
    else if (/warranty|protection plan/i.test(lower)) docSubType = 'Warranty';
    else if (/tax|w-2|1099|deed|notary|contract/i.test(lower)) docSubType = 'Legal / Tax';
    else if (/registration|confirmation/i.test(lower)) docSubType = 'Registration';

    // Try ICAO Passport MRZ first (super reliable!)
    const mrz = docSubType === 'Passport' ? parsePassportMRZ(text) : {};

    // Look for expiration date: MRZ -> labeled expiration line -> latest future date on document
    let expiryDate = mrz.expiryDate || '';
    if (!expiryDate) {
      const expContext = text.match(/(?:date\s*of\s*expir(?:ation|y)|expir(?:ation|es|y)\s*(?:date)?|valid\s*(?:thru|through)|exp\.?\s*(?:date)?)\s*[:\/\-]?\s*([^\n]{0,40}(?:\n[^\n]{0,40})?(?:\n[^\n]{0,40})?)/i);
      if (expContext) expiryDate = parseDateString(expContext[1]);
    }
    if (!expiryDate) {
      // Fallback: on passports/IDs/policies, the latest date (especially future date) is almost always the expiration date!
      const allDates = findAllDates(text);
      if (allDates.length) {
        const todayIso = new Date().toISOString().slice(0, 10);
        const futureDates = allDates.filter((d) => d >= todayIso);
        expiryDate = futureDates.length ? futureDates[futureDates.length - 1] : allDates[allDates.length - 1];
      }
    }

    let documentNumber = mrz.documentNumber || '';
    if (!documentNumber) {
      const numMatch = text.match(
        /(?:passport\s*(?:no\.?|number|#)|policy\s*(?:no\.?|#)|member\s*id|confirmation\s*(?:number|#|code)|license\s*(?:no\.?|#|number)|lic\s*#|id\s*#)\s*[:\-]?\s*\n?\s*([A-Z0-9\-]{5,22})/i
      );
      if (numMatch) documentNumber = numMatch[1].trim();
    }

    let holderName = mrz.holderName || '';
    if (!holderName) {
      const surnameM = text.match(/\bsurname\b[^\n]*\n\s*([A-Z][A-Za-z\- ]{1,26})/i);
      const givenM = text.match(/\bgiven\s*names?\b[^\n]*\n\s*([A-Z][A-Za-z.\- ]{1,30})/i);
      if (surnameM || givenM) {
        holderName = toTitleCase(`${givenM ? givenM[1].trim() : ''} ${surnameM ? surnameM[1].trim() : ''}`.trim());
      }
    }
    if (!holderName) {
      const holderMatch = text.match(/(?:insured(?:\s*driver)?|member\s*name|legal\s*name|full\s*name)\s*[:\-]?\s*([A-Za-z.\s]{3,32})/i);
      if (holderMatch) holderName = toTitleCase(holderMatch[1].trim());
    }

    const issuerLine =
      mrz.issuer ||
      lines.find((l) => /united states|insurance|bluehorizon|conference|department|state of|dmv/i.test(l)) ||
      lines[0] ||
      '';

    const title = holderName
      ? `${holderName}'s ${docSubType}`
      : `${toTitleCase((issuerLine || docSubType).slice(0, 44))}`;

    const summaryParts = [];
    if (holderName) summaryParts.push(`Full name: ${holderName}`);
    if (mrz.dob) summaryParts.push(`DOB: ${mrz.dob}`);
    if (expiryDate) summaryParts.push(`Expires: ${expiryDate}`);
    const summary = summaryParts.length ? summaryParts.join(' · ') : lines.slice(0, 4).join(' · ').slice(0, 150);

    return {
      category: 'document',
      title,
      ocrText: text,
      routingReason: mrz.expiryDate
        ? `Parsed ${docSubType} MRZ machine-readable zone & expiration (${expiryDate})`
        : `Identified ${docSubType} with key ID/expiry metadata — routed to Documents & Expiry`,
      tags: [docSubType.toLowerCase(), 'document', expiryDate ? 'expiry tracked' : 'record'],
      extracted: {
        docSubType,
        holderName,
        issuer: mrz.issuer || toTitleCase(issuerLine.replace(/^passport\s*[•\-]?\s*/i, '').trim()),
        documentNumber,
        expiryDate,
        summary
      }
    };
  }

  function buildReceiptResult(text, lines) {
    const merchant = toTitleCase(lines[0] || 'Receipt / Order').slice(0, 48);
    const totalLine = lines.find((l) => /\btotal\b/i.test(l) && !/subtotal/i.test(l)) || '';
    const amountFromTotal = totalLine.match(/\$?\s*(\d{1,5}\.\d{2})/);
    let totalAmount = 0;
    if (amountFromTotal) {
      totalAmount = parseFloat(amountFromTotal[1]);
    } else {
      const allAmounts = (text.match(/\$\s*(\d{1,5}\.\d{2})/g) || []).map((a) => parseFloat(a.replace(/[^0-9.]/g, '')));
      if (allAmounts.length) totalAmount = Math.max(...allAmounts);
    }

    const receiptDate = parseDateString(text) || new Date().toISOString().slice(0, 10);
    const payMatch = text.match(/\b((?:VISA|MASTERCARD|AMEX|DISCOVER|DEBIT)\s*(?:\*{2,4}\d{4})?)/i);
    const isFood = /bistro|restaurant|pizza|cafe|coffee|dinner|lunch|burger|kitchen|bakery|food|dining/i.test(text);

    return {
      category: 'receipt',
      title: `${merchant}${isFood ? ' — Food Order' : ' — Receipt'}`,
      ocrText: text,
      routingReason: `Extracted merchant (${merchant}) and total ($${totalAmount.toFixed(2)}) — routed to Receipts`,
      tags: ['receipt', isFood ? 'food' : 'expense', merchant.toLowerCase()],
      extracted: {
        merchant,
        totalAmount,
        currency: 'USD',
        receiptDate,
        receiptCategory: isFood ? 'Food' : 'Shopping',
        paymentMethod: payMatch ? payMatch[1].trim() : ''
      }
    };
  }

  function buildCouponResult(text, lines) {
    const store = toTitleCase(lines[0] || 'Store Coupon').slice(0, 48);
    const offerMatch = text.match(/(\d+%\s*off|\$\d+(?:\.\d{2})?\s*off|buy one get one|bogo|free [a-z ]{3,22})/i);
    const codeMatch = text.match(/(?:code|promo|coupon)\s*[:#\-]?\s*([A-Z0-9\-]{4,20})/i);
    const expContext = text.match(/(?:expir(?:es|ation)|valid\s*(?:thru|through|until)|ends)\s*[:\-]?\s*([^\n]{4,28})/i);
    const expiryDate = parseDateString(expContext ? expContext[1] : '') || '';
    return {
      category: 'coupon',
      title: offerMatch ? `${store} — ${toTitleCase(offerMatch[1])}` : store,
      ocrText: text,
      routingReason: 'Detected coupon/promo offer — routed to Coupons',
      tags: ['coupon', store.toLowerCase()],
      extracted: {
        store,
        offer: offerMatch ? offerMatch[1].trim() : lines.slice(0, 2).join(' · '),
        promoCode: codeMatch ? codeMatch[1].trim() : '',
        expiryDate,
        summary: lines.slice(0, 3).join(' · ').slice(0, 140)
      }
    };
  }

  function buildTravelResult(text, lines) {
    const title = toTitleCase(lines[0] || 'Travel Confirmation').slice(0, 56);
    const confMatch = text.match(/(?:confirmation|booking|record locator|pnr|res(?:ervation)?)\s*(?:#|no\.?|code)?\s*[:\-]?\s*([A-Z0-9\-]{5,18})/i);
    const travelDate = parseDateString(text);
    return {
      category: 'travel',
      title,
      ocrText: text,
      routingReason: 'Detected travel itinerary / confirmation — routed to Travels',
      tags: ['travel'],
      extracted: {
        provider: toTitleCase(lines[0] || ''),
        confirmationNumber: confMatch ? confMatch[1].trim() : '',
        travelDate,
        destination: lines[1] ? toTitleCase(lines[1].slice(0, 48)) : '',
        summary: lines.slice(0, 3).join(' · ').slice(0, 150)
      }
    };
  }

  function buildShoppingResult(text, lines) {
    const item = toTitleCase(lines[0] || 'Shopping Item').slice(0, 56);
    const priceMatch = text.match(/\$\s*(\d{1,5}(?:\.\d{2})?)/);
    return {
      category: 'shopping',
      title: item,
      ocrText: text,
      routingReason: 'Detected product / shopping item — routed to Shopping',
      tags: ['shopping'],
      extracted: {
        productName: item,
        store: '',
        price: priceMatch ? parseFloat(priceMatch[1]) : 0,
        summary: lines.slice(0, 3).join(' · ').slice(0, 140)
      }
    };
  }

  function buildProjectResult(text, lines) {
    const title = toTitleCase(lines[0] || 'Project Reference').slice(0, 56);
    return {
      category: 'project',
      title,
      ocrText: text,
      routingReason: 'Detected project / DIY reference — routed to Projects',
      tags: ['project'],
      extracted: {
        projectName: title,
        status: 'Active',
        summary: lines.slice(0, 3).join(' · ').slice(0, 160)
      }
    };
  }

  function buildMemoResult(text, lines, options) {
    const title = lines[0]
      ? lines[0].slice(0, 56)
      : options.sourceType === 'smart_glasses'
      ? 'Smart Glasses Capture'
      : 'Visual Memo';
    const actionLinks = extractUrlsAndContacts(text);
    const tags = ['memo'];
    if (options.sourceType === 'smart_glasses') tags.push('smart glasses');
    if (options.sourceType === 'screenshot') tags.push('screenshot');

    return {
      category: 'memo',
      title,
      ocrText: text,
      routingReason: 'Indexed full text & links for Life Assistant search',
      tags,
      extracted: {
        summary: lines.slice(0, 3).join(' · ').slice(0, 160) || 'Visual snapshot saved to vault',
        actionLinks
      }
    };
  }

  // ==================== GEMINI VISION (MULTI-ITEM + ROTATION + CURVED LABELS) ====================

  function extractGeminiText(json) {
    const parts = json?.candidates?.[0]?.content?.parts || [];
    // Skip thinking parts on Gemini 2.5 models!
    const nonThought = parts
      .filter((p) => !p.thought && typeof p.text === 'string' && p.text.trim())
      .map((p) => p.text)
      .join('\n')
      .trim();
    if (nonThought) return nonThought;
    return parts.filter((p) => typeof p.text === 'string').map((p) => p.text).join('\n').trim();
  }

  function parseJsonLoose(raw) {
    const cleaned = String(raw || '').replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/i, '').trim();
    try {
      return JSON.parse(cleaned);
    } catch (e) {
      const match = cleaned.match(/\{[\s\S]*\}/);
      if (match) return JSON.parse(match[0]);
      throw e;
    }
  }

  async function callGeminiEndpoint(model, apiKey, bodyObj, timeoutMs = 25000) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyObj),
        signal: controller.signal
      });
      if (!res.ok) {
        let detail = '';
        try {
          const errJson = await res.json();
          detail = errJson?.error?.message || '';
        } catch (e) {}
        const err = new Error(`HTTP ${res.status}${detail ? ': ' + detail : ''}`);
        err.status = res.status;
        throw err;
      }
      return await res.json();
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Timed out waiting for ${model}`);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function discoverAvailableGeminiModels(apiKey) {
    const priority = [
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-3-flash-preview'
    ];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`,
        { signal: controller.signal }
      );
      if (!res.ok) return priority;
      const data = await res.json();
      const names = (data.models || [])
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((n) => /^gemini-/i.test(n) && /flash/i.test(n) && !/(embedding|imagen|veo|tts|audio|live|aqa|robotics|computer-use|image-gen|2\.0|2\.5|1\.5)/i.test(n));

      if (!names.length) return priority;

      const scoreModel = (name) => {
        let s = 0;
        const ver = name.match(/gemini-(\d+)(?:\.(\d+))?/i);
        if (ver) s += parseInt(ver[1], 10) * 100 + (ver[2] ? parseInt(ver[2], 10) * 10 : 0);
        if (/flash-lite/i.test(name)) s += 20;
        if (/exp|preview|thinking/i.test(name)) s -= 15;
        return s;
      };

      const sorted = Array.from(new Set(names)).sort((a, b) => scoreModel(b) - scoreModel(a));
      return Array.from(new Set([...priority, ...sorted])).slice(0, 4);
    } catch (e) {
      return priority;
    } finally {
      clearTimeout(timer);
    }
  }

  async function testGeminiConnection(apiKey, onStep) {
    const key = (apiKey || '').trim();
    if (!key) throw new Error('Please enter a Gemini API key first.');
    onStep && onStep('Checking available Gemini models...');
    const candidates = await discoverAvailableGeminiModels(key);
    let lastErr = null;
    for (const model of candidates) {
      onStep && onStep(`Testing ${model}...`);
      try {
        await callGeminiEndpoint(
          model,
          key,
          {
            contents: [{ parts: [{ text: 'Say OK' }] }],
            generationConfig: { maxOutputTokens: 8 }
          },
          8000
        );
        return { ok: true, model };
      } catch (err) {
        lastErr = err;
        if (err.status === 400 || err.status === 401 || err.status === 403) throw err;
      }
    }
    throw lastErr || new Error('Could not connect to Gemini API.');
  }

  async function analyzeWithGemini(imageDataUrl, textHint, settings) {
    const apiKey = (settings.geminiApiKey || '').trim();
    const preferred = settings.geminiModel || '';
    const discovered = await discoverAvailableGeminiModels(apiKey);
    const modelOrder = Array.from(new Set([preferred, ...discovered].filter(Boolean)));

    const prompt = `You are HyperEyz, an ultra-accurate personal document and visual vault extractor.
Examine this image carefully — even if rotated 90/180/270 degrees, slightly blurry, curved around pill bottles, or containing MULTIPLE objects (like 2 or 3 pill bottles side by side!).

CRITICAL RULES:
1. Return ONLY valid JSON with this exact top-level schema:
{
  "suggestedRotationDeg": 0,
  "items": [
    {
      "category": "medical" | "event" | "document" | "receipt" | "project" | "travel" | "shopping" | "coupon" | "memo",
      "title": "concise clear title (e.g. 'Jane Doe\\'s Passport' or 'Lisinopril 10 mg Tablets')",
      "ocrText": "clean transcription of readable text for THIS item",
      "routingReason": "short 1-sentence reason",
      "tags": ["tag1", "tag2"],
      "box_2d": [ymin, xmin, ymax, xmax],
      "extracted": { ... }
    }
  ]
}
2. MULTIPLE OBJECTS: If the photo shows 3 pill bottles, return 3 separate entries in "items" (one per bottle), each with its own normalized 0..1000 "box_2d" so we can crop each bottle cleanly!
3. PASSPORTS, DRIVER'S LICENSES & PROFESSIONAL LICENSES:
   - ALWAYS inspect BOTH printed fields AND the bottom MRZ lines (on passports) to extract exact holderName, documentNumber, issuer, date of birth, and expiryDate (strictly YYYY-MM-DD, e.g. "01 May 2034" -> "2034-05-01").
   - NEVER confuse Date of Birth or Date of Issue with Date of Expiration!
   - NEVER misplace a passport, driver's license, ID card, professional license, or insurance card into memo/receipt — always use category "document".
4. "extracted" fields by category:
   - "medical": { medicationName, dosage, instructions, rxNumber, prescriber, pharmacy, quantity, refillsRemaining, fillDate ("YYYY-MM-DD" or ""), expiryDate ("YYYY-MM-DD" or ""), warnings (string[]), active: true }
   - "event": { eventName, eventDate ("YYYY-MM-DD"), eventDateEnd ("YYYY-MM-DD"), dateDisplay, eventTime, location, price, website, rsvpStatus: "possible" }
   - "document": { docSubType ("Passport"|"Driver's License"|"ID Card"|"Professional License"|"Vehicle Registration"|"Health Insurance"|"Home Insurance"|"Auto Insurance"|"Life Insurance"|"Warranty"|"Registration"|"Legal / Tax"|"Other"), holderName, issuer, documentNumber, expiryDate ("YYYY-MM-DD" or ""), summary }
   - "receipt": { merchant, totalAmount (number), currency: "USD", receiptDate ("YYYY-MM-DD"), receiptCategory ("Food"|"Shopping"|"Travel"|"Other"), paymentMethod }
   - "project": { projectName, status ("Active"|"Planned"|"Done"), summary }
   - "travel": { provider, destination, travelDate ("YYYY-MM-DD" or ""), confirmationNumber, summary }
   - "shopping": { productName, store, price (number), summary }
   - "coupon": { store, offer, promoCode, expiryDate ("YYYY-MM-DD" or ""), summary }
   - "memo": { summary, actionLinks: [] }
5. Set "suggestedRotationDeg" to 0, 90, 180, or 270 (clockwise degrees needed to turn the photo upright).
${textHint ? 'User hint: ' + textHint : ''}`;

    const parts = [{ text: prompt }];
    if (imageDataUrl && imageDataUrl.includes(',')) {
      const [meta, base64] = imageDataUrl.split(',');
      const mimeMatch = meta.match(/data:([^;]+);/);
      parts.push({
        inline_data: {
          mime_type: mimeMatch ? mimeMatch[1] : 'image/jpeg',
          data: base64
        }
      });
    }

    const bodyObj = {
      contents: [{ parts }],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json'
      }
    };

    let lastErr = null;
    for (const model of modelOrder) {
      try {
        const json = await callGeminiEndpoint(model, apiKey, bodyObj);
        const raw = extractGeminiText(json);
        if (!raw) throw new Error(`Empty response from ${model}`);
        const parsed = parseJsonLoose(raw);
        const list = Array.isArray(parsed.items) ? parsed.items : parsed.category ? [parsed] : [];
        if (!list.length) throw new Error(`No items returned by ${model}`);
        return {
          suggestedRotationDeg: Number(parsed.suggestedRotationDeg) || 0,
          items: list,
          modelUsed: model
        };
      } catch (err) {
        lastErr = err;
        // Stop immediately on invalid key / auth error
        if (err.status === 400 || err.status === 401 || err.status === 403) throw err;
      }
    }
    throw lastErr || new Error('Gemini Vision request failed');
  }

  // ==================== LOCAL TESSERACT WITH AUTO-ROTATION ====================

  async function recognizeOnce(Tesseract, imgUrl, onProgress, label, basePct, spanPct) {
    const result = await Tesseract.recognize(imgUrl, 'eng', {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress && onProgress(label, basePct + Math.round(m.progress * spanPct));
        }
      }
    });
    const text = (result?.data?.text || '').trim();
    const confidence = Number(result?.data?.confidence) || 0;
    const alphaWords = (text.match(/[A-Za-z]{3,}/g) || []).length;
    const hasKeySignal = /(passport|united states|p<usa|rx|tablet|capsule|mg|license|insurance|total|fair|festival|expiration)/i.test(text);
    const score = confidence * Math.min(1.6, Math.max(0.2, alphaWords / 10)) * (hasKeySignal ? 1.5 : 1);
    return { text, confidence, alphaWords, hasKeySignal, score };
  }

  async function runLocalOcrSmart(imageDataUrl, onProgress) {
    onProgress && onProgress('Loading local OCR engine...', 12);
    const Tesseract = await loadTesseract();

    onProgress && onProgress('Reading text (0°)...', 20);
    let best = await recognizeOnce(Tesseract, imageDataUrl, onProgress, 'Reading text...', 22, 36);
    let bestRotation = 0;

    // If 0° read looks weak or has no recognizable words/signals, try 90°, 270°, and 180°!
    if (best.confidence < 72 || best.alphaWords < 12 || !best.hasKeySignal) {
      for (const [deg, pct] of [[90, 60], [270, 74], [180, 86]]) {
        onProgress && onProgress(`Checking rotated orientation (${deg}°)...`, pct);
        const rotImg = await rotateImageDataUrl(imageDataUrl, deg);
        const r = await recognizeOnce(Tesseract, rotImg, onProgress, `Reading rotated (${deg}°)...`, pct, 10);
        if (r.score > best.score * 1.12) {
          best = r;
          bestRotation = deg;
        }
        if (best.confidence >= 76 && best.hasKeySignal && best.alphaWords >= 12) break;
      }
    }

    return { text: best.text, confidence: best.confidence, rotationDeg: bestRotation };
  }

  async function analyzeCapture({ imageDataUrl, manualText, sourceType, hintType, fileName, settings, onProgress }) {
    let workingImage = imageDataUrl || '';
    if (workingImage) {
      onProgress && onProgress('Preparing image...', 8);
      workingImage = await compressImageFile(workingImage);
    }

    let geminiError = '';

    // Tier 2: Gemini Vision (handles multi-bottle photos, curved labels, sideways passports with near-human accuracy!)
    if (settings && settings.aiMode === 'gemini' && settings.geminiApiKey && workingImage) {
      try {
        onProgress && onProgress('Analyzing with Gemini Vision AI...', 40);
        const gem = await analyzeWithGemini(workingImage, manualText || hintType || '', settings);
        onProgress && onProgress('Extracting & filing items...', 88);

        let displayImage = workingImage;
        if (gem.suggestedRotationDeg && gem.suggestedRotationDeg !== 0) {
          displayImage = await rotateImageDataUrl(workingImage, gem.suggestedRotationDeg);
        }

        const builtItems = [];
        for (const entry of gem.items) {
          let itemImg = displayImage;
          if (gem.items.length > 1 && Array.isArray(entry.box_2d)) {
            itemImg = await cropNormalizedBox(workingImage, entry.box_2d);
          }
          builtItems.push({
            imageDataUrl: itemImg,
            ocrText: entry.ocrText || manualText || '',
            category: entry.category || 'memo',
            title: entry.title || 'Captured Item',
            routingReason: entry.routingReason || `Extracted with Gemini Vision (${gem.modelUsed})`,
            tags: Array.isArray(entry.tags) ? entry.tags : [],
            extracted: entry.extracted || {},
            engine: `Gemini Vision (${gem.modelUsed})`,
            lowConfidence: false
          });
        }
        return { items: builtItems, engine: `Gemini Vision (${gem.modelUsed})`, geminiError: '' };
      } catch (err) {
        geminiError = err.message || 'Gemini Vision request failed';
        console.warn('Gemini Vision failed, falling back to Local OCR:', err);
        onProgress && onProgress(`Gemini Vision error — falling back to Local OCR...`, 20);
      }
    }

    // Tier 1: Local Tesseract OCR with auto-rotation, MRZ & multi-Rx split
    let ocrText = (manualText || '').trim();
    let engine = 'Local Smart Parser';
    let confidence = 100;
    let displayImage = workingImage;

    if (workingImage) {
      try {
        const res = await runLocalOcrSmart(workingImage, onProgress);
        confidence = res.confidence;
        if (res.rotationDeg && res.rotationDeg !== 0) {
          displayImage = await rotateImageDataUrl(workingImage, res.rotationDeg);
        }
        if (res.text) {
          ocrText = ocrText ? `${ocrText}\n\n${res.text}` : res.text;
        }
        engine = 'Local OCR';
      } catch (err) {
        console.warn('Local Tesseract OCR unavailable:', err);
        engine = 'Offline Capture';
        confidence = 0;
      }
    }

    onProgress && onProgress('Classifying & extracting structured fields...', 94);
    const parsedList = classifyAndExtractFromText(ocrText, { hintType, sourceType, fileName });
    const lowConfidence = !!workingImage && (confidence < 62 || ocrText.length < 25);

    const builtItems = parsedList.map((parsed) => ({
      imageDataUrl: displayImage,
      ocrText: parsed.ocrText || ocrText,
      category: parsed.category,
      title: parsed.title,
      routingReason: geminiError
        ? `Gemini Vision failed (${geminiError}) — used Local OCR`
        : lowConfidence
        ? `${parsed.routingReason} — Low local OCR clarity (${Math.round(confidence)}%). Connect Gemini Vision in Settings for accurate passport & pill bottle reading.`
        : parsed.routingReason,
      tags: parsed.tags,
      extracted: parsed.extracted,
      engine,
      lowConfidence
    }));

    return { items: builtItems, engine, lowConfidence, geminiError };
  }

  // ICS Calendar export helper
  function buildIcsString(item) {
    const ex = item.extracted || {};
    const startRaw = (ex.eventDate || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
    const endDateObj = new Date((ex.eventDateEnd || ex.eventDate || new Date().toISOString().slice(0, 10)) + 'T00:00:00');
    endDateObj.setDate(endDateObj.getDate() + 1);
    const endRaw = endDateObj.toISOString().slice(0, 10).replace(/-/g, '');

    const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,').replace(/;/g, '\\;');
    const desc = [
      ex.eventTime ? 'Hours: ' + ex.eventTime : '',
      ex.price ? 'Admission: ' + ex.price : '',
      ex.website ? 'Website: ' + ex.website : '',
      item.notes ? 'Notes: ' + item.notes : ''
    ].filter(Boolean).join('\n');

    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//HyperEyz//Intelligent Visual Vault//EN',
      'BEGIN:VEVENT',
      `UID:${item.id}@hypereyz.local`,
      `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`,
      `DTSTART;VALUE=DATE:${startRaw}`,
      `DTEND;VALUE=DATE:${endRaw}`,
      `SUMMARY:${esc(ex.eventName || item.title)}`,
      `LOCATION:${esc(ex.location || '')}`,
      `DESCRIPTION:${esc(desc)}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
  }

  function buildGoogleCalendarUrl(item) {
    const ex = item.extracted || {};
    const startRaw = (ex.eventDate || new Date().toISOString().slice(0, 10)).replace(/-/g, '');
    const endDateObj = new Date((ex.eventDateEnd || ex.eventDate || new Date().toISOString().slice(0, 10)) + 'T00:00:00');
    endDateObj.setDate(endDateObj.getDate() + 1);
    const endRaw = endDateObj.toISOString().slice(0, 10).replace(/-/g, '');

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: ex.eventName || item.title,
      dates: `${startRaw}/${endRaw}`,
      location: ex.location || '',
      details: [ex.eventTime, ex.price, ex.website, item.notes].filter(Boolean).join('\n')
    });
    return 'https://calendar.google.com/calendar/render?' + params.toString();
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const target = new Date(dateStr + 'T00:00:00');
    if (isNaN(target.getTime())) return null;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((target - today) / (1000 * 60 * 60 * 24));
  }

  global.HyperEyzOCR = {
    analyzeCapture,
    testGeminiConnection,
    classifyAndExtractFromText,
    compressImageFile,
    rotateImageDataUrl,
    parseDateString,
    parsePassportMRZ,
    buildIcsString,
    buildGoogleCalendarUrl,
    daysUntil
  };
})(window);
