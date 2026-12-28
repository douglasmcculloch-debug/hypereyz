(function (global) {
  'use strict';

  const DB_NAME = 'HyperEyzVaultDB';
  const DB_VERSION = 1;
  const ITEMS_STORE = 'items';
  const KV_STORE = 'kv';

  let dbInstance = null;
  let useMemoryFallback = false;
  const fallbackStore = {
    items: [],
    kv: {}
  };

  function openDB() {
    if (dbInstance) return Promise.resolve(dbInstance);
    if (useMemoryFallback || !global.indexedDB) {
      useMemoryFallback = true;
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(ITEMS_STORE)) {
            const store = db.createObjectStore(ITEMS_STORE, { keyPath: 'id' });
            store.createIndex('category', 'category', { unique: false });
            store.createIndex('createdAt', 'createdAt', { unique: false });
          }
          if (!db.objectStoreNames.contains(KV_STORE)) {
            db.createObjectStore(KV_STORE, { keyPath: 'key' });
          }
        };
        req.onsuccess = function (e) {
          dbInstance = e.target.result;
          resolve(dbInstance);
        };
        req.onerror = function () {
          useMemoryFallback = true;
          resolve(null);
        };
      } catch (err) {
        useMemoryFallback = true;
        resolve(null);
      }
    });
  }

  async function getAllItems() {
    const db = await openDB();
    if (!db) {
      const raw = localStorage.getItem('hypereyz_items_fallback');
      return raw ? JSON.parse(raw) : fallbackStore.items;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(ITEMS_STORE, 'readonly');
      const req = tx.objectStore(ITEMS_STORE).getAll();
      req.onsuccess = () => {
        const list = req.result || [];
        list.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  }

  async function saveItem(item) {
    const db = await openDB();
    if (!db) {
      const list = await getAllItems();
      const idx = list.findIndex((i) => i.id === item.id);
      if (idx >= 0) list[idx] = item;
      else list.unshift(item);
      fallbackStore.items = list;
      try {
        localStorage.setItem('hypereyz_items_fallback', JSON.stringify(list));
      } catch (e) {}
      return item;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(ITEMS_STORE, 'readwrite');
      tx.objectStore(ITEMS_STORE).put(item);
      tx.oncomplete = () => resolve(item);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function deleteItem(id) {
    const db = await openDB();
    if (!db) {
      const list = (await getAllItems()).filter((i) => i.id !== id);
      fallbackStore.items = list;
      try {
        localStorage.setItem('hypereyz_items_fallback', JSON.stringify(list));
      } catch (e) {}
      return true;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(ITEMS_STORE, 'readwrite');
      tx.objectStore(ITEMS_STORE).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  async function clearAllItems() {
    const db = await openDB();
    if (!db) {
      fallbackStore.items = [];
      localStorage.removeItem('hypereyz_items_fallback');
      return;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(ITEMS_STORE, 'readwrite');
      tx.objectStore(ITEMS_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async function getKV(key, defaultValue) {
    const db = await openDB();
    if (!db) {
      try {
        const raw = localStorage.getItem('hypereyz_kv_' + key);
        return raw ? JSON.parse(raw) : defaultValue;
      } catch (e) {
        return defaultValue;
      }
    }
    return new Promise((resolve) => {
      const tx = db.transaction(KV_STORE, 'readonly');
      const req = tx.objectStore(KV_STORE).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : defaultValue);
      req.onerror = () => resolve(defaultValue);
    });
  }

  async function setKV(key, value) {
    const db = await openDB();
    if (!db) {
      try {
        localStorage.setItem('hypereyz_kv_' + key, JSON.stringify(value));
      } catch (e) {}
      return value;
    }
    return new Promise((resolve, reject) => {
      const tx = db.transaction(KV_STORE, 'readwrite');
      tx.objectStore(KV_STORE).put({ key, value });
      tx.oncomplete = () => resolve(value);
      tx.onerror = () => reject(tx.error);
    });
  }

  function defaultMedicalProfile() {
    return {
      emergencyName: '',
      emergencyPhone: '',
      insuranceProvider: '',
      insuranceMemberId: '',
      bloodType: '',
      primaryPhysician: '',
      preferredPharmacy: '',
      allergies: [],
      conditions: [],
      updatedAt: ''
    };
  }

  function defaultSettings() {
    return {
      aiMode: 'local', // 'local' | 'gemini'
      geminiApiKey: '',
      geminiModel: 'gemini-3.5-flash-lite',
      theme: 'light',
      palette: 'mist', // 'mist' | 'sage' | 'sand' | 'slate' | 'mono' | 'clay'
      maskSensitiveNumbers: false,
      smartGlassesAutoRoute: true,
      tabOrder: [
        'vault',
        'assistant',
        'projects',
        'events',
        'documents',
        'medical',
        'notes',
        'receipts',
        'travels',
        'shopping',
        'coupons',
        'glasses'
      ]
    };
  }

  function createSeedItems() {
    const S = global.HyperEyzSamples;
    const now = Date.now();
    return [
      {
        id: 'seed_med_1',
        title: 'Lisinopril 10 mg Tablets',
        category: 'medical',
        sourceType: 'camera',
        captureDevice: 'Phone Camera',
        createdAt: new Date(now - 1000 * 60 * 60 * 5).toISOString(),
        imageDataUrl: S.generatePillBottleImage('lisinopril'),
        ocrText:
          'VALLEY CARE PHARMACY\nRX# 4829104 FILLED: 12/10/2026\nPATIENT: ALEX MORGAN\nLISINOPRIL 10 MG TABLETS\nTake 1 tablet by mouth once daily for blood pressure.\nDR. ELENA VANCE, MD\nQTY: 30 REFILLS: 3 EXP: 11/15/2027\nWARNING: May cause dizziness. Avoid potassium salt.',
        notes: 'Morning blood pressure prescription photographed from pill bottle.',
        tags: ['prescription', 'pill bottle', 'blood pressure', 'daily'],
        aiExtracted: true,
        routingReason: 'Detected Rx#, dosage (10 mg), tablet instructions, and pharmacy label',
        archived: false,
        extracted: {
          medicationName: 'Lisinopril',
          dosage: '10 mg Tablets',
          instructions: 'Take 1 tablet by mouth once daily',
          rxNumber: '4829104',
          prescriber: 'Dr. Elena Vance, MD',
          pharmacy: 'Valley Care Pharmacy',
          quantity: '30',
          refillsRemaining: '3',
          fillDate: '2026-12-10',
          expiryDate: '2027-11-15',
          warnings: ['May cause dizziness', 'Avoid potassium salt'],
          active: true
        }
      },
      {
        id: 'seed_event_1',
        title: 'Goshen Stampede — Summer County Fair',
        category: 'event',
        sourceType: 'smart_glasses',
        captureDevice: 'Smart Glasses POV',
        createdAt: new Date(now - 1000 * 60 * 60 * 18).toISOString(),
        imageDataUrl: S.generateFairFlyerImage('goshen'),
        ocrText:
          'GOSHEN STAMPEDE SUMMER COUNTY FAIR\nJUNE 12, 13, 14, 2027\n3-DAY MUSIC FESTIVAL & RODEO\nCARNIVAL RIDES | BBQ | FIREWORKS\nFRIDAY 4:00 PM - 10:00 PM\nSAT & SUN 11:00 AM - 10:00 PM\nLOCATION: GOSHEN FAIRGROUNDS\n116 OLD MIDDLE ST, GOSHEN\nADMISSION: $15 | KIDS UNDER 12 FREE\nWWW.GOSHENSTAMPEDE.COM',
        notes: 'Snapped flyer on telephone pole downtown.',
        tags: ['fair', 'rodeo', 'music festival', 'flyer', 'smart glasses'],
        aiExtracted: true,
        routingReason: 'Detected multi-day fair dates, event hours, fairgrounds venue, and admission',
        archived: false,
        extracted: {
          eventName: 'Goshen Stampede — Summer County Fair',
          eventDate: '2027-06-12',
          eventDateEnd: '2027-06-14',
          dateDisplay: 'Jun 12–14, 2027',
          eventTime: 'Fri 4:00 PM – 10:00 PM; Sat–Sun 11:00 AM – 10:00 PM',
          location: 'Goshen Fairgrounds, 116 Old Middle St, Goshen',
          price: '$15 (Kids under 12 free)',
          website: 'https://www.goshenstampede.com',
          rsvpStatus: 'possible'
        }
      },
      {
        id: 'seed_doc_1',
        title: "Alex Morgan's Passport",
        category: 'document',
        sourceType: 'photo',
        captureDevice: 'Camera Scan',
        createdAt: new Date(now - 1000 * 60 * 60 * 42).toISOString(),
        imageDataUrl: S.generatePassportImage(),
        ocrText:
          'PASSPORT UNITED STATES OF AMERICA\nPASSPORT NO. C88412095\nSURNAME: MORGAN\nGIVEN NAMES: ALEXANDER J.\nDATE OF BIRTH: 1984-05-14\nDATE OF EXPIRATION: 2034-05-01',
        notes: 'Keep digital copy handy for international travel.',
        tags: ['passport', 'travel', 'identity', 'government'],
        aiExtracted: true,
        routingReason: 'Detected Passport MRZ header, document number, and 2034 expiration date',
        archived: false,
        extracted: {
          docSubType: 'Passport',
          holderName: 'Alexander J. Morgan',
          issuer: 'United States of America',
          documentNumber: 'C88412095',
          expiryDate: '2034-05-01',
          summary: 'Full name: ALEXANDER J. MORGAN, DOB: 1984-05-14, Nationality: USA'
        }
      },
      {
        id: 'seed_doc_2',
        title: 'BlueHorizon Auto Insurance Card',
        category: 'document',
        sourceType: 'screenshot',
        captureDevice: 'Screenshot',
        createdAt: new Date(now - 1000 * 60 * 60 * 60).toISOString(),
        imageDataUrl: S.generateInsuranceCardImage(),
        ocrText:
          'BLUEHORIZON AUTO INSURANCE\nINSURED DRIVER: ALEX MORGAN\nPOLICY NO: BHZ-904821-AUTO\nVEHICLE: 2024 SUBARU OUTBACK\nEFFECTIVE: 02/15/2026\nEXPIRATION DATE: 02/15/2027\n24/7 CLAIMS: 1-800-555-0194',
        notes: 'Renewal reminder — expires within 60 days!',
        tags: ['auto insurance', 'policy', 'subaru', 'expiring'],
        aiExtracted: true,
        routingReason: 'Detected Auto Insurance policy number and upcoming expiration date',
        archived: false,
        extracted: {
          docSubType: 'Auto Insurance',
          holderName: 'Alex Morgan',
          issuer: 'BlueHorizon Insurance',
          documentNumber: 'BHZ-904821-AUTO',
          expiryDate: '2027-02-15',
          summary: '2024 Subaru Outback • 24/7 Claims: 1-800-555-0194'
        }
      },
      {
        id: 'seed_doc_3',
        title: 'Youth Hockey Registration Confirmation',
        category: 'document',
        sourceType: 'screenshot',
        captureDevice: 'Web Screenshot',
        createdAt: new Date(now - 1000 * 60 * 60 * 84).toISOString(),
        imageDataUrl: S.generateRegistrationImage(),
        ocrText:
          'YOUTH HOCKEY REGISTRATION CONFIRMATION\nDate of Registration: Jun 01, 2026\nLegal Name: SAM MORGAN\nConfirmation Number: 152700797MOR\nTotal Paid Amount: $72.00\nValid through: 2027-08-31',
        notes: 'Season registration confirmation for rink check-in.',
        tags: ['hockey', 'registration', 'confirmation', 'sports'],
        aiExtracted: true,
        routingReason: 'Detected registration confirmation code and validity period',
        archived: false,
        extracted: {
          docSubType: 'Registration',
          holderName: 'Sam Morgan',
          issuer: 'State Hockey Conference',
          documentNumber: '152700797MOR',
          expiryDate: '2027-08-31',
          summary: 'Youth League registration • Total paid $72.00'
        }
      },
      {
        id: 'seed_receipt_1',
        title: 'Harbor Oak Bistro — Dinner Order',
        category: 'receipt',
        sourceType: 'photo',
        captureDevice: 'Phone Camera',
        createdAt: new Date(now - 1000 * 60 * 60 * 110).toISOString(),
        imageDataUrl: S.generateReceiptImage(),
        ocrText:
          'HARBOR OAK BISTRO\n128 WATERFRONT WAY\nDATE: 2026-12-18 19:42\n1 WOOD-FIRED PIZZA $18.50\n1 GARLIC FLATBREAD $14.00\n2 SPARKLING WATER $9.00\nSUBTOTAL $41.50\nTAX $2.91\nTOTAL $44.41\nPAYMENT: VISA ****4412',
        notes: 'Great wood-fired margherita pizza — save for next trip.',
        tags: ['food', 'dinner', 'pizza', 'receipt'],
        aiExtracted: true,
        routingReason: 'Detected restaurant receipt line items, tax, and $44.41 total',
        archived: false,
        extracted: {
          merchant: 'Harbor Oak Bistro',
          totalAmount: 44.41,
          currency: 'USD',
          receiptDate: '2026-12-18',
          receiptCategory: 'Food',
          paymentMethod: 'Visa ****4412'
        }
      },
      {
        id: 'seed_memo_1',
        title: 'Smart Glasses Note — Hardware Store Paint Code',
        category: 'memo',
        sourceType: 'smart_glasses',
        captureDevice: 'Smart Glasses Memo',
        createdAt: new Date(now - 1000 * 60 * 60 * 140).toISOString(),
        imageDataUrl: '',
        ocrText:
          'Living room trim paint match: Benjamin Moore Simply White OC-117 Satin Finish. Need 2 quarts + 2-inch angled brush before weekend.',
        notes: 'Captured while walking through the paint aisle.',
        tags: ['paint', 'home', 'memo', 'smart glasses'],
        aiExtracted: true,
        routingReason: 'Indexed as searchable quick memo with color code OC-117',
        archived: false,
        extracted: {
          summary: 'Benjamin Moore Simply White OC-117 Satin (2 quarts)',
          actionLinks: []
        }
      }
    ];
  }

  async function initAndSeedIfEmpty() {
    const purged = await getKV('demo_purged_v2', false);
    let existing = await getAllItems();

    // One-time cleanup: remove any previously seeded demo items while preserving 100% of the user's real items
    if (!purged) {
      for (const item of existing) {
        if (item && typeof item.id === 'string' && item.id.startsWith('seed_')) {
          await deleteItem(item.id);
        }
      }
      const existingProfile = await getKV('medicalProfile', null);
      if (existingProfile && existingProfile.emergencyName === 'Jordan Morgan' && existingProfile.insuranceMemberId === 'BHZ-904821-01') {
        await setKV('medicalProfile', defaultMedicalProfile());
      }
      await setKV('demo_purged_v2', true);
      await setKV('vault_initialized_v1', true);
      existing = await getAllItems();
    }

    const profile = await getKV('medicalProfile', defaultMedicalProfile());
    const settings = await getKV('settings', defaultSettings());
    const chats = await getKV('chatHistory', []);
    return { items: existing, profile, settings, chats };
  }

  async function clearVault() {
    await clearAllItems();
    const profile = defaultMedicalProfile();
    await setKV('medicalProfile', profile);
    await setKV('chatHistory', []);
    return { items: [], profile };
  }

  async function exportBackup() {
    const items = await getAllItems();
    const profile = await getKV('medicalProfile', defaultMedicalProfile());
    const settings = await getKV('settings', defaultSettings());
    // Strip API key from exported backup for safety
    const safeSettings = Object.assign({}, settings, { geminiApiKey: '' });
    return {
      app: 'HyperEyz',
      version: 1,
      exportedAt: new Date().toISOString(),
      items,
      medicalProfile: profile,
      settings: safeSettings
    };
  }

  async function importBackup(payload) {
    if (!payload || !Array.isArray(payload.items)) {
      throw new Error('Invalid HyperEyz backup file.');
    }
    await clearAllItems();
    for (const item of payload.items) {
      await saveItem(item);
    }
    if (payload.medicalProfile) {
      await setKV('medicalProfile', payload.medicalProfile);
    }
    return getAllItems();
  }

  global.HyperEyzDB = {
    initAndSeedIfEmpty,
    getAllItems,
    saveItem,
    deleteItem,
    getKV,
    setKV,
    defaultMedicalProfile,
    defaultSettings,
    clearVault,
    exportBackup,
    importBackup
  };
})(window);
