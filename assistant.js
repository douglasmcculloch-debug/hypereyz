(function (global) {
  'use strict';

  function buildSearchCorpus(item) {
    const ex = item.extracted || {};
    const parts = [
      item.title,
      item.category,
      item.sourceType,
      item.captureDevice,
      item.ocrText,
      item.notes,
      (item.tags || []).join(' '),
      Object.values(ex)
        .map((v) => (Array.isArray(v) ? v.join(' ') : typeof v === 'object' ? JSON.stringify(v) : String(v || '')))
        .join(' ')
    ];
    return parts.join(' ').toLowerCase();
  }

  function scoreItemForQuery(item, tokens, fullQuery) {
    const corpus = buildSearchCorpus(item);
    const titleLower = (item.title || '').toLowerCase();
    const catLower = (item.category || '').toLowerCase();
    const subLower = ((item.extracted && item.extracted.docSubType) || '').toLowerCase();
    let score = 0;

    if (corpus.includes(fullQuery)) score += 10;
    if (titleLower.includes(fullQuery)) score += 8;

    for (const tok of tokens) {
      if (tok.length < 2) continue;
      if (titleLower.includes(tok)) score += 5;
      if (subLower.includes(tok) || catLower.includes(tok)) score += 4;
      if ((item.tags || []).some((t) => t.toLowerCase().includes(tok))) score += 4;
      if (corpus.includes(tok)) score += 2;
    }
    return score;
  }

  function formatDaysBadge(dateStr) {
    const days = global.HyperEyzOCR.daysUntil(dateStr);
    if (days === null) return '';
    if (days < 0) return `Expired ${Math.abs(days)} days ago (${dateStr})`;
    if (days <= 90) return `Expiring soon: ${days} days left (${dateStr})`;
    return `${days} days left (${dateStr})`;
  }

  async function askGemini(question, items, profile, settings) {
    const apiKey = (settings.geminiApiKey || '').trim();
    const model = settings.geminiModel || 'gemini-3.5-flash';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const compactItems = items.filter((i) => !i.archived).map((i) => ({
      id: i.id,
      title: i.title,
      category: i.category,
      source: i.captureDevice || i.sourceType,
      tags: i.tags,
      extracted: i.extracted,
      notes: i.notes,
      ocrSnippet: (i.ocrText || '').slice(0, 320)
    }));

    const sysPrompt = `You are HyperEyz Life Assistant. Answer the user's question accurately and concisely using ONLY their saved visual vault items and medical profile below.
Today's date is ${new Date().toISOString().slice(0, 10)}.
Return JSON: {"answer": "clear concise response with bullet points where helpful", "sourceIds": ["matching item ids"]}
Medical Profile: ${JSON.stringify(profile)}
Vault Items: ${JSON.stringify(compactItems)}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: sysPrompt + '\n\nUser Question: ' + question }] }],
        generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
      })
    });
    if (!res.ok) throw new Error('Gemini API error ' + res.status);
    const data = await res.json();
    const txt = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = JSON.parse(txt.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    const sourceItems = (parsed.sourceIds || [])
      .map((id) => items.find((i) => i.id === id))
      .filter(Boolean);
    return {
      text: parsed.answer || 'Here is what I found in your vault.',
      sources: sourceItems,
      engine: 'Gemini AI'
    };
  }

  function answerLocally(question, items, profile) {
    const q = (question || '').trim();
    const lower = q.toLowerCase();
    const activeItems = items.filter((i) => !i.archived);
    const stopWords = new Set(['what', 'when', 'where', 'show', 'find', 'tell', 'about', 'does', 'have', 'with', 'from', 'that', 'this', 'your', 'mine', 'any', 'are', 'the', 'and', 'for', 'how', 'much', 'did']);
    const tokens = lower
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2 && !stopWords.has(t));

    // Intent 1: Expiring / Expiry audit
    if (/\b(expir|renew|outdated)/i.test(lower) && !/\bpassport\b/i.test(lower)) {
      const tracked = activeItems
        .map((i) => ({ item: i, days: global.HyperEyzOCR.daysUntil(i.extracted && i.extracted.expiryDate) }))
        .filter((x) => x.days !== null)
        .sort((a, b) => a.days - b.days);

      if (tracked.length === 0) {
        return {
          text: 'None of your saved items currently have an expiration date recorded.',
          sources: [],
          engine: 'Vault Search Engine'
        };
      }
      const lines = tracked.map(({ item, days }) => {
        const icon = days < 0 ? '🔴' : days <= 90 ? '🟠' : '🟢';
        return `${icon} **${item.title}** — ${formatDaysBadge(item.extracted.expiryDate)}`;
      });
      return {
        text: `Here is your expiration timeline across **${tracked.length}** tracked items:\n\n` + lines.join('\n'),
        sources: tracked.map((t) => t.item),
        engine: 'Vault Search Engine'
      };
    }

    // Intent 2: Medical / Medications / Pill bottles / Allergies / Emergency
    if (/\b(medicat|meds\b|pill|prescrip|rx\b|drug|dosage|allerg|emergenc|blood|doctor|medical|pharmac)/i.test(lower)) {
      const meds = activeItems.filter((i) => i.category === 'medical');
      const parts = [];
      if (/\b(emergenc|allerg|blood|insurance|profile|doctor|condition|medical)\b/i.test(lower)) {
        parts.push(
          `**Medical Profile Summary**\n` +
            `• **Emergency Contact:** ${profile.emergencyName || 'Not set'} ${profile.emergencyPhone ? `(${profile.emergencyPhone})` : ''}\n` +
            `• **Insurance:** ${profile.insuranceProvider || 'Not set'} ${profile.insuranceMemberId ? `— ID: \`${profile.insuranceMemberId}\`` : ''}\n` +
            `• **Allergies:** ${(profile.allergies && profile.allergies.length) ? profile.allergies.join(', ') : 'None listed'}\n` +
            `• **Conditions:** ${(profile.conditions && profile.conditions.length) ? profile.conditions.join(', ') : 'None listed'}`
        );
      }
      if (meds.length > 0) {
        const medLines = meds.map((m) => {
          const e = m.extracted || {};
          return `• **${e.medicationName || m.title}** ${e.dosage ? `(${e.dosage})` : ''} — ${e.instructions || 'See label'}${e.rxNumber ? ` • Rx #${e.rxNumber}` : ''}${e.pharmacy ? ` • ${e.pharmacy}` : ''}${e.refillsRemaining !== '' && e.refillsRemaining !== undefined ? ` • Refills: ${e.refillsRemaining}` : ''}`;
        });
        parts.push(`**Extracted Medications (${meds.length})**\n` + medLines.join('\n'));
      } else {
        parts.push('You have no pill bottles or prescriptions scanned yet. Snap a photo of a pill bottle and HyperEyz will extract it into your Medical tab automatically.');
      }
      return {
        text: parts.join('\n\n'),
        sources: meds,
        engine: 'Vault Search Engine'
      };
    }

    // Intent 3: Upcoming Events / Fairs / Flyers
    if (/\b(event|fair|flyer|concert|rodeo|festival|weekend|upcoming|calendar|plans)/i.test(lower)) {
      const events = activeItems.filter((i) => i.category === 'event');
      if (events.length === 0) {
        return {
          text: 'No saved flyers or possible events yet. Photograph any flyer or poster and HyperEyz will OCR it right into Possible Events.',
          sources: [],
          engine: 'Vault Search Engine'
        };
      }
      const evLines = events.map((ev) => {
        const e = ev.extracted || {};
        return `• **${e.eventName || ev.title}** — ${e.dateDisplay || e.eventDate || 'TBD'} • ${e.location || 'Location on flyer'}${e.price ? ` • ${e.price}` : ''}`;
      });
      return {
        text: `I found **${events.length}** saved event(s) in your Possible Events tab:\n\n` + evLines.join('\n'),
        sources: events,
        engine: 'Vault Search Engine'
      };
    }

    // Intent 4: Receipts / Spending / Food
    if (/\b(spend|spent|receipt|food|dinner|lunch|restaurant|cost|total|expense|pizza)/i.test(lower)) {
      const receipts = activeItems.filter((i) => i.category === 'receipt');
      if (receipts.length === 0) {
        return {
          text: 'No receipts or food captures found yet.',
          sources: [],
          engine: 'Vault Search Engine'
        };
      }
      const total = receipts.reduce((sum, r) => sum + (Number(r.extracted && r.extracted.totalAmount) || 0), 0);
      const rLines = receipts.map((r) => {
        const e = r.extracted || {};
        return `• **${e.merchant || r.title}** — $${(Number(e.totalAmount) || 0).toFixed(2)} (${e.receiptDate || 'Recent'})`;
      });
      return {
        text: `You have **${receipts.length}** receipt/food capture(s) totaling **$${total.toFixed(2)}**:\n\n` + rLines.join('\n'),
        sources: receipts,
        engine: 'Vault Search Engine'
      };
    }

    // Intent 5: General full-vault semantic/keyword search (e.g. "Passport", "Subaru", "Paint", "Hockey", "152700797")
    const scored = activeItems
      .map((item) => ({ item, score: scoreItemForQuery(item, tokens.length ? tokens : [lower], lower) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    if (scored.length > 0) {
      const top = scored.slice(0, 5).map((s) => s.item);
      const summaries = top.map((item) => {
        const e = item.extracted || {};
        if (item.category === 'document') {
          return `• **${item.title}** (${e.docSubType || 'Document'})\n  ${e.documentNumber ? `ID/No: \`${e.documentNumber}\` • ` : ''}${e.issuer ? `${e.issuer} • ` : ''}${e.expiryDate ? formatDaysBadge(e.expiryDate) : e.summary || ''}`;
        }
        if (item.category === 'medical') {
          return `• **${item.title}** (Medical)\n  ${e.instructions || ''} ${e.rxNumber ? `• Rx #${e.rxNumber}` : ''} ${e.pharmacy ? `• ${e.pharmacy}` : ''}`;
        }
        if (item.category === 'event') {
          return `• **${item.title}** (Possible Event)\n  ${e.dateDisplay || e.eventDate || ''} • ${e.location || ''}`;
        }
        if (item.category === 'receipt') {
          return `• **${item.title}** (Receipt)\n  Total: $${(Number(e.totalAmount) || 0).toFixed(2)} • ${e.receiptDate || ''}`;
        }
        return `• **${item.title}** (Memo)\n  ${(item.ocrText || item.notes || '').slice(0, 120)}`;
      });

      return {
        text: `I found **${top.length}** matching item${top.length > 1 ? 's' : ''} in your HyperEyz vault:\n\n` + summaries.join('\n\n'),
        sources: top,
        engine: 'Vault Search Engine'
      };
    }

    // Overview fallback
    return {
      text: `I searched all **${activeItems.length}** items in your vault and your Medical Profile, but didn't find a direct match for "${q}".\n\nTry asking about:\n• **"Passport"** or **"What's expiring soon?"**\n• **"My medications"** or **"Emergency info & allergies"**\n• **"Upcoming fairs or events"**\n• **"How much did I spend on receipts?"**`,
      sources: [],
      engine: 'Vault Search Engine'
    };
  }

  async function ask(question, items, profile, settings) {
    if (settings && settings.aiMode === 'gemini' && settings.geminiApiKey) {
      try {
        return await askGemini(question, items, profile, settings);
      } catch (err) {
        console.warn('Gemini Assistant fallback to local engine:', err);
      }
    }
    return answerLocally(question, items, profile);
  }

  global.HyperEyzAssistant = { ask };
})(window);
