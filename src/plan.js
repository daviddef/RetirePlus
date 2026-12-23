// ---- Bank statement reader (runs in the browser only; nothing is uploaded or saved) ----
const STMT = (() => {
  const MON = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  const MONEY = /^(?:[-+]?\$?\s?[-+]?[\d,]+\.\d{2}(?:\s?(?:CR|DR))?|\(\$?[\d,]+\.\d{2}\))$/i;
  const DATE_AT_START = /^(\d{1,2}\s+[A-Za-z]{3}[a-z]*\s+\d{2,4}|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}-\d{2}-\d{2})\b\s*(.*)$/;

  const yr4 = (y) => (y < 100 ? 2000 + y : y);
  const mkDate = (y, m, d) => {
    if (!(m >= 0 && m < 12 && d >= 1 && d <= 31)) return null;
    const t = Date.UTC(yr4(y), m, d);
    return isNaN(t) ? null : t;
  };
  const parseDate = (txt) => {
    const t = String(txt || '').trim();
    let m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})$/);
    if (m && MON[m[2].toLowerCase()] !== undefined) return mkDate(+m[3], MON[m[2].toLowerCase()], +m[1]);
    m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return mkDate(+m[1], +m[2] - 1, +m[3]);
    m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
    if (m) return mkDate(+m[3], +m[2] - 1, +m[1]); // Australian day-first
    return null;
  };
  const parseMoney = (txt) => {
    let t = String(txt == null ? '' : txt).trim();
    if (!t) return null;
    let neg = false;
    if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
    if (/DR$/i.test(t)) { neg = true; t = t.replace(/\s?DR$/i, ''); }
    t = t.replace(/\s?CR$/i, '');
    if (/-/.test(t)) neg = !neg ? true : neg;
    t = t.replace(/[$\s,\-+]/g, '');
    if (!/^\d+(\.\d+)?$/.test(t)) return null;
    const v = parseFloat(t);
    return neg ? -v : v;
  };

  // ---- text (copied from a PDF, or rebuilt from one) ----
  const SHORT_DATE = /^(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b\s*(.*)$/i;
  const MS_D = 86400000;
  const shortDate = (dd, mon, ctx) => {
    const m = MON[mon.toLowerCase()]; const ey = new Date(ctx.e).getUTCFullYear();
    for (const y of [ey, ey - 1]) { const t = mkDate(y, m, +dd); if (t != null && t <= ctx.e + 2 * MS_D && t >= ctx.s - 45 * MS_D) return t; }
    return mkDate(ey, m, +dd);
  };
  const looksDeposit = (desc) => /\b(SALARY|PAYROLL|WAGES|DEPOSIT|REFUND|REVERSAL|CENTRELINK|DIVIDEND|INTEREST PAID)\b|\bFROM\b/i.test(desc) && !/\bTO\b/i.test(desc);
  const parseText = (text) => {
    const src = String(text || '');
    const per = src.match(/(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})\s+to\s+(\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/i);
    const ctx = per && parseDate(per[1]) != null && parseDate(per[2]) != null ? { s: parseDate(per[1]), e: parseDate(per[2]) } : null;
    const out = []; let prevBal = null; let skipped = 0; let pendingFee = false;
    src.split(/\r?\n/).forEach((raw) => {
      const line = raw.replace(/\s+/g, ' ').trim();
      if (!line) return;
      let d = null, rest = '';
      const m = line.match(DATE_AT_START);
      if (m) { d = parseDate(m[1]); rest = m[2]; }
      else if (ctx) { const sm = line.match(SHORT_DATE); if (sm) { d = shortDate(sm[1], sm[2], ctx); rest = sm[3]; } }
      if (d == null) {
        const b = line.match(/^(?:brought forward|opening balance)\s+([-+]?\$?[\d,]+\.\d{2})$/i);
        if (b) { prevBal = parseMoney(b[1]); return; }
        const fm = line.match(/^(?:INC(?:LUDING)?\s+)?O\/S FEE\s+([-+]?\$?[\d,]+\.\d{2})$/i) || (pendingFee ? line.match(/^(?:FEE\s+)?([-+]?\$?[\d,]+\.\d{2})$/i) : null);
        if (fm && out.length) { out[out.length - 1].fee = Math.abs(parseMoney(fm[1])); pendingFee = false; }
        return;
      }
      const toks = rest.split(' ');
      const money = [];
      while (toks.length && MONEY.test(toks[toks.length - 1]) && money.length < 3) money.unshift(toks.pop());
      let desc = toks.join(' ').trim();
      if (!money.length) return;
      pendingFee = false;
      const osm = desc.match(/\s+INC(?:LUDING)?\s+O\/S(?:\s+FEE)?$/i);
      if (osm) { desc = desc.slice(0, osm.index).trim(); pendingFee = true; }
      if (/^(brought forward|opening balance|closing balance|balance)$/i.test(desc) || !desc) {
        if (money.length === 1) prevBal = parseMoney(money[0]);
        return;
      }
      const rawAmt = money[money.length >= 2 ? money.length - 2 : 0];
      let amt = parseMoney(rawAmt);
      let bal = money.length >= 2 ? parseMoney(money[money.length - 1]) : null;
      if (amt == null) { skipped++; return; }
      if (/^\+/.test(rawAmt)) amt = Math.abs(amt);
      else if (money.length === 1 && !/^[-(]/.test(rawAmt) && !/(CR|DR)$/i.test(rawAmt) && amt > 0) amt = looksDeposit(desc) ? amt : -amt;
      if (bal != null && prevBal != null) {
        const delta = Math.round((bal - prevBal) * 100) / 100;
        if (Math.abs(Math.abs(delta) - Math.abs(amt)) < 0.005 && delta !== 0) amt = delta;
      }
      if (bal != null) prevBal = bal;
      out.push({ d, desc, amt, bal });
    });
    return { txns: out, skipped };
  };

  // rebuild text lines from the positioned pieces of a PDF, tagging amounts as money out (-) or money in (+) by their column
  const pdfLines = (pages) => {
    const lines = []; let cols = null;
    pages.forEach((items) => {
      const its = items.filter((i) => i.s && String(i.s).trim());
      const find = (re) => its.find((i) => re.test(String(i.s).trim()));
      const wd = find(/^(withdrawals?|debits?|money out|paid out)(\s*\(\$\))?$/i), dp = find(/^(deposits?|credits?|money in|paid in)(\s*\(\$\))?$/i), bl = find(/^balance(\s*\(\$\))?$/i);
      if (wd && dp) cols = { wd: wd.x + wd.w, dp: dp.x + dp.w, bl: bl ? bl.x + bl.w : null };
      const sorted = its.slice().sort((a, b) => b.y - a.y || a.x - b.x);
      let line = [], ly = null;
      const flush = () => {
        if (!line.length) return;
        line.sort((a, b) => a.x - b.x);
        lines.push(line.map((it) => {
          const t = String(it.s).trim();
          if (cols && MONEY.test(t) && !/^[-+(]/.test(t) && !/(CR|DR)$/i.test(t)) {
            const r = it.x + it.w; const dd = [['wd', Math.abs(r - cols.wd)], ['dp', Math.abs(r - cols.dp)]];
            if (cols.bl != null) dd.push(['bl', Math.abs(r - cols.bl)]);
            dd.sort((a, b) => a[1] - b[1]);
            return dd[0][0] === 'wd' ? '-' + t : dd[0][0] === 'dp' ? '+' + t : t;
          }
          return t;
        }).join('  '));
        line = [];
      };
      sorted.forEach((it) => { if (ly === null || Math.abs(it.y - ly) > 2.5) { flush(); ly = it.y; } line.push(it); });
      flush();
    });
    return lines.join('\n');
  };

  // ---- CSV ----
  const splitCsv = (text) => {
    const first = String(text).split(/\r?\n/).find((l) => l.trim()) || '';
    const cnt = (ch) => (first.match(new RegExp('\\' + ch, 'g')) || []).length;
    const delim = cnt('\t') > 0 ? '\t' : cnt(';') > cnt(',') ? ';' : ',';
    const rows = []; let row = [], cur = '', q = false;
    const s = String(text).replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === delim) { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
      else cur += c;
    }
    row.push(cur); if (row.some((x) => x.trim())) rows.push(row);
    return rows;
  };
  const parseCsv = (text) => {
    const rows = splitCsv(text); if (rows.length < 2) return { txns: [], skipped: 0 };
    const isHeader = (r) => r.some((c) => /[a-z]/i.test(c)) && !r.some((c) => parseDate(c) != null);
    let head = null, start = 0;
    if (isHeader(rows[0])) { head = rows[0].map((c) => c.trim().toLowerCase()); start = 1; }
    const find = (re) => (head ? head.findIndex((h) => re.test(h)) : -1);
    const sample = rows.slice(start, start + 12);
    let iDate = find(/date/); if (iDate < 0) iDate = (rows[start] || []).findIndex((c) => parseDate(c) != null);
    if (iDate < 0) return { txns: [], skipped: 0 };
    let iDebit = find(/debit|withdraw|money out|paid out/), iCredit = find(/credit|deposit|money in|paid in/);
    let iAmt = find(/^(amount|value|transaction amount)/); let iBal = find(/balance/);
    let iDesc = find(/desc|narrat|detail|particular|memo|payee|merchant|reference|transaction$/);
    const numericCols = (rows[start] || []).map((c, i) => i).filter((i) => i !== iDate && parseMoney((rows[start] || [])[i]) != null && /[\d]/.test((rows[start] || [])[i]));
    if (iDesc < 0) {
      let best = -1, bl = 0;
      (rows[start] || []).forEach((c, i) => { if (i !== iDate && parseMoney(c) == null && c.trim().length > bl) { bl = c.trim().length; best = i; } });
      iDesc = best;
    }
    if (iAmt < 0 && iDebit < 0 && iCredit < 0) {
      const nums = numericCols.filter((i) => i !== iDesc);
      iAmt = nums.length ? nums[0] : -1;
      if (iBal < 0 && nums.length > 1) iBal = nums[nums.length - 1];
    }
    if (iDesc < 0) return { txns: [], skipped: 0 };
    const out = []; let skipped = 0;
    rows.slice(start).forEach((r) => {
      const d = parseDate(r[iDate]); if (d == null) { skipped++; return; }
      let amt = null;
      if (iAmt >= 0) amt = parseMoney(r[iAmt]);
      else {
        const dv = iDebit >= 0 ? parseMoney(r[iDebit]) : null, cv = iCredit >= 0 ? parseMoney(r[iCredit]) : null;
        if (dv != null || cv != null) amt = (cv != null ? Math.abs(cv) : 0) - (dv != null ? Math.abs(dv) : 0);
      }
      if (amt == null || amt === 0) { if (amt == null) skipped++; return; }
      out.push({ d, desc: String(r[iDesc] || '').replace(/\s+/g, ' ').trim(), amt, bal: iBal >= 0 ? parseMoney(r[iBal]) : null });
    });
    return { txns: out, skipped };
  };

  // PayPal activity CSV: keep real merchant payments, drop the funding and conversion plumbing,
  // and use the matching currency-conversion line to get what really left the account in AUD
  const parsePaypal = (text) => {
    const rows = splitCsv(text); if (rows.length < 2) return null;
    const head = rows[0].map((c) => c.trim().toLowerCase().replace(/^\ufeff/, ''));
    const ix = (n) => head.indexOf(n);
    const iD = ix('date'), iT = ix('time'), iN = ix('name'), iTy = ix('type'), iSt = ix('status'), iCu = ix('currency'), iAm = ix('amount');
    if (ix('transaction id') < 0 || ix('exchange rate') < 0 || iD < 0 || iN < 0 || iTy < 0 || iAm < 0 || iCu < 0) return null;
    const body = rows.slice(1).filter((r) => r.length >= head.length - 2);
    const key = (r) => r[iD] + '|' + (iT >= 0 ? r[iT] : '');
    const negAud = {}, posAud = {};
    body.forEach((r) => {
      if (/currency conversion/i.test(r[iTy]) && r[iCu] === 'AUD') { const v = parseMoney(r[iAm]); if (v == null) return; if (v < 0) negAud[key(r)] = -v; else posAud[key(r)] = v; }
    });
    const out = []; let skipped = 0;
    body.forEach((r) => {
      const name = String(r[iN] || '').replace(/\s+/g, ' ').trim(), ty = String(r[iTy] || '');
      if (!name || !/payment/i.test(ty)) return;
      if (iSt >= 0 && !/completed/i.test(r[iSt] || '')) return;
      const d = parseDate(r[iD]), amt = parseMoney(r[iAm]);
      if (d == null || amt == null || amt === 0) { skipped++; return; }
      const refund = /refund/i.test(ty);
      if (!refund && amt > 0) return;
      let aud = Math.abs(amt);
      if (r[iCu] !== 'AUD') aud = (amt < 0 ? negAud[key(r)] : posAud[key(r)]) || Math.abs(amt) / 0.65;
      out.push({ d, desc: name, amt: amt < 0 ? -aud : aud, bal: null, pp: true });
    });
    return { txns: out, skipped, paypal: true };
  };
  // a bank line that only says PayPal is replaced by the PayPal payment with the same amount a few days either side
  const ppDedupe = (txns) => {
    const pp = txns.filter((x) => x.pp && x.amt < 0), bank = txns.filter((x) => !x.pp && x.amt < 0 && /PAYPAL/i.test(x.desc));
    if (!pp.length || !bank.length) return { txns, removed: 0 };
    const used = new Set();
    pp.forEach((x) => { const b = bank.find((y) => !used.has(y) && Math.abs(y.amt - x.amt) < 0.015 && Math.abs(y.d - x.d) <= 4 * 864e5); if (b) used.add(b); });
    return { txns: txns.filter((x) => !used.has(x)), removed: used.size };
  };

  const parse = (text) => {
    const t = String(text || '');
    { const pq = parsePaypal(t); if (pq && pq.txns.length) { pq.txns.sort((x, y) => x.d - y.d); return pq; } }
    const lines = t.split(/\r?\n/).filter((l) => l.trim());
    const commas = lines.slice(0, 5).filter((l) => (l.match(/,/g) || []).length >= 2 || l.includes('\t') || (l.match(/;/g) || []).length >= 2).length;
    let a = commas >= 2 ? parseCsv(t) : { txns: [] };
    if (!a.txns.length) a = parseText(t);
    if (!a.txns.length && commas < 2) a = parseCsv(t);
    a.txns.sort((x, y) => x.d - y.d);
    return a;
  };
  // merge a second statement without doubling up the overlap
  const merge = (a, b) => {
    const seen = new Set(); const out = [];
    a.concat(b).forEach((x) => { const k = [x.d, x.desc, x.amt, x.bal].join('|'); if (!seen.has(k)) { seen.add(k); out.push(x); } });
    return out.sort((x, y) => x.d - y.d);
  };

  // ---- merchant clean-up and rules ----
  const clean = (desc) => {
    let s = String(desc || '').toUpperCase().replace(/\s+/g, ' ').trim();
    s = s.replace(/\b[\d,]+(?:\.\d+)?\s(JPY|USD|EUR|GBP|NZD|SGD|THB|HKD|CAD|AUD|CNY|IDR|FJD|VND|INR|KRW)\b/g, ' ').trim();
    s = s.replace(/^(VISA DEBIT PURCHASE CARD|VISA PURCHASE|VISA DEBIT|EFTPOS|DEBIT CARD PURCHASE|CARD PURCHASE|PURCHASE|ANZ MOBILE BANKING PAYMENT|ANZ INTERNET BANKING PAYMENT)\s+(\d{4}\s+)?/, '');
    s = s.replace(/^(SQ|SP|PAYPAL|ZLR|TST|PP|PPS|EZI|EZ|LS|IZ)\s?\*\s?/, '').replace(/^SP\s+/, '');
    if (s.includes('*')) { const p = s.split('*')[0].trim(); if (p.length >= 3) s = p; }
    s = s.replace(/#\d+/g, ' ').replace(/\b[A-Z]?\d{4,}[A-Z0-9]*\b/g, ' ').replace(/\b(CARD|VALUE DATE|AUS|AU|AUSTRALIA|PTY|LTD|INC\.?|LIMITED|PTE)\b\.?/g, ' ');
    s = s.replace(/[^A-Z0-9&'.\/\- ]/g, ' ').replace(/\s+/g, ' ').trim();
    s = s.replace(/^WWW\./, '').replace(/[.\-\/ ]+$/, '').trim();
    return s || String(desc || '').trim().toUpperCase();
  };
  const pretty = (s) => s.toLowerCase().replace(/(^|[\s\/\-])([a-z])/g, (m, a, b) => a + b.toUpperCase());

  // [pattern, label, category, note]  category: plan groups home loans kids cars ess indiv subs | xfer save inc fee tax
  const RULES = [
    [/ROUND ?UP/, 'Round-ups', 'save'],
    [/^(TRANSFER (FROM|TO)|INTERNAL TRANSFER|FUNDS TRANSFER|TFR |OSKO|PAYMENT (TO|FROM) (SAVINGS|ACCOUNT)|TRANSFER$)|\bFUNDS TFER\b/, 'Moved between accounts', 'xfer'],
    [/PAYMENT REVERSAL|PAYMENT REVERSED|DISHONOURED PAYMENT|REVERSAL OF PAYMENT/, 'Payment reversed (not spending)', 'xfer'],
    [/\b(MONTHLY ACCOUNT FEE|ACCOUNT KEEPING|ACCOUNT FEE|SERVICE FEE|OVERDRAWN|OVERDRAW|DISHONOUR|FOREIGN (CURRENCY |TRANSACTION|CONV)|INTERNATIONAL (TRANSACTION|PURCHASE|FEE)|ATM FEE|UNPAID (PAYMENT )?FEE|PAYMENT FEE|EXCEEDING AVAILABLE|O\/S FEE|OVERSEAS (TRANSACTION|ATM|FEE)|LATE (PAYMENT )?FEE|CARD FEE|ANNUAL FEE|INTEREST CHARGE|ADMIN FEE|CASH ADVANCE FEE|EXCESS INTEREST|CREDIT (CARD )?FEE|PAYMENT HANDLING FEE|HANDLING FEE|INTEREST CHARGED|INTEREST CHARGES)\b/, 'Bank fees and interest', 'fee'],
    [/\bATO\b|AUSTRALIAN TAXATION|TAX OFFICE/, 'Tax Office', 'tax'],
    [/\b(WOOLWORTHS|WW|WW METRO|COLES|ALDI|IGA|HARRIS FARM|COSTCO|FOODWORKS|FRUIT|BUTCHER|SEAFOOD|DELI)\b/, 'Groceries', 'ess'],
    [/\b(DAN MURPHY|BWS|LIQUORLAND|FIRST CHOICE LIQUOR|VINTAGE CELLARS|WINE)\b/, 'Bottle shop', 'ess'],
    [/\b(UBER ?EATS|DOORDASH|MENULOG|MCDONALDS?|KFC|HUNGRY JACK|SUBWAY|DOMINOS?|PIZZA|CAFE|COFFEE|ESPRES|RESTAURANT|BAKERY|SUSHI|BURGER|KEBAB|THAI|PUB\b|TAVERN|HOTEL|BAR\b|7-?ELEVEN CAFE|GUZMAN|NANDOS?|BOOST JUICE|GLORIA JEAN|STARBUCKS)\b/, 'Eating out', 'ess'],
    [/\b(BP|SHELL|AMPOL|CALTEX|7-?ELEVEN|SEVEN-?ELEVEN|UNITED PETROLEUM|PUMA ENERGY|LIBERTY OIL|COLES EXPRESS|EG AMPOL|METRO PETROLEUM)\b/, 'Fuel', 'cars'],
    [/\b(LINKT|TRANSURBAN|ETOLL|E-?TOLL|GO VIA|TOLL)\b/, 'Tolls', 'cars'],
    [/\b(TRANSPORT AND MAIN ROADS|SERVICE NSW|VICROADS|REGISTRATION|REGO|CTP|RACQ|NRMA|RACV)\b/, 'Registration and roadside', 'cars'],
    [/\b(REPCO|SUPERCHEAP|BURSON|MIDAS|BRIDGESTONE|BEAUREPAIRES|AUTOBARN|MOTORCYCLE|MECHANIC|SERVICING|TYRE)\b/, 'Car and bike parts', 'cars'],
    [/\b(UBER|DIDI|13CABS|TAXI|TRANSLINK|OPAL|MYKI|GO CARD|PARKING|WILSON PARKING|SECURE PARKING)\b/, 'Transport', 'cars'],
    [/\b(AGL|ORIGIN ENERGY|ENERGY AUSTRALIA|ALINTA|RED ENERGY|SIMPLY ENERGY|POWERSHOP|ERGON|ENERGEX|SYNERGY|ACTEWAGL|LUMO|MOMENTUM|DIAMOND ENERGY|ELECTRICITY|GAS BILL)\b/, 'Electricity and gas', 'home'],
    [/\b(WATER|URBAN UTILITIES|SYDNEY WATER|YARRA VALLEY|UNITYWATER)\b/, 'Water', 'home'],
    [/\b(COUNCIL|COUNCI|RATES)\b/, 'Council', 'home'],
    [/\b(BUNNINGS|MITRE ?10|POOL|GARDEN|HARDWARE|PLUMB|ELECTRICIAN|CLEANER|LAWN|PEST)\b/, 'Home and garden', 'home'],
    [/\b(AAMI|ALLIANZ|SUNCORP|QBE|BUDGET DIRECT|YOUI|HOLLARD|CGU|GIO|APIA|COVER-?MORE|INSURANCE)\b/, 'Insurance', 'home'],
    [/\bTO [A-Z0-9 ]*\b(CREDIT|LOAN|MORTGAGE)$|\b(HOME LOAN|MORTGAGE|LOAN (REPAYMENT|PAYMENT)|LOAN REPAY|CREDIT CARD PAYMENT|AFTERPAY|ZIP PAY|ZIPPAY|HUMM)\b/, 'Loan repayments', 'loans'],
    [/\b(TELSTRA|OPTUS|VODAFONE|TPG|AUSSIE BROADBAND|BELONG|BOOST MOBILE|AMAYSIM|MATE COMMUNICATIONS|SUPERLOOP|IINET|EXETEL|DODO|NBN|INTERNODE|LEBARA|LYCAMOBILE|FELIX|KOGAN MOBILE)\b/, 'Phone and internet', 'ess'],
    [/\b(CHEMIST|PHARMACY|MEDICAL|DENTAL|DENTIST|PHYSIO|OPTOMETR|PATHOLOGY|RADIOLOGY|HOSPITAL|MEDICARE|SPECSAVERS|OPSM|DOCTOR|CLINIC|PSYCH)\b/, 'Medical', 'ess'],
    [/\b(BUPA|MEDIBANK|HCF|NIB|HBF|AHM|CBHS|RT HEALTH|TEACHERS HEALTH|DEFENCE HEALTH|HEALTH FUND)\b/, 'Health insurance', 'ess'],
    [/\b(SCHOOL|COLLEGE|TUCKSHOP|SCHOOLZINE|FLEXISCHOOLS|PARENTLYPAY|CHILDCARE|OSHC|KINDY|KINDERGARTEN|SWIM|SOCCER|DANCE|MUSIC LESSON|SPORTSBOX|SCOUTS)\b/, 'School and kids', 'kids'],
    [/\b(QANTAS|VIRGIN AUSTRALIA|JETSTAR|BOOKING\.COM|AIRBNB|EXPEDIA|WEBJET|FLIGHT CENTRE|AGODA|TRIVAGO|HOTELS\.COM|WOTIF|RENTALCARS|HERTZ|AVIS|OZFOREX|WISE|REMITLY|WESTERN UNION|TRAVELEX)\b/, 'Travel and money abroad', 'ess'],
    [/\b(NETFLIX|SPOTIFY|DISNEY|STAN\.?|BINGE|KAYO|PARAMOUNT|PRIME VIDEO|YOUTUBE|APPLE\.COM|ITUNES|ICLOUD|GOOGLE ?(ONE|STORAGE|PLAY|WORKSPACE)|MICROSOFT|OFFICE ?365|ADOBE|DROPBOX|CANVA|OPENAI|CHATGPT|ANTHROPIC|CLAUDE|GITHUB|CLOUDFLARE|GODADDY|AUDIBLE|KINDLE|SCRIBD|FINDMYPAST|ANCESTRY|GROK|XAI|MIDJOURNEY|NOTION|ZOOM|SLACK|NORDVPN|EXPRESSVPN|1PASSWORD|LASTPASS|DUOLINGO|PATREON|SUBSTACK|NEWS ?CORP|NYTIMES|FOXTEL|AMAZON PRIME|SOFTWARE|SUBSCRIPTION|MEMBERSHIP)\b/, 'Subscriptions', 'subs'],
    [/\b(GYM|FITNESS|F45|ANYTIME|CROSSFIT|PILATES|YOGA)\b/, 'Gym and fitness', 'indiv'],
    [/\b(BARBER|HAIR|SALON|BEAUTY|NAILS|MASSAGE)|\bSPA\b/, 'Hair and beauty', 'indiv'],
    [/\b(LOTT\w*|TATTS|ART UNION|PRIZE HOME|POWERBALL)\b/, 'Lottery and charity draws', 'subs'],
    [/\b(SPORTSBET|TAB\b|LADBROKES|BET365|NEDS|UNIBET|POINTSBET|BLUEBET|BETFAIR)\b/, 'Betting', 'indiv'],
    [/\b(FOUNDATION|RED CROSS|OXFAM|WORLD VISION|CHARITY|DONATION|UNICEF|SALVATION ARMY|GIVIT|CANCER COUNCIL|RSPCA|VINNIES|ST VINCENT|LIFELINE|AMNESTY|GREENPEACE|WWF|GUIDE DOGS|BEYOND BLUE|MOVEMBER|ROYAL FLYING DOCTOR|HEART FOUNDATION)\b/, 'Giving and charity', 'subs'],
    [/\b(AMAZON|KMART|TARGET|BIG W|REBEL|MYER|OFFICEWORKS|JB HI-?FI|IKEA|THE ICONIC|KOGAN|EBAY|CATCH|TEMU|SHEIN|ZARA|UNIQLO|COTTON ON|SUPER RETAIL)\b/, 'Shopping', 'indiv'],
    [/\b(ATM|CASH OUT|CASH WITHDRAWAL)\b/, 'Cash', 'indiv'],
    [/\b(COCA-?COLA|VENDING)\b/, 'Vending machines', 'ess'],
    [/\b(AUSPOST|POST GO ONLI)|^POST /, 'Post', 'indiv'],
    [/\b(SALARY|PAYROLL|WAGES|PAY\/SALARY|DIRECT CREDIT|DIVIDEND|INTEREST PAID|INTEREST CREDIT|CENTRELINK|SERVICES AUSTRALIA|FAMILY TAX|JOBKEEPER)\b/, 'Money in', 'inc'],
  ];
  const CAT_NAMES = { home: 'Home', loans: 'Loans and repayments', kids: 'Kids', cars: 'Cars', ess: 'Everyday essentials', indiv: 'Fun and personal', subs: 'Subscriptions' };
  const PLAN_CATS = ['home', 'loans', 'kids', 'cars', 'ess', 'indiv', 'subs'];

  const classify = (t, catMap, selfNames) => {
    const key0 = clean(t.desc);
    const mapped = catMap && catMap[key0];
    if (selfNames && selfNames.length && /^(TO|FROM|PAYMENT TO|PAYMENT FROM)\b/.test(key0)) {
      const low = key0.toLowerCase();
      if (selfNames.some((n) => low.includes(n))) return { key: key0, label: 'Moved: ' + pretty(key0).replace(/^(To|From|Payment To|Payment From) /, ''), cat: mapped || 'xfer' };
    }
    if (t.amt > 0) {
      if (/REVERSAL|REFUND|CHARGEBACK|RETURN/i.test(t.desc)) return { key: 'Refunds and reversals', label: 'Refunds and reversals', cat: 'ref' };
      for (const r of RULES) if (r[2] === 'inc' && r[0].test(key0)) return { key: r[1], label: r[1], cat: 'inc' };
      if (/^TRANSFER|^INTERNAL TRANSFER|^OSKO|\bFUNDS TFER\b/.test(key0)) return { key: 'Moved between accounts', label: 'Moved between accounts', cat: 'xfer' };
      return { key: key0, label: pretty(key0), cat: 'inc' };
    }
    for (const r of RULES) {
      if (r[2] === 'inc') continue;
      if (r[0].test(key0)) {
        const cat = mapped || r[2];
        const spread = ['xfer', 'save', 'fee', 'tax'].includes(r[2]);
        return { key: spread ? r[1] : key0, label: spread ? r[1] : pretty(key0), cat, rule: r[1] };
      }
    }
    return { key: key0, label: pretty(key0), cat: mapped || 'other' };
  };

  const MS_DAY = 86400000;
  const median = (a) => { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };
  const FREQS = [
    { lo: 5, hi: 9, per: 52 / 12, name: 'weekly', code: 'w' },
    { lo: 12, hi: 17, per: 26 / 12, name: 'fortnightly', code: 'f' },
    { lo: 24, hi: 37, per: 1, name: 'monthly', code: 'm' },
    { lo: 80, hi: 105, per: 1 / 3, name: 'quarterly', code: 'q' },
    { lo: 330, hi: 400, per: 1 / 12, name: 'yearly', code: 'y' },
  ];

  const analyse = (txns, opts) => {
    opts = opts || {};
    if (!txns || !txns.length) return null;
    const first = txns[0].d, last = txns[txns.length - 1].d;
    const days = Math.round((last - first) / MS_DAY) + 1;
    const months = Math.max(0.5, days / 30.4375);
    const cls = txns.map((t) => Object.assign({}, t, classify(t, opts.catMap, opts.selfNames)));
    const cnt = {}; cls.forEach((t) => { cnt[t.key] = (cnt[t.key] || 0) + 1; });
    let moneyIn = 0, spend = 0, saved = 0, movedIn = 0, movedOut = 0, refunds = 0, taxPaid = 0, round = 0; const oneOffs = []; let oneOffTotal = 0;
    const byCat = {}; const merch = {}; const fees = [];
    cls.forEach((t) => {
      const a = Math.abs(t.amt);
      if (t.cat === 'inc') { moneyIn += t.amt; return; }
      if (t.cat === 'ref') { refunds += t.amt; return; }
      if (t.cat === 'xfer') { if (t.amt > 0) movedIn += t.amt; else movedOut += -t.amt; return; }
      if (t.cat === 'save') { saved += a; round += 1; return; }
      if (t.amt >= 0) return;
      if (t.cat === 'tax') { taxPaid += a; }
      if (t.fee) fees.push({ d: t.d, desc: 'Overseas fee included in ' + t.label, amt: -t.fee });
      spend += a;
      if (a >= 1000 && cnt[t.key] === 1 && !['loans'].includes(t.cat) && !t.rule) { oneOffs.push({ d: t.d, name: t.label, a, key: t.key }); oneOffTotal += a; return; }
      byCat[t.cat] = (byCat[t.cat] || 0) + a;
      if (t.cat === 'fee') fees.push(t);
      const m = merch[t.key] || (merch[t.key] = { key: t.key, name: t.label, cat: t.cat, rule: t.rule || '', n: 0, total: 0, rows: [] });
      m.n++; m.total += a; m.rows.push({ d: t.d, a, desc: t.desc, src: t.src });
    });
    // refunds reduce what we call "spend" so a reversed payment cancels out
    const netSpend = Math.max(0, spend - refunds);
    // repeating charges
    const rec = [];
    Object.keys(merch).forEach((k) => {
      const m = merch[k];
      if (['fee', 'tax', 'xfer', 'save'].includes(m.cat)) return;
      const rows = m.rows.sort((x, y) => x.d - y.d);
      if (rows.length < 2) return;
      let best = null;
      rows.forEach((r0) => { const grp = rows.filter((r) => Math.abs(r.a - r0.a) <= Math.max(0.5, r0.a * 0.1)); if (!best || grp.length > best.length || (grp.length === best.length && r0.a > best[0].a)) best = grp; });
      const near = best; if (near.length < 2) return;
      const gaps = []; for (let i = 1; i < near.length; i++) gaps.push((near[i].d - near[i - 1].d) / MS_DAY);
      const gap = median(gaps);
      const f = FREQS.find((x) => gap >= x.lo && gap <= x.hi);
      if (!f) return;
      let typical = median(near.map((r) => r.a));
      const nearTotal = near.reduce((x, r) => x + r.a, 0);
      const latest = rows[rows.length - 1];
      let priceMove = null;
      if (latest.d > near[near.length - 1].d && Math.abs(latest.a - typical) <= typical * 0.4 && Math.abs(latest.a - typical) > Math.max(0.5, typical * 0.03)) { priceMove = [typical, latest.a]; typical = latest.a; }
      const perMonth = typical * f.per;
      rec.push({ key: m.key, name: m.name, cat: m.cat, n: near.length, typical, freq: f.name, code: f.code, perMonth, perYear: perMonth * 12, other: m.rows.length - near.length - (priceMove ? 1 : 0), otherTotal: m.total - nearTotal - (priceMove ? priceMove[1] : 0), last: near[near.length - 1].d, changed: priceMove || (near.length >= 3 && Math.abs(near[near.length - 1].a - near[0].a) > Math.max(1, near[0].a * 0.05) ? [near[0].a, near[near.length - 1].a] : null) });
    });
    rec.sort((a, b) => b.perMonth - a.perMonth);
    const catMonthly = {}; Object.keys(byCat).forEach((c) => { catMonthly[c] = byCat[c] / months; });
    const merchants = Object.keys(merch).map((k) => merch[k]).sort((a, b) => b.total - a.total);
    const unsorted = merchants.filter((m) => m.cat === 'other');
    return { first, last, days, months, count: txns.length, moneyIn, spend: netSpend - oneOffTotal, spendMonthly: Math.max(0, netSpend - oneOffTotal) / months, oneOffs, oneOffTotal, saved, movedIn, movedOut, refunds, taxPaid, catMonthly, byCat, merchants, rec, fees, unsorted, roundUps: round };
  };

  // a short, friendly name for the account a statement belongs to (never the full number)
  const acctLabel = (text, name) => {
    const t = String(text || '').slice(0, 6000), nm = String(name || '').replace(/\.(csv|pdf|txt)$/i, '');
    const m = t.match(/\b\d{3}-?\d{3}\s+(\d[\d ]{5,11}\d)/);
    const prod = (t.match(/(Smart Access|Complete Access|Everyday|Streamline|Goal Saver|NetBank Saver|Mastercard|Visa|Credit Card|Savings|Offset|Transaction)/i) || [])[1];
    if (m) { const dig = m[1].replace(/\s/g, ''); return (prod ? prod.replace(/\b\w/g, (x) => x.toUpperCase()) + ' ' : 'Account ') + '...' + dig.slice(-4); }
    return (nm.replace(/^[0-9a-f]{6,}-/i, '').replace(/[_-]+/g, ' ').trim() || 'Statement').slice(0, 30);
  };
  const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
  const inPlan = (name, costs) => {
    const toks = norm(name).split(' ').filter((w) => w.length >= 4);
    if (!toks.length) return false;
    return (costs || []).some((c) => { const n = norm(c.name); return toks.some((w) => n.includes(w)); });
  };
  const matchPlan = (r, costs, debts, links) => {
    const STOP = ['club', 'group', 'online', 'services', 'service', 'payment', 'payments', 'store', 'shop', 'card', 'direct', 'debit', 'australia', 'sydney', 'melbourne', 'brisbane', 'perth', 'adelaide', 'canberra', 'hobart', 'centre', 'center', 'home', 'house'];
    const toks = norm(r.name).split(' ').filter((w) => w.length >= 4 && STOP.indexOf(w) < 0);
    const amt = Number(r.perMonth) || 0, near = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(2, b * 0.04);
    const hit = (nm) => { const n = norm(nm || ''); const pw = n.split(' ').filter((p) => p.length >= 4 && STOP.indexOf(p) < 0); return toks.length > 0 && toks.some((w) => n.includes(w) || pw.some((p) => w.length > p.length && w.indexOf(p) === 0)); };
    const goL = (d, lab) => ({ label: lab, kind: 'loan', go: { step: 3, find: { val: d.name } } }), goC = (c) => ({ label: c.name, kind: 'cost', cid: c.id, go: { step: 6, cat: c.cat, find: { val: c.name } } });
    const L = links && r.key ? String(links[r.key] || '') : '';
    if (L.length > 2) { const lid = L.slice(2); if (L[0] === 'c') { const c0 = (costs || []).find((c) => String(c.id) === lid); if (c0) return Object.assign(goC(c0), { linked: true }); } else if (L[0] === 'd') { const d0 = (debts || []).find((x) => String(x.id) === lid); if (d0) return Object.assign(goL(d0, (d0.name || 'Loan') + ' (loan)'), { linked: true }); } }
    const d1 = (debts || []).find((x) => hit(x.name)); if (d1) return goL(d1, (d1.name || 'Loan') + ' (loan)');
    const d2 = amt >= 50 ? (debts || []).find((x) => near(amt, Number(x.pay) || 0)) : null; if (d2) return goL(d2, (d2.name || 'Loan') + ' repayment');
    const c1 = (costs || []).find((c) => hit(c.name)); if (c1) return goC(c1);
    const c2 = amt >= 200 ? (costs || []).find((c) => near(amt, Number(c.now) || 0)) : null; if (c2) return goC(c2);
    return null;
  };
  const fmtDate = (ms) => { const d = new Date(ms); return d.getUTCDate() + ' ' + ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()] + ' ' + d.getUTCFullYear(); };
  // ---- spending health: plain messages about how the money really behaves ----
  const health = (txns, a, opts) => {
    opts = opts || {};
    if (!a) return null;
    const cls = txns.map((t) => Object.assign({}, t, classify(t, opts.catMap, opts.selfNames)));
    const SKIP = ['fee', 'tax', 'xfer', 'save', 'inc', 'ref', 'loans'];
    const spendTx = cls.filter((t) => t.amt < 0 && ['xfer', 'save', 'inc', 'ref'].indexOf(t.cat) < 0);
    const everyday = spendTx.filter((t) => SKIP.indexOf(t.cat) < 0);
    const evTotal = everyday.reduce((s, t) => s - t.amt, 0);
    const small = everyday.filter((t) => -t.amt < 50);
    const smallTotal = small.reduce((s, t) => s - t.amt, 0);
    const mo = a.months;
    const habits = a.merchants.filter((m) => ['other', 'indiv', 'subs', 'fun', 'eat'].indexOf(m.cat) >= 0 && m.n >= 10).map((m) => {
      const v = m.rows.map((r) => r.a), mean = m.total / m.n, sd = Math.sqrt(v.reduce((s, x) => s + (x - mean) * (x - mean), 0) / m.n);
      return { key: m.key, name: m.name, n: m.n, total: m.total, avg: mean, perMonth: m.total / mo, cv: mean ? sd / mean : 0, cat: m.cat };
    }).filter((h) => h.cv > 0.35 && h.perMonth >= 20).sort((x, y) => y.total - x.total);
    const habitTotal = habits.reduce((s, h) => s + h.total, 0);
    const feeTotal0 = (a.fees || []).reduce((s, f) => s + Math.abs(f.amt || 0), 0);
    const feeTotal = Math.max(feeTotal0, 0), overTx = cls.filter((t) => t.amt < 0 && /overdraw|overdrawn|dishonour|unpaid payment|late payment|exceeding available/i.test(t.desc)), overN = overTx.length, overTotal = overTx.reduce((x, t) => x - t.amt, 0);
    const withBal = cls.filter((t) => t.bal != null && isFinite(t.bal));
    const negDays = new Set(withBal.filter((t) => t.bal < 0).map((t) => Math.floor(t.d / MS_DAY))).size;
    const minBal = withBal.length ? Math.min.apply(null, withBal.map((t) => t.bal)) : null;
    const bySrc = {}; withBal.forEach((t) => { const k = t.src || 'statement'; const o = bySrc[k] || (bySrc[k] = { name: k, neg: new Set(), min: Infinity, n: 0 }); o.n++; if (t.bal < 0) o.neg.add(Math.floor(t.d / MS_DAY)); if (t.bal < o.min) o.min = t.bal; });
    const accts = Object.keys(bySrc).map((k) => ({ name: bySrc[k].name, negDays: bySrc[k].neg.size, min: bySrc[k].min })).filter((x) => x.negDays > 0);
    const totalAll = Object.keys(a.byCat).reduce((s, k) => s + a.byCat[k], 0) || 1;
    const unsortedTotal = a.byCat.other || 0, unsortedShare = unsortedTotal / totalAll;
    // spend by calendar month (full months drive the trend)
    const mm = {}; spendTx.forEach((t) => { const d = new Date(t.d); const k = d.getUTCFullYear() * 12 + d.getUTCMonth(); mm[k] = (mm[k] || 0) - t.amt; });
    const keys = Object.keys(mm).map(Number).sort((x, y) => x - y);
    const MN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const firstD = new Date(a.first), lastD = new Date(a.last);
    const series = keys.map((k) => ({ k, label: MN[k % 12], v: mm[k], partial: (k === firstD.getUTCFullYear() * 12 + firstD.getUTCMonth() && firstD.getUTCDate() > 5) || (k === lastD.getUTCFullYear() * 12 + lastD.getUTCMonth() && lastD.getUTCDate() < 25) }));
    const full = series.filter((x) => !x.partial);
    const avgFull = full.length ? full.reduce((s, x) => s + x.v, 0) / full.length : 0;
    let trend = 0;
    if (full.length >= 6) { const half = Math.floor(full.length / 2); const e = full.slice(0, half).reduce((s, x) => s + x.v, 0) / half, l = full.slice(-half).reduce((s, x) => s + x.v, 0) / half; trend = e ? (l - e) / e : 0; }
    const worst = full.length ? full.reduce((b, x) => x.v > b.v ? x : b, full[0]) : null;
    const smallShare = evTotal ? smallTotal / evTotal : 0;
    const msgs = [];
    const R = (n) => Math.round(n);
    if (unsortedShare >= 0.25) msgs.push({ lvl: unsortedShare >= 0.4 ? 'bad' : 'watch', id: 'sort', title: Math.round(unsortedShare * 100) + '% of your spending has no home yet', body: 'About $' + R(unsortedTotal / mo).toLocaleString('en-AU') + ' a month is sitting in "other". If you cannot see where money goes, you cannot trim it or plan for it.', act: 'Sort it now', go: 'sort' });
    if (small.length >= 50 && smallShare >= 0.12) msgs.push({ lvl: smallShare >= 0.2 ? 'bad' : 'watch', id: 'small', title: small.length + ' small buys add up to $' + R(smallTotal).toLocaleString('en-AU'), body: 'Each one is under $50, so none of them hurt. Together they are ' + Math.round(smallShare * 100) + '% of your everyday spending, about $' + R(smallTotal / mo).toLocaleString('en-AU') + ' a month.', act: 'See the habits', go: 'sort' });
    if (habits.length && habitTotal / mo >= 100) msgs.push({ lvl: habitTotal / mo >= 400 ? 'bad' : 'watch', id: 'habit', title: 'Habit spending: ' + habits.slice(0, 3).map((h) => h.name + ' (' + h.n + ' times)').join(', '), body: 'These come round constantly but never for the same amount, so they hide as "random". Together about $' + R(habitTotal / mo).toLocaleString('en-AU') + ' a month. Decide a monthly allowance and put it in your plan.', act: 'Sort them', go: 'sort' });
    if (feeTotal >= 50 || overN >= 2 || negDays >= 5) {
      const feeAll = Math.max(feeTotal, overTotal); const bits = []; if (feeAll >= 50) bits.push('$' + R(feeAll).toLocaleString('en-AU') + ' in fees and charges'); if (overN) bits.push(overN + ' overdraw or missed-payment charges'); if (negDays) bits.push(negDays + ' days below zero');
      msgs.push({ lvl: (Math.max(feeTotal, overTotal) >= 200 || overN >= 5 || negDays >= 30) ? 'bad' : 'watch', id: 'fees', title: 'Money leaking out: ' + bits.join(', '), body: 'Fees are the one cost that buys nothing. A buffer in the account, or moving the direct debit dates, usually kills most of them.', act: 'See the fees', go: 'fees' });
    }
    if (a.movedIn > 0.12 * Math.max(1, a.spend)) msgs.push({ lvl: a.movedIn > 0.3 * a.spend ? 'bad' : 'watch', id: 'topup', title: 'This account needs topping up: $' + R(a.movedIn).toLocaleString('en-AU') + ' moved in', body: 'That is about $' + R(a.movedIn / mo).toLocaleString('en-AU') + ' a month coming from your other accounts. Spending is quietly higher than income here, so check the totals add up across all your accounts.', act: 'Compare to plan', go: 'cmp' });
    if (trend > 0.1 && full.length >= 6) msgs.push({ lvl: trend > 0.25 ? 'bad' : 'watch', id: 'trend', title: 'Spending is creeping up ' + Math.round(trend * 100) + '%', body: 'The latest months are higher than the early ones' + (worst ? ', and ' + worst.label + ' was the biggest at $' + R(worst.v).toLocaleString('en-AU') : '') + '.', act: '', go: '' });
    if (a.oneOffs && a.oneOffs.length >= 3) msgs.push({ lvl: 'watch', id: 'oneoff', title: a.oneOffs.length + ' big one-off hits ($' + R(a.oneOffTotal).toLocaleString('en-AU') + ')', body: 'One-offs are not in the monthly figure above, but they happen every year. Set aside a little each month for them.', act: '', go: '' });
    const bad = msgs.filter((m) => m.lvl === 'bad').length, watch = msgs.filter((m) => m.lvl === 'watch').length;
    const level = bad >= 2 || (bad >= 1 && watch >= 2) ? 'bad' : (bad || watch ? 'watch' : 'good');
    if (!msgs.length) msgs.push({ lvl: 'good', id: 'good', title: 'Nothing is leaking', body: 'Your spending is sorted, steady and the accounts balance. Nice work.', act: '', go: '' });
    const headline = level === 'bad' ? 'Honestly: your spending is not great' : level === 'watch' ? 'A few things to tidy up' : 'Looking healthy';
    return { level, headline, msgs, smallN: small.length, smallTotal, smallShare, habits, habitTotal, feeTotal, overN, negDays, minBal, accts, unsortedShare, unsortedTotal, series, avgFull, trend, worst };
  };

  // A credit card statement carries more than transactions: what you owe, the rates, the fees and each interest-free plan with its end date
  const cardInfo = (text, txns) => {
    const s = String(text || '').replace(/\s+/g, ' ');
    const mo = (re) => { const m = s.match(re); return m ? parseMoney(m[1]) : null; };
    const dt = (str) => { const m = String(str || '').match(/(\d{2})\/(\d{2})\/(\d{4})/); return m ? m[3] + '-' + m[2] + '-' + m[1] : ''; };
    const close = mo(/Closing balance:? \$?(-?[\d,]+\.\d{2})/i), rate = s.match(/Purchase Rate of ([\d.]+)%/i), acc = s.match(/Account number:? (\d{4} \d{4} \d{4} \d{4})/i);
    if (close == null || !rate) return null;
    const exp = s.match(/Expired Plan Rate of ([\d.]+)%/i), sd = s.match(/Statement date (\d{2}\/\d{2}\/\d{4})/i), brand = s.match(/\b(Latitude|ANZ|Westpac|NAB|Commonwealth|CommBank|St\.? ?George|Bankwest|HSBC|American Express|Amex|Citi|Bendigo|Macquarie|Qantas|Virgin|Coles|Woolworths|Myer|Kogan|Humm|Zip)\b/i);
    const plans = []; const re = /(\d{2}\/\d{2}\/\d{4}) (.{3,60}?) -?\$([\d,]+\.\d{2}) -?\$([\d,]+\.\d{2}) (\d{2}\/\d{2}\/\d{4})(?=(.{0,140}))/g; let m;
    while ((m = re.exec(s))) { const tail = String(m[6] || '').split(/\d{2}\/\d{2}\/\d{4}/)[0], ins = tail.match(/instalment required of \$([\d,]+\.\d{2})/i), kind = tail.match(/(\d+) Mths? (Equal|Min)/i); if (parseMoney(m[4]) > 0) plans.push({ n: m[2].trim(), bal: parseMoney(m[4]), exp: dt(m[5]), inst: ins ? parseMoney(ins[1]) : 0, kind: kind ? kind[2].toLowerCase() : '' }); }
    const own = (txns || []).filter((t) => t.amt < 0);
    const sum = (re2) => Math.round(own.filter((t) => re2.test(t.desc)).reduce((x, t) => x + Math.abs(t.amt), 0) * 100) / 100;
    const last4 = acc ? acc[1].replace(/\s/g, '').slice(-4) : '';
    return { acct: last4, lender: brand ? brand[1].replace(/^(\w)(\w*)$/, (x, a, b) => a.toUpperCase() + b) : '', date: sd ? dt(sd[1]) : '', bal: close, limit: mo(/Credit limit[^$]{0,40}\$([\d,]+\.\d{2})/i), rate: Number(rate[1]), rateExp: exp ? Number(exp[1]) : null, minPay: mo(/Minimum monthly payment:? \$([\d,]+\.\d{2})/i), paid: mo(/Payments and other credits:? -?\$([\d,]+\.\d{2})/i), plans, feeCard: sum(/CREDIT (CARD )?FEE|CARD FEE|ACCOUNT FEE|ANNUAL FEE|SERVICE FEE/i), feePay: sum(/HANDLING FEE|PAYMENT FEE/i), interest: sum(/INTEREST CHARGED?/i) };
  };
  return { cardInfo, acctLabel, health, parsePaypal, ppDedupe, parse, pdfLines, parseText, parseCsv, parseDate, parseMoney, merge, clean, classify, analyse, inPlan, matchPlan, fmtDate, CAT_NAMES, PLAN_CATS, FREQS };
})();

// Loan repayments come from "What you owe". The costs list shows them (read-only) and old hand-typed repayment lines are ignored.
const LOAN_LINE = /loan|repay|mortgage|credit card|\bcard\b|afterpay|zip ?pay|humm/i;
const LOAN_TYPES = [
  { id: 'pi', name: 'Capital and interest', sub: 'The usual loan. Each repayment pays the interest and takes some off what you owe.' },
  { id: 'io', name: 'Interest only', sub: 'You pay just the interest, so what you owe stays put. The plan clears it from your savings when you retire.' },
  { id: 'free', name: 'Interest free', sub: 'No interest. Every repayment comes straight off what you owe.' },
  { id: 'call', name: 'Free, can be called in', sub: 'No interest and no repayments, but the lender can ask for it back at any time. The plan counts it as owing, so it comes off your savings at retirement.' },
  { id: 'nov', name: 'Novated lease', sub: 'A car lease taken out of your pay before you receive it, usually before tax. It is not added to your costs, because your take-home is already lower.' },
  { id: 'card', name: 'Credit card', sub: 'Interest on what you owe, with an interest-free part if you have one, plus the monthly, payment and annual fees. Fees are added to your costs.' },
  { id: 'gift', name: 'Family loan, rest is a gift', sub: 'You pay interest only and the rest is a gift, so it never has to be paid back. It is not taken off your savings at retirement.' }
];
const isCard = (d) => !!d && d.type === 'card';
const isNov = (d) => !!d && d.type === 'nov';
const margRate = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + (x > 26000 ? 0.02 : 0);
// A novated lease: some comes out of pay before tax (saves tax at your top rate), some after tax
// What comes out of pay before tax: the figure on the payslip if you typed it, else the lease payment plus the running costs it covers, less the GST the lessor claims back (about 9% of the total on a real quote, as rego and some cover carry no GST)
const NOV_GST = 0.09;
const novPreOf = (d) => Number(d.novPre) > 0 ? Number(d.novPre) : (Math.max(0, Number(d.novPay) || 0) + Math.max(0, Number(d.novRun) || 0)) * (1 - NOV_GST);
const novNet = (sh, d) => { const sal = d.novWho === 'B' ? (Number(sh.salary2) || 0) : (Number(sh.salary) || 0), pre = novPreOf(d), post = Math.max(0, Number(d.novPost) || 0), mr = margRate(sal); return { pre, post, mr, save: pre * mr, net: pre * (1 - mr) + post }; };
// Keeping a balance up to date: a balance with the date it was true on. Each whole month since then adds the interest and takes off the repayment.
const isoDay = (t) => { const x = t || new Date(); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const rollOk = (d) => !!d && !d.noRoll && loanType(d) === 'pi' && !isNov(d) && /^\d{4}-\d{2}-\d{2}$/.test(d.balAt || '') && Number(d.pay) > 0 && Number(d.bal) > 0;
const rollDebt = (d, now) => {
  if (!rollOk(d)) return d;
  const a = d.balAt, y1 = +a.slice(0, 4), m1 = +a.slice(5, 7) - 1, d1 = +a.slice(8, 10), t = now || new Date();
  const mo = (t.getFullYear() - y1) * 12 + (t.getMonth() - m1) - (t.getDate() < d1 ? 1 : 0);
  if (mo < 1 || mo > 600) return d;
  let b = Number(d.bal), r = Number(d.rate) || 0, pay = Number(d.pay) || 0, fee = isCard(d) ? cardFeeMo(d) : 0;
  for (let k = 0; k < mo && b > 0; k++) b = Math.max(0, b + b * r / 1200 + fee - pay);
  const nm = m1 + mo, ny = y1 + Math.floor(nm / 12), nmo = ((nm % 12) + 12) % 12, dim = new Date(ny, nmo + 1, 0).getDate();
  return Object.assign({}, d, { bal: Math.round(b * 100) / 100, balAt: ny + '-' + String(nmo + 1).padStart(2, '0') + '-' + String(Math.min(d1, dim)).padStart(2, '0') });
};
const rollDebts = (sh) => { if (!sh || !Array.isArray(sh.debts) || !sh.debts.some(rollOk)) return sh; const nd = sh.debts.map((d) => rollDebt(d)); return nd.some((d, i) => d !== sh.debts[i]) ? Object.assign({}, sh, { debts: nd }) : sh; };
const cardFeeMo = (d) => isCard(d) ? Math.max(0, Number(d.feeMo) || 0) + Math.max(0, Number(d.feePay) || 0) + Math.max(0, Number(d.feeYr) || 0) / 12 : 0;
// A card with an interest-free part is turned into the plain loan rate that costs the same interest, so every screen that reads the rate agrees
// Months from now until a date (rounded up), for a plan's expiry
const monthsTo = (iso) => { const t = Date.parse(iso); return isFinite(t) ? Math.max(0, Math.ceil((t - Date.now()) / (30.4375 * 864e5))) : 0; };
const cardPlans = (d) => { const bal = Math.max(0, Number(d.bal) || 0); let ps = (Array.isArray(d.plans) ? d.plans : []).map((x) => ({ n: x.n || 'Plan', bal: Math.max(0, Number(x.bal) || 0), m: monthsTo(x.exp) })).filter((x) => x.bal > 0).sort((x, y) => x.m - y.m); const tot = ps.reduce((s, x) => s + x.bal, 0); if (tot > bal && tot > 0) ps = ps.map((x) => ({ ...x, bal: x.bal * bal / tot })); return ps; };
// Pay the card month by month: the plain balance first, then the interest-free plans that end soonest. Anything left on a plan when it ends is charged at the after-plan rate.
const cardSim = (d) => {
  const bal = Math.max(0, Number(d.bal) || 0), rs = Number(d.rateStd !== undefined ? d.rateStd : d.rate) || 0, re = d.rateExp !== undefined && d.rateExp !== '' ? Number(d.rateExp) || 0 : rs, pay = Number(d.pay) || 0, ps = cardPlans(d);
  let std = Math.max(0, bal - ps.reduce((s, x) => s + x.bal, 0)), I = 0, n = 0, exposed = 0; const hit = [];
  if (!(bal > 0 && pay > 0)) return { ok: false, I: 0, n: 0, exposed: 0, hit };
  for (; n < 1200; n++) {
    let it = std * rs / 1200; ps.forEach((x) => { if (x.bal > 0.005 && n >= x.m) { it += x.bal * re / 1200; if (n === x.m) { exposed += x.bal; hit.push({ n: x.n, bal: x.bal }); } } });
    const owe = std + ps.reduce((s, x) => s + x.bal, 0);
    if (owe <= 0.005) break;
    if (pay <= it && n > 600) return { ok: false, I, n, exposed, hit };
    I += it; std += it; let q = pay; const t = Math.min(q, std); std -= t; q -= t; ps.forEach((x) => { const u = Math.min(q, x.bal); x.bal -= u; q -= u; });
  }
  return { ok: n < 1200, I, n, exposed, hit };
};
const cardEq = (d) => {
  if (Array.isArray(d.plans) && d.plans.length) {
    const rs0 = Number(d.rateStd !== undefined ? d.rateStd : d.rate) || 0, bal0 = Math.max(0, Number(d.bal) || 0), pay0 = Number(d.pay) || 0, sm = cardSim(d);
    if (!sm.ok || !(bal0 > 0)) return rs0;
    const plain0 = (r) => { const j = r / 1200; let bb = bal0, ii = 0, k = 0; for (; k < 1200 && bb > 0.005; k++) { const it = bb * j; ii += it; bb = bb + it - Math.min(pay0, bb + it); if (pay0 <= it && k > 600) return Infinity; } return ii; };
    let lo0 = 0, hi0 = Math.max(rs0, 1); while (plain0(hi0) < sm.I && hi0 < 80) hi0 *= 1.5;
    for (let k = 0; k < 40; k++) { const mid = (lo0 + hi0) / 2; if (plain0(mid) < sm.I) lo0 = mid; else hi0 = mid; }
    return Math.round((lo0 + hi0) / 2 * 100) / 100;
  }
  const bal = Math.max(0, Number(d.bal) || 0), rs = Number(d.rateStd !== undefined ? d.rateStd : d.rate) || 0, pay = Number(d.pay) || 0, pb = Math.min(bal, Math.max(0, Number(d.promoBal) || 0)), pm = Math.max(0, Math.round(Number(d.promoMonths) || 0));
  if (!(pb > 0 && pm > 0 && bal > 0 && pay > 0)) return rs;
  const i = rs / 1200; let b = bal, I = 0, n = 0;
  for (; n < 1200 && b > 0.005; n++) { const base = n < pm ? Math.max(0, b - Math.min(pb, b)) : b, it = base * i; I += it; b = b + it - Math.min(pay, b + it); if (pay <= it && n > 600) return rs; }
  if (b > 0.005) return rs;
  const plain = (r) => { const j = r / 1200; let bb = bal, ii = 0, k = 0; for (; k < 1200 && bb > 0.005; k++) { const it = bb * j; ii += it; bb = bb + it - Math.min(pay, bb + it); if (pay <= it && k > 600) return Infinity; } return ii; };
  let lo = 0, hi = Math.max(rs, 1); while (plain(hi) < I && hi < 80) hi *= 1.5;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (plain(mid) < I) lo = mid; else hi = mid; }
  return Math.round((lo + hi) / 2 * 100) / 100;
};
const loanType = (d) => (d && (d.type === 'io' || d.type === 'free' || d.type === 'gift' || d.type === 'call')) ? d.type : 'pi';
// What you really owe: a family loan whose capital is a gift is interest only and never repaid, so its balance is not counted as owing.
const oweBal = (d) => loanType(d) === 'gift' ? 0 : Math.max(0, Number(d && d.bal) || 0);
// Swapping part of a bank loan for an interest-only family loan: the plain numbers behind the "Borrow from family" change.
const swapSim = (B, rate, pay) => { const i = (Number(rate) || 0) / 1200; let m = 0, int = 0, bal = Math.max(0, Number(B) || 0); if (bal <= 0.005) return { m: 0, int: 0, never: false }; while (bal > 0.005 && m < 1200) { const it = bal * i; if (!(pay > it + 0.005)) return { m, int, never: true }; int += it; bal = bal + it - Math.min(pay, bal + it); m++; } return { m, int, never: false }; };
const famSwapNums = (d, amt0, fr0) => {
  const bal = Math.max(0, Number(d && d.bal) || 0), rate = Number(d && d.rate) || 0, pay = Number(d && d.pay) || 0, fr = Number(fr0) || 0;
  const amt = Math.max(0, Math.min(bal, Number(amt0) || 0)), fi = amt * fr / 1200;
  const bankPay = Math.max(0, pay - fi), a = swapSim(bal, rate, pay), b = swapSim(bal - amt, rate, bankPay), T = a.never ? 0 : a.m;
  let B = bal - amt, F = amt, m = 0, ti = 0; const ib = rate / 1200, ifr = fr / 1200;
  while ((B > 0.005 || F > 0.005) && m < 1200) { const x = B * ib, y = F * ifr; ti += x + y; B += x; F += y; let pool = pay; const pb = Math.min(pool, B); B -= pb; pool -= pb; F -= Math.min(pool, F); m++; }
  return { bal, rate, pay, fr, amt, fi, a, b, T, famInt: fi * T, bankPay, freed: bankPay, allM: m, allInt: ti, allOk: m < 1200 };
};
// A loan from family (not a bank): gifted and call-in loans always are, and any other loan can be marked as one.
const docUrl = (v) => { const s = String(v || '').trim(); if (!s) return ''; const u = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : 'https://' + s; return /^https?:\/\/[^\s]+\.[^\s]+/i.test(u) ? u : ''; };
// A saved web link with an Open button: used for policies and documents (only the address is kept, never the file)
const linkFields = (val, setVal, aria) => { const ok = !!docUrl(val); return { docV: val || '', onDoc: (e) => setVal(String(e.target.value || '').trim().slice(0, 500)), docAria: aria, docOkDisp: ok ? 'inline-flex' : 'none', docClrDisp: val ? 'inline-flex' : 'none', docHint: ok ? 'Saved. Tap Open to check it still works.' : (val ? 'That does not look like a web link. Paste the full address.' : 'Paste a link (Drive, Dropbox, email). Only the link is saved, never the file.'), onDocOpen: () => { const u = docUrl(val); if (u) window.open(u, '_blank', 'noopener'); }, onDocClr: () => setVal(undefined) }; };
// What a loan is for: your home, an investment property, a thing you own, or nothing in particular
const propKey = (p, i) => (p && p.id) || ('p' + i);
const loanFor = (sh, d, homeIds) => {
  if (homeIds.indexOf(d.id) >= 0) return { kind: 'home', label: 'Your home' };
  const ps = sh.hasProp && Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ pv: sh.pv, loan: sh.loan }] : []);
  if (d.forProp) { const i = ps.findIndex((p, k) => propKey(p, k) === d.forProp); if (i >= 0) return { kind: 'prop', ref: d.forProp, label: ps[i].name || ('Investment property' + (ps.length > 1 ? ' ' + (i + 1) : '')) }; }
  if (d.forAsset) { const a = (sh.assets || []).find((x) => x.id === d.forAsset); if (a) return { kind: 'asset', ref: a.id, label: a.name || 'A thing you own' }; }
  return { kind: 'none', label: '' };
};
const isFamLoan = (d) => !!d && (d.lender === 'family' || d.type === 'gift' || d.type === 'call');
const FAM_STEPS = [
  { k: 'w', t: 'A written loan agreement, signed by both', tip: 'It proves the money is a loan and not a gift, and it is the paper everything else hangs off.' },
  { k: 't', t: 'Rate, repayments and what happens if you cannot pay, written down', tip: 'Pick a rate and a monthly amount, and say what a missed payment means. Vague terms are what turn into family fights.' },
  { k: 's', t: 'Secured with a caveat or a registered mortgage', tip: 'Optional, but it protects the lender if the borrower sells, separates or goes broke. A solicitor can set it up.' },
  { k: 'will', t: 'The lender\'s will says what happens to it', tip: 'Forgive it, or count it in the split so other children are treated fairly. An unwritten promise to forgive is not enforceable and the executor has to chase it.' },
  { k: 'tax', t: 'The lender knows the interest is taxable income', tip: 'Interest the lender receives goes on their tax return. Charge no interest and there is no tax either way.' }
];
const famDoneN = (d) => FAM_STEPS.filter((f) => d && d.agree && d.agree[f.k]).length;
const loanDupes = (sh) => (sh.debts || []).some((d) => Number(d.pay) > 0) ? (sh.costs || []).filter((c) => c.cat === 'loans' && LOAN_LINE.test(c.name || '')) : [];
const fmtN = (x) => { const s = String(Math.round(x)); return s.length < 4 ? s : s.replace(/\B(?=(\d{3})+(?!\d))/g, ','); };
let _acKey = null, _acOut = null;
const allCosts = (sh) => {
  if (_acKey && _acKey.c === sh.costs && _acKey.d === sh.debts) return _acOut;
  const out = allCostsRaw(sh); _acKey = { c: sh.costs, d: sh.debts }; _acOut = out; return out;
};
const allCostsRaw = (sh) => {
  const raw = sh.costs || [], dupIds = {}; loanDupes(sh).forEach((c) => { dupIds[c.id] = 1; });
  const lc = (sh.debts || []).filter((d) => !isNov(d) && (Number(d.pay) > 0 || cardFeeMo(d) > 0)).map((d) => ({ src: 'owe', id: 'debt:' + d.id, cat: 'loans', name: d.name || 'Loan', now: (Number(d.pay) || 0) + cardFeeMo(d), ret: loanType(d) === 'gift' ? (Number(d.pay) || 0) : 0, kind: 'must', freq: 'm', ro: true, debt: d.id, acct: d.acct, bal: Number(d.bal) || 0, rate: Number(d.rate) || 0, gift: loanType(d) === 'gift' }));
  return raw.filter((c) => !dupIds[c.id]).concat(lc);
};
// Vehicles are things you own that get their own layer of costs (fuel, insurance, rego, a replacement set-aside).
const VEH_RE = /\b(car|ute|truck|van|bike|motorbike|motorcycle|boat|caravan|campervan|vehicle|jet ?ski)\b/i;
const isVehicle = (a) => !!a && (a.veh === true || (a.veh === undefined && (Number(a.rep) > 0 || VEH_RE.test(a.name || ''))));
const rv = (a) => (Number(a && a.rcost) > 0 ? Number(a.rcost) : (Number(a && a.val) || 0));
const replAge = (a) => { const v = a && a.age; return (v === '' || v === null || v === undefined || !isFinite(Number(v)) || Number(v) < 0) ? null : Number(v); };
const timedLines = (sh) => { const as = sh.assets || []; return (sh.costs || []).filter((c) => c.repl && c.veh).map((c) => { const a = as.find((x) => x.id === c.veh), ag = replAge(a); return a && ag !== null && Number(a.rep) > 0 ? { c, a, ag, ev: Math.max(1, Math.round(Number(c.every) || Number(a.rep) || 10)) } : null; }).filter(Boolean); };
const timedEvents = (sh, horizon) => { const out = []; timedLines(sh).forEach((L) => { for (let t = Math.max(0, Math.round(L.ev - L.ag)); t <= horizon; t += L.ev) out.push({ t, amt: Number(L.c.amt) || 0, c: L.c, stop: !!L.c.stop }); }); return out; };
const nextSwap = (ag, ev) => { const t0 = Math.max(0, Math.round(ev - ag)), yr = new Date().getFullYear() + t0; return t0 === 0 ? 'Due now, then every ' + ev + ' yrs' : 'Next in ' + t0 + (t0 === 1 ? ' yr' : ' yrs') + ' (' + yr + '), then every ' + ev; };
const replShort = (sh, c) => { const L = timedLines(sh).find((x) => x.c.id === c.id); if (!L) return ''; const t0 = Math.max(0, Math.round(L.ev - L.ag)); return (t0 === 0 ? 'Due now' : 'Next in ' + t0 + (t0 === 1 ? ' yr' : ' yrs')) + ' · every ' + L.ev; };
const replWhen = (sh, c) => { const L = timedLines(sh).find((x) => x.c.id === c.id); return L ? nextSwap(L.ag, L.ev) : ''; };
const FXC = [['AUD', 'Australian dollar'], ['USD', 'US dollar'], ['EUR', 'Euro'], ['GBP', 'British pound'], ['NZD', 'NZ dollar'], ['ZAR', 'South African rand'], ['CAD', 'Canadian dollar'], ['SGD', 'Singapore dollar'], ['JPY', 'Japanese yen'], ['INR', 'Indian rupee'], ['CNY', 'Chinese yuan'], ['HKD', 'Hong Kong dollar'], ['CHF', 'Swiss franc']];
// Rough starting rates (Australian dollars per one unit). They only apply until the live rate is fetched.
const FX_SEED = { USD: 1.54, EUR: 1.67, GBP: 2.0, NZD: 0.91, ZAR: 0.085, CAD: 1.1, SGD: 1.17, JPY: 0.0102, INR: 0.0178, CNY: 0.21, HKD: 0.198, CHF: 1.75 };
const FREQK = { w: 52 / 12, f: 26 / 12, m: 1, q: 1 / 3, a: 1 / 12 };
const fxRate = (sh, code) => (!code || code === 'AUD') ? 1 : ((sh && sh.fx && sh.fx[code] && Number(sh.fx[code].r) > 0) ? Number(sh.fx[code].r) : (FX_SEED[code] || 0));
const fxMoney = (v, code) => { try { return new Intl.NumberFormat('en-AU', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(Number(v) || 0); } catch (e) { return code + ' ' + Math.round(Number(v) || 0); } };
// A foreign-currency cost keeps its own amount (famt, in the same how-often as the row) and is converted to dollars here.
const fxPatch = (c, rate) => { const r2 = (n) => Math.round(n * 100) / 100, v = (Number(c.famt) || 0) * rate; if (c.freq === 'once') return { amt: r2(v) }; const now = r2(v * (FREQK[c.freq || 'm'] || 1)), oldNow = Number(c.now) || 0, out = { amt: r2(v), now }; if (oldNow > 0 && Number(c.ret) > 0) out.ret = r2(Number(c.ret) * now / oldNow); else if (oldNow === 0 && !(Number(c.ret) > 0)) out.ret = now; return out; };
// A cost that stops when someone passes (for example, help you give a relative): the year they reach the chosen age.
const famEnd = (c) => (c && c.fam && Number(c.fam.end) > 0 && Number(c.fam.age) >= 0) ? new Date().getFullYear() + Math.max(0, Math.round(Number(c.fam.end) - Number(c.fam.age))) : 0;
const NEWS_TO = {
  'A real loan planner': { step: 3, find: 'what do you owe' },
  'Home options in plain words, with workings': { step: 4, find: 'where should your money go' },
  'Spending health from your bank statements': { step: 6, find: 'bank statements' },
  'Smarter found charges': { step: 6, find: 'bank statements' },
  'Your way of checking the bank': { step: 6, find: 'bank statements' },
  'One action list': { step: 11, find: 'Your action list' },
  'A clearer pot chart': { step: 9, find: 'Look at age' },
  'Boost it and Grow it': { step: 4, find: 'Boost it' },
  'The interest bill': { step: 3, find: 'Interest bill' },
  'Bright ideas on every step': { step: 3, find: ['ideas to try', 'loan calculator'] },
  'Try extra repayments with a slider': { step: 3, find: ['loan calculator'] },
  'Tap the numbers in an idea': { step: 3, find: ['ideas to try', 'loan calculator'] },
  'Keeping it in the family': { step: 3, find: ['loan type'] },
  'A clearer money picture': { step: 9, find: 'Look at age' },
  'Workings on more numbers': { step: 2, find: 'show the working' },
  'Insurance on the Legacy step': { step: 5, find: 'Insurance: life' },
  'Market crash is now a what-if': { step: 9, find: 'where would it hurt' },
  'A new Home: Cockpit and Roadmap': { act: 'home' },
  'Costs in other currencies, and costs that end': { step: 6, find: 'your real costs' },
  'Richer side panels': { step: 6, find: 'your real costs' },
  'Part-time what-if': { step: 8, open: ['lab'], find: ['manage scenarios', 'what-ifs'] },
  'Workings on more lines': { step: 2, find: 'show the working' },
  'Where should your money go?': { step: 4, find: 'where should your money go' },
  'Pay lines and a yearly pay rise': { step: 2, find: ['pay a year', 'pay and yearly pay rise'] },
  'Flags on costs that change': { step: 6, find: 'your real costs' },
  'Show the working': { step: 2, find: 'show the working' },
  'Choose scenarios for your accountant': { step: 10, find: ['accountant', 'tax pack'] },
  'Projected balances at retirement': { step: 2, find: 'super balance' },
  'Loan types': { step: 3, find: 'what do you owe' },
  'Help on every step': { act: 'help' },
  'A journey bar': { act: 'top' },
  'Sell things when you retire': { step: 2, find: 'things you own' },
  'Costs get personal': { step: 6, find: 'your real costs' },
  'Five-page setup': { act: 'setup' },
  'Vehicles in Costs': { step: 6, find: 'your real costs' },
  'Backup and restore, tidied': { act: 'backup' },
  'Yearly bills spotted in statements': { step: 6, find: ['bank statements'] },
  'Loan repayments come from What you owe': { step: 3, find: 'what do you owe' },
  'Undo and redo': { act: 'top' },
  'Dark mode': { act: 'settings' },
  'Smart search': { act: 'search' },
  'Settings': { act: 'settings' },
  'What-ifs side by side': { step: 8, open: ['lab'], find: ['manage scenarios', 'what-ifs'] },
  'Ideas to try, live': { step: 7, find: ['what are you doing about it'] },
  'Bank statement check': { step: 6, find: ['bank statements'] },
  'Tax pack and ideas playbook': { act: 'playbook' },
  'Property': { step: 2, find: 'investment properties' },
  'Things you own': { step: 2, find: 'things you own' },
  'Legacy and funeral wishes': { step: 5, find: 'funeral and final costs' },
  'Separate retirement ages': { step: 1, find: ['retires at', 'retire at'] },
  'A home page': { act: 'home' },
  'Bills and accounts': { step: 6, open: ['bills'], find: 'bills and accounts' },
  'Couples, loans and inheritance': { step: 5, open: ['inh'], find: 'inheritance' },
  'What-ifs and the crash test': { step: 9, find: 'how far do markets fall' }
};
const NEWS = [
  { d: '2026-12-23', t: 'Borrow from family, with the real numbers', b: 'In What-ifs, add "Borrow from family" to swap part of a bank loan for an interest-only loan from family. A plain before and after table shows how fast the bank loan clears, the interest you save on the rate, the interest you keep paying the family, what you still owe, and the cash it frees up each month.' },
  { d: '2026-12-22', t: 'More than one plan', b: 'Keep a separate plan for each person or idea, for example one for a parent. In the cloud-icon panel, name each plan, start a fresh one with setup, copy the current one, and switch between them. Each is saved on its own.' },
  { d: '2026-12-22', t: 'Setup covers what you own and owe', b: 'Setup now asks about your home, investment properties, cars and other loans, so your plan starts closer to real. Accounts come with plain descriptions and a small animation of how money moves between them, and you can opt in to a fuller starter list of costs, with school fees, uniforms and activities under each child.' },
  { d: '2026-12-22', t: 'Watch your whole journey', b: 'On the Story step, press Play your journey to watch your own plan move through the years. Pay arrives, bills, school fees and trips leave each account, loans shrink, super and shares grow, and the flow flips when work stops. Slow by default, with a slider to jump to any age.' },
  { d: '2026-12-22', t: 'Smart assist', b: 'Rest on a flag for a moment (or press and hold on a touchscreen) and a small bubble explains it. Flags are now neat coloured icons that open up when you point at them. Turn it all off, or change the wait, in Settings.' },
  { d: '2026-12-21', t: 'A livelier first visit', b: 'The tour is now a short animated story: tap Cosy, Comfy or Fancy and watch the retirement date move, then try a made-up couple with no typing. Setup is friendlier too: one short question at a time, a guide who talks you through it, icons on every choice, and you and your partner side by side on the numbers screen.' },
  { d: '2026-12-21', t: 'What-ifs side by side, tidier', b: 'Lighter, more compact comparison table, and a clearer chart with value guides. A plan that climbs far above the rest now ends at the top edge with its real figure shown.' },
  { d: '2026-12-20', t: 'Accountant pack brought up to date', b: 'Family loans now show their real balance and interest, novated leases and credit cards are described properly (pre-tax lease payments, residual and finance cost, card fees), scenario differences show plain words instead of codes, and a few notes and empty sections were fixed.' },
  { d: '2026-12-20', t: 'Clearer step bar', b: 'The steps you are not on now fade to grey, so the step you are on stands out. Hover or tap one and its colour comes back.' },
  { d: '2026-12-20', t: 'Quicker, smarter setup', b: 'Setup now takes you from Next to Next with sensible defaults already filled in: add your kids with a tap (named, with an even inheritance split and a kids costs line each), check ballpark salary, super, shares and savings, add a typical set of bank accounts in one tap, and pick a sensible set of cost groups. Couples get a Joint account automatically.' },
  { d: '2026-12-20', t: 'Welcome says it is about costs too', b: 'The welcome tour now says up front that Someday is as much about seeing where your money goes and trimming costs as it is about when you can stop work.' },
  { d: '2026-12-20', t: 'Smaller kid cards', b: 'Each child on the Costs step is now one tidy line: their name with a pencil to rename it, and their age in brackets that you can type over straight away.' },
  { d: '2026-12-21', t: 'Shorter sub-menu names', b: 'The sub-menu pills now use short names (PDF, Questions, Flags, Parameters, Sooner, Crash and so on) so they fit neatly on a phone or tablet.' },
  { d: '2026-12-21', t: 'Clearer step buttons', b: 'On steps without a sub-menu, the action buttons now show a short label (Statements, Add loan) so you can see what each one does.' },
  { d: '2026-12-21', t: 'Tighter header and crash screen', b: 'The step bar and tool row take less height, and the Market crash sliders sit side by side with a shorter chart, so more of the page shows at once.' },
  { d: '2026-12-21', t: 'More room on Goals', b: 'The "Planning my retirement" box is gone. Setup and the welcome Tour now sit in the button bar under the steps.' },
  { d: '2026-12-21', t: 'Better setup numbers', b: 'Setup now asks for each person\'s salary and super together, then shares and cash, with plainer hints.' },
  { d: '2026-12-21', t: 'Clearer privacy screen', b: 'Each privacy point now has its own icon and shorter wording, and there is a short note on why we built Someday.' },
  { d: '2026-12-21', t: 'A simpler first screen', b: 'The welcome tour is now two short screens: what Someday is and how it works in four lines, then how your information is handled.' },
  { d: '2026-12-21', t: 'What your week is made of', b: 'The Goals step now shows what your chosen weekly spend is made of: a bar and a list by cost group, with must-have against nice-to-have.' },
  { d: '2026-12-21', t: 'Round tool buttons', b: 'On steps with a sub-menu, Statements, Help and Tips are separate round icon buttons beside the sub-menu again, instead of a second pill.' },
  { d: '2026-12-21', t: 'Arrow always lands on a bar', b: 'Fixed the little arrow sometimes landing in the gap between the Help/Tips bar and the sub-menu after switching steps.' },
  { d: '2026-12-21', t: 'Cleaner sub-menu', b: 'Removed the dark outline around the selected sub-menu item, and the little arrow no longer cuts into it.' },
  { d: '2026-12-21', t: 'Tips, not Ideas', b: 'The lightbulb button beside the sub-menu is now called Tips, so it no longer clashes with the Ideas step.' },
  { d: '2026-12-21', t: 'Matching button bars', b: 'Help, Ideas and the sub-menu now share one look on every step: the same height, font, icon size and colours.' },
  { d: '2026-12-21', t: 'Arrow sits on the sub-menu', b: 'Help and Ideas now sit to the left of the sub-menu, and the little arrow always points at the sub-menu bar itself, snug against its top edge.' },
  { d: '2026-12-21', t: 'Ideas panel scrolls into view', b: 'Tapping the Ideas bulb now scrolls the panel into view below the header, so you no longer have to scroll up to find it.' },
  { d: '2026-12-21', t: 'Sub-menu no longer shrinks', b: 'Fixed the Later life sub-menu collapsing to one item with a wobbly animation. It now keeps its full width and stays still.' },
  { d: '2026-12-21', t: 'Help and Ideas beside the sub-menu', b: 'The Help (i) and Ideas (bulb) buttons now sit next to the sub-menu and step buttons instead of the top bar. The Ideas button shows how many ideas there are, and the old Ideas to try card at the bottom of each step is folded into that one panel.' },
  { d: '2026-12-21', t: 'Why one property option beats another', b: 'Each property option now says why in plain words, with a Show the maths button that splits its result into the old home released, price growth, loan interest, rent and buying or selling costs. The header also explains why the top option is ahead of the next one.' },
  { d: '2026-12-21', t: 'Sub-menu stays under its step', b: 'Fixed the sub-menu sometimes jumping to the left edge instead of sitting under the step you are on. It now re-checks its position whenever the screen settles, so it corrects itself.' },
  { d: '2026-12-20', t: 'Actions sit beside the sub-menu', b: 'Each step\'s main buttons are now small icons next to its sub-menu, instead of a whole row or panel of their own: a new purchase idea and the property showdown on Ideas, uploading and reviewing bank statements on Costs, and uploading statements or adding a loan on Owe. Hover or long-press an icon to see its name.' },
  { d: '2026-12-20', t: 'See your whole journey', b: 'The top of every step now shows all 11 steps as one connected path, with a colour for each stage (Basics, Money, Explore, Answer, Share). Steps you have passed fill in, where you are is highlighted with its headline number, and the parts inside a step drop down from it. Tap any step to jump.' },
  { d: '2026-12-20', t: 'Names are optional in setup', b: 'You can skip names. We will call you "You" and your partner "Spouse" until you say otherwise.' },
  { d: '2026-12-20', t: 'Foreign-currency costs keep their size', b: 'Changing how often a cost in another currency is paid no longer makes it jump when the live exchange rate refreshes.' },
  { d: '2026-12-20', t: 'Tools in the side panel', b: 'On the Costs step, bank statements, Bills, Partners and Working years are now small icon buttons at the top right of the dark panel. Bills, Partners and Working years open as pop-ups instead of long sections at the bottom. Tap outside or press Escape to close.' },
  { d: '2026-12-20', t: 'Friendlier cost groups', b: 'Each cost group now has its own icon and colour, and a small bar showing how much of your spending it takes up, so the big ones jump out at a glance.' },
  { d: '2026-12-20', t: 'Costs step: one set of totals', b: 'The two big Today and In retirement boxes at the top of the Costs step are gone. The same numbers already sit in the dark panel on the right, so the cost groups now start higher up the page.' },
  { d: '2026-12-20', t: 'A proper welcome for new users', b: 'First time in, you now get a short welcome: what Someday is, how it works in four steps, and exactly what happens with your information (it stays on your device). Replay it any time with Welcome tour next to your details on the first step.' },
  { d: '2026-12-20', t: 'See costs by when they stop or start', b: 'On the Costs step, switch between By topic and By when. By when groups your costs into those that end before you retire, those that carry on, and those that only start once you stop work.' },
  { d: '2026-12-20', t: 'Date boxes no longer overlap', b: 'The date and month boxes (rego, insurance, lease end and more) now stay inside their column on iPad and iPhone instead of running into the box next to them.' },
  { d: '2026-12-20', t: 'Duplicate a cost', b: 'Open a cost\'s settings (the three dots) and tap Duplicate to copy it with the same amounts, group and account, ready to rename.' },
  { d: '2026-12-20', t: 'Search finds costs properly', b: 'The search icon at the top now finds a cost by its account, group, who it is with, Must or Nice, a flag or its amount, and lists up to 30 matches. Try derrick, nice trim or 1055.' },
  { d: '2026-12-20', t: 'Lease: from car price to what is left', b: 'Add the car\'s drive-away price and the total number of lease payments, and the lease working shows every step: price, what the lender charges on top, payments already made, and what is still to pay.' },
  { d: '2026-12-20', t: 'Lease running costs shown separately', b: 'The lease working table now has its own running-costs column, kept apart from what is still left to pay.' },
  { d: '2026-12-20', t: 'Clearer lease numbers', b: 'The lease now says plainly that what you owe is what is left to pay on it, not the price of the car, and its "How we got" table shows the lease payments and the final payment instead of folding in the running costs.' },
  { d: '2026-12-20', t: 'Balances that keep themselves up to date', b: 'Give a loan or card balance the date it was true on, and each month we add the interest and take off your repayment, so what you owe stays current. Typing a new balance sets the date to today.' },
  { d: '2026-12-20', t: 'Electric car leases, before tax', b: 'A novated lease on an electric car now comes out of pay before tax with the GST taken out, which matches a real lease quote: the take-home hit is roughly half the lease cost.' },
  { d: '2026-12-20', t: 'Lease panel tidy-up', b: 'The lease-ends month box now lines up with the other fields on iPad and iPhone.' },
  { d: '2026-12-20', t: 'Bank check on the loans step', b: 'The statement buttons now sit on the "What do you owe?" step as well as Costs, so a credit card statement can update your card right where the card lives.' },
  { d: '2026-12-20', t: 'Vehicle details in Paperwork', b: 'Each car now has a card in Paperwork: plate, make and model, VIN, when rego and insurance run out, the policy number, the amount it is insured for and links to the insurance certificate and registration certificate. It flags a renewal due within 60 days.' },
  { d: '2026-12-20', t: 'More detail on novated leases', b: 'Enter the lease payment, the running costs it covers, payments left, the final payment and who the lender is. The planner works out what comes out of pay, what you still owe, and lets you choose what happens at the end: pay it out, hand it back or start a new lease.' },
  { d: '2026-12-20', t: 'Novated leases and loan icons', b: 'A new loan type for a novated lease that comes out of your pay. Enter what comes out before and after tax, when it ends and any final payment. The planner counts the tax saving, keeps it out of your costs and lifts your take-home when the lease ends. Pay-it-down loans also show a home, property or car icon for what they are for.' },
  { d: '2026-12-20', t: 'Credit card statements', b: 'Add a credit card statement in Bank check and it now spots the card: what you owe, the rates, the fees and every interest-free plan with its end date. One tap fills your card loan, and it shows what happens if you only pay the minimum. Fees, interest and reversed payments are sorted properly too.' },
  { d: '2026-12-20', t: 'Credit cards as a loan type', b: 'Pick Credit card on any loan. Add the standard rate, an interest-free amount and how many months it lasts, plus monthly account, per-payment and annual fees. The planner blends the interest-free period into one rate and adds the fees to your Costs step.' },
  { d: '2026-12-20', t: 'What is a loan for?', b: 'Each loan now says what it is for: your home, one of your investment properties, a thing you own, or nothing in particular. A loan on an investment property counts toward that property\'s equity using its real balance. Open a loan, then the Type tab.' },
  { d: '2026-12-20', t: 'Loan contracts in Documents', b: 'The Documents section now lists every loan with a link to its contract or family loan agreement, and says how many are still missing one. It is the same link you set on What you owe, so adding it in either place updates both.' },
  { d: '2026-12-19', t: 'Slimmer top of every page', b: 'Back and Next are now round arrows at each end of the step bar, the info and ideas buttons moved up beside search, the title row is gone, and the steps you are not on fade back. "Show everything on one page" lives in Settings under Layout.' },
  { d: '2026-12-19', t: 'Show the working on every card', b: 'The cards on the right of Later life, Ideas, Costs, Owe and Have now have a Show the working button on every row, so you can see how each number was built: legacy, home equity, property ideas, must-haves, what is left each month and more.' },
  { d: '2026-12-19', t: 'A clearer Story timeline', b: 'Each tick along the bottom now reads one name and age per line, for a couple: you on top, your partner underneath. Chapters and the chart are linked: tap a chapter and its years light up on the chart. Your partner\'s pension age and plan-to age show as pins when there is room.' },
  { d: '2026-12-19', t: 'Pick scenarios for the Accountant pack', b: 'Choose which scenarios go in the PDF from a small searchable dropdown. The baseline is always in, and each chosen scenario shows only what differs. The section is much shorter.' },
  { d: '2026-12-19', t: 'Level-two step navigation', b: 'Steps with several sections now show a small row of numbered stops under the step bar. Tap one to glide to that section, and a stem connects it to the step above.' },
  { d: '2026-12-19', t: 'Path, tax ideas and one action list', b: 'Path now holds your ranked next steps, the one action list, tax ideas from your numbers and property options. The questions only an accountant can answer sit in the Tax pack.' },
  { d: '2026-12-19', t: 'The Story page', b: 'Where you land and what is left over: a chart from today to the end, the numbered chapters of your story, how your pot grows and shrinks, and your scenarios side by side.' },
  { d: '2026-12-18', t: 'Tap the numbers in an idea', b: 'In the bright ideas on What you owe, the numbers are now yellow pills. Tap one (how much family lends, what they earn at the bank, the rate you pay them, their tax rate) and slide it to watch the savings change, then send it to a what-if.' },
  { d: '2026-12-18', t: 'Try extra repayments with a slider', b: 'The "Small extra repayments" bright idea on What you owe now has a slider. Drag it to see how many years sooner a loan clears, the interest saved and what it does to your pot, then send it to a what-if.' },
  { d: '2026-12-18', t: 'Bright ideas on every step', b: 'Tap the lightbulb next to the info button on any step for a few real ideas, using your own numbers where we can. Flag the ones you like as Do, Ask or Decide and they land on your action list.' },
  { d: '2026-12-18', t: 'Interest, tucked away', b: 'The interest bill and the family loan details now sit behind a small Interest button under each loan, so the page stays calm. The headlines (the interest bill a year, and what stays in the family) live in the right-hand panel.' },
  { d: '2026-12-17', t: 'Keeping it in the family', b: 'Borrowing from parents instead of a bank? Open a loan\'s type panel and mark who lent it. You will see how much interest stays in the family against what a bank would charge, a five-step checklist for a proper loan agreement (written, terms, security, the lender\'s will, tax), and plain notes on tax, the pension and estates.' },
  { d: '2026-12-17', t: 'The interest bill', b: 'Every loan on What you owe now shows what it costs in interest: a year, a month, and over the life of the loan, with a bar of what you owe against the interest on top. A red banner adds it all up across your loans.' },
  { d: '2026-12-17', t: 'Gifted family loans are not counted as owing', b: 'If a family loan is set to interest only with the capital a gift, it no longer counts in what you owe, the Owe chip, the net position or the accountant pack. You still see it, marked as gifted, with the interest you pay.' },
  { d: '2026-12-17', t: 'How far to your number', b: 'The bar on your retirement card now splits into what you have today, what is still to build by the time you stop, and a marker for the pot you need. The line under it says it in words.' },
  { d: '2026-12-17', t: 'Boost it and Grow it', b: 'The Ideas step now starts with safe ways to boost your pot: top up super every year, catch up on unused super cap if you qualify, or sell the family home and put up to $300,000 each into super. Under it, Grow it puts the same money into shares or a second property so you can see which stops work sooner.' },
  { d: '2026-12-17', t: 'A clearer pot chart', b: 'Your pot chart now has dollar lines, a dashed line for when you are down to five years of costs, and an age slider. Slide or tap any year to see your pot and how many years of costs it covers.' },
  { d: '2026-12-17', t: 'A clearer money picture', b: 'The Results chart now has three panels lined up by age: where your money comes from each month, where it goes (loan repayments and each of your cost groups on their own), and what you have and owe, with your pot and your loans together. Tap any year to see the numbers.' },
  { d: '2026-12-17', t: 'Workings on more numbers', b: 'Employer super, ahead or short of what you need, investment property, your costs in retirement, the pot you need, usable equity and what you could afford now all have a Show the working button that lays out each step. Every loan on What you owe now has its own year-by-year table, and the right-hand totals (everything you owe, interest still to pay, what you pay back) show the working too.' },
  { d: '2026-12-17', t: 'A new Home: Cockpit and Roadmap', b: 'Home now has two views. Cockpit has your road, a lane for each of you with your own retirement age, plus your two most-used what-ifs shown as diamonds on the same years, and tap-to-switch plan rows. Every tile has chips that jump to the exact section the number comes from. Roadmap adds your pot across your life, what is up next and where the money goes.' },
  { d: '2026-12-17', t: 'One action list', b: 'Flag anything as Cut, Do, Ask or Decide: a bank finding, a cost line or a quest. They all land in one list on Results with who is doing it, a note, and what each cut saves a year, to retirement and to 95. Cuts only leave your plan when you press Apply, and you can try them all as a what-if. Things to ask your accountant also go into the Tax pack and its PDF.' },
  { d: '2026-12-17', t: 'Your way of checking the bank', b: 'Bank check now has three styles, pick the one that suits you at the top: a four-step Check-up, Quick sort (one charge at a time: add it, already have it, not a cost, or cancel it), or In place (findings flagged on your cost groups). It also reads a PayPal activity file, so the vague PayPal lines on your bank statement turn into the real merchants.' },
  { d: '2026-12-17', t: 'Smarter found charges', b: 'Each charge found in your bank statements now says what to do (add it, worth a look, or suggest cancelling) with what it does to your pot. Tap the payments to see every transaction with its date and account, and use Already in my plan as to match a charge to a cost you already have. Each cost line also shows what it costs a year, to retirement and to 95.' },
  { d: '2026-12-17', t: 'Not a cost', b: 'Charges found in your bank statements now have a Not a cost button: use it for things you will cancel or that are not really costs, and they leave the list and the pot sums. A note lets you bring them back. Bank fees like unpaid-payment fees no longer show up as costs to add.' },
  { d: '2026-12-17', t: 'Calendar badges match your accounts', b: 'On a cost line, yearly and quarterly badges now wear the colour of your saving pot account, weekly to monthly wear your direct debit account colour, and once-off wears your daily account colour. Change an account name or order in Settings and the colours follow.' },
  { d: '2026-12-17', t: 'Trash cans, and a second tap to delete', b: 'Every delete button is now a trash can. Tap it once and it turns red and says Delete?, tap again to confirm, or leave it and it goes back. The cross on a cost row is now an arrow that just closes it.' },
  { d: '2026-12-17', t: 'A real loan planner', b: 'Tap the calculator on any loan: a chart of what you owe, when it started and its term (so we know the bank minimum), I want it gone by a year, ideas like fortnightly or an offset account with a Try it button, and what your repayment would be if rates rise.' },
  { d: '2026-12-17', t: 'Market crash is now a what-if', b: 'The crash test no longer changes your baseline. Add Market crash to any what-if, or save the one you set up on Results, and compare it side by side with your other plans. Results now shows where a fall would hit (super, shares, cash, home) and what it does to your plan.' },
  { d: '2026-12-17', t: 'Insurance on the Legacy step', b: 'Keep your life, TPD, trauma and income protection policies in one place: who is covered, inside or outside super, the amount, premium, insurer, policy number and who it is paid to. Totals show for each of you, and the accountant PDF lists them.' },
  { d: '2026-12-17', t: 'A clearer Money in and out chart', b: 'The Results chart now stacks where your money comes from each month (pay, rent, savings, Age Pension) against a dark line for your costs. Retirement and pension age are marked, big one-off costs get a dot, and a headline says if you are covered or when the money runs out. Tap or hover any year for the numbers.' },
  { d: '2026-12-17', t: 'Home options made simpler', b: 'Pick a path and you now see a three-step story of what happens (today, when you move, after), and only the boxes that path needs. "Buy your next home now" is renamed "Buy your retirement home now".' },
  { d: '2026-12-17', t: 'Home options in plain words, with workings', b: 'Stay put, downsize, buy your next home or add an investment now show exactly how the numbers work, what you could afford, and a side-by-side table. Short or Spare tells you if your pot covers what you need.' },
  { d: '2026-12-17', t: 'Spending health from your bank statements', b: 'Add your statements in Bank check and the new Health tab says it straight: how much has no home yet, small buys and habits that add up, fees and overdraws, accounts that need topping up, and whether spending is creeping up. Each message has a button to fix it.' },
  { d: '2026-12-17', t: 'Costs in other currencies, and costs that end', b: 'Open a cost and pick a currency: it converts at the live rate (only the currency code is sent). Turn on Ends when someone passes to stop a cost, like help for a relative, at their life expectancy.' },
  { d: '2026-12-17', t: 'Richer side panels', b: 'Have, Property ideas, Legacy and Costs now show real calculations beside you: ahead or short of what you need, what each idea costs to hold, the estate step by step, and costs per week with your biggest lines.' },
  { d: '2026-12-17', t: 'Tap a news item to go there', b: 'Each item here now has a Show me link that jumps to the part of the app it changed. Search also knows about every new feature.' },
  { d: '2026-12-17', t: 'Part-time what-if', b: 'What-ifs now has Part-time or shorter week: pick the days you work, who, and from which year. Pay, bonus and employer super scale down, and the plan shows when you could retire.' },
  { d: '2026-12-17', t: 'Workings on more lines', b: 'Show the working now covers your home, each car or thing you own (with depreciation and swaps), what you own, your retirement pot and what you owe. Each row also says what it will be by retirement.' },
  { d: '2026-12-17', t: 'Where should your money go?', b: 'On Property ideas: keep your home, downsize at retirement, buy your retirement home now (rent it, then move in), or buy an investment. Each runs through your real plan.' },
  { d: '2026-12-17', t: 'What\'s new', b: 'This list. The sparkle pulses when something new has landed in the last 3 days.' },
  { d: '2026-12-17', t: 'Pay lines and a yearly pay rise', b: 'Break pay into base, allowances and bonus, and set a yearly rise (3% to start). Super and take-home follow.' },
  { d: '2026-12-17', t: 'Flags on costs that change', b: 'A small flag on the amount shows a cost has a dated change. Coral goes up, green goes down.' },
  { d: '2026-12-17', t: 'Show the working', b: 'Tap the small chart icon beside super, shares, savings or your pot to see each year\'s growth and top-ups.' },
  { d: '2026-12-17', t: 'Choose scenarios for your accountant', b: 'The tax pack shows the baseline in full and lists only what differs for the what-ifs you pick.' },
  { d: '2026-12-17', t: 'Projected balances at retirement', b: 'What you have now shows where super, shares, savings and your pot are heading by retirement.' },
  { d: '2026-12-17', t: 'Loan types', b: 'Capital and interest, interest only, interest free, or a family loan where the rest is a gift. A free loan can be called in.' },
  { d: '2026-12-17', t: 'Help on every step', b: 'The i button beside Back explains each field and what it does to your plan.' },
  { d: '2026-12-17', t: 'A journey bar', b: 'The steps are a path with a glowing current step. Swipe it on a phone.' },
  { d: '2026-12-17', t: 'Sell things when you retire', b: 'Cars and other things can be sold at retirement, or swapped every N years, once in the year they fall due.' },
  { d: '2026-12-17', t: 'Costs get personal', b: 'A Your home card, a card per child, and a With who field for providers.' },
  { d: '2026-12-17', t: 'Five-page setup', b: 'A friendlier first run: purpose, about you and home, goal, accounts, ready.' },
  { d: '2026-12-16', t: 'Vehicles in Costs', b: 'Each car gets its own running costs and a replacement set-aside, added from one + button.' },
  { d: '2026-12-16', t: 'Backup and restore, tidied', b: 'Download a file, open a file, one compact screen.' },
  { d: '2026-12-16', t: 'Yearly bills spotted in statements', b: 'The statement reader now finds yearly repeats like rego, not just monthly ones.' },
  { d: '2026-12-16', t: 'Loan repayments come from What you owe', b: 'No double entry: loans live in one place and show read-only in Costs.' },
  { d: '2026-12-15', t: 'Undo and redo', b: 'Two icons at the top step back and forward through your edits.' },
  { d: '2026-12-15', t: 'Dark mode', b: 'Light, dark or match your device, from the moon icon or Settings.' },
  { d: '2026-12-15', t: 'Smart search', b: 'Tap the magnifier and type anything, like super or funeral, to jump to it.' },
  { d: '2026-12-15', t: 'Settings', b: 'Accounts, cost groups (rename, add, remove) and setup live behind the cog.' },
  { d: '2026-12-15', t: 'What-ifs side by side', b: 'Compare the baseline and two what-ifs in aligned rows, with better and worse highlighted. Changed fields pulse yellow.' },
  { d: '2026-12-15', t: 'Ideas to try, live', b: 'Trim costs, boost super, pay a loan faster: drag a slider, watch the date move, then add it to a what-if.' },
  { d: '2026-12-15', t: 'Bank statement check', b: 'Upload several PDF or CSV statements. Repeat charges are sorted into groups, matched to your plan, and the unplanned ones show what they cost your retirement.' },
  { d: '2026-12-15', t: 'Tax pack and ideas playbook', b: '34 researched Australian tax, super, property, pension and estate ideas, a PDF for your accountant, and notes on every idea.' },
  { d: '2026-12-15', t: 'Property', b: 'Your home and investment properties together, property ideas, sell a property with capital gains tax, and buy or sell as a what-if.' },
  { d: '2026-12-15', t: 'Things you own', b: 'Cars, boat, business: worth, replacement and whether they count in your pot.' },
  { d: '2026-12-15', t: 'Legacy and funeral wishes', b: 'Estate by age, who inherits, and funeral wishes with typical Simple, Standard or Full costs you can override.' },
  { d: '2026-12-15', t: 'Separate retirement ages', b: 'Each partner can stop work in a different year.' },
  { d: '2026-12-15', t: 'A home page', b: 'Tap the Someday logo for a one-screen summary, including where each pay goes.' },
  { d: '2026-12-14', t: 'Bills and accounts', b: 'Weekly to yearly frequencies, who pays, which account, and a saving pot for yearly bills.' },
  { d: '2026-12-14', t: 'Couples, loans and inheritance', b: 'Partners side by side, loans with payoff dates and interest, and expected inheritances with timing.' },
  { d: '2026-12-14', t: 'What-ifs and the crash test', b: 'Try a market fall, a move, a downsize or a cost change and see the effect on your retirement date.' },
  { d: '2026-12-14', t: 'Someday arrives', b: 'Say what you want, what you have, and see the date, the gap and what to do about it.' },
];
const HELP = {
  11: { t: 'Path: what to do next, in order', i: 'Every move we tested on your real plan, best first, the way an accountant would sequence them.', f: [
    ['Who it is for', 'Tap a name to see only the moves for that person. Moves for both of you show under each name.', 'Super and bank loans are not shared the same way, so the best next step can differ for each of you.'],
    ['The tags', 'Start here, Worth a go, Sooner but costs you, No real change.', 'Sooner but costs you means it brings your date forward but leaves you with less in the pot. Think about it before you do it.'],
    ['All together', 'What happens if you do every move that changes the plan, each kind once.', 'Moves overlap, so the total is not a simple sum. It is the plan re-run with them all on.'],
    ['Ask your accountant', 'Things we cannot put a number on, but a good accountant will raise.', 'Add one to your actions and it lands in your Tax pack and your action list, assigned to the right person.']] },
  1: { t: 'Goals: what you are aiming for', i: 'Two choices set the finish line everything else is measured against.', f: [
    ['Retire at', 'The age you want to stop working.', 'Later means more years saving and fewer years drawing down, so the money lasts easier. Earlier is the opposite.'],
    ['Partner retire at', 'Your partner\'s own stop-work age (couples only).', 'Their pay stops at their age, not yours. The plan runs on both of you together.'],
    ['A good week', 'What you want to spend each week in retirement, in today\'s dollars: Cosy, Comfy, Fancy, or My numbers.', 'Sets the size of the nest egg you need. My numbers uses your own costs from the Costs step.'],
    ['About you', 'Who it\'s for, your ages and your home, from setup. Tap Change to edit.', 'Ages decide how many working years are left and when super and the age pension open up.']] },
  2: { t: 'Have: what you own today', i: 'Everything that counts towards paying for retirement, plus the things you keep.', f: [
    ['Pay and yearly pay rise', 'What each of you earns before tax. Tap Break it down to list base pay, allowances and bonuses separately, and set a yearly rise.', 'Pay, bonuses and the 12% employer super on top all rise each year until you stop work. 3% is a small real raise above inflation; set it lower to be cautious.'],
    ['Super', 'Your superannuation balance.', 'Usually the biggest pot. It grows with the returns you assume and opens up from age 60.'],
    ['Shares and cash', 'Investments outside super, and savings in the bank.', 'Counted at full value toward your retirement spending. Cash earns less than shares.'],
    ['Your home', 'What it\'s worth, what you owe, and how fast you expect it to grow above inflation.', 'You don\'t spend it, but the equity feeds the property ideas and a home sale or move.'],
    ['Investment properties', 'Value, loan and rent for each one.', 'Adds equity, rent coming in and running costs going out.'],
    ['Things you own: Worth $', 'What you could sell it for today.', 'Counts in your savings only if Pot is on, or when it is sold at retirement.'],
    ['New cost $ and Swap every', 'What a new one costs, and how often you replace it. It is N yrs old sets the first swap.', 'Each swap is a one-off cost in the year it falls due, so Costs and your retirement date allow for it.'],
    ['Pot', 'Count this thing as part of your retirement savings today.', 'Adds its Worth $ to your savings now. Leave it off for things you plan to keep and use.'],
    ['Sell when I retire', 'Sell it the year you retire and do not replace it again.', 'Adds its Worth $ to your savings that year and stops the replacement costs. Handy for going down to one car.']] },
  3: { t: 'Owe: loans and debts', i: 'What you owe, what it costs and when it clears.', f: [
    ['Balance, rate and repayment', 'What\'s left on each loan, its interest rate, and what you pay each month.', 'Repayments come out of your cash flow, interest adds up over the life of the loan, and anything left at retirement is paid from your savings.'],
    ['Loan type', 'The icon on each loan: capital and interest, interest only, interest free, free but can be called in, or a family loan where the rest is a gift.', 'Interest only keeps what you owe the same. A family gift loan is never repaid, so it is not taken off your savings at retirement, but its interest is still paid.'],
    ['Home loan link', 'Ties your home loan to the home on the Have step.', 'Keeps what you owe on the home the same in both places.'],
    ['Loan calculator', 'The small icon on each loan.', 'Try extra repayments and see the payoff date and interest saved before changing anything.']] },
  4: { t: 'Property ideas: could you buy more?', i: 'Test a purchase before you commit. Nothing here changes your plan until you try it as a what-if.', f: [
    ['Equity and affordability', 'What you could borrow against, from your home and existing properties.', 'Shows whether another purchase stacks up, with the deposit and costs.'],
    ['Price, deposit and costs', 'What it costs to buy and hold.', 'Drives the loan size, the yearly cash flow and the money tied up.'],
    ['Rent, growth and holding years', 'Income, how fast it might grow, and how long you keep it.', 'Sets the rent coming in against the costs, and what it is worth when you sell or retire.'],
    ['Try it as a what-if', 'Adds the idea to a scenario.', 'Shows how it moves your retirement date, without touching your baseline.']] },
  5: { t: 'Later life: coming in, care and left behind', i: 'Money you might receive, care in your 80s, and what you leave for the people you care about.', f: [
    ['Inheritances you expect', 'The amount, the age you expect it, how sure you are, and how many share it.', 'Adds that money at that age. A lower sureness counts for less, so the plan stays honest.'],
    ['Wills and documents', 'Where each will, power of attorney, nomination and policy is kept, with a link to it.', 'Only the link is saved, never the file. It is for finding things fast and for your accountant.'],
    ['Aged care', 'None, care at home, or a care home, from what age. Couples set it for each person.', 'Adds those costs late in life so your pot is tested against them. Each person counts from their own age, so an age gap matters.'],
    ['What you leave behind', 'Your kids, how it is shared, and how much of your super is still there at the end.', 'Shows what is left for them after tax. It doesn\'t change when you can retire.'],
    ['Funeral wishes', 'Pick a size and an amount.', 'Allowed for at the end so the people left don\'t have to find it.']] },
  6: { t: 'Costs: where the money goes', i: 'Line by line, what you spend now and what you will spend retired.', f: [
    ['Now $ and Retired $', 'What the cost is today while working, and in retirement.', 'The retired total sets your weekly spend, which sets the nest egg you need.'],
    ['How often', 'Week, fortnight, month, quarter, year, one-off, or every N years.', 'Turns every bill into a monthly figure and warns about big yearly ones.'],
    ['Paid from', 'The account the money comes out of.', 'Shows the right amount to set aside in your saving pot for yearly bills.'],
    ['Must or nice', 'Whether you can\'t skip it or it is a treat.', 'Trim targets and the Sooner step use it, so you can trim nice-to-haves first.'],
    ['Coming up', 'Bills due in the next 12 months.', 'Shows what to put aside so a yearly bill never surprises you.'],
    ['Bank check', 'The statement icon at the top uploads a bank statement.', 'Compares your real spending with these lines, finds unplanned costs and lets you add them.']] },
  7: { t: 'Sooner: get there faster', i: 'Try the levers that bring your retirement date forward.', f: [
    ['Extra saving a week', 'More put aside each week.', 'Grows the nest egg faster, so the earliest age to retire comes down.'],
    ['Trim costs', 'Cut nice-to-haves, and must-haves too if you want.', 'Lowers your retirement spend, so you need a smaller nest egg.'],
    ['Pay extra off loans', 'Extra repayments on what you owe.', 'Clears the loan sooner and saves interest.'],
    ['Investment risk and the world', 'Cautious, balanced or growth, and the inflation you assume.', 'Higher risk can grow more but swings harder, and inflation raises what you need.']] },
  8: { t: 'What-ifs: compare plans', i: 'Scenarios sit side by side, each a copy of your baseline with a few changes.', f: [
    ['Baseline', 'Your real plan, as set up on the other steps.', 'Never changed by a what-if. Everything not changed in a what-if follows the baseline.'],
    ['Changes', 'Add an inheritance, buy a property, move home, spend more, change returns or trim costs.', 'Only that column moves, and a yellow pulse marks what differs from baseline.'],
    ['Pick a column', 'The selector at the top of each column.', 'Choose which what-ifs to compare, up to three at once.']] },
  9: { t: 'Results: your answer', i: 'The date, the gap, and what to do about it. This page only reads your numbers.', f: [
    ['Retire at', 'The earliest age your plan holds up.', 'Comes from everything on the other steps. Change the numbers there, not here.'],
    ['Nest egg at an age', 'Pick an age to see what you would have.', 'Shows how much is left over, or how far short you are.'],
    ['Crash test', 'What happens if markets fall just as you retire.', 'Tests whether the plan survives a bad start.'],
    ['Three ways to get there sooner', 'The biggest levers for your plan.', 'Each is a quick try. Use the Sooner step to test them properly.']] },
  10: { t: 'Tax pack: for your accountant', i: 'A plain summary you can hand over. Nothing here changes your plan.', f: [
    ['Accountant pack', 'Your plan as a clean page or PDF.', 'Hand it over so the advice starts from your real numbers.'],
    ['Tax ideas from your numbers', 'Tax, super and savings ideas worth a conversation.', 'Tick the ones you want to raise and add a note for each. They go in the accountant PDF.'],
    ['Ledger and accounts', 'The numbers behind the pack.', 'Check them before you share.']] }
};
const syncRepl = (costs, id, oldV, newV) => (costs || []).map((c) => (c.repl && c.veh === id && Math.abs((Number(c.amt) || 0) - oldV) < 0.5) ? Object.assign({}, c, { amt: newV, ret: c.stop ? 0 : Math.round(newV / Math.max(1, Number(c.every) || 10) / 12 * 100) / 100 }) : c);
const replLine = (a, every) => { const ev = Math.max(1, Math.round(Number(every) || Number(a.rep)) || 10), amt = rv(a); return { id: 'rp' + a.id, cat: 'cars', veh: a.id, repl: true, name: 'Replace ' + (a.name || 'vehicle'), freq: 'e', amt, every: ev, eNow: false, now: 0, ret: Math.round(amt / ev / 12 * 100) / 100, kind: 'must' }; };
// What each typical account is for, shown under the account in setup and Settings. Your own words (desc) win over these.
const ACCT_INFO = [
  [/annual|jar|saving pot/i, 'Topped up from your Everyday account a little each pay, for the things that catch you out: car rego, licences, insurance renewals, school fees.'],
  [/bills/i, 'Topped up from your Everyday account. Direct debits and regular payments come out of it: power, phone, insurance, bills that repeat within a month.'],
  [/everyday|daily|spending/i, 'Where your pay and other incomings arrive, and the account your cash card is linked to. Groceries, fuel and going out come from here, and everything else is topped up from it.'],
  [/offset/i, 'A savings account linked to your home loan. What sits in it cuts the interest you pay.'],
  [/holiday|travel/i, 'Money put aside for trips so it does not leak into everyday spending.'],
  [/credit/i, 'Spend now, pay later. Best cleared in full each month so it never costs interest.'],
  [/joint/i, 'Shared by both of you for household costs.'],
  [/saving/i, 'Fed from your Everyday account. Money you are keeping, not spending. It counts toward your plan.']
];
const acctDesc = (a) => { if (!a) return ''; if (a.desc !== undefined && a.desc !== null) return String(a.desc); const nm = String(a.name || ''), m = ACCT_INFO.find((x) => x[0].test(nm)); return m ? m[1] : ''; };
const acctRole = (accts, role) => { const f = (re) => accts.find((a) => re.test(String(a.name || ''))); return role === 'jar' ? (accts.find((a) => a.pot) || f(/annual|jar/i)) : role === 'bills' ? f(/bills/i) : f(/everyday|daily|spending/i); };
// An opt-in starter set of costs: groups (level 1) with typical lines (level 2). Amounts are Australian examples to replace.
const FULL_TREE = [
  ['home', 'Council rates and water', 3200, 'a', 'must', 'jar'], ['home', 'Electricity and gas', 260, 'm', 'must', 'bills'], ['home', 'Home and contents insurance', 2000, 'a', 'must', 'jar'], ['home', 'Repairs and maintenance', 1800, 'a', 'must', 'jar'], ['home', 'Lawn, garden and pest control', 60, 'm', 'must', 'day'],
  ['ess', 'Groceries', 950, 'm', 'must', 'day'], ['ess', 'Household and cleaning', 80, 'm', 'must', 'day'], ['ess', 'Pharmacy and toiletries', 60, 'm', 'must', 'day'], ['ess', 'Mobile phones', 90, 'm', 'must', 'bills'], ['ess', 'Home internet', 80, 'm', 'must', 'bills'],
  ['cars', 'Fuel', 250, 'm', 'must', 'day', 150], ['cars', 'Servicing and tyres', 1200, 'a', 'must', 'jar'], ['cars', 'Car insurance', 1400, 'a', 'must', 'jar'], ['cars', 'Registration and licence', 900, 'a', 'must', 'jar'], ['cars', 'Tolls and parking', 80, 'm', 'must', 'day', 40],
  ['health', 'GP, specialists and tests', 80, 'm', 'must', 'day'], ['health', 'Dental and optical', 1000, 'a', 'must', 'jar'], ['health', 'Medicines', 40, 'm', 'must', 'day', 100], ['health', 'Private health insurance', 330, 'm', 'must', 'bills'],
  ['indiv', 'Eating out and entertainment', 350, 'm', 'nice', 'day'], ['indiv', 'Holidays and trips', 4000, 'a', 'nice', 'jar'], ['indiv', 'Clothing and shoes', 150, 'm', 'nice', 'day'], ['indiv', 'Hobbies and sport', 100, 'm', 'nice', 'day'], ['indiv', 'Haircuts and beauty', 80, 'm', 'nice', 'day'], ['indiv', 'Gifts and celebrations', 1200, 'a', 'nice', 'jar'],
  ['subs', 'Streaming and music', 45, 'm', 'nice', 'bills'], ['subs', 'Cloud storage and software', 30, 'm', 'nice', 'bills'], ['subs', 'Gym or club memberships', 60, 'm', 'nice', 'bills'],
  ['pets', 'Pet food and supplies', 90, 'm', 'must', 'day'], ['pets', 'Vet and pet insurance', 1000, 'a', 'must', 'jar']
];
const KID_TREE = [['School fees and levies', 1500, 'a', 'must', 'jar'], ['Uniform, books and stationery', 600, 'a', 'must', 'jar'], ['Excursions and camps', 400, 'a', 'must', 'jar'], ['Sport and activities', 100, 'm', 'nice', 'bills'], ['Pocket money and clothes', 100, 'm', 'nice', 'day']];
const DEFAULT_COST_IDS = ['h1', 'h2', 'c1', 'c2', 'c3', 'c4', 'e1', 'e2', 'e3', 'e4', 'e5', 'e6', 'e7', 'i1', 's1', 's2', 's3'];
const fullCosts = (sh, cats, kids, defs) => {
  const accts = sh.accounts || [], has = (id) => cats.some((c) => c.id === id), r2 = (v) => Math.round(v * 100) / 100;
  const mk = (id, cat, name, amt, fq, kind, role, ret, kid) => { const a = acctRole(accts, role), now = fq === 'a' ? r2(amt / 12) : amt; const c = { id, cat, name, now, ret: ret === undefined ? now : ret, kind, freq: fq, amt }; if (a) c.acct = a.id; if (kid) c.kid = kid; return c; };
  let out = FULL_TREE.filter((x) => has(x[0])).map((x, i) => mk('fx-' + i, x[0], x[1], x[2], x[3], x[4], x[5], x[6]));
  if (has('kids')) kids.forEach((k) => KID_TREE.forEach((x, i) => out.push(mk('fx-k' + k.id + '-' + i, 'kids', x[0] + ' - ' + (k.name || 'Child'), x[1], x[2], x[3], x[4], 0, k.id))));
  const dm = {}; (defs || []).forEach((c) => { dm[c.id] = c; });
  const keep = (sh.costs || []).filter((c) => !/^fx-/.test(String(c.id)) && !(DEFAULT_COST_IDS.indexOf(c.id) >= 0 && dm[c.id] && Math.abs((Number(c.now) || 0) - dm[c.id].now) < 0.01 && !c.amt) && !(/^kc/.test(String(c.id)) && kids.some((k) => c.id === 'kc' + k.id) && has('kids')));
  return { costs: keep.concat(out), n: out.length };
};
// Several plans on one device: a list in someday-plans-v1, the first plan keeps the original storage key so nothing already saved moves.
const PLANS_KEY = 'someday-plans-v1';
const planKeyOf = (id) => (id === 'p1' ? 'someday-plan-v1' : 'someday-plan-v1-' + id);
const readPlans = () => { try { const m = JSON.parse(window.localStorage.getItem(PLANS_KEY) || 'null'); if (m && Array.isArray(m.list) && m.list.length) { if (!m.list.some((x) => x.id === m.active)) m.active = m.list[0].id; return m; } } catch (e) { /* ignore */ } return { active: 'p1', list: [{ id: 'p1', name: 'My plan' }] }; };
const writePlans = (m) => { try { window.localStorage.setItem(PLANS_KEY, JSON.stringify(m)); } catch (e) { /* ignore */ } };
const migrateVeh = (sh) => {
  const as = sh.assets || []; let costs = sh.costs || [], changed = false;
  const clean = costs.filter((c) => !c.ro && !/^debt:|^xrep/.test(String(c.id)));
  if (clean.length !== costs.length) { costs = clean; changed = true; }
  const na = as.map((a) => { if (!a) return a; let b = a; if (a.veh === undefined && isVehicle(a)) { b = Object.assign({}, b, { veh: true }); changed = true; } if (b.veh && Number(b.rep) > 0 && Number(b.val) > 0 && !b.replDone) { if (!costs.some((c) => c.repl && c.veh === b.id)) costs = costs.concat([replLine(b)]); b = Object.assign({}, b, { replDone: true }); changed = true; } return b; });
  return changed ? Object.assign({}, sh, { assets: na, costs }) : sh;
};
const assetCosts = (sh) => (sh.assets || []).filter((a) => a && Number(a.rep) > 0 && Number(a.val) > 0 && !a.replDone && !(sh.costs || []).some((c) => c.repl && c.veh === a.id)).map((a) => ({ id: 'xrep' + a.id, cat: 'cars', name: 'Replace ' + (a.name || 'item') + ' every ' + Math.round(Number(a.rep)) + ' years', now: 0, ret: rv(a) / Number(a.rep) / 12, kind: 'must' }));
const uiCosts = (sh) => allCosts(sh);
// ---- The journey picture: your accounts, costs, loans and pots drawn from your plan, moving through the years ----
const JourneyFlow = (() => {
  const NS = 'http://www.w3.org/2000/svg', INK = '#1B2340';
  const esc = (x) => String(x == null ? '' : x).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const fm = (n) => { n = Math.round(Math.abs(Number(n) || 0)); return n >= 1e6 ? '$' + (n / 1e6).toFixed(2).replace(/0$/, '') + 'm' : n >= 1e4 ? '$' + Math.round(n / 1000) + 'k' : '$' + n.toLocaleString('en-AU'); };
  const fr = (x) => x - Math.floor(x), clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const IC = {
    home: '<path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>',
    card: '<path d="M3 5h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="M1 10h22"/>',
    kids: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
    car: '<path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><path d="M9 17h6"/><circle cx="17" cy="17" r="2"/>',
    cart: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
    ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2z"/><path d="M13 5v2M13 11v2M13 17v2"/>',
    repeat: '<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
    heart: '<path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>',
    cap: '<path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/>',
    pulse: '<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
    paw: '<circle cx="7" cy="9" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="17" cy="9" r="1.8"/><path d="M12 12c-3 0-5 3-5 5 0 1.5 1 2 2.5 2s2-.5 2.5-.5 1 .5 2.5.5 2.5-.5 2.5-2c0-2-2-5-5-5z"/>',
    tag: '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><path d="M7 7h.01"/>',
    plane: '<path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
    bank: '<path d="M3 21h18M5 21V10M9 21V10M15 21V10M19 21V10M2 10l10-6 10 6"/>',
    brief: '<path d="M2 7h20v13H2z"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    unlock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
    wallet: '<path d="M20 12V8H6a2 2 0 0 1 0-4h12v4"/><path d="M4 6v12a2 2 0 0 0 2 2h14v-4"/><path d="M18 12a2 2 0 0 0 0 4h4v-4z"/>',
    trend: '<path d="M23 6l-9.5 9.5-5-5L1 18M17 6h6v6"/>'
  };
  const catIcon = (id, name) => {
    const k = { home: 'home', loans: 'card', kids: 'kids', cars: 'car', ess: 'cart', indiv: 'ticket', subs: 'repeat', family: 'heart', edu: 'cap', health: 'pulse', pets: 'paw' }[id];
    if (k) return k;
    const n = String(name || '').toLowerCase();
    const T = [[/school|educat|uni|tuition|learn/, 'cap'], [/health|medic|doctor|dental|optom|physio/, 'pulse'], [/\bpet|\bdog|\bcat\b|vet/, 'paw'], [/holiday|travel|trip|flight/, 'plane'], [/insur/, 'shield'], [/\bcar\b|vehicle|rego|fuel|transport/, 'car'], [/food|groc|essent|supermarket/, 'cart'], [/home|house|rent|mortgage|util|rates/, 'home'], [/kid|child|baby/, 'kids'], [/gift|giving|donat|family|support/, 'heart'], [/subscr|stream|member/, 'repeat'], [/fun|entertain|dining|personal|hobby|sport/, 'ticket'], [/loan|debt|card|credit/, 'card']];
    for (const t of T) if (t[0].test(n)) return t[1];
    return 'tag';
  };
  const PAL = ['#8EC5FF', '#FFC83D', '#F7A99B', '#9ED8C9', '#C9B8F2', '#F7C6A0', '#BFE3D0', '#FFD3E0', '#D6E8A0', '#B7D9FF', '#E7DBFF'];
  const S = (tag, at, par) => { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (par) par.appendChild(e); return e; };
  const H = (tag, st, html, par) => { const e = document.createElement(tag); if (st) e.style.cssText = st; if (html != null) e.innerHTML = html; if (par) par.appendChild(e); return e; };
  const sym = (k) => '<symbol id="jf-' + k + '" viewBox="0 0 24 24" fill="none" stroke="#1B2340" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">' + IC[k] + '</symbol>';
  const BTN = 'min-height:44px;border:2px solid #1B2340;border-radius:999px;padding:0 16px;background:#fff;font:800 14px Nunito,sans-serif;color:#1B2340;cursor:pointer;touch-action:manipulation';
  const SPEEDS = [['Slow', 0.08], ['Normal', 0.17], ['Fast', 0.5], ['Zoom', 1.6]];

  function mount(root, M, opt) {
    opt = opt || {};
    root.innerHTML = '';
    const N = M.N, A0 = M.A0, ra = M.ra, years = M.years;
    let T = clamp(opt.T || 0, 0, N), playing = !opt.paused, spIdx = opt.sp === undefined ? 1 : opt.sp, alive = true, raf = 0, last = performance.now(), lastNarr = '';
    try { if (window.matchMedia('(prefers-reduced-motion: reduce)').matches && opt.paused === undefined) playing = false; } catch (e) {}
    // ----- layout
    const X = { A: 6, AW: 116, H: 150, HW: 110, C: 300, CW: 180, LANE: 480, LANE2: 646, LN: 664, LNW: 212 }, W = 880;
    const rows = [];
    M.accts.forEach((a) => rows.push({ k: 'acct', a, id: a.id, name: a.name, pot: !!a.pot, loans: M.loans.filter((l) => l.acct === a.id) }));
    rows.push({ k: 'cash', id: '__cash', name: 'Savings', loans: [] }, { k: 'shares', id: '__shares', name: 'Shares', loans: [] });
    let y = 16; rows.forEach((r) => { r.h = Math.max(r.k === 'acct' ? 70 : 80, r.loans.length * 66 - 4); r.y = y; r.cy = y + r.h / 2; y += r.h + 10; });
    const HT = Math.max(y + 6, 420) + 54, colMid = (rows[0].y + rows[rows.length - 1].y + rows[rows.length - 1].h) / 2, hubCy = clamp(colMid, 150, HT - 150);
    const sup = { x: X.A, y: 16, w: X.AW, h: 108 }, pay = { x: X.A, y: hubCy - 40, w: X.AW, h: 80 }, pen = { x: X.A, y: hubCy + 54, w: X.AW, h: 56 }, oth = { x: X.A, y: hubCy + 118, w: X.AW, h: 56 };
    // ----- shell
    root.style.cssText = 'display:flex;flex-direction:column;gap:12px';
    const ctl = H('div', 'display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center', '', root);
    const bPlay = H('button', BTN + ';background:#FFC83D;box-shadow:0 3px 0 #1B2340;min-width:96px', playing ? 'Pause' : 'Play', ctl); bPlay.setAttribute('aria-label', 'Play or pause the journey');
    const seg = H('div', 'display:flex;gap:6px;flex-wrap:wrap', '', ctl); seg.setAttribute('role', 'group'); seg.setAttribute('aria-label', 'Speed');
    const sB = SPEEDS.map((s, i) => { const b = H('button', BTN + ';min-height:40px;padding:0 12px;font-size:13px', s[0], seg); b.setAttribute('aria-pressed', i === spIdx ? 'true' : 'false'); b.onclick = () => { spIdx = i; paintSp(); }; return b; });
    const paintSp = () => sB.forEach((b, i) => { b.setAttribute('aria-pressed', i === spIdx ? 'true' : 'false'); b.style.background = i === spIdx ? '#FFC83D' : '#fff'; }); paintSp();
    const ageEl = H('div', 'display:flex;align-items:baseline;gap:8px;flex-wrap:wrap', '', ctl);
    const slider = H('input', 'width:100%;height:44px;margin:0;accent-color:#1B2340', null, root); slider.type = 'range'; slider.min = 0; slider.max = N; slider.step = 0.01; slider.value = T; slider.setAttribute('aria-label', 'Travel through the years');
    const jump = H('div', 'display:flex;flex-wrap:wrap;gap:6px', '', root);
    const jb = (label, t) => { const b = H('button', BTN + ';min-height:36px;padding:0 12px;font-size:12.5px', esc(label), jump); b.onclick = () => { T = clamp(t, 0, N); playing = false; paintPlay(); frame(true); }; };
    jb('Today', 0); (M.pins || []).slice(0, 7).forEach((p) => jb(p.label + ' (' + p.age + ')', p.age - A0));
    jb('The end', N);
    const narr = H('div', 'background:#FFF1C9;border:2px solid #1B2340;border-radius:12px;padding:8px 12px;font:800 14px/1.45 Nunito,sans-serif;color:#1B2340;min-height:44px', '', root); narr.setAttribute('role', 'status');
    if (window.innerWidth < 700) H('div', 'font:800 12.5px Nunito,sans-serif;color:#5A6285', 'Swipe the picture sideways to see your loans and where each bill leaves.', root);
    const box = H('div', 'overflow-x:auto;border:2px solid #1B2340;border-radius:16px;background:#FFF6E5;-webkit-overflow-scrolling:touch', '', root);
    const svg = S('svg', { viewBox: '0 0 ' + W + ' ' + HT, role: 'img', 'aria-label': 'Animated picture of your plan. Pay arrives, a slice goes to super, and your main account feeds your other accounts, savings, shares and loans. Things you pay for leave each account.' }); svg.style.cssText = 'display:block;width:100%;min-width:640px;height:auto'; box.appendChild(svg);
    svg.innerHTML = '<defs>' + Object.keys(IC).map(sym).join('') + '</defs>';
    const paths = {}, plen = {};
    const defPath = (id, d) => { const p = S('path', { d, fill: 'none', stroke: INK, 'stroke-width': 2.4, 'stroke-linecap': 'round', 'stroke-dasharray': '1 7', opacity: .55 }, svg); paths[id] = p; plen[id] = p.getTotalLength(); return p; };
    const bez = (x0, y0, x1, y1) => 'M' + x0 + ' ' + y0 + ' C' + (x0 + 44) + ' ' + y0 + ' ' + (x1 - 44) + ' ' + y1 + ' ' + x1 + ' ' + y1;
    const hubR = X.H + X.HW;
    defPath('pay', 'M' + (pay.x + pay.w) + ' ' + hubCy + ' H' + X.H);
    defPath('empl', 'M' + (pay.x + pay.w / 2) + ' ' + pay.y + ' V' + (sup.y + sup.h));
    defPath('sup', bez(sup.x + sup.w, sup.y + sup.h / 2, X.H + X.HW / 2 - 10, hubCy - 48).replace(/C[^]*$/, 'C' + (sup.x + sup.w + 70) + ' ' + (sup.y + sup.h / 2) + ' ' + (X.H + X.HW / 2) + ' ' + (hubCy - 110) + ' ' + (X.H + X.HW / 2) + ' ' + (hubCy - 48)));
    defPath('pen', bez(pen.x + pen.w, pen.y + pen.h / 2, X.H, hubCy + 20));
    defPath('oth', bez(oth.x + oth.w, oth.y + oth.h / 2, X.H, hubCy + 32));
    defPath('hubOut', 'M' + (X.H + X.HW / 2) + ' ' + (hubCy + 48) + ' V' + (HT - 34) + ' H' + X.LANE2);
    rows.forEach((r, i) => { r.pHub = 'h' + i; defPath(r.pHub, bez(hubR, hubCy, X.C, r.cy)); r.pOut = 'o' + i; defPath(r.pOut, 'M' + (X.C + X.CW) + ' ' + (r.cy - 9) + ' H' + (X.LANE2)); });
    const hub = (() => { const g = S('g', {}, svg); S('rect', { x: X.H, y: hubCy - 48, width: X.HW, height: 96, rx: 16, fill: '#9ED8C9', stroke: INK, 'stroke-width': 2.4 }, g); const t = S('text', { x: X.H + X.HW / 2, y: hubCy - 14, 'text-anchor': 'middle', 'font-family': 'Fredoka,Nunito,sans-serif', 'font-weight': 600, 'font-size': 14.5, fill: INK }, g); t.textContent = M.hub.name.length > 14 ? M.hub.name.slice(0, 13) + '…' : M.hub.name; const u = S('text', { x: X.H + X.HW / 2, y: hubCy + 4, 'text-anchor': 'middle', 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': 11.5, fill: INK }, g); u.textContent = 'where pay lands';
      const hl = S('text', { x: X.LANE2 + 10, y: HT - 30, 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': 11, fill: INK }, svg); hl.textContent = 'Everyday spending'; const v = S('text', { x: X.H + X.HW / 2, y: hubCy + 26, 'text-anchor': 'middle', 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': 12, fill: INK }, g); const w = S('text', { x: X.H + X.HW / 2, y: hubCy + 41, 'text-anchor': 'middle', 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': 11, fill: INK }, g); return { v, w }; })();
    const node = (b, fill, title) => { const g = S('g', {}, svg); S('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: 14, fill, stroke: INK, 'stroke-width': 2.4 }, g); const t = S('text', { x: b.x + 10, y: b.y + 22, 'font-family': 'Fredoka,Nunito,sans-serif', 'font-weight': 600, 'font-size': 14, fill: INK }, g); t.textContent = title.length > 22 ? title.slice(0, 21) + '…' : title; return g; };
    const tx = (g, x, y, sz, anchor) => { const t = S('text', { x, y, 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': sz || 11.5, fill: INK }, g); if (anchor) t.setAttribute('text-anchor', anchor); return t; };
    const bar = (g, x, y, w, fill, h) => { h = h || 8; S('rect', { x, y, width: w, height: h, rx: h / 2, fill: '#fff', opacity: .75 }, g); return S('rect', { x, y, width: 4, height: h, rx: h / 2, fill }, g); };
    // super
    const gSup = node(sup, '#C9B8F2', 'Super'); const supV = tx(gSup, sup.x + 10, sup.y + 42, 13.5); const supB = bar(gSup, sup.x + 10, sup.y + 50, sup.w - 20, '#6F4FD0'); const supN = tx(gSup, sup.x + 10, sup.y + 76, 11); const supN2 = tx(gSup, sup.x + 10, sup.y + 94, 11);
    const lockU = S('use', { href: '#jf-lock', x: sup.x + sup.w - 28, y: sup.y + 6, width: 18, height: 18 }, gSup);
    const gPay = node(pay, '#F7A99B', 'Pay'); const payV = tx(gPay, pay.x + 10, pay.y + 44, 13.5), payN = tx(gPay, pay.x + 10, pay.y + 63, 11);
    const gPen = node(pen, '#F7C6A0', 'Age Pension'); const penV = tx(gPen, pen.x + 10, pen.y + 44, 12.5);
    const gOth = node(oth, '#BFE3D0', 'Rent and work'); const othV = tx(gOth, oth.x + 10, oth.y + 44, 12.5);
    // rows
    rows.forEach((r) => {
      const fill = r.k === 'cash' ? '#C9E8FF' : r.k === 'shares' ? '#BFE3D0' : r.pot ? '#FFC83D' : '#8EC5FF';
      r.g = node({ x: X.C, y: r.y, w: X.CW, h: r.h }, fill, r.name);
      r.v = tx(r.g, X.C + 10, r.y + 42, 12.5);
      if (r.k === 'cash' || r.k === 'shares') { r.bar = bar(r.g, X.C + 10, r.y + 50, X.CW - 20, r.k === 'cash' ? '#2E86C1' : '#1F8A5B'); r.n = tx(r.g, X.C + 10, r.y + 66, 11); }
      else { r.n = tx(r.g, X.C + 10, r.y + 60, 10.5); if (r.pot) tx(r.g, X.C + X.CW - 10, r.y + 22, 10.5, 'end').textContent = 'saving pot'; }
      r.pairs = {}; (r.cats || []).forEach(() => {});
    });
    // loans
    M.loans.forEach((l) => {
      const r = rows.find((q) => q.id === l.acct) || rows[0]; const j = r.loans.indexOf(l); l.y = r.y + j * 66; l.cy = l.y + 31; l.row = r;
      l.g = node({ x: X.LN, y: l.y, w: X.LNW, h: 62 }, '#F7C6A0', l.name); l.v = tx(l.g, X.LN + 10, l.y + 38, 12); l.bar = bar(l.g, X.LN + 10, l.y + 44, X.LNW - 20, '#E8744F', 7); l.bar2 = S('rect', { x: X.LN + 10, y: l.y + 54, width: 4, height: 5, rx: 2.5, fill: '#E4452C' }, l.g); S('rect', { x: X.LN + 10, y: l.y + 54, width: X.LNW - 20, height: 5, rx: 2.5, fill: '#3FB982', opacity: .85 }, l.g); l.g.appendChild(l.bar2);
      l.pth = 'l' + M.loans.indexOf(l); defPath(l.pth, 'M' + (X.C + X.CW) + ' ' + (r.cy + 10) + ' C' + (X.LANE - 10) + ' ' + (r.cy + 10) + ' ' + (X.LN - 40) + ' ' + l.cy + ' ' + X.LN + ' ' + l.cy);
    });
    const hubRow = { id: M.hub.id, pool: {}, pOut: 'hubOut' }, poolRows = rows.concat([hubRow]);
    // moving pieces
    const layer = S('g', {}, svg);
    const coin = (c, r) => S('circle', { r: r || 5.5, fill: c || '#FFC83D', stroke: INK, 'stroke-width': 2, opacity: 0 }, layer);
    const place = (el, pid, p, rad) => { if (p === null || p <= 0 || p >= 1) { el.setAttribute('opacity', 0); return; } const pt = paths[pid].getPointAtLength(p * plen[pid]); el.setAttribute('transform', 'translate(' + pt.x.toFixed(1) + ',' + pt.y.toFixed(1) + ')'); el.setAttribute('opacity', clamp(Math.min(p / .1, (1 - p) / .14), 0, 1).toFixed(2)); };
    const mkLab = () => S('text', { y: -10, 'text-anchor': 'middle', 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': 10.5, fill: INK, stroke: '#FFF6E5', 'stroke-width': 3, 'paint-order': 'stroke', opacity: 0 }, layer);
    const tag = (c, l, txt) => { if (c.getAttribute('opacity') === '0' || !c.getAttribute('transform')) { l.setAttribute('opacity', 0); return; } l.setAttribute('transform', c.getAttribute('transform')); l.setAttribute('opacity', c.getAttribute('opacity')); if (l._t !== txt) { l._t = txt; l.textContent = txt; } };
    const coins = { pay: [0, 1, 2].map(() => coin('#FFC83D', 6)), empl: [0, 1].map(() => coin('#8E6CF0', 6)), sup: [0, 1, 2].map(() => coin('#8E6CF0', 6)), pen: [0, 1].map(() => coin('#FFC83D', 6)), oth: [0, 1].map(() => coin('#FFC83D', 6)) };
    const labs = { pay: mkLab(), empl: mkLab(), sup: mkLab(), pen: mkLab(), oth: mkLab() };
    rows.forEach((r) => { r.coins = [0, 1].map(() => coin('#FFC83D', 5)); r.pool = {}; r.lab = mkLab(); });
    M.loans.forEach((l) => { l.coins = [0, 1].map(() => coin('#FFC83D', 5)); l.lab = mkLab(); });
    const itemEl = (cid, rad, label) => { const ci = M.catById[cid] || { icon: 'tag', col: '#FFD3E0', name: cid }; const g = S('g', { opacity: 0 }, layer); S('circle', { r: rad, fill: '#fff', stroke: INK, 'stroke-width': 2 }, g); S('circle', { r: rad - 3, fill: ci.col, opacity: .55 }, g); S('use', { href: '#jf-' + ci.icon, x: -rad * .62, y: -rad * .62, width: rad * 1.24, height: rad * 1.24 }, g); const t = S('title', {}, g); t.textContent = ci.name; if (label) { const below = label === 'below'; const l = S('text', { y: below ? rad + 12 : -rad - 4, 'text-anchor': 'middle', 'font-family': 'Nunito,sans-serif', 'font-weight': 800, 'font-size': below ? 10 : 11, fill: INK, stroke: '#FFF6E5', 'stroke-width': 3, 'paint-order': 'stroke' }, g); g._l = l; } return g; };
    M.pairs.forEach((p) => { const r = poolRows.find((q) => q.id === p.acct); if (!r) return; r.pool[p.cat] = itemEl(p.cat, 10, 'below'); });
    const evPool = []; for (let i = 0; i < 10; i++) evPool.push(itemEl('__ev', 13, true));
    // chart
    const cbox = H('div', 'background:#fff;border:2px solid #1B2340;border-radius:16px;padding:8px 10px', '', root);
    H('div', 'font:600 17px Fredoka,Nunito,sans-serif;color:#1B2340;margin-bottom:2px', 'Your pot and what you owe, over the years', cbox);
    const CW = 760, CH = 186, PL = 8, PR = 8, PT = 40, PB = 22; const ch = S('svg', { viewBox: '0 0 ' + CW + ' ' + CH, role: 'img', 'aria-label': 'Chart of your total pot rising and falling and your loans falling to zero, with a marker for the age shown.' }, null); ch.style.cssText = 'display:block;width:100%;height:auto'; cbox.appendChild(ch);
    const maxY = Math.max(1, ...M.series.pot, ...M.series.loan) * 1.06, cx = (t) => PL + (CW - PL - PR) * t / N, cy = (v) => CH - PB - (CH - PB - PT) * v / maxY;
    const line = (arr, col, w) => '<path d="' + arr.map((v, i) => (i ? 'L' : 'M') + cx(i).toFixed(1) + ' ' + cy(v).toFixed(1)).join('') + '" fill="none" stroke="' + col + '" stroke-width="' + w + '" stroke-linejoin="round" stroke-linecap="round"/>';
    const area = '<path d="M' + cx(0) + ' ' + cy(0) + arr0(M.series.pot) + 'L' + cx(N) + ' ' + cy(0) + 'Z" fill="#3FB982" opacity=".2"/>';
    function arr0(a) { return a.map((v, i) => 'L' + cx(i).toFixed(1) + ' ' + cy(v).toFixed(1)).join(''); }
    let shade = '', anyShort = false; { let s0 = -1; for (let t = 0; t <= N; t++) { const Yt = years[t], on = t < N && (Yt.short > 1 || (Yt.empty && Yt.out > Yt.pen + Yt.oth + 1)); if (on && s0 < 0) s0 = t; if (!on && s0 >= 0) { anyShort = true; shade += '<rect data-jr="' + s0 + '" tabindex="0" role="button" aria-label="Jump to age ' + (A0 + s0) + ', where spending is more than comes in" style="cursor:pointer" x="' + cx(s0).toFixed(1) + '" y="' + PT + '" width="' + (cx(t) - cx(s0)).toFixed(1) + '" height="' + (CH - PB - PT) + '" fill="#F7A99B" opacity=".5"><title>Spending is more than comes in from age ' + (A0 + s0) + '. Tap to jump there.</title></rect>'; s0 = -1; } } }
    let cH = shade + area + line(M.series.pot, '#1F8A5B', 3) + line(M.series.loan, '#E4452C', 2.6);
    const lanesEnd = [-99, -99, -99]; (M.pins || []).slice(0, 7).forEach((p) => { const x = cx(p.age - A0), wd = p.label.length * 6.2 + 8, flip = x + wd > CW - 4, x0 = flip ? x - 4 - wd : x + 4; let ln = lanesEnd.findIndex((e) => x0 > e); if (ln < 0) ln = 0; lanesEnd[ln] = x0 + wd; const yy = PT - 5 + ln * 12; cH += '<line x1="' + x + '" x2="' + x + '" y1="' + (yy + 2) + '" y2="' + (CH - PB) + '" stroke="#1B2340" stroke-width="1.4" stroke-dasharray="3 4" opacity=".7"/><text x="' + (flip ? x - 4 : x + 4) + '" y="' + (yy + 8) + '" text-anchor="' + (flip ? 'end' : 'start') + '" font-family="Nunito,sans-serif" font-weight="800" font-size="10.5" fill="#1B2340" stroke="#fff" stroke-width="3" paint-order="stroke">' + esc(p.label) + '</text>'; });
    cH += '<g font-family="Nunito,sans-serif" font-weight="800" font-size="11" fill="#5A6285"><text x="' + cx(0) + '" y="' + (CH - 6) + '">' + A0 + '</text><text x="' + cx(N) + '" y="' + (CH - 6) + '" text-anchor="end">' + (A0 + N) + '</text></g><line id="jf-cur" y1="' + PT + '" y2="' + (CH - PB) + '" stroke="#1B2340" stroke-width="2.4"/><circle id="jf-ca" r="5" fill="#3FB982" stroke="#1B2340" stroke-width="2"/><circle id="jf-cl" r="5" fill="#E4452C" stroke="#1B2340" stroke-width="2"/>';
    ch.innerHTML = cH;
    ch.querySelectorAll('[data-jr]').forEach((r) => { const go = () => { T = clamp(parseFloat(r.getAttribute('data-jr')), 0, N); playing = false; paintPlay(); frame(true); try { box.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch (e) {} }; r.addEventListener('click', go); r.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } }); });
    const cur = ch.querySelector('#jf-cur'), ca = ch.querySelector('#jf-ca'), cl = ch.querySelector('#jf-cl');
    H('div', 'display:flex;flex-wrap:wrap;gap:6px 14px;font:800 12px Nunito,sans-serif;color:#3A4266;margin-top:2px', '<span><b style="color:#1F8A5B">&#9632;</b> Everything you have</span><span><b style="color:#E4452C">&#9632;</b> What you owe</span>' + (anyShort ? '<span><b style="color:#F08A78">&#9632;</b> Spending more than comes in (tap a block to jump there)</span>' : '') + '<span>Amounts are in today\u2019s dollars. Coins and icons show a typical month.</span>', cbox);
    // category key
    const key = H('div', 'display:flex;flex-wrap:wrap;gap:6px 12px;font:800 12px Nunito,sans-serif;color:#3A4266', '', root);
    M.cats.forEach((c) => { const s = H('span', 'display:inline-flex;align-items:center;gap:5px', '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="' + c.col + '" stroke="#1B2340" stroke-width="2"/><use href="#jf-' + c.icon + '" x="5" y="5" width="14" height="14"/></svg>' + esc(c.name), key); });
    // ----- controls
    function paintPlay() { bPlay.textContent = playing ? 'Pause' : (T >= N ? 'Replay' : 'Play'); }
    bPlay.onclick = () => { if (!playing && T >= N) T = 0; playing = !playing; paintPlay(); };
    slider.oninput = () => { T = parseFloat(slider.value); playing = false; paintPlay(); frame(true); };
    // ----- one frame
    function frame(force) {
      const yr = clamp(Math.floor(T), 0, N - 1), f = clamp(T - yr, 0, 1), Y = years[yr], age = A0 + yr, work = age < ra;
      const lerp = (a, b) => a + (b - a) * f;
      ageEl.innerHTML = '<b style="font:600 26px Fredoka,Nunito,sans-serif;color:#1B2340">Age ' + age + '</b><span style="font:800 13px Nunito,sans-serif;color:#3A4266">' + (work ? 'working' : 'retired') + ' \u00B7 ' + (M.YR0 + yr) + '</span>';
      if (Math.abs(parseFloat(slider.value) - T) > 0.004) slider.value = T;
      // balances
      const sv = lerp(Y.sup0, Y.sup1), cs = lerp(Y.cash0, Y.cash1), sh = lerp(Y.sh0, Y.sh1);
      supV.textContent = fm(sv); supB.setAttribute('width', Math.max(4, (sup.w - 20) * sv / Math.max(1, M.maxSup)).toFixed(1));
      lockU.setAttribute('href', age >= 60 ? '#jf-unlock' : '#jf-lock'); supN.textContent = work ? (age < 60 ? 'Locked until 60' : 'Open to you now') : 'Paying you'; supN2.textContent = work ? fm(Y.empl) + ' a month in' : '';
      payV.textContent = fm(Y.take) + ' a month'; payN.textContent = work ? 'take-home' : 'work stopped'; gPay.setAttribute('opacity', work ? 1 : .45);
      penV.textContent = Y.pen > 0 ? fm(Y.pen) + ' a month' : 'not yet'; gPen.setAttribute('opacity', Y.pen > 0 ? 1 : .4);
      othV.textContent = (Y.oth > 0 ? fm(Y.oth) + ' a month' : 'none'); gOth.setAttribute('opacity', Y.oth > 0 ? 1 : .4);
      const over = Y.short > 1 || (Y.empty && Y.out > Y.pen + Y.oth + 1), shortAmt = Y.empty ? Math.max(0, Y.out - Y.pen - Y.oth) : Y.short;
      hub.v.textContent = fm(Y.out + Y.save) + ' out a month'; hub.v.setAttribute('fill', over ? '#C4301B' : INK);
      hub.w.textContent = over ? 'Short ' + fm(shortAmt) + '/mo' : (work && Y.save > 1 ? 'Saving ' + fm(Y.save) + '/mo' : ''); hub.w.setAttribute('fill', over ? '#C4301B' : '#0F6B43');
      narr.style.background = over ? '#FFE0DA' : '#FFF1C9';
      rows.forEach((r, i) => {
        if (r.k === 'cash') { r.v.textContent = fm(cs); r.bar.setAttribute('width', Math.max(4, (X.CW - 20) * cs / Math.max(1, M.maxCash)).toFixed(1)); r.n.textContent = Y.dCash > 0 ? 'Topped up ' + fm(Y.dCash) + ' a month' : (work ? 'Earns interest' : 'Draws down'); }
        else if (r.k === 'shares') { r.v.textContent = fm(sh); r.bar.setAttribute('width', Math.max(4, (X.CW - 20) * sh / Math.max(1, M.maxSh)).toFixed(1)); r.n.textContent = Y.dSh > 0 ? 'Topped up ' + fm(Y.dSh) + ' a month' : (work ? 'Grows' : 'Draws down'); }
        else { const A = Y.acct[r.id] || { mo: 0, loan: 0, cats: [] }; r.v.textContent = fm(A.mo + A.loan) + ' a month'; r.n.textContent = A.loan > 0 ? 'incl. ' + fm(A.loan) + ' loan repayments' : (A.mo > 0 ? '' : (r.id === '__loans' ? 'not being repaid' : 'quiet this year')); r.g.setAttribute('opacity', A.mo + A.loan > 0 ? 1 : .5); }
      });
      M.loans.forEach((l) => { const L = Y.loan[l.id] || { b0: 0, b1: 0, int: 0, cap: 0 }, b = lerp(L.b0, L.b1); l.v.textContent = b > 1 ? 'Owing ' + fm(b) : 'Paid off'; l.bar.setAttribute('width', Math.max(0, (X.LNW - 20) * b / Math.max(1, l.max)).toFixed(1)); const tot = L.int + L.cap; l.bar2.setAttribute('width', (b > 1 && tot > 0 ? (X.LNW - 20) * L.int / tot : 0).toFixed(1)); l.g.setAttribute('opacity', b > 1 || L.b0 > 1 ? 1 : .55); });
      // pulses: three a year, so each pass takes a third of a year
      const ph = T * 3, sz = (v, mx) => 4 + 4.5 * Math.sqrt(clamp(v / Math.max(1, mx), 0, 1));
      coins.pay.forEach((c, k) => { c.setAttribute('r', sz(Y.take, M.maxTake)); place(c, 'pay', work && Y.take > 0 ? fr(ph + k / 3) : null); });
      coins.empl.forEach((c, k) => place(c, 'empl', work && Y.empl > 0 ? fr(ph + k / 2) : null));
      coins.sup.forEach((c, k) => place(c, 'sup', !work && Y.fromPot > 0 ? fr(ph + k / 3) : null));
      coins.pen.forEach((c, k) => place(c, 'pen', Y.pen > 0 ? fr(ph + k / 2) : null));
      coins.oth.forEach((c, k) => place(c, 'oth', Y.oth > 0 ? fr(ph + k / 2) : null));
      tag(coins.pay[0], labs.pay, fm(Y.take) + '/mo'); tag(coins.empl[0], labs.empl, fm(Y.empl) + '/mo'); tag(coins.sup[0], labs.sup, fm(Y.fromPot) + '/mo'); tag(coins.pen[0], labs.pen, fm(Y.pen) + '/mo'); tag(coins.oth[0], labs.oth, fm(Y.oth) + '/mo');
      rows.forEach((r) => {
        let amt = 0, back = false;
        if (r.k === 'cash') { amt = Y.dCash; if (!work && Y.fromPot > 0) { amt = Y.fromPot * (Y.cash0 / Math.max(1, Y.cash0 + Y.sh0 + Y.sup0)); back = true; } }
        else if (r.k === 'shares') { amt = Y.dSh; if (!work && Y.fromPot > 0) { amt = Y.fromPot * (Y.sh0 / Math.max(1, Y.cash0 + Y.sh0 + Y.sup0)); back = true; } }
        else { const A = Y.acct[r.id]; amt = A ? A.mo + A.loan : 0; }
        let near = null; r.coins.forEach((c, k) => { c.setAttribute('r', sz(amt, M.maxAcct)); let p = amt > 1 ? fr(ph + k / 2 + r.cy * .0013) : null; if (p !== null && back) p = 1 - p; place(c, r.pHub, p); if (p !== null && p > .55 && p < .92) near = c; });
        if (near) tag(near, r.lab, fm(amt) + '/mo'); else r.lab.setAttribute('opacity', 0);
      });
      poolRows.forEach((r) => {
        // things leaving this account along its lane
        const A = Y.acct[r.id]; const act = A ? A.cats : []; let kN = 0;
        Object.keys(r.pool).forEach((cid) => { const g = r.pool[cid]; const on = act.indexOf(cid) >= 0; if (!on) { g.setAttribute('opacity', 0); return; } const p = fr(ph * .5 + kN / Math.max(2, act.length)); kN++; place(g, r.pOut, p); const am = fm(A.ca && A.ca[cid]); if (g._l && g._a !== am) { g._a = am; g._l.textContent = am; } });
      });
      M.loans.forEach((l) => { const L = Y.loan[l.id]; const on = L && L.pay > 0 && L.b0 > 1; l.coins.forEach((c, k) => place(c, l.pth, on ? fr(ph + k / 2) : null)); tag(l.coins[0], l.lab, fm(L ? L.pay : 0) + '/mo'); });
      const ev = Y.events || []; evPool.forEach((g, i) => { const e = ev[i]; if (!e) { g.setAttribute('opacity', 0); return; } const r = poolRows.find((q) => q.id === e.acct); if (!r) { g.setAttribute('opacity', 0); return; } const ci = M.catById[e.cat] || {}; const fe = Math.min(.74, (e.mo + .5) / 12), p = (f - fe) / .24; if (!g._r || g._r !== e.cat) { g._r = e.cat; g.children[1].setAttribute('fill', ci.col || '#FFD3E0'); g.children[2].setAttribute('href', '#jf-' + (ci.icon || 'tag')); } g._l.setAttribute('y', i % 2 ? -31 : -17); g._l.textContent = (e.name.length > 18 ? e.name.slice(0, 17) + '\u2026' : e.name) + ' ' + fm(e.amt); const pid = r.pOut; if (p <= 0 || p >= 1) { g.setAttribute('opacity', 0); return; } const pt = paths[pid].getPointAtLength(p * plen[pid]); g.setAttribute('transform', 'translate(' + pt.x.toFixed(1) + ',' + (pt.y - 2).toFixed(1) + ')'); g.setAttribute('opacity', clamp(Math.min(p / .12, (1 - p) / .12), 0, 1).toFixed(2)); });
      // chart cursor
      const x = cx(T), tt = Math.min(N, T); cur.setAttribute('x1', x); cur.setAttribute('x2', x); const pi = Math.min(N, Math.round(tt)); ca.setAttribute('cx', x); ca.setAttribute('cy', cy(M.series.pot[Math.min(M.series.pot.length - 1, Math.floor(tt))])); cl.setAttribute('cx', x); cl.setAttribute('cy', cy(M.series.loan[Math.min(M.series.loan.length - 1, Math.floor(tt))]));
      // words
      const evs = (Y.events || []).map((e) => e.name + ' ' + fm(e.amt)).slice(0, 4).join(', ');
      const pin = (M.pins || []).filter((p) => p.age === age).map((p) => p.label).join(', ');
      const loans = Object.keys(Y.loan).reduce((t, k) => t + (Y.loan[k].b1 || 0), 0);
      const msg = (over ? '\u26A0 Spending is ' + fm(shortAmt) + ' a month more than comes in' + (Y.empty ? ' and your pot is empty. ' : ', so it is coming out of your savings. ') : '') + (pin ? '\u2B50 ' + pin + '. ' : '') + (work ? fm(Y.take) + ' comes in each month and ' + fm(Y.out) + ' goes out' + (Y.save > 0 ? ', with ' + fm(Y.save) + ' saved' : '') + '.' : 'Retired. ' + fm(Y.fromPot) + ' a month comes from your pot' + (Y.pen > 0 ? ' and ' + fm(Y.pen) + ' from the Age Pension' : '') + ', and ' + fm(Y.out) + ' goes out.') + (loans > 1 ? ' You owe ' + fm(loans) + '.' : ' No loans.') + (evs ? ' Yearly bills: ' + evs + '.' : '');
      if (msg !== lastNarr) { lastNarr = msg; narr.textContent = msg; }
    }
    function loop(now) { if (!alive) return; if (!root.isConnected) { alive = false; return; } const dt = clamp((now - last) / 1000, 0, .1); last = now; if (playing) { T = Math.max(0, T + dt * SPEEDS[spIdx][1]); if (T >= N) { T = N; playing = false; paintPlay(); } } frame(); raf = requestAnimationFrame(loop); }
    paintPlay(); frame(true); raf = requestAnimationFrame(loop);
    return { destroy() { alive = false; cancelAnimationFrame(raf); }, state() { return { T, sp: spIdx, paused: !playing }; }, alive() { return alive && root.isConnected; } };
  }
  return { mount, catIcon, PAL };
})();

class Component extends DCLogic {
  state = this.freshState();

  freshState() {
    const mk = (id, name, o) => Object.assign({ id, name, retire: 65, tier: 'comfy', extra: 30, risk: 'balanced', sell: false, trimNice: 0, trimMust: 0 }, o || {});
    return {
      sh: { who: 'single', deals: [], home: true, age: 48, age2: 45, salary: 100000, salary2: 70000, sup: 140000, shares: 10000, cash: 20000, debts: this.defaultDebts(), holdings: [], assets: [], mode: 'plan', legacy: this.defaultLegacy(), crashOn: false, crashPct: 30, crashYear: 0, crashRec: 3, takeHome: null, takeMe: null, takeB: null, nameA: 'You', nameB: '', inherit: [], accounts: this.defaultAccounts(), bank: 3.75, inf: 2.5, drift: -1, care: 'facility', careAge: 85, careYears: 3, room: 500000, costs: this.defaultCosts(), hasProp: false, pv: 700000, loan: 350000, propY: 3, propG: 4.5 },
      scenarios: [mk(1, 'Baseline'), mk(2, 'No inheritance', { sync: true, own: {}, mods: [{ id: 'mnoinh', type: 'inh', on: true, all: true, timing: 'keep' }] })],
      active: 1, nextId: 3, done: {},
      jfOn: false, showBackup: false, mapOpen: false, popRow: null, openCost: null, openTime: null, openRow: null, openCats: {}, cmpPick: null, labEdit: false, tipVal: {}, ideaCut: {}, trimMsg: '', trimUndo: null, secOpen: {}, wiz: true, step: 1, sbsYear: 0, importText: '', msg: '', storage: '', savedAt: '', savedMs: 0
    };
  }

  defaultLegacy() {
    return { kids: [{ id: 'k1', name: 'Child 1', pct: 50, dep: false }, { id: 'k2', name: 'Child 2', pct: 50, dep: false }], homeV: 900000, homeG: 0, superPct: 50, taxPct: 90, costs: 2, sexA: 'f', sexB: 'f', dieAgeA: null, dieAgeB: null };
  }

  defaultAccounts() {
    return [{ id: 'ac1', name: 'Everyday account' }, { id: 'ac2', name: 'Bills account' }, { id: 'ac3', name: 'Annual bills jar' }];
  }

  defaultDebts() {
    return [{ id: 'd1', name: 'Home loan', bal: 300000, rate: 6, pay: 2500 }];
  }

  defaultCosts() {
    const L = (id, cat, name, now, ret, kind) => ({ id, cat, name, now, ret: ret === null ? now : ret, kind });
    return [
      L('h1', 'home', 'Rates, power, water and upkeep', 700, null, 'must'),
      L('h2', 'home', 'Home and contents insurance', 120, null, 'must'),
      L('l1', 'loans', 'Home loan repayments', 2500, 0, 'must'),
      L('l2', 'loans', 'Other loan or card repayments', 150, 0, 'must'),
      L('c1', 'cars', 'Fuel', 200, 120, 'must'),
      L('c2', 'cars', 'Car servicing and repairs', 100, null, 'must'),
      L('c3', 'cars', 'Car insurance', 90, null, 'must'),
      L('c4', 'cars', 'Registration and licence', 75, null, 'must'),
      L('e1', 'ess', 'Food and groceries', 600, null, 'must'),
      L('e2', 'ess', 'Phone and internet', 140, null, 'must'),
      L('e3', 'ess', 'Health costs and gap fees', 100, null, 'must'),
      L('e4', 'ess', 'Private health insurance', 0, 250, 'must'),
      L('e5', 'ess', 'Entertainment and eating out', 350, null, 'nice'),
      L('e6', 'ess', 'Travel and holidays', 400, null, 'nice'),
      L('e7', 'ess', 'Gifts', 100, null, 'nice'),
      L('i1', 'indiv', 'Pocket money and clothing', 300, null, 'nice'),
      L('s1', 'subs', 'Streaming and music', 40, null, 'nice'),
      L('s2', 'subs', 'Gym or club memberships', 60, null, 'nice'),
      L('s3', 'subs', 'Work software and memberships', 50, 0, 'nice')
    ];
  }

  installShort() {
    if (typeof document === 'undefined' || window.__shortOn) return;
    window.__shortOn = true;
    const fmt = (v) => { const n = Number(v); if (!isFinite(n)) return null; const a = Math.abs(n), sg = n < 0 ? '-' : ''; if (a >= 1e6) return sg + '$' + String(+(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)) + 'M'; if (a >= 1e4) return sg + '$' + Math.round(a / 1e3) + 'K'; return null; };
    const NUM = /^-?\d+(\.\d+)?$/;
    const show = (el) => {
      if (document.activeElement === el) return;
      const v = el.value;
      if (v === '') { delete el.dataset.raw; return; }
      if (NUM.test(v)) { el.dataset.raw = v; const f = fmt(v); if (f) el.value = f; }
    };
    const all = () => { document.querySelectorAll('input.mny').forEach(show); document.querySelectorAll('select[data-cur]').forEach((el) => { if (el.value !== el.getAttribute('data-cur')) el.value = el.getAttribute('data-cur'); }); };
    document.addEventListener('focusin', (e) => { const el = e.target; if (el && el.classList && el.classList.contains('mny')) { if (el.dataset.raw !== undefined && !NUM.test(el.value)) { el.value = el.dataset.raw; try { el.select(); } catch (x) {} } setTimeout(() => { try { if (Date.now() - (window.__mnyTyped || 0) > 700) el.select(); } catch (x) {} }, 0); } });
    document.addEventListener('focusout', (e) => { const el = e.target; if (el && el.classList && el.classList.contains('mny')) show(el); });
    document.addEventListener('input', (e) => {
      const el = e.target; if (!el || !el.classList || !el.classList.contains('mny')) return;
      window.__mnyTyped = Date.now();
      let v = el.value; const m = /^\s*\$?\s*(-?[\d,]*\.?\d+)\s*([kKmM])\s*$/.exec(v);
      if (m) v = String(Math.round(parseFloat(m[1].replace(/,/g, '')) * (/[kK]/.test(m[2]) ? 1e3 : 1e6))); else v = v.replace(/[^0-9.\-]/g, '');
      if (v !== el.value) el.value = v;
    }, true);
    let q = false; const later = () => { if (q) return; q = true; (window.requestAnimationFrame || setTimeout)(() => { q = false; all(); }); };
    try { new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true }); } catch (x) {}
    setInterval(all, 500); all();
  }

  srchStatic() {
    const T = (t, k, step, open, find, extra) => Object.assign({ t, k, step, open: open || [], find, sub: '' }, extra || {});
    return [
      T('Retirement age', 'retire retirement date stop working when age slider', 1, [], ['retires at', 'retire at'], { top: 1 }),
      T('Your names', 'name names partner who couple single', 1, [], ['about you']),
      T('What are you here for?', 'mode planning retired already managing costs only expenses', 1, [], ['planning my retirement', 'about you']),
      T('Your age and your partner age', 'age old birthday how old', 2, [], 'how old'),
      T('Pay and salary', 'salary pay income earn wage bonus', 2, [], ['pay a year', 'earn a year']),
      T('Real take-home pay', 'take home takehome after tax net income monthly', 2, [], 'take-home'),
      T('Things you own: home, cars, boat, business', 'assets things own car cars boat caravan home house value net worth valuables jewellery art business crypto equity', 2, [], 'things you own', {}),
      T('Super balance', 'super superannuation retirement fund balance', 2, [], 'super balance', { top: 1 }),
      T('Shares and investments', 'shares stocks etf investments portfolio', 2, [], 'shares and investments'),
      T('Savings in the bank', 'savings cash bank deposit', 2, [], 'savings in the bank'),
      T('Interest on your savings', 'interest rate savings bank', 2, [], 'interest on your savings'),
      T('Your path: ranked next steps', 'path next steps ranked what to do first accountant who each of us partner', 11, [], ['your path']),
      T('Break savings down by account', 'accounts breakdown owner who holds each fund', 2, [], ['tap to edit']),
      T('Loans and debts', 'loans debts mortgage home loan owe credit card borrowing offset fortnightly rates rise gone by loan planner calculator', 3, [], 'what do you owe', { top: 1 }),
      T('Retirement adventures: new car every 10 years, trips, cruise', 'adventure adventures new car every years cruise trip trips travel holiday overseas bucket list extras once-off replace', 6, [], 'your real costs', { top: 1 }),
      T('Loan calculator', 'loan calculator down payment pay off lump sum payoff interest repayment', 3, [], 'loan calculator'),
      T('Investment property I own', 'investment property rental rent landlord house unit own owned properties', 2, [], 'investment properties', { top: 1 }),
      T('Investment property idea (buying)', 'investment property purchase buy idea deal rental', 4, ['prop'], 'purchase', {}),
      T('Property purchase ideas', 'buy purchase idea deal rural property deposit stamp duty yield', 4, ['prop'], ['purchase idea', 'investment idea']),
      T('Expected inheritance', 'inheritance inherit family money parents will receive', 5, ['inh'], 'inheritance', { top: 1 }),
      T('Funeral and final costs', 'funeral funerals burial cremation final costs end of life death dying passing estate cost provision', 5, [], 'funeral and final costs'),
      T('Life, TPD and income protection insurance', 'insurance life tpd total permanent disability trauma income protection cover policy premium insurer beneficiary super default cover', 5, [], ['insurance: life']),
      T('What you leave behind', 'legacy estate leave children kids beneficiaries death tax', 5, [], 'what you leave behind'),
      T('Your real costs', 'costs spending expenses budget bills living', 6, [], 'your real costs', { top: 1 }),
      T('Tax ideas from your numbers: tax, super and savings', 'accountant tax agent super superannuation deductions deduct claim negative gearing capital gains medicare levy surcharge division 293 salary sacrifice offset power bills save pdf export settings ledger', 11, [], 'tax ideas from your numbers', { top: 1 }),
      T('Check against my bank statements', 'bank statement statements import csv pdf upload subscriptions forgotten fees compare real spending transactions ing commbank anz westpac nab', 6, [], ['bank statements'], { top: 1 }),
      T('Trim your costs', 'trim cut reduce nice-to-have must-have saving', 6, [], 'trim all your nice'),
      T('Bills and accounts', 'bills accounts direct debit due dates paid from', 6, ['bills'], 'bills and accounts'),
      T('Income and spending, side by side', 'partners side by side income spending couple each', 6, ['sbs'], 'side by side'),
      T('Saving pot for yearly bills', 'saving pot annual yearly quarterly bills set aside sinking fund separate account do not spend', 6, ['bills'], 'bills and accounts'),
      T('Working years check', 'working years cash flow shortfall', 6, ['work'], 'working years'),
      T('Extra savings each week', 'extra save weekly top up contribute saving', 7, [], 'extra you put away'),
      T('Extra on your loans', 'extra loan repayments pay down mortgage faster', 7, [], 'extra you put on your loans'),
      T('Inflation', 'inflation prices cost of living', 7, [], 'everyday inflation'),
      T('Spending after 75', 'spending slows later life drift', 7, [], 'after 75'),
      T('Aged care', 'aged care nursing home room bond', 5, [], ['aged care']),
      T('Wills, policies and documents: store links', 'will wills power of attorney documents paperwork policy links contract store where kept life insurance tpd nomination', 5, [], ['wills and documents']),
      T('Scenarios and what-ifs', 'scenario scenarios what if compare baseline lab', 8, ['lab'], ['manage scenarios', 'scenario lab', 'what-ifs'], { top: 1 }),
      T('Crash test', 'crash test market fall drop stress recession', 8, [], 'where would it hurt', { top: 1 }),
      T('Ways to retire sooner', 'sooner earlier faster ways to get there', 6, [], ['sooner', 'earlier']),
      T('Your results', 'results retire date result headline cushion pot nest egg', 9, [], ['nest egg', 'money in and out']),
      T('More ideas on the Path tab', 'ideas playbook more ideas tips opportunities strategies moves what should i do save tax retire sooner', 0, [], '', { act: 'playbook', top: 1 }),
      T('Property showdown: investment or lifestyle', 'property showdown investment lifestyle rural holiday home compare buy negative gearing', 0, [], '', { act: 'showdown' }),
      T('Downsizer super contribution', 'downsizer downsize sell home super 300000 age 55', 0, [], '', { act: 'playbook', pid: 'downsizer' }),
      T('Capital gains tax changes and negative gearing', 'capital gains cgt discount indexation negative gearing budget investment property new build', 0, [], '', { act: 'playbook', pid: 'cgtshake' }),
      T('Six-year rule: renting out your old home', 'six year rule main residence rent former home cgt exemption', 0, [], '', { act: 'playbook', pid: 'sixyear' }),
      T('Debt recycling', 'debt recycling investment loan deductible interest home loan swap', 0, [], '', { act: 'playbook', pid: 'recycle' }),
      T('Bucket company or family trust', 'bucket company family trust company tax division 7a who should own investments', 0, [], '', { act: 'playbook', pid: 'owner' }),
      T('Age Pension: will we get a part pension', 'age pension part pension assets test income test deeming centrelink', 0, [], '', { act: 'playbook', pid: 'agepens' }),
      T('Land tax', 'land tax holiday home investment property exemption primary production', 0, [], '', { act: 'playbook', pid: 'landtax' }),
      T('Hobby farm or rural property tax', 'hobby farm rural property farm loss non commercial losses primary producer', 0, [], '', { act: 'playbook', pid: 'farm' }),
      T('Medicare levy surcharge', 'medicare levy surcharge hospital cover private health insurance mls', 0, [], '', { act: 'playbook', pid: 'mls' }),
      T('What\'s new', 'whats new news latest changes features updates sparkle new things', 0, [], '', { act: 'news', top: 1 }),
      T('Part-time or shorter week (what-if)', 'part time part-time four day week 4 day 3 day reduce hours days a week shorter week work less fewer days prorated', 8, ['lab'], ['manage scenarios', 'what-ifs']),
      T('Where should your money go? Keep, downsize, buy or invest', 'home options planner downsize keep home buy retirement home now investment property compare which best where should money go', 4, [], 'where should your money go', { top: 1 }),
      T('Show the working behind a number', 'working workings show how calculated chart icon breakdown growth top ups depreciation projected balance by retirement', 2, [], 'show the working'),
      T('Pay broken into base, allowances and bonus', 'pay lines base allowance bonus transport allowance itemise break down salary yearly pay rise raise increase 3%', 2, [], ['pay a year', 'pay and yearly pay rise']),
      T('Loan types: interest only, interest free, family loan', 'loan type interest only interest free family loan gift call in called in capital and interest', 3, [], 'what do you owe'),
      T('Tax pack: choose scenarios for your accountant', 'tax pack accountant pdf pack choose scenarios what-ifs differences baseline export print', 10, [], ['accountant', 'tax pack']),
      T('Sell a car or thing when you retire', 'sell when retire stop swap car replace every years sale at retirement things you own depreciation', 2, [], 'things you own'),
      T('Flags on costs that change over time', 'flag cost change step later price rise school fees dated change coral green', 6, [], 'your real costs'),
      T('Costs in other currencies (rand, dollars, euros)', 'currency currencies foreign exchange rand zar usd euro eur pound gbp convert rate overseas', 6, [], 'your real costs'),
      T('A cost that ends when someone passes', 'ends stops passes dies family assistance support relative parent helping life expectancy age stop paying', 6, [], 'your real costs'),
      T('Undo and redo', 'undo redo step back forward mistake revert change', 0, [], '', { act: 'top' }),
      T('Help on every step (the i button)', 'help i button info explain field what does this do', 0, [], '', { act: 'help' }),
      T('Home page summary', 'home page summary overview logo dashboard one screen', 0, [], '', { act: 'home' }),
      T('Dark mode or light mode', 'dark mode light mode theme appearance night colours', 0, [], '', { act: 'settings' }),
      T('Settings: cost groups (rename, add, remove)', 'cost groups categories category rename add remove reorder home kids cars subscriptions', 0, [], '', { act: 'settings' }),
      T('Settings: your bank accounts and saving pot', 'settings accounts bank account saving pot paid from daily direct debit rename add delete', 0, [], '', { act: 'settings' }),
      T('Set up (names, accounts)', 'setup set up start welcome accounts bank names who getting started', 0, [], '', { act: 'setup' }),
      T('Backup and restore', 'backup restore save export import copy code data cloud download file open upload json', 0, [], '', { act: 'backup' }),
      T('Show everything on one page', 'one page long page all sections', 0, [], '', { act: 'wizoff' }),
      T('Switch to step by step', 'steps wizard step by step guided', 0, [], '', { act: 'wizon' })
    ];
  }

  srchResults(q) {
    const s = this.state, sh = s.sh || {};
    const modeNow = sh.mode || 'plan';
    const VIS = modeNow === 'costs' ? [1, 2, 6, 9] : modeNow === 'retired' ? [1, 2, 3, 4, 6, 8, 9, 11, 10, 5] : [1, 2, 3, 4, 6, 7, 8, 9, 11, 10, 5];
    const LAB = ['Goals', 'Have', 'Owe', 'Ideas', 'Later life', 'Costs', 'Sooner', 'What-ifs', 'Story', 'Tax pack', 'Path'];
    const CATN = { home: 'Home', loans: 'Loans and repayments', kids: 'Kids', cars: 'Cars', ess: 'Everyday essentials', indiv: 'Fun and personal', subs: 'Subscriptions' };
    const fmt = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU');
    const tag = (st) => (st ? LAB[st - 1] : '');
    const items = [];
    this.srchStatic().forEach((it) => { if (it.step === 0 || VIS.indexOf(it.step) >= 0) items.push(Object.assign({}, it, { tag: tag(it.step) || 'Action' })); });
    const dyn = (o) => { if (!o.step || VIS.indexOf(o.step) >= 0) items.push(Object.assign({ dyn: 1, open: [], k: '' }, o, { tag: tag(o.step) })); };
    const acctN = (id) => ((sh.accounts || []).find((a) => a.id === id) || {}).name || '';
    const flagOf = {}; (sh.actions || []).forEach((q) => { if (q.costId && !q.applied) flagOf[q.costId] = q.kind; });
    const FQ = { m: 'monthly month', a: 'annual yearly year', q: 'quarterly quarter', w: 'weekly week', f: 'fortnightly fortnight', e: 'every years replace', once: 'once one off' };
    (sh.costs || []).forEach((c) => dyn({ t: c.name, k: [CATN[c.cat] || '', 'cost bill', c.cat === 'family' ? 'family support' : '', acctN(c.acct), c.with, c.via, c.kind === 'nice' ? 'nice to have' : 'must have', flagOf[c.id], c.fam && c.fam.who, c.cur, ((sh.assets || []).find((a) => a.id === c.veh) || {}).name, (((sh.legacy || {}).kids || []).find((k) => k.id === c.kid) || {}).name, FQ[c.freq || 'm'], String(Number(c.now) || 0), String(Number(c.amt) || '')].filter(Boolean).join(' '), sub: (CATN[c.cat] || (c.cat === 'family' ? 'Family support' : 'Cost')) + ' · ' + fmt(c.now) + ' a month' + (acctN(c.acct) ? ' · ' + acctN(c.acct) : '') + (flagOf[c.id] ? ' · flagged ' + flagOf[c.id] : ''), step: 6, cat: c.cat, find: { val: c.name } }));
    (sh.debts || []).forEach((d) => dyn({ t: d.name || 'Loan', k: 'loan debt owing ' + Math.round(d.bal || 0), sub: 'Loan · ' + fmt(d.bal) + ' owing at ' + (Number(d.rate) || 0) + '%', step: 3, find: { val: d.name } }));
    (sh.holdings || []).forEach((h) => dyn({ t: h.name || 'Account', k: h.kind + ' ' + (h.kind === 'super' ? 'superannuation' : h.kind === 'cash' ? 'savings bank' : 'shares investments') + ' ' + Math.round(h.bal || 0), sub: (h.kind === 'super' ? 'Super' : h.kind === 'cash' ? 'Savings' : 'Shares') + ' · ' + fmt(h.bal), step: 2, hold: h.kind, find: { val: h.name } }));
    (sh.inherit || []).forEach((i) => dyn({ t: i.name || 'Inheritance', k: 'inheritance inherit expected', sub: 'Inheritance · ' + fmt(i.amount) + ' in ' + (i.year || ''), step: 5, open: ['inh'], find: { val: i.name } }));
    (sh.deals || []).forEach((d) => dyn({ t: d.name, k: 'property purchase idea buy deal', sub: 'Purchase idea · ' + fmt(d.price), step: 4, open: ['prop'], find: { val: d.name } }));
    (sh.accounts || []).forEach((a) => dyn({ t: a.name, k: 'account paid from bills', sub: 'Account for bills', step: 6, open: ['bills'], find: { val: a.name } }));
    (s.scenarios || []).forEach((x, i) => items.push({ dyn: 1, t: (i === 0 ? 'Baseline' : x.name), k: 'scenario what if switch open', sub: 'Switch to this scenario', tag: 'Scenario', act: 'scenario', id: x.id, step: 0, open: [] }));
    const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9$.\s]/g, ' ').replace(/\s+/g, ' ').trim();
    const lev1 = (a, b) => {
      if (a === b) return true;
      if (Math.abs(a.length - b.length) > 1) return false;
      let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
      const ra = a.slice(i), rb = b.slice(i);
      if (ra.length === rb.length) return ra.slice(1) === rb.slice(1);
      return ra.length > rb.length ? ra.slice(1) === rb : rb.slice(1) === ra;
    };
    const qn = norm(q);
    if (!qn) return items.filter((it) => it.top);
    const toks = qn.split(' ').filter(Boolean);
    const out = [];
    items.forEach((it) => {
      const tw = norm(it.t).split(' ').filter(Boolean), hw = norm(it.t + ' ' + it.k + ' ' + it.sub).split(' ').filter(Boolean);
      let total = 0, ok = true;
      for (const tok of toks) {
        let best = 0;
        for (const w of hw) {
          let sc = 0;
          if (w === tok) sc = 4; else if (w.indexOf(tok) === 0) sc = 3; else if (tok.length >= 3 && w.indexOf(tok) > 0) sc = 1.5;
          else if (tok.length >= 4 && w.length >= 4 && (lev1(w, tok) || lev1(w.slice(0, tok.length), tok))) sc = 1.2;
          if (sc > best) best = sc;
        }
        if (tw.some((w) => w.indexOf(tok) === 0)) best += 1;
        if (!best) { ok = false; break; }
        total += best;
      }
      if (!ok) return;
      if (norm(it.t) === qn) total += 5;
      if (!it.dyn) total += 0.5;
      out.push({ it, total });
    });
    out.sort((a, b) => b.total - a.total || a.it.t.length - b.it.t.length);
    return out.map((o) => o.it);
  }

  srchRows() {
    const s = this.state;
    if (!s.srchOpen) return [];
    const idx = s.srchI || 0;
    return this.srchResults(s.srchQ).slice(0, 30).map((it, i) => ({ title: it.t, sub: it.sub || (it.dyn ? '' : 'Jump to this'), tag: it.tag, go: () => this.searchGo(it), bg: i === idx ? '#FFF1C2' : '#fff', sel: i === idx ? 'true' : 'false' }));
  }

  openSearch() {
    this.setState({ srchOpen: true, srchQ: '', srchI: 0 }, () => {
      const f = () => { const i = document.getElementById('srchq'); if (i) { try { i.focus(); } catch (e) {} } };
      f(); setTimeout(f, 40); setTimeout(f, 200);
    });
  }

  closeSearch() { this.setState({ srchOpen: false, srchQ: '', srchI: 0 }); }

  searchGo(it) {
    const s = this.state;
    const base = { srchOpen: false, srchQ: '', srchI: 0 };
    if (it.act === 'backup') { this.setState(Object.assign(base, { showBackup: true, msg: '' }), () => { try { const el = document.getElementById('backup-panel'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); else window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) {} }); return; }
    if (it.act === 'playbook') { this.setState(Object.assign(base, { pbTag: 'all', pbOpenId: it.pid || '' }), () => this.jump11(it.pid ? 'pb-' + it.pid : 'sec-ideaslib', it.pid ? 'center' : 'start')); return; }
    if (it.act === 'showdown') { this.setState(base, () => this.jump11('sec-propcmp')); return; }
    if (it.act === 'settings') { this.setState(Object.assign(base, { settingsOpen: true })); return; }
    if (it.act === 'news') { this.setState(base, () => this.openNews()); return; }
    if (it.act === 'search') { this.setState(base, () => this.openSearch()); return; }
    if (it.act === 'help') { this.setState(Object.assign(base, { helpOpen: true })); return; }
    if (it.act === 'top') { this.setState(base, () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { /* ignore */ } }); return; }
    if (it.act === 'home') { this.setState(Object.assign(base, { home: true, showBackup: false }), () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { /* ignore */ } }); return; }
    if (it.act === 'setup') { this.setState(base, () => this.openSetup()); return; }
    if (it.act === 'wizoff') { this.setState(base); this.setWiz(false); return; }
    if (it.act === 'wizon') { this.setState(base); this.setWiz(true); return; }
    if (it.act === 'scenario') { this.set(Object.assign(base, { active: it.id })); return; }
    const patch = Object.assign({}, base), open = {};
    (it.open || []).forEach((k) => { open[k] = true; });
    if (s.wiz && it.step) { patch.step = it.step; patch.secOpen = Object.assign(this.stepOpens(it.step), open); } else patch.secOpen = Object.assign({}, s.secOpen || {}, open);
    if (it.cat) patch.openCats = Object.assign({}, s.openCats || {}, { [it.cat]: true });
    if (it.hold) patch.holdOpen = Object.assign({}, s.holdOpen || {}, { [it.hold]: true });
    this.setState(patch, () => {
      try { this.saveUi(); } catch (e) {}
      let n = 0;
      const go = () => {
        if (this.srchReveal(it.find)) return;
        if (++n > 5) { try { const bar = document.getElementById('wizbar'), sb = document.querySelector('[aria-label="Scenario bar"]'); if (bar) window.scrollTo({ top: Math.max(0, bar.getBoundingClientRect().top + (window.pageYOffset || 0) - (sb ? sb.offsetHeight : 0) - 10), behavior: 'smooth' }); } catch (e) {} return; }
        setTimeout(go, 90 * n);
      };
      setTimeout(go, 40);
    });
  }

  srchReveal(find) {
    if (!find) return false;
    const vis = (e) => e.getClientRects().length > 0;
    const sb = document.querySelector('[aria-label="Scenario bar"]');
    const all = Array.prototype.filter.call(document.querySelectorAll('input,textarea,select,label,h1,h2,h3,h4,button,[aria-label]'), (e) => vis(e) && !e.closest('[role="dialog"]') && !(sb && sb.contains(e)) && !e.closest('#wizbar'));
    const isIn = (e) => /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);
    let hit = null;
    if (find.val !== undefined) { const v = String(find.val); hit = all.find((e) => (e.tagName === 'INPUT' || e.tagName === 'TEXTAREA') && e.value === v) || null; }
    else {
      const want = (Array.isArray(find) ? find : [find]).filter(Boolean).map((x) => String(x).toLowerCase());
      for (const w of want) {
        const m = all.filter((e) => ((e.getAttribute('aria-label') || '') + ' ' + (isIn(e) ? '' : (e.innerText || ''))).toLowerCase().indexOf(w) >= 0);
        if (m.length) { hit = m.find(isIn) || m.find((e) => e.tagName === 'LABEL') || m[0]; break; }
      }
    }
    if (!hit) return false;
    const target = hit.tagName === 'LABEL' && hit.control ? hit.control : hit;
    const y = target.getBoundingClientRect().top + (window.pageYOffset || 0) - (sb ? sb.offsetHeight : 0) - 18;
    window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
    const box = target.closest('label') || target.parentElement || target;
    if (box.__srt) clearTimeout(box.__srt); box.classList.remove('srchflash'); void box.offsetWidth; box.classList.add('srchflash'); box.__srt = setTimeout(() => box.classList.remove('srchflash'), 2000);
    if (isIn(target)) { try { target.focus({ preventScroll: true }); } catch (e) {} }
    return true;
  }

  // The summary always shows the baseline in full. A what-if that is open is set aside while it is built.
  reportPdf() {
    const s0 = this.state, scs0 = s0.scenarios || [], b0 = scs0[0];
    if (b0 && s0.active !== b0.id) {
      const vw = this.viewOf(s0.bsh || s0.sh, scs0, b0.id);
      this.state = Object.assign({}, s0, { sh: vw.sh, bsh: vw.bsh, active: b0.id });
      try { return this.reportPdfCore(); } finally { this.state = s0; }
    }
    return this.reportPdfCore();
  }

  reportPdfCore() {
    const s = this.state, sh = s.sh || {}, v = this.renderVals();
    const couple = sh.who === 'couple';
    const scs = s.scenarios || [], act = scs.find((x) => x.id === s.active) || scs[0] || {}, base = scs[0] || {};
    const nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse';
    const selIds = Array.isArray(s.packSel) ? s.packSel : null, sel = scs.slice(1).filter((x) => selIds === null || selIds.indexOf(x.id) >= 0);
    const W = 595.28, H = 841.89, M = 42, CW = W - 2 * M;
    const cv = document.createElement('canvas').getContext('2d');
    const tw = (t, sz, b) => { cv.font = (b ? 'bold ' : '') + sz + 'px Arial, Helvetica, sans-serif'; return cv.measureText(t).width; };
    const clean = (x) => String(x == null ? '' : x).replace(/[–—−]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/·/g, '-').replace(/→/g, '->').replace(/×/g, 'x').replace(/[✓✔]/g, '').replace(/⚠/g, '!').replace(/ /g, ' ').replace(/\s+/g, ' ').replace(/[^\x20-\x7e]/g, '').trim();
    const esc = (t) => t.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const money2 = (n) => { const x = Math.round((Number(n) || 0) * 100) / 100; return (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
    const pc = (n) => (Math.round((Number(n) || 0) * 100) / 100) + '%';
    const now = new Date(), dstr = now.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });
    const pages = []; let cur = null, y = 0;
    const newPage = () => { cur = []; pages.push(cur); y = H - M - 4; };
    const need = (h) => { if (!cur || y - h < M + 24) newPage(); };
    const text = (t, x, yy, sz, b, gray) => { cur.push('BT /F' + (b ? 2 : 1) + ' ' + sz + ' Tf ' + (gray || 0) + ' g ' + x.toFixed(2) + ' ' + yy.toFixed(2) + ' Td (' + esc(clean(t)) + ') Tj ET'); };
    const line = (x1, y1, x2, y2, wd, gray) => { cur.push((gray === undefined ? 0 : gray) + ' G ' + wd + ' w ' + x1.toFixed(2) + ' ' + y1.toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' l S'); };
    const wrap = (t, wd, sz, b) => {
      const out = []; let ln = '';
      clean(t).split(' ').forEach((w0) => {
        let w = w0;
        while (tw(w, sz, b) > wd && w.length > 1) { let k = w.length - 1; while (k > 1 && tw(w.slice(0, k), sz, b) > wd) k--; if (ln) { out.push(ln); ln = ''; } out.push(w.slice(0, k)); w = w.slice(k); }
        const tr = ln ? ln + ' ' + w : w;
        if (!ln || tw(tr, sz, b) <= wd) ln = tr; else { out.push(ln); ln = w; }
      });
      if (ln) out.push(ln);
      return out.length ? out : [''];
    };
    let hn = 0; const H1 = (t) => { need(60); y -= 12; text(++hn + '. ' + t, M, y, 12, true); y -= 5; line(M, y, W - M, y, 0.9, 0); y -= 14; };
    const para = (t, sz, gray) => { sz = sz || 8.5; y -= 5; wrap(t, CW, sz).forEach((l) => { need(sz + 8); y -= sz; text(l, M, y, sz, false, gray === undefined ? 0.25 : gray); y -= 3.5; }); y -= 3; };
    const table = (cols, rows, opt) => {
      opt = opt || {};
      const sz = 8, pad = 3, lead = 10.5, xs = []; let acc = M;
      cols.forEach((c) => { xs.push(acc); acc += c.w; });
      const cellText = (c, i, t, yy, b, gray) => { const wv = tw(clean(t), sz, b); text(t, c.a === 'r' ? xs[i] + c.w - pad - wv : xs[i] + pad, yy, sz, b, gray); };
      const hdr = () => {
        if (opt.noHead) return;
        const hl = cols.map((c) => wrap(c.h || '', c.w - 2 * pad, sz, true));
        const n = Math.max.apply(null, hl.map((l) => l.length));
        hl.forEach((ls, i) => ls.forEach((l, k) => cellText(cols[i], i, l, y - sz - k * lead, true, 0)));
        y -= n * lead + 3; line(M, y, W - M, y, 0.8, 0); y -= 1;
      };
      need(50); hdr();
      rows.forEach((r0) => {
        const r = Array.isArray(r0) ? { c: r0 } : r0;
        const cells = r.c.map((t, i) => wrap(t, cols[i].w - 2 * pad, sz, !!r.b));
        const n = Math.max.apply(null, cells.map((l) => l.length));
        const h = n * lead + 4;
        if (y - h < M + 24) { newPage(); hdr(); }
        if (r.rule) { line(M, y, W - M, y, 0.6, 0); }
        const top = y - 3 - sz;
        cells.forEach((ls, i) => ls.forEach((l, k) => cellText(cols[i], i, l, top - k * lead, !!r.b, r.gray === undefined ? 0 : r.gray)));
        y -= h; line(M, y, W - M, y, 0.3, 0.75);
      });
      y -= 6;
    };
    const kv = (rows) => table([{ w: 190 }, { w: CW - 190 }], rows.filter((r) => r && r[1] !== undefined && r[1] !== ''), { noHead: true });
    const C = (h, w, a) => ({ h, w, a });

    newPage();
    text('Retirement and cash flow summary', M, y - 16, 18, true); y -= 34;
    const scLabel = (x) => (x === base ? 'Baseline' : (x.name || 'Scenario'));
    text('Prepared ' + dstr + '. All amounts in Australian dollars, in today\'s money unless stated.', M, y, 9, false, 0.3); y -= 12;
    text('People: ' + (couple ? nameA + ' (' + sh.age + ') and ' + nameB + ' (' + sh.age2 + ')' : nameA + ' (' + sh.age + ')') + '.   Scenario shown: ' + scLabel(act) + '.', M, y, 9, false, 0.3); y -= 6;
    line(M, y, W - M, y, 1.2, 0); y -= 4;

    H1('Key results (' + scLabel(act) + ')');
    const chips = v.hdrChips || [];
    kv([
      ['Planned retirement age', couple && Number(act.retireB) > 0 ? nameA + ' ' + String(act.retire || '') + ', ' + nameB + ' ' + act.retireB : String(act.retire || '')],
      ['Earliest age the plan works', chips[0] ? chips[0].big : ''],
      ['Savings and super at retirement', v.haveS],
      ['Needed at retirement', v.needS],
      ['Result', v.status],
      ['Spending target', (v.weekly || '') + ' a week in today\'s dollars'],
      ['In future dollars', v.futureLine],
      ['Age Pension', v.pensionLine],
      ['Balance at age 95', chips[1] ? chips[1].big : '']
    ]);
    if ((v.pieces || []).length) { para('What the pot is made of at retirement:', 8.5, 0); table([C('Part', 260), C('Amount', 120, 'r')], v.pieces.map((p) => [p.label, p.val])); }

    H1('Scenarios compared');
    const cmp = v.compare || [], labs = v.labCards || [];
    table([C('Scenario', 112), C('Retire at', 42, 'r'), C('Earliest age', 62, 'r'), C('Weekly spend', 62, 'r'), C('Left at 95', 70, 'r'), C('What differs', CW - 348)],
      cmp.filter((c) => c.name === base.name || sel.some((x) => x.name === c.name)).map((c) => { const lb = labs.find((x) => x.name === c.name) || {}; const xs = sel.find((x) => x.name === c.name), ovd = xs && Object.keys(xs.ov || {}).some((k) => JSON.stringify(sh[k]) !== JSON.stringify(xs.ov[k])); return [c.name, String(c.retire), c.earliest, c.weekly, (lb.l2 || '').replace(/ left at 95/, ''), ovd && (!lb.mods || lb.mods === 'Same as baseline' || lb.mods === 'No changes') ? 'Settings differ: see section 16' : (lb.mods || '')]; }));

    H1('People and income');
    const entered = (x) => x !== null && x !== undefined && x !== '' && Number(x) > 0;
    const holds = Array.isArray(sh.holdings) ? sh.holdings : [];
    const supOf = (own) => holds.length ? holds.filter((h) => h.kind === 'super' && h.owner === own).reduce((t, h) => t + (Number(h.bal) || 0), 0) : (own === 'a' ? (Number(sh.sup) || 0) - (couple ? (Number(sh.supB) || 0) : 0) : (Number(sh.supB) || 0));
    const people = [[nameA, sh.age, sh.salary, entered(sh.takeMe) ? money(sh.takeMe) + ' a month' : (v.takeMePh ? v.takeMePh + ' a month (estimate)' : 'Not entered'), money(supOf('a'))]];
    if (couple) people.push([nameB, sh.age2, sh.salary2, entered(sh.takeB) ? money(sh.takeB) + ' a month' : (v.takeBPh ? v.takeBPh + ' a month (estimate)' : 'Not entered'), money(supOf('b'))]);
    table([C('Person', 110), C('Age', 40, 'r'), C('Pay a year, before tax', 100, 'r'), C('Take-home pay', 150, 'r'), C('Super balance', CW - 400, 'r')], people.map((p) => [p[0], String(p[1]), money(p[2]), p[3], p[4]]));
    if (Array.isArray(sh.pay) && sh.pay.length) { const KPN = { base: 'Base pay', allow: 'Allowance', bonus: 'Bonus', nosuper: 'No employer super' }; table([C('Person', 110), C('Type', 120), C('Pay line', CW - 340), C('A year, before tax', 110, 'r')], sh.pay.map((l) => [(couple && l.owner === 'b') ? nameB : nameA, KPN[l.kind] || 'Base pay', l.name || 'Pay line', money(l.amt)])); }
    para('Pay rises ' + ((sh.payRise === undefined || sh.payRise === null || sh.payRise === '') ? 3 : Number(sh.payRise) || 0) + '% a year until each person stops work (inflation is assumed at ' + pc(sh.inf) + '), and employer super follows pay.');
    para('Pay includes any bonus. Employer super is assumed at 12% of pay up to the maximum contribution base of $270,830, taxed at 15% on the way in. Take-home pay marked estimate is calculated by the planner from 2026-27 resident tax rates and the Medicare levy.');

    H1('Assets and liabilities');
    const kinds = [['super', 'Superannuation'], ['shares', 'Shares and investments'], ['cash', 'Savings and cash']];
    const ownL = (o) => (o === 'a' ? nameA : o === 'b' ? nameB : 'Joint');
    const arows = [];
    if (holds.length) {
      kinds.forEach((k) => { const hs = holds.filter((h) => h.kind === k[0]); if (!hs.length) return; hs.forEach((h) => arows.push([h.name, k[1], ownL(h.owner), money(h.bal)])); arows.push({ c: ['Total ' + k[1].toLowerCase(), '', '', money(hs.reduce((t, h) => t + (Number(h.bal) || 0), 0))], b: true, rule: true }); });
    } else {
      arows.push(['Superannuation', 'Superannuation', couple ? 'Both' : nameA, money(sh.sup)]);
      arows.push(['Shares and investments', 'Shares and investments', 'Joint', money(sh.shares)]);
      arows.push(['Savings in the bank', 'Savings and cash', 'Joint', money(sh.cash)]);
    }
    const potTot = (Number(sh.sup) || 0) + (Number(sh.shares) || 0) + (Number(sh.cash) || 0);
    arows.push({ c: ['Total retirement pot (super, shares, savings)', '', '', money(potTot)], b: true, rule: true });
    table([C('Account', 210), C('Type', 120), C('Owner', 80), C('Balance', CW - 410, 'r')], arows);
    const props = Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ name: 'Investment property', pv: sh.pv, loan: sh.loan, propY: sh.propY, propG: sh.propG }] : []);
    const propRows = []; if (sh.home && sh.legacy) propRows.push(['Main home (not counted in the retirement pot)', money(sh.legacy.homeV), '', '', '']);
    props.forEach((p, k) => propRows.push([p.name || ('Investment property ' + (k + 1)), money(p.pv), money(p.loan), pc(p.propY), pc(p.propG)]));
    if (propRows.length) { para('Property (at today\'s values):', 8.5, 0); table([C('Property', 210), C('Value', 80, 'r'), C('Loan owing', 80, 'r'), C('Net rent yield', 70, 'r'), C('Growth a year', CW - 440, 'r')], propRows); }
    const debts = sh.debts || [];
    para('Liabilities:', 8.5, 0);
    table([C('Loan', 190), C('Balance owing', 90, 'r'), C('Interest rate', 70, 'r'), C('Repayment a month', CW - 350, 'r')],
      debts.map((d) => [d.name + (loanType(d) === 'gift' ? ' (family loan, capital is a gift)' : isFamLoan(d) ? ' (family loan, agreement ' + famDoneN(d) + ' of ' + FAM_STEPS.length + ' steps done)' : '') + (docUrl(d.doc) ? ' [contract: ' + docUrl(d.doc) + ']' : ''), money2(d.bal), pc(d.rate), money2(d.pay)]).concat([{ c: ['Total loans owing (excludes gifted capital)', money2(debts.reduce((t, d) => t + oweBal(d), 0)), '', money2(debts.reduce((t, d) => t + (Number(d.pay) || 0), 0))], b: true, rule: true }]));
    kv([['Retirement pot less loans', money(potTot - debts.reduce((t, d) => t + oweBal(d), 0))]]);

    // ---- Statement of financial position ----
    H1('Statement of financial position (today)');
    const hl2 = this.homeLoanIds(sh), dOwe = (d) => oweBal(d), sumN = (a, f) => a.reduce((t, x) => t + (Number(f(x)) || 0), 0);
    const homeOwe = sumN(debts.filter((d) => hl2.indexOf(d.id) >= 0), dOwe), otherOwe = sumN(debts.filter((d) => hl2.indexOf(d.id) < 0), dOwe);
    const homeVal = sh.home && sh.legacy ? Number(sh.legacy.homeV) || 0 : 0, propVal = sumN(props, (p) => p.pv), propLoan = sumN(props, (p) => p.loan);
    const ownAs = sh.assets || [], ownVal = sumN(ownAs, (a) => a.val), ownPot = sumN(ownAs.filter((a) => a.count), (a) => a.val);
    const totA = (Number(sh.sup) || 0) + (Number(sh.shares) || 0) + (Number(sh.cash) || 0) + homeVal + propVal + ownVal, totL = homeOwe + otherOwe + propLoan;
    table([C('Item', 200), C('Amount', 80, 'r'), C('In retirement pot', 80, 'r'), C('Note', CW - 360)], [
      { c: ['Assets', '', '', ''], b: true },
      ['Savings and cash', money(sh.cash), 'Yes', ''],
      ['Shares and investments', money(sh.shares), 'Yes', ''],
      ['Superannuation', money(sh.sup), 'Yes', 'Preserved until age 60'],
      ['Main home', money(homeVal), 'No', 'Not counted in the pot'],
      ['Investment properties', money(propVal), 'No', props.length ? props.length + (props.length === 1 ? ' property' : ' properties') : ''],
      ['Vehicles and other things you own', money(ownVal), ownPot > 0 ? money(ownPot) : 'No', 'Your own estimate of worth'],
      { c: ['Total assets', money(totA), '', ''], b: true, rule: true },
      { c: ['Liabilities', '', '', ''], b: true },
      ['Loans on your home', money(homeOwe), '', homeVal > 0 && homeOwe === 0 ? 'No loan is recorded against the home' : ''],
      ['Other loans', money(otherOwe), '', ''],
      ['Investment property loans', money(propLoan), '', ''],
      { c: ['Total liabilities', money(totL), '', ''], b: true, rule: true },
      { c: ['Net position (assets less liabilities)', money(totA - totL), '', ''], b: true, rule: true },
      { c: ['Net position excluding the home', money(totA - totL - homeVal + homeOwe), '', 'Home and the loans on it removed'], b: true }
    ]);
    para('Amounts are the balances and values entered in the planner, at today\'s values. Home and property values are the user\'s estimates, not valuations.');

    // ---- Loans in detail ----
    if (debts.length) {
      H1('Loans in detail');
      const loanRunP = (bal, rt, pm, t) => { if (t === 'gift' || t === 'call' || t === 'io') return { n: null, interest: 0 }; let b = bal, intr = 0, n = 0; const r = rt / 1200; while (b > 0.5 && n < 1200) { const i = b * r; if (pm <= i + 0.005 && r > 0) return { n: null, interest: 0 }; if (pm <= 0) return { n: null, interest: 0 }; intr += i; b = b + i - pm; n++; } return { n, interest: intr }; };
      const lrows = debts.map((d) => {
        const t = loanType(d), lt = LOAN_TYPES.find((x) => x.id === t) || LOAN_TYPES[0], rt = Number(d.rate) || 0, pm = Number(d.pay) || 0, bal = dOwe(d), run = loanRunP(bal, rt, pm, t);
        let how;
        if (t === 'gift') how = 'Interest only, never repaid. Not deducted from savings at retirement; the interest is assumed to continue.';
        else if (t === 'call') how = 'Counted as owing. Can be called in at any time, so it is deducted from savings at retirement.';
        else if (t === 'io') how = 'Balance stays the same. Cleared from savings at retirement.';
        else if (run.n === null) how = bal > 0 ? 'Repayments do not cover the interest, so the balance grows.' : '';
        else how = 'Clears in about ' + (run.n >= 12 ? (Math.round(run.n / 12 * 10) / 10) + ' years' : run.n + ' months') + '. Interest over the life of the loan about ' + money(run.interest) + '.';
        const isG = t === 'gift', shownBal = isG ? (Number(d.bal) || 0) : bal;
        let tname = lt.name;
        if (isNov(d)) {
          const nPay = Number(d.novPay) || 0, nRun = Number(d.novRun) || 0, nRes = Number(d.novRes) || 0, nTot = Number(d.novTot) || 0, nPr = Number(d.novPrice) || 0, totPaid = nTot * nPay + nRes;
          tname = 'Novated lease (before tax)';
          how = 'Paid from pay before tax: lease ' + money2(nPay) + ' a month' + (nRun > 0 ? ' plus ' + money2(nRun) + ' running costs' : '') + '. Not in spending, because take-home pay is already lower.' + (nRes > 0 ? ' Final payment (residual) ' + money2(nRes) + (d.novEnd ? ' due ' + d.novEnd : '') + '.' : '') + (nPr > 0 && totPaid > nPr ? ' Total payments about ' + money(totPaid) + ' against a ' + money(nPr) + ' drive-away price: about ' + money(totPaid - nPr) + ' of finance cost.' : '') + ' If the car qualifies as an eligible electric car it may be exempt from fringe benefits tax; confirm that, and how it counts in income tests, with your tax agent.';
        } else if (isCard(d)) {
          tname = 'Credit card';
          how = (cardFeeMo(d) > 0 ? 'Fees of about ' + money2(cardFeeMo(d)) + ' a month (monthly, payment and annual fees) are added to spending. ' : '') + how;
        } else if (isG) how = 'Family loan: interest of ' + money2(shownBal * rt / 100) + ' a year is paid to the lender and the capital is treated as a gift, so it is not counted as owing and is not deducted from savings at retirement.';
        return [d.name + (hl2.indexOf(d.id) >= 0 ? ' (home)' : ''), tname, money2(shownBal), isNov(d) ? '-' : pc(rt), money2(pm), isNov(d) ? '-' : money2(shownBal * rt / 100), how];
      });
      lrows.push({ c: ['Total owing', '', money2(sumN(debts, dOwe)), '', money2(sumN(debts, (d) => d.pay)), money2(sumN(debts, (d) => dOwe(d) * (Number(d.rate) || 0) / 100)), ''], b: true, rule: true });
      table([C('Loan', 92), C('Type', 74), C('Balance', 58, 'r'), C('Rate', 30, 'r'), C('Repay a month', 52, 'r'), C('Interest a year', 52, 'r'), C('How the plan treats it', CW - 358)], lrows);
      para('Total owing leaves out gifted family capital. Balances are rolled forward from the date each was last entered, using the repayment and rate, so they may differ slightly from your lender\'s statement. Interest a year is the balance times the rate, a guide to the interest cost today. Interest on loans is only tax deductible where the money was borrowed to earn income, so check with your tax agent.');
      const famLs = debts.filter((d) => isFamLoan(d) && (Number(d.bal) || 0) > 0);
      if (famLs.length) { para('Loans from family:', 8.5, 0); famLs.forEach((d) => { const bal = Number(d.bal) || 0, rt = Number(d.rate) || 0, br = Number(d.bankRate) > 0 ? Number(d.bankRate) : 6.5, lt = d.lendTax === undefined || d.lendTax === null || d.lendTax === '' ? 30 : Number(d.lendTax) || 0, fy = bal * rt / 100, by = bal * br / 100; para('- ' + d.name + ': ' + (fy > 1 ? 'interest of about ' + money(fy) + ' a year goes to the lender' : 'no interest is charged') + ', against about ' + money(by) + ' a year at a bank rate of ' + br + '%, a saving of about ' + money(Math.max(0, by - fy)) + ' a year. Taxable to the lender at about ' + lt + '% on any interest. Written agreement steps done: ' + famDoneN(d) + ' of ' + FAM_STEPS.length + '.', 8, 0.25); }); }
    }

    // ---- Things you own ----
    if (ownAs.length) {
      H1('Things you own and their replacement');
      const tls = timedLines(sh), yrNow = new Date().getFullYear();
      table([C('Item', 100), C('Worth today', 56, 'r'), C('In pot', 34), C('Age', 34, 'r'), C('Replace every', 48, 'r'), C('Cost to replace', 58, 'r'), C('Next due', 50, 'r'), C('At retirement', CW - 380)], ownAs.map((a) => {
        const tl = tls.find((L) => L.a.id === a.id), ag = replAge(a), t0 = tl ? Math.max(0, Math.round(tl.ev - tl.ag)) : null;
        return [a.name, money(a.val), a.count ? 'Yes' : 'No', ag === null ? '-' : (Math.round(ag * 10) / 10) + ' yrs', tl ? tl.ev + ' yrs' : '-', tl ? money(tl.c.amt) : '-', tl ? (t0 === 0 ? 'Now' : String(yrNow + t0)) : '-', tl && tl.c.stop ? 'Sold, proceeds added to savings, not replaced' : (tl ? 'Replaced as scheduled' : 'Kept')];
      }));
      para('Replacements are paid as one-off amounts in the year due, using the replacement cost shown (today\'s dollars). They are not part of the monthly spending total. An item marked "In pot" is counted as part of the retirement pot.');
    }

    // ---- Projected balances at retirement ----
    let pj = null; try { const rr = this.calc(sh, act); pj = rr && rr.st ? rr.st : null; } catch (e) { pj = null; }
    if (pj) {
      H1('Projected balances at retirement (' + scLabel(act) + ')');
      const pjAge = act.retire, rrp = { cautious: 2, balanced: 3.5, bold: 4.5 }[act.risk] || 3.5;
      const prow = [['Superannuation', money(pj.sup)], ['Shares and investments', money(pj.shares)], ['Savings and cash', money(pj.cash)]];
      if (Number(pj.add) > 0) prow.push(['Things you counted in the pot', money(pj.add)]);
      const ptot = (Number(pj.sup) || 0) + (Number(pj.shares) || 0) + (Number(pj.cash) || 0) + (Number(pj.add) || 0);
      prow.push({ c: ['Total pot at age ' + pjAge, money(ptot)], b: true, rule: true });
      if (Number(pj.debt) > 1000) { prow.push(['Less loans cleared from savings at retirement', '-' + money(pj.debt)]); prow.push({ c: ['Pot after loans', money(ptot - pj.debt)], b: true }); }
      table([C('Item', 300), C('Projected, in today\'s dollars', CW - 300, 'r')], prow);
      para('Projection from the balances above to age ' + pjAge + ', using the "' + (act.risk || 'balanced') + '" setting of ' + rrp + '% a year above inflation. Employer super is 12% of pay (up to the maximum contribution base), taxed at 15%. Pay rises ' + ((sh.payRise === undefined || sh.payRise === null || sh.payRise === '') ? 3 : Number(sh.payRise) || 0) + '% a year until each person stops work, as in the pay section. Spending in the years before super opens at 60 is paid from shares and savings first, so those can be low or nil at retirement. Figures are not a forecast or a guarantee.');
    }

    H1('Spending (a month, in today\'s dollars)');
    const CATN = this.catsOf(sh).map((c) => [c.id, c.name]);
    const FQ = { w: 'Weekly', f: 'Fortnightly', m: 'Monthly', q: 'Quarterly', a: 'Yearly', once: 'Once-off', e: 'Every N years' };
    const accts = sh.accounts || [], acctN = (id) => (accts.find((a) => a.id === id) || {}).name || '';
    const costs = allCosts(sh);
    if (costs.some((c) => !CATN.some((k) => k[0] === c.cat))) CATN.push(['__other', 'Other']);
    const crow = [], notes = []; let tNow = 0, tRet = 0;
    const byTxt = (c) => (c.by === 'a' ? nameA : c.by === 'b' ? nameB : 'Both');
    CATN.forEach((cat) => {
      const ls = costs.filter((c) => cat[0] === '__other' ? !CATN.some((k) => k[0] === c.cat) : c.cat === cat[0]); if (!ls.length) return;
      crow.push({ c: [cat[1], '', '', '', '', '', ''], b: true, rule: true });
      ls.slice().sort((a, b) => String(a.name).localeCompare(String(b.name))).forEach((c) => {
        const f = c.freq || 'm', amt = f === 'm' ? c.now : (c.amt !== undefined ? c.amt : c.now);
        crow.push([c.name + (c.with ? ' (with ' + c.with + ')' : ''), (f === 'e' ? 'Every ' + (c.every || '?') + ' yrs' : FQ[f]), money2(amt), f === 'once' ? '-' : money2(c.now), money2(c.ret), [acctN(c.acct), c.via && c.via !== acctN(c.acct) ? c.via : ''].filter(Boolean).join(', ') + (couple ? (acctN(c.acct) || c.via ? ' / ' : '') + byTxt(c) : ''), c.kind === 'nice' ? 'Nice' : 'Must']);
        if ((c.steps || []).length) notes.push(c.name + ': starts at ' + money2(c.now) + ' a month, then ' + c.steps.slice().sort((a, b) => a.y - b.y).map((x) => 'from ' + x.y + ' ' + money2(x.v)).join(', ') + '.');
        if (c.rise !== null && c.rise !== undefined && c.rise !== '') notes.push(c.name + ': rises ' + c.rise + '% a year instead of inflation.');
        if (c.cur && c.cur !== 'AUD' && Number(c.famt) > 0) notes.push(c.name + ': set in ' + c.cur + ' ' + Math.round(Number(c.famt)).toLocaleString('en-AU') + ' (' + ((FQ[c.freq || 'm'] || 'Monthly').toLowerCase()) + '), converted at 1 ' + c.cur + ' = A$' + fxRate(sh, c.cur).toFixed(4) + ((sh.fx && sh.fx[c.cur] && sh.fx[c.cur].d) ? ' (' + sh.fx[c.cur].d + ')' : ' (rough rate)') + '.');
        if (c.fam && c.fam.end) notes.push(c.name + ': support for ' + (c.fam.who || 'a family member') + (c.fam.age ? ', now ' + c.fam.age : '') + ', counted until age ' + c.fam.end + ', then it stops.');
      });
      const sn = ls.reduce((t, c) => t + (Number(c.now) || 0), 0), sr = ls.reduce((t, c) => t + (Number(c.ret) || 0), 0); tNow += sn; tRet += sr;
      crow.push({ c: ['Total ' + cat[1].toLowerCase(), '', '', money2(sn), money2(sr), '', ''], b: true });
    });
    crow.push({ c: ['Total a month', '', '', money2(tNow), money2(tRet), '', ''], b: true, rule: true });
    crow.push({ c: ['Total a year', '', '', money(tNow * 12), money(tRet * 12), '', ''], b: true });
    table([C('Item', 150), C('How often', 52), C('Amount', 56, 'r'), C('A month now', 58, 'r'), C('A month retired', 58, 'r'), C(couple ? 'Paid from / by' : 'Paid from', CW - 400), C('Type', 26)], crow);
    para('Amount is what is paid each time. A month now is that amount converted to a monthly figure. A month retired is the amount the plan uses after retirement. Must means a must-have cost and Nice means a nice-to-have cost. Loan repayments are included here until retirement.');
    const tkA = entered(sh.takeMe) ? Number(sh.takeMe) : 0, tkB = couple && entered(sh.takeB) ? Number(sh.takeB) : 0;
    if (tkA + tkB > 0) { para('Cash flow a year (today\'s dollars):', 8.5, 0); kv([['Take-home pay', money((tkA + tkB) * 12)], ['Spending in the list above', money(tNow * 12)], ['Left over a year', money((tkA + tkB) * 12 - tNow * 12)], ['Spending a year once retired', money(tRet * 12)]]); para('Spending includes loan repayments and amounts set aside for yearly bills. One-off replacements ("Every N years") are separate. Take-home pay is as entered in the planner.'); }
    if (notes.length) { para('Changes over time:', 8.5, 0); notes.forEach((n) => para('- ' + n, 8, 0.25)); }

    H1('Bills and accounts');
    const bc = (v.billCards || []).filter((b) => b.has);
    table([C('Account', 170), C('Bills', 60, 'r'), C('A month', 80, 'r'), C('A fortnight', 80, 'r'), C('Note', CW - 390)], bc.map((b) => [b.name, b.n, b.moS, b.foS, b.pot ? 'Saving pot for yearly and quarterly bills' : '']));
    para('A fortnight is a month times 12, divided by 26. Yearly and quarterly bills are smoothed into a monthly amount so they can be set aside in the saving pot.');
    const cu = v.comingUp || [];
    if (cu.length) { para('Bills due in the next 12 months:', 8.5, 0); table([C('Date', 70), C('Bill', 190), C('Amount', 70, 'r'), C('Paid from', CW - 330)], cu.slice(0, 60).map((x) => [x.date, x.name, x.amt, x.where])); }

    H1('Expected inheritances');
    const inh = sh.inherit || [], ir = v.inhRows || [];
    if (!inh.length) para('None entered.'); else {
      table([C('Source', 90), C('Total', 78, 'r'), C('Shared between', 50, 'r'), C('Likelihood', 50, 'r'), C('Timing', 80), C('Counted in the plan', CW - 348)],
        inh.map((i, k) => [i.name, money(i.amount) + (i.cur && i.cur !== 'AUD' && Number(i.famt) > 0 ? ' (' + i.cur + ' ' + Math.round(Number(i.famt)).toLocaleString('en-AU') + ')' : ''), String(i.split || 1), pc(i.sure), i.timing === 'year' ? 'In ' + i.year : 'When their age reaches ' + (i.fromAge || ''), (ir[k] && ir[k].summary) || '']));
      para(v.inhVerdict);
    }

    H1('Investment property and purchase ideas');
    const deals = sh.deals || [];
    if (!props.length && !deals.length) para('No investment property or purchase ideas entered in the baseline.');
    if (deals.length) {
      table([C('Idea', 100), C('Price', 60, 'r'), C('Deposit', 40, 'r'), C('Rate', 34, 'r'), C('Term', 32, 'r'), C('Rent a week', 52, 'r'), C('Holding costs a year', 66, 'r'), C('Growth', 36, 'r'), C('In baseline', CW - 420)],
        deals.map((d) => [d.name, money(d.price), pc(d.dep), pc(d.rate), String(d.term) + ' yrs', money(d.rent), money((Number(d.cRates) || 0) + (Number(d.cIns) || 0) + (Number(d.cRep) || 0) + (Number(d.cStrata) || 0) + (Number(d.cLand) || 0) + (Number(d.cOther) || 0)), pc(d.growth), d.on ? 'Yes' : 'No']));
      para('Purchase ideas are only counted in a scenario that includes them. Holding costs are rates, insurance, repairs, strata, land tax and other costs, before management fees and vacancy. Stamp duty and capital gains tax are not modelled in detail; check them with your adviser.');
    }

    H1('Assumptions'); const secA = hn;
    const riskN = { cautious: 'Cautious (2.0% a year above inflation)', balanced: 'Balanced (3.5% a year above inflation)', bold: 'Bold (4.5% a year above inflation)' };
    const careN = { none: 'No care budget', home: 'Care at home from age ' + sh.careAge, facility: 'Aged care home from age ' + sh.careAge + ' for ' + sh.careYears + ' years, room price ' + money(sh.room) };
    kv([
      ['Everyday inflation', pc(sh.inf) + ' a year'],
      ['Interest on savings', pc(sh.bank) + ' a year'],
      ['Investment return used (' + scLabel(act) + ')', riskN[act.risk] || String(act.risk || '')],
      ['Spending after age 75', (sh.drift > 0 ? '+' : '') + pc(sh.drift) + ' a year change in real spending'],
      ['Aged care' + (couple ? ' (' + nameA + ')' : ''), careN[sh.care] || ''],
      ...(couple && sh.careB && sh.careB !== 'none' ? [['Aged care (' + nameB + ')', sh.careB === 'home' ? 'Care at home from age ' + sh.careAgeB : 'Aged care home from age ' + sh.careAgeB + ' for ' + sh.careYearsB + ' years, room price ' + money(sh.roomB || sh.room)]] : []),
      ['Super access', 'Super can only be used from age 60. Before then, spending comes from savings, shares and property.'],
      ['Planning horizon', 'To age 95'],
      ['Extra saving each week (' + scLabel(act) + ')', money(act.extra || 0)],
      ['Extra loan payments a month (' + scLabel(act) + ')', money(act.payExtra || 0)],
      ['Trim nice-to-haves / must-haves', (act.trimNice || 0) + '% / ' + (act.trimMust || 0) + '%'],
      ['Crash test', sh.crashOn ? 'On: markets fall ' + sh.crashPct + '%, ' + (sh.crashYear ? sh.crashYear + ' years in' : 'on day one') + ', recovering over ' + sh.crashRec + ' years' : 'Off']
    ]);
    para('Age Pension is estimated using the assets test only. The planner is a simple model: it does not model income tax on investment earnings, capital gains tax, stamp duty, transfer balance cap or contribution caps beyond what is stated here.');

    H1('What would be left for your beneficiaries');
    kv([
      ['Order of events', v.legTimeline],
      ['Pot at the second death', v.legPotS],
      ['Home', v.legHomeS],
      ['Gross estate', v.legGrossS],
      ['Tax on super paid to non-dependants', v.legSupTaxS],
      ['Funeral and final costs', v.legFunNote],
      ['Costs of settling the estate', v.legSettleS],
      ['Possible capital gains tax if investments are sold', v.legCgtS],
      ['Net to beneficiaries', v.legNetS]
    ]);
    if ((v.legRows || []).length) table([C('Beneficiary', 200), C('Share', 60, 'r'), C('Receives', 100, 'r'), C('Super tax', CW - 360)], v.legRows.map((r) => [r.name, r.share, r.net, r.taxTxt]));
    para('Estate figures are in today\'s dollars and are only a guide. Check super nominations and your will with a solicitor.');

    const insL = Array.isArray(sh.insur) ? sh.insur : [];
    if (insL.length) {
      H1('Insurance cover recorded');
      para('Details I have recorded. Policy numbers are for reference. Cover held inside super comes out of the super balance, so premiums there are not a separate cost.');
      const KL = { life: 'Life', tpd: 'TPD', trauma: 'Trauma', ip: 'Income protection' };
      table([C('Cover', 95), C('Whose', 60), C('Where', 62), C('Amount', 70, 'r'), C('Premium a year', 70, 'r'), C('Insurer, ref and who is paid', CW - 357)], insL.map((x) => [KL[x.kind] || 'Life', x.who === 'b' && couple ? nameB : nameA, x.where === 'super' ? 'In super' : 'Outside', Number(x.sum) > 0 ? money(Number(x.sum)) + (x.kind === 'ip' ? ' /mo' : '') : '', Number(x.prem) > 0 ? money(Number(x.prem)) : '', [x.insurer, x.ref ? 'ref ' + x.ref : '', x.paidTo ? 'paid to ' + x.paidTo : '', x.endAge ? 'ends at ' + x.endAge : '', x.note].filter(Boolean).join(', ').slice(0, 120)]));
    }
    {
      const dl = (Array.isArray(sh.docs) ? sh.docs : []).filter((x) => x && (x.name || x.where || docUrl(x.doc))), pl = (Array.isArray(sh.insur) ? sh.insur : []).filter((x) => docUrl(x.doc));
      if (dl.length || pl.length) {
        const DK = { will: 'Will', poa: 'Power of attorney', acd: 'Medical wishes', bdn: 'Super nomination', fun: 'Funeral plan', other: 'Other' }, PK = { life: 'Life policy', tpd: 'TPD policy', trauma: 'Trauma policy', ip: 'Income protection policy' };
        const wh = (w) => (couple ? (w === 'b' ? nameB : w === 'both' ? 'Both' : nameA) : '');
        para('Documents and where to find them:', 8.5, 0);
        table([C('Document', 120), C('Whose', 55), C('Where the original is', 130), C('Reviewed', 50), C('Link', CW - 355)], dl.map((x) => [(DK[x.kind] || 'Other') + (x.name ? ': ' + x.name : ''), wh(x.who), x.where || '', x.year ? String(x.year) : '', docUrl(x.doc).slice(0, 150)]).concat(pl.map((x) => [(PK[x.kind] || 'Policy') + (x.insurer ? ': ' + x.insurer : ''), wh(x.who), '', '', docUrl(x.doc).slice(0, 150)])));
      }
    }

    const flg = (sh.actions || []).slice().sort((a, b) => (a.kind === 'ask' ? 0 : 1) - (b.kind === 'ask' ? 0 : 1));
    if (flg.length) {
      H1('Actions I have flagged');
      para('Questions for you come first. Dollar figures are what I expect to save a year if the action is carried out, in today\'s dollars.');
      const kl = { cut: 'Cut', trim: 'Trim', do: 'Do', ask: 'Ask accountant', decide: 'Decide' }, who = (a) => a.owner === 'a' ? nameA : a.owner === 'b' ? nameB : a.owner === 'both' ? 'Both' : '';
      table([C('Action', 175), C('Type', 70), C('Who', 55), C('Saves a year', 70, 'r'), C('Status and note', CW - 370)], flg.map((a) => [String(a.title || '').slice(0, 60), kl[a.kind] || 'Do', couple ? who(a) : '', (a.kind === 'cut' || a.kind === 'trim') && Number(a.perMonth) > 0 ? money(Number(a.perMonth) * 12) : '', (a.applied ? 'Taken out of plan. ' : a.done ? 'Done. ' : '') + String(a.note || '').slice(0, 90)]));
    }

    H1('Scenarios: what differs from the baseline');
    if (!sel.length) para('No scenarios were selected, so everything in this summary is the baseline.');
    else {
      para('The baseline is shown in full in the sections above. Each scenario below lists only what is different from it. Anything not listed follows the baseline.');
      const FLN = { now: 'a month now', ret: 'a month retired', amt: 'amount', bal: 'balance', rate: 'rate', pay: 'repayment', val: 'worth', amount: 'amount', price: 'price', year: 'year', fromAge: 'from age', sure: 'likelihood', kind: 'type', freq: 'how often', every: 'every (years)', acct: 'paid from', cur: 'currency', famt: 'amount in that currency', rent: 'rent a week', growth: 'growth', dep: 'deposit', term: 'term (years)', type: 'type' };
      const KNP = { inherit: 'Inheritance', costs: 'Cost', debts: 'Loan', holdings: 'Account', assets: 'Thing you own', deals: 'Property idea', props: 'Investment property', hasProp: 'Own an investment property', salary: 'Salary', salary2: 'Partner salary', sup: 'Super', supB: 'Partner super', shares: 'Shares', cash: 'Cash', bank: 'Interest on cash', inf: 'Inflation', drift: 'Spending drift', homeLoans: 'Loans on the home', legacy: 'Home and estate', care: 'Aged care', takeMe: 'Take-home pay', takeB: 'Partner take-home pay', takeHome: 'Take-home pay' };
      const PCTK = { rate: 1, sure: 1, pct: 1, dep: 1, growth: 1, vac: 1, mgmt: 1, tax: 1, buyCostPct: 1, sellPct: 1, rentG: 1, rise: 1, bank: 1, inf: 1, drift: 1, homeG: 1, superPct: 1, taxPct: 1 };
      const NUMK = { year: 1, age: 1, fromAge: 1, term: 1, hold: 1, buyIn: 1, every: 1, split: 1, care: 1, careAge: 1, careYears: 1, careAgeB: 1, careYearsB: 1 };
      const FQN = { w: 'Weekly', f: 'Fortnightly', m: 'Monthly', q: 'Quarterly', a: 'Yearly', once: 'Once-off', e: 'Every N years' };
      const fmtV = (f, t) => t === null || t === undefined || t === '' ? '-' : f === 'freq' ? (FQN[t] || String(t)) : f === 'acct' ? ((accts.find((a) => a.id === t) || {}).name || 'Not assigned') : f === 'famt' ? Math.round(Number(t) || 0).toLocaleString('en-AU') : typeof t === 'boolean' ? (t ? 'Yes' : 'No') : typeof t === 'number' ? (PCTK[f] ? pc(t) : NUMK[f] ? String(t) : (Math.round(t) === t ? money(t) : money2(t))) : (typeof t === 'object' ? 'Edited' : String(t));
      const nameOf = (it) => it && typeof it === 'object' ? (it.name || String(it.id || 'item')) : String(it);
      const amtOf = (it) => { if (!it || typeof it !== 'object') return ''; const f = ['now', 'bal', 'val', 'amount', 'price', 'amt', 'pay'].find((k) => it[k] !== undefined && it[k] !== null && it[k] !== ''); return f ? FLN[f] + ' ' + fmtV(f, it[f]) + (it.cur && it.cur !== 'AUD' && Number(it.famt) > 0 ? ' (' + it.cur + ' ' + Math.round(Number(it.famt)).toLocaleString('en-AU') + ')' : '') : ''; };
      const fieldDiff = (label, a, b, out) => { a = a || {}; b = b || {}; Object.keys(Object.assign({}, a, b)).forEach((f) => { if (f === 'id' || f === 'name' && label.indexOf(':') < 0 && false) return; const va = f === 'freq' && a[f] === undefined ? 'm' : a[f], vb = f === 'freq' && b[f] === undefined ? 'm' : b[f]; if ((f === 'amt' || f === 'famt' || f === 'cur') && (va === undefined || vb === undefined || va === null || vb === null)) return; if (JSON.stringify(va) !== JSON.stringify(vb)) out.push([label + ' - ' + (FLN[f] || f), fmtV(f, va), fmtV(f, vb)]); }); };
      const diffKey = (k, a, b) => {
        const out = [], nm = KNP[k] || k;
        if (Array.isArray(a) || Array.isArray(b)) {
          const A = Array.isArray(a) ? a : [], B = Array.isArray(b) ? b : [], idOf = (it, i) => (it && typeof it === 'object' && it.id !== undefined) ? String(it.id) : 'i' + i, am = {}, bm = {};
          A.forEach((it, i) => { am[idOf(it, i)] = it; }); B.forEach((it, i) => { bm[idOf(it, i)] = it; });
          Object.keys(bm).forEach((id) => { if (!(id in am)) out.push([nm + ': ' + nameOf(bm[id]), 'Not in baseline', amtOf(bm[id]) || 'Added']); else if (JSON.stringify(am[id]) !== JSON.stringify(bm[id])) { if (typeof bm[id] === 'object') fieldDiff(nm + ': ' + nameOf(bm[id]), am[id], bm[id], out); else out.push([nm, fmtV(k, am[id]), fmtV(k, bm[id])]); } });
          Object.keys(am).forEach((id) => { if (!(id in bm)) out.push([nm + ': ' + nameOf(am[id]), amtOf(am[id]) || 'In baseline', 'Removed']); });
        } else if (a && b && typeof a === 'object' && typeof b === 'object') fieldDiff(nm, a, b, out);
        else out.push([nm, fmtV(k, a), fmtV(k, b)]);
        return out;
      };
      const baseCmp = cmp.find((q) => q.name === base.name) || {}, baseLab = labs.find((q) => q.name === base.name) || {};
      sel.forEach((x) => {
        const c = cmp.find((q) => q.name === x.name) || {}, lb = labs.find((q) => q.name === x.name) || {}, rows = [];
        const rr = (what, a, b) => { if (String(a) !== String(b)) rows.push([what, String(a), String(b)]); };
        rr('Retire at', base.retire, x.retire);
        if (couple) rr(nameB + ' retires at', Number(base.retireB) > 0 ? base.retireB : 'Same as above', Number(x.retireB) > 0 ? x.retireB : 'Same as above');
        rr('Extra saving a week', money(base.extra || 0), money(x.extra || 0)); rr('Extra loan payments a month', money(base.payExtra || 0), money(x.payExtra || 0));
        rr('Trim nice-to-haves', (base.trimNice || 0) + '%', (x.trimNice || 0) + '%'); rr('Trim must-haves', (base.trimMust || 0) + '%', (x.trimMust || 0) + '%'); rr('Investment return', base.risk || '', x.risk || '');
        if (lb.mods && lb.mods !== 'No changes' && lb.mods !== 'Same as baseline') rows.push(['What-if changes', '-', lb.mods]);
        Object.keys(x.ov || {}).forEach((k) => { diffKey(k, sh[k], x.ov[k]).forEach((r) => rows.push(r)); });
        const res = [];
        const rs = (what, a, b) => { if (String(a) !== String(b)) res.push([what, String(a), String(b)]); };
        rs('Earliest age the plan works', baseCmp.earliest, c.earliest); rs('Weekly spending', baseCmp.weekly, c.weekly); rs('Left at 95', (baseLab.l2 || '').replace(/ left at 95/, ''), (lb.l2 || '').replace(/ left at 95/, ''));
        need(70); y -= 8; text(x.name || 'Scenario', M, y, 10.5, true); y -= 4;
        if (!rows.length && !res.length) para('No differences from the baseline.');
        else {
          if (res.length) { para('Results that differ:', 8.5, 0); table([C('Measure', CW - 300), C('Baseline', 150), C(x.name || 'Scenario', 150)], res); }
          if (rows.length) { para('Settings and changes that differ:', 8.5, 0); table([C('What', CW - 300), C('Baseline', 150), C(x.name || 'Scenario', 150)], rows); }
        }
      });
    }

    let acIdeas = []; try { acIdeas = (this.acctVals(Object.assign({}, s, { acctAll: true })).acctIdeas || []); } catch (e) { acIdeas = []; }
    let pbNotes = []; try { const pbv = this.playVals(s); pbNotes = (pbv.pbCards || []).filter((c) => c.noteV).map((c) => ({ title: c.title, note: c.noteV })); } catch (e) { pbNotes = []; }
    H1('Ideas to discuss with your accountant');
    if (acIdeas.length) {
      table([C('Idea', 120), C('What the planner found', CW - 120 - 150 - 62), C('Question for your tax agent', 150), C('Status', 62)], acIdeas.map((x) => [x.title, x.why + (x.hasSize && x.size ? ' ' + x.size + '.' : ''), x.ask || '', x.isDone ? 'Checked' : 'To discuss']));
      const withNotes = acIdeas.filter((x) => x.noteV);
      if (withNotes.length) { para('Your notes on these ideas:', 8.5, 0); withNotes.forEach((x) => para('- ' + x.title + ': ' + x.noteV, 8.5, 0.2)); }
    } else para('No ideas were listed.');
    if (pbNotes.length) { para('Your notes on ideas from the playbook:', 8.5, 0); pbNotes.forEach((x) => para('- ' + x.title + ': ' + x.note, 8.5, 0.2)); }
    para('These are prompts for a conversation, not advice. Dollar amounts are rough and should be confirmed by a registered tax agent.', 8, 0.3);

    if (v.stmHas && (v.stmSummary || v.stmGapNote)) {
      H1('Bank statement check');
      if (v.stmSummary) para(String(v.stmSummary), 8.5, 0.2);
      if (v.stmGapNote) para(String(v.stmGapNote), 8.5, 0.2);
      para('Compared with the costs entered in the planner. The statements were read in the browser and were not stored or sent anywhere.', 8, 0.3);
    }
    H1('Documents your accountant may ask for');
    ['Last two years of tax returns and notices of assessment.', 'Latest super statements for each fund, plus any death benefit nominations.', 'Loan statements showing balance, rate and repayments (home, family and other loans).', 'Investment property: rental statements, loan interest, rates, insurance, repairs and any depreciation schedule.', 'Share, ETF and platform statements with purchase dates and costs, for capital gains.', 'Details of vehicles and anything used for work, including a logbook if you claim it.', 'Your will, power of attorney and any estate planning documents.'].forEach((t) => para('- ' + t, 8.5, 0.2));

    H1('Basis of preparation');
    ['Prepared by the Someday planner from the figures entered by the user. Nothing here has been checked against bank, super or tax records.',
      'Figures are projections, not guarantees. They depend on the assumptions in section ' + secA + ' and on the numbers entered.',
      'Rates and thresholds (super, tax, Medicare levy, Age Pension, aged care fees) are taken from ASFA, the ATO and Services Australia for 2026-27 and have not been independently verified. Confirm them before relying on this report.',
      'Loan types are treated as described in the loans section: interest only, family and callable loans are not repaid from pay, and callable loans are deducted from savings at retirement.',
      'Values for the home, property and things you own are the user\'s own estimates and have not been valued.',
      'This is general information only and is not tax, legal or financial advice.'].forEach((t) => para('- ' + t, 8.5, 0.2));

    const total = pages.length;
    pages.forEach((p, i) => {
      cur = p;
      text('Someday retirement summary. Prepared ' + dstr + '. Confidential: personal financial information.', M, M - 10, 7, false, 0.4);
      const lab = 'Page ' + (i + 1) + ' of ' + total; text(lab, W - M - tw(lab, 7, false), M - 10, 7, false, 0.4);
      line(M, M + 2, W - M, M + 2, 0.4, 0.6);
    });
    const objs = [];
    const add = (str) => { objs.push(str); return objs.length; };
    add('<< /Type /Catalog /Pages 2 0 R >>'); add('PLACEHOLDER');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    pages.forEach((p) => {
      const body = p.join('\n');
      const cid = add('<< /Length ' + body.length + ' >>\nstream\n' + body + '\nendstream');
      const pid = add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W.toFixed(2) + ' ' + H.toFixed(2) + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + cid + ' 0 R >>');
      kids.push(pid + ' 0 R');
    });
    objs[1] = '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + kids.length + ' >>';
    let out = '%PDF-1.4\n'; const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    const xr = out.length; out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offs.forEach((o) => { out += String(o).padStart(10, '0') + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R /Info << /Title (Retirement and cash flow summary) /Creator (Someday) >> >>\nstartxref\n' + xr + '\n%%EOF';
    const bytes = new Uint8Array(out.length); for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
    return bytes;
  }

  downloadReport() {
    try {
      const bytes = this.reportPdf();
      const d = new Date(), ymd = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      const a = document.createElement('a'); a.href = url; a.download = 'Someday-retirement-summary-' + ymd + '.pdf';
      document.body.appendChild(a); a.click();
      setTimeout(() => { try { a.remove(); URL.revokeObjectURL(url); } catch (e) {} }, 5000);
      this.setState({ msg: 'Summary downloaded as a PDF. Check your Downloads or Files.' });
    } catch (e) { this.setState({ msg: 'Could not make the summary: ' + (e && e.message ? e.message : e) }); }
  }

  openSetup() { this.setState({ setup: { open: true, page: 1 } }); }
  openWelcome() { this.setState({ welcome: { open: true, page: 1 }, settingsOpen: false, srchOpen: false, home: false }); }
  closeWelcome(toSetup) {
    try { window.localStorage.setItem('someday-welcome-v1', '1'); } catch (e) {}
    this.setState({ welcome: { open: false, page: 1 } }, () => { if (toSetup && !window.localStorage.getItem('someday-setup-v1')) this.setState({ setup: { open: true, page: 1 } }); });
  }
  welcomePage(n) { this.setState({ welcome: { open: true, page: Math.max(1, Math.min(3, n)) } }); }
  // A made-up couple so a newcomer can see Someday working before typing a single number
  exampleSh(fs) {
    return Object.assign({}, fs.sh, { who: 'couple', age: 46, age2: 44, nameA: 'Sam', nameB: 'Alex', salary: 120000, salary2: 80000, sup: 260000, shares: 45000, cash: 30000, debts: [{ id: 'd1', name: 'Home loan', bal: 380000, rate: 6.2, pay: 2900 }] });
  }
  tryExample() {
    const fs = this.freshState(), sh = Object.assign(this.exampleSh(fs), { demo: true });
    try { window.localStorage.setItem('someday-welcome-v1', '1'); window.localStorage.setItem('someday-setup-v1', '1'); } catch (e) {}
    this.setState({ sh, bsh: null, scenarios: fs.scenarios, active: fs.scenarios[0].id, nextId: fs.nextId, done: {}, welcome: { open: false, page: 1 }, setup: { open: false, page: 1 }, step: 1, wiz: true }, () => { this.persist(); this.goStep(1); this.say('This is a made-up example. Change anything and watch the date move.'); });
  }
  leaveExample() {
    const fs = this.freshState();
    try { window.localStorage.removeItem('someday-setup-v1'); } catch (e) {}
    this.setState(Object.assign({}, fs, { bsh: null, setup: { open: true, page: 1 }, welcome: { open: false, page: 1 } }), () => this.persist());
  }
  // Put the two trim sliders back to 0 on one scenario (so a trim moved into a what-if is not counted twice)
  resetTrims(list, id) {
    if (id === null || id === undefined) return list;
    const base = list[0];
    return list.map((x, i) => {
      if (x.id !== id) return x;
      const nx = Object.assign({}, x, { trimNice: 0, trimMust: 0 });
      if (i > 0) { const own = Object.assign({}, x.own || {}); ['trimNice', 'trimMust'].forEach((k) => { if ((base[k] || 0) === 0) delete own[k]; else own[k] = true; }); nx.own = own; }
      return nx;
    });
  }
  // A short pop-up message that fades after a few seconds, so a tap never looks like nothing happened
  say(msg) { this.setState({ toast: msg }); if (this._tt) clearTimeout(this._tt); this._tt = setTimeout(() => this.setState({ toast: '' }), 5500); }
  askScen(name, mods, reset) { this.setState({ pick: { name, mods, reset: reset === undefined ? null : reset }, pickQ: '', pickNew: null }); }
  closePick() { this.setState({ pick: null }); }
  pickAdd(id) {
    const s = this.state, pk = s.pick; if (!pk) return;
    const scl = this.resetTrims(s.scenarios, pk.reset), tgt = scl.find((x) => x.id === id); if (!tgt) return;
    const key = (m) => m.type === 'cost' ? 'cost:' + m.cat + ':' + (m.line || '') : m.type === 'rate' ? 'rate:' + m.loan : m.type === 'deal' ? 'deal:' + m.dealId : m.type === 'trim' ? 'trim' : m.type === 'crash' ? 'crash' : m.type === 'payx' ? 'payx' : null;
    const mods = (tgt.mods || []).slice();
    pk.mods.forEach((m) => { const k = key(m), i = k ? mods.findIndex((z) => key(z) === k) : -1; if (i >= 0) mods[i] = Object.assign({}, m, { id: mods[i].id }); else mods.push(m); });
    this.set({ scenarios: scl.map((x) => x.id === id ? Object.assign({}, x, { mods }) : x), active: id });
    this.setState({ cmpPick: [id].concat((Array.isArray(s.cmpPick) ? s.cmpPick : s.scenarios.slice(1, 3).map((x) => x.id)).filter((x) => x !== id && x !== null)).slice(0, 2), pick: null, acctMsg: 'Added "' + pk.name + '" to "' + tgt.name + '". It now has ' + mods.length + (mods.length === 1 ? ' change' : ' changes') + '. Here are the results.' });
    this.say('Added "' + pk.name + '" to "' + tgt.name + '". Here are the results.');
    this.goStep(8);
  }
  pickCreate(name) {
    const s = this.state, pk = s.pick; if (!pk) return;
    const nm = String(name == null ? pk.name : name).trim().slice(0, 40) || pk.name;
    const ex = s.scenarios.slice(1).find((x) => x.name.toLowerCase() === nm.toLowerCase()); if (ex) { this.pickAdd(ex.id); return; }
    const scl = this.resetTrims(s.scenarios, pk.reset), baseSc = scl[0], nid = s.nextId;
    this.set({ scenarios: scl.concat([Object.assign({}, baseSc, { id: nid, name: nm, mods: pk.mods.slice(), sync: true, own: {} })]), active: nid, nextId: nid + 1 });
    this.setState({ cmpPick: [nid].concat((Array.isArray(s.cmpPick) ? s.cmpPick : s.scenarios.slice(1, 3).map((x) => x.id)).filter((x) => x !== nid && x !== null)).slice(0, 2), pick: null, acctMsg: 'Created the what-if "' + nm + '". Here are the results.' });
    this.say('Created the what-if "' + nm + '". Here are the results.');
    this.goStep(8);
  }
  openNews() { try { localStorage.setItem('someday-news-seen', String(NEWS.length)); } catch (e) { /* ignore */ } this.setState({ newsOpen: true, srchOpen: false, home: false }); }
  closeNews() { this.setState({ newsOpen: false }); }
  openSettings() { this.setState({ settingsOpen: true, srchOpen: false, home: false }); }
  closeSettings() { this.setState({ settingsOpen: false }); }
  closeSetup(done) {
    try { window.localStorage.setItem('someday-setup-v1', '1'); } catch (e) {}
    this.setState({ setup: { open: false, page: 1 } }, () => { if (done) this.goStep(1); });
  }
  setupPage(n) { this.setState({ setup: { open: true, page: Math.max(1, Math.min(8, n)) } }); }
  setupStep(dir) { const pg = (this.state.setup && this.state.setup.page) || 1, mo = (this.state.sh || {}).mode || 'plan'; let n = pg + dir; while (mo === 'costs' && (n === 3 || n === 4)) n += dir; this.setupPage(n); }
  setupSetBase(patch) { const id0 = this.state.scenarios[0].id; this.set({ scenarios: this.state.scenarios.map((x) => x.id === id0 ? Object.assign({}, x, patch) : x) }); }

  // Smart assist: rest on something with data-hint (mouse), press and hold (touch) or focus it (keyboard) and a small bubble explains it
  installHints() {
    if (typeof document === 'undefined' || window.__hintsOn) return;
    window.__hintsOn = true;
    const bub = document.createElement('div');
    bub.className = 'sbub'; bub.id = 'sbub'; bub.setAttribute('role', 'tooltip');
    bub.innerHTML = '<svg class="sav" viewBox="0 0 48 56" aria-hidden="true"><path d="M24 3C12 3 4 22 4 35c0 11 9 18 20 18s20-7 20-18C44 22 36 3 24 3z" fill="#FFC83D" stroke="#1B2340" stroke-width="2.6"/><circle cx="17" cy="33" r="2.6" fill="#1B2340"/><circle cx="31" cy="33" r="2.6" fill="#1B2340"/><path d="M17 41q7 6 14 0" fill="none" stroke="#1B2340" stroke-width="2.8" stroke-linecap="round"/></svg><b></b><span></span>';
    document.body.appendChild(bub);
    const bT = bub.querySelector('b'), bH = bub.querySelector('span');
    let timer = null, tHide = null, suppress = false, shown = null;
    const enabled = () => this.state.assistOn !== false, delay = () => this.state.assistDelay || 1000;
    const hide = () => { clearTimeout(timer); clearTimeout(tHide); bub.classList.remove('on'); if (shown) { try { shown.removeAttribute('aria-describedby'); } catch (e) {} shown = null; } };
    const show = (t) => {
      if (!enabled() || !t.isConnected) return;
      bT.textContent = t.getAttribute('data-t') || ''; bH.textContent = t.getAttribute('data-h') || '';
      bub.classList.remove('below'); bub.style.left = '0px'; bub.style.top = '0px';
      const r = t.getBoundingClientRect(), w = bub.offsetWidth, h = bub.offsetHeight, vw = document.documentElement.clientWidth;
      const left = Math.max(8, Math.min(vw - w - 8, r.left + r.width / 2 - w / 2)); let top = r.top - h - 12, below = false;
      if (top < 8) { top = r.bottom + 12; below = true; }
      bub.style.left = left + 'px'; bub.style.top = top + 'px'; bub.style.setProperty('--tx', Math.max(18, Math.min(w - 18, r.left + r.width / 2 - left)) + 'px'); bub.classList.toggle('below', below);
      bub.classList.add('on'); shown = t; t.setAttribute('aria-describedby', 'sbub');
    };
    const find = (e) => (e.target && e.target.closest ? e.target.closest('[data-hint]') : null);
    document.addEventListener('pointerover', (e) => { if (e.pointerType === 'touch') return; const t = find(e); if (!t || !enabled()) return; if (e.relatedTarget && t.contains(e.relatedTarget)) return; clearTimeout(timer); timer = setTimeout(() => show(t), delay()); });
    document.addEventListener('pointerout', (e) => { if (e.pointerType === 'touch') return; const t = find(e); if (t && !(e.relatedTarget && t.contains(e.relatedTarget))) hide(); });
    document.addEventListener('focusin', (e) => { const t = find(e); if (!t || !enabled()) return; let fv = false; try { fv = t.matches(':focus-visible'); } catch (x) {} if (!fv) return; clearTimeout(timer); timer = setTimeout(() => show(t), 350); });
    document.addEventListener('focusout', (e) => { if (find(e)) hide(); });
    document.addEventListener('pointerdown', (e) => {
      const t = find(e); hide();
      if ((e.pointerType === 'touch' || e.pointerType === 'pen') && t && enabled()) timer = setTimeout(() => { suppress = true; show(t); tHide = setTimeout(hide, 3200); setTimeout(() => { suppress = false; }, 900); }, 450);
    });
    ['pointerup', 'pointercancel'].forEach((n) => document.addEventListener(n, (e) => { if ((e.pointerType === 'touch' || e.pointerType === 'pen') && !bub.classList.contains('on')) clearTimeout(timer); }));
    document.addEventListener('click', (e) => { if (suppress) { e.preventDefault(); e.stopPropagation(); suppress = false; } }, true);
    document.addEventListener('contextmenu', (e) => { if (find(e)) e.preventDefault(); });
    window.addEventListener('scroll', hide, true); window.addEventListener('resize', hide);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide(); });
  }
  installKeys() {
    if (typeof document === 'undefined' || window.__keysOn) return;
    window.__keysOn = true;
    const FOC = 'input:not([type=hidden]):not([disabled]),button:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';
    const vis = (el) => el.getAttribute('tabindex') !== '-1' && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const textual = (el) => !!el && el.tagName === 'INPUT' && /^(text|number|search|tel|email|date)$/.test(el.type || 'text') && el.getAttribute('role') !== 'combobox';
    document.addEventListener('keydown', (e) => {
      const st = this.state || {};
      const typing = (t) => !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      if (!st.srchOpen && !e.isComposing && !e.altKey && ((e.key === '/' && !e.ctrlKey && !e.metaKey && !typing(e.target)) || ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k'))) { e.preventDefault(); this.openSearch(); return; }
      if (st.srchOpen && !e.isComposing) {
        if (e.key === 'Escape') { e.preventDefault(); this.closeSearch(); return; }
      }
      { const so0 = st.secOpen || {}; if (st.wiz !== false && Number(st.step) === 6 && (so0.bills || so0.sbs || so0.work) && !st.bankOpen && !st.settingsOpen && !st.pick && e.key === 'Escape') { e.preventDefault(); this.setState({ secOpen: Object.assign({}, so0, { bills: false, sbs: false, work: false }) }); return; } }
      if (st.mapOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ mapOpen: false }); return; }
      if (st.workOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ workOpen: null }); return; }
      if (st.pick && e.key === 'Escape') { e.preventDefault(); this.closePick(); return; }
      if (st.pbOpen && !st.settingsOpen && !st.pick && !st.bankOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ pbOpen: false }); return; }
      if (st.showBackup && !st.settingsOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ showBackup: false, msg: '' }); return; }
      if (st.helpOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ helpOpen: false }); return; }
      if (st.newsOpen && e.key === 'Escape') { e.preventDefault(); this.closeNews(); return; }
      if (st.settingsOpen && e.key === 'Escape') { e.preventDefault(); this.closeSettings(); return; }
      if (st.bankOpen && !st.settingsOpen && e.key === 'Escape') { e.preventDefault(); this.setState({ bankOpen: false }); return; }
      if (st.srchOpen && !e.isComposing) {
        if (e.key === 'Tab') { e.preventDefault(); return; }
        const list = this.srchResults(st.srchQ).slice(0, 30);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = list.length; if (n) this.setState({ srchI: (((st.srchI || 0) + (e.key === 'ArrowDown' ? 1 : -1)) % n + n) % n }); return; }
        if (e.key === 'Enter' && list.length) { e.preventDefault(); this.searchGo(list[Math.min(st.srchI || 0, list.length - 1)]); return; }
      }
      if (e.defaultPrevented || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target;
      if (!textual(t)) return;
      const isTab = e.key === 'Tab', isEnter = e.key === 'Enter';
      if (!isTab && !isEnter) return;
      const list = Array.prototype.filter.call(document.querySelectorAll(FOC), vis);
      const i = list.indexOf(t);
      if (i < 0) return;
      const dir = isTab && e.shiftKey ? -1 : 1;
      let j = i + dir;
      if (isEnter || (isTab && t.closest && t.closest('.crow'))) { while (j >= 0 && j < list.length && !textual(list[j])) j += dir; }
      const nx = list[j];
      if (!nx) return;
      e.preventDefault();
      try { nx.focus({ preventScroll: true }); } catch (x) { nx.focus(); }
      try { if (nx.select) nx.select(); } catch (x) {}
      try { const r = nx.getBoundingClientRect(), vh = window.innerHeight, top = 130, bot = vh - 40; if (r.top < top) window.scrollBy(0, r.top - top - 10); else if (r.bottom > bot) window.scrollBy(0, r.bottom - bot + 10); } catch (x) {}
    });
  }

  prefersDark() { try { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch (e) { return false; } }
  isDarkNow(t) { return t === 'dark' || (t !== 'light' && this.prefersDark()); }
  applyTheme(t) { try { document.documentElement.classList.toggle('dark', this.isDarkNow(t)); } catch (e) {} }
  setTheme(t) { this.setState({ theme: t }, () => { this.applyTheme(t); this.saveUi(); }); }
  loadUi() {
    let th = 'auto';
    try { const u = JSON.parse(window.localStorage.getItem('someday-ui-v1') || 'null'); if (u) { th = u.theme === 'dark' || u.theme === 'light' ? u.theme : 'auto'; this.setState({ theme: th, wiz: u.wiz !== false, step: Math.min(9, Math.max(1, Number(u.step) || 1)), catSort: u.catSort && typeof u.catSort === 'object' ? u.catSort : {}, bankMode: ['check', 'cards', 'place'].indexOf(u.bankMode) >= 0 ? u.bankMode : 'check', homeTab: u.homeTab === 'b' ? 'b' : 'a', scUse: u.scUse && typeof u.scUse === 'object' ? u.scUse : {}, flowOn: typeof u.flowOn === 'boolean' ? u.flowOn : undefined, assistOn: u.assistOn !== false, assistDelay: [500, 1000, 2000].indexOf(u.assistDelay) >= 0 ? u.assistDelay : 1000 }); document.documentElement.classList.toggle('sa-off', u.assistOn === false); } } catch (e) {}
    this.applyTheme(th);
  }

  saveUi() {
    try { window.localStorage.setItem('someday-ui-v1', JSON.stringify({ wiz: this.state.wiz !== false, step: this.state.step || 1, catSort: this.state.catSort || {}, theme: this.state.theme || 'auto', bankMode: this.state.bankMode || 'check', homeTab: this.state.homeTab === 'b' ? 'b' : 'a', scUse: this.state.scUse || {}, flowOn: this.state.flowOn, assistOn: this.state.assistOn !== false, assistDelay: this.state.assistDelay || 1000 })); } catch (e) {}
  }
  setFlow(on) { this.setState({ flowOn: on }, () => this.saveUi()); }
  setAssist(on) { this.setState({ assistOn: on }, () => { try { document.documentElement.classList.toggle('sa-off', !on); } catch (e) {} this.saveUi(); }); }
  setAssistDelay(ms) { this.setState({ assistDelay: ms }, () => this.saveUi()); }

  stepOpens(n) {
    const so = Object.assign({}, this.state.secOpen || {});
    (({ 4: ['prop'], 5: ['inh'], 8: ['lab'] })[n] || []).forEach((k) => { so[k] = true; });
    if (n === 6) ['bills', 'sbs', 'work'].forEach((k) => { so[k] = false; });
    return so;
  }

  // The highlight under the parts of the current step glides between them
  installCHead() {
    if (this._chObs || typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
    let x = 0, w = 0, raf = 0, until = 0, q = 0;
    const target = () => { const b = document.querySelector('#csubs [aria-current="true"]'); return b ? [b.offsetLeft, b.offsetWidth, b] : null; };
    const paint = (l) => { l.style.transform = 'translateX(' + x + 'px)'; l.style.width = w + 'px'; };
    const loop = () => { raf = 0; const l = document.getElementById('csl'), t = target(); if (!l || !t) return; x += (t[0] - x) * 0.22; w += (t[1] - w) * 0.22; paint(l); if (Math.abs(t[0] - x) > 0.3 || Math.abs(t[1] - w) > 0.3 || performance.now() < until) raf = requestAnimationFrame(loop); else { x = t[0]; w = t[1]; paint(l); } };
    const placeDrop = () => {
      const cur = document.querySelector('.jst[aria-current="step"]'), drop = document.getElementById('jdrop'), bar = document.getElementById('jgrp'), car = document.getElementById('jcar'), trk = document.querySelector('.jtrack');
      if (!cur || !drop || !bar || !car || !trk) { this._jKey = null; return; }
      watch(trk, bar);
      const tr = trk.getBoundingClientRect(), cr = cur.getBoundingClientRect();
      // layout not ready yet (hidden, or fonts still loading): ignore and try again shortly
      if (tr.width < 120 || cr.width < 8 || bar.offsetWidth < 8) { clearTimeout(this._jRetry); this._jRetry = setTimeout(placeDrop, 120); return; }
      // natural width from the children (never touch the layout here: the observer below would loop)
      const kids = Array.prototype.slice.call(bar.children).filter((k) => k.offsetWidth > 0);
      const bw = kids.reduce((w, k) => w + (k.scrollWidth > k.clientWidth + 1 ? k.scrollWidth + (k.offsetWidth - k.clientWidth) : k.offsetWidth), 0) + Math.max(0, kids.length - 1) * 8;
      const cx = cr.left + cr.width / 2 - tr.left, left = Math.max(0, Math.min(tr.width - bw, cx - bw / 2));
      const subs = document.getElementById('csubs'), cOff = subs ? (subs.offsetParent === bar ? subs.offsetLeft : subs.offsetLeft - bar.offsetLeft) : 0 /* offsets ignore the pop-in scale animation that skews bounding rects */, cW = subs ? subs.offsetWidth : 0;
      const cxc = subs ? Math.max(left + cOff + 24, Math.min(left + cOff + cW - 24, cx)) : cx; /* keep the arrow over the sub-menu bar, never over the round icons */
      const ml = Math.round(left * 10) / 10 + 'px', cl = Math.round((cxc - 7) * 10) / 10 + 'px', to = Math.round((cx - left) * 10) / 10 + 'px 0';
      const curL = parseFloat(bar.style.marginLeft);
      if (isNaN(curL) || Math.abs(curL - left) > 3) bar.style.marginLeft = ml; /* ignore sub-pixel jitter so the observer settles */
      if (car.style.left !== cl) car.style.left = cl;
      if (bar.style.transformOrigin !== to) bar.style.transformOrigin = to;
      const key = cur.getAttribute('title') || '';
      if (key !== this._jKey) { this._jKey = key; drop.classList.remove('jgo'); void drop.offsetWidth; drop.classList.add('jgo'); }
    };
    const watch = (trk, bar) => {
      if (typeof ResizeObserver === 'undefined') return;
      if (!this._jRO) this._jRO = new ResizeObserver(() => placeDrop());
      if (trk !== this._jT) { if (this._jT) this._jRO.unobserve(this._jT); this._jRO.observe(trk); this._jT = trk; }
      if (bar !== this._jG) { if (this._jG) this._jRO.unobserve(this._jG); this._jRO.observe(bar); this._jG = bar; }
    };
    ['pageshow', 'orientationchange', 'focus', 'load'].forEach((ev) => window.addEventListener(ev, () => { placeDrop(); setTimeout(placeDrop, 250); }));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { placeDrop(); setTimeout(placeDrop, 250); } });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => placeDrop());
    // self-heal: if anything ever resets the position, put it back
    setInterval(() => { const g = document.getElementById('jgrp'), c = document.getElementById('jcar'); if (g && c && (!g.style.marginLeft || !c.style.left)) placeDrop(); }, 500);
    const kick = () => {
      placeDrop(); setTimeout(placeDrop, 140); setTimeout(placeDrop, 600);
      const l = document.getElementById('csl'), t = target(); if (!l || !t) return;
      if (l.dataset.init !== '1') { x = t[0]; w = t[1]; l.dataset.init = '1'; paint(l); l.parentElement.classList.add('has-sl'); }
      until = performance.now() + 650; if (!raf) raf = requestAnimationFrame(loop);
      const c = t[2].parentElement; if (c && c.scrollWidth > c.clientWidth + 2) c.scrollTo({ left: t[0] - c.clientWidth / 2 + t[1] / 2, behavior: 'smooth' });
    };
    this._chObs = new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; kick(); }); });
    this._chObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    window.addEventListener('resize', () => { placeDrop(); const l = document.getElementById('csl'), t = target(); if (l && t) { x = t[0]; w = t[1]; paint(l); } });
    setTimeout(kick, 200);
  }

  installWizCenter() {
    if (this._wizObs || typeof MutationObserver === 'undefined' || typeof document === 'undefined') return;
    let raf = 0;
    const center = (force) => {
      try {
        const bar = document.querySelector('#topbar .wsteps'); if (!bar) return;
        const cur = bar.querySelector('[aria-current="step"]'); if (!cur) return;
        const key = cur.getAttribute('title') || '';
        if (!force && key === this._wizLast) return;
        const first = this._wizLast === undefined; this._wizLast = key;
        const want = Math.max(0, cur.offsetLeft - (bar.clientWidth - cur.offsetWidth) / 2);
        if (Math.abs(bar.scrollLeft - want) > 2) bar.scrollTo({ left: want, behavior: first || force ? 'auto' : 'smooth' });
      } catch (e) {}
    };
    this._wizObs = new MutationObserver(() => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; center(false); }); });
    this._wizObs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-current'] });
    window.addEventListener('resize', () => center(true));
    setTimeout(() => center(true), 200);
  }
  // Go to the Path tab and scroll to a section on it (the playbook and the property comparison now live there)
  // chips at the top of a step that has several sections, so nothing is buried far down the page
  navVals(s, OUT) {
    const step = Number(OUT.stepAttr) || Math.min(11, Math.max(1, Number(s.step) || 1));
    const L = {
      1: [['About you', 'sec-goal']],
      2: [['Money', 'sec-have'], ['Property', 'sec-own'], ['Things', 'sec-things']],
      4: [['Boosts', 'sec-boost', null, OUT.bsOn], ['Growth', 'sec-grow', null, OUT.grOn], ['Property', 'sec-prop', 'prop']],
      5: [['Inheritance', 'sec-inh', 'inh'], ['Aged care', 'sec-care'], ['Funeral', 'sec-end'], ['Legacy', 'sec-leg'], ['Insurance', 'sec-ins'], ['Documents', 'sec-docs']],
      6: [['Costs', 'sec-costs'], ['Bills', 'sec-bills', 'bills'], ['Partners', 'sec-sbs', 'sbs'], ['Work', 'sec-work', 'work']],
      7: [['Sooner', 'sec-sooner'], ['Prices', 'sec-prices']],
      8: [['Crash', 'sec-crash'], ['Compare', 'sec-lab', 'lab']],
      10: [['PDF', 'sec-pack'], ['Questions', 'sec-pathask', null, OUT.pathAskOn], ['Flags', 'sec-asks', null, OUT.actAskOn], ['Parameters', 'sec-ledger', 'led']],
      11: [['Your path', 'sec-path', null, OUT.pathOn], ['Actions', 'sec-actions'], ['Tax ideas', 'sec-acct'], ['Property', 'sec-propcmp'], ['Ideas', 'sec-ideaslib']]
    };
    const TONE = ['#FFC83D', '#7ED9B5', '#FF9E8F', '#8FC8FF', '#FFB6D5', '#FFB45E', '#C9B6FF', '#9AD1F5', '#B8E986', '#E3DCC8', '#FFD27A'];
    const list = (L[step] || []).filter((x) => x.length < 4 || x[3]); this._navIds = list.map((x) => x[1]);
    const curId = s.navAct && this._navIds.indexOf(s.navAct) >= 0 ? s.navAct : (this._navIds[0] || ''), ci = this._navIds.indexOf(curId);
    const SUBIC = { 'sec-goal': 'person', 'sec-have': 'coins', 'sec-own': 'home', 'sec-things': 'box', 'sec-boost': 'bolt', 'sec-grow': 'chart', 'sec-prop': 'home', 'sec-inh': 'users', 'sec-care': 'cross', 'sec-end': 'star', 'sec-leg': 'scroll', 'sec-ins': 'shield', 'sec-docs': 'file', 'sec-costs': 'list', 'sec-bills': 'calendar', 'sec-sbs': 'venn', 'sec-work': 'trend', 'sec-sooner': 'bolt', 'sec-prices': 'tag', 'sec-crash': 'down', 'sec-lab': 'layers', 'sec-pack': 'file', 'sec-pathask': 'help', 'sec-asks': 'flag', 'sec-ledger': 'list', 'sec-path': 'podium', 'sec-actions': 'checks', 'sec-acct': 'bulb', 'sec-propcmp': 'columns', 'sec-ideaslib': 'bulb' };
    const items = list.map((x, k) => ({ ico: SUBIC[x[1]] || 'dot', i: String(k), anim: step % 2 ? 'sa' : 'sb', cls: k === ci ? 'cur' : (k < ci ? 'dn' : ''), lcls: k < ci ? 'dn' : (k === list.length - 1 ? 'lst' : ''), dot: k < ci ? '\u2713' : String(k + 1), cur: k === ci ? 'true' : 'false', label: x[0], onClick: () => { const so = s.secOpen || {}; this._navLock = true; clearTimeout(this._navLockT); this._navLockT = setTimeout(() => { this._navLock = false; }, 900); if (s.navAct !== x[1]) this.setState({ navAct: x[1] }); const go = () => { const el = document.getElementById(x[1]); if (el && el.scrollIntoView) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.remove('secflash'); void el.offsetWidth; el.classList.add('secflash'); setTimeout(() => el.classList.remove('secflash'), 1400); } }; if (x[2] && !so[x[2]]) this.setState({ secOpen: Object.assign({}, so, { [x[2]]: true }) }, () => setTimeout(go, 60)); else go(); } }));
    return { stepNav: items, stepNavOn: items.length > 1 && s.wiz !== false, stepTone: TONE[step - 1] || '#FFC83D' };
  }

  jump11(id, block) {
    this.goStep(11);
    setTimeout(() => { try { const e = document.getElementById(id); if (e && e.scrollIntoView) e.scrollIntoView({ behavior: 'smooth', block: block || 'start' }); } catch (x) {} }, 500);
  }

  goStep(n) {
    n = Math.max(1, Math.min(11, n));
    this.setState({ step: n, home: false, secOpen: this.stepOpens(n) }, () => {
      this.saveUi();
      try {
        const bar = document.getElementById('wizbar'), sb = document.querySelector('[aria-label="Scenario bar"]');
        if (bar) window.scrollTo({ top: Math.max(0, bar.getBoundingClientRect().top + (window.pageYOffset || 0) - (sb ? sb.offsetHeight : 0) - 10), behavior: 'smooth' });
      } catch (e) {}
    });
  }

  setWiz(v) {
    this.setState(v ? { wiz: true, secOpen: this.stepOpens(this.state.step || 1) } : { wiz: false }, () => this.saveUi());
  }

  // Delete buttons (trash can) ask once more: the first tap turns the button red and says Delete?, a second tap within a few seconds does it
  installDelConfirm() {
    if (this._delOn || typeof document === 'undefined') return; this._delOn = true;
    const dis = (b) => { if (!b || !b._armed) return; b._armed = false; clearTimeout(b._t); try { b.innerHTML = b._h0; b.setAttribute('style', b._s0); b.setAttribute('aria-label', b._a0); } catch (e) { /* ignore */ } };
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('[data-del]') : null;
      if (this._delB && this._delB !== b) dis(this._delB);
      if (!b) return;
      if (b._armed) { b._armed = false; clearTimeout(b._t); this._delB = null; return; }
      e.stopPropagation(); e.preventDefault();
      b._armed = true; b._h0 = b.innerHTML; b._s0 = b.getAttribute('style') || ''; b._a0 = b.getAttribute('aria-label') || 'Delete';
      b.innerHTML = '<span style="font-weight:800;font-size:13px;white-space:nowrap">Delete?</span>';
      b.setAttribute('style', b._s0 + ';background:#C23A26;color:#fff;border-color:#C23A26;padding:0 12px;min-width:44px;width:auto');
      b.setAttribute('aria-label', 'Tap again to delete');
      this._delB = b; b._t = setTimeout(() => dis(b), 3500);
    }, true);
  }
  installNavSpy() {
    let t = 0;
    const tick = () => { t = 0; try { const ids = this._navIds || []; if (ids.length < 2) return; let best = ids[0]; const tb = document.getElementById('topbar'), lim = (tb ? tb.offsetHeight : 150) + 40; ids.forEach((id) => { const el = document.getElementById(id); if (el && el.getClientRects().length && el.getBoundingClientRect().top <= lim) best = id; }); if (!this._navLock && best !== this.state.navAct) this.setState({ navAct: best }); } catch (e) { /* ignore */ } };
    window.addEventListener('scroll', () => { if (!t) t = requestAnimationFrame(tick); }, { passive: true });
    // keep the sticky bar height as a CSS variable, and draw the stem from the active step down to the sub row
    let last = '';
    const place = () => {
      try {
        const tb = document.getElementById('topbar'); if (!tb) return;
        document.documentElement.style.setProperty('--tbh', tb.offsetHeight + 'px');
        const nav = tb.querySelector('.subwrap'), cur = tb.querySelector('.wsteps button.wcur .wn') || tb.querySelector('.wsteps button.wcur'), fr = tb.querySelector('.wframe');
        if (!nav || !cur || !fr) return;
        const nr = nav.getBoundingClientRect(), cr = cur.getBoundingClientRect(), fb = fr.getBoundingClientRect();
        nav.style.setProperty('--stemx', Math.round(cr.left + cr.width / 2 - nr.left) + 'px');
        nav.style.setProperty('--stemh', Math.max(6, Math.round(nr.top - fb.bottom + 2)) + 'px');
        const key = String(this.state.step || '') + '|' + (nav.querySelectorAll('.sn-item').length);
        if (key !== last) { last = key; nav.classList.toggle('ka'); nav.classList.toggle('kb', !nav.classList.contains('ka')); }
      } catch (e) { /* ignore */ }
    };
    let pt = 0; const sched = () => { if (!pt) pt = requestAnimationFrame(() => { pt = 0; place(); }); };
    try { new MutationObserver(sched).observe(document.getElementById('topbar') || document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] }); } catch (e) { /* ignore */ }
    window.addEventListener('resize', sched); sched();
  }
  componentDidMount() {
    try { this.installNavSpy(); } catch (e) { /* ignore */ }
    try { setTimeout(() => { try { this.fxRefresh(null, true, false); } catch (e) { /* ignore */ } }, 1800); } catch (e) { /* ignore */ }
    this.installShort(); this.installKeys(); this.installHints(); this.loadUi(); this.installWizCenter(); this.installCHead(); this.installDelConfirm();
    const PM = readPlans(), KEY = planKeyOf(PM.active), ent = PM.list.find((x) => x.id === PM.active) || {};
    try {
      const raw = window.localStorage.getItem(KEY);
      const wasFresh = !raw && !!ent.fresh;
      if (wasFresh) { ent.fresh = false; writePlans(PM); this.setState({ setup: { open: true, page: 1 } }); }
      if (raw) {
        const p = JSON.parse(raw);
        if (p && p.sh && Array.isArray(p.scenarios) && p.scenarios.length) {
          const act = p.scenarios.some((x) => x.id === p.active) ? p.active : p.scenarios[0].id;
          const scn = this.normScen(p.scenarios), vw = this.viewOf(Object.assign({}, this.freshState().sh, p.sh), scn, act); this.setState({ sh: vw.sh, bsh: vw.bsh, scenarios: scn, active: act, nextId: p.nextId || 100, done: p.done || {}, packSel: this.viewPrefs(p).packSel, ovHide: this.viewPrefs(p).ovHide, hopt: this.viewPrefs(p).hopt, storage: 'ok', savedAt: 'earlier', msg: '' });
          return;
        }
      }
      if (!raw && !wasFresh && !window.localStorage.getItem('someday-setup-v1')) this.setState(window.localStorage.getItem('someday-welcome-v1') ? { setup: { open: true, page: 1 } } : { welcome: { open: true, page: 1 } });
      window.localStorage.setItem(KEY + '-test', '1'); window.localStorage.removeItem(KEY + '-test');
      this.setState({ storage: 'ok' });
    } catch (e) { this.setState({ storage: 'blocked' }); }
  }


  stmBlank() { return { txns: [], names: [], acct: 'all', catMap: {}, added: {} }; }
  stmSet(patch) { this.setState({ stm: Object.assign({}, this.state.stm || this.stmBlank(), patch) }); }
  stmIngest(text, name) {
    const r = STMT.parse(text);
    if (!r.txns.length) return new Promise((res) => this.setState({ stmBusy: false, stmMsg: 'I could not find any transactions in ' + (name || 'that') + '. For a PDF, open it, select all, copy and paste the text into the box. For a spreadsheet, save it as CSV first.' }, res));
    const cur = this.state.stm || this.stmBlank();
    { const lab = r.paypal ? 'PayPal' : STMT.acctLabel(text, name || 'pasted text'); r.txns.forEach((t) => { t.src = lab; }); }
    const merged = STMT.merge(cur.txns, r.txns), dd = STMT.ppDedupe(merged), txns = dd.txns;
    const added = merged.length - cur.txns.length, dup = r.txns.length - added;
    const msg = 'Read ' + (r.paypal ? 'PayPal activity' : (name || 'pasted text')) + ': ' + added + ' new ' + (r.paypal ? 'payment' : 'transaction') + (added === 1 ? '' : 's') + (dup > 0 ? ' (' + dup + ' already loaded from another statement)' : '') + (r.skipped ? ', ' + r.skipped + ' lines skipped' : '') + (dd.removed ? '. ' + dd.removed + ' vague PayPal line' + (dd.removed === 1 ? '' : 's') + ' from your bank now show the real merchant' : '') + '. Nothing was uploaded or saved.';
    const place = this.state.bankMode === 'place', wasOpen = !!this.state.bankOpen;
    return new Promise((res) => this.setState({ stm: Object.assign({}, cur, { txns, names: cur.names.concat([name || 'pasted text']), cards: (() => { const ci = STMT.cardInfo(text, r.txns); const old = (cur.cards || []).filter((c) => !(ci && c.acct === ci.acct && c.date === ci.date)); return ci ? old.concat([ci]) : old; })() }), stmBusy: false, stmMsg: msg, bankOpen: place ? wasOpen : true, bkSkip: [], toast: place && !wasOpen ? { title: 'Statement read', text: 'What we found is flagged on your cost groups. Look for the pink and yellow notes.', acts: [] } : this.state.toast }, () => { if (place && !wasOpen) this.goStep(6); res(); }));
  }
  // Credit cards found in the statements: the newest statement per card, with fees averaged over all of them
  stmCards() {
    const all = (this.state.stm && this.state.stm.cards) || [], by = {};
    all.forEach((c) => { (by[c.acct || c.lender || 'card'] = by[c.acct || c.lender || 'card'] || []).push(c); });
    return Object.keys(by).map((k) => {
      const g = by[k].slice().sort((a, b) => (a.date < b.date ? 1 : -1)), c = g[0], n = g.length, avg = (f) => Math.round(g.reduce((x, y) => x + (y[f] || 0), 0) / n * 100) / 100;
      return { ...c, n, feeCardAvg: avg('feeCard'), feePayAvg: avg('feePay'), paidAvg: avg('paid') };
    });
  }
  useCard(c) {
    const sh = this.state.sh, ds = (sh.debts || []).slice();
    let i = ds.findIndex((d) => c.acct && d.cardAcct === c.acct);
    if (i < 0 && c.lender) i = ds.findIndex((d) => new RegExp('\\b' + c.lender + '\\b', 'i').test(d.name || ''));
    const plans = (c.plans || []).map((x) => ({ n: x.n, bal: x.bal, exp: x.exp, inst: x.inst }));
    const patch = { type: 'card', bal: c.bal, rateStd: c.rate, rateExp: c.rateExp != null ? c.rateExp : c.rate, plans, promoBal: undefined, promoMonths: undefined, feeMo: c.feeCardAvg || 0, feePay: c.feePayAvg || 0, cardAcct: c.acct || undefined, pay: c.paidAvg > 0 ? Math.round(c.paidAvg) : (i >= 0 ? ds[i].pay : Math.round(c.minPay || 0)) };
    const m = Object.assign(i >= 0 ? {} : { id: 'n' + Date.now(), name: (c.lender ? c.lender + ' card' : 'Credit card') }, i >= 0 ? ds[i] : {}, patch);
    m.rate = cardEq(m);
    if (i >= 0) ds[i] = m; else ds.push(m);
    this.updSh({ debts: ds });
    this.setState({ toast: { title: i >= 0 ? 'Card updated' : 'Card added', text: (m.name || 'Your card') + ' now matches the statement: ' + '$' + fmtN(c.bal) + ' owing' + (plans.length ? ', ' + plans.length + ' interest-free plan' + (plans.length === 1 ? '' : 's') : '') + '.' } });
  }
  async stmFiles(files) { for (const f of files) { await this.stmFile(f); } }
  stmFile(file) {
    if (!file) return Promise.resolve();
    if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return this.stmPdf(file);
    return new Promise((res) => {
      const rd = new FileReader();
      rd.onload = () => { Promise.resolve(this.stmIngest(String(rd.result || ''), file.name)).then(res, res); };
      rd.onerror = () => this.setState({ stmMsg: 'I could not open ' + file.name + '.' }, res);
      rd.readAsText(file);
    });
  }
  async stmPdf(file) {
    this.setState({ stmBusy: true, stmMsg: 'Reading the PDF in your browser...' });
    try {
      const base = (typeof document !== 'undefined' && document.baseURI) || window.location.href;
      const mod = await import(new URL('vendor/pdf.min.mjs', base).href);
      mod.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', base).href;
      const buf = await file.arrayBuffer();
      const doc = await mod.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      const pages = [];
      for (let n = 1; n <= doc.numPages; n++) {
        const tc = await (await doc.getPage(n)).getTextContent();
        pages.push(tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })));
      }
      const lines = [STMT.pdfLines(pages)];
      await this.stmIngest(lines.join('\n'), file.name);
    } catch (e) {
      const pw = e && e.name === 'PasswordException';
      this.setState({ stmBusy: false, stmMsg: pw ? 'That PDF is password protected. Open it, copy the text and paste it into the box instead.' : 'I could not read that PDF here. Open it, select all, copy and paste the text into the box instead.' });
    }
  }

  catsOf(sh) {
    const std = [{ id: 'home', name: 'Home' }, { id: 'loans', name: 'Loans and repayments' }, { id: 'kids', name: 'Kids' }, { id: 'cars', name: 'Cars' }, { id: 'ess', name: 'Everyday essentials' }, { id: 'indiv', name: 'Fun and personal' }, { id: 'subs', name: 'Subscriptions' }];
    if (!(sh && Array.isArray(sh.cats) && sh.cats.length)) return std;
    // Loans and Cars always keep a home: rename them if you like, but their lines never vanish
    const used = {}; (sh.costs || []).forEach((c) => { if (c && c.cat) used[c.cat] = 1; });
    if ((sh.debts || []).some((d) => Number(d.pay) > 0)) used.loans = 1;
    const add = std.filter((g) => used[g.id] && !sh.cats.some((c) => c.id === g.id) && (g.id === 'loans' || g.id === 'cars'));
    return add.length ? sh.cats.concat(add) : sh.cats;
  }

  bankDecorate(OUT, s) {
    const news = OUT.bkRawNew || [], lows = OUT.bkRawLow || [];
    if (!OUT.stmHas) return;
    const place = s.bankMode === 'place';
    OUT.placeBarOn = place; OUT.placeBarTxt = (news.length ? news.length + ' charge' + (news.length === 1 ? '' : 's') + ' not in your plan' : 'Nothing missing from your plan') + (lows.length ? ' and ' + lows.length + ' cost' + (lows.length === 1 ? '' : 's') + ' set too low' : '') + ', flagged on the groups below.';
    OUT.onPlaceAdd = () => { const el = document.getElementById('stm-file'); if (el) el.click(); };
    OUT.onPlaceReport = () => this.setState({ bankOpen: true });
    (OUT.costGroups || []).forEach((g) => {
      const STM_CATS = this.catsOf(s.sh).map((c) => c.id);
      const nw = news.filter((r) => (STM_CATS.indexOf(r.cat) >= 0 ? r.cat : (STM_CATS.indexOf('subs') >= 0 ? 'subs' : STM_CATS[0])) === g.catId);
      let nLow = 0;
      (g.rows || []).forEach((row) => {
        const lw = lows.find((l) => String(l.cid) === String(row.cid));
        if (lw) { nLow++; row.hasBank = place; row.bankTxt = 'Bank shows ' + lw.bankS + ' a month, plan says ' + lw.planS; row.bankFixTxt = 'Set to ' + lw.bankS; row.onBankFix = lw.onFix; }
      });
      g.found = nw.map((r) => ({ name: r.name, perMonthS: r.perMonthS, hasImp: !!r.hasImp, impTxt: r.hasImp ? 'Not in your plan: ' + r.impTxt : '', sugTxt: r.sugTxt || '', hasSug: !!r.sugTxt, sugBg: r.sugBg || '#FFE9A8', tx: (r.tx || []).slice().reverse().slice(0, 14), txN: (r.tx || []).length, txTxt: 'See the ' + (r.tx || []).length + (((r.tx || []).length === 1) ? ' payment' : ' payments') + ' and match it to a cost', lnkOpts: r.lnkOpts, lnkCur: r.lnkCur, lnkAria: r.lnkAria, onLnk: r.onLnk, onAdd: r.onAdd, onIgn: r.onIgn }));
      g.hasFound = place && nw.length > 0; g.foundTxt = nw.length + ' found in your bank statements, not in your plan';
      const bits = [nw.length ? nw.length + ' not in your plan' : '', nLow ? nLow + ' too low' : ''].filter(Boolean);
      g.flagTxt = bits.join(', '); g.showFlag = place && bits.length > 0 && !g.isOpen;
    });
  }

  acctVals(s) {
    const sh = s.sh, couple = sh.who === 'couple', done = sh.ideasDone || {};
    const money = (n) => '$' + fmtN(n);
    // 2026-27 settings as published at time of writing. Always check ato.gov.au for the current year.
    const K = { concCap: 32500, sg: 0.12, maxBase: 270830, div293: 250000, mlsSingle: [105000, 123000, 164000], mlsFamily: [210000, 246000, 328000] };
    const marg = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + 0.02;
    const nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse';
    const holds = sh.holdings || [];
    const supOf = (own) => holds.length ? holds.filter((h) => h.kind === 'super' && h.owner === own).reduce((t, h) => t + (Number(h.bal) || 0), 0) : (own === 'a' ? (Number(sh.sup) || 0) - (couple ? (Number(sh.supB) || 0) : 0) : (Number(sh.supB) || 0));
    const ppl = [{ n: nameA, sal: Number(sh.salary) || 0, sup: supOf('a'), age: Number(sh.age) || 0 }].concat(couple ? [{ n: nameB, sal: Number(sh.salary2) || 0, sup: supOf('b'), age: Number(sh.age2) || 0 }] : []);
    const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    const costs = sh.costs || [], debts = sh.debts || [];
    const annual = (re) => costs.filter((c) => re.test(c.name || '')).reduce((t, c) => t + (Number(c.now) || 0) * 12, 0);
    const I = []; const add = (o) => I.push(o);
    // ---- super
    const rr = ppl.map((p) => { const sg = Math.min(p.sal, K.maxBase) * K.sg; const room = Math.max(0, K.concCap - sg); const d = p.sal + sg + room > K.div293; return { p, sg, room, d, save: room * Math.max(0, marg(p.sal) - 0.15 - (d ? 0.15 : 0)) }; });
    const roomRows = rr.filter((r) => r.room >= 1000);
    if (roomRows.length) add({ id: 'sup-room', tag: 'Super', title: 'Use your concessional super room', why: roomRows.map((r) => r.p.n + ': employer super is about ' + money(r.sg) + ' of the ' + money(K.concCap) + ' cap, so about ' + money(r.room) + ' of room' + (r.save > 0 ? ', worth about ' + money(r.save) + ' a year in tax' : '')).join('. ') + '. Extra contributions are taxed at 15% inside super (30% if Division 293 applies) instead of your pay rate.', size: 'Up to about ' + money(roomRows.reduce((t, r) => t + r.save, 0)) + ' a year', ask: 'Should we salary sacrifice or make personal deductible contributions, and how much room do we each have this year?' });
    const d293 = rr.filter((r) => r.p.sal + r.sg > K.div293);
    if (d293.length) add({ id: 'div293', tag: 'Tax', title: 'Division 293: extra tax on super for high incomes', why: list(d293.map((r) => r.p.n)) + (d293.length > 1 ? ' each have' : ' has') + ' income plus super contributions over ' + money(K.div293) + ', so contributions are taxed at 30% instead of 15%. Super is usually still cheaper than a 47% pay rate, but the gap is smaller.', size: 'About ' + money(d293.reduce((t, r) => t + Math.min(r.sg, r.p.sal + r.sg - K.div293) * 0.15, 0)) + ' a year of extra tax on employer contributions', ask: 'Does Division 293 apply to us, and does it change how much extra we should put into super?' });
    const cf = ppl.filter((p) => p.sup > 0 && p.sup < 500000 && p.age < 75);
    if (cf.length) add({ id: 'sup-cf', tag: 'Super', title: 'Catch up on unused super cap (carry-forward)', why: list(cf.map((p) => p.n + ' (super about ' + money(p.sup) + ')')) + ' may be able to use unused concessional cap from the last five years, because the balance is under $500,000. That allows a much bigger deductible contribution in one year.', size: 'Could be a large one-off tax deduction', ask: 'How much unused concessional cap do we each have from the past five years (it shows in the ATO section of myGov)?' });
    if (couple && ppl[0].sup > 0 && ppl[1].sup > 0) add({ id: 'split', tag: 'Super', title: 'Contribution splitting between you', why: 'Up to 85% of last year\'s concessional contributions can be moved to your partner\'s super. Today ' + nameA + ' has ' + money(ppl[0].sup) + ' and ' + nameB + ' has ' + money(ppl[1].sup) + '. Balancing helps both stay under the tax-free pension cap (about $2 million each, check the year) and can matter for the Age Pension later.', size: '', ask: 'Would splitting contributions help us, and which way?' });
    const retireAge = (() => { const sc = s.scenarios.find((x) => x.id === s.active) || s.scenarios[0] || {}; return sh.mode === 'retired' ? (Number(sh.age) || 60) : (Number(sc.retire) || 65); })();
    if (retireAge <= 67) add({ id: 'pension', tag: 'Retire', title: 'Plan the move to pension phase', why: 'Once you are 60 and retired, super earnings in pension phase are tax-free, up to a cap per person (about $2 million, check the year). Your plan has you retiring at ' + retireAge + '. Extra money outside super is taxed at your pay rate, so the order you draw from each matters.', size: '', ask: 'When we retire, should we start account-based pensions, and how should we draw from super versus shares and savings?' });
    if (sh.home) { const yrs = ppl.map((p) => p.n + (p.age >= 55 ? ' now' : ' in ' + (55 - p.age) + ' years')); add({ id: 'downsizer', tag: 'Super', title: 'Downsizer super contribution', why: 'From age 55 you can each put up to $300,000 of home sale proceeds into super, outside the normal caps, if you have owned the home for 10 years or more. You reach 55: ' + yrs.join(', ') + '. It matters most if you pick the sell-and-downsize what-if.', size: 'Up to $300,000 each', ask: 'If we sell our home, how much could each of us put into super as a downsizer contribution?' }); }
    // ---- tax
    const shares = holds.length ? holds.filter((h) => h.kind === 'shares').reduce((t, h) => t + (Number(h.bal) || 0), 0) : (Number(sh.shares) || 0);
    if (shares >= 20000) { const top = Math.max.apply(null, ppl.map((p) => marg(p.sal))); add({ id: 'cgt', tag: 'Tax', title: 'Share gains: timing and whose name', why: 'You hold about ' + money(shares) + ' of shares and investments. Shares held over 12 months get a 50% capital gains discount. On a $50,000 gain that discount alone cuts the taxable amount by $25,000, worth about ' + money(25000 * top) + ' at your top rate. Holding in the lower-income partner\'s name, or selling in a year with less income (such as the years between work and 60), can cut tax further.', size: '', ask: 'Which shares should we hold, sell or move to the lower earner, and when should gains be realised?' }); }
    const inc = ppl.reduce((t, p) => t + p.sal, 0), th = couple ? K.mlsFamily : K.mlsSingle;
    if (inc > th[0]) { const rate = inc > th[2] ? 0.015 : inc > th[1] ? 0.0125 : 0.01; const hp = costs.find((c) => /health/i.test(c.name || '') && /insur/i.test(c.name || '')); add({ id: 'mls', tag: 'Tax', title: 'Medicare levy surcharge: keep hospital cover', why: 'Your income is about ' + money(inc) + ', over the ' + money(th[0]) + ' ' + (couple ? 'family' : 'single') + ' line. Without hospital cover the surcharge is up to ' + (rate * 100) + '% of income, about ' + money(inc * rate) + ' a year. ' + (hp && Number(hp.now) === 0 ? 'Your cover looks to be paid by an employer today, so check what happens if that stops.' : 'Check your cover meets the rules.'), size: 'About ' + money(inc * rate) + ' a year if uncovered', ask: 'Is our hospital cover enough to avoid the Medicare levy surcharge, and is it good value?' }); }
    const workLines = costs.filter((c) => /\(work\)|\bwork\b|business|office/i.test(c.name || ''));
    add({ id: 'deduct', tag: 'Tax', title: 'Deductions people forget', why: (workLines.length ? 'Your costs already list ' + list(workLines.slice(0, 3).map((c) => c.name)) + ', which may be deductible if used for work. ' : '') + 'Common ones: working from home (ATO fixed rate per hour, keep a log), tools and software used for work, income protection premiums outside super, donations to registered charities, and tax agent fees. A standard work-expense deduction of up to $1,000 has been announced from 2026-27, so check how it works for you.', size: '', ask: 'Which of our costs are deductible, and what records should we keep?' });
    const nProps = (Array.isArray(sh.props) ? sh.props.length : (sh.hasProp ? 1 : 0)), nDeals = (sh.deals || []).length;
    if (nProps || nDeals) add({ id: 'prop', tag: 'Property', title: 'Investment property: what is deductible', why: (nProps ? 'You own ' + nProps + ' investment propert' + (nProps > 1 ? 'ies' : 'y') + '. ' : 'You have ' + nDeals + ' purchase idea' + (nDeals > 1 ? 's' : '') + '. ') + 'Interest, rates, insurance, agent fees and repairs are generally deductible against rent. Depreciation on the building and, for new items, fittings can add more, and a depreciation schedule from a quantity surveyor is itself deductible. Losses reduce your other taxable income (negative gearing).', size: '', ask: 'What can we claim, do we need a depreciation schedule, and how should the loan and ownership be set up?' });
    // ---- bills and debt
    const hIds = this.homeLoanIds ? this.homeLoanIds(sh) : [];
    const homeD = debts.filter((d) => hIds.indexOf(d.id) >= 0 && Number(d.bal) > 0);
    const hBal = homeD.reduce((t, d) => t + (Number(d.bal) || 0), 0);
    const hRate = hBal > 0 ? homeD.reduce((t, d) => t + (Number(d.bal) || 0) * (Number(d.rate) || 0), 0) / hBal : 0;
    const hiLoans = debts.filter((d) => Number(d.rate) >= 5 && Number(d.bal) >= 50000);
    if (hiLoans.length) { const bal = hiLoans.reduce((t, d) => t + Number(d.bal), 0); add({ id: 'rate', tag: 'Bills', title: 'Ask for a better loan rate', why: 'You owe about ' + money(bal) + ' at 5% or more (' + list(hiLoans.map((d) => (d.name || 'Loan') + ' ' + d.rate + '%')) + '). Lenders often give existing customers a lower rate if you ask, or you can compare and refinance. Check break costs first.', size: 'Each 0.5% off saves about ' + money(bal * 0.005) + ' a year', ask: '', goN: 3, goLabel: 'Open What do you owe' }); }
    const cash = Number(sh.cash) || 0, bank = Number(sh.bank) || 0;
    if (hBal > 0 && hRate >= 4 && cash >= 10000) { const m = Math.max.apply(null, ppl.map((p) => marg(p.sal))); const sav = Math.min(cash, hBal) * Math.max(0, hRate / 100 - (bank / 100) * (1 - m)); add({ id: 'offset', tag: 'Bills', title: 'Keep savings in an offset account', why: 'Interest on savings is taxed at your pay rate. Cash sitting in an offset account against your ' + hRate.toFixed(2) + '% home loan saves loan interest instead, and that saving is not taxed.', size: 'About ' + money(sav) + ' a year on ' + money(Math.min(cash, hBal)), ask: '' }); }
    const power = annual(/electric|power|energy|\bgas\b/i);
    add({ id: 'power', tag: 'Bills', title: 'Cut the power bill', why: (power > 0 ? 'You budget about ' + money(power) + ' a year on power and gas. ' : '') + 'Compare plans on the government comparison site (Energy Made Easy, or Victorian Energy Compare) and ask your retailer for its best rate. Big savers: pool pump timer or variable speed pump, heat-pump hot water, solar and a home battery (there has been a federal battery rebate, so check current terms).', size: power > 0 ? '10% off is about ' + money(power * 0.1) + ' a year' : '', ask: '' });
    const cover = annual(/insur|phone|mobile|internet|nbn/i);
    if (cover > 0) add({ id: 'cover', tag: 'Bills', title: 'Re-shop insurance, phone and internet', why: 'Insurance, phone and internet cost you about ' + money(cover) + ' a year. Prices creep up for loyal customers, so quote again every year and ask for a better price before you switch.', size: '10% off is about ' + money(cover * 0.1) + ' a year', ask: '' });
    const subsYr = costs.filter((c) => c.cat === 'subs').reduce((t, c) => t + (Number(c.now) || 0) * 12, 0);
    add({ id: 'subs', tag: 'Bills', title: 'Find forgotten subscriptions', why: (subsYr > 0 ? 'You list about ' + money(subsYr) + ' a year of subscriptions. ' : '') + 'Your bank statements show what really repeats. The statement check on the Costs step finds repeat charges you may have forgotten and any fees.', size: '', ask: '', goN: 6, goLabel: 'Open the statement check' });
    // ---- ideas that can become a what-if (only where the model really supports it)
    const YR0 = new Date().getFullYear(), qid = (k) => 'm' + Date.now() + k;
    const lineMods = (re, pct, only) => costs.filter((c) => re.test(c.name || '') && (!only || c.cat === only) && ((Number(c.now) || 0) > 0 || (Number(c.ret) || 0) > 0)).map((c, n) => ({ id: qid('c' + n), type: 'cost', on: true, cat: c.cat, line: c.id, pct, from: YR0 }));
    const SCN = {};
    const pm = lineMods(/electric|power|energy|\bgas\b/i, 10); if (pm.length) SCN.power = { name: 'Cut the power bill 10%', mods: pm };
    const cm = lineMods(/insur|phone|mobile|internet|nbn/i, 10); if (cm.length) SCN['cover'] = { name: 'Re-shop insurance, phone and internet 10%', mods: cm };
    const bm = lineMods(/./, 20, 'subs'); if (bm.length) SCN.subs = { name: 'Trim subscriptions 20%', mods: bm };
    const rateLoans = debts.filter((d) => Number(d.rate) >= 5 && Number(d.bal) >= 50000);
    if (rateLoans.length) SCN.rate = { name: 'Loan rates 0.5% lower', mods: rateLoans.map((d, n) => ({ id: qid('r' + n), type: 'rate', on: true, loan: d.id, drop: 0.5 })) };
    if (roomRows.length) SCN['sup-room'] = { name: 'Extra super up to the cap', mods: roomRows.map((r, n) => ({ id: qid('u' + n), type: 'super', on: true, amt: Math.round(r.room / 100) * 100, payTax: Math.round(marg(r.p.sal) * 100), conTax: r.d ? 30 : 15 })) };
    if ((sh.deals || []).length) { const dd = sh.deals[0]; SCN.prop = { name: 'Buy ' + dd.name, mods: [{ id: qid('b'), type: 'deal', on: true, dealId: dd.id, deal: Object.assign({}, dd) }] }; }
    const trySc = (id) => {
      const o = SCN[id]; if (!o) return;
      this.askScen(o.name, o.mods);
    };
    // ---- shape for the page
    const tagBg = { Super: '#D8E1FF', Tax: '#FFE9A8', Bills: '#CFF5E3', Property: '#FFD2C7', Retire: '#E7DBFF' };
    const tags = ['all'].concat(Object.keys(tagBg).filter((t) => I.some((x) => x.tag === t)));
    const cur = s.acctTag && tags.indexOf(s.acctTag) >= 0 ? s.acctTag : 'all';
    const shown = I.filter((x) => cur === 'all' || x.tag === cur).sort((a, b) => (done[a.id] ? 1 : 0) - (done[b.id] ? 1 : 0));
    const askText = () => 'Questions for my tax agent\n\n' + I.filter((x) => x.ask || (sh.ideaNotes || {})[x.id]).map((x, i) => (i + 1) + '. ' + x.title + (x.ask ? '\n   ' + x.ask : '') + ((sh.ideaNotes || {})[x.id] ? '\n   My note: ' + (sh.ideaNotes || {})[x.id] : '')).join('\n\n') + '\n\nGeneral information only. Figures are for 2026-27 and should be checked on ato.gov.au.';
    return {
      acctCount: I.length, acctMsg: s.acctMsg || '', acctMsgOn: !!s.acctMsg,
      acctTags: tags.map((t) => ({ label: (t === 'all' ? 'All' : t) + ' ' + (t === 'all' ? I.length : I.filter((x) => x.tag === t).length), pressed: cur === t, onClick: () => this.setState({ acctTag: t }) })),
      acctTotal: shown.length, acctMore: shown.length > 5, acctMoreLabel: s.acctAll ? 'Show fewer' : 'Show all ' + shown.length + ' ideas', onAcctMore: () => this.setState({ acctAll: !s.acctAll }),
      acctIdeas: (s.acctAll ? shown : shown.slice(0, 5)).map((x) => ({ title: x.title, tag: x.tag, tagBg: tagBg[x.tag] || '#EEE', why: x.why, size: x.size, hasSize: !!x.size, ask: x.ask, hasAsk: !!x.ask, hasGo: !!x.goN, goLabel: x.goLabel || '', onGo: () => this.goStep(x.goN), hasSc: !!SCN[x.id], scTip: SCN[x.id] ? 'Add to a what-if: ' + SCN[x.id].name : '', onSc: () => trySc(x.id),
        noteV: (sh.ideaNotes || {})[x.id] || '', noteShow: !!(sh.ideaNotes || {})[x.id] || s.noteOpen === 'a-' + x.id, noteBtn: (sh.ideaNotes || {})[x.id] ? 'Edit note' : 'Add note', onNote: (e) => this.updSh({ ideaNotes: Object.assign({}, sh.ideaNotes || {}, { [x.id]: String(e.target.value).slice(0, 600) }) }), onNoteOpen: () => this.setState({ noteOpen: s.noteOpen === 'a-' + x.id ? '' : 'a-' + x.id }),
        isDone: !!done[x.id], doneTxt: done[x.id] ? 'Checked ✓' : 'Mark as checked', cardBg: done[x.id] ? '#F3F0E6' : '#fff', cardOp: done[x.id] ? '0.7' : '1',
        onDone: () => this.updSh({ ideasDone: Object.assign({}, sh.ideasDone || {}, { [x.id]: !done[x.id] }) }) })),
      onAcctCopy: () => { const t = askText(); const ok = () => this.setState({ acctMsg: 'Copied. Paste it into an email or note for your tax agent.' }); const bad = () => this.setState({ acctMsg: 'Could not copy here. Select and copy the questions yourself.' }); try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(t).then(ok, bad); } else bad(); } catch (e) { bad(); } }
    };
  }
  // Ideas playbook: researched Australian tax, super, property, pension and estate ideas, plus the property showdown
  playVals(s) {
    const sh = s.sh, couple = sh.who === 'couple', done = sh.ideasDone || {};
    const money = (n) => '$' + fmtN(n);
    const sf = (n) => { n = Math.round(n); const a = Math.abs(n); return (n < 0 ? '-' : '') + '$' + (a >= 1e6 ? (a / 1e6).toFixed(2).replace(/0$/, '') + 'm' : a >= 1e4 ? Math.round(a / 1e3) + 'k' : a >= 1e3 ? (a / 1e3).toFixed(1).replace(/\.0$/, '') + 'k' : a); };
    const marg = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + 0.02;
    const nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse';
    const holds = sh.holdings || [];
    const supOf = (own) => holds.length ? holds.filter((h) => h.kind === 'super' && h.owner === own).reduce((t, h) => t + (Number(h.bal) || 0), 0) : (own === 'a' ? (Number(sh.sup) || 0) - (couple ? (Number(sh.supB) || 0) : 0) : (Number(sh.supB) || 0));
    const ppl = [{ n: nameA, sal: Number(sh.salary) || 0, sup: supOf('a'), age: Number(sh.age) || 0 }].concat(couple ? [{ n: nameB, sal: Number(sh.salary2) || 0, sup: supOf('b'), age: Number(sh.age2) || 0 }] : []);
    const list = (a) => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
    const costs = sh.costs || [], debts = sh.debts || [];
    const annual = (re) => costs.filter((c) => re.test(c.name || '')).reduce((t, c) => t + (Number(c.now) || 0) * 12, 0);
    const hIds = this.homeLoanIds ? this.homeLoanIds(sh) : [];
    const homeD = debts.filter((d) => hIds.indexOf(d.id) >= 0 && Number(d.bal) > 0);
    const hBal = homeD.reduce((t, d) => t + (Number(d.bal) || 0), 0);
    const hRate = hBal > 0 ? homeD.reduce((t, d) => t + (Number(d.bal) || 0) * (Number(d.rate) || 0), 0) / hBal : 0;
    const homeV = Number((sh.legacy || {}).homeV) || 0;
    const usable = Math.max(0, homeV * 0.8 - hBal);
    const mTop = Math.max.apply(null, ppl.map((p) => marg(p.sal)));
    const inc = ppl.reduce((t, p) => t + p.sal, 0), supTot = ppl.reduce((t, p) => t + p.sup, 0);
    const outside = holds.length ? holds.filter((h) => h.kind !== 'super').reduce((t, h) => t + (Number(h.bal) || 0), 0) : (Number(sh.cash) || 0) + (Number(sh.shares) || 0);
    const cash = Number(sh.cash) || 0, bank = Number(sh.bank) || 0;
    const retireAge = (() => { const sc = s.scenarios.find((x) => x.id === s.active) || s.scenarios[0] || {}; return sh.mode === 'retired' ? (Number(sh.age) || 60) : (Number(sc.retire) || 65); })();
    const yrsTo = (p, a) => Math.max(0, a - p.age);
    const rr = ppl.map((p) => { const sg = Math.min(p.sal, 270830) * 0.12; const room = Math.max(0, 32500 - sg); return { p, sg, room, save: room * Math.max(0, marg(p.sal) - 0.15 - (p.sal + sg + room > 250000 ? 0.15 : 0)) }; });
    const th = couple ? [210000, 246000, 328000] : [105000, 123000, 164000];
    const P = []; const add = (o) => P.push(o);
    // ---------------- SUPER
    add({ id: 'fill', tag: 'Super', lvl: 'Easy win', title: 'Fill the bucket', hook: 'Your employer only fills part of the before-tax cap. Top it up and super taxes it at 15%, not 47%.',
      how: ['The before-tax (concessional) cap is $32,500 a year in 2026-27 and employer super counts towards it.', 'Extra goes in by salary sacrifice, or as a personal contribution you claim as a deduction (tell your fund with a notice of intent first).', 'Payday Super started on 1 July 2026, so employer super now lands each payday, not each quarter.'],
      watch: ['Income plus super contributions over $250,000 triggers Division 293: 30% instead of 15%.', 'Money is locked until you can retire (preservation age).'],
      ask: 'Is salary sacrifice or a personal deduction better for me, and how much cap room do I really have this year?',
      links: [['ATO: contributions caps', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/contributions-caps'], ['ATO: how Payday Super works', 'https://www.ato.gov.au/businesses-and-organisations/super-for-employers/payday-super/about-payday-super']],
      fact: () => { const r = rr.filter((x) => x.room >= 1000); return r.length ? r.map((x) => x.p.n + ': employer super is about ' + money(x.sg) + ', so about ' + money(x.room) + ' of room' + (x.save > 0 ? ' (about ' + money(x.save) + ' a year of tax saved)' : '')).join('. ') + '.' : 'Employer super already fills the cap for ' + list(ppl.map((p) => p.n)) + '. Nothing to add here.'; }, go: { n: 2, label: 'See your super' } });
    add({ id: 'rewind', tag: 'Super', lvl: 'Big move', title: 'Rewind five years', hook: 'Unused before-tax cap from the last five years can be used in one go, if your balance is under $500,000.',
      how: ['Check your total super balance at the previous 30 June. Under $500,000 means carry-forward is open.', 'A big deductible contribution in a high-income year can cut a lot of tax, for example the year you sell shares or get a bonus.', 'Amounts expire after five years, so use the oldest first.'],
      watch: ['The $500,000 line is not indexed, so it can close on you as the balance grows.', 'You need the unused amounts from myGov (ATO online) before you contribute.'],
      ask: 'What are my unused cap amounts by year, and is this the year to use them?',
      links: [['ATO: contributions caps', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/contributions-caps']],
      fact: () => { const c = ppl.filter((p) => p.sup > 0 && p.sup < 500000); return c.length ? list(c.map((p) => p.n + ' (super about ' + money(p.sup) + ')')) + ' look' + (c.length > 1 ? '' : 's') + ' eligible on balance alone.' : ''; } });
    add({ id: 'bring', tag: 'Super', lvl: 'Big move', title: 'The after-tax bonus round', hook: 'Up to $130,000 a year, or $390,000 in one go, of after-tax money can go into super where earnings are taxed lightly or not at all.',
      how: ['The after-tax (non-concessional) cap is $130,000 a year in 2026-27. The bring-forward lets you use three years at once, up to $390,000.', 'Earnings inside super are taxed at up to 15%, and nothing once you are in pension phase.', 'It suits money you will not touch for years: a windfall, an inheritance, a property sale.'],
      watch: ['There is no tax deduction going in.', 'The full bring-forward is only open if your total super balance is under about $1.84 million.', 'Contributions count towards your pension-phase limit of $2.1 million.'],
      ask: 'Would money outside super be better kept for flexibility, and what is my total super balance for the bring-forward test?',
      links: [['ATO: contributions caps', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/contributions-caps']],
      fact: () => outside >= 20000 ? 'You have about ' + money(outside) + ' in savings and shares outside super.' : '' });
    add({ id: 'spoffset', tag: 'Super', lvl: 'Easy win', title: '$540 for helping your partner', hook: 'Put $3,000 into a low-income partner\'s super and the tax office hands back up to $540.', only: couple,
      how: ['The offset is 18% of up to $3,000 of after-tax contributions you make to your spouse\'s super.', 'Their income must be under $40,000 (the offset shrinks from $37,000).', 'Great during parental leave, part-time years or early retirement.'],
      watch: ['Moving money between your own accounts or splitting super does not count.', 'Their super balance must be under the pension-phase limit.'],
      ask: 'Is my partner under the income limit this year, and should I contribute before 30 June?',
      links: [['ATO: super related tax offsets', 'https://www.ato.gov.au/individuals-and-families/income-deductions-offsets-and-records/tax-offsets/superannuation-related-tax-offsets']],
      fact: () => { const low = ppl.filter((p) => p.sal < 40000); return low.length ? low.map((p) => p.n).join(' and ') + ' earn' + (low.length > 1 ? '' : 's') + ' under $40,000, so a $3,000 top-up could earn a $540 offset.' : 'Neither of you is under $40,000 today, so no offset yet. Keep it in mind for career breaks.'; } });
    add({ id: 'split', tag: 'Super', lvl: 'Easy win', title: 'Even-Steven super', hook: 'Move part of last year\'s before-tax contributions into your partner\'s account to balance the pair.', only: couple && ppl.length > 1,
      how: ['Up to 85% of last year\'s before-tax contributions can be split to your spouse.', 'Balanced accounts keep both people further from the big-balance tax lines, and let the partner who retires first use their super sooner.', 'Ask your fund for the form after the year ends.'],
      watch: ['Your spouse must be under 65 and not yet retired (once past preservation age).', 'Some funds charge a fee and splitting moves money out of the higher earner\'s account for good.'],
      ask: 'Which of us should hold more super, given our ages and when we each want to stop?',
      links: [['ATO: contributions caps', 'https://www.ato.gov.au/tax-rates-and-codes/key-superannuation-rates-and-thresholds/contributions-caps']],
      fact: () => ppl.length > 1 ? ppl[0].n + ' has about ' + money(ppl[0].sup) + ' and ' + ppl[1].n + ' about ' + money(ppl[1].sup) + ' in super today.' : '' });
    add({ id: 'downsizer', tag: 'Super', lvl: 'Big move', title: 'The downsizer jackpot', hook: 'Sell your home at 55 or older and each of you can add up to $300,000 to super, outside every normal cap.', only: !!sh.home,
      how: ['Each eligible person can contribute up to $300,000 from the sale, so a couple can add up to $600,000, but never more than the sale price.', 'It does not count towards your before-tax or after-tax caps, and there is no upper age limit.', 'The house usually needs to have been owned for 10 years or more. Send your fund the downsizer form before or when you contribute.'],
      watch: ['It still counts towards your pension-phase limit of $2.1 million.', 'Adding money to super can reduce Age Pension.', 'Sources for 2026 mention Budget changes to super, so check the ATO page before relying on it.'],
      ask: 'If we sold in the next ten years, how would a downsizer contribution fit with our other super plans?',
      links: [['ATO: downsizer super contributions', 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/growing-and-keeping-track-of-your-super/how-to-save-more-in-your-super/downsizer-super-contributions']],
      fact: () => ppl.map((p) => p.n + (p.age >= 55 ? ' can use it now' : ' from 55 (in ' + (55 - p.age) + ' years)')).join(', ') + (homeV > 0 ? '. On a home worth ' + sf(homeV) + ' that could move up to ' + sf(Math.min(homeV, 300000 * ppl.length)) + ' into super.' : '.'), go: { n: 5, label: 'See the home in Legacy' } });
    add({ id: 'pension', tag: 'Super', lvl: 'Good to know', title: 'Flip the switch at 60', hook: 'Once you are 60 and retired, super withdrawals are tax-free and the fund pays no tax on earnings in pension phase.',
      how: ['A retirement-phase income stream is tax-free for people over 60, up to the pension-phase limit of $2.1 million each from 1 July 2026.', 'A transition-to-retirement pension lets you draw from 60 while working, but earnings can still be taxed at up to 15% until you retire.', 'Going over your limit can trigger tax on the excess earnings.'],
      watch: ['Your personal limit is on myGov, and it can be lower if you started a pension before.', 'A transition pension has a 10% yearly maximum payment.'],
      ask: 'When should we start a pension, and in whose name?',
      links: [['ATO: transfer balance cap', 'https://www.ato.gov.au/transferbalancecap']],
      fact: () => ppl.map((p) => p.n + ' turns 60 in ' + yrsTo(p, 60) + ' years').join(', ') + '. Your plan retires at ' + retireAge + '.' });
    add({ id: 'div296', tag: 'Super', lvl: 'Good to know', title: 'The $3 million line', hook: 'Since 1 July 2026 there is extra tax on super earnings above $3 million (and again above $10 million).',
      how: ['Division 296 is now law and started on 1 July 2026. It adds about 15% on earnings tied to the part of your balance above $3 million, and a further 10% above $10 million.', 'Each person is tested on their own balance, so evening out balances can help.', 'First assessments arrive in the second half of the 2027-28 income year.'],
      watch: ['Sources differ on whether only realised earnings count, so check the ATO page.', 'Your estate may face tax on gains your family never receive (a Morningstar warning), so ask about estate planning if you get close.'],
      ask: 'Could either of our balances reach $3 million by retirement, and what should we do now about it?',
      links: [['ATO: Division 296 tax', 'https://www.ato.gov.au/individuals-and-families/super-for-individuals-and-families/super/growing-and-keeping-track-of-your-super/caps-limits-and-tax-on-super-contributions/division-296-tax/division-296-tax-on-large-super-balances']],
      fact: () => supTot > 0 ? ppl.map((p) => p.n + ' about ' + sf(p.sup)).join(', ') + ' in super today, so far from the line. It matters only if growth takes a balance towards $3 million.' : '' });
    // ---------------- TAX
    add({ id: 'forgot', tag: 'Tax', lvl: 'Easy win', title: 'Tick the forgotten boxes', hook: 'Small claims add up to a real refund, if you keep the records.',
      how: ['Working from home: the ATO fixed rate is 70 cents an hour (2024-25 onwards) and covers power, internet, phone and stationery. Keep a log of hours.', 'Income protection insurance bought outside super, work-related courses and tools, donations to registered charities, and investment costs such as loan interest and tax-agent fees are usually deductible. Check each one.', 'Your tax agent can claim the actual-cost method if it is higher.'],
      watch: ['Occasional email at home does not count as working from home.', 'The ATO checks copy-and-paste claims. Claim only what you can prove.'],
      ask: 'What did I miss last year, and what records should I keep from now on?',
      links: [['PwC tax summary: deductions', 'https://taxsummaries.pwc.com/australia/individual/deductions']],
      fact: () => { const w = costs.filter((c) => /\(work\)|\bwork\b|business|office/i.test(c.name || '')); return w.length ? 'Your costs list ' + list(w.slice(0, 3).map((c) => c.name)) + ', which may be deductible if used for work.' : ''; }, go: { n: 6, label: 'See your costs' } });
    add({ id: 'mls', tag: 'Tax', lvl: 'Easy win', title: 'Skip the surcharge', hook: 'Without hospital cover, higher earners pay an extra levy, and the cover usually costs less than the levy.',
      how: ['For 2026-27 the surcharge starts above $105,000 (single) or $210,000 (family, plus $1,500 for each child after the first).', 'Tiers are 1%, 1.25% and 1.5% of income, with the top tier above $164,000 single or $328,000 family.', 'The cover needs to be hospital cover with an excess under the limit. Check your policy.'],
      watch: ['If your employer pays for cover today, you could lose it when you retire.', 'Lifetime Health Cover loading can add to premiums if you join late.'],
      ask: 'Is our cover enough to avoid the surcharge, and is it the cheapest cover that does?',
      links: [['ATO: Medicare levy surcharge thresholds', 'https://www.ato.gov.au/individuals-and-families/medicare-and-private-health-insurance/medicare-levy-surcharge/medicare-levy-surcharge-income-thresholds-and-rates']],
      fact: () => inc > th[0] ? 'Your income is about ' + money(inc) + ', so without hospital cover the surcharge would be about ' + money(inc * (inc > th[2] ? 0.015 : inc > th[1] ? 0.0125 : 0.01)) + ' a year.' : 'Your income is under the first threshold, so the surcharge does not bite yet.' });
    add({ id: 'june30', tag: 'Tax', lvl: 'Easy win', title: 'The June 30 tidy-up', hook: 'Before the tax year ends, a few moves can lower this year\'s bill.',
      how: ['Pay deductible bills early (for example a tax agent, income protection or investment loan interest) if you will claim them anyway.', 'Make personal super contributions you plan to claim, then send your fund a notice of intent before you lodge.', 'Look at your shares: sell a loser to cancel a gain, or hold a winner over 12 months before selling if the discount helps.', 'Gather donation receipts and work logs.'],
      watch: ['Timing only helps if you really owe the cost, and the CGT rules change from 1 July 2027.', 'Do not let tax drive an investment you would not otherwise make.'],
      ask: 'Is there a move before 30 June worth making for us this year?',
      links: [['Treasury: Budget 2026-27 tax changes', 'https://treasury.gov.au/policy-topics/taxation/budget2026-27']],
      fact: () => '' });
    add({ id: 'owner', tag: 'Tax', lvl: 'Boss level', title: 'Who should own it?', hook: 'You, a family trust or a company. The right answer depends on who earns what.',
      how: ['In your own name is simple, and franking credits can be refunded.', 'A family trust can share income among adults on lower rates. It has more admin and rules.', 'A company pays a flat rate (25% if it counts as a base rate entity), but a company that mostly earns investment income often falls into the higher 30% rate. Tax is charged again when profits are paid out.', 'Loans from a company to its owners (Division 7A) have strict rules.'],
      watch: ['Setting up and running these costs money every year.', 'The rules suit larger, longer-term investing more than small amounts.'],
      ask: 'At our income and investment size, would a trust or company save us tax after the running costs?',
      links: [['ATO: changes to company tax rates', 'https://www.ato.gov.au/rates/changes-to-company-tax-rates/']],
      fact: () => couple && ppl.every((p) => marg(p.sal) >= 0.47) ? 'Both of you are on the top rate (47% with Medicare), so splitting income between you gains little. A company or trust is the usual question.' : '' });
    add({ id: 'cgtshake', tag: 'Tax', lvl: 'Good to know', title: 'The capital gains shake-up', hook: 'The Budget 2026-27 package changes the 50% discount and negative gearing. Read this before you buy.',
      how: ['The 50% capital gains discount is being replaced from 1 July 2027 by one based on inflation, with a 30% minimum tax on net gains. New builds can choose the old or new way.', 'Negative gearing on residential property is being limited to new builds. For established homes bought after 7:30pm AEST on 12 May 2026, rental losses would only offset rental income or capital gains, not your pay.', 'Reports say the package passed Parliament in June 2026.'],
      watch: ['Sources disagree on the exact cut-off wording and on how gains made before 2027 are treated. Check the final law.', 'The showdown on the next tab uses these rules as a rough guide, with a switch for the old way.'],
      ask: 'How do the new capital gains and negative gearing rules apply to a purchase we are considering?',
      links: [['Treasury: Budget 2026-27 tax changes', 'https://treasury.gov.au/policy-topics/taxation/budget2026-27']],
      fact: () => (sh.deals || []).length ? 'Your purchase idea "' + sh.deals[0].name + '" would be tested against these rules.' : '', go: { act: 'showdown', label: 'Open the showdown' } });
    // ---------------- PROPERTY
    add({ id: 'showdown', tag: 'Property', lvl: 'Boss level', title: 'Investment or lifestyle: the showdown', hook: 'Same price, two lives. See the money and the joy side by side.',
      how: ['An investment property is judged on rent, costs, tax and growth.', 'A lifestyle property is judged on costs, growth and the nights you really use it. If it becomes your main home, there is no capital gains tax on it.', 'Open the showdown to slide the price, rent, rate and nights and watch both change.'],
      watch: ['Both are rough. Real purchases have more costs (stamp duty differs by state, land tax, repairs).', 'Interest rates rose three times in 2026, so test a higher rate.'],
      ask: 'What are the real costs and tax for the property we are considering?',
      links: [['Cotality: rental growth and yields', 'https://www.cotality.com/au/insights/articles/rental-growth-loses-momentum-as-vacancy-rates-rise']],
      fact: () => usable > 0 ? 'About ' + sf(usable) + ' of usable equity in your home (80% of its value, less what you owe).' : '', go: { act: 'showdown', label: 'Open the showdown' } });
    add({ id: 'sixyear', tag: 'Property', lvl: 'Good to know', title: 'The six-year rule', hook: 'Move out, rent your home, and it can still be tax-free when you sell.', only: !!sh.home,
      how: ['You can keep treating a former home as your main residence for up to six years while you rent it out (indefinitely if you leave it empty).', 'The clock resets if you move back in.', 'Rent is taxable and negative gearing still applies, so keep records.'],
      watch: ['Only one property can be your main residence at a time.', 'Foreign residents cannot use the main residence exemption.', 'Claiming it for another home within six years limits it.'],
      ask: 'If we moved to a rural property and rented our home, how would we keep the exemption?',
      links: [['ATO: treating a former home as your main residence', 'https://www.ato.gov.au/CGTformerhome']],
      fact: () => homeV > 0 ? 'Your home (about ' + sf(homeV) + ') could be rented for up to six years while you try a new place.' : '' });
    add({ id: 'equity', tag: 'Property', lvl: 'Big move', title: 'Your home is a deposit factory', hook: 'Equity in your home can fund the deposit and costs on your next property.',
      how: ['Lenders typically let you borrow up to 80% of your home\'s value without extra insurance. Usable equity is that amount less what you owe.', 'Keep it clean: borrow the deposit as its own investment loan, so the interest is clearly deductible.', 'Have a buffer for rate rises and empty months.'],
      watch: ['Cash flow is the risk, not the deposit. Test a 2% higher rate.', 'Tying loans together makes it harder to sell one property later.'],
      ask: 'How should the loans be structured so the interest is deductible and easy to untangle?',
      links: [['Moneysmart: switching home loans', 'https://moneysmart.gov.au/home-loans/switching-home-loans']],
      fact: () => homeV > 0 ? 'About ' + money(usable) + ' of usable equity (80% of ' + sf(homeV) + ' less ' + sf(hBal) + ' owing).' : '', go: { n: 4, label: 'See property ideas' } });
    add({ id: 'yield', tag: 'Property', lvl: 'Good to know', title: 'Does the rent beat the interest?', hook: 'A typical home earns about 3.7% in rent before costs, and your loan probably costs more than that.',
      how: ['Cotality puts national gross rental yields around 3.6% to 3.7% in 2026, before rates, insurance, repairs and empty weeks.', 'When the loan costs more than the rent earns, you top up every week and rely on growth.', 'Positively geared homes are rare at normal borrowing levels.'],
      watch: ['Yields vary by city and by house or unit. Some sources show higher figures with different methods.', 'Growth is not guaranteed. Prices softened in 2026.'],
      ask: 'What is the weekly cash cost to us after tax, and can we carry it for ten years?',
      links: [['Cotality: rental growth and yields', 'https://www.cotality.com/au/insights/articles/rental-growth-loses-momentum-as-vacancy-rates-rise']],
      fact: () => hRate > 0 ? 'Every $100,000 borrowed at your ' + hRate.toFixed(2).replace(/0$/, '') + '% costs about ' + money(hRate * 1000) + ' a year in interest, against about $3,700 of rent before costs.' : '', go: { act: 'showdown', label: 'Try it in the showdown' } });
    add({ id: 'landtax', tag: 'Property', lvl: 'Good to know', title: 'Land tax: the sneaky bill', hook: 'Your own home is usually exempt. Investment and holiday homes usually are not.',
      how: ['Land tax is a yearly state tax on land value above a threshold, and each state has its own rules.', 'The main residence exemption generally needs you to live there. Holiday homes do not qualify, even if you use them often.', 'Farmland may be exempt if it is used for a primary production business, with conditions.'],
      watch: ['The exemption can be lost if the business changes.', 'It is paid in addition to council rates.'],
      ask: 'How much land tax would this property add in our state?',
      links: [['Aussie: land tax by state', 'https://www.aussie.com.au/insights/articles/land-tax-australia-state-by-state-guide/']],
      fact: () => '' });
    add({ id: 'farm', tag: 'Property', lvl: 'Boss level', title: 'Hobby farm or farm business?', hook: 'A rural property that loses money does not automatically lower your tax.',
      how: ['Losses from a hobby are ignored. A real business loss can offset other income only if you pass an income test and one of four objective tests, such as earning at least $20,000 from the activity.', 'If your adjusted taxable income is $250,000 or more, losses from the activity are quarantined and can only be used against future profit from the same activity.', 'Each activity is tested separately.'],
      watch: ['The ATO can grant a discretion in some cases, but not to rely on.', 'A farm that is also your home still has to meet the business tests for any losses to count.'],
      ask: 'Could the rural property count as a business, and would the loss be usable in our incomes?',
      links: [['ATO: non-commercial losses', 'https://www.ato.gov.au/businesses-and-organisations/income-deductions-and-concessions/losses/non-commercial-losses/what-is-a-non-commercial-loss']],
      fact: () => { const hi = ppl.filter((p) => p.sal >= 250000); return hi.length ? list(hi.map((p) => p.n)) + ' earn' + (hi.length > 1 ? '' : 's') + ' over $250,000, so a farm loss could not offset that pay.' : ''; } });
    add({ id: 'smsf', tag: 'Property', lvl: 'Boss level', title: 'Super-charged property', hook: 'A self-managed super fund can borrow to buy a property, with strict rules.',
      how: ['A limited recourse loan lets the fund own one property, and the lender can only claim that property.', 'Rent and growth stay inside super, taxed lightly and tax-free in pension phase.', 'The ATO announced changes to these rules from 10 August 2026.'],
      watch: ['Set-up, audit, loan and advice costs are high and can wipe out the gain on small balances.', 'The fund must be able to pay the loan from its own cash. Improvements are restricted.'],
      ask: 'Is our balance big enough for this to make sense, and what does it cost every year?',
      links: [['Moneysmart: SMSFs and property', 'https://moneysmart.gov.au/property-investment/smsfs-and-property']],
      fact: () => supTot > 0 ? 'Your combined super is about ' + sf(supTot) + '. Advisers usually want much larger balances before this stacks up, so ask what they need.' : '' });
    // ---------------- RETIRE
    add({ id: 'agepens', tag: 'Retire', lvl: 'Good to know', title: 'Will you get a part pension?', hook: 'The Age Pension is tested on assets and income, and your home does not count.',
      how: ['From 1 July 2026 a homeowner couple can hold about $499,000 of assessable assets and still get the full pension. The part-pension cut-off for a single homeowner is about $745,750 (September 2026).', 'Income is "deemed": about 1.75% on the first $66,800 for a single person (couples share a $110,600 threshold) and 3.75% above that. Rates change each March and September.', 'Pension age is 67.'],
      watch: ['Couple figures here are partial. Use the Services Australia calculator for yours.', 'Gifting and moving money into super affect the tests.'],
      ask: 'Using our own figures, when might we first qualify for a part pension?',
      links: [['Services Australia: age pension income test', 'https://www.servicesaustralia.gov.au/income-test-for-age-pension']],
      fact: () => (outside + supTot) > 500000 ? 'With about ' + sf(outside + supTot) + ' of super and savings today (before growth), you are above the full-pension limit, so a part pension is not something to count on early.' : '' });
    add({ id: 'younger', tag: 'Retire', lvl: 'Good to know', title: 'Your age gap is a quiet advantage', hook: 'A younger partner\'s super is usually not assessed for the pension until they reach pension age.', only: couple && ppl.length > 1 && Math.abs(ppl[0].age - ppl[1].age) >= 4,
      how: ['Super held by someone under Age Pension age is generally exempt from the assets test.', 'Moving assets between a couple is not "gifting" for the pension rules.', 'So who holds the super can matter once the older partner reaches 67.'],
      watch: ['Rules change often and the exemption has conditions.', 'Do not move money for pension reasons alone. Check the tax, too.'],
      ask: 'Should we hold more super in the younger partner\'s name, and for how long does that help?',
      links: [['SuperGuide: age pension gifting rules', 'https://www.superguide.com.au/in-retirement/age-pension-gifting-rules']],
      fact: () => { if (ppl.length < 2) return ''; const o = ppl[0].age >= ppl[1].age ? ppl[0] : ppl[1], y = o === ppl[0] ? ppl[1] : ppl[0]; return y.n + ' is ' + (o.age - y.age) + ' years younger than ' + o.n + '. When ' + o.n + ' reaches 67, ' + y.n + ' will be ' + (67 - (o.age - y.age)) + '.'; } });
    add({ id: 'gift', tag: 'Retire', lvl: 'Good to know', title: 'Early inheritance: gift or wait?', hook: 'You can help the kids now, but the pension rules only allow small gifts.',
      how: ['You can give away up to $10,000 a year, and no more than $30,000 over five years, without it counting against you.', 'Anything above that can still count as yours for five years.', 'Gifts between a couple are not limited.'],
      watch: ['Giving away too much early can leave you short later.', 'It only matters if you might qualify for a pension.'],
      ask: 'How much could we gift without hurting a pension claim?',
      links: [['SuperGuide: age pension gifting rules', 'https://www.superguide.com.au/in-retirement/age-pension-gifting-rules']],
      fact: () => '', go: { n: 5, label: 'See what you leave behind' } });
    add({ id: 'seniors', tag: 'Retire', lvl: 'Good to know', title: 'The Seniors Health Card you can earn', hook: 'If you miss the pension, you may still get cheaper medicines and other perks.',
      how: ['The Commonwealth Seniors Health Card has an income limit, and from 20 September 2026 it is $105,048 single or $168,076 combined for a couple.', 'It counts taxable income plus the deemed income on account-based pensions.', 'You need to be at Age Pension age (67).'],
      watch: ['Limits are reviewed each September.', 'The card does not pay a pension.'],
      ask: 'Will our retirement income stay under the card\'s limit?',
      links: [['Services Australia: Seniors Health Card income test', 'https://www.servicesaustralia.gov.au/income-test-for-commonwealth-seniors-health-card']],
      fact: () => '' });
    add({ id: 'aged', tag: 'Retire', lvl: 'Good to know', title: 'Plan the last chapter', hook: 'Aged care costs are capped over a lifetime, but accommodation is extra.',
      how: ['Support at Home contributions and the non-clinical care contribution share a lifetime cap of about $140,653 (September 2026).', 'The basic daily fee and accommodation costs are not part of that cap.', 'The My Aged Care fee estimator gives a personal figure.'],
      watch: ['Other sources show different caps for the older means-tested care fee. Check the official page.', 'Accommodation deposits can be large.'],
      ask: 'How much should we keep aside for care, and how would we pay for it?',
      links: [['Department of Health: Support at Home contributions', 'https://www.health.gov.au/our-work/support-at-home/charging-for-support-at-home-services/support-at-home-participant-contributions']],
      fact: () => 'Your plan assumes about ' + (Number(sh.careYears) || 3) + ' years of care from age ' + (Number(sh.careAge) || 85) + '.' });
    add({ id: 'adv', tag: 'Fun', lvl: 'Easy win', title: 'Plan the adventures', hook: 'Two trips a year, a new car every ten years, a family cruise. Put them in your costs so the plan pays for them.',
      how: ['In Costs, add a line and set "How often" to Yearly for a trip a year, or "Every N yrs" for a car or cruise.', 'Each line can start now or at retirement, and the plan spreads it as a monthly set-aside.', 'Try a what-if with and without them to see the cost to your retirement date.'],
      watch: ['Big spends early in retirement matter most, so put the ones you really want first.'],
      ask: 'Does our plan still work with the adventures we want?',
      links: [],
      fact: () => { const t = annual(/travel|holiday/i); return t > 0 ? 'You budget about ' + money(t) + ' a year for travel and holidays today.' : ''; }, go: { n: 6, label: 'Open Costs' } });
    // ---------------- BILLS
    add({ id: 'mort', tag: 'Bills', lvl: 'Big move', title: 'Your mortgage is a hidden investment', hook: 'Paying down a loan earns the loan\'s rate, tax-free.', only: hBal > 0,
      how: ['Every dollar you pay off saves interest at the loan rate, and you do not pay tax on that saving.', 'To earn the same on shares you would need a return before tax that is much higher.', 'It is a guaranteed return, which no share can promise.'],
      watch: ['Do not drain your emergency cash. Use an offset account if you want flexibility.', 'If the interest were deductible, the maths changes.'],
      ask: 'Is paying off the loan or investing the better use of spare cash for us?',
      links: [['Westpac: offset versus redraw', 'https://www.westpac.com.au/home-loans/next-home/offset-vs-redraw']],
      fact: () => 'Your home loan costs ' + hRate.toFixed(2).replace(/0$/, '') + '%. At a ' + Math.round(mTop * 100) + '% tax rate, paying it down is like earning about ' + (hRate / (1 - mTop)).toFixed(1) + '% before tax.', go: { n: 3, label: 'Open What you owe' } });
    add({ id: 'ring', tag: 'Bills', lvl: 'Easy win', title: 'The ten-minute rate call', hook: 'Ask your lender for a better rate. Many give one when you say you will switch.', only: hBal > 0,
      how: ['Ring and ask for the retention team. Tell them what a competitor offers.', 'Compare the comparison rate, not just the headline rate. Add up break fees, discharge fees and any stamp duty or mortgage insurance before you switch.', 'The cash rate rose three times in 2026 (February, March and May), so check where you stand.'],
      watch: ['Cashback offers often come with a higher rate. Do the sums over the whole loan.', 'A new lender will test your income and spending again.'],
      ask: 'Does it make sense to refinance or just negotiate?',
      links: [['Moneysmart: switching home loans', 'https://moneysmart.gov.au/home-loans/switching-home-loans']],
      fact: () => 'Each 0.5% off your ' + sf(hBal) + ' home loan saves about ' + money(hBal * 0.005) + ' a year.', go: { n: 3, label: 'Open What you owe' } });
    add({ id: 'offset', tag: 'Bills', lvl: 'Easy win', title: 'Park cash where it earns your loan rate', hook: 'Savings in an offset account cut interest and the saving is not taxed.', only: hBal > 0 && cash >= 10000,
      how: ['An offset account reduces the balance interest is charged on, and you can still get at the money.', 'Redraw also saves interest, but the money may be harder to get back.', 'For an investment loan, an offset keeps the debt level for the tax deduction.'],
      watch: ['Offset loans can have higher rates or fees.', 'Check the loan terms for your lender.'],
      ask: 'Which cash should sit in the offset, and are the fees worth it?',
      links: [['Westpac: offset versus redraw', 'https://www.westpac.com.au/home-loans/next-home/offset-vs-redraw']],
      fact: () => 'Your ' + money(cash) + ' of cash saves about ' + money(Math.min(cash, hBal) * Math.max(0, hRate / 100 - (bank / 100) * (1 - mTop))) + ' a year in an offset, after the tax you would pay on bank interest.', go: { n: 3, label: 'Open What you owe' } });
    add({ id: 'recycle', tag: 'Bills', lvl: 'Boss level', title: 'Debt recycling', hook: 'Swap home loan debt for investment debt, so the interest becomes deductible.', only: hBal > 0,
      how: ['You pay extra off the home loan, then borrow the same amount (under a separate loan) to invest.', 'Over time, more of your debt is tax-deductible and less is not.', 'The total debt does not fall, but the after-tax cost does.'],
      watch: ['The ATO can apply the general anti-avoidance rule to artificial arrangements (see TD 2012/1), so structure matters.', 'Your investments must earn more than the after-tax cost, and they can fall.'],
      ask: 'Would debt recycling suit us, and how should it be set up?',
      links: [['ATO: TD 2012/1 on loan interest', 'https://www.ato.gov.au/law/view/pdf/pbr/td2012-001.pdf']],
      fact: () => 'On your ' + sf(hBal) + ' home loan at ' + hRate.toFixed(2).replace(/0$/, '') + '%, deductible interest would cost about ' + (hRate * (1 - mTop)).toFixed(1) + '% after tax.', go: { n: 3, label: 'Open What you owe' } });
    add({ id: 'power', tag: 'Bills', lvl: 'Easy win', title: 'Power play', hook: 'Switching plans, or adding solar and a battery, can cut the biggest bill that moves.',
      how: ['The 2026-27 default prices fell for many standing-offer customers. If you are on a default plan, check what the market offers.', 'The new Solar Sharer Offer is an opt-in plan with free midday power. Check the rates at other times.', 'The Cheaper Home Batteries program takes about 30% off the upfront cost for most households. Changes were announced in December 2026, so check the CER site.'],
      watch: ['Free-power windows can be offset by higher rates at other times.', 'Battery payback depends on your usage.'],
      ask: '',
      links: [['Clean Energy Regulator: batteries', 'https://cer.gov.au/batteries']],
      fact: () => { const p = annual(/electric|power|energy|\bgas\b/i); return p > 0 ? 'You budget about ' + money(p) + ' a year on power and gas. 10% off is about ' + money(p * 0.1) + '.' : ''; }, go: { n: 6, label: 'Open Costs' } });
    add({ id: 'zombie', tag: 'Bills', lvl: 'Easy win', title: 'Hunt the zombies', hook: 'Subscriptions you forgot about keep charging. Your bank statements know.',
      how: ['Use the bank statement check on the Costs step. It finds repeat charges and fees.', 'Tick which ones are really planned, then cancel what you do not use.', 'Re-check twice a year.'],
      watch: ['Annual charges hide for months.'],
      ask: '',
      links: [],
      fact: () => { const sub = costs.filter((c) => c.cat === 'subs').reduce((t, c) => t + (Number(c.now) || 0) * 12, 0); return sub > 0 ? 'You list about ' + money(sub) + ' a year of subscriptions.' : ''; }, go: { act: 'bank', label: 'Open the bank check' } });
    // ---------------- ESTATE
    add({ id: 'noinh', tag: 'Estate', lvl: 'Good to know', title: 'No inheritance tax, but two catches', hook: 'Australia has no inheritance tax, but capital gains and super can still bite.',
      how: ['Inherited property keeps the original cost base, so capital gains tax applies when your kids sell. The main residence can be exempt if sold within about two years.', 'Super is not part of your will. A non-dependant adult child pays up to 17% on the taxable part. A spouse pays none.', 'Spending or withdrawing super after 60 is tax-free, so some people move it out before they die.'],
      watch: ['The exact rate depends on the mix of taxed and untaxed amounts in your fund.', 'Sources for these rates were adviser commentary, so confirm with the ATO.'],
      ask: 'How should we hold assets so the family keeps the most after tax?',
      links: [['ATO: beneficiary of a deceased estate', 'https://www.ato.gov.au/individuals-and-families/deceased-estates/if-you-are-a-beneficiary-of-a-deceased-estate/']],
      fact: () => supTot > 0 ? 'If your ' + sf(supTot) + ' of super today went to adult children as a taxable lump sum, tax could be around ' + sf(supTot * 0.17) + '.' : '', go: { n: 5, label: 'See Legacy' } });
    add({ id: 'nominate', tag: 'Estate', lvl: 'Easy win', title: 'Tell your super who gets it', hook: 'Your will does not control your super. A nomination does.',
      how: ['A binding nomination tells the fund who must be paid. Without one, the trustee decides.', 'Review it after any big change: marriage, children, a new home.', 'A testamentary trust in your will can give your kids tax benefits and protection, when set up well.'],
      watch: ['Binding nominations lapse after three years with some funds.', 'Nominating your spouse can mean less tax today and more later.'],
      ask: 'Is our nomination current, and would a testamentary trust help?',
      links: [['ATO: beneficiary of a deceased estate', 'https://www.ato.gov.au/individuals-and-families/deceased-estates/if-you-are-a-beneficiary-of-a-deceased-estate/']],
      fact: () => '', go: { n: 5, label: 'See Legacy' } });
    // ---------------- shape
    const TAGS = { Super: ['#D8E1FF', 'k1'], Tax: ['#FFE9A8', 'k2'], Property: ['#FFD2C7', 'k3'], Retire: ['#E7DBFF', 'k4'], Bills: ['#CFF5E3', 'k5'], Estate: ['#F9D3E6', 'k6'], Fun: ['#C7ECFF', 'k7'] };
    const LV = { 'Easy win': '#CFF5E3', 'Big move': '#FFE08A', 'Boss level': '#FFD2C7', 'Good to know': '#D8E1FF' };
    const all = P.filter((x) => x.only === undefined || x.only).map((x) => Object.assign({}, x, { f: (() => { try { return x.fact ? x.fact() : ''; } catch (e) { return ''; } })() }));
    const tagsPresent = Object.keys(TAGS).filter((t) => all.some((x) => x.tag === t));
    const cur = s.pbTag && tagsPresent.indexOf(s.pbTag) >= 0 ? s.pbTag : 'all';
    const dk = (x) => 'pb-' + x.id;
    const shown = all.filter((x) => cur === 'all' || x.tag === cur).map((x, i) => ({ x, i })).sort((a, b) => ((done[dk(a.x)] ? 1 : 0) - (done[dk(b.x)] ? 1 : 0)) || ((a.x.f ? 0 : 1) - (b.x.f ? 0 : 1)) || (a.i - b.i)).map((o) => o.x);
    const go = (g) => { if (!g) return; if (g.act === 'showdown') this.jump11('sec-propcmp'); else if (g.act === 'bank') this.setState({ pbOpen: false, bankOpen: true }); else if (g.n) this.setState({ pbOpen: false }, () => this.goStep(g.n)); };
    const open = (u) => { try { window.open(u, '_blank', 'noopener,noreferrer'); } catch (e) {} };
    const cards = shown.map((x) => { const t = TAGS[x.tag] || ['#EEE', 'k1']; const isOpen = s.pbOpenId === x.id; const dn = !!done[dk(x)]; const o = { dom: 'pb-' + x.id, title: x.title, hook: x.hook, tag: x.tag, tagBg: t[0], lvl: x.lvl, lvlBg: LV[x.lvl] || '#EEE', fact: x.f, hasFact: !!x.f, isOpen, chev: isOpen ? '−' : '+', bg: dn ? '#F3F0E6' : '#fff', isDone: dn, doneTxt: dn ? 'Checked' : 'Mark as checked',
      how: x.how.map((b) => ({ t: b })), watch: x.watch.map((b) => ({ t: b })), ask: x.ask || '', hasAsk: !!x.ask, links: (x.links || []).map((l) => ({ t: l[0], onOpen: () => open(l[1]) })), hasLinks: !!(x.links || []).length, hasGo: !!x.go, goLabel: x.go ? x.go.label : '', onGo: () => go(x.go),
      noteV: (sh.ideaNotes || {})[dk(x)] || '', hasNote: !!(sh.ideaNotes || {})[dk(x)], noteShow: !!(sh.ideaNotes || {})[dk(x)] || s.noteOpen === dk(x), noteBtn: (sh.ideaNotes || {})[dk(x)] ? 'Edit note' : 'Add note', onNote: (e) => this.updSh({ ideaNotes: Object.assign({}, sh.ideaNotes || {}, { [dk(x)]: String(e.target.value).slice(0, 600) }) }), onNoteOpen: () => this.setState({ noteOpen: s.noteOpen === dk(x) ? '' : dk(x) }),
      onToggle: () => this.setState({ pbOpenId: isOpen ? '' : x.id }), onDone: () => this.updSh({ ideasDone: Object.assign({}, sh.ideasDone || {}, { [dk(x)]: !dn }) }) };
      ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7'].forEach((k) => { o[k] = k === t[1]; }); return o; });
    // ---------------- property showdown
    const sdD = { price: 1000000, dep: 20, rate: Math.min(9, Math.max(4, Math.round((hRate || 6.5) * 20) / 20)), hold: 10, growth: 4, tax: Math.round(mTop * 100), rent: 700, runI: 1.2, runL: 1.8, nights: 60, nightV: 250, estab: true, mainHome: false, rule: 'new' };
    const sd = Object.assign({}, sdD, s.sd || {});
    const T95 = Math.max(4, 95 - (Number(sh.age) || 47)); sd.hold = Math.max(1, Math.min(sd.hold, T95 - 2));
    const setSd = (p) => this.setState({ sd: Object.assign({}, sd, p) });
    const mkSd = (field, label, min, max, step, fmt) => ({ key: 'sd-' + field, label, min, max, step, value: sd[field], display: fmt(sd[field]), onChange: (e) => { const v = Number(e.target.value); if (isFinite(v)) setSd({ [field]: v }); } });
    const pcF = (n) => (Math.round(n * 100) / 100) + '%';
    const mkDealSd = (extra) => Object.assign({ on: true, buyIn: 0, buyCostPct: 5, ptype: 'io', term: 30, extra: 0, vac: 2, mgmt: 7, cRates: 0, cIns: 0, cRep: 0, cStrata: 0, cLand: 0, rentG: 0, depr: 0, exit: 'years', sellPct: 3, price: sd.price, dep: sd.dep, rate: sd.rate, growth: sd.growth, tax: sd.tax, hold: sd.hold, cgtRule: sd.rule === 'new' ? 'new' : 'old' }, extra);
    const dInv = mkDealSd({ id: 'sdinv', name: 'Investment property (showdown)', rent: sd.rent, cOther: Math.round(sd.price * sd.runI / 100), ngOff: !!(sd.estab && sd.rule === 'new') });
    const dLife = mkDealSd({ id: 'sdlife', name: 'Lifestyle property (showdown)', rent: 0, vac: 0, mgmt: 0, cOther: Math.round(sd.price * sd.runL / 100), noDeduct: true, noCgt: !!sd.mainHome });
    const sim = (d, joy) => { const r = this.dealSim(d, sh, retireAge); const rows = r.rows || []; const last = rows.length ? rows[rows.length - 1] : null; const wk = rows.length ? rows.reduce((t, q) => t + q.net, 0) / rows.length / 52 : 0; const total = (last ? last.cum : -r.upfront) + (r.saleNet || 0); return { r, wk, total, joy, both: total + joy }; };
    let SA = null, SB = null;
    try { SA = sim(dInv, 0); SB = sim(dLife, sd.nights * sd.nightV * sd.hold); } catch (e) { SA = null; SB = null; }
    const sg = (n) => (n < 0 ? '-' : '') + sf(Math.abs(n));
    const rowsOf = (S, life) => !S ? [] : [
      { l: 'Cash in on day one', v: sf(S.r.upfront), c: '#1B2340' },
      { l: 'Average each week after tax', v: (S.wk >= 0 ? '+' : '-') + money(Math.abs(S.wk)), c: S.wk >= 0 ? '#1F8A5B' : '#C4452F' },
      { l: 'Sale after ' + sd.hold + ' years', v: S.r.sale ? sf(S.r.sale.price) : '-', c: '#1B2340' },
      { l: 'Tax on the sale', v: S.r.sale ? sf(S.r.sale.cgt) : '-', c: '#1B2340' },
      { l: 'In your pocket after selling', v: S.r.sale ? sg(S.r.sale.net) : '-', c: '#1B2340' },
      { l: 'Money result over ' + sd.hold + ' years', v: sg(S.total), c: S.total >= 0 ? '#1F8A5B' : '#C4452F', strong: true }].concat(life ? [{ l: 'Joy bonus (' + sd.nights + ' nights a year at ' + money(sd.nightV) + ')', v: '+' + sf(S.joy), c: '#1F8A5B' }, { l: 'Money plus joy', v: sg(S.both), c: S.both >= 0 ? '#1F8A5B' : '#C4452F', strong: true }] : []);
    let head = '', sub = '';
    if (SA && SB) {
      const dM = SA.total - SB.total, dJ = SA.total - SB.both;
      head = dM >= 0 ? 'Investment wins the money round by ' + sf(dM) : 'Lifestyle wins the money round by ' + sf(-dM);
      sub = dJ >= 0 ? 'Even with the joy bonus, the investment is ahead by ' + sf(dJ) + '.' : 'Add the joy of using it and lifestyle is ahead by ' + sf(-dJ) + '.';
    }
    const maxAbs = Math.max(1, SA ? Math.abs(SA.total) : 0, SB ? Math.abs(SB.both) : 0);
    const bar = (v) => ({ w: Math.max(3, Math.round(Math.abs(v) / maxAbs * 100)) + '%', bg: v >= 0 ? '#7ED9B5' : '#FF7A66' });
    const tg = (label, on, fn) => ({ label, pressed: on, bg: on ? '#FFC83D' : '#fff', onClick: fn });
    const tryIt = (d, name) => () => { const dd = Object.assign({}, d, { buyIn: 1, id: 'sd' + Date.now() }); this.setState({ pbOpen: false }, () => this.askScen(name, [{ id: 'm' + Date.now(), type: 'deal', on: true, dealId: dd.id, deal: dd }])); };
    return {
      pbOpen: false, openTaxIdeas: () => this.jump11('sec-acct'), openPb: () => this.setState({ srchOpen: false }, () => this.jump11('sec-ideaslib')), closePb: () => this.setState({ pbOpen: false }),
      pbIdeasOn: (s.step || 1) === 11, pbShowOn: (s.step || 1) === 11,
      pbTabs: [['ideas', 'Ideas (' + all.length + ')'], ['showdown', 'Property showdown']].map((t) => ({ label: t[1], pressed: (s.pbTab || 'ideas') === t[0], bg: (s.pbTab || 'ideas') === t[0] ? '#FFC83D' : '#fff', onClick: () => this.setState({ pbTab: t[0] }) })),
      pbTags: [{ label: 'All ' + all.length, pressed: cur === 'all', bg: cur === 'all' ? '#FFC83D' : '#fff', onClick: () => this.setState({ pbTag: 'all' }) }].concat(tagsPresent.map((t) => ({ label: t + ' ' + all.filter((x) => x.tag === t).length, pressed: cur === t, bg: cur === t ? '#FFC83D' : (TAGS[t] || ['#fff'])[0], onClick: () => this.setState({ pbTag: t }) }))),
      pbCards: cards, pbDoneN: Object.keys(done).filter((k) => k.indexOf('pb-') === 0 && done[k]).length,
      onSurprise: () => { const pool = all.filter((x) => !done[dk(x)]); const p = pool.length ? pool[Math.floor(Math.random() * pool.length)] : all[0]; if (!p) return; this.setState({ pbTag: 'all', pbOpenId: p.id }, () => { try { setTimeout(() => { const e = document.getElementById('pb-' + p.id); if (e && e.scrollIntoView) e.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 80); } catch (e) {} }); },
      sdOk: !!(SA && SB), sdHead: head, sdSub: sub,
      sdShared: [mkSd('price', 'Price', 300000, 3000000, 25000, (n) => sf(n)), mkSd('dep', 'Deposit', 5, 60, 1, (n) => n + '%'), mkSd('rate', 'Loan interest rate', 3, 10, 0.05, pcF), mkSd('hold', 'Years you hold it', 3, 30, 1, (n) => n + ' yrs'), mkSd('growth', 'Price growth a year', 0, 8, 0.25, pcF), mkSd('tax', 'Your tax rate on rent and gains', 0, 47, 1, (n) => n + '%')],
      sdInvS: [mkSd('rent', 'Rent a week', 300, 1500, 10, (n) => money(n)), mkSd('runI', 'Running costs a year (rates, insurance, repairs)', 0.4, 3, 0.1, (n) => pcF(n) + ' of price')],
      sdLifeS: [mkSd('runL', 'Running costs a year (acreage costs more)', 0.5, 4, 0.1, (n) => pcF(n) + ' of price'), mkSd('nights', 'Nights you would use it a year', 0, 200, 5, (n) => n + ' nights'), mkSd('nightV', 'What a night there is worth to you', 50, 600, 10, (n) => money(n))],
      sdRule: [tg('Budget 2026-27 rules', sd.rule === 'new', () => setSd({ rule: 'new' })), tg('Old 50% discount', sd.rule === 'old', () => setSd({ rule: 'old' }))],
      sdEstab: [tg('Established home', !!sd.estab, () => setSd({ estab: true })), tg('New build', !sd.estab, () => setSd({ estab: false }))],
      sdMain: [tg('Second place', !sd.mainHome, () => setSd({ mainHome: false })), tg('Our main home', !!sd.mainHome, () => setSd({ mainHome: true }))],
      sdA: rowsOf(SA, false), sdB: rowsOf(SB, true), sdBarA: bar(SA ? SA.total : 0), sdBarB: bar(SB ? SB.both : 0),
      sdTryA: tryIt(dInv, 'Buy an investment property'), sdTryB: tryIt(dLife, 'Buy a lifestyle property'),
      sdNegNote: sd.rule === 'new' ? (sd.estab ? 'Established home bought after 12 May 2026: rental losses cannot reduce your pay tax here, they are carried forward against rent and the gain. Capital gain is indexed for inflation with a 30% minimum tax.' : 'New build: rental losses can still reduce your pay tax. The gain is indexed for inflation with a 30% minimum tax (new builds may choose the better of the old and new way).') : 'Old rules: rental losses reduce your pay tax and the gain gets a 50% discount.',
      onSdReset: () => this.setState({ sd: null })
    };
  }
  stmVals(s) {
    const sh = s.sh, costs = allCosts(sh), accts = sh.accounts || [], st = s.stm;
    const money = (n) => '$' + fmtN(n);
    const cl = this.catsOf(sh), ids = cl.map((c) => c.id), fbCat = ids.indexOf('subs') >= 0 ? 'subs' : ids[0];
    const nameOf = (id) => (cl.find((c) => c.id === id) || {}).name || STMT.CAT_NAMES[id] || '';
    const O = {
      stmHas: !!(st && st.txns.length), stmMsg: s.stmMsg || '', stmMsgOn: !!s.stmMsg, stmBusy: !!s.stmBusy,
      onStmPick: () => { const el = document.getElementById('stm-file'); if (el) el.click(); },
      onStmFile: (e) => { const fs = Array.prototype.slice.call((e.target && e.target.files) || []); try { e.target.value = ''; } catch (x) {} if (fs.length) { this.setState({ stmBusy: true, stmMsg: 'Reading ' + fs.length + (fs.length === 1 ? ' file' : ' files') + '...', bankOpen: true }, () => this.stmFiles(fs)); } },
      bankOpen: !!s.bankOpen, openBank: () => this.setState({ bankOpen: true }), closeBank: () => this.setState({ bankOpen: false }),
      bkSrchDisp: 'none', bkSrchLbl: 'Search', bkSrchAria: 'Search your transactions', bkSrchOpen: false, onBkSrch: () => {}, onBkQ: () => {}, bkSrchInfo: '', bkSrchRows: [], bkSrchHas: false, onBkSrchClr: () => {},
      ccOn: false, ccL: [], placeBarOn: false, placeBarTxt: '', onPlaceAdd: () => {}, onPlaceReport: () => {}, bkTabsOn: false, bkSrcOn: true, bkSrcsOn: false, bkSrcs: [], ppNudgeOn: false, ppNudgeTxt: '', ppHint: '', ppDoneOn: false, ppDoneTxt: '', ckOn: false, ckSteps: [], ckNavOn: false, ckBackOn: false, ckNextOn: false, ckNextTxt: '', onCkBack: () => {}, onCkNext: () => {}, ckTilesOn: false, ckTiles: [], bkModes: [], cardsOn: false, cardsHas: false, cardsDone: false, bkCardL: [], cardsLeftTxt: '', cardsSkipOn: false, cardsSkipTxt: '', onCardsRestore: () => {}, cardsAllClear: false, cancelRows: [], cancelOn: false, cancelNote: '', placeOn: false, placeTxt: '', onPlaceGo: () => {}, bkBar: 'Upload one or more bank statements. We show what repeats, what is missing from your plan and what is too low. Read in this browser only.', bkFiles: '', bkFileNames: '', impTiles: [], impHasTiles: false, impNoteOn: false, bkTabs: [], bkNew: [], bkLow: [], bkIgnN: 0, bkIgnTxt: '', bkNewNote: '', bkMatchedNote: '', bkIsNew: false, bkIsLow: false, bkIsFees: false, bkIsSort: false, bkIsCmp: false, bkNoNew: false, bkNoLow: false, bkNoSort: false, bkRawNew: [], bkRawLow: [],
      onStmRead: () => { const el = document.getElementById('stm-paste'); const v = el ? el.value : ''; if (!v.trim()) { this.setState({ stmMsg: 'Paste some statement text into the box first.' }); return; } this.stmIngest(v, 'pasted text'); if (el) el.value = ''; },
      onStmClear: () => this.setState({ stm: null, stmMsg: 'Cleared. Nothing was saved.' }),
      lkDisp: 'none', lkTitle: '', lkInfo: '', lkRows: [], lkHasCur: false, onLkClose: () => {}, onLkQ: () => {}, onLkClear: () => {}, keyOn: false, keyL: [], grpFilters: [], grpRows: [], grpEmpty: false, grpEmptyTxt: '', grpMoreOn: false, grpMoreTxt: '', onGrpMore: () => {},
      hlMsgs: [], hlBars: [], hlHead: '', hlSub: '', hlBg: '#FFFFFF', hlOn: false, hlPlanNote: '', stmCmp: [], stmRec: [], stmFees: [], stmTop: [], stmUns: [], stmAcctOpts: [], stmOneNote: '', stmGapNote: '', stmSummary: '', stmRecNote: '', stmFeeNote: '', stmHasRec: false, stmHasFees: false, stmHasUns: false, stmCmpNote: ''
    };
    if (!O.stmHas) return O;
    const selfNames = [sh.nameA, sh.nameB].filter(Boolean).map((x) => String(x).trim().toLowerCase()).filter((x) => x.length >= 3);
    const cmap = Object.assign({}, sh.merchCats || {}, st.catMap || {});
    const key = st.txns.length + '|' + JSON.stringify(cmap) + '|' + selfNames.join(',');
    if (!this._stmC || this._stmC.key !== key) this._stmC = { key, a: STMT.analyse(st.txns, { catMap: cmap, selfNames }), h: null };
    if (this._stmC.a && !this._stmC.h) this._stmC.h = STMT.health(st.txns, this._stmC.a, { catMap: cmap, selfNames });
    const setMerch = (k, v) => { if (!v) return; this.stmSet({ catMap: Object.assign({}, st.catMap, { [k]: v }) }); this.updSh({ merchCats: Object.assign({}, sh.merchCats || {}, { [k]: v }) }); };
    const grpOpts = (cur) => [{ v: '', label: 'Choose...', sel: !cur }].concat(ids.map((c) => ({ v: c, label: nameOf(c), sel: cur === c }))).concat([{ v: 'xfer', label: 'Not spending (ignore)', sel: cur === 'xfer' }]);
    const a = this._stmC.a;
    const txOf = (key) => { const m = a.merchants.find((x) => x.key === key); return m ? m.rows.slice().sort((x, y) => x.d - y.d).map((r) => ({ date: STMT.fmtDate(r.d), amt: money(r.a), desc: String(r.desc || '').slice(0, 48), acct: r.src || '' })) : []; };
    const opn = st.open || {};
    const txF = (key, what) => { const tx = txOf(key), isOpen = !!opn[key]; return { tx, isOpen, chev: isOpen ? '\u25be' : '\u25b8', togTxt: tx.length + (tx.length === 1 ? ' payment' : ' payments'), onTog: () => this.stmSet({ open: Object.assign({}, this.state.stm && this.state.stm.open || {}, { [key]: !(this.state.stm && this.state.stm.open || {})[key] }) }) }; };
    const acct = st.acct || 'all';
    O.stmSummary = a.count + ' transactions, ' + STMT.fmtDate(a.first) + ' to ' + STMT.fmtDate(a.last) + '. You spend about ' + money(a.spendMonthly) + ' a month.';
    O.stmGapNote = a.movedIn > a.moneyIn + 200 ? 'Heads up: ' + money(a.movedIn) + ' was moved in from your other accounts, more than the ' + money(a.moneyIn) + ' of pay and other money in. Savings or another account are covering the gap.' : '';
    O.stmOneNote = a.oneOffs.length ? 'Left out of the monthly figures as one-offs: ' + a.oneOffs.slice(0, 4).map((o) => o.name + ' ' + money(o.a)).join(', ') + '.' : '';
    O.stmAcctOpts = [{ v: 'all', label: 'All my costs', sel: acct === 'all' }].concat(accts.map((x) => ({ v: x.id, label: x.name, sel: acct === x.id })));
    O.stmAcctCur = acct;
    O.onStmAcct = (e) => this.stmSet({ acct: e.target.value });
    const planCosts = costs.filter((c) => acct === 'all' || c.acct === acct);
    const verdict = (plan, stm) => {
      const diff = stm - plan, tol = Math.max(30, plan * 0.15);
      if (Math.abs(diff) <= tol) return { v: 'About right', bg: '#CFF5E3' };
      return diff > 0 ? { v: money(diff) + ' more', bg: '#FFD2C7' } : { v: money(-diff) + ' less', bg: '#D8E1FF' };
    };
    let pt = 0, stt = 0;
    ids.forEach((cat) => {
      const plan = planCosts.filter((c) => c.cat === cat).reduce((x, c) => x + (Number(c.now) || 0), 0), stm = a.catMonthly[cat] || 0;
      if (plan < 1 && stm < 1) return;
      pt += plan; stt += stm;
      const vd = verdict(plan, stm);
      O.stmCmp.push({ label: nameOf(cat), plan: money(plan), stm: money(stm), verdict: vd.v, bg: vd.bg });
    });
    const unsM = (a.catMonthly.other || 0) + (a.catMonthly.fee || 0) + (a.catMonthly.tax || 0) + Object.keys(a.catMonthly).filter((k) => ['other', 'fee', 'tax', 'xfer'].indexOf(k) < 0 && ids.indexOf(k) < 0).reduce((t, k) => t + (a.catMonthly[k] || 0), 0);
    if (unsM >= 1) { stt += unsM; O.stmCmp.push({ label: 'Not sorted yet (see below)', plan: '-', stm: money(unsM), verdict: 'Sort these', bg: '#FFE9A8' }); }
    const tv = verdict(pt, stt);
    O.stmCmp.push({ label: 'Everything', plan: money(pt), stm: money(stt), verdict: tv.v, bg: tv.bg, strong: true });
    O.stmCmpNote = acct === 'all' ? 'One account rarely shows everything, so the statement will look lower than the plan. Pick the account this statement belongs to and we compare only the costs you set to be paid from it.' : 'Compared with the costs you set to be paid from ' + ((accts.find((x) => x.id === acct) || {}).name || 'this account') + '.';
    const mkind = sh.merchKind || {}, mlinks = sh.merchLinks || {};
    const linkOpts = (cur) => [{ v: '', label: 'Choose a cost or loan...', sel: !cur }].concat(costs.slice().sort((x, y) => String(x.name).localeCompare(String(y.name))).map((c) => ({ v: 'c:' + c.id, label: c.name + ' (' + nameOf(c.cat) + ')', sel: cur === 'c:' + c.id }))).concat((sh.debts || []).map((d) => ({ v: 'd:' + d.id, label: 'Loan: ' + d.name, sel: cur === 'd:' + d.id })));
    const setLink = (k, v) => { const m = Object.assign({}, this.state.sh.merchLinks || {}); if (v) m[k] = v; else delete m[k]; this.updSh({ merchLinks: m }); };
    const setIgn = (k, v) => { const m = Object.assign({}, this.state.sh.merchIgnore || {}); if (v) m[k] = true; else delete m[k]; this.updSh({ merchIgnore: m }); };
    const ignM = sh.merchIgnore || {};
    const setKind = (k, v) => { const m = Object.assign({}, this.state.sh.merchKind || {}); if (m[k] === v) delete m[k]; else m[k] = v; this.updSh({ merchKind: m }); };
    const rows = a.rec.map((r) => {
      const mpl = STMT.matchPlan(r, costs, sh.debts || [], sh.merchLinks || {}), inP = !!mpl, added = !!st.added[r.key];
      return { ...txF(r.key), key: r.key, flags: this.flagBtns({ key: 'm:' + r.key, src: 'bank', title: r.name, why: 'Found on your bank statements', perMonth: Math.round(r.perMonth * 100) / 100 }, ['cut', 'do', 'ask']), ign: !!ignM[r.key], onIgn: () => setIgn(r.key, true), lnkOpts: linkOpts(mlinks[r.key] || ''), lnkCur: mlinks[r.key] || '', lnkAria: 'Already covered by, for ' + r.name, onLnk: (e) => setLink(r.key, e.target.value), kind: mkind[r.key] || '', mustOn: mkind[r.key] === 'must', niceOn: mkind[r.key] === 'nice', mustBg: mkind[r.key] === 'must' ? '#FFC93C' : '#FFFFFF', niceBg: mkind[r.key] === 'nice' ? '#CFF5E3' : '#FFFFFF', onMust: () => setKind(r.key, 'must'), onNice: () => setKind(r.key, 'nice'), name: r.name, perMonth: r.perMonth, cat: r.cat, inP, added, grpOpts: grpOpts(ids.includes(r.cat) ? r.cat : ''), grpAria: 'Group for ' + r.name, grpCur: ids.includes(r.cat) ? r.cat : '', onGrp: (e) => setMerch(r.key, e.target.value),
        sub: String(r.freq).charAt(0).toUpperCase() + String(r.freq).slice(1) + ' \u00b7 ' + money(r.typical) + ' each' + (r.other ? ' \u00b7 plus ' + r.other + ' other (' + money(r.otherTotal) + ')' : '') + (r.changed ? ' \u00b7 was ' + money(r.changed[0]) + ', now ' + money(r.changed[1]) : '') + ' \u00b7 last ' + STMT.fmtDate(r.last),
        perMonthS: money(r.perMonth), canAdd: !inP && !added, isAdded: added, inPlanTag: inP && !added, inPlanTxt: mpl ? 'In your plan: ' + mpl.label : '', onPlanGo: () => { if (mpl) this.searchGo(mpl.go); },
        onAdd: () => { const pc = ids.includes(r.cat) ? r.cat : fbCat; const amt = Math.round(r.perMonth * 100) / 100; this.updSh({ costs: (this.state.sh.costs || []).concat([{ id: 'n' + Date.now() + Math.floor(Math.random() * 1000), cat: pc, name: r.name, now: amt, ret: amt, kind: (mkind[r.key] === 'must' ? 'must' : 'nice'), freq: 'm' }]) }); this.stmSet({ added: Object.assign({}, st.added, { [r.key]: true }) }); } };
    });
    O.stmRec = rows; O.stmHasRec = rows.length > 0;
    // ---- what the unplanned spending does to the retirement plan
    O.impOn = false; O.impHead = 'Where unplanned spending hits your retirement'; O.impLines = []; O.impTiles = [];
    rows.forEach((x) => { x.hasImp = false; x.impTxt = ''; x.sugTxt = ''; x.hasSug = false; x.sugBg = '#FFE9A8'; });
    try {
      const shp = this.withProps(sh), act = Object.assign({ trimNice: 0, trimMust: 0, payExtra: 0 }, s.scenarios.find((x) => x.id === s.active) || s.scenarios[0]);
      if (shp.mode === 'retired') act.retire = shp.age;
      const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
      const un = rows.filter((x) => !x.inP && !x.added && !x.ign && (ids.indexOf(x.cat) >= 0 || x.cat === 'other'));
      const tot = un.reduce((t, x) => t + x.perMonth, 0), gap = acct === 'all' ? Math.max(0, stt - pt) : 0;
      if (tot >= 1 || gap >= 1) {
        O.impOn = true;
        if (act.tier !== 'mine') O.impLines = ['Your plan is set to a Cosy, Comfy or Fancy week, not "My numbers", so your costs list does not drive it. Pick My numbers on the Goals step and this shows what these charges do to your retirement.'];
        else {
          const plus = (mo, kd) => this.calcC(Object.assign({}, shp, { costs: (shp.costs || []).concat([{ id: 'stm-x', cat: 'ess', name: 'Extra spending', now: mo, ret: mo, kind: kd || 'nice' }]) }), act, false, true);
          const rB = this.calcC(shp, act, false, true), age = (n) => (Math.round(n * 10) / 10);
          const tail = (rP) => rP.earliest !== null && rB.earliest !== null && rP.earliest > rB.earliest + 0.05 ? ' Your earliest retirement age moves from ' + age(rB.earliest) + ' to ' + age(rP.earliest) + '.' : ' Your earliest retirement age stays at ' + age(rB.earliest) + ', and you would still have ' + short(Math.max(0, rP.have - rP.needA)) + ' to spare at ' + rP.ra + '.';
          if (tot >= 1) {
            const rP = plus(tot), dN = rP.needA - rB.needA;
            const worse = (q) => q.earliest !== null && rB.earliest !== null && q.earliest > rB.earliest + 0.05, vt = (q) => worse(q) ? 'Retire at ' + age(q.earliest) + ' instead of ' + age(rB.earliest) : 'Still retire at ' + age(rB.earliest);
            O.impTiles.push({ k: un.length + (un.length === 1 ? ' CHARGE' : ' CHARGES') + ' NOT IN YOUR PLAN', big: money(tot) + ' a month', sub: 'If they carry on in retirement you need about ' + short(dN) + ' more in your pot (' + short(rB.needA) + ' becomes ' + short(rP.needA) + ').', verdict: vt(rP), vbg: worse(rP) ? '#FF9F8F' : '#7ED9B5' });
            O.impWorse = worse;
            un.forEach((x) => { const imp = dN * x.perMonth / tot, must = ['ess', 'home', 'cars', 'kids', 'loans', 'tax'].indexOf(x.cat) >= 0 || mkind[x.key] === 'must'; x.hasImp = true; x.impTxt = 'Needs +' + short(imp) + ' in your pot'; x.sugTxt = must ? 'Looks like a real cost: add it' : imp >= 5000 ? 'Suggest cancelling: saves ' + money(x.perMonth * 12) + ' a year and about ' + short(imp) + ' of pot' : imp >= 1500 ? 'Worth a look: ' + money(x.perMonth * 12) + ' a year' : 'Small: add it, or tap Not a cost'; x.sugBg = must ? '#CFF5E3' : imp >= 5000 ? '#FFD3C9' : '#FFE9A8'; x.hasSug = true; });
            const unM = un.filter((x) => mkind[x.key] === 'must'), unO = un.filter((x) => mkind[x.key] !== 'must'), tM = unM.reduce((t, x) => t + x.perMonth, 0), tO = unO.reduce((t, x) => t + x.perMonth, 0), nMk = un.filter((x) => mkind[x.key]).length, nUn = un.length - nMk;
            if (nMk > 0) {
              const parts = [];
              if (tM >= 1) O.impTiles.push({ k: 'MUST PAY', big: money(tM) + ' a month', sub: 'About ' + short(plus(tM, 'must').needA - rB.needA) + ' more in your pot.', verdict: '', vbg: '' });
              if (tO >= 1) O.impTiles.push({ k: 'COULD DROP', big: money(tO) + ' a month', sub: 'About ' + short(plus(tO, 'nice').needA - rB.needA) + ' more. The easy ones to cancel.', verdict: '', vbg: '' });
            }
          }
          if (gap >= 1 && gap > tot * 1.2) { const rG = plus(gap), wG = rG.earliest !== null && rB.earliest !== null && rG.earliest > rB.earliest + 0.05; O.impTiles.push({ k: 'ALL SPENDING VS YOUR PLAN', big: money(gap) + ' a month more', sub: 'If that is real and carries on you need about ' + short(rG.needA - rB.needA) + ' more.', verdict: wG ? 'Retire at ' + age(rG.earliest) + ' instead of ' + age(rB.earliest) : 'Still retire at ' + age(rB.earliest), vbg: wG ? '#FF9F8F' : '#7ED9B5' }); }
        }
      }
    } catch (e) { O.impOn = false; O.impLines = []; O.impTiles = []; }
    O.impHasTiles = O.impOn && O.impTiles.length > 0; O.impNoteOn = O.impOn && !O.impHasTiles && O.impLines.length > 0;
    const missing = rows.filter((r) => !r.inP && !r.added);
    O.stmRecNote = rows.length ? (missing.length ? missing.length + ' of these do not obviously match a cost in your plan, about ' + money(missing.reduce((x, r) => x + r.perMonth, 0)) + ' a month (' + money(missing.reduce((x, r) => x + r.perMonth * 12, 0)) + ' a year). Cancel the ones you do not use, or add them to your costs.' : 'Everything that repeats already looks like it is in your plan.') : '';
    O.stmFees = a.fees.slice(0, 10).map((f) => ({ date: STMT.fmtDate(f.d), name: f.desc, amt: money(Math.abs(f.amt)) }));
    O.stmHasFees = a.fees.length > 0;
    O.stmFeeNote = a.fees.length ? 'Fees and interest charged: ' + money(a.fees.reduce((x, f) => x + Math.abs(f.amt), 0)) + ' in this statement. Ask the bank to waive them, or switch to an account without them.' : 'No bank fees or interest charges found in this statement.';
    O.stmTop = a.merchants.filter((m) => !['fee', 'tax'].includes(m.cat)).slice(0, 15).map((m) => ({ ...txF(m.key), name: m.name, cat: nameOf(m.cat) || 'Not sorted', n: m.n + (m.n === 1 ? ' time' : ' times'), total: money(m.total) }));
    const catOpts = (cur) => [{ v: '', label: 'Choose...', sel: !cur }].concat(ids.map((c) => ({ v: c, label: nameOf(c), sel: cur === c }))).concat([{ v: 'xfer', label: 'Not spending (ignore)', sel: cur === 'xfer' }]);
    O.stmUns = a.unsorted.slice(0, 25).map((m) => ({ ...txF(m.key), name: m.name, total: money(m.total), n: m.n + (m.n === 1 ? ' time' : ' times'), opts: catOpts(''), cur: '', aria: 'Category for ' + m.name, onCat: (e) => setMerch(m.key, e.target.value) }));
    O.stmHasUns = a.unsorted.length > 0;
    // ---- the Bank check: a short list of things to act on
    const dbt = sh.debts || [], byCost = {};
    rows.forEach((r) => { const m = STMT.matchPlan(r, costs, dbt, sh.merchLinks || {}); if (m && m.kind === 'cost') { const b = byCost[m.cid] || (byCost[m.cid] = { cid: m.cid, bank: 0, names: [], go: m.go }); b.bank += r.perMonth; b.names.push(r.name); } });
    const lowRaw = [];
    Object.keys(byCost).forEach((k) => {
      const b = byCost[k], c = costs.find((x) => String(x.id) === String(b.cid)); if (!c || (c.steps && c.steps.length)) return;
      const plan = Number(c.now) || 0, bank = Math.round(b.bank * 100) / 100;
      if (bank < plan * 1.15 || bank - plan < 15) return;
      const f = plan > 0 ? bank / plan : 1;
      const fix = () => { const cur = this.state.sh.costs || []; this.updSh({ costs: cur.map((x) => (x.id !== c.id ? x : Object.assign({}, x, { now: bank, ret: (Number(x.ret) || 0) > 0 ? Math.round(Number(x.ret) * f * 100) / 100 : x.ret, amt: x.amt ? Math.round(x.amt * f * 100) / 100 : x.amt }))) }); };
      lowRaw.push({ cid: c.id, cat: c.cat, name: c.name, planS: money(plan), bankS: money(bank), diffS: money(bank - plan), names: b.names.slice(0, 3).join(', '), onFix: fix, onGo: () => { this.setState({ bankOpen: false }, () => this.searchGo(b.go)); } });
    });
    const newRows = rows.filter((x) => !x.inP && !x.added && !x.ign);
    const ignN = rows.filter((x) => x.ign && !x.inP).length; O.bkIgnN = ignN; O.bkIgnTxt = ignN + (ignN === 1 ? ' charge is' : ' charges are') + ' hidden as not a cost.'; O.onIgnClear = () => this.updSh({ merchIgnore: {} });
    O.bkRawNew = newRows; O.bkRawLow = lowRaw; O.bkNew = newRows; O.bkLow = lowRaw;
    { const cs = this.stmCards(), dbts = s.sh.debts || [];
      O.ccOn = cs.length > 0;
      O.ccL = cs.map((c) => {
        const i = dbts.findIndex((d) => (c.acct && d.cardAcct === c.acct) || (c.lender && new RegExp('\\b' + c.lender + '\\b', 'i').test(d.name || ''))), pt = (c.plans || []).reduce((x, y) => x + y.bal, 0), nxt = (c.plans || []).slice().sort((a, b) => (a.exp < b.exp ? -1 : 1))[0];
        const MON3 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], spanTxt = (n) => { const y = Math.floor(n / 12), m = n % 12; return (y ? y + (y === 1 ? ' year' : ' years') : '') + (y && m ? ' ' : '') + (m ? m + (m === 1 ? ' month' : ' months') : '') || '0 months'; };
        const ex = (iso) => { const m = String(iso).match(/(\d{4})-(\d{2})/); return m ? MON3[+m[2] - 1] + ' ' + m[1] : ''; };
        const sim = cardSim({ bal: c.bal, rateStd: c.rate, rateExp: c.rateExp != null ? c.rateExp : c.rate, pay: c.paidAvg > 0 ? c.paidAvg : c.minPay, plans: c.plans });
        return { title: (c.lender ? c.lender + ' ' : '') + 'credit card' + (c.acct ? ' ending ' + c.acct : '') + (c.n > 1 ? ' (' + c.n + ' statements)' : ''),
          facts: 'Owes ' + money(c.bal) + (c.limit ? ' of a ' + money(c.limit) + ' limit' : '') + '. Purchases cost ' + c.rate + '% a year' + (c.rateExp != null ? ', and anything left on a plan when it ends costs ' + c.rateExp + '%' : '') + '. You pay about ' + money(c.paidAvg || c.minPay || 0) + ' a month.',
          plansTxt: (c.plans || []).length ? (c.plans.length + ' interest-free plan' + (c.plans.length === 1 ? '' : 's') + ' hold ' + money(pt) + '. The first ends ' + ex(nxt.exp) + ' (' + nxt.n + ', ' + money(nxt.bal) + ').') : 'No interest-free plans on this statement.',
          feeTxt: 'Fees: ' + money(c.feeCardAvg) + ' a month card fee' + (c.feePayAvg > 0 ? ', about ' + money(c.feePayAvg) + ' a month in payment fees' : '') + '.',
          pathTxt: sim.ok ? ('At that payment you clear it in ' + spanTxt(sim.n + 1) + (sim.exposed > 0 ? ', but ' + money(sim.exposed) + ' would still be on a plan when it ends and cost ' + (c.rateExp != null ? c.rateExp : c.rate) + '%.' : ', before any plan ends, so the interest is ' + (sim.I < 5 ? 'next to nothing' : 'only about ' + money(sim.I) + ' in total') + '.')) : 'At that payment the card never clears.',
          minTxt: (() => { const mp = Number(c.minPay) || 0; if (!(mp > 0) || mp >= (c.paidAvg || 0) || !(c.plans || []).length) return ''; const s2 = cardSim({ bal: c.bal, rateStd: c.rate, rateExp: c.rateExp != null ? c.rateExp : c.rate, pay: mp, plans: c.plans }); return s2.ok && s2.exposed > 0 ? 'Paying only the minimum (' + money(mp) + ') leaves ' + money(s2.exposed) + ' on plans when they end, charged at ' + (c.rateExp != null ? c.rateExp : c.rate) + '%.' : ''; })(),
          btn: i >= 0 ? 'Update "' + dbts[i].name + '"' : 'Add as a loan', onUse: () => this.useCard(c) };
      });
    }
    const nm = st.names || [];
    { const open = !!s.bkSrchOn, q = String(s.bkQ || '').trim(), toks = q.toLowerCase().split(/\s+/).filter(Boolean), num = (x) => { const v = parseFloat(String(x).replace(/[$,]/g, '')); return isFinite(v) ? v : null; };
      const test = (t, tk) => { const A = Math.abs(Number(t.amt) || 0), D = String(t.desc || '').toLowerCase() + ' ' + String(t.src || '').toLowerCase(); let m;
        if ((m = /^>=?\$?([\d,.]+)$/.exec(tk))) return A >= num(m[1]); if ((m = /^<=?\$?([\d,.]+)$/.exec(tk))) return A <= num(m[1]);
        if ((m = /^\$?([\d,.]+)-\$?([\d,.]+)$/.exec(tk))) { const lo = Math.min(num(m[1]), num(m[2])), hi = Math.max(num(m[1]), num(m[2])); return A >= lo && A <= hi; }
        if (/^\$?\d[\d,]*(\.\d+)?$/.test(tk)) { const n = num(tk); return Math.abs(A - n) < 0.005 || D.indexOf(tk.replace(/^\$/, '')) >= 0; }
        return D.indexOf(tk) >= 0; };
      O.bkSrchOpen = open; O.bkSrchDisp = open ? 'flex' : 'none'; O.bkSrchAria = open ? 'Hide the transaction search' : 'Search your transactions';
      O.onBkSrch = () => { this.setState({ bkSrchOn: !open }); if (!open) setTimeout(() => { const i = document.getElementById('bkq'); if (i) { try { i.focus(); } catch (x) { /* ignore */ } } }, 120); };
      O.onBkQ = (e) => { const v = e.target.value; if (this._bkT) clearTimeout(this._bkT); this._bkT = setTimeout(() => this.setState({ bkQ: v }), 200); };
      O.onBkSrchClr = () => { const i = document.getElementById('bkq'); if (i) i.value = ''; this.setState({ bkQ: '' }); };
      if (open && toks.length) {
        const hits = st.txns.filter((t) => toks.every((tk) => test(t, tk))).sort((x, y) => y.d - x.d), out = hits.reduce((t, x) => t + (Number(x.amt) < 0 ? -Number(x.amt) : 0), 0), inn = hits.reduce((t, x) => t + (Number(x.amt) > 0 ? Number(x.amt) : 0), 0);
        O.bkSrchHas = true;
        O.bkSrchInfo = hits.length ? hits.length + (hits.length === 1 ? ' match' : ' matches') + (hits.length > 150 ? ' (showing the newest 150)' : '') + (out > 0 ? ' · ' + money(out) + ' out' : '') + (inn > 0 ? ' · ' + money(inn) + ' in' : '') : 'No matches. Try part of a name, or an amount like 24.99, >200, or 50-100.';
        O.bkSrchRows = hits.slice(0, 150).map((t) => ({ date: STMT.fmtDate(t.d), desc: String(t.desc || '').slice(0, 70), acct: t.src || '', amt: (Number(t.amt) < 0 ? '-' : '+') + money(Math.abs(Number(t.amt) || 0)), col: Number(t.amt) < 0 ? '#1B2340' : '#1E7B4F' }));
      } else O.bkSrchInfo = open ? 'Type a name or an amount. Use spaces to combine, for example: coles >50. Amounts: 24.99, >200, <20, 50-100.' : '';
    }
    O.bkFiles = nm.length + (nm.length === 1 ? ' statement' : ' statements') + ' read'; O.bkFileNames = nm.join(', ');
    const kTot = (f) => newRows.filter(f).reduce((t, x) => t + x.perMonth, 0);
    O.bkKindNote = newRows.length ? 'Tap Must if you have to pay it, Nice if you could drop it. Unmarked count as nice.' : '';
    O.bkLinks = rows.filter((x) => mlinks[x.key] && x.inP).map((x) => ({ name: x.name, to: (x.inPlanTxt || '').replace('In your plan: ', '') || 'a cost', onUnlink: () => setLink(x.key, '') })); O.bkHasLinks = O.bkLinks.length > 0;
    const newTot = newRows.reduce((t, x) => t + x.perMonth, 0);
    O.bkNewNote = newRows.length ? newRows.length + ' repeat charge' + (newRows.length === 1 ? '' : 's') + ' that are not in your plan, about ' + money(newTot) + ' a month (' + money(newTot * 12) + ' a year). Add the ones you keep and cancel the rest.' : '';
    const okN = rows.filter((x) => x.inP || x.added).length;
    O.bkMatchedNote = okN ? okN + ' repeat charge' + (okN === 1 ? '' : 's') + ' already match your plan.' : '';
    O.bkNoNew = newRows.length === 0; O.bkNoLow = lowRaw.length === 0; O.bkNoSort = a.unsorted.length === 0;
    const H = this._stmC.h;
    const def = [['health', 'Health', 0], ['new', 'To add', newRows.length], ['low', 'Too low', lowRaw.length], ['fees', 'Fees', a.fees.length], ['sort', 'To sort', a.unsorted.length], ['cmp', 'Totals', 0]];
    const want = (s.bankTab && def.some((t) => t[0] === s.bankTab)) ? s.bankTab : 'health';
    O.bkTabs = def.map((t) => ({ label: t[1], n: t[2], showN: t[2] > 0, pressed: want === t[0], bg: want === t[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setState({ bankTab: t[0] }) }));
    // ---- three ways to work: a four-step check-up, one card at a time, or flagged in place on the costs
    const bMode = s.bankMode === 'cards' || s.bankMode === 'place' ? s.bankMode : 'check', bStep = Math.max(0, Math.min(3, s.bkStep | 0));
    const skipK = Array.isArray(s.bkSkip) ? s.bkSkip : [], cardQ = newRows.filter((x) => skipK.indexOf(x.key) < 0);
    let w2 = want;
    if (bMode === 'check') w2 = bStep < 2 ? '' : bStep === 3 ? 'health' : (want === 'health' || want === 'cmp' ? 'new' : want);
    else if (bMode === 'cards') w2 = cardQ.length ? '' : 'health';
    else w2 = 'health';
    const tabDef = bMode === 'check' && bStep === 2 ? def.filter((t) => t[0] !== 'health' && t[0] !== 'cmp') : [];
    O.bkTabs = tabDef.map((t) => ({ label: t[1], n: t[2], showN: t[2] > 0, pressed: w2 === t[0], bg: w2 === t[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setState({ bankTab: t[0] }) }));
    O.bkTabsOn = tabDef.length > 0;
    O.bkIsHealth = w2 === 'health'; O.bkIsNew = w2 === 'new'; O.bkIsLow = w2 === 'low'; O.bkIsFees = w2 === 'fees'; O.bkIsSort = w2 === 'sort'; O.bkIsCmp = w2 === 'cmp';
    const showImp = (bMode === 'check' && bStep === 3) || bMode === 'place' || (bMode === 'cards' && !cardQ.length);
    O.impHasTiles = O.impHasTiles && showImp; O.impNoteOn = O.impNoteOn && showImp;
    O.mCheck = bMode === 'check'; O.mCards = bMode === 'cards'; O.mPlace = bMode === 'place';
    O.bkModes = [['check', 'Check-up', '4 easy steps'], ['cards', 'Quick sort', 'one card at a time'], ['place', 'In place', 'flagged on your costs']].map((m) => ({ id: m[0], label: m[1], sub: m[2], on: bMode === m[0], bg: bMode === m[0] ? '#FFC93C' : '#FFFFFF', shadow: bMode === m[0] ? '3px 3px 0 #1B2340' : 'none', onClick: () => this.setState({ bankMode: m[0], bkStep: O.stmHas ? 1 : 0, bkSkip: [] }, () => this.saveUi()) }));
    O.ckOn = bMode === 'check';
    O.ckSteps = ['Add', 'Found', 'Sort', 'Result'].map((l, i) => ({ n: i + 1, label: l, bg: bStep === i ? '#FFC93C' : i < bStep ? '#CFF5E3' : '#FFFFFF', cur: bStep === i ? 'step' : 'false', onClick: () => { if (i === 0 || O.stmHas) this.setState({ bkStep: i }); } }));
    O.bkSrcOn = bMode !== 'check' || bStep === 0;
    O.ckNavOn = bMode === 'check' && O.stmHas; O.ckBackOn = bStep > 0; O.ckNextOn = bStep < 3;
    O.ckNextTxt = ['Read them: next', 'Sort them: next', 'See the result: next'][bStep] || 'Next';
    O.onCkBack = () => this.setState({ bkStep: Math.max(0, bStep - 1) }); O.onCkNext = () => this.setState({ bkStep: Math.min(3, bStep + 1) });
    O.ckTilesOn = bMode === 'check' && bStep === 1;
    const mkT = (big, label, bg, tab) => ({ big: String(big), label, bg, onClick: () => this.setState({ bkStep: 2, bankTab: tab }) });
    O.ckTiles = [mkT(newRows.length, 'repeat charges not in your plan', '#FFC93C', 'new'), mkT(lowRaw.length, 'costs set too low', '#FFD3C9', 'low'), mkT(a.fees.length, 'bank fees', '#E6E9FF', 'fees'), mkT(a.unsorted.length, 'lines to sort', '#CFF5E3', 'sort')];
    // sources and the PayPal nudge
    const srcMap = {}; (st.txns || []).forEach((x) => { const k = x.src || 'Statement'; srcMap[k] = (srcMap[k] || 0) + 1; });
    O.bkSrcs = Object.keys(srcMap).map((k) => ({ name: k, n: srcMap[k].toLocaleString('en-AU') + ' lines' }));
    O.bkSrcsOn = O.bkSrcs.length > 0 && O.bkSrcOn;
    const ppB = (st.txns || []).filter((x) => !x.pp && x.amt < 0 && /PAYPAL/i.test(x.desc)), ppN = (st.txns || []).filter((x) => x.pp).length;
    O.ppNudgeOn = ppB.length >= 3 && ppN === 0 && O.bkSrcOn;
    O.ppNudgeTxt = 'Your bank shows ' + ppB.length + ' PayPal payments (about ' + money(ppB.reduce((t, x) => t - x.amt, 0)) + ') with no detail on what they were. Add your PayPal activity file and we will show the real merchants.';
    O.ppHint = 'In PayPal: Activity, then Statements or Reports, then Custom, and download the activity as a CSV.';
    O.ppDoneOn = ppN > 0 && O.bkSrcOn; O.ppDoneTxt = 'PayPal activity added: ' + ppN + ' payments now show the real merchant instead of just PayPal.';
    // one card at a time
    const cancelM = sh.merchCancel || {};
    const cancelNow = (k, nm, pm) => {
      const st0 = this.state.sh, ac = st0.actions || [], key = 'm:' + k, ex = ac.find((a) => a.key === key);
      const nacts = ex ? ac.map((a) => a.key === key ? Object.assign({}, a, { kind: 'cut' }) : a) : ac.concat([{ id: 'a' + Date.now() + Math.floor(Math.random() * 1000), key, src: 'bank', kind: 'cut', title: nm || 'Charge', why: 'Cancelled from your bank check', perMonth: Math.round((Number(pm) || 0) * 100) / 100, owner: st0.who === 'couple' ? 'both' : '', done: false, note: '', applied: false }]);
      this.updSh({ merchIgnore: Object.assign({}, st0.merchIgnore || {}, { [k]: true }), merchCancel: Object.assign({}, st0.merchCancel || {}, { [k]: true }), actions: nacts });
    };
    O.cardsOn = bMode === 'cards' && O.stmHas; O.cardsHas = cardQ.length > 0; O.cardsDone = !O.cardsHas;
    O.bkCardL = cardQ.length ? [Object.assign({}, cardQ[0], { txShort: (cardQ[0].tx || []).slice(0, 5), onCancel: () => cancelNow(cardQ[0].key, cardQ[0].name, cardQ[0].perMonth), onSkip: () => this.setState({ bkSkip: skipK.concat([cardQ[0].key]) }) })] : [];
    O.cardsLeftTxt = cardQ.length + (cardQ.length === 1 ? ' charge' : ' charges') + ' to decide';
    const skippedN = newRows.length - cardQ.length;
    O.cardsSkipOn = skippedN > 0 && !O.cardsHas; O.cardsSkipTxt = skippedN + ' skipped for later.'; O.onCardsRestore = () => this.setState({ bkSkip: [] });
    O.cardsAllClear = !O.cardsHas && skippedN === 0;
    const cRows = rows.filter((x) => cancelM[x.key]);
    O.cancelRows = cRows.map((x) => ({ name: x.name, yearS: money(x.perMonth * 12), onUndo: () => { const mi = Object.assign({}, this.state.sh.merchIgnore || {}), mc = Object.assign({}, this.state.sh.merchCancel || {}); delete mi[x.key]; delete mc[x.key]; this.updSh({ merchIgnore: mi, merchCancel: mc, actions: (this.state.sh.actions || []).filter((a) => a.key !== 'm:' + x.key) }); } }));
    O.cancelOn = cRows.length > 0; O.cancelNote = 'To cancel: ' + cRows.length + ' charge' + (cRows.length === 1 ? '' : 's') + ', about ' + money(cRows.reduce((t, x) => t + x.perMonth * 12, 0)) + ' a year back in your pocket.';
    // in place
    O.placeOn = bMode === 'place' && O.stmHas;
    O.placeTxt = newRows.length + ' charge' + (newRows.length === 1 ? '' : 's') + ' not in your plan and ' + lowRaw.length + ' cost' + (lowRaw.length === 1 ? '' : 's') + ' set too low are flagged on your cost groups.';
    O.onPlaceGo = () => { this.setState({ bankOpen: false }); this.goStep(6); };
    if (H) {
      const COL = { good: '#C9F0D3', watch: '#FFE9A8', bad: '#FFD3C9' };
      O.hlOn = true; O.hlHead = H.headline; O.hlBg = COL[H.level];
      O.hlSub = 'From ' + a.count.toLocaleString('en-AU') + ' transactions over ' + Math.round(a.months * 10) / 10 + ' months. You spend about ' + money(a.spendMonthly) + ' a month' + (pt > 0 ? '. Your whole plan allows ' + money(pt) + ' a month across every account' : '') + '.';
      O.hlPlanNote = pt > 0 && stt > pt * 1.1 ? 'The statements show ' + money(stt - pt) + ' a month more than your plan allows. That is about ' + money((stt - pt) * 12) + ' a year you have not planned for.' : '';
      const mx = Math.max.apply(null, H.series.map((x) => x.v).concat([1]));
      O.hlBars = H.series.map((x) => ({ label: x.label, h: Math.max(4, Math.round(x.v / mx * 70)), tip: x.label + ': ' + money(x.v) + (x.partial ? ' (part month)' : ''), bg: x.partial ? '#C9CFE8' : (H.avgFull && x.v > H.avgFull * 1.25 ? '#FF7A66' : '#4B63D6') }));
      O.hlMsgs = H.msgs.map((m) => ({ title: m.title, body: m.body, bg: COL[m.lvl], dot: m.lvl === 'bad' ? '#E4452C' : m.lvl === 'watch' ? '#F2A900' : '#2E9E5B', hasAct: !!m.act, act: m.act, onAct: () => this.setState({ bankMode: 'check', bkStep: 2, bankTab: m.go || 'new' }) }));
    }
    // ---- ONE simple list: every organisation on your statements, with repeating vs one-off, key flags and what is missing from your plan
    {
      const recBy = {}; a.rec.forEach((r) => { recBy[r.key] = r; });
      const cap = (x) => String(x).charAt(0).toUpperCase() + String(x).slice(1);
      const all = a.merchants.filter((m) => ['xfer', 'save', 'inc', 'ref'].indexOf(m.cat) < 0).map((m) => {
        const r = recBy[m.key], rep = !!r, isFee = m.cat === 'fee', perMonth = rep ? r.perMonth : m.total / a.months;
        const mpl = STMT.matchPlan({ key: m.key, name: m.name, perMonth }, costs, dbt, mlinks), added = !!st.added[m.key], ign = !!ignM[m.key], inP = !!mpl || added;
        const st0 = cancelM[m.key] ? 'cancel' : isFee ? 'fee' : ign ? 'ign' : inP ? 'plan' : 'miss';
        return { m, r, rep, isFee, perMonth, mpl, added, ign, inP, st0 };
      });
      const missL = all.filter((x) => x.st0 === 'miss'), missT = missL.reduce((t, x) => t + x.perMonth, 0), feeT = a.fees.reduce((t, f) => t + Math.abs(f.amt), 0);
      const filt0 = s.bkFilt && ['all', 'rep', 'one', 'miss', 'fee', 'cancel'].indexOf(s.bkFilt) >= 0 ? s.bkFilt : (missL.length ? 'miss' : 'all');
      const defs = [['miss', 'Missing from plan', (x) => x.st0 === 'miss'], ['rep', 'Repeating', (x) => x.rep], ['one', 'One-off', (x) => !x.rep && !x.isFee], ['fee', 'Fees', (x) => x.isFee], ['cancel', 'Cancelled', (x) => x.st0 === 'cancel'], ['all', 'Everything', () => true]];
      O.grpFilters = defs.filter((d) => d[0] !== 'cancel' || all.some(d[2])).map((d) => { const n = all.filter(d[2]).length; return { label: d[1], n, on: filt0 === d[0], bg: filt0 === d[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setState({ bkFilt: d[0], bkMore: false }) }; });
      const cur = defs.find((d) => d[0] === filt0), shown = all.filter(cur[2]).sort((x, y) => y.m.total - x.m.total), lim = s.bkMore ? 400 : 25;
      O.grpEmpty = shown.length === 0; O.grpEmptyTxt = filt0 === 'miss' ? 'Nothing missing: every group on your statements is already in your plan, cancelled, or marked as not a cost.' : filt0 === 'fee' ? 'No bank fees or interest found.' : 'Nothing here.';
      O.grpMoreOn = shown.length > lim; O.grpMoreTxt = 'Show all ' + shown.length; O.onGrpMore = () => this.setState({ bkMore: true });
      O.grpRows = shown.slice(0, lim).map((x) => {
        const m = x.m, r = x.r, tf = txF(m.key), up = !!(r && r.changed && r.changed[1] > r.changed[0] * 1.03);
        const setIg = () => { setIgn(m.key, !x.ign); };
        return { ...tf, key: m.key, name: m.name,
          repTxt: x.rep ? cap(r.freq) + ' \u00b7 ' + money(r.typical) + ' each' : x.isFee ? 'Bank fee' : m.n === 1 ? 'One-off' : 'Not regular \u00b7 ' + m.n + ' payments',
          repBg: x.rep ? '#E6E9FF' : x.isFee ? '#FFD3C9' : '#F1EFE6',
          stTxt: x.st0 === 'cancel' ? 'Cancelled: saves ' + money(x.perMonth * 12) + ' a year' : x.st0 === 'fee' ? 'Ask to have it waived' : x.st0 === 'ign' ? 'Not a cost' : x.added ? 'Added to your costs' : x.mpl ? 'In your plan: ' + x.mpl.label : 'Not in your plan', stBg: x.st0 === 'plan' || x.st0 === 'cancel' ? '#CFF5E3' : x.st0 === 'miss' ? '#FFE9A8' : x.st0 === 'fee' ? '#FFD3C9' : '#F1EFE6',
          hasPrice: up, priceTxt: up ? 'Price up: ' + money(r.changed[0]) + ' to ' + money(r.changed[1]) : '',
          perMo: money(x.perMonth), sub: money(m.total) + ' over ' + (Math.round(a.months * 10) / 10) + ' months' + (x.rep ? '' : ', averaged'),
          catCur: ids.indexOf(m.cat) >= 0 || m.cat === 'xfer' ? m.cat : '', catOpts: grpOpts(ids.indexOf(m.cat) >= 0 ? m.cat : ''), aria: 'Group for ' + m.name, onCat: (e) => setMerch(m.key, e.target.value),
          isMiss: x.st0 === 'miss', isPlan: x.st0 === 'plan', isUndo: x.st0 === 'cancel' || x.st0 === 'ign', undoTxt: x.st0 === 'cancel' ? 'Undo cancelled' : 'Count it again',
          onAdd: () => { const pc = ids.includes(m.cat) ? m.cat : fbCat, amt = Math.round(x.perMonth * 100) / 100; this.updSh({ costs: (this.state.sh.costs || []).concat([{ id: 'n' + Date.now() + Math.floor(Math.random() * 1000), cat: pc, name: m.name, now: amt, ret: amt, kind: mkind[m.key] === 'must' ? 'must' : 'nice', freq: 'm' }]) }); this.stmSet({ added: Object.assign({}, this.state.stm.added, { [m.key]: true }) }); },
          inPlanOn: !!x.mpl && !x.added, onPlanGo: () => { if (x.mpl) this.setState({ bankOpen: false }, () => this.searchGo(x.mpl.go)); },
          onCancel: () => cancelNow(m.key, m.name, x.perMonth), onIgn: () => setIgn(m.key, true),
          onUndo: () => { if (x.st0 === 'cancel') { const mi = Object.assign({}, this.state.sh.merchIgnore || {}), mc = Object.assign({}, this.state.sh.merchCancel || {}); delete mi[m.key]; delete mc[m.key]; this.updSh({ merchIgnore: mi, merchCancel: mc, actions: (this.state.sh.actions || []).filter((q) => q.key !== 'm:' + m.key) }); } else setIgn(m.key, false); },
          onLinkOpen: () => { this.setState({ bkLink: m.key, bkLQ: '' }); setTimeout(() => { const i = document.getElementById('bklq'); if (i) { i.value = ''; try { i.focus(); } catch (e2) { /* ignore */ } } }, 120); } };
      });
      // the smart "already covered by" picker: one search panel for the whole list
      { const lk = s.bkLink, g0 = lk ? all.find((x) => x.m.key === lk) : null;
        O.lkDisp = g0 ? 'flex' : 'none'; O.onLkClose = () => this.setState({ bkLink: '' });
        O.onLkQ = (e) => { const v = e.target.value; if (this._lkT) clearTimeout(this._lkT); this._lkT = setTimeout(() => this.setState({ bkLQ: v }), 120); };
        if (g0) {
          const q = String(s.bkLQ || '').trim().toLowerCase().split(/\s+/).filter(Boolean), curL = String(mlinks[lk] || '');
          const toks = String(g0.m.name).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
          const cand = costs.filter((c) => !c.ro).map((c) => ({ v: 'c:' + c.id, name: c.name, sub: nameOf(c.cat) || 'Cost', amt: Number(c.now) || 0 })).concat((sh.debts || []).map((d) => ({ v: 'd:' + d.id, name: d.name, sub: 'Loan', amt: Number(d.pay) || 0 })));
          const sc = (c) => { const hay = (c.name + ' ' + c.sub + ' ' + Math.round(c.amt)).toLowerCase(); if (q.length && !q.every((w) => hay.indexOf(w) >= 0)) return -1; let v = 0; toks.forEach((w) => { if (hay.indexOf(w) >= 0) v += 3; }); if (g0.perMonth > 0 && c.amt > 0) v += Math.max(0, 2 - Math.abs(c.amt - g0.perMonth) / Math.max(5, g0.perMonth)); return v; };
          const res = cand.map((c) => ({ c, v: sc(c) })).filter((r) => r.v >= 0).sort((p1, p2) => p2.v - p1.v || String(p1.c.name).localeCompare(String(p2.c.name))).slice(0, 40);
          O.lkTitle = 'Which cost or loan covers ' + g0.m.name + '?'; O.lkHasCur = !!curL;
          O.lkInfo = q.length ? (res.length ? res.length + (res.length === 1 ? ' match' : ' matches') : 'No matches. Try part of a name, or an amount.') : 'Best guesses first. Type to search all ' + cand.length + '.';
          O.lkRows = res.map((r) => ({ name: r.c.name, sub: r.c.sub, amt: r.c.amt > 0 ? money(r.c.amt) : '', bg: curL === r.c.v ? '#CFF5E3' : '#FFFDF6', onPick: () => { setLink(lk, r.c.v); this.setState({ bkLink: '' }); } }));
          O.onLkClear = () => { setLink(lk, ''); this.setState({ bkLink: '' }); };
        }
      }
      const kt = [], goF = (f) => () => this.setState({ bkFilt: f, bkMore: false });
      if (missL.length) kt.push({ txt: missL.length + (missL.length === 1 ? ' group is' : ' groups are') + ' missing from your plan: about ' + money(missT) + ' a month (' + money(missT * 12) + ' a year).', dot: '#F2A900', bg: '#FFF1C2', go: 'Show them', onClick: goF('miss') });
      if (a.fees.length) kt.push({ txt: 'Fees and interest charged: ' + money(feeT) + '. Ask the bank to waive them, or move to an account without them.', dot: '#E4452C', bg: '#FFD3C9', go: 'Show fees', onClick: goF('fee') });
      const ups = all.filter((x) => x.r && x.r.changed && x.r.changed[1] > x.r.changed[0] * 1.03);
      if (ups.length) kt.push({ txt: ups.length + (ups.length === 1 ? ' repeat charge has' : ' repeat charges have') + ' gone up in price: ' + ups.slice(0, 3).map((x) => x.m.name).join(', ') + '.', dot: '#E4452C', bg: '#FFE3DB', go: 'Show repeating', onClick: goF('rep') });
      if (!kt.length) kt.push({ txt: 'Nothing needs fixing: your statements line up with your plan.', dot: '#2E9E5B', bg: '#E6F6EE', go: '', onClick: () => {} });
      O.keyL = kt; O.keyOn = true;
    }
    O.impHasTiles = O.impOn && O.impTiles.length > 0; O.impNoteOn = O.impOn && !O.impHasTiles && O.impLines.length > 0;
    const nAct = newRows.length + lowRaw.length;
    O.bkBar = nm.length + (nm.length === 1 ? ' statement' : ' statements') + ' read (' + a.count + ' transactions). ' + (nAct ? newRows.length + ' not in your plan, ' + lowRaw.length + ' too low.' : 'Nothing needs fixing.');
    return O;
  }
  // Everything you can enter or choose is in the backup, including which scenarios go in the accountant pack and which are hidden on the chart
  payload() { const s = this.state, o = { v: 1, sh: s.bsh || s.sh, scenarios: s.scenarios, active: s.active, nextId: s.nextId, done: s.done }, vw = {}; if (Array.isArray(s.packSel)) vw.packSel = s.packSel; if (s.ovHide && Object.keys(s.ovHide).length) vw.ovHide = s.ovHide; if (s.hopt && Object.keys(s.hopt).length) vw.hopt = s.hopt; if (Object.keys(vw).length) o.view = vw; return o; }
  viewPrefs(p) { const v = (p && p.view) || {}; return { packSel: Array.isArray(v.packSel) ? v.packSel : null, ovHide: v.ovHide && typeof v.ovHide === 'object' ? v.ovHide : {}, hopt: v.hopt && typeof v.hopt === 'object' ? v.hopt : null }; }
  persist() {
    try {
      const uj = JSON.stringify(this.payload());
      if (this._lastJ === undefined) this._lastJ = uj;
      else if (uj !== this._lastJ) { const tn = Date.now(); if (tn - (this._chgT || 0) > 1500) this._undo = (this._undo || []).concat([this._lastJ]).slice(-40); this._chgT = tn; this._lastJ = uj; this._redo = []; }
      window.localStorage.setItem(planKeyOf(readPlans().active), uj);
      const at = new Date().toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' });
      if (this.state.storage !== 'ok' || this.state.savedAt !== at) this.setState({ storage: 'ok', savedMs: Date.now(), savedAt: at });
    } catch (e) { if (this.state.storage !== 'blocked') this.setState({ storage: 'blocked' }); }
  }
  // ---- several plans: switching reloads the page so everything starts clean from that plan's own saved data
  planSwitch(id) { this.persist(); const m = readPlans(); if (!m.list.some((x) => x.id === id)) return; m.active = id; writePlans(m); try { window.location.reload(); } catch (e) { /* ignore */ } }
  planNew(name, copy) {
    this.persist(); const m = readPlans(), id = 'p' + Date.now().toString(36), nm = String(name || '').trim().slice(0, 40) || ('Plan ' + (m.list.length + 1));
    m.list.push(copy ? { id, name: nm } : { id, name: nm, fresh: true });
    if (copy) { try { window.localStorage.setItem(planKeyOf(id), JSON.stringify(this.payload())); } catch (e) { /* ignore */ } writePlans(m); this.setState({ planNewName: '', planTick: Date.now(), msg: 'Copied into "' + nm + '". Tap Open to switch to it.' }); }
    else { m.active = id; writePlans(m); try { window.location.reload(); } catch (e) { /* ignore */ } }
  }
  planRename(id, name) { const m = readPlans(); m.list = m.list.map((x) => x.id === id ? Object.assign({}, x, { name: String(name || '').trim().slice(0, 40) || x.name }) : x); writePlans(m); this.setState({ planTick: Date.now() }); }
  planDelete(id) { const m = readPlans(); if (m.list.length < 2 || m.active === id) return; m.list = m.list.filter((x) => x.id !== id); writePlans(m); try { window.localStorage.removeItem(planKeyOf(id)); } catch (e) { /* ignore */ } this.setState({ planTick: Date.now() }); }
  stepHist(dir) {
    const from = dir === 'undo' ? (this._undo || []) : (this._redo || []); if (!from.length) return;
    const j = from[from.length - 1], cur = this._lastJ;
    try {
      const p = JSON.parse(j);
      const a = p.scenarios.some((x) => x.id === p.active) ? p.active : p.scenarios[0].id;
      const scn = this.normScen(p.scenarios), vw = this.viewOf(Object.assign({}, this.freshState().sh, p.sh), scn, a);
      const rest = from.slice(0, -1), other = ((dir === 'undo' ? this._redo : this._undo) || []).concat(cur === undefined ? [] : [cur]).slice(-40);
      if (dir === 'undo') { this._undo = rest; this._redo = other; } else { this._redo = rest; this._undo = other; }
      this._lastJ = j; this._chgT = 0;
      this.setState({ sh: vw.sh, bsh: vw.bsh, scenarios: scn, active: a, nextId: p.nextId || 100, done: p.done || {}, packSel: this.viewPrefs(p).packSel, ovHide: this.viewPrefs(p).ovHide, hopt: this.viewPrefs(p).hopt, acctMsg: dir === 'undo' ? 'Undid your last change.' : 'Redid it.' }, () => this.persist());
    } catch (e) { this.setState({ acctMsg: 'Could not do that one.' }); }
  }
  undo() { this.stepHist('undo'); }
  redo() { this.stepHist('redo'); }
  // Every scenario follows the baseline for each setting it has not changed itself. `own` lists what it overrides.
  normScen(list) {
    if (!Array.isArray(list) || list.length < 2) return list;
    const base = list[0], skip = { id: 1, name: 1, mods: 1, ov: 1, sync: 1, own: 1, desc: 1 };
    const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    let changed = false;
    const out = list.map((x, i) => {
      if (i === 0 || !x) return x;
      let nx = x;
      if (!x.sync) { const own = {}; Object.keys(x).forEach((k) => { if (!skip[k] && !eq(x[k], base[k])) own[k] = true; }); nx = Object.assign({}, x, { sync: true, own }); changed = true; }
      const own = nx.own || {}, up = {};
      Object.keys(base).forEach((k) => { if (!skip[k] && !own[k] && !eq(nx[k], base[k])) up[k] = base[k]; });
      if (Object.keys(up).length) { nx = Object.assign({}, nx, up); changed = true; }
      return nx;
    });
    return changed ? out : list;
  }
  // What you see (state.sh) is the baseline plus the open what-if's own changes (its "ov").
  // The real baseline is kept safe in state.bsh while a what-if is open, so editing a what-if can never change it.
  viewOf(truth, scen, active) {
    truth = rollDebts(migrateVeh(truth));
    const a = scen.find((x) => x.id === active) || scen[0];
    return a.id === scen[0].id ? { sh: truth, bsh: null } : { sh: Object.assign({}, truth, a.ov || {}), bsh: truth };
  }
  set(patch) {
    const s = this.state; patch = patch || {};
    if (patch.active !== undefined && patch.active !== s.active) this.bumpUse(patch.active);
    // Facts about the household, not about one scenario: these always change the baseline itself
    const GL = { who: 1, age: 1, age2: 1, nameA: 1, nameB: 1, mode: 1, accounts: 1, cats: 1, merchCats: 1, merchLinks: 1, merchKind: 1, ideasDone: 1, ideaNotes: 1, actions: 1, insur: 1, saveLeft: 1, crashOn: 1, crashPct: 1, crashYear: 1, crashRec: 1 };
    let scen = patch.scenarios ? this.normScen(patch.scenarios) : s.scenarios;
    const active = patch.active !== undefined ? patch.active : s.active;
    let truth = patch.baseSh ? patch.baseSh : (s.bsh || s.sh);
    if (patch.sh && !patch.baseSh) {
      if (s.bsh && s.active !== s.scenarios[0].id) {
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const ov = Object.assign({}, (scen.find((x) => x.id === s.active) || {}).ov || {}), nt = Object.assign({}, truth);
        Object.keys(patch.sh).forEach((k) => {
          if (GL[k]) { if (!same(patch.sh[k], truth[k])) nt[k] = patch.sh[k]; delete ov[k]; }
          else if (!same(patch.sh[k], truth[k])) ov[k] = patch.sh[k]; else delete ov[k];
        });
        truth = nt; scen = scen.map((x) => x.id === s.active ? Object.assign({}, x, { ov }) : x);
      } else truth = patch.sh;
    }
    const v = this.viewOf(truth, scen, active);
    const out = Object.assign({}, patch, { scenarios: scen, sh: v.sh, bsh: v.bsh }); delete out.baseSh;
    this.setState(out, () => this.persist());
  }
  updSh(patch) { this.set({ sh: Object.assign({}, this.state.sh, patch) }); }
  // ---- the action register: one list that bank findings, cost lines and quests all feed
  flagBtns(def, kinds) {
    const cur = ((this.state.sh.actions || []).find((a) => a.key === def.key) || {}).kind;
    const K = { cut: ['Cut', '#E4452C', '#fff'], trim: ['Trim', '#1F8A8A', '#fff'], do: ['Do', '#F2A900', '#1B2340'], ask: ['Ask', '#4A5FD6', '#fff'], decide: ['Decide', '#7A4FD6', '#fff'] };
    const H = { cut: ['Drop it', 'Drops the whole cost from your plan, so you can see what you would save.', '#F7A99B'], trim: ['Spend less', 'Lowers it to an amount you aim for. You choose the number.', '#9ED8C9'], do: ['I will do it', 'Goes on your action list as something you will do yourself.', '#FFC83D'], ask: ['I need an answer', 'Goes on your list as a question for someone: your accountant, an adviser or your partner.', '#8EC5FF'], decide: ['We need to choose', 'Goes on your list as a choice still to make, together if there are two of you.', '#C9B8F2'] };
    return kinds.map((k) => ({ k, short: H[k][0], h: H[k][1], t: K[k][0], pc: H[k][2], label: K[k][0], on: cur === k, bg: cur === k ? K[k][1] : '#fff', fg: cur === k ? K[k][2] : '#1B2340', aria: (cur === k ? 'Remove the ' + K[k][0] + ' flag from ' : 'Flag as ' + K[k][0] + ': ') + def.title, click: () => this.actFlag(def, k) }));
  }
  // what a Cut or Trim on a cost line saves: Cut drops the whole line, Trim drops it to the amount you aim for
  // tap the badge on a cost row to step through: no flag, Cut, Trim, Do, Ask, back to none
  flagCycle(def) {
    const ex = (this.state.sh.actions || []).find((a) => a.key === def.key), order = ['', 'cut', 'trim', 'do', 'ask'], nx = order[(order.indexOf(ex ? ex.kind : '') + 1 + order.length) % order.length];
    if (!nx) { if (ex) this.actRemove(ex.id); return; }
    this.actFlag(def, nx);
  }
  trimFor(c, kind, target) {
    const now = Number(c.now) || 0, ret = Number(c.ret) || 0;
    if (kind !== 'trim') return { perMonth: now, retMonth: ret, target: undefined };
    const t = Math.max(0, Math.min(now, Math.round((target === undefined || target === null || target === '' ? now / 2 : Number(target) || 0) * 100) / 100));
    return { perMonth: Math.round((now - t) * 100) / 100, retMonth: now > 0 ? Math.round(ret * (now - t) / now * 100) / 100 : 0, target: t };
  }
  actFlag(def, kind) {
    const sh = this.state.sh, cur = sh.actions || [], ex = cur.find((a) => a.key === def.key);
    if (ex && ex.kind === kind) { this.actRemove(ex.id); return; }
    const line = def.costId ? (sh.costs || []).find((c) => String(c.id) === String(def.costId)) : null, sv = line && (kind === 'cut' || kind === 'trim') ? this.trimFor(line, kind) : null;
    if (ex) { this.updSh({ actions: cur.map((a) => a.key === def.key ? Object.assign({}, a, { kind }, sv ? sv : {}) : a) }); return; }
    this.updSh({ actions: cur.concat([Object.assign({ id: 'a' + Date.now() + Math.floor(Math.random() * 1000), owner: sh.who === 'couple' ? 'both' : '', done: false, note: '', applied: false, perMonth: 0 }, def, { kind }, sv ? sv : {})]) });
  }
  actTrim(id, v) {
    const sh = this.state.sh, a = (sh.actions || []).find((x) => x.id === id), c = a && (sh.costs || []).find((x) => String(x.id) === String(a.costId)); if (!a || !c) return;
    this.actPatch(id, this.trimFor(c, 'trim', String(v).replace(/[$,\s]/g, '')));
  }
  actPatch(id, p) { this.updSh({ actions: (this.state.sh.actions || []).map((a) => a.id === id ? Object.assign({}, a, p) : a) }); }
  actRemove(id) {
    const sh = this.state.sh, cur = sh.actions || [], a = cur.find((x) => x.id === id); if (!a) return;
    const p = { actions: cur.filter((x) => x.id !== id) };
    if (a.applied && a.was && !(sh.costs || []).some((c) => String(c.id) === String(a.was.id))) p.costs = (sh.costs || []).concat([a.was]);
    this.updSh(p);
  }
  actApply(id) {
    const sh = this.state.sh, cur = sh.actions || [], a = cur.find((x) => x.id === id); if (!a || !a.costId) return;
    const c = (sh.costs || []).find((x) => String(x.id) === String(a.costId)); if (!c) return;
    if (a.kind === 'trim') {
      const f = (Number(c.now) || 0) > 0 ? (Number(a.target) || 0) / Number(c.now) : 0, sc = (n) => Math.round((Number(n) || 0) * f * 100) / 100;
      this.updSh({ costs: (sh.costs || []).map((x) => x !== c ? x : Object.assign({}, x, { now: sc(c.now), ret: sc(c.ret), steps: c.steps ? c.steps.map((q) => Object.assign({}, q, { v: sc(q.v) })) : c.steps })), actions: cur.map((x) => x.id === id ? Object.assign({}, x, { applied: true, was: c }) : x) });
      this.say('Trimmed ' + (c.name || 'that cost') + ' to $' + fmtN(a.target) + ' a month in your plan. You can undo it on the action.'); return;
    }
    this.updSh({ costs: (sh.costs || []).filter((x) => x !== c), actions: cur.map((x) => x.id === id ? Object.assign({}, x, { applied: true, was: c }) : x) });
    this.say('Took ' + (c.name || 'that cost') + ' out of your plan. You can undo it on the action.');
  }
  actUndo(id) {
    const sh = this.state.sh, cur = sh.actions || [], a = cur.find((x) => x.id === id); if (!a || !a.applied || !a.was) return;
    const has = (sh.costs || []).some((c) => String(c.id) === String(a.was.id));
    this.updSh({ costs: has ? (a.kind === 'trim' ? (sh.costs || []).map((c) => String(c.id) === String(a.was.id) ? a.was : c) : sh.costs) : (sh.costs || []).concat([a.was]), actions: cur.map((x) => x.id === id ? Object.assign({}, x, { applied: false, was: null }) : x) });
    this.say('Put ' + (a.was.name || 'that cost') + ' back in your plan.');
  }
  actWhatIf() {
    const s = this.state, sh = s.sh, costs = sh.costs || [];
    const acts = (sh.actions || []).filter((a) => (a.kind === 'cut' || a.kind === 'trim') && a.costId && !a.applied && costs.some((c) => String(c.id) === String(a.costId)));
    if (!acts.length) { this.say('Flag a cost line as Cut or Trim first, then I can try them as a what-if.'); return; }
    const YR0 = new Date().getFullYear(), scl = s.scenarios, baseSc = scl[0], nid = s.nextId, t0 = Date.now();
    const mods = acts.map((a, i) => { const c0 = costs.find((c) => String(c.id) === String(a.costId)), n0 = Number(c0 && c0.now) || 0; return { id: 'm' + t0 + i, type: 'cost', cat: a.cat || (c0 && c0.cat), line: a.costId, pct: a.kind === 'trim' && n0 > 0 ? Math.round(100 * (Number(a.perMonth) || 0) / n0) : 100, from: YR0 }; });
    this.set({ scenarios: scl.concat([Object.assign({}, baseSc, { id: nid, name: 'My flagged cuts and trims', mods, sync: true, own: {} })]), active: nid, nextId: nid + 1 });
    this.goStep(8); this.say('Made a what-if from ' + acts.length + (acts.length === 1 ? ' cut or trim' : ' cuts and trims') + ' you flagged. Compare it with your baseline.');
  }
  bumpUse(id) {
    if (id === undefined || id === null) return;
    const u = Object.assign({}, this.state.scUse || {}); u[id] = (u[id] || 0) + 1;
    this.setState({ scUse: u }, () => { if (!this._useT) this._useT = setTimeout(() => { this._useT = null; this.saveUi(); }, 1500); });
  }
  homeGo(step, id, cat) {
    const s = this.state; if (cat) this.setState({ openCats: Object.assign({}, s.openCats, { [cat]: true }) });
    this.goStep(step);
    if (id) setTimeout(() => { try { const e = document.getElementById(id); if (e && e.scrollIntoView) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (x) { /* ignore */ } }, 450);
  }
  boostVals(s, sh, r, act) {
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const K = { concCap: 32500, sg: 0.12, maxBase: 270830, div293: 250000 };
    const marg = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + 0.02;
    const couple = sh.who === 'couple', holds = sh.holdings || [];
    const supOf = (own) => holds.length ? holds.filter((h) => h.kind === 'super' && h.owner === own).reduce((t, h) => t + (Number(h.bal) || 0), 0) : (own === 'a' ? (Number(sh.sup) || 0) - (couple ? (Number(sh.supB) || 0) : 0) : (Number(sh.supB) || 0));
    const ppl = [{ k: 'a', n: sh.nameA || 'You', sal: Number(sh.salary) || 0, sup: supOf('a'), age: Number(sh.age) || 0 }].concat(couple ? [{ k: 'b', n: sh.nameB || 'Spouse', sal: Number(sh.salary2) || 0, sup: supOf('b'), age: Number(sh.age2) || 0 }] : []);
    const tv = (key, d, lo, hi) => { const v = (s.tipVal || {})[key]; return Math.min(hi, Math.max(lo, v === undefined || v === null ? d : Number(v))); };
    const base = this.calc(sh, act, false, true);
    const withMod = (mod) => this.calc(sh, Object.assign({}, act, { mods: (act.mods || []).concat([mod]) }), false, true);
    const ageTxt = (c) => c && c.earliest !== null && c.earliest !== undefined ? 'age ' + c.earliest : 'not by 75';
    const effect = (c1) => {
      if (!base || !c1) return '';
      const dHave = (c1.have || 0) - (base.have || 0), parts = [];
      if (Math.abs(dHave) >= 500) parts.push((dHave > 0 ? 'About ' + short(dHave) + ' more' : 'About ' + short(-dHave) + ' less') + ' in your pot at ' + base.ra + '.');
      if (base.earliest !== c1.earliest) parts.push(base.earliest !== null && c1.earliest !== null && base.earliest !== undefined && c1.earliest !== undefined ? (c1.earliest < base.earliest ? 'Earliest you could stop moves from ' + ageTxt(base) + ' to ' + ageTxt(c1) + '.' : 'Earliest you could stop moves from ' + ageTxt(base) + ' to ' + ageTxt(c1) + '.') : 'Earliest you could stop moves from ' + ageTxt(base) + ' to ' + ageTxt(c1) + '.');
      else parts.push('Earliest you could stop stays at ' + ageTxt(base) + '.');
      return parts.join(' ');
    };
    const cards = [], notes = [];
    ppl.forEach((p, i) => {
      const sg = Math.min(p.sal, K.maxBase) * K.sg, room = Math.max(0, K.concCap - sg), m = marg(p.sal);
      if (p.sal <= 0) return;
      if (room < 1000) { notes.push(p.n + ': employer super already fills the yearly cap, so there is no room to top up or catch up.'); return; }
      const conOf = (amt) => (p.sal + sg + amt) > K.div293 ? 0.30 : 0.15;
      // 1. Catch up: unused concessional cap from the last 5 years
      if (p.sup >= 500000) notes.push(p.n + ': catch-up super is closed because super is over $500,000 on 30 June last year.');
      else if (p.age >= 75) notes.push(p.n + ': catch-up super stops at 75.');
      else if (room >= 1000) {
        const mx = Math.max(5000, Math.min(150000, Math.round(room * 5 / 5000) * 5000)), key = 'bcu' + i, v = tv(key, 0, 0, mx), con = conOf(v);
        const c1 = v > 0 ? withMod({ id: 'bst', type: 'super', on: true, amt: v, payTax: Math.round(m * 100), conTax: Math.round(con * 100), n: 1, from: 0 }) : null;
        cards.push({ id: 'cu' + i, tag: 'BOOST IT', who: p.n, title: p.n + ': catch up on super you have not used', story: 'Each year you can put about ' + money(K.concCap) + ' into super before tax. Your employer uses about ' + money(sg) + ' of it, so about ' + money(room) + ' goes unused. If super is under $500,000 you can carry unused room forward for five years and put it in as one lump.', hasSl: true, sid: 'bs-' + key, smin: 0, smax: mx, sstep: 5000, sval: v, sdisp: money(v) + ' once',
          eff: v === 0 ? 'Drag to see what one catch-up lump would do.' : 'It lands as ' + money(v * (1 - con)) + ' in super after ' + Math.round(con * 100) + '% contributions tax, but costs you about ' + money(v * (1 - m)) + ' of take-home pay, because you claim the tax deduction. ' + effect(c1),
          onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [key]: Number(e.target.value) }) }), btn: v > 0 ? 'Add to a what-if' : '', onBtn: () => this.askScen('Catch-up super ' + money(v) + ' (' + p.n + ')', [{ id: 'm' + Date.now() + 'cu', type: 'super', on: true, amt: v, payTax: Math.round(m * 100), conTax: Math.round(con * 100), n: 1, from: 0 }]), who2: 'Check your unused amount on ATO online first. You need a deduction notice.' });
      }
      // 2. Top up every year until you stop working
      if (room >= 2000) {
        const mx = Math.max(1000, Math.round(room / 500) * 500), key = 'byr' + i, v = tv(key, 0, 0, mx), con = conOf(v);
        const c1 = v > 0 ? withMod({ id: 'bst', type: 'super', on: true, amt: v, payTax: Math.round(m * 100), conTax: Math.round(con * 100) }) : null;
        cards.push({ id: 'yr' + i, tag: 'BOOST IT', who: p.n, title: p.n + ': top up super every year', story: 'A small regular amount into super from your pay, before tax. It is taxed at ' + Math.round(conOf(5000) * 100) + '% inside super instead of up to ' + Math.round(m * 100) + '% in your hand, and it is locked away until 60.', hasSl: true, sid: 'bs-' + key, smin: 0, smax: mx, sstep: 500, sval: v, sdisp: money(v) + ' a year',
          eff: v === 0 ? 'Drag to see what a regular top-up would do.' : 'It costs about ' + money(v * (1 - m)) + ' a year of take-home pay and puts ' + money(v * (1 - con)) + ' into super. ' + effect(c1),
          onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [key]: Number(e.target.value) }) }), btn: v > 0 ? 'Add to a what-if' : '', onBtn: () => this.askScen('Extra super ' + money(v) + ' a year (' + p.n + ')', [{ id: 'm' + Date.now() + 'yr', type: 'super', on: true, amt: v, payTax: Math.round(m * 100), conTax: Math.round(con * 100) }]), who2: '' });
      }
    });
    // 3. Downsizer: sell the family home, put up to $300k each into super
    const oldest = Math.max.apply(null, ppl.map((p) => p.age));
    if (sh.home) {
      cards.push({ id: 'dz', tag: 'BOOST IT', who: '', title: 'Sell the family home and put up to ' + money(300000 * ppl.length) + ' into super', story: 'From age 55, if you have owned the home for 10 years, each of you can put up to $300,000 of the sale into super. It does not count against your yearly caps and there is no tax deduction. After 60 and retired, what you earn on it inside super is tax free.', hasSl: false, sid: '', smin: 0, smax: 0, sstep: 1, sval: 0, sdisp: '', eff: oldest >= 55 ? 'The oldest of you is ' + oldest + ', so you are already old enough. The contribution must go in within 90 days of settlement.' : 'The oldest of you turns 55 in ' + (55 - oldest) + ' years.', onSl: () => {}, btn: 'See home options', onBtn: () => { const el = document.getElementById('sec-prop'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, who2: 'It moves money you already have into super. It does not add new money, so check it with your accountant.' });
    }
    if (couple) { const lo = ppl.slice().sort((a, b) => a.sal - b.sal)[0]; if (lo.sal > 40000) notes.push('Spouse super offset: needs a partner earning under about $40,000, so not for you right now.'); }
    return { bsOn: cards.length > 0, bsCards: cards, bsNotes: notes, bsHasNotes: notes.length > 0 };
  }
  // "Your path": moves an adviser would raise, each tried on your real plan and ranked by how much sooner it gets you to stop work
  // Property showdown, part 1: every home and property path we have discussed, ranked side by side on one set of assumptions
  propCmp(s, sh, act) {
    const off = { pcOn: false, pcRows: [], pcIn: [], pcHead: '', pcSub: '', pcNote: '', pcKey: '' };
    if ((s.step || 1) !== 11) return off;
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(Math.abs(n) / 1000).toLocaleString('en-AU') + 'k';
    const H = Object.assign({}, this.hoDefaults(sh), s.hopt || {}), R = this.hoRun(sh, act, H, true), keep = R.opts[0];
    const setH = (patch) => this.set({ hopt: Object.assign({}, H, patch) });
    const nv = (e) => { const v = Number(String(e.target.value).replace(/[^0-9.\-]/g, '')); return isFinite(v) ? v : 0; };
    const F = (k, label, aria, ph) => ({ label, aria, ph: ph || '', v: H[k] > 0 ? H[k] : (k === 'moveAge' ? '' : 0), on: (e) => setH({ [k]: nv(e) }) });
    const E = (o) => (o.earliest === null || o.earliest === undefined ? 99 : o.earliest);
    const order = R.opts.slice().sort((a, b) => E(a) - E(b) || b.gap - a.gap);
    const best = order[0], maxUp = Math.max(1, ...R.opts.map((o) => Math.max(0, o.gap - keep.gap)));
    const fresh = (mods) => mods.map((m, i) => Object.assign({}, m, { id: 'm' + Date.now() + 'q' + i }));
    const endHome = { keep: 'Your home', buyhome: 'The ' + short(H.price) + ' home', invest: 'Your home', down: 'A ' + short(H.down) + ' home', investsell: 'A ' + short(H.down) + ' home' };
    const how = { keep: 'Nothing sold, nothing bought.', down: 'Sell your home at ' + R.ma + ' and buy a smaller one.', buyhome: 'Buy it now, rent it out, move in at ' + R.ma + ', sell your old home.', invest: 'Buy it now, rent it out, keep it. You stay in your home.', investsell: 'Buy it now, rent it out. At ' + R.ma + ' sell it and your home, buy a smaller one.' };
    const rows = order.map((o, i) => {
      const d = o.gap - keep.gap, sooner = keep.earliest !== null && keep.earliest !== undefined && o.earliest !== null && o.earliest !== undefined ? keep.earliest - o.earliest : 0;
      return { rank: String(i + 1), name: o.name, isBest: i === 0 && o.key !== 'keep', isBase: o.key === 'keep', how: how[o.key] || o.desc, stop: o.earliest === null ? 'Not by 75' : 'Age ' + o.earliest,
        sooner: o.key === 'keep' ? 'Starting point' : sooner > 0 ? sooner + (sooner === 1 ? ' year' : ' years') + ' sooner' : sooner < 0 ? (-sooner) + ' later' : 'Same age',
        soonerCol: o.key === 'keep' ? '#3A4266' : sooner > 0 ? '#1E8F5A' : sooner < 0 ? '#C23A26' : '#3A4266',
        better: o.key === 'keep' ? 'Baseline' : (d >= 0 ? '+' : '-') + short(Math.abs(d)), betterCol: o.key === 'keep' ? '#3A4266' : d >= 0 ? '#1E8F5A' : '#C23A26',
        barW: o.key === 'keep' ? 0 : Math.round(Math.max(0, d) / maxUp * 100), barCol: d >= 0 ? '#58C98F' : '#FF7A66',
        upfront: o.upfront > 0 ? short(o.upfront) : 'Nothing', week: o.key === 'keep' || o.key === 'down' ? 'No change' : (o.hold >= 0 ? 'Earns ' : 'Costs ') + money(Math.abs(o.hold)),
        end: endHome[o.key] || '', tryOn: o.key !== 'keep', onTry: () => this.setState({ pbOpen: false }, () => this.askScen(o.name, fresh(o.mods))) };
    });
    // The "why": a plain reason on every card from its own numbers, and (on tap) the gain split into its real causes
    const endP = { keep: R.homeV, down: H.down, buyhome: H.price, invest: R.homeV, investsell: H.down };
    const reasonOf = (o) => {
      const wk = o.hold >= 0 ? 'earns ' + money(o.hold) : 'costs ' + money(-o.hold);
      if (o.key === 'keep') return 'The yardstick. Nothing is sold or bought, so every other option is measured against this one.';
      if (o.key === 'down') return 'Sells your home for about ' + short(R.homeSale) + ' at ' + R.ma + ' and buys a ' + short(H.down) + ' one, so about ' + short(o.into) + ' moves into your pot. It needs no cash now and costs nothing each week, but it only releases the difference between the two homes.';
      if (o.key === 'buyhome') return 'You put in ' + short(o.upfront) + ' now and the property ' + wk + ' a week until you move in at ' + R.ma + '. Selling your current home then releases about ' + short(o.into) + ' into your pot, and you still finish in a ' + short(H.price) + ' home.';
      if (o.key === 'invest') return 'Ties up ' + short(o.upfront) + ' now and ' + wk + ' a week. You never sell it, so none of its value reaches your pot: it builds wealth you leave behind, rather than getting you to stop work sooner.';
      return 'Like buying the retirement home, plus you sell the investment at ' + R.ma + '. You finish in a ' + short(H.down) + ' home' + (H.down > H.price ? ', ' + short(H.down - H.price) + ' dearer than the retirement home, which comes out of your pot' : H.down < H.price ? ', ' + short(H.price - H.down) + ' cheaper than the retirement home, which adds to your pot' : '') + '. About ' + short(o.into) + ' is released at ' + R.ma + '.';
    };
    const whyFor = (key) => {
      const o = R.opts.find((x) => x.key === key); if (!o || key === 'keep') return null;
      const gp = (sh2, H2) => this.hoRun(sh2, act, H2, true, key).opts[0].gap;
      const d = o.gap - keep.gap, sh0 = Object.assign({}, sh, { legacy: Object.assign({}, sh.legacy || {}, { homeG: 0 }) });
      const growth = o.gap - gp(sh0, H);
      const rent = key === 'down' ? 0 : o.gap - gp(sh, Object.assign({}, H, { rentWk: 0 }));
      const interest = key === 'down' ? 0 : gp(sh, Object.assign({}, H, { rate: 0 })) - o.gap;
      const costs = gp(sh, Object.assign({}, H, { sellPct: 0, moveCost: 0, buyCostPct: 0 })) - o.gap;
      const rest = d - growth - rent + interest + costs;
      const restL = { down: 'Cash left after buying the smaller home', buyhome: 'Your current home\'s value released into your pot, less the loans', invest: 'Cash tied up in the deposit and repayments', investsell: 'Cash from selling both, less the smaller home you buy' }[key];
      const ln = (l, v) => ({ l, n: v, v: (v >= 0 ? '+' : '-') + short(Math.abs(v)), col: v >= 0 ? '#1E8F5A' : '#C23A26', on: Math.abs(v) >= 3000 });
      const lines = [ln(restL, rest), ln('Home prices rising ' + ((Number((sh.legacy || {}).homeG) || 0)) + '% a year above inflation', growth), ln('Rent, after tax and running costs', rent), ln('Interest on the loan', -interest), ln('Buying, selling and moving costs', -costs)].filter((x) => x.on).sort((p0, q0) => Math.abs(q0.n) - Math.abs(p0.n));
      return { lines, total: (d >= 0 ? '+' : '-') + short(Math.abs(d)), totalCol: d >= 0 ? '#1E8F5A' : '#C23A26' };
    };
    rows.forEach((row, i) => {
      const o = order[i], open = s.pcWhy === o.key && o.key !== 'keep', W = open ? whyFor(o.key) : null;
      Object.assign(row, { reason: reasonOf(o), whyOn: o.key !== 'keep', whyBtn: open ? 'Hide the maths \u25B4' : 'Show the maths \u25BE', onWhy: () => this.setState({ pcWhy: open ? null : o.key }), whyOpen: !!W, whyLines: W ? W.lines : [], whyTotal: W ? W.total : '', whyTotalCol: W ? W.totalCol : '#1B2340' });
    });
    const second = order[1], endTxt = (o) => short(endP[o.key] || 0);
    const topWhy = (() => {
      if (!second || best.key === 'keep') return '';
      const bits = [];
      if (Math.abs((endP[best.key] || 0) - (endP[second.key] || 0)) >= 10000) bits.push(second.name + ' leaves you in a ' + endTxt(second) + ' home, against ' + endTxt(best) + ' for ' + best.name + ', so ' + short(Math.abs((endP[second.key] || 0) - (endP[best.key] || 0))) + ' ' + ((endP[second.key] || 0) > (endP[best.key] || 0) ? 'more of your money is tied up in the house' : 'less is tied up in the house'));
      if (Math.abs(second.upfront - best.upfront) >= 10000) bits.push((second.upfront > best.upfront ? second.name : best.name) + ' needs ' + short(Math.max(second.upfront, best.upfront)) + ' of cash now, the other ' + short(Math.min(second.upfront, best.upfront)));
      if (Math.abs(second.hold - best.hold) >= 50) bits.push('holding costs differ: ' + best.name + ' ' + (best.hold >= 0 ? 'earns ' : 'costs ') + money(Math.abs(best.hold)) + ' a week, ' + second.name + ' ' + (second.hold >= 0 ? 'earns ' : 'costs ') + money(Math.abs(second.hold)));
      return best.name + ' is ' + short(Math.abs(best.gap - second.gap)) + ' ahead of ' + second.name + (bits.length ? ' because ' + bits.join('; ') : '') + '. Tap "Show the maths" on any option to see where its number comes from.';
    })();
    const bd = best.gap - keep.gap, bs = keep.earliest !== null && keep.earliest !== undefined && best.earliest !== null && best.earliest !== undefined ? keep.earliest - best.earliest : 0;
    const head = best.key === 'keep' ? 'On these numbers, staying put wins' : best.name + ' comes out on top';
    const sub = best.key === 'keep' ? 'None of the property moves beats keeping things as they are. Change the price, rent or smaller home below and see what would flip it.' : (bs > 0 ? 'You stop work ' + bs + (bs === 1 ? ' year' : ' years') + ' sooner and it ' : 'It ') + 'leaves you about ' + short(Math.abs(bd)) + (bd >= 0 ? ' better off' : ' worse off') + ' at ' + R.ra + ' than staying put.';
    return { pcOn: true, pcRows: rows, pcHead: head, pcSub: sub, pcTop: topWhy, pcTopOn: !!topWhy,
      pcIn: [F('price', 'Property price today, $', 'Property price today'), F('dep', 'Deposit, %', 'Deposit percent'), F('rate', 'Loan rate, %', 'Loan rate percent'), F('rentWk', 'Rent, $ a week', 'Rent a week'), F('down', 'Smaller home price today, $', 'Smaller home price'), F('moveAge', 'Move or sell at age', 'Move age', 'Retire age')],
      pcNote: 'Every option uses your real plan and the same money, so they are either/or: pick at most one. "Better off" is your pot at ' + R.ra + ' compared with staying put, in today\'s dollars. Sale costs ' + H.sellPct + '%, moving ' + money(H.moveCost) + '. The deal tax rate is a rough 37% on the taxable gain, so check it with your accountant.',
      pcKey: 'Bars show how much better off than staying put. Red means worse.' };
  }

  // The Story page: your chosen plan as one journey from today to the end, with the moments that matter pinned on it
  storyVals(s, sh, r, act) {
    const off = { jfOn: false, jfBtn: 'Play your journey', onJfToggle: () => {}, stAxisNote: '', stGrow: { on: false, items: [], why: '', note: '' }, stVB: '0 0 480 356', stOn: false, stScen: [], stPins: [], stPhases: [], stTiles: [], stChap: [], stHov: [], stGridY: [], stAxis: [], stHead: '', stSub: '', stHeadCol: '#1B2340', stGhostOn: false, stGhost: '', stPot: '', stArea: '', stCmp: '', stCmpOn: false, stGone: { x: '0', w: '0', on: false, tx: '0' }, stSel: { x: '0', cy: '0' }, stRead: { age: '', year: '', pot: '', potCol: '#1B2340', lines: [], ev: '', evOn: false, phase: '', linesOn: false }, stRetX: '0', stAria: '', stGoPath: () => {}, stGoLab: () => {} };
    if ((s.step || 1) !== 9) return off;
    this._jfCtx = { sh, act }; if (this._jfT) clearTimeout(this._jfT); this._jfT = setTimeout(() => { try { this.jfSync(); } catch (e) {} }, 30);
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2).replace(/0$/, '') + 'm' : '$' + Math.round(Math.abs(n) / 1000).toLocaleString('en-AU') + 'k';
    const f1 = (n) => Number(n).toFixed(1);
    const YR0 = new Date().getFullYear(), A0 = sh.age, couple = sh.who === 'couple', nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse';
    const c = this.calcC(sh, act, true, true); if (!c || !c.trace) return off;
    const series = (cc) => { const a = [], v = []; cc.path().forEach((x, i) => { a.push(A0 + i); v.push(x); }); cc.trace.bal.forEach((x, i) => { a.push(cc.ra + i); v.push(x); }); return { a, v }; };
    const S = series(c), A1 = S.a[S.a.length - 1] || 95, nA = Math.max(1, A1 - A0), ra = c.ra, tr = c.trace, ok = tr.ok, dep = tr.dep;
    // the baseline as a ghost line behind a what-if
    const scl = s.scenarios || [], base0 = scl[0];
    let G = null;
    if (base0 && act.id !== base0.id) { try { const vw = this.viewOf(s.bsh || sh, scl, base0.id), cb = this.calcC(vw.sh, Object.assign({ trimNice: 0, trimMust: 0, payExtra: 0 }, base0), true, true); if (cb && cb.trace) G = Object.assign({ c: cb }, series(cb)); } catch (e) { G = null; } }
    const potAt = (a) => Math.max(0, S.v[a - A0] === undefined ? 0 : S.v[a - A0]);
    const vmax0 = Math.max(1, ...S.v, ...(G ? G.v : [0])), stepsB = [100000, 250000, 500000, 1000000, 2000000, 5000000], bst = stepsB.find((x) => vmax0 * 1.08 / x <= 4) || 5000000, vmax = Math.ceil(vmax0 * 1.08 / bst) * bst;
    const VW = Math.max(480, Math.min(1100, ((typeof window === 'undefined' ? 0 : Number(window.innerWidth) || 0) || 600) - 70)), XL = 44, XR = VW - 12, YT = 126, YB = 316, W = XR - XL;
    const xA = (a) => XL + (a - A0) / nA * W, Y = (v) => YB - Math.max(0, v) / vmax * (YB - YT);
    const line = (A, V) => A.map((a, i) => (i ? 'L' : 'M') + f1(xA(a)) + ',' + f1(Y(V[i]))).join(' ');
    const lastOk = ok ? S.a.length - 1 : Math.max(0, S.a.findIndex((a) => dep !== null && a >= dep) - 1);
    const areaIdx = S.a.slice(0, lastOk + 1);
    const potLine = line(S.a, S.v), potArea = areaIdx.length > 1 ? line(areaIdx, S.v.slice(0, lastOk + 1)) + ' L' + f1(xA(areaIdx[areaIdx.length - 1])) + ',' + YB + ' L' + f1(xA(A0)) + ',' + YB + ' Z' : '';
    const ghostLine = G ? line(G.a, G.v) : '';
    const yrDate = (a) => YR0 + (a - A0);
    // ---- the moments that matter
    const pins = [];
    const add = (age, label, kind, pri, sub) => { if (age === null || age === undefined || !isFinite(age)) return; age = Math.round(age); if (age < A0 || age > A1) return; pins.push({ age, label, kind, pri, sub: sub || '' }); };
    const age2 = Number(sh.age2) || 0, ageB = (a) => age2 + (a - A0), raBn = couple ? (Number(act.retireB) > 0 ? Number(act.retireB) : ageB(ra)) : 0, apart = couple && Number(act.retireB) > 0 && A0 + (raBn - age2) !== ra;
    if (couple && !apart) add(ra, 'Both stop work: ' + nameA + ' ' + ra + ', ' + nameB + ' ' + raBn, 'work', 100, ''); else add(ra, (couple ? nameA + ' stops work at ' : 'Stop work at ') + ra, 'work', 100, '');
    if (apart) add(A0 + (raBn - age2), nameB + ' stops work at ' + raBn, 'work', 98, '');
    if (couple && age2 > 0 && age2 < 60) add(A0 + (60 - age2), nameB + ' can reach super (60)', 'money', 58, '');
    if (!ok && dep !== null) add(dep, 'Money runs out at ' + dep, 'warn', 99, '');
    add(A1, 'At ' + A1 + (ok ? ': ' + short(tr.bal[tr.bal.length - 1] || 0) + ' left' : ''), 'end', 90, '');
    if (60 > ra && 60 > A0) add(60, 'Super opens at 60', 'money', 60, '');
    const penFirst = (() => { const f = (c.rows || []).find((q) => q.age >= 60 && q.pen > 0); return f ? f.age : null; })();
    if (penFirst !== null) add(penFirst, 'Age Pension starts', 'money', 70, '');
    try {
      const hl = (sh.homeLoans || []), hd = (sh.debts || []).filter((d) => hl.indexOf(d.id) >= 0 && Number(d.bal) > 0 && d.type !== 'io' && d.type !== 'gift' && d.type !== 'call');
      if (hd.length) { const lp = this.loanPath(Object.assign({}, sh, { debts: hd }), 45, 0), k = lp.findIndex((x) => x.end < 1); if (k >= 0) add(A0 + k + 1, 'Home loan paid off', 'life', 65, ''); }
    } catch (e) {}
    { const iy = {}; (sh.inherit || []).forEach((i) => { const yr = Number(i.year); if (yr > 0) { const amt = (Number(i.amount) || 0) / Math.max(1, Number(i.split) || 1) * Math.min(100, Math.max(0, i.sure === undefined || i.sure === null || i.sure === '' ? 100 : Number(i.sure))) / 100; if (amt > 0) { iy[yr] = iy[yr] || { t: 0, n: 0 }; iy[yr].t += amt; iy[yr].n++; } } }); Object.keys(iy).forEach((yr) => { if (iy[yr].t >= 50000) add(A0 + (Number(yr) - YR0), (iy[yr].n > 1 ? 'Inheritances ' : 'Inheritance ') + short(iy[yr].t), 'money', 80, ''); }); }
    (act.mods || []).forEach((m) => {
      if (m.on === false) return;
      if (m.type === 'move' && Number(m.y) > 0) add(A0 + (Number(m.y) - YR0), 'Sell and move home', 'prop', 75, '');
      if (m.type === 'deal' && m.deal) { const d = m.deal, b = Number(d.buyIn) || 0; add(A0 + b, 'Buy ' + (d.name || 'property'), 'prop', 74, ''); if (d.exit === 'retire') add(ra, 'Sell ' + (d.name || 'property'), 'prop', 73, ''); else if (d.exit === 'years') add(A0 + b + (Number(d.hold) || 10), 'Sell ' + (d.name || 'property'), 'prop', 72, ''); }
    });
    if (sh.care && sh.care !== 'none') add(Number(sh.careAge) || 85, (couple ? nameA + ': a' : 'A') + 'ged care starts', 'life', 62, '');
    if (couple && sh.careB && sh.careB !== 'none') add((Number(sh.careAgeB) || 85) + (A0 - (Number(sh.age2) || A0)), nameB + ': aged care starts', 'life', 61, '');
    if (couple && age2 > 0) {
      // her milestones, in his axis ages; low priority so a crowded chart drops them first
      const LG = sh.legacy || {}, toA = (ageOfB) => A0 + (ageOfB - age2);
      if (age2 < 67) add(toA(67), nameB + ': Age Pension age (67)', 'money', 57, '');
      const dB2 = Number(LG.dieAgeB) > 0 ? Number(LG.dieAgeB) : Math.round(this.lifeEnd(age2, LG.sexB || 'f'));
      const dA2 = Number(LG.dieAgeA) > 0 ? Number(LG.dieAgeA) : Math.round(this.lifeEnd(A0, LG.sexA || 'f'));
      if (dB2 > age2) add(toA(dB2), nameB + ': plan to ' + dB2, 'life', 40, '');
      if (dA2 > A0) add(dA2, nameA + ': plan to ' + dA2, 'life', 39, '');
    }
    (sh.costs || []).forEach((q) => { if (q.fam && Number(q.fam.end) > 0 && Number(q.fam.age) > 0) add(A0 + (Number(q.fam.end) - Number(q.fam.age)), (q.fam.who || 'Family') + "'s support ends", 'life', 50, ''); });
    if (sh.crashOn) add(A0 + (Number(sh.crashYear) || 0), 'Market falls ' + (Number(sh.crashPct) || 0) + '%', 'warn', 55, '');
    // one pin per age and label, best first, then lay them out in lanes so nothing overlaps
    const seen = {}; const uniq = pins.sort((a, b) => b.pri - a.pri).filter((p) => { const k = p.age + p.label; if (seen[k]) return false; seen[k] = 1; return true; });
    const COL = { work: ['#1B2340', '#FFF6E5'], warn: ['#E4452C', '#fff'], end: ['#2F7D5B', '#fff'], money: ['#CFF5E3', '#1B2340'], life: ['#E7DBFF', '#1B2340'], prop: ['#C7ECFF', '#1B2340'] };
    const lanes = [[], [], [], []], laneY = [50, 72, 94, 116 - 2];
    const placed = [];
    uniq.forEach((p) => {
      const lw = p.label.length * 6.1 + 16, cx = xA(p.age); let rx = Math.min(VW - lw - 2, Math.max(2, cx - lw / 2));
      for (let L = 0; L < 3; L++) { if (lanes[L].every((q) => rx > q[1] + 4 || rx + lw < q[0] - 4)) { lanes[L].push([rx, rx + lw]); placed.push(Object.assign({}, p, { L, rx, lw, cx })); return; } }
    });
    const stPins = placed.sort((a, b) => a.age - b.age).map((p) => { const col = COL[p.kind] || COL.life, ly = laneY[p.L], cy = Y(potAt(p.age)); return { x: f1(p.cx), rx: f1(p.rx), rw: f1(p.lw), ry: f1(ly - 14), tx: f1(p.rx + p.lw / 2), ty: f1(ly), line: f1(ly + 5), cy: f1(cy), fill: col[0], ink: col[1], label: p.label, age: p.age, ring: p.kind === 'work' ? '#FFC83D' : col[0], aria: p.label + ', age ' + p.age + ', ' + yrDate(p.age) }; });
    // phases along the top: working, living off your pot, pension tops up, aged care
    const cuts = [A0, ra, penFirst !== null && penFirst > ra ? penFirst : null, sh.care && sh.care !== 'none' && (Number(sh.careAge) || 85) > ra ? Number(sh.careAge) || 85 : null, A1].filter((x) => x !== null).sort((a, b) => a - b).filter((x, i, arr) => arr.indexOf(x) === i);
    const ph = (a) => (a < ra ? ['Working', '#CFF5E3'] : penFirst !== null && a >= penFirst && !(sh.care && sh.care !== 'none' && a >= (Number(sh.careAge) || 85)) ? ['Pension helps', '#E7DBFF'] : sh.care && sh.care !== 'none' && a >= (Number(sh.careAge) || 85) ? ['Later life', '#FFD2C7'] : ['On your savings', '#FFE08A']);
    const phShort = { 'On your savings': 'Savings', 'Pension helps': 'Pension', 'Later life': 'Later' };
    const stPhases = []; for (let i = 0; i < cuts.length - 1; i++) { const a = cuts[i], b = cuts[i + 1], p = ph(a), w = xA(b) - xA(a); stPhases.push({ x: f1(xA(a)), w: f1(Math.max(0, w - 2)), fill: p[1], label: w > p[0].length * 6.4 + 10 ? p[0] : (phShort[p[0]] && w > phShort[p[0]].length * 6.4 + 10 ? phShort[p[0]] : ''), tx: f1(xA(a) + w / 2) }); }
    const gone = !ok && dep !== null ? { label: 'Money gone', onClick: () => {}, x: f1(xA(dep)), w: f1(Math.max(0, xA(A1) - xA(dep))), on: true, tx: f1((xA(dep) + xA(A1)) / 2) } : { x: '0', w: '0', on: false, tx: '0' };
    const stGridY = []; for (let v = 0; v <= vmax + 1; v += bst) stGridY.push({ y: f1(Y(v)), label: v === 0 ? '$0' : short(v), ly: f1(Y(v) + 4), x1: XL, x2: XR });
    const stAxis = []; for (let a = Math.ceil(A0 / 10) * 10; a <= A1; a += 10) if (xA(a) - xA(A0) > 64) stAxis.push({ x: f1(xA(a)), label: couple ? nameA + ' ' + a : 'Age ' + a, sub: couple ? nameB + ' ' + (Number(sh.age2) + a - A0) : String(yrDate(a)), sub2: '', subCol: couple ? '#B23A27' : '#6B7399' }); stAxis.unshift({ x: f1(xA(A0)), label: couple ? nameA + ' ' + A0 : 'Age ' + A0, sub: couple ? nameB + ' ' + Number(sh.age2) : 'Now', sub2: '', subCol: couple ? '#B23A27' : '#6B7399', anchor: 'start' });
    // pick an age to look at
    const selAge = Math.min(A1, Math.max(A0, s.cfAge === undefined || s.cfAge === null ? ra : s.cfAge));
    const rowAt = (a) => (a < ra ? (c.preRows || []).find((q) => q.age === a) : (c.rows || []).find((q) => q.age === a)) || null;
    const q = rowAt(selAge), pre = selAge < ra, mo = (v) => money((Number(v) || 0) / 12);
    const evAt = stPins.filter((p) => p.age === selAge).map((p) => p.label);
    const readLines = [];
    if (q) { if (pre) { readLines.push(['Your pay (after tax)', mo(q.pay)], ['Costs', mo(q.cost)]); if (q.rent > 0) readLines.push(['Rent', mo(q.rent)]); readLines.push(['Left over to save', mo(q.left)]); } else { readLines.push(['Costs', mo(q.spend)]); if (q.draw > 0) readLines.push(['From your savings and super', mo(q.draw)]); if (q.pen > 0) readLines.push(['Age Pension', mo(q.pen)]); if (q.rent > 0) readLines.push(['Rent', mo(q.rent)]); if (q.work > 0) readLines.push(['Part-time pay', mo(q.work)]); } }
    else if (!ok && dep !== null && selAge >= dep) { const lr = (c.rows || [])[c.rows.length - 1]; if (lr) readLines.push(['Costs', mo(lr.spend)], ['Age Pension and rent', mo(lr.pen + lr.rent)], ['Not covered', mo(Math.max(0, lr.spend - lr.pen - lr.rent))]); }
    const stRead = { age: String(selAge), year: String(yrDate(selAge)), pot: !ok && dep !== null && selAge >= dep ? '$0' : short(potAt(selAge)), potCol: !ok && dep !== null && selAge >= dep ? '#E4452C' : '#1B2340', lines: readLines.map((l) => ({ k: l[0], v: l[1], bad: l[0] === 'Not covered' })), ev: evAt.join(' · '), evOn: evAt.length > 0, phase: ph(selAge)[0], linesOn: readLines.length > 0 };
    const stHov = []; for (let a = A0; a <= A1; a++) { const bw = W / nA; stHov.push({ x: f1(xA(a) - bw / 2), w: f1(bw), onClick: () => this.setState({ cfAge: a }), onEnter: () => this.setState({ cfAge: a }) }); }
    const sel = { x: f1(xA(selAge)), cy: f1(Y(!ok && dep !== null && selAge >= dep ? 0 : potAt(selAge))) };
    // ---- how the pot grows: start + saved + inheritances + growth - spending = end
    let grow = { on: false };
    try {
      const pr = c.preRows || [], po = (c.rows || []).filter((q) => ok || dep === null || q.age <= dep);
      const start = S.v[0] || 0, endV = ok ? (tr.bal[tr.bal.length - 1] || 0) : 0;
      const saved = pr.reduce((t, q) => t + Math.max(0, Number(q.left) || 0), 0), inhT = pr.reduce((t, q) => t + (Number(q.inh) || 0), 0) + po.reduce((t, q) => t + (Number(q.inh) || 0), 0), drawT = po.reduce((t, q) => t + (Number(q.draw) || 0), 0);
      const gain = endV - start - saved - inhT + drawT;
      let g = null; for (let i = 0; i < (c.rows || []).length - 1 && i < tr.bal.length - 1; i++) { const q = c.rows[i]; if (!(Number(q.inh) > 0) && tr.bal[i] - q.draw > 50000) { g = tr.bal[i + 1] / (tr.bal[i] - q.draw) - 1; break; } }
      let pk0 = 0, pk0Age = ra; S.a.forEach((a, i) => { if (S.v[i] > pk0) { pk0 = S.v[i]; pk0Age = a; } });
      const pkAge = Math.max(ra, Math.min(pk0Age, ra + 3)), pk = potAt(pkAge);
      const pkRow = pkAge < ra ? null : (c.rows || []).find((q) => q.age === pkAge), pkDraw = pkRow ? pkRow.draw : ((c.rows || [])[0] || {}).draw || 0, pkEarn = g !== null ? pk * g : 0;
      const ln = (k, v, sign, col) => ({ k, v: Math.abs(v) < 500 ? '$0' : (sign === '-' ? '-' : sign === '+' ? '+' : '') + short(Math.abs(v)), col });
      const items = [ln('You have today', start, '', '#1B2340')];
      if (saved > 1000) items.push(ln('You save while you work', saved, '+', '#2F7D5B'));
      if (inhT > 1000) items.push(ln('Inheritances', inhT, '+', '#2F7D5B'));
      items.push(ln('Your money growing', gain, gain >= 0 ? '+' : '-', gain >= 0 ? '#2F7D5B' : '#C23A26'));
      items.push(ln('Spent from your pot', drawT, '-', '#C23A26'));
      items.push(ln(ok ? 'Left at ' + A1 : 'Left after ' + (dep || A1), endV, '', '#1B2340'));
      const gp = g !== null ? (g * 100).toFixed(1).replace(/\.0$/, '') : null;
      let why;
      if (g === null) why = 'Everything here is in today\'s dollars, so inflation is already taken out.';
      else if (pkEarn > pkDraw * 1.15) why = 'Why it keeps growing: soon after you stop (' + short(pk) + ' at ' + pkAge + ') your pot earns about ' + short(pkEarn) + ' a year, after inflation (about ' + gp + '% a year). You only spend about ' + short(pkDraw) + ' a year from it. When growth beats spending, the pot grows even while you live off it.';
      else if (pkEarn < pkDraw * 0.85) why = 'Why it shrinks: soon after you stop (' + short(pk) + ' at ' + pkAge + ') your pot earns about ' + short(pkEarn) + ' a year, after inflation (about ' + gp + '% a year), but you draw about ' + short(pkDraw) + ' a year. When spending beats growth, the pot slowly runs down.';
      else why = 'Roughly a balance: soon after you stop (' + short(pk) + ' at ' + pkAge + ') your pot earns about ' + short(pkEarn) + ' a year (about ' + gp + '% after inflation) and you draw about ' + short(pkDraw) + '. That is why it holds up.';
      grow = { on: true, items, why: why + ' All in today\'s dollars. Your home is not counted.', note: g !== null ? 'Growth uses the return for your "how brave" setting (about ' + gp + '% a year above inflation).' : '' };
    } catch (e) { grow = { on: false }; }
    // ---- the story in words
    const need = c.needA, have = c.have, earliest = c.earliest;
    const yrsTo = ra - A0;
    let head, sub, headCol;
    if (ok) { head = 'You stop work at ' + ra + ', and the money lasts.'; sub = 'In ' + yrsTo + (yrsTo === 1 ? ' year' : ' years') + ' (' + yrDate(ra) + ') you stop work with about ' + short(have) + '. It covers your costs to ' + A1 + ' with about ' + short(tr.bal[tr.bal.length - 1] || 0) + ' to spare.' + (earliest !== null && earliest < ra ? ' You could stop as early as ' + earliest + '.' : ''); headCol = '#1E8F5A'; }
    else { head = 'Stop at ' + ra + ' and the money runs out at ' + dep + '.'; sub = 'You would have about ' + short(have) + ' at ' + ra + ' and need about ' + short(need) + '.' + (earliest !== null ? ' Stopping at ' + earliest + ' would make it last to ' + A1 + '.' : ' Not by 75 on these numbers: see Path for the moves that close the gap.'); headCol = '#E4452C'; }
    const tiles = [
      { k: 'STOP WORK', v: 'Age ' + ra, d: yrsTo + (yrsTo === 1 ? ' year' : ' years') + ' from now, ' + yrDate(ra), col: '#1B2340' },
      { k: 'POT WHEN YOU STOP', v: short(have), d: (have >= need ? 'Needs about ' + short(need) + ': ' + short(have - need) + ' to spare' : 'Needs about ' + short(need) + ': ' + short(need - have) + ' short'), col: have >= need ? '#1E8F5A' : '#E4452C' },
      { k: 'MONEY LASTS TO', v: ok ? A1 + '+' : String(dep), d: ok ? 'with ' + short(tr.bal[tr.bal.length - 1] || 0) + ' left' : 'then only pension and rent', col: ok ? '#1E8F5A' : '#E4452C' }
    ];
    // chapters
    const chap = [];
    const pre0 = (c.preRows || [])[0], savedMo = pre0 ? pre0.left / 12 : 0;
    if (ra > A0) chap.push({ kind: 'build', from: A0, to: ra, t: 'Building', r: 'Now to ' + ra, big: short(potAt(ra)), cap: 'in your pot by ' + ra, txt: pre0 ? 'After costs you have about ' + money(savedMo) + ' a month left over. Your pot grows from ' + short(potAt(A0)) + ' to ' + short(potAt(ra)) + '.' : '', tone: '#CFF5E3' });
    const r1 = (c.rows || [])[0];
    const endLiving = penFirst !== null ? penFirst : (sh.care && sh.care !== 'none' ? Number(sh.careAge) || 85 : (!ok && dep !== null ? dep : A1));
    if (r1) chap.push({ kind: 'live', from: ra, to: endLiving, t: 'Living off your pot', r: ra + ' to ' + endLiving, big: mo(r1.spend), cap: 'a month in costs', txt: 'You live on your savings and super. Your pot goes from ' + short(potAt(ra)) + ' to ' + short(potAt(Math.min(A1, endLiving))) + ' over ' + (endLiving - ra) + ' years.', tone: '#FFE08A' });
    if (penFirst !== null) { const rp = (c.rows || []).find((x) => x.age === penFirst); chap.push({ kind: 'pen', from: penFirst, to: (sh.care && sh.care !== 'none' && (Number(sh.careAge) || 85) > penFirst ? Number(sh.careAge) || 85 : A1), t: 'The pension helps', r: 'From ' + penFirst, big: rp ? mo(rp.pen) : '', cap: 'a month from the Age Pension', txt: 'Once your savings fall, the Age Pension steps in and pays part of your costs.', tone: '#E7DBFF' }); }
    if (sh.care && sh.care !== 'none') chap.push({ kind: 'later', from: Number(sh.careAge) || 85, to: A1, t: 'Later life', r: 'From ' + (Number(sh.careAge) || 85), big: sh.care === 'home' ? 'Care at home' : 'Aged care', cap: 'for about ' + (Number(sh.careYears) || 3) + ' years', txt: 'Costs change in later life. The plan sets money aside for it.', tone: '#FFD2C7' });
    if (!ok && dep !== null) { const lr = (c.rows || [])[c.rows.length - 1]; chap.push({ kind: 'gap', from: dep, to: A1, t: 'The gap', r: 'From ' + dep, big: lr ? mo(Math.max(0, lr.spend - lr.pen - lr.rent)) : '', cap: 'a month not covered', txt: 'After ' + dep + ' only the pension and rent are left, and they do not cover your costs. See Path for ways to close it.', tone: '#FFD3E0', bad: true }); }
    else chap.push({ kind: 'leave', from: A1, to: A1, t: 'What you leave', r: 'At ' + A1, big: short(tr.bal[tr.bal.length - 1] || 0), cap: 'left in your pot', txt: 'This is before your home and anything else you own. Later life shows what the family would receive.', tone: '#CFF5E3' });
    // ---- chapters and chart are one thing: same names, numbers, colours and ranges
    chap.forEach((c, i) => { c.num = String(i + 1); });
    const gapI = chap.findIndex((c) => c.kind === 'gap');
    const chapAt = (a) => { if (gapI >= 0 && a >= chap[gapI].from) return gapI; let k = -1; chap.forEach((c, i) => { if (c.kind !== 'gap' && c.kind !== 'leave' && a >= c.from && (a < c.to || (c.to === A1 && a <= A1))) k = i; }); return k < 0 ? chap.length - 1 : k; };
    const selC = chapAt(selAge), selCh = chap[selC] || chap[0];
    const pickAge = (c) => Math.min(A1, Math.max(A0, c.kind === 'leave' ? A1 : c.from));
    const chapCards = chap.map((c, i) => ({ num: c.num, r: c.r, t: c.t, big: c.big, cap: c.cap, txt: c.txt, tone: c.tone, sel: i === selC, bd: i === selC ? '3px solid #1B2340' : '2px solid #1B2340', shd: i === selC ? '6px 6px 0 #1B2340' : '3px 3px 0 #1B2340', tf: i === selC ? 'translateY(-4px)' : 'none', op: i === selC ? '1' : '0.88', badge: i === selC ? '#1B2340' : '#fff', badgeInk: i === selC ? '#fff' : '#1B2340', aria: 'Chapter ' + c.num + ': ' + c.t + '. Show it on the chart.', onSelect: () => this.setState({ cfAge: pickAge(c) }) }));
    const bands = chap.filter((c) => ['build', 'live', 'pen', 'later'].indexOf(c.kind) >= 0).map((c) => { const x0 = xA(Math.max(A0, c.from)), x1 = xA(Math.min(A1, c.to)), w = x1 - x0, i = chap.indexOf(c), full = c.num + ' ' + c.t.replace('The pension helps', 'Pension helps'), mid = c.num + ' ' + ({ build: 'Building', live: 'Living off pot', pen: 'Pension', later: 'Later life' })[c.kind], tiny = c.num; return { x: f1(x0), w: f1(Math.max(0, w - 2)), fill: c.tone, op: i === selC ? '1' : '0.8', sw: i === selC ? '2.5' : '1.5', label: w > full.length * 6.4 + 12 ? full : (w > mid.length * 6.4 + 12 ? mid : (w > 20 ? tiny : '')), tx: f1(x0 + w / 2), onClick: () => this.setState({ cfAge: pickAge(c) }) }; });
    const hx0 = xA(Math.max(A0, selCh.from)), hx1 = Math.max(hx0 + 10, xA(Math.min(A1, selCh.to))), hxS = Math.min(hx0, XR - 10);
    const stHl = { lx: f1(XL), lw: f1(Math.max(0, hxS - XL)), rx: f1(hx1), rw: f1(Math.max(0, XR - hx1)), bx: f1(hxS), bw: f1(Math.min(XR, hx1) - hxS), tone: selCh.tone };
    stRead.phase = selCh.num + ' ' + selCh.t; stRead.tone = selCh.tone;
    if (gone.on) { gone.label = gapI >= 0 ? chap[gapI].num + ' The gap' : 'Money gone'; gone.onClick = () => this.setState({ cfAge: gapI >= 0 ? pickAge(chap[gapI]) : dep }); }
    const stScen = scl.map((sc, i) => ({ name: i === 0 ? 'Baseline' : sc.name, on: sc.id === s.active, bg: sc.id === s.active ? '#FFC83D' : '#fff', onClick: () => this.set({ active: sc.id }), aria: 'Show ' + (i === 0 ? 'Baseline' : sc.name) + (sc.id === s.active ? ' (showing)' : '') }));
    let cmp = '';
    if (G) { const dRa = G.c.ra - ra, dEnd = (tr.bal[tr.bal.length - 1] || 0) - (G.c.trace.bal[G.c.trace.bal.length - 1] || 0); cmp = 'Compared with Baseline: ' + (dRa > 0 ? 'you stop ' + dRa + (dRa === 1 ? ' year' : ' years') + ' sooner' : dRa < 0 ? 'you stop ' + (-dRa) + ' later' : 'same stop age') + ', and ' + (Math.abs(dEnd) < 5000 ? 'about the same left at ' + A1 : short(Math.abs(dEnd)) + (dEnd > 0 ? ' more' : ' less') + ' left at ' + A1) + '.'; }
    return Object.assign(off, { jfOn: !!s.jfOn, jfBtn: s.jfOn ? 'Hide the journey' : 'Play your journey', onJfToggle: () => this.setState({ jfOn: !s.jfOn }, () => { if (this.state.jfOn) { try { this.jfSync(); } catch (e) {} } else if (this._jf) { try { this._jf.destroy(); } catch (e) {} this._jf = null; } }), stAxisNote: '', stGrow: grow, stVB: '0 0 ' + VW + ' 356', stOn: true, stScen, stPins, stTiles: tiles, stChap: chapCards, stHl, stPhases: bands, stHov, stGridY, stAxis, stHead: head, stSub: sub, stHeadCol: headCol, stGhostOn: !!G, stGhost: ghostLine, stCmp: cmp, stCmpOn: !!G, stPot: potLine, stArea: potArea, stGone: gone, stSel: sel, stRead: stRead, stRetX: f1(xA(ra)), stGoPath: () => this.goStep(11), stGoLab: () => this.goStep(8), stAria: 'Your journey from age ' + A0 + ' to ' + A1 + '. ' + head + ' ' + sub });
  }

  pathVals(s, sh, r, act, OUT) {
    const off = { pathOn: false, pathRows: [], pathHead: '', pathSub: '', pathHasProp: false, pathMoreOn: false, pathMoreTxt: '', onPathMore: () => {}, pathWhoOn: false, pathWho: [], pathTogOn: false, pathTog: '', pathAskOn: false, pathAsk: [], pathNone: false };
    const stp = s.step || 1; if (stp !== 11 && stp !== 10) return off;
    const full = stp === 11, nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse', couple0 = sh.who === 'couple';
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(Math.abs(n) / 1000).toLocaleString('en-AU') + 'k';
    const base = this.calcC(sh, act, false, true); if (!base) return off;
    const E = (c) => (c && c.earliest !== null && c.earliest !== undefined ? c.earliest : null);
    const b0 = E(base), ra = base.ra, YR0 = new Date().getFullYear();
    const eff = (e, dHave, e0) => { const a = e0 === undefined ? b0 : e0; const yrs = a !== null && e !== null ? a - e : a === null && e !== null ? 99 : e === null && a !== null ? -99 : 0; return { yrs, dHave: dHave || 0, e }; };
    const cands = [];
    const push = (o) => { const ef = o.ef, y = ef.yrs, d = ef.dHave, tier = y > 0 && d >= 0 ? 3 : y === 0 && d >= 500 ? 2 : y > 0 ? 1 : Math.abs(d) < 500 && y === 0 ? 0 : -1; cands.push(Object.assign({ tier, score: tier * 1e12 + y * 1e9 + d, grp: '', big: false, who: 'both', when: 'Now', mods: [] }, o)); };
    const gapOf = (c) => (c && c.have !== undefined ? (c.have || 0) - (c.needA || 0) : 0), gap0 = gapOf(base);
    const calcMods = (mods) => this.calcC(sh, Object.assign({}, act, { mods: (act.mods || []).concat(mods) }), false, true);
    const interest = (bal, rate, pay) => { let B = bal, tot = 0, n = 0; const i = rate / 1200; while (B > 0.5 && n < 600) { const x = B * i; if (pay <= x) return { tot: x * 12 * Math.max(1, (ra - (Number(sh.age) || ra))), n: 600, io: true }; tot += x; B = B + x - pay; n++; } return { tot, n, io: false }; };
    const fresh = (mods) => mods.map((m, i) => Object.assign({}, m, { id: 'm' + Date.now() + 'p' + i }));
    const ask = (name, mods) => () => this.askScen(name, fresh(mods));
    const via = (name, mods, why, btn, extra) => { const c = calcMods(mods); push(Object.assign({ id: name, title: name, why, ef: eff(E(c), gapOf(c) - gap0), btn: btn || 'Add to a what-if', onBtn: ask(name, mods), mods }, extra || {})); };
    const debts = (sh.debts || []).filter((d) => (Number(d.bal) || 0) > 0);
    const bankLoans = debts.filter((d) => d.type !== 'gift' && d.type !== 'call' && (Number(d.rate) || 0) >= 4).sort((a, b) => (Number(b.bal) || 0) - (Number(a.bal) || 0));
    // 1. your flagged cuts and trims
    try {
      const costs = sh.costs || [];
      const acts = (sh.actions || []).filter((a) => (a.kind === 'cut' || a.kind === 'trim') && a.costId && !a.applied && costs.some((c) => String(c.id) === String(a.costId)));
      if (acts.length) {
        const mods = acts.map((a, i) => { const c0 = costs.find((c) => String(c.id) === String(a.costId)), n0 = Number(c0 && c0.now) || 0; return { id: 'pth' + i, type: 'cost', cat: a.cat || (c0 && c0.cat), line: a.costId, pct: a.kind === 'trim' && n0 > 0 ? Math.round(100 * (Number(a.perMonth) || 0) / n0) : 100, from: YR0 }; });
        const c = calcMods(mods), pm = acts.reduce((t, a) => t + (Number(a.perMonth) || 0), 0);
        push({ id: 'cuts', who: (() => { const o = Array.from(new Set(acts.map((a) => a.owner || 'both'))); return o.length === 1 && (o[0] === 'a' || o[0] === 'b') ? o[0] : 'both'; })(), mods, title: 'Do your flagged cuts and trims', why: money(pm) + ' a month back, from ' + acts.length + (acts.length === 1 ? ' line' : ' lines') + ' you flagged. Every dollar saved is after-tax money.', ef: eff(E(c), gapOf(c) - gap0), btn: 'Try it as a what-if', onBtn: () => this.actWhatIf() });
      }
    } catch (e) {}
    // 2. pay the loan off faster
    try {
      if (bankLoans.length) {
        const d = bankLoans[0], bal = Number(d.bal) || 0, rate = Number(d.rate) || 0, pay = Number(d.pay) || 0, a = interest(bal, rate, pay), b2 = interest(bal, rate, pay + 500), saved = Math.max(0, a.tot - b2.tot), yrs = a.io || b2.io ? 0 : Math.max(0, (a.n - b2.n) / 12);
        if (saved >= 500) push({ id: 'payx', title: 'Pay $500 a month extra on ' + (d.name || 'your loan').toLowerCase(), why: 'Each dollar repaid saves ' + rate.toFixed(2).replace(/0$/, '') + '% interest, guaranteed and tax-free. Hard for savings to beat that.', ef: { yrs: 0, dHave: saved, e: b0 }, custom: { stop: 'Saves about ' + short(saved) + ' interest', gain: yrs >= 0.5 ? 'Loan clears ' + (Math.round(yrs * 2) / 2) + ' years sooner' : 'Pays down faster', pot: 'Tax-free and guaranteed' }, btn: 'Add to a what-if', onBtn: ask('Pay $500 a month extra', [{ id: 'pthX', type: 'payx', on: true, amt: 500 }]) });
      }
    } catch (e) {}
    // 3. a cheaper loan: family money beats the bank for both sides
    try {
      const d = bankLoans[0];
      if (d && (Number(d.bal) || 0) >= 50000) {
        const rate = Number(d.rate) || 0, dep = Number(sh.bank) || 3.5, mid = Math.round((rate + dep) / 2 * 4) / 4, drop = Math.max(0.25, Math.round((rate - mid) * 4) / 4);
        const bal = Number(d.bal) || 0, pay = Number(d.pay) || 0, a = interest(bal, rate, pay);
        const swap = (id, title, why, dr) => { const b2 = interest(bal, rate - dr, pay), saved = Math.max(0, a.tot - b2.tot), yrs = a.io || b2.io ? 0 : Math.max(0, (a.n - b2.n) / 12); if (saved < 500) return; push({ id, title, why, grp: 'loan', when: 'This quarter', ef: { yrs: 0, dHave: saved, e: b0 }, custom: { stop: 'Saves about ' + short(saved) + ' interest', gain: yrs >= 0.5 ? 'Loan clears ' + (Math.round(yrs * 2) / 2) + ' years sooner' : 'Lower repayments', pot: 'Paid back as you go' }, btn: 'Add to a what-if', onBtn: ask(title, [{ id: id + 'm', type: 'rate', on: true, loan: d.id, drop: dr }]) }); };
        swap('fam', 'Swap your ' + short(bal) + ' ' + (d.name || 'bank loan').toLowerCase() + ' for a family loan', 'Family lends at about ' + mid + '%. You pay ' + drop + '% less than the bank and they earn more than a bank deposit pays. Needs a written agreement. Their interest is taxable to them.', drop);
        swap('bank', 'Ask your bank for a better rate', 'Half a point off ' + (d.name || 'your loan').toLowerCase() + '. Lenders often cut it if you ask, or if you threaten to refinance.', 0.5);
      }
    } catch (e) {}
    // 3b. spare cash against the dearest loan
    try {
      const d = bankLoans[0], cash = Number(sh.cash) || 0, dep = Number(sh.bank) || 3.5;
      if (d && cash >= 25000) {
        const rate = Number(d.rate) || 0, bal = Number(d.bal) || 0, pay = Number(d.pay) || 0;
        if (rate - dep >= 1.5) {
          const lump = Math.min(bal, Math.floor(cash * 0.5 / 5000) * 5000);
          if (lump >= 10000) {
            const a = interest(bal, rate, pay), b2 = interest(bal - lump, rate, pay), yrs = a.io || b2.io ? 0 : Math.max(0, (a.n - b2.n) / 12), saved = Math.max(0, a.tot - b2.tot - lump * dep / 100 * Math.max(1, (a.n || 12) / 12));
            if (saved >= 500) push({ id: 'cashdown', title: 'Put ' + short(lump) + ' of your cash against ' + (d.name || 'your loan').toLowerCase(), why: 'That cash earns about ' + dep + '% and is taxed. The loan costs ' + rate.toFixed(2).replace(/0$/, '') + '% and nothing is taxed. Keep six months of costs aside, and ask for a redraw or offset so it stays within reach.', who: 'both', when: 'Now', ef: { yrs: 0, dHave: saved, e: b0 }, custom: { stop: 'Saves about ' + short(saved) + ' net of lost interest', gain: yrs >= 0.5 ? 'Loan clears ' + (Math.round(yrs * 2) / 2) + ' years sooner' : 'Pays down faster', pot: 'Guaranteed, tax-free return' }, btn: 'Add to a what-if', onBtn: ask('Cash against the loan', [{ id: 'pthC', type: 'payx', on: true, amt: Math.round(lump / Math.max(12, (a.n || 120))) }]) });
          }
        }
      }
    } catch (e) {}
    // 4. super: put pre-tax pay into super
    try {
      const K = { concCap: 32500, sg: 0.12, maxBase: 270830, div293: 250000 }, couple = sh.who === 'couple';
      const marg = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + 0.02;
      const ppl = [{ n: sh.nameA || 'You', sal: Number(sh.salary) || 0 }].concat(couple ? [{ n: sh.nameB || 'Spouse', sal: Number(sh.salary2) || 0 }] : []);
      ppl.forEach((q, qi) => {
        if (q.sal <= 0) return;
        const sg = Math.min(q.sal, K.maxBase) * K.sg, room = Math.max(0, K.concCap - sg), m = marg(q.sal);
        if (room < 3000) return;
        const amt = Math.min(10000, Math.floor(room / 500) * 500), con = (q.sal + sg + amt) > K.div293 ? 0.30 : 0.15;
        if (m - con < 0.1) return;
        via((couple ? q.n + ': ' : '') + 'Put ' + money(amt) + ' a year into super', [{ id: 'pthS' + q.n, type: 'super', on: true, amt, payTax: Math.round(m * 100), conTax: Math.round(con * 100) }], 'Taxed ' + Math.round(con * 100) + '% inside super instead of ' + Math.round(m * 100) + '% in your hand. Locked away until 60.', 'Add to a what-if', { grp: 'super' + q.n, who: couple ? (qi === 0 ? 'a' : 'b') : 'both', when: 'Before 30 June' });
      });
    } catch (e) {}
    // 5. invest the spare money
    try { via('Invest $500 a month more', [{ id: 'pthI', type: 'invest', on: true, amt: 0, monthly: 500 }], 'Into shares, about ' + money(500 * 12 / 52) + ' a week from now. Easy to sell, but markets can fall.'); } catch (e) {}
    // 6. spend a little less on the nice-to-haves once retired
    try { via('Spend 10% less on nice-to-haves', [{ id: 'pthT', type: 'trim', on: true, nice: 10, must: 0 }], 'Small, painless cuts to the fun spending once you stop work add up over 30 years.', undefined, { when: 'In retirement' }); } catch (e) {}
    // 7. property: each option is its own row (they draw on the same money, so they are either/or), each with a plain verdict
    let hasProp = false;
    try {
      const H = Object.assign({}, this.hoDefaults(sh), s.hopt || {}), R = this.hoRun(sh, act, H, true), keep = R.opts[0];
      const ass = 'Assumes a ' + short(H.price) + ' property, ' + H.dep + '% deposit, a ' + H.rate + '% loan and rent of about ' + money(H.rentWk) + ' a week. Tap Compare all options to change these.';
      const DEF = {
        buyhome: 'This one is the home you will live in. You buy it now, rent it out until you move in at ' + (H.moveAge || 60) + ', then sell your current home and clear the new loan. ' + ass,
        invest: 'This one is a pure investment: you buy it, rent it out and never move in. You keep living in your own home. ' + ass,
        down: 'Sell your home at ' + (H.moveAge || 60) + ', buy a smaller one, and the leftover cash goes into your pot.',
        investsell: 'Buy an investment property now and rent it out. At ' + (H.moveAge || 60) + ' sell it, sell your home too, and buy a smaller place with the cash. ' + ass + ' The smaller home is assumed to cost ' + short(H.down) + ' (today\'s dollars), which you can change with Compare all options.'
      };
      // Like-for-like check: end up in a home that costs the same as the retirement home, so the only difference is selling and re-buying
      let isAlt = '';
      try {
        const R2 = this.hoRun(sh, act, Object.assign({}, H, { down: H.price }), true), lk = R2.opts.find((o) => o.key === 'investsell'), bh = R2.opts.find((o) => o.key === 'buyhome'), k2 = R2.opts[0];
        if (lk && bh) { const d1 = (lk.gap || 0) - (k2.gap || 0), d2 = (bh.gap || 0) - (k2.gap || 0), cu = R.opts.find((o) => o.key === 'investsell'), endEff = cu ? d1 - ((cu.gap || 0) - (keep.gap || 0)) : 0; isAlt = (endEff >= 5000 ? 'Why it trails buying the retirement home: you end up in a ' + short(H.down) + ' home, not a ' + short(H.price) + ' one, which leaves about ' + short(endEff) + ' less cash in your pot. ' : '') + 'Like for like: if the home you end up in costs the same as the retirement home (' + short(H.price) + '), this finishes ' + (lk.earliest === null ? 'not by 75' : 'at stop age ' + lk.earliest) + ' and ' + short(Math.abs(d1)) + (d1 >= 0 ? ' better off' : ' worse off') + ', against ' + short(Math.abs(d2)) + (d2 >= 0 ? ' better off' : ' worse off') + ' for buying the retirement home and keeping it. Keeping it avoids selling costs, buying costs and tax on a sale. A cheaper end home changes the answer in the other direction.'; }
      } catch (e) {}
      R.opts.slice(1).filter((o) => (o.mods || []).length).forEach((o) => {
        hasProp = true;
        const ef = eff(o.earliest === undefined ? null : o.earliest, (o.gap || 0) - (keep.gap || 0), keep.earliest === undefined ? null : keep.earliest);
        const verdict = ef.yrs > 0 && ef.dHave >= 0 ? 'Verdict: yes, worth testing. It gets you there sooner and leaves you better off.' : ef.yrs > 0 ? 'Verdict: a trade-off. It gets you there sooner, but leaves about ' + short(-ef.dHave) + ' less in the pot at ' + ra + '. Only worth it if the earlier date matters more than the money.' : ef.dHave >= 500 ? 'Verdict: a small plus. Same stop age, about ' + short(ef.dHave) + ' more in the pot.' : 'Verdict: not on these numbers. It does not get you there sooner' + (ef.dHave <= -500 ? ' and leaves about ' + short(-ef.dHave) + ' less in the pot.' : '.');
        push({ id: 'prop-' + o.key, title: o.name, why: DEF[o.key] || (o.desc || ''), verdict, ef, alts: o.key === 'investsell' ? isAlt : '', btn: 'Try it as a what-if', onBtn: ask(o.name, o.mods), big: true, when: 'Big decision', eo: true });
      });
    } catch (e) {}
    if (!cands.length) return off;
    // keep one move per group (the best), so alternatives do not clutter the list
    cands.sort((a, b) => b.score - a.score);
    const seen = {}, kept = cands.filter((c) => { if (!c.grp) return true; if (seen[c.grp]) return false; seen[c.grp] = 1; return true; });
    const wf = full ? (s.pathWho || 'all') : 'all';
    const inView = (c) => wf === 'all' || (wf === 'both' ? c.who === 'both' : c.who === 'both' || c.who === wf);
    const quick = kept.filter((c) => !c.big && inView(c)), big = kept.filter((c) => c.big && inView(c));
    const ordered = quick.concat(big);
    const best = quick.find((c) => c.tier >= 2) || null;
    const ageTxt = (e) => (e === null ? 'Not by 75' : 'Stop at ' + e);
    const lim = full ? 99 : 3, onActs = sh.actions || [], whoTxt = (w) => (w === 'a' ? nameA : w === 'b' ? nameB : couple0 ? 'Both of you' : ''), whoBg = (w) => (w === 'a' ? '#D6E4FF' : w === 'b' ? '#FFD9EC' : '#E4F6EC');
    const rows = ordered.map((c, i) => {
      const y = c.ef.yrs, good = c.tier >= 2, same = c.tier === 0, trade = c.tier === 1, isB = !!best && c.id === best.id;
      const gain = Math.abs(y) >= 90 ? (y > 0 ? 'Makes it possible' : 'Puts it out of reach') : y > 0 ? y + (y === 1 ? ' year sooner' : ' years sooner') : y < 0 ? Math.abs(y) + (y === -1 ? ' year later' : ' years later') : 'Same stop age';
      const pot = Math.abs(c.ef.dHave) < 500 ? 'About the same at ' + ra : (c.ef.dHave > 0 ? '+' : '-') + short(c.ef.dHave) + (c.ef.dHave > 0 ? ' better off at ' : ' worse off at ') + ra;
      const first = i === 0 || (c.big && !ordered[i - 1].big);
      return { n: String(i + 1), title: c.title, why: c.why, alts: c.alts || '', altsOn: !!c.alts, showOn: String(c.id).indexOf('prop-') === 0, onShow: () => this.jump11('sec-propcmp'), stop: c.custom ? c.custom.stop : ageTxt(c.ef.e), gain: c.custom ? c.custom.gain : gain, pot: c.custom ? c.custom.pot : pot, isBest: isB, bg: good ? (isB ? '#C9F2E1' : '#EAF8F1') : trade ? '#FFF1C9' : '#F4F0E8', gainCol: good ? '#14754A' : trade ? '#8A5A00' : same ? '#3A4266' : '#B3261E', btn: c.btn, onBtn: c.onBtn, hd: c.big ? 'THE PROPERTY QUESTION: THESE USE THE SAME MONEY, SO PICK AT MOST ONE' : 'QUICK WINS: DO THESE FIRST', hdOn: first, show: i < lim, verdictOn: !!c.verdict, verdict: c.verdict || '', eoOn: !!c.eo, whoTxt: whoTxt(c.who), whoOn: !!whoTxt(c.who), whoBg: whoBg(c.who), whenTxt: c.when || '', onList: onActs.some((a) => a.key === 'path:' + c.id), addOn: c.id !== 'cuts', addLbl: onActs.some((a) => a.key === 'path:' + c.id) ? 'On my list \u2713' : 'Add to my actions', addBg: onActs.some((a) => a.key === 'path:' + c.id) ? '#7ED9B5' : '#fff', onAdd: () => this.actFlag({ key: 'path:' + c.id, src: 'path', title: c.title, why: c.why, owner: couple0 ? c.who : '' }, 'do'), tag: isB ? 'BEST NEXT MOVE' : c.big ? (good ? 'BIG PRIZE, BIG RISK' : trade ? 'SOONER, BUT COSTS YOU' : 'NOT WORTH IT NOW') : good ? 'WORTH A GO' : trade ? 'SOONER, BUT COSTS YOU' : same ? 'NO REAL CHANGE' : 'NOT WORTH IT NOW' };
    });
    const head = best ? 'Start with: ' + best.title.charAt(0).toLowerCase() + best.title.slice(1) : 'No quick win beats where you are today';
    const sub = (b0 === null ? 'Today you could not stop by 75.' : 'Today you could stop work at ' + b0 + '.') + (best ? ' This move gets you to ' + (best.ef.e === null ? 'not by 75' : best.ef.e) + (best.ef.yrs > 0 && best.ef.yrs < 90 ? ', ' + best.ef.yrs + (best.ef.yrs === 1 ? ' year' : ' years') + ' sooner.' : ', and ' + (best.ef.dHave >= 500 ? short(best.ef.dHave) + ' more in your pot.' : 'it helps.')) : ' Try the big decision below or change your goal.');
        // who chips, "all together" effect, and the things an accountant would raise but we cannot put a number on
    const whoChips = () => { const all = kept.concat(asks), cnt = (f) => all.filter(f).length; return [['all', 'Everyone', all.length], ['a', nameA, cnt((c) => c.who === 'both' || c.who === 'a')], ['b', nameB, cnt((c) => c.who === 'both' || c.who === 'b')], ['both', 'Both of you', cnt((c) => c.who === 'both')]]; };
    const mkChips = () => whoChips().map((w) => ({ label: w[1], n: String(w[2]), on: wf === w[0], bg: wf === w[0] ? '#FFC83D' : '#fff', aria: 'Show moves for ' + w[1], onClick: () => this.setState({ pathWho: w[0] }) }));
    let tog = '', togOn = false;
    if (full) { try {
      const seenT = {}, tm = []; quick.forEach((c) => (c.mods || []).forEach((m) => { if (m.type === 'cost' || !seenT[m.type]) { seenT[m.type] = 1; tm.push(m); } }));
      if (tm.length >= 2) { const c = calcMods(fresh(tm)), ef = eff(E(c), gapOf(c) - gap0); togOn = true; tog = 'All the moves that change your plan, done together: ' + (ef.e === null ? 'not by 75' : 'stop at ' + ef.e) + (ef.yrs > 0 && ef.yrs < 90 ? ', ' + ef.yrs + (ef.yrs === 1 ? ' year' : ' years') + ' sooner' : '') + ', ' + (Math.abs(ef.dHave) < 500 ? 'about the same pot' : (ef.dHave > 0 ? '+' : '-') + short(ef.dHave) + ' in the pot') + ' at ' + ra + '. Moves overlap, so this is the whole plan re-run, not a sum.'; }
    } catch (e) {} }
    const asks = [], A = (id, who, title, why) => { asks.push({ id, who, title, why }); };
    if (full || stp === 10) { try {
      const holds = sh.holdings || [], supOf = (own) => holds.filter((h) => h.kind === 'super' && h.owner === own).reduce((t, h) => t + (Number(h.bal) || 0), 0);
      const pp = [{ k: 'a', n: nameA, sal: Number(sh.salary) || 0 }].concat(couple0 ? [{ k: 'b', n: nameB, sal: Number(sh.salary2) || 0 }] : []);
      pp.forEach((q) => {
        const w = couple0 ? q.k : 'both', pre = couple0 ? q.n + ': ' : '';
        if (holds.length && q.sal > 0 && supOf(q.k) > 0 && supOf(q.k) < 500000) A('carry' + q.k, w, pre + 'Ask about catching up unused super cap', 'With under $500,000 in super you may be able to use unused concessional cap from the last five years. It lets you put in more than the yearly cap, taxed at 15%. Your accountant can check what is unused.');
        A('bdn' + q.k, w, pre + 'Check who your super goes to', 'Super is not covered by your will. A binding death benefit nomination says who gets it, and many lapse after three years unless they are non-lapsing. Ask the fund which you have.');
      });
      const sa = supOf('a'), sb = supOf('b'), lo = Math.min(sa, sb), hi = Math.max(sa, sb);
      if (couple0 && (Math.abs((Number(sh.age) || 0) - (Number(sh.age2) || 0)) >= 5 || (lo > 0 && hi / lo >= 1.5))) A('split', 'both', 'Ask about splitting super contributions', 'You can move up to 85% of last year\'s concessional contributions into your partner\'s fund. It can even out balances, and the younger one can access it later. Worth a chat when ages or balances differ a lot.');
      A('ip', 'both', 'Check income protection is paid the tax-smart way', 'Premiums for income protection held outside super are tax deductible. Ask whether yours is, and whether the cover matches what you actually earn.');
      if ((sh.inherit || []).length) A('inh', 'both', 'Plan before the inheritance lands', 'Decide now where it goes: the home loan, super (within the caps) or investments. A lump sum is easier to place well when the plan is already agreed.');
    } catch (e) {} }
    const askRows = asks.filter(inView).map((a, i) => { const key = 'path:' + a.id, on = onActs.some((x) => x.key === key); return { n: String(i + 1), title: a.title, why: a.why, whoTxt: whoTxt(a.who), whoOn: !!whoTxt(a.who), whoBg: whoBg(a.who), onList: on, addLbl: on ? 'On my list \u2713' : 'Add to my actions', addBg: on ? '#7ED9B5' : '#fff', onAdd: () => this.actFlag({ key, src: 'path', title: a.title, why: a.why, owner: couple0 ? a.who : '' }, 'ask') }; });
    const moreTxt = full ? '' : 'See all ' + (ordered.length) + ' moves on the Path tab';
    return { pathOn: true, pathRows: rows, pathHead: head, pathSub: sub, pathHasProp: hasProp, pathMoreOn: !full && ordered.length > rows.filter((x) => x.show).length, pathMoreTxt: moreTxt, onPathMore: () => this.goStep(11), pathWhoOn: full && couple0, pathWho: mkChips(), pathTogOn: togOn, pathTog: tog, pathAskOn: askRows.length > 0, pathAsk: askRows, pathNone: full && rows.length === 0, onShowdown: () => this.jump11('sec-propcmp') };
  }
  growVals(s, sh, r, act) {
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const marg = (x) => (x <= 18200 ? 0 : x <= 45000 ? 0.15 : x <= 135000 ? 0.30 : x <= 190000 ? 0.37 : 0.45) + 0.02;
    const base = this.calc(sh, act, false, true); if (!base) return { grOn: false };
    const gk = 'grGrow', g0 = (s.tipVal || {})[gk], gr = Math.min(8, Math.max(1, g0 === undefined || g0 === null ? 4 : Number(g0))), key = 'grPrice', v0 = (s.tipVal || {})[key], price = Math.min(1500000, Math.max(200000, v0 === undefined || v0 === null ? 600000 : Number(v0)));
    const top = Math.max(Number(sh.salary) || 0, sh.who === 'couple' ? Number(sh.salary2) || 0 : 0), tax = Math.round(marg(top) * 100);
    const home = (sh.debts || []).find((d) => /home/i.test(d.name || '')), rate = Math.min(9, Math.max(4, Number(home && home.rate) || 6.2));
    const dep = 20, buyPct = 5, up = price * (dep + buyPct) / 100, holdY = Math.max(3, Math.round(base.ra - sh.age));
    const deal = { id: 'gr' + Math.round(price / 1000), name: 'Second investment property', on: true, buyIn: 0, buyCostPct: buyPct, ptype: 'io', term: 30, extra: 0, vac: 2, mgmt: 7, cRates: 0, cIns: 0, cRep: 0, cStrata: 0, cLand: 0, cOther: Math.round(price * 0.012), rentG: 0, depr: 0, exit: 'years', sellPct: 3, price, dep, rate, growth: gr, tax, hold: holdY, rent: Math.round(price * 0.04 / 52), cgtRule: 'new', ngOff: true };
    let sim = null; try { sim = this.dealSim(deal, sh, base.ra); } catch (e) { sim = null; }
    const rows = sim && sim.rows ? sim.rows : [], avgNet = rows.length ? rows.reduce((t, q) => t + q.net, 0) / rows.length : 0, holdYr = Math.max(0, -avgNet);
    const withMod = (mod) => this.calc(sh, Object.assign({}, act, { mods: (act.mods || []).concat([mod]) }), false, true);
    const shMod = { id: 'grs', type: 'invest', on: true, amt: 0, monthly: Math.round(holdYr / 12 / 10) * 10 }, prMod = { id: 'grp', type: 'deal', on: true, dealId: deal.id, deal };
    const cS = holdYr > 0 ? withMod(shMod) : base, cP = withMod(prMod);
    const age = (c) => c && c.earliest !== null && c.earliest !== undefined ? 'Age ' + c.earliest : 'Not by 75';
    const dv = (c) => { const d = (c.have || 0) - (base.have || 0); return (Math.abs(d) < 500 ? 'Same as today' : (d > 0 ? '+' : '-') + short(Math.abs(d)) + ' vs today'); };
    const tiles = [
      { name: 'Do nothing', big: age(base), sub: 'Pot at ' + base.ra + ': ' + short(base.have || 0), delta: 'Where you are now', risk: 'Nothing new to go wrong. Nothing new to grow either.', btn: '', onBtn: () => {}, col: '#EDEBFF', win: false },
      { name: 'Same money into shares', big: age(cS), sub: 'Pot at ' + base.ra + ': ' + short(cS.have || 0), delta: dv(cS), risk: 'Markets can fall 30% in a bad year. Easy to sell if you need it. You add ' + money(holdYr / 12) + ' a month, the same as the property would cost you.', btn: holdYr > 0 ? 'Add to a what-if' : '', onBtn: () => this.askScen('Invest ' + money(holdYr / 12) + ' a month in shares', [{ id: 'm' + Date.now() + 'gs', type: 'invest', on: true, amt: 0, monthly: shMod.monthly }]), col: '#D7F1E3', win: false },
      { name: 'Buy a ' + short(price) + ' property', big: age(cP), sub: 'Pot at ' + base.ra + ': ' + short(cP.have || 0), delta: dv(cP), risk: 'Needs about ' + short(up) + ' up front and ' + money(holdYr) + ' a year to hold. Empty months, rate rises and repairs are on you. Slow to sell.', btn: 'Try it as a what-if', onBtn: () => this.askScen('Buy a ' + short(price) + ' investment property', [{ id: 'm' + Date.now() + 'gp', type: 'deal', on: true, dealId: deal.id, deal }]), col: '#FFE1D6', win: false }
    ];
    const best = tiles.reduce((b, t, i) => { const c = [base, cS, cP][i]; const sc2 = (c.earliest === null || c.earliest === undefined ? 99 : c.earliest) * -1e9 + (c.have || 0); return !b || sc2 > b.sc ? { i, sc: sc2 } : b; }, null);
    tiles.forEach((t, i) => { t.win = best && best.i === i; });
    const cs2 = [base, cS, cP], gap = (cs2[best.i].have || 0) - Math.max.apply(null, cs2.filter((c, i) => i !== best.i).map((c) => c.have || 0)), close = best.i !== 0 && gap < 40000 && cs2[best.i].earliest === cs2.filter((c, i) => i !== best.i).sort((a2, b2) => (b2.have || 0) - (a2.have || 0))[0].earliest;
    const verdict = close ? 'On these assumptions it is a close call. Change the price growth and see how sensitive it is.' : best.i === 2 ? 'On these assumptions the property comes out on top. Run it through the Property showdown before you trust that.' : best.i === 1 ? 'On these assumptions, the same money in shares beats the property, with much less hassle and risk.' : 'On these assumptions, neither beats leaving things as they are.';
    return { grNum: { price, holdYr, up, e: [base.earliest, cS.earliest, cP.earliest], h: [base.have || 0, cS.have || 0, cP.have || 0] }, grOn: true, grPrice: money(price), grGrowTxt: gr + '% a year', grSl2: { key: 'gr-' + gk, min: 1, max: 8, step: 0.5, val: gr, onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [gk]: Number(e.target.value) }) }) }, grSl: { key: 'gr-' + key, min: 200000, max: 1500000, step: 25000, val: price, onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [key]: Number(e.target.value) }) }) }, grTiles: tiles, grVerdict: verdict, grUp: short(up), grHold: money(holdYr), grAssume: 'Assumes ' + dep + '% deposit plus ' + buyPct + '% costs, interest only at ' + rate + '%, rent 4% of price, running costs 1.2%, prices up ' + gr + '% a year, sold when you stop work, tax at ' + tax + '%. Shares use the return in your plan settings.', grShow: () => this.jump11('sec-propcmp') };
  }
  insVals(s, sh) {
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); }, short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const list = Array.isArray(sh.insur) ? sh.insur : [], couple = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse';
    const set = (fn) => this.updSh({ insur: fn(list.slice()) }), upd = (id, p) => set((l) => l.map((x) => x.id === id ? Object.assign({}, x, p) : x));
    const KINDS = [['life', 'Life', 'Paid to your family if you die.'], ['tpd', 'TPD', 'A lump sum if you can never work again.'], ['trauma', 'Trauma', 'A lump sum for a serious illness.'], ['ip', 'Income protection', 'Monthly pay if illness or injury stops you working.']];
    const kn = (k) => KINDS.find((x) => x[0] === k) || KINDS[0], who = (w) => w === 'b' ? nB : nA, num = (e) => Math.max(0, Number(e.target.value) || 0);
    const pill = (on, label, onClick) => ({ label, pressed: on, bg: on ? '#FFC83D' : '#FFFFFF', onClick });
    const rows = list.map((x) => {
      const k = kn(x.kind), w = x.who === 'b' && couple ? 'b' : 'a', sup = x.where === 'super', isIp = x.kind === 'ip', sum = Number(x.sum) || 0, prem = Number(x.prem) || 0, endA = Number(x.endAge) || 0;
      const pays = isIp ? 'Pays ' + money(sum) + ' a month' : 'Pays ' + money(sum);
      const when = x.kind === 'life' ? ' if ' + who(w) + ' dies' : x.kind === 'tpd' ? ' if ' + who(w) + ' can never work again' : x.kind === 'trauma' ? ' if ' + who(w) + ' has a serious illness' : ' if ' + who(w) + ' cannot work';
      const summary = (sum > 0 ? pays + when + (endA > 0 ? ', until age ' + endA : '') + '. ' : 'Add the cover amount so we can total it up. ') + (x.paidTo ? 'It goes to ' + x.paidTo + '. ' : '') + (prem > 0 ? (sup ? 'The ' + money(prem) + ' a year premium comes out of your super balance, so it is not in your Costs.' : 'The ' + money(prem) + ' a year premium is a real cost: make sure it is in your Costs.') : '');
      return { title: (x.insurer ? x.insurer + ' ' : '') + k[1], what: k[2], insurer: x.insurer || '', ref: x.ref || '', sum: sum || '', prem: prem || '', endAge: endA || '', paidTo: x.paidTo || '', note: x.note || '', sumLabel: isIp ? 'Pays, $ a month' : 'Cover amount, $', summary, showWho: couple,
        kindOpts: KINDS.map((o) => pill(x.kind === o[0] || (!x.kind && o[0] === 'life'), o[1], () => upd(x.id, { kind: o[0] }))), whoOpts: [pill(w === 'a', nA, () => upd(x.id, { who: 'a' })), pill(w === 'b', nB, () => upd(x.id, { who: 'b' }))], whereOpts: [pill(!sup, 'Outside super', () => upd(x.id, { where: 'own' })), pill(sup, 'Inside super', () => upd(x.id, { where: 'super' }))],
        onInsurer: (e) => upd(x.id, { insurer: e.target.value.slice(0, 50) }), onRef: (e) => upd(x.id, { ref: e.target.value.slice(0, 40) }), onSum: (e) => upd(x.id, { sum: num(e) }), onPrem: (e) => upd(x.id, { prem: num(e) }), onEnd: (e) => upd(x.id, { endAge: Math.min(110, Math.round(num(e))) }), onPaid: (e) => upd(x.id, { paidTo: e.target.value.slice(0, 60) }), onNote: (e) => upd(x.id, { note: e.target.value.slice(0, 200) }),
        onDel: () => set((l) => l.filter((y) => y.id !== x.id)), delAria: 'Delete this policy', ...linkFields(x.doc, (v) => upd(x.id, { doc: v }), 'Link to the policy documents for ' + (x.insurer || 'this policy')), insAria: 'Insurer', refAria: 'Policy or member number', sumAria: 'Cover amount', premAria: 'Premium a year', endAria: 'Cover ends at age', paidAria: 'Who it is paid to', noteAria: 'Notes' };
    });
    const people = couple ? [['a', nA], ['b', nB]] : [['a', nA]];
    const tot = people.map((pp) => { const mine = list.filter((x) => (x.who === 'b' && couple ? 'b' : 'a') === pp[0]), sm = (kd) => mine.filter((x) => (x.kind || 'life') === kd).reduce((t, x) => t + (Number(x.sum) || 0), 0); return { name: pp[1], life: sm('life'), tpd: sm('tpd'), trauma: sm('trauma'), ip: sm('ip') }; });
    const cards = [];
    tot.forEach((t) => { cards.push({ big: t.life > 0 ? short(t.life) : 'None recorded', label: t.name + ': life cover', sub: t.life > 0 ? 'paid to your family' : 'check your super fund too' }); cards.push({ big: t.tpd > 0 ? short(t.tpd) : 'None recorded', label: t.name + ': TPD', sub: t.tpd > 0 ? 'if you can never work again' : 'check your super fund too' }); if (t.trauma > 0) cards.push({ big: short(t.trauma), label: t.name + ': trauma', sub: 'serious illness' }); if (t.ip > 0) cards.push({ big: short(t.ip) + '/mo', label: t.name + ': income protection', sub: 'if you cannot work' }); });
    const premOut = list.filter((x) => x.where !== 'super').reduce((t, x) => t + (Number(x.prem) || 0), 0), premSup = list.filter((x) => x.where === 'super').reduce((t, x) => t + (Number(x.prem) || 0), 0);
    const premTxt = list.length ? 'Premiums: ' + money(premOut) + ' a year outside super (a real cost for your Costs list) and ' + money(premSup) + ' a year inside super (comes out of your super balance).' : '';
    const add = (kind) => set((l) => l.concat([{ id: 'in' + Date.now() + Math.floor(Math.random() * 1000), kind, who: 'a', where: 'own', insurer: '', ref: '', sum: 0, prem: 0, endAge: 0, paidTo: '', note: '' }]));
    return { insRows: rows, insHas: rows.length > 0, insEmpty: rows.length === 0, insCards: cards, insPrem: premTxt, insPremOn: !!premTxt, insAdd: KINDS.map((o) => ({ label: '+ ' + o[1], onClick: () => add(o[0]) })) };
  }
  // Wills and other paperwork: where each one is kept, plus a link, so it can be found in a hurry
  docsVals(s, sh) {
    const list = Array.isArray(sh.docs) ? sh.docs : [], couple = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse', YRn = new Date().getFullYear();
    const KINDS = [['will', 'Will', 'Who gets what, and who carries it out.'], ['poa', 'Power of attorney', 'Who can manage money for you if you cannot.'], ['acd', 'Medical wishes', 'Your health care choices, and who speaks for you.'], ['bdn', 'Super nomination', 'Who your super fund pays if you die.'], ['fun', 'Funeral plan', 'What you want, and anything prepaid.'], ['other', 'Other', 'Anything else worth finding in a hurry.']];
    const kn = (k) => KINDS.find((x) => x[0] === k) || KINDS[5], set = (fn) => this.updSh({ docs: fn(list.slice()) }), upd = (id, p) => set((l) => l.map((x) => x.id === id ? Object.assign({}, x, p) : x));
    const pill = (on, label, onClick) => ({ label, pressed: on, bg: on ? '#FFC83D' : '#FFFFFF', onClick });
    const rows = list.map((x) => {
      const k = kn(x.kind), w = couple ? (x.who === 'b' ? 'b' : x.who === 'both' ? 'both' : 'a') : 'a', yr = Number(x.year) || 0, old = yr > 0 && YRn - yr >= 4;
      const whoT = couple ? (w === 'a' ? nA : w === 'b' ? nB : 'Both of you') : '';
      return Object.assign({ title: k[1] + (whoT ? ' · ' + whoT : ''), what: k[2], name: x.name || '', where: x.where || '', year: yr || '', showWho: couple,
        kindOpts: KINDS.map((o) => pill(k[0] === o[0], o[1], () => upd(x.id, { kind: o[0] }))), whoOpts: [pill(w === 'a', nA, () => upd(x.id, { who: 'a' })), pill(w === 'b', nB, () => upd(x.id, { who: 'b' })), pill(w === 'both', 'Both', () => upd(x.id, { who: 'both' }))],
        review: yr ? (old ? 'Last reviewed ' + yr + '. Worth a look: wills and nominations are best checked every three to five years, and after any big life change.' : 'Last reviewed ' + yr + '.') : 'Add the year you last reviewed it.', reviewCol: old ? '#8A5A00' : '#3A4266',
        onName: (e) => upd(x.id, { name: e.target.value.slice(0, 80) }), onWhere: (e) => upd(x.id, { where: e.target.value.slice(0, 100) }), onYear: (e) => upd(x.id, { year: Math.max(0, Math.min(YRn, Math.round(Number(e.target.value) || 0))) }),
        onDel: () => set((l) => l.filter((y) => y.id !== x.id)), delAria: 'Delete this document', nameAria: 'What it is called', whereAria: 'Where the original is kept', yearAria: 'Year last reviewed' }, linkFields(x.doc, (v) => upd(x.id, { doc: v }), 'Link to the ' + k[1].toLowerCase()));
    });
    const add = (kind) => set((l) => l.concat([{ id: 'dc' + Date.now() + Math.floor(Math.random() * 1000), kind, who: 'a', name: '', where: '', year: 0 }]));
    const have = new Set(list.map((x) => x.kind)), missing = ['will', 'poa', 'bdn'].filter((k) => !have.has(k)).map((k) => kn(k)[1].toLowerCase());
    const dts = (sh.debts || []).filter((d) => d && (Number(d.bal) > 0 || d.doc)), setDoc = (id, v) => this.updSh({ debts: (sh.debts || []).map((d) => { if (d.id !== id) return d; const m = Object.assign({}, d); if (v) m.doc = v; else delete m.doc; return m; }) });
    const docLoans = dts.map((d) => Object.assign({ name: d.name || 'Loan', sub: '$' + fmtN(Number(d.bal) || 0) + (loanFor(sh, d, this.homeLoanIds(sh)).label ? ' · on ' + (loanFor(sh, d, this.homeLoanIds(sh)).kind === 'home' ? 'your home' : loanFor(sh, d, this.homeLoanIds(sh)).label) : '') + (isFamLoan(d) ? ' · family loan: keep the signed agreement here' : isCard(d) ? ' · credit card: no contract needed, a statement link is optional' : ' · loan contract or statement'), has: !!d.doc || isCard(d), tick: d.doc ? '\u2713 Linked' : (isCard(d) ? 'Optional' : 'No link yet'), tickBg: d.doc ? '#CFF5E3' : (isCard(d) ? '#fff' : '#FFF1C9') }, linkFields(d.doc, (v) => setDoc(d.id, v), 'Link to the contract for ' + (d.name || 'this loan'))));
    const loanMiss = docLoans.filter((x) => !x.has).length, loanSum = docLoans.length ? (loanMiss === 0 ? 'Every loan has a contract link.' : loanMiss + ' of ' + docLoans.length + ' loans have no contract link yet.') : '';
    // Vehicles: the plate, when rego and insurance run out, the VIN and links to the certificates, kept with the car
    const setVeh = (id, patch) => this.updSh({ assets: (sh.assets || []).map((a) => { if (a.id !== id) return a; const m = Object.assign({}, a, patch); Object.keys(patch).forEach((k) => { if (patch[k] === '' || patch[k] === undefined) delete m[k]; }); return m; }) });
    const MON3 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], dts3 = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? +m[3] + ' ' + MON3[+m[2] - 1] + ' ' + m[1] : ''; };
    const dueIn = (iso) => { const t = Date.parse(iso); return isFinite(t) ? Math.round((t - Date.now()) / 864e5) : null; };
    const stat = (label, iso) => { const n = dueIn(iso); if (n === null) return ''; return n < 0 ? label + ' ran out ' + dts3(iso) : n <= 60 ? label + ' due in ' + n + ' days (' + dts3(iso) + ')' : label + ' to ' + dts3(iso); };
    const docVehs = (sh.assets || []).filter((a) => isVehicle(a)).map((a) => {
      const T = (lbl, k, aria, ph, type) => ({ lbl, aria, ph: ph || '', type: type || 'text', v: a[k] || '', onC: (e) => setVeh(a.id, { [k]: String(e.target.value || '').trim().slice(0, 80) }) });
      const rn = dueIn(a.regoExp), inn = dueIn(a.insExp), soon = (rn !== null && rn <= 60) || (inn !== null && inn <= 60);
      return Object.assign({ name: a.name || 'Vehicle', sub: [a.spec, a.rego ? 'Plate ' + a.rego : '', stat('Rego', a.regoExp), stat('Insurance', a.insExp), Number(a.insVal) > 0 ? 'Insured for $' + fmtN(Number(a.insVal)) : ''].filter(Boolean).join(' · ') || 'Add the plate, rego and insurance dates and links to the certificates', tick: soon ? 'Renewal due soon' : (a.insDoc || a.regDoc ? '\u2713 Linked' : 'Details'), tickBg: soon ? '#FFD3C9' : (a.insDoc || a.regDoc ? '#CFF5E3' : '#fff'),
        fields: [T('Make, model and year', 'spec', 'Make, model and year of ' + (a.name || 'this vehicle'), 'e.g. 2024 Toyota RAV4, hybrid'), T('Number plate', 'rego', 'Number plate of ' + (a.name || 'this vehicle')), T('Rego expires', 'regoExp', 'Registration expiry date', '', 'date'), T('VIN', 'vin', 'VIN of ' + (a.name || 'this vehicle')), T('Insurer', 'insurer', 'Car insurer', 'Your insurer'), T('Policy number', 'insPol', 'Car insurance policy number'), T('Insurance renews', 'insExp', 'Car insurance renewal date', '', 'date'), T('Insured for $', 'insVal', 'Amount the car is insured for', '', 'number')],
        ins: linkFields(a.insDoc, (v) => setVeh(a.id, { insDoc: v }), 'Link to the insurance certificate of currency for ' + (a.name || 'this vehicle')), reg: linkFields(a.regDoc, (v) => setVeh(a.id, { regDoc: v }), 'Link to the registration certificate for ' + (a.name || 'this vehicle')) });
    });
    return { docVehs, docVehOn: docVehs.length > 0, docLoans, docLoanOn: docLoans.length > 0, docLoanSum: loanSum, docRows: rows, docHas: rows.length > 0, docEmpty: rows.length === 0, docAdd: KINDS.map((o) => ({ label: '+ ' + o[1], onClick: () => add(o[0]) })), docMissOn: missing.length > 0 && rows.length > 0, docMiss: 'Not recorded yet: ' + missing.join(', ') + '.' };
  }
  homeVals(s, sh, r, act, shB, O) {
    const money = (n) => '$' + fmtN(n);
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const fmtD = (d) => d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    const couple = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse';
    const now = new Date(), YR = now.getFullYear(), a1n = Number(sh.age) || 40, a2n = Number(sh.age2) || a1n, endYr = YR + Math.max(1, 95 - a1n);
    const X = (yr) => Math.max(0, Math.min(100, (yr - YR) / Math.max(1, endYr - YR) * 100));
    const COL = { a: '#FFC83D', b: '#8FA8FF' }, res = this._cmpRes || {};
    const shown = (sc) => {
      const c = res[sc.id]; if (!c) return null;
      const a1 = c.earliest !== null && c.earliest !== undefined ? c.earliest : c.ra;
      const a2 = couple ? (Number(sc.retireB) > 0 ? Number(sc.retireB) : Math.round(a2n + Math.max(a1, a1n) - a1n)) : null;
      return { a1, a2, ok: c.earliest !== null && c.earliest !== undefined };
    };
    const actSc = s.scenarios.find((x) => x.id === act.id) || s.scenarios[0], vAct = shown(actSc);
    const use = s.scUse || {}, base = s.scenarios[0];
    const others = s.scenarios.slice(1).map((sc, i) => ({ sc, i, n: use[sc.id] || 0 })).sort((a, b) => (b.n - a.n) || (a.i - b.i)).slice(0, 2).map((x) => x.sc);
    const GCOL = ['#FF7A66', '#9B7BFF'];
    // ---- the road: one lane for each of you, with your own retirement age
    const lane = (who, name, aNow, aRet, ok, withEnd, ghosts) => {
      const yRet = YR + Math.max(0, aRet - aNow), yPen = YR + Math.max(0, 67 - aNow);
      const raw = [
        { l: 'Today', sub: 'age ' + aNow, yr: YR, bg: '#FFFFFF', go: () => this.goStep(1), aria: name + ' today, age ' + aNow },
        { l: 'Retire at ' + aRet, sub: String(yRet) + (ok ? '' : ', not funded yet'), yr: yRet, bg: ok ? COL[who] : '#FFFFFF', go: () => this.homeGo(11, 'sec-actions'), aria: name + ' retires at ' + aRet + ' in ' + yRet },
        { l: 'Pension age', sub: '67, ' + yPen, yr: yPen, bg: '#FFFFFF', go: () => this.goStep(9), aria: name + ' Age Pension age, 67, in ' + yPen }
      ];
      if (withEnd) raw.push({ l: 'Plan ends', sub: '95', yr: endYr, bg: '#FFFFFF', go: () => this.goStep(1), aria: 'Plan ends at 95' });
      const pins = raw.filter((x) => x.yr <= endYr).sort((a, b) => a.yr - b.yr).map((x, i) => {
        const left = X(x.yr), tx = left < 10 ? '0' : left > 90 ? '-100%' : '-50%', ta = left < 10 ? 'left' : left > 90 ? 'right' : 'center', up = i % 2 === 1;
        return { label: x.l, sub: x.sub, go: x.go, aria: x.aria + '. Tap to see where it comes from.',
          boxStyle: 'position:absolute;left:' + left.toFixed(1) + '%;top:0;width:0;height:84px;background:none;border:0;padding:0;margin:0;cursor:pointer;overflow:visible',
          dotStyle: 'position:absolute;left:-10px;top:34px;width:20px;height:20px;border-radius:50%;box-sizing:border-box;border:3px solid #1B2340;background:' + x.bg,
          lblStyle: 'position:absolute;left:0;' + (up ? 'top:0' : 'top:58px') + ';transform:translateX(' + tx + ');text-align:' + ta + ';white-space:nowrap;font-size:12px;line-height:1.25;color:#3A4266;font-weight:700' };
      });
      const cut2 = Math.max(X(yRet), X(yPen)), seg = (a, b, c) => b - a > 0.2 ? [{ style: 'position:absolute;top:40px;height:8px;left:' + a.toFixed(1) + '%;width:' + (b - a).toFixed(1) + '%;background:' + c }] : [];
      const segs = seg(0, X(yRet), '#7ED9B5').concat(seg(X(yRet), cut2, '#FFC83D'), seg(cut2, 100, '#8FA8FF'));
      const gh = (ghosts || []).map((g) => ({ tip: g.tip, style: 'position:absolute;left:calc(' + X(g.yr).toFixed(1) + '% - 7px);top:37px;width:14px;height:14px;box-sizing:border-box;transform:rotate(45deg);border:2px solid #1B2340;background:' + g.col + ';z-index:2' }));
      return { name, col: COL[who], sub: 'retires at ' + aRet + ' (' + yRet + ')', pins, segs, ghosts: gh };
    };
    const lanes = [];
    if (vAct) {
      const gA = [], gB = [];
      others.filter((sc) => sc.id !== act.id).forEach((sc, i) => { const v = shown(sc); if (!v) return; gA.push({ yr: YR + Math.max(0, v.a1 - a1n), col: GCOL[i], tip: sc.name + ': ' + nA + ' retires at ' + v.a1 }); if (couple) gB.push({ yr: YR + Math.max(0, v.a2 - a2n), col: GCOL[i], tip: sc.name + ': ' + nB + ' retires at ' + v.a2 }); });
      if (act.id !== base.id) { const v = shown(base); if (v) { gA.push({ yr: YR + Math.max(0, v.a1 - a1n), col: '#FFFFFF', tip: base.name + ': ' + nA + ' retires at ' + v.a1 }); if (couple) gB.push({ yr: YR + Math.max(0, v.a2 - a2n), col: '#FFFFFF', tip: base.name + ': ' + nB + ' retires at ' + v.a2 }); } }
      lanes.push(lane('a', nA, a1n, vAct.a1, vAct.ok, true, gA));
      if (couple) lanes.push(lane('b', nB, a2n, vAct.a2, vAct.ok, false, gB));
    }
    // ---- your two most-used what-ifs, on the same years
    const dot = (yr, who, shift, tip) => ({ style: 'position:absolute;top:1px;left:calc(' + X(yr).toFixed(1) + '% - 8px + ' + shift + 'px);width:16px;height:16px;border-radius:50%;box-sizing:border-box;border:2px solid #1B2340;background:' + COL[who], tip });
    const planRows = [base].concat(others).map((sc) => {
      const v = shown(sc); if (!v) return null;
      const yA = YR + Math.max(0, v.a1 - a1n), dots = [dot(yA, 'a', 0, nA + ' retires at ' + v.a1 + ' (' + yA + ')')];
      let txt = v.ok ? (couple ? nA + ' ' + v.a1 + ' \u00b7 ' + nB + ' ' + v.a2 : 'Retire at ' + v.a1) : 'not by 75';
      if (couple) { const yB = YR + Math.max(0, v.a2 - a2n); dots.push(dot(yB, 'b', Math.abs(X(yB) - X(yA)) < 3 ? 9 : 0, nB + ' retires at ' + v.a2 + ' (' + yB + ')')); }
      const on = sc.id === s.active;
      return { name: sc.name + (on ? ' (you are here)' : ''), txt, dots, on, onPick: () => this.set({ active: sc.id }), aria: 'Switch to ' + sc.name + '. ' + txt,
        rowStyle: 'display:flex;flex-direction:column;gap:4px;text-align:left;width:100%;border:2px solid #1B2340;border-radius:14px;padding:8px 12px;cursor:pointer;font-family:inherit;color:#1B2340;background:' + (on ? '#FFF1C9' : '#FFFFFF') };
    }).filter(Boolean);
    // ---- do next
    const KL = { cut: ['Cut', '#E4452C', '#fff'], trim: ['Trim', '#1F8A8A', '#fff'], do: ['Do', '#F2A900', '#1B2340'], decide: ['Decide', '#7A4FD6', '#fff'], ask: ['Ask', '#4A5FD6', '#fff'] };
    const ord = { cut: 0, trim: 1, do: 2, decide: 3, ask: 4 }, list = (sh.actions || []);
    const open = list.filter((a) => !a.done && a.kind !== 'ask').sort((a, b) => (ord[a.kind] - ord[b.kind]) || ((Number(b.perMonth) || 0) - (Number(a.perMonth) || 0)));
    const nextA = open.slice(0, 3).map((a) => { const k = KL[a.kind] || KL.do; return { title: a.title, sub: a.due ? 'By ' + fmtD(new Date(a.due)) : k[0], chip: (a.kind === 'cut' || a.kind === 'trim') && Number(a.perMonth) > 0 ? 'saves ' + money(Number(a.perMonth) * 12) + ' a year' : k[0], chipBg: a.kind === 'cut' || a.kind === 'trim' ? '#E6F6EE' : '#FFF1C9', go: () => this.homeGo(11, 'sec-actions') }; });
    const qd = (this._qdef || []).filter((q) => !(s.done || {})[q.id] && !list.some((a) => a.key === 'q:' + q.id));
    const nextQ = qd.slice(0, 3 - nextA.length).map((q) => ({ title: q.title, sub: 'By ' + fmtD(q.due), chip: 'Quest', chipBg: '#EEF3FF', go: () => this.homeGo(11, 'sec-actions') }));
    const hmNext = nextA.concat(nextQ);
    const nAsk = list.filter((a) => a.kind === 'ask' && !a.done).length;
    // ---- the roadmap's "up next"
    const evs = [];
    list.filter((a) => !a.done && a.due && a.kind !== 'ask').forEach((a) => evs.push({ d: new Date(a.due), what: a.title, chip: 'Action', go: () => this.homeGo(11, 'sec-actions') }));
    (this._qdef || []).filter((q) => !(s.done || {})[q.id] && !list.some((a) => a.key === 'q:' + q.id)).slice(0, 3).forEach((q) => evs.push({ d: q.due, what: q.title, chip: 'Quest', go: () => this.homeGo(11, 'sec-actions') }));
    list.filter((a) => !a.done && a.kind === 'ask').slice(0, 1).forEach((a) => evs.push({ d: new Date(now.getTime() + 21 * 864e5), what: 'Ask your accountant: ' + a.title + (nAsk > 1 ? ' (and ' + (nAsk - 1) + ' more)' : ''), chip: 'Tax pack', go: () => this.homeGo(10, 'sec-asks') }));
    const yDate = (aNow, aTo, plusDays) => { const d = new Date(YR + Math.max(0, aTo - aNow), now.getMonth(), now.getDate()); d.setDate(d.getDate() + (plusDays || 0)); return d; };
    if (vAct) {
      evs.push({ d: yDate(a1n, vAct.a1), what: (couple ? nA + ' retires' : 'You retire') + ' at ' + vAct.a1, chip: 'Results', go: () => this.goStep(9) });
      if (couple) evs.push({ d: yDate(a2n, vAct.a2), what: nB + ' retires at ' + vAct.a2 + (Number(actSc.retireB) > 0 ? '' : ' (same year)'), chip: 'Goals', go: () => this.goStep(1) });
      evs.push({ d: yDate(a1n, 67, -91), what: (couple ? nA + ': ' : '') + 'Age Pension claim opens (13 weeks before 67)', chip: 'Results', go: () => this.goStep(9) });
    }
    const rmEvents = evs.filter((e) => e.d && !isNaN(e.d.getTime())).sort((a, b) => a.d - b.d).slice(0, 7).map((e) => ({ when: e.d.getFullYear() > YR + 1 && e.d.getTime() - now.getTime() > 400 * 864e5 ? String(e.d.getFullYear()) : fmtD(e.d), what: e.what, chip: e.chip, onGo: e.go }));
    // ---- where the money goes
    const pal = ['#FFC83D', '#FF7A66', '#7FD6B2', '#8FA8FF', '#FFB6D5', '#C9B6FF', '#9AD1F5'], cs = uiCosts(sh);
    const groups = this.catsOf(sh).map((c, i) => ({ id: c.id, name: c.name, c: pal[i % pal.length], v: cs.filter((x) => x.cat === c.id).reduce((t, x) => t + (Number(x.now) || 0), 0) })).filter((g) => g.v > 0).sort((a, b) => b.v - a.v);
    const gTot = groups.reduce((t, g) => t + g.v, 0) || 1;
    const ch = (label, step, id, cat) => ({ label, go: () => this.homeGo(step, id, cat) });
    return {
      homeTabs: [{ label: 'Cockpit', on: (s.homeTab || 'a') !== 'b' }, { label: 'Roadmap', on: s.homeTab === 'b' }].map((x) => ({ label: x.label, on: x.on, bg: x.on ? '#FFC83D' : '#FFFFFF', sh: x.on ? '3px 3px 0 #1B2340' : 'none', click: () => this.setState({ homeTab: x.label === 'Roadmap' ? 'b' : 'a' }, () => this.saveUi()) })),
      homeA: s.homeTab !== 'b', homeB: s.homeTab === 'b',
      hmWho: couple ? nA + ' is ' + a1n + ' and ' + nB + ' is ' + a2n + '.' : '', hmWhoOn: couple,
      roadName: actSc.name, roadLegend: others.filter((sc) => sc.id !== act.id).map((sc, i) => ({ label: sc.name, dot: 'display:inline-block;width:12px;height:12px;transform:rotate(45deg);border:2px solid #1B2340;background:' + GCOL[i] + ';margin-right:7px;vertical-align:-1px' })).concat(act.id !== base.id ? [{ label: base.name, dot: 'display:inline-block;width:12px;height:12px;transform:rotate(45deg);border:2px solid #1B2340;background:#FFFFFF;margin-right:7px;vertical-align:-1px' }] : []), roadLegOn: others.filter((sc) => sc.id !== act.id).length > 0 || act.id !== base.id, roadLanes: lanes, roadHas: lanes.length > 0, roadPlans: planRows, roadPlansOn: planRows.length > 1,
      hmChipsHave: [ch('Super', 2, 'sec-own'), ch('Shares and savings', 2, 'sec-own'), ch('Property', 4, 'sec-prop'), ch('Things you own', 2, 'sec-things')],
      hmChipsMonth: [ch('Pay', 1), ch('Costs', 6, 'sec-costs'), ch('Bills', 6, 'sec-bills')],
      hmChipsOwe: [ch('Loans', 3, 'sec-owe')], hmChipsLeave: [ch('Legacy', 5, 'sec-leg'), ch('Inheritances', 5, 'sec-inh')],
      hmNext, hmNextOn: hmNext.length > 0, hmNextSum: O.actCutOn ? O.actYrS + ' a year flagged, about ' + O.actRetS + ' by retirement.' : (list.length ? list.filter((a) => a.done).length + ' of ' + list.length + ' actions done.' : 'Flag a cost or a bank finding to start your list.'),
      hmNextChips: [ch('Action list', 11, 'sec-actions')].concat(nAsk ? [ch('Accountant (' + nAsk + ')', 10, 'sec-asks')] : []),
      rmEvents, rmEventsOn: rmEvents.length > 0,
      rmStrip: [{ k: 'NET WORTH', v: O.hmNet, col: '#1B2340', chip: ch('Have', 2) }, { k: 'LEFT EACH MONTH', v: O.hmLeft, col: O.hmLeftColor, chip: ch('Costs', 6, 'sec-costs') }, { k: 'YOU OWE', v: O.hmLoanBig, col: '#1B2340', chip: ch('Owe', 3, 'sec-owe') }, { k: 'COSTS TODAY', v: O.hmCosts, col: '#1B2340', chip: ch('Costs', 6, 'sec-costs') }, { k: 'FLAGGED SAVINGS', v: O.actCutOn ? O.actYrS + '/yr' : 'none yet', col: O.actCutOn ? '#1E7B4F' : '#3A4266', chip: ch('Action list', 11, 'sec-actions') }],
      rmBars: groups.map((g) => ({ style: 'height:100%;width:' + (100 * g.v / gTot).toFixed(1) + '%;background:' + g.c })),
      rmChips: groups.map((g) => ({ label: g.name + ' ' + money(g.v), dot: 'display:inline-block;width:10px;height:10px;border-radius:50%;background:' + g.c + ';border:1.5px solid #1B2340;margin-right:6px', go: () => this.homeGo(6, 'sec-costs', g.id) })),
      rmHas: groups.length > 0
    };
  }
  actVals(s, sh, r, act) {
    const money = (n) => '$' + fmtN(n);
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const fmtD = (iso) => { const d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }); };
    const couple = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse';
    const list = (sh.actions || []).slice(), qdef = this._qdef || [], costsNow = sh.costs || [];
    const cuts = list.filter((a) => a.kind === 'cut' || a.kind === 'trim');
    const yrsW = Math.max(0, (Number(r.ra) || 67) - sh.age), yrsL = Math.max(0, 95 - sh.age);
    const retM = (a) => a.retMonth === undefined || a.retMonth === null ? (Number(a.perMonth) || 0) : (Number(a.retMonth) || 0);
    const yr = cuts.reduce((t, a) => t + (Number(a.perMonth) || 0) * 12, 0);
    const toRetV = cuts.reduce((t, a) => t + (Number(a.perMonth) || 0) * 12 * yrsW, 0);
    const to95V = toRetV + cuts.reduce((t, a) => t + retM(a) * 12 * Math.max(0, yrsL - yrsW), 0);
    const locked = cuts.filter((a) => a.done || a.applied).reduce((t, a) => t + (Number(a.perMonth) || 0) * 12, 0);
    // what the cuts do to the pot you need: unplanned bank spending you stop, plus cost lines you take out
    const unpl = cuts.filter((a) => !a.costId && !a.applied && !a.done).reduce((t, a) => t + (Number(a.perMonth) || 0), 0);
    const lineActs = cuts.filter((a) => a.costId && !a.applied && costsNow.some((c) => String(c.id) === String(a.costId))), lineIds = lineActs.map((a) => String(a.costId) + (a.kind === 'trim' ? '~' + (Number(a.target) || 0) : '')).sort();
    let pot = 0, potOn = false;
    if (act.tier === 'mine' && (unpl >= 1 || lineIds.length)) {
      const mk = JSON.stringify([Math.round(unpl), lineIds, act.id, costsNow.length, sh.age, Math.round(sh.sup + sh.shares + sh.cash)]);
      if (this._actMemo && this._actMemo.k === mk) { pot = this._actMemo.v; potOn = true; }
      else {
        try {
          const rB = this.calcC(sh, act, false, true), gap = (q) => q.have - q.needA;
          if (unpl >= 1) pot += gap(rB) - gap(this.calcC(Object.assign({}, sh, { costs: costsNow.concat([{ id: 'act-x', cat: 'ess', name: 'Extra spending', now: unpl, ret: unpl, kind: 'nice' }]) }), act, false, true));
          if (lineIds.length) {
            const byId = {}; lineActs.forEach((a) => { byId[String(a.costId)] = a; });
            const cs2 = costsNow.filter((c) => !(byId[String(c.id)] && byId[String(c.id)].kind === 'cut')).map((c) => { const a = byId[String(c.id)]; if (!a) return c; const f = (Number(c.now) || 0) > 0 ? (Number(a.target) || 0) / Number(c.now) : 0, sc = (n) => (Number(n) || 0) * f; return Object.assign({}, c, { now: sc(c.now), ret: sc(c.ret), steps: c.steps ? c.steps.map((q) => Object.assign({}, q, { v: sc(q.v) })) : c.steps }); });
            pot += gap(this.calcC(Object.assign({}, sh, { costs: cs2 }), act, false, true)) - gap(rB);
          }
          this._actMemo = { k: mk, v: pot }; potOn = true;
        } catch (e) { potOn = false; }
      }
    }
    const KIND = { cut: ['Cut', '#E4452C', '#fff'], trim: ['Trim', '#1F8A8A', '#fff'], do: ['Do', '#F2A900', '#1B2340'], ask: ['Ask', '#4A5FD6', '#fff'], decide: ['Decide', '#7A4FD6', '#fff'] };
    const SRC = { loan: 'From your loans', bank: 'From your bank', cost: 'From your costs', quest: 'From your quests', idea: 'From ideas' };
    const ord = { cut: 0, trim: 1, do: 2, decide: 3, ask: 4 };
    const mk = (a) => {
      const k = KIND[a.kind] || KIND.do, pm = Number(a.perMonth) || 0, hasCost = !!a.costId && costsNow.some((c) => String(c.id) === String(a.costId));
      return {
        id: a.id, title: a.title, why: a.why || '', kind: a.kind, kindLbl: k[0], kindBg: k[1], kindFg: k[2], sub: (SRC[a.src] || 'From ideas') + (a.why ? '. ' + a.why : ''),
        hasSave: (a.kind === 'cut' || a.kind === 'trim') && pm > 0, saveTxt: (a.kind === 'trim' ? 'Saves ' : '') + money(pm * 12) + ' a year', trimOn: a.kind === 'trim' && hasCost && !a.applied, trimVal: String(a.target === undefined ? '' : a.target), trimNow: hasCost ? 'now ' + money((costsNow.find((c) => String(c.id) === String(a.costId)) || {}).now) : '', trimAria: 'Monthly amount to aim for on ' + a.title, onTrim: (e) => this.actTrim(a.id, e.target.value), hasDue: !!a.due && !!fmtD(a.due), dueTxt: 'By ' + fmtD(a.due),
        canApply: (a.kind === 'cut' || a.kind === 'trim') && hasCost && !a.applied, applyTxt: a.kind === 'trim' ? 'Trim in plan' : 'Apply to plan', isApplied: !!a.applied, appliedTxt: a.kind === 'trim' ? 'Trimmed in your plan' : 'Taken out of your plan',
        done: !!a.done, rowBg: a.done ? '#E9F8F0' : '#FFFFFF', boxBg: a.done ? '#7ED9B5' : '#FFFFFF', deco: a.done ? 'line-through' : 'none', aria: (a.done ? 'Mark not done: ' : 'Mark done: ') + a.title,
        onToggle: () => this.actPatch(a.id, { done: !a.done }),
        showOwner: couple, ownerCur: a.owner || 'both', ownerAria: 'Who is doing: ' + a.title, ownerOpts: [{ v: 'both', label: 'Both', sel: (a.owner || 'both') === 'both' }, { v: 'a', label: nA, sel: a.owner === 'a' }, { v: 'b', label: nB, sel: a.owner === 'b' }],
        onOwner: (e) => this.actPatch(a.id, { owner: e.target.value }),
        note: a.note || '', noteAria: 'Note on ' + a.title, onNote: (e) => this.actPatch(a.id, { note: String(e.target.value).slice(0, 300) }),
        onApply: () => this.actApply(a.id), onUndo: () => this.actUndo(a.id), onRemove: () => this.actRemove(a.id)
      };
    };
    const sorted = list.slice().sort((a, b) => (ord[a.kind] - ord[b.kind]) || (a.done === b.done ? 0 : a.done ? 1 : -1));
    const main = sorted.filter((a) => a.kind !== 'ask').map(mk), asks = sorted.filter((a) => a.kind === 'ask').map(mk);
    const flagged = {}; list.forEach((a) => { flagged[a.key] = 1; });
    const ideas = qdef.filter((q) => !flagged['q:' + q.id]).map((q) => {
      const d = !!(s.done || {})[q.id], def = { key: 'q:' + q.id, src: 'quest', title: q.title, why: q.why, due: q.due.toISOString(), perMonth: 0 };
      return { title: q.title, why: q.why, due: fmtD(q.due.toISOString()), done: d, deco: d ? 'line-through' : 'none', aria: (d ? 'Mark not done: ' : 'Mark done: ') + q.title, boxBg: d ? '#7ED9B5' : '#FFFFFF', onToggle: () => this.set({ done: Object.assign({}, s.done, { [q.id]: !d }) }), flags: this.flagBtns(def, ['do', 'ask', 'decide']) };
    });
    const tiles = [{ k: 'A YEAR', v: money(yr), s: 'if you do every cut and trim', bg: '#FFF1E6' }, { k: 'TO RETIREMENT', v: short(toRetV), s: Math.round(yrsW) + ' years of it', bg: '#FFF6E5' }, { k: 'TO 95', v: short(to95V), s: 'the whole stretch', bg: '#EEF3FF' }];
    if (potOn && Math.abs(pot) >= 500) tiles.push({ k: 'YOUR POT', v: short(Math.abs(pot)), s: (pot >= 0 ? 'better off at retirement' : 'worse off at retirement'), bg: '#E6F6EE' });
    const nDone = list.filter((a) => a.done).length;
    return {
      actHas: list.length > 0, actNone: list.length === 0, actN: list.length, actDoneN: nDone, actHead: nDone + ' of ' + list.length + ' done',
      actCutOn: cuts.length > 0, actYrS: money(yr), actRetS: short(toRetV), actTiles: tiles, actLocked: locked >= 1 ? money(locked) + ' a year is already locked in (done or taken out of your plan).' : '',
      actLockedOn: locked >= 1, actMain: main, actMainOn: main.length > 0, actAsk: asks, actAskOn: asks.length > 0, actAskN: asks.length,
      actIdeas: ideas, actIdeasOn: ideas.length > 0, actIdeasN: ideas.length,
      actWhatIfOn: lineIds.length > 0, onActWhatIf: () => this.actWhatIf(),
      hmActsOn: list.length > 0, hmActsBig: list.length + (list.length === 1 ? ' action' : ' actions'), hmActsSub: (cuts.length ? money(yr) + ' a year if you do every cut and trim. ' : '') + nDone + ' done.'
    };
  }
  // Live exchange rates. Only the currency code is sent; nothing about you or your plan. If it fails, the saved rate keeps working.
  fxRefresh(codes, auto, say) {
    const s0 = this.state, sh0 = s0.sh || {}, onBase = s0.scenarios && s0.scenarios[0] && s0.active === s0.scenarios[0].id;
    const used = {}; (sh0.costs || []).concat(sh0.inherit || []).forEach((c) => { if (c && c.cur && c.cur !== 'AUD') used[c.cur] = 1; }); (codes || []).forEach((k) => { if (k && k !== 'AUD') used[k] = 1; });
    const need = Object.keys(used), today = new Date().toISOString().slice(0, 10);
    if (!need.length || typeof fetch !== 'function') return;
    if (auto && (!onBase || need.every((k) => sh0.fx && sh0.fx[k] && sh0.fx[k].d === today))) return;
    Promise.all(need.map((k) => fetch('https://api.frankfurter.dev/v1/latest?base=' + k + '&symbols=AUD').then((r) => r.json()).then((j) => ({ k, v: Number(j && j.rates && j.rates.AUD), d: (j && j.date) || today })).catch(() => ({ k, v: 0 })))).then((res) => {
      const ok = res.filter((x) => x.v > 0), sh = this.state.sh, fx = Object.assign({}, sh.fx || {}); ok.forEach((x) => { fx[x.k] = { r: x.v, d: x.d }; });
      if (ok.length) { const patch = { fx, costs: (sh.costs || []).map((c) => (c && c.cur && c.cur !== 'AUD' && fx[c.cur] && Number(c.famt) > 0) ? Object.assign({}, c, fxPatch(c, fx[c.cur].r)) : c) }; if ((sh.inherit || []).some((x) => x && x.cur && x.cur !== 'AUD' && fx[x.cur] && Number(x.famt) > 0)) patch.inherit = sh.inherit.map((x) => (x && x.cur && x.cur !== 'AUD' && fx[x.cur] && Number(x.famt) > 0) ? Object.assign({}, x, { amount: Math.round(x.famt * fx[x.cur].r) }) : x); this.updSh(patch); }
      if (say || !ok.length) this.setState({ acctMsg: ok.length ? 'Rates updated: ' + ok.map((x) => '1 ' + x.k + ' = A$' + x.v.toFixed(4)).join(', ') + '.' : 'Could not reach the rate service, so the saved rate is being used.' });
    }).catch(() => {});
  }
  updSc(patch) {
    this.bumpUse(this.state.active);
    const id = this.state.active, list = this.state.scenarios, base = list[0], skip = { id: 1, name: 1, mods: 1, ov: 1, sync: 1, own: 1, desc: 1 };
    this.set({ scenarios: list.map((x, i) => {
      if (x.id !== id) return x;
      const nx = Object.assign({}, x, patch);
      if (i > 0) { const own = Object.assign({}, x.own || {}); Object.keys(patch).forEach((k) => { if (skip[k]) return; if (JSON.stringify(patch[k]) === JSON.stringify(base[k])) delete own[k]; else own[k] = true; }); nx.sync = true; nx.own = own; }
      return nx;
    }) });
  }

  // Rough expected age at death by current age, from ABS-style life tables (approximate, check before relying on it)
  lifeEnd(age, sex) {
    const T = sex === 'm'
      ? [[0, 81.1], [30, 81.6], [40, 82], [50, 82.8], [60, 84], [65, 85], [70, 86], [75, 87.3], [80, 89], [85, 91.4], [90, 94.4], [100, 101.5]]
      : [[0, 85.1], [30, 85.3], [40, 85.5], [50, 85.9], [60, 86.6], [65, 87.5], [70, 88.5], [75, 89.6], [80, 90.9], [85, 92.6], [90, 95.1], [100, 102]];
    const a = Math.max(0, Math.min(100, age || 0));
    for (let i = 1; i < T.length; i++) if (a <= T[i][0]) { const p = T[i - 1], q = T[i]; return p[1] + (q[1] - p[1]) * (a - p[0]) / (q[0] - p[0]); }
    return T[T.length - 1][1];
  }

  // The calendar year an inheritance is expected: from their age and a life table, or a year you pick
  inhYear(x, mode) {
    const YR0 = new Date().getFullYear();
    const m = mode || x.timing || (x.fromAge > 0 ? 'exp' : 'year');
    if (m === 'year' || !(x.fromAge > 0)) return Math.round(x.year || YR0 + 15);
    const end = this.lifeEnd(x.fromAge, x.sex) + (m === 'early' ? -7 : m === 'late' ? 7 : 0);
    return YR0 + Math.max(1, Math.round(end - x.fromAge));
  }


  // A what-if is the base plan plus a stack of switchable changes (inheritance on/off, cost changes, a move to a cheaper home)
  withMods(sh, sc) {
    const dm = (sc.mods || []).filter((m) => m && m.on !== false && m.type === 'deal');
    if (dm.length) {
      const base = Array.isArray(sh.deals) ? sh.deals : [], have = {};
      base.forEach((d) => { have[d.id] = true; });
      const extra = []; dm.forEach((m) => { if (m.deal && !have[m.dealId] && !extra.some((e) => e.id === m.dealId)) extra.push(Object.assign({}, m.deal, { id: m.dealId, on: true })); });
      sh = Object.assign({}, sh, { deals: base.map((d) => dm.some((m) => m.dealId === d.id) ? Object.assign({}, d, { on: true }) : d).concat(extra) });
    }
    const mods = (sc.mods || []).filter((m) => m && m.on !== false);
    if (!mods.length) return sh.crashOn ? Object.assign({}, sh, { crashOn: false }) : sh;
    const YR0 = new Date().getFullYear();
    const retYear = YR0 + Math.max(sc.retire, sh.age) - sh.age;
    let inh = (sh.inherit || []).slice(), costs = (sh.costs || []).slice();
    const moves = [], works = []; let crashM = null; let prop = null, debtsM = null, supCost = 0, supNet = 0, invLump = 0, invMonthly = 0, payX = 0; const supSched = [];
    const scaleLine = (c, f, from) => {
      const cc = Object.assign({}, c);
      const steps = (c.steps || []).filter((s) => s && isFinite(s.y)).map((s) => ({ y: s.y, v: s.v }));
      let vAt = c.now || 0; steps.slice().sort((p, q) => p.y - q.y).forEach((s) => { if (s.y <= from) vAt = s.v || 0; });
      if (from <= YR0) cc.now = (c.now || 0) * f;
      const ns = steps.map((s) => s.y >= from ? { y: s.y, v: (s.v || 0) * f } : s);
      if (from > YR0 && !ns.some((s) => s.y === from)) ns.push({ y: from, v: vAt * f });
      cc.steps = ns;
      if (c.freq === 'once') { const dy = c.due ? Number(String(c.due).slice(0, 4)) : 0; if (dy >= from) cc.amt = (c.amt || 0) * f; }
      if (from <= retYear) cc.ret = (c.ret || 0) * f;
      return cc;
    };
    mods.forEach((m) => {
      if (m.type === 'inh') {
        inh = m.all ? [] : inh.filter((x) => !(m.off || {})[x.id]).map((x) => (m.timing && m.timing !== 'keep') ? Object.assign({}, x, { timing: m.timing }) : x);
      } else if (m.type === 'cost') {
        const f = 1 - (Number(m.pct) || 0) / 100, from = Number(m.from) || YR0;
        costs = costs.map((c) => (c.cat === m.cat && (!m.line || m.line === c.id)) || m.cat === 'all' ? scaleLine(c, f, from) : c);
      } else if (m.type === 'prop') {
        const soldArr = (prop && prop.sold) ? prop.sold.slice() : [];
        let lst = (prop && prop.props) ? prop.props.slice() : (Array.isArray(sh.props) ? sh.props.slice() : (sh.hasProp ? [{ id: 'p1', name: 'Investment property', pv: sh.pv, loan: sh.loan, propY: sh.propY, propG: sh.propG }] : []));
        if (m.mode === 'remove') lst = [];
        else if (m.mode === 'sell') {
          const p0 = lst.find((x) => x.id === m.propId) || null;
          if (p0) { lst = lst.filter((x) => x !== p0); const pv1 = Number(p0.pv) || 0; soldArr.push({ id: m.id, name: p0.name || 'property', t: Math.max(1, Math.min(60, Math.round((Number(m.y) || (YR0 + 1)) - YR0))), pv: pv1, loan: Math.min(Number(p0.loan) || 0, pv1), propY: isFinite(Number(p0.propY)) ? Number(p0.propY) : sh.propY, propG: isFinite(Number(p0.propG)) ? Number(p0.propG) : sh.propG, sellPct: isFinite(Number(m.sellPct)) && m.sellPct !== '' ? Number(m.sellPct) : 3, cb: m.cb, tax: m.tax, rule: m.cgtRule }); }
        } else lst.push({ id: 'pm' + m.id, name: 'Another investment property', pv: Number(m.pv) || 0, loan: Number(m.loan) || 0, propY: isFinite(Number(m.propY)) ? Number(m.propY) : sh.propY, propG: isFinite(Number(m.propG)) ? Number(m.propG) : sh.propG });
        const pvT = lst.reduce((a, p) => a + (Number(p.pv) || 0), 0), wv = (k, d0) => pvT > 0 ? lst.reduce((a, p) => a + (Number(p.pv) || 0) * (isFinite(Number(p[k])) ? Number(p[k]) : (Number(d0) || 0)), 0) / pvT : d0;
        prop = { sold: soldArr, props: lst, hasProp: pvT > 0, pv: pvT, loan: lst.reduce((a, p) => a + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0), propY: wv('propY', sh.propY), propG: wv('propG', sh.propG) };
      } else if (m.type === 'spend') {
        const yy = Math.round(Number(m.y) || YR0), cat = m.cat || 'cars';
        if (Number(m.amt)) costs = costs.concat([{ id: 'sp' + m.id, cat, name: m.name || 'Extra spend', now: 0, ret: 0, kind: 'nice', freq: 'once', amt: Number(m.amt) || 0, due: yy + '-06-30' }]);
        if (Number(m.monthly)) costs = costs.concat([{ id: 'sm' + m.id, cat, name: (m.name || 'Extra') + ' running costs', now: 0, ret: Number(m.monthly) || 0, kind: 'nice', steps: [{ y: yy, v: Number(m.monthly) || 0 }] }]);
      } else if (m.type === 'rate') {
        debtsM = (debtsM || (sh.debts || [])).map((d) => { if (m.loan && m.loan !== d.id) return d; const o0 = Number(d.rate) || 0, n0 = Math.max(0, o0 - (Number(m.drop) || 0)), x = Object.assign({}, d, { rate: n0 }); if ((d.type === 'io' || d.type === 'gift') && o0 > 0) x.pay = (Number(d.pay) || 0) * n0 / o0; return x; });
      } else if (m.type === 'super') {
        const a = Math.max(0, Number(m.amt) || 0), cs = a * (1 - (Number(m.payTax) || 0) / 100), nt = a * (1 - (isFinite(Number(m.conTax)) && m.conTax !== '' ? Number(m.conTax) : 15) / 100);
        if (Number(m.n) > 0) supSched.push({ n: Math.round(Number(m.n)), from: Math.max(0, Math.round(Number(m.from) || 0)), cost: cs, net: nt }); else { supCost += cs; supNet += nt; }
      } else if (m.type === 'famloan') {
        const base0 = debtsM || (sh.debts || []), tgt = base0.find((d) => d.id === m.loan), amt = tgt ? Math.max(0, Math.min(Number(tgt.bal) || 0, Number(m.amt) || 0)) : 0, fr = Number(m.rate) || 0;
        if (amt > 0) debtsM = base0.map((d) => d.id === m.loan ? Object.assign({}, d, { bal: (Number(d.bal) || 0) - amt, pay: Math.max(0, (Number(d.pay) || 0) - amt * fr / 1200) }) : d).concat([{ id: 'fl' + m.id, name: (m.who || 'Family') + ' (new loan)', bal: amt, rate: fr, pay: amt * fr / 1200, type: 'io', lender: 'family', bankRate: Number(tgt.rate) || 0, acct: tgt.acct || null }]);
      } else if (m.type === 'payx') {
        payX += Math.max(0, Number(m.amt) || 0);
      } else if (m.type === 'invest') {
        invLump += Math.max(0, Number(m.amt) || 0); invMonthly += Math.max(0, Number(m.monthly) || 0);
      } else if (m.type === 'trim') {
        const tn = Math.max(0, Math.min(100, Number(m.nice) || 0)) / 100, tmu = Math.max(0, Math.min(100, Number(m.must) || 0)) / 100;
        costs = costs.map((c) => (c.ret > 0 ? Object.assign({}, c, { ret: c.ret * (1 - (c.kind === 'nice' ? tn : tmu)) }) : c));
      } else if (m.type === 'move') moves.push(m);
      else if (m.type === 'crash') crashM = m;
      else if (m.type === 'work') works.push(m);
    });
    return Object.assign({}, sh, prop || {}, { inherit: inh, costs, __moves: moves, __work: works, crashOn: !!crashM }, crashM ? { crashPct: Math.max(5, Math.min(70, Number(crashM.pct) || 30)), crashYear: Math.max(0, Math.min(15, Math.round(Number(crashM.year) || 0))), crashRec: Math.max(0, Math.min(15, Math.round(Number(crashM.rec) || 0))) } : {}, debtsM ? { debts: debtsM } : {}, (supCost || supNet) ? { __supCost: supCost, __supNet: supNet } : {}, supSched.length ? { __supSched: supSched } : {}, (() => { const mv = Math.min(invLump, Math.max(0, Number(sh.cash) || 0)); return (mv > 0 ? { cash: (Number(sh.cash) || 0) - mv, shares: (Number(sh.shares) || 0) + mv } : {}); })(), invMonthly > 0 ? { __shAdd: invMonthly * 12 } : {}, payX > 0 ? { __payX: payX } : {});
  }

  // Home options: compare keeping, downsizing, buying a retirement home now and buying an investment, with the real engine
  hoDefaults(sh) {
    const L = sh.legacy || {}, homeV = Number(L.homeV) || 0, price = Math.max(300000, Math.round((homeV * 0.5 || 1000000) / 50000) * 50000);
    return { price, dep: 20, rate: 6.2, rentWk: Math.round(price * 0.033 / 52 / 10) * 10, vac: 2, mgmt: 7, run: Math.round(price * 0.0075 / 100) * 100, sellPct: 2.5, moveCost: 5000, down: Math.round(homeV * 0.8 / 25000) * 25000 || price, moveAge: 0 };
  }
  hoRun(sh, act, H, extra, only) {
    const L = sh.legacy || {}, homeV = Math.max(0, Number(L.homeV) || 0), hg = (Number(L.homeG) || 0) / 100, INF = (Number(sh.inf) || 2.5) / 100;
    const YR0 = new Date().getFullYear(), ra = Math.max(Number(act.retire) || sh.age, sh.age), ma = Math.max(sh.age + 1, Number(H.moveAge) > 0 ? Number(H.moveAge) : ra), tM = ma - sh.age, moveYr = YR0 + tM;
    const homeSale = homeV * Math.pow(1 + hg, tM), downBuy = Math.max(0, Number(H.down) || 0) * Math.pow(1 + hg, tM), Gnom = ((1 + hg) * (1 + INF) - 1) * 100;
    const loanId = (sh.homeLoans || [])[0] || '';
    const deal = (id, o) => Object.assign({ id, name: 'Home option', on: false, buyIn: 0, price: H.price, dep: H.dep, buyCostPct: H.buyCostPct === undefined ? 5 : H.buyCostPct, rate: H.rate, ptype: 'pi', term: 30, extra: 0, rent: H.rentWk, vac: H.vac, mgmt: H.mgmt, cRates: Math.round(H.run * 0.4), cIns: Math.round(H.run * 0.3), cRep: Math.round(H.run * 0.3), cStrata: 0, cLand: 0, cOther: 0, growth: Gnom, rentG: 0, tax: 37, depr: 0, exit: 'keep', hold: 10, sellPct: 3 }, o || {});
    const sellOld = (id) => homeV > 0 ? [{ id, type: 'move', on: true, y: moveYr, sale: homeSale, sellPct: H.sellPct, buy: H.moveCost, delta: -(H.run / 12), payoff: loanId }] : [];
    const dbtH = (sh.debts || []).find((d) => d.id === loanId);
    const balAf = (d, mo) => { let B = d.bal || 0; const i = (d.rate || 0) / 1200; for (let k = 0; k < mo && B > 0; k++) B = Math.max(0, B * (1 + i) - (d.pay || 0)); return B; };
    const infl = Math.pow(1 + INF, tM), owingR = dbtH ? balAf(dbtH, tM * 12) / infl : 0;
    const sellNet = homeSale * (1 - (Number(H.sellPct) || 0) / 100), moveC = Number(H.moveCost) || 0;
    const P = Math.max(0, Number(H.price) || 0), depF = (Number(H.dep) || 0) / 100, upfront = P * (depF + 0.05), loan0 = P * (1 - depF);
    const rM = (Number(H.rate) || 0) / 1200, nM = 360, pmt = rM > 0 ? loan0 * rM / (1 - Math.pow(1 + rM, -nM)) : loan0 / nM, kM = Math.min(nM, tM * 12);
    const loanThen = rM > 0 ? Math.max(0, loan0 * Math.pow(1 + rM, kM) - pmt * (Math.pow(1 + rM, kM) - 1) / rM) : Math.max(0, loan0 - pmt * kM), loanThenR = loanThen / infl;
    const newHomeThen = P * Math.pow(1 + hg, tM);
    const pp = this.propPos(sh);
    const optsW = {
      keep: { into: 0, upfront: 0, lines: [{ k: 'Your home today', t: 'v', v: homeV }, { k: 'Worth in ' + moveYr + ' (today\'s dollars)', t: 'v', v: homeSale }, { k: 'Sold, bought or moved', t: 'txt', s: 'Nothing' }, { k: 'Money released into your pot', t: 'tot', v: 0 }] },
      down: { into: sellNet - downBuy - moveC - owingR, upfront: 0, lines: [{ k: 'Your home sells in ' + moveYr + ' for about', t: 'plus', v: homeSale }, { k: 'Selling costs (' + H.sellPct + '%)', t: 'minus', v: homeSale - sellNet }].concat(owingR > 1 ? [{ k: 'Loan still owing then', t: 'minus', v: owingR }] : []).concat([{ k: 'Smaller home (we assume ' + (homeV > 0 ? Math.round(H.down / homeV * 100) : 0) + '% of yours)', t: 'minus', v: downBuy }, { k: 'Moving costs', t: 'minus', v: moveC }, { k: 'Cash that goes into your pot', t: 'tot', v: sellNet - downBuy - moveC - owingR }]) },
      buyhome: { into: sellNet - owingR - loanThenR - moveC, upfront, lines: [{ k: 'Needed now: deposit + buying costs', t: 'minus', v: upfront }, { k: 'New loan at the start', t: 'v', v: loan0 }, { k: 'At move-in (age ' + ma + '): sell your home', t: 'plus', v: sellNet }].concat(owingR > 1 ? [{ k: 'Clear the old loan', t: 'minus', v: owingR }] : []).concat([{ k: 'Clear the new loan', t: 'minus', v: loanThenR }, { k: 'Moving costs', t: 'minus', v: moveC }, { k: 'Cash left for your pot', t: 'tot', v: sellNet - owingR - loanThenR - moveC }, { k: 'And you own the new home, worth about', t: 'v', v: newHomeThen }]) },
      invest: { into: 0, upfront, lines: [{ k: 'Needed now: deposit + buying costs', t: 'minus', v: upfront }, { k: 'Loan', t: 'v', v: loan0 }, { k: 'You still live in your own home', t: 'txt', s: 'Nothing sold' }] },
      investsell: { into: sellNet - downBuy - moveC - owingR, upfront, lines: [{ k: 'Needed now: deposit + buying costs', t: 'minus', v: upfront }, { k: 'Loan', t: 'v', v: loan0 }, { k: 'At ' + ma + ': sell the investment and your home', t: 'txt', s: 'Both sold' }, { k: 'Cash from your home after a smaller one', t: 'tot', v: sellNet - downBuy - moveC - owingR }] }
    };
    const opts = [
      { key: 'keep', name: 'Stay put', desc: 'Keep living in your home and keep it for good. Nothing sold, nothing bought. It stays your safety net and what you leave behind.', mods: [] },
      { key: 'down', name: 'Downsize at ' + ma, desc: 'Sell your home in ' + moveYr + ', buy a smaller one for about $' + (downBuy / 1e6).toFixed(2) + 'm (today\'s dollars), and the leftover cash goes into your pot.', mods: homeV > 0 ? [{ id: 'hosd', type: 'move', on: true, y: moveYr, sale: homeSale, sellPct: H.sellPct, buy: downBuy + H.moveCost, delta: 0, payoff: loanId }] : [] },
      { key: 'buyhome', name: 'Buy your retirement home now', desc: 'Buy the home you want to retire in at today\'s price, rent it out until you move in at ' + ma + ', then sell your current home and clear the new loan.', mods: [{ id: 'hobh', type: 'deal', on: true, dealId: 'ho_bh', deal: deal('ho_bh', { name: 'Retirement home', moveIn: tM, payoffMove: true }) }].concat(sellOld('hobhm')) },
      { key: 'invest', name: 'Add an investment property', desc: 'Buy one now and rent it out. You keep living in your own home.', mods: [{ id: 'hoin', type: 'deal', on: true, dealId: 'ho_in', deal: deal('ho_in', { name: 'Investment property' }) }] }
    ];
    // Only the Path tab asks for this one: buy an investment now, sell it at retirement, and sell your home too (buying a smaller one with the cash)
    if (extra) opts.push({ key: 'investsell', name: 'Invest now, then sell both at ' + ma, desc: 'Buy an investment property now and rent it out. At retirement, sell it, sell your home too, and buy a smaller place with the cash.', pathOnly: true, mods: [{ id: 'hois', type: 'deal', on: true, dealId: 'ho_is', deal: deal('ho_is', { name: 'Investment property (sold at retirement)', exit: 'retire' }) }].concat(homeV > 0 ? [{ id: 'hoisd', type: 'move', on: true, y: moveYr, sale: homeSale, sellPct: H.sellPct, buy: downBuy + H.moveCost, delta: 0, payoff: loanId }] : []) });
    const base = (act.mods || []).filter((m) => !/^ho/.test(String(m.id || '')));
    return { opts: opts.filter((o) => !only || o.key === only).map((o) => {
      const sc = Object.assign({}, act, { mods: base.concat(o.mods) }), r = this.calcC(sh, sc, false, true);
      const dl = o.mods.find((m) => m.type === 'deal'), hold = dl ? this.dealSim(dl.deal, this.withMods(sh, { mods: [dl] }), ra).cf[0] / 52 : 0;
      const W = optsW[o.key];
      return Object.assign({}, o, { earliest: r.earliest, gap: r.have - r.needA, hold, ma, moveYr, work: W.lines, into: W.into, upfront: W.upfront, usesPrice: o.key === 'buyhome' || o.key === 'invest' });
    }), ra, ma, moveYr, homeV, homeSale, pp, P, upfrontAll: upfront, downBuy };
  }

  // Cached calc: the same inputs give the same answer, so repeat renders are cheap
  calcC(sh, sc, wt, light) {
    const k = JSON.stringify([sh, sc, wt ? 1 : 0, light ? 1 : 0]);
    const m = this._cc || (this._cc = new Map());
    let v = m.get(k);
    if (!v) { if (m.size > 160) m.clear(); v = this.calc(sh, sc, wt, light); m.set(k, v); }
    return v;
  }

  // Several investment properties are folded into one pool: values and loans add up, rent and growth are value-weighted
  // Property position: equity in your home and investment properties, and a rough idea of what you could afford next
  propPos(sh) {
    const L = sh.legacy || {}, debts = sh.debts || [];
    const homeV = Math.max(0, Number(L.homeV) || 0), hIds = this.homeLoanIds(sh);
    const homeOwe = debts.filter((d) => hIds.indexOf(d.id) >= 0).reduce((t, d) => t + Math.max(0, Number(d.bal) || 0), 0);
    const ownP = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [];
    const typedL = ownP.reduce((t, p) => t + Math.min(Math.max(0, Number(p.loan) || 0), Math.max(0, Number(p.pv) || 0)), 0);
    const props = ownP.map((p, i) => { const pv = Math.max(0, Number(p.pv) || 0), lk = debts.filter((d) => d.forProp && d.forProp === propKey(p, i)), lkB = lk.reduce((t, d) => t + oweBal(d), 0), loan = Math.min(Math.max(0, Number(p.loan) || 0) + lkB, pv); return { name: p.name || ('Investment property' + (ownP.length > 1 ? ' ' + (i + 1) : '')), pv, loan, eq: pv - loan, linkedTxt: lk.length ? lk.map((d) => d.name || 'a loan').join(', ') : '' }; });
    const propV = props.reduce((t, p) => t + p.pv, 0), propL = props.reduce((t, p) => t + p.loan, 0);
    const allOwe = debts.reduce((t, d) => t + oweBal(d), 0) + typedL;
    const income = (Number(sh.salary) || 0) + (sh.who === 'couple' ? (Number(sh.salary2) || 0) : 0);
    const usable = Math.max(0, 0.8 * (homeV + propV) - homeOwe - propL);
    const room = Math.max(0, 6 * income - allOwe);
    const byEq = usable / 0.25, byDebt = room / 1.05;
    return { homeV, homeOwe, homeEq: homeV - homeOwe, props, propV, propL, propEq: propV - propL, allOwe, income, usable, room, price: Math.max(0, Math.min(byEq, byDebt)), limit: byEq <= byDebt ? 'usable equity' : 'borrowing room' };
  }

  // Which loans are secured on your home: your tick if you made one, otherwise loans called home or mortgage
  homeLoanIds(sh) {
    if (Array.isArray(sh.homeLoans)) return sh.homeLoans;
    return (sh.debts || []).filter((d) => /home|mortgage/i.test(d.name || '')).map((d) => d.id);
  }

  // Things you own that you choose to count in the retirement pot are treated like shares
  withAssets(sh) {
    const add = (sh.assets || []).filter((a) => a && a.count).reduce((t, a) => t + Math.max(0, Number(a.val) || 0), 0);
    // Things you replace every N years (cars): a monthly set-aside in retirement, in today's dollars
    const swaps = assetCosts(sh);
    if (swaps.length) sh = Object.assign({}, sh, { costs: (sh.costs || []).concat(swaps) });
    if (add <= 0) return sh;
    if ((sh.holdings || []).length) return Object.assign({}, sh, { shares: (Number(sh.shares) || 0) + add, holdings: sh.holdings.concat([{ id: 'xassets', kind: 'shares', name: 'Counted assets', owner: 'joint', bal: add }]) });
    return Object.assign({}, sh, { shares: (Number(sh.shares) || 0) + add });
  }

  withProps(sh) {
    if (!sh.hasProp) return sh;
    const ps = Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan, propY: sh.propY, propG: sh.propG }];
    const pv = ps.reduce((a, p) => a + (Number(p.pv) || 0), 0);
    if (pv <= 0) return Object.assign({}, sh, { hasProp: false });
    const w = (k) => ps.reduce((a, p) => a + (Number(p.pv) || 0) * (isFinite(Number(p[k])) ? Number(p[k]) : 0), 0) / pv;
    return Object.assign({}, sh, { pv, loan: ps.reduce((a, p) => a + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0), propY: w('propY'), propG: w('propG') });
  }

  // The whole money model for one what-if
  // A property sold part-way through the plan: rent and loan interest until the sale year, then cash in hand after selling costs, loan and capital gains tax.
  soldSim(s, sh) {
    const INF = sh.inf / 100, nom = (t) => Math.pow(1 + INF, t), n0 = (v, d0) => (v === undefined || v === null || v === '' || !isFinite(Number(v))) ? d0 : Number(v);
    const g = (1 + n0(s.propG, 4) / 100) / (1 + INF) - 1, yy = n0(s.propY, 3) / 100, T = Math.max(2, 95 - sh.age), t = Math.max(1, Math.min(T - 1, s.t));
    const cf = []; for (let k = 0; k < t; k++) cf[k] = s.pv * Math.pow(1 + g, k) * yy - 0.06 * (s.loan / nom(k));
    const Pr = s.pv * Math.pow(1 + g, t), lr = s.loan / nom(t), costs = Pr * s.sellPct / 100;
    const cb = Math.max(0, n0(s.cb, s.pv * 0.6)), tax = Math.max(0, Math.min(60, n0(s.tax, 30))) / 100, Pn = Pr * nom(t), gainN = Pn - Pn * s.sellPct / 100 - cb;
    let cgtN = 0; if (gainN > 0) cgtN = s.rule === 'new' ? Math.max(0, gainN - cb * (nom(t) - 1)) * Math.max(0.3, tax) : gainN * 0.5 * tax;
    const cgt = cgtN / nom(t), net = Pr - costs - lr - cgt;
    return { t, cf, net, sale: { price: Pr, costs, loan: lr, cgt, net, gain: gainN / nom(t), cb } };
  }
  dealSim(d, sh, ra) {
    const INF = sh.inf / 100, T = Math.max(2, 95 - sh.age);
    const n0 = (v, dflt) => (v === undefined || v === null || v === '' || !isFinite(Number(v))) ? dflt : Number(v);
    const G = n0(d.growth, 4) / 100, nom = (t) => Math.pow(1 + INF, t);
    const buyT = Math.max(0, Math.min(T - 1, Math.round(n0(d.buyIn, 0))));
    const price = Math.max(0, n0(d.price, 0)), lvr = Math.max(0, Math.min(100, 100 - n0(d.dep, 20))) / 100;
    const P0 = price * nom(buyT), loan0 = P0 * lvr, buyCost = P0 * Math.max(0, n0(d.buyCostPct, 5)) / 100;
    const upfrontNom = P0 - loan0 + buyCost;
    const hold = Math.max(1, Math.round(n0(d.hold, 10)));
    let sellT = null;
    if (d.exit === 'years') sellT = buyT + hold; else if (d.exit === 'retire') sellT = Math.max(buyT + 1, ra - sh.age);
    if (sellT !== null && sellT >= T) sellT = null;
    const endT = sellT === null ? T : sellT;
    const i = n0(d.rate, 6) / 1200, pi = d.ptype === 'pi', nMon = Math.max(12, Math.round(n0(d.term, 30) * 12)), extra = Math.max(0, n0(d.extra, 0));
    const pmt = pi ? (i > 0 ? loan0 * i / (1 - Math.pow(1 + i, -nMon)) : loan0 / nMon) : 0;
    const realG = (1 + G) / (1 + INF) - 1, rentG = n0(d.rentG, 0) / 100, tax = Math.max(0, Math.min(60, n0(d.tax, 0))) / 100;
    const fixedYr = ['cRates', 'cIns', 'cRep', 'cStrata', 'cLand', 'cOther'].reduce((a, k) => a + Math.max(0, n0(d[k], 0)), 0);
    const rentWk = Math.max(0, n0(d.rent, 0)), vac = Math.max(0, Math.min(52, n0(d.vac, 0))), mg = Math.max(0, n0(d.mgmt, 0)) / 100, depr = Math.max(0, n0(d.depr, 0));
    let loan = loan0, cum = -upfrontNom / nom(buyT);
    let carry = 0;
    const liveY = Math.max(0, Math.round(n0(d.live, 0)));
    const moveK = (d.moveIn === undefined || d.moveIn === null || d.moveIn === '' || !isFinite(Number(d.moveIn))) ? null : Math.max(0, Math.round(Number(d.moveIn)));
    const cf = new Array(T + 1).fill(0), rows = [];
    for (let t = buyT; t < endT; t++) {
      const k = t - buyT; let intYr = 0, prinYr = 0, payoffAmt = 0;
      if (moveK !== null && k === moveK && d.payoffMove && loan > 0) { payoffAmt = loan; loan = 0; }
      for (let m = 0; m < 12 && loan > 0.005; m++) {
        const it = loan * i; let pay = pi ? pmt + extra : it + extra; pay = Math.min(pay, loan + it);
        intYr += it; prinYr += pay - it; loan = Math.max(0, loan - (pay - it));
      }
      const f = 1 / nom(t + 0.5), fe = 1 / nom(t + 1);
      const home = k < liveY || (moveK !== null && k >= moveK), rent = home ? 0 : rentWk * (52 - vac) * Math.pow(1 + rentG, k), mgmtC = rent * mg;
      const interest = intYr * f, principal = prinYr * f;
      const pre = rent - mgmtC - fixedYr - interest - principal - payoffAmt * f;
      const prof = rent - mgmtC - fixedYr - interest - depr;
      let taxAmt;
      if (d.noDeduct || home) taxAmt = 0;
      else if (d.ngOff) { if (prof >= 0) { const use = Math.min(carry, prof); carry -= use; taxAmt = tax * (prof - use); } else { carry -= prof; taxAmt = 0; } }
      else taxAmt = tax * prof;
      const net = pre - taxAmt; cf[t] = net; cum += net;
      const value = price * Math.pow(1 + realG, k + 1), loanReal = loan * fe;
      rows.push({ t, k: k + 1, rent, mgmt: mgmtC, fixed: fixedYr, interest, principal, tax: taxAmt, pre, net, loan: loanReal, value, equity: value - loanReal, cum });
    }
    let saleNet = 0, sale = null;
    if (sellT !== null) {
      const held = sellT - buyT, Psell = P0 * Math.pow(1 + G, held), costs = Psell * Math.max(0, n0(d.sellPct, 3)) / 100;
      const gain = Psell - costs - (P0 + buyCost); let cgt = 0; const free = Math.min(1, (liveY + (moveK !== null ? Math.max(0, held - moveK) : 0)) / Math.max(1, held));
      if (!d.noCgt && gain > 0) {
        const carryNom = d.ngOff ? carry * nom(sellT) : 0;
        if (d.cgtRule === 'new' && held >= 1) { const idx = (P0 + buyCost) * (Math.pow(1 + INF, held) - 1); cgt = Math.max(0, gain - idx - carryNom) * Math.max(0.3, tax); }
        else cgt = Math.max(0, gain - carryNom) * (held >= 1 ? 0.5 : 1) * tax;
        cgt *= 1 - free;
      }
      const netN = Psell - costs - loan - cgt; saleNet = netN / nom(sellT);
      sale = { price: Psell / nom(sellT), costs: costs / nom(sellT), loan: loan / nom(sellT), cgt: cgt / nom(sellT), net: saleNet, gain: gain / nom(sellT), free };
    }
    return { buyT, sellT, upfront: upfrontNom / nom(buyT), saleNet, sale, cf, rows, fixedYr, loan0: loan0 / nom(buyT), T };
  }

  calc(sh, sc, withTrace, light) {
    if (sh && sh.mode === 'retired' && sc) sc = Object.assign({}, sc, { retire: sh.age });
    sh = this.withMods(this.withAssets(this.withProps(sc && sc.ov ? Object.assign({}, sh, sc.ov) : sh)), sc);
    const INF = sh.inf / 100, LOANR = 0.06, END = 95, drift = sh.drift / 100;
    const real = (n) => (1 + n) / (1 + INF) - 1;
    const R = { cautious: 0.02, balanced: 0.035, bold: 0.045 }[sc.risk];
    const rc = real(sh.bank / 100), g = real(sh.propG / 100), y = sh.propY / 100;
    const couple = sh.who === 'couple';
    const tiers = { cosy: couple ? 52690 : 36548, comfy: couple ? 78998 : 56166 };
    tiers.fancy = Math.round(tiers.comfy * 1.5 / 100) * 100;
    // Costs that change over time, plus a rough take-home pay for the working years
    const YR0 = new Date().getFullYear();
    const lineGr = (c) => (c.rise === null || c.rise === undefined || c.rise === '') ? 0 : real(Number(c.rise) / 100);
    const taxEst = (s) => { s = s || 0; let t = 0; if (s > 18200) t += (Math.min(s, 45000) - 18200) * 0.15; if (s > 45000) t += (Math.min(s, 135000) - 45000) * 0.30; if (s > 135000) t += (Math.min(s, 190000) - 135000) * 0.37; if (s > 190000) t += (s - 190000) * 0.45; if (s > 26000) t += s * 0.02; return t; };
    const estMe = Math.max(0, sh.salary - taxEst(sh.salary)), estB = couple ? Math.max(0, (sh.salary2 || 0) - taxEst(sh.salary2 || 0)) : 0;
    const takeEstYr = estMe + estB;
    // Novated leases come out of pay: an estimated take-home loses them while they run, then gets them back; a take-home you typed is already without them
    const novs = (sh.debts || []).filter((d) => isNov(d) && (novPreOf(d) > 0 || Number(d.novPost) > 0)).map((d) => ({ d, ...novNet(sh, d), M: d.novEnd && d.novAfter !== 'new' ? monthsTo(d.novEnd) : -1, w: d.novWho === 'B' && couple ? 'b' : 'a' })).filter((x) => x.M !== 0);
    const novYr = (w) => novs.filter((x) => x.w === w).reduce((s, x) => s + x.net * 12, 0), novBump = (w, t) => novs.filter((x) => x.w === w && x.M > 0).reduce((s, x) => s + x.net * Math.max(0, Math.min(12, 12 * t + 12 - x.M)), 0);
    let tMe = sh.takeMe > 0 ? sh.takeMe * 12 : Math.max(0, estMe - novYr('a')), tB = couple ? (sh.takeB > 0 ? sh.takeB * 12 : Math.max(0, estB - novYr('b'))) : 0;
    if (sh.takeHome > 0 && !(sh.takeMe > 0) && !(sh.takeB > 0)) { const k = sh.takeHome * 12 / Math.max(1, tMe + tB); tMe *= k; tB *= k; }
    const takeYr = tMe + tB;
    const tLines = timedLines(sh), tIds = {}; tLines.forEach((L) => { tIds[L.c.id] = 1; });
    const tEv = timedEvents(sh, END - sh.age);
    const novRes = (sh.debts || []).filter((d) => isNov(d) && Number(d.novRes) > 0 && d.novEnd && (d.novAfter === undefined || d.novAfter === 'pay') && monthsTo(d.novEnd) > 0);
    const costLines = allCosts(sh).filter((c) => !tIds[c.id]).map((c) => { const fe = famEnd(c), st0 = (c.steps || []).filter((s) => s && isFinite(s.y) && (!fe || s.y < fe)); if (fe) st0.push({ y: fe, v: 0 }); return { c, st: st0.slice().sort((p, q) => p.y - q.y), gr: lineGr(c) }; });
    novRes.forEach((d) => { costLines.push({ c: { id: 'novres' + d.id, cat: 'cars', name: (d.name || 'Lease') + ' final payment', kind: 'must', freq: 'once', amt: Number(d.novRes), due: String(d.novEnd).slice(0, 4) + '-06-30', now: 0, ret: 0 }, st: [], gr: 0 }); });
    tEv.forEach((e) => { costLines.push({ c: { id: 'tr' + e.c.id + '_' + e.t, cat: e.c.cat || 'cars', name: e.c.name, kind: e.c.kind || 'must', freq: 'once', amt: e.amt, due: (YR0 + e.t) + '-06-30', now: 0, ret: 0, by: e.c.by, acct: e.c.acct }, st: [], gr: 0 }); });
    const lineVal = (L, t) => {
      if (L.c.freq === 'once') { const y = L.c.due ? Number(String(L.c.due).slice(0, 4)) : 0; return y && y === YR0 + t ? (L.c.amt || 0) / 12 : 0; }
      let v = L.c.now || 0; L.st.forEach((s) => { if (s.y <= YR0 + t) v = s.v || 0; }); return v * Math.pow(1 + L.gr, t);
    };
    const spendCache = [];
    const spendAt = (t) => {
      if (spendCache[t] === undefined) spendCache[t] = costLines.reduce((a, L) => a + lineVal(L, t), 0);
      return spendCache[t];
    };
    // Who pays each cost (both = half each), and money you expect to receive
    const spendSplit = (t) => {
      let a = 0, b = 0;
      costLines.forEach((L) => { const v = lineVal(L, t); if (!couple || L.c.by === 'a') a += v; else if (L.c.by === 'b') b += v; else { a += v / 2; b += v / 2; } });
      return { a, b };
    };
    const inhMap = {};
    (sh.inherit || []).forEach((x) => { const v = (x.amount || 0) / Math.max(1, x.split || 1) * Math.min(100, Math.max(0, x.sure === undefined || x.sure === null || x.sure === '' ? 100 : x.sure)) / 100; if (v > 0) { const ag = sh.age + Math.max(0, this.inhYear(x) - YR0); inhMap[ag] = (inhMap[ag] || 0) + v; } });
    // A move to a cheaper home: cash from the sale lands in your pot, running costs change from that year
    const mvList = (sh.__moves || []).map((m) => { const yv = Math.round(Number(m.y) || YR0); const ag = sh.age + Math.max(0, yv - YR0); const net = (Number(m.sale) || 0) * (1 - (Number(m.sellPct) || 0) / 100) - (Number(m.buy) || 0); const pd = (sh.debts || []).find((d) => d.id === m.payoff); return { m, age: ag, year: yv, net, delta: Number(m.delta) || 0, payoff: pd ? pd.id : '', stopPay: pd ? pd.pay : 0 }; });
    const mvAdj = (a) => mvList.reduce((t, q) => t + (a >= q.age ? q.delta * 12 : 0), 0);
    mvList.forEach((q) => {
      inhMap[q.age] = (inhMap[q.age] || 0) + q.net;
      const stp = [{ y: q.year, v: q.delta - q.stopPay }];
      costLines.push({ c: { id: 'mv' + q.m.id, cat: 'home', name: 'Housing change', now: 0, ret: 0, kind: 'must', freq: 'm', steps: stp }, st: stp, gr: 0 });
    });
    let mineYr = 0; const tN = (sc.trimNice || 0) / 100, tM = (sc.trimMust || 0) / 100;
    // A cost that ends when someone passes: $0 in retirement if it ends first, otherwise it comes off retirement spending from that age.
    const retY0 = YR0 + Math.max(sc.retire, sh.age) - sh.age, retFam = (c) => { const fe = famEnd(c); return fe && fe <= retY0 ? 0 : (fe && !(Number(c.ret) > 0) ? (Number(c.now) || 0) : (c.ret || 0)); };
    const mineBy = {};
    allCosts(sh).forEach((c) => { const v = retFam(c) * 12 * (1 - (c.kind === 'nice' ? tN : tM)) * Math.pow(1 + lineGr(c), Math.max(0, Math.max(sc.retire, sh.age) - sh.age)); mineYr += v; if (v > 0) { const k = c.cat || 'ess', o = mineBy[k] || (mineBy[k] = { yr: 0, must: 0, nice: 0 }); o.yr += v; if (c.kind === 'nice') o.nice += v; else o.must += v; } });
    tiers.mine = Math.round(mineYr);
    let tSmooth = 0; tLines.forEach((L) => { tSmooth += (L.c.ret || 0) * 12 * (1 - (L.c.kind === 'nice' ? tN : tM)) * Math.pow(1 + lineGr(L.c), Math.max(0, Math.max(sc.retire, sh.age) - sh.age)); });
    const lumpA = {}; tEv.forEach((e) => { if (e.stop) return; const ag = sh.age + e.t; lumpA[ag] = (lumpA[ag] || 0) + e.amt; });
    let famL = null;
    const famAfter = (a) => { if (!famL) { famL = []; allCosts(sh).forEach((c) => { const fe = famEnd(c); if (!fe || fe <= retY0) return; famL.push({ at: sh.age + (fe - YR0), amt: retFam(c) * 12 * (1 - (c.kind === 'nice' ? tN : tM)) * Math.pow(1 + lineGr(c), Math.max(0, Math.max(sc.retire, sh.age) - sh.age)) }); }); } let t = 0; for (let i = 0; i < famL.length; i++) if (a >= famL[i].at) t += famL[i].amt; return t; };
    const lumpAdj = (a) => sc.tier === 'mine' ? ((tLines.length ? (lumpA[a] || 0) - tSmooth : 0) - famAfter(a)) : 0;
    const spend = tiers[sc.tier] || tiers.comfy;
    const BDF = 25159, MTMAX = 37056, MTLIFE = 88935, DAP = sh.room * 0.0843, living = couple ? 0.6 : 0.25;
    // Aged care is per person. The first person is the plan's lead; the second (couples only) has their own mode, age, stay and room, measured on their own birthday.
    const cA = { m: sh.care, from: Number(sh.careAge) || 85, yrs: Number(sh.careYears) || 3, dap: DAP }, cB = couple && sh.careB && sh.careB !== 'none' ? { m: sh.careB, from: Number(sh.careAgeB) || 85, yrs: Number(sh.careYearsB) || 3, dap: (Number(sh.roomB) || Number(sh.room) || 0) * 0.0843 } : null;
    const careSt = (c, ag) => (!c ? 0 : c.m === 'home' && ag >= c.from ? 1 : c.m === 'facility' && ag >= c.from && ag < c.from + c.yrs ? 2 : 0);
    const maxP = couple ? 48516 : 32180;
    const thr = sh.home ? (couple ? 499000 : 333000) : (couple ? 766000 : 600000);
    const nP = couple ? 2 : 1;
    const penN = (A, k) => Math.max(0, Math.min(maxP / nP, maxP / nP - 0.078 / nP * (A - thr))) * k;
    const pen = (A) => penN(A, nP);
    const elig = (a) => (a >= 67 ? 1 : 0) + (couple && (sh.age2 || 0) + (a - sh.age) >= 67 ? 1 : 0);
    const hp = sh.hasProp, pv0 = hp ? sh.pv : 0, loan0 = hp ? Math.min(sh.loan, sh.pv) : 0;
    const ra = Math.max(sc.retire, sh.age);
    const dealList = (sh.deals || []).filter((d) => d && d.on).map((d) => this.dealSim(d, sh, ra));
    dealList.forEach((q) => { const ab = sh.age + q.buyT; inhMap[ab] = (inhMap[ab] || 0) - q.upfront; if (q.sellT !== null) { const as = sh.age + q.sellT; inhMap[as] = (inhMap[as] || 0) + q.saleNet; } });
    (sh.costs || []).forEach((c) => {
      if (c.freq !== 'once' || !(Number(c.amt) > 0) || !c.due) return;
      const a = Math.round(sh.age + (Number(String(c.due).slice(0, 4)) - YR0));
      if (a >= Math.round(ra) && a <= 95) inhMap[a] = (inhMap[a] || 0) - Number(c.amt);
    });
    const soldList = (sh.sold || []).map((q) => this.soldSim(q, sh));
    soldList.forEach((q) => { const as = sh.age + q.t; inhMap[as] = (inhMap[as] || 0) + q.net; });
    (sh.assets || []).forEach((a) => { if (!a || a.count || !(sh.costs || []).some((c) => c.repl && c.veh === a.id && c.stop)) return; const ag = Math.round(ra), v = this.assetVal(a, ag - sh.age); if (v > 0) { inhMap[ag] = (inhMap[ag] || 0) + v; } });
    const dealCF = (t) => { let v = 0; for (let k = 0; k < dealList.length; k++) v += dealList[k].cf[t] || 0; for (let k = 0; k < soldList.length; k++) v += soldList[k].cf[t] || 0; return v; };
    // Pay rises every year (default 3%, which is a little above inflation). Itemised pay lines each follow their own rise or the default.
    const PR_D = (sh.payRise === undefined || sh.payRise === null || sh.payRise === '') ? 3 : Math.max(0, Number(sh.payRise) || 0);
    const fR = (r) => (1 + r / 100) / (1 + INF);
    // Part-time or shorter week (a what-if): pay, bonus and employer super all shrink with the days worked, in the years you choose.
    const WKM = (sh.__work || []).filter((m) => m && m.on !== false);
    const wFac = (who, t) => { let f = 1; WKM.forEach((m) => { const w = m.who || 'a'; if (couple && w !== 'both' && w !== who) return; if (!couple && who !== 'a') return; const y = YR0 + t; if (y < (Number(m.from) || YR0)) return; if (Number(m.to) > 0 && y >= Number(m.to)) return; f *= Math.max(0.2, Math.min(5, Number(m.days) || 5)) / 5; }); return f; };
    const payFn = (who, supOnly, noW) => {
      const W = noW ? () => 1 : (t) => wFac(who, t);
      const L = (Array.isArray(sh.pay) ? sh.pay : []).filter((l) => (couple ? (l.owner || 'a') : 'a') === who), sal = who === 'a' ? sh.salary : sh.salary2;
      if (!L.length) return (t) => (Number(sal) || 0) * Math.pow(fR(PR_D), t) * W(t);
      const U = supOnly ? L.filter((l) => l.kind !== 'nosuper') : L;
      return (t) => U.reduce((s, l) => s + (Math.max(0, Number(l.amt)) || 0) * Math.pow(fR(l.rise === undefined || l.rise === null || l.rise === '' ? PR_D : Math.max(0, Number(l.rise) || 0)), t), 0) * W(t);
    };
    const grA = payFn('a'), spA = payFn('a', true), grB = couple ? payFn('b') : () => 0, spB = couple ? payFn('b', true) : () => 0;
    const grA0 = payFn('a', false, true), grB0 = couple ? payFn('b', false, true) : () => 0, netE = (g) => Math.max(1, g - taxEst(g));
    // Take-home follows pay, but tax is progressive so a cut in pay costs a little less than the same cut in take-home.
    const kA = (t) => grA0(0) > 0 ? grA0(t) / grA0(0) * (wFac('a', t) < 1 ? netE(grA(t)) / netE(grA0(t)) : 1) : 1, kB = (t) => grB0(0) > 0 ? grB0(t) / grB0(0) * (couple && wFac('b', t) < 1 ? netE(grB(t)) / netE(grB0(t)) : 1) : 1;
    const empAt = (sp, t) => Math.min(sp(t), 270830 * Math.pow(fR(PR_D), t)) * 0.12 * 0.85;
    const empMe = empAt(spA, 0), empB = couple ? empAt(spB, 0) : 0, emp = empMe + empB;
    // Each partner can stop work in a different year. retireB is the partner's own age; unset means the same year as you.
    const yB0 = couple && Number(sc.retireB) > 0 ? Math.max(0, Number(sc.retireB) - (Number(sh.age2) || 0)) : null;
    const yBf = (r) => yB0 === null ? Math.max(0, r - sh.age) : yB0;
    const svShare = Math.max(0, Math.min(100, Number(sh.saveLeft) || 0)) / 100;
    const at = (r, extra, ov0, rec, wk) => {
      const ov = (ov0 === undefined ? (sc.payExtra || 0) : ov0) + (sh.__payX || 0);
      let cash = sh.cash, shares = sh.shares, sup = sh.sup, pv = pv0, loan = loan0;
      // Loans month by month. Extra repayments go to the highest rate first; money freed when a loan clears rolls on.
      const ds = (sh.debts || []).filter((d) => !isNov(d)).map((d) => ({ id: d.id, B: d.bal, rate: d.rate / 1200, pay: d.pay, t: loanType(d) })).sort((p, q) => q.rate - p.rate);
      const ovY = [], payoffAt = {};
      for (let m = 0, mo = Math.round((r - sh.age) * 12); m < mo; m++) {
        mvList.forEach((q) => { if (q.payoff && m === Math.round((q.age - sh.age) * 12)) { const dd = ds.find((x) => x.id === q.payoff); if (dd && dd.B > 0) { payoffAt[q.age] = (payoffAt[q.age] || 0) + dd.B / Math.pow(1 + INF, m / 12); dd.B = 0; dd.pay = 0; } } });
        let freed = 0, used = 0;
        ds.forEach((d) => { if (d.B > 0 && (d.t === 'io' || d.t === 'gift' || d.t === 'call')) { /* no principal repaid: the balance stays */ } else if (d.B > 0) { d.B *= 1 + d.rate; const p = Math.min(d.pay, d.B); d.B -= p; freed += d.pay - p; } else freed += d.pay; });
        let pool = ov + freed;
        for (const d of ds) { if (pool <= 0) break; if (d.B > 0 && d.t !== 'gift') { const p = Math.min(pool, d.B); d.B -= p; pool -= p; used += p; } }
        const yi = Math.floor(m / 12); ovY[yi] = (ovY[yi] || 0) + Math.max(0, used - freed);
      }
      const yMe = r - sh.age, yBw = yBf(r), sS = sh.__supSched || [], sNet = (t) => (sh.__supNet || 0) + sS.reduce((q, x) => t >= x.from && t < x.from + x.n ? q + x.net : q, 0), sCost = (t) => (sh.__supCost || 0) + sS.reduce((q, x) => t >= x.from && t < x.from + x.n ? q + x.cost : q, 0);
      for (let a = sh.age, t = 0; a < r; a++, t++) {
        const rent = pv * y - LOANR * loan + dealCF(t);
        const tk = (t < yMe ? tMe * kA(t) + novBump('a', t) : 0) + (t < yBw ? tB * kB(t) + novBump('b', t) : 0), ep = (t < yMe ? empAt(spA, t) : 0) + (t < yBw ? empAt(spB, t) : 0);
        const c0 = cash, s0 = shares, p0 = sup;
        cash *= 1 + rc; shares = shares * (1 + R) + extra * 52 + rent + (sh.__shAdd || 0); sup = sup * (1 + R) + ep + sNet(t); pv *= 1 + g; loan /= 1 + INF;
        const net = tk - spendAt(t) * 12 - extra * 52 - (ovY[t] || 0) - sCost(t) - (sh.__shAdd || 0);
        const svd = net > 0 ? net * svShare : 0; if (svd > 0) shares += svd;
        if (rec) rec.push({ age: a, pay: tk, rent: Math.max(0, rent), cost: spendAt(t) * 12 + Math.max(0, -rent), save: extra * 52 + (ovY[t] || 0) + sCost(t) + (sh.__shAdd || 0) + svd, draw: Math.max(0, -net), left: Math.max(0, net) - svd, inh: inhMap[a] || 0 });
        if (net < 0) { cash += net; if (cash < 0) { shares = Math.max(0, shares + cash); cash = 0; } }
        { cash += (inhMap[a] || 0) - (payoffAt[a] || 0); if (cash < 0) { shares = Math.max(0, shares + cash); cash = 0; } }
        if (wk) wk.push({ age: a, c0, s0, p0, ep: ep + sNet(t), ex: extra * 52, rent, svd, cash, shares, sup });
      }
      let add = 0;
      if (sc.sell && hp) { add = pv * 0.95 - loan; pv = 0; loan = 0; }
      let debt = 0;
      ds.forEach((d) => { if (d.t !== 'gift') debt += Math.max(0, d.B); });
      debt /= Math.pow(1 + INF, r - sh.age);
      const gross = cash + shares + sup + add;
      const liq = gross - debt;
      const rL = gross > 0 ? (cash * rc + (shares + sup + add) * R) / gross : R;
      return { cash, shares, sup, add, pv, loan, liq, rL, debt, out: Math.max(0, cash + shares + add - debt), f: (Math.max(0, cash + shares + add - debt) + sup) > 0 ? Math.max(0, cash + shares + add - debt) / (Math.max(0, cash + shares + add - debt) + sup) : 0, rO: (cash + shares + add) > 0 ? (cash * rc + (shares + add) * R) / (cash + shares + add) : R, wO: (cash + shares + add) > 0 ? Math.min(1, (shares + Math.max(0, add)) / (cash + shares + add)) : 1, w: gross > 0 ? Math.min(1, (shares + sup + Math.max(0, add)) / gross) : 1 };
    };
    const run = (L, r, sp, st, crash, collect, rows) => {
      let mtLeftA = MTLIFE, mtLeftB = MTLIFE; const bal = [];
      const PRES = 60; let two = r < PRES, O = two ? L * st.f : 0, S = two ? L - O : 0;
      const cp = (sh.crashPct || 0) / 100, cy = sh.crashYear || 0, rec = sh.crashRec || 0;
      const bump = rec > 0 && cp > 0 && cp < 1 ? Math.pow(1 / (1 - cp), 1 / rec) - 1 : 0;
      const yBr = yBf(r), t0 = r - sh.age;
      for (let a = r, t = 0; a < END; a++, t++) {
        const wk = couple && t0 + t < yBr ? tB * kB(t0 + t) : 0, wkE = wk > 0 ? empAt(spB, t0 + t) : 0;
        if (two && a === PRES) { L = O + S; two = false; }
        { const iv = inhMap[a] || 0; if (iv) { if (two) O += iv; else L += iv; } }
        if (collect) bal.push(Math.max(0, two ? O + S : L));
        if (!two && crash && t === cy) L -= L * st.w * cp;
        const pvt = st.pv * Math.pow(1 + g, t), lt = st.loan / Math.pow(1 + INF, t);
        const rent = pvt * y - LOANR * lt + dealCF(a - sh.age);
        if (two) {
          // Before 60 super is locked: spending has to come from money outside super
          if (crash && t === cy) { O -= O * st.wO * cp; S -= S * cp; }
          const spA = Math.max(0, sp + mvAdj(a) + lumpAdj(a));
          if (rows) rows.push({ age: a, spend: spA + Math.max(0, -rent), pen: 0, rent: Math.max(0, rent), work: wk, draw: Math.max(0, spA + Math.max(0, -rent) - Math.max(0, rent) - wk), inh: inhMap[a] || 0 });
          O = (O - (spA - rent - wk)) * (1 + st.rO); S = S * (1 + R) + wkE;
          if (crash && rec > 0 && t >= cy && t < cy + rec) { O += O * st.wO * bump; S += S * bump; }
          if (O < 0) { if (collect) for (let k = a + 1; k <= END; k++) bal.push(0); return { ok: false, bal, dep: a }; }
          continue;
        }
        const pn = pen(L + pvt - lt), pf = Math.min(1, pn / maxP);
        const p = penN(L + pvt - lt, elig(a));
        let spt = Math.max(0, sp * (a >= 75 ? Math.pow(1 + drift, a - 75) : 1) + mvAdj(a) + lumpAdj(a));
        { const sA = careSt(cA, a), sB = cB ? careSt(cB, (Number(sh.age2) || sh.age) + (a - sh.age)) : 0, nFac = (sA === 2 ? 1 : 0) + (sB === 2 ? 1 : 0), nHome = (sA === 1 ? 1 : 0) + (sB === 1 ? 1 : 0);
          if (nFac) { let fees = 0; if (sA === 2) { const mt = Math.min(MTMAX * (1 - pf), mtLeftA); mtLeftA -= mt; fees += BDF + mt + cA.dap; } if (sB === 2) { const mt = Math.min(MTMAX * (1 - pf), mtLeftB); mtLeftB -= mt; fees += BDF + mt + cB.dap; } spt = spt * (nFac === 2 ? 0.25 : living) + fees; }
          if (nHome) spt += nHome * (16250 - 13437 * pf); }
        if (rows) rows.push({ age: a, spend: spt + Math.max(0, -rent), pen: p, rent: Math.max(0, rent), work: wk, draw: Math.max(0, spt + Math.max(0, -rent) - p - Math.max(0, rent) - wk), inh: inhMap[a] || 0 });
        L = (L - (spt - p - rent - wk)) * (1 + st.rL) + wkE;
        if (crash && rec > 0 && t >= cy && t < cy + rec) L += L * st.w * bump;
        if (L < 0) { if (collect) for (let k = a + 1; k <= END; k++) bal.push(0); return { ok: false, bal, dep: a }; }
      }
      if (collect) bal.push(Math.max(0, L));
      return { ok: true, bal, dep: null };
    };
    const lasts = (L, r, sp, st) => run(L, r, sp, st, sh.crashOn, false).ok;
    const need = (r, sp, st) => { let lo = 0, hi = 9e6; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (lasts(m, r, sp, st)) hi = m; else lo = m; } return hi; };

    const preRows = [], postRows = [];
    const wkRows = [], st = at(ra, sc.extra, undefined, preRows, wkRows);
    const have = st.liq;
    let loanNeed = null, loanBest = null; // extra a month on loans needed to retire at the chosen age (a grid scan, because paying too much drains savings)
    if ((sh.debts || []).length && !light) {
      loanNeed = -1; loanBest = { o: 0, pct: 0 };
      for (let o = 0; o <= 20000; o += 250) {
        const x = at(ra, sc.extra, o), nd = need(ra, spend, x), pc = nd > 0 ? x.liq / nd : 1;
        if (pc > loanBest.pct) loanBest = { o, pct: pc };
        if (pc >= 1) { loanNeed = o; break; }
      }
    }
    const needA = need(ra, spend, st);
    const pct = Math.max(0, Math.min(100, Math.round(have / needA * 100)));
    let earliest = null;
    for (let a = Math.max(45, sh.age); a <= 75; a++) { const x = at(a, sc.extra); if (x.liq >= need(a, spend, x)) { earliest = a; break; } }
    let earlyPlans = [];
    if (!light && have >= needA) {
      const base = earliest === null ? ra : earliest;
      for (let k = 1; k <= 2; k++) {
        const T = base - k; if (T < Math.max(45, sh.age)) break;
        const okAt = (m) => { const x = at(T, m); return x.liq >= need(T, spend, x); };
        if (!okAt(5000)) { earlyPlans.push({ age: T, extra: null }); break; }
        let lo = sc.extra, hi = 5000; for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (okAt(m)) hi = m; else lo = m; }
        earlyPlans.push({ age: T, extra: Math.ceil(hi / 5) * 5 });
      }
    }

    let extraTotal = 0, extraNull = false;
    if (have < needA) {
      if (at(ra, 5000).liq < needA) extraNull = true;
      else { let lo = sc.extra, hi = 5000; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (at(ra, m).liq >= needA) hi = m; else lo = m; } extraTotal = Math.ceil(hi / 5) * 5; }
    }
    let maxSp; { let lo = 5000, hi = 250000; for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (lasts(have, ra, m, st)) lo = m; else hi = m; } maxSp = lo; }
    const tierName = maxSp >= tiers.fancy ? 'Fancy' : maxSp >= tiers.comfy ? 'Comfy' : maxSp >= tiers.cosy ? 'Cosy' : 'Below Cosy';
    const equity = Math.max(0, st.pv - st.loan);
    const penAtRet = pen(have + equity);
    const inhTot = (sh.inherit || []).reduce((t, x) => t + (x.amount || 0) / Math.max(1, x.split || 1) * Math.min(100, Math.max(0, x.sure === undefined || x.sure === null || x.sure === '' ? 100 : x.sure)) / 100, 0), payTot = (sh.debts || []).reduce((t, d) => t + (Number(d.pay) || 0), 0) + (Number(sc.payExtra) || 0);
    return { preRows, rows: postRows, earlyPlans, path: () => { const o = []; for (let a = sh.age; a < ra; a++) o.push(at(a, sc.extra).liq); return o; }, trace: withTrace ? run(have, ra, spend, st, sh.crashOn, true, postRows) : null, needFor: (sp) => need(ra, sp, st), wk: { rows: wkRows, R, rc, empMe, empB }, ff: Math.pow(1 + INF, ra - sh.age), spend, tiers, mineBy, ra, st, have, needA, pct, earliest, extraTotal, extraNull, maxSp, tierName, equity, penAtRet, emp, loanNeed, loanBest, inhTot, payTot, cf: { takeYr, takeEstYr, spendAt, YR0, tMe, tB, estMe, estB, spendSplit, lineVal, costLines } };
  }

  // The working behind a projected balance: each year of the climb to retirement, so the figure can be checked
  // Things you own lose value over time: vehicles fall about 10% a year (today's dollars) unless you set a rate
  assetDepr(a) { const v = a && a.dep; return (v !== undefined && v !== null && v !== '' && isFinite(Number(v))) ? Math.max(0, Math.min(60, Number(v))) : (a && a.veh ? 10 : 0); }
  assetVal(a, t) { return Math.max(0, Number(a && a.val) || 0) * Math.pow(1 - this.assetDepr(a) / 100, Math.max(0, t)); }
  // Year by year loan balances (nominal): interest-only, gift and callable loans keep their balance
  // The journey picture: every account, cost type, loan and pot in your plan, year by year, in today's dollars
  journeyModel(sh, act) {
    const c = this.calcC(sh, act, true, true);
    if (!c || !c.trace || !c.cf || !c.wk || !c.wk.rows) return null;
    const cf = c.cf, A0 = Number(sh.age) || 47, ra = c.ra, END = 95, N = Math.max(2, END - A0), YR0 = cf.YR0, INF = (Number(sh.inf) || 0) / 100;
    const accts0 = (sh.accounts || []).map((a) => ({ id: a.id, name: a.name || 'Account', pot: !!a.pot }));
    const hubA = acctRole(accts0, 'hub') || accts0[0], hub = hubA ? { id: hubA.id, name: hubA.name } : { id: '__hub', name: 'Everyday' };
    const accts = accts0.filter((a) => a.id !== hub.id), aIds = {}; accts0.forEach((a) => { aIds[a.id] = 1; });
    const cats = this.catsOf(sh).map((q, i) => ({ id: q.id, name: q.name, icon: JourneyFlow.catIcon(q.id, q.name), col: JourneyFlow.PAL[i % JourneyFlow.PAL.length] })), catById = {}; cats.forEach((q) => { catById[q.id] = q; });
    const catOf = (id) => { if (!catById[id]) { const q = { id, name: id, icon: 'tag', col: JourneyFlow.PAL[cats.length % JourneyFlow.PAL.length] }; cats.push(q); catById[id] = q; } return id; };
    const debts = (sh.debts || []).filter((d) => d && Number(d.bal) > 0);
    const loans = debts.map((d) => ({ id: d.id, name: d.name || 'Loan', acct: d.acct && aIds[d.acct] && d.acct !== hub.id ? d.acct : '__loans', lp: this.loanPath(Object.assign({}, sh, { debts: [d] }), N, 0), max: Number(d.bal) || 1 }));
    if (loans.some((l) => l.acct === '__loans')) accts.push({ id: '__loans', name: 'Other loans', pot: false });
    const wk = c.wk.rows, pre = c.preRows || [], post = c.rows || [], bal = c.trace.bal || [], last = wk.length ? wk[wk.length - 1] : null;
    const r0 = last ? { c: last.cash, s: last.shares, p: last.sup } : { c: Number(sh.cash) || 0, s: Number(sh.shares) || 0, p: Number(sh.sup) || 0 }, r0t = Math.max(1, r0.c + r0.s + r0.p), fc = r0.c / r0t, fs = r0.s / r0t, fp = r0.p / r0t;
    const years = [], pairs = {}, mo = (due, id) => { const m = String(due || '').slice(5, 7); const n = parseInt(m, 10); if (n >= 1 && n <= 12) return n - 1; let h = 0; String(id || '').split('').forEach((ch) => { h = (h * 31 + ch.charCodeAt(0)) % 997; }); return h % 12; };
    let maxSup = 1, maxCash = 1, maxSh = 1, maxTake = 1, maxAcct = 1;
    for (let t = 0; t < N; t++) {
      const age = A0 + t, work = age < ra, i = age - ra, f0 = Math.pow(1 + INF, t), f1 = Math.pow(1 + INF, t + 1), Y = { acct: {}, loan: {}, events: [] };
      const w = work ? wk[t] : null;
      if (w) { Y.cash0 = w.c0; Y.cash1 = w.cash; Y.sh0 = w.s0; Y.sh1 = w.shares; Y.sup0 = w.p0; Y.sup1 = w.sup; }
      else { const b0 = bal[i] === undefined ? 0 : bal[i], b1 = bal[i + 1] === undefined ? (bal[i] === undefined ? 0 : (bal.length - 1 <= i ? 0 : b0)) : bal[i + 1]; Y.cash0 = b0 * fc; Y.cash1 = b1 * fc; Y.sh0 = b0 * fs; Y.sh1 = b1 * fs; Y.sup0 = b0 * fp; Y.sup1 = b1 * fp; }
      const P = work ? pre[t] : null, Q = !work ? post[i] : null;
      Y.take = P ? P.pay / 12 : 0; Y.empl = w ? w.ep / 12 : 0; Y.pen = Q ? (Q.pen || 0) / 12 : 0; Y.oth = Q ? ((Q.rent || 0) + (Q.work || 0)) / 12 : (P ? (P.rent || 0) / 12 : 0); Y.fromPot = Q ? (Q.draw || 0) / 12 : 0; Y.save = P ? (P.save || 0) / 12 : 0; Y.short = P ? Math.max(0, (P.draw || 0) / 12) : 0; Y.empty = !work && (Y.cash0 + Y.sh0 + Y.sup0) < 1000; Y.dSh = w ? Math.max(0, (w.svd + w.ex) / 12) : 0; Y.dCash = 0;
      let out = 0;
      const acc = (id) => (Y.acct[id] = Y.acct[id] || { mo: 0, loan: 0, cats: [], ca: {} });
      cf.costLines.forEach((L) => {
        const q = L.c || {}, id = String(q.id || ''); if (id.indexOf('debt:') === 0) return;
        const v = cf.lineVal(L, t); if (!(v > 0.5)) return;
        const ac = q.acct && aIds[q.acct] ? q.acct : hub.id, cat = catOf(q.cat || 'ess'), A = acc(ac), fq = q.freq;
        if (fq === 'a' || fq === 'once' || fq === 'q') {
          const parts = fq === 'q' ? [0, 3, 6, 9] : [mo(q.due, id)], amt = fq === 'once' ? (Number(q.amt) || v * 12) : v * 12 / parts.length;
          parts.forEach((m) => Y.events.push({ acct: ac, cat, amt, name: q.name || 'Bill', mo: m }));
          out += v; A.mo += v; // yearly bills are set aside each month, so they count in the account's monthly flow
        } else { A.mo += v; out += v; A.ca[cat] = (A.ca[cat] || 0) + v; if (A.cats.indexOf(cat) < 0) A.cats.push(cat); pairs[ac + '|' + cat] = { acct: ac, cat }; }
      });
      Y.events.sort((a, b) => b.amt - a.amt); Y.events = Y.events.slice(0, 10);
      loans.forEach((l) => { const r = l.lp[t]; if (!r) { Y.loan[l.id] = { b0: 0, b1: 0, int: 0, cap: 0, pay: 0 }; return; } const pay = r.paid / 12 / f0; Y.loan[l.id] = { b0: r.start / f0, b1: r.end / f1, int: r.int, cap: Math.max(0, r.paid - r.int), pay }; if (pay > 0.5) { acc(l.acct).loan += pay; out += pay; } });
      Y.out = out;
      years.push(Y);
      maxSup = Math.max(maxSup, Y.sup0, Y.sup1); maxCash = Math.max(maxCash, Y.cash0, Y.cash1); maxSh = Math.max(maxSh, Y.sh0, Y.sh1); maxTake = Math.max(maxTake, Y.take);
      Object.keys(Y.acct).forEach((k) => { maxAcct = Math.max(maxAcct, Y.acct[k].mo + Y.acct[k].loan); });
    }
    const pot = (Y) => Y.cash0 + Y.sh0 + Y.sup0, series = { pot: years.map(pot).concat([years[N - 1].cash1 + years[N - 1].sh1 + years[N - 1].sup1]), loan: years.map((Y) => Object.keys(Y.loan).reduce((a, k) => a + Y.loan[k].b0, 0)).concat([Object.keys(years[N - 1].loan).reduce((a, k) => a + years[N - 1].loan[k].b1, 0)]) };
    const pins = [{ age: ra, label: 'Retire', pri: 100 }];
    loans.slice().sort((a, b) => b.max - a.max).slice(0, 2).forEach((l) => { const k = l.lp.findIndex((r) => r.end < 1); if (k >= 0 && k < N - 1) pins.push({ age: A0 + k + 1, label: (l.name.length > 16 ? l.name.slice(0, 15) + '\u2026' : l.name) + ' paid off', pri: 60 }); });
    const pf = post.findIndex((q) => q.pen > 0); if (pf >= 0) pins.push({ age: ra + pf, label: 'Age Pension', pri: 70 });
    if (60 > A0 && 60 < ra) pins.push({ age: 60, label: 'Super opens', pri: 65 });
    if (!c.trace.ok && c.trace.dep) pins.push({ age: c.trace.dep, label: 'Money runs out', pri: 99 });
    const seen = {}, pn = pins.filter((q) => q.age > A0 && q.age < A0 + N && !seen[q.age + q.label] && (seen[q.age + q.label] = 1)).sort((a, b) => b.pri - a.pri).slice(0, 7).sort((a, b) => a.age - b.age);
    return { N, A0, ra, YR0, years, hub, accts, loans: loans.map((l) => ({ id: l.id, name: l.name, acct: l.acct, max: l.max })), cats, catById, pairs: Object.keys(pairs).map((k) => pairs[k]), series, pins: pn, maxSup, maxCash, maxSh, maxTake, maxAcct };
  }

  jfSync() {
    const s = this.state, el = typeof document !== 'undefined' ? document.getElementById('jf-mount') : null;
    if (!s.jfOn || !el) { if (this._jf) { try { this._jf.destroy(); } catch (e) {} this._jf = null; } return; }
    const ctx = this._jfCtx; if (!ctx) return;
    const key = [ctx.sh, ctx.act && ctx.act.id, s.sh, s.scenarios];
    const same = this._jfKey && this._jfKey.length === key.length && key.every((x, i) => x === this._jfKey[i]);
    if (this._jf && this._jf.alive() && same && el.firstChild) return;
    const keep = this._jf && this._jf.alive() ? this._jf.state() : null;
    if (this._jf) { try { this._jf.destroy(); } catch (e) {} this._jf = null; }
    try { const M = this.journeyModel(ctx.sh, ctx.act); if (!M) { el.textContent = 'Fill in your plan first, then come back to watch it move.'; return; } this._jfKey = key; this._jf = JourneyFlow.mount(el, M, keep ? { T: keep.T, sp: keep.sp, paused: keep.paused } : {}); } catch (e) { el.textContent = 'The picture could not be drawn for this plan.'; try { console.error(e); } catch (x) {} }
  }

  loanPath(sh, years, propL) {
    const ds = (sh.debts || []).filter((d) => Number(d.bal) > 0).map((d) => ({ B: Number(d.bal), r: (Number(d.rate) || 0) / 1200, pay: Number(d.pay) || 0, io: d.type === 'io' || d.type === 'gift' || d.type === 'call' })), pl = Math.max(0, Number(propL) || 0), rows = [];
    for (let y = 1; y <= years; y++) {
      const start = ds.reduce((t, d) => t + d.B, 0) + pl; let int = pl * 0.06, paid = pl * 0.06;
      for (let m = 0; m < 12; m++) ds.forEach((d) => { if (d.B <= 0) return; const it = d.B * d.r; int += it; if (d.io) paid += d.pay; else { d.B += it; const p = Math.min(d.pay, d.B); d.B -= p; paid += p; } });
      rows.push({ start, int, paid, end: ds.reduce((t, d) => t + d.B, 0) + pl });
    }
    return rows;
  }

  workVals(s) {
    const O = { workLg: false, workGridOn: true, workLgRows: [], workOn: false, workTitle: '', workIntro: '', workH1: '', workH2: '', workH3: '', workH4: '', workH5: '', workH6: '', workRows: [], workNotes: [], onWorkClose: () => this.setState({ workOpen: null }) };
    if (!s.workOpen) return O;
    const sh = s.sh || {}, scs = s.scenarios || [], act = scs.find((x) => x.id === s.active) || scs[0] || {};
    if (String(s.workOpen).indexOf('calc:') === 0) { const cd0 = (this._calcW || {})[String(s.workOpen).slice(5)]; if (cd0) { O.workTitle = cd0.title; O.workIntro = cd0.intro; O.workLg = true; O.workGridOn = false; O.workOn = true; O.workNotes = (cd0.notes || []).map((x) => ({ t: x })); O.workLgRows = cd0.lines.map((x, i) => ({ l: x.l, a: x.a, h: x.h || '', bg: x.b ? '#FFF1C9' : (i % 2 ? '#FFFBF1' : '#fff'), fw: x.b ? '800' : '700' })); return O; } }
    if (String(s.workOpen).indexOf('loan:') === 0) {
      const d = (sh.debts || []).find((x) => String(x.id) === String(s.workOpen).slice(5)); if (!d || !(Number(d.bal) > 0)) return O;
      const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
      const INFw = (Number(sh.inf) || 0) / 100, ret = Math.round(Number(act.retire) || 60), nR = Math.max(1, ret - (Number(sh.age) || 40)), YR0 = new Date().getFullYear();
      if (isNov(d) && Number(d.novLeft) > 0 && Number(d.novPay) > 0) {
        const lp = Number(d.novPay), L = Math.round(Number(d.novLeft)), res = Math.max(0, Number(d.novRes) || 0), run = Number(d.novRun) || 0; let owe = L * lp + res;
        const yrs = Math.ceil(L / 12); let left = L;
        for (let i = 0; i < yrs; i++) { const n = Math.min(12, left), pd = n * lp, fin = i === yrs - 1 ? res : 0, end = Math.max(0, owe - pd - fin); O.workRows.push({ bg: i % 2 ? '#FFFBF1' : '#fff', c1: 'Age ' + (sh.age + i + 1), c2: money(owe), c3: money(pd), c4: money(fin), c5: money(end), c6: money(n * run) }); owe = end; left -= n; }
        O.workTitle = 'How we got ' + (d.name || 'this lease'); O.workH1 = 'Year'; O.workH2 = 'Still to pay'; O.workH3 = 'Lease payments'; O.workH4 = 'Final payment'; O.workH5 = 'Still to pay at end'; O.workH6 = 'Running costs';
        O.workIntro = money(d.bal) + ' is not the price of the car. It is only what is left to pay on the lease: ' + L + ' payments of ' + money(lp) + ' (' + money(L * lp) + ')' + (res > 0 ? ' plus the ' + money(res) + ' final payment' : '') + '. Interest is already inside those payments, so none is added on top.';
        const price = Number(d.novPrice) || 0, tot = Math.round(Number(d.novTot) || 0), made = tot > L ? tot - L : 0, allPay = tot > 0 ? tot * lp + res : 0;
        const recon = [];
        if (price > 0 && tot > 0) {
          recon.push({ t: 'From the car\'s price to what is left to pay. Car, drive-away price: ' + money(price) + '.' });
          recon.push({ t: 'Lease payments over the whole term: ' + tot + ' x ' + money(lp) + ' = ' + money(tot * lp) + (res > 0 ? ', plus the ' + money(res) + ' final payment = ' + money(allPay) + '.' : '.') });
          recon.push({ t: 'That is ' + money(allPay - price) + ' more than the car cost. It is what the lender charges for lending you the money over the term: interest and fees.' });
          if (made > 0) recon.push({ t: 'Already paid: ' + made + ' payment' + (made === 1 ? '' : 's') + ' x ' + money(lp) + ' = ' + money(made * lp) + '. So ' + money(allPay) + ' - ' + money(made * lp) + ' = ' + money(allPay - made * lp) + ' still to pay.' });
        } else recon.push({ t: 'To see how this connects to the car\'s price, add the drive-away price and the total number of payments in the lease panel.' });
        O.workNotes = recon.concat([{ t: 'The lease payments are ' + money(lp) + ' a month. ' + (run > 0 ? 'The last column is the running costs the lease also covers, about ' + money(run) + ' a month (' + money(run * 12) + ' a year): fuel, rego, insurance, servicing. They come out of the same pay deduction, so together the lease takes about ' + money((lp + run) * 12) + ' a year with GST (less once the GST is claimed back), but running costs are not owing, so they are kept out of the "still to pay" columns.' : 'Anything else taken from your pay with the lease is not in this table.') }, { t: 'The final payment is the balloon at the end of the lease, due when it ends' + (d.novEnd ? ' (' + d.novEnd + ')' : '') + '. It is counted as a one-off cost that year if you pay it out and keep the car.' }]);
        O.workOn = true; return O;
      }
      const io = d.type === 'io' || d.type === 'gift' || d.type === 'call', rt = Number(d.rate) || 0, pm = Number(d.pay) || 0;
      const full = this.loanPath(Object.assign({}, sh, { debts: [d] }), 45, 0), clr = full.findIndex((x) => x.end < 1), clears = !io && clr >= 0;
      const rowsL = full.slice(0, clears ? clr + 1 : nR);
      const sumInt = rowsL.reduce((t, x) => t + x.int, 0), sumPaid = rowsL.reduce((t, x) => t + x.paid, 0), last = rowsL[rowsL.length - 1] || { end: 0 };
      rowsL.forEach((x, i) => { O.workRows.push({ bg: i % 2 ? '#FFFBF1' : '#fff', c1: 'Age ' + (sh.age + i + 1), c2: money(x.start), c3: money(x.int), c4: money(x.paid), c5: money(x.end), c6: money(x.end / Math.pow(1 + INFw, i + 1)) }); });
      O.workTitle = 'How we got ' + (d.name || 'this loan'); O.workH1 = 'Year'; O.workH2 = 'Owing at start'; O.workH3 = 'Interest'; O.workH4 = 'Paid'; O.workH5 = 'Owing at end'; O.workH6 = 'End, today\'s dollars';
      O.workIntro = 'You owe ' + money(d.bal) + ' at ' + rt + '% and pay ' + money(pm) + ' a month. ' + (clears ? 'At that rate it clears in about ' + rowsL.length + (rowsL.length === 1 ? ' year' : ' years') + ' (around ' + (YR0 + rowsL.length) + '), with ' + money(sumInt) + ' of interest on top.' : io ? 'It is shown up to your retirement at ' + ret + ', where ' + money(last.end) + ' is still owing.' : 'At this repayment it does not clear, so it is shown up to retirement at ' + ret + ', where ' + money(last.end) + ' is still owing.');
      O.workNotes = [{ t: 'Each month: interest = balance x ' + rt + '% / 12, then your ' + money(pm) + ' repayment comes off' + (d.type === 'call' ? '. This loan is free and can be called in, so there is no interest and no repayment, but the plan takes it from your savings at retirement in case it is asked for back.' : d.type === 'gift' ? '. This is a family loan where the rest is a gift: you pay interest only, the balance stays put, and it is not taken off your savings at retirement.' : io ? '. This loan is interest-only, so the repayment is interest and the balance does not fall.' : ', so the balance falls by the repayment less the interest.') }, { t: 'Loans are shown the way your lender shows them, in future dollars. The last column adjusts for ' + (Math.round(INFw * 1000) / 10) + '% inflation.' }, { t: 'Over these years: ' + money(sumInt) + ' of interest, ' + money(sumPaid) + ' of repayments.' }];
      O.workOn = true; return O;
    }
    const r = this.calc(sh, act), w = r && r.wk; if (!w || !w.rows.length) return O;
    const money = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
    const dash = (n) => Math.abs(n) < 1 ? '-' : money(n), kind = s.workOpen, rows = w.rows, ra = Math.round(r.ra), couple = sh.who === 'couple';
    const nameA = sh.nameA || 'You', nameB = sh.nameB || 'Spouse', pc = (n) => (Math.round(n * 100) / 100) + '%';
    const out = []; let g = 0, ad = 0, ot = 0, start = 0, end = 0, prevTot = (Number(sh.sup) || 0) + (Number(sh.shares) || 0) + (Number(sh.cash) || 0);
    const addAssets = (sh.assets || []).filter((a) => a && a.count).reduce((t, a) => t + Math.max(0, Number(a.val) || 0), 0);
    const KW = String(kind);
    if (KW.indexOf('calc:') === 0) {
      const cd = (this._calcW || {})[KW.slice(5)]; if (!cd) return O;
      O.workTitle = cd.title; O.workIntro = cd.intro; O.workLg = true; O.workGridOn = false; O.workOn = true; O.workNotes = (cd.notes || []).map((x) => ({ t: x }));
      O.workLgRows = cd.lines.map((x, i) => ({ l: x.l, a: x.a, h: x.h || '', bg: x.b ? '#FFF1C9' : (i % 2 ? '#FFFBF1' : '#fff'), fw: x.b ? '800' : '700' })); return O;
    }
    if (KW === 'home' || KW === 'owe' || KW === 'own' || KW === 'potnow' || KW.indexOf('asset:') === 0) {
      const INFw = (Number(sh.inf) || 0) / 100, nY = Math.max(1, ra - sh.age), fut = (v, t) => v * Math.pow(1 + INFw, t), alt = (i) => (i % 2 ? '#FFFBF1' : '#fff');
      const L = sh.legacy || {}, homeV = Math.max(0, Number(L.homeV) || 0), hg = (Number(L.homeG) || 0) / 100, st = r.st || {};
      const hIds = this.homeLoanIds(sh), ownP = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [];
      const propV = ownP.reduce((t, p) => t + (Number(p.pv) || 0), 0), propL = ownP.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0);
      if (KW === 'home') {
        let v = homeV; const sp = 2.5;
        for (let t = 1; t <= nY; t++) { const v0 = v, g1 = v0 * hg; v = v0 + g1; out.push({ bg: alt(t), c1: 'Age ' + (sh.age + t), c2: money(v0), c3: '+' + money(g1), c4: money(v), c5: money(fut(v, t)), c6: money(v * (1 - sp / 100)) }); }
        O.workTitle = 'How we got your home at ' + ra; O.workIntro = 'Your home is worth ' + money(homeV) + ' today and about ' + money(v) + ' by ' + ra + ' in today\'s dollars (about ' + money(fut(v, nY)) + ' in future dollars once inflation is added).';
        O.workH1 = 'Year'; O.workH2 = 'Worth at start'; O.workH3 = 'Growth'; O.workH4 = 'Worth at end'; O.workH5 = 'In future dollars'; O.workH6 = 'After ' + sp + '% selling costs';
        O.workNotes = [{ t: 'Each year: worth x (1 + ' + pc(hg * 100) + '). That ' + pc(hg * 100) + ' is how much faster your home grows than inflation (set on the Have step), so the main columns stay in today\'s dollars.' }, { t: 'In future dollars adds inflation of ' + pc(INFw * 100) + ' a year, which is the price you would see on a sale contract.' }, { t: 'Your home is not part of your retirement pot, because you live in it. Property ideas shows what downsizing or moving would free up.' }];
      } else if (KW.indexOf('asset:') === 0) {
        const a = (sh.assets || []).find((x) => x.id === KW.slice(6)); if (!a) return O;
        const dep = this.assetDepr(a) / 100, cost = (sh.costs || []).find((c) => c && c.repl && c.veh === a.id), rcost = Number(a.rcost) || 0, every = Number(a.rep) || 0, first = every > 0 ? Math.max(1, Math.round(every - (Number(a.age) || 0))) : 0;
        let v = Math.max(0, Number(a.val) || 0);
        for (let t = 1; t <= nY; t++) { const v0 = v, d1 = v0 * dep; v = v0 - d1; const swap = every > 0 && rcost > 0 && t >= first && (t - first) % every === 0; out.push({ bg: alt(t), c1: 'Age ' + (sh.age + t), c2: String(Math.round(((Number(a.age) || 0) + t) * 10) / 10) + ' yrs', c3: money(v0), c4: d1 > 0 ? '-' + money(d1) : '-', c5: money(v), c6: swap ? 'Swap: ' + money(rcost) : '-' }); }
        O.workTitle = 'How we got ' + (a.name || 'this') + ' at ' + ra; O.workIntro = 'It is worth ' + money(a.val) + ' today and about ' + money(v) + ' by ' + ra + ' (today\'s dollars, about ' + money(fut(v, nY)) + ' in future dollars).';
        O.workH1 = 'Year'; O.workH2 = 'Its age'; O.workH3 = 'Worth at start'; O.workH4 = 'Falls by'; O.workH5 = 'Worth at end'; O.workH6 = 'New one due';
        O.workNotes = [{ t: 'It loses ' + pc(dep * 100) + ' of its value a year' + (a.veh && (a.dep === undefined || a.dep === '' || a.dep === null) ? ' (our usual rate for a vehicle; you can set your own in your data file)' : '') + '.' }, { t: 'A new one costs ' + (rcost > 0 ? money(rcost) : 'nothing set') + ' in today\'s dollars' + (every > 0 ? ', swapped every ' + every + ' years, first in about ' + first + (first === 1 ? ' year' : ' years') + '. Each swap is a one-off cost in the year it falls due, so it sits in Costs rather than here' : '') + '. At the same ' + pc(INFw * 100) + ' inflation the sticker price in future dollars is higher, but the plan works in today\'s dollars.' }, { t: a.count ? 'It is counted in your retirement pot today, grouped with your shares.' : (cost && cost.stop ? 'It is sold when you retire and the sale price above goes into your savings.' : 'It is not counted in your pot. Tick Pot, or choose Sell when I retire, to bring its value in.') }];
      } else if (KW === 'owe') {
        const rowsL = this.loanPath(sh, nY, propL);
        rowsL.forEach((x, i) => { out.push({ bg: alt(i), c1: 'Age ' + (sh.age + i + 1), c2: money(x.start), c3: money(x.int), c4: money(x.paid), c5: money(x.end), c6: money(x.end / Math.pow(1 + INFw, i + 1)) }); });
        const last = rowsL[rowsL.length - 1] || { start: 0, end: 0 }, first0 = rowsL[0] ? rowsL[0].start : 0, sumInt = rowsL.reduce((t, x) => t + x.int, 0);
        const perL = (sh.debts || []).filter((d) => d && Number(d.bal) > 0).map((d) => { const pr = this.loanPath(Object.assign({}, sh, { debts: [d] }), nY, 0), e = pr.length ? pr[pr.length - 1].end : 0; return { d, now: Number(d.bal) || 0, end: e, gift: d.type === 'gift' }; });
        const perSum = perL.reduce((t, x) => t + x.end, 0), propEnd = Math.max(0, last.end - perSum), giftEnd = perL.filter((x) => x.gift).reduce((t, x) => t + x.end, 0), countedEnd = last.end - giftEnd;
        O.workTitle = 'How we got what you owe at ' + ra; O.workIntro = 'You owe ' + money(first0) + ' today. By ' + ra + ' the table below adds up to ' + money(last.end) + ' across all your loans' + (giftEnd > 0 ? ', but ' + money(giftEnd) + ' of that is a family loan that the plan treats as a gift. So the "Still owing at ' + ra + '" figure is ' + money(countedEnd) + '.' : '.') + ' Interest over those years adds up to ' + money(sumInt) + ' (about ' + money(last.end / Math.pow(1 + INFw, nY)) + ' in today\'s dollars for the table total).';
        O.workH1 = 'Year'; O.workH2 = 'Owing at start'; O.workH3 = 'Interest'; O.workH4 = 'Paid'; O.workH5 = 'Owing at end'; O.workH6 = 'End, today\'s dollars';
        O.workNotes = perL.map((x) => ({ t: (x.d.name || 'Loan') + ': ' + money(x.now) + ' today, ' + money(x.end) + ' at ' + ra + (x.gift ? ' (family gift loan, not counted in what is still owing)' : (x.end < 1 ? ' (cleared)' : '')) + '.' })).concat(propEnd > 1 ? [{ t: 'Your investment property loan: ' + money(propEnd) + ' at ' + ra + '.' }] : []).concat(giftEnd > 0 ? [{ t: 'Counted: ' + money(countedEnd) + ' = ' + money(last.end) + ' in total less ' + money(giftEnd) + ' of gift loan.' }] : []).concat([{ t: 'Loans are shown the way your lender shows them, in future dollars. The last column adjusts for ' + pc(INFw * 100) + ' inflation.' }, { t: 'Interest-only, family (gift) and callable loans keep the same balance. A gift loan shows what is still owed; the plan treats it as a gift for your retirement money.' }, { t: 'Repayments come from your pay while you work and from your pot afterwards, through Costs.' }]);
      } else {
        const pot = KW === 'potnow', sup0 = Number(sh.sup) || 0, shr0 = Number(sh.shares) || 0, csh0 = Number(sh.cash) || 0, counted = (sh.assets || []).filter((a) => a && a.count).reduce((t, a) => t + Math.max(0, Number(a.val) || 0), 0);
        const items = [{ n: 'Super', a: sup0, b: st.sup, h: 'Employer super and growth' }, { n: 'Shares and investments', a: shr0, b: st.shares, h: 'Growth, savings added' }, { n: 'Savings in the bank', a: csh0, b: st.cash, h: 'Interest, pay left over' }];
        if (!pot) {
          items.push({ n: 'Your home', a: homeV, b: homeV * Math.pow(1 + hg, nY), h: pc(hg * 100) + ' a year above inflation' });
          if (propV > 0) items.push({ n: 'Investment property', a: propV, b: propV, h: 'Held at today\'s value' });
          (sh.assets || []).filter((a) => a && Number(a.val) > 0 && !a.count).forEach((a) => items.push({ n: a.name || 'Other', a: Number(a.val), b: this.assetVal(a, nY), h: this.assetDepr(a) > 0 ? 'Falls ' + pc(this.assetDepr(a)) + ' a year' : 'Held at today\'s value' }));
        } else if (counted > 0) items[1].h = 'Growth, savings added, plus ' + money(counted) + ' of things you ticked';
        let ta = 0, tb = 0; items.forEach((x, i) => { const b = Number(x.b) || 0; ta += x.a; tb += b; out.push({ bg: alt(i), c1: x.n, c2: money(x.a), c3: money(b), c4: (b - x.a >= 0 ? '+' : '') + money(b - x.a), c5: x.h, c6: '' }); });
        out.push({ bg: '#FFF1C9', c1: 'Total', c2: money(ta), c3: money(tb), c4: (tb - ta >= 0 ? '+' : '') + money(tb - ta), c5: '', c6: '' });
        O.workTitle = pot ? 'How we got your retirement pot' : 'How we got everything you own'; O.workIntro = (pot ? 'Your retirement pot is ' : 'Everything you own is ') + money(ta) + ' today and about ' + money(tb) + ' by ' + ra + ', in today\'s dollars.';
        O.workH1 = 'Item'; O.workH2 = 'Today'; O.workH3 = 'At ' + ra; O.workH4 = 'Change'; O.workH5 = 'What moves it'; O.workH6 = '';
        O.workNotes = [{ t: 'Tap Show the working on a single row to see its own year by year table.' }, { t: 'Everything is in today\'s dollars, so inflation is already taken out.' }].concat(!pot && counted > 0 ? [{ t: money(counted) + ' of things you ticked "In my pot" are counted inside Shares and investments.' }] : []).concat(pot ? [] : [{ t: 'Only the pot (super, shares, savings and anything you ticked) pays for your retirement. Your home and other things are your safety net.' }]);
      }
      O.workOn = true; O.workRows = out; return O;
    }
    if (kind === 'pot') {
      start = prevTot + addAssets;
      rows.forEach((x, i) => { const tot = x.sup + x.shares + x.cash; out.push({ bg: i % 2 ? '#FFFBF1' : '#fff', c1: 'Age ' + x.age, c2: money(x.sup), c3: money(x.shares), c4: money(x.cash), c5: money(tot), c6: (tot - prevTot >= 0 ? '+' : '') + money(tot - prevTot) }); prevTot = tot; });
      const last = rows[rows.length - 1]; end = last.sup + last.shares + last.cash;
      O.workTitle = 'How we got your pot at ' + ra; O.workIntro = 'Your pot is super plus shares plus savings. It starts at ' + money(start) + ' today and reaches ' + money(end) + ' by ' + ra + ', in today\'s dollars. Tap Show the working on each part to see its own years.';
      O.workH1 = 'Year'; O.workH2 = 'Super'; O.workH3 = 'Shares'; O.workH4 = 'Savings'; O.workH5 = 'Total pot'; O.workH6 = 'Change';
      O.workNotes = [{ t: 'Each column is the balance at the end of that year. Anything you ticked "In my pot" is counted with your shares.' }, { t: 'Growth uses ' + pc(w.R * 100) + ' a year above inflation on super and shares (the "' + (act.risk || 'balanced') + '" setting) and ' + pc(w.rc * 100) + ' on savings, so every figure is in today\'s dollars.' }];
    } else {
      const k = kind === 'sup' ? 'sup' : kind === 'shares' ? 'shares' : 'cash', k0 = kind === 'sup' ? 'p0' : kind === 'shares' ? 's0' : 'c0', rate = kind === 'cash' ? w.rc : w.R;
      rows.forEach((x, i) => {
        const st = x[k0], gr = st * rate, add = kind === 'sup' ? x.ep : kind === 'shares' ? x.ex + x.rent + x.svd : 0, en = x[k], oth = en - st - gr - add;
        if (i === 0) start = st; end = en; g += gr; ad += add; ot += oth;
        out.push({ bg: i % 2 ? '#FFFBF1' : '#fff', c1: 'Age ' + x.age, c2: money(st), c3: '+' + money(gr), c4: add ? '+' + money(add) : '-', c5: dash(oth), c6: money(en) });
      });
      const nm = kind === 'sup' ? 'super' : kind === 'shares' ? 'shares and investments' : 'savings';
      O.workTitle = 'How we got your ' + nm + ' at ' + ra;
      O.workIntro = 'It starts at ' + money(start) + ' today and reaches ' + money(end) + ' by ' + ra + ' (today\'s dollars). Growth adds ' + money(g) + (ad > 0 ? ', money you add or that is paid in adds ' + money(ad) : '') + (Math.abs(ot) >= 1 ? ', and other money in or out ' + (ot >= 0 ? 'adds ' : 'takes ') + money(Math.abs(ot)) : '') + '.';
      O.workH1 = 'Year'; O.workH2 = 'Start of year'; O.workH3 = 'Growth'; O.workH4 = kind === 'sup' ? 'Employer super' : kind === 'shares' ? 'Money added' : 'Added'; O.workH5 = 'Other in or out'; O.workH6 = 'End of year';
      if (kind === 'sup') O.workNotes = [{ t: 'Each year: start x (1 + ' + pc(w.R * 100) + ') + employer super. ' + pc(w.R * 100) + ' is the growth above inflation on the "' + (act.risk || 'balanced') + '" setting, so figures stay in today\'s dollars.' }, { t: 'Employer super is 12% of pay (up to the $270,830 cap), less 15% contributions tax: about ' + money(w.empMe) + ' a year for ' + nameA + (couple ? ' and ' + money(w.empB) + ' for ' + nameB : '') + ' today, each until that person stops work. It follows pay, which rises ' + ((sh.payRise === undefined || sh.payRise === null || sh.payRise === '') ? 3 : Number(sh.payRise) || 0) + '% a year (inflation is ' + pc(sh.inf) + ').' }, { t: 'Super is locked until age 60. Your own extra contributions are not included unless you add them in a what-if.' }];
      else if (kind === 'shares') O.workNotes = [{ t: 'Each year: start x (1 + ' + pc(w.R * 100) + ') + money added. ' + pc(w.R * 100) + ' is growth above inflation on the "' + (act.risk || 'balanced') + '" setting.' }, { t: 'Money added is your extra saving (' + money((act.extra || 0) * 52) + ' a year), any rent or cash flow from property, and the share of leftover pay you chose to save.' }, { t: 'Other in or out is spending that savings could not cover, taken from shares once savings run out. A dash means nothing.' }];
      else O.workNotes = [{ t: 'Each year: start x (1 + ' + pc(w.rc * 100) + '). That is your ' + pc(sh.bank) + ' bank rate less ' + pc(sh.inf) + ' inflation, so figures stay in today\'s dollars.' }, { t: 'Other in or out is pay left over or spending beyond take-home pay (savings are used first), plus inheritances, which arrive here.' }];
    }
    if (kind === 'shares' && addAssets > 0) O.workNotes.push({ t: 'The start includes ' + money(addAssets) + ' of things you ticked "In my pot", counted here like shares.' });
    O.workOn = true; O.workRows = out; return O;
  }

  renderVals() {
    if (this._lastJ === undefined) { try { this._lastJ = JSON.stringify(this.payload()); } catch (e) { /* ignore */ } }
    const s = this.state, sh = this.withProps(s.sh), shB = this.withProps(s.bsh || s.sh);
    const act = Object.assign({ trimNice: 0, trimMust: 0, payExtra: 0 }, s.scenarios.find((x) => x.id === s.active) || s.scenarios[0]);
    const modeNow = sh.mode === 'retired' || sh.mode === 'costs' ? sh.mode : 'plan';
    if (modeNow === 'retired') act.retire = sh.age;
    const r = this.calc(sh, act);
    const YEL = '#FFC83D', WHITE = '#FFFFFF';
    const money = (n) => '$' + fmtN(n);
    const short = (n) => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : '$' + Math.round(n / 1000).toLocaleString('en-AU') + 'k';
    const now = new Date();
    const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const addDays = (d, n) => { const x = new Date(d.getTime()); x.setDate(x.getDate() + n); return x; };
    const fmtD = (d) => d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
    const { ra, have, needA, pct, earliest, spend, tiers } = r;

    const headline = earliest === null ? 'Not by 75 (yet)' : 'Retire at ' + earliest;
    const dateLine = earliest === null ? 'Try the three levers below. Small changes add up fast.' : (earliest <= sh.age ? "That's right now. Enjoy it!" : "That's around " + MONTHS[now.getMonth()] + ' ' + (now.getFullYear() + earliest - sh.age) + '.');
    const levelName = pct >= 100 ? 'Sorted' : pct >= 75 ? 'Nearly there' : pct >= 50 ? 'Cruising' : pct >= 25 ? 'Sprouting' : 'Seedling';
    const status0 = have >= needA ? 'On track! At ' + ra + " you'd have about " + short(have) + ' in savings and super against the ' + short(needA) + ' you need.' : 'At ' + ra + " you'd be about " + short(needA - have) + ' short. Here is how to close the gap.';
    const locked = ra < 60;
    const loanNote = r.loanNeed === null ? '' : r.loanNeed === 0 ? 'You already hit your target at ' + ra + ' without paying extra off your loans.' : r.loanNeed < 0 && r.loanBest.o === 0 ? 'Extra loan payments would not close the gap at ' + ra + ' (you are about ' + Math.round(Math.min(1, r.loanBest.pct) * 100) + '% ready). Try the other levers.' : r.loanNeed < 0 ? 'Loans alone cannot get you to ' + ra + '. The best case is about ' + Math.round(Math.min(1, r.loanBest.pct) * 100) + '% ready, with about ' + money(r.loanBest.o) + ' a month extra on your loans. Try a slightly later age.' : 'To retire at ' + ra + ' you would need about ' + money(r.loanNeed) + ' a month extra on your loans (you have set ' + money(act.payExtra) + (act.payExtra >= r.loanNeed ? ', which is enough).' : ').') + ' Extra beyond your spare cash comes out of savings.';
    const status = locked && needA >= 8.9e6
      ? 'At ' + ra + ' your super is locked until 60, and after your loans (about ' + short(r.st.debt) + ' owing) you would have almost nothing outside super to live on. Try a later age, or pay down the loans first.'
      : status0 + (locked ? ' Until 60 you would live off the ' + short(r.st.out) + ' you hold outside super.' : '');
    const futYear = now.getFullYear() + ra - sh.age;
    const futureLine = ra === sh.age ? '' : 'In ' + futYear + ' dollars that is about ' + money(spend / 52 * r.ff) + ' a week, because prices will have risen about ' + Math.round((r.ff - 1) * 100) + '% by then.' + ' We also assume your spending ' + (sh.drift < 0 ? 'eases by ' : sh.drift > 0 ? 'rises by ' : 'stays level, ') + (sh.drift !== 0 ? Math.abs(sh.drift) + '% a year ' : '') + 'after 75' + (sh.care === 'home' ? ', plus care at home from ' + sh.careAge + '.' : sh.care === 'facility' ? ', plus ' + sh.careYears + (sh.careYears === 1 ? ' year' : ' years') + ' in an aged care home from ' + sh.careAge + '.' : ', with no aged care.');
    const pensionLine = r.penAtRet > 0 ? 'Of that, the Age Pension could cover roughly ' + money(r.penAtRet / 52) + ' a week from age 67. The rest comes from your own savings' + (sh.hasProp && !act.sell ? ' and rent.' : '.') : "At this level you probably wouldn't get the Age Pension, so your own savings do the heavy lifting.";

    const earlyTxt = (r.earlyPlans || []).length ? ' ' + (r.earlyPlans || []).map((p, i) => p.extra === null ? 'Retiring at ' + p.age + ' would need more than saving alone can give' : (i === 0 ? 'To retire at ' + p.age + ', put away about ' + money(p.extra - act.extra) + ' a week more' : 'or ' + money(p.extra - act.extra) + ' a week more for ' + p.age)).join(', ') + '.' : '';
    const levers = [
      { kicker: have >= needA ? 'YOU CAN ALREADY RETIRE BY' : 'SAVE A BIT MORE', bg: '#FFB3A8',
        big: have >= needA ? 'Age ' + (earliest === null ? ra : earliest) : r.extraNull ? 'A big ask' : '+' + money(r.extraTotal - act.extra) + ' a week',
        text: have >= needA ? ((earliest === null ? ra : earliest) <= sh.age ? 'That is right now. ' : "That's around " + MONTHS[now.getMonth()] + ' ' + (now.getFullYear() + (earliest === null ? ra : earliest) - sh.age) + '. ') + (earliest !== null && earliest < ra ? 'It is ' + (ra - earliest) + (ra - earliest === 1 ? ' year' : ' years') + ' sooner than the age you picked (' + ra + ').' + earlyTxt : 'It matches the age you picked (' + ra + ').' + earlyTxt) : r.extraNull ? 'The gap is large for this age. Try the other two levers first.' : 'That makes your total top-up ' + money(r.extraTotal) + " a week, on top of your employer's 12%." },
      { kicker: have >= needA ? 'YOUR CUSHION AT ' + ra : 'WORK A LITTLE LONGER', bg: '#C9F2E1',
        big: have >= needA ? short(have - needA) + ' ahead' : earliest === null ? 'Past 75' : 'Age ' + earliest,
        text: have >= needA ? 'At ' + ra + ' you would hold about ' + short(have) + ' against the ' + short(needA) + ' you need. Working a bit longer only adds to that cushion.' : earliest === null ? "Working to 75 still isn't enough at this lifestyle. Try the others." : earliest < ra ? 'You could stop ' + (ra - earliest) + (ra - earliest === 1 ? ' year' : ' years') + ' earlier than planned.' : earliest === ra ? 'Right on your target. Nicely done.' : 'Work ' + (earliest - ra) + (earliest - ra === 1 ? ' more year' : ' more years') + ' and the sums work.' },
      { kicker: 'SPEND A LITTLE SMARTER', bg: '#CFE8FF',
        big: money(r.maxSp / 52) + ' a week',
        text: "That's " + r.tierName + ' living at ' + ra + (r.maxSp >= spend ? ', which is more than you asked for.' : ', a touch under your dream week.') }
    ];

    const baseSc0 = s.scenarios[0], cmpOn = act.id !== baseSc0.id, ovAct = cmpOn ? (act.ov || {}) : {};
    const OVK = ['salary', 'salary2', 'payRise', 'sup', 'supB', 'shares', 'cash', 'bank', 'inf', 'drift'];
    const DEVCOL = '#FF8F70';
    const setF = (patch) => this.updSh(patch);
    const noDev = { dv: false, devOn: false, devStyle: '', bStyle: '', baseTxt: '' };
    const dev = (val, base, min, max, fmt) => {
      if (!cmpOn) return noDev;
      const span = Math.max(1e-9, max - min), cl = (x) => Math.max(0, Math.min(1, (x - min) / span));
      const bp = cl(base), vp = cl(val), lo = Math.min(bp, vp), hi = Math.max(bp, vp), WD = '(100% - 24px)';
      return { dv: true, devOn: Math.abs(val - base) > 1e-9, devStyle: 'left:calc(12px + ' + WD + ' * ' + lo + ');width:calc(' + WD + ' * ' + (hi - lo) + ');background:' + DEVCOL, bStyle: 'left:calc(12px + ' + WD + ' * ' + bp + ')', baseTxt: fmt(base) };
    };
    const mkSl = (field, key, label, min, max, step, fmt, hint, target) => {
      const isSh = target === sh, ovK = isSh && OVK.indexOf(field) >= 0;
      const base = isSh ? shB[field] : (baseSc0[field] != null ? baseSc0[field] : 0);
      const val = target[field];
      const d = (ovK || !isSh) ? dev(val, base, min, max, fmt) : noDev;
      const chgS = cmpOn && (d.devOn || (isSh && !ovK && Object.prototype.hasOwnProperty.call(ovAct, field)));
      return Object.assign({ key, label, min, max, step, value: val, display: fmt(val), hint: hint || '', chgCls: chgS ? 'chgp' : '',
        onChange: (e) => { const v = Number(e.target.value); if (ovK) setF({ [field]: v }); else if (isSh) this.updSh({ [field]: v }); else this.updSc({ [field]: v }); } }, d,
        { onReset: () => { if (ovK) setF({ [field]: base }); else this.updSc({ [field]: base }); } });
    };
    const yrs = (n) => n + ' yrs old', retAge = (n) => 'Age ' + n, pc = (n) => (Number(n) || 0).toFixed(2).replace(/0$/, '') + '%';
    const optSh = (field, id, label, sub) => ({ label, sub: sub || '', pressed: sh[field] === id, bg: sh[field] === id ? YEL : WHITE, onClick: () => this.updSh({ [field]: id }) });
    const optSc = (field, id, label, sub, extra) => Object.assign({ label, sub: sub || '', pressed: act[field] === id, bg: act[field] === id ? YEL : WHITE, chgCls: cmpOn && act[field] === id && String(act[field]) !== String(baseSc0[field]) ? 'chgp' : '', onClick: () => this.updSc({ [field]: id }) }, extra || {});

    // nest egg pieces
    const st = r.st;
    const raw = [
      { label: 'Super', v: st.sup, color: '#8CC9FF' },
      { label: 'Shares and investments' + (st.add > 0 ? ' (incl. property sale)' : ''), v: st.shares + Math.max(0, st.add), color: '#FFC83D' },
      { label: 'Savings in the bank', v: st.cash, color: '#7ED9B5' },
      { label: 'Investment property (what you own after the loan)', v: r.equity, color: '#FF7A66' }
    ].filter((p) => p.v > 1000);
    const tot = raw.reduce((a, p) => a + p.v, 0) || 1;
    const pieces = raw.map((p) => ({ label: p.label, val: short(p.v), w: Math.round(p.v / tot * 1000) / 10, color: p.color }));
    const debtNote = st.debt > 1000 ? 'After paying off about ' + short(st.debt) + " of loans still owing at " + ra + ' (in today\'s dollars), your total comes to ' + short(have) + '. ' : '';
    const pieceNote = debtNote + (sh.hasProp && !act.sell ? 'Property is counted for the Age Pension, and its rent (after costs and loan interest) helps pay your weekly bills. It is not part of the "you\'ll have" figure above.' : 'Your own home is left out, as the Age Pension does.');

    // quests (for the active what-if)
    const eofy = new Date(now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear(), 5, 30);
    const empBefore = Math.min(sh.salary, 270830) * 0.12, room = Math.max(0, 32500 - empBefore);
    const penDue = sh.age >= 67 ? now : addDays(new Date(now.getFullYear() + (67 - sh.age), now.getMonth(), now.getDate()), -91);
    const topUp = have >= needA ? act.extra : (r.extraNull ? act.extra : r.extraTotal);
    const qdef = [
      { id: 'lost', title: 'Hunt down lost and doubled-up super', due: addDays(now, 14), why: 'About 4 million Australians have two or more super accounts, and lost super averages around $41,000. It takes ten minutes in myGov, and merging stops you paying two sets of fees.' },
      { id: 'sg', title: 'Check your boss is paying the full 12%', due: addDays(now, 30), why: "Payday Super started on 1 July 2026, so employers must pay within 7 days of payday. Compare a payslip with your fund's latest deposits." },
      { id: 'weekly', title: have >= needA ? 'Keep your auto-savings going' : 'Set up your top-up of ' + money(topUp) + ' a week', due: addDays(now, 30), why: have >= needA ? 'You are on track at your current rate. Automating it means you never have to think about it.' : 'Do it through your fund (after-tax) or ask payroll to salary-sacrifice, so it happens before you can spend it.' },
      { id: 'cash', title: 'Make your savings work harder', due: addDays(now, 21), why: 'You assumed ' + sh.bank.toFixed(2).replace(/0$/, '') + '% on your ' + money(sh.cash) + ' of savings. Compare it with a high-interest savings or offset account. Every 1% extra on that is about ' + money(sh.cash / 100) + ' a year.' },
      { id: 'eofy', title: 'Use your tax-time super top-up room', due: eofy, why: "This year's before-tax cap is $32,500. Your employer's 12% uses about " + money(empBefore) + ', leaving up to ' + money(room) + ' of room. Extra goes in taxed at 15% instead of your normal rate. Check your fund first.' },
      { id: 'pension', title: 'Book your Age Pension check', due: penDue, why: 'You can claim up to 13 weeks before Age Pension age (67). Based on this what-if, it could be worth about ' + money(r.penAtRet / 52) + ' a week at the start.' },
      sh.hasProp
        ? { id: 'prop', title: 'Decide the plan for your investment property', due: addDays(now, 90), why: 'Keep it for the rent, or sell at retirement and invest the money? Flip the "sell" switch in step 3 to see both. Selling can trigger capital gains tax, so get that checked before you decide.' }
        : (sh.age >= 50 && sh.home
          ? { id: 'downsize', title: 'Think about downsizing', due: addDays(now, 365), why: 'From 55 you can put up to $300,000 each (so $600,000 for a couple) from selling a home you have owned 10+ years into super. It can reduce your Age Pension, so look before you leap.' }
          : { id: 'mix', title: "Peek at your fund's fees and investment mix", due: addDays(now, 60), why: 'It is the big quiet lever. Try the "How brave is your money?" setting and watch your date move.' })
    ];
    this._qdef = qdef;
    const quests = qdef.map((q) => { const d = !!s.done[q.id]; return { title: q.title, why: q.why, due: fmtD(q.due), done: d, aria: (d ? 'Mark not done: ' : 'Mark done: ') + q.title, bg: d ? '#E9F8F0' : WHITE, boxBg: d ? '#7ED9B5' : WHITE, deco: d ? 'line-through' : 'none', toggle: () => this.set({ done: Object.assign({}, s.done, { [q.id]: !d }) }) }; });

    // what-if compare
    this._cmpRes = {};
    const compare = s.scenarios.map((sc) => {
      const c = sc.id === act.id ? r : this.calcC(shB, sc);
      this._cmpRes[sc.id] = c;
      const on = sc.id === act.id;
      return { name: sc.name, retire: c.ra, earliest: c.earliest === null ? 'not by 75' : 'age ' + c.earliest, pct: c.pct, gap: c.have >= c.needA ? 'On track' : c.needA >= 8.9e6 ? 'Super locked until 60' : short(c.needA - c.have) + ' short', weekly: money(c.spend / 52), pressed: on, bg: on ? '#FFE08A' : WHITE, onClick: () => this.set({ active: sc.id }) };
    });

    const storageText = s.storage === 'ok' ? (s.savedAt ? 'Saved in this browser (' + s.savedAt + ')' : 'Auto-saves in this browser as you go') : s.storage === 'blocked' ? "Auto-save is blocked here. Use Backup and restore." : 'Checking saving...';



    // Crash test
    const shN = Object.assign({}, sh, { crashOn: false }), shY = Object.assign({}, sh, { crashOn: true });
    const cN = this.calc(shN, act, true, true), cY = this.calc(shY, act, true, true);
    const maxV = Math.max(1, ...cN.trace.bal, ...cY.trace.bal);
    const pts = (bal) => bal.map((v, i) => (22 + i / Math.max(1, bal.length - 1) * 328).toFixed(1) + ',' + (140 - v / maxV * 118).toFixed(1)).join(' ');
    const endTxt = (c) => c.trace.ok ? 'Lasts to 95 with about ' + short(c.trace.bal[c.trace.bal.length - 1]) + ' left' : 'Runs out at age ' + c.trace.dep;
    const eaTxt = (c) => c.earliest === null ? 'not by 75' : 'age ' + c.earliest;

    // Lifetime chart: your pot from today to 95 (builds while you work, then you spend it down)
    const lifeChart = (() => {
      const cM = sh.crashOn ? cY : cN, tr = cM.trace, pre = cM.path();
      const ages = [], vals = [];
      pre.forEach((v, i) => { ages.push(sh.age + i); vals.push(v); });
      tr.bal.forEach((v, i) => { ages.push(cM.ra + i); vals.push(v); });
      const A0 = sh.age, A1 = ages[ages.length - 1] || 95, nA = Math.max(1, A1 - A0 + 1);
      const vmax0 = Math.max(1, ...vals), vmin = Math.min(0, ...vals);
      const stepsB = [100000, 250000, 500000, 1000000, 2000000, 5000000], bst = stepsB.find((x) => vmax0 * 1.06 / x <= 4) || 5000000, vmax = Math.ceil(vmax0 * 1.06 / bst) * bst;
      const XL = 46, XR = 466, YT = 34, YB = 250, f1 = (n) => n.toFixed(1), bw = (XR - XL) / nA;
      const xs = (a) => XL + (a - A0) * bw, xAt = (a) => XL + (a - A0 + 0.5) * bw;
      const Y = (v) => YB - (v - vmin) / Math.max(1, vmax - vmin) * (YB - YT);
      const iRet = Math.max(0, cM.ra - A0), potAt = (a) => Math.max(vmin, vals[a - A0] === undefined ? 0 : vals[a - A0]);
      const stepP = (from, to) => { const o = []; for (let i = from; i <= to && i < ages.length; i++) { const v = vals[i]; o.push(f1(xs(ages[i])) + ',' + f1(Y(v)), f1(xs(ages[i]) + bw) + ',' + f1(Y(v))); } return o; };
      const preP = stepP(0, iRet - 1), postP = stepP(iRet, ages.length - 1);
      const area = (p) => p.length < 2 ? '' : 'M' + p[0].split(',')[0] + ',' + f1(Y(0)) + ' L' + p.join(' L') + ' L' + p[p.length - 1].split(',')[0] + ',' + f1(Y(0)) + 'Z';
      const spendYr = (a) => { try { return Math.max(1, r.cf.spendAt(a - sh.age) * 12); } catch (e) { return 1; } };
      const retV = vals[iRet] || 0, annualRet = spendYr(cM.ra), thin = annualRet * 5;
      const yT = []; for (let v = 0; v <= vmax + 1; v += bst) yT.push({ y: f1(Y(v)), x2: XR, label: v === 0 ? '$0' : short(v), ly: f1(Y(v) + 4) });
      const xT = []; for (let a = A0; a <= A1; a++) if (a === A0 || (a % 10 === 0 && xAt(a) - XL > 46)) xT.push({ x: f1(xAt(a)), label: a === A0 ? 'Now ' + a : String(a), anchor: a === A0 ? 'start' : 'middle' });
      const penFirst = (() => { const f = (cM.rows || []).find((q) => q.age >= 67 && q.pen > 0); return f ? f.age : null; })(), penLbl = penFirst === null ? '' : penFirst === 67 ? 'Pension age 67' : 'Pension from ' + penFirst; const marks = [], mk = [[cM.ra, 'Retire at ' + cM.ra]]; if (60 > cM.ra) mk.push([60, 'Super opens 60']); if (penLbl && penFirst > cM.ra) mk.push([penFirst, penLbl]);
      let lastEnd = -1e9; mk.sort((p, q) => p[0] - q[0]).forEach((m) => { if (m[0] < A0 || m[0] > A1) return; const x = xAt(m[0]), lw = m[1].length * 6.4 + 14; let rx = Math.min(480 - lw - 2, Math.max(2, x - lw / 2)); if (rx < lastEnd + 4) rx = lastEnd + 6; if (rx + lw > 478) return; marks.push({ x: f1(x), rx: f1(rx), rw: f1(lw), tx: f1(rx + lw / 2), label: m[1] }); lastEnd = rx + lw; });
      const ok = tr.ok, endV = tr.bal[tr.bal.length - 1] || 0, selAge = Math.min(A1, Math.max(A0, s.cfAge === undefined || s.cfAge === null ? cM.ra : s.cfAge)), selV = potAt(selAge), sY = spendYr(selAge), yrsCover = selV / sY;
      const sel = { x: f1(xs(selAge)), w: f1(bw), cx: f1(xAt(selAge)), cy: f1(Y(selV)) };
      const hov = ages.map((a) => ({ x: f1(xs(a)), w: f1(bw), onClick: () => this.setState({ cfAge: a }), onEnter: () => this.setState({ cfAge: a }) }));
      const depX = !ok && tr.dep ? f1(xAt(tr.dep)) : '';
      const peakI = vals.reduce((b, v, i) => v > vals[b] ? i : b, 0), peak = { x: f1(Math.min(430, Math.max(80, xAt(ages[peakI])))), y: f1(Math.max(24, Y(vals[peakI]) - 9)), text: 'Peak ' + short(vals[peakI]) + ' at ' + ages[peakI] };
      const state = selV < 1 ? 'The money has run out by ' + selAge + '.' : yrsCover >= 15 ? 'That is comfortable: about ' + Math.round(yrsCover) + ' years of your costs.' : yrsCover >= 5 ? 'That covers about ' + Math.round(yrsCover) + ' years of your costs. It is getting thinner.' : 'That is only about ' + Math.max(0, yrsCover).toFixed(1) + ' years of your costs. Thin.';
      const readout = 'At ' + selAge + ' your pot is about ' + short(selV) + '. ' + state;
      const caption = (cM.ra <= A0 ? 'Your pot today' : 'Your pot builds to about ' + short(retV) + ' by ' + cM.ra) + (ok ? ', then you spend it down. It lasts to ' + A1 + ' with about ' + short(endV) + ' left.' : ', but then the money runs out at age ' + tr.dep + '.');
      return { areaPre: area(preP), areaPost: area(postP), pre: preP.join(' '), post: postP.join(' '), yT, xT, marks, zeroY: f1(Y(0)), showZero: vmin < 0, thinY: f1(Y(thin)), showThin: thin < vmax && thin > 0, thinLbl: '5 years of costs: ' + short(thin), peak, sel, hov, selAge, selMin: A0, selMax: A1, onSel: (e) => this.setState({ cfAge: Number(e.target.value) }), readout, hasDep: !ok, depX, depLbl: 'Runs out at ' + tr.dep, caption, axis: sh.who === 'couple' ? 'Age (the older of you)' : 'Your age', keyOk: ok };
    })();

    // Money in and out, year by year (the cash-flow chart)
    const flowChart = (() => {
      const cM = sh.crashOn ? cY : cN, byAge = {};
      (cM.preRows || []).forEach((q) => { byAge[q.age] = { age: q.age, pay: q.pay, rent: q.rent, pen: 0, draw: q.draw, cost: q.cost, save: q.save + q.rent, left: q.left, inh: q.inh }; });
      (cM.rows || []).forEach((q) => { byAge[q.age] = { age: q.age, pay: q.work || 0, rent: q.rent, pen: q.pen, draw: q.draw, cost: q.spend, save: 0, left: Math.max(0, q.pen + q.rent + q.draw + (q.work || 0) - q.spend), inh: q.inh }; });
      const lastR = (cM.rows || []).slice(-1)[0];
      if (!cM.trace.ok && lastR) for (let a = lastR.age + 1; a <= 95; a++) byAge[a] = { age: a, pay: 0, rent: lastR.rent, pen: lastR.pen, draw: 0, cost: lastR.spend, save: 0, left: 0, gap: Math.max(0, lastR.spend - lastR.rent - lastR.pen), inh: 0 };
      const A0 = sh.age, A1 = 95, ages = []; for (let a = A0; a <= A1; a++) ages.push(a);
      const yrs = ages.map((a) => byAge[a] || null);
      const totIn = (q) => q.pay + q.rent + q.pen + q.draw + (q.gap || 0), totOut = (q) => q.cost + q.save + q.left;
      const W0 = 480, XL = 46, XR = 466, f1 = (n) => n.toFixed(1), M = (n) => n / 12, nA = ages.length, bw = (XR - XL) / Math.max(1, nA);
      const xs = (i) => XL + i * bw, xe = (i) => XL + (i + 1) * bw, xAt = (i) => XL + (i + 0.5) * bw;
      const INFc = (Number(sh.inf) || 0) / 100, deflate = (v, t) => v / Math.pow(1 + INFc, t);
      // ---- money going out, by group (from your real cost lines), with loan repayments on their own
      const catList = this.catsOf(sh), catName = {}; catList.forEach((c) => { catName[c.id] = c.name; });
      const lines = (r.cf && r.cf.costLines) || [], lv = (L, t) => { try { return Math.max(0, r.cf.lineVal(L, t)) || 0; } catch (e) { return 0; } };
      const byCatYr = ages.map((a) => { const t = a - sh.age, o = {}; lines.forEach((L) => { const v = lv(L, t) * 12; if (v > 0.5) { const k = L.c.src === 'owe' || L.c.cat === 'loans' ? 'loans' : (L.c.cat || 'other'); o[k] = (o[k] || 0) + v; } }); return o; });
      const catTot = {}; byCatYr.forEach((o, i) => { if (yrs[i] && ages[i] < cM.ra + 15) Object.keys(o).forEach((k) => { if (k !== 'loans') catTot[k] = (catTot[k] || 0) + o[k]; }); });
      const TOPN = 4, topCats = Object.keys(catTot).sort((a, b) => catTot[b] - catTot[a]).slice(0, TOPN);
      const OUTPAL = ['#F47230', '#00B894', '#EE7FAC', '#F2A600'];
      const OUTS = [{ id: 'loans', label: 'Loan repayments', fill: '#0B6E99', txt: '#fff' }].concat(topCats.map((k, i) => ({ id: k, label: catName[k] || 'Other', fill: OUTPAL[i], txt: '#1B2340' })), [{ id: 'rest', label: 'Everything else', fill: '#8C93AD', txt: '#fff' }, { id: 'extra', label: 'Care, moves and big one-offs', fill: '#6A4CE2', txt: '#fff' }, { id: 'saved', label: 'Saved or spare', fill: '#D9D2BA', txt: '#1B2340' }]);
      const outAt = (i) => { const q = yrs[i]; if (!q) return null; const o = byCatYr[i], res = {}; let used = 0; res.loans = M(0) + (o.loans || 0); topCats.forEach((k) => { res[k] = o[k] || 0; }); let sumL = res.loans; topCats.forEach((k) => { sumL += res[k]; }); const restLines = Object.keys(o).reduce((t, k) => t + (k === 'loans' || topCats.indexOf(k) >= 0 ? 0 : o[k]), 0); res.rest = restLines; sumL += restLines; res.extra = Math.max(0, q.cost - sumL); res.saved = Math.max(0, (q.save || 0) + (q.left || 0)); Object.keys(res).forEach((k) => { res[k] = res[k] / 12; }); return res; };
      const outs = ages.map((a, i) => outAt(i));
      // ---- money coming in, by source
      const ORD = [['pay', 'Your pay (after tax)', '#008A17', '#fff'], ['rent', 'Rent', '#257DE0', '#fff'], ['draw', 'Your savings and super', '#F2A600', '#1B2340'], ['pen', 'Age Pension', '#6A4CE2', '#fff'], ['gap', 'Not covered: money has run out', '#EE7FAC', '#1B2340']];
      const OUT = [['cost', 'Living costs, loans and care', '#E0765A'], ['save', 'Saved or paid off loans', '#4A5BB0'], ['left', 'Spare cash', '#B8BFDD']];
      const val = (q, k) => q ? M(q[k] || 0) : 0, sumOut = (o) => o ? Object.keys(o).reduce((t, k) => t + o[k], 0) : 0;
      const maxV = Math.max(1, ...yrs.map((q, i) => q ? Math.max(M(totIn(q)), sumOut(outs[i])) : 0));
      const steps = [500, 1000, 2000, 2500, 5000, 10000, 20000, 25000, 50000], stp = steps.find((x) => maxV * 1.06 / x <= 3) || 50000, topV = Math.ceil(maxV * 1.06 / stp) * stp;
      // ---- balances: your pot and what you owe, in today's dollars
      const pre = cM.path(), trb = (cM.trace && cM.trace.bal) || [];
      const potS = ages.map((a) => a < cM.ra ? Math.max(0, pre[a - sh.age] || 0) : Math.max(0, trb[a - cM.ra] || 0));
      const lp = this.loanPath(sh, nA, 0), loanS = ages.map((a, i) => { const t = a - sh.age; const nom = t === 0 ? (lp[0] ? lp[0].start : 0) : (lp[t - 1] ? lp[t - 1].end : 0); return Math.max(0, deflate(nom, t)); });
      const balMax = Math.max(1, ...potS, ...loanS), bst = [100000, 250000, 500000, 1000000, 2000000, 5000000].find((x) => balMax * 1.06 / x <= 3) || 5000000, balTop = Math.ceil(balMax * 1.06 / bst) * bst;
      // ---- layout: three panels share the age axis
      const P1 = { t: 38, b: 148 }, P2 = { t: 196, b: 306 }, P3 = { t: 354, b: 454 }, AXY = 476;
      const y1 = (v) => P1.b - v * (P1.b - P1.t) / topV, y2 = (v) => P2.b - v * (P2.b - P2.t) / topV, y3 = (v) => P3.b - v * (P3.b - P3.t) / balTop;
      const stack = (defs, getV, yf, keyOf) => { const cum = yrs.map(() => 0), out = [], labs = []; defs.forEach((k) => { const lo = cum.slice(), hi = yrs.map((q, i) => lo[i] + getV(i, k)); if (hi.every((v, i) => v - lo[i] < 0.5)) return; const top = [], bot = []; hi.forEach((v, i) => { top.push(f1(xs(i)) + ' ' + f1(yf(v)), f1(xe(i)) + ' ' + f1(yf(v))); }); lo.forEach((v, i) => { bot.push(f1(xs(i)) + ' ' + f1(yf(v)), f1(xe(i)) + ' ' + f1(yf(v))); }); bot.reverse(); const gap = keyOf(k) === 'gap'; out.push({ d: 'M' + top.join(' L') + ' L' + bot.join(' L') + ' Z', fill: gap ? 'url(#gaphatch)' : (Array.isArray(k) ? k[2] : k.fill), stroke: gap ? '#C0558A' : '#FFF6E5' });
        let rs = -1, bs = -1, bL = 0, rl = 0; hi.forEach((v, i) => { const h = Math.abs(yf(lo[i]) - yf(v)); if (h >= 14) { if (rs < 0) rs = i; rl = i - rs + 1; if (rl > bL) { bL = rl; bs = rs; } } else { rs = -1; rl = 0; } });
        const txt = ((Array.isArray(k) ? k[1] : k.label) + '').replace('Not covered: money has run out', 'Not covered').replace(' (after tax)', ''); if (bs >= 0 && bL * bw >= txt.length * 6.2 + 10) { const bi = bs + Math.floor(bL / 2); let loM = -1e9, hiM = 1e9; for (let z = bs; z < bs + bL; z++) { loM = Math.max(loM, lo[z]); hiM = Math.min(hiM, hi[z]); } const cx = Math.min(XR - 50, Math.max(XL + 50, xAt(bi))); labs.push({ x: f1(cx), y: f1(yf((hiM + loM) / 2) + 4), t: txt, fill: (Array.isArray(k) ? k[3] : k.txt) || '#1B2340' }); }
        hi.forEach((v, i) => { cum[i] = v; }); }); return { areas: out, labels: labs, top: cum }; };
      const sIn = stack(ORD, (i, k) => val(yrs[i], k[0]), y1, (k) => k[0]);
      const sOut = stack(OUTS, (i, k) => (outs[i] ? outs[i][k.id] || 0 : 0), y2, (k) => k.id);
      const lineOf = (arr, yf) => arr.map((v, i) => f1(xs(i)) + ',' + f1(yf(v)) + ' ' + f1(xe(i)) + ',' + f1(yf(v))).join(' ');
      const potArea = (() => { const t = [], b = []; potS.forEach((v, i) => { t.push(f1(xs(i)) + ' ' + f1(y3(v)), f1(xe(i)) + ' ' + f1(y3(v))); b.push(f1(xs(i)) + ' ' + f1(P3.b), f1(xe(i)) + ' ' + f1(P3.b)); }); return 'M' + t.join(' L') + ' L' + b.reverse().join(' L') + ' Z'; })();
      const potLine = lineOf(potS, y3), loanLine = lineOf(loanS, y3), loanHas = loanS.some((v) => v > 500);
      const tickL = (top, stepV, yf, fmt) => { const o = []; for (let v = 0; v <= top + 0.1; v += stepV) o.push({ y: f1(yf(v)), x2: XR, label: v === 0 ? '$0' : fmt(v), ly: f1(yf(v) + 4) }); return o; };
      const yT1 = tickL(topV, stp, y1, short), yT2 = tickL(topV, stp, y2, short), yT3 = tickL(balTop, bst, y3, short);
      const xTicks = []; ages.forEach((a, i) => { if ((a % 10 === 0 && xAt(i) - XL > 46) || i === 0) xTicks.push({ x: f1(xAt(i)), label: i === 0 ? 'Now ' + a : String(a), anchor: i === 0 ? 'start' : 'middle', y: AXY }); });
      const selAge = Math.min(A1, Math.max(A0, s.cfAge === undefined || s.cfAge === null ? cM.ra : s.cfAge)), sq = byAge[selAge] || null, selI = selAge - A0, so = outs[selI];
      const sel = { x: f1(xs(selI)), w: f1(bw), cx: f1(xAt(selI)), y: 26, h: 346 };
      const dots = [{ x: f1(xAt(selI)), y: f1(y1(sIn.top[selI])) }, { x: f1(xAt(selI)), y: f1(y2(sIn.top[selI] === undefined ? 0 : sumOut(so))) }, { x: f1(xAt(selI)), y: f1(y3(potS[selI])) }];
      const hov = ages.map((a, i) => ({ x: f1(xs(i)), w: f1(bw), onClick: () => this.setState({ cfAge: a }), onEnter: () => this.setState({ cfAge: a }) }));
      const marks = [];
      const addMark = (age, label, row) => { if (age < A0 || age > A1) return; const x = xAt(age - A0), lw = label.length * 6.4 + 14, rx = Math.min(W0 - lw - 2, Math.max(2, x - lw / 2)); marks.push({ x: f1(x), rx: f1(rx), rw: f1(lw), ty: f1(14 + row * 0 + 0), tx: f1(rx + lw / 2), label, ry: f1(2) , y1: 22, y2: 372, row }); };
      const penFirst2 = (() => { const f = (cM.rows || []).find((q) => q.age >= 67 && q.pen > 0); return f ? f.age : null; })(), penLbl2 = penFirst2 === null ? '' : penFirst2 === 67 ? 'Pension age 67' : 'Pension from ' + penFirst2; const mk0 = []; mk0.push([cM.ra, 'Retire at ' + cM.ra]); if (penLbl2 && penFirst2 > cM.ra) mk0.push([penFirst2, penLbl2]); const lastEnd = [];
      mk0.forEach((m, ix) => { const x = xAt(m[0] - A0), lw = m[1].length * 6.4 + 14; if (lastEnd.length && x - lw / 2 < lastEnd[lastEnd.length - 1] + 4) { /* shift right of previous */ const rx0 = lastEnd[lastEnd.length - 1] + 6; marks.push({ x: f1(x), rx: f1(rx0), rw: f1(lw), tx: f1(rx0 + lw / 2), ty: f1(13), ry: f1(2), label: m[1] }); lastEnd.push(rx0 + lw); } else { const rx0 = Math.min(W0 - lw - 2, Math.max(2, x - lw / 2)); marks.push({ x: f1(x), rx: f1(rx0), rw: f1(lw), tx: f1(rx0 + lw / 2), ty: f1(13), ry: f1(2), label: m[1] }); lastEnd.push(rx0 + lw); } });
      const spikes = []; yrs.forEach((q, i) => { const p = yrs[i - 1], n = yrs[i + 1]; if (q && p && n && q.cost > p.cost * 1.3 && q.cost > n.cost * 1.3 && q.cost - p.cost > 400) spikes.push({ i, d: q.cost - p.cost }); });
      const spikeMarks = spikes.sort((a, b) => b.d - a.d).slice(0, 3).map((o) => ({ x: f1(xAt(o.i)), y: f1(y2(sumOut(outs[o.i]))) }));
      const dotsInh = []; yrs.forEach((q, i) => { if (q && q.inh) dotsInh.push({ x: f1(xAt(i)), y: f1(P3.b - 9) }); });
      const mo2 = (n) => money(n / 12), yr = (n) => short(n);
      const mkRows = (defs, q) => q ? defs.map((k) => ({ label: k[1], fill: k[2], wk: mo2(q[k[0]]), yr: yr(q[k[0]]), has: q[k[0]] > 0.5 })).filter((r2) => r2.has) : [];
      const inRows = mkRows(ORD, sq), outRows = so ? OUTS.map((k) => ({ label: k.label, fill: k.fill, wk: money(so[k.id] || 0), has: (so[k.id] || 0) > 0.5 })).filter((r2) => r2.has) : [];
      const balRows = [{ label: 'Your pot', fill: '#2F7D5B', wk: short(potS[selI]), has: true }, { label: 'Loans you owe', fill: '#C23A26', wk: short(loanS[selI]), has: loanHas }].filter((r2) => r2.has);
      const tr = cM.trace, gone = !tr.ok && tr.dep !== null && selAge > tr.dep;
      const head = gone ? 'The money has run out by ' + selAge + '. About ' + mo2(sq ? sq.gap || 0 : 0) + ' a month of costs would not be covered, before any Age Pension from 67.' : sq ? 'At ' + selAge + ' you spend about ' + mo2(totOut(sq) - sq.left) + ' a month and bring in about ' + mo2(sq.pay + sq.rent + sq.pen) + ' a month' + (sq.draw > 0.5 ? ', so ' + mo2(sq.draw) + ' a month comes out of your savings and super.' : '.') + (loanHas ? ' You owe about ' + short(loanS[selI]) + '.' : '') : '';
      const inhNote = sq && sq.inh ? 'An inheritance of about ' + short(sq.inh) + ' arrives this year and goes into your pot.' : '';
      const qr = byAge[cM.ra] || null, qp = byAge[Math.max(67, cM.ra)] || null;
      const chips = [];
      if (qr) { chips.push({ label: 'Costs at ' + cM.ra, big: mo2(qr.cost) + '/mo', sub: 'in today\'s dollars' }); chips.push({ label: 'Your savings pay', big: tr.ok ? Math.round(qr.cost > 0 ? Math.min(100, qr.draw / qr.cost * 100) : 0) + '%' : 'Run out at ' + tr.dep, sub: tr.ok ? 'of those costs at ' + cM.ra : 'then only pension and rent' }); }
      if (qp && qp.pen > 0.5) chips.push({ label: 'Age Pension', big: '+' + mo2(qp.pen) + '/mo', sub: 'from about 67' });
      const clearI = loanHas ? loanS.findIndex((v, i) => i > 0 && v < 500) : -1;
      if (loanHas && clearI > 0) chips.push({ label: 'Debt free', big: 'Age ' + ages[clearI], sub: 'repayments stop, costs drop' });
      const verdict = tr.ok ? 'Covered every year to ' + A1 : 'Money runs out at ' + tr.dep, verdictOk = !!tr.ok;
      const caption = 'Three views of the same years, lined up by age. Top: where your money comes from each month. Middle: where it goes. Bottom: what you have and what you owe. ' + (tr.ok ? '' : 'Your money runs out at ' + tr.dep + '. ') + 'All in today\'s dollars. Tap any year to see the numbers.';
      return { areas: sIn.areas, labels: sIn.labels, areasOut: sOut.areas, labelsOut: sOut.labels, potArea, potLine, loanLine, loanHas, yT1, yT2, yT3, xTicks, marks, spikeMarks, dots, dotsInh, sel, selAge, selMin: A0, selMax: A1, hov, onSel: (e) => this.setState({ cfAge: Number(e.target.value) }), inRows, outRows, balRows, head, inhNote, hasInh: !!inhNote, caption, hasInRows: inRows.length > 0, chips, verdict, verdictCol: verdictOk ? '#7BE0B0' : '#FFB3A8', legendIn: ORD.filter((k) => k[0] !== 'gap' || yrs.some((q) => q && q.gap > 0)).map((k) => ({ label: k[1], fill: k[2] })), legendOut: OUTS.filter((k) => outs.some((o) => o && (o[k.id] || 0) > 0.5)).map((k) => ({ label: k.label, fill: k.fill })), P1, P2, P3, AXY, t1: 'MONEY IN, A MONTH', t2: 'MONEY OUT, A MONTH', t3: 'WHAT YOU HAVE AND OWE', hasGapKey: yrs.some((q) => q && q.gap > 0) };
    })();
    const crashCards = [
      { title: 'Normal markets', bg: '#C9F2E1', big: endTxt(cN), l2: 'Pot needed at ' + cN.ra + ': ' + short(cN.needA), l3: 'Earliest retirement: ' + eaTxt(cN) },
      { title: 'After a ' + sh.crashPct + '% crash', bg: cY.trace.ok ? '#FFE08A' : '#FFB3A8', big: endTxt(cY), l2: 'Pot needed at ' + cY.ra + ': ' + short(cY.needA), l3: 'Earliest retirement: ' + eaTxt(cY) }
    ];
    const crashAreas = (() => {
      const hp = sh.holdings || [], kb = (k) => hp.filter((h) => h.kind === k).reduce((t, h) => t + (Number(h.bal) || 0), 0), has = hp.length > 0;
      const sup = has ? kb('super') : Number(sh.sup) || 0, shr = has ? kb('shares') : Number(sh.shares) || 0, csh = has ? kb('cash') : Number(sh.cash) || 0, pq = this.propPos(sh), cp = Math.max(0, Math.min(100, Number(sh.crashPct) || 0)) / 100;
      const rows = [['Super', sup, true], ['Shares', shr, true], ['Cash and savings', csh, false], ['Your home and property equity', (pq.homeEq || 0) + (pq.propEq || 0), false]].filter((r) => r[1] > 0);
      const mx = Math.max(1, ...rows.map((r) => r[1]));
      return rows.map((r) => ({ label: r[0], bal: short(r[1]), hit: r[2], loss: r[2] ? '-' + short(r[1] * cp) : 'Not hit', lossCol: r[2] ? '#C23A26' : '#17795A', w: Math.max(3, Math.round(r[1] / mx * 100)), lw: r[2] ? Math.max(1, Math.round(r[1] * cp / mx * 100)) : 0 }));
    })();
    const crashWhen = sh.crashYear === 0 ? 'in your first year of retirement' : sh.crashYear + (sh.crashYear === 1 ? ' year' : ' years') + ' after you retire';
    const crashVerdict = cY.trace.ok
      ? (cN.needA > 0 && cY.needA > cN.needA * 1.05 ? 'You would get through a ' + sh.crashPct + '% fall ' + crashWhen + ', but with a thinner cushion: you would need ' + short(cY.needA - cN.needA) + ' more to be fully safe.' : 'You would get through a ' + sh.crashPct + '% fall ' + crashWhen + ' without trouble.')
      : 'A ' + sh.crashPct + '% fall ' + crashWhen + ' would break this plan: the money runs out at ' + cY.trace.dep + '. To be safe you would need about ' + short(cY.needA - cY.have) + ' more at ' + cY.ra + ', or to work longer' + (cY.earliest === null ? '.' : ' (earliest safe age ' + cY.earliest + ').');
    const crashSliders = [
      mkSl('crashPct', 'crashPct', 'How far do markets fall?', 10, 60, 5, (n) => n + '%', 'Shares and super fall by this much. Savings in the bank do not. Big falls so far: about 50% in 2008, 35% in 2020.', sh),
      mkSl('crashYear', 'crashYear', 'When does it hit?', 0, 10, 1, (n) => n === 0 ? 'On day one' : n + (n === 1 ? ' yr after' : ' yrs after'), 'Years after you retire. Early is the worst time, because you are selling while prices are low.', sh),
      mkSl('crashRec', 'crashRec', 'How fast do markets bounce back?', 0, 10, 1, (n) => n === 0 ? 'Never' : n + (n === 1 ? ' year' : ' years'), 'Markets have usually recovered within a few years, but not always. "Never" is the harshest test.', sh)
    ];

    // Your real costs
    const costs = uiCosts(sh);
    const lens = s.costLens === 'when';
    const whenOf = (c) => { const nw = Number(c.now) || 0, rt = Number(c.ret) || 0; return rt <= 0 && nw > 0 ? 'end' : nw <= 0 && rt > 0 ? 'start' : 'both'; };
    const CATS = lens ? [['w:end', 'Ends before I retire'], ['w:both', 'Carries on after I retire'], ['w:start', 'Starts when I retire']] : this.catsOf(sh).map((c) => [c.id, c.name]);
    const lensTop = [['topic', 'Group by topic', !lens], ['when', 'Group by when costs end or start', lens]].map((x) => ({ aria: x[1], isTopic: x[0] === 'topic', isWhen: x[0] === 'when', on: x[2], bg: x[2] ? '#FFC83D' : '#fff', go: () => this.setState({ costLens: x[0] }) }));
    const setCosts = (fn) => this.updSh({ costs: fn((sh.costs || []).slice()) });
    const updCost = (id, patch) => setCosts((cs) => cs.map((c) => c.id === id ? Object.assign({}, c, patch) : c));
    const num = (e) => Math.max(0, Number(e.target.value) || 0);
    const YR0 = r.cf.YR0;
    const coupleOn = sh.who === 'couple';
    const nameA = (sh.nameA || 'You').slice(0, 20), nameB = (sh.nameB || 'Spouse').slice(0, 20);
    const byLabel = (c) => c.by === 'a' ? nameA : c.by === 'b' ? nameB : 'Both';
    // what one cost line adds up to: a year, until you retire, until 95 (today's dollars)
    const lifeStrip = (c) => {
      const YRn = new Date().getFullYear(), yW = Math.max(0, act.retire - sh.age), yR = Math.max(0, 95 - Math.max(act.retire, sh.age)), f = c.freq || 'm', fe = famEnd(c);
      let yearly = 0, toRet = 0, toEnd = 0, note = '';
      if (f === 'once') { const a1 = Number(c.amt) || 0, dy = Number(String(c.due || '').slice(0, 4)); yearly = a1; toRet = (!dy || dy - YRn <= yW) ? a1 : 0; toEnd = a1; note = 'A one-off, counted once.'; }
      else if (f === 'e') { const n = Math.max(1, Number(c.every) || 1), a1 = Number(c.amt) || 0; yearly = a1 / n; toRet = yearly * yW; toEnd = yearly * (yW + yR); note = 'Every ' + n + ' years, spread evenly.'; }
      else { const nw = Number(c.now) || 0, rt = Number(c.ret) || 0; let wy = yW, ry = yR; if (fe) { const e0 = Math.max(0, fe - YRn); wy = Math.min(yW, e0); ry = Math.max(0, Math.min(yW + yR, e0) - yW); note = 'Stops in ' + fe + '.'; } else if (rt <= 0) note = 'Stops when you retire.'; yearly = nw * 12; toRet = nw * 12 * wy; toEnd = toRet + rt * 12 * ry; }
      return { hasLife: true, lifeNote: (note ? note + ' ' : '') + 'In today\'s dollars, about.', life: [{ k: 'A YEAR', v: money(yearly) }, { k: 'UNTIL YOU RETIRE (' + Math.round(yW) + ' YRS)', v: money(toRet) }, { k: 'UNTIL 95', v: money(toEnd) }] };
    };
    const FREQ = [['w', 'Weekly', 52 / 12], ['f', 'Fortnightly', 26 / 12], ['m', 'Monthly', 1], ['q', 'Quarterly', 1 / 3], ['a', 'Yearly', 1 / 12], ['once', 'Once-off', 0], ['e', 'Every N yrs', 0]];
    const METHODS = ['Direct debit', 'BPAY', 'Card', 'Transfer', 'Cash'];
    const fr = (c) => FREQ.find((f) => f[0] === (c.freq || 'm')) || FREQ[2];
    const r2 = (n) => Math.round(n * 100) / 100;
    // Every few years (a new car, a cruise): the cost is spread out as a monthly set-aside, from retirement or from now
    const eFix = (c, p) => { const n = Object.assign({}, c, p), avg = r2((Number(n.amt) || 0) / (12 * Math.max(1, Number(n.every) || 10))); return { amt: n.amt, every: n.every, eNow: !!n.eNow, ret: n.stop ? 0 : avg, now: n.eNow ? avg : 0 }; };
    const retOf = (c) => { const k = fr(c)[2]; return k > 0 && c.freq && c.freq !== 'm' ? r2((Number(c.ret) || 0) / k) : c.ret; };
    const setRet = (c, v) => { const k = fr(c)[2]; updCost(c.id, { ret: k > 0 && c.freq && c.freq !== 'm' ? r2(v * k) : v }); };
    const amtOf = (c) => c.freq === 'once' || (c.freq && c.freq !== 'm') ? (c.amt !== undefined ? c.amt : c.now) : c.now;
    const isFx = (c) => !!c.cur && c.cur !== 'AUD';
    const retYrC = YR0 + Math.max(act.retire, sh.age) - sh.age;
    const setCur = (c, code) => { if (code === 'AUD') { updCost(c.id, { cur: undefined, famt: undefined }); return; } const rate = fxRate(sh, code); updCost(c.id, { cur: code, famt: rate > 0 ? r2((Number(amtOf(c)) || 0) / rate) : 0 }); this.fxRefresh([code], false, true); };
    const setFx = (c, v) => { const c2 = Object.assign({}, c, { famt: v }); updCost(c.id, Object.assign({ famt: v }, fxPatch(c2, fxRate(sh, c.cur)))); };
    const fxNoteOf = (c) => { const f = (sh.fx || {})[c.cur], rate = fxRate(sh, c.cur); return '= ' + money(Number(amtOf(c)) || 0) + ' at 1 ' + c.cur + ' = A$' + rate.toFixed(4) + (f && f.d ? ' (live rate, ' + f.d + ')' : ' (rough starting rate until the live one loads)') + '.'; };
    const famRet = (c, fam) => { const fe = famEnd({ fam }); return fe && fe <= retYrC ? 0 : (Number(c.now) || 0); };
    const toggleFam = (c) => { if (c.fam) { updCost(c.id, { fam: undefined, ret: Number(c.now) || 0 }); return; } const fam = { who: '', sex: 'm', age: 75, end: Math.round(this.lifeEnd(75, 'm')), custom: false }; updCost(c.id, { fam, ret: famRet(c, fam) }); };
    const setFam = (c, patch) => { const n = Object.assign({}, c.fam, patch); if ((patch.age !== undefined || patch.sex !== undefined) && !n.custom) n.end = Math.round(this.lifeEnd(n.age, n.sex)); if (patch.end !== undefined) n.custom = true; if (n.end < n.age) n.end = n.age; updCost(c.id, { fam: n, ret: famRet(c, n) }); };
    const famNoteOf = (c) => { const fe = famEnd(c); if (!fe) return ''; const who = c.fam.who || 'they'; return 'Counted until ' + fe + ', when ' + who + (c.fam.who ? ' reaches ' : ' reach ') + c.fam.end + '. ' + (fe <= retYrC ? 'That is before you retire, so it is $0 in retirement.' : 'You would still pay it for ' + (fe - retYrC) + (fe - retYrC === 1 ? ' year' : ' years') + ' after you retire.') + ' Life expectancy for a ' + (c.fam.sex === 'f' ? 'woman' : 'man') + ' of ' + c.fam.age + ' is about ' + Math.round(this.lifeEnd(c.fam.age, c.fam.sex)) + '.'; };
    const accts = sh.accounts || [];
    const Lg0 = sh.legacy || this.defaultLegacy(), kidsS = (Lg0.kids || []).filter((k) => k && k.id);
    const setKidsN = (n0) => {
      const n = Math.max(0, Math.min(6, n0)); let ks = kidsS.slice(0, n);
      for (let i = ks.length; i < n; i++) ks.push({ id: 'k' + Date.now() + i, name: 'Child ' + (i + 1), pct: 0, dep: false });
      const each = n ? Math.floor(100 / n) : 0; ks = ks.map((k, i) => Object.assign({}, k, { pct: i === 0 ? 100 - each * (n - 1) : each }));
      const gone = kidsS.slice(n).map((k) => 'kc' + k.id);
      let cs = (sh.costs || []).filter((c) => !gone.includes(c.id));
      ks.forEach((k) => { if (!cs.some((c) => c.id === 'kc' + k.id)) cs = cs.concat([{ id: 'kc' + k.id, cat: 'kids', name: k.name + ': school, clothes, activities', now: 400, ret: 0, kind: 'must' }]); });
      const cats = this.catsOf(sh), patch = { legacy: Object.assign({}, Lg0, { kids: ks }), costs: cs };
      if (n && !cats.some((c) => c.id === 'kids')) patch.cats = cats.concat([{ id: 'kids', name: 'Kids and activities' }]);
      this.updSh(patch);
    };
    const acctName = (id) => (accts.find((a) => a.id === id) || {}).name || '';
    const setNow = (c, v) => updCost(c.id, c.freq === 'e' ? eFix(c, { amt: r2(v * 12 * Math.max(1, Number(c.every) || 10)) }) : c.freq === 'once' ? { amt: v } : { now: v, amt: fr(c)[2] ? r2(v / fr(c)[2]) : v });
    const setAmt = (c, v) => updCost(c.id, c.freq === 'e' ? eFix(c, { amt: v }) : c.freq === 'once' ? { amt: v } : { amt: v, now: r2(v * fr(c)[2]) });
    const potAcct = accts.find((a) => a.pot) || null;
    const ACOL = ['#FFD27A', '#7ED9B5', '#A7C4FF', '#FFB3C1', '#C9B8FF', '#9AD8F0', '#FFC9A3', '#B9E6A3'];
    // Frequency badges take the colour of the account that usually pays them: yearly and quarterly from the saving pot, weekly to monthly from direct debit, once-off from daily
    const acColOf = (a, fb) => a ? ACOL[Math.max(0, accts.findIndex((x) => x.id === a.id)) % ACOL.length] : fb;
    const fcA = acColOf(potAcct || accts.find((a) => /annual|yearly|savings?/i.test(a.name || '')), '#C9B8FF'), fcM = acColOf(accts.find((a) => /direct|debit|bills/i.test(a.name || '')), '#7ED9B5'), fcO = acColOf(accts.find((a) => /daily|everyday|day to day|spending/i.test(a.name || '')), '#FFD27A');
    const FCOL = { w: fcM, f: fcM, m: fcM, q: fcA, a: fcA, once: fcO, e: fcA };
    const setFreq = (c, key) => {
      const f = FREQ.find((x) => x[0] === key), was = c.freq === 'once' ? 0 : c.now;
      let p;
      if (key === 'e') p = Object.assign({ freq: 'e' }, eFix(c, { amt: r2(c.freq === 'once' ? c.amt || 0 : c.freq === 'e' ? c.amt || 0 : (c.now || c.ret || 0) * 12 * 10), every: c.every || 10, eNow: !!(c.now > 0) }));
      else if (key === 'once') p = { freq: key, amt: r2(c.freq === 'once' ? c.amt || 0 : c.now), now: 0 };
      else if (c.freq === 'once') p = { freq: key, now: r2((c.amt || 0) * f[2]) };
      else p = { freq: key, amt: r2(was / f[2]) };
      // A foreign-currency line keeps its own amount in the same how-often as the row, so it has to follow the change or the next live-rate refresh would rescale the cost
      if (c.cur && c.cur !== 'AUD' && Number(c.famt) > 0 && key !== 'e' && c.freq !== 'e') { const rt = fxRate(sh, c.cur); if (rt > 0) { if (key === 'once') p.famt = r2(c.freq === 'once' ? c.famt : (c.now || 0) / rt); else if (c.freq !== 'once' && was > 0) p.famt = r2(was / f[2] / rt); } }
      if ((key === 'q' || key === 'a' || key === 'once' || key === 'e') && !c.acct && potAcct) p.acct = potAcct.id;
      updCost(c.id, p);
    };
    const isSave = (c) => c.freq === 'q' || c.freq === 'a' || c.freq === 'e';
    const timeLabel = (c) => (c.freq && c.freq !== 'm') || c.acct ? (replShort(sh, c) || (c.freq === 'e' ? 'Every ' + (c.every || 10) + ' yrs' : fr(c)[1])) + (c.acct && acctName(c.acct) ? ' · ' + acctName(c.acct) : '') : 'Account and timing';
    const hasChg = (c) => (c.steps || []).length > 0 || (c.rise !== null && c.rise !== undefined && c.rise !== '');
    const chgLabel = (c) => (c.steps || []).length ? (c.steps.length + (c.steps.length === 1 ? ' change' : ' changes') + ((c.rise !== null && c.rise !== undefined && c.rise !== '') ? ' + rise' : '')) : (hasChg(c) ? 'Rises ' + c.rise + '% a year' : 'Changes over time');
    // Changes over time are kept as dollars a month, but shown and typed in the same "how often" as the line itself
    const stepK = (c) => (c.freq && c.freq !== 'm' && fr(c)[2] > 0) ? fr(c)[2] : 1;
    const stepUnit = (c) => stepK(c) === 1 ? 'a month' : ({ w: 'a week', f: 'a fortnight', q: 'a quarter', a: 'a year' })[c.freq] || 'a month';
    const stepShort = (c) => stepK(c) === 1 ? '$/mo' : ({ w: '$/week', f: '$/fortnight', q: '$/quarter', a: '$/year' })[c.freq] || '$/mo';
    const niceN = (x) => Math.abs(x - Math.round(x)) < 0.05 ? Math.round(x) : r2(x);
    const stepSum = (c) => 'Starts at ' + money(niceN(c.now / stepK(c))) + ' ' + stepUnit(c) + ', then ' + (c.steps || []).slice().sort((a, b) => a.y - b.y).map((x) => 'from ' + x.y + ' it is ' + money(niceN(x.v / stepK(c)))).join(', ') + '.';
    const setStep = (c, i, patch) => updCost(c.id, { steps: (c.steps || []).map((x, k) => k === i ? Object.assign({}, x, patch) : x) });
    const moveRow = (cat, ids, i, d) => {
      const j = i + d; if (j < 0 || j >= ids.length) return;
      const o = ids.slice(), t = o[i]; o[i] = o[j]; o[j] = t;
      const byId = {}; costs.forEach((c) => { byId[c.id] = c; });
      let k = 0;
      this.updSh({ costs: costs.map((c) => (c.cat === cat ? byId[o[k++]] : c)) });
      this.setState({ catSort: Object.assign({}, s.catSort, { [cat]: 'mine' }) }, () => this.saveUi());
    };
    const nnv = (v, f) => (v === undefined || v === null || v === '' || !isFinite(Number(v))) ? f : Number(v), yr0 = new Date().getFullYear();
    const invRows = [];
    (Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ name: 'Investment property', pv: sh.pv, loan: sh.loan, propY: sh.propY }] : [])).forEach((p) => {
      if (!(Number(p.pv) > 0)) return;
      const net = Number(p.pv) * nnv(p.propY, 3) / 100 / 12;
      invRows.push({ name: p.name || 'Investment property', sub: money(p.pv) + ' worth' + (Number(p.loan) > 0 ? ', ' + money(p.loan) + ' loan' : ''), cols: [{ l: 'Rent after its running costs', v: money(net) + '/mo', bad: false }] });
    });
    (sh.deals || []).filter((d) => d && d.on).forEach((d) => {
      const lvr = Math.max(0, Math.min(100, 100 - nnv(d.dep, 20))) / 100, loan0 = nnv(d.price, 0) * lvr, i = nnv(d.rate, 6) / 1200, nMon = Math.max(12, Math.round(nnv(d.term, 30) * 12)), ex = Math.max(0, nnv(d.extra, 0));
      const pmt = (d.ptype === 'pi' ? (i > 0 ? loan0 * i / (1 - Math.pow(1 + i, -nMon)) : loan0 / nMon) : loan0 * i) + ex;
      const fixed = ['cRates', 'cIns', 'cRep', 'cStrata', 'cLand', 'cOther'].reduce((a, k) => a + Math.max(0, nnv(d[k], 0)), 0) / 12;
      const rentMo = Math.max(0, nnv(d.rent, 0)) * (52 - Math.max(0, Math.min(52, nnv(d.vac, 0)))) / 12, mgmt = rentMo * Math.max(0, nnv(d.mgmt, 0)) / 100, left = rentMo - fixed - mgmt - pmt;
      invRows.push({ name: d.name || 'Investment idea', sub: 'Idea: ' + (Math.round(nnv(d.buyIn, 0)) > 0 ? 'bought in ' + (yr0 + Math.round(nnv(d.buyIn, 0))) : 'bought now') + ', ' + money(nnv(d.price, 0)), cols: [{ l: 'Rent in', v: money(rentMo) + '/mo', bad: false }, { l: 'Running costs', v: money(fixed + mgmt) + '/mo', bad: false }, { l: 'Loan repayment', v: money(pmt) + '/mo', bad: false }, { l: left < 0 ? 'You top up' : 'Left over', v: money(Math.abs(left)) + '/mo', bad: left < 0 }] });
    });
    const homeOnC = !!(sh.home && Number((sh.legacy || {}).homeV) > 0);
    const kidsL = (((sh.legacy || {}).kids) || []).filter((k) => k && k.id);
    const kidOf = (c) => { if (!c || c.cat !== 'kids' || c.kid === 'none') return ''; if (c.kid && kidsL.some((k) => k.id === c.kid)) return c.kid; const nm = String(c.name || '').toLowerCase(); const hit = kidsL.filter((k) => { const n = String(k.name || '').trim().toLowerCase(); return n.length >= 3 && !/^child \d+$/.test(n) && nm.indexOf(n) >= 0; }); return hit.length === 1 ? hit[0].id : ''; };
    const vehsL = (sh.assets || []).filter((a) => a && a.veh), vehIds = {}; vehsL.forEach((a) => { vehIds[a.id] = 1; });
    const GLOOK = { home: ['🏠', '#F7C873'], loans: ['💳', '#F2A08F'], kids: ['🧒', '#9ED8C9'], cars: ['🚗', '#9DC4F2'], ess: ['🛒', '#C9B8F2'], indiv: ['🎉', '#F5B8D6'], subs: ['📺', '#B9E0A5'], family: ['👨‍👩‍👧', '#F7C873'], health: ['🩺', '#9ED8C9'], edu: ['🎓', '#9DC4F2'], pets: ['🐾', '#F2A08F'], 'w:end': ['⏳', '#F2A08F'], 'w:both': ['🔁', '#9DC4F2'], 'w:start': ['🌅', '#B9E0A5'] };
    const GFALL = [['📁', '#C9B8F2'], ['📂', '#9ED8C9'], ['🗂️', '#F7C873'], ['📌', '#F5B8D6']];
    const nowAll = Math.max(1, costs.reduce((a, c) => a + (Number(c.now) || 0), 0));
    const costGroups = CATS.map((cat, gi) => {
      const rows0 = lens ? costs.filter((c) => 'w:' + whenOf(c) === cat[0]) : costs.filter((c) => c.cat === cat[0]);
      const sortBy = (s.catSort || {})[cat[0]] || 'az';
      const tmapC = {}; timedLines(sh).forEach((L) => { tmapC[L.c.id] = L; });
      const rows = sortBy === 'az' ? rows0.slice().sort((a, b) => String(a.name).localeCompare(String(b.name), undefined, { sensitivity: 'base' })) : sortBy === 'big' ? rows0.slice().sort((a, b) => (b.now || 0) - (a.now || 0)) : rows0;
      const fzIds = (this._fz || {})[cat[0]];
      if (fzIds) { const pos = (id) => { const i = fzIds.indexOf(id); return i < 0 ? 1e6 : i; }; rows.sort((a, b) => pos(a.id) - pos(b.id)); }
      const fzOn = () => { if (!this._fz) this._fz = {}; if (!this._fz[cat[0]]) this._fz[cat[0]] = rows.map((c) => c.id); };
      const fzOff = () => setTimeout(() => { const ae = document.activeElement; if (ae && ae.closest && ae.closest('.crow')) return; if (this._fz && this._fz[cat[0]]) { delete this._fz[cat[0]]; this.setState({ fzTick: Date.now() }); } }, 150);
      const dids = rows.map((c) => c.id);
      return {
        gIco: (GLOOK[cat[0]] || GFALL[gi % GFALL.length])[0], gAccent: (GLOOK[cat[0]] || GFALL[gi % GFALL.length])[1], gShare: (Math.round(100 * rows0.reduce((a, c) => a + (Number(c.now) || 0), 0) / nowAll)) + '%', gShareTxt: (Math.round(100 * rows0.reduce((a, c) => a + (Number(c.now) || 0), 0) / nowAll)) + '% of spend',
        catId: cat[0], isLoans: cat[0] === 'loans', showHdr: rows.some((c) => !c.ro), notLoans: cat[0] !== 'loans', onLoansGo: () => this.goStep(3), hasDup: cat[0] === 'loans' && loanDupes(sh).length > 0, dupTxt: loanDupes(sh).length + (loanDupes(sh).length === 1 ? ' old repayment line is' : ' old repayment lines are') + ' hidden because your loans now come from What you owe.', onDupClean: () => { const ids = {}; loanDupes(sh).forEach((c) => { ids[c.id] = 1; }); this.updSh({ costs: (sh.costs || []).filter((c) => !ids[c.id]) }); }, found: [], hasFound: false, foundTxt: '', showFlag: false, flagTxt: '',
        cycMine: sortBy === 'mine', cycAz: sortBy === 'az', cycBig: sortBy === 'big', cycAria: 'Sorted ' + ({ mine: 'my order', az: 'A to Z', big: 'biggest first' }[sortBy] || 'A to Z') + '. Tap to change', onCycle: () => { const nx = { mine: 'az', az: 'big', big: 'mine' }[sortBy] || 'az'; this.setState({ catSort: Object.assign({}, s.catSort, { [cat[0]]: nx }) }, () => this.saveUi()); }, sortOpts: [['mine', 'My order', 'My order: use the move buttons in each cost'], ['az', 'A to Z', 'A to Z'], ['big', 'Biggest first', 'Biggest first']].map((o) => ({ isMine: o[0] === 'mine', isAz: o[0] === 'az', isBig: o[0] === 'big', label: o[1], title: o[2], pressed: sortBy === o[0], bg: sortBy === o[0] ? '#FFC83D' : '#FFFFFF', onClick: () => this.setState({ catSort: Object.assign({}, s.catSort, { [cat[0]]: o[0] }) }, () => this.saveUi()) })),
        title: cat[1], mustS: money(rows.filter((c) => c.kind !== 'nice').reduce((a, c) => a + (Number(c.now) || 0), 0)), niceS: money(rows.filter((c) => c.kind === 'nice').reduce((a, c) => a + (Number(c.now) || 0), 0)),
        hasMix: rows.reduce((a, c) => a + (Number(c.now) || 0), 0) > 0, mustW: Math.round(100 * rows.filter((c) => c.kind !== 'nice').reduce((a, c) => a + (Number(c.now) || 0), 0) / Math.max(1, rows.reduce((a, c) => a + (Number(c.now) || 0), 0))) + '%', niceW: Math.round(100 * rows.filter((c) => c.kind === 'nice').reduce((a, c) => a + (Number(c.now) || 0), 0) / Math.max(1, rows.reduce((a, c) => a + (Number(c.now) || 0), 0))) + '%',
        isOpen: !!(s.openCats || {})[cat[0]], chev: (s.openCats || {})[cat[0]] ? '▾' : '▸', count: rows.length + (rows.length === 1 ? ' cost' : ' costs'), nCnt: String(rows.length), ...((sv, any) => ({ anySav: any, savPad: any && sv < 1, gcols: any ? 'minmax(0,1fr) 104px 96px 104px' : 'minmax(0,1fr) 104px 104px', hasSav: sv >= 1, savTxt: '-$' + fmtN(sv) + ' p/m', savTip: 'Cuts and trims you have flagged in this group would save $' + fmtN(sv) + ' a month' }))((sh.actions || []).filter((q) => (q.kind === 'cut' || q.kind === 'trim') && !q.applied && q.costId && rows.some((c) => String(c.id) === String(q.costId))).reduce((t, q) => t + (Number(q.perMonth) || 0), 0), (sh.actions || []).some((q) => (q.kind === 'cut' || q.kind === 'trim') && !q.applied && q.costId && (sh.costs || []).some((c) => String(c.id) === String(q.costId)))), nowN: rows.reduce((a, c) => a + (Number(c.now) || 0), 0), retN: rows.reduce((a, c) => a + (Number(c.ret) || 0), 0), mustN: rows.filter((c) => c.kind !== 'nice').reduce((a, c) => a + (Number(c.now) || 0), 0), dMustW: '0%', dNiceW: '0%', dRetW: '0%', dTip: '', onToggleCat: () => this.setState({ openCats: Object.assign({}, s.openCats, { [cat[0]]: !(s.openCats || {})[cat[0]] }) }), nowS: money(rows.reduce((a, c) => a + c.now, 0)), retS: money(rows.reduce((a, c) => a + c.ret, 0)),
        rows: rows.map((c, ci) => ({ ...lifeStrip(c), ...((fk, fa) => { const K = { cut: ['Cut', '#E4452C', '#FFFFFF', 'Flagged to cut'], trim: ['Trim', '#1F8A8A', '#FFFFFF', 'Flagged to trim'], do: ['Do', '#F2A900', '#1B2340', 'Flagged to do'], ask: ['Ask', '#4A5FD6', '#FFFFFF', 'Flagged to ask about'], decide: ['Decide', '#7A4FD6', '#FFFFFF', 'Flagged to decide'] }[fk] || null; return { flagCan: true, flagOn: !!K, flagTxt: K ? (fk === 'trim' && fa && fa.target !== undefined ? 'Trim to $' + fmtN(fa.target) : K[0]) : '', flagLetter: K ? K[0].charAt(0) : '\u2691', flagBg: K ? K[1] : '#FFFFFF', flagFg: K ? K[2] : '#8A90AE', flagAria: K ? K[3] + '. Tap to change the flag.' : 'No flag. Tap to flag this cost as Cut, Trim, Do or Ask.', flagTip: K ? (fk === 'trim' && fa && fa.target !== undefined ? 'Trim to $' + fmtN(fa.target) : K[0]) + '. Tap to change' : 'Flag it: Cut, Trim, Do or Ask' }; })(((this.state.sh.actions || []).find((q) => q.key === 'c:' + c.id) || {}).kind, (this.state.sh.actions || []).find((q) => q.key === 'c:' + c.id)), onFlagCycle: () => this.flagCycle({ key: 'c:' + c.id, src: 'cost', title: c.name || 'Cost', why: '', perMonth: Number(c.now) || 0, retMonth: Number(c.ret) || 0, costId: c.id, cat: c.cat }), ...((fa) => ({ trimOn: !!fa && fa.kind === 'trim' && !fa.applied, trimVal: fa && fa.target !== undefined ? String(fa.target) : '', trimAria: 'Monthly amount to aim for on ' + (c.name || 'this cost'), onTrim: (e) => fa && this.actTrim(fa.id, e.target.value), trimSave: fa && fa.kind === 'trim' ? 'Saves $' + fmtN(Number(fa.perMonth) || 0) + ' a month ($' + fmtN((Number(fa.perMonth) || 0) * 12) + ' a year)' : '' }))((this.state.sh.actions || []).find((q) => q.key === 'c:' + c.id)), flags: this.flagBtns({ key: 'c:' + c.id, src: 'cost', title: c.name || 'Cost', why: '', perMonth: Number(c.now) || 0, retMonth: Number(c.ret) || 0, costId: c.id, cat: c.cat }, ['cut', 'trim', 'do', 'ask']), isFut: !!tmapC[c.id], notFut: !tmapC[c.id], futCls: tmapC[c.id] ? 'cfut' : '', futNote: tmapC[c.id] ? 'Not in your monthly costs. ' + nextSwap(tmapC[c.id].ag, tmapC[c.id].ev) + ', paid as a one-off.' + (c.stop ? ' Ends when you retire.' : '') + ' Retired $/mo is only that spread out.' : '', ovCls: (c.repl && c.veh && (sh.assets || []).some((a) => a.id === c.veh && Math.abs((Number(c.amt) || 0) - rv(a)) > 0.5)) ? 'ovb' : '', ovTip: 'Different from what a new one costs on What have you got', kid: kidOf(c), showKid: c.cat === 'kids' && kidsL.length > 0, kCur: kidOf(c), kOpts: [{ v: '', label: 'Shared (all children)', sel: kidOf(c) ? null : '' }].concat(kidsL.map((k) => ({ v: k.id, label: k.name || 'Child', sel: kidOf(c) === k.id ? '' : null }))), onKidSel: (e) => updCost(c.id, { kid: e.target.value || 'none' }), veh: c.veh || '', isVeh: false, rowStyle: 'display:flex;flex-direction:column;gap:4px;border-top:1px solid #E3DCC8;padding-top:6px' + ((c.veh && vehIds[c.veh]) || (homeOnC && cat[0] === 'home') || (cat[0] === 'kids' && kidOf(c)) ? ';margin-left:14px;padding-left:10px;border-left:3px solid #A7C4FF' : ''), showVeh: vehsL.length > 0, vCur: c.veh || '', vOpts: [{ v: '', label: 'No vehicle', sel: c.veh ? null : '' }].concat(vehsL.map((a) => ({ v: a.id, label: a.name || 'Vehicle', sel: c.veh === a.id ? '' : null }))), onVehSel: (e) => updCost(c.id, { veh: e.target.value || undefined }), isRo: !!c.ro, notRo: !c.ro, roNote: c.ro ? (c.src === 'have' ? 'Set aside for retirement' : (c.gift && c.bal > 0 ? money(c.bal) + ' family loan, a gift. You pay interest only' + (c.rate > 0 ? ' at ' + c.rate + '%' : '') : c.bal > 0 ? money(c.bal) + ' owing' + (c.rate > 0 ? ' at ' + c.rate + '%' : '') : 'Paid as you go')) : '', roSrc: c.src === 'have' ? 'from What you have' : 'from What you owe', roGoTxt: c.src === 'have' ? 'Change it on What you have →' : 'Change it on What you owe →', roAmt: c.src === 'have' && !(c.now > 0) ? money(c.ret) + ' a month in retirement' : money(c.now) + ' a month', onRoGo: () => this.goStep(c.src === 'have' ? 2 : 3), onFz: fzOn, onUnfz: fzOff, gCur: c.cat, gAria: 'Group: ' + c.name, gOpts: CATS.map((k) => ({ v: k[0], label: k[1], sel: c.cat === k[0] ? '' : null })), onGroupSel: (e) => updCost(c.id, { cat: e.target.value }), cid: c.id, hasBank: false, bankTxt: '', bankFixTxt: '', onBankFix: () => {}, canUp: ci > 0, canDown: ci < rows.length - 1, onUp: () => moveRow(cat[0], dids, ci, -1), onDown: () => moveRow(cat[0], dids, ci, 1), isOpen: s.openRow === c.id, onToggleRow: () => this.setState({ openRow: s.openRow === c.id ? null : c.id }), moreIcon: s.openRow === c.id ? '▴' : '⋯', moreAria: 'More options for ' + c.name,
        isNice: c.kind === 'nice', isMust: c.kind !== 'nice',
        kindTip: c.kind === 'nice' ? 'Nice to have: you could cut this if you had to. Tap to change it to Must have. Double-tap to flag it (Cut, Trim, Do, Ask).' : 'Must have: a bill or cost you cannot skip. Tap to change it to Nice to have. Double-tap to flag it (Cut, Trim, Do, Ask).',
        curOpts: FXC.map((k) => ({ v: k[0], label: k[0] + ' ' + k[1], sel: (c.cur || 'AUD') === k[0] })), curCur: c.cur || 'AUD', onCur: (e) => setCur(c, e.target.value), showCurSel: c.freq !== 'e' && !c.ro,
        showFx: isFx(c) && c.freq !== 'e', fxLbl: 'Amount in ' + (c.cur || '') + ' (' + fr(c)[1].toLowerCase() + ')', fxAria: 'Amount in ' + (c.cur || '') + ' for ' + c.name, fxV: c.famt || '', onFxAmt: (e) => setFx(c, num(e)), fxNote: isFx(c) ? fxNoteOf(c) : '', onFxRefresh: () => this.fxRefresh([c.cur], false, true),
        famOn: !!c.fam, famBtn: c.fam ? 'On: tap to turn off' : 'Turn on', onFamToggle: () => toggleFam(c), famWho: c.fam ? (c.fam.who || '') : '', famAge: c.fam ? c.fam.age : '', famEndV: c.fam ? c.fam.end : '', famNote: famNoteOf(c),
        onFamWho: (e) => setFam(c, { who: e.target.value.slice(0, 30) }), onFamAge: (e) => setFam(c, { age: Math.min(110, Math.round(num(e))) }), onFamEnd: (e) => setFam(c, { end: Math.min(120, Math.round(num(e))) }),
        famSexOpts: [['m', 'Man'], ['f', 'Woman']].map((t) => ({ label: t[1], pressed: !!c.fam && (c.fam.sex || 'm') === t[0], bg: !!c.fam && (c.fam.sex || 'm') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => setFam(c, { sex: t[0] }) })),
        typeOpts: [['must', 'Must have'], ['nice', 'Nice to have']].map((t) => ({ label: t[1], pressed: (c.kind || 'must') === t[0], bg: (c.kind || 'must') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updCost(c.id, { kind: t[0] }) })),
        byOpts: [['both', 'Both'], ['a', nameA], ['b', nameB]].map((t) => ({ label: t[1], pressed: (c.by || 'both') === t[0], bg: (c.by || 'both') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updCost(c.id, { by: t[0] }) })),
        tags: [replWhen(sh, c) || ((c.freq && c.freq !== 'm') ? (c.freq === 'e' ? 'Every ' + (c.every || 10) + ' yrs' : fr(c)[1]) : ''), acctName(c.acct), (c.via && c.via !== acctName(c.acct)) ? c.via : '', coupleOn && c.by ? 'Paid by ' + byLabel(c) : '', isFx(c) ? fxMoney(c.famt, c.cur) : '', famEnd(c) ? 'Ends ' + famEnd(c) : '', (c.steps || []).length ? (c.steps.length + (c.steps.length === 1 ? ' change' : ' changes')) : '', (c.rise !== null && c.rise !== undefined && c.rise !== '') ? 'rises ' + c.rise + '%' : ''].filter(Boolean).join(' · '),
        hasTags: !!([(c.freq && c.freq !== 'm') ? 1 : 0, acctName(c.acct) ? 1 : 0, c.via, coupleOn && c.by, isFx(c) ? 1 : 0, famEnd(c) ? 1 : 0, (c.steps || []).length, (c.rise !== null && c.rise !== undefined && c.rise !== '') ? 1 : 0].some(Boolean)),
        tLabel: timeLabel(c), tBg: (c.freq && c.freq !== 'm') || c.acct ? '#CFF5E3' : '#FFFFFF', tAria: 'Account and timing: ' + c.name, openT: s.openTime === c.id, onToggleT: () => this.setState({ openTime: s.openTime === c.id ? null : c.id }),
        fText: ({ w: 'Wk', f: 'Fn', m: 'Mth', q: 'Qtr', a: 'Yr', once: 'Once', e: 'N yrs' })[fr(c)[0]] || fr(c)[1], fTitle: 'How often: ' + fr(c)[1], fCur: c.freq || 'm', fAria: 'How often: ' + c.name, fBg: isSave(c) ? '#E4F4FF' : '#FFFFFF',
        fOpts: FREQ.map((f) => ({ v: f[0], label: f[1], sel: (c.freq || 'm') === f[0] ? '' : null })), onFreqSel: (e) => setFreq(c, e.target.value),
        aText: (isSave(c) && !(potAcct && c.acct === potAcct.id) ? '\u26a0 ' : '') + (acctName(c.acct) || 'Pick account'), aCur: c.acct || '', aAria: 'Paid from account: ' + c.name,
        aBg: potAcct && c.acct === potAcct.id ? '#CFF5E3' : (isSave(c) ? '#FFE0B2' : (c.acct ? '#FFFFFF' : '#F3EEDD')),
        aTitle: isSave(c) && !(potAcct && c.acct === potAcct.id) ? 'Yearly and quarterly bills should be paid from your saving pot so the money is not spent' : 'Paid from account',
        aOpts: [{ id: '', name: 'Not set' }].concat(accts).map((a) => ({ v: a.id, label: a.name + (a.pot ? ' (saving pot)' : ''), sel: (c.acct || '') === a.id ? '' : null })), onAcctSel: (e) => updCost(c.id, { acct: e.target.value }),
        fPop: !!(s.popRow && s.popRow.id === c.id && s.popRow.k === 'f'), onFPop: () => this.setState({ popRow: (s.popRow && s.popRow.id === c.id && s.popRow.k === 'f') ? null : { id: c.id, k: 'f' } }),
        fc: FCOL[fr(c)[0]] || fcM, fcT: '#1B2340', f1: fr(c)[0] === 'w', f2: fr(c)[0] === 'f', f3: fr(c)[0] === 'm', f4: fr(c)[0] === 'q', f5: fr(c)[0] === 'a', f6: fr(c)[0] === 'once', f7: fr(c)[0] === 'e', fWarnBg: isSave(c) ? '#E4F4FF' : '#FFFFFF',
        fpOpts: FREQ.map((f) => ({ fc: FCOL[f[0]], fcT: '#1B2340', label: f[1], k1: f[0] === 'w', k2: f[0] === 'f', k3: f[0] === 'm', k4: f[0] === 'q', k5: f[0] === 'a', k6: f[0] === 'once', k7: f[0] === 'e', shadow: (c.freq || 'm') === f[0] ? '3px 3px 0 #1B2340' : 'none', bg: (c.freq || 'm') === f[0] ? '#FFC83D' : '#FFFFFF', pressed: (c.freq || 'm') === f[0], onClick: () => { setFreq(c, f[0]); this.setState({ popRow: null }); } })),
        aPop: !!(s.popRow && s.popRow.id === c.id && s.popRow.k === 'a'), onAPop: () => this.setState({ popRow: (s.popRow && s.popRow.id === c.id && s.popRow.k === 'a') ? null : { id: c.id, k: 'a' } }),
        aIni: c.acct ? (acctName(c.acct) || '?').charAt(0).toUpperCase() : '?', aCol: c.acct ? ACOL[Math.max(0, accts.findIndex((x) => x.id === c.acct)) % ACOL.length] : '#F3EEDD', aSet: !!c.acct, aRing: potAcct && c.acct === potAcct.id ? '#1F8A5B' : (isSave(c) && !(potAcct && c.acct === potAcct.id) ? '#E07B00' : '#1B2340'), aTip: 'Paid from: ' + (acctName(c.acct) || 'not set') + (isSave(c) && !(potAcct && c.acct === potAcct.id) ? '. Yearly and quarterly bills are safer in your saving pot.' : ''),
        apOpts: [{ id: '', name: 'Not set' }].concat(accts).map((a, i) => ({ label: a.name + (a.pot ? ' (saving pot)' : ''), ini: a.id ? a.name.charAt(0).toUpperCase() : '?', col: a.id ? ACOL[(i - 1) % ACOL.length] : '#F3EEDD', bg: (c.acct || '') === a.id ? '#FFC83D' : '#FFFFFF', pressed: (c.acct || '') === a.id, onClick: () => { updCost(c.id, { acct: a.id }); this.setState({ popRow: null }); } })),
        fpills: FREQ.map((f) => ({ short: ({ w: 'W', f: 'F', m: 'M', q: 'Q', a: 'Y', once: '1×', e: 'Ny' })[f[0]], title: f[1], aria: 'Repeats ' + f[1].toLowerCase() + ': ' + c.name, pressed: (c.freq || 'm') === f[0], bg: (c.freq || 'm') === f[0] ? '#FFC83D' : '#FFFFFF', onClick: () => setFreq(c, f[0]) })),
        freqOpts: FREQ.map((f) => ({ label: f[1], pressed: (c.freq || 'm') === f[0], bg: (c.freq || 'm') === f[0] ? '#FFC83D' : '#FFFFFF', onClick: () => setFreq(c, f[0]) })),
        acctOpts: [{ id: '', name: 'Not set' }].concat(accts).map((a) => ({ label: a.name, pressed: (c.acct || '') === a.id, bg: (c.acct || '') === a.id ? '#FFC83D' : '#FFFFFF', onClick: () => updCost(c.id, { acct: a.id }) })),
        viaOpts: [''].concat(METHODS).map((m) => ({ label: m || 'Not set', pressed: (c.via || '') === m, bg: (c.via || '') === m ? '#FFC83D' : '#FFFFFF', onClick: () => updCost(c.id, { via: m }) })),
        amtV: amtOf(c), amtLbl: 'Amount each time, $ (' + fr(c)[1].toLowerCase() + ')', amtAria: 'Amount each time: ' + c.name, onAmtT: (e) => setAmt(c, num(e)),
        withV: c.with || '', withAria: 'Who ' + (c.name || 'this cost') + ' is with', onWith: (e) => updCost(c.id, { with: String(e.target.value).slice(0, 60) }), showDue: ['q', 'a', 'once'].indexOf(c.freq) >= 0, dueV: c.due || '', dueAria: 'Next due date: ' + c.name, onDue: (e) => updCost(c.id, { due: e.target.value }), roAttr: c.freq === 'once' ? '' : null,
        showEvery: c.freq === 'e', everyV: String(c.every || 10), everyAria: 'Repeats every how many years: ' + c.name, onEvery: (e) => updCost(c.id, eFix(c, { every: Math.min(40, Math.max(1, Math.round(num(e)))) })),
        eNowTxt: c.eNow ? 'Starts now' : 'Starts at retirement', eNowBg: c.eNow ? '#FFC83D' : '#fff', eNowAria: 'When this starts: ' + c.name, onENow: () => updCost(c.id, eFix(c, { eNow: !c.eNow })),
        showBy: coupleOn, byLabel: byLabel(c), byAria: 'Who pays: ' + c.name, onBy: () => updCost(c.id, { by: c.by === 'a' ? 'b' : c.by === 'b' ? 'both' : 'a' }), chg: chgLabel(c), chgBg: hasChg(c) ? '#CFF5E3' : '#FFFFFF', chgAria: 'When does this change? ' + c.name, open: s.openCost === c.id, onToggle: () => this.setState({ openCost: s.openCost === c.id ? null : c.id }), hasSum: (c.steps || []).length > 0, sum: stepSum(c), flagTip: (c.steps || []).length ? 'Changes over time. ' + stepSum(c) + ' Tap to edit.' : '', flagCol: (() => { const sx = (c.steps || []).slice().sort((a, b) => a.y - b.y), lastV = sx.length ? Number(sx[sx.length - 1].v) || 0 : 0, from = Number(c.now) || 0; return lastV >= from ? '#FF8F70' : '#5CCB9A'; })(), onFlag: () => this.setState({ openRow: c.id }), steps: (c.steps || []).map((st, i) => ({ y: st.y, v: niceN(st.v / stepK(c)), yAria: 'Year the change starts: ' + c.name, vAria: 'New dollars ' + stepUnit(c) + ': ' + c.name, onY: (e) => setStep(c, i, { y: Math.round(Number(e.target.value)) || 0 }), onV: (e) => setStep(c, i, { v: num(e) * stepK(c) }), onDel: () => updCost(c.id, { steps: (c.steps || []).filter((x, k) => k !== i) }) })), noSteps: (c.steps || []).length === 0, stepLbl: stepShort(c), onAddStep: () => updCost(c.id, { steps: (c.steps || []).concat([{ y: YR0 + 1, v: c.now }]) }), rise: c.rise === null || c.rise === undefined ? '' : c.rise, riseAria: 'Yearly rise percent: ' + c.name, onRise: (e) => updCost(c.id, { rise: e.target.value === '' ? null : Number(e.target.value) }), name: c.name, now: c.freq === 'once' ? 0 : c.now, ret: retOf(c), nameAria: 'Name of this cost', nowAria: 'Today, dollars a month: ' + c.name, retAria: 'In retirement, dollars ' + (fr(c)[2] > 0 ? fr(c)[1].toLowerCase() : 'a month') + ': ' + c.name, kind: c.kind === 'nice' ? 'Nice to have' : 'Must have', kindBg: c.kind === 'nice' ? '#FFE08A' : '#CFE8FF', kindAria: 'Change type, now ' + (c.kind === 'nice' ? 'nice to have' : 'must have') + ': ' + c.name, delAria: 'Delete ' + c.name, onName: (e) => updCost(c.id, { name: e.target.value.slice(0, 80) }), onNow: (e) => setNow(c, num(e)), onRet: (e) => setRet(c, num(e)), onKind: () => { const now = Date.now(), lt = this._kt; if (lt && lt.id === c.id && now - lt.t < 400) { this._kt = null; updCost(c.id, { kind: lt.was }); this.flagCycle({ key: 'c:' + c.id, src: 'cost', title: c.name || 'Cost', why: '', perMonth: Number(c.now) || 0, retMonth: Number(c.ret) || 0, costId: c.id, cat: c.cat }); return; } this._kt = { id: c.id, t: now, was: c.kind }; updCost(c.id, { kind: c.kind === 'nice' ? 'must' : 'nice' }); },
        onKindKey: (e) => { if (e.key === 'f' || e.key === 'F') { e.preventDefault(); this.flagCycle({ key: 'c:' + c.id, src: 'cost', title: c.name || 'Cost', why: '', perMonth: Number(c.now) || 0, retMonth: Number(c.ret) || 0, costId: c.id, cat: c.cat }); } }, canDup: !c.repl && !c.ro, dupAria: 'Duplicate ' + c.name, onDup: () => { const nid = 'n' + Date.now() + Math.floor(Math.random() * 1000); setCosts((cs) => { const i = cs.findIndex((x) => x.id === c.id); if (i < 0) return cs; const cp = Object.assign({}, c, { id: nid, name: String(c.name || '') + ' (copy)' }); delete cp.repl; cs.splice(i + 1, 0, cp); return cs; }); this.setState({ openRow: nid }); }, onDelete: () => setCosts((cs) => cs.filter((x) => x.id !== c.id)) })),
        onAdd: () => { const nid = 'n' + Date.now(); fzOn(); this._fz[cat[0]].push(nid); setCosts((cs) => cs.concat([{ id: nid, cat: lens ? 'ess' : cat[0], name: 'New cost', now: 0, ret: 0, kind: 'must' }])); const go = (n) => { const l = Array.prototype.filter.call(document.querySelectorAll('input[aria-label="Name of this cost"]'), (i) => i.value === 'New cost' && i.offsetParent), i = l[l.length - 1]; if (i) { try { i.focus(); i.select(); if (i.scrollIntoView) i.scrollIntoView({ block: 'center' }); } catch (e) { /* ignore */ } } else if (n > 0) setTimeout(() => go(n - 1), 80); }; setTimeout(() => go(4), 60); }
      };
    });
    if (vehsL.length) {
      const g = costGroups.find((x) => x.catId === 'cars');
      if (g) {
        const arr = g.rows, out = arr.filter((r) => !vehIds[r.veh]);
        vehsL.forEach((a) => {
          const mine = arr.filter((r) => r.veh === a.id), mc = costs.filter((c) => c.veh === a.id);
          const addV = (label) => setCosts((cs) => cs.concat([{ id: 'n' + Date.now() + Math.floor(Math.random() * 1000), cat: 'cars', veh: a.id, name: (a.name || 'Vehicle') + ' ' + label.toLowerCase(), now: 0, ret: 0, kind: 'must' }]));
          const shut = () => this.setState({ popRow: null });
          const chips = ['Fuel', 'Insurance', 'Rego', 'Servicing', 'Tolls', 'Parking'].map((l) => ({ label: l, aria: 'Add ' + l.toLowerCase() + ' for ' + (a.name || 'this vehicle'), onClick: () => { shut(); addV(l); } }));
          if (!mc.some((c) => c.repl)) chips.push({ label: 'Replacement (every ' + (Math.round(Number(a.rep)) || 10) + ' yrs)', aria: 'Add a replacement set-aside for ' + (a.name || 'this vehicle'), onClick: () => { shut(); setCosts((cs) => cs.concat([replLine(a, a.rep || 10)])); } });
          chips.push({ label: 'A loan on it (What you owe)', aria: 'Add a vehicle loan on What you owe', onClick: () => { shut(); this.goStep(3); } });
          const vOpen = !!(s.popRow && s.popRow.k === 'v' && s.popRow.id === a.id);
          out.push({ isVeh: true, vNotKid: true, isRo: false, notRo: false, vCar: true, vHome: false, vKid: false, vKidOn: false, vNowOn: true, vRetOn: true, vAdd: true, vEditOn: false, vColsOn: false, vOpen, vAria: 'Add a cost for ' + (a.name || 'this vehicle'), onVMenu: () => this.setState({ popRow: vOpen ? null : { id: a.id, k: 'v' } }), vName: a.name || 'Vehicle', vSub: (Number(a.val) > 0 ? 'worth ' + money(a.val) : '') + ((timedLines(sh).some((L) => L.a.id === a.id)) ? ' · ' + (() => { const L = timedLines(sh).find((x) => x.a.id === a.id); return nextSwap(L.ag, L.ev).replace(', then every', ', every'); })() : ''), vNow: 'Today ' + money(mc.reduce((t, c) => t + (Number(c.now) || 0), 0)), vRet: 'Retired ' + money(mc.reduce((t, c) => t + (Number(c.ret) || 0), 0)), chips });
          mine.forEach((r) => out.push(r));
        });
        g.rows = out;
      }
    }
    {
      const g = costGroups.find((x) => x.catId === 'home');
      if (g) {
        const L0 = sh.legacy || {}, hv = Number(L0.homeV) || 0, flat = g.rows.slice(), out = [];
        const shutP = () => this.setState({ popRow: null });
        const card = (o) => Object.assign({ isVeh: true, vNotKid: true, isRo: false, notRo: false, vCar: false, vKid: false, vKidOn: false, vHome: true, vNowOn: true, vRetOn: true, vAdd: true, vEditOn: false, vColsOn: false, vOpen: false, chips: [], vCols: [] }, o);
        if (homeOnC) {
          const mc = costs.filter((c) => c.cat === 'home'), has = (re) => mc.some((c) => re.test(c.name || ''));
          const hIds = this.homeLoanIds(sh), owe = (sh.debts || []).filter((d) => hIds.indexOf(d.id) >= 0).reduce((a, d) => a + Math.max(0, Number(d.bal) || 0), 0);
          const addH = (label, freq) => setCosts((cs) => cs.concat([{ id: 'n' + Date.now() + Math.floor(Math.random() * 1000), cat: 'home', prop: 'home', name: label, now: 0, ret: 0, kind: 'must', freq: freq, amt: 0 }]));
          const PRE = [['Council rates', 'q', /rate/i], ['Home and contents insurance', 'a', /insur/i], ['Water', 'q', /water/i], ['Electricity', 'm', /electric|power/i], ['Gas', 'm', /\bgas\b/i], ['Maintenance and repairs', 'm', /maint|repair/i], ['Garden and pool', 'm', /pool|garden|lawn/i], ['Cleaning', 'm', /clean/i], ['Strata or body corporate', 'q', /strata|body corp/i], ['Renovation set-aside', 'm', /reno/i]];
          const chips = PRE.filter((p) => !has(p[2])).map((p) => ({ label: p[0], aria: 'Add ' + p[0].toLowerCase() + ' for your home', onClick: () => { shutP(); addH(p[0], p[1]); } }));
          chips.push({ label: 'A loan on it (What you owe)', aria: 'Add a home loan on What you owe', onClick: () => { shutP(); this.goStep(3); } });
          const hOpen = !!(s.popRow && s.popRow.k === 'v' && s.popRow.id === 'home');
          out.push(card({ vOpen: hOpen, vAria: 'Add a cost for your home', onVMenu: () => this.setState({ popRow: hOpen ? null : { id: 'home', k: 'v' } }), vName: 'Your home', vSub: money(hv) + ' worth' + (owe > 0 ? ' · ' + money(owe) + ' owing' : ''), vNow: 'Today ' + money(mc.reduce((a, c) => a + (Number(c.now) || 0), 0)), vRet: 'Retired ' + money(mc.reduce((a, c) => a + (Number(c.ret) || 0), 0)), chips }));
        }
        flat.forEach((r) => out.push(r));
        invRows.forEach((p) => out.push(card({ vAdd: false, vNowOn: false, vRetOn: false, vEditOn: true, vEditTxt: 'Edit', onVEdit: () => this.goStep(4), vAria: 'Edit ' + p.name, vName: p.name, vSub: p.sub, vColsOn: true, vCols: p.cols.map((c) => ({ l: c.l, v: c.v, vCol: c.bad ? '#C23A26' : '#1B2340' })) })));
        g.rows = out;
      }
    }
    if (kidsL.length) {
      const g = costGroups.find((x) => x.catId === 'kids');
      if (g) {
        const L0 = sh.legacy || {}, shared = g.rows.filter((r) => !r.kid), out = shared.slice();
        const saveKid = (id, patch) => this.updSh({ legacy: Object.assign({}, L0, { kids: kidsL.map((x) => (x.id === id ? Object.assign({}, x, patch) : x)) }) });
        const PRE = [['School fees', 'a', 18, 'must', /school fee/i], ['Uniforms and books', 'a', 18, 'must', /uniform|book/i], ['Before and after-school care', 'm', 12, 'must', /care/i], ['Childcare', 'm', 5, 'must', /childcare|daycare/i], ['Clothing', 'm', 18, 'must', /cloth/i], ['Medical and dental', 'm', 18, 'must', /medical|dental/i], ['Sport', 'm', 18, 'nice', /sport|soccer|swim|footy|netball/i], ['Music and lessons', 'm', 18, 'nice', /music|lesson|drum|guitar|piano/i], ['Tutoring', 'm', 18, 'nice', /tutor/i], ['Phone and tech', 'm', 18, 'nice', /phone|tech/i], ['Camps and excursions', 'a', 18, 'nice', /camp|excursion/i], ['Uni, TAFE or apprenticeship', 'a', 22, 'must', /uni|tafe|apprentice/i]];
        kidsL.forEach((k) => {
          const mine = g.rows.filter((r) => r.kid === k.id), mc = costs.filter((c) => kidOf(c) === k.id), nm = k.name || 'Child';
          const age = k.age === undefined || k.age === null || k.age === '' || !isFinite(Number(k.age)) ? null : Math.max(0, Math.round(Number(k.age)));
          const has = (re) => mc.some((c) => re.test(c.name || ''));
          const addK = (p) => { const endY = age === null ? null : yr0 + Math.max(1, p[2] - age); setCosts((cs) => cs.concat([Object.assign({ id: 'n' + Date.now() + Math.floor(Math.random() * 1000), cat: 'kids', kid: k.id, name: p[0] + ' - ' + nm, now: 0, ret: 0, kind: p[3], freq: p[1], amt: 0 }, endY ? { steps: [{ y: endY, v: 0 }] } : {})])); };
          const shutK = () => this.setState({ popRow: null });
          const chips = PRE.filter((p) => !has(p[4]) && (age === null || age < p[2])).map((p) => ({ label: p[0], aria: 'Add ' + p[0].toLowerCase() + ' for ' + nm, onClick: () => { shutK(); addK(p); } }));
          const kOpen = !!(s.popRow && s.popRow.k === 'v' && s.popRow.id === 'kid-' + k.id);
          out.push({ isVeh: true, isRo: false, notRo: false, vCar: false, vHome: false, vKid: true, vKidOn: false, vNotKid: false, kEdit: this.state.kidEdit === k.id, kNotEdit: this.state.kidEdit !== k.id, onKEdit: () => this.setState({ kidEdit: k.id }), onKDone: () => this.setState({ kidEdit: null }), kEditAria: 'Rename ' + nm, vNowOn: true, vRetOn: true, vAdd: true, vEditOn: false, vColsOn: false, vCols: [], vOpen: kOpen, vAria: 'Add a cost for ' + nm, onVMenu: () => this.setState({ popRow: kOpen ? null : { id: 'kid-' + k.id, k: 'v' } }), vName: nm, vSub: age === null ? 'Add an age and new costs stop on their own' : 'Age ' + age, vNow: 'Today ' + money(mc.reduce((a, c) => a + (Number(c.now) || 0), 0)), vRet: 'Retired ' + money(mc.reduce((a, c) => a + (Number(c.ret) || 0), 0)), chips, kName: k.name || '', kNameAria: 'Name of child ' + nm, onKName: (e) => saveKid(k.id, { name: String(e.target.value).slice(0, 40) }), kAge: age === null ? '' : age, kAgeAria: 'Age of ' + nm, onKAge: (e) => { const v = String(e.target.value).trim(); saveKid(k.id, { age: v === '' ? undefined : Math.max(0, Math.min(40, Math.round(Number(v) || 0))) }); }, kHint: 'Also used for your estate plan (step 10).' });
          mine.forEach((r) => out.push(r));
        });
        g.rows = out;
      }
    }
    const nowMo = costs.reduce((a, c) => a + c.now, 0), retMoRaw = costs.reduce((a, c) => a + c.ret, 0);
    const retYrTrim = tiers.mine, retYrRaw = retMoRaw * 12;
    const baseSp = retYrTrim;
    const needBase = baseSp > 0 ? r.needFor(baseSp) : 0;
    { const mx = Math.max(1, ...costGroups.map((g) => Math.max(g.nowN, g.retN))), w = (v) => v > 0 ? Math.max(3, Math.round(100 * v / mx)) + '%' : '0%'; costGroups.forEach((g) => { g.dMustW = w(g.mustN); g.dNiceW = w(g.nowN - g.mustN) ; g.dRetW = w(g.retN); g.dTip = 'Now ' + money(g.nowN) + ' a month (must ' + money(g.mustN) + ', nice ' + money(g.nowN - g.mustN) + ') · In retirement ' + money(g.retN) + ' a month'; }); }
    costGroups.forEach((g) => { let done = false; g.rows.forEach((r) => { r.hdrBefore = false; if (!done && !r.isVeh && g.showHdr) { r.hdrBefore = true; done = true; } }); });
    const cutOf = (id) => { const v = (s.ideaCut || {})[id]; return v === undefined || v === null ? 50 : Number(v); };
    const trimItems = costs.filter((c) => c.ret > 0).map((c) => ({ c, yr: c.ret * 12 * (1 - (c.kind === 'nice' ? act.trimNice : act.trimMust) / 100) })).filter((x) => x.yr > 0).sort((a, b) => b.yr - a.yr).slice(0, 6).map((x) => {
      const pct = cutOf(x.c.id), saveYr = x.yr * pct / 100, drop = pct > 0 && baseSp > 0 ? needBase - r.needFor(Math.max(0, baseSp - saveYr)) : 0, kindTxt = x.c.kind === 'nice' ? 'Nice to have' : 'Must have';
      return {
        name: x.c.name, kind: kindTxt, pct, pctTxt: pct + '%', sid: 'cut-' + x.c.id,
        text: 'Halve it: saves ' + money(x.yr / 2) + ' a year in retirement and the pot you need falls by about ' + short(needBase - r.needFor(baseSp - x.yr / 2)) + '.',
        eff: pct === 0 ? 'Drag to see what cutting it would do. Now ' + money(x.yr) + ' a year in retirement.' : 'Saves ' + money(saveYr) + ' a year in retirement, so the pot you need falls by about ' + short(drop) + '.',
        onCut: (e) => this.setState({ ideaCut: Object.assign({}, s.ideaCut || {}, { [x.c.id]: Number(e.target.value) }) }),
        onApply: () => {
          const was = Number(x.c.ret) || 0, now = r2(was * (1 - pct / 100));
          if (pct <= 0) { this.setState({ trimMsg: 'Drag the slider first, then apply.', trimUndo: null }); return; }
          updCost(x.c.id, { ret: now });
          this.setState({ ideaCut: Object.assign({}, s.ideaCut || {}, { [x.c.id]: 50 }), trimMsg: x.c.name + ' cut by ' + pct + '%. Retirement cost is now ' + money(now) + ' a month.', trimUndo: { id: x.c.id, ret: was } });
        },
        onTest: () => {
          if (pct <= 0) { this.setState({ trimMsg: 'Drag the slider first, then test it.', trimUndo: null }); return; }
          this.askScen('Cut ' + x.c.name + ' ' + pct + '%', [{ id: 'm' + Date.now() + 't', type: 'cost', on: true, cat: x.c.cat, line: x.c.id, pct, from: new Date().getFullYear() }]);
        }
      };
    });
    const trimSave = costs.filter((c) => c.ret > 0).reduce((t, c) => t + c.ret * 12 * ((c.kind === 'nice' ? act.trimNice : act.trimMust) / 100), 0);
    const trimLive = trimSave > 0 && baseSp > 0 ? 'These trims save ' + money(trimSave) + ' a year in retirement, and the pot you need falls by about ' + short(r.needFor(baseSp + trimSave) - needBase) + '.' : 'Drag a slider to see what trimming would do. It shows here straight away.';
    const sliders6 = [
      mkSl('trimNice', 'trimNice', 'Trim all your nice-to-haves by', 0, 100, 5, (n) => n + '%', 'Applies to every line marked "Nice to have", in retirement.', act),
      mkSl('trimMust', 'trimMust', 'Trim your must-haves by', 0, 30, 5, (n) => n + '%', 'Shop around on insurance, phone, power and so on.', act)
    ];
    const useMine = () => this.updSc({ tier: 'mine' });

    // Working years: money in vs money out, year by year
    const cf = r.cf, nY = Math.max(1, Math.min(35, r.ra - sh.age));
    const takeMo = cf.takeYr / 12, saveMo = act.extra * 52 / 12;
    const cfRows = [];
    for (let t = 0; t < nY; t++) { const sp = cf.spendAt(t); cfRows.push({ t, y: cf.YR0 + t, sp, left: takeMo - sp - saveMo }); }
    const cfMax = Math.max(1, takeMo, ...cfRows.map((x) => x.sp + saveMo)) * 1.08;
    const cfBars = cfRows.map((x) => ({ tot: Math.max(1, (x.sp + saveMo) / cfMax * 100), spPct: (x.sp + saveMo) > 0 ? x.sp / (x.sp + saveMo) * 100 : 100, color: x.left < 0 ? '#C23A26' : '#1B2340', tip: x.y + ': costs ' + money(x.sp) + ' a month' + (saveMo > 0 ? ', saving ' + money(saveMo) : '') + ', ' + (x.left < 0 ? 'short by ' + money(-x.left) : money(x.left) + ' spare') }));
    const cfShort = cfRows.filter((x) => x.left < 0), cfTight = cfRows.reduce((m, x) => x.left < m.left ? x : m, cfRows[0]);
    const cfVerdict = cfShort.length
      ? 'From ' + cfShort[0].y + ' to ' + cfShort[cfShort.length - 1].y + ' your costs' + (saveMo > 0 ? ' and top-up' : '') + ' are more than your take-home pay, by up to ' + money(-cfTight.left) + ' a month in ' + cfTight.y + '. The plan pays that gap out of your savings, and the results above already include it.'
      : 'You are never short. Your tightest year is ' + cfTight.y + ', with about ' + money(cfTight.left) + ' a month spare.';
    const cfPeak = cfRows.reduce((m, x) => x.sp > m.sp ? x : m, cfRows[0]);

    // Side by side for partners
    const sy = Math.max(0, Math.min(s.sbsYear || 0, nY - 1)), spl = cf.spendSplit(sy);
    const gA = sh.salary, gB = coupleOn ? (sh.salary2 || 0) : 0;
    const lA = cf.tMe / 12 - spl.a, lB = cf.tB / 12 - spl.b, lT = lA + lB;
    const col = (n) => n < 0 ? '#C23A26' : '#17795A';
    const sbsRows = [
      { label: 'Pay before tax', a: money(gA / 12), b: coupleOn ? money(gB / 12) : '', t: money((gA + gB) / 12), ac: '#1B2340', bc: '#1B2340', tc: '#1B2340', bg: '#FFFFFF' },
      { label: 'Tax and other deductions', a: money(gA / 12 - cf.tMe / 12), b: coupleOn ? money(gB / 12 - cf.tB / 12) : '', t: money((gA + gB) / 12 - cf.takeYr / 12), ac: '#3A4266', bc: '#3A4266', tc: '#3A4266', bg: '#FFFFFF' },
      { label: 'Take-home pay', a: money(cf.tMe / 12), b: coupleOn ? money(cf.tB / 12) : '', t: money(cf.takeYr / 12), ac: '#1B2340', bc: '#1B2340', tc: '#1B2340', bg: '#E6F4EC' },
      { label: 'Costs they pay', a: money(spl.a), b: coupleOn ? money(spl.b) : '', t: money(spl.a + spl.b), ac: '#1B2340', bc: '#1B2340', tc: '#1B2340', bg: '#FFFFFF' },
      { label: 'Left over', a: money(lA), b: coupleOn ? money(lB) : '', t: money(lT), ac: col(lA), bc: col(lB), tc: col(lT), bg: '#FFF1C9' }
    ];
    const sbsPeakNote = 'Costs shown are for ' + (cf.YR0 + sy) + ', in today\'s dollars, before your weekly top-up and any extra loan payments. A cost marked Both is split 50/50.';
    const inh = sh.inherit || [];
    const setInh = (fn) => this.updSh({ inherit: fn(inh) });
    const updInh = (id, patch) => setInh((l) => l.map((x) => x.id === id ? Object.assign({}, x, patch) : x));
    const setCurInh = (x, code) => { if (code === 'AUD') { updInh(x.id, { cur: undefined, famt: undefined }); return; } const rate = fxRate(sh, code); updInh(x.id, { cur: code, famt: rate > 0 ? Math.round((Number(x.amount) || 0) / rate) : 0 }); this.fxRefresh([code], false, true); };
    const setFxInh = (x, v) => updInh(x.id, { famt: v, amount: Math.round(v * fxRate(sh, x.cur)) });
    const inhNet = (x) => (x.amount || 0) / Math.max(1, x.split || 1) * (x.sure === undefined || x.sure === null ? 100 : x.sure) / 100;
    const inhRows = inh.map((x) => {
      const hasAge = x.fromAge > 0, mode = x.timing || (hasAge ? 'exp' : 'year'), yr = this.inhYear(x);
      const timeOpts = [['exp', 'Expected'], ['early', 'Earlier'], ['late', 'Later'], ['year', 'Pick a year']].filter((t) => hasAge || t[0] === 'year').map((t) => ({ label: t[1], pressed: mode === t[0], bg: mode === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updInh(x.id, { timing: t[0] }) }));
      const sexOpts = [['f', 'Female table'], ['m', 'Male table']].map((t) => ({ label: t[1], pressed: (x.sex || 'f') === t[0], bg: (x.sex || 'f') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updInh(x.id, { sex: t[0] }) }));
      const summary = money(inhNet(x)) + ' counts in ' + yr + '  ·  you will be ' + (sh.age + yr - YR0) + (hasAge ? ', they will be ' + (Math.round(x.fromAge) + yr - YR0) : '') + (hasAge ? '  ·  range ' + this.inhYear(x, 'early') + ' to ' + this.inhYear(x, 'late') : '');
      const isF = !!(x.cur && x.cur !== 'AUD'), fxR = isF ? fxRate(sh, x.cur) : 1, fxF = isF ? (sh.fx || {})[x.cur] : null;
      return { name: x.name, amount: x.amount, amtV: isF ? (x.famt || '') : x.amount, amtCls: isF ? '' : 'mny', curCur: x.cur || 'AUD', curAria: 'Currency for ' + x.name, curOpts: FXC.map((k) => ({ v: k[0], label: k[0], sel: (x.cur || 'AUD') === k[0] })), onCur: (e) => setCurInh(x, e.target.value), fxDisp: isF ? 'flex' : 'none', fxNote: isF ? '= ' + money(x.amount || 0) + ' at 1 ' + x.cur + ' = A$' + fxR.toFixed(4) + (fxF && fxF.d ? ' (' + fxF.d + ')' : ' (rough rate)') : '', onFxRefresh: () => this.fxRefresh([x.cur], false, true), yearDisp: mode === 'year' ? 'flex' : 'none', split: x.split || 1, year: x.year || '', fromAge: x.fromAge || '', sure: x.sure === undefined || x.sure === null ? 100 : x.sure, timeOpts, sexOpts, showAge: hasAge || true, showYear: mode === 'year', summary,
        nameAria: 'Name of this inheritance', amtAria: 'Total amount in today\'s dollars: ' + x.name, splitAria: 'Shared between how many people: ' + x.name, ageAria: 'Their age now: ' + x.name, yearAria: 'Year you expect it: ' + x.name, sureAria: 'How sure, percent: ' + x.name, delAria: 'Delete ' + x.name,
        onName: (e) => updInh(x.id, { name: e.target.value.slice(0, 60) }), onAmt: (e) => isF ? setFxInh(x, num(e)) : updInh(x.id, { amount: num(e) }), onSplit: (e) => updInh(x.id, { split: Math.max(1, Math.round(num(e))) }), onAge: (e) => updInh(x.id, { fromAge: Math.min(110, Math.round(num(e))) }), onYear: (e) => updInh(x.id, { year: Math.round(Number(e.target.value)) || 0 }), onSure: (e) => updInh(x.id, { sure: Math.min(100, num(e)) }), onDel: () => setInh((l) => l.filter((y) => y.id !== x.id)) };
    });
    const inhExpected = inh.reduce((a, x) => a + inhNet(x), 0);
    const noInh = inh.length ? this.calc(Object.assign({}, sh, { inherit: [] }), act, false, true) : r;
    const eaOf = (c) => c.earliest === null ? 'not by 75' : 'age ' + c.earliest;

    // What-if changes: switchable cards, each with its own effect
    const mods = act.mods || [];
    const setMods = (fn) => this.updSc({ mods: fn(mods) });
    const updMod = (id, patch) => setMods((l) => l.map((m) => m.id === id ? Object.assign({}, m, patch) : m));
    const nS = (e) => { const v = Number(String(e.target.value).replace(/[^0-9.\-]/g, '')); return isFinite(v) ? v : 0; };
    const MCATS = [['all', 'All costs']].concat(this.catsOf(sh).map((c) => [c.id, c.name]));
    const retYr = YR0 + Math.max(act.retire, sh.age) - sh.age;
    const chip = (label, on, fn) => ({ label, pressed: on, bg: on ? '#FFC83D' : '#FFFFFF', onClick: fn });
    const withMod = (id, on) => Object.assign({}, act, { mods: mods.map((m) => m.id === id ? Object.assign({}, m, { on }) : m) });
    const yrsTxt = (d) => d + (d === 1 ? ' year ' : ' years ');
    const effOf = (m) => {
      const a = this.calcC(sh, withMod(m.id, true), false, true), b = this.calcC(sh, withMod(m.id, false), false, true);
      const ea = a.earliest, eb = b.earliest; let t;
      if (ea !== null && eb !== null && ea !== eb) t = 'retire ' + yrsTxt(Math.abs(eb - ea)) + (ea < eb ? 'sooner' : 'later');
      else if (ea !== null && eb === null) t = 'makes retiring at ' + ea + ' possible';
      else if (ea === null && eb !== null) t = 'puts every retirement age out of reach';
      else t = 'no change to your earliest age';
      if (a.needA < 8.9e6 && b.needA < 8.9e6) { const dc = (a.have - a.needA) - (b.have - b.needA); if (Math.abs(dc) >= 1000) t += ', ' + (dc >= 0 ? '+' : '−') + short(Math.abs(dc)) + ' ahead at ' + a.ra; }
      return (m.on !== false ? 'This change alone: ' : 'If you switch it on: ') + t;
    };
    const homeDebt = (sh.debts || []).find((d) => /home|mortgage/i.test(d.name || '')) || (sh.debts || [])[0];
    const balAfter = (d, months) => { let B = d.bal || 0; const i = (d.rate || 0) / 1200; for (let k = 0; k < months && B > 0; k++) B = Math.max(0, B * (1 + i) - (d.pay || 0)); return B; };
    const modCards = mods.map((m) => {
      const on = m.on !== false;
      const o = { on, bg: on ? '#FFFFFF' : '#EFE9D8', swText: on ? 'ON' : 'OFF', swBg: on ? '#7ED9B5' : '#FFFFFF', swAria: (on ? 'Switch off this change' : 'Switch on this change'), delAria: 'Remove this change',
        onToggle: () => updMod(m.id, { on: !on }), onDel: () => setMods((l) => l.filter((x) => x.id !== m.id)),
        isInh: m.type === 'inh', isCost: m.type === 'cost', isMove: m.type === 'move', isWork: m.type === 'work', isCrash: m.type === 'crash', crashPctOpts: [], crashYearOpts: [], crashRecOpts: [], daysV: '', workFrom: '', workTo: '', whoOpts: [], dayOpts: [], title: '', summary: '', inhOpts: [], timeOpts: [], catOpts: [], lineOpts: [], debtOpts: [], hasLines: false,
        pct: '', from: '', y: '', sale: '', sellPct: '', buy: '', delta: '', isProp: false, isSpend: false, isRate: false, isFam: false, famRows: [], famLoanOpts: [], famWho: '', famAmt: '', famRate: '', famNote: '', isSuper: false, loanOpts: [], drop: '', superAmt: '', payTaxV: '', conTaxV: '', propOpts: [], showPropFields: false, pv: '', loanV: '', yieldV: '', growV: '', name: '', amt: '', monthly: '', showSaveHint: false, onSave: () => this.updSh({ saveLeft: 50 }), effect: effOf(m) };
      if (m.type === 'inh') {
        const items = sh.inherit || [], offm = m.off || {};
        o.title = 'Inheritance';
        const allOff = {}; items.forEach((x) => { allOff[x.id] = true; });
        o.inhOpts = m.all ? [chip('All left out (tap to choose which)', true, () => updMod(m.id, { all: false, off: allOff }))] : items.map((x) => chip(x.name + (offm[x.id] ? ' · left out' : ' · counted'), !offm[x.id], () => updMod(m.id, { off: Object.assign({}, offm, { [x.id]: !offm[x.id] }) })));
        o.timeOpts = [['keep', 'As planned'], ['early', 'Earlier'], ['exp', 'Expected'], ['late', 'Later']].map((t) => chip(t[1], (m.timing || 'keep') === t[0], () => updMod(m.id, { timing: t[0] })));
        const left = items.filter((x) => offm[x.id]).length;
        o.summary = m.all ? 'All inheritance is left out, including any you add later. Everything else follows the baseline.' : items.length ? (items.length - left) + ' counted, ' + left + ' left out. Tap a name to leave it out of this what-if.' : 'You have no inheritances yet. Add them in the Expected inheritance section.';
      } else if (m.type === 'cost') {
        const cat = m.cat || 'all', lines = (sh.costs || []).filter((c) => c.cat === cat), p = Number(m.pct) || 0;
        const cn = (MCATS.find((c) => c[0] === cat) || ['', 'Costs'])[1], ln = (lines.find((c) => c.id === m.line) || {}).name;
        o.title = 'Cost change'; o.pct = m.pct; o.from = m.from; o.hasLines = cat !== 'all';
        o.catOpts = MCATS.map((c) => chip(c[1], cat === c[0], () => updMod(m.id, { cat: c[0], line: '' })));
        o.lineOpts = cat === 'all' ? [] : [chip('Whole group', !m.line, () => updMod(m.id, { line: '' }))].concat(lines.map((c) => chip(c.name, m.line === c.id, () => updMod(m.id, { line: c.id }))));
        o.summary = (cat === 'all' ? 'All costs' : cn + (ln ? ' › ' + ln : '')) + (p >= 0 ? ' ' + p + '% cheaper' : ' ' + (-p) + '% dearer') + ' from ' + (Number(m.from) || YR0) + '.';
        o.showSaveHint = on && (sh.saveLeft || 0) === 0 && (Number(m.from) || YR0) < retYr;
      } else if (m.type === 'move') {
        const dbt = (sh.debts || []).find((d) => d.id === m.payoff), yv = Math.round(Number(m.y) || YR0), yrs = Math.max(0, yv - YR0);
        const owing = dbt ? balAfter(dbt, yrs * 12) : 0, owingR = owing / Math.pow(1 + sh.inf / 100, yrs);
        const net = (Number(m.sale) || 0) * (1 - (Number(m.sellPct) || 0) / 100) - (Number(m.buy) || 0) - owingR, dl = Number(m.delta) || 0;
        o.title = 'Move or downsize'; o.y = m.y; o.sale = m.sale; o.sellPct = m.sellPct; o.buy = m.buy; o.delta = m.delta;
        o.debtOpts = [chip('No loan to clear', !m.payoff, () => updMod(m.id, { payoff: '' }))].concat((sh.debts || []).map((d) => chip(d.name, m.payoff === d.id, () => updMod(m.id, { payoff: d.id }))));
        o.summary = 'In ' + yv + ' (you would be ' + (sh.age + yrs) + '): sell for ' + money(m.sale || 0) + ' less ' + (m.sellPct || 0) + '% selling costs, buy for ' + money(m.buy || 0) + (dbt ? ', and clear the ' + dbt.name + ' (about ' + money(owing) + ' still owing then, worked out from your repayments of principal plus interest)' : '') + '. That frees about ' + money(net) + ' in today\'s dollars, and running costs ' + (dl < 0 ? money(-dl) + ' a month cheaper' : dl > 0 ? money(dl) + ' a month dearer' : 'stay the same') + '.';
      }
      if (m.type === 'prop') {
        const pmode = m.mode === 'remove' ? 'remove' : m.mode === 'sell' ? 'sell' : 'add', add = pmode === 'add';
        const owned = Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ id: 'p1', name: 'Investment property', pv: sh.pv, loan: sh.loan }] : []);
        const spc = isFinite(Number(m.sellPct)) && m.sellPct !== '' && m.sellPct !== undefined ? Number(m.sellPct) : 3;
        o.isProp = true; o.title = pmode === 'sell' ? 'Sell an investment property' : 'Investment property'; o.showPropFields = add; o.pv = m.pv; o.loanV = m.loan; o.yieldV = m.propY; o.growV = m.propG; o.showSell = pmode === 'sell'; o.sellPctV = spc; o.sellY = Number(m.y) || (YR0 + 1); o.onSellY = (e) => updMod(m.id, { y: Math.max(YR0 + 1, Math.min(YR0 + 60, Math.round(nS(e)))) }); o.sellCb = m.cb !== undefined && m.cb !== '' ? m.cb : ''; o.onSellCb = (e) => updMod(m.id, { cb: Math.max(0, nS(e)) }); o.sellTax = m.tax !== undefined && m.tax !== '' ? m.tax : 30; o.onSellTax = (e) => updMod(m.id, { tax: Math.max(0, Math.min(60, nS(e))) });
        o.ruleOpts = [chip('50% discount (today)', m.cgtRule !== 'new', () => updMod(m.id, { cgtRule: 'old' })), chip('Indexed, 30% minimum (from July 2027)', m.cgtRule === 'new', () => updMod(m.id, { cgtRule: 'new' }))]; o.onSellPct = (e) => updMod(m.id, { sellPct: Math.max(0, Math.min(10, nS(e))) });
        o.propOpts = [chip(sh.hasProp ? 'Take them all out' : 'Take it out', pmode === 'remove', () => updMod(m.id, { mode: 'remove' }))].concat(owned.map((p) => chip('Sell: ' + (p.name || 'Property'), pmode === 'sell' && m.propId === p.id, () => updMod(m.id, { mode: 'sell', propId: p.id, sellPct: spc })))).concat([chip('Add one', add, () => updMod(m.id, { mode: 'add', pv: m.pv || 700000, loan: m.loan || 350000, propY: isFinite(Number(m.propY)) ? m.propY : 3, propG: isFinite(Number(m.propG)) ? m.propG : 4.5 }))]);
        const ps0 = owned.find((p) => p.id === m.propId);
        o.summary = pmode === 'sell' ? (ps0 ? (() => { const q = this.soldSim({ t: Math.max(1, Math.round(o.sellY - YR0)), pv: Number(ps0.pv) || 0, loan: Math.min(Number(ps0.loan) || 0, Number(ps0.pv) || 0), propY: isFinite(Number(ps0.propY)) ? Number(ps0.propY) : sh.propY, propG: isFinite(Number(ps0.propG)) ? Number(ps0.propG) : sh.propG, sellPct: spc, cb: m.cb, tax: m.tax, rule: m.cgtRule }, sh), sl = q.sale; return (ps0.name || 'Property') + ' is sold in ' + o.sellY + ' and its rent carries on until then. In today\'s money it sells for about ' + money(sl.price) + '. After ' + money(sl.costs) + ' selling costs, ' + money(sl.loan) + ' of loan and ' + money(sl.cgt) + ' capital gains tax you keep about ' + money(sl.net) + (m.cb === undefined || m.cb === '' ? '. Put in what you paid for it so the tax is right (until then it assumes 60% of today\'s value).' : '.'); })() : 'Pick which property to sell.') : add ? (sh.hasProp ? 'On top of what you already own: one more worth ' : 'As if you owned one today: worth ') + money(m.pv || 0) + ', with ' + money(m.loan || 0) + ' owing. Its rent helps pay your bills and it counts for the Age Pension.' : (sh.hasProp ? 'Your investment property is taken out of this scenario.' : 'You have no investment property in the baseline, so this changes nothing.');
      } else if (m.type === 'deal') {
        const dd0 = (sh.deals || []).find((x) => x.id === m.dealId), dd = dd0 || m.deal;
        o.isDeal = !m.life; o.isLife = !!m.life; { const ld = m.deal || {}, setLd = (f, v) => updMod(m.id, { deal: Object.assign({}, m.deal || {}, { [f]: v }) }); o.lifeP = ld.price; o.lifeDep = ld.dep; o.lifeRun = ld.cOther; o.lifeG = ld.growth; o.lifeRate = ld.rate; o.lifeIn = ld.buyIn; o.lifeLive = ld.live || ''; o.onLifeLive = (e) => setLd('live', Math.max(0, Math.min(40, Math.round(nS(e))))); o.onLifeP = (e) => setLd('price', nS(e)); o.onLifeDep = (e) => setLd('dep', Math.max(0, Math.min(100, nS(e)))); o.onLifeRun = (e) => setLd('cOther', Math.max(0, nS(e))); o.onLifeG = (e) => setLd('growth', nS(e)); o.onLifeRate = (e) => setLd('rate', Math.max(0, Math.min(20, nS(e)))); o.onLifeIn = (e) => setLd('buyIn', Math.max(0, Math.min(15, Math.round(nS(e))))); o.onLifeName = (e) => setLd('name', String(e.target.value).slice(0, 40)); o.lifeName = ld.name; }
        o.dealOpts = (sh.deals || []).map((d) => chip(d.name || 'Idea', m.dealId === d.id, () => updMod(m.id, { dealId: d.id, deal: Object.assign({}, d) }))); o.hasDealOpts = o.dealOpts.length > 1; o.onDealGo = () => this.goStep(4);
        o.title = 'Buy a property: ' + (dd ? dd.name : 'one of your ideas'); o.summary = dd ? dd.name + ': ' + money(dd.price || 0) + ' in ' + (YR0 + Math.round(Number(dd.buyIn) || 0)) + ', ' + (Number(dd.dep) || 0) + '% deposit, rent ' + money(dd.rent || 0) + ' a week, loan at ' + (Number(dd.rate) || 0) + '%. ' + (dd0 ? 'Change its details in the Investment property section.' : 'It was removed from your baseline ideas, so this scenario keeps its own copy.') : 'That purchase idea has been deleted.';
        if (m.life && dd) { o.title = 'Lifestyle or rural property'; o.hasDealOpts = false; o.summary = money(dd.price || 0) + ' in ' + (YR0 + Math.round(Number(dd.buyIn) || 0)) + ', ' + (Number(dd.dep) || 0) + '% deposit (' + money((Number(dd.price) || 0) * (Number(dd.dep) || 0) / 100) + '), loan at ' + (Number(dd.rate) || 0) + '% interest only, plus ' + (Number(dd.buyCostPct) || 0) + '% buying costs. No rent comes in and running costs are about ' + money(dd.cOther || 0) + ' a year, with no tax deduction. Growth ' + (Number(dd.growth) || 0) + '% a year before inflation. Stamp duty and land tax vary by state, so adjust the buying costs and running costs to suit.'; }
      } else if (m.type === 'spend') {
        o.isSpend = true; o.title = 'Extra spend'; o.name = m.name; o.amt = m.amt; o.y = m.y; o.monthly = m.monthly;
        o.summary = (m.name || 'Extra spend') + ': ' + money(m.amt || 0) + ' once in ' + (Number(m.y) || YR0) + (Number(m.monthly) ? ', then ' + money(m.monthly) + ' a month more' : '') + '. Use a minus for a saving.';
      } else if (m.type === 'rate') {
        const dbr = (sh.debts || []).find((d) => d.id === m.loan);
        o.title = 'Cheaper loan rate'; o.isRate = true; o.drop = m.drop; o.loanOpts = [chip('All loans', !m.loan, () => updMod(m.id, { loan: '' }))].concat((sh.debts || []).map((d) => chip((d.name || 'Loan') + ' ' + (Number(d.rate) || 0) + '%', m.loan === d.id, () => updMod(m.id, { loan: d.id })))); o.summary = (dbr ? dbr.name : 'Every loan') + ': ' + (Number(m.drop) || 0) + '% a year lower, with the same repayments, so it clears sooner and costs less interest.';
      } else if (m.type === 'famloan') {
        const tg = (sh.debts || []).find((d) => d.id === m.loan), fx = tg ? famSwapNums(tg, m.amt, m.rate) : null;
        o.title = 'Borrow from family'; o.isFam = true; o.famWho = m.who || ''; o.famAmt = m.amt; o.famRate = m.rate;
        o.famLoanOpts = (sh.debts || []).filter((d) => !isNov(d) && loanType(d) === 'pi' && (Number(d.bal) || 0) > 0 && !isFamLoan(d)).map((d) => chip((d.name || 'Loan') + ' ' + (Number(d.rate) || 0) + '%', m.loan === d.id, () => updMod(m.id, { loan: d.id })));
        if (!fx || fx.amt <= 0) o.summary = 'Pick the bank loan you would pay down, and how much you would borrow.';
        else {
          const mT = (n) => n < 1 ? 'straight away' : n < 12 ? n + (n === 1 ? ' month' : ' months') : Math.floor(n / 12) + (Math.floor(n / 12) === 1 ? ' year' : ' years') + (n % 12 ? ' ' + (n % 12) + ' mo' : ''), bn = tg.name || 'Bank loan', fn = m.who || 'Family', gap = fx.amt * (fx.rate - fx.fr) / 100, G = '#0F6B43', Rd = '#C4301B', N = '#1B2340';
          const row = (l, a, b, c) => ({ l, a, b, c, bg: '#FFFFFF' });
          o.famRows = [
            row(bn + ' you owe', money(fx.bal), money(fx.bal - fx.amt), G),
            row(bn + ' cleared in', fx.a.never ? 'never' : mT(fx.a.m), fx.b.never ? 'never' : mT(fx.b.m), G),
            row('Interest paid to the bank', money(fx.a.int), money(fx.b.int), G),
            row('Interest paid to ' + fn, '$0', money(fx.fi * 12) + ' a year', Rd),
            row('All interest, bank and family, over the next ' + mT(fx.T), money(fx.a.int), money(fx.b.int + fx.famInt), (fx.b.int + fx.famInt) <= fx.a.int ? G : Rd),
            row('Still owed after ' + mT(fx.T), '$0', money(fx.amt) + ', never paid back', Rd),
            row('Total repayments each month', money(fx.pay), money(fx.pay) + ' (' + money(fx.bankPay) + ' to the bank, ' + money(fx.fi) + ' to ' + fn + ')', N),
            row('Cash freed up each month once the bank loan is gone', '$0', money(fx.freed), G)
          ].map((r, i) => Object.assign(r, { bg: i % 2 ? '#FFFBF1' : '#FFFFFF' }));
          o.summary = 'Borrowing ' + short(fx.amt) + ' at ' + fx.fr + '% instead of ' + fx.rate + '% ' + (gap >= 0 ? 'saves ' + money(gap) + ' a year in interest' : 'costs ' + money(-gap) + ' a year more in interest') + ' while you owe it. Your ' + bn + ' is cleared ' + (fx.b.never ? 'never' : fx.b.m < 1 ? 'straight away' : 'in ' + mT(fx.b.m)) + ' instead of ' + (fx.a.never ? 'never' : mT(fx.a.m)) + '. The catch:' + fn + ' is never paid back, so you keep paying ' + money(fx.fi * 12) + ' a year and still owe ' + short(fx.amt) + '.';
          o.famNote = fx.allOk ? 'For reference, if you also used the freed-up money to pay ' + fn + ' back, everything would be gone in ' + mT(fx.allM) + ' with ' + money(fx.allInt) + ' of interest in total, against ' + money(fx.a.int) + ' if you do nothing.' : '';
        }
      } else if (m.type === 'payx') {
        o.title = 'Extra loan repayments'; o.summary = money(Number(m.amt) || 0) + ' a month extra on your loans, highest interest rate first, until each clears. It comes out of your take-home pay.';
      } else if (m.type === 'invest') {
        o.title = 'Invest in shares'; o.summary = [(Number(m.amt) > 0 ? money(m.amt) + ' moved from savings into shares now' : ''), (Number(m.monthly) > 0 ? money(m.monthly) + ' a month more into shares until you stop work. It comes out of your take-home pay' : '')].filter(Boolean).join('. ') + '.';
      } else if (m.type === 'crash') {
        const cp = Number(m.pct) || 30, cyr = Math.round(Number(m.year) || 0), crc = Math.round(Number(m.rec) || 0);
        o.title = 'Market crash'; o.crashPctOpts = [20, 30, 40, 50].map((v) => chip(v + '%', cp === v, () => updMod(m.id, { pct: v }))); o.crashYearOpts = [[0, 'Day one'], [2, '2 years in'], [5, '5 years in'], [10, '10 years in']].map((v) => chip(v[1], cyr === v[0], () => updMod(m.id, { year: v[0] }))); o.crashRecOpts = [[0, 'Never'], [3, '3 years'], [5, '5 years'], [8, '8 years']].map((v) => chip(v[1], crc === v[0], () => updMod(m.id, { rec: v[0] })));
        o.summary = 'Shares and super fall ' + cp + (cyr === 0 ? ' per cent in your first year of retirement' : ' per cent ' + cyr + ' years after you retire') + (crc > 0 ? ', then recover over ' + crc + ' years.' : ' and never recover.') + ' Savings in the bank and your home do not fall in the model.';
      } else if (m.type === 'trim') {
        o.title = 'Trim costs'; o.isTrim = true; o.trimN = m.nice; o.trimM = m.must;
        o.summary = 'Trims your nice-to-have costs by ' + (Number(m.nice) || 0) + '% and your must-have costs by ' + (Number(m.must) || 0) + '% in retirement.';
      } else if (m.type === 'work') {
        const dy = Math.max(0.5, Math.min(5, Number(m.days) || 4)), fy = Math.round(Number(m.from) || YR0), ty = Number(m.to) > 0 ? Math.round(Number(m.to)) : 0, who = m.who === 'both' ? 'both' : m.who === 'b' ? 'b' : 'a';
        const cp = sh.who === 'couple', aff = (who === 'b' ? 0 : (Number(sh.salary) || 0)) + (cp && who !== 'a' ? (Number(sh.salary2) || 0) : 0), lost = aff * (1 - dy / 5);
        o.title = 'Part-time or shorter week'; o.daysV = m.days; o.workFrom = m.from; o.workTo = m.to === 0 || m.to === undefined ? '' : m.to;
        o.dayOpts = [4.5, 4, 3.5, 3, 2].map((d) => chip(d + ' days', dy === d, () => updMod(m.id, { days: d })));
        o.whoOpts = cp ? [chip('Me', who === 'a', () => updMod(m.id, { who: 'a' })), chip('My partner', who === 'b', () => updMod(m.id, { who: 'b' })), chip('Both of us', who === 'both', () => updMod(m.id, { who: 'both' }))] : [];
        o.summary = (cp ? (who === 'a' ? 'You work ' : who === 'b' ? 'Your partner works ' : 'You both work ') : 'You work ') + dy + ' days a week (' + Math.round(dy / 5 * 100) + '% of full time) from ' + fy + (ty ? ' until ' + ty : ' until you stop work') + '. Pay, bonus and employer super all scale down: about ' + money(lost) + ' a year less before tax. Take-home falls a bit less than that because less of it is taxed at the top rate.';
      } else if (m.type === 'super') {
        o.title = 'Extra super'; o.isSuper = true; o.superAmt = m.amt; o.payTaxV = m.payTax; o.conTaxV = m.conTax; const nY = Math.round(Number(m.n) || 0); o.summary = (nY === 1 ? money(m.amt || 0) + ' once more into super (a catch-up lump)' : nY > 1 ? money(m.amt || 0) + ' a year for ' + nY + ' years more into super' : money(m.amt || 0) + ' a year more into super until you stop work') + '. It costs about ' + money((Number(m.amt) || 0) * (1 - (Number(m.payTax) || 0) / 100)) + (nY === 1 ? '' : ' a year') + ' of take-home pay and adds about ' + money((Number(m.amt) || 0) * (1 - (isFinite(Number(m.conTax)) && m.conTax !== '' ? Number(m.conTax) : 15) / 100)) + ' after contributions tax. It is locked away until 60.';
      }
      o.onTrimN = (e) => updMod(m.id, { nice: Math.max(0, Math.min(100, nS(e))) }); o.onTrimM = (e) => updMod(m.id, { must: Math.max(0, Math.min(100, nS(e))) });
      o.onPv = (e) => updMod(m.id, { pv: nS(e) }); o.onLoanV = (e) => updMod(m.id, { loan: nS(e) }); o.onYield = (e) => updMod(m.id, { propY: nS(e) }); o.onGrow = (e) => updMod(m.id, { propG: nS(e) });
      o.onName = (e) => updMod(m.id, { name: e.target.value.slice(0, 40) }); o.onAmt = (e) => updMod(m.id, { amt: nS(e) }); o.onMonthly = (e) => updMod(m.id, { monthly: nS(e) });
      o.onDrop = (e) => updMod(m.id, { drop: Math.max(0, Math.min(10, nS(e))) }); o.onFamWho = (e) => updMod(m.id, { who: String(e.target.value || '').slice(0, 40) }); o.onFamAmt = (e) => updMod(m.id, { amt: Math.max(0, nS(e)) }); o.onFamRate = (e) => updMod(m.id, { rate: Math.max(0, Math.min(25, nS(e))) }); o.onSuperAmt = (e) => updMod(m.id, { amt: Math.max(0, nS(e)) }); o.onPayTax = (e) => updMod(m.id, { payTax: Math.max(0, Math.min(47, nS(e))) }); o.onConTax = (e) => updMod(m.id, { conTax: Math.max(0, Math.min(45, nS(e))) });
      o.onDays = (e) => updMod(m.id, { days: Math.max(0.5, Math.min(5, nS(e))) }); o.onWorkFrom = (e) => updMod(m.id, { from: Math.round(nS(e)) }); o.onWorkTo = (e) => updMod(m.id, { to: e.target.value === '' ? 0 : Math.round(nS(e)) }); o.onPct = (e) => updMod(m.id, { pct: nS(e) }); o.onFrom = (e) => updMod(m.id, { from: Math.round(nS(e)) });
      o.onY = (e) => updMod(m.id, { y: Math.round(nS(e)) }); o.onSale = (e) => updMod(m.id, { sale: nS(e) }); o.onSellPct = (e) => updMod(m.id, { sellPct: nS(e) }); o.onBuy = (e) => updMod(m.id, { buy: nS(e) }); o.onDelta = (e) => updMod(m.id, { delta: nS(e) });
      o.aria = o.title;
      return o;
    });
    const newId = () => 'm' + Date.now() + Math.floor(Math.random() * 1000);
    const addInh = () => { const off = {}; (sh.inherit || []).forEach((x) => { off[x.id] = true; }); setMods((l) => l.concat([{ id: newId(), type: 'inh', on: true, off, timing: 'keep' }])); };
    const addCost = () => setMods((l) => l.concat([{ id: newId(), type: 'cost', on: true, cat: 'kids', line: '', pct: 20, from: YR0 + 1 }]));
    const addMove = () => setMods((l) => l.concat([{ id: newId(), type: 'move', on: true, y: Math.max(YR0, retYr), sale: 1200000, sellPct: 3, buy: 800000, delta: -500, payoff: homeDebt ? homeDebt.id : '' }]));

    const addDealWi = () => { const d0 = (sh.deals || [])[0]; if (!d0) return; setMods((l) => l.concat([{ id: newId(), type: 'deal', on: true, dealId: d0.id, deal: Object.assign({}, d0) }])); };
    const addProp = () => { const ow0 = (Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ id: 'p1' }] : []))[0]; setMods((l) => l.concat([{ id: newId(), type: 'prop', on: true, mode: sh.hasProp ? (ow0 ? 'sell' : 'remove') : 'add', propId: ow0 ? ow0.id : undefined, sellPct: 3, pv: 700000, loan: 350000, propY: 3, propG: 4.5 }])); };
    const addLife = () => { const id = 'lf' + Date.now(); const dl = { id, name: 'Lifestyle or rural property', on: true, buyIn: 1, price: 1200000, dep: 20, buyCostPct: 6, rate: 6.5, ptype: 'io', term: 30, extra: 0, rent: 0, vac: 0, mgmt: 0, cRates: 0, cIns: 0, cRep: 0, cStrata: 0, cLand: 0, cOther: 21600, growth: 4, rentG: 0, tax: 37, depr: 0, exit: 'keep', hold: 10, sellPct: 3, noDeduct: true, noCgt: false, cgtRule: 'old' }; setMods((l) => l.concat([{ id: newId(), type: 'deal', on: true, dealId: id, deal: dl, life: true }])); };
    const addWork = () => setMods((l) => l.concat([{ id: newId(), type: 'work', on: true, days: 4, from: YR0, to: 0, who: 'a' }]));
    const addFam = () => { const fl = (sh.debts || []).find(isFamLoan), bk = (homeDebt && !isFamLoan(homeDebt)) ? homeDebt : (sh.debts || []).find((d) => !isFamLoan(d) && !isNov(d) && loanType(d) === 'pi' && (Number(d.bal) || 0) > 0); setMods((l) => l.concat([{ id: newId(), type: 'famloan', on: true, loan: bk ? bk.id : '', who: fl ? fl.name : 'Family', amt: bk ? Math.min(350000, Math.floor((Number(bk.bal) || 0) / 10000) * 10000) || 100000 : 350000, rate: 5.5 }])); };
    const addSpend = () => setMods((l) => l.concat([{ id: newId(), type: 'spend', on: true, name: 'New car', amt: 45000, y: YR0 + 1, monthly: 0, cat: 'cars' }]));

    // Live bar: every what-if at a glance, against the first one
    const liveFull = (sc) => sc.id === act.id ? r : this.calcC(shB, sc);
    const liveBase = liveFull(s.scenarios[0]);
    const liveBar = s.scenarios.map((sc, i) => {
      const c = liveFull(sc), ea = c.earliest, eb = liveBase.earliest, nm = (sc.mods || []).filter((m) => m.on !== false).length;
      let delta = '', dc = '#3A4266';
      if (i === 0) delta = 'Your starting point';
      else if (ea !== null && eb !== null && ea !== eb) { delta = yrsTxt(Math.abs(eb - ea)) + (ea < eb ? 'sooner' : 'later') + ' than ' + s.scenarios[0].name; dc = ea < eb ? '#157A55' : '#B3261E'; }
      else if (ea === null && eb !== null) { delta = 'out of reach'; dc = '#B3261E'; }
      else if (ea !== null && eb === null) { delta = 'now reachable'; dc = '#157A55'; }
      else delta = 'same date as ' + s.scenarios[0].name;
      const on = sc.id === act.id;
      const dy = ea !== null && eb !== null ? eb - ea : null;
      const shortT = i === 0 ? (ea === null ? 'not by 75' : 'age ' + ea) : dy === null ? (ea === null ? 'out of reach' : 'now reachable') : dy === 0 ? 'same as baseline' : Math.abs(dy) + (Math.abs(dy) === 1 ? ' yr' : ' yrs') + (dy > 0 ? ' sooner' : ' later');
      return { name: sc.name + (i === 0 && !/baseline/i.test(sc.name) ? ' (baseline)' : ''), short: shortT, line: '', delta, dc: i === 0 ? '#3A4266' : dc, pressed: on, bg: on ? '#FFE08A' : '#FFFFFF', onClick: () => this.set({ active: sc.id }) };
    });

// Scenario lab: one baseline, any scenarios drawn against it
    const baseSc = s.scenarios[0], baseIsAct = baseSc.id === act.id;
    const SCOL = ['#E8683A', '#2E9E78', '#7B5CD6', '#D6457A', '#2B8FD6', '#B8860B'];
    const hid = s.ovHide || {};
    const A0l = sh.age, A1l = 95;
    const serOf = (c) => c._ser || (c._ser = (() => { const pre = c.path(), out = []; for (let a = A0l; a <= A1l; a++) out.push(a < c.ra ? (pre[a - A0l] || 0) : ((c.trace.bal[a - c.ra]) || 0)); return out; })());
    const labs = s.scenarios.map((sc, i) => { const sx = sc.id === act.id ? act : sc, tr = this.calcC(shB, sx, true, true); return { sc, i, full: liveFull(sc), tr, ser: serOf(tr), col: i === 0 ? '#1B2340' : SCOL[(i - 1) % SCOL.length] }; });
    const labBase = labs[0], endOf = (l) => l.ser[l.ser.length - 1];
    const sgn = (n, f) => (n >= 0 ? '+' : '−') + f(Math.abs(n));
    const dYears = (l) => { const ea = l.full.earliest, eb = labBase.full.earliest; return ea !== null && eb !== null ? eb - ea : null; };
    const dTxt = (l) => { const ea = l.full.earliest, eb = labBase.full.earliest, d = dYears(l); if (d !== null) return d === 0 ? 'same date as baseline' : yrsTxt(Math.abs(d)) + (d > 0 ? 'sooner' : 'later') + ' than baseline'; if (ea === null && eb !== null) return 'out of reach'; if (ea !== null && eb === null) return 'now reachable'; return 'not by 75'; };
    const dCol = (n) => n > 0 ? '#157A55' : n < 0 ? '#B3261E' : '#3A4266';
    const potDelta = (l) => { const a = l.tr.trace, b = labBase.tr.trace; if (a.ok && b.ok) return sgn(endOf(l) - endOf(labBase), short) + ' at 95'; if (!a.ok && !b.ok) { const d = a.dep - b.dep; return d === 0 ? 'money runs out the same year' : 'money lasts ' + yrsTxt(Math.abs(d)) + (d > 0 ? 'longer' : 'shorter'); } return a.ok ? 'money now lasts to 95' : 'money runs out at ' + a.dep; };
    const potSign = (l) => { const a = l.tr.trace, b = labBase.tr.trace; if (a.ok && b.ok) return Math.sign(Math.round((endOf(l) - endOf(labBase)) / 1000)); if (!a.ok && !b.ok) return Math.sign(a.dep - b.dep); return a.ok ? 1 : -1; };
    const endTxt2 = (l) => l.tr.trace.ok ? short(endOf(l)) + ' left at 95' : 'runs out at ' + l.tr.trace.dep;
    const modName = (m) => m.type === 'famloan' ? 'Borrow ' + short(Number(m.amt) || 0) + ' from family' : m.type === 'inh' ? 'Inheritance changes' : m.type === 'cost' ? (((MCATS.find((c) => c[0] === (m.cat || 'all')) || ['', 'Costs'])[1]) + ((Number(m.pct) || 0) >= 0 ? ' ' + (Number(m.pct) || 0) + '% cheaper' : ' ' + (-(Number(m.pct) || 0)) + '% dearer')) : m.type === 'move' ? 'Downsize' : m.type === 'work' ? 'Part-time' : m.type === 'deal' ? 'Buy a property' : m.type === 'prop' ? (m.mode === 'remove' ? 'No investment property' : 'Investment property') : m.type === 'rate' ? 'Cheaper loan rate' : m.type === 'super' ? 'Extra super' : m.type === 'trim' ? 'Trim costs' : m.type === 'crash' ? 'Market crash' : m.type === 'invest' ? 'Invest in shares' : m.type === 'payx' ? 'Extra loan repayments' : (m.name || 'Extra spend');
    const labCards = labs.map((l) => {
      const on = l.sc.id === act.id, sm = (l.sc.mods || []).filter((m) => m.on !== false), wd = (l.full.spend - labBase.full.spend) / 52;
      return { isBase: l.i === 0, notBase: l.i !== 0, name: l.sc.name, color: l.col, active: on, cardStyle: 'display:flex;flex-direction:column;gap:6px;border:2px solid #1B2340;border-left:10px solid ' + l.col + ';border-radius:14px;padding:10px 12px;background:' + (on ? '#FFE08A' : '#FFFFFF') + ';box-shadow:' + (on ? '3px 3px 0 #1B2340' : 'none'),
        big: 'Earliest ' + (l.full.earliest === null ? 'not by 75' : 'age ' + l.full.earliest), l1: money(l.full.spend / 52) + ' a week · retire at ' + l.tr.ra, l2: endTxt2(l),
        l3: l.i === 0 ? 'Your starting point' : dTxt(l) + ' · ' + (Math.abs(wd) >= 1 ? sgn(wd, money) + ' a week' : potDelta(l)), dc: l.i === 0 ? '#3A4266' : dCol(dYears(l) === null ? 0 : dYears(l)),
        mods: (() => { const parts = sm.map(modName).concat(l.i !== 0 && l.sc.retire !== baseSc.retire ? ['Retire at ' + l.sc.retire] : []); return parts.length ? parts.join(' · ') : (l.i === 0 ? 'No changes' : 'Same as baseline'); })(),
        showTxt: hid[l.sc.id] ? 'Show on chart' : 'On chart', onSelect: () => this.set({ active: l.sc.id }), onShow: () => this.set({ ovHide: Object.assign({}, hid, { [l.sc.id]: !hid[l.sc.id] }) }),
        onDel: () => { const rest = s.scenarios.filter((x) => x.id !== l.sc.id); this.set({ scenarios: rest, active: act.id === l.sc.id ? rest[0].id : act.id }); } };
    });
    const addScen = (name, modsArr, o) => { const id = s.nextId; this.set({ scenarios: s.scenarios.concat([Object.assign({}, baseSc, { id, name, mods: modsArr, sync: true, own: {} }, o || {})]), active: id, nextId: id + 1 }); this.setState({ cmpPick: [id].concat((Array.isArray(s.cmpPick) ? s.cmpPick : s.scenarios.slice(1, 3).map((x) => x.id)).filter((x) => x !== id && x !== null)).slice(0, 2) }); };
    const qid = (k) => 'm' + Date.now() + k;
    const offAll = {}; (sh.inherit || []).forEach((x) => { offAll[x.id] = true; });
    const quickAdd = [
      sh.hasProp ? { label: 'No investment property', onClick: () => addScen('No investment property', [{ id: qid('p'), type: 'prop', on: true, mode: 'remove' }]) } : { label: 'With an investment property', onClick: () => addScen('With an investment property', [{ id: qid('p'), type: 'prop', on: true, mode: 'add', pv: 700000, loan: 350000, propY: 3, propG: 4.5 }]) },
      ...(sh.hasProp ? [{ label: 'One more investment property', onClick: () => addScen('One more investment property', [{ id: qid('p'), type: 'prop', on: true, mode: 'add', pv: 700000, loan: 350000, propY: 3, propG: 4.5 }]) }] : []),
      { label: 'Market crash', onClick: () => addScen('Market crash', [{ id: qid('x'), type: 'crash', on: true, pct: Number(sh.crashPct) || 30, year: Number(sh.crashYear) || 0, rec: sh.crashRec === undefined || sh.crashRec === null ? 3 : Number(sh.crashRec) }]) },
      { label: 'Cheaper school', onClick: () => addScen('Cheaper school', [{ id: qid('c'), type: 'cost', on: true, cat: 'kids', line: '', pct: 30, from: YR0 + 1 }]) },
      { label: 'No car', onClick: () => addScen('No car', [{ id: qid('c'), type: 'cost', on: true, cat: 'cars', line: '', pct: 100, from: YR0 + 1 }]) },
      { label: 'New car', onClick: () => addScen('New car', [{ id: qid('s'), type: 'spend', on: true, name: 'New car', amt: 45000, y: YR0 + 1, monthly: 0, cat: 'cars' }]) },
      { label: 'Downsize', onClick: () => addScen('Downsize', [{ id: qid('d'), type: 'move', on: true, y: Math.max(YR0, YR0 + Math.max(baseSc.retire, sh.age) - sh.age), sale: 1200000, sellPct: 3, buy: 800000, delta: -500, payoff: homeDebt ? homeDebt.id : '' }]) }
    ].concat((sh.deals || []).map((dd) => ({ label: 'Buy: ' + dd.name, onClick: () => addScen('Buy ' + dd.name, [{ id: qid('b'), type: 'deal', on: true, dealId: dd.id, deal: Object.assign({}, dd) }]) }))).concat((sh.inherit || []).length ? [{ label: 'No inheritance', onClick: () => addScen('No inheritance', [{ id: qid('i'), type: 'inh', on: true, all: true, timing: 'keep' }]) }] : [],
      [{ label: 'Retire 3 years earlier', onClick: () => addScen('Retire at ' + Math.max(50, baseSc.retire - 3), [], { retire: Math.max(50, baseSc.retire - 3) }) }, { label: 'Retire 3 years later', onClick: () => addScen('Retire at ' + Math.min(72, baseSc.retire + 3), [], { retire: Math.min(72, baseSc.retire + 3) }) }]);
    // ---- side-by-side compare (baseline plus two what-ifs)
    const othersSc = s.scenarios.slice(1);
    const cmpStored = Array.isArray(s.cmpPick) ? s.cmpPick : null;
    const cmpIds = (cmpStored ? cmpStored.slice(0, 2) : othersSc.slice(0, 2).map((x) => x.id)).map((id) => (id !== null && id !== undefined && othersSc.some((x) => x.id === id) ? id : null));
    while (cmpIds.length < 2) cmpIds.push(null);
    const cmpLs = [labs[0]].concat(cmpIds.map((id) => (id === null ? null : labs.find((l) => l.sc.id === id) || null)));
    const cmpLive = cmpLs.filter(Boolean), cmpStar = cmpLive.length > 1;
    const distinctN = (a) => a.filter((v, i) => a.indexOf(v) === i).length;
    const bestAge = Math.min.apply(null, cmpLive.filter((l) => l.full.earliest !== null).map((l) => l.full.earliest).concat([999]));
    const okLs = cmpLive.filter((l) => l.tr.trace.ok), bestEnd = okLs.length ? Math.max.apply(null, okLs.map((l) => endOf(l))) : null;
    const cmpSel = (k) => (e) => { const v = e.target.value, np = cmpIds.slice(); np[k] = v === '' ? null : Number(v); this.setState({ cmpPick: np }); const nx = v === '' ? null : othersSc.find((x) => x.id === Number(v)); this.say(nx ? 'Swapped to "' + nx.name + '". The table now compares it with your baseline.' : 'Removed that column from the comparison.'); };
    const propTextFor = (sc) => { try { const sx = this.withMods(Object.assign({}, shB, sc.id === baseSc.id ? {} : (sc.ov || {})), sc), pq = this.propPos(sx), yN = new Date().getFullYear(); const own = pq.props.length ? pq.props.length + (pq.props.length === 1 ? ' investment property' : ' investment properties') + ', ' + short(pq.propEq) + ' equity' : 'No investment property'; const ideas = (sx.deals || []).filter((d) => d.on).map((d) => (d.name || 'Idea') + ' ' + short(Number(d.price) || 0) + ' in ' + (yN + Math.round(Number(d.buyIn) || 0))); const mv = (sx.__moves || []).map((m) => 'Home: sell ' + short(Number(m.sale) || 0) + ', buy ' + short(Number(m.buy) || 0) + ' in ' + (m.y || yN)); return ['Home ' + short(pq.homeEq) + ' equity', own].concat((sx.sold || []).map((q) => 'Sells ' + q.name + ' in ' + (yN + q.t))).concat(ideas.length ? ['Buys: ' + ideas.join(', ')] : []).concat(mv).join('. ') + '.'; } catch (e) { return ''; } };
    const propBaseTxt = propTextFor(baseSc);
    // Best of the plans on show: money must last, then the earliest retire age, then the most left at 95.
    const winKey = (l) => [l.tr.trace.ok ? 1 : 0, l.full.earliest === null ? -999 : -l.full.earliest, l.tr.trace.ok ? Math.round(endOf(l) / 1000) : -(95 - l.tr.trace.dep)];
    const winCmp = (a, b) => { for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1; } return 0; };
    let winId = null, winWhy = '';
    if (cmpLive.length > 1) {
      const ranked = cmpLive.slice().sort((a, b) => winCmp(winKey(b), winKey(a))), top = ranked[0], nxt = ranked[1];
      if (winCmp(winKey(top), winKey(nxt)) > 0) { winId = top.i; const kt = winKey(top), kn = winKey(nxt); winWhy = kt[0] !== kn[0] ? 'money lasts to 95' : kt[1] !== kn[1] ? 'retires soonest' : 'most left at 95'; }
    }
    const cmpCols = cmpLs.map((l, k) => {
      const cur = k === 0 ? null : cmpIds[k - 1], opts = [{ v: '', label: 'None', sel: cur === null ? '' : null }].concat(othersSc.map((x) => ({ v: String(x.id), label: x.name, sel: x.id === cur ? '' : null })));
      if (!l) return { isEmpty: true, hasData: false, propTxt: '', propBg: '#fff', isBase: false, notBase: true, cardStyle: 'display:flex;flex-direction:column;gap:10px;border:2px dashed #1B2340;border-radius:16px;padding:14px 16px;background:#FFFDF6', cur: '', opts, hasOpts: othersSc.length > 0, onSel: cmpSel(k - 1), showQuick: k === 1 && othersSc.length === 0, quick: quickAdd.slice(0, 4) };
      const lc = labCards[l.i], ea = l.full.earliest, eb = labBase.full.earliest, dy = dYears(l), wd = (l.full.spend - labBase.full.spend) / 52, ok = l.tr.trace.ok;
      const ageDelta = l.i === 0 ? '' : dy === null ? (ea === null && eb !== null ? 'Out of reach' : ea !== null && eb === null ? 'Now reachable' : '') : dy === 0 ? 'Same as baseline' : yrsTxt(Math.abs(dy)) + (dy > 0 ? 'sooner' : 'later');
      const vdY = l.i === 0 ? null : dy, vdE = l.i === 0 ? 0 : (ok && labBase.tr.trace.ok ? endOf(l) - endOf(labBase) : (!ok ? -1 : 1)), vdBad = l.i !== 0 && ((vdY !== null && vdY < 0) || !ok || (vdY === 0 && vdE < -500)), vdGood = l.i !== 0 && !vdBad && ((vdY !== null && vdY > 0) || vdE > 500);
      const verdict = l.i === 0 ? '' : [vdY === null ? (ea === null && eb !== null ? 'Retiring is out of reach' : ea !== null && eb === null ? 'Retiring becomes possible' : '') : vdY === 0 ? 'Same retire age' : 'Retire ' + yrsTxt(Math.abs(vdY)).trim() + (vdY > 0 ? ' sooner' : ' later'), !ok ? 'money runs out at ' + l.tr.trace.dep : (Math.abs(vdE) > 500 ? short(Math.abs(vdE)) + (vdE > 0 ? ' more' : ' less') + ' at 95' : '')].filter(Boolean).join(' · ');
      return { isEmpty: false, hasData: true, winDisp: l.i === winId ? 'inline-flex' : 'none', winTip: winWhy, verdict, verdictCol: l.i === 0 ? '#3A4266' : vdBad ? '#B3261E' : vdGood ? '#157A55' : '#3A4266', isBase: l.i === 0, notBase: l.i !== 0, name: l.sc.name, cur: String(l.sc.id), opts, onSel: cmpSel(k - 1),
        cardStyle: 'display:flex;flex-direction:column;gap:12px;border:2px solid #1B2340;border-top:10px solid ' + l.col + ';border-radius:16px;padding:14px 16px;background:#fff;box-shadow:4px 4px 0 #1B2340',
        age: ea === null ? 'Not by 75' : 'Age ' + ea, starAge: cmpStar && ea !== null && ea === bestAge && distinctN(cmpLive.map((q) => q.full.earliest)) > 1, ageDelta, ageDc: l.i === 0 ? '#3A4266' : dy === null ? (ea === null && eb !== null ? '#B3261E' : '#157A55') : dCol(dy), retireTxt: 'Plan to retire at ' + l.tr.ra,
        weekly: money(l.full.spend / 52), weeklyDelta: l.i === 0 ? 'a week' : Math.abs(wd) >= 1 ? sgn(wd, money) + ' a week' : 'a week, same as baseline',
        end: ok ? short(endOf(l)) : 'Runs out at ' + l.tr.trace.dep, endCol: ok ? '#1B2340' : '#B3261E', starEnd: cmpStar && ok && bestEnd !== null && Math.round(endOf(l)) === Math.round(bestEnd) && distinctN(cmpLive.map((q) => (q.tr.trace.ok ? Math.round(endOf(q)) : 'x'))) > 1, endDelta: l.i === 0 ? '' : potDelta(l), endDc: l.i === 0 ? '#3A4266' : dCol(potSign(l)),
        propTxt: propTextFor(l.sc), propBg: l.i !== 0 && propTextFor(l.sc) !== propBaseTxt ? '#FFF1C9' : '#fff', mods: lc.mods, editLabel: l.i === 0 ? 'Edit baseline' : 'Edit this what-if', onEdit: () => {
          this.set({ active: l.sc.id }); this.setState({ labEdit: true });
          this.say(l.i === 0 ? 'Editing your baseline. The edit panel is open below the chart.' : 'Switched to "' + l.sc.name + '". The edit panel is open below, and changes apply to this what-if only.');
          setTimeout(() => { try { const el = document.getElementById('lab-edit'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }, 120);
        } };
    });
    // ---- aligned compare table: every row lines up across the three plans, and each what-if shows better or worse than baseline
    cmpCols.forEach((c, k) => { const l = cmpLs[k]; c.hStyle = l ? 'position:relative;display:flex;flex-direction:column;gap:6px;min-width:0;border:2px solid #1B2340;border-top:8px solid ' + l.col + ';border-radius:12px;padding:8px;background:' + (l.sc.id === act.id ? '#FFE08A' : '#fff') : 'display:flex;flex-direction:column;gap:6px;min-width:0;border:2px dashed #1B2340;border-radius:12px;padding:8px;background:#FFFDF6'; });
    const CSX = { good: ['#E1F5EA', '#157A55'], bad: ['#FDE3DF', '#B3261E'], chg: ['#EAF2FF', '#2B5FA8'], same: ['#FFFFFF', '#5A6385'] };
    const numRow = (label, get, fmt, dir, thr, dfm, o) => Object.assign({ label, get, fmt, eq: (a, b) => Math.abs(a - b) < thr, delta: (l, v, b) => { const d = v - b; if (Math.abs(d) < thr) return { sign: 0, same: true, text: 'same as baseline' }; const g = dir === 0 ? 0 : (d * dir > 0 ? 1 : -1); return { sign: g, same: false, text: (d > 0 ? '▲ ' : '▼ ') + dfm(Math.abs(d)) + (g === 1 ? ' better' : g === -1 ? ' worse' : '') }; } }, o || {});
    const stOf = (l) => l.full.st || {};
    const sv = (v) => (v < 0 ? '−' + short(-v) : short(v));
    const cmpDefs = [
      ['WHEN AND HOW MUCH', [
        { label: 'Earliest you could retire', keep: true, get: (l) => (l.full.earliest === null ? 'x' : l.full.earliest), fmt: (v) => (v === 'x' ? 'Not by 75' : 'Age ' + v), eq: (a, b) => a === b,
          delta: (l) => { const ea = l.full.earliest, eb = labBase.full.earliest, d = dYears(l); if (d !== null) return d === 0 ? { sign: 0, same: true, text: 'same as baseline' } : { sign: d > 0 ? 1 : -1, text: (d > 0 ? '▲ ' : '▼ ') + Math.abs(d) + (Math.abs(d) === 1 ? ' year' : ' years') + (d > 0 ? ' sooner' : ' later') }; if (ea === null && eb !== null) return { sign: -1, text: '▼ out of reach' }; if (ea !== null && eb === null) return { sign: 1, text: '▲ now reachable' }; return { sign: 0, same: true, text: 'same as baseline' }; } },
        numRow('Retiring at', (l) => l.tr.ra, (v) => 'Age ' + v, 0, 1, (d) => d + (d === 1 ? ' year' : ' years')),
        numRow('Spending in retirement', (l) => l.full.spend / 52, (v) => money(v) + ' a week', 0, 1, (d) => money(d) + ' a week')
      ]],
      ['INCOME', [
        numRow('Take-home pay today', (l) => (l.full.cf && l.full.cf.takeYr) || 0, (v) => money(v) + ' a year', 1, 500, (d) => money(d) + ' a year'),
        numRow('Age Pension from 67', (l) => (l.full.penAtRet || 0) / 52, (v) => (v > 0 ? money(v) + ' a week' : 'None'), 1, 1, (d) => money(d) + ' a week'),
        numRow('Inheritances you expect', (l) => l.full.inhTot || 0, (v) => (v > 0 ? sv(v) : 'None'), 1, 500, (d) => short(d), { delta: (l, v, b) => { const d = v - b; if (Math.abs(d) < 500) return { sign: 0, same: true, text: 'same as baseline' }; return { sign: d > 0 ? 1 : -1, text: b > 0 ? (d > 0 ? '▲ ' : '▼ ') + short(Math.abs(d)) + ' vs baseline' : 'new in this plan' }; } })
      ]],
      ['COSTS', [
        numRow('Costs today', (l) => (l.full.cf && l.full.cf.spendAt ? l.full.cf.spendAt(0) : 0), (v) => money(v) + ' a month', -1, 5, (d) => money(d) + ' a month'),
        numRow('Loan repayments', (l) => l.full.payTot || 0, (v) => (v > 0 ? money(v) + ' a month' : 'None'), -1, 5, (d) => money(d) + ' a month', { hz: true })
      ]],
      ['WHAT YOU HAVE WHEN YOU RETIRE', [
        numRow('Super', (l) => stOf(l).sup || 0, (v) => sv(v), 1, 500, (d) => short(d)),
        numRow('Shares', (l) => stOf(l).shares || 0, (v) => (v < 0 ? 'Short ' + short(-v) : sv(v)), 1, 500, (d) => short(d)),
        numRow('Cash', (l) => stOf(l).cash || 0, (v) => (v < 0 ? 'Short ' + short(-v) : sv(v)), 1, 500, (d) => short(d)),
        numRow('Other things counted', (l) => stOf(l).add || 0, (v) => sv(v), 1, 500, (d) => short(d), { hz: true }),
        numRow('Investment property equity', (l) => Math.max(0, (stOf(l).pv || 0) - (stOf(l).loan || 0)), (v) => sv(v), 1, 500, (d) => short(d), { hz: true }),
        numRow('Total pot', (l) => l.full.have || 0, (v) => sv(v), 1, 500, (d) => short(d)),
        numRow('Pot you need', (l) => Math.min(l.full.needA || 0, 9e6), (v) => (v >= 8.9e6 ? 'Super locked' : sv(v)), -1, 500, (d) => short(d)),
        numRow('Cushion', (l) => (l.full.have || 0) - Math.min(l.full.needA || 0, 9e6), (v) => (v >= 0 ? sv(v) + ' ahead' : short(-v) + ' short'), 1, 500, (d) => short(d), { keep: true })
      ]],
      ['WHAT YOU OWE WHEN YOU RETIRE', [
        numRow('Other debts', (l) => stOf(l).debt || 0, (v) => (v > 0 ? sv(v) : 'None'), -1, 500, (d) => short(d), { hz: true }),
        numRow('Investment property loan', (l) => stOf(l).loan || 0, (v) => (v > 0 ? sv(v) : 'None'), -1, 500, (d) => short(d), { hz: true })
      ]],
      ['THE LONG RUN', [
        { label: 'Money at 95', keep: true, get: (l) => (l.tr.trace.ok ? Math.round(endOf(l) / 1000) * 1000 : 'x' + l.tr.trace.dep), fmt: (v, l) => (l.tr.trace.ok ? short(endOf(l)) : 'Runs out at ' + l.tr.trace.dep), eq: (a, b) => a === b,
          delta: (l) => { const sg = potSign(l), ta = l.tr.trace, tb = labBase.tr.trace; if (ta.ok && tb.ok) { const dd = endOf(l) - endOf(labBase); return Math.abs(dd) < 500 ? { sign: 0, same: true, text: 'same as baseline' } : { sign: sg, same: false, text: (dd > 0 ? '▲ ' : '▼ ') + short(Math.abs(dd)) + (sg > 0 ? ' more, better' : ' less, worse') }; } if (!ta.ok && !tb.ok) { const dd = ta.dep - tb.dep; return { sign: dd === 0 ? 0 : dd > 0 ? 1 : -1, same: dd === 0, text: dd === 0 ? 'same as baseline' : (dd > 0 ? '▲ ' + dd + (dd === 1 ? ' year' : ' years') + ' longer' : '▼ ' + (-dd) + (dd === -1 ? ' year' : ' years') + ' sooner') }; } if (!ta.ok) return { sign: -1, same: false, text: '▼ ' + Math.max(1, 95 - ta.dep) + ' years short of 95' }; return { sign: sg, same: sg === 0, text: (sg > 0 ? '▲ ' : sg < 0 ? '▼ ' : '') + potDelta(l) + (sg > 0 ? ' better' : sg < 0 ? ' worse' : '') }; } }
      ]]
    ];
    const cmpAllOn = !!s.cmpAll;
    let cmpSame = 0;
    const cmpCell = (d, l) => {
      if (!l) return { txt: '', sub: '', style: 'border:2px dashed #D9D3C3;background:transparent', col: '#5A6385', subCol: '#5A6385' };
      const v = d.get(l);
      if (l.i === 0) return { txt: d.fmt(v, l), sub: '', style: 'background:#FFFFFF', col: '#1B2340', subCol: '#5A6385' };
      const x = d.delta(l, v, d.get(labBase)), cs = x.same ? CSX.same : x.sign === 1 ? CSX.good : x.sign === -1 ? CSX.bad : CSX.chg;
      return { txt: d.fmt(v, l), sub: x.text, style: 'background:' + cs[0], col: '#1B2340', subCol: cs[1] };
    };
    const cmpSecs = cmpDefs.map((sd) => {
      const rows = [];
      sd[1].forEach((d) => {
        const vals = cmpLs.filter(Boolean).map((l) => d.get(l));
        if (d.hz && vals.every((v) => !v)) return;
        if (!cmpAllOn && cmpStar && !d.keep && vals.every((v) => d.eq(v, vals[0]))) { cmpSame++; return; }
        rows.push({ label: d.label, cells: cmpLs.map((l) => cmpCell(d, l)) });
      });
      return { title: sd[0], rows, has: rows.length > 0 };
    }).filter((x) => x.has);
    const cmpNoDiff = cmpStar && cmpSecs.length === 0;
    const cmpSameNote = cmpSame + (cmpSame === 1 ? ' row is' : ' rows are') + ' the same in all of these, so it is hidden.';
    const cmpChart = (() => {
      const W = 1000, H = 220, PL = 8, PR = 8, PT = 24, PB = 8, n = A1l - A0l;
      let mx = 0, mn = 0; cmpLive.forEach((l) => l.ser.forEach((v) => { if (v > mx) mx = v; if (v < mn) mn = v; }));
      if (mx <= mn) mx = mn + 1;
      let clipNote = ''; { const peaks = cmpLive.map((l) => ({ l, m: Math.max.apply(null, l.ser.concat([0])) })).sort((a, b) => b.m - a.m); if (peaks.length > 1 && peaks[1].m > 0 && peaks[0].m > 3 * peaks[1].m) { clipNote = peaks[0].l.sc.name + ' climbs off the top, to ' + short(peaks[0].m); mx = Math.max(peaks[1].m * 1.5, mn + 1); } }
      const X = (i) => PL + (W - PL - PR) * i / n, Y = (v) => Math.max(PT, PT + (H - PT - PB) * (1 - (v - mn) / (mx - mn)));
      const clips = [];
      const lines = cmpLive.map((l) => { const out = []; for (let i = 0; i < l.ser.length; i++) { const v = l.ser[i]; if (v > mx) { if (i > 0 && l.ser[i - 1] <= mx) { const f = (mx - l.ser[i - 1]) / (v - l.ser[i - 1]); out.push((X(i - 1) + (X(i) - X(i - 1)) * f).toFixed(1) + ',' + PT); clips.push({ xp: ((X(i - 1) + (X(i) - X(i - 1)) * f) / W * 100).toFixed(2), color: l.col, txt: l.sc.name + ' → ' + short(Math.max.apply(null, l.ser)) }); } else if (i === 0) { out.push(X(0).toFixed(1) + ',' + PT); clips.push({ xp: '0', color: l.col, txt: l.sc.name + ' → ' + short(Math.max.apply(null, l.ser)) }); } break; } out.push(X(i).toFixed(1) + ',' + Y(v).toFixed(1)); } return { pts: out.join(' '), color: l.col, w: l.i === 0 ? 3 : 4, dash: l.i === 0 ? '9 7' : '' }; });
      const grid = [mx, mx / 2, 0].concat(mn < 0 ? [mn] : []).filter((v, i, a) => a.indexOf(v) === i).map((v) => ({ yp: (Y(v) / H * 100).toFixed(2), lbl: v === 0 ? '$0' : sv(v) }));
      const dots = cmpLive.map((l) => { const i = Math.max(0, Math.min(n, l.tr.ra - A0l)); return { xp: (X(i) / W * 100).toFixed(2), yp: (Y(l.ser[i] || 0) / H * 100).toFixed(2), color: l.col, title: l.sc.name + ' retires at ' + l.tr.ra }; });
      const ticks = []; for (let a = Math.ceil(A0l / 10) * 10; a <= A1l; a += 10) ticks.push({ xp: (X(a - A0l) / W * 100).toFixed(2), lbl: a });
      return { lines, dots, ticks, grid, clips, zeroOn: mn < 0, zeroY: Y(0).toFixed(1), topLbl: mn < 0 ? 'Below zero is overdrawn' : '', aria: 'Your money over the years for ' + cmpLive.map((l) => l.sc.name).join(', ') };
    })();
    const cmpLegend = cmpLive.map((l) => ({ name: l.sc.name + (l.i === 0 && !/baseline/i.test(l.sc.name) ? ' (baseline)' : ''), color: l.col, line: l.i === 0 ? 'dashed' : 'solid' }));
    const labAct = labs.find((l) => l.sc.id === act.id) || labBase;
    const labDelta = baseIsAct ? [] : (() => {
      const l = labAct, d = dYears(l), wd = (l.full.spend - labBase.full.spend) / 52, ed = endOf(l) - endOf(labBase);
      return [
        { title: 'Retire date', big: l.full.earliest === null ? 'Not by 75' : 'Age ' + l.full.earliest, sub: dTxt(l) + (labBase.full.earliest === null ? '' : ' (baseline ' + labBase.full.earliest + ')'), color: dCol(d === null ? 0 : d) },
        { title: 'Cushion at ' + l.tr.ra, big: l.full.needA >= 8.9e6 ? 'Super locked' : (l.full.have >= l.full.needA ? short(l.full.have - l.full.needA) + ' ahead' : short(l.full.needA - l.full.have) + ' short'), sub: l.full.needA >= 8.9e6 || labBase.full.needA >= 8.9e6 ? 'before 60 your super is locked' : sgn((l.full.have - l.full.needA) - (labBase.full.have - labBase.full.needA), short) + ' vs baseline', color: dCol(Math.round(((l.full.have - l.full.needA) - (labBase.full.have - labBase.full.needA)) / 1000)) },
        { title: 'Pot at 95', big: l.tr.trace.ok ? short(endOf(l)) : 'Runs out at ' + l.tr.trace.dep, sub: potDelta(l) + ' vs baseline', color: dCol(potSign(l)) }
      ];
    })();
    const labHint = !baseIsAct && (sh.saveLeft || 0) === 0 && (labAct.sc.mods || []).some((m) => m.on !== false && (m.type === 'cost' || m.type === 'spend'));
    const labSliders = [].concat([Object.assign(mkSl('saveLeft', 'labsave', 'Save what is left over each year (applies to every scenario)', 0, 100, 5, (n) => n + '%', 'Money left after your costs in the working years. At 0% it is treated as spent, so cheaper years only help if you raise this.', sh), { value: sh.saveLeft || 0, display: (sh.saveLeft || 0) + '%' })]);
    const mode = s.ovMode === 'diff' ? 'diff' : 'pot';
    const labModeOpts = [['pot', 'Your pot'], ['diff', 'Difference from baseline']].map((t) => chip(t[1], mode === t[0], () => this.set({ ovMode: t[0] })));
    const shown = labs.filter((l) => l.i === 0 || l.sc.id === act.id || !hid[l.sc.id]);
    const valsOf = (l) => mode === 'diff' ? l.ser.map((v, k) => v - labBase.ser[k]) : l.ser;
    const labChart = (() => {
      const allV = [0]; shown.forEach((l) => valsOf(l).forEach((v) => allV.push(v)));
      const vmax = Math.max(1, ...allV) * 1.06, vmin = Math.min(0, ...allV) * 1.06;
      const XL = 16, XR = 346, YT = 16, YB = 156, f1 = (n) => n.toFixed(1);
      const X = (a) => XL + (a - A0l) / Math.max(1, A1l - A0l) * (XR - XL), Y = (v) => YB - (v - vmin) / Math.max(1e-9, vmax - vmin) * (YB - YT);
      const pts = (vals) => vals.map((v, k) => f1(X(A0l + k)) + ',' + f1(Y(v))).join(' ');
      const order = shown.filter((l) => l.i !== 0 && l.sc.id !== act.id).concat([labBase], l_act_if());
      function l_act_if() { return labAct.i !== 0 ? [labAct] : []; }
      const lines = order.map((l) => ({ pts: pts(valsOf(l)), color: l.col, w: l.i === 0 ? '3' : l.sc.id === act.id ? '3.5' : '2', dash: l.i === 0 ? '7 4' : '', op: l.i === 0 || l.sc.id === act.id ? '1' : '0.8' }));
      const areas = [];
      if (labAct.i !== 0) { const va = valsOf(labAct), vb = valsOf(labBase); areas.push({ pts: va.map((v, k) => f1(X(A0l + k)) + ',' + f1(Y(v))).concat(vb.map((v, k) => f1(X(A0l + k)) + ',' + f1(Y(v))).reverse()).join(' '), fill: labAct.col }); }
      const dots = order.filter((l) => l.tr.ra >= A0l && l.tr.ra <= A1l).map((l) => ({ x: f1(X(l.tr.ra)), y: f1(Y(valsOf(l)[l.tr.ra - A0l])), color: l.col }));
      const ticks = [[A0l, 'now ' + A0l], [60, '60'], [67, '67'], [A1l, String(A1l)]].filter((t, k, arr) => t[0] >= A0l && t[0] <= A1l && arr.findIndex((u) => u[0] === t[0]) === k).filter((t, k, arr) => k === 0 || Math.abs(X(t[0]) - X(arr[k - 1][0])) > 30 || true).map((t) => ({ x: f1(X(t[0])), label: t[1], anchor: X(t[0]) < 40 ? 'start' : X(t[0]) > 322 ? 'end' : 'middle' }));
      return { lines, areas, dots, ticks, zeroY: f1(Y(0)), showZero: vmin < 0 || mode === 'diff', topLbl: mode === 'diff' ? sgn(vmax / 1.06, short) : short(vmax / 1.06), aria: 'Chart of your pot from today to 95 for the baseline and ' + (shown.length - 1) + ' scenario' + (shown.length === 2 ? '' : 's') + (mode === 'diff' ? ', as a difference from the baseline' : '') };
    })();
    const labLegend = shown.map((l) => ({ name: (l.i === 0 ? 'Baseline: ' : '') + l.sc.name, color: l.col, dash: l.i === 0, end: mode === 'diff' ? (l.i === 0 ? 'zero line' : sgn(endOf(l) - endOf(labBase), short) + ' at 95') : endTxt2(l) }));

    // Scenario bar: pick or create a scenario, with a full-width chart against the baseline
    const scQraw = s.scQ == null ? null : String(s.scQ);
    const scq = (scQraw || '').trim().toLowerCase();
    const scNew = (scQraw || '').trim().slice(0, 30);
    const pickSc = (id) => this.set({ active: id, scQ: null, scOpen: false });
    const stop = (e) => { if (e && e.preventDefault) e.preventDefault(); };
    const removeSc = (id) => {
      if (s.scenarios.length < 2) return;
      const tgt = s.scenarios.find((x) => x.id === id); if (!tgt) return;
      const isBase = tgt.id === baseSc.id, nb = s.scenarios[1];
      const msg = isBase ? 'Delete your baseline "' + tgt.name + '"? "' + nb.name + '" becomes your baseline.' : 'Delete the scenario "' + tgt.name + '"? Your baseline is not touched.';
      if (typeof window !== 'undefined' && window.confirm && !window.confirm(msg)) return;
      if (!isBase) { this.set({ scenarios: s.scenarios.filter((x) => x.id !== id), active: act.id === id ? baseSc.id : act.id, scQ: null, scOpen: false }); return; }
      const ov = nb.ov || {}, keys = Object.keys(ov);
      const T0 = s.bsh || s.sh, nsh = Object.assign({}, T0, ov);
      const others = s.scenarios.filter((x) => x.id !== id && x.id !== nb.id).map((x) => { const o2 = Object.assign({}, x.ov || {}); keys.forEach((k) => { if (!(k in o2)) o2[k] = T0[k]; }); return Object.assign({}, x, { ov: o2 }); });
      const promoted = Object.assign({}, nb, { ov: {} });
      this.set({ baseSh: nsh, scenarios: [promoted].concat(others), active: act.id === id ? promoted.id : act.id, scQ: null, scOpen: false });
    };
    const baseDesc = (sc) => sc.desc || (sc.name && !/^(baseline|base plan)$/i.test(sc.name) ? sc.name + ' · your starting point' : 'Your starting point: retire at ' + sc.retire);
    const scList = s.scenarios.map((sc, i) => ({ id: sc.id, name: i === 0 ? 'Baseline' : sc.name, canDel: s.scenarios.length > 1, onDel: (e) => { stop(e); if (e && e.stopPropagation) e.stopPropagation(); removeSc(sc.id); }, hasTag: i === 0, note: i === 0 ? baseDesc(sc) : dTxt(labs[i]), col: labs[i].col, on: sc.id === act.id, bg: sc.id === act.id ? '#FFE08A' : '#FFFFFF', onPick: (e) => { stop(e); pickSc(sc.id); } })).filter((o) => !scq || o.name.toLowerCase().indexOf(scq) >= 0).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    const scIdeas = quickAdd.filter((it) => !scq || it.label.toLowerCase().indexOf(scq) >= 0).map((it) => ({ label: it.label, onPick: (e) => { stop(e); it.onClick(); this.set({ scQ: null, scOpen: false }); } }));
    const scCanCreate = !!scNew && !s.scenarios.some((x) => x.name.toLowerCase() === scNew.toLowerCase());
    const createSc = (e) => { stop(e); addScen(scNew, [], { ov: {} }); this.set({ scQ: null, scOpen: false }); };
    const onScKey = (e) => {
      if (e.key === 'Escape') { this.set({ scOpen: false, scQ: null }); if (e.target && e.target.blur) e.target.blur(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const exact = s.scenarios.find((x) => x.name.toLowerCase() === scNew.toLowerCase());
      if (exact) pickSc(exact.id); else if (scq && scList.length) scList[0].onPick(); else if (scq && scIdeas.length && !scCanCreate) scIdeas[0].onPick(); else if (scCanCreate) createSc(); else this.set({ scOpen: false, scQ: null });
    };
    const scSig = (x) => JSON.stringify(Object.assign({}, x, { id: 0, mods: (x.mods || []).map((m) => Object.assign({}, m, { id: 0 })) }));
    const dupPairs = []; { const seen = {}; s.scenarios.forEach((x, i) => { const k = scSig(x); if (seen[k] === undefined) seen[k] = x.id; else if (i > 0) dupPairs.push([x.id, seen[k]]); }); }
    const tidyDups = () => {
      if (!dupPairs.length) return;
      if (typeof window !== 'undefined' && window.confirm && !window.confirm('Remove ' + dupPairs.length + (dupPairs.length === 1 ? ' duplicate scenario' : ' duplicate scenarios') + '? You keep one of each, and your baseline is not touched.')) return;
      const gone = {}; dupPairs.forEach((d) => { gone[d[0]] = d[1]; });
      const nxt = s.scenarios.filter((x) => !(x.id in gone));
      this.set({ scenarios: nxt, active: gone[s.active] !== undefined ? gone[s.active] : s.active, scQ: null, scOpen: false });
    };
    const dupSc = () => { const id = s.nextId; this.set({ scenarios: s.scenarios.concat([Object.assign({}, act, { id, name: (act.name + ' copy').slice(0, 30), sync: true, own: act.id === baseSc.id ? {} : Object.assign({}, act.own || {}), ov: Object.assign({}, act.ov || {}), mods: (act.mods || []).map((m, k) => Object.assign({}, m, { id: qid('x' + k) })) })]), active: id, nextId: id + 1 }); };
    const resetSc = () => this.updSc(Object.assign({}, baseSc, { id: act.id, name: act.name, mods: [], ov: {} }));
    const delSc = () => removeSc(act.id);
    const nameBase = () => this.set({ scenarios: s.scenarios.map((x) => x.id === baseSc.id ? Object.assign({}, x, { name: 'Baseline' }) : x) });
    const makeBase = () => {
      if (baseIsAct) return;
      if (typeof window !== 'undefined' && window.confirm && !window.confirm('Make "' + act.name + '" your baseline? Its changes become your main plan, and "' + baseSc.name + '" stays as a scenario you can compare against.')) return;
      const ov = act.ov || {}, keys = Object.keys(ov);
      const T0 = s.bsh || s.sh, nsh = Object.assign({}, T0, ov);
      const others = s.scenarios.filter((x) => x.id !== act.id).map((x) => { const o2 = Object.assign({}, x.ov || {}); keys.forEach((k) => { if (!(k in o2)) o2[k] = T0[k]; }); return Object.assign({}, x, { ov: o2 }, (x.id === baseSc.id && x.name === 'Baseline') ? { name: 'Previous baseline' } : {}); });
      const promoted = Object.assign({}, act, { ov: {} });
      this.set({ baseSh: nsh, scenarios: [promoted].concat(others), active: promoted.id, scQ: null, scOpen: false });
    };
    const hdrOpen = s.hdrOpen == null ? (typeof window === 'undefined' || window.innerWidth >= 700) : s.hdrOpen;
    const hdr = (() => {
      const cmp = !baseIsAct, diffM = cmp && mode === 'diff';
      const sB = labBase.ser, sA = labAct.ser, n = sB.length;
      const pB = diffM ? sB.map(() => 0) : sB, pA = cmp ? (diffM ? sA.map((v, k) => v - sB[k]) : sA) : null;
      const all = [0].concat(pB, pA || []);
      let vmax = Math.max.apply(null, all), vmin = Math.min.apply(null, all); if (vmax - vmin < 1) vmax = vmin + 1;
      const pad = (vmax - vmin) * 0.07; vmax += pad; if (vmin < 0) vmin -= pad;
      const W = 1000, T = 10, B = 112, f1 = (x) => x.toFixed(1);
      const X = (k) => k / Math.max(1, n - 1) * W, Y = (v) => B - (v - vmin) / (vmax - vmin) * (B - T);
      const pts = (arr) => arr.map((v, k) => f1(X(k)) + ',' + f1(Y(v))).join(' ');
      const xa = (a) => (a - A0l) / Math.max(1, A1l - A0l);
      const lines = [{ pts: pts(pB), color: '#1B2340', w: '2.5', dash: '7 5' }].concat(pA ? [{ pts: pts(pA), color: labAct.col, w: '3.5', dash: '' }] : []);
      const area = pA ? [{ pts: pA.map((v, k) => f1(X(k)) + ',' + f1(Y(v))).concat(pB.map((v, k) => f1(X(k)) + ',' + f1(Y(v))).reverse()).join(' '), fill: labAct.col }] : [];
      const marks = [{ x: xa(labBase.tr.ra), color: '#1B2340', dash: '4 4' }].concat(pA ? [{ x: xa(labAct.tr.ra), color: labAct.col, dash: '' }] : []).filter((m) => m.x >= 0 && m.x <= 1).map((m) => ({ x1: f1(m.x * W), color: m.color, dash: m.dash }));
      const tk = [[A0l, 'now ' + A0l], [60, 'super opens 60'], [67, 'pension 67'], [A1l, String(A1l)]].filter((t, k, arr) => t[0] >= A0l && t[0] <= A1l && arr.findIndex((u) => u[0] === t[0]) === k);
      const ticks = tk.map((t, k) => { const p = xa(t[0]) * 100; const tf = k === 0 ? '0' : (k === tk.length - 1 ? '-100%' : '-50%'); return { label: t[1], style: 'position:absolute;top:0;left:' + p.toFixed(1) + '%;transform:translateX(' + tf + ');white-space:nowrap' }; });
      return { lines, area, marks, ticks, showZero: vmin < 0 || diffM, zeroY: f1(Y(0)), topLbl: diffM ? sgn(vmax - pad, short) : short(vmax - pad),
        aria: cmp ? 'Chart of your pot from today to 95: ' + labAct.sc.name + ' against the baseline' : 'Chart of your baseline pot from today to 95',
        note: cmp ? 'Dashed dark line is ' + baseSc.name + ' (the baseline). The solid line is ' + labAct.sc.name + '. The shaded gap is how far it has moved. Vertical lines mark retirement. Today\'s dollars.' : 'This is your baseline. Choose or create a scenario above, then drag any slider: the baseline tick stays put and the scenario moves away from it.' };
    })();
    const hdrChips = baseIsAct ? [
      { title: 'EARLIEST RETIREMENT', big: labBase.full.earliest === null ? 'Not by 75' : 'Age ' + labBase.full.earliest, sub: '', color: '#1B2340' },
      { title: 'POT AT 95', big: labBase.tr.trace.ok ? short(endOf(labBase)) : 'Runs out at ' + labBase.tr.trace.dep, sub: '', color: '#1B2340' }
    ] : labDelta.map((t) => ({ title: t.title.toUpperCase(), big: t.big, sub: String(t.sub).replace(/ than baseline.*$/, '').replace(/ vs baseline$/, '').replace(/^money now lasts to 95$/, 'now lasts to 95'), color: t.color }));

    // Investment property lab: a purchase idea treated like a small business
    const deals = Array.isArray(sh.deals) ? sh.deals : [];
    const dsel = deals.find((x) => x.id === s.dealSel) || deals[0] || null;
    const dealIdSel = dsel ? dsel.id : null;
    const raD = Math.max(act.retire, sh.age);
    const mkDeal = (id, name) => ({ id, name, on: false, buyIn: 1, price: 750000, dep: 20, buyCostPct: 5, rate: 6.2, ptype: 'pi', term: 30, extra: 0, rent: 600, vac: 2, mgmt: 7, cRates: 2400, cIns: 1600, cRep: 2000, cStrata: 0, cLand: 0, cOther: 0, growth: 4, rentG: 0, tax: 37, depr: 0, exit: 'keep', hold: 10, sellPct: 3 });
    const updDeal = (patch) => this.updSh({ deals: deals.map((x) => x.id === dealIdSel ? Object.assign({}, x, patch) : x) });
    const addDeal = (src) => { const id = 'd' + Date.now(); const nd = src ? Object.assign({}, src, { id, name: (src.name + ' copy').slice(0, 40), on: false }) : mkDeal(id, 'Investment idea ' + (deals.length + 1)); this.set({ sh: Object.assign({}, s.sh, { deals: deals.concat([nd]) }), dealSel: id }); };
    const delDeal = () => { const usedBy = s.scenarios.filter((x) => (x.mods || []).some((m) => m && m.type === 'deal' && m.dealId === dealIdSel)); if (typeof window !== 'undefined' && window.confirm && !window.confirm('Delete "' + dsel.name + '" from your baseline ideas?' + (usedBy.length ? ' ' + (usedBy.length === 1 ? 'The scenario "' + usedBy[0].name + '" keeps its own copy.' : usedBy.length + ' scenarios keep their own copy.') : ''))) return; this.set({ sh: Object.assign({}, s.sh, { deals: deals.filter((x) => x.id !== dealIdSel) }), dealSel: null, scenarios: s.scenarios.map((x) => Object.assign({}, x, { mods: (x.mods || []).map((m) => (m && m.type === 'deal' && m.dealId === dealIdSel) ? Object.assign({}, m, { deal: Object.assign({}, dsel) }) : m) })) }); };
    const dkf = (n) => (n < 0 ? '−' : '') + money(Math.abs(n));
    const dSl = (field, label, min, max, step, fmt, hint) => ({ key: 'd_' + field, label, min, max, step, value: dsel ? (Number(dsel[field]) || 0) : 0, display: dsel ? fmt(Number(dsel[field]) || 0) : '', hint: hint || '', onChange: (e) => updDeal({ [field]: Number(e.target.value) }), dv: false, devOn: false });
    const propLab = (() => {
      const o = { hasDeal: !!dsel, dealChips: deals.map((x) => ({ label: x.name + (x.on ? ' (counted)' : ''), pressed: x.id === dealIdSel, bg: x.id === dealIdSel ? '#FFC83D' : '#FFFFFF', onClick: () => this.set({ dealSel: x.id }) })), onAddDeal: () => addDeal(), noDeals: deals.length === 0 };
      if (!dsel) return o;
      const yr0 = new Date().getFullYear();
      o.dealName = dsel.name; o.onDealName = (e) => updDeal({ name: e.target.value.slice(0, 40) }); o.onDealDup = () => addDeal(dsel); o.onDealDel = delDeal;
      const pcs = (n) => n.toFixed(1).replace(/\.0$/, '') + '%';
      o.dealA = [dSl('buyIn', 'When would you buy?', 0, 15, 1, (n) => n === 0 ? 'Now (' + yr0 + ')' : yr0 + n + ' (in ' + n + (n === 1 ? ' year)' : ' years)'), 'Years from now. The price below is in today\'s dollars, and we assume prices rise with inflation until then.'), dSl('price', 'Purchase price', 200000, 3000000, 10000, money, 'In today\'s dollars.'), dSl('dep', 'Your deposit', 5, 100, 1, (n) => n + '% (' + money((Number(dsel.price) || 0) * n / 100) + ')', 'Under 20% usually adds lenders mortgage insurance, which is not counted here.'), dSl('buyCostPct', 'Stamp duty, legals and other buying costs', 0, 10, 0.5, pcs, 'About 4% to 6% of the price, depending on the state.')];
      o.ptypeOpts = [['pi', 'Principal and interest'], ['io', 'Interest only']].map((t) => ({ label: t[1], pressed: dsel.ptype === t[0], bg: dsel.ptype === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updDeal({ ptype: t[0] }) }));
      o.dealB = [dSl('rate', 'Loan interest rate', 3, 10, 0.05, (n) => n.toFixed(2) + '%', 'Investment loans are often a little dearer than home loans. Fixed for the whole loan here.')].concat(dsel.ptype === 'pi' ? [dSl('term', 'Loan length', 10, 30, 1, (n) => n + ' years', '')] : []).concat([dSl('extra', 'Extra you pay off each month', 0, 5000, 50, money, 'On top of the normal repayment. It goes straight off the loan.')]);
      o.dealC = [dSl('rent', 'Rent you charge a week', 150, 2000, 10, money, 'In today\'s dollars. We assume rent keeps up with inflation unless you change it below.'), dSl('vac', 'Weeks empty a year', 0, 10, 0.5, (n) => n + (n === 1 ? ' week' : ' weeks'), 'Between tenants, plus time to find a new one.'), dSl('mgmt', 'Agent fees', 0, 12, 0.5, pcs, 'Property manager, as a % of the rent you collect.')];
      o.dealCosts = [['cRates', 'Council rates and water'], ['cIns', 'Landlord insurance'], ['cRep', 'Repairs and maintenance'], ['cStrata', 'Strata or body corporate'], ['cLand', 'Land tax'], ['cOther', 'Anything else']].map((c) => ({ label: c[1] + ', $ a year', aria: c[1] + ' dollars a year', value: dsel[c[0]] || '', onChange: (e) => updDeal({ [c[0]]: Math.max(0, Number(e.target.value) || 0) }) }));
      o.dealD = [dSl('growth', 'Price growth a year', 0, 8, 0.5, pcs, 'Before inflation. Long-run averages are often quoted at 5% to 6%; 4% is a cautious start.'), dSl('rentG', 'Rent growth above inflation', -2, 3, 0.25, pcs, '0% means rent just keeps up with prices.'), dSl('tax', 'Your tax rate on extra income', 0, 47, 1, (n) => n === 0 ? 'Ignore tax' : n + '%', 'Rental profit is taxed at your rate, and a rental loss can reduce your tax. Rates for 2026-27 are assumed. Please check yours; the Medicare levy adds about 2%. Set 0 to ignore tax.'), dSl('depr', 'Tax depreciation a year', 0, 15000, 250, money, 'A tax deduction with no cash cost, for the building and fittings. A quantity surveyor can estimate it.')];
      o.exitOpts = [['keep', 'Keep it'], ['years', 'Sell after the years below'], ['retire', 'Sell when I retire']].map((t) => ({ label: t[1], pressed: (dsel.exit || 'keep') === t[0], bg: (dsel.exit || 'keep') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => updDeal({ exit: t[0] }) }));
      o.dealE = [dSl('hold', 'Years to look at', 2, 30, 1, (n) => n + ' years', 'The results below look at what you would have if you sold after this long. It is also the sale date if you pick "Sell after the years below".'), dSl('sellPct', 'Selling costs', 0, 6, 0.25, pcs, 'Agent commission, marketing and legals.'), dSl('live', 'Years you live in it', 0, 30, 1, (n) => n === 0 ? 'Never' : n + (n === 1 ? ' year' : ' years'), 'While it is your main home it earns no rent, and the share of the gain from those years is free of capital gains tax. One year of 15 frees about one fifteenth, not all of it. Only one main home at a time, and the exemption covers up to 2 hectares. Check with your accountant.')];
      const horizon = Math.max(1, Math.min(Math.round(Number(dsel.hold) || 10), 95 - sh.age - Math.round(Number(dsel.buyIn) || 0) - 1));
      const ms = this.dealSim(Object.assign({}, dsel, { exit: 'years', hold: horizon }), sh, raD);
      const r1 = ms.rows[0];
      if (!r1) { o.dealVerdict = 'Pick a buying year that is earlier.'; o.dealStats = []; return o; }
      const price = Number(dsel.price) || 0, rentYr = r1.rent;
      const grossY = price > 0 ? (Number(dsel.rent) || 0) * 52 / price * 100 : 0, netY = price > 0 ? (r1.rent - r1.mgmt - r1.fixed) / price * 100 : 0;
      const stress = this.dealSim(Object.assign({}, dsel, { rate: (Number(dsel.rate) || 0) + 2, exit: 'keep' }), sh, raD).rows[0];
      const be = (r1.fixed + r1.interest + r1.principal) / Math.max(1, (52 - (Number(dsel.vac) || 0)) * (1 - (Number(dsel.mgmt) || 0) / 100));
      const flows = [-ms.upfront].concat(ms.rows.map((q, k) => q.net + (k === ms.rows.length - 1 ? ms.saleNet : 0)));
      const npv = (rt) => flows.reduce((a, v, k) => a + v / Math.pow(1 + rt, k), 0);
      let lo = -0.9, hi = 1.5, irr = null; if (npv(lo) * npv(hi) < 0) { for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid; } irr = (lo + hi) / 2; }
      const profit = flows.reduce((a, v) => a + v, 0), sale = ms.sale;
      const cfM = r1.net / 12, preM = r1.pre / 12;
      o.dealStats = [
        { k: 'CASH YOU NEED UP FRONT', v: money(ms.upfront), sub: 'Deposit and buying costs, in today\'s dollars', c: '#1B2340' },
        { k: 'LOAN', v: money(ms.loan0), sub: (100 - (Number(dsel.dep) || 0)) + '% of the price, first year repayments about ' + money((r1.interest + r1.principal) / 12) + ' a month', c: '#1B2340' },
        { k: 'RENT YIELD', v: grossY.toFixed(1) + '% gross', sub: netY.toFixed(1) + '% after running costs, before the loan', c: '#1B2340' },
        { k: 'EACH MONTH, BEFORE TAX', v: dkf(preM), sub: preM >= 0 ? 'Rent covers the property and the loan' : 'You top it up from your pay', c: preM >= 0 ? '#157A55' : '#B3261E' },
        { k: 'EACH MONTH, AFTER TAX', v: (Number(dsel.tax) || 0) > 0 ? dkf(cfM) : 'Tax ignored', sub: (Number(dsel.tax) || 0) > 0 ? (r1.tax > 0 ? 'About ' + money(r1.tax / 12) + ' a month of tax on the profit' : 'A loss lowers your tax by about ' + money(-r1.tax / 12) + ' a month') : 'Set your tax rate below to see it', c: cfM >= 0 ? '#157A55' : '#B3261E' },
        { k: 'RENT TO BREAK EVEN', v: money(be) + ' a week', sub: (Number(dsel.rent) || 0) >= be ? 'Your rent is above this' : 'Your rent is below this, so it costs you each month', c: (Number(dsel.rent) || 0) >= be ? '#157A55' : '#B3261E' },
        { k: 'IF INTEREST RATES RISE 2%', v: dkf(stress.pre / 12) + ' a month', sub: 'Before tax, in the first year', c: stress.pre / 12 >= 0 ? '#157A55' : '#B3261E' },
        { k: 'IF YOU SOLD AFTER ' + horizon + ' YEARS', v: dkf(sale.net), sub: 'In your pocket: ' + money(sale.price) + ' sale price, less ' + money(sale.costs) + ' selling costs, ' + money(sale.loan) + ' loan' + (sale.cgt > 0 ? ' and ' + money(sale.cgt) + ' capital gains tax' : '') + (sale.free > 0 ? '. About ' + Math.round(sale.free * 100) + '% of the gain is free because you lived there' : ''), c: '#1B2340' },
        { k: 'TOTAL PROFIT, ' + horizon + ' YEARS', v: dkf(profit), sub: 'All cash in and out, including the sale', c: profit >= 0 ? '#157A55' : '#B3261E' },
        { k: 'YOUR RETURN A YEAR', v: irr === null ? 'n/a' : (irr * 100).toFixed(1) + '%', sub: 'After inflation, on the cash you put in (includes the sale)', c: irr !== null && irr > 0.02 ? '#157A55' : '#3A4266' }
      ];
      o.dealVerdict = (cfM >= 0 ? 'It pays for itself: about ' + money(cfM) + ' a month left over' : 'It costs you about ' + money(-cfM) + ' a month to hold') + (Number(dsel.tax) > 0 ? ' after tax' : ' (tax ignored)') + ', and needs ' + money(ms.upfront) + ' up front. If you sold after ' + horizon + ' years you would be ' + (profit >= 0 ? 'about ' + money(profit) + ' ahead' : 'about ' + money(-profit) + ' behind') + (irr === null ? '' : ', roughly ' + (irr * 100).toFixed(1) + '% a year after inflation') + '.';
      // Retirement impact
      const dealsWith = (on) => deals.map((x) => x.id === dealIdSel ? Object.assign({}, x, { on }) : x);
      const cOn = this.calcC(Object.assign({}, sh, { deals: dealsWith(true) }), act), cOff = this.calcC(Object.assign({}, sh, { deals: dealsWith(false) }), act);
      const ea = (c) => c.earliest === null ? 'Not by 75' : 'Age ' + c.earliest, cush = (c) => c.needA >= 8.9e6 ? 'Super locked' : dkf(c.have - c.needA);
      const dEa = cOn.earliest !== null && cOff.earliest !== null ? cOff.earliest - cOn.earliest : null;
      o.dealImpact = [
        { k: 'EARLIEST RETIREMENT', v: ea(cOn), sub: (dEa === null ? (cOn.earliest === cOff.earliest ? 'same as without it' : cOn.earliest === null ? 'out of reach with it' : 'now reachable with it') : dEa === 0 ? 'same as without it' : Math.abs(dEa) + (Math.abs(dEa) === 1 ? ' year ' : ' years ') + (dEa > 0 ? 'sooner' : 'later') + ' than without it (' + ea(cOff) + ')'), c: dEa === null ? '#1B2340' : dEa > 0 ? '#157A55' : dEa < 0 ? '#B3261E' : '#1B2340' },
        { k: 'CUSHION AT ' + cOn.ra, v: cush(cOn), sub: 'was ' + cush(cOff) + ' without it', c: '#1B2340' },
        { k: 'READY AT ' + cOn.ra, v: cOn.pct + '%', sub: 'was ' + cOff.pct + '% without it', c: '#1B2340' }
      ];
      o.dealImpactNote = 'Worked out in the plan with this scenario\'s settings (' + act.name + '). ' + (Number(dsel.buyIn) > 0 ? 'The deposit comes out of your savings and shares in ' + (yr0 + Math.round(Number(dsel.buyIn))) + '. ' : 'The deposit comes out of your savings and shares now. ') + 'Not counted: the property in the Age Pension assets test, lenders mortgage insurance, and any change to your own home.';
      o.dealOn = !!dsel.on; o.dealOnText = dsel.on ? 'Counted in my plan (tap to stop)' : 'Count it in my plan'; o.onDealOn = () => updDeal({ on: !dsel.on });
      const dealEx = s.scenarios.find((x) => (x.mods || []).some((m) => m && m.type === 'deal' && m.dealId === dealIdSel));
      o.dealScenText = dealEx ? 'Open its scenario' : 'Try it as a scenario';
      o.onDealScen = () => {
        const bid = baseSc.id, here = act.id, close = () => this.setState({ toast: null });
        const go = (id) => { this.set({ active: id }); this.setState({ toast: null }); };
        const back = (curr) => curr === bid ? { label: 'Stay in baseline', onClick: close } : { label: 'Back to baseline', onClick: () => go(bid) };
        if (dealEx) {
          this.set({ active: dealEx.id });
          this.setState({ toast: { title: 'Opened the scenario', text: 'You are now looking at "' + dealEx.name + '": your baseline plus this purchase. Anything you change in the baseline still flows into it.', acts: [back(dealEx.id).label === 'Stay in baseline' ? { label: 'Close', onClick: close } : back(dealEx.id)] } });
          return;
        }
        const id = s.nextId, nm = 'Buy ' + dsel.name;
        this.set({ scenarios: s.scenarios.concat([Object.assign({}, baseSc, { id, name: nm, mods: [{ id: qid('b'), type: 'deal', on: true, dealId: dealIdSel, deal: Object.assign({}, dsel) }] })]), nextId: id + 1 });
        this.setState({ toast: { title: 'Scenario created', text: '"' + nm + '" is your baseline plus this purchase. ' + (here === bid ? 'You are still looking at your baseline.' : 'You are looking at another scenario.') + ' Changes you make to the baseline flow into it, except what this scenario adds or overrides.', acts: [{ label: 'Move to "' + nm + '"', primary: true, onClick: () => go(id) }, back(here)] } });
      };
      // chart: equity vs cash in
      const H = ms.rows.length, ser = [{ name: 'Property equity (value minus loan)', color: '#2E9E78', w: '3.5', dash: '', pts: ms.rows.map((q) => q.equity) }, { name: 'Cash in and out so far', color: '#E8683A', w: '3', dash: '', pts: ms.rows.map((q) => q.cum) }, { name: 'Total position', color: '#1B2340', w: '2.5', dash: '7 5', pts: ms.rows.map((q) => q.equity + q.cum) }];
      const start = [ -ms.upfront ]; // year 0 cash position
      const all0 = [0].concat(start); ser.forEach((q) => q.pts.forEach((v) => all0.push(v)));
      let vmax = Math.max.apply(null, all0), vmin = Math.min.apply(null, all0); if (vmax - vmin < 1) vmax = vmin + 1; const pad = (vmax - vmin) * 0.07; vmax += pad; vmin -= pad;
      const W = 1000, TT = 10, BB = 150, XX = (k) => k / Math.max(1, H) * W, YY = (v) => BB - (v - vmin) / (vmax - vmin) * (BB - TT);
      const lineOf = (arr, y0) => [y0].concat(arr).map((v, k) => XX(k).toFixed(1) + ',' + YY(v).toFixed(1)).join(' ');
      o.dealChart = { lines: [{ pts: lineOf(ser[0].pts, (Number(dsel.price) || 0) * (Number(dsel.dep) || 0) / 100), color: ser[0].color, w: ser[0].w, dash: '' }, { pts: lineOf(ser[1].pts, -ms.upfront), color: ser[1].color, w: ser[1].w, dash: '' }, { pts: lineOf(ser[2].pts, (Number(dsel.price) || 0) * (Number(dsel.dep) || 0) / 100 - ms.upfront), color: ser[2].color, w: ser[2].w, dash: '7 5' }], zeroY: YY(0).toFixed(1), top: dkf(vmax - pad), bottom: dkf(vmin + pad), ticks: [0, Math.round(H / 2), H].filter((v, k, a) => a.indexOf(v) === k).map((k) => ({ label: k === 0 ? 'buy' : 'year ' + k, style: 'position:absolute;top:0;left:' + (k / Math.max(1, H) * 100).toFixed(1) + '%;transform:translateX(' + (k === 0 ? '0' : k === H ? '-100%' : '-50%') + ');white-space:nowrap' })) };
      o.dealLegend = ser.map((q) => ({ name: q.name, color: q.color, dash: !!q.dash }));
      o.dealRows = ms.rows.map((q) => ({ yr: String(q.k), a: money(q.rent), b: dkf(-(q.mgmt + q.fixed)), c: dkf(-(q.interest + q.principal)), d: dkf(-q.tax), e: dkf(q.net), f: money(q.value), g: money(q.equity), ec: q.net >= 0 ? '#157A55' : '#B3261E' }));
      o.dealTableOpen = !!s.dealTable; o.onDealTable = () => this.set({ dealTable: !s.dealTable }); o.dealTableText = s.dealTable ? 'Hide year by year' : 'Show year by year';
      o.dealNoteTax = '';
      return o;
    })();
    const propsOwned = (Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ pv: sh.pv, loan: sh.loan }] : [])).length;
    const propSumTxt = (propsOwned ? 'You own ' + propsOwned + (propsOwned === 1 ? ' investment property' : ' investment properties') : 'No investment property owned') + '. ' + (deals.length ? deals.length + (deals.length === 1 ? ' purchase idea' : ' purchase ideas') + (deals.some((x) => x.on) ? ', ' + deals.filter((x) => x.on).length + ' counted in your plan' : ', none counted in your plan') + '.' : 'Thinking of buying one? Test it here.');
    // Bills by account, and what is coming up
    const fort = (n) => n * 12 / 26;
    const lineText = (c) => c.freq === 'once' ? money(c.amt || 0) + ' once' : money(amtOf(c)) + ' ' + fr(c)[1].toLowerCase();
    const groupsB = accts.map((a) => ({ id: a.id, name: a.name })).concat([{ id: '', name: 'Not assigned yet' }]);
    const saveBills = costs.filter(isSave);
    const looseBills = saveBills.filter((c) => !(potAcct && c.acct === potAcct.id));
    const sumNow = (l) => l.reduce((t, c) => t + (Number(c.now) || 0), 0);
    const potMoNow = sumNow(saveBills.filter((c) => potAcct && c.acct === potAcct.id));
    const potOn = saveBills.length > 0;
    const potLoose = looseBills.length > 0;
    const potMsg = !potOn ? '' : potLoose
      ? looseBills.length + (looseBills.length === 1 ? ' yearly or quarterly bill' : ' yearly or quarterly bills') + ' (' + money(sumNow(looseBills)) + ' a month) ' + (looseBills.length === 1 ? 'is' : 'are') + ' not going into a saving pot, so that money could get spent before the bill arrives. ' + (potAcct ? 'Move ' + (looseBills.length === 1 ? 'it' : 'them') + ' to ' + potAcct.name + '?' : 'Create a saving pot and move ' + (looseBills.length === 1 ? 'it' : 'them') + ' there?')
      : '\u2713 Move ' + money(fort(potMoNow)) + ' a fortnight (' + money(potMoNow) + ' a month) into ' + potAcct.name + ' to cover your yearly and quarterly bills. Treat it as already spent.';
    const potBtn = potLoose ? (potAcct ? 'Move to ' + potAcct.name : 'Create a saving pot') : '';
    const onPot = () => {
      let acc = accts, pot = potAcct;
      if (!pot) { pot = { id: 'ac' + Date.now(), name: 'Saving pot', pot: true }; acc = accts.concat([pot]); }
      const ids = {}; looseBills.forEach((c) => { ids[c.id] = 1; });
      this.updSh({ accounts: acc, costs: costs.map((c) => ids[c.id] ? Object.assign({}, c, { acct: pot.id }) : c) });
    };
    const billCards = groupsB.map((g) => {
      const ls = cf.costLines.filter((L) => (acctName(L.c.acct) ? L.c.acct : '') === g.id);
      const mo = ls.reduce((t, L) => t + cf.lineVal(L, sy), 0);
      return { name: g.name, pot: !!(accts.find((a) => a.id === g.id) || {}).pot, has: ls.length > 0, moN: mo, moS: money(mo), foS: money(fort(mo)), n: ls.length + (ls.length === 1 ? ' bill' : ' bills'),
        lines: ls.filter((L) => (L.c.now || 0) > 0 || L.c.freq === 'once').map((L) => ({ name: L.c.name, what: lineText(L.c) + (L.c.via ? ' · ' + L.c.via : ''), mo: money(cf.lineVal(L, sy)) + '/mo' })) };
    }).filter((g) => g.has);
    const todayD = new Date(); todayD.setHours(0, 0, 0, 0);
    const limD = new Date(todayD); limD.setFullYear(limD.getFullYear() + 1);
    const coming = [];
    costs.forEach((c) => {
      if (!c.due || ['q', 'a', 'once'].indexOf(c.freq) < 0) return;
      const d0 = new Date(c.due + 'T00:00:00'); if (isNaN(d0)) return;
      const stepM = c.freq === 'q' ? 3 : 12; let d = new Date(d0);
      if (c.freq === 'once') { if (d >= todayD && d <= limD) coming.push({ d, c }); return; }
      for (let k = 0; d < todayD && k < 400; k++) d.setMonth(d.getMonth() + stepM);
      for (let k = 0; d <= limD && k < 10; k++) { coming.push({ d: new Date(d), c }); d.setMonth(d.getMonth() + stepM); }
    });
    coming.sort((p, q) => p.d - q.d);
    const comingUp = coming.map((x) => ({ date: x.d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }), name: x.c.name, amt: money(amtOf(x.c)), where: [acctName(x.c.acct), x.c.via].filter(Boolean).join(' · ') || 'No account set' }));
    const undated = costs.filter((c) => ['q', 'a'].indexOf(c.freq) >= 0 && !c.due).length;
    const acctRows = accts.map((a) => ({ potTxt: a.pot ? 'Saving pot \u2713' : 'Saving pot?', potBg: a.pot ? '#CFF5E3' : '#FFFFFF', potAria: (a.pot ? 'Stop using ' : 'Use ') + a.name + ' as your saving pot for yearly bills', onPot: () => this.updSh({ accounts: accts.map((x) => Object.assign({}, x, { pot: x.id === a.id ? !a.pot : false })) }), name: a.name, aria: 'Account name', descV: acctDesc(a), descPh: 'What is this account for?', descAria: 'What ' + (a.name || 'this account') + ' is for', onDesc: (e) => this.updSh({ accounts: accts.map((x) => x.id === a.id ? Object.assign({}, x, { desc: String(e.target.value || '').slice(0, 200) }) : x) }), delAria: 'Delete account ' + a.name, onName: (e) => this.updSh({ accounts: accts.map((x) => x.id === a.id ? Object.assign({}, x, { name: e.target.value.slice(0, 30) }) : x) }), onDel: () => this.updSh({ accounts: accts.filter((x) => x.id !== a.id) }) }));
    const inhAges = inh.some((x) => x.fromAge > 0);
    const scenRow = (label, mode) => { const cc = this.calc(Object.assign({}, sh, { inherit: inh.map((x) => Object.assign({}, x, { timing: mode })) }), act, false, true); return { label, text: cc.pct + '% ready at ' + ra + ', earliest ' + eaOf(cc) + '.' }; };
    const inhScen = inh.length && inhAges ? [{ label: 'Without any inheritance', text: noInh.pct + '% ready at ' + ra + ', earliest ' + eaOf(noInh) + '.' }, scenRow('If it arrives earlier than expected', 'early'), scenRow('If it arrives when expected', 'exp'), scenRow('If it arrives later than expected', 'late')] : [];
    const inhVerdict = inh.length === 0 ? 'Nothing added yet. The plan assumes no inheritance, which is the safe way to plan.' : 'Counting ' + money(inhExpected) + ' of expected inheritance (after sharing and "how sure"). At ' + ra + ': ' + noInh.pct + '% ready without it (earliest ' + eaOf(noInh) + ') and ' + r.pct + '% with it (earliest ' + eaOf(r) + ').';


    const debts = sh.debts || [];
    const setDebts = (fn) => this.updSh({ debts: fn(debts) });
    const updDebt = (id, patch) => setDebts((ds) => ds.map((d) => { if (d.id !== id) return d; if (patch.bal !== undefined && patch.balAt === undefined && (d.balAt || patch.bal !== d.bal)) patch = Object.assign({}, patch, { balAt: isoDay() }); const m = Object.assign({}, d, patch), t = loanType(m); if (isCard(m)) { if (m.rateStd === undefined) m.rateStd = Number(m.rate) || 0; m.rate = cardEq(m); } else if (isNov(m)) { m.pay = novPreOf(m) + (Number(m.novPost) || 0); if (Number(m.novPay) > 0 && Number(m.novLeft) > 0) m.bal = Math.round((Number(m.novLeft) * Number(m.novPay) + (Number(m.novRes) || 0)) * 100) / 100; } else if (t === 'free') m.rate = 0; else if (t === 'call') { m.rate = 0; m.pay = 0; } else if (t === 'io' || t === 'gift') { const b = Number(m.bal) || 0; m.rate = b > 0 ? Math.round((Number(m.pay) || 0) * 12 / b * 10000) / 100 : 0; } return m; }));
    const setDebtType = (d, t) => { const wasCard = isCard(d), patch = { type: t === 'pi' ? undefined : t }; if (wasCard && t !== 'card') { patch.rate = d.rateStd !== undefined ? d.rateStd : d.rate; patch.rateStd = undefined; } if (!wasCard && t === 'card') patch.rateStd = d.rate; if (!isNov(d) && t === 'nov') { patch.novWho = d.novWho || 'A'; } if (isNov(d) && t !== 'nov') { patch.pay = novPreOf(d) + Number(d.novPost || 0) || d.pay; } if (!wasCard && loanType(d) === 'pi' && t !== 'pi') patch.rate0 = d.rate; if (!wasCard && t === 'pi' && d.rate0 !== undefined) { patch.rate = d.rate0; patch.rate0 = undefined; } if (t === 'call' && loanType(d) !== 'call') patch.pay0 = d.pay; if (loanType(d) === 'call' && t !== 'call' && d.pay0 !== undefined) { patch.pay = d.pay0; patch.pay0 = undefined; } updDebt(d.id, patch); };
    const debtRows = debts.map((d) => ({ name: d.name, bal: d.bal, rate: isCard(d) && d.rateStd !== undefined ? d.rateStd : d.rate, pay: d.pay, nameAria: 'Name of this loan', balAria: 'Amount still owing: ' + d.name, rateAria: 'Interest rate percent: ' + d.name, payAria: 'Repayment dollars a month: ' + d.name, delAria: 'Delete ' + d.name,
      onName: (e) => updDebt(d.id, { name: e.target.value.slice(0, 60) }), onBal: (e) => updDebt(d.id, { bal: num(e) }), onRate: (e) => updDebt(d.id, isCard(d) ? { rateStd: num(e) } : { rate: num(e) }), onPay: (e) => updDebt(d.id, { pay: num(e) }), onDelete: () => setDebts((ds) => ds.filter((x) => x.id !== d.id)), rateEd: loanType(d) === 'pi', rateRO: loanType(d) !== 'pi', payEd: loanType(d) !== 'call' && !isNov(d), payRO: loanType(d) === 'call' || isNov(d), rateTip: (loanType(d) === 'free' || loanType(d) === 'call') ? 'Interest free, so the rate is 0' : 'Worked out from what you pay each month, because you pay interest only' }));
    const monthYear = (n) => { const d = new Date(); d.setMonth(d.getMonth() + n); return MONTHS[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear(); };
    const spanTxt = (n) => { const y = Math.floor(n / 12), m = n % 12; return (y ? y + (y === 1 ? ' year' : ' years') : '') + (y && m ? ' ' : '') + (m ? m + (m === 1 ? ' month' : ' months') : '') || '0 months'; };
    const loanRun = (bal, rate, pay, mRet, off, ser) => {
      const i = rate / 1200; let b = bal, interest = 0, n = 0, balRet = bal > 0 ? null : 0; const pts = [bal];
      if (mRet === 0 && balRet === null) balRet = bal;
      for (; n < 1200 && b > 0.005; n++) {
        const it = Math.max(0, b - (off || 0)) * i; interest += it; b = b + it - Math.min(pay, b + it);
        if (n + 1 === mRet) balRet = b;
        if ((n + 1) % 12 === 0) pts.push(Math.max(0, b));
        if (pay <= it && n > 600) break;
      }
      const cleared = b <= 0.005; if (cleared && pts[pts.length - 1] > 0) pts.push(0);
      return { n: cleared ? n : null, interest, balRet: balRet === null ? (cleared ? 0 : b) : balRet, pts };
    };
    const calcFor = (d) => {
      const lc = (s.lcalc || {})[d.id] || {};
      const open = !!lc.open, lump = Math.max(0, Number(lc.lump) || 0), extra = Math.max(0, Number(lc.extra) || 0), off0 = Math.max(0, Number(lc.off) || 0);
      const setLc = (patch) => this.set({ lcalc: Object.assign({}, s.lcalc || {}, { [d.id]: Object.assign({}, lc, patch) }) });
      const out = { calcOpen: open, calcBg: open ? '#FFE08A' : '#fff', calcBtn: open ? 'Hide loan calculator' : 'Loan calculator', onCalcToggle: () => setLc({ open: !open }), calcStats: [], calcRes: [], hasRes: false, pl: { on: false }, lumpV: lump || '', extraV: extra || '', onLump: (e) => setLc({ lump: num(e) }), onExtra: (e) => setLc({ extra: num(e) }), lumpAria: 'One-off payment now: ' + d.name, extraAria: 'Extra each month: ' + d.name, chips: [], calcNote: '' };
      { const lt = loanType(d), typeOpen = !!lc.intOpen, TIP = { pi: 'Capital and interest', io: 'Interest only', free: 'Interest free', gift: 'Family loan, rest is a gift', call: 'Free, can be called in' };
        const lf0 = loanFor(sh, d, this.homeLoanIds(sh)), as0 = lf0.kind === 'asset' ? (sh.assets || []).find((x) => x.id === lf0.ref) : null, pur = lt === 'pi' && !isCard(d) && !isNov(d) ? (lf0.kind === 'home' ? 'home' : lf0.kind === 'prop' ? 'prop' : lf0.kind === 'asset' ? (isVehicle(as0) ? 'car' : 'asset') : '') : '';
        Object.assign(out, { canTry: true, tPi: lt === 'pi' && !isCard(d) && !isNov(d) && !pur, tHome: pur === 'home', tProp: pur === 'prop', tCar: pur === 'car', tAsset: pur === 'asset', tNov: isNov(d), tCard: isCard(d), tIo: lt === 'io', tFree: lt === 'free', tGift: lt === 'gift', tCall: lt === 'call', typeBg: typeOpen ? '#FFE08A' : (lt === 'pi' && !isCard(d) && !isNov(d) ? '#fff' : '#E3F0FF'), typeTip: 'Loan type: ' + (isCard(d) ? 'Credit card' : isNov(d) ? 'Novated lease' : TIP[lt]) + (pur ? ' (for ' + lf0.label + ')' : '') + '. Tap to change.', typeOpen, onTypeToggle: () => setLc(typeOpen ? { intOpen: false } : { intOpen: true, dTab: 'type' }),
          typeOpts: LOAN_TYPES.map((o) => ({ label: o.name, sub: o.sub, isPi: o.id === 'pi', isIo: o.id === 'io', isFree: o.id === 'free', isGift: o.id === 'gift', isCall: o.id === 'call', isCard: o.id === 'card', isNov: o.id === 'nov', pressed: (isCard(d) ? 'card' : isNov(d) ? 'nov' : lt) === o.id, bg: (isCard(d) ? 'card' : isNov(d) ? 'nov' : lt) === o.id ? '#FFE08A' : '#fff', short: ({ pi: 'Pay it down', io: 'Interest only', free: 'Interest free', call: 'Call-in', gift: 'Gift', card: 'Credit card', nov: 'Novated lease' })[o.id] || o.name, onClick: () => { setDebtType(d, o.id); } })),
          hasTypeNote: lt !== 'pi', typeNote: lt === 'io' ? 'Interest only: you pay just the interest, so what you owe stays at ' + money(d.bal) + '. The plan takes it from your savings when you retire.' : lt === 'free' ? 'Interest free: nothing is charged. Every repayment comes straight off what you owe.' : lt === 'call' ? 'Free and can be called in: no interest and no repayments, but ' + 'it can be asked for back at any time. It counts as owing, so the plan takes ' + money(d.bal) + ' from your savings at retirement.' : lt === 'gift' ? 'Family loan, rest is a gift: you pay interest only and it never has to be paid back. It is not taken off your savings at retirement, and the interest keeps being paid in retirement.' : '' }); }
      if (!open) return out;
      const mRet = Math.max(0, Math.round((act.retire - sh.age) * 12));
      const cur = loanRun(d.bal, d.rate, d.pay, mRet);
      const i = d.rate / 1200, need = mRet > 0 && d.bal > 0 ? (i > 0 ? d.bal * i / (1 - Math.pow(1 + i, -mRet)) : d.bal / mRet) : 0;
      out.calcStats = [
        { k: 'PAID OFF', v: d.bal <= 0 ? 'Nothing owing' : cur.n === null ? 'Not at this repayment' : spanTxt(cur.n) + ' (' + monthYear(cur.n) + ')' },
        { k: 'INTEREST STILL TO PAY', v: cur.n === null ? (d.rate > 0 ? 'Keeps growing' : 'None, it is interest free') : money(cur.interest) },
        { k: 'OWING AT AGE ' + act.retire, v: d.bal <= 0 || cur.balRet < 1 ? 'Cleared by then' : money(cur.balRet) },
        { k: 'TO CLEAR IT BY THEN', v: d.bal <= 0 ? '' : mRet === 0 ? 'You are there' : money(need) + ' a month' }
      ];
      if (d.type === 'call') { out.canTry = false; const liq = (Number(sh.cash) || 0) + (Number(sh.shares) || 0); out.calcStats = [
        { k: 'PAID OFF', v: 'Only if it is called in' },
        { k: 'WHAT YOU PAY', v: 'Nothing, it is interest free' },
        { k: 'OWING AT AGE ' + act.retire, v: d.bal <= 0 ? 'Nothing' : money(d.bal) },
        { k: 'IF IT IS CALLED IN NOW', v: d.bal <= 0 ? 'Nothing owing' : liq >= d.bal ? 'You could repay it from cash and shares' : 'You are ' + money(d.bal - liq) + ' short in cash and shares' }]; }
      else if (d.type === 'io' || d.type === 'gift') { const gf = d.type === 'gift'; out.canTry = false; out.calcStats = [
        { k: 'PAID OFF', v: gf ? 'Never, it is a gift' : 'At ' + act.retire + ', from your savings' },
        { k: 'WHAT YOU PAY', v: money(Number(d.pay) || 0) + ' a month, all interest' },
        { k: 'OWING AT AGE ' + act.retire, v: d.bal <= 0 ? 'Nothing' : money(d.bal) + (gf ? ', not repaid' : '') },
        { k: gf ? 'TO CLEAR IT BY THEN' : 'FROM SAVINGS AT ' + act.retire, v: gf ? 'Nothing to clear' : money(d.bal) }]; }
      out.chips = [10000, 50000, 100000].filter((v) => v < d.bal).map((v) => ({ label: money(v), onClick: () => setLc({ lump: v }) })).concat(d.bal > 0 ? [{ label: 'Clear it: ' + money(d.bal), onClick: () => setLc({ lump: Math.round(d.bal) }) }] : []);
      if (lump > 0 || extra > 0 || off0 > 0) {
        const lumpU = Math.min(lump, d.bal), nb = Math.max(0, d.bal - lumpU), np = d.pay + extra;
        const nw = loanRun(nb, d.rate, np, mRet, off0);
        const fromCash = Math.min(lumpU, sh.cash || 0), fromShares = Math.min(lumpU - fromCash, sh.shares || 0), uncovered = lumpU - fromCash - fromShares;
        const shM = Object.assign({}, sh, { debts: debts.map((x) => x.id === d.id ? Object.assign({}, x, { bal: nb, pay: np }) : x), cash: (sh.cash || 0) - fromCash, shares: (sh.shares || 0) - fromShares });
        const cc = uncovered > 0 ? null : this.calcC(shM, act);
        const dn = cur.n !== null && nw.n !== null ? cur.n - nw.n : null;
        out.hasRes = true;
        out.calcRes = [
          { k: 'NEW PAYOFF', v: nb <= 0 ? 'Cleared now' : nw.n === null ? 'Not at this repayment' : spanTxt(nw.n) + ' (' + monthYear(nw.n) + ')' },
          { k: 'SOONER BY', v: dn === null ? (cur.n === null && nw.n !== null ? 'Now it clears' : '') : (nb <= 0 ? spanTxt(cur.n) : spanTxt(dn)) },
          { k: 'INTEREST SAVED', v: cur.n === null ? (nw.n === null ? '' : 'It stops growing') : money(Math.max(0, cur.interest - (nw.n === null ? cur.interest : nw.interest))) },
          { k: 'YOUR EARLIEST RETIREMENT', v: cc === null ? 'Not enough cash and shares' : cc.earliest === r.earliest ? (r.earliest === null ? 'Not by 75, same' : 'Age ' + r.earliest + ', same') : (cc.earliest === null ? 'Not by 75' : 'Age ' + cc.earliest) + (r.earliest === null ? '' : ' (was ' + r.earliest + ')') }
        ];
        out.calcNote = (lump > d.bal ? 'That is more than you owe on this loan, so only ' + money(d.bal) + ' is used. ' : '') + (uncovered > 0 ? 'The payment is more than your cash and shares together, so the effect on your retirement date is not worked out. ' : fromShares > 0 ? 'It uses all your savings in the bank, then ' + money(fromShares) + ' from shares. ' : lumpU > 0 ? 'It comes out of your savings in the bank. ' : '') + (uncovered > 0 ? '' : 'Taking money out of savings or shares also lowers what you have to retire on, and the earliest age above already counts that.');
      }
      if (out.canTry && d.bal > 0) {
        const pay = Number(d.pay) || 0, rate = Number(d.rate) || 0, i = rate / 1200, nowD = new Date(), YN = nowD.getFullYear();
        const off = Math.max(0, Number(lc.off) || 0), nb = Math.max(0, d.bal - Math.min(lump, d.bal)), np = pay + extra, hasTry = lump > 0 || extra > 0 || off > 0;
        const pm = (B, rt, M) => M <= 0 ? B : (rt > 0 ? B * (rt / 1200) / (1 - Math.pow(1 + rt / 1200, -M)) : B / M);
        const cu = loanRun(d.bal, rate, pay, mRet, 0, true), nw = hasTry ? loanRun(nb, rate, np, mRet, off, true) : null;
        const st = /^\d{4}-\d{2}$/.test(d.start || '') ? d.start : '', trm = Number(d.term) || 0;
        let endM = 0, minPay = 0;
        if (st && trm > 0) { endM = (Number(st.slice(0, 4)) + trm - YN) * 12 + (Number(st.slice(5, 7)) - 1 - nowD.getMonth()); if (endM > 0) minPay = pm(d.bal, rate, endM); }
        const sch = minPay > 0 ? loanRun(d.bal, rate, minPay, mRet, 0, true) : null;
        const yMax = Math.min(40, Math.max(cu.pts.length - 1, nw ? nw.pts.length - 1 : 0, sch ? sch.pts.length - 1 : 0, Math.ceil(mRet / 12) + 1, 5));
        const W = 600, Hh = 150, pL = 8, pR = 10, pT = 10, pB = 20, X = (y) => pL + (W - pL - pR) * y / yMax, Y = (v) => pT + (Hh - pT - pB) * (1 - Math.min(v, d.bal) / d.bal);
        const path = (pts) => pts.slice(0, yMax + 1).map((v, k) => (k ? 'L' : 'M') + X(k).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
        const step = yMax > 25 ? 10 : yMax > 12 ? 5 : yMax > 6 ? 2 : 1, ticks = []; for (let y = 0; y <= yMax; y += step) ticks.push({ x: X(y), label: String(YN + y).slice(2) === '' ? '' : String(YN + y), anchor: y === 0 ? 'start' : 'middle' });
        const rY = mRet / 12;
        // what would you do: ranked, each with a button that fills the try-it boxes
        const recs = [], saved = (r2) => Math.max(0, cu.interest - r2.interest);
        const needRet = mRet > 0 ? pm(d.bal, rate, mRet) : 0;
        if (mRet > 0 && cu.n !== null && cu.n <= mRet) recs.push({ ok: true, title: 'You are on track', body: 'At ' + money(pay) + ' a month this is gone by ' + monthYear(cu.n) + ', before you retire. No change needed.', btn: '', onTry: () => {} });
        else if (mRet > 0 && needRet > pay) { const ex = Math.ceil((needRet - pay) / 10) * 10, r2 = loanRun(d.bal, rate, pay + ex, mRet); recs.push({ ok: false, title: 'Clear it before you retire at ' + act.retire, body: 'Add ' + money(ex) + ' a month (' + money(pay + ex) + ' in all). You owe nothing when pay stops, and save about ' + money(saved(r2)) + ' of interest.', btn: 'Try it', onTry: () => setLc({ extra: ex, lump: 0, off: 0 }) }); }
        const fx = Math.round(pay / 12 / 5) * 5; if (fx > 0 && cu.n !== null) { const r2 = loanRun(d.bal, rate, pay + fx, mRet); if (saved(r2) >= 1000) recs.push({ ok: false, title: 'Pay fortnightly instead of monthly', body: 'Pay half your repayment every fortnight. That is 26 halves a year, one extra month of repayments, and about ' + money(fx) + ' extra a month. It saves about ' + money(saved(r2)) + ' of interest and ' + spanTxt(cu.n - r2.n) + '.', btn: 'Try it', onTry: () => setLc({ extra: fx, lump: 0, off: 0 }) }); }
        const idle = Math.max(0, (Number(sh.cash) || 0) - 10000), offT = Math.min(idle, d.bal); if (offT >= 10000 && i > 0) { const r2 = loanRun(d.bal, rate, pay, mRet, offT); if (saved(r2) >= 500) recs.push({ ok: false, title: 'Put idle cash in an offset account', body: 'Keeping ' + money(offT) + ' in an offset (and still $10,000 in the bank) cuts the interest you are charged by about ' + money(saved(r2)) + ', and you can still get at the money.', btn: 'Try it', onTry: () => setLc({ off: offT, extra: 0, lump: 0 }) }); }
        const ra = rate >= 6 ? 'At ' + rate + '%, every extra dollar here earns a guaranteed ' + rate + '%, with no tax. That is hard to beat, so extra repayments are a strong move.' : rate >= 4 ? 'At ' + rate + '% extra repayments are a safe, steady return. Compare with super and an offset account before locking money in.' : 'At ' + rate + '% this is cheap debt. Extra cash usually works harder in super or shares, so just keep paying on time.';
        // goal: gone by a year
        const tY = Number(lc.target) || 0, retYr = YN + Math.round(mRet / 12);
        const tM = tY > YN ? (tY - YN) * 12 - nowD.getMonth() : 0, tNeed = tM > 0 ? pm(nb, rate, tM) : 0, tEx = Math.max(0, Math.ceil((tNeed - pay) / 10) * 10);
        const tChips = [{ y: retYr, label: 'By retirement ' + retYr }, { y: YN + 5, label: 'In 5 years' }, { y: YN + 10, label: 'In 10 years' }, { y: YN + 15, label: 'In 15 years' }].filter((c, k, a) => c.y > YN && a.findIndex((z) => z.y === c.y) === k).map((c) => ({ label: c.label, pressed: tY === c.y, bg: tY === c.y ? '#FFE08A' : '#fff', onClick: () => setLc({ target: tY === c.y ? 0 : c.y }) }));
        const mM = Math.max(1, endM > 0 ? endM : (cu.n || 0)), base0 = pm(d.bal, rate, mM);
        const stress = [1, 2, 3].map((k) => { const p2 = pm(d.bal, rate + k, mM); return { k: 'Rates up ' + k + '%', v: money(p2) + ' a month', sub: '+' + money(Math.max(0, p2 - base0)) + ' on the minimum' }; });
        const bars = []; { const mx = Math.max(cu.interest + d.bal, nw ? nw.interest + nb + Math.min(lump, d.bal) : 0) || 1; const mk = (lab, intr, pr) => ({ label: lab, pW: Math.round(pr / mx * 100), iW: Math.max(0, Math.round(intr / mx * 100)), txt: money(pr) + ' loan + ' + money(intr) + ' interest' }); bars.push(mk('Now', cu.interest, d.bal)); if (nw) bars.push(mk('With your changes', nw.interest, nb + Math.min(lump, d.bal))); }
        const mon = (v) => { const nn = Math.max(0, Math.round(v)); return nn; };
        const head = cu.n !== null && cu.n <= mRet && mRet > 0 ? 'On track: gone ' + monthYear(cu.n) + ', before you retire.' : cu.n === null ? 'At this repayment it never clears.' : mRet > 0 && cu.balRet > 1 ? 'You would still owe ' + money(cu.balRet) + ' when you retire at ' + act.retire + '.' : 'Gone ' + monthYear(cu.n) + '.';
        out.pl = {
          head, rateAdv: ra, tip: 'Tax tip: interest on a loan for an investment property is usually tax deductible, interest on your own home is not. So clear the home loan first, then investment loans.',
          atV: d.balAt || '', rollOn: !d.noRoll, rollTxt: d.noRoll ? 'Off' : 'On', rollOk: loanType(d) === 'pi' && !isNov(d), onAt: (e) => updDebt(d.id, { balAt: /^\d{4}-\d{2}-\d{2}$/.test(e.target.value || '') ? e.target.value : undefined }), onRollTog: () => updDebt(d.id, { noRoll: d.noRoll ? undefined : true }), rollNote: !(loanType(d) === 'pi' && !isNov(d)) ? '' : d.noRoll ? 'Off: this balance stays as you typed it until you change it.' : /^\d{4}-\d{2}-\d{2}$/.test(d.balAt || '') ? 'Each month we add the interest and take off your repayment, so the balance stays up to date. Last brought up to date to ' + d.balAt.split('-').reverse().join('/') + '. If your rate or repayment changed along the way, type the new balance from your statement.' : 'Add the date this balance was true and we will keep it up to date for you, month by month. Typing a new balance sets the date to today.', startV: st, termV: trm || '', onStart: (e) => updDebt(d.id, { start: String(e.target.value || '').slice(0, 7) }), onTerm: (e) => updDebt(d.id, { term: Math.max(0, Math.min(40, Math.round(num(e)))) }),
          endNote: endM > 0 ? 'The bank has it ending ' + monthYear(endM) + '. The minimum is ' + money(minPay) + ' a month' + (pay > minPay + 1 ? ', so you pay ' + money(pay - minPay) + ' a month more than you have to.' : pay < minPay - 1 ? ', and you pay ' + money(minPay - pay) + ' a month less, so it runs past that date.' : '.') : (st && trm > 0 ? 'That loan term has ended.' : 'Add when the loan started and its term to see the bank minimum and how far ahead you are.'),
          offV: off || '', onOff: (e) => setLc({ off: num(e) }), offAria: 'Money in an offset account: ' + d.name,
          chCur: path(cu.pts), chNew: nw ? path(nw.pts) : '', chSch: sch ? path(sch.pts) : '', hasNew: !!nw, hasSch: !!sch, ticks, retX: X(rY), retOn: rY > 0 && rY <= yMax, retLabel: 'Retire ' + act.retire,
          bars, recs, hasRecs: recs.length > 0, tChips, tOn: tY > YN, tYear: tY || '', onTYear: (e) => { const v = Math.round(num(e)); setLc({ target: v > YN && v < YN + 60 ? v : 0 }); },
          tRes: tY > YN ? (tNeed <= pay ? 'You are already on track to clear it by ' + tY + '. At ' + money(pay) + ' it is gone ' + (cu.n === null ? 'never' : monthYear(cu.n)) + '.' : 'To clear it by ' + tY + ' you need ' + money(tNeed) + ' a month, which is ' + money(tEx) + ' more than now.') : '', tCan: tY > YN && tNeed > pay, onTUse: () => setLc({ extra: tEx, lump: Math.min(lump, d.bal), off: 0 }), tUse: 'Use ' + money(tEx) + ' extra',
          stress, stressNote: 'What your repayment would be if your rate rose, so the loan still ends on time. Banks test you at 3% above your rate.',
          on: true
        };
      }
      return out;
    };
    // The interest bill: what each loan costs, so the number is hard to ignore.
    const billOf = (d) => {
      const bal = Math.max(0, Number(d.bal) || 0), rate = Math.max(0, Number(d.rate) || 0), pay = Math.max(0, Number(d.pay) || 0), t = loanType(d), Y = Math.max(1, 95 - (Number(sh.age) || 47));
      const none = { on: false, y1: 0, life: 0, bal, line: '', lifeLbl: '', cons: false };
      if (bal <= 0 || t === 'call' || t === 'free' || rate <= 0) return none;
      let y1 = 0, life = 0, line = '', lifeLbl = '';
      if (t === 'io' || t === 'gift') {
        y1 = bal * rate / 100; life = y1 * Y; lifeLbl = 'to age 95 if you keep paying it';
        line = t === 'gift' ? 'You never pay back the ' + money(bal) + ', it is a gift, but the interest never stops: ' + money(y1 / 12) + ' a month.' : 'Interest only, so after all of that you still owe the ' + money(bal) + '.';
      } else {
        const r = loanRun(bal, rate, pay, 0); let b = bal; const i = rate / 1200;
        for (let m = 0; m < 12 && b > 0.005; m++) { const it = b * i; y1 += it; b = b + it - Math.min(pay, b + it); }
        if (r.n === null) { life = y1 * Y; lifeLbl = 'to age 95 and growing'; line = 'Your repayment does not keep up with the interest, so this loan never clears.'; }
        else { life = r.interest; lifeLbl = 'over the whole loan, cleared in ' + spanTxt(r.n); line = 'That is $' + (Math.round(life / bal * 100) / 100).toFixed(2) + ' of interest for every $1 still owing.'; }
      }
      return { on: y1 > 1, y1, life, bal, line, lifeLbl, cons: true };
    };
    const billFields = (d) => { const b = billOf(d), tot = Math.max(1, b.bal + b.life), opn = !!(((s.lcalc || {})[d.id]) || {}).intOpen; return { intOn: b.on, intDisp: b.on && opn ? 'flex' : 'none', intYr: money(b.y1), intMo: money(b.y1 / 12), intLife: short(b.life), intLifeLbl: b.lifeLbl, intLine: b.line, intBorrowW: (b.bal / tot * 100).toFixed(1) + '%', intCostW: (b.life / tot * 100).toFixed(1) + '%', intBorrowS: short(b.bal), intCostS: short(b.life) }; };
    debtRows.forEach((row, k) => Object.assign(row, billFields(debts[k])));
    // Keeping it in the family: where the interest goes, plus a checklist for a proper loan agreement.
    const famFields = (d, row) => {
      const fam = isFamLoan(d), lc = (s.lcalc || {})[d.id] || {}, t = loanType(d), agree = d.agree || {};
      const setLc = (patch) => this.set({ lcalc: Object.assign({}, s.lcalc || {}, { [d.id]: Object.assign({}, lc, patch) }) });
      const br = Number(d.bankRate) > 0 ? Number(d.bankRate) : 6.5, bal = Math.max(0, Number(d.bal) || 0), b = billOf(d), famY = b.on ? b.y1 : 0, bankY = bal * br / 100, saved = Math.max(0, bankY - famY);
      const done = famDoneN(d), next = FAM_STEPS.find((f) => !agree[f.k]), key = 'fl:' + d.id, onList = (sh.actions || []).some((a) => a.key === key);
      let line = '';
      if (fam && bal > 0) line = (famY > 1 ? money(famY) + ' a year of interest goes to family, not a bank.' : 'No interest goes to a bank on this one.') + (saved > 1 ? ' A bank at ' + br + '% would charge about ' + money(bankY) + ' a year on ' + short(bal) + ', so it keeps about ' + money(saved) + ' a year in the family.' : '');
      else if (fam) line = 'Enter what is owing to see what this keeps in the family.';
      const lt = d.lendTax === undefined || d.lendTax === null || d.lendTax === '' ? 30 : Math.max(0, Math.min(47, Number(d.lendTax) || 0)), tax = famY * lt / 100;
      const youL = bal <= 0 ? 'Enter what is owing to see this.' : saved > 1 ? 'Save about ' + money(saved) + ' a year against a bank.' : 'Pay about what a bank would.';
      const themL = bal <= 0 ? '' : famY > 1 ? 'Get ' + money(famY) + ' a year, keep ' + money(famY - tax) + ' after ' + lt + '% tax. It adds to their tax bill.' : 'No interest, so no tax for them.';
      const estL = bal <= 0 ? '' : (t === 'gift' ? 'Meant as a gift: an early share of your inheritance. Their will should forgive it, and count it in the split.' : 'The ' + short(bal) + ' is part of their estate. Their will forgives it or collects it.');
      const def = { key, src: 'loan', title: 'Put the ' + (d.name || 'family') + ' loan in writing', why: next ? 'Next: ' + next.t : 'The agreement is done', perMonth: 0 };
      const opn = !!lc.intOpen, SH = { io: 'Interest only', free: 'Interest free', call: 'Call-in', gift: 'Gift' }[t], chip = (SH ? SH + ' · ' : (b.on ? 'Interest ' : '')) + (b.on ? (b.y1 < 1000 ? money(b.y1) : short(b.y1)) + ' a year' : (SH ? '' : (fam ? 'Family, no interest' : 'Loan details'))), chipT = chip.replace(/ · $/, '');
      const tab = lc.dTab === 'type' ? 'type' : (lc.dTab === 'fam' && fam ? 'fam' : 'int'), lo = LOAN_TYPES.find((o) => o.id === (isCard(d) ? 'card' : isNov(d) ? 'nov' : t)), nxK = next && next.k;
      return { intChipDisp: 'flex', intChipTxt: chipT, intChipOpen: opn, intChipBg: opn ? '#FFE08A' : '#fff', intChipRot: opn ? 'rotate(180deg)' : 'none', intChipAria: (opn ? 'Hide the loan details: ' : 'Show the loan details: ') + (d.name || 'loan'), onIntToggle: () => setLc(opn ? { intOpen: false } : { intOpen: true, dTab: 'int' }),
        pnlDisp: opn ? 'flex' : 'none', tabTypeOn: tab === 'type', tabIntOn: tab === 'int', tabFamOn: tab === 'fam', tbTypeBg: tab === 'type' ? '#FFE08A' : '#fff', tbIntBg: tab === 'int' ? '#FFE08A' : '#fff', tbFamBg: tab === 'fam' ? '#FFE08A' : '#fff',
        tabTypeDisp: tab === 'type' ? 'flex' : 'none', tabIntDisp: tab === 'int' ? 'flex' : 'none', tabFamDisp: tab === 'fam' ? 'flex' : 'none', tabFamBtnDisp: fam ? 'block' : 'none',
        onTabType: () => setLc({ dTab: 'type' }), onTabInt: () => setLc({ dTab: 'int' }), onTabFam: () => setLc({ dTab: 'fam' }),
        typeLine: (row && row.hasTypeNote && row.typeNote) || (lo ? lo.sub : ''), intStatsDisp: b.on ? 'flex' : 'none', intNoneDisp: b.on ? 'none' : 'block',
        famDisp: 'none', famLine: line, tileA: famY > 1 ? short(famY) : '$0', tileB: bal > 0 ? short(bankY) : '–', tileC: saved > 1 ? short(saved) : '$0', famBank: br, onFamBank: (e) => updDebt(d.id, { bankRate: Math.max(0, Math.min(25, num(e))) }), famBankAria: 'What a bank would charge, percent: ' + d.name,
        famTax: lt, onFamTax: (e) => updDebt(d.id, { lendTax: Math.max(0, Math.min(47, num(e))) }), famTaxAria: 'The lender tax rate on the interest, percent: ' + d.name, famYou: youL, famThem: themL, famEst: estL, famWhoDisp: bal > 0 ? 'flex' : 'none',
        famDone: done + ' of ' + FAM_STEPS.length + ' done', famNext: next ? 'Next: ' + next.t + '.' : 'All five done. Keep the signed copy somewhere safe, and tell your accountant.',
        famSteps: FAM_STEPS.map((f) => { const on = !!agree[f.k]; return { t: f.t, tip: f.tip, tipDisp: !on && f.k === nxK ? 'block' : 'none', on, mark: on ? '✓' : '', bg: on ? '#7ED9B5' : '#fff', aria: (on ? 'Mark not done: ' : 'Mark done: ') + f.t, click: () => updDebt(d.id, { agree: Object.assign({}, agree, { [f.k]: !on }) }) }; }),
        famActLbl: onList ? 'On your action list (tap to remove)' : (done >= FAM_STEPS.length ? 'Agreement done' : 'Add "put it in writing" to my actions'), famActBg: onList ? '#7ED9B5' : '#fff', onFamAct: () => { if (done >= FAM_STEPS.length && !onList) return; this.actFlag(def, 'do'); },
        famNotesDisp: lc.famOpen ? 'flex' : 'none', famNotesOpen: !!lc.famOpen, famNotesLbl: lc.famOpen ? 'Hide: tax, pension, estate' : 'What to know: tax, pension, estate', onFamNotes: () => setLc({ famOpen: !lc.famOpen }),
        docV: d.doc || '', onDoc: (e) => updDebt(d.id, { doc: String(e.target.value || '').trim().slice(0, 500) }), docAria: 'Link to the contract for ' + (d.name || 'this loan'), docOkDisp: docUrl(d.doc) ? 'inline-flex' : 'none', docBadDisp: d.doc && !docUrl(d.doc) ? 'block' : 'none', docHint: docUrl(d.doc) ? 'Saved. Tap Open to check it still works.' : (d.doc ? 'That does not look like a web link. Paste the full address.' : 'Paste a link to the signed contract (Drive, Dropbox, email). Only the link is saved, never the file.'), onDocOpen: () => { const u = docUrl(d.doc); if (u) window.open(u, '_blank', 'noopener'); }, docClrDisp: d.doc ? 'inline-flex' : 'none', onDocClr: () => updDebt(d.id, { doc: undefined }),
        famPickDisp: (t === 'pi' || t === 'io' || t === 'free') ? 'flex' : 'none', lBank: d.lender !== 'family', lFam: d.lender === 'family', lBankBg: d.lender !== 'family' ? '#FFE08A' : '#fff', lFamBg: d.lender === 'family' ? '#FFE08A' : '#fff',
        onLBank: () => updDebt(d.id, { lender: undefined }), onLFam: () => updDebt(d.id, { lender: 'family' }),
        ...(() => {
          const on = isNov(d), nn = novNet(sh, d), MON3 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], m3 = String(d.novEnd || '').match(/(\d{4})-(\d{2})/), endT = m3 ? MON3[+m3[2] - 1] + ' ' + m3[1] : '';
          const entered = (Number(sh.takeMe) > 0 || Number(sh.takeB) > 0 || Number(sh.takeHome) > 0), aft = d.novAfter || 'pay', run = Number(d.novRun) || 0, left = Number(d.novLeft) || 0, lp = Number(d.novPay) || 0, res = Number(d.novRes) || 0;
          const bits = [];
          if (nn.pre + nn.post > 0) bits.push('Out of your pay: ' + money(nn.pre) + ' before tax' + (nn.post > 0 ? ' and ' + money(nn.post) + ' after tax' : '') + ' a month. The tax saving is about ' + money(nn.save) + ' a month, so your take-home is about ' + money(nn.net) + ' a month lower.' + (Number(d.novPre) > 0 ? '' : ' An electric car has no fringe benefits tax, so all of it comes out before tax, and the GST is claimed back so it is left out.')); else bits.push('Enter the lease payment, or what comes out of your pay each month.');
          bits.push(entered ? 'You typed your take-home, so it already has the lease taken out and the planner does not count it as a cost.' : 'Your take-home is estimated from your pay, so the planner takes the lease off it for you.');
          if (run > 0) bits.push('It also covers about ' + money(run) + ' a month of running costs, so leave this car\'s fuel, rego, insurance and servicing out of your Costs or they are counted twice.');
          if (lp > 0 && left > 0) bits.push('Still to pay: ' + left + ' payments of ' + money(lp) + (res > 0 ? ' plus the final payment' : '') + ', ' + money(left * lp + res) + ' in all, counted as what you owe.');
          if (endT) bits.push(aft === 'new' ? 'You plan to start a new lease in ' + endT + ', so take-home stays lower.' : 'When it ends in ' + endT + ' your take-home rises by about ' + money(nn.net) + ' a month' + (aft === 'pay' && res > 0 ? ', and the final payment of ' + money(res) + ' is counted as a one-off cost that year.' : '.')); else bits.push('With no end date it runs for all your working years.');
          return { novDisp: on ? 'flex' : 'none', novLine: bits.join(' '), nFin: d.novFin || '', nPay: lp || '', nRun: run || '', nLeft: left || '', nPre: Number(d.novPre) || '', nPrePh: novPreOf(d) > 0 ? String(Math.round(novPreOf(d) * 100) / 100) : '', nPost: Number(d.novPost) || '', nEndV: d.novEnd || '', nRes: res || '',
            onNFin: (e) => updDebt(d.id, { novFin: String(e.target.value || '').slice(0, 80) || undefined }), onNPay: (e) => updDebt(d.id, { novPay: num(e) }), onNRun: (e) => updDebt(d.id, { novRun: num(e) }), onNLeft: (e) => updDebt(d.id, { novLeft: Math.max(0, Math.round(num(e))) }),
            onNPre: (e) => updDebt(d.id, { novPre: num(e) }), nPrice: Number(d.novPrice) || '', nTot: Number(d.novTot) || '', onNPrice: (e) => updDebt(d.id, { novPrice: Math.max(0, num(e)) || undefined }), onNTot: (e) => updDebt(d.id, { novTot: Math.max(0, Math.round(num(e))) || undefined }), onNPost: (e) => updDebt(d.id, { novPost: num(e) }), onNEnd: (e) => updDebt(d.id, { novEnd: String(e.target.value || '').slice(0, 7) || undefined }), onNRes: (e) => updDebt(d.id, { novRes: num(e) }),
            nAfter: [['pay', 'Pay it out and keep the car'], ['back', 'Hand it back or sell it'], ['new', 'Start a new lease']].map((t) => ({ label: t[1], pressed: aft === t[0], bg: aft === t[0] ? '#FFE08A' : '#fff', onClick: () => updDebt(d.id, { novAfter: t[0] }) })),
            nWhoOn: on && sh.who === 'couple', nWho: [['A', sh.nameA || 'You'], ['B', sh.nameB || 'Spouse']].map((t) => ({ label: t[1], pressed: (d.novWho || 'A') === t[0], bg: (d.novWho || 'A') === t[0] ? '#FFE08A' : '#fff', onClick: () => updDebt(d.id, { novWho: t[0] }) })) };
        })(),
        ...(() => {
          const on = isCard(d), rs = Number(d.rateStd !== undefined ? d.rateStd : d.rate) || 0, fee = cardFeeMo(d), pb = Math.min(Math.max(0, Number(d.bal) || 0), Math.max(0, Number(d.promoBal) || 0)), pm = Math.max(0, Math.round(Number(d.promoMonths) || 0));
          const pl = on ? cardPlans(d) : [], sm = pl.length ? cardSim(d) : null, MON3 = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], exd = (iso) => { const m = String(iso).match(/(\d{4})-(\d{2})/); return m ? MON3[+m[2] - 1] + ' ' + m[1] : ''; };
          const plLine = !pl.length ? '' : money(pl.reduce((x, y) => x + y.bal, 0)) + ' sits on ' + pl.length + ' interest-free plan' + (pl.length === 1 ? '' : 's') + '. ' + (sm && sm.ok ? 'At ' + money(Number(d.pay) || 0) + ' a month it clears in ' + spanTxt(sm.n + 1) + (sm.exposed > 0 ? ', but ' + money(sm.exposed) + ' would still be on a plan when it ends and cost ' + (d.rateExp !== undefined && d.rateExp !== '' ? d.rateExp : rs) + '%.' : ', before any plan ends. Interest works out like a plain loan at about ' + (Number(d.rate) || 0).toFixed(1) + '%.') : 'At that payment it never clears.');
          const line = !on ? '' : [fee > 0 ? 'Fees add about ' + money(fee) + ' a month (' + money(fee * 12) + ' a year) to your costs.' : 'No fees entered.', pl.length ? plLine : pb > 0 && pm > 0 ? money(pb) + ' is interest free for ' + pm + ' more months, then everything is charged at ' + rs + '%. Interest works out like a plain loan at about ' + (Number(d.rate) || 0).toFixed(1) + '%.' : 'All of it is charged at ' + rs + '%.'].join(' ');
          return { cPromoDisp: pl.length ? 'none' : 'flex', cPlanOn: pl.length > 0, cPlanRows: (Array.isArray(d.plans) ? d.plans : []).filter((x) => Number(x.bal) > 0).map((x) => ({ n: x.n || 'Plan', v: money(Number(x.bal) || 0) + (x.exp ? ' until ' + exd(x.exp) : '') })), cRateExp: d.rateExp !== undefined && d.rateExp !== '' ? d.rateExp : '', onCRateExp: (e) => updDebt(d.id, { rateExp: num(e) }), onCPlansClr: () => updDebt(d.id, { plans: undefined, promoBal: undefined, promoMonths: undefined }), cardDisp: on ? 'flex' : 'none', cardLine: line, cRate: rs || '', cPromoBal: Number(d.promoBal) || '', cPromoM: Number(d.promoMonths) || '', cFeeMo: Number(d.feeMo) || '', cFeePay: Number(d.feePay) || '', cFeeYr: Number(d.feeYr) || '',
            onCRate: (e) => updDebt(d.id, { rateStd: num(e) }), onCPromoBal: (e) => updDebt(d.id, { promoBal: num(e) }), onCPromoM: (e) => updDebt(d.id, { promoMonths: Math.max(0, Math.round(num(e))) }), onCFeeMo: (e) => updDebt(d.id, { feeMo: num(e) }), onCFeePay: (e) => updDebt(d.id, { feePay: num(e) }), onCFeeYr: (e) => updDebt(d.id, { feeYr: num(e) }),
            docKind: on ? 'STATEMENT (OPTIONAL)' : 'CONTRACT', docPh: on ? 'Link to a statement, if you want one' : 'Link to the signed contract' };
        })(),
        ...(() => {
          const hIds = this.homeLoanIds(sh), cur = loanFor(sh, d, hIds), arr = sh.hasProp && Array.isArray(sh.props), ps = arr ? sh.props : (sh.hasProp ? [{ pv: sh.pv, loan: sh.loan }] : []);
          const apply = (kind, ref) => {
            const ds = (sh.debts || []).map((x) => { if (x.id !== d.id) return x; const m = Object.assign({}, x); delete m.forProp; delete m.forAsset; if (kind === 'prop') m.forProp = ref; if (kind === 'asset') m.forAsset = ref; return m; });
            let note = ''; const patch = { debts: ds, homeLoans: hIds.filter((i) => i !== d.id).concat(kind === 'home' ? [d.id] : []) };
            if (kind === 'prop' && arr) patch.props = ps.map((p, k) => (p.id ? p : Object.assign({}, p, { id: propKey(p, k) })));
            this.updSh(patch); if (note) this.setState({ msg: note });
          };
          const opt = (label, on, kind, ref) => ({ label, on, bg: on ? '#FFE08A' : '#fff', tap: () => apply(kind, ref) });
          const opts = [opt('Your home', cur.kind === 'home', 'home')].concat(ps.map((p, k) => opt('Investment: ' + (p.name || ('property' + (ps.length > 1 ? ' ' + (k + 1) : ''))), cur.kind === 'prop' && cur.ref === propKey(p, k), 'prop', propKey(p, k)))).concat((sh.assets || []).filter((a) => a.id).map((a) => opt(a.name || 'A thing you own', cur.kind === 'asset' && cur.ref === a.id, 'asset', a.id))).concat([opt('Nothing in particular', cur.kind === 'none', 'none')]);
          const line = cur.kind === 'home' ? 'Counts toward your home equity and the sell-and-move what-ifs.' : cur.kind === 'prop' ? 'Counts toward the equity in ' + cur.label + '. The loan stays here, so its real rate and repayments are used.' : cur.kind === 'asset' ? 'Sits alongside ' + cur.label + ' so the loan and the thing it bought stay together.' : 'Cards, personal loans and anything not tied to a property or thing you own.';
          const pIx = cur.kind === 'prop' ? ps.findIndex((p, k) => propKey(p, k) === cur.ref) : -1, typed = pIx >= 0 ? Math.min(Number(ps[pIx].loan) || 0, Number(ps[pIx].pv) || 0) : 0, bal = oweBal(d);
          return { forOpts: opts, forLine: line, forFixOn: pIx >= 0 && typed > 0 && bal > 0 && arr, forFixTxt: 'The property also has ' + short(typed) + ' typed on its own card. If this loan is part of that, tap to take ' + short(Math.min(typed, bal)) + ' off it so it is not counted twice.', onForFix: () => { if (pIx < 0) return; const take = Math.min(typed, bal); this.updSh({ props: ps.map((p, k) => (k === pIx ? Object.assign({}, p, { loan: Math.max(0, (Number(p.loan) || 0) - take) }) : p)) }); this.setState({ msg: 'Took ' + short(take) + ' off the property\'s typed loan, so this loan is counted once.' }); } };
        })() };
    };
    debtRows.forEach((row, k) => Object.assign(row, famFields(debts[k], row)));
    const billAll = debts.map(billOf).filter((b) => b.on), billY1 = billAll.reduce((t, b) => t + b.y1, 0), billLife = billAll.reduce((t, b) => t + b.life, 0);
    const billTot = { billOn: billAll.length > 0, billDisp: billAll.length > 0 ? 'flex' : 'none', billY: money(billY1), billM: money(billY1 / 12), billLife: short(billLife), billLine: billAll.length ? 'Across your loans you pay about ' + money(billY1) + ' a year in interest. Run them to the end (or to age 95) and that is about ' + short(billLife) + ', money that never builds your pot.' : '' };
    const famL = debts.filter((d) => isFamLoan(d) && (Number(d.bal) || 0) > 0), famYr = famL.reduce((t, d) => { const b = billOf(d); return t + (b.on ? b.y1 : 0); }, 0), famBankYr = famL.reduce((t, d) => t + (Number(d.bal) || 0) * (Number(d.bankRate) > 0 ? Number(d.bankRate) : 6.5) / 100, 0), famSavedYr = Math.max(0, famBankYr - famYr);
    debtRows.forEach((row, k) => Object.assign(row, calcFor(debts[k])));
    const addDebt = () => setDebts((ds) => ds.concat([{ id: 'n' + Date.now(), name: 'New loan', bal: 0, rate: 6, pay: 0 }]));
    const sliders2All = [
      mkSl('age', 'age', sh.who === 'couple' ? 'How old are you now? (the older of you)' : 'How old are you now?', modeNow === 'retired' ? 50 : 25, modeNow === 'retired' ? 90 : 66, 1, yrs, sh.who === 'couple' ? 'Your retire-at age below is yours. We assume you both stop work together.' : '', sh),
      mkSl('salary', 'salary', 'What do you earn a year (before tax, with bonus)?', 30000, 400000, 5000, money, 'Your employer pays 12% of this into super (on up to $270,830).', sh),
      ...(sh.who === 'couple' ? [mkSl('age2', 'age2', 'How old is your partner?', modeNow === 'retired' ? 50 : 20, modeNow === 'retired' ? 90 : 70, 1, yrs, 'Their Age Pension starts at 67, which may be later than yours.', sh), mkSl('salary2', 'salary2', 'What does your partner earn (before tax, with bonus)?', 0, 400000, 5000, money, '', sh)] : []),
      (() => { const x = mkSl('payRise', 'payRise', 'Yearly pay rise', 0, 8, 0.5, pc, 'Applies to pay, bonuses and the super on top, until you stop work. About 2.5% keeps up with inflation; the 3% we start with is a small real raise.', sh), prN = (o) => (o.payRise === undefined || o.payRise === null || o.payRise === '') ? 3 : Number(o.payRise) || 0, v = prN(sh), b = prN(shB); return Object.assign(x, { value: v, display: pc(v), chgCls: cmpOn && Math.abs(v - b) > 1e-9 ? 'chgp' : '', onReset: () => setF({ payRise: b }) }, dev(v, b, 0, 8, pc)); })(),
      mkSl('sup', 'sup', 'Super balance', 0, 1500000, 5000, money, '', sh),
      mkSl('shares', 'shares', 'Shares and investments', 0, 1000000, 5000, money, '', sh),
      mkSl('cash', 'cash', 'Savings in the bank', 0, 1500000, 5000, money, '', sh),
      mkSl('bank', 'bank', 'Interest on your savings', 0, 7, 0.25, pc, 'Savings rates have been roughly 3.5% to 5% lately. We assume inflation of 2.5%, so cash only just beats it.', sh)
    ];
    const coupleP = sh.who === 'couple';
    const hideKeys = modeNow === 'costs' ? ['sup', 'shares', 'cash', 'bank'] : modeNow === 'retired' ? ['salary', 'salary2', 'payRise'] : [];
    const sliders2 = (coupleP ? sliders2All.filter((x) => !['age', 'salary', 'age2', 'salary2', 'sup'].includes(x.key)) : sliders2All).filter((x) => hideKeys.indexOf(x.key) < 0);
    const shE = Object.assign({}, sh, ovAct);
    const supB = Math.min(shE.sup, Math.max(0, shE.supB || 0)), supA = shE.sup - supB;
    const bsupB = Math.min(sh.sup, Math.max(0, sh.supB || 0)), bsupA = sh.sup - bsupB;
    const supSl = (id, val, bval, fn) => Object.assign({ key: id, label: '', min: 0, max: 1500000, step: 5000, value: val, display: money(val), hint: '', onChange: (e) => fn(Number(e.target.value)) }, dev(val, bval, 0, 1500000, money), { onReset: () => fn(bval) });
    const byKey = {}; sliders2All.forEach((x) => { byKey[x.key] = x; });
    const pairRows = coupleP ? [
      { label: 'How old?', hint: 'Your retire-at age is shared: we assume you both stop work together. Super opens at 60 (we use the older of you).', a: byKey.age, b: byKey.age2 },
      { label: 'Pay a year (before tax, with bonus)', hint: 'Employers pay 12% of this into super (on up to $270,830 each).', a: byKey.salary, b: byKey.salary2 },
      { label: 'Super balance', hint: 'Put in each person\'s own super. The plan adds the two together, which is now ' + money(shE.sup) + '.', a: supSl('supA', supA, bsupA, (v) => setF({ sup: v + supB })), b: supSl('supB', supB, bsupB, (v) => setF({ supB: v, sup: supA + v })) }
    ].map((r) => Object.assign(r, { ariaA: nameA + ': ' + r.label, ariaB: nameB + ': ' + r.label })) : [];
    const rawSh = s.state ? s.state.sh : this.state.sh;
    const props = Array.isArray(rawSh.props) ? rawSh.props : (rawSh.hasProp ? [{ id: 'p1', name: 'Investment property', pv: rawSh.pv, loan: rawSh.loan, propY: rawSh.propY, propG: rawSh.propG }] : []);
    const setProps = (fn) => this.updSh({ props: fn(props) });
    const updProp = (id, patch) => setProps((l) => l.map((p) => p.id === id ? Object.assign({}, p, patch) : p));
    const nP = (e) => { const v = Number(String(e.target.value).replace(/[^0-9.\-]/g, '')); return isFinite(v) ? v : 0; };
    const propRows = props.map((p, k) => ({ name: p.name || ('Property ' + (k + 1)), pv: p.pv, loan: p.loan, propY: p.propY, propG: p.propG, nameAria: 'Name of property ' + (k + 1), pvAria: 'Worth, property ' + (k + 1), loanAria: 'Still owing, property ' + (k + 1), yAria: 'Rent kept after costs percent, property ' + (k + 1), gAria: 'Price growth percent, property ' + (k + 1), delAria: 'Remove property ' + (k + 1),
      onName: (e) => updProp(p.id, { name: e.target.value.slice(0, 40) }), onPv: (e) => updProp(p.id, { pv: nP(e) }), onLoan: (e) => updProp(p.id, { loan: nP(e) }), onY: (e) => updProp(p.id, { propY: nP(e) }), onG: (e) => updProp(p.id, { propG: nP(e) }), onDel: () => setProps((l) => l.filter((x) => x.id !== p.id)) }));
    const addPropRow = () => setProps((l) => l.concat([{ id: 'p' + Date.now(), name: 'Investment property ' + (l.length + 1), pv: 700000, loan: 350000, propY: 3, propG: 4.5 }]));
    const propTot = props.reduce((a, p) => ({ pv: a.pv + (Number(p.pv) || 0), loan: a.loan + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), rent: a.rent + (Number(p.pv) || 0) * (Number(p.propY) || 0) / 100 }), { pv: 0, loan: 0, rent: 0 });
    const propSummary = props.length ? props.length + (props.length === 1 ? ' property' : ' properties') + ': worth ' + money(propTot.pv) + ', owing ' + money(propTot.loan) + ', keeping about ' + money(propTot.rent / 12) + ' a month in rent after costs.' : 'No properties yet. Add one below.';
    const HK = { super: { ph: 'e.g. AustralianSuper, Aware Super', nm: 'Super fund' }, shares: { ph: 'e.g. CommSec shares, ETFs, UK pension', nm: 'Investment account' }, cash: { ph: 'e.g. ING Savings, offset account', nm: 'Savings account' } };
    const holdList = Array.isArray(rawSh.holdings) ? rawSh.holdings : [];
    const rollUp = (list) => {
      const p = { holdings: list }, K = (k) => list.filter((h) => h.kind === k), bal = (h) => Math.max(0, Number(h.bal) || 0);
      const su = K('super'); if (su.length) { let a = 0, b = 0; su.forEach((h) => { const v = bal(h); if (coupleP && h.owner === 'b') b += v; else a += v; }); p.sup = Math.round(a + b); p.supB = Math.round(b); }
      const sr = K('shares'); if (sr.length) p.shares = Math.round(sr.reduce((t, h) => t + bal(h), 0));
      const ca = K('cash'); if (ca.length) p.cash = Math.round(ca.reduce((t, h) => t + bal(h), 0));
      return p;
    };
    const setHold = (fn) => this.updSh(rollUp(fn(holdList)));
    const updHold = (id, patch) => setHold((l) => l.map((h) => (h.id === id ? Object.assign({}, h, patch) : h)));
    const holdOpenS = s.holdOpen || {};
    const OWNERS = ['a', 'b', 'joint'];
    const holdFields = (kind) => {
      const info = HK[kind], rows = holdList.filter((h) => h.kind === kind), n = rows.length;
      const tot = rows.reduce((t, h) => t + Math.max(0, Number(h.bal) || 0), 0), open = n > 0 && !!holdOpenS[kind];
      const own = (o) => rows.filter((h) => (h.owner || 'a') === o).reduce((t, h) => t + Math.max(0, Number(h.bal) || 0), 0);
      const ownTxt = coupleP ? ' ' + nameA + ' ' + money(own('a')) + ', ' + nameB + ' ' + money(own('b')) + (kind === 'super' ? '' : ', joint ' + money(own('joint'))) + '.' : '';
      const nOwn = kind === 'super' ? 2 : 3;
      const start = () => {
        const mk = (name, owner, bal) => ({ id: 'h' + Date.now() + Math.floor(Math.random() * 1000), kind, name, owner, bal: Math.round(bal) });
        let init;
        if (kind === 'super') init = coupleP ? [mk('Super: ' + nameA, 'a', bsupA), mk('Super: ' + nameB, 'b', bsupB)] : [mk('Super', 'a', sh.sup)];
        else init = [mk(kind === 'shares' ? 'Shares and investments' : 'Savings', coupleP ? 'joint' : 'a', kind === 'shares' ? sh.shares : sh.cash)];
        setHold((l) => l.concat(init));
        this.setState({ holdOpen: Object.assign({}, holdOpenS, { [kind]: true }) });
      };
      return {
        hOn: true, hAddLbl: '+ Add an account', hOpen: open, hHasN: n > 0, hCount: String(n), hIcBg: open ? '#FFE08A' : (n > 0 ? '#C9F2E1' : '#fff'), hBtn: n === 0 ? 'Break it down by account' : (open ? 'Hide the ' + n + (n === 1 ? ' account' : ' accounts') : n + (n === 1 ? ' account' : ' accounts') + ': ' + money(tot) + ' (tap to edit)'),
        hNote: 'Adding up your ' + (n === 1 ? 'account' : n + ' accounts') + ': ' + money(tot) + '.' + ownTxt + ' The slider above is locked while you list accounts. Delete them all to use it again, or open a what-if to try a different total.',
        hToggle: () => { if (n === 0) start(); else this.setState({ holdOpen: Object.assign({}, holdOpenS, { [kind]: !holdOpenS[kind] }) }); },
        hAdd: () => setHold((l) => l.concat([{ id: 'h' + Date.now(), kind, name: '', owner: 'a', bal: 0 }])),
        hRows: rows.map((h, i) => ({ chgCls: (cmpOn && Object.prototype.hasOwnProperty.call(ovAct, 'holdings') && (() => { const b0 = (shB.holdings || []).find((x) => x.id === h.id); return !b0 || JSON.stringify(b0) !== JSON.stringify(h); })()) ? 'chgp' : '', ph: info.ph, name: h.name || '', bal: h.bal > 0 ? h.bal : '', showOwner: coupleP, ownerLabel: (h.owner || 'a') === 'b' ? nameB : (h.owner === 'joint' ? 'Joint' : nameA), ownerBg: (h.owner || 'a') === 'b' ? '#FFEAF1' : (h.owner === 'joint' ? '#FFF1C9' : '#EAF3FF'),
          nameAria: 'Name of ' + info.nm.toLowerCase() + ' ' + (i + 1), ownerAria: 'Whose is ' + (h.name || info.nm.toLowerCase() + ' ' + (i + 1)), balAria: 'Balance of ' + (h.name || info.nm.toLowerCase() + ' ' + (i + 1)), delAria: 'Remove ' + (h.name || info.nm.toLowerCase() + ' ' + (i + 1)),
          onName: (e) => updHold(h.id, { name: e.target.value.slice(0, 40) }), onBal: (e) => updHold(h.id, { bal: num(e) }), onOwner: () => updHold(h.id, { owner: OWNERS[(OWNERS.indexOf(h.owner || 'a') + 1) % nOwn] }), onDel: () => setHold((l) => l.filter((x) => x.id !== h.id)) }))
      };
    };
    const lockOn = (kind) => baseIsAct && holdList.some((h) => h.kind === kind) ? '' : null;
    Object.assign(byKey.sup, holdFields('super'), { lockAttr: lockOn('super') });
    Object.assign(byKey.shares, holdFields('shares'), { lockAttr: lockOn('shares') });
    Object.assign(byKey.cash, holdFields('cash'), { lockAttr: lockOn('cash') });
    if (pairRows[2]) { Object.assign(pairRows[2], holdFields('super')); pairRows[2].a.lockAttr = lockOn('super'); pairRows[2].b.lockAttr = lockOn('super'); }
    // Pay broken into lines (base, allowance, bonus). The pay sliders become the totals of the lines.
    const PK = { base: ['Base pay', '#DCE8FF'], allow: ['Allowance', '#E8DDFF'], bonus: ['Bonus', '#FFE9A8'], nosuper: ['No super', '#E4E7EF'] }, PKS = ['base', 'allow', 'bonus', 'nosuper'];
    const payList = Array.isArray(rawSh.pay) ? rawSh.pay : [];
    const payRoll = (list) => { const p = { pay: list }, sm = (o) => Math.round(list.filter((h) => (coupleP ? (h.owner || 'a') : 'a') === o).reduce((t, h) => t + Math.max(0, Number(h.amt) || 0), 0)); if (list.some((h) => (coupleP ? (h.owner || 'a') : 'a') === 'a')) p.salary = sm('a'); if (coupleP && list.some((h) => h.owner === 'b')) p.salary2 = sm('b'); return p; };
    const setPay = (fn) => this.updSh(payRoll(fn(payList)));
    const updPay = (id, patch) => setPay((l) => l.map((h) => (h.id === id ? Object.assign({}, h, patch) : h)));
    const payOpenS = s.holdOpen || {};
    const payFields = () => {
      const n = payList.length, own = (o) => payList.filter((h) => (coupleP ? (h.owner || 'a') : 'a') === o).reduce((t, h) => t + Math.max(0, Number(h.amt) || 0), 0), tot = own('a') + (coupleP ? own('b') : 0), open = n > 0 && !!payOpenS.pay;
      const start = () => {
        const mk = (o, amt) => ({ id: 'y' + Date.now() + o, owner: o, kind: 'base', name: 'Base salary', amt: Math.round(amt) });
        setPay((l) => l.concat([mk('a', sh.salary)].concat(coupleP ? [mk('b', sh.salary2)] : [])));
        this.setState({ holdOpen: Object.assign({}, payOpenS, { pay: true }) });
      };
      const ownTxt = coupleP ? ' ' + nameA + ' ' + money(own('a')) + ', ' + nameB + ' ' + money(own('b')) + '.' : '';
      return {
        hOn: true, hAddLbl: '+ Add a pay line', hOpen: open, hHasN: n > 0, hCount: String(n), hIcBg: open ? '#FFE08A' : (n > 0 ? '#C9F2E1' : '#fff'), hBtn: n === 0 ? 'Break it down: base, allowances, bonus' : (open ? 'Hide the ' + n + (n === 1 ? ' pay line' : ' pay lines') : n + (n === 1 ? ' pay line' : ' pay lines') + ': ' + money(tot) + ' a year (tap to edit)'),
        hNote: 'Adding up your ' + (n === 1 ? 'pay line' : n + ' pay lines') + ': ' + money(tot) + ' a year before tax.' + ownTxt + ' Tap the type to change it. Choose No super for pay that has no employer super on top. The slider above is locked while you list pay. All of it rises with the yearly pay rise.',
        hToggle: () => { if (n === 0) start(); else this.setState({ holdOpen: Object.assign({}, payOpenS, { pay: !payOpenS.pay }) }); },
        hAdd: () => setPay((l) => l.concat([{ id: 'y' + Date.now(), owner: 'a', kind: 'allow', name: '', amt: 0 }])),
        hRows: payList.map((h, i) => ({ chgCls: (cmpOn && Object.prototype.hasOwnProperty.call(ovAct, 'pay') && (() => { const b0 = (shB.pay || []).find((x) => x.id === h.id); return !b0 || JSON.stringify(b0) !== JSON.stringify(h); })()) ? 'chgp' : '', ph: 'e.g. Base salary, car allowance, bonus', name: h.name || '', bal: h.amt > 0 ? h.amt : '', showOwner: coupleP, ownerLabel: (h.owner || 'a') === 'b' ? nameB : nameA, ownerBg: (h.owner || 'a') === 'b' ? '#FFD9E6' : '#D9E6FF',
          showKind: true, kindLabel: (PK[h.kind] || PK.base)[0], kindBg: (PK[h.kind] || PK.base)[1], kindAria: 'Type of pay line ' + (i + 1) + ', ' + (PK[h.kind] || PK.base)[0],
          nameAria: 'Name of pay line ' + (i + 1), ownerAria: 'Whose is ' + (h.name || 'pay line ' + (i + 1)), balAria: 'A year before tax, ' + (h.name || 'pay line ' + (i + 1)), delAria: 'Remove ' + (h.name || 'pay line ' + (i + 1)),
          onName: (e) => updPay(h.id, { name: e.target.value.slice(0, 40) }), onBal: (e) => updPay(h.id, { amt: num(e) }), onOwner: () => updPay(h.id, { owner: (h.owner || 'a') === 'a' ? 'b' : 'a' }), onKind: () => updPay(h.id, { kind: PKS[(PKS.indexOf(h.kind || 'base') + 1) % PKS.length] }), onDel: () => setPay((l) => l.filter((x) => x.id !== h.id)) }))
      };
    };
    const payLock = (o) => baseIsAct && payList.some((h) => (coupleP ? (h.owner || 'a') : 'a') === o) ? '' : null;
    if (coupleP) { const pr1 = pairRows.find((r) => r.label.indexOf('Pay a year') === 0); if (pr1) { Object.assign(pr1, payFields()); pr1.a.lockAttr = payLock('a'); pr1.b.lockAttr = payLock('b'); } }
    else { Object.assign(byKey.salary, payFields(), { lockAttr: payLock('a') }); }
    const takeX = (who) => ({ xOn: true, xLabel: 'Real take-home, $ a month (optional)', xPh: money((who === 'a' ? cf.estMe : cf.estB) / 12) + ' (our estimate)', xV: (who === 'a' ? sh.takeMe : sh.takeB) > 0 ? (who === 'a' ? sh.takeMe : sh.takeB) : '', xAria: (who === 'a' ? nameA : nameB) + ' real take-home pay, dollars a month', xChange: (e) => this.updSh(who === 'a' ? { takeMe: Number(e.target.value) > 0 ? Number(e.target.value) : null, takeHome: null } : { takeB: Number(e.target.value) > 0 ? Number(e.target.value) : null, takeHome: null }) });
    Object.assign(byKey.salary, takeX('a'));
    if (byKey.salary2) Object.assign(byKey.salary2, takeX('b'));
    sliders2.forEach((x) => { if (x.lockAttr === undefined) x.lockAttr = null; });
    pairRows.forEach((r) => { [r.a, r.b].forEach((x) => { if (x && x.lockAttr === undefined) x.lockAttr = null; }); });
    const sliders2b = sh.hasProp ? [
      mkSl('pv', 'pv', 'What is the property worth?', 100000, 3000000, 10000, money, '', sh),
      mkSl('loan', 'loan', 'How much do you still owe on it?', 0, 2000000, 10000, money, 'We assume interest-only at 6%.', sh),
      mkSl('propY', 'propY', 'Rent you keep after costs', 0, 8, 0.5, pc, 'A year, as a % of its value, after rates, agent fees, insurance and repairs. 2% to 4% is common.', sh),
      mkSl('propG', 'propG', 'Expected price growth', 0, 8, 0.5, pc, 'A year, before inflation. Long-run average is often quoted at 5% to 6%; we start lower to be safe.', sh)
    ] : [];

    const heroTr = labAct.tr.trace, heroEnd = heroTr.ok ? endOf(labAct) : 0;
    const heroKicker = modeNow === 'retired' ? 'HOW LONG YOUR MONEY LASTS' : 'YOUR EARLIEST SOMEDAY';
    // Goals pane: what the chosen week is made of
    const GB = {};
    try {
      const TNm = { cosy: 'Cosy', comfy: 'Comfy', fancy: 'Fancy', mine: 'My numbers' }, GPAL = ['#FFC83D', '#7ED9B5', '#B7A6FF', '#FF8E7A', '#8EC5FF', '#F4A6C8'];
      const couple = sh.who === 'couple', cats = this.catsOf(sh), tk = TNm[act.tier] ? act.tier : (tiers.mine > 0 ? 'mine' : 'comfy');
      const mb = r.mineBy || {}, tot = Object.keys(mb).reduce((t, k) => t + mb[k].yr, 0);
      const wkOf = (y) => money(y / 52);
      GB.gbOn = true; GB.gbKicker = 'THE WEEK YOU CHOSE';
      GB.gbBig = money(spend / 52) + ' a week';
      GB.gbSub = TNm[tk] + (tk === 'mine' ? ', built from your costs list' : ', a preset for ' + (couple ? 'a couple' : 'one person')) + ' · ' + short(spend) + ' a year · today\'s dollars';
      const nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse', rA = Number(act.retire) || 0, rB = Number(act.retireB) || 0;
      GB.gbFacts = [TNm[tk] + ' week', rA ? (couple ? nA + ' retires at ' + rA : 'Retire at ' + rA) : '', couple && rB ? nB + ' at ' + rB : '', 'Earliest ' + (earliest === null ? 'not by 75' : 'at ' + earliest)].filter(Boolean).map((t) => ({ t }));
      const rowsAll = Object.keys(mb).map((k) => { const ci = cats.findIndex((c) => c.id === k); return { k, name: ci >= 0 ? cats[ci].name : 'Other', yr: mb[k].yr, nice: mb[k].nice, must: mb[k].must, ci: ci < 0 ? 99 : ci }; }).sort((x, y) => y.yr - x.yr);
      const top = rowsAll.slice(0, 6), rest = rowsAll.slice(6);
      if (rest.length) top.push({ k: 'rest', name: 'Everything else', yr: rest.reduce((t, x) => t + x.yr, 0), nice: rest.reduce((t, x) => t + x.nice, 0), must: 0, ci: 98 });
      const colOf = (x, i) => x.k === 'rest' ? '#C9CEE6' : GPAL[i % GPAL.length];
      GB.gbRows = top.map((x, i) => ({ name: x.name, wk: wkOf(x.yr) + ' a week', pct: Math.round(x.yr / Math.max(1, tot) * 100) + '%', dot: 'background:' + colOf(x, i), niceTxt: x.yr > 0 && x.nice / x.yr >= 0.5 ? 'mostly nice-to-have' : 'mostly must-have' }));
      GB.gbSegs = top.map((x, i) => ({ style: 'flex:' + Math.max(0.5, x.yr / Math.max(1, tot) * 100).toFixed(2) + ' 1 0;background:' + colOf(x, i) + ';min-width:3px', title: x.name + ' ' + wkOf(x.yr) + ' a week' }));
      const must = rowsAll.reduce((t, x) => t + x.must, 0), nice = rowsAll.reduce((t, x) => t + x.nice, 0);
      GB.gbMustPct = Math.round(must / Math.max(1, must + nice) * 100) + '%'; GB.gbNicePct = Math.round(nice / Math.max(1, must + nice) * 100) + '%';
      GB.gbMustStyle = 'flex:' + Math.max(1, must).toFixed(0) + ' 1 0'; GB.gbNiceStyle = 'flex:' + Math.max(1, nice).toFixed(0) + ' 1 0';
      GB.gbMustWk = wkOf(must) + ' must-have'; GB.gbNiceWk = wkOf(nice) + ' nice-to-have';
      GB.gbHasRows = top.length > 0 && tot > 0;
      GB.gbNote = tk === 'mine' ? 'Everything on your Costs step, as it will look when you stop work. Costs that end before then are left out.' : 'This week is a preset. Your own costs list adds up to ' + wkOf(tiers.mine) + ' a week, split as shown below.';
    } catch (e) { GB.gbOn = false; GB.gbHasRows = false; GB.gbRows = []; GB.gbSegs = []; GB.gbFacts = []; }
    const heroHeadline = modeNow === 'retired' ? (heroTr.ok ? 'Lasts to 95' : 'Runs out at ' + heroTr.dep) : headline;
    const heroDate = modeNow === 'retired' ? (heroTr.ok ? 'You would still have about ' + short(heroEnd) + ' at 95 while spending about ' + money(spend / 52) + ' a week (today\'s dollars).' : (heroTr.dep - sh.age >= 1 ? 'That is about ' + (heroTr.dep - sh.age) + (heroTr.dep - sh.age === 1 ? ' year' : ' years') + ' from now, spending about ' + money(spend / 52) + ' a week. Trim costs or try a what-if.' : 'At about ' + money(spend / 52) + ' a week, what you hold today would not cover your spending. Check your balances, trim costs, or try a what-if.')) : dateLine;
    const costsTakeMo = cf.takeYr / 12, costsLeft = costsTakeMo - nowMo - act.extra * 52 / 12;
    const MODES = [['plan', 'Planning my retirement', 'I am still working. When can I stop, and what should I do?'], ['retired', 'I am already retired', 'Will my money last, and what can I spend?'], ['costs', 'Just managing costs', 'Where does the money go, who pays what, and where can I trim?']];
    const legVals = (() => {
      const L = Object.assign({ kids: [], homeV: 0, homeG: 0, superPct: 50, taxPct: 90, costs: 2, sexA: 'f', sexB: 'f', dieAgeA: null, dieAgeB: null, funeral: 15000, funA: 'M', funB: 'M', funAmtA: null, funAmtB: null }, sh.legacy || {});
      const FUN = [['S', 'Simple', 'Direct cremation, no service', 4000], ['M', 'Standard', 'Chapel or graveside service', 9000], ['L', 'Full', 'Burial plot and full service', 15000]];
      const funBase = (k) => (FUN.find((f) => f[0] === k) || FUN[1])[3];
      const funOf = (who) => { const k = who === 'A' ? L.funA : L.funB, ov = Number(who === 'A' ? L.funAmtA : L.funAmtB); if (ov > 0) return ov; if (!L[who === 'A' ? 'funA' : 'funB'] || !sh.legacy || !sh.legacy[who === 'A' ? 'funA' : 'funB']) { const old = Number(L.funeral); if (sh.legacy && sh.legacy.funeral != null && old !== 15000 && old >= 0) return old; } return funBase(k); };
      const setL = (patch) => this.updSh({ legacy: Object.assign({}, L, patch) });
      const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      const kids = Array.isArray(L.kids) ? L.kids : [];
      const aMin = sh.age, aMax = 95;
      const lgYR = new Date().getFullYear(), couple2 = sh.who === 'couple', gap = couple2 ? sh.age - sh.age2 : 0;
      const autoA = cl(Math.round(this.lifeEnd(sh.age, L.sexA)), sh.age, 100), autoB = couple2 ? cl(Math.round(this.lifeEnd(sh.age2, L.sexB)), sh.age2, 100) : autoA;
      const dA = L.dieAgeA > 0 ? cl(Math.round(L.dieAgeA), sh.age, 100) : autoA, dB = couple2 ? (L.dieAgeB > 0 ? cl(Math.round(L.dieAgeB), sh.age2, 100) : autoB) : dA;
      const lastAsA = couple2 ? Math.max(dA, dB + gap) : dA, dieAge = cl(lastAsA, aMin, aMax), lgCapped = lastAsA > aMax;
      const yrA = lgYR + dA - sh.age, yrB = lgYR + dB - sh.age2, yrLast = lgYR + dieAge - sh.age;
      const wSum = kids.reduce((t, k) => t + Math.max(0, Number(k.pct) || 0), 0);
      const wOf = (k) => (wSum > 0 ? Math.max(0, Number(k.pct) || 0) / wSum : 1 / Math.max(1, kids.length));
      const potAt = (a) => Math.max(0, labAct.ser[cl(a, A0l, A1l) - A0l] || 0);
      const at = (a) => {
        const pot = potAt(a), home = Math.max(0, Number(L.homeV) || 0) * Math.pow(1 + (Number(L.homeG) || 0) / 100, a - sh.age);
        const sp = cl(Number(L.superPct) || 0, 0, 100) / 100, supV = pot * sp, oth = pot - supV;
        const settle = (oth + home) * cl(Number(L.costs) || 0, 0, 10) / 100, fun = funOf('A') + (couple2 ? funOf('B') : 0), taxP = cl(Number(L.taxPct) || 0, 0, 100) / 100;
        const rows = kids.map((k) => { const x = wOf(k), sg = supV * x, st = k.dep ? 0 : sg * taxP * 0.17, ot = Math.max(0, oth + home - settle - fun) * x; return { k, x, sg, st, ot, net: sg - st + ot }; });
        return { pot, home, supV, oth, settle, rows, supTax: rows.reduce((t, r2) => t + r2.st, 0), net: rows.reduce((t, r2) => t + r2.net, 0), gross: pot + home };
      };
      const cur = at(dieAge);
      const ser2 = []; for (let a = aMin; a <= aMax; a++) ser2.push(at(a).net);
      const mx = Math.max(1, ...ser2), lgX = (a) => 34 + (a - aMin) / Math.max(1, aMax - aMin) * 310, lgY = (v) => 142 - v / mx * 122, lgR = (n) => Math.round(n * 10) / 10;
      const sexOpts = (field) => [['m', 'Male'], ['f', 'Female']].map((o) => ({ label: o[1], pressed: L[field] === o[0], bg: L[field] === o[0] ? '#FFC83D' : '#FFFFFF', onClick: () => setL({ [field]: o[0] }) }));
      const who = kids.length === 0 ? 'nobody yet' : kids.length === 1 ? (kids[0].name || 'your child') : 'your ' + kids.length + ' beneficiaries';
      const funEntry = (who, kf, af) => { const cur = funOf(who), sel = L[kf] || 'M', ov = Number(L[af]) > 0, first = who === 'A'; return { funOpts: FUN.map((f) => ({ label: f[1] + ' ' + money(f[3]), nm: f[1], cost: (f[3] >= 1000 ? '$' + (f[3] / 1000) + 'k' : '$' + f[3]), ico: ({ S: 'M12 3c1 3.5 4.5 5 4.5 9.5a4.5 4.5 0 0 1-9 0c0-2.2 1-3.5 2.2-4.6.2 1.6 1 2.1 1.6 2.1-.4-2.6-.3-4.6.7-7z', M: 'M12 3v4M10 5h4M5 21V11l7-4 7 4v10zM10 21v-5h4v5', L: 'M12 21v-8M12 13c-3.5 0-5.5-2.2-5.5-5.5C10 7.5 12 9.7 12 13zM12 13c3.5 0 5.5-2.2 5.5-5.5C14 7.5 12 9.7 12 13zM8.5 21h7' })[f[0]], tip: f[2], pressed: sel === f[0] && !ov, bg: sel === f[0] && !ov ? '#FFC83D' : '#FFFFFF', onClick: () => setL({ [kf]: f[0], [af]: null }) })), funV: ov ? Number(L[af]) : '', funPh: String(funBase(sel)), onFun: (e) => { const v = num(e); setL({ [af]: v > 0 ? v : null }); }, funAria: (first ? 'Funeral and final costs' : 'Funeral and final costs for the second person') + ', in today\'s dollars', funShown: money(cur), funHint: ov ? 'Your own figure' : (FUN.find((f) => f[0] === sel) || FUN[1])[2] + '. A typical figure, type your own to change it.', funReset: ov, onFunReset: () => setL({ [af]: null }) }; };
      const setKid = (id, patch) => setL({ kids: kids.map((k) => (k.id === id ? Object.assign({}, k, patch) : k)) });
      const mn = (v) => (v < 0 ? '-' : '') + money(Math.abs(v)), funAll = funOf('A') + (couple2 ? funOf('B') : 0), yrsTo = Math.max(0, dieAge - sh.age);
      const legWorkLines = [
        { l: 'Age used', a: 'Age ' + dieAge + ' (about ' + yrLast + ')', h: couple2 ? 'The later of you two to pass. Everything passes to the other of you first, with no tax.' : 'The age you chose above.' },
        { l: 'Your pot then', a: mn(cur.pot), h: 'Super, shares and savings as the plan projects them, in today\'s dollars' },
        { l: 'Your home then', a: mn(cur.home), h: money(Number(L.homeV) || 0) + ' today, growing ' + (Number(L.homeG) || 0) + '% a year for ' + yrsTo + ' years' },
        { l: 'Estate before costs', a: mn(cur.gross), h: 'Pot plus home', b: true },
        { l: 'Selling and legal costs', a: '-' + mn(cur.settle), h: (Number(L.costs) || 0) + '% of what is outside super: the home, shares and savings' },
        { l: 'Funeral', a: '-' + mn(funAll), h: couple2 ? 'Both funerals, from your wishes' : 'From your funeral wishes' },
        { l: 'Tax on super to adults', a: '-' + mn(cur.supTax), h: Math.round(cl(Number(L.taxPct) || 0, 0, 100)) + '% of your super is the taxable part, taxed at 15% plus 2% Medicare. Dependants pay none.' },
        { l: 'Left to share', a: mn(cur.net), h: 'After tax and costs', b: true }
      ].concat(cur.rows.map((x) => ({ l: (x.k.name || 'Recipient') + ' (' + Math.round(x.x * 100) + '%)', a: mn(x.net), h: x.k.dep ? 'Dependant, no super tax' : (x.st > 0 ? 'After ' + mn(x.st) + ' super tax' : 'No super tax') })));
      const legWorkNotes = ['Super you leave to an adult child is taxed. Everything else (home, shares, savings) is shared after costs.', 'Everything is in today\'s dollars, so inflation is already out of the way.', 'Change the age, home value, super share or funeral wishes above and this updates.'];
      return {
        legWorkLines, legWorkNotes,
        legDies: [{ label: (couple2 ? nameA : 'You') + ((couple2 ? nameA : 'You') === 'You' ? ' pass' : ' passes') + ' at age', value: dA, min: sh.age, max: 100, shown: 'Age ' + dA + ' · ' + yrA, custom: L.dieAgeA > 0, note: 'Life expectancy points to about ' + autoA + '.', onChange: (e) => setL({ dieAgeA: Number(e.target.value) }), onAuto: () => setL({ dieAgeA: null }), pname: couple2 ? nameA : 'You', sexOpts: sexOpts('sexA'), ...funEntry('A', 'funA', 'funAmtA') }].concat(couple2 ? [{ label: nameB + ' passes at age', value: dB, min: sh.age2, max: 100, shown: 'Age ' + dB + ' · ' + yrB, custom: L.dieAgeB > 0, note: 'Life expectancy points to about ' + autoB + '.', onChange: (e) => setL({ dieAgeB: Number(e.target.value) }), onAuto: () => setL({ dieAgeB: null }), pname: nameB, sexOpts: sexOpts('sexB'), ...funEntry('B', 'funB', 'funAmtB') }] : []),
        legTimeline: couple2 ? (yrA <= yrB ? nameA : nameB) + ((yrA <= yrB ? nameA : nameB) === 'You' ? ' go first' : ' goes first') + ' (about ' + Math.min(yrA, yrB) + '), and the pot and super pass to the other with no tax. Your beneficiaries inherit after the second death, about ' + yrLast + '.' + (lgCapped ? ' The plan stops at your age 95, so we use that.' : '') : 'Your beneficiaries inherit about ' + yrLast + '.' + (lgCapped ? ' The plan stops at age 95, so we use that.' : ''),
        legSexA: sexOpts('sexA'), legSexB: sexOpts('sexB'), legSexLblA: sh.who === 'couple' ? nameA : 'You', legCouple: sh.who === 'couple', legSexLblB: nameB,
        legHomeV: L.homeV > 0 ? L.homeV : '', onLegHomeV: (e) => setL({ homeV: num(e) }), legHomeG: L.homeG, onLegHomeG: (e) => setL({ homeG: Number(e.target.value) || 0 }),
        legSuperPct: L.superPct, onLegSuperPct: (e) => setL({ superPct: Number(e.target.value) }), legSuperTxt: Math.round(cl(Number(L.superPct) || 0, 0, 100)) + '% of your pot still in super',
        legTaxPct: L.taxPct, onLegTaxPct: (e) => setL({ taxPct: Number(e.target.value) }), legTaxTxt: Math.round(cl(Number(L.taxPct) || 0, 0, 100)) + '% of your super is the taxable part',
        legFunNote: 'Funeral and final costs come off before anything reaches your beneficiaries: ' + money(funOf('A') + (couple2 ? funOf('B') : 0)) + (couple2 ? ' for both of you' : '') + ', in today\'s dollars. Typical Australian costs run from about $3.5k for a direct cremation to $15k or more for a full burial. They vary by state and provider, so get a quote or two.', legCostsPct: L.costs, onLegCosts: (e) => setL({ costs: Number(e.target.value) }),
        legKids: kids.map((k, i) => ({ name: k.name || '', pct: k.pct, depTxt: k.dep ? 'Under 18 or dependent' : 'Adult', depBg: k.dep ? '#CFF5E3' : '#FFFFFF', nameAria: 'Name of recipient ' + (i + 1), pctAria: 'Share percent, ' + (k.name || 'recipient ' + (i + 1)), depAria: 'Tap to switch between adult and under 18 or dependent: ' + (k.name || 'recipient ' + (i + 1)), delAria: 'Remove ' + (k.name || 'recipient ' + (i + 1)),
          onName: (e) => setKid(k.id, { name: e.target.value.slice(0, 40) }), onPct: (e) => setKid(k.id, { pct: Math.max(0, Number(e.target.value) || 0) }), onDep: () => setKid(k.id, { dep: !k.dep }), onDel: () => setL({ kids: kids.filter((x) => x.id !== k.id) }) })),
        onLegAddKid: () => setL({ kids: kids.concat([{ id: 'k' + Date.now(), name: 'Child ' + (kids.length + 1), pct: 50, dep: false }]) }),
        legShareNote: wSum > 0 && Math.round(wSum) !== 100 ? 'Your shares add up to ' + Math.round(wSum) + '%, so we scale them to 100%.' : '',
        legBreak: [['Estate before costs', short(cur.gross), 'Your pot plus your home, at the age chosen'], ['Settling costs and funeral', '-' + short(cur.settle + funOf('A') + (couple2 ? funOf('B') : 0)), 'Selling, legal and funeral costs come off first']].concat(cur.supTax > 0 ? [['Tax on super to adults', '-' + short(cur.supTax), 'Super paid to adult children is taxed']] : []).concat(cur.rows.map((x) => [(x.k.name || 'Beneficiary') + ' (' + Math.round(x.x * 100) + '%)', short(x.net), x.k.dep ? 'Under 18 or dependent, so no tax on super' : ''])),
        legNetS: money(cur.net), legNetShort: short(cur.net), legLine: (couple2 ? 'After the second of you passes (about ' + yrLast + ')' : 'If you pass at ' + dA + ' (about ' + yrA + ')') + ', about ' + money(cur.net) + ' reaches ' + who + ' after tax and costs, in today\'s dollars.',
        legRowsOn: cur.rows.length > 0, legRows: cur.rows.map((r2) => ({ name: r2.k.name || 'Recipient', share: Math.round(r2.x * 100) + '%', net: money(r2.net), taxTxt: r2.st > 0 ? 'after ' + money(r2.st) + ' super tax' : 'no super tax' })),
        legPotS: money(cur.pot), legHomeS: money(cur.home), legGrossS: money(cur.gross), legSupTaxS: money(cur.supTax), legSettleS: money(cur.settle), legCgtS: money(cur.oth * 0.30 * 0.15),
        legPts: ser2.map((v, i) => lgR(lgX(aMin + i)) + ',' + lgR(lgY(v))).join(' '), legMX: lgR(lgX(dieAge)), legMY: lgR(lgY(cur.net)), legMaxS: short(mx), legAgeMinS: String(aMin), legAgeMaxS: String(aMax), legMarkLbl: short(cur.net), legMarkAnchor: dieAge > aMin + (aMax - aMin) * 0.6 ? 'end' : 'start', legMarkDX: dieAge > aMin + (aMax - aMin) * 0.6 ? -8 : 8
      };
    })();
    const exT = (() => { if (!(s.welcome && s.welcome.open)) return null; if (!this._exT) { try { const fs = this.freshState(), sh0 = this.exampleSh(fs); this._exT = ['cosy', 'comfy', 'fancy'].map((k) => { const c = this.calcC(sh0, Object.assign({}, fs.scenarios[0], { tier: k }), false, true); return { k, age: c && c.earliest !== null && c.earliest !== undefined ? c.earliest : null, wk: c ? Math.round(c.spend / 52) : 0 }; }); } catch (e) { this._exT = null; } } return this._exT; })();
    const trSel = (s.welcome && s.welcome.tier) || 'comfy', trCur = (exT && exT.find((x) => x.k === trSel)) || { age: null, wk: 0 }, trPct = trCur.age === null ? 90 : Math.max(26, Math.min(88, 26 + (trCur.age - 56) / 20 * 62));
    const OUT = {
      ...GB,
      ...legVals,
      toastOn: !!s.toast, toastTitle: s.toast ? s.toast.title : '', toastText: s.toast ? s.toast.text : '', toastActs: s.toast ? (s.toast.acts || []).map((a) => ({ label: a.label, bg: a.primary ? '#FFC83D' : '#FFFFFF', onClick: a.onClick })) : [], onToastClose: () => this.setState({ toast: null }),
      modeAttr: modeNow, modeOpts: MODES.map((m) => ({ ico: m[0] === 'plan' ? 'flag' : m[0] === 'retired' ? 'trophy' : 'wallet', ic: m[0] === 'plan' ? '#FFC83D' : m[0] === 'retired' ? '#C9B8F2' : '#9ED8C9', cls: modeNow === m[0] ? 'su-card su-sel' : 'su-card', label: m[1], sub: m[2], pressed: modeNow === m[0], bg: modeNow === m[0] ? '#FFC83D' : '#FFFFFF', onClick: () => this.updSh({ mode: m[0] }) })), whoLabel: modeNow === 'retired' ? 'Who is retired?' : modeNow === 'costs' ? 'Who is in the household?' : 'Who\'s retiring?', showGoal: modeNow !== 'costs',
      lensTop, heroKicker, costsTake: money(costsTakeMo), costsSpend: money(nowMo), ...((fv) => ({ gcolsAll: fv >= 1 ? 'minmax(0,1fr) 104px 96px 104px' : 'minmax(0,1fr) 104px 104px', costsHasFlags: fv >= 1, costsFlagSav: '-$' + fmtN(fv), costsLeftIf: money(Math.abs(costsLeft + fv)), costsLeftIfLbl: costsLeft + fv >= 0 ? 'Left over if you do them' : 'Still short if you do them', costsLeftIfNeg: costsLeft + fv < 0 }))((sh.actions || []).filter((q) => (q.kind === 'cut' || q.kind === 'trim') && !q.applied && q.costId && (sh.costs || []).some((c) => String(c.id) === String(q.costId))).reduce((t, q) => t + (Number(q.perMonth) || 0), 0)), costsHasSave: act.extra > 0, costsSaveMo: money(act.extra * 52 / 12), costsLeft: money(Math.abs(costsLeft)), costsLeftLbl: costsLeft >= 0 ? 'Left over each month' : 'Short each month', costsLeftBg: costsLeft >= 0 ? '#C9F2E1' : '#FFB3A8', costsYr: money(Math.abs(costsLeft) * 12) + ' a year, ' + money(Math.abs(costsLeft) * 12 / 52) + ' a week', costsTrims: trimItems.slice(0, 3).map((t) => ({ name: t.name, text: t.text })), costsHasTrims: trimItems.length > 0, costsBills: comingUp.length + (comingUp.length === 1 ? ' bill' : ' bills') + ' due in the next 12 months',
      saveStatus: storageText, showBackup: s.showBackup, toggleBackup: () => this.setState({ showBackup: !s.showBackup, home: false, msg: '' }, () => { if (!s.showBackup) { try { const el = document.getElementById('backup-panel'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} } }),
      saveTitle: (() => { if (s.storage === 'blocked') return 'Auto-save is blocked here. Tap to copy a backup code.'; if (s.storage !== 'ok') return 'Checking saving...'; if (!s.savedMs) return s.savedAt ? 'Loaded from this browser. Tap for backup and restore.' : 'Auto-saves in this browser as you go. Tap for backup and restore.'; const m = Math.floor((Date.now() - s.savedMs) / 60000); return 'Saved in this browser ' + (m < 1 ? 'just now' : m === 1 ? '1 minute ago' : m < 60 ? m + ' minutes ago' : 'over an hour ago') + '. Tap for backup and restore.'; })(), saveCls: s.storage === 'ok' ? 'savepulse' : '',
      srchOpen: !!s.srchOpen, srchQ: s.srchQ || '', onSrchQ: (e) => this.setState({ srchQ: e.target.value, srchI: 0 }), openSearch: () => this.openSearch(), closeSearch: (e) => { if (!e || e.target === e.currentTarget) this.closeSearch(); }, srchList: this.srchRows(), srchNone: !!s.srchOpen && !!(s.srchQ || '').trim() && this.srchResults(s.srchQ).length === 0, srchHint: (s.srchQ || '').trim() ? '' : 'Try: super, loans, rent, school fees, crash test',
      backupJson: JSON.stringify(this.payload()), importText: s.importText, msg: s.msg,
      onImportText: (e) => this.setState({ importText: e.target.value }),
      restore: () => {
        try {
          const p = JSON.parse(s.importText);
          if (!p || !p.sh || !Array.isArray(p.scenarios) || !p.scenarios.length) throw new Error('bad');
          const a = p.scenarios.some((x) => x.id === p.active) ? p.active : p.scenarios[0].id;
          const scn = this.normScen(p.scenarios), vw = this.viewOf(Object.assign({}, this.freshState().sh, p.sh), scn, a); this.setState({ sh: vw.sh, bsh: vw.bsh, scenarios: scn, active: a, nextId: p.nextId || 100, done: p.done || {}, packSel: this.viewPrefs(p).packSel, ovHide: this.viewPrefs(p).ovHide, hopt: this.viewPrefs(p).hopt, msg: 'Restored. Welcome back!', importText: '' }, () => this.persist());
        } catch (e) { this.setState({ msg: "That code didn't look right. Paste the whole thing." }); }
      },
      downloadReport: () => this.downloadReport(),
      hasPackChips: (s.scenarios || []).length > 1,
      pk: (() => {
        const all = (s.scenarios || []).slice(1), ids = all.map((x) => x.id), cur = Array.isArray(s.packSel) ? s.packSel.filter((i) => ids.indexOf(i) >= 0) : ids, q = String(s.packQ || '').trim().toLowerCase();
        const rows = all.filter((x) => !q || String(x.name || 'Scenario').toLowerCase().indexOf(q) >= 0).map((x) => { const on = cur.indexOf(x.id) >= 0; return { name: x.name || 'Scenario', on, tick: on ? '\u2713' : '', bg: on ? '#FFF1C4' : '#fff', tap: () => { const c2 = Array.isArray(this.state.packSel) ? this.state.packSel.filter((i) => ids.indexOf(i) >= 0) : ids.slice(); this.setState({ packSel: c2.indexOf(x.id) >= 0 ? c2.filter((i) => i !== x.id) : c2.concat([x.id]) }); } }; });
        const n = cur.length, label = n === 0 ? 'Baseline only' : n === ids.length ? 'Baseline + all ' + n : 'Baseline + ' + n + ' of ' + ids.length;
        return { open: !!s.packDd, label, q: s.packQ || '', rows, none: rows.length === 0, onToggle: () => this.setState({ packDd: !this.state.packDd, packQ: '' }), onQ: (e) => this.setState({ packQ: e.target.value }), onAll: () => this.setState({ packSel: ids.slice() }), onNone: () => this.setState({ packSel: [] }) };
      })(),
      closeBackup: () => this.setState({ showBackup: false, msg: '' }),
      downloadBackup: () => { try { const blob = new Blob([JSON.stringify(this.payload(), null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'Someday-my-plan-backup.json'; document.body.appendChild(a); a.click(); setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (x) {} }, 600); this.setState({ msg: 'Saved a backup file. Keep it somewhere private.' }); } catch (e) { this.setState({ msg: 'Could not make the file. Use Copy backup code instead.' }); } },
      pickBackupFile: () => { const el = document.getElementById('bk-file'); if (el) el.click(); },
      onBackupFile: (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => this.setState({ importText: String(r.result || ''), msg: 'File loaded. Tap Restore to use it.' }); r.readAsText(f); e.target.value = ''; },
      copyBackup: () => {
        const txt = JSON.stringify(this.payload());
        const ok = () => this.setState({ msg: 'Copied. Paste it into a private note so you have a safe copy.' });
        const fb = () => { const ta = document.getElementById('bk'); if (!ta) return this.setState({ msg: 'Could not copy. Select the code and copy it by hand.' }); ta.removeAttribute('readonly'); ta.focus(); ta.select(); try { ta.setSelectionRange(0, ta.value.length); } catch (e) {} let r = false; try { r = document.execCommand('copy'); } catch (e) {} ta.setAttribute('readonly', ''); this.setState({ msg: r ? 'Copied. Paste it into a private note so you have a safe copy.' : 'Selected. Now tap Copy in the pop-up that appears.' }); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(ok, fb); else fb();
      },
      pasteBackup: () => {
        if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then((t) => this.setState({ importText: t || '', msg: t ? 'Pasted. Tap Restore to load it.' : 'Your clipboard is empty.' }), () => this.setState({ msg: 'Your browser blocked pasting. Tap the box below and paste by hand.' }));
        else this.setState({ msg: 'Tap the box below and paste by hand.' });
      },
      startOver: () => { const f = this.freshState(); this.setState({ sh: f.sh, bsh: null, scenarios: f.scenarios, active: f.active, nextId: f.nextId, done: {}, msg: 'Back to the example.' }, () => this.persist()); },
      scenTabs: s.scenarios.map((sc) => ({ name: sc.name, pressed: sc.id === act.id, bg: sc.id === act.id ? YEL : WHITE, onClick: () => this.set({ active: sc.id }) })),
      addScenario: () => { const id = s.nextId; this.set({ scenarios: s.scenarios.concat([Object.assign({}, s.scenarios[0], { id, name: 'Scenario ' + s.scenarios.length, mods: [], sync: true, own: {} })]), active: id, nextId: id + 1 }); },
      scList, scIdeas, hasIdeas: scIdeas.length > 0, scCanCreate, scCreateLabel: '+ Create “' + scNew + '”', onCreate: createSc, scNothing: !scList.length && !scIdeas.length && !scCanCreate, scOpen: !!s.scOpen, scInputV: scQraw == null ? (act.id === baseSc.id ? 'Baseline' : act.name) : scQraw,
      onScInput: (e) => this.set({ scQ: e.target.value, scOpen: true }), onScFocus: (e) => { this.set({ scOpen: true, scQ: null }); try { e.target.select(); } catch (x) { /* ignore */ } }, onScClick: () => { if (!s.scOpen) this.set({ scOpen: true }); }, onScBlur: () => { setTimeout(() => this.set({ scOpen: false, scQ: null }), 180); }, onScKey,
      scIsCmp: !baseIsAct, dupOn: dupPairs.length > 0, dupText: 'Remove ' + dupPairs.length + (dupPairs.length === 1 ? ' duplicate' : ' duplicates'), onTidy: tidyDups, onDup: dupSc, onResetSc: resetSc, onDelSc: delSc, canDelAny: s.scenarios.length > 1, delLabel: baseIsAct ? 'Delete baseline' : 'Delete', canNameBase: baseIsAct && baseSc.name !== 'Baseline', onNameBase: nameBase, onMakeBase: makeBase, hdrOpen, onHdrToggle: () => this.set({ hdrOpen: !hdrOpen }), hdrToggleText: hdrOpen ? 'Hide chart' : 'Show chart', hdrH: 110, hdrNoteOn: baseIsAct, hdr, hdrChips,
      ...propLab,
      scName: act.name, renameScenario: (e) => this.updSc({ name: e.target.value.slice(0, 30) || 'My plan' }),
      canDelete: s.scenarios.length > 1,
      deleteScenario: () => { const rest = s.scenarios.filter((x) => x.id !== act.id); this.set({ scenarios: rest, active: rest[0].id }); },
      scLabel: act.name.toUpperCase(),
      whoOpts: [optSh('who', 'single', 'Just me'), optSh('who', 'couple', 'Me + partner')],
      homeOpts: [Object.assign(optSh('home', true, 'I own my home', 'Not counted in the pension asset test'), { ico: 'home', ic: '#F7A99B', cls: sh.home === true ? 'su-card su-sel' : 'su-card' }), Object.assign(optSh('home', false, 'I rent', 'Costs more, so the budget is higher'), { ico: 'key', ic: '#8EC5FF', cls: sh.home === false ? 'su-card su-sel' : 'su-card' })],
      propOpts: [optSh('hasProp', true, 'Yes, I do'), optSh('hasProp', false, 'No')],
      tierOpts: [
        optSc('tier', 'cosy', 'Cosy', 'Bills paid, a few treats, no big holidays', { price: money(tiers.cosy / 52) + ' a week' }),
        optSc('tier', 'comfy', 'Comfy', 'Dinners out, a yearly trip, a decent car', { price: money(tiers.comfy / 52) + ' a week' }),
        optSc('tier', 'fancy', 'Fancy', 'Comfy plus 50%: more travel, more spoiling', { price: money(tiers.fancy / 52) + ' a week' })
      ].concat(tiers.mine > 0 ? [optSc('tier', 'mine', 'My numbers', 'From your costs list', { price: money(tiers.mine / 52) + ' a week' })] : []),
      sliders1: modeNow !== 'plan' ? [] : (() => {
        const cpl = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse', nAl = nA === 'You' ? 'you' : nA, a2 = Number(sh.age2) || 0, yr0 = new Date().getFullYear();
        const s1 = Object.assign(mkSl('retire', 'retire', cpl ? nA + (nA === 'You' ? ' retire at' : ' retires at') : 'I want to retire at', 50, 72, 1, retAge, 'Before 60 your super is locked, so you live off savings and shares outside super. From 60 your super opens up.', act), { hasTog: false, togLabel: '', onTog: () => {} });
        if (!cpl) return [s1];
        const effB = (sc) => Number(sc.retireB) > 0 ? Number(sc.retireB) : Math.round(a2 + Math.max(sc.retire, sh.age) - sh.age);
        const val = effB(act), base = effB(baseSc0), apart = Number(act.retireB) > 0, d = dev(val, base, 50, 72, retAge), chgS = cmpOn && d.devOn;
        const dy = (a2 + 0) ? (val - a2) - (act.retire - sh.age) : 0;
        const s2 = Object.assign({ key: 'retireB', label: nB + (nB === 'You' ? ' retire at' : ' retires at'), min: 50, max: 72, step: 1, value: val, display: retAge(val), chgCls: chgS ? 'chgp' : '',
          hint: nB + ' stops work in ' + (yr0 + val - a2) + (apart ? (dy === 0 ? ', the same year as ' + nAl + '.' : ', ' + Math.abs(dy) + (Math.abs(dy) === 1 ? ' year ' : ' years ') + (dy > 0 ? 'after ' : 'before ') + nAl + '. Pay and super from work carry on until then.') : ', the same year as ' + nAl + '. Move this to retire at different times.'),
          hasTog: apart, togLabel: 'Retire together', onTog: () => this.updSc({ retireB: 0 }),
          onChange: (e) => { const v = Number(e.target.value); this.updSc({ retireB: v }); } }, d, { onReset: () => this.updSc({ retireB: baseSc0.retireB || 0 }) });
        return [s1, s2];
      })(),
      propListOn: !!rawSh.hasProp, propRows, addPropRow, propSummary,
      ...(() => {
        const H = Object.assign({}, this.hoDefaults(sh), s.hopt || {}), R = this.hoRun(sh, act, H);
        const setH = (patch) => this.set({ hopt: Object.assign({}, H, patch) });
        const nv = (e) => { const v = Number(String(e.target.value).replace(/[^0-9.\-]/g, '')); return isFinite(v) ? v : 0; };
        const F = (k, label, aria, ph) => ({ k, label, aria, v: H[k] > 0 ? H[k] : (k === 'moveAge' ? '' : 0), ph: ph || '', on: (e) => setH({ [k]: nv(e) }) });
        const yrsTxt = (a, b) => { const d = (b === null ? 76 : b) - (a === null ? 76 : a); return d; };
        const keep = R.opts[0], best = R.opts.slice().sort((p, q) => (p.earliest === null ? 99 : p.earliest) - (q.earliest === null ? 99 : q.earliest) || q.gap - p.gap)[0];
        const sooner = keep.earliest !== null && best.earliest !== null ? keep.earliest - best.earliest : 0;
        const verdict = best.key === 'keep' ? 'On these numbers, keeping things as they are comes out ahead. Try different prices and rents to see what would change that.' : 'On these numbers, "' + best.name + '" looks best' + (sooner > 0 ? ': it brings your earliest retirement forward ' + sooner + (sooner === 1 ? ' year' : ' years') + '.' : ': it leaves you ' + money(Math.abs(best.gap - keep.gap)) + ' better off at ' + R.ra + '.');
        return {
          hoOn: true, hoIn: ((() => { const sel0 = s.hoSel || 'keep'; const show = { keep: [], down: ['down', 'sellPct', 'moveCost'], buyhome: ['price', 'dep', 'rate', 'rentWk', 'run', 'moveAge', 'sellPct', 'moveCost'], invest: ['price', 'dep', 'rate', 'rentWk', 'run'] }[sel0] || []; const lab = { buyhome: { price: 'Price of your retirement home today, $', rentWk: 'Rent while you wait, $ a week' }, invest: { price: 'Price of the investment property, $', rentWk: 'Rent you charge, $ a week' } }[sel0] || {}; return (all) => all.filter((f) => show.includes(f.k)).map((f) => lab[f.k] ? Object.assign({}, f, { label: lab[f.k] }) : f); })())([F('price', 'Price of the new home or investment, $', 'Price of the new home or investment property in today\'s dollars'), F('dep', 'Deposit %', 'Deposit percent'), F('rate', 'Loan rate %', 'Loan interest rate percent'), F('rentWk', 'Rent while you wait, $ a week', 'Weekly rent while it is let out'), F('run', 'Rates, insurance, repairs, $ a year', 'Yearly running costs of the new place'), F('moveAge', 'Move in at age (blank = when you retire)', 'Age you move in', String(R.ra)), F('down', 'Smaller home price today, $', 'Price of a smaller home in today\'s dollars'), F('sellPct', 'Selling costs %', 'Selling costs percent'), F('moveCost', 'Moving cost, $', 'Moving costs')]),
          hoNote: R.homeV > 0 ? 'Your home is worth ' + money(R.homeV) + ' today (set on the Have step) and grows ' + ((Number((sh.legacy || {}).homeG) || 0)) + '% a year above inflation. Moving happens in ' + R.moveYr + ' (age ' + R.ma + ').' : 'Add what your home is worth on the Have step so selling it can be included.',
          hoRows: R.opts.map((o) => ({ show: (s.hoSel || 'keep') === o.key, name: o.name, desc: o.desc, isBest: o.key === best.key && o.key !== 'keep' || (best.key === 'keep' && o.key === 'keep'), earliest: o.earliest === null ? 'Not by 75' : 'Age ' + o.earliest, gap: (o.gap >= 0 ? 'Spare ' : 'Short ') + short(Math.abs(o.gap)), gapCol: o.gap >= 0 ? '#1E8F5A' : '#C23A26', hold: o.key === 'keep' || o.key === 'down' ? 'No change' : (o.hold >= 0 ? 'Earns ' : 'Costs ') + money(Math.abs(o.hold)) + ' a week', work: o.work.map((w) => ({ k: w.k, v: w.t === 'txt' ? w.s : (w.t === 'minus' ? '-' : w.t === 'plus' ? '+' : '') + money(Math.abs(w.v)), tot: w.t === 'tot', col: w.t === 'minus' ? '#B23A26' : w.t === 'plus' ? '#1E8F5A' : '#1B2340', bd: w.t === 'tot' ? '2px solid #1B2340' : '1px dashed #D9D3C2', fw: w.t === 'tot' ? 800 : 700 })), warn: o.usesPrice && R.P > R.pp.price + 1 ? 'This price is above what we think you could borrow (about ' + short(R.pp.price) + '). Try a lower price.' : '', hasWarn: !!(o.usesPrice && R.P > R.pp.price + 1), canMake: o.key !== 'keep', onMake: () => { if (!o.mods.length) return; addScen(o.name, o.mods); this.setState({ hoMade: 'Made a what-if called "' + o.name + '". Open the What-ifs step to compare it side by side.' }); }, makeAria: 'Make a what-if from ' + o.name })),
          hoVerdict: verdict, hoMade: s.hoMade || '', hoMadeOn: !!s.hoMade,
          hoDownOn: R.homeV > 0 && (s.hoSel || 'keep') === 'down', hoDownTxt: 'Downsizing: the smaller home costs ' + (R.homeV > 0 ? Math.round(H.down / R.homeV * 100) : 0) + '% of your home today. An apartment is often 70% to 90%. Pick one, or type a price above.',
          hoDownChips: [50, 60, 70, 80, 90, 100].map((p0) => { const on = R.homeV > 0 && Math.abs(H.down / R.homeV * 100 - p0) < 1.5; return { label: p0 + '%', bg: on ? '#FFE08A' : '#fff', pressed: on, onClick: () => setH({ down: Math.round(R.homeV * p0 / 100 / 5000) * 5000 }) }; }),
          hoTabs: R.opts.map((o) => { const on = (s.hoSel || 'keep') === o.key; return { name: o.name, bg: on ? '#FFE08A' : '#fff', pressed: on, isBest: o.key === best.key && o.key !== 'keep' || (best.key === 'keep' && o.key === 'keep'), stop: o.earliest === null ? 'Not by 75' : 'Age ' + o.earliest, gap: (o.gap >= 0 ? 'Spare ' : 'Short ') + short(Math.abs(o.gap)), gapCol: o.gap >= 0 ? '#1E8F5A' : '#C23A26', onClick: () => this.setState({ hoSel: o.key }), aria: 'Show ' + o.name }; }),
          hoKey: 'Short or Spare compares your pot at ' + R.ra + ' with what you need. Short means keep working a bit longer: the "Stop work at" age shows how much longer.',
          hoAfford: R.homeV > 0 || R.pp.propV > 0 ? 'What could you afford? A rough guide for a second property is up to about ' + short(R.pp.price) + ', held back by your ' + R.pp.limit + '. A comfortable range is ' + short(R.pp.price * 0.4) + ' to ' + short(R.pp.price * 0.7) + '. You have about ' + short(R.pp.usable) + ' of usable equity (80% of your property, less loans) and could add about ' + short(R.pp.room) + ' of borrowing. Banks make the final call.' : 'Add what your home is worth on the Have step to see what you could afford.',
          hoAffordOn: ['buyhome', 'invest'].includes(s.hoSel || 'keep'), hoStory: ((k) => { const when2 = 'Age ' + R.ma; return { keep: [['Today', 'Nothing changes.'], [when2, 'You are still in your home.'], ['Later', 'It stays your safety net and what you leave behind.']], down: [['Today', 'Nothing changes.'], [when2, 'Sell your home and buy a smaller one.'], ['After', 'The leftover cash goes into your pot.']], buyhome: [['Today', 'Buy the home you want to retire in. A tenant rents it while you wait.'], [when2, 'Move in and sell your current home.'], ['After', 'The sale clears the new loan. What is left goes into your pot.']], invest: [['Today', 'Buy a rental with a deposit and a loan.'], ['Each week', 'The rent helps pay the loan and costs.'], ['After', 'You keep your home and the rental. Both are yours to leave behind.']] }[k] || []; })(s.hoSel || 'keep').map((x) => ({ when: x[0], what: x[1] })),
          hoPriceChips: [{ label: 'Comfortable ' + short(Math.round(R.pp.price * 0.55 / 25000) * 25000), onClick: () => setH({ price: Math.round(R.pp.price * 0.55 / 25000) * 25000 }) }, { label: 'Stretch ' + short(Math.round(R.pp.price / 25000) * 25000), onClick: () => setH({ price: Math.round(R.pp.price / 25000) * 25000 }) }].filter(() => R.pp.price > 50000),
          hoCmpHead: R.opts.map((o) => o.name),
          hoCmpRows: [
            { label: 'Where you live', cells: ['Your home', 'A smaller home from age ' + R.ma, 'The new home from age ' + R.ma, 'Your home'] },
            { label: 'Needed now', cells: R.opts.map((o) => o.upfront > 0 ? money(o.upfront) : 'Nothing') },
            { label: 'Cash into your pot at ' + R.ma, cells: R.opts.map((o) => o.key === 'keep' || o.key === 'invest' ? 'None' : (o.into >= 0 ? money(o.into) : '-' + money(-o.into))) },
            { label: 'Each week now', cells: R.opts.map((o) => o.key === 'keep' || o.key === 'down' ? 'No change' : (o.hold >= 0 ? 'Earns ' : 'Costs ') + money(Math.abs(o.hold))) },
            { label: 'Stop work at', cells: R.opts.map((o) => o.earliest === null ? 'Not by 75' : 'Age ' + o.earliest) },
            { label: 'Pot at ' + R.ra + ' vs need', cells: R.opts.map((o) => (o.gap >= 0 ? 'Spare ' : 'Short ') + short(Math.abs(o.gap))), cols: R.opts.map((o) => o.gap >= 0 ? '#1E8F5A' : '#C23A26') }
          ].map((r) => ({ label: r.label, cells: r.cells.map((t, i) => ({ t, col: r.cols ? r.cols[i] : '#1B2340', best: false })) })),
          hoRa: 'Retiring at ' + R.ra
        };
      })(),
      sliders2, sliders2b, pairRows: pairRows.filter((r) => modeNow === 'costs' ? r.label !== 'Super balance' : modeNow === 'retired' ? r.label.indexOf('Pay a year') !== 0 : true), hasPair: coupleP, pairNameA: nameA, pairNameB: nameB,
      sliders4: [
        mkSl('inf', 'inf', 'Everyday inflation', 1, 6, 0.25, pc, 'How fast prices rise each year. The Reserve Bank aims for 2% to 3%. Higher means you need a bigger pot.', sh),
        mkSl('drift', 'drift', 'How your spending changes after 75', -3, 1, 0.25, pc, 'Most studies find retirees spend less as they get older (travel and fun slow down). ASFA budgets for 85+ are 4% to 6% lower. Push it up if you expect rising costs.', sh)
      ],
      agedOpts: [optSh('care', 'none', 'No care budget', 'Stay healthy and at home'), optSh('care', 'home', 'Care at home', 'Help at home from your chosen age (Support at Home fees)'), optSh('care', 'facility', 'An aged care home', 'A stay in a home: daily fees plus your room')],
      sliders5: (sh.care === 'none' ? [] : [mkSl('careAge', 'careAge', 'From what age might you need care?', 75, 92, 1, retAge, 'Most people who use residential care start in their 80s.', sh)]).concat(sh.care === 'facility' ? [mkSl('careYears', 'careYears', 'How long would you stay?', 1, 10, 1, (n) => n + (n === 1 ? ' year' : ' years'), 'The average stay for people who have left permanent care is around 2.5 years. The middle (median) is about 1.5 years.', sh), mkSl('room', 'room', 'Price of the room', 200000, 900000, 25000, money, 'Rooms vary a lot. You can pay a refundable deposit or pay daily. We use the daily way: price x 8.43% a year.', sh)] : []),
      careCards: (() => {
        const couple = sh.who === 'couple', nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse', YRc = new Date().getFullYear(), age1 = Number(sh.age) || 0, age2 = Number(sh.age2) || age1, END = 95;
        const mode = (c, id, lab, sub, setter) => { const cur = c || 'none'; return { label: lab, sub, pressed: cur === id, bg: cur === id ? YEL : WHITE, onClick: setter }; };
        const subs = { none: ['No care budget', 'Stay healthy and at home'], home: ['Care at home', 'Help at home from your chosen age (Support at Home fees)'], facility: ['An aged care home', 'A stay in a home: daily fees plus your room'] };
        const cardA = (() => {
          const note = couple ? 'That is ' + (YRc + (Number(sh.careAge) || 85) - age1) + (age2 + (Number(sh.careAge) || 85) - age1 > END - 1 ? '' : ', when ' + nB + ' is ' + (age2 + (Number(sh.careAge) || 85) - age1)) + '. Most people who use residential care start in their 80s.' : 'Most people who use residential care start in their 80s.';
          return { name: couple ? nA : '', nameOn: couple, q: couple ? 'Care for ' + nA + '?' : 'Plan for aged care later in life?', opts: ['none', 'home', 'facility'].map((id) => optSh('care', id, subs[id][0], subs[id][1])),
            sliders: (sh.care === 'none' ? [] : [mkSl('careAge', 'careAge', 'From what age might ' + (couple ? nA : 'you') + ' need care?', 75, 92, 1, retAge, note, sh)]).concat(sh.care === 'facility' ? [mkSl('careYears', 'careYears', 'How long would ' + (couple ? nA : 'you') + ' stay?', 1, 10, 1, (n) => n + (n === 1 ? ' year' : ' years'), 'The average stay for people who have left permanent care is around 2.5 years. The middle (median) is about 1.5 years.', sh), mkSl('room', 'room', 'Price of the room', 200000, 900000, 25000, money, 'Rooms vary a lot. You can pay a refundable deposit or pay daily. We use the daily way: price x 8.43% a year.', sh)] : []) };
        })();
        if (!couple) return [cardA];
        const cur = sh.careB || 'none', setB = (id) => () => this.updSh({ careB: id, careAgeB: Number(sh.careAgeB) || 85, careYearsB: Number(sh.careYearsB) || 3, roomB: Number(sh.roomB) || Number(sh.room) || 500000 });
        const aB = Number(sh.careAgeB) || 85, leadAt = age1 + (aB - age2);
        const noteB = 'That is ' + (YRc + aB - age2) + (leadAt > END - 1 ? ', after the age this plan runs to, so it will not be counted.' : ', when ' + nA + ' is ' + leadAt + '.') + ' Most people who use residential care start in their 80s.';
        const cardB = { name: nB, nameOn: true, q: 'Care for ' + nB + '?', opts: ['none', 'home', 'facility'].map((id) => mode(sh.careB, id, subs[id][0], subs[id][1], setB(id))),
          sliders: (cur === 'none' ? [] : [mkSl('careAgeB', 'careAgeB', 'From what age might ' + nB + ' need care?', 75, 92, 1, retAge, noteB, sh)]).concat(cur === 'facility' ? [mkSl('careYearsB', 'careYearsB', 'How long would ' + nB + ' stay?', 1, 10, 1, (n) => n + (n === 1 ? ' year' : ' years'), 'The average stay for people who have left permanent care is around 2.5 years.', sh), mkSl('roomB', 'roomB', 'Price of the room', 200000, 900000, 25000, money, 'Daily way: price x 8.43% a year, same as above.', sh)] : []) };
        return [cardA, cardB];
      })(),
      sliders3: [].concat([mkSl('extra', 'extra', 'Extra you put away each week', 0, 1000, 10, money, "On top of your employer's 12% super. It goes into shares and investments. Think of it as your Someday jar.", act)], (sh.debts || []).length ? [mkSl('payExtra', 'payExtra', 'Extra you put on your loans each month', 0, 15000, 250, money, 'On top of your normal repayments. It goes to the highest-rate loan first, and when a loan is cleared its repayment rolls into the next one. Paying a loan off lifts the money you can live on before 60.', act)] : []),
      riskOpts: [optSc('risk', 'cautious', 'Cautious', 'Steadier. About 4.5% a year before inflation.'), optSc('risk', 'balanced', 'Balanced', 'The usual mix. About 6% a year before inflation.'), optSc('risk', 'bold', 'Bold', 'Bumpier ride. About 7% a year before inflation.')],
      sellOpts: sh.hasProp ? [optSc('sell', !act.sell, act.sell ? 'Keep the property instead' : 'Sell the property when I retire', act.sell ? 'Keep the rent coming in, and the property keeps growing.' : 'Turns it into investments (after about 5% selling costs). Capital gains tax is not included yet.', { bg: act.sell ? YEL : WHITE, pressed: act.sell })] : [],
      debtRows, addDebt, hasDebts: debts.length > 0, billOn: billTot.billOn, billDisp: billTot.billDisp, billY: billTot.billY, billM: billTot.billM, billLife: billTot.billLife, billLine: billTot.billLine,
      crashSliders, crashCards, crashVerdict, crashAreas, crashAreasOn: crashAreas.length > 0, crashOpts: [{ label: 'Save this crash as a what-if', pressed: false, bg: '#FFE08A', onClick: () => addScen('Market crash', [{ id: qid('x'), type: 'crash', on: true, pct: Number(sh.crashPct) || 30, year: Number(sh.crashYear) || 0, rec: sh.crashRec === undefined || sh.crashRec === null ? 3 : Number(sh.crashRec) }]) }], crashPoints1: pts(cN.trace.bal), crashPoints2: pts(cY.trace.bal), crashMax: short(maxV), crashAge0: 'Age ' + cN.ra, crashAria: 'Chart of your savings from age ' + cN.ra + ' to 95. Normal markets: ' + endTxt(cN) + '. After a ' + sh.crashPct + '% crash: ' + endTxt(cY) + '.',
      sbsRows, sbsPeakNote, coupleOn, nameA, nameB, onNameA: (e) => this.updSh({ nameA: e.target.value.slice(0, 20) }), onNameB: (e) => this.updSh({ nameB: e.target.value.slice(0, 20) }),
      sbsYearS: String(cf.YR0 + sy), sbsMax: nY - 1, sbsYearV: sy, onSbsYear: (e) => this.setState({ sbsYear: Number(e.target.value) }),
      takeMeV: sh.takeMe > 0 ? sh.takeMe : '', takeBV: sh.takeB > 0 ? sh.takeB : '', takeMePh: money(cf.estMe / 12), takeBPh: money(cf.estB / 12),
      onTakeMe: (e) => this.updSh({ takeMe: Number(e.target.value) > 0 ? Number(e.target.value) : null, takeHome: null }), onTakeB: (e) => this.updSh({ takeB: Number(e.target.value) > 0 ? Number(e.target.value) : null, takeHome: null }),
      cmpCols, wiBanner: cmpOn && (!s.wiz || [2, 3, 4, 5, 6].indexOf(s.step) >= 0), wiName: act.name, onWiBack: () => this.set({ active: baseSc0.id }), toastOn: !!s.toast, toastMsg: s.toast || '', cmpSecs, cmpNoDiff, cmpSameNote, hasSameNote: cmpSame > 0 && !cmpAllOn, cmpAllOn, cmpAllLabel: cmpAllOn ? 'Only show what is different' : 'Show every row', onCmpAll: () => this.setState({ cmpAll: !s.cmpAll }), cmpHasChart: cmpLive.length > 1, cmpChart, cmpLegend, labEditOpen: !!s.labEdit, onToggleLabEdit: () => this.setState({ labEdit: !s.labEdit }), labEditLabel: (s.labEdit ? 'Hide editing ▾' : 'Edit or manage what-ifs ▸'),
      modCards, noMods: mods.length === 0, addWork, addInh, addCost, addMove, addProp, addLife, addFam, addDealWi, hasDeals: (sh.deals || []).length > 0, propBtn: sh.hasProp ? 'Sell or take out a property' : 'An investment property', addSpend, liveBar, hasLiveBar: s.scenarios.length > 1, labHint, onLabSave: () => this.updSh({ saveLeft: 50 }), labCards, quickAdd, labIsBase: baseIsAct, labNotBase: !baseIsAct, labDelta, labSliders, labChart, labModeOpts, labLegend, inhRows, inhVerdict, inhScen, hasInhScen: inhScen.length > 0, onAddInh: () => setInh((l) => l.concat([{ id: 'i' + Date.now(), name: 'New inheritance', amount: 0, split: 1, sure: 100, fromAge: 70, sex: 'f', timing: 'exp' }])),
      potOn, potMsg, potBtn, onPot, potBg: potLoose ? '#FFE0B2' : '#CFF5E3',
      pickOpen: !!s.pick, closePick: () => this.closePick(), pickName: s.pick ? s.pick.name : '', pickCount: s.pick ? s.pick.mods.length + (s.pick.mods.length === 1 ? ' change' : ' changes') : '',
      pickQ: s.pickQ || '', onPickQ: (e) => this.setState({ pickQ: e.target.value }),
      pickHasList: s.scenarios.length > 1,
      pickList: s.scenarios.slice(1).filter((x) => !s.pickQ || x.name.toLowerCase().indexOf(String(s.pickQ).trim().toLowerCase()) >= 0).map((x) => ({ name: x.name, meta: (x.mods || []).length + ((x.mods || []).length === 1 ? ' change' : ' changes'), onPick: () => this.pickAdd(x.id) })),
      pickNoMatch: s.scenarios.length > 1 && !!s.pickQ && !s.scenarios.slice(1).some((x) => x.name.toLowerCase().indexOf(String(s.pickQ).trim().toLowerCase()) >= 0),
      pickNewHead: s.scenarios.length > 1 ? 'OR START A NEW WHAT-IF' : 'NAME YOUR FIRST WHAT-IF',
      pickNewV: s.pickNew != null ? s.pickNew : (s.pick ? s.pick.name : ''), onPickNew: (e) => this.setState({ pickNew: e.target.value }), onPickCreate: () => this.pickCreate(s.pickNew != null ? s.pickNew : (s.pick ? s.pick.name : '')),
      helpOpen: !!s.helpOpen, openHelp: () => this.setState({ helpOpen: true }), closeHelp: () => this.setState({ helpOpen: false }), settingsOpen: !!s.settingsOpen,
      ...(() => {
        const day = (d) => new Date(d + 'T00:00:00').getTime(), t0 = new Date(); t0.setHours(0, 0, 0, 0);
        const ago = (d) => Math.round((t0.getTime() - day(d)) / 86400000), recent = (d) => ago(d) <= 3;
        let seen = 0; try { seen = Number(localStorage.getItem('someday-news-seen')) || 0; } catch (e) { /* ignore */ }
        const lbl = (d) => ago(d) === 0 ? 'Today' : ago(d) === 1 ? 'Yesterday' : new Date(day(d)).toLocaleDateString('en-AU', { weekday: 'short', day: 'numeric', month: 'short' });
        const groups = []; NEWS.forEach((n) => { let g = groups[groups.length - 1]; if (!g || g.d !== n.d) { g = { d: n.d, label: lbl(n.d), items: [] }; groups.push(g); } const to = NEWS_TO[n.t]; g.items.push({ t: n.t, b: n.b, isNew: recent(n.d), bg: recent(n.d) ? '#FFF6D6' : '#FFFFFF', hasGo: !!to, onGo: () => { if (!to) return; this.closeNews(); this.searchGo(Object.assign({ open: [], step: 0, find: '' }, to)); } }); });
        const pulse = NEWS.length > seen && NEWS.some((n) => recent(n.d));
        return { newsOpen: !!s.newsOpen, openNews: () => this.openNews(), closeNews: () => this.closeNews(), newsGroups: groups, newsCls: pulse ? 'newspulse' : '', newsAria: pulse ? "What's new (something new in the last 3 days)" : "What's new" };
      })(), layoutBtn: s.wiz === false ? 'Switch to step by step' : 'Show everything on one page', onLayoutToggle: () => { this.setWiz(this.state.wiz === false); this.closeSettings(); },
      openSettings: () => this.openSettings(), closeSettings: () => this.closeSettings(), stopClick: (e) => { if (e && e.stopPropagation) e.stopPropagation(); },
      ...(() => {
        const cl = this.catsOf(sh), cs = sh.costs || [], setCats = (arr) => this.updSh({ cats: arr });
        const cnt = (id) => cs.filter((c) => c.cat === id).length;
        const del = s.catDel ? cl.find((c) => c.id === s.catDel) : null;
        const others = cl.filter((c) => !del || c.id !== del.id), moveTo = (others.find((c) => c.id === s.catMoveTo) || others[0] || {}).id || '';
        return {
          catGrpRows: cl.map((c, i) => ({
            name: c.name, locked: c.id === 'loans' || c.id === 'cars', open: !(c.id === 'loans' || c.id === 'cars'), lockTip: 'Holds the lines from ' + (c.id === 'loans' ? 'What you owe' : 'your cars') + '. You can rename it.', aria: 'Group name ' + (i + 1), n: cnt(c.id) + (cnt(c.id) === 1 ? ' cost' : ' costs'), canUp: i > 0, canDown: i < cl.length - 1,
            onName: (e) => setCats(cl.map((x) => (x.id === c.id ? { id: x.id, name: String(e.target.value).trim() || x.name } : x))),
            onUp: () => { const a = cl.slice(); a.splice(i - 1, 0, a.splice(i, 1)[0]); setCats(a); },
            onDown: () => { const a = cl.slice(); a.splice(i + 1, 0, a.splice(i, 1)[0]); setCats(a); },
            onDel: () => { if (cl.length <= 1 || c.id === 'loans' || c.id === 'cars') return; if (!cnt(c.id)) { setCats(cl.filter((x) => x.id !== c.id)); return; } this.setState({ catDel: c.id, catMoveTo: (cl.find((x) => x.id !== c.id) || {}).id }); }
          })),
          catDelOn: !!del, catDelTxt: del ? 'Remove "' + del.name + '"? It has ' + cnt(del.id) + ' cost' + (cnt(del.id) === 1 ? '' : 's') + '. Move them to:' : '',
          catMoveOpts: others.map((x) => ({ v: x.id, label: x.name, sel: moveTo === x.id ? '' : null })), catMoveCur: moveTo,
          onCatMove: (e) => this.setState({ catMoveTo: e.target.value }),
          onCatDelCancel: () => this.setState({ catDel: null }),
          onCatDelGo: () => { if (!del || !moveTo) return; const to = moveTo; this.setState({ catDel: null }, () => this.updSh({ cats: cl.filter((x) => x.id !== del.id), costs: (this.state.sh.costs || []).map((c) => (c.cat === del.id ? Object.assign({}, c, { cat: to }) : c)) })); },
          onAddCat: () => setCats(cl.concat([{ id: 'u' + Date.now().toString(36), name: 'New group' }])),
          catsCustom: !!(sh.cats && sh.cats.length),
          onCatReset: () => { const std = ['home', 'loans', 'kids', 'cars', 'ess', 'indiv', 'subs']; this.updSh({ cats: undefined, costs: (sh.costs || []).map((c) => (std.indexOf(c.cat) >= 0 ? c : Object.assign({}, c, { cat: 'ess' }))) }); }
        };
      })(),
      ...(() => {
        const th = s.theme || 'auto', dark = this.isDarkNow(th);
        return {
          undoOn: (this._undo || []).length > 0, onUndo: () => this.undo(), onRedo: () => this.redo(), redoTitle: (this._redo || []).length ? 'Redo (' + this._redo.length + ' to go forward)' : 'Nothing to redo', redoStyle: 'flex:none;margin-left:0;width:44px;height:44px;border:2px solid #1B2340;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;padding:0;cursor:' + ((this._redo || []).length ? 'pointer' : 'default') + ';opacity:' + ((this._redo || []).length ? 1 : 0.4), undoTitle: (this._undo || []).length ? 'Undo your last change (' + this._undo.length + ' to go back)' : 'Nothing to undo yet', undoStyle: 'flex:none;margin-left:0;width:44px;height:44px;border:2px solid #1B2340;border-radius:12px;background:#fff;display:flex;align-items:center;justify-content:center;padding:0;cursor:' + ((this._undo || []).length ? 'pointer' : 'default') + ';opacity:' + ((this._undo || []).length ? 1 : 0.4),
          themeIsDark: dark, themeIsLight: !dark, themeTitle: dark ? 'Switch to light mode' : 'Switch to dark mode',
          assistOn: this.state.assistOn !== false,
          assistOpts: [[true, 'On'], [false, 'Off']].map((o) => ({ label: o[1], pressed: (this.state.assistOn !== false) === o[0], bg: (this.state.assistOn !== false) === o[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setAssist(o[0]) })),
          assistDelayOpts: [[500, 'Quick'], [1000, 'Normal'], [2000, 'Slow']].map((o) => ({ label: o[1], pressed: (this.state.assistDelay || 1000) === o[0], bg: (this.state.assistDelay || 1000) === o[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setAssistDelay(o[0]) })),
          onTheme: () => this.setTheme(dark ? 'light' : 'dark'),
          themeOpts: [['light', 'Light'], ['dark', 'Dark'], ['auto', 'Match my device']].map((o) => ({ label: o[1], pressed: th === o[0], bg: th === o[0] ? '#FFC93C' : '#FFFFFF', onClick: () => this.setTheme(o[0]) }))
        };
      })(),
      acctSummary: (sh.accounts || []).map((a) => a.name).filter(Boolean).join(', ') || 'None yet',
      onSettingsSetup: () => { this.setState({ settingsOpen: false }, () => this.openSetup()); }, onSettingsBackup: () => { this.setState({ settingsOpen: false, showBackup: true, home: false, msg: '' }, () => { try { const el = document.getElementById('backup-panel'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) {} }); },
      welcomeOpen: !!(s.welcome && s.welcome.open), wP1: !!(s.welcome && s.welcome.page === 1), wP2: !!(s.welcome && s.welcome.page === 2), wP3: !!(s.welcome && s.welcome.page === 3),
      wBackOn: !!(s.welcome && s.welcome.page > 1), wNotLast: !!(s.welcome && s.welcome.page < 3), wLast: !!(s.welcome && s.welcome.page === 3),
      wBack: () => this.welcomePage(((s.welcome && s.welcome.page) || 1) - 1), wNext: () => this.welcomePage(((s.welcome && s.welcome.page) || 1) + 1),
      wSkip: () => this.closeWelcome(true), wStart: () => this.closeWelcome(true), onReplayWelcome: () => this.openWelcome(),
      wDots: [1, 2, 3].map((n) => ({ bg: (s.welcome && s.welcome.page) === n ? '#1B2340' : '#C9CCE0', w: (s.welcome && s.welcome.page) === n ? '26px' : '10px', go: () => this.welcomePage(n), aria: 'Go to screen ' + n })),
      setupSay: ['', 'Hi! What brings you here?', 'Tell me about you.', 'What does your Someday look like?', 'Ballpark is fine. I have filled in examples.', 'What do you own, and what do you owe?', 'Which accounts do your bills come out of?', 'How do you like your costs grouped?', 'You are all set!'][(s.setup && s.setup.page) || 1], setupPop: ((s.setup && s.setup.page) || 1) % 2 ? 'su-popA' : 'su-popB',
      setupDots: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ bg: n < ((s.setup && s.setup.page) || 1) ? '#1B2340' : n === ((s.setup && s.setup.page) || 1) ? '#FFC83D' : '#C9CCE0' })), setupEggL: (((s.setup && s.setup.page) || 1) - 1) / 7 * 100,
      wCanDemo: (() => { try { return !window.localStorage.getItem('someday-setup-v1'); } catch (e) { return true; } })(), wExample: () => this.tryExample(),
      trAge: trCur.age === null ? '75+' : trCur.age, trFlagL: trPct, trEggL: Math.max(6, trPct - 11), trPop: ((s.welcome && s.welcome.tick) || 0) % 2 ? 'tr-popA' : 'tr-popB', trSparkCls: ((s.welcome && s.welcome.tick) || 0) % 2 ? 'trsA' : 'trsB',
      trTiers: (exT || []).map((t) => ({ label: t.k === 'cosy' ? 'Cosy' : t.k === 'comfy' ? 'Comfy' : 'Fancy', wk: '$' + t.wk.toLocaleString('en-AU'), sel: t.k === trSel, bg: t.k === 'cosy' ? '#9ED8C9' : t.k === 'comfy' ? '#FFC83D' : '#F7A99B', tf: t.k === trSel ? 'translateY(-8px) scale(1.08)' : 'none', sh: t.k === trSel ? '0 6px 0 #1B2340' : '0 3px 0 #1B2340', go: () => this.setState({ welcome: Object.assign({}, s.welcome, { tier: t.k, tick: ((s.welcome && s.welcome.tick) || 0) + 1 }) }) })),
      demoOn: !!(s.sh && s.sh.demo), onLeaveDemo: () => this.leaveExample(),
      wDo: [['1', 'See your date', 'The age you could stop working, and what you would live on.', '#FFC83D'], ['2', 'Find your gap', 'How far you are from it today, in plain dollars.', '#9ED8C9'], ['3', 'Try what-ifs', 'A market fall, a move, a bigger home, a pay cut. Watch the date move.', '#F7A99B'], ['4', 'Get your next steps', 'A short ranked list of what to do, and a pack for your accountant.', '#C9B8F2']].map((x) => ({ n: x[0], t: x[1], d: x[2], c: x[3] })),
      wFlow: [['1', 'Think about what you want', '', '#FFC83D'], ['2', 'Pull together what you have and owe', '', '#9ED8C9'], ['3', 'Manage your costs', '', '#F7A99B'], ['4', 'Gather ideas to trim, improve and invest', '', '#C9B8F2']].map((x) => ({ n: x[0], t: x[1], d: x[2], c: x[3] })),
      wPriv: [['Stays on your device', 'Saved in this browser only. No account, no login.', 'device', '#9ED8C9'], ['Nothing is uploaded', 'Bank statements are read on your device. The file never leaves it.', 'nocloud', '#C9B8F2'], ['No ads, no selling', 'Just an anonymous visit count. No cookies.', 'shield', '#FFC83D'], ['Almost nothing goes online', 'Only live exchange rates, and only if you use another currency.', 'globe', '#8EC5FF'], ['You hold the keys', 'Save a backup now and then (cloud button). Clearing your browser erases the plan.', 'key', '#F7A99B']].map((x) => ({ t: x[0], d: x[1], ico: x[2], c: x[3] })),
      setupOpen: !!(s.setup && s.setup.open), ...[1, 2, 3, 4, 5, 6, 7, 8].reduce((o, n) => { o['setupP' + n] = !!(s.setup && s.setup.page === n); return o; }, {}),
      setupLabel: 'Step ' + ((s.setup && s.setup.page) || 1) + ' of 8', setupBackOn: !!(s.setup && s.setup.page > 1),
      setupBack: () => this.setupStep(-1), setupNext: () => this.setupStep(1),
      setupNotLast: !!(s.setup && s.setup.page < 8),
      setupRetireOn: modeNow === 'plan', setupGoalOn: modeNow !== 'costs', setupRetire: String(baseSc0.retire || ''), onSetupRetire: (e) => { const v = Math.max(50, Math.min(72, Math.round(Number(e.target.value) || 0))); if (v) this.setupSetBase({ retire: v }); },
      setupTierOpts: [['cosy', 'Cosy', 'Bills paid, a few treats, no big holidays'], ['comfy', 'Comfy', 'Dinners out, a yearly trip, a decent car'], ['fancy', 'Fancy', 'Comfy plus 50%: more travel, more spoiling']].concat(tiers.mine > 0 ? [['mine', 'My numbers', 'From your costs list']] : []).map((t) => ({ label: t[1], sub: t[2], price: money(tiers[t[0]] / 52) + ' a week', pressed: (baseSc0.tier || 'comfy') === t[0], bg: (baseSc0.tier || 'comfy') === t[0] ? '#FFC83D' : '#FFFFFF', onClick: () => this.setupSetBase({ tier: t[0] }), ico: t[0] === 'cosy' ? 'heart' : t[0] === 'comfy' ? 'star' : t[0] === 'fancy' ? 'trophy' : 'sliders', ic: t[0] === 'cosy' ? '#9ED8C9' : t[0] === 'comfy' ? '#FFC83D' : t[0] === 'fancy' ? '#F7A99B' : '#C9B8F2', cls: (baseSc0.tier || 'comfy') === t[0] ? 'su-card su-sel' : 'su-card' })),
      aboutLine: (modeNow === 'retired' ? 'Already retired' : modeNow === 'costs' ? 'Managing costs' : 'Planning my retirement') + ' \u00b7 ' + (coupleOn ? (sh.nameA || 'You') + (Number(sh.age) ? ' ' + sh.age : '') + ' + ' + (sh.nameB || 'partner') + (Number(sh.age2) ? ' ' + sh.age2 : '') : (sh.nameA ? sh.nameA + ' ' : 'Just me ') + (Number(sh.age) ? sh.age : '').toString().trim()) + ' \u00b7 ' + (sh.home === false ? 'Renting' : 'Own home'),
      onEditAbout: () => this.openSetup(),
      setupSkip: () => this.closeSetup(false), setupDone: () => this.closeSetup(true), openSetup: () => this.openSetup(),
      setupSingleBg: coupleOn ? '#fff' : '#FFC83D', setupCoupleBg: coupleOn ? '#FFC83D' : '#fff',
      setupSingleCls: sh.who === 'couple' ? 'su-card' : 'su-card su-sel', setupCoupleCls: sh.who === 'couple' ? 'su-card su-sel' : 'su-card',
      onSetupSingle: () => this.updSh({ who: 'single' }), onSetupCouple: () => { const hasJ = accts.some((a) => /joint/i.test(String(a.name || ''))); this.updSh(hasJ ? { who: 'couple' } : { who: 'couple', accounts: accts.concat([{ id: 'ac' + Date.now(), name: 'Joint account', pot: false }]) }); },
      setupNameA: sh.nameA || '', setupNameB: sh.nameB || '',
      onSetupNameA: (e) => this.updSh({ nameA: String(e.target.value || '').slice(0, 24) }), onSetupNameB: (e) => this.updSh({ nameB: String(e.target.value || '').slice(0, 24) }),
      setupAgeA: String(sh.age || ''), setupAgeB: String(sh.age2 || ''),
      onSetupAgeA: (e) => this.updSh({ age: Math.max(18, Math.min(90, Math.round(Number(e.target.value) || 0))) }), onSetupAgeB: (e) => this.updSh({ age2: Math.max(18, Math.min(90, Math.round(Number(e.target.value) || 0))) }),
      setupLblA: sh.nameA || 'You', setupLblB: sh.nameB || 'Spouse',
      setupKidsN: String(kidsS.length), setupKidsNote: kidsS.length ? 'Left to them evenly, ' + Math.round(100 / kidsS.length) + '% each, and a kids costs line is added for each. Change both any time.' : 'No kids: kids costs and the inheritance split stay off.',
      onKidsUp: () => setKidsN(kidsS.length + 1), onKidsDown: () => setKidsN(kidsS.length - 1),
      setupKidRows: kidsS.map((k, i) => ({ aria: 'Name of kid ' + (i + 1), name: k.name || '', pct: (Number(k.pct) || 0) + '%', onName: (e) => { const nm = String(e.target.value || '').slice(0, 24) || ('Child ' + (i + 1)); this.updSh({ legacy: Object.assign({}, Lg0, { kids: kidsS.map((x) => x.id === k.id ? Object.assign({}, x, { name: nm }) : x) }), costs: (sh.costs || []).map((c) => c.id === 'kc' + k.id ? Object.assign({}, c, { name: nm + ': school, clothes, activities' }) : c) }); } })),
      setupPeople: (() => {
        const nA = sh.nameA || 'You', nB = sh.nameB || 'Spouse', cp = coupleOn, supBv = cp ? (Number(sh.supB) || 0) : 0, supAv = Math.max(0, (Number(sh.sup) || 0) - supBv);
        const num = (e) => Math.max(0, Math.round(Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0));
        const row = (id, lbl, hint, val, fn) => ({ id: 'su-n-' + id, lbl, hint, v: String(Number(val) || ''), onChange: fn });
        const A = { name: nA, c: '#FFC83D', rows: [
          row('salary', 'Salary a year', 'Before tax. A guess is fine.', sh.salary, (e) => this.updSh({ salary: num(e) })),
          row('supA', 'Super', 'See your super app or myGov. Guess if unsure.', supAv, (e) => this.updSh({ sup: num(e) + supBv }))
        ] };
        const B = { name: nB, c: '#9ED8C9', rows: [
          row('salary2', 'Salary a year', 'Before tax. A guess is fine.', sh.salary2, (e) => this.updSh({ salary2: num(e) })),
          row('supB', 'Super', 'See their super app or myGov. Guess if unsure.', supBv, (e) => this.updSh({ supB: num(e), sup: supAv + num(e) }))
        ] };
        return cp ? [A, B] : [A];
      })(),
      setupTogether: (() => {
        const num = (e) => Math.max(0, Math.round(Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0));
        const row = (id, lbl, hint, val, fn) => ({ id: 'su-n-' + id, lbl, hint, v: String(Number(val) || ''), onChange: fn });
        return [
          row('shares', 'Shares and investments', coupleOn ? 'Outside super, both of you together.' : 'Outside super.', sh.shares, (e) => this.updSh({ shares: num(e) })),
          row('cash', 'Cash and savings', 'Everyday, savings and offset accounts.', sh.cash, (e) => this.updSh({ cash: num(e) }))
        ];
      })(), setupTogetherName: coupleOn ? 'Together' : 'Savings',
      ...(() => {
        const numE = (e) => Math.max(0, Math.round(Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0));
        const dbs = sh.debts || [], hlIds = Array.isArray(sh.homeLoans) ? sh.homeLoans : [];
        const hl = dbs.find((d) => hlIds.indexOf(d.id) >= 0) || dbs.find((d) => /home|mortgage/i.test(d.name || '')) || null;
        const patchHl = (patch) => { const bp = patch.bal !== undefined ? { balAt: isoDay() } : {}; if (hl) this.updSh({ debts: dbs.map((d) => d.id === hl.id ? Object.assign({}, d, patch, bp) : d) }); else this.updSh({ debts: dbs.concat([Object.assign({ id: 'd' + Date.now(), name: 'Home loan', bal: 0, rate: 6.2, pay: 0 }, patch, bp)]) }); };
        const fld = (id, lbl, hint, v, fn) => ({ id: 'su-o-' + id, lbl, hint, v: String(v === 0 || v ? v : ''), onChange: fn });
        const own = sh.home !== false, costs0 = sh.costs || [];
        const rentL = costs0.find((c) => c.id === 'rent1');
        const homeRows = own ? [
          fld('hv', 'Home value', 'What it would sell for.', (sh.legacy || {}).homeV, (e) => this.updSh({ legacy: Object.assign({}, Lg0, { homeV: numE(e) }) })),
          fld('hb', 'Owing on the home loan', 'Put 0 if none.', hl ? Number(hl.bal) || 0 : 0, (e) => patchHl({ bal: numE(e) })),
          fld('hp', 'Repayment a month', 'What comes out each month.', hl ? Number(hl.pay) || 0 : 0, (e) => patchHl({ pay: numE(e) })),
          fld('hr', 'Interest rate (% a year)', 'Your loan statement shows it.', hl ? Number(hl.rate) || 0 : 6.2, (e) => patchHl({ rate: Math.max(0, Math.min(25, Number(String(e.target.value).replace(/[^0-9.]/g, '')) || 0)) }))
        ] : [
          fld('rent', 'Rent a month', 'What you pay your landlord.', rentL ? rentL.now : 0, (e) => { const v = numE(e); const ex = hl && hl.id === 'd1' && Number(hl.bal) === 300000 && Number(hl.pay) === 2500; let cs = costs0.filter((c) => c.id !== 'rent1' && !(ex && c.id === 'l1')); if (v > 0) cs = cs.concat([{ id: 'rent1', cat: 'home', name: 'Rent', now: v, ret: v, kind: 'must', freq: 'm', amt: v }]); this.updSh(ex ? { costs: cs, debts: dbs.map((d) => d.id === hl.id ? Object.assign({}, d, { bal: 0, pay: 0 }) : d) } : { costs: cs }); })
        ];
        const propsS = Array.isArray(sh.props) ? sh.props : (sh.hasProp ? [{ id: 'p1', name: 'Investment property', pv: sh.pv, loan: sh.loan, propY: sh.propY, propG: sh.propG }] : []);
        const setProps = (l) => this.updSh({ props: l, hasProp: l.length > 0, pv: l[0] ? l[0].pv : sh.pv, loan: l[0] ? l[0].loan : sh.loan });
        const setPropN = (n) => { const k = Math.max(0, Math.min(5, n)); let l = propsS.slice(0, k); for (let i = l.length; i < k; i++) l.push({ id: 'pi' + Date.now() + i, name: 'Investment property ' + (i + 1), pv: 700000, loan: 350000, propY: 3, propG: 2 }); setProps(l); };
        const updProp = (i, patch) => setProps(propsS.map((x, j) => j === i ? Object.assign({}, x, patch) : x));
        const assets0 = sh.assets || [], vehs = assets0.filter((a) => isVehicle(a));
        const setVehN = (n) => {
          const k = Math.max(0, Math.min(5, n));
          if (k > vehs.length) { let as = assets0, cs = costs0; for (let i = vehs.length; i < k; i++) { const a = { id: 'av' + Date.now() + i, name: 'Car ' + (i + 1), val: 30000, count: false, rep: 10, veh: true, replDone: true }; as = as.concat([a]); cs = cs.concat([replLine(a, 10)]); } this.updSh({ assets: as, costs: cs }); }
          else if (k < vehs.length) { const gone = vehs.slice(k).map((a) => a.id); this.updSh({ assets: assets0.filter((a) => gone.indexOf(a.id) < 0), costs: costs0.filter((c) => !(c.repl && gone.indexOf(c.veh) >= 0)).map((c) => gone.indexOf(c.veh) >= 0 ? Object.assign({}, c, { veh: undefined }) : c) }); }
        };
        const LP = [['car', 'Car loan', { bal: 25000, rate: 8.5, pay: 520 }], ['card', 'Credit card', { bal: 3000, rate: 20, rateStd: 20, pay: 150, type: 'card' }], ['pers', 'Personal loan', { bal: 10000, rate: 11, pay: 300 }], ['fam', 'Loan from family', { bal: 20000, rate: 0, pay: 0, type: 'call' }]];
        const lpHave = (k) => dbs.find((d) => d.id === 'dsu-' + k);
        const fullApplied = costs0.some((c) => /^fx-/.test(String(c.id)));
        const catsNow = this.catsOf(sh), kidsF = (sh.legacy || {}).kids || [];
        const prev = fullCosts(sh, catsNow, kidsF, this.defaultCosts());
        const grpN = catsNow.filter((c) => FULL_TREE.some((x) => x[0] === c.id) || (c.id === 'kids' && kidsF.length)).length;
        return {
          setupHomeTitle: own ? 'Your home' : 'Where you live', setupHomeRows: homeRows, setupHomeIcon: own ? 'home' : 'key',
          setupPropN: String(propsS.length), onPropUp: () => setPropN(propsS.length + 1), onPropDown: () => setPropN(propsS.length - 1),
          setupPropNote: propsS.length ? 'We start each at a typical value and loan. Change them here, or later on the Have step.' : 'None? Leave it at 0.',
          setupPropRows: propsS.map((x, i) => ({ title: x.name || ('Investment property ' + (i + 1)), fields: [fld('pv' + i, 'Value', '', x.pv, (e) => updProp(i, { pv: numE(e) })), fld('pl' + i, 'Loan owing', '', x.loan, (e) => updProp(i, { loan: numE(e) }))] })),
          setupVehN: String(vehs.length), onVehUp: () => setVehN(vehs.length + 1), onVehDown: () => setVehN(vehs.length - 1),
          setupVehNote: vehs.length ? 'Each is set to be replaced every 10 years, with the money set aside smoothly. Change that on the Have step.' : 'No car? Leave it at 0.',
          setupVehRows: vehs.map((a, i) => ({ title: a.name || ('Car ' + (i + 1)), fields: [fld('vv' + i, 'What it is worth', '', a.val, (e) => { const nv = numE(e), o = rv(a), n2 = Number(a.rcost) > 0 ? o : nv; this.updSh({ assets: assets0.map((x) => x.id === a.id ? Object.assign({}, x, { val: nv }) : x), costs: syncRepl(costs0, a.id, o, n2) }); })] })),
          setupLoanChips: LP.map((l) => { const h = lpHave(l[0]); return { label: (h ? '✓ ' : '+ ') + l[1], bg: h ? '#CFF5E3' : '#fff', aria: (h ? 'Remove ' : 'Add ') + l[1], onClick: () => this.updSh({ debts: h ? dbs.filter((d) => d.id !== h.id) : dbs.concat([Object.assign({ id: 'dsu-' + l[0], name: l[1], balAt: isoDay() }, l[2])]) }) }; }),
          setupLoanRows: LP.filter((l) => lpHave(l[0])).map((l) => { const h = lpHave(l[0]); return { f: fld('ln-' + l[0], l[1] + ': how much is owing', '', h.bal, (e) => this.updSh({ debts: dbs.map((d) => d.id === h.id ? Object.assign({}, d, { bal: numE(e), balAt: isoDay() }) : d) })) }; }),
          setupLoanNote: 'Repayments are filled in with typical amounts. Check them on the Owe step.',
          flowOn: this.state.flowOn === undefined ? !(() => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } })() : !!this.state.flowOn, flowBtn: (this.state.flowOn === undefined ? !(() => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } })() : !!this.state.flowOn) ? 'Hide animation' : 'Show how money moves', onFlowToggle: () => this.setFlow(!(this.state.flowOn === undefined ? !(() => { try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } })() : !!this.state.flowOn)),
          setupFullApplied: fullApplied, setupFullOff: !fullApplied,
          setupFullTitle: fullApplied ? 'Starter lines added' : 'Fill in a fuller cost list for me',
          setupFullNote: fullApplied ? 'Adds up to ' + (costs0.filter((c) => /^fx-/.test(String(c.id))).length) + ' lines across your groups' + (kidsF.length ? ', with school fees, uniforms, activities and pocket money under each child' : '') + '. Amounts are examples. Use Undo, or the button, to take them out.' : 'Optional. Adds about ' + prev.n + ' typical lines under the ' + grpN + ' groups you picked' + (kidsF.length ? ', with school fees, uniforms, activities and pocket money under each child' : '') + '. It replaces the example lines you have not changed.',
          setupFullBtn: fullApplied ? 'Take the starter lines out' : 'Fill them in',
          onCostsFull: () => { if (fullApplied) this.updSh({ costs: costs0.filter((c) => !/^fx-/.test(String(c.id))) }); else { const cats = this.catsOf(sh); const patch = { costs: fullCosts(sh, cats, kidsF, this.defaultCosts()).costs }; this.updSh(patch); } }
        };
      })(),
      ...(() => {
        const m = readPlans(), cur = m.list.find((x) => x.id === m.active) || m.list[0], nmEl = () => { try { const e = document.getElementById('plan-new'); return (e && e.value) || ''; } catch (x) { return ''; } };
        return {
          multiPlans: m.list.length > 1, curPlanName: cur.name, openPlans: () => this.setState({ showBackup: true, home: false, msg: '' }),
          planRows: m.list.map((x) => ({ name: x.name, nameAria: 'Name of this plan', onName: (e) => this.planRename(x.id, e.target.value), active: x.id === m.active, openTxt: x.id === m.active ? 'Open now \u2713' : 'Open', bg: x.id === m.active ? '#CFF5E3' : '#FFC83D', onOpen: () => { if (x.id !== m.active) this.planSwitch(x.id); }, canDel: m.list.length > 1 && x.id !== m.active, delAria: 'Delete the plan ' + x.name, onDel: () => this.planDelete(x.id) })),
          planNewName: this.state.planNewName || '', onPlanNewName: (e) => this.setState({ planNewName: String(e.target.value || '').slice(0, 40) }),
          onPlanFresh: () => this.planNew(nmEl() || this.state.planNewName, false), onPlanCopy: () => this.planNew(nmEl() || this.state.planNewName, true)
        };
      })(),
      setupGroupChips: [['home', 'Home'], ['loans', 'Loans and repayments'], ['kids', 'Kids and activities'], ['edu', 'School and learning'], ['cars', 'Cars'], ['ess', 'Everyday essentials'], ['health', 'Health'], ['indiv', 'Fun and personal'], ['subs', 'Subscriptions'], ['pets', 'Pets and giving'], ['family', 'Family support']].map((g) => {
        const have = this.catsOf(sh).some((c) => c.id === g[0]), n = (sh.costs || []).filter((c) => c.cat === g[0]).length;
        return { label: (have ? '✓ ' : '+ ') + g[1] + (have && n ? ' (' + n + ')' : ''), bg: have ? '#CFF5E3' : '#fff', aria: (have ? 'Remove ' : 'Add ') + g[1],
          onClick: () => { const cur = this.catsOf(sh); if (have) { if (n) return; this.updSh({ cats: cur.filter((c) => c.id !== g[0]) }); } else this.updSh({ cats: cur.concat([{ id: g[0], name: g[1] }]) }); } };
      }),
      onGroupsSuggest: () => { const want = ['home'].concat((sh.debts || []).length ? ['loans'] : []).concat(kidsS.length ? ['kids', 'edu'] : []).concat(['cars', 'ess', 'health', 'indiv', 'subs']); const cur = this.catsOf(sh), keep = cur.filter((c) => want.includes(c.id) || (sh.costs || []).some((x) => x.cat === c.id)); const NM = { home: 'Home', loans: 'Loans and repayments', kids: 'Kids and activities', edu: 'School and learning', cars: 'Cars', ess: 'Everyday essentials', health: 'Health', indiv: 'Fun and personal', subs: 'Subscriptions' }; want.forEach((id) => { if (!keep.some((c) => c.id === id)) keep.push({ id, name: NM[id] }); }); this.updSh({ cats: keep }); },
      onCostsKeep: () => {}, onCostsEmpty: () => this.updSh({ costs: (sh.costs || []).filter((c) => c.id !== undefined && String(c.id).indexOf('kc') === 0) }), setupCostsN: (sh.costs || []).length + ((sh.costs || []).length === 1 ? ' example cost line' : ' example cost lines'),
      onAcctsTypical: () => { const have = (n) => accts.some((a) => String(a.name || '').toLowerCase() === n.toLowerCase()); const want = [['Everyday account', false], ['Bills account', false], ['Savings account', false], ['Annual bills jar', true]].concat(coupleOn ? [['Joint account', false]] : []); const add = want.filter((w) => !have(w[0])).map((w, i) => ({ id: 'ac' + Date.now() + i, name: w[0], pot: !!w[1] && !accts.some((a) => a.pot) })); if (add.length) this.updSh({ accounts: accts.concat(add) }); },
      setupChips: [['Everyday account', false], ['Bills account', false], ['Savings account', false], ['Annual bills jar', true], ['Holiday account', false], ['Credit card', false], ['Offset account', false], ['Joint account', false]].map((c) => {
        const have = accts.find((a) => String(a.name || '').toLowerCase() === c[0].toLowerCase());
        return { t: c[0], h: acctDesc({ name: c[0] }), label: (have ? '✓ ' : '+ ') + c[0] + (c[1] ? ' (saving pot)' : ''), bg: have ? '#CFF5E3' : '#fff', aria: (have ? 'Remove ' : 'Add ') + c[0],
          onClick: () => { if (have) this.updSh({ accounts: accts.filter((a) => a.id !== have.id) }); else this.updSh({ accounts: accts.concat([{ id: 'ac' + Date.now() + Math.floor(Math.random() * 1000), name: c[0], pot: !!c[1] && !accts.some((a) => a.pot) }]) }); } };
      }),
      setupAcctCount: accts.length + (accts.length === 1 ? ' account' : ' accounts'),
      assetRows: (sh.assets || []).map((a) => ({ name: a.name || '', val: a.val || '', nameAria: 'Name of this thing you own', valAria: 'Value of ' + (a.name || 'this'), delAria: 'Delete ' + (a.name || 'this'),
        countTxt: a.count ? 'In pot ✓' : 'Not in pot', countOn: !!a.count, countFill: a.count ? '#3FB982' : 'none', countCoin: a.count ? '1' : '0', countTip: a.count ? 'In your retirement pot: its value helps pay for retirement. Tap to keep it out.' : 'Not in your pot: kept as a safety net and not spent. Tap to count it towards retirement.', countBg: a.count ? '#CFF5E3' : '#fff', countAria: (a.count ? 'Stop counting ' : 'Count ') + (a.name || 'this') + ' in my retirement pot',
        onName: (e) => this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { name: String(e.target.value || '').slice(0, 40) }) : x) }),
        onVal: (e) => { const nv = num(e), o = rv(a), n2 = Number(a.rcost) > 0 ? o : nv; this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { val: nv }) : x), costs: syncRepl(sh.costs, a.id, o, n2) }); },
        rcVal: a.rcost ? String(a.rcost) : '', rcAria: 'What a new ' + (a.name || 'one') + ' costs', rcPh: 'new costs',
        onRc: (e) => { const nv = num(e), o = rv(a), n2 = nv > 0 ? nv : (Number(a.val) || 0); this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { rcost: nv > 0 ? nv : undefined }) : x), costs: syncRepl(sh.costs, a.id, o, n2) }); },
        ageVal: replAge(a) === null ? '' : String(replAge(a)), ageAria: 'How old is ' + (a.name || 'this') + ' now, in years', onAge: (e) => { const raw = String(e.target.value || '').trim(), v = raw === '' ? undefined : Math.max(0, Math.min(60, Math.round(Number(raw) || 0))); this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { age: v }) : x) }); },
        nextTxt: Number(a.rep) > 0 ? ((replAge(a) !== null ? nextSwap(replAge(a), Math.round(Number(a.rep))) + '. Paid once each time.' : 'Add its age to plan the swaps as one-off payments from today. Without it we set money aside smoothly from retirement.') + (!a.count && (sh.costs || []).some((c) => c.repl && c.veh === a.id && c.stop) && Number(a.val) > 0 ? ' Sold when you retire for about $' + Math.round(Number(a.val)).toLocaleString('en-AU') + ' (today\'s value), added to your savings and not replaced.' : '')) : '',
        canStop: Number(a.rep) > 0 && (sh.costs || []).some((c) => c.repl && c.veh === a.id), stopOn: !!(sh.costs || []).some((c) => c.repl && c.veh === a.id && c.stop),
        stopTxt: (sh.costs || []).some((c) => c.repl && c.veh === a.id && c.stop) ? '\u2713 Sells when I retire' : 'Sell when I retire', stopBg: (sh.costs || []).some((c) => c.repl && c.veh === a.id && c.stop) ? '#CFF5E3' : '#fff',
        stopTip: 'Tick this to sell it the year you retire and not replace it, for example if you go down to one shared car. Its worth today is added to your savings that year.',
        onStop: () => this.updSh({ costs: (sh.costs || []).map((c) => (c.repl && c.veh === a.id) ? Object.assign({}, c, { stop: !c.stop, ret: !c.stop ? 0 : Math.round((Number(c.amt) || 0) / Math.max(1, Number(c.every) || 10) / 12 * 100) / 100 }) : c) }),
        tint: a.veh ? '#E3EEFF' : /business|crypto/i.test(a.name || '') ? '#DDF5E8' : /jewel|art|collect/i.test(a.name || '') ? '#FFF1C9' : '#FFF6E5',
        ovOn: (sh.costs || []).some((c) => c.repl && c.veh === a.id && Math.abs((Number(c.amt) || 0) - rv(a)) > 0.5), ovCls: (sh.costs || []).some((c) => c.repl && c.veh === a.id && Math.abs((Number(c.amt) || 0) - rv(a)) > 0.5) ? 'ovb' : '',
        ovTxt: (() => { const l = (sh.costs || []).find((c) => c.repl && c.veh === a.id && Math.abs((Number(c.amt) || 0) - rv(a)) > 0.5); return l ? 'Costs uses ' + money(l.amt) + ' for this, not ' + money(rv(a)) + '.' : ''; })(),
        onOvReset: () => this.updSh({ costs: (sh.costs || []).map((c) => (c.repl && c.veh === a.id) ? Object.assign({}, c, { amt: rv(a), ret: c.stop ? 0 : Math.round(rv(a) / Math.max(1, Number(c.every) || 10) / 12 * 100) / 100 }) : c) }),
        onCount: () => this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { count: !x.count }) : x) }),
        repVal: a.rep ? String(a.rep) : '', repAria: 'Replace ' + (a.name || 'this') + ' every how many years, 0 for never',
        onRep: (e) => { const rp = Math.max(0, Math.min(50, Math.round(num(e)))); const cs0 = sh.costs || [], has = cs0.some((c) => c.repl && c.veh === a.id); const nCosts = rp > 0 ? (has ? cs0.map((c) => (c.repl && c.veh === a.id) ? Object.assign({}, c, { every: rp, ret: c.stop ? 0 : Math.round((Number(c.amt) || 0) / rp / 12 * 100) / 100 }) : c) : cs0.concat([replLine(a, rp)])) : cs0.filter((c) => !(c.repl && c.veh === a.id)); this.updSh({ assets: (sh.assets || []).map((x) => x.id === a.id ? Object.assign({}, x, { rep: rp, replDone: true, veh: rp > 0 ? true : x.veh }) : x), costs: nCosts }); },
        onDel: () => this.updSh({ assets: (sh.assets || []).filter((x) => x.id !== a.id), costs: (sh.costs || []).filter((c) => !(c.repl && c.veh === a.id)).map((c) => c.veh === a.id ? Object.assign({}, c, { veh: undefined }) : c) }) })),
      hasRepNote: (sh.assets || []).some((a) => Number(a.rep) > 0 && rv(a) > 0),
      assetRepNote: (() => {
        const l = (sh.assets || []).filter((a) => Number(a.rep) > 0 && rv(a) > 0); if (!l.length) return '';
        const tm = l.filter((a) => replAge(a) !== null), sm = l.filter((a) => replAge(a) === null), noRc = l.filter((a) => !(Number(a.rcost) > 0)), parts = [];
        tm.forEach((a) => parts.push((a.name || 'Item') + ': ' + money(rv(a)) + ' each time, paid once in the year it falls due.'));
        if (sm.length) parts.push(sm.map((a) => a.name || 'Item').join(' and ') + ' (no age yet) sets aside about ' + money(sm.reduce((t, a) => t + rv(a) / Number(a.rep) / 12, 0)) + ' a month once you retire.');
        parts.push('Amounts are what a new one costs in today\'s dollars (inflation is already covered), with nothing taken off for a trade-in.' + (noRc.length ? ' ' + noRc.map((a) => a.name || 'Item').join(' and ') + (noRc.length > 1 ? ' have' : ' has') + ' no new cost yet, so today\'s worth is used. A new one usually costs more.' : '') + ' Today\'s monthly budget is unchanged.');
        return parts.join(' ');
      })(),
      goHave: () => this.goStep(2),
      hasHomeLoanInfo: (sh.debts || []).length > 0,
      homeOweEdit: !this.homeLoanIds(sh).some((id) => (sh.debts || []).some((d) => d.id === id)), homeOweRo: this.homeLoanIds(sh).some((id) => (sh.debts || []).some((d) => d.id === id)),
      onHomeOweKey: (e) => { if (e.key === 'Enter') { try { e.target.blur(); } catch (x) {} } },
      onHomeOweNew: (e) => { const n = num(e); if (!(n > 0)) return; const id = 'd' + Date.now(), r = 0.065 / 12, pay = Math.round(n * r / (1 - Math.pow(1 + r, -360))); this.updSh({ debts: (sh.debts || []).concat([{ id, name: 'Home loan', bal: n, rate: 6.5, pay }]), homeLoans: Array.isArray(sh.homeLoans) ? sh.homeLoans.concat([id]) : undefined }); },
      homeOweS: (() => { const ids = this.homeLoanIds(sh); return short((sh.debts || []).filter((d) => ids.indexOf(d.id) >= 0).reduce((t, d) => t + Math.max(0, Number(d.bal) || 0), 0)); })(),
      homeEqS: (() => { const ids = this.homeLoanIds(sh), owe = (sh.debts || []).filter((d) => ids.indexOf(d.id) >= 0).reduce((t, d) => t + Math.max(0, Number(d.bal) || 0), 0), hv = Number((sh.legacy || {}).homeV) || 0; return hv > 0 ? short(hv - owe) : '$0k'; })(),
      homeG: (sh.legacy || {}).homeG || 0, onHomeG: (e) => this.updSh({ legacy: Object.assign({}, sh.legacy || {}, { homeG: Number(e.target.value) || 0 }) }),
      homeEquityLine: (() => { const ids = this.homeLoanIds(sh), owe = (sh.debts || []).filter((d) => ids.indexOf(d.id) >= 0).reduce((t, d) => t + Math.max(0, Number(d.bal) || 0), 0), hv = Number((sh.legacy || {}).homeV) || 0; return !ids.length ? 'Tick any loans that are on your home to see your equity.' : hv > 0 ? 'Owing ' + money(owe) + ' on your home, so about ' + money(hv - owe) + ' of equity.' : 'Owing ' + money(owe) + ' on your home. Add its value above to see your equity.'; })(),
      homeLoansOpenOn: !!s.homeLoansOpen && (sh.debts || []).length > 0, onHomeLoansToggle: () => this.setState({ homeLoansOpen: !s.homeLoansOpen }),
      homeLoanBtnBg: s.homeLoansOpen ? '#FFC83D' : '#FFF6E5', homeLoanCount: String(this.homeLoanIds(sh).filter((id) => (sh.debts || []).some((d) => d.id === id)).length),
      homeLoanBtnTip: (() => { const ids = this.homeLoanIds(sh), l = (sh.debts || []).filter((d) => ids.indexOf(d.id) >= 0); return l.length ? 'Loans on your home: ' + l.map((d) => (d.name || 'Loan') + ' ' + money(d.bal)).join(', ') + '. Tap to change.' : 'No loans ticked as on your home. Tap to choose.'; })(),
      homeLoanBtnAria: 'Loans on your home, tap to ' + (s.homeLoansOpen ? 'hide' : 'show') + ' the list',
      homeLoanChips: (sh.debts || []).map((d) => { const ids = this.homeLoanIds(sh), on = ids.indexOf(d.id) >= 0; return { label: (on ? '\u2713 ' : '') + (d.name || 'Loan') + ' ' + money(d.bal), bg: on ? '#CFF5E3' : '#fff', pressed: on, aria: (on ? 'Untick ' : 'Tick ') + (d.name || 'loan') + ' as a loan on your home', onClick: () => this.updSh({ homeLoans: on ? ids.filter((x) => x !== d.id) : ids.concat([d.id]) }) }; }),
      ownPropLine: (() => { const ps = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : []; const v = ps.reduce((a, p) => a + (Number(p.pv) || 0), 0), l = ps.reduce((a, p) => a + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0); return ps.length && v > 0 ? 'You own ' + ps.length + (ps.length === 1 ? ' investment property' : ' investment properties') + ' worth ' + money(v) + ', owing ' + money(l) + ', so about ' + money(v - l) + ' of equity.' : 'No investment property owned yet. Add one under What have you got.'; })(),
      hasPropLoan: !!(sh.hasProp && (Array.isArray(sh.props) ? sh.props : [{ loan: sh.loan }]).some((p) => Number(p.loan) > 0)),
      propLoanLine: (() => { const ps = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ loan: sh.loan }]) : []; const l = ps.reduce((a, p) => a + Math.min(Number(p.loan) || 0, Number(p.pv) || 1e12), 0); return 'Your investment property loans (' + money(l) + ') are not listed here. They live with the property under What have you got.'; })(),
      hasAssets: (sh.assets || []).length > 0,
      assetChips: [['Car', 25000, 40000, 10], ['Second car', 15000, 35000, 10], ['Ute or 4WD', 40000, 70000, 10], ['Motorbike', 10000, 15000, 10], ['Boat', 40000, 60000, 15], ['Caravan', 30000, 45000, 15], ['Jewellery', 10000], ['Art and collectables', 10000], ['Business', 100000], ['Crypto', 10000], ['Something else', 5000]].map((c) => ({ label: c[0], aria: 'Add ' + c[0], dot: c[3] ? '#6FA8FF' : /Business|Crypto/.test(c[0]) ? '#3FB982' : '#FFC83D',
        onClick: () => { const na = { id: 'as' + Date.now() + Math.floor(Math.random() * 1000), name: c[0], val: c[1], count: false, veh: !!c[3] }; if (c[2]) na.rcost = c[2]; if (c[3]) { na.rep = c[3]; na.replDone = true; } this.updSh({ assets: (sh.assets || []).concat([na]), costs: c[3] ? (sh.costs || []).concat([replLine(na, c[3])]) : sh.costs }); this.setState({ assetPick: false }); } })),
      assetPickOn: !!s.assetPick, assetPickBg: s.assetPick ? '#FFE08A' : '#FFF6E5', assetPickTxt: s.assetPick ? 'Close' : '+ Add something you own', onAssetPick: () => this.setState({ assetPick: !s.assetPick }),
      homeVal: (sh.legacy || {}).homeV || '', onHomeVal: (e) => this.updSh({ legacy: Object.assign({}, sh.legacy || {}, { homeV: num(e) }) }),
      billCards, comingUp, hasComing: comingUp.length > 0, noComing: comingUp.length === 0, undatedNote: undated ? undated + ' yearly or quarterly bills have no due date yet. Open Account and timing on a line and pick one to see it here.' : '', acctRows, onAddAcct: () => this.updSh({ accounts: accts.concat([{ id: 'ac' + Date.now(), name: 'New account' }]) }), billYear: String(cf.YR0 + sy),
      ...(() => {
        const so = s.secOpen || {}, o = {};
        const sums = { prop: propSumTxt, lab: s.scenarios.length + ' what-ifs. Baseline: ' + baseSc.name + ' (earliest ' + (labBase.full.earliest === null ? 'not by 75' : 'age ' + labBase.full.earliest) + '). Viewing: ' + act.name + '.', bills: billCards.filter((b) => b.name !== 'Not assigned yet').length + ' accounts, ' + comingUp.length + ' bills in the next 12 months', sbs: 'Together you have about ' + money(lT) + ' a month left over after costs', inh: inh.length ? 'Counting ' + money(inhExpected) + ' of expected inheritance' : 'Nothing added yet', work: cfShort.length ? 'Some years are tight: costs go above take-home pay' : 'You are never short before you retire' };
        sums.led = 'See what you chose and what you left out, for this plan.';
        ['lab', 'bills', 'sbs', 'inh', 'work', 'prop', 'led'].forEach((k) => { o['open_' + k] = !!so[k]; o['shut_' + k] = !so[k]; o['tog_' + k] = () => this.setState({ secOpen: Object.assign({}, so, { [k]: !so[k] }) }); o['chev_' + k] = so[k] ? '▾' : '▸'; o['sum_' + k] = sums[k]; });
        o.navItems = [['costs', 'Costs'], ['bills', 'Bills'], ['sbs', 'Partners'], ['inh', 'Inheritance'], ['leg', 'Legacy'], ['prop', 'Property'], ['work', 'Working years'], ['lab', 'Scenarios']].map((n) => ({ label: n[1], onClick: () => this.setState({ secOpen: Object.assign({}, so, { [n[0]]: true }) }, () => { const el = document.getElementById('sec-' + n[0]); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }) }));
        const VIS = modeNow === 'costs' ? [1, 2, 6, 9] : modeNow === 'retired' ? [1, 2, 3, 4, 6, 8, 9, 11, 10, 5] : [1, 2, 3, 4, 6, 7, 8, 9, 11, 10, 5];
        const wiz = s.wiz !== false, step0 = Math.min(11, Math.max(1, Number(s.step) || 1));
        const step = VIS.indexOf(step0) >= 0 ? step0 : (VIS.filter((v) => v >= step0)[0] || VIS[VIS.length - 1]);
        const WS = [['Goals', 'What do you want?'], ['Have', 'What have you got?'], ['Owe', 'What do you owe?'], ['Ideas', 'Ideas to try'], ['Later life', 'Later life and legacy'], ['Costs', 'Your real costs'], ['Sooner', 'Get there sooner'], ['What-ifs', 'What-ifs'], ['Story', 'Your story'], ['Tax pack', 'Tax pack'], ['Path', 'Your path']];
        const LBL = modeNow === 'costs' ? { 1: 'About you', 2: 'Income', 6: 'Costs', 9: 'Summary' } : modeNow === 'retired' ? { 1: 'About you' } : {};
        const lab = (n) => LBL[n] || WS[n - 1][0], vi = VIS.indexOf(step);
        if (wiz) ['prop', 'inh', 'lab'].forEach((k) => { o['open_' + k] = true; o['shut_' + k] = false; });
        { const inCosts = wiz && step === 6, POPK = ['bills', 'sbs', 'work'];
          const BASE = 'background:#fff;border:2px solid #1B2340;border-radius:20px;box-shadow:5px 5px 0 #1B2340;padding:26px;display:flex;flex-direction:column;gap:14px';
          const OVL = ';position:fixed;z-index:260;top:4vh;left:0;right:0;margin:0 auto;box-sizing:border-box;width:min(780px,94vw);max-height:92vh;overflow:auto;box-shadow:8px 8px 0 #1B2340';
          const closePop = () => this.setState({ secOpen: Object.assign({}, so, { bills: false, sbs: false, work: false }) });
          POPK.forEach((k) => { o['popSty_' + k] = BASE + (inCosts && so[k] ? OVL : ''); o['popCls_' + k] = inCosts && !so[k] ? 'popx' : ''; if (inCosts) o['chev_' + k] = so[k] ? '\u2715 Close' : '\u25B8'; });
          o.costPopOn = inCosts && POPK.some((k) => so[k]); o.closeCostPop = closePop;
          const openPop = (k) => this.setState({ secOpen: Object.assign({}, so, { bills: false, sbs: false, work: false, [k]: true }) });
          const stmN = !!(s.stm && s.stm.txns && s.stm.txns.length);
          const T = (k, aria, go, on) => ({ k, isStm: k === 'stm', isRev: k === 'rev', isBills: k === 'bills', isSbs: k === 'sbs', isWork: k === 'work', aria, go, pressed: on ? 'true' : 'false', bg: on ? '#FFC83D' : '#2A3358', fg: on ? '#1B2340' : '#FFF6E5', bd: on ? '#FFC83D' : '#4A5380' });
          const tools = [];
          if (wiz && (step === 6 || step === 3)) {
            tools.push(T('stm', 'Upload bank statements', () => { const el = document.getElementById('stm-file'); if (el) el.click(); }, false));
            if (stmN) tools.push(T('rev', 'Review what we found in your statements', () => this.setState({ bankOpen: true }), !!s.bankOpen));
          }
          if (inCosts) {
            tools.push(T('bills', 'Open bills and accounts', () => openPop('bills'), !!so.bills));
            tools.push(T('sbs', 'Open income and spending side by side', () => openPop('sbs'), !!so.sbs));
            tools.push(T('work', 'Open your working years check', () => openPop('work'), !!so.work));
          }
          o.paneTools = tools; o.paneToolsOn = false;
        }
        o.bankTop = wiz && (step === 6 || step === 3);  o.wizOn = wiz; o.wizOff = !wiz; o.wizAttr = wiz ? '1' : '0'; o.stepAttr = String(step); o.showJump = !wiz;
        o.wizSteps = VIS.map((n, i) => ({ n: String(i + 1), sn: n, met: '', label: lab(n), go: () => this.goStep(n), cur: n === step ? 'step' : 'false', cls: n === step ? 'wcur' : (i < vi ? 'wdn' : ''), bg: n === step ? '#FFC83D' : (i < vi ? '#E4F6EC' : '#fff'), nbg: n === step ? '#fff' : (i < vi ? '#7ED9B5' : '#FFF6E5'), done: i < vi, tip: 'Step ' + (i + 1) + ': ' + WS[n - 1][1], ibg: ['#FFC83D', '#7ED9B5', '#FF9E8F', '#8FC8FF', '#FFB6D5', '#FFB45E', '#C9B6FF', '#9AD1F5', '#B8E986', '#E3DCC8', '#FFD27A'][n - 1], k1: n === 1, k2: n === 2, k3: n === 3, k4: n === 4, k5: n === 5, k6: n === 6, k7: n === 7, k8: n === 8, k9: n === 9, k10: n === 10, k11: n === 11 }));
        const WSUB = ['When you want to stop, and how you want to live.', 'Super, savings, shares, your home and what you own.', 'Your loans, how fast they clear, and the interest.', 'Your equity, and whether another property stacks up.', 'Inheritance, aged care, funeral wishes and what you leave behind.', 'What you spend now and in retirement, line by line.', 'Retire age, how much you save, how brave your money is, and prices.', 'Try changes and compare plans side by side.', 'Where you land, and what is left over.', 'Tax ideas, every setting and the PDF for your accountant.', 'Every move ranked by how much sooner it gets you there, and who it is for.'];
        o.wizTitle = modeNow === 'costs' && step === 9 ? 'Your month at a glance' : WS[step - 1][1]; o.wizSub = modeNow === 'costs' && step === 9 ? 'Where your money goes each month.' : WSUB[step - 1]; o.wizPos = (vi + 1) + ' of ' + VIS.length; { const H = HELP[step] || HELP[1]; o.helpTitle = H.t; o.helpIntro = H.i; o.helpItems = H.f.map((x) => ({ f: x[0], what: x[1], why: x[2] })); }
        o.hasPrev = vi > 0; o.hasNext = vi < VIS.length - 1; o.noPrev = vi <= 0; o.noNext = vi >= VIS.length - 1; o.prevLabel = vi > 0 ? lab(VIS[vi - 1]) : ''; o.nextLabel = vi < VIS.length - 1 ? lab(VIS[vi + 1]) : '';
        o.onPrev = () => this.goStep(VIS[Math.max(0, vi - 1)]); o.onNext = () => this.goStep(VIS[Math.min(VIS.length - 1, vi + 1)]); o.onWizOff = () => this.setWiz(false); o.onWizOn = () => this.setWiz(true);
        return o;
      })(),
      hasDebts: (sh.debts || []).length > 0, debtSummary: (() => { const ds = sh.debts || []; if (!ds.length) return 'No loans yet. Add one if you owe anything.'; const tb = ds.reduce((a, d) => a + oweBal(d), 0), tp = ds.reduce((a, d) => a + (d.pay || 0), 0), gb = ds.reduce((a, d) => a + (loanType(d) === 'gift' ? Math.max(0, Number(d.bal) || 0) : 0), 0); const oP = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [], pl = oP.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0); return 'You owe about ' + money(tb + pl) + ' in total: ' + money(tb) + ' across ' + ds.length + (ds.length === 1 ? ' loan' : ' loans') + (pl > 0 ? ' plus ' + money(pl) + ' on your investment property' : '') + (gb > 0 ? '. The ' + money(gb) + ' family loan is a gift, so it is not counted' : '') + ', paying about ' + money(tp) + ' a month on the loans.'; })(), loanNote,
      cfBars, cfLine: Math.min(100, takeMo / cfMax * 100), cfTakeS: money(takeMo), cfFrom: String(cf.YR0), cfTo: String(cf.YR0 + nY - 1), cfVerdict, cfShortAny: cfShort.length > 0,
      cfPeakS: 'Your costs peak in ' + cfPeak.y + ' at about ' + money(cfPeak.sp) + ' a month (today\'s dollars).',
      cfEstS: 'Estimate: ' + money(cf.takeEstYr / 12) + ' a month, worked out from your pay using 2026-27 tax rates and the Medicare levy. Type your real take-home to replace it (bonuses, salary sacrifice and offsets can change it a lot).',
      cfPlace: money(cf.takeEstYr / 12), cfTakeVal: sh.takeHome > 0 ? sh.takeHome : '', onTake: (e) => this.updSh({ takeHome: Number(e.target.value) > 0 ? Number(e.target.value) : null }),
      cfAria: 'Chart of your costs each year until you retire against your take-home pay. ' + cfVerdict,
      cfInf: sh.inf.toFixed(1).replace(/\.0$/, ''), closePop: () => this.setState({ popRow: null }),
      onInvGo: () => this.goStep(4), withOpts: Object.keys(costs.reduce((m, c) => { if (c && c.with) m[c.with] = 1; return m; }, {})).sort((a, b) => a.localeCompare(b)).map((v) => ({ v })), costGroups, invRows: invRows.map((r) => Object.assign({}, r, { cols: r.cols.map((c) => Object.assign({}, c, { vCol: c.bad ? '#C23A26' : '#1B2340' })) })), invHas: false, haveCosts: costs.length > 0, nowS: money(nowMo), nowYrS: money(nowMo * 12), retMoS: money(retYrTrim / 12), retYrS: money(retYrTrim), retWkS: money(retYrTrim / 52), trimSaveS: money(retYrRaw - retYrTrim), usingMine: act.tier === 'mine', notUsingMine: act.tier !== 'mine', useMine, sliders6, trimItems, hasTrims: trimItems.length > 0, onAddNothing: () => {},
      headline: heroHeadline, dateLine: heroDate, fc: flowChart, fcAreas: flowChart.areas, fcLabels: flowChart.labels, fcAreasOut: flowChart.areasOut, fcLabelsOut: flowChart.labelsOut, fcYT1: flowChart.yT1, fcYT2: flowChart.yT2, fcYT3: flowChart.yT3, fcXT: flowChart.xTicks, fcHov: flowChart.hov, fcChips: flowChart.chips, fcSpikes: flowChart.spikeMarks, fcDots: flowChart.dotsInh, fcSelDots: flowChart.dots, fcMarks: flowChart.marks, fcBalRows: flowChart.balRows, fcLegOutX: flowChart.legendOut, fcInRows: flowChart.inRows, fcOutRows: flowChart.outRows, fcLegIn: flowChart.legendIn, fcLegOut: flowChart.legendOut, viewFlows: s.chartView !== 'pot', viewPot: s.chartView === 'pot', tabFlows: () => this.setState({ chartView: 'flows' }), tabPot: () => this.setState({ chartView: 'pot' }), tabFlowsBg: s.chartView !== 'pot' ? '#FFC83D' : 'transparent', tabPotBg: s.chartView === 'pot' ? '#FFC83D' : 'transparent', tabFlowsFg: s.chartView !== 'pot' ? '#1B2340' : '#FFF6E5', tabPotFg: s.chartView === 'pot' ? '#1B2340' : '#FFF6E5', lc: lifeChart, lcMarks: lifeChart.marks, lcYT: lifeChart.yT, lcXT: lifeChart.xT, lcHov: lifeChart.hov, sunY: Math.round(150 - pct * 0.9), levelName, pct, ra, haveS: short(have), needS: short(needA), status,
      weekly: money(spend / 52), futureLine, pensionLine, levers, pieces, pieceNote, compare, quests,
      doneCount: quests.filter((q) => q.done).length, questTotal: quests.length
    };
    try {
      const P = { kicker: '', big: '', sub: '', rows: [], bars: [], note: '' };
      const stp = s.step || 1;
      const row = (l, v, o) => Object.assign({ l, v, disp: 'flex', hasTog: false, togOpen: false, togRot: 'none', togAria: '', onTog: null, pot: false, hasWork: false, onWork: null, sub: '', hasSub: false, lStyle: 'font-weight:700;color:#E6E9F7', vStyle: 'font-weight:800;color:#FFF6E5;text-align:right' }, o || {}, o && o.sub ? { hasSub: true } : {});
      // A plain "how we got this" ledger for a row that is a sum, not a year-by-year table
      this._calcW = {};
      const cw = (id, title, intro, lines, notes) => { this._calcW[id] = { title, intro, lines, notes: notes || [] }; return { hasWork: true, onWork: () => this.setState({ workOpen: 'calc:' + id }) }; };
      const mm = (n) => { const x = Math.round(Number(n) || 0); return (x < 0 ? '-$' : '$') + fmtN(Math.abs(x)); };
      const barOf = (parts) => { const tot = parts.reduce((t, p) => t + Math.max(0, p.v), 0) || 1; return parts.filter((p) => p.v > 0).map((p) => ({ style: 'height:100%;width:' + (100 * p.v / tot).toFixed(1) + '%;background:' + p.c })); };
      const col = (c) => 'font-weight:700;color:' + c;
      if (stp === 2) {
        const hp = sh.holdings || [];
        const sk = (k) => hp.filter((h) => h.kind === k).reduce((t, h) => t + (Number(h.bal) || 0), 0);
        const sup0 = hp.length ? sk('super') : (Number(sh.sup) || 0), shr0 = hp.length ? sk('shares') : (Number(sh.shares) || 0), csh0 = hp.length ? sk('cash') : (Number(sh.cash) || 0);
        const homeV = Number((sh.legacy || {}).homeV) || 0;
        const hIds = this.homeLoanIds(sh), homeOwe = (sh.debts || []).filter((d) => hIds.indexOf(d.id) >= 0).reduce((t, d) => t + Math.max(0, Number(d.bal) || 0), 0);
        const ownP = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [];
        const propV = ownP.reduce((t, p) => t + (Number(p.pv) || 0), 0), propL = ownP.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0);
        const ast = (sh.assets || []).filter((a) => (Number(a.val) || 0) > 0), astV = ast.reduce((t, a) => t + Number(a.val), 0);
        const counted = ast.filter((a) => a.count).reduce((t, a) => t + Number(a.val), 0);
        const owed = (sh.debts || []).reduce((t, d) => t + oweBal(d), 0) + propL;
        const own = sup0 + shr0 + csh0 + homeV + propV + astV;
        const pj = r && r.st ? r.st : null, pjAge = act.retire, pjRR = { cautious: 2, balanced: 3.5, bold: 4.5 }[act.risk] || 3.5, atTxt = (v) => (pj ? 'About ' + short(v) + ' by ' + pjAge : '');
        P.kicker = 'WHAT YOU HAVE'; P.big = short(own - owed); P.sub = 'net worth: everything you own, less everything you owe';
        P.bars = barOf([{ v: sup0, c: '#FFC83D' }, { v: shr0, c: '#FF7A66' }, { v: csh0, c: '#7FD6B2' }, { v: homeV, c: '#8FA8FF' }, { v: propV, c: '#C9B6FF' }, { v: astV, c: '#FFB6D5' }]);
        P.rows = [
          row('Super', short(sup0), { pot: true, sub: 'Locked until age 60' + (pj ? '. ' + atTxt(pj.sup) : ''), hasWork: !!pj, onWork: () => this.setState({ workOpen: 'sup' }), lStyle: col('#FFC83D') }),
          row('Shares and investments', short(shr0), { pot: true, sub: pj ? atTxt(pj.shares) : '', hasWork: !!pj, onWork: () => this.setState({ workOpen: 'shares' }), lStyle: col('#FF7A66') }),
          row('Savings in the bank', short(csh0), { pot: true, sub: pj ? atTxt(pj.cash) : '', hasWork: !!pj, onWork: () => this.setState({ workOpen: 'cash' }), lStyle: col('#7FD6B2') }),
          row('Your home', short(homeV), { sub: homeV > 0 ? (homeOwe > 0 ? short(homeOwe) + ' owed, ' + short(homeV - homeOwe) + ' equity. Lived in, so not spent. Property ideas shows what moving or downsizing would free up.' : 'Lived in, so not spent. Property ideas shows what moving or downsizing would free up.') : 'Add its value below', lStyle: col('#8FA8FF') })
        ];
        const homeAt = homeV * Math.pow(1 + (Number((sh.legacy || {}).homeG) || 0) / 100, Math.max(0, pjAge - sh.age)), tY = Math.max(0, pjAge - sh.age);
        { const hr = P.rows.find((x) => x.l === 'Your home'); if (hr && homeV > 0) { hr.hasWork = true; hr.onWork = () => this.setState({ workOpen: 'home' }); hr.sub = 'About ' + short(homeAt) + ' by ' + pjAge + '. ' + hr.sub; } }
        const propLE = this.propPos(sh).propL;
        if (propV > 0) P.rows.push(row('Investment property', short(propV), Object.assign({ sub: short(propLE) + ' owed, ' + short(propV - propLE) + ' equity', lStyle: col('#C9B6FF') }, cw('invprop', 'How we got your investment property', 'Equity is what the property is worth less what is owed on it.', ownP.map((q) => ({ l: q.name || 'Investment property', a: mm(Number(q.pv) || 0), h: 'Value today' })).concat([{ l: 'Value of your property', a: mm(propV), h: 'Added up', b: true }, { l: 'Owed on it', a: '-' + mm(propLE), h: 'Property loans, including any loans you linked to it' }, { l: 'Equity', a: mm(propV - propLE), h: 'Value less owed', b: true }]), ['It is held at today\'s value in the plan, so growth is not counted until you turn it on in Property ideas.']))));
        ast.slice(0, 6).forEach((a) => P.rows.push(row(a.name || 'Other', short(Number(a.val)), { pot: !!a.count, sub: (a.count ? 'Counted in your retirement pot' : 'Not counted in your pot') + '. About ' + short(this.assetVal(a, tY)) + ' by ' + pjAge, hasWork: !!pj, onWork: () => this.setState({ workOpen: 'asset:' + a.id }), lStyle: col('#FFB6D5') })));
        if (ast.length > 6) P.rows.push(row('And ' + (ast.length - 6) + ' more', short(ast.slice(6).reduce((t, a) => t + Number(a.val), 0)), Object.assign({ lStyle: col('#FFB6D5') }, cw('moreAst', 'The other things you own', 'The rest of the things you listed, added together.', ast.slice(6).map((a) => ({ l: a.name || 'Other', a: mm(Number(a.val) || 0), h: a.count ? 'Counted in your pot' : 'Not counted in your pot' })).concat([{ l: 'Total', a: mm(ast.slice(6).reduce((t, a) => t + Number(a.val), 0)), h: 'Added up', b: true }]), []))));
        const ownAt = pj ? pj.sup + pj.shares + pj.cash + homeAt + propV + ast.filter((a) => !a.count).reduce((t, a) => t + this.assetVal(a, tY), 0) : 0;
        P.rows.push(row('Everything you own', short(own), { sub: 'Home, property and things included' + (pj ? '. About ' + short(ownAt) + ' by ' + pjAge : ''), hasWork: !!pj, onWork: () => this.setState({ workOpen: 'own' }), vStyle: 'font-weight:800;color:#FFC83D;text-align:right' }));
        P.rows.push(row('In your retirement pot', short(sup0 + shr0 + csh0 + counted), { pot: true, sub: 'Super, shares, savings and anything you ticked', hasWork: !!pj, onWork: () => this.setState({ workOpen: 'potnow' }), vStyle: 'font-weight:800;color:#7ED9B5;text-align:right' }));
        if (pj) P.rows.push(row('Your pot at ' + pjAge, short(pj.sup + pj.shares + pj.cash + (pj.add || 0)), { pot: true, sub: 'Grown from today, in today\'s dollars' + (pj.debt > 1000 ? '. After the ' + short(pj.debt) + ' of loans still owing: ' + short(pj.liq) : ''), hasWork: true, onWork: () => this.setState({ workOpen: 'pot' }), vStyle: 'font-weight:800;color:#7ED9B5;text-align:right' }));
        { const lp = this.loanPath(sh, Math.max(1, tY), propL), le = lp.length ? lp[lp.length - 1].end : 0; P.rows.push(row('Everything you owe', owed > 0 ? '-' + short(owed) : '$0', { sub: 'Loans from step 3' + (propL > 0 ? ' and your property loan' : '') + (owed > 0 && pj ? '. About ' + short(le) + ' by ' + pjAge : ''), hasWork: owed > 0 && !!pj, onWork: () => this.setState({ workOpen: 'owe' }) })); }
        { const cp2 = sh.who === 'couple', pl = Array.isArray(sh.pay) ? sh.pay : [], supPay = (o) => pl.some((l) => (cp2 ? (l.owner || 'a') : 'a') === o) ? pl.filter((l) => (cp2 ? (l.owner || 'a') : 'a') === o && l.kind !== 'nosuper').reduce((t, l) => t + (Number(l.amt) || 0), 0) : Number(o === 'a' ? sh.salary : sh.salary2) || 0;
          const emp = Math.min(supPay('a'), 270830) * 0.12 * 0.85 + (cp2 ? Math.min(supPay('b'), 270830) * 0.12 * 0.85 : 0);
          if (emp > 0) P.rows.push(row('Employer super each year', short(emp), Object.assign({ sub: '12% of pay, less 15% tax, paid into super while you work', vStyle: 'font-weight:800;color:#FFC83D;text-align:right' }, cw('emp', 'How we got your employer super', 'Your employer pays 12% of your pay into super. The fund takes 15% contributions tax off that, so the rest is what lands in your super each year.', (function () { const L2 = []; [['a', sh.nameA || 'You'], ['b', sh.nameB || 'Spouse']].slice(0, cp2 ? 2 : 1).forEach((q) => { const pay = supPay(q[0]), base = Math.min(pay, 270830); L2.push({ l: q[1] + ': pay that gets super', a: mm(pay), h: pay > 270830 ? 'Capped at $270,830 for super' : 'From your pay lines' }, { l: '12% from the employer', a: mm(base * 0.12), h: mm(base) + ' x 12%' }, { l: 'Less 15% contributions tax', a: '-' + mm(base * 0.12 * 0.15), h: 'Taken by the fund' }, { l: q[1] + ': lands in super', a: mm(base * 0.12 * 0.85), h: 'A year', b: true }); }); L2.push({ l: 'Both together a year', a: mm(emp), h: 'What the pot grows from while you work', b: true }); return cp2 ? L2 : L2.slice(0, 4); })(), ['Pay lines marked as not getting super are left out. Extra you put in yourself is on the Sooner step.']))));
          if (r && isFinite(r.have) && r.needA < 8.9e6) { const gap = r.have - r.needA; P.rows.push(row(gap >= 0 ? 'Ahead of what you need' : 'Short of what you need', short(Math.abs(gap)), Object.assign({ sub: 'Pot of about ' + short(r.have) + ' at ' + pjAge + ', against ' + short(r.needA) + ' needed', vStyle: 'font-weight:800;color:' + (gap >= 0 ? '#7ED9B5' : '#FF7A66') + ';text-align:right' }, cw('gap', gap >= 0 ? 'How we got what you are ahead by' : 'How we got what you are short by', 'We compare the pot you are on track to have at ' + pjAge + ' with the pot your costs need from then to 95.', (pj && pj.debt > 1000 ? [{ l: 'Your pot at ' + pjAge, a: mm(pj.sup + pj.shares + pj.cash + (pj.add || 0)), h: 'Super, shares and savings grown to ' + pjAge + ', in today\'s dollars' }, { l: 'Less loans still owing', a: '-' + mm(pj.debt), h: 'What is left of your loans the day you retire comes off your savings' }, { l: 'Pot after loans', a: mm(r.have), h: 'This is the pot we measure', b: true }] : [{ l: 'Your pot at ' + pjAge, a: mm(r.have), h: 'Super, shares and savings grown to ' + pjAge + ', in today\'s dollars' }]).concat([{ l: 'The pot you need', a: mm(r.needA), h: 'Pays your costs from ' + pjAge + ' to 95, after any Age Pension' }, { l: gap >= 0 ? 'Ahead' : 'Short', a: mm(Math.abs(gap)), h: gap >= 0 ? 'Pot less pot needed' : 'Pot needed less pot', b: true }]), ['Tap Show the working on Your pot to see each year of growth, and on Pot needed (Costs step) for what drives the need.', 'Everything is in today\'s dollars, so inflation is already taken out.'])))); } }
        P.note = 'The pot icon marks what pays for your retirement: super, shares, savings and anything you tick "In my pot". Your home and other things are your safety net.' + (pj ? ' The "by ' + pjAge + '" figures are estimates in today\'s dollars: your employer pays 12% of your pay into super (less 15% tax), your pay rises ' + ((sh.payRise === undefined || sh.payRise === null || sh.payRise === '') ? 3 : Number(sh.payRise) || 0) + '% a year (inflation is ' + pc(sh.inf) + '), and your money grows ' + pjRR + '% a year above inflation. Change the risk on the Sooner step.' : '');
      } else if (stp === 3) {
        const dl = (sh.debts || []).filter((d) => Number(d.bal) > 0), hl = this.homeLoanIds(sh);
        const runs = dl.map((d) => ({ d, r: loanRun(Number(d.bal), Number(d.rate) || 0, Number(d.pay) || 0, Math.max(0, Math.round((act.retire - sh.age) * 12))) , f: loanRun(Number(d.bal), Number(d.rate) || 0, Number(d.pay) || 0, 0) }));
        const owe = dl.reduce((t, d) => t + oweBal(d), 0), pay = dl.reduce((t, d) => t + (Number(d.pay) || 0), 0);
        const isIO = (d) => d.type === 'io' || d.type === 'gift' || d.type === 'call'; const ioRuns = runs.filter((x) => isIO(x.d)), pRuns = runs.filter((x) => !isIO(x.d)), ioIntRet = ioRuns.reduce((t, x) => t + (Number(x.d.pay) || 0) * 12, 0) * Math.max(0, act.retire - sh.age), ioNames = ioRuns.map((x) => x.d.name).join(', ');
        const stuck = pRuns.filter((x) => x.f.n === null), okr = pRuns.filter((x) => x.f.n !== null);
        const intr = okr.reduce((t, x) => t + x.f.interest, 0) + ioIntRet, maxN = okr.reduce((t, x) => Math.max(t, x.f.n), 0);
        const balRet = runs.reduce((t, x) => t + (isIO(x.d) ? oweBal(x.d) : x.r.balRet), 0);
        const oP3 = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [], pL3 = oP3.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0);
        const pInt = pL3 * 0.06, pIntRet = pInt * Math.max(0, act.retire - sh.age);
        P.kicker = 'WHAT YOU OWE'; P.big = short(owe + pL3); P.sub = dl.length ? dl.length + (dl.length === 1 ? ' loan' : ' loans') + ', ' + money(pay) + ' a month in repayments' + (pL3 > 0 ? ', plus ' + short(pL3) + ' on your investment property' : '') : (pL3 > 0 ? short(pL3) + ' on your investment property' : 'Nothing owing. Lovely.');
        if (dl.length || pL3 > 0) {
          P.bars = barOf([{ v: owe + pL3, c: '#FFC83D' }, { v: intr + pIntRet, c: '#FF7A66' }]);
          const loanWhat = (x) => { const d = x.d, t = d.type, rt = Number(d.rate) || 0, pm = Number(d.pay) || 0;
            if (t === 'gift') return 'Family loan, rest is a gift. You pay ' + money(pm) + ' a month, all interest. Never repaid, so it is not counted as owing and is not taken off your savings at ' + act.retire + '.';
            if (t === 'call') return 'Free, but it can be called in. No interest, no repayments. It counts as owing, so it comes off your savings at ' + act.retire + '.';
            if (t === 'nov') return 'Left to pay on the lease, not the price of the car: ' + (Number(d.novLeft) || 0) + ' payments of ' + money(Number(d.novPay) || 0) + (Number(d.novRes) > 0 ? ' plus a ' + money(Number(d.novRes)) + ' final payment' : '') + (d.novEnd ? ', ending ' + d.novEnd.slice(5, 7) + '/' + d.novEnd.slice(0, 4) : '') + '. It comes out of pay before tax.';
            if (t === 'io') return 'Interest only, ' + money(pm) + ' a month. The balance stays and is cleared from your savings at ' + act.retire + '.';
            if (x.f.n === null) return (rt > 0 ? rt + '% interest, and ' + money(pm) + ' a month does not keep up, so it keeps growing.' : 'Interest free, but nothing is being repaid.');
            return (t === 'free' ? 'Interest free' : rt + '% interest') + ', ' + money(pm) + ' a month. Clears in ' + spanTxt(x.f.n) + ' (' + monthYear(x.f.n) + ')' + (t === 'free' ? '.' : ', interest ' + short(x.f.interest) + '.'); };
          const giftBal = ioRuns.filter((x) => x.d.type === 'gift').reduce((t, x) => t + Math.max(0, Number(x.d.bal) || 0), 0);
          const notRep = stuck.map((x) => x.d.name).concat(ioNames ? ioRuns.map((x) => x.d.name) : []);
          const grow = stuck.some((x) => (Number(x.d.rate) || 0) > 0) || pL3 > 0 || ioRuns.length > 0;
          const homeRun = runs.find((x) => hl.indexOf(x.d.id) >= 0), famYrs = homeRun && homeRun.f.n ? Math.max(1, Math.round(homeRun.f.n / 12)) : Math.max(1, 95 - (Number(sh.age) || 47));
          const famSave = (d) => { if (!isFamLoan(d)) return ''; const bal = Math.max(0, Number(d.bal) || 0), br = Number(d.bankRate) > 0 ? Number(d.bankRate) : 6.5, fy = billOf(d).y1, sv = bal * br / 100 * famYrs - fy * famYrs; return sv > 1000 ? ' Saves about ' + short(sv) + ' in interest over ' + famYrs + ' years' + (homeRun && homeRun.f.n ? ' (the life of your home loan)' : '') + ', against a bank at ' + br + '%.' : ''; };
          const loanRows = runs.map((x) => row(x.d.name + (hl.indexOf(x.d.id) >= 0 ? ' (your home)' : ''), short(Number(x.d.bal)) + (x.d.type === 'gift' ? ' gifted' : ''), { sub: loanWhat(x) + famSave(x.d), lStyle: 'font-weight:700;color:#FFC83D', hasWork: true, onWork: () => this.setState({ workOpen: 'loan:' + x.d.id }) }));
          P.rows = loanRows.concat(pL3 > 0 ? [row('Investment property loans', short(pL3), { sub: 'Interest only at 6%, about ' + short(pInt) + ' a year. It never clears while you keep the property.', lStyle: 'font-weight:700;color:#C9B6FF', hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) })] : []).concat([
            row('Everything you owe', short(owe + pL3), { sub: money(pay) + ' a month in repayments' , hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) }),
            ...(billAll.length ? [row('Interest bill', short(billY1) + ' a year', { sub: money(billY1 / 12) + ' a month, about ' + short(billLife) + ' by the time the loans clear (or age 95). Tap a loan\'s type icon for the detail.', lStyle: 'font-weight:700;color:#FF9C8A', hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) })] : []),
            ...(famL.length ? [row('Kept in the family', famYr > 1 ? short(famYr) + ' a year' : 'No interest', Object.assign({ sub: famYr > 1 ? 'Interest paid to family, not a bank' + (famSavedYr > 1 ? '. A bank would charge about ' + short(famBankYr) + ' a year, so about ' + short(famSavedYr) + ' a year stays in the family.' : '.') : 'Family loans with no interest, so nothing goes to a bank.', lStyle: 'font-weight:700;color:#7ED9B5' }, cw('fam3', 'How we got what stays in the family', 'Family loans cost less than a bank loan, so more of your money stays in the family.', famL.map((d) => ({ l: (d && d.name) || 'Family loan', a: short(Number(d && d.bal) || 0), h: ((Number(d && d.rate) || 0) > 0 ? (Number(d.rate)) + '% interest' : 'No interest') })).concat([{ l: 'Interest to family', a: famYr > 1 ? short(famYr) + ' a year' : 'None', h: 'Added up', b: true }, { l: 'A bank would charge', a: short(famBankYr) + ' a year', h: 'At the bank rate you entered' }, { l: 'Stays in the family', a: famSavedYr > 1 ? short(famSavedYr) + ' a year' : 'None', h: 'Bank interest less family interest', b: true }]), ['Family loans still need a written agreement. See the Tax pack for questions to ask.'])))] : []),
            row('Interest still to pay', short(intr + pIntRet) + (grow ? ' and growing' : ''), { sub: 'Until each loan clears, or until you retire at ' + act.retire + ' where it does not clear.' , hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) }),
            row('Debt free', pL3 > 0 ? 'Not while you keep the property' : notRep.length ? 'Not by repaying' : (maxN ? monthYear(maxN) : 'Already'), { sub: (maxN ? 'The loans being repaid clear ' + monthYear(maxN) + '. ' : '') + (notRep.length ? notRep.join(', ') + (notRep.length === 1 ? ' is' : ' are') + ' not being repaid.' : '') , hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) }),
            row('Still owing at ' + act.retire, balRet + pL3 < 1 ? 'Cleared' : short(balRet + pL3), { sub: 'What is left the day you retire' + (giftBal > 0 ? '. The ' + short(giftBal) + ' family loan is a gift, so it is not counted or taken off your savings.' : ' comes off your savings.') , hasWork: true, onWork: () => this.setState({ workOpen: 'owe' }) }),
            row('You pay back', '$' + (1 + (owe + pL3 > 0 ? (intr + pIntRet) / (owe + pL3) : 0)).toFixed(2) + ' per $1', Object.assign({ sub: 'For every $1 you owe today.' }, cw('payback', 'How we got what you pay back', 'For every $1 you owe today, this is what you end up paying once the interest is added.', [{ l: 'You owe today', a: mm(owe + pL3), h: 'All your loans, from the list on the left' }, { l: 'Interest still to pay', a: mm(intr + pIntRet), h: 'Until each loan clears, or until you retire at ' + act.retire + ' where it does not clear' }, { l: 'Total you pay back', a: mm(owe + pL3 + intr + pIntRet), h: 'What you owe plus the interest', b: true }, { l: 'Per $1 you owe', a: '$' + (1 + (owe + pL3 > 0 ? (intr + pIntRet) / (owe + pL3) : 0)).toFixed(2), h: 'Total divided by what you owe today', b: true }], ['Tap Show the working on a loan to see its year-by-year table: balance, interest, repayments.'])))
          ]);
          P.note = 'Yellow is what you borrowed. Red is the interest on top. Tap the icons on a loan to see its type or try a lump sum.';
        }
      } else if (stp === 4) {
        const pp = this.propPos(sh), dls = sh.deals || [], gold = 'font-weight:800;color:#FFC83D;text-align:right';
        P.kicker = 'PROPERTY IDEAS';
        const dlsE = (() => { try { return this.withMods(sh, act).deals || dls; } catch (e) { return dls; } })();
        const cntD = dlsE.filter((d) => d.on), cntP = cntD.reduce((t, d) => t + (Number(d.price) || 0), 0), yrN = new Date().getFullYear();
        const flowTxt = (d) => { try { const q = this.dealSim(d, sh, Math.max(act.retire, sh.age)), i = Math.max(0, Math.min(q.cf.length - 1, Math.round(q.buyT))), w = (q.cf[i] || 0) / 52; return '. Needs ' + short(q.upfront) + ' upfront, then ' + (w >= 0 ? 'earns ' : 'costs ') + money(Math.abs(w)) + ' a week to hold'; } catch (e) { return ''; } };
        const ideaRow = (d) => { const pr = Number(d.price) || 0, dp = pr * (Number(d.dep) || 0) / 100, ln = Math.max(0, pr - dp), bc = pr * (Number(d.buyCostPct) || 0) / 100, rentY = (Number(d.rent) || 0) * 52, rentNet = rentY * (1 - (Number(d.vac) || 0) / 100), mg = rentNet * (Number(d.mgmt) || 0) / 100, runC = ['cRates', 'cIns', 'cRep', 'cStrata', 'cLand', 'cOther'].reduce((t, k) => t + (Number(d[k]) || 0), 0), intY = ln * (Number(d.rate) || 0) / 100;
          return row(d.name || 'Idea', short(pr), Object.assign({ sub: (d.on ? 'Counted' : 'Not counted yet') + ': buy ' + (yrN + Math.round(Number(d.buyIn) || 0)) + ', ' + (Number(d.dep) || 0) + '% deposit, rent ' + money(Number(d.rent) || 0) + ' a week, loan at ' + (Number(d.rate) || 0) + '%' + flowTxt(d), lStyle: col('#FFC83D') }, cw('idea' + (d.id || d.name || ''), 'How we got ' + (d.name || 'this idea'), 'A first-year view from the numbers you entered. Tax and depreciation are worked out in Property ideas.', [{ l: 'Price', a: mm(pr), h: 'What you plan to pay' }, { l: 'Deposit', a: mm(dp), h: (Number(d.dep) || 0) + '% of the price' }, { l: 'Loan', a: mm(ln), h: 'Price less deposit, at ' + (Number(d.rate) || 0) + '%' + (d.ptype === 'io' ? ', interest only' : '') }, { l: 'Buying costs', a: mm(bc), h: (Number(d.buyCostPct) || 0) + '% of the price (stamp duty, legal)' }, { l: 'Cash needed upfront', a: mm(dp + bc), h: 'Deposit plus buying costs', b: true }, { l: 'Rent a year', a: mm(rentNet), h: money(Number(d.rent) || 0) + ' a week for 52 weeks, less ' + (Number(d.vac) || 0) + '% empty' }, { l: 'Agent fees', a: '-' + mm(mg), h: (Number(d.mgmt) || 0) + '% of the rent' }, { l: 'Running costs', a: '-' + mm(runC), h: 'Rates, insurance, repairs, strata and the rest' }, { l: 'Loan interest, year one', a: '-' + mm(intY), h: 'Loan x rate, before any of the loan is repaid' }, { l: 'Left before tax, year one', a: mm(rentNet - mg - runC - intY), h: 'Rent less fees, costs and interest', b: true }], [(d.on ? 'Counted in this plan.' : 'Not counted in this plan yet.') + ' Growth is set at ' + (Number(d.growth) || 0) + '% a year.'])));
        };
        if (pp.homeV > 0 || pp.props.length) {
          if (dlsE.length) { P.big = cntD.length ? short(cntP) : String(dlsE.length); P.sub = cntD.length ? (cntD.length === 1 ? 'property idea counted in this plan' : 'property ideas counted in this plan') : (dlsE.length === 1 ? 'purchase idea, not counted yet' : 'purchase ideas, none counted yet'); P.rows = dlsE.map(ideaRow); }
          else { P.big = short(pp.homeEq + pp.propEq); P.sub = 'equity in your home and property'; P.rows = []; }
          if (pp.homeV > 0) P.rows.push(row('Your home', short(pp.homeV), Object.assign({ sub: short(pp.homeOwe) + ' owed, ' + short(pp.homeEq) + ' equity', lStyle: col('#8FA8FF') }, cw('home4', 'How we got your home equity', 'Equity is what the home is worth less what is owed on it.', [{ l: 'Home value today', a: mm(pp.homeV), h: 'From your legacy settings' }, { l: 'Owed on it', a: '-' + mm(pp.homeOwe), h: 'Your home loan' }, { l: 'Equity', a: mm(pp.homeEq), h: 'Value less owed', b: true }], ['Equity is what you could borrow against or free up by selling.']))));
          if (pp.homeV > 0) { const hg4 = Number((sh.legacy || {}).homeG) || 0, t4 = Math.max(0, act.retire - sh.age); P.rows.push(row('Your home at ' + act.retire, short(pp.homeV * Math.pow(1 + hg4 / 100, t4)), Object.assign({ sub: 'Growing ' + hg4 + '% a year from today. This is what a downsize or sale would start from.', lStyle: col('#8FA8FF') }, cw('home4r', 'How we got your home at ' + act.retire, 'Today\'s value grown at the rate you set, for the years until you stop work.', [{ l: 'Value today', a: mm(pp.homeV), h: 'From your legacy settings' }, { l: 'Growth a year', a: hg4 + '%', h: 'Your home growth setting' }, { l: 'Years to ' + act.retire, a: String(t4), h: 'Retire age less your age' }, { l: 'Value at ' + act.retire, a: mm(pp.homeV * Math.pow(1 + hg4 / 100, t4)), h: 'Today\'s value x (1 + growth) for each year', b: true }], ['Growth is in today\'s dollars. Change it in Legacy or Settings.'])))); }
          pp.props.forEach((p, px) => P.rows.push(row(p.name, short(p.pv), Object.assign({ sub: short(p.loan) + ' owed' + (p.linkedTxt ? ' (including ' + p.linkedTxt + ')' : '') + ', ' + short(p.eq) + ' equity', lStyle: col('#C9B6FF') }, cw('prop4' + px, 'How we got the equity in ' + p.name, 'Equity is what the property is worth less what is owed on it.', [{ l: 'Value today', a: mm(p.pv), h: 'What you entered' }, { l: 'Owed on it', a: '-' + mm(p.loan), h: 'Its loan' }, { l: 'Equity', a: mm(p.eq), h: 'Value less owed', b: true }], ['Held at today\'s value unless you turn growth on in Property ideas.'])))));
          P.rows.push(row('Usable equity', short(pp.usable), Object.assign({ sub: 'what you could borrow against (up to 80% of value)', vStyle: gold }, cw('usable', 'How we got your usable equity', 'Banks usually lend up to 80% of what a property is worth. Usable equity is that 80%, less what you already owe on it.', [{ l: 'Home and property value', a: mm(pp.homeV + pp.propV), h: 'Your home ' + mm(pp.homeV) + ' plus property ' + mm(pp.propV) }, { l: '80% of that', a: mm(0.8 * (pp.homeV + pp.propV)), h: 'The most a bank usually lends' }, { l: 'Less your home loans', a: pp.homeOwe > 0 ? '-' + mm(pp.homeOwe) : '$0', h: 'Loans secured on your home' }, { l: 'Less property loans', a: pp.propL > 0 ? '-' + mm(pp.propL) : '$0', h: 'Loans on your investment property' }, { l: 'Usable equity', a: mm(pp.usable), h: 'Never below zero', b: true }], ['Not a bank approval. A lender decides its own number.']))));
          P.rows.push(row('You could afford', pp.price >= 50000 ? 'about ' + short(pp.price) : 'Not yet', Object.assign({ sub: pp.price >= 50000 ? 'another property, limited by your ' + pp.limit : 'your equity or borrowing room is used up', vStyle: gold }, cw('afford', 'How we got what you could afford', 'We work out two limits and use the smaller one: what your equity can fund, and what your income lets you borrow.', [{ l: 'Usable equity', a: mm(pp.usable), h: 'From the line above' }, { l: 'Limit 1: by equity', a: mm(pp.usable / 0.25), h: 'Equity covers a 20% deposit plus about 5% costs, so divide by 25%' }, { l: 'Income', a: mm(pp.income), h: 'Pay for ' + (sh.who === 'couple' ? 'both of you' : 'you') }, { l: 'Borrowing room', a: mm(pp.room), h: '6 x income, less everything you owe now (' + mm(pp.allOwe) + ')' }, { l: 'Limit 2: by borrowing', a: mm(pp.room / 1.05), h: 'The loan is about 105% of the price once costs are added' }, { l: 'You could afford about', a: mm(pp.price), h: 'The smaller limit, ' + pp.limit, b: true }], ['A rough guide to what is possible, not advice or an approval. Interest rates and a lender\'s own rules change it.']))));
        } else { P.big = cntD.length ? short(cntP) : String(dlsE.length); P.sub = cntD.length ? 'property idea counted in this plan' : dlsE.length === 1 ? 'purchase idea' : dlsE.length ? 'purchase ideas' : 'No property yet'; P.rows = dlsE.map(ideaRow); }
        P.note = dsel && OUT.dealVerdict ? dsel.name + ': ' + OUT.dealVerdict : 'Add a purchase idea to see what it costs, what it earns and what it does to your retirement date.';
      } else if (stp === 5) {
        const inh = (sh.inherit || []);
        const cnt = (i) => (Number(i.amount) || 0) / Math.max(1, Number(i.split) || 1) * (Number(i.sure) || 0) / 100;
        const tot = inh.reduce((t, i) => t + cnt(i), 0);
        P.kicker = 'INHERITANCE AND LEGACY'; P.big = short(tot); P.sub = inh.length ? 'expected to come to you, as counted in your plan' : 'No inheritance counted';
        P.rows = inh.map((i, ix) => row(i.name || 'Inheritance', short(cnt(i)), Object.assign({ sub: (i.timing === 'age' ? 'Timed by their age' : 'Around ' + i.year) + ', ' + (Number(i.sure) || 0) + '% sure', lStyle: col('#FFC83D') }, cw('inh' + ix, 'How we counted ' + (i.name || 'this inheritance'), 'Money you expect to receive, kept apart from what you leave behind.', [{ l: 'Amount expected', a: mm(Number(i.amount) || 0), h: 'What you entered' }, { l: 'Shared between', a: String(Math.max(1, Number(i.split) || 1)), h: 'Divided equally' }, { l: 'Your share', a: mm((Number(i.amount) || 0) / Math.max(1, Number(i.split) || 1)), h: 'Amount divided by the number sharing it', b: true }, { l: 'How sure you are', a: (Number(i.sure) || 0) + '%', h: 'Only this much is counted' }, { l: 'Counted in your plan', a: mm(cnt(i)), h: 'Your share times how sure', b: true }], [(i.timing === 'age' ? 'It arrives when they reach the age you set.' : 'It arrives around ' + i.year + '.') + ' It lands in your pot and grows from then.']))));
        const legCw = cw('legacy', 'How we got what your beneficiaries receive', 'Step by step, from your pot and home to what reaches the people you named.', OUT.legWorkLines || [], OUT.legWorkNotes || []);
        (OUT.legBreak || []).forEach((b) => P.rows.push(row(b[0], b[1], Object.assign(b[2] ? { sub: b[2] } : {}, legCw))));
        P.rows.push(row('Left for your beneficiaries', OUT.legNetShort || OUT.legNetS || '', Object.assign({ sub: 'after tax and costs, in today\'s dollars' }, legCw)));
        P.note = OUT.legLine || '';
      } else if (stp === 6) {
        const cs = uiCosts(sh), gnames = { home: 'Home', loans: 'Loans', kids: 'Kids', cars: 'Cars', ess: 'Everyday', indiv: 'Fun and personal', subs: 'Subscriptions' };
        const pal = ['#FFC83D', '#FF7A66', '#7FD6B2', '#8FA8FF', '#FFB6D5', '#C9B6FF', '#9AD1F5'], keys = Object.keys(gnames);
        const sm = (f) => cs.filter(f).reduce((t, c) => t + (Number(c.now) || 0), 0);
        const tN = sm(() => true), tR = cs.reduce((t, c) => t + (Number(c.ret) || 0), 0);
        P.kicker = 'YOUR COSTS'; P.big = money(tN); P.sub = 'a month today (' + money(tN * 12) + ' a year, ' + money(tN * 12 / 52) + ' a week)';
        const saveMo6 = Math.max(0, Number(act.extra) || 0) * 52 / 12, left6 = costsTakeMo - tN - saveMo6;
        P.bars = barOf(keys.map((k, i) => ({ v: sm((c) => c.cat === k), c: pal[i] })).concat([{ v: saveMo6, c: '#FFFFFF' }, { v: left6, c: 'repeating-linear-gradient(135deg,rgba(255,246,229,.6) 0 5px,rgba(255,246,229,.22) 5px 10px)' }]));
        const fsav6 = (sh.actions || []).filter((q) => (q.kind === 'cut' || q.kind === 'trim') && q.costId && !q.applied && cs.some((c) => String(c.id) === String(q.costId))).reduce((t, q) => t + (Number(q.perMonth) || 0), 0), fRow6 = fsav6 >= 1 ? [row('If you do your cuts and trims', '+' + money(fsav6) + ' a month', Object.assign({ sub: money(fsav6 * 12) + ' a year back. The effect on your retirement is on the Story step.', vStyle: 'font-weight:800;color:#7FD6B2;text-align:right' }, cw('cuts6', 'How we got your savings from cuts and trims', 'Every cost you flagged as a cut or a trim, and the amount you aim to save each month.', (sh.actions || []).filter((q) => (q.kind === 'cut' || q.kind === 'trim') && q.costId && !q.applied && cs.some((c) => String(c.id) === String(q.costId))).map((q) => { const c = cs.find((x) => String(x.id) === String(q.costId)); return { l: (q.kind === 'cut' ? 'Cut: ' : 'Trim: ') + (c ? c.name : 'a cost'), a: '+' + money(Number(q.perMonth) || 0), h: 'a month' }; }).concat([{ l: 'Total each month', a: '+' + money(fsav6), h: 'Added up', b: true }, { l: 'Total each year', a: '+' + money(fsav6 * 12), h: 'Month x 12', b: true }]), ['Flags you have not applied yet. Apply one and it comes out of your costs for real.'])))] : [];
        P.rows = (costsTakeMo > 0 ? [row(left6 >= 0 ? 'Left from take-home pay' : 'Short of take-home pay', money(Math.abs(left6)) + ' a month', Object.assign({ sub: 'Take-home ' + money(costsTakeMo) + ' less all your costs' + (saveMo6 > 0 ? ' and your ' + money(saveMo6) + ' regular saving' : '') + '. The striped end of the bar above.', vStyle: 'font-weight:800;color:' + (left6 >= 0 ? '#7FD6B2' : '#FF8A7A') + ';text-align:right' }, cw('left6', 'How we got what is left each month', 'What comes in, less what goes out.', [{ l: 'Take-home pay', a: money(costsTakeMo) + ' a month', h: 'Pay after tax, from your income' }, { l: 'All your costs', a: '-' + money(tN), h: 'Every cost line added up' }].concat(saveMo6 > 0 ? [{ l: 'Regular saving', a: '-' + money(saveMo6), h: 'The extra you put in each week, as a month' }] : []).concat([{ l: left6 >= 0 ? 'Left over' : 'Short', a: (left6 < 0 ? '-' : '') + money(Math.abs(left6)), h: 'A month', b: true }]), ['The striped end of the bar above is this amount.'])))] : []).concat(fRow6).concat([row('In retirement', money(tR) + ' a month', Object.assign({ sub: money(tR * 12 / 52) + ' a week. Loans end, kids grow up' }, cw('retcost', 'How we got your costs in retirement', 'Each cost line has a retirement amount. Loans end, kids grow up and some lines stop, so it is usually lower than today.', keys.map((k) => ({ k, v: cs.reduce((t, c) => t + (c.cat === k ? (Number(c.ret) || 0) : 0), 0) })).filter((x) => x.v > 0.5).map((x) => ({ l: gnames[x.k], a: mm(x.v) + ' a month', h: mm(x.v * 12) + ' a year' })).concat([{ l: 'Total in retirement', a: mm(tR) + ' a month', h: mm(tR * 12) + ' a year, ' + mm(tR * 12 / 52) + ' a week', b: true }, { l: 'Today, for comparison', a: mm(tN) + ' a month', h: mm(tN * 12) + ' a year' }]), ['Change any line in Costs. Its retirement amount is the second figure on the row.']))), ]);
        { const po = s.paneOpen || {}, grp = (id, label, kind) => { const open = !!po[id], items = keys.map((k, i) => ({ k, i, v: sm((c) => c.cat === k && c.kind === kind) })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
            return [row(label, money(sm((c) => c.kind === kind)), { hasTog: items.length > 0, togOpen: open, togRot: open ? 'rotate(180deg)' : 'none', togAria: (open ? 'Hide' : 'Show') + ' the groups in ' + label, onTog: () => this.setState({ paneOpen: Object.assign({}, po, { [id]: !open }) }) })].concat(items.map((x) => row(gnames[x.k], money(x.v), { lStyle: col(pal[x.i]) + ';padding-left:16px', disp: open ? 'flex' : 'none' }))); };
          P.rows = P.rows.concat(grp('mu', 'Must-haves today', 'must'), grp('ni', 'Nice-to-haves today', 'nice')); }
        { const mu = sm((c) => c.kind === 'must');
          if (r && isFinite(r.needA) && r.needA < 8.9e6) P.rows.push(row('Pot needed for these costs', short(r.needA), Object.assign({ sub: 'To pay for them from ' + act.retire + ' to 95, after any pension', vStyle: 'font-weight:800;color:#FFC83D;text-align:right' }, cw('potneed', 'How we got the pot you need', 'This is the money that has to be sitting there at ' + act.retire + ' so your costs are covered every year to 95.', [{ l: 'Spending a year in retirement', a: mm(r.spend), h: act.tier === 'mine' ? 'From your costs list, ' + mm(tR) + ' a month' : 'From the lifestyle you picked' }, { l: 'Age Pension at the start', a: (r.penAtRet || 0) > 0 ? '-' + mm(r.penAtRet) : '$0', h: 'Assets-tested, so it can start lower and rise as your pot falls' }, { l: 'The pot you need at ' + act.retire, a: mm(r.needA), h: 'Enough to pay the rest each year to 95', b: true }], ['It allows for your spending after 75, any aged care costs you turned on, and growth above inflation on what is left in the pot.', 'Change retirement age on Goals, or trim costs, and this moves straight away.']))));
          if (tN > 0) P.rows.push(row('Must-haves', Math.round(100 * mu / tN) + '% of spending', Object.assign({ sub: 'The rest, ' + Math.round(100 * (tN - mu) / tN) + '%, is nice-to-have and the easiest to trim' }, cw('must6', 'How we split must-haves from nice-to-haves', 'Each cost line is marked must-have or nice-to-have. This adds up each side.', [{ l: 'Must-haves', a: money(mu) + ' a month', h: 'Lines you marked must-have', b: true }, { l: 'Nice-to-haves', a: money(tN - mu) + ' a month', h: 'Everything else' }, { l: 'All costs', a: money(tN) + ' a month', h: 'Added up', b: true }, { l: 'Must-have share', a: Math.round(100 * mu / tN) + '%', h: 'Must-haves divided by all costs' }], ['Flip a line between must-have and nice-to-have on the Costs page and this moves.']))));
          cs.slice().sort((a, b) => (Number(b.now) || 0) - (Number(a.now) || 0)).slice(0, 3).forEach((c, i) => P.rows.push(row(i === 0 ? 'Biggest: ' + c.name : 'Then: ' + c.name, money(Number(c.now) || 0), Object.assign({ sub: 'a month, ' + Math.round(100 * (Number(c.now) || 0) / Math.max(1, tN)) + '% of everything you spend' }, cw('big6' + i, 'How we got ' + c.name, 'One cost line, shown as a month, a year and a share of everything.', [{ l: 'Each month today', a: money(Number(c.now) || 0), h: 'What you entered' }, { l: 'Each year', a: money((Number(c.now) || 0) * 12), h: 'Month x 12', b: true }, { l: 'Each week', a: money((Number(c.now) || 0) * 12 / 52), h: 'Year divided by 52' }, { l: 'Share of all costs', a: Math.round(100 * (Number(c.now) || 0) / Math.max(1, tN)) + '%', h: money(Number(c.now) || 0) + ' of ' + money(tN) }, { l: 'In retirement', a: money(Number(c.ret) || 0) + ' a month', h: 'What you set for after you stop work' }], []))))); }
        const inAcct = (id) => (c) => id === '' ? !accts.some((a) => a.id === c.acct) : c.acct === id;
        const aLs = accts.map((a, i) => ({ id: a.id, name: a.name, v: sm(inAcct(a.id)), col: ACOL[i % ACOL.length], init: (a.name || '?').trim().charAt(0).toUpperCase() })), aNo = sm(inAcct(''));
        if (aNo > 0) aLs.push({ id: '', name: 'No account set', v: aNo, col: '#6B7399', init: '?' });
        const aOpen = s.acctOpen || {}, aOpts = (cur) => [{ v: '', label: 'No account set', sel: cur === '' }].concat(accts.map((a) => ({ v: a.id, label: a.name, sel: cur === a.id })));
        const aMx = Math.max(1, ...aLs.map((x) => x.v));
        P.accts = aLs.filter((x) => x.v > 0).sort((a, b) => b.v - a.v).map((x) => { const open = !!aOpen[x.id || '_none'], kidsL = cs.filter(inAcct(x.id)).filter((c) => (Number(c.now) || 0) > 0).sort((a, b) => (Number(b.now) || 0) - (Number(a.now) || 0)); return ({ open: open ? 'flex' : 'none', togRot: open ? 'rotate(180deg)' : 'none', togAria: (open ? 'Hide' : 'Show') + ' the costs in ' + x.name, isOpen: open, onTog: () => this.setState({ acctOpen: Object.assign({}, aOpen, { [x.id || '_none']: !open }) }),
          kids: kidsL.map((c) => ({ name: c.name, mo: money(Number(c.now) || 0), aria: 'Account for ' + c.name, opts: aOpts(x.id), cur: x.id, onSel: (e) => { const v = e.target.value || undefined; if (c.ro && c.debt) this.updSh({ debts: (this.state.sh.debts || []).map((d) => d.id === c.debt ? Object.assign({}, d, { acct: v }) : d) }); else updCost(c.id, { acct: v }); } })), name: x.name, init: x.init, mo: money(x.v), pct: Math.round(100 * x.v / Math.max(1, tN)) + '%', dot: 'width:26px;height:26px;border-radius:50%;border:2px solid #FFF6E5;background:' + x.col + ';color:#1B2340;font-weight:800;font-size:13px;display:flex;align-items:center;justify-content:center;flex:none', bar: 'height:100%;border-radius:99px;background:' + x.col + ';width:' + Math.max(3, Math.round(100 * x.v / aMx)) + '%' }); });
      }
      OUT.paneKicker = P.kicker; OUT.paneBig = P.big; OUT.paneSub = P.sub; OUT.paneRows = P.rows; OUT.paneBars = P.bars; OUT.paneHasBars = P.bars.length > 0; OUT.paneAccts = P.accts || []; OUT.paneHasAccts = (P.accts || []).length > 1; OUT.paneNote = P.note; OUT.paneHasNote = !!P.note;
    } catch (e) { OUT.paneKicker = ''; OUT.paneBig = ''; OUT.paneSub = ''; OUT.paneRows = []; OUT.paneBars = []; OUT.paneHasBars = false; OUT.paneAccts = []; OUT.paneHasAccts = false; OUT.paneNote = ''; OUT.paneHasNote = false; }
    try {
      const hp = sh.holdings || [];
      const sk = (k) => hp.filter((h) => h.kind === k).reduce((t, h) => t + (Number(h.bal) || 0), 0);
      const sup0 = hp.length ? sk('super') : (Number(sh.sup) || 0), shr0 = hp.length ? sk('shares') : (Number(sh.shares) || 0), csh0 = hp.length ? sk('cash') : (Number(sh.cash) || 0);
      const homeV = Number((sh.legacy || {}).homeV) || 0;
      const ownP = sh.hasProp ? (Array.isArray(sh.props) ? sh.props : [{ pv: sh.pv, loan: sh.loan }]) : [];
      const propV = ownP.reduce((t, p) => t + (Number(p.pv) || 0), 0), propL = ownP.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0);
      const astV = (sh.assets || []).reduce((t, a) => t + (Number(a.val) || 0), 0);
      const dl = (sh.debts || []).filter((d) => Number(d.bal) > 0);
      const owedL = dl.reduce((t, d) => t + oweBal(d), 0), owed = owedL + propL;
      const own = sup0 + shr0 + csh0 + homeV + propV + astV;
      const bar = (parts) => { const tot = parts.reduce((t, p) => t + Math.max(0, p.v), 0) || 1; return parts.filter((p) => p.v > 0).map((p) => ({ style: 'height:100%;width:' + (100 * p.v / tot).toFixed(1) + '%;background:' + p.c })); };
      OUT.hmNet = short(own - owed); OUT.hmOwn = short(own); OUT.hmOwe = owed > 0 ? short(owed) : '$0';
      OUT.hmNwBars = bar([{ v: sup0, c: '#FFC83D' }, { v: shr0 + csh0, c: '#FF7A66' }, { v: homeV + propV, c: '#8FA8FF' }, { v: astV, c: '#FFB6D5' }]);
      OUT.hmNwRows = [{ l: 'Super', pot: true, v: short(sup0), c: '#B8860B' }, { l: 'Shares and savings', pot: true, v: short(shr0 + csh0), c: '#D9503C' }, { l: 'Home and property', pot: false, v: short(homeV + propV), c: '#3F5BD1' }].concat(astV > 0 ? [{ l: 'Other things', pot: false, v: short(astV), c: '#C2417F' }] : []);
      OUT.hmTake = money(costsTakeMo); OUT.hmCosts = money(nowMo); OUT.hmLeft = (costsLeft < 0 ? '-' : '') + money(Math.abs(costsLeft));
      OUT.hmLeftColor = costsLeft < 0 ? '#C0392B' : '#1E7B4F';
      OUT.hmLeftFn = (costsLeft < 0 ? '-' : '') + money(Math.abs(costsLeft) * 12 / 26);
      OUT.hmCostBar = bar([{ v: Math.min(nowMo, Math.max(costsTakeMo, 1)), c: '#FF7A66' }, { v: act.extra * 52 / 12, c: '#7FD6B2' }, { v: Math.max(0, costsLeft), c: '#FFC83D' }]);
      const lruns = dl.map((d) => loanRun(Number(d.bal), Number(d.rate) || 0, Number(d.pay) || 0, 0));
      const lstuck = lruns.some((r) => r.n === null), lmax = lruns.filter((r) => r.n !== null).reduce((t, r) => Math.max(t, r.n), 0);
      const lpay = dl.reduce((t, d) => t + (Number(d.pay) || 0), 0);
      OUT.hmLoanBig = owed > 0 ? short(owed) : '$0';
      OUT.hmLoanSub = dl.length ? dl.length + (dl.length === 1 ? ' loan, ' : ' loans, ') + money(lpay) + ' a month' + (propL > 0 ? ', plus ' + short(propL) + ' on your investment property' : '') : (propL > 0 ? short(propL) + ' on your investment property' : 'Nothing owing. Lovely.');
      OUT.hmDebtFree = propL > 0 ? 'Not while you keep the property' : !dl.length ? 'Debt free now' : lstuck ? 'Not at these repayments' : (lmax ? 'Debt free ' + monthYear(lmax) : 'Debt free now');
      OUT.hmLeg = OUT.legMarkLbl || '$0';
      OUT.hmPctStyle = 'height:100%;border-radius:99px;background:#FFC83D;width:' + Math.max(3, Math.min(100, Math.round(pct))) + '%';
      const bmx = Math.max(1, ...billCards.map((b) => b.moN));
      const totMo = billCards.reduce((t, b) => t + b.moN, 0);
      OUT.hmHasAccts = billCards.length > 0;
      OUT.hmAccts = billCards.map((b) => ({ name: b.name, n: b.n, moS: b.moS, foS: b.foS, tag: b.pot ? 'Saving pot' : '', hasTag: !!b.pot, barStyle: 'height:100%;border-radius:99px;background:' + (b.pot ? '#7FD6B2' : '#FFC83D') + ';width:' + Math.max(3, Math.round(100 * b.moN / bmx)) + '%' }));
      OUT.hmAcctTotMo = money(totMo); OUT.hmAcctTotFo = money(fort(totMo));
      OUT.hmPotMsg = potMsg || '';
      OUT.hmComing = comingUp.slice(0, 3); OUT.hmHasComing = comingUp.length > 0;
    } catch (e) { OUT.hmNet = ''; OUT.hmNwBars = []; OUT.hmNwRows = []; OUT.hmCostBar = []; OUT.hmAccts = []; OUT.hmComing = []; OUT.hmHasAccts = false; OUT.hmHasComing = false; }
    try {
      const pp = this.propPos(sh), couple = sh.who === 'couple', nm = [sh.nameA || 'You', sh.nameB || 'Spouse'];
      OUT.ppTiles = [
        { l: 'Your home equity', v: pp.homeV > 0 ? short(pp.homeEq) : '$0', sub: pp.homeV > 0 ? short(pp.homeV) + ' worth, ' + short(pp.homeOwe) + ' owed' : 'Add it in What have you got' },
        { l: 'Investment equity', v: pp.propEq > 0 ? short(pp.propEq) : '$0', sub: pp.props.length ? pp.props.length + (pp.props.length === 1 ? ' property' : ' properties') + ', ' + short(pp.propL) + ' owed' : 'None owned yet' },
        { l: 'Usable equity', v: short(pp.usable), sub: 'up to 80% of value, less loans' },
        { l: 'Could afford', v: pp.price >= 50000 ? 'about ' + short(pp.price) : 'Not yet', sub: pp.price >= 50000 ? 'limited by your ' + pp.limit : 'equity or room used up' }
      ];
      OUT.ppNote = 'A rough guide only. Usable equity is 80% of what you own in property, less what is owed. "Could afford" assumes the 20% deposit and 5% costs come from that equity, and total debt of no more than 6 times your income. Lenders also test your repayments.';
      const tips = { 2: [], 3: [], 4: [], 6: [], 7: [] };
      const add = (n, h, t) => tips[n].push({ h, t });
      const tv = (k, d) => { const v = (s.tipVal || {})[k]; return v === undefined || v === null ? d : Number(v); };
      const clampTv = (k, d, lo, hi) => Math.min(hi, Math.max(lo, tv(k, d)));
      const slTip = (n, h, t, o) => tips[n].push(Object.assign({ h, t, hasSl: true, sid: 'tip-' + o.key, smin: o.min, smax: o.max, sstep: o.step, sval: o.val, sdisp: o.disp, seff: o.eff, onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [o.key]: Number(e.target.value) }) }) }, o.b1 ? { btn: o.b1[0], onBtn: o.b1[1] } : {}, o.b2 ? { btn2: o.b2[0], onBtn2: o.b2[1] } : {}));
      const hp = sh.holdings || [];
      const cashNow = hp.length ? hp.filter((h) => h.kind === 'cash').reduce((t, h) => t + (Number(h.bal) || 0), 0) : (Number(sh.cash) || 0);
      [[nm[0], Number(sh.salary) || 0]].concat(couple ? [[nm[1], Number(sh.salary2) || 0]] : []).forEach((x, xi) => {
        const room = 30000 - 0.12 * Math.min(x[1], 270830);
        if (room >= 2000) {
          const rm = room, mx = Math.max(1000, Math.round(rm / 100) * 100), st = mx >= 4000 ? 500 : 100, key = 'sup' + xi, v = clampTv(key, Math.min(5000, mx), 0, mx), m = (x[1] <= 18200 ? 0 : x[1] <= 45000 ? 0.15 : x[1] <= 135000 ? 0.30 : x[1] <= 190000 ? 0.37 : 0.45) + 0.02, con = x[1] + 0.12 * Math.min(x[1], 270830) > 250000 ? 0.30 : 0.15;
          slTip(2, x[0] + ': room to add to super', 'Your employer pays about ' + money(0.12 * Math.min(x[1], 270830)) + ' a year into super, so you have about ' + money(rm) + ' a year of room under the usual cap. Locked away until 60, so only add what you will not need before then.', {
            key, min: 0, max: mx, step: st, val: v, disp: money(v) + ' a year',
            eff: v === 0 ? 'Drag to see what adding to super would do.' : 'After ' + Math.round(con * 100) + '% contributions tax, ' + money(v * (1 - con)) + ' lands in super. It costs about ' + money(v * (1 - m)) + ' of take-home pay, so you come out about ' + money(v * (m - con)) + ' a year ahead on tax.',
            b1: ['Add to a what-if', () => { if (v <= 0) { this.setState({ acctMsg: 'Drag the slider first, then add it.' }); return; } this.askScen('Extra super ' + money(v) + ' (' + x[0] + ')', [{ id: 'm' + Date.now() + 'xs', type: 'super', on: true, amt: v, payTax: Math.round(m * 100), conTax: Math.round(con * 100) }]); }]
          });
        }
      });
      if (cashNow >= 20000 && (sh.bank || 0) < 4.5) {
        const bk = Number(sh.bank) || 0, rt = clampTv('sav', 5, 0, 6), gain = cashNow * (rt - bk) / 100;
        slTip(2, 'Make your savings work harder', 'You hold about ' + short(cashNow) + ' in savings, earning ' + bk + '%. Compare high-interest savings accounts.', {
          key: 'sav', min: 0, max: 6, step: 0.25, val: rt, disp: rt + '% a year',
          eff: rt <= bk ? 'That is no better than today. Drag it up to see the difference.' : 'Earns about ' + money(gain) + ' more a year than the ' + bk + '% you have now.',
          b1: rt > bk ? ['Use ' + rt + '% for my savings', () => { this.updSh({ bank: rt }); this.setState({ acctMsg: 'Your savings now earn ' + rt + '% in the plan. Change it any time in What have you got.' }); }] : null
        });
      }
      const dl = (sh.debts || []).filter((d) => Number(d.bal) > 0);
      const hiL = dl.filter((d) => (Number(d.rate) || 0) > 0).sort((a, b) => (Number(b.rate) || 0) - (Number(a.rate) || 0))[0];
      if (hiL) {
        const r0 = loanRun(Number(hiL.bal), Number(hiL.rate), Number(hiL.pay) || 0, 0), r1 = loanRun(Number(hiL.bal), Number(hiL.rate), (Number(hiL.pay) || 0) + 200, 0);
        if (r1.n !== null) {
          const lx = clampTv('loanx', 200, 0, 2000), l1 = loanRun(Number(hiL.bal), Number(hiL.rate), (Number(hiL.pay) || 0) + lx, 0);
          slTip(3, 'Pay ' + hiL.name + ' down first', hiL.name + ' has your highest rate, ' + hiL.rate + '%.', {
            key: 'loanx', min: 0, max: 2000, step: 50, val: lx, disp: money(lx) + ' extra a month',
            eff: lx === 0 ? 'Drag to see what extra repayments would do.' : (l1.n === null ? 'Not cleared at this amount. Try a bit more.' : (r0.n === null ? 'It would be cleared in ' + spanTxt(l1.n) + '.' : 'Saves about ' + short(r0.interest - l1.interest) + ' in interest and clears it ' + spanTxt(r0.n - l1.n) + ' sooner.')),
            b1: ['Add it to the repayment', () => { if (lx <= 0) { this.setState({ acctMsg: 'Drag the slider first, then add it.' }); return; } updDebt(hiL.id, { pay: (Number(hiL.pay) || 0) + lx }); this.setState({ acctMsg: hiL.name + ' repayment is now ' + money((Number(hiL.pay) || 0) + lx) + ' a month. Change it any time in What you owe.' }); }]
          });
        }
      }
      const hIds = this.homeLoanIds(sh), hl = dl.filter((d) => hIds.indexOf(d.id) >= 0 && Number(d.bal) >= 50000 && (Number(d.rate) || 0) > (sh.bank || 0))[0];
      if (hl && cashNow >= 5000) {
        const use = Math.min(cashNow, Number(hl.bal)), sv0 = use * ((Number(hl.rate) || 0) - (sh.bank || 0)) / 100;
        if (sv0 >= 300) { const mx = Math.max(1000, Math.round(use / 1000) * 1000), v = clampTv('offs', mx, 0, mx), sv = v * ((Number(hl.rate) || 0) - (sh.bank || 0)) / 100;
          slTip(3, 'Use an offset account', 'Savings in an offset account against your ' + hl.name + ' save the loan rate in interest, and you can still reach the money.', { key: 'offs', min: 0, max: mx, step: 1000, val: v, disp: short(v) + ' in offset', eff: v === 0 ? 'Drag to see what an offset account would save.' : 'Saves about ' + money(sv) + ' a year more than the bank pays you on that money.' }); }
      }
      if (pp.price >= 50000) {
        const mx = Math.max(50000, Math.floor(pp.price / 25000) * 25000), v = clampTv('ppx', mx, 50000, mx), dep = v * 0.2, cst = v * 0.05;
        slTip(4, 'You could afford another property', 'Your usable equity is about ' + short(pp.usable) + ' (limited by your ' + pp.limit + '). Borrowing against your home also adds to your debt.', {
          key: 'ppx', min: 50000, max: mx, step: 25000, val: v, disp: short(v) + ' purchase',
          eff: 'Deposit about ' + short(dep) + ' plus about ' + short(cst) + ' of costs, from equity. Loan about ' + short(v - dep) + '.',
          b1: ['Add it as an idea', () => { const id = 'd' + Date.now(), nd = Object.assign(mkDeal(id, 'Investment idea ' + (deals.length + 1)), { price: v }); this.set({ sh: Object.assign({}, s.sh, { deals: deals.concat([nd]) }), dealSel: id }); this.setState({ acctMsg: 'Added an investment idea at ' + short(v) + '. Fill in the rent and costs below.' }); }]
        });
      }
      else if (pp.homeV > 0 || pp.props.length) add(4, 'Free up room first', 'Your usable equity or borrowing room is used up. Paying down debt, or waiting for values to rise, would open up room for another property.');
      trimItems.slice(0, 1).forEach((ti) => tips[6].push({ h: ti.name + ' (' + ti.kind.toLowerCase() + ')', t: ti.text, hide: true }));
      if (potLoose) tips[6].push({ h: 'Put yearly bills in a saving pot', t: potMsg, btn: potBtn, onBtn: onPot });
      add(7, levers[0].kicker.charAt(0) + levers[0].kicker.slice(1).toLowerCase() + ': ' + levers[0].big, levers[0].text);
      if (levers[2]) add(7, 'Spend a little smarter: ' + levers[2].big, levers[2].text);
      const STEPN = { 2: 'What have you got', 3: 'What you owe', 4: 'Property ideas', 6: 'Costs', 7: 'Sooner' };
      OUT.tipsStep = (tips[s.step] || []).filter((t) => !t.hide).slice(0, s.step === 6 ? 6 : 3); OUT.showTrim = s.step === 6 || !s.wiz; OUT.hasTips = OUT.showTrim;
      OUT.trimIdeas = trimItems; OUT.trimLive = trimLive;
      OUT.trimAddOn = (act.trimNice || 0) > 0 || (act.trimMust || 0) > 0;
      OUT.trimNote = act.id === s.scenarios[0].id ? 'These sliders change your baseline plan. To try a trim without changing the baseline, add it to a what-if.' : 'These sliders change the what-if "' + act.name + '".';
      OUT.onTrimAdd = () => { const tn = Number(act.trimNice) || 0, tmv = Number(act.trimMust) || 0; this.askScen('Trim ' + [tn ? 'nice-to-haves ' + tn + '%' : '', tmv ? 'must-haves ' + tmv + '%' : ''].filter(Boolean).join(' and '), [{ id: 'm' + Date.now() + 'tr', type: 'trim', on: true, nice: tn, must: tmv }], act.id); }; OUT.trimMsg = s.trimMsg || ''; OUT.hasTrimMsg = !!s.trimMsg;
      OUT.onTrimUndo = () => { const u = s.trimUndo; if (u) updCost(u.id, { ret: u.ret }); this.setState({ trimMsg: '', trimUndo: null }); };
      // Bright ideas: a few real, specific ideas for the step you are on, using your own numbers where we can.
      OUT.bulbN = 0; OUT.bulbOn = false; OUT.bulbRows = []; OUT.bulbDisp = 'none'; OUT.bulbBtnDisp = 'none'; OUT.bulbOpen = false; OUT.bulbTitle = ''; OUT.onBulb = () => {}; OUT.bulbBg = '#fff'; OUT.bulbCls = ''; OUT.bulbAria = 'Bright ideas for this step';
      try {
        const bs = s.step, ideas = [], dl = sh.debts || [], bankR = Number(sh.bank) > 0 ? Number(sh.bank) : 3.75;
        const bi = (id, h, t) => ideas.push({ id, h, t });
        const hpb = sh.holdings || [], supT = hpb.length ? hpb.filter((h) => h.kind === 'super').reduce((t, h) => t + (Number(h.bal) || 0), 0) : (Number(sh.sup) || 0);
        const bankLoans = dl.filter((d) => !isFamLoan(d) && loanType(d) !== 'free' && (Number(d.bal) || 0) >= 50000 && (Number(d.rate) || 0) > bankR + 1).sort((a, b) => (Number(b.bal) || 0) - (Number(a.bal) || 0));
        const famOpen = dl.filter((d) => isFamLoan(d) && (Number(d.bal) || 0) > 0 && famDoneN(d) < FAM_STEPS.length);
        if (bs === 1) {
          bi('goal-dates', 'Test two retirement dates, not one', 'Look at the plan at 60 and again at 67. Super can be touched from 60 once you have stopped work, and the Age Pension starts at 67. The years in between are where most plans are won or lost.');
          bi('goal-asfa', 'Check your number against a benchmark', 'ASFA publishes a free Retirement Standard showing what a modest or comfortable retirement costs for singles and couples. Use it as a sense-check on your weekly spending, then adjust for how you really live.');
          bi('goal-parttime', 'Do not think all or nothing', 'A few years of part-time work after 60 can matter more than saving harder today. Try a part-time what-if on the What-ifs step and watch the date move.');
          if (couple) bi('goal-top3', 'Each write your top three "must happen in retirement"', 'Do it separately, then compare. Disagreements now are cheaper than disagreements at 60. Put the biggest ones on the Costs step as yearly or one-off costs.');
        } else if (bs === 2) {
          bi('have-lost', 'Hunt for lost or doubled-up super', 'Log in to ATO online through myGov and look for lost or unclaimed super and old accounts. Merging old accounts means one set of fees, but check any insurance you would lose first.');
          if (supT >= 100000) bi('have-fees', 'Compare your super fees and returns', 'A 0.5% lower fee on your ' + short(supT) + ' of super is about ' + money(supT * 0.005) + ' a year, and it compounds. The ATO\'s YourSuper comparison tool ranks the main products side by side.');
          if (couple) bi('have-split', 'Even out super between you', 'Contribution splitting lets one of you move part of last year\'s concessional contributions into the other\'s super. Worth asking your fund or accountant about if your balances are uneven, or one of you can reach your super years later than the other.');
          bi('have-bank', 'Make idle cash work', 'Cash in a plain savings account usually earns less than a high-interest account, and money in an offset against a home loan saves you the full loan rate. Check what the "Make your savings work harder" idea below shows for you.');
        } else if (bs === 3) {
          const b = bankLoans[0], pc2b = (v) => (Math.round(v * 100) / 100) + '%';
          // Pills: tap a number in the text to slide it and watch the rest of the sentence move.
          const pk = s.bxPill || '', tvk = (k, d, lo, hi) => Math.min(hi, Math.max(lo, tv(k, d)));
          const setPill = (k) => this.setState({ bxPill: pk === k ? '' : k });
          const mkPills = (id, segsIn, note) => {
            const segs = segsIn.map((g) => g.sl ? { pill: true, plain: false, txt: g.txt, on: pk === g.key, bg: pk === g.key ? '#FFC83D' : '#FFE08A', aria: 'Change ' + g.sl.label + ', now ' + g.txt, click: () => setPill(g.key), key: g.key, sl: g.sl } : { pill: false, plain: true, txt: g.txt, on: false, bg: '', aria: '', click: () => {}, key: '', sl: null });
            const o = segs.find((g) => g.pill && g.on), sl = o ? o.sl : null;
            return { segs: segs.map((g) => ({ pill: g.pill, plain: g.plain, txt: g.txt, on: g.on, bg: g.bg, aria: g.aria, click: g.click })), hasPills: true, pSl: !!sl, pId: 'tip-p-' + id, pLabel: sl ? sl.label : '', pMin: sl ? sl.min : 0, pMax: sl ? sl.max : 1, pStep: sl ? sl.step : 1, pVal: sl ? sl.val : 0, pDisp: sl ? sl.disp : '', onPSl: (e) => { if (sl) this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { [o.key]: Number(e.target.value) }) }); }, onPReset: () => { if (!o) return; const tvv = Object.assign({}, s.tipVal || {}); delete tvv[o.key]; this.setState({ tipVal: tvv }); }, note };
          };
          if (b) {
            const r0 = Number(b.rate) || 0, balFull = Number(b.bal) || 0, balMax = Math.max(10000, Math.round(balFull / 5000) * 5000);
            const amt = Math.min(balFull, tvk('fb-amt', balFull, 10000, balMax)), fbr = tvk('fb-bank', bankR, 0.5, Math.max(1, r0 - 0.5)), midDef = Math.round((r0 + fbr) / 2 * 20) / 20, flr = tvk('fb-rate', midDef, fbr, r0), ftx = tvk('fb-tax', 30, 0, 47);
            const youSave = amt * (r0 - flr) / 100, themPre = amt * (flr - fbr) / 100, themPost = themPre * (1 - ftx / 100), pc2 = (v) => (Math.round(v * 100) / 100) + '%';
            const dis = (txt, k, lab, mn, mx, st, v, f) => ({ txt, key: k, sl: { label: lab, min: mn, max: mx, step: st, val: v, disp: f(v) } });
            const pm = { id: 'm' + Date.now() + 'fr', type: 'rate', on: true, loan: b.id, drop: Math.round(Math.max(0, (r0 - flr) * amt / Math.max(1, balFull)) * 100) / 100 };
            const card = mkPills('owe-bank', [
              { txt: 'Your ' + (b.name || 'loan') + ' costs ' + pc2(r0) + '. If family has ' }, dis(short(amt), 'fb-amt', 'how much they lend', 10000, balMax, 5000, amt, short),
              { txt: ' earning ' }, dis(pc2(fbr), 'fb-bank', 'what their savings earn at the bank', 0.5, Math.max(1, r0 - 0.5), 0.05, fbr, pc2),
              { txt: ', a loan to you at ' }, dis(pc2(flr), 'fb-rate', 'the rate they charge you', fbr, r0, 0.05, flr, pc2),
              { txt: ' beats the bank for both of you. You save about ' + money(youSave) + ' a year. They earn ' + money(themPre) + ' a year more before tax, about ' + money(themPost) + ' after tax at ' }, dis(Math.round(ftx) + '%', 'fb-tax', 'their tax rate on interest', 0, 47, 1, ftx, (v) => Math.round(v) + '%'), { txt: '.' }
            ], 'This does not avoid tax. Interest they charge you is taxed like bank interest, at their own rate, so more interest means more tax in dollars but more in their pocket too. The only way to pay no tax is an interest-free loan, and then they give up the income as well. Put it in writing.');
            ideas.push(Object.assign({ id: 'owe-bank', h: 'Ask family to be your bank', t: '', hasBtn2: youSave > 1, btn2: 'Try this in a what-if', onBtn2: () => this.askScen(short(amt) + ' from family at ' + pc2(flr), [pm], act.id) }, card));
          } else bi('owe-bank', 'Keep borrowing in the family', 'If a parent or relative has savings sitting at a bank, a loan to you at a rate in between what they earn and what a bank charges can win for both of you. Interest they charge you is taxed like bank interest, at their own rate. Put it in writing.');
          if (bankLoans[0]) { const bl = bankLoans[0], bal = Number(bl.bal) || 0, cut = tvk('rt-cut', 0.5, 0.1, 1.5), card = mkPills('owe-rate', [
              { txt: 'Banks often keep their best rates for new customers. Ring and ask for their best current rate, or ask a broker to compare. ' }, { txt: pc2b(cut), key: 'rt-cut', sl: { label: 'how much lower the rate is', min: 0.1, max: 1.5, step: 0.05, val: cut, disp: pc2b(cut) } },
              { txt: ' off ' + short(bal) + ' is about ' + money(bal * cut / 100) + ' a year, and about ' + short(bal * cut / 100 * 10) + ' over ten years.' }], '');
            ideas.push(Object.assign({ id: 'owe-rate', h: 'Ask your lender for a better rate', t: '', hasBtn2: true, btn2: 'Try this rate in a what-if', onBtn2: () => this.askScen('Loan rate ' + pc2b(cut) + ' lower', [{ id: 'm' + Date.now() + 'rt', type: 'rate', on: true, loan: bl.id, drop: cut }], act.id) }, card)); }
          if (famOpen.length) bi('owe-agree', 'Put the family loan in writing', famOpen.map((d) => d.name).join(' and ') + ' still ' + (famOpen.length === 1 ? 'has' : 'have') + ' agreement steps to tick. A signed agreement proves it is a loan, protects everyone and keeps the family on good terms. Open the interest button under the loan for the checklist.');
          { const pt = dl.filter((d) => loanType(d) === 'pi' && !isFamLoan(d) && (Number(d.bal) || 0) > 0 && (Number(d.rate) || 0) > 0 && (Number(d.pay) || 0) > 0).sort((a, b) => (Number(b.rate) || 0) - (Number(a.rate) || 0))[0];
            if (pt) {
              const v = clampTv('bxx', 200, 0, 2000), bal = Number(pt.bal) || 0, rt = Number(pt.rate) || 0, pm = Number(pt.pay) || 0, l0 = loanRun(bal, rt, pm, 0), l1 = loanRun(bal, rt, pm + v, 0), pmod = { id: 'm' + Date.now() + 'px', type: 'payx', on: true, amt: v };
              let eff = 'Drag to see what a little extra each month does to the ' + (pt.name || 'loan') + '.', pot = '';
              if (v > 0 && l1.n !== null) {
                const saved = Math.max(0, (l0.n === null ? l1.interest * 2 : l0.interest) - l1.interest);
                eff = l0.n === null ? 'Instead of never clearing, ' + (pt.name || 'the loan') + ' is paid off in ' + spanTxt(l1.n) + ' (' + monthYear(l1.n) + ').' : (pt.name || 'The loan') + ' is paid off ' + spanTxt(Math.max(0, l0.n - l1.n)) + ' sooner (' + monthYear(l1.n) + ' instead of ' + monthYear(l0.n) + '), with about ' + short(saved) + ' less interest.';
                try { const b0 = this.calc(sh, act, false, true), b1 = this.calc(sh, Object.assign({}, act, { mods: (act.mods || []).concat([pmod]) }), false, true), dv = (b1.have || 0) - (b0.have || 0); pot = ' In your plan, your pot at ' + act.retire + ' ' + (Math.abs(dv) < 500 ? 'barely changes' : dv > 0 ? 'is about ' + short(dv) + ' higher' : 'is about ' + short(-dv) + ' lower') + ', because the extra comes out of your take-home pay.'; } catch (e) { /* ignore */ }
              }
              ideas.push({ id: 'owe-extra', h: 'Small extra repayments, big difference', t: 'Even a modest extra monthly repayment can take years off a loan. Drag to try it on your ' + (pt.name || 'loan') + ' (the highest rate you are repaying).', hasSl: true, sid: 'tip-bxx', smin: 0, smax: 2000, sstep: 50, sval: v, sdisp: money(v) + ' a month extra', seff: eff + pot, hasBtn: v > 0, btn: 'Try it in a what-if', onBtn: () => this.askScen('Extra ' + money(v) + ' a month on loans', [pmod], act.id), onSl: (e) => this.setState({ tipVal: Object.assign({}, s.tipVal || {}, { bxx: Number(e.target.value) }) }) });
            } else bi('owe-extra', 'Small extra repayments, big difference', 'Even a modest extra monthly repayment can take years off a loan. Try the calculator icon on a loan to see the date and the interest it saves.'); }
        } else if (bs === 4) {
          bi('idea-business', 'Buy a job or a business?', 'A small business (a franchise or an established local one) can replace a salary and sometimes sell for a lump sum later. It carries more risk than property or shares, so ask for three years of tax returns and have an accountant look at them first.');
          bi('idea-etf', 'Boring beats clever', 'Low-cost diversified index funds (ETFs) are the usual way to grow money in shares without picking winners. Compare fees, and spread across countries and years rather than one big purchase.');
          bi('idea-use', 'Make the property you own work harder', 'A granny flat, a spare room or a subdivision can add income without a second purchase or a second set of buying costs. Check council rules first, and get advice on the tax side.');
          bi('idea-downsize', 'Keep the downsizer rule in mind', 'From 55, if you sell a home you have owned for ten years or more, you can put up to $300,000 each into super outside the usual caps. A reason to plan a move well before you need to.');
        } else if (bs === 5) {
          bi('leg-bdbn', 'Check your super death benefit nominations', 'Super does not follow your will. Without a valid nomination, the fund trustee decides who gets it. Check each fund, and renew any nomination that lapses (some expire after three years).');
          bi('leg-epoa', 'Set up powers of attorney and a guardian', 'An enduring power of attorney and an enduring guardian let someone you trust act if you cannot. It is much easier to do while you are well.');
          if (dl.some((d) => isFamLoan(d) && (Number(d.bal) || 0) > 0)) bi('leg-loan', 'Tell the will what happens to family loans', 'A loan from family is an asset of their estate. The will should say whether it is forgiven, collected, or counted in the split so other children are treated fairly. An unwritten promise is not enforceable.');
        } else if (bs === 6) {
          bi('cost-100', 'Every $100 a week is worth about $130,000', 'At the usual 4% draw-down, each $100 a week you stop spending in retirement means roughly $130,000 less you need in the pot. Cutting a cost is one of the strongest levers you have.');
          bi('cost-bills', 'Shop your bills once a year', 'Electricity, internet, insurance and health cover are the easiest savings. Use the government\'s Energy Made Easy site for power, and ask your insurer to price-match before you renew.');
          bi('cost-stmt', 'Check your real spending', 'Real spending usually beats memory. Upload a bank statement to find forgotten subscriptions and costs you have not planned for.');
        } else if (bs === 7) {
          bi('soon-ease', 'Ease down, do not stop', 'From 60, money taken out of super is tax-free, so part-time work plus a super income can bridge the years to the Age Pension. Ask your accountant how it works with your fund.');
          bi('soon-bucket', 'Build a bridge bucket', 'Keep two or three years of costs in cash or low-risk investments, so you never have to sell shares in a downturn just to pay the bills.');
          if (couple) bi('soon-stagger', 'Stagger it', 'The one who earns less can stop first while the higher earner carries on a few more years. Try it with the second retire-at age on the What-ifs step.');
        } else if (bs === 8) {
          bi('wi-bad', 'Always test the bad day', 'Add a market-crash what-if early in retirement. The first five years matter most, because selling shares low early does lasting damage.');
          bi('wi-stack', 'Stack ideas into one plan', 'A what-if can hold several changes. Combine a smaller cost list, part-time work and a family loan, then compare up to three plans side by side.');
        } else if (bs === 9) {
          bi('res-stress', 'Stress the result before you trust it', 'Check the date again with lower returns and higher inflation. A plan that still works on a rough day is a plan you can sleep on.');
          bi('res-review', 'Review it every year', 'Plans drift. Put a yearly "Someday review" in your calendar, for example each July after tax time, and update balances, loans and costs.');
        } else if (bs === 10) {
          bi('tax-june', 'Ask about 30 June', 'Super contributions must land in the fund by 30 June to count for that year. Ask about the concessional cap, income protection premiums and any deductible costs.');
          bi('tax-loans', 'Bring the loan agreements', 'If family lends you money or you lend to family, take the signed agreement, the interest paid and who declares it. That keeps the tax side clean.');
        }
        (OUT.tipsStep || []).forEach((tp, k) => { if (/^Pay .* down first/.test(tp.h)) return; ideas.push({ id: 'tip' + bs + '-' + k, h: tp.h, t: tp.t, hasSl: tp.hasSl, sid: tp.sid, smin: tp.smin, smax: tp.smax, sstep: tp.sstep, sval: tp.sval, sdisp: tp.sdisp, seff: tp.seff, onSl: tp.onSl, hasBtn: !!tp.btn, btn: tp.btn, onBtn: tp.onBtn, hasBtn2: !!tp.btn2, btn2: tp.btn2, onBtn2: tp.onBtn2 }); });
        OUT.bulbN = ideas.length; OUT.bulbOn = ideas.length > 0; OUT.bulbBtnDisp = ideas.length > 0 ? 'inline-flex' : 'none';
        const opn = OUT.bulbOn && s.bulbStep === s.step;
        OUT.bulbOpen = opn; OUT.bulbDisp = opn ? 'flex' : 'none'; OUT.bulbBg = opn ? '#FFE08A' : '#fff'; OUT.bulbCls = opn ? 'pri' : ''; OUT.bulbAria = (opn ? 'Hide the tips for this step' : 'Show ' + ideas.length + ' tips for this step');
        OUT.bulbTitle = ideas.length + (ideas.length === 1 ? ' tip' : ' tips') + ' for this step';
        OUT.onBulb = () => this.setState({ bulbStep: s.bulbStep === s.step ? 0 : s.step }, () => { if (s.bulbStep !== s.step) setTimeout(() => { try { const e = document.getElementById('sec-bulb'); if (e && e.scrollIntoView) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (x) { /* ignore */ } }, 60); });
        OUT.bulbRows = ideas.map((x) => ({ h: x.h, t: x.t, hasSl: !!x.hasSl, sid: x.sid || '', smin: x.smin || 0, smax: x.smax || 0, sstep: x.sstep || 1, sval: x.sval || 0, sdisp: x.sdisp || '', seff: x.seff || '', onSl: x.onSl || (() => {}), hasBtn: !!x.hasBtn, btn: x.btn || '', onBtn: x.onBtn || (() => {}), tDisp: x.hasPills ? 'none' : 'block', pDisp: x.hasPills ? 'block' : 'none', segs: x.segs || [], pSlDisp: x.pSl ? 'flex' : 'none', pId: x.pId || '', pLabel: x.pLabel || '', pMin: x.pMin || 0, pMax: x.pMax || 1, pStep: x.pStep || 1, pVal: x.pVal || 0, pValDisp: x.pDisp || '', onPSl: x.onPSl || (() => {}), onPReset: x.onPReset || (() => {}), note: x.note || '', noteDisp: x.note ? 'block' : 'none', btn2Disp: x.hasBtn2 ? 'inline-flex' : 'none', btn2: x.btn2 || '', onBtn2: x.onBtn2 || (() => {}), flags: this.flagBtns({ key: 'bi:' + x.id, src: 'idea', title: x.h, why: x.t.length > 150 ? x.t.slice(0, 147) + '...' : x.t, perMonth: 0 }, ['do', 'ask', 'decide']) }));
      } catch (e) { OUT.bulbN = 0; OUT.bulbOn = false; OUT.bulbRows = []; }
      OUT.actionList = [7, 3, 4, 6, 2].reduce((l, n) => l.concat(tips[n].slice(0, 1).map((t) => ({ h: t.h, t: t.t, goLabel: 'Open ' + STEPN[n] + ' →', onGo: () => this.goStep(n) }))), []).slice(0, 5);
      OUT.hasActions = OUT.actionList.length > 0;
    } catch (e) { OUT.ppTiles = []; OUT.ppNote = ''; OUT.tipsStep = []; OUT.hasTips = false; OUT.actionList = []; OUT.hasActions = false; }
    try { Object.assign(OUT, this.workVals(s)); } catch (e) { OUT.workOn = false; }
    try { Object.assign(OUT, this.stmVals(s)); } catch (e) { OUT.stmHas = false; OUT.stmMsgOn = false; OUT.stmBusy = false; }
    try { this.bankDecorate(OUT, s); } catch (e) {}
    try { Object.assign(OUT, this.playVals(s)); } catch (e) { OUT.pbCards = []; OUT.pbOpen = false; OUT.openPb = () => {}; }
    try { Object.assign(OUT, this.actVals(s, sh, r, act)); } catch (e) { Object.assign(OUT, { actHas: false, actNone: true, actN: 0, actDoneN: 0, actHead: '', actCutOn: false, actYrS: '', actRetS: '', actTiles: [], actLocked: '', actLockedOn: false, actMain: [], actMainOn: false, actAsk: [], actAskOn: false, actAskN: 0, actIdeas: [], actIdeasOn: false, actIdeasN: 0, actWhatIfOn: false, onActWhatIf: () => {}, hmActsOn: false, hmActsBig: '', hmActsSub: '' }); }
    try { Object.assign(OUT, this.acctVals(s)); } catch (e) { OUT.acctIdeas = []; OUT.acctTags = []; OUT.acctMsgOn = false; }
    OUT.showHome = !!s.home; OUT.homeAttr = s.home ? '1' : '0';
    OUT.openShowdown = () => this.setState({ srchOpen: false }, () => this.jump11('sec-propcmp'));
    OUT.jumpTo = (id) => () => { const el = document.getElementById(id); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
    OUT.goBoost = OUT.jumpTo('sec-boost'); OUT.goGrow = OUT.jumpTo('sec-grow'); OUT.goProp = OUT.jumpTo('sec-prop');
    OUT.addIdeaTop = () => { const el = () => document.getElementById('sec-ideas'); if (OUT.onAddDeal) OUT.onAddDeal(); setTimeout(() => { const e = el(); if (e && e.scrollIntoView) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 120); };
    try { Object.assign(OUT, this.growVals(s, sh, r, act)); } catch (e) { Object.assign(OUT, { grOn: false, grTiles: [] }); }
    try { Object.assign(OUT, this.storyVals(s, sh, r, act)); } catch (e) { Object.assign(OUT, { stOn: false, stScen: [], stPins: [], stPhases: [], stTiles: [], stChap: [], stHov: [], stGridY: [], stAxis: [], stHead: '', stSub: '', stGone: { x: '0', w: '0', on: false, tx: '0' }, stSel: { x: '0', cy: '0' }, stRead: { age: '', year: '', pot: '', potCol: '#1B2340', lines: [], ev: '', evOn: false, phase: '', linesOn: false }, stGoPath: () => {}, stGoLab: () => {} }); }
    try { Object.assign(OUT, this.propCmp(s, sh, act)); } catch (e) { Object.assign(OUT, { pcOn: false, pcRows: [], pcIn: [], pcHead: '', pcSub: '', pcNote: '', pcKey: '' }); }
    try { Object.assign(OUT, this.pathVals(s, sh, r, act, OUT)); } catch (e) { Object.assign(OUT, { pathOn: false, pathRows: [], pathHead: '', pathSub: '', pathHasProp: false, pathMoreOn: false, pathMoreTxt: '', onPathMore: () => {}, onShowdown: () => {} }); }
    try { Object.assign(OUT, this.boostVals(s, sh, r, act)); } catch (e) { Object.assign(OUT, { bsOn: false, bsCards: [], bsNotes: [], bsHasNotes: false }); }
    try { Object.assign(OUT, this.navVals(s, OUT)); } catch (e) { Object.assign(OUT, { stepNav: [], stepNavOn: false, stepTone: '#FFC83D' }); }
    OUT.jDropOn = true; OUT.actsCls = OUT.stepNavOn ? '' : 'lbl';
    try { Object.assign(OUT, this.docsVals(s, sh)); } catch (e) { Object.assign(OUT, { docRows: [], docHas: false, docEmpty: true, docAdd: [], docMissOn: false, docMiss: '', docLoans: [], docLoanOn: false, docLoanSum: '' }); }
    try { Object.assign(OUT, this.insVals(s, sh)); } catch (e) { Object.assign(OUT, { insRows: [], insHas: false, insEmpty: true, insCards: [], insPrem: '', insPremOn: false, insAdd: [] }); }
    try { Object.assign(OUT, this.homeVals(s, sh, r, act, shB, OUT)); } catch (e) { Object.assign(OUT, { homeTabs: [], homeA: true, homeB: false, hmWho: '', hmWhoOn: false, roadName: '', roadLegend: [], roadLegOn: false, roadLanes: [], roadHas: false, roadPlans: [], roadPlansOn: false, hmChipsHave: [], hmChipsMonth: [], hmChipsOwe: [], hmChipsLeave: [], hmNext: [], hmNextOn: false, hmNextSum: '', hmNextChips: [], rmEvents: [], rmEventsOn: false, rmStrip: [], rmBars: [], rmChips: [], rmHas: false }); }
    OUT.openHome = () => this.setState({ home: !s.home, showBackup: false }, () => { try { window.scrollTo({ top: 0, behavior: 'smooth' }); } catch (x) {} });
    OUT.hmGo1 = () => this.goStep(1); OUT.hmGo2 = () => this.goStep(2); OUT.hmGo3 = () => this.goStep(3); OUT.hmGo5 = () => this.goStep(5); OUT.hmGo6 = () => this.goStep(6); OUT.hmGo9 = () => this.goStep(9);
    try {
      const sh9 = sh, hp9 = sh9.holdings || [], sk9 = (k) => hp9.filter((h) => h.kind === k).reduce((t, h) => t + (Number(h.bal) || 0), 0);
      const pot9 = hp9.length ? sk9('super') + sk9('shares') + sk9('cash') : (Number(sh9.sup) || 0) + (Number(sh9.shares) || 0) + (Number(sh9.cash) || 0);
      const dl9 = sh9.debts || [], oP9 = sh9.hasProp ? (Array.isArray(sh9.props) ? sh9.props : [{ pv: sh9.pv, loan: sh9.loan }]) : [];
      const owe9 = dl9.reduce((t, d) => t + oweBal(d), 0) + oP9.reduce((t, p) => t + Math.min(Number(p.loan) || 0, Number(p.pv) || 0), 0);
      const pp9 = this.propPos(sh9), inh9 = (sh9.inherit || []).reduce((t, i) => t + (Number(i.amount) || 0) / Math.max(1, Number(i.split) || 1) * (Number(i.sure) || 0) / 100, 0);
      const cn9 = (r && r.cf && r.cf.spendAt ? r.cf.spendAt(0) : 0) || (sh9.costs || []).reduce((t, c) => t + (Number(c.now) || 0), 0), sf = (n) => n >= 1e6 ? '$' + (n / 1e6).toFixed(2) + 'm' : n >= 1e4 ? '$' + Math.round(n / 1000) + 'k' : n >= 1000 ? '$' + (n / 1000).toFixed(1) + 'k' : '$' + Math.round(n);
      const M9 = { 1: sh9.who === 'couple' && Number(act.retireB) > 0 ? act.retire + ' & ' + act.retireB : 'Age ' + act.retire, 2: pot9 > 0 ? sf(pot9) : '', 3: owe9 > 0 ? sf(owe9) : 'Debt free', 4: (() => { let dE = []; try { dE = this.withMods(sh9, act).deals || []; } catch (e) { dE = []; } const cd = dE.filter((d) => d.on); if (cd.length) return 'Buy ' + sf(cd.reduce((t, d) => t + (Number(d.price) || 0), 0)); if (dE.length) return dE.length + (dE.length === 1 ? ' idea' : ' ideas'); return (pp9.homeEq + pp9.propEq) > 0 ? sf(pp9.homeEq + pp9.propEq) : ''; })(), 5: inh9 > 0 ? sf(inh9) : '', 6: cn9 > 0 ? sf(cn9) + '/mo' : '', 8: this.state.scenarios.length + (this.state.scenarios.length === 1 ? ' plan' : ' plans'), 9: OUT.pct !== undefined && OUT.pct !== '' ? OUT.pct + '%' : '', 10: OUT.acctTotal ? OUT.acctTotal + ' ideas' : '' };
      const costsMode = sh9.mode === 'costs';
      M9[11] = 'Ranked';
      M9[7] = (() => { const dn = sh9.ideasDone || {}, n = Object.keys(dn).filter((k) => dn[k]).length; return n > 0 ? n + ' done' : 'To do'; })();
      (OUT.wizSteps || []).forEach((w) => { w.met = costsMode ? (w.sn === 1 ? 'Age ' + sh9.age : w.sn === 6 ? (M9[6] || '\u2013') : '\u2013') : (M9[w.sn] || '\u2013'); });
    } catch (e) { /* metrics are optional */ }
    // Chapters, the ring header and the map of every step
    try {
      const WSt = OUT.wizSteps || [], curW = WSt.find((w) => w.cur === 'step') || WSt[0];
      const HUBDEF = [{ n: 'Basics', ico: 'flag', c: '#FFC83D', steps: [1, 2, 3] }, { n: 'Money', ico: 'wallet', c: '#7ED9B5', steps: [4, 6] }, { n: 'Explore', ico: 'bolt', c: '#C9B6FF', steps: [7, 8] }, { n: 'Answer', ico: 'trophy', c: '#FF9E8F', steps: [9, 11] }, { n: 'Share', ico: 'brief', c: '#8FC8FF', steps: [10, 5] }];
      const SIC = { 1: 'flag', 2: 'db', 3: 'card', 4: 'home', 5: 'heart', 6: 'receipt', 7: 'bolt', 8: 'sliders', 9: 'trophy', 10: 'brief', 11: 'compass' };
      const TN = ['#FFC83D', '#7ED9B5', '#FF9E8F', '#8FC8FF', '#FFB6D5', '#FFB45E', '#C9B6FF', '#9AD1F5', '#B8E986', '#E3DCC8', '#FFD27A'];
      const hubs = HUBDEF.map((h) => Object.assign({}, h, { ws: WSt.filter((w) => h.steps.indexOf(w.sn) >= 0) })).filter((h) => h.ws.length);
      const hi = Math.max(0, hubs.findIndex((h) => h.ws.indexOf(curW) >= 0)), curHub = hubs[hi] || hubs[0], pos = WSt.indexOf(curW), CIRC = 2 * Math.PI * 19;
      const mOpen = !!s.mapOpen && !!curW;
      Object.assign(OUT, {
        cRingCirc: String(Math.round(CIRC * 100) / 100), cRingOff: String(Math.round(CIRC * (1 - (pos + 1) / Math.max(1, WSt.length)) * 100) / 100), cRingTxt: (pos + 1) + '/' + WSt.length,
        cTitle: curW ? curW.label : '', cMet: curW ? ((curW.met && curW.met !== '\u2013' ? curW.met + ' \u00B7 ' : '') + curHub.n) : '', cMapAria: curW ? 'Open the map of all steps. You are on step ' + (pos + 1) + ' of ' + WSt.length + ', ' + curW.label + '.' : 'Open the map',
        mapOpen: mOpen, mapOpenAttr: mOpen ? 'true' : 'false', toggleMap: () => this.setState({ mapOpen: !s.mapOpen }), closeMap: () => this.setState({ mapOpen: false }),
        cStepsOn: !!curHub && curHub.ws.length > 1, cSteps: curHub ? curHub.ws.map((w, k) => ({ i: String(k), label: w.label, ico: SIC[w.sn], c: TN[w.sn - 1], aria: w === curW ? 'true' : 'false', tip: w.tip, onClick: w.go })) : [],
        dockOn: false,
        ...(() => { const sn = curW ? curW.sn : 0, stmN = !!(s.stm && s.stm.txns && s.stm.txns.length), A = [];
          const stm = () => { const el = document.getElementById('stm-file'); if (el) el.click(); };
          if (sn === 1) { A.push({ ico: 'sliders', lbl: 'Setup', aria: 'Setup: ' + (OUT.aboutLine || 'change your details'), go: () => OUT.onEditAbout && OUT.onEditAbout() }); A.push({ ico: 'compass', lbl: 'Tour', aria: 'Replay the welcome tour', go: () => OUT.onReplayWelcome && OUT.onReplayWelcome() }); }
          if (sn === 3) { A.push({ ico: 'upload', lbl: 'Statements', aria: 'Upload bank statements', go: stm }); A.push({ ico: 'plus', lbl: 'Add loan', aria: 'Add a loan', go: () => OUT.addDebt && OUT.addDebt() }); }
          if (sn === 4) { A.push({ ico: 'plus', lbl: 'New idea', aria: 'New purchase idea', cls: 'pri', go: () => OUT.addIdeaTop && OUT.addIdeaTop() }); A.push({ ico: 'scale', lbl: 'Showdown', aria: 'Property showdown', cls: 'alt', go: () => OUT.openShowdown && OUT.openShowdown() }); }
          if (sn === 6) { A.push({ ico: 'upload', lbl: 'Statements', aria: 'Upload bank statements', go: stm }); if (stmN) A.push({ ico: 'filesearch', lbl: 'Review', aria: 'Review what we found in your statements', cls: s.bankOpen ? 'pri' : '', go: () => this.setState({ bankOpen: true }) }); }
          return { stepActs: A.map((x) => Object.assign({ cls: '' }, x)), actsOn: A.length > 0 }; })(),
        jCols: String(Math.max(1, hubs.reduce((a, h) => a + h.ws.length, 0))), jChap: hubs.map((h) => ({ name: h.n, span: String(h.ws.length), c: h.c })),
        jTrack: (() => { const flat = [], hc = new Map(); hubs.forEach((h) => h.ws.forEach((w) => { flat.push(w); hc.set(w, h); })); const fp = flat.indexOf(curW); return flat.map((w, k) => { const met = w.met && w.met !== '\u2013' ? w.met : ''; return { label: w.label, met: k === fp ? met : '', ico: SIC[w.sn], c: hc.get(w).c, aria: k === fp ? 'step' : 'false', cls: (k === fp ? 'cur ' : '') + (k < fp ? 'done ' : '') + (k === 0 ? 'first ' : '') + (k === flat.length - 1 ? 'last' : ''), tip: 'Step ' + (WSt.indexOf(w) + 1) + ': ' + w.label + (met ? ' \u00B7 ' + met : '') + ' (' + hc.get(w).n + ')', onClick: w.go }; }); })(), cBlob: 'left:calc(' + ((hi + 0.5) * 100 / Math.max(1, hubs.length)) + '% - 18px)',
        cHubs: hubs.map((h, k) => ({ n: h.n, ico: h.ico, c: h.c, sel: k === hi ? 'true' : 'false', tip: h.n + ': ' + h.ws.map((w) => w.label).join(', '), go: () => { if (k !== hi) h.ws[0].go(); } })),
        cMap: (() => { let n = 0; const out = []; hubs.forEach((h) => { out.push({ isHead: true, isRow: false, label: h.n, ico: h.ico, c: h.c }); h.ws.forEach((w) => { out.push({ isHead: false, isRow: true, i: String(n++), label: (WSt.indexOf(w) + 1) + '. ' + w.label, tip: 'Step ' + (WSt.indexOf(w) + 1) + ': ' + w.label, sub: (w.met && w.met !== '\u2013' ? w.met : '') || w.tip, ico: SIC[w.sn], c: TN[w.sn - 1], cls: (w === curW ? 'cur ' : '') + (w.done ? 'done' : ''), go: () => { this.setState({ mapOpen: false }); w.go(); } }); }); }); return out; })()
      });
    } catch (e) { /* header is optional */ }
    OUT.jDropOn = true; OUT.actsCls = OUT.stepNavOn ? '' : 'lbl';
    try {
      const hp8 = sh.holdings || [], sk8 = (k) => hp8.filter((h) => h.kind === k).reduce((t, h) => t + (Number(h.bal) || 0), 0);
      const today = Math.max(0, hp8.length ? sk8('super') + sk8('shares') + sk8('cash') : (Number(sh.sup) || 0) + (Number(sh.shares) || 0) + (Number(sh.cash) || 0));
      const need = Math.max(1, Number(needA) || 1), hv = Math.max(0, Number(have) || 0), scale = Math.max(need, hv, today, 1);
      const tD = Math.min(today, hv), bD = Math.max(0, hv - tD), shD = Math.max(0, need - hv);
      const w = (n) => (n / scale * 100).toFixed(2) + '%';
      OUT.barToday = w(tD); OUT.barBuild = w(bD); OUT.barShort = w(shD); OUT.barNeedAt = (need / scale * 100).toFixed(2) + '%';
      OUT.barTodayS = short(today); OUT.barBuildS = short(bD); OUT.barShortS = short(shD); OUT.barHasShort = shD > 1000; OUT.barHasBuild = bD > 1000;
      OUT.barTodayPct = Math.min(100, Math.round(today / need * 100));
      OUT.barLine = today >= need ? 'You already have the pot you need.' : 'Today you have ' + short(today) + ', which is ' + Math.min(100, Math.round(today / need * 100)) + '% of the ' + short(need) + ' you need at ' + ra + '. ' + (hv >= need ? 'Your plan builds the other ' + short(need - today) + ' by then.' : 'Your plan builds ' + short(Math.max(0, hv - today)) + ' more, which is still ' + short(need - hv) + ' short.');
    } catch (e) { OUT.barToday = '0%'; OUT.barBuild = '0%'; OUT.barShort = '0%'; OUT.barNeedAt = '100%'; OUT.barTodayS = ''; OUT.barBuildS = ''; OUT.barShortS = ''; OUT.barHasShort = false; OUT.barHasBuild = false; OUT.barLine = ''; OUT.barTodayPct = 0; }
    try {
      const mo9 = (n) => '$' + Math.round(Number(n) || 0).toLocaleString('en-AU'), isB = baseSc.id === act.id;
      const TN = { cosy: 'Cosy', comfy: 'Comfy', fancy: 'Fancy', mine: 'My numbers' }, RN = { cautious: 'Cautious', balanced: 'Balanced', bold: 'Bold' };
      const ST = { chg: ['Changed', '#FFE08A', '#1B2340'], same: ['Same as baseline', '#EAF2FF', '#2B5FA8'], off: ['Not chosen', '#F1ECDD', '#6B7391'], on: ['Chosen', '#E1F5EA', '#157A55'], set: ['Set', '#E1F5EA', '#157A55'], offm: ['Switched off', '#F1ECDD', '#6B7391'] };
      const L = [], head = (t, sub) => L.push({ isHead: true, isRow: false, title: t, sub: sub || '' });
      const row = (label, val, base, st) => L.push({ isHead: false, isRow: true, label, val, base: base === undefined || base === null ? '' : base, stTxt: ST[st][0], stBg: ST[st][1], stFg: ST[st][2] });
      const cmpRow = (label, a, b, f, isOff) => { const same = String(a) === String(b); row(label, f(a), f(b), !isB && !same ? 'chg' : isOff(a) ? 'off' : isB ? 'on' : 'same'); };
      head('THIS PLAN’S SETTINGS', isB ? 'This is your baseline' : 'Compared with your baseline');
      cmpRow('Retire at', act.retire, baseSc.retire, (v) => 'Age ' + v, () => false);
      cmpRow('Weekly spending level', act.tier, baseSc.tier, (v) => TN[v] || v, () => false);
      cmpRow('Extra put away each week', Number(act.extra) || 0, Number(baseSc.extra) || 0, (v) => v > 0 ? mo9(v) : 'None', (v) => !(v > 0));
      cmpRow('Investment risk', act.risk, baseSc.risk, (v) => RN[v] || v, () => false);
      cmpRow('Sell your home at retirement', !!act.sell, !!baseSc.sell, (v) => v ? 'Yes' : 'No', (v) => !v);
      cmpRow('Trim nice-to-haves', Number(act.trimNice) || 0, Number(baseSc.trimNice) || 0, (v) => v > 0 ? v + '%' : 'None', (v) => !(v > 0));
      cmpRow('Trim must-haves', Number(act.trimMust) || 0, Number(baseSc.trimMust) || 0, (v) => v > 0 ? v + '%' : 'None', (v) => !(v > 0));
      cmpRow('Extra on your loans each month', Number(act.payExtra) || 0, Number(baseSc.payExtra) || 0, (v) => v > 0 ? mo9(v) : 'None', (v) => !(v > 0));
      head('CHANGES YOU ADDED TO THIS PLAN', modCards.length ? modCards.length + (modCards.length === 1 ? ' change' : ' changes') : 'None yet');
      if (modCards.length) modCards.forEach((c) => row(c.title || 'Change', c.summary || '', '', c.on ? 'on' : 'offm')); else row('Nothing added', 'This plan follows the baseline exactly.', '', 'off');
      const used = {}; (act.mods || []).forEach((m) => { used[m.type === 'deal' || m.type === 'prop' ? 'prop' : m.type] = true; });
      const AV = [['inh', 'Inheritance', 'Leave an inheritance out, or change when it arrives'], ['cost', 'Cost change', 'Make a group or a single cost cheaper or dearer'], ['move', 'Move or downsize', 'Sell your home and buy a cheaper one'], ['prop', 'Investment property', 'Buy one, or take your property out of the plan'], ['work', 'Part-time or shorter week', 'Work 3 or 4 days a week for a few years'], ['spend', 'Extra spend', 'Add a trip, a car or any other big cost'], ['rate', 'Cheaper loan rate', 'See what a lower interest rate does'], ['famloan', 'Borrow from family', 'Swap some bank debt for a cheaper family loan'], ['super', 'Extra super', 'Put more into super each year'], ['trim', 'Trim costs', 'Cut nice-to-haves or must-haves by a percentage']];
      const un = AV.filter((x) => !used[x[0]]);
      head('CHANGES YOU COULD ADD', un.length ? un.length + ' not used in this plan' : 'You have used every kind');
      un.forEach((x) => row(x[1], x[2], '', 'off'));
      if (!isB) {
        const ov = act.ov || {}, ks = Object.keys(ov), KN = { inherit: 'Inheritances', costs: 'Your costs list', debts: 'Your loans', holdings: 'Accounts and balances', assets: 'Things you own', deals: 'Property purchase ideas', props: 'Investment properties you own', hasProp: 'Own an investment property', salary: 'Salary', salary2: 'Partner salary', sup: 'Super', supB: 'Partner super', shares: 'Shares', cash: 'Cash', bank: 'Interest on cash', inf: 'Inflation', drift: 'Spending drift', homeLoans: 'Loans on your home', legacy: 'Home and estate', care: 'Aged care', takeMe: 'Take-home pay', takeB: 'Partner take-home pay', takeHome: 'Take-home pay' };
        const fv = (v) => Array.isArray(v) ? v.length + (v.length === 1 ? ' item' : ' items') : (v && typeof v === 'object') ? 'Edited' : typeof v === 'number' ? (Math.abs(v) >= 1000 ? mo9(v) : String(v)) : String(v);
        head('EDITED INSIDE THIS PLAN ONLY', ks.length ? 'Your baseline is untouched' : 'Nothing edited');
        if (ks.length) ks.forEach((k) => row(KN[k] || k, fv(ov[k]), fv((baseSc.ov && baseSc.ov[k] !== undefined) ? baseSc.ov[k] : (this.state.bsh || this.state.sh)[k]), 'chg')); else row('No separate edits', 'Costs, loans, accounts and inheritances all follow the baseline.', '', 'same');
      }
      const GA = this.state.bsh || this.state.sh, cpl = GA.who === 'couple', lg = GA.legacy || {}, CARE = { home: 'Care at home', facility: 'Aged care home', none: 'No aged care' };
      head('SETTINGS SHARED BY EVERY PLAN', 'Changing these changes your baseline');
      row('Planning mode', GA.mode === 'costs' ? 'Just managing costs' : GA.mode === 'retired' ? 'Already retired' : 'Planning retirement', '', 'set');
      row('People', cpl ? (GA.nameA || 'You') + ' (' + GA.age + ') and ' + (GA.nameB || 'Spouse') + ' (' + GA.age2 + ')' : (GA.nameA || 'You') + ' (' + GA.age + ')', '', 'set');
      row('Interest on cash', (Number(GA.bank) || 0) + '% a year', '', (Number(GA.bank) || 0) > 0 ? 'set' : 'off');
      row('Inflation', (Number(GA.inf) || 0) + '% a year', '', 'set');
      row('Spending drift in retirement', (Number(GA.drift) || 0) + '% a year', '', (Number(GA.drift) || 0) !== 0 ? 'set' : 'off');
      row('Aged care', GA.care && GA.care !== 'none' ? (CARE[GA.care] || GA.care) + ' from ' + GA.careAge + (GA.care === 'facility' ? ' for ' + GA.careYears + ' years' : '') : 'Not included', '', GA.care && GA.care !== 'none' ? 'set' : 'off');
      if (cpl && GA.careB && GA.careB !== 'none') row('Aged care (second person)', (CARE[GA.careB] || GA.careB) + ' from ' + GA.careAgeB + (GA.careB === 'facility' ? ' for ' + GA.careYearsB + ' years' : ''), '', 'set');
      row('Crash test', GA.crashOn ? GA.crashPct + '% fall in ' + (GA.crashYear ? 'year ' + GA.crashYear : 'the first year') : 'Off', '', GA.crashOn ? 'set' : 'off');
      row('Home growth above inflation', (Number(lg.homeG) || 0) + '% a year', '', 'set');
      row('Children and estate', (lg.kids || []).length ? (lg.kids || []).length + ' beneficiaries, ' + (Number(lg.taxPct) || 0) + '% of the estate kept after tax and costs' : 'No beneficiaries added', '', (lg.kids || []).length ? 'set' : 'off');
      row('Expected inheritances', (GA.inherit || []).length ? (GA.inherit || []).length + (GA.inherit.length === 1 ? ' counted' : ' counted') : 'None entered', '', (GA.inherit || []).length ? 'set' : 'off');
      row('Property you own', GA.hasProp ? 'Yes, in your plan' : 'None entered', '', GA.hasProp ? 'set' : 'off');
      row('Property purchase ideas', (GA.deals || []).length ? (GA.deals || []).length + ((GA.deals || []).length === 1 ? ' idea' : ' ideas') : 'None', '', (GA.deals || []).length ? 'set' : 'off');
      OUT.ledRows = L; OUT.ledName = act.name || 'your plan'; OUT.ledIsBase = isB;
    } catch (e) { OUT.ledRows = []; OUT.ledName = ''; OUT.ledIsBase = true; }
        try {
      const isB2 = baseSc.id === act.id, ov2 = isB2 ? {} : (act.ov || {}), has = (k) => Object.prototype.hasOwnProperty.call(ov2, k), BT2 = this.state.bsh || this.state.sh;
      const jd = (a, b) => JSON.stringify(a) !== JSON.stringify(b), anyK = (ks) => ks.some(has) ? 'chgs' : '';
      const lgD = has('legacy') ? Object.keys(Object.assign({}, ov2.legacy, BT2.legacy || {})).filter((k) => jd((ov2.legacy || {})[k], (BT2.legacy || {})[k])) : [];
      const lgHome = lgD.some((k) => k === 'homeV' || k === 'homeG'), lgOther = lgD.some((k) => k !== 'homeV' && k !== 'homeG');
      OUT.chgOwn = (anyK(['holdings', 'assets', 'props', 'hasProp', 'homeLoans', 'sup', 'supB', 'shares', 'cash']) || (lgHome ? 'chgs' : ''));
      OUT.chgOwe = anyK(['debts']); OUT.chgProp = anyK(['deals', 'props', 'hasProp']); OUT.chgCosts = anyK(['costs']); OUT.chgSbs = anyK(['salary', 'salary2', 'takeMe', 'takeB', 'takeHome']); OUT.chgInh = anyK(['inherit']); OUT.chgLeg = lgOther ? 'chgs' : '';
      OUT.scSelCls = isB2 ? '' : 'scpulse';
      const byId = (arr) => { const m = {}; (arr || []).forEach((x) => { m[x.id] = x; }); return m; };
      const cm = byId(BT2.costs), cur = byId(sh.costs);
      (OUT.costGroups || []).forEach((g) => (g.rows || []).forEach((r) => { r.chgCls = has('costs') && cur[r.cid] && jd(cur[r.cid], cm[r.cid]) ? 'chgp' : ''; }));
      const dm = byId(BT2.debts); (OUT.debtRows || []).forEach((r, i) => { const d = (sh.debts || [])[i]; r.chgCls = has('debts') && d && jd(d, dm[d.id]) ? 'chgp' : ''; });
      const im = byId(BT2.inherit); (OUT.inhRows || []).forEach((r, i) => { const d = (sh.inherit || [])[i]; r.chgCls = has('inherit') && d && jd(d, im[d.id]) ? 'chgp' : ''; });
      const am = byId(BT2.assets); (OUT.assetRows || []).forEach((r, i) => { const d = (sh.assets || [])[i]; r.chgCls = has('assets') && d && jd(d, am[d.id]) ? 'chgp' : ''; });
      // property ideas, owned properties and legacy recipients
      const dmods = {}, pmods = []; (isB2 ? [] : (act.mods || [])).forEach((m) => { if (m && m.on !== false && m.type === 'deal') dmods[m.dealId] = true; else if (m && m.on !== false && m.type === 'prop') pmods.push(m); });
      const bdl = byId(BT2.deals), bpr = byId(BT2.props), nDm = Object.keys(dmods).length;
      if (nDm || pmods.length) OUT.chgProp = 'chgs';
      const dls = Array.isArray(sh.deals) ? sh.deals : [];
      (OUT.dealChips || []).forEach((o, i) => { const x = dls[i]; if (!x || isB2) { o.chgCls = ''; return; } o.chgCls = (dmods[x.id] || (has('deals') && (!bdl[x.id] || jd(x, bdl[x.id])))) ? 'chgp' : ''; if (dmods[x.id] && !x.on) o.label = x.name + ' (bought in this what-if)'; });
      const dsel2 = dls.find((x) => x.id === s.dealSel) || dls[0] || null;
      if (dsel2 && !isB2) { const bd = bdl[dsel2.id]; ['dealA', 'dealB', 'dealC', 'dealD', 'dealE'].forEach((k) => (OUT[k] || []).forEach((sl) => { const f = String(sl.key || '').replace(/^d_/, ''); sl.chgCls = (has('deals') && bd && jd(dsel2[f], bd[f])) ? 'chgp' : ''; })); }
      const pl2 = Array.isArray(sh.props) ? sh.props : [];
      (OUT.propRows || []).forEach((r, i) => { const x = pl2[i]; r.chgCls = (!isB2 && x && has('props') && (!bpr[x.id] || jd(x, bpr[x.id]))) ? 'chgp' : ''; });
      const bk = byId((BT2.legacy || {}).kids), lk = (sh.legacy && Array.isArray(sh.legacy.kids)) ? sh.legacy.kids : [];
      (OUT.legKids || []).forEach((r, i) => { const x = lk[i]; r.chgCls = (!isB2 && x && has('legacy') && (!bk[x.id] || jd(x, bk[x.id]))) ? 'chgp' : ''; });
    } catch (e) { OUT.chgOwn = OUT.chgOwe = OUT.chgProp = OUT.chgCosts = OUT.chgSbs = OUT.chgInh = OUT.chgLeg = OUT.scSelCls = ''; }
    return OUT;
  }
}
