// Reine Logik (kein DOM): CSV einlesen, kategorisieren, Monat auswerten. Wird von index.html und test.js genutzt.

// kind: aus = Ausgabe, ein = Einnahme, inv = Investiert, neutral = zählt nicht (eigenes Geld verschoben)
const CATEGORIES = {
  'Lebensmittel': 'aus', 'Essen & Trinken': 'aus', 'Unterhaltung': 'aus', 'Abos': 'aus',
  'Shopping': 'aus', 'Mobilität': 'aus', 'Wohnen': 'aus', 'Gesundheit': 'aus',
  'Gebühren': 'aus', 'Sonstiges': 'aus',
  'Gehalt': 'ein', 'Zinsen & Prämien': 'ein', 'Sonstige Einnahmen': 'ein',
  'Investieren': 'inv',
  'Umbuchung': 'neutral', 'Bargeldabhebung': 'neutral',
};

// Händlername-Stichwörter, vor dem MCC geprüft (Reihenfolge zählt: "AMAZON PRIM" vor "AMAZON")
const KEYWORDS = [
  ['Abos', /NETFLIX|SPOTIFY|DISNEY|AMAZON PRIM|APPLE\.COM\/BILL|YOUTUBE|DAZN|\bSKY\b|AUDIBLE|CHATGPT|OPENAI/],
  ['Lebensmittel', /REWE|EDEKA|ALDI|LIDL|NETTO|PENNY|KAUFLAND|NORMA|TEGUT|GLOBUS|BÄCKER|BAECKER|BACKWAREN/],
  ['Essen & Trinken', /MCDONALD|BURGER KING|LIEFERANDO|WOLT|STARBUCKS|SUBWAY|KFC|DOMINO/],
  ['Mobilität', /DB VERTRIEB|DEUTSCHE BAHN|\bARAL\b|\bSHELL\b|\bESSO\b|\bJET\b|TOTALENERGIES|\bUBER\b|\bBOLT\b|FLIXBUS|PARKHAUS|TANKSTELLE/],
  ['Gesundheit', /APOTHEKE/],
  ['Shopping', /AMAZON|ZALANDO|IKEA|MEDIAMARKT|SATURN|H&M|PRIMARK|OTTO\b|ROSSMANN|\bDM\b/],
  ['Wohnen', /MIETE|STADTWERKE|STROM|VODAFONE|TELEKOM|O2\b|1&1/],
];

// MCC = Händlerkategorie-Code der Kartenzahlung (nur Trade Republic liefert ihn)
function mccCategory(mcc) {
  const m = Number(mcc);
  if (!m) return null;
  if ([5411, 5422, 5441, 5451, 5462, 5499].includes(m)) return 'Lebensmittel';
  if (m >= 5811 && m <= 5814) return 'Essen & Trinken';
  if ([4899, 5968].includes(m)) return 'Abos';
  if ([5815, 5816, 5817, 5818, 7832, 7841, 7922, 7929, 5945].includes(m) || (m >= 7991 && m <= 7999)) return 'Unterhaltung';
  if ((m >= 4000 && m <= 4799) || [4784, 5172, 5541, 5542, 5552, 7511, 7512, 7523, 7538].includes(m)) return 'Mobilität';
  if (m === 5912 || m === 5122 || (m >= 8000 && m <= 8099)) return 'Gesundheit';
  if ([6010, 6011].includes(m)) return 'Bargeldabhebung';
  if ([4812, 4814, 4900, 6513].includes(m)) return 'Wohnen';
  if (m >= 5000 && m <= 5999) return 'Shopping';
  return null;
}

// Schlüssel, unter dem gelernte Kategorien pro Händler gespeichert werden
function merchantKey(tx) {
  return (tx.name || tx.text || '').toUpperCase().replace(/\s+/g, ' ').trim();
}

function autoCategory(tx, ownIbans) {
  const hay = `${tx.name} ${tx.text}`.toUpperCase();
  if (tx.src === 'tr') {
    if (/^(BUY|SELL)$/.test(tx.type) || tx.trCategory === 'TRADING') return 'Investieren';
    if (tx.type === 'INTEREST_PAYMENT') return 'Zinsen & Prämien';
    if (/SAVEBACK|REFERRAL|BENEFITS/.test(tx.type)) return 'Zinsen & Prämien';
    if (/^TRANSFER/.test(tx.type) && tx.iban && ownIbans.includes(tx.iban)) return 'Umbuchung';
  }
  if (tx.src === 'sk') {
    if (tx.bic === 'TRBKDEBBXXX') return 'Umbuchung'; // Gegenkonto ist Trade Republic
    if (tx.iban && ownIbans.includes(tx.iban)) return 'Umbuchung';
  }
  // Gehalt: Stichwort in Buchungstext, Name oder Verwendungszweck, nur bei Gutschriften, bei beiden Banken
  if (tx.cents > 0 && /LOHN(?!STEUER)|GEHALT|BEZÜGE|BEZUEGE|ENTGELTABRECHNUNG/.test(`${hay} ${(tx.bookingText || '').toUpperCase()}`)) return 'Gehalt';
  if (tx.src === 'sk') {
    const bt = tx.bookingText.toUpperCase();
    if (/WERTPAPIER/.test(bt)) return 'Investieren';
    if (/ENTGELT|ABSCHLUSS/.test(bt)) return 'Gebühren';
    if (/BARGELD|GAA|GELDAUTOMAT/.test(bt)) return 'Bargeldabhebung';
    if (/ZINS/.test(bt) && tx.cents > 0) return 'Zinsen & Prämien';
  }
  for (const [cat, re] of KEYWORDS) if (re.test(hay)) return cat;
  return mccCategory(tx.mcc) || (tx.cents > 0 ? 'Sonstige Einnahmen' : 'Sonstiges');
}

// Reihenfolge: einzeln gesetzt > für Händler gelernt > automatisch
function categoryOf(tx, data) {
  return tx.cat || data.rules[merchantKey(tx)] || autoCategory(tx, data.ownIbans);
}

// --- CSV ---

function parseCsv(text) {
  text = text.replace(/^﻿/, '');
  const firstLine = text.slice(0, text.indexOf('\n') >>> 0);
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === sep) { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  const header = rows.shift() || [];
  return rows.filter(r => r.some(v => v.trim())).map(r => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] || '').trim()])));
}

// "-1.234,56" -> -123456 Cent
function deCents(s) {
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(n) || s === '') throw new Error(`Betrag nicht lesbar: "${s}"`);
  return Math.round(n * 100);
}

// Sparkasse "übergreifende Umsatzsuche" schreibt Cent ohne Komma ("-1250" = -12,50 €), der normale Export "-12,50"
// shortcut: Ganzzahl ohne Komma gilt immer als Cent; falls ein Export mal ganze Euro ohne Komma liefert, hier unterscheiden
function skCents(s) {
  if (/^-?\d+$/.test(s)) return Number(s);
  return deCents(s);
}

// "08.12.26" oder "08.12.2026" -> "2026-12-08"
function deDate(s) {
  const m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (!m) throw new Error(`Datum nicht lesbar: "${s}"`);
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function parseSparkasse(rows) {
  const seen = {};
  return rows
    .filter(r => !/vorgemerkt/i.test(r['Info'] || '')) // vorgemerkte Umsätze kommen später nochmal als gebucht
    .map(r => {
      const tx = {
        src: 'sk',
        date: deDate(r['Buchungstag']),
        cents: skCents(r['Betrag']),
        name: r['Beguenstigter/Zahlungspflichtiger'] || '',
        text: r['Verwendungszweck'] || '',
        bookingText: r['Buchungstext'] || '',
        iban: (r['Kontonummer/IBAN'] || '').replace(/\s/g, ''),
        bic: r['BIC (SWIFT-Code)'] || '',
        account: (r['Auftragskonto'] || '').replace(/\s/g, ''),
      };
      if (!tx.name) tx.name = tx.bookingText;
      // Keine Buchungs-ID im Export: Inhalt + laufende Nummer bei identischen Zeilen (zwei gleiche Kaffees am selben Tag)
      const base = ['sk', tx.account, tx.date, tx.cents, tx.name, tx.text].join('|');
      seen[base] = (seen[base] || 0) + 1;
      tx.id = base + '#' + seen[base];
      return tx;
    });
}

function parseTradeRepublic(rows) {
  return rows
    .filter(r => r.amount !== '') // z. B. geschenkte Krypto-Bruchteile ohne Geldbewegung
    .map(r => ({
      src: 'tr',
      id: 'tr|' + r.transaction_id,
      date: r.date,
      // Gebühren und Steuern stehen in eigenen Spalten, gehören aber zur selben Geldbewegung
      cents: Math.round((Number(r.amount) + Number(r.fee || 0) + Number(r.tax || 0)) * 100),
      name: r.name || r.counterparty_name || '',
      text: [r.description, r.payment_reference].filter(Boolean).join(' · '), // Verwendungszweck z. B. "Lohn 11/2026"
      type: r.type,
      trCategory: r.category,
      mcc: r.mcc_code,
      iban: (r.counterparty_iban || '').replace(/\s/g, ''),
    }));
}

// Gibt {source, txs} zurück oder wirft einen Fehler mit verständlicher Meldung
function parseBankFile(text) {
  const rows = parseCsv(text);
  const cols = Object.keys(rows[0] || {});
  if (cols.includes('Buchungstag') && cols.includes('Betrag')) return { source: 'Sparkasse', txs: parseSparkasse(rows) };
  if (cols.includes('transaction_id') && cols.includes('amount')) return { source: 'Trade Republic', txs: parseTradeRepublic(rows) };
  throw new Error('Unbekanntes Dateiformat. Erwartet wird der CSV-Export von Sparkasse oder Trade Republic.');
}

// Fügt neue Buchungen hinzu, frischt schon vorhandene auf. Gibt Anzahl neu/schon da zurück.
function mergeTxs(data, txs) {
  const byId = new Map(data.tx.map(t => [t.id, t]));
  let added = 0;
  for (const tx of txs) {
    if (tx.account && !data.ownIbans.includes(tx.account)) data.ownIbans.push(tx.account);
    // Schon vorhanden: mit frisch eingelesenen Angaben auffrischen; eigene Kategorie (cat) bleibt, da der Import keine setzt
    if (byId.has(tx.id)) { Object.assign(byId.get(tx.id), tx); continue; }
    byId.set(tx.id, tx);
    data.tx.push(tx);
    added++;
  }
  return { added, skipped: txs.length - added };
}

// --- Auswertung ---

// Gehalt ab dem 20. ist für den Folgemonat gedacht (kommt Ende November, wird im Dezember ausgegeben)
const SALARY_FROM_DAY = 20;
function budgetMonth(tx, data) {
  const month = tx.date.slice(0, 7);
  if (Number(tx.date.slice(8, 10)) < SALARY_FROM_DAY || categoryOf(tx, data) !== 'Gehalt') return month;
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

function monthSummary(data, month) { // month = "2026-12"
  const txs = data.tx.filter(t => budgetMonth(t, data) === month).sort((a, b) => b.date.localeCompare(a.date));
  const s = { ein: 0, aus: 0, inv: 0, byCat: {}, txs };
  for (const t of txs) {
    const cat = categoryOf(t, data), kind = CATEGORIES[cat] || 'aus';
    if (kind === 'neutral') continue;
    if (kind === 'ein') s.ein += t.cents;
    if (kind === 'aus') { s.aus -= t.cents; s.byCat[cat] = (s.byCat[cat] || 0) - t.cents; }
    if (kind === 'inv') s.inv -= t.cents;
  }
  s.rest = s.ein - s.aus - s.inv;
  return s;
}

function emptyData() { return { tx: [], rules: {}, ownIbans: [] }; }

if (typeof module !== 'undefined') module.exports = { CATEGORIES, parseCsv, parseBankFile, mergeTxs, categoryOf, merchantKey, monthSummary, budgetMonth, emptyData, deCents, deDate };
