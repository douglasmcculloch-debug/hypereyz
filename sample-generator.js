(function (global) {
  'use strict';

  function createCanvas(w, h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }

  function roundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function generatePillBottleImage(variant) {
    const isAmox = variant === 'amoxicillin';
    const canvas = createCanvas(760, 520);
    const ctx = canvas.getContext('2d');

    // Warm tabletop background
    const bg = ctx.createLinearGradient(0, 0, 760, 520);
    bg.addColorStop(0, '#d8d0c3');
    bg.addColorStop(1, '#b8ae9e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 760, 520);

    // Amber pill bottle silhouette on left & right edges
    const bottleGrad = ctx.createLinearGradient(70, 0, 690, 0);
    bottleGrad.addColorStop(0, '#78350f');
    bottleGrad.addColorStop(0.12, '#b45309');
    bottleGrad.addColorStop(0.88, '#b45309');
    bottleGrad.addColorStop(1, '#78350f');
    roundedRect(ctx, 70, 65, 620, 425, 28);
    ctx.fillStyle = bottleGrad;
    ctx.fill();

    // White bottle cap
    roundedRect(ctx, 130, 14, 500, 62, 12);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Crisp white pharmacy label (high contrast for real Tesseract OCR!)
    roundedRect(ctx, 112, 92, 536, 378, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    // Top pharmacy banner
    ctx.fillStyle = isAmox ? '#b91c1c' : '#1d4ed8';
    ctx.fillRect(112, 92, 536, 54);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText(isAmox ? 'CVS PHARMACY #0412' : 'VALLEY CARE PHARMACY', 136, 128);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 21px Arial, sans-serif';
    ctx.fillText(isAmox ? 'RX# 7731098' : 'RX# 4829104', 136, 180);
    ctx.font = '18px Arial, sans-serif';
    ctx.fillStyle = '#374151';
    ctx.fillText(isAmox ? 'FILLED: 12/20/2026' : 'FILLED: 12/10/2026', 440, 180);

    // Patient
    ctx.fillStyle = '#111827';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText('PATIENT: ALEX MORGAN', 136, 212);

    // Drug name & strength (large clear font for OCR)
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 28px Arial, sans-serif';
    ctx.fillText(isAmox ? 'AMOXICILLIN 500 MG CAPSULES' : 'LISINOPRIL 10 MG TABLETS', 136, 256);

    // Directions
    ctx.fillStyle = '#1f2937';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText(
      isAmox
        ? 'Take 1 capsule by mouth every 8 hours'
        : 'Take 1 tablet by mouth once daily',
      136,
      294
    );
    ctx.font = '19px Arial, sans-serif';
    ctx.fillText(
      isAmox ? 'for 10 days with food.' : 'for blood pressure.',
      136,
      322
    );

    // Prescriber & Qty
    ctx.fillStyle = '#334155';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText(isAmox ? 'DR. MARCUS CHEN, MD' : 'DR. ELENA VANCE, MD', 136, 362);
    ctx.fillText(isAmox ? 'QTY: 30   REFILLS: 0' : 'QTY: 30   REFILLS: 3', 136, 392);
    ctx.fillText(isAmox ? 'EXP: 08/30/2027' : 'EXP: 11/15/2027', 440, 392);

    // Yellow warning strip
    ctx.fillStyle = '#fef08a';
    ctx.fillRect(112, 416, 536, 54);
    ctx.fillStyle = '#713f12';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillText(
      isAmox
        ? 'WARNING: Finish all medication. Take with meals.'
        : 'WARNING: May cause dizziness. Avoid potassium salt.',
      132,
      449
    );

    return canvas.toDataURL('image/png');
  }

  function generateFairFlyerImage(variant) {
    const isAutumn = variant === 'autumn';
    const canvas = createCanvas(720, 900);
    const ctx = canvas.getContext('2d');

    // Wood telephone pole background
    ctx.fillStyle = '#6b5344';
    ctx.fillRect(0, 0, 720, 900);
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.04)';
      ctx.fillRect(i * 42, 0, 22, 900);
    }

    // Flyer paper pinned to pole
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 24;
    ctx.fillStyle = isAutumn ? '#fff7ed' : '#fefce8';
    ctx.fillRect(54, 46, 612, 808);
    ctx.restore();

    // Staples at corners
    ctx.fillStyle = '#64748b';
    ctx.fillRect(72, 62, 24, 5);
    ctx.fillRect(624, 62, 24, 5);

    // Bold top header
    ctx.fillStyle = isAutumn ? '#9a3412' : '#1e3a8a';
    ctx.fillRect(54, 46, 612, 165);

    ctx.fillStyle = '#fde047';
    ctx.textAlign = 'center';
    ctx.font = 'bold 42px Arial, sans-serif';
    ctx.fillText(isAutumn ? 'RIVERSIDE HARVEST' : 'GOSHEN STAMPEDE', 360, 114);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px Arial, sans-serif';
    ctx.fillText(isAutumn ? 'AUTUMN TOWN FAIR' : 'SUMMER COUNTY FAIR', 360, 162);

    // Date highlight ribbon (high-contrast dark ink on warm ribbon for crisp OCR)
    ctx.fillStyle = isAutumn ? '#fde047' : '#fee2e2';
    ctx.fillRect(88, 232, 544, 78);
    ctx.fillStyle = isAutumn ? '#7c2d12' : '#991b1b';
    ctx.font = 'bold 31px Arial, sans-serif';
    ctx.fillText(isAutumn ? 'OCTOBER 16, 17, 18, 2027' : 'JUNE 12, 13, 14, 2027', 360, 282);

    // Decorative graphic band
    ctx.fillStyle = isAutumn ? '#fed7aa' : '#dbeafe';
    ctx.fillRect(88, 336, 544, 148);
    ctx.fillStyle = isAutumn ? '#7c2d12' : '#1e40af';
    ctx.font = 'bold 28px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'LIVE BLUEGRASS & CIDER PRESS' : '3-DAY MUSIC FESTIVAL & RODEO',
      360,
      392
    );
    ctx.font = 'bold 23px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'CRAFT VENDORS  |  FOOD TRUCKS  |  HAYRIDES' : 'CARNIVAL RIDES  |  BBQ  |  FIREWORKS',
      360,
      442
    );

    // Clean OCR-friendly details block
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 25px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'HOURS: 10:00 AM - 8:00 PM' : 'FRIDAY 4:00 PM - 10:00 PM',
      360,
      544
    );
    ctx.font = '23px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'SAT & SUN: 9:00 AM - 7:00 PM' : 'SAT & SUN 11:00 AM - 10:00 PM',
      360,
      584
    );

    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 25px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'LOCATION: RIVERSIDE TOWN GREEN' : 'LOCATION: GOSHEN FAIRGROUNDS',
      360,
      646
    );
    ctx.font = '22px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? '42 MAIN STREET, RIVERSIDE' : '116 OLD MIDDLE ST, GOSHEN',
      360,
      682
    );

    ctx.fillStyle = isAutumn ? '#15803d' : '#b91c1c';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText(
      isAutumn ? 'FREE ADMISSION - ALL AGES' : 'ADMISSION: $15  |  KIDS UNDER 12 FREE',
      360,
      746
    );

    ctx.fillStyle = '#1d4ed8';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText(isAutumn ? 'WWW.RIVERSIDEFAIR.COM' : 'WWW.GOSHENSTAMPEDE.COM', 360, 804);

    ctx.textAlign = 'left';
    return canvas.toDataURL('image/png');
  }

  function generatePassportImage() {
    const canvas = createCanvas(760, 500);
    const ctx = canvas.getContext('2d');

    // Subtle guilloche-style passport background
    const bg = ctx.createLinearGradient(0, 0, 760, 500);
    bg.addColorStop(0, '#eef2f7');
    bg.addColorStop(0.5, '#e2e8f0');
    bg.addColorStop(1, '#dbeafe');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 760, 500);

    // Header band
    ctx.fillStyle = '#1e3a5f';
    ctx.fillRect(0, 0, 760, 74);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText('PASSPORT   •   UNITED STATES OF AMERICA', 36, 47);

    // Stylized silhouette portrait box
    roundedRect(ctx, 36, 104, 172, 218, 8);
    ctx.fillStyle = '#cbd5e1';
    ctx.fill();
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.arc(122, 182, 38, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(122, 282, 62, 48, 0, Math.PI, 0);
    ctx.fill();

    // Passport metadata
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 14px Arial, sans-serif';
    ctx.fillText('PASSPORT NO.', 242, 124);
    ctx.fillText('SURNAME', 242, 184);
    ctx.fillText('GIVEN NAMES', 242, 242);
    ctx.fillText('DATE OF BIRTH', 242, 300);
    ctx.fillText('DATE OF EXPIRATION', 475, 300);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText('C88412095', 242, 152);
    ctx.fillText('MORGAN', 242, 212);
    ctx.fillText('ALEXANDER J.', 242, 270);
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText('1984-05-14', 242, 328);
    ctx.fillStyle = '#166534';
    ctx.fillText('2034-05-01', 475, 328);

    // MRZ strip
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(24, 388, 712, 86);
    ctx.fillStyle = '#1e293b';
    ctx.font = 'bold 21px "Courier New", monospace';
    ctx.fillText('P<USAMORGAN<<ALEXANDER<J<<<<<<<<<<<<<<<<<<<<', 40, 424);
    ctx.fillText('C884120954USA8405142M3405019<<<<<<<<<<<<<<04', 40, 456);

    return canvas.toDataURL('image/png');
  }

  function generateInsuranceCardImage() {
    const canvas = createCanvas(760, 480);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, 760, 480);

    roundedRect(ctx, 32, 28, 696, 424, 20);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Header
    roundedRect(ctx, 32, 28, 696, 86, 20);
    ctx.fillStyle = '#0f766e';
    ctx.fill();
    ctx.fillRect(32, 82, 696, 32);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 30px Arial, sans-serif';
    ctx.fillText('BLUEHORIZON AUTO INSURANCE', 62, 82);

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 17px Arial, sans-serif';
    ctx.fillText('INSURED DRIVER: ALEX MORGAN', 62, 162);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText('POLICY NO: BHZ-904821-AUTO', 62, 208);

    ctx.font = '22px Arial, sans-serif';
    ctx.fillStyle = '#1e293b';
    ctx.fillText('VEHICLE: 2024 SUBARU OUTBACK', 62, 260);
    ctx.fillText('EFFECTIVE: 02/15/2026', 62, 310);

    ctx.fillStyle = '#b45309';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText('EXPIRATION DATE: 02/15/2027', 62, 364);

    ctx.fillStyle = '#475569';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText('24/7 CLAIMS: 1-800-555-0194  |  NAIC: 29418', 62, 418);

    return canvas.toDataURL('image/png');
  }

  function generateReceiptImage() {
    const canvas = createCanvas(640, 820);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#d6d3d1';
    ctx.fillRect(0, 0, 640, 820);

    // Thermal paper
    ctx.fillStyle = '#fafaf9';
    ctx.fillRect(70, 36, 500, 748);

    ctx.fillStyle = '#1c1917';
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px "Courier New", monospace';
    ctx.fillText('HARBOR OAK BISTRO', 320, 102);
    ctx.font = '19px "Courier New", monospace';
    ctx.fillText('128 WATERFRONT WAY', 320, 136);
    ctx.fillText('DATE: 2026-12-18   19:42', 320, 174);
    ctx.fillText('--------------------------------', 320, 212);

    ctx.textAlign = 'left';
    ctx.font = '21px "Courier New", monospace';
    ctx.fillText('1 WOOD-FIRED PIZZA      $18.50', 108, 264);
    ctx.fillText('1 GARLIC FLATBREAD      $14.00', 108, 308);
    ctx.fillText('2 SPARKLING WATER        $9.00', 108, 352);
    ctx.fillText('--------------------------------', 108, 404);
    ctx.fillText('SUBTOTAL                $41.50', 108, 454);
    ctx.fillText('TAX                      $2.91', 108, 496);
    ctx.font = 'bold 26px "Courier New", monospace';
    ctx.fillText('TOTAL                   $44.41', 108, 554);

    ctx.font = '20px "Courier New", monospace';
    ctx.fillText('PAYMENT: VISA ****4412', 108, 616);
    ctx.fillText('ORDER #88412 - DINNER ORDER', 108, 656);
    ctx.textAlign = 'center';
    ctx.fillText('THANK YOU FOR DINING WITH US!', 320, 728);
    ctx.textAlign = 'left';

    return canvas.toDataURL('image/png');
  }

  function generateRegistrationImage() {
    const canvas = createCanvas(680, 780);
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 680, 780);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 680, 92);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 26px Arial, sans-serif';
    ctx.fillText('YOUTH HOCKEY REGISTRATION CONFIRMATION', 36, 56);

    ctx.fillStyle = '#475569';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText('Date of Registration: Jun 01, 2026', 44, 144);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText('Member Details', 44, 204);

    ctx.font = '20px Arial, sans-serif';
    ctx.fillStyle = '#334155';
    ctx.fillText('Legal Name: SAM MORGAN', 44, 250);
    ctx.fillStyle = '#1d4ed8';
    ctx.font = 'bold 22px Arial, sans-serif';
    ctx.fillText('Confirmation Number: 152700797MOR', 44, 294);
    ctx.fillStyle = '#334155';
    ctx.font = '20px Arial, sans-serif';
    ctx.fillText('Type: Player / Youth League', 44, 338);
    ctx.fillText('Affiliate: State Hockey Conference', 44, 382);

    roundedRect(ctx, 44, 430, 310, 56, 8);
    ctx.fillStyle = '#dc2626';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 20px Arial, sans-serif';
    ctx.fillText('View & Print Confirmation', 76, 465);

    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 24px Arial, sans-serif';
    ctx.fillText('Total Paid Amount: $72.00', 44, 562);
    ctx.font = '19px Arial, sans-serif';
    ctx.fillStyle = '#475569';
    ctx.fillText('League Fee: $61.00   |   Affiliate Fee: $11.00', 44, 602);
    ctx.fillText('Valid through: 2027-08-31', 44, 646);

    return canvas.toDataURL('image/png');
  }

  global.HyperEyzSamples = {
    generatePillBottleImage,
    generateFairFlyerImage,
    generatePassportImage,
    generateInsuranceCardImage,
    generateReceiptImage,
    generateRegistrationImage
  };
})(window);
