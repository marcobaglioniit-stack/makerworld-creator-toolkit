/*!
 * MakerWorld Creator Toolkit
 * Copyright (C) 2026 Marco Baglioni (Molder2k) — https://makerworld.com/en/@Molder2k
 * Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE.
 * https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit
 */
/* ================================================================
   MakerWorld Creator Toolkit 2.1 — content script
   ----------------------------------------------------------------
   Caricato DOPO shared/api.js (vedi manifest.json): usa il globale MWCT_API.
   Lingua dell'interfaccia: italiano se MakerWorld è in italiano, altrimenti inglese.

   Funzioni (tutte iniettate direttamente nelle pagine di MakerWorld):

     1. Profilo (/xx/@handle, solo il proprio): download/stampe esatti,
        punti di oggi e di ieri (UTC), guadagno stimato € / $.
     2. Card dei modelli sul profilo: views + WDL e guadagno stimato.
     3. Pagina punti (/xx/points): gift card, grafico giornaliero
        scorrevole (14/30/60/90/tutto) con dettaglio del singolo giorno,
        obiettivo, riepilogo mensile, previsioni, trend modelli/globale.
     4. Pagina modello: pulsante "Copia N tag" sotto l'elenco dei tag.
     5. Pagina upload/modifica: strumenti tag (inserisci più tag insieme,
        copia, ultimi copiati, rimuovi tutti, suggerimenti, ricerche popolari).

   Navigazione SPA: il content script gira in un isolated world, quindi
   si controlla l'URL ogni 500 ms + MutationObserver sul body; ogni
   widget verifica la presenza reale del proprio nodo (niente flag),
   così viene reinserito se React lo cancella.

   Everything is wrapped in try/catch: a failure in one feature must
   never break the host page.
   ================================================================ */

(() => {
  'use strict';


  if (window.__mwctLoaded) return;
  window.__mwctLoaded = true;

  try {
    if (!/(^|\.)makerworld\.com$/.test(location.hostname)) return;
  } catch (_) { return; }

  /* ================================================================
     CONSTANTS
  ================================================================ */
  /* Valore di un punto al cambio gift card. Valori di riserva, poi
     aggiornati con i prezzi REALI letti dall'API gift card di MakerWorld
     (pagina punti) e salvati in chrome.storage per tutte le pagine. */
  let POINT_TO_EUR = 40 / 524;   // UE: 524 pts = 40 € (verificato dall'API)
  let POINT_TO_USD = 40 / 490;   // USA: riserva, sostituita dal dato reale appena disponibile
  try {
    chrome.storage.local.get('mwct_rates').then(({ mwct_rates }) => {
      if (mwct_rates && mwct_rates.EUR > 0) POINT_TO_EUR = mwct_rates.EUR;
      if (mwct_rates && mwct_rates.USD > 0) POINT_TO_USD = mwct_rates.USD;
    }).catch(() => {});
  } catch (_) {}
  function saveRate(currency, perPoint) {
    try {
      if (!(perPoint > 0) || !/^(EUR|USD)$/.test(currency || '')) return;
      if (currency === 'EUR') POINT_TO_EUR = perPoint; else POINT_TO_USD = perPoint;
      MAIN_CUR = currency;
      chrome.storage.local.set({ mwct_cur: currency }).catch(() => {});
      chrome.storage.local.get('mwct_rates').then(({ mwct_rates }) => {
        const r = Object.assign({}, mwct_rates || {}, { [currency]: perPoint, t: Date.now() });
        return chrome.storage.local.set({ mwct_rates: r });
      }).catch(() => {});
    } catch (_) {}
  }
  const DONATE_URL   = 'https://www.paypal.com/donate/?hosted_button_id=FJ546FRHMYSSW';
  const TAG_FIELD_SEL = '[data-upload-field$=".tags"]';
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  const SETTINGS = { market: 'eu', tagPlaceholderHints: 'separate tags,Add tag,Enter tags' };
  let pointsTimer = null;      // 30 s auto-refresh on /en/points
  let marketTimer = null;      // market polling for gift-card indicator
  let modelCache  = { list: null, meta: null, details: {} };

  /* ================================================================
     LINGUA — italiano se MakerWorld è in italiano, altrimenti inglese.
     Si legge a ogni chiamata: l'utente può cambiare lingua navigando.
  ================================================================ */
  function uiLang() {
    try {
      const m = location.pathname.match(/^\/([a-z]{2})(?:[-_][a-z]{2})?(?:\/|$)/i);
      const cands = [m && m[1], document.documentElement.lang];
      if (cands.some(l => /^it/i.test(l || ''))) return 'it';
      if (cands.some(Boolean)) return 'en';
      return /^it/i.test(navigator.language || '') ? 'it' : 'en';
    } catch (_) { return 'en'; }
  }
  const LOCALE = () => (uiLang() === 'it' ? 'it-IT' : 'en-US');

  // Prefisso lingua dell'URL corrente (it, en, de…): i dati Next.js vanno chiesti
  // con la STESSA lingua della pagina, altrimenti MakerWorld risponde con un redirect.
  function pageLang() {
    const m = location.pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i);
    return m ? m[1] : 'en';
  }

  const STR = {
    en: {
      // points page
      pointsTitle: 'MakerWorld Creator Toolkit — Points', support: '❤ Support this project',
      tabOverview: 'Points overview', tabModels: 'Models trend', tabGlobal: 'Global trend',
      noActivity: 'No recent activity', exclShown: 'Exclusive points value',
      navFirst: 'Start', navPrev: 'Back', navNext: 'Forward', navLast: 'Today',
      visibleDays: 'Visible days', nDays: '{n} days', all: 'All',
      loading: 'Loading data…', details: '📋 Details', hideDetails: '📋 Hide details',
      startDate: 'Start date:', metric: 'Metric:', points: 'Points', dlPr: 'Downloads & Prints',
      refreshModels: 'Refresh models', endAuto: 'End date: yesterday (automatic)',
      loadChart: 'Load chart', clear: 'Clear', refreshData: 'Refresh data',
      footer: 'Data from your account — UTC days — refreshed every 30 s — 100% local',
      noPointsData: 'No points data available.', errChart: 'Error loading chart: ',
      ptsRegular: 'Points regular', ptsExclusive: 'Points exclusive',
      winLabel: '{from} → {to} · {pts} pts · excl. {val}',
      dayTotals: 'Regular {reg} · Exclusive {exc} · {val}',
      noMovement: 'No activity on this day.', modelEntry: 'Model / entry',
      regular: 'Regular', exclusive: 'Exclusive', out: 'Out', date: 'Date',
      lastDesc: '{date} — Regular: {reg}, Exclusive: {exc}, Out: {out}',
      exclApprox: 'Exclusive ≈ {val}',
      // goal
      goalTitle: 'Monthly goal', goalReached: '🎉 Goal reached!',
      goalProgress: '{pct}% of this month · {left} to go',
      goalForecast: 'At this pace: ≈ {val} by end of month',
      goalEta: 'Goal reached around {date}', goalNoEta: 'Not enough activity for a forecast',
      save: 'Save', goalHint: 'Exclusive points earned this month',
      // monthly / projections / details
      monthlyTitle: 'Monthly summary (exclusive)',
      monthlyTotals: 'Total earned: {usd} / {eur} · Avg/month: {avg}',
      month: 'Month', earnedUsd: 'Earned $', earnedEur: 'Earned €', redeemedUsd: 'Redeemed $', days: 'Days',
      projTitle: 'Projections (exclusive)', projNone: 'Not enough activity to make projections.',
      projIn: 'In {n} days ({date}): ', projWhen: 'When will I reach…', projOn: ' on {date} (~{usd})',
      topModels: 'Top models (by points)', last: 'last',
      // models / global tabs
      modelsLoaded: '{n} models loaded.', errModels: 'Error loading models: ',
      noModelSel: 'No model selected.', loadingModel: 'Loading model details…',
      noModelData: 'No data for the selected models.', errChart2: 'Chart error: ',
      loadingGlobal: 'Loading global data…', noGlobal: 'No global data available.',
      errGlobal: 'Error loading global data: ', downloads: 'Downloads', prints: 'Prints',
      // gift card
      noMarket: 'Market not detected — select your market on the points page.',
      noGiftMarket: 'Gift card info not available for this market.',
      noTotal: 'Total points not available.', noGift: 'Gift card info not available.',
      giftCount: '🎁 {n} Gift Card{s}', giftNext: ' · {r} pts to next',
      giftSub: 'Total = {tot} · Card = {price} pts · Points = {pts}',
      // profile
      today: 'Today', loadingPts: 'loading points…', ptsNA: 'points not available',
      yesterday: 'yesterday', earnedTotal: 'Earned all-time', balance: 'Current balance', moneyTip: 'Gift card value. In the other currency: {other} (rate: {eur} pts = €40 · {usd} pts = $40)', supportShort: 'Support the toolkit',
      supportTip: 'Is MakerWorld Creator Toolkit useful to you? Buy me a coffee ❤',
      // cards
      viewsTip: 'Views (people who opened the model)', wdlTip: 'Estimate from downloads + 2×prints (WDL). Does not include boosts or other rewards.',
      realPtsTip: 'Real points earned by this model (from your points history): regular {reg} · exclusive {exc}',
      noPtsTip: 'No points recorded for this model yet (below the first reward threshold).',
      // tags
      tagTools: '🏷 Tag tools', tagPh: 'tag1, tag2, tag3  — or ["a","b"]', insert: 'Insert',
      copyTags: '📋 Copy tags', lastCopied: '↺ Last copied', removeAll: '🗑 Remove all',
      popular: 'Popular searches', noValidTag: 'No valid tag.', noTagField: 'Tag field not found on this page.',
      inserted: 'Inserted {n}', alreadyThere: ', {n} already present', limitReached: ' — tag limit reached',
      checkTags: '. Check the tags before saving.', noSuggest: 'No suggestions.', addTag: 'Add this tag',
      suggestFor: 'Suggestions for “{w}”', noTagsModel: 'No tags on this model.',
      copied: '{n} tags copied to clipboard — use “Last copied” on the upload page.',
      confirmRemove: 'Remove all tags from this model?', removed: '{n} tags removed.', noneToRemove: 'No tags to remove.',
      copyTagsN: '📋 Copy {n} tags', copiedShort: '✓ Copied {n} tags'
    },
    it: {
      pointsTitle: 'MakerWorld Creator Toolkit — Punti', support: '❤ Supporta il progetto',
      tabOverview: 'Panoramica punti', tabModels: 'Trend modelli', tabGlobal: 'Trend globale',
      noActivity: 'Nessuna attività recente', exclShown: 'Valore dei punti exclusive',
      navFirst: 'Inizio', navPrev: 'Indietro', navNext: 'Avanti', navLast: 'Oggi',
      visibleDays: 'Giorni visibili', nDays: '{n} giorni', all: 'Tutto',
      loading: 'Caricamento dati…', details: '📋 Dettagli', hideDetails: '📋 Nascondi dettagli',
      startDate: 'Data inizio:', metric: 'Metrica:', points: 'Punti', dlPr: 'Download e stampe',
      refreshModels: 'Aggiorna modelli', endAuto: 'Data fine: ieri (automatica)',
      loadChart: 'Carica grafico', clear: 'Pulisci', refreshData: 'Aggiorna dati',
      footer: 'Dati del tuo account — giorni UTC — aggiornamento ogni 30 s — 100% locale',
      noPointsData: 'Nessun dato sui punti.', errChart: 'Errore nel caricamento del grafico: ',
      ptsRegular: 'Punti regular', ptsExclusive: 'Punti exclusive',
      winLabel: '{from} → {to} · {pts} pts · excl. {val}',
      dayTotals: 'Regular {reg} · Exclusive {exc} · {val}',
      noMovement: 'Nessun movimento in questo giorno.', modelEntry: 'Modello / voce',
      regular: 'Regular', exclusive: 'Exclusive', out: 'Uscite', date: 'Data',
      lastDesc: '{date} — Regular: {reg}, Exclusive: {exc}, Uscite: {out}',
      exclApprox: 'Exclusive ≈ {val}',
      goalTitle: 'Obiettivo mensile', goalReached: '🎉 Obiettivo raggiunto!',
      goalProgress: '{pct}% del mese · mancano {left}',
      goalForecast: 'A questo ritmo: ≈ {val} a fine mese',
      goalEta: 'Obiettivo raggiunto verso il {date}', goalNoEta: 'Attività insufficiente per una previsione',
      save: 'Salva', goalHint: 'Punti exclusive guadagnati questo mese',
      monthlyTitle: 'Riepilogo mensile (exclusive)',
      monthlyTotals: 'Totale guadagnato: {usd} / {eur} · Media/mese: {avg}',
      month: 'Mese', earnedUsd: 'Guadagnato $', earnedEur: 'Guadagnato €', redeemedUsd: 'Riscattato $', days: 'Giorni',
      projTitle: 'Previsioni (exclusive)', projNone: 'Attività insufficiente per le previsioni.',
      projIn: 'Tra {n} giorni ({date}): ', projWhen: 'Quando arriverò a…', projOn: ' il {date} (~{usd})',
      topModels: 'Modelli migliori (per punti)', last: 'ultimo',
      modelsLoaded: '{n} modelli caricati.', errModels: 'Errore nel caricamento dei modelli: ',
      noModelSel: 'Nessun modello selezionato.', loadingModel: 'Caricamento dettagli modello…',
      noModelData: 'Nessun dato per i modelli selezionati.', errChart2: 'Errore grafico: ',
      loadingGlobal: 'Caricamento dati globali…', noGlobal: 'Nessun dato globale disponibile.',
      errGlobal: 'Errore nei dati globali: ', downloads: 'Download', prints: 'Stampe',
      noMarket: 'Mercato non rilevato — scegli il tuo mercato nella pagina punti.',
      noGiftMarket: 'Info gift card non disponibili per questo mercato.',
      noTotal: 'Totale punti non disponibile.', noGift: 'Info gift card non disponibili.',
      giftCount: '🎁 {n} Gift Card', giftNext: ' · {r} pts alla prossima',
      giftSub: 'Totale = {tot} · Carta = {price} pts · Punti = {pts}',
      today: 'Oggi', loadingPts: 'caricamento punti…', ptsNA: 'punti non disponibili',
      yesterday: 'ieri', earnedTotal: 'Guadagnati da sempre', balance: 'Saldo attuale', moneyTip: 'Valore in gift card. Nell\'altra valuta: {other} (cambio: {eur} pts = 40 € · {usd} pts = 40 $)', supportShort: 'Supporta il toolkit',
      supportTip: 'Ti è utile MakerWorld Creator Toolkit? Offrimi un caffè ❤',
      viewsTip: 'Visualizzazioni (persone che hanno aperto il modello)', wdlTip: 'Stima da download + 2×stampe (WDL). Non include boost e altri premi.',
      realPtsTip: 'Punti reali guadagnati da questo modello (dal tuo storico punti): regular {reg} · exclusive {exc}',
      noPtsTip: 'Ancora nessun punto registrato per questo modello (sotto la prima soglia di premio).',
      tagTools: '🏷 Strumenti tag', tagPh: 'tag1, tag2, tag3  — oppure ["a","b"]', insert: 'Inserisci',
      copyTags: '📋 Copia tag', lastCopied: '↺ Ultimi copiati', removeAll: '🗑 Rimuovi tutti',
      popular: 'Ricerche popolari', noValidTag: 'Nessun tag valido.', noTagField: 'Campo tag non trovato nella pagina.',
      inserted: 'Inseriti {n}', alreadyThere: ', {n} già presenti', limitReached: ' — limite tag raggiunto',
      checkTags: '. Controlla i tag prima di salvare.', noSuggest: 'Nessun suggerimento.', addTag: 'Aggiungi questo tag',
      suggestFor: 'Suggerimenti per “{w}”', noTagsModel: 'Nessun tag in questo modello.',
      copied: '{n} tag copiati negli appunti — usa “Ultimi copiati” nella pagina di upload.',
      confirmRemove: 'Rimuovere tutti i tag da questo modello?', removed: '{n} tag rimossi.', noneToRemove: 'Nessun tag da rimuovere.',
      copyTagsN: '📋 Copia {n} tag', copiedShort: '✓ Copiati {n} tag'
    }
  };
  function t(key, vars) {
    const lang = uiLang();
    let s = (STR[lang] && STR[lang][key]) || STR.en[key] || key;
    if (vars) for (const k of Object.keys(vars)) s = s.split('{' + k + '}').join(String(vars[k]));
    return s;
  }

  /* ================================================================
     THEME
  ================================================================ */
  function pageIsDark() {
    try {
      const html = document.documentElement;
      if (html.classList.contains('dark')) return true;
      if (html.getAttribute('data-theme') === 'dark') return true;
      if (document.body && document.body.classList.contains('dark-theme')) return true;
      const bg = getComputedStyle(document.body || html).backgroundColor || '';
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) return (0.299 * +m[1] + 0.587 * +m[2] + 0.114 * +m[3]) / 255 < 0.5;
      return matchMedia('(prefers-color-scheme: dark)').matches;
    } catch (_) { return false; }
  }

  /* ================================================================
     CSS — panel + injected page widgets, light/dark via CSS variables
  ================================================================ */
  const CSS_TEXT = `
  .mwct-body { overflow-y:auto; padding:14px 16px 16px; scrollbar-width:thin; }
  .mwct-body::-webkit-scrollbar { width:5px; }
  .mwct-body::-webkit-scrollbar-thumb { background:var(--border); border-radius:99px; }
  .mwct-header {
    display:flex; align-items:center; gap:10px; padding:12px 16px 10px;
    border-bottom:1px solid var(--border); background:var(--bg2);
    border-radius:16px 16px 0 0; flex-shrink:0;
  }
  .mwct-header .mwct-logo { width:22px; height:22px; border-radius:6px; flex-shrink:0; }
  .mwct-header .mwct-title { flex:1; font-size:13px; font-weight:700; color:var(--text); }
  .mwct-header .mwct-close {
    all:unset; cursor:pointer; color:var(--muted); font-size:16px;
    padding:2px 6px; border-radius:6px; line-height:1;
  }
  .mwct-header .mwct-close:hover { color:var(--text); background:var(--stat-bg); }
  .mwct-sec {
    font-size:10.5px; font-weight:700; text-transform:uppercase;
    letter-spacing:.7px; color:var(--muted); margin:14px 0 7px;
  }
  .mwct-sec:first-child { margin-top:0; }
  .mwct-stats { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  .mwct-stat { background:var(--stat-bg); border-radius:10px; padding:9px 11px; min-width:0; }
  .mwct-stat .sv {
    font-size:20px; font-weight:800; color:var(--val-color); display:block;
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  }
  .mwct-stat .sl { font-size:11px; color:var(--muted); margin-top:1px; display:block; }
  .mwct-pts-card {
    background:linear-gradient(135deg,rgba(47,109,246,.13),rgba(124,58,237,.1));
    border:1px solid var(--border); border-radius:12px; padding:11px 13px;
  }
  #mwct-points-root[data-dark="1"] .mwct-card {
    background:linear-gradient(135deg,rgba(91,142,255,.18),rgba(167,139,250,.14));
  }
  .mwct-pts-row { display:flex; justify-content:space-between; align-items:center; padding:3px 0; }
  .mwct-pts-row span { font-size:12px; color:var(--muted); }
  .mwct-pts-row b { font-size:13px; font-weight:700; color:var(--val-color); }
  .mwct-progress { height:6px; border-radius:99px; background:var(--border); margin-top:8px; overflow:hidden; }
  .mwct-progress-bar {
    height:100%; border-radius:99px;
    background:linear-gradient(90deg,var(--accent),#7c3aed); transition:width .4s ease;
  }
  .mwct-row { display:flex; gap:7px; flex-wrap:wrap; margin-bottom:7px; }
  .mwct-btn {
    all:unset; cursor:pointer; display:inline-flex; align-items:center; gap:5px;
    padding:6px 11px; border-radius:8px; font-size:12px; font-weight:600;
    white-space:nowrap; background:var(--accent); color:#fff;
    transition:filter .12s, transform .08s;
  }
  .mwct-btn:hover:not(:disabled) { filter:brightness(1.08); transform:translateY(-1px); }
  .mwct-btn:disabled { opacity:.45; cursor:default; }
  .mwct-btn.ghost { background:var(--chip-bg); color:var(--accent); border:1px solid var(--accent); }
  .mwct-btn.danger { background:var(--danger); color:#fff; }
  .mwct-btn.sm { padding:4px 9px; font-size:11px; }
  .mwct-chips { display:flex; flex-wrap:wrap; gap:6px; margin:5px 0 8px; min-height:4px; }
  .mwct-chip {
    all:unset; cursor:pointer; display:inline-block; padding:3px 10px;
    border-radius:999px; font-size:12px; background:var(--chip-bg); color:var(--chip-text);
  }
  .mwct-chip:hover { filter:brightness(.92); }
  .mwct-input {
    display:block; width:100%; box-sizing:border-box; padding:7px 10px;
    border-radius:9px; border:1px solid var(--border);
    background:var(--bg2); color:var(--text); font-size:12px;
    margin:4px 0 7px; outline:none; font-family:inherit;
  }
  .mwct-note { font-size:11px; color:var(--muted); margin:4px 0 6px; line-height:1.5; }
  .mwct-note.ok { color:var(--pos); }
  .mwct-note.err { color:var(--danger); }
  .mwct-hr { border:none; border-top:1px solid var(--border); margin:12px 0; }
  .mwct-model-row {
    display:flex; justify-content:space-between; align-items:baseline; gap:8px;
    padding:4px 0; border-bottom:1px solid var(--border); font-size:12px;
  }
  .mwct-model-row:last-child { border-bottom:none; }
  .mwct-model-row a {
    color:var(--accent); text-decoration:none; flex:1; min-width:0;
    overflow:hidden; text-overflow:ellipsis; white-space:nowrap;
  }
  .mwct-model-row .ms { font-size:11px; color:var(--muted); flex-shrink:0; }
  .mwct-footer {
    padding:9px 16px; border-top:1px solid var(--border); background:var(--bg2);
    border-radius:0 0 16px 16px; display:flex; justify-content:space-between;
    align-items:center; flex-shrink:0;
  }
  .mwct-footer a { font-size:11px; color:var(--muted); text-decoration:none; cursor:pointer; }
  .mwct-footer a:hover { color:var(--accent); }
  .mwct-donate {
    display:inline-flex; align-items:center; gap:5px;
    padding:5px 12px; border-radius:8px; text-decoration:none; cursor:pointer;
    background:#e05; color:#fff;
    font-size:11px; font-weight:700; border:none;
    box-shadow:0 2px 8px rgba(220,0,80,.35);
  }
  .mwct-donate:hover { background:#c00; filter:none; }
  .mwct-card-badge {
    display: flex; flex-wrap: wrap; gap: 6px;
    padding: 4px 6px; margin: 2px 0 4px;
    background: rgba(47,109,246,.08); border-radius: 8px;
    font-family: 'Segoe UI', system-ui, sans-serif;
    font-size: 12px; line-height: 1.4;
  }
  .mwct-card-badge[data-dark="1"] { background: rgba(91,142,255,.14); }
  .mwct-card-stat {
    display: inline-flex; align-items: center; gap: 3px;
    color: #1b2f6b; font-weight: 700;
  }
  .mwct-card-badge[data-dark="1"] .mwct-card-stat { color: #c0d4ff; }
  .mwct-card-icon { font-size: 11px; }
  .mwct-card-earn { color:#00ae42; font-size:11.5px; }
  .mwct-card-badge[data-dark="1"] .mwct-card-earn { color:#00d35a; }
  .mwct-card-earn.est { color:var(--accent,#2f6df6); font-weight:600; }
  .mwct-card-badge[data-dark="1"] .mwct-card-earn.est { color:#8fb0ff; }
  .mwct-tag-limit .tlb {
    background:var(--stat-bg); color:var(--accent); padding:1px 7px;
    border-radius:99px; font-weight:700; font-size:11px;
  }
  .mwct-tag-limit.full .tlb { background:rgba(214,69,69,.13); color:var(--danger); }

  /* ---------- page-level injected widgets (profile + points + upload) ---------- */
  #mwct-points-root, .mwct-page-tools, #mw-profile-counts {
    --bg:#ffffff; --bg2:#f5f7ff; --border:rgba(0,0,0,.13);
    --text:#1b1f27; --muted:rgba(27,31,39,.58);
    --accent:#2f6df6; --danger:#d64545;
    --chip-bg:rgba(47,109,246,.11); --chip-text:#1a4ecf;
    --stat-bg:rgba(47,109,246,.09); --val-color:#1b2f6b; --pos:#15803d;
    --mw-green:#00ae42;
    font-family:'Segoe UI',system-ui,-apple-system,sans-serif;
    box-sizing:border-box;
  }
  #mwct-points-root[data-dark="1"], .mwct-page-tools[data-dark="1"], #mw-profile-counts[data-dark="1"] {
    --bg:#1a1d26; --bg2:#22263a; --border:rgba(255,255,255,.12);
    --text:#e8ecf6; --muted:rgba(232,236,246,.55);
    --accent:#5b8eff; --danger:#ef5350;
    --chip-bg:rgba(91,142,255,.18); --chip-text:#adc4ff;
    --stat-bg:rgba(255,255,255,.05); --val-color:#ffffff; --pos:#4ade80;
    --mw-green:#00d35a;
  }
  #mwct-points-root[data-dark="1"] .mwct-card {
    background:linear-gradient(135deg,rgba(91,142,255,.18),rgba(167,139,250,.14));
  }
  #mwct-points-root, #mwct-points-root * , .mwct-page-tools, .mwct-page-tools * { box-sizing:border-box; }
  #mwct-points-root {
    margin:20px auto; padding:12px; width:calc(100% - 40px);
    position:relative; background:var(--bg); color:var(--text);
    border:1px solid var(--border); border-radius:10px; font-size:13px;
  }
  #mwct-points-root .mwct-h3 { margin:0; font-size:16px; font-weight:600; color:var(--text); }
  #mwct-points-root .mwct-sub { font-size:12px; color:var(--muted); margin-top:4px; }
  #mwct-points-root .mwct-card {
    border:1px solid var(--border); border-radius:10px; padding:10px 12px;
    background:linear-gradient(135deg,rgba(47,109,246,.10),rgba(124,58,237,.07));
    margin:10px 0;
  }
  #mwct-points-root .mwct-grid2 { display:flex; gap:12px; align-items:flex-start; flex-wrap:wrap; }
  #mwct-points-root .mwct-chartwrap { position:relative; flex:1; min-width:320px; }
  #mwct-points-root .mwct-side { width:340px; max-width:100%; flex:0 0 340px; }
  #mwct-points-root canvas { width:100%; height:100%; display:block; min-height:300px; }
  #mwct-points-root .mwct-cvbox { position:relative; height:380px; min-height:380px; }
  #mwct-points-root .mwct-tooltip {
    position:absolute; pointer-events:none; z-index:10; display:none;
    background:var(--bg); color:var(--text); border:1px solid var(--border);
    border-radius:6px; padding:5px 8px; font-size:11px; line-height:1.45;
    box-shadow:0 4px 14px rgba(0,0,0,.2); white-space:nowrap;
  }
  #mwct-points-root .mwct-tab {
    all:unset; cursor:pointer; display:inline-block; padding:6px 10px;
    margin:0 6px 6px 0; border-radius:6px; font-size:12px; font-weight:600;
    border:1px solid var(--border); background:var(--bg2); color:var(--text);
  }
  #mwct-points-root .mwct-tab.active {
    border-color:var(--accent); color:var(--accent);
    background:var(--stat-bg); font-weight:700;
  }
  #mwct-points-root .mwct-lastamount { font-size:20px; font-weight:800; color:var(--pos); min-width:96px; }
  #mwct-points-root table.mwct-tbl {
    width:100%; border-collapse:collapse; font-size:12px; color:var(--text);
  }
  #mwct-points-root table.mwct-tbl th {
    text-align:left; padding:4px 6px; border-bottom:1px solid var(--border); color:var(--muted);
  }
  #mwct-points-root table.mwct-tbl td { padding:3px 6px; border-bottom:1px solid var(--border); }
  #mwct-points-root table.mwct-tbl td.r, table.mwct-tbl th.r { text-align:right; }
  #mwct-points-root .mwct-scroll { overflow:auto; }
  #mwct-points-root .mwct-select {
    padding:6px; border:1px solid var(--border); border-radius:6px;
    background:var(--bg2); color:var(--text); font-size:12px; min-width:180px;
  }
  #mwct-points-root .mwct-label { font-size:12px; color:var(--muted); }
  #mwct-points-root .mwct-dateinput {
    padding:5px 6px; border:1px solid var(--border); border-radius:6px;
    background:var(--bg2); color:var(--text); font-size:12px; margin-left:6px;
  }
  #mwct-points-root .mwct-goalrow { display:flex; gap:10px; align-items:center; }
  #mwct-points-root .mwct-goalnum {
    width:110px; padding:6px; border:1px solid var(--border);
    border-radius:6px; background:var(--bg2); color:var(--text); font-size:12px;
  }
  #mwct-points-root .mwct-donate-abs { position:absolute; top:8px; right:8px; }
  #mwct-points-root .mwct-chartnav { display:flex; align-items:center; gap:6px; flex-wrap:wrap; margin-bottom:6px; }
  #mwct-points-root .mwct-chartnav .mwct-select { min-width:0; padding:4px 6px; }
  #mwct-points-root .mwct-navbtn {
    all:unset; cursor:pointer; display:inline-flex; align-items:center; justify-content:center;
    min-width:26px; height:26px; padding:0 6px; border-radius:6px; font-size:14px; font-weight:700;
    border:1px solid var(--border); background:var(--bg2); color:var(--text);
  }
  #mwct-points-root .mwct-navbtn:hover:not(:disabled) { border-color:var(--accent); color:var(--accent); }
  #mwct-points-root .mwct-navbtn:disabled { opacity:.35; cursor:default; }
  #mwct-points-root .mwct-pred { font-size:12px; color:var(--text); margin:4px 0; }
  #mwct-points-root .mwct-pred b { color:var(--val-color); }

  /* profile counts widget */
  #mw-profile-counts {
    margin:14px 0 4px; padding:12px; border-radius:12px;
    background:var(--stat-bg); border:1px solid var(--border);
    color:var(--text); font-size:13px; line-height:1.35;
    display:flex; flex-direction:column; gap:10px;
  }
  #mw-profile-counts .mwct-pc-tiles { display:grid; grid-template-columns:1fr 1fr; gap:8px; }
  #mw-profile-counts .mwct-pc-tile {
    background:var(--stat-bg); border:1px solid var(--border); border-radius:10px;
    padding:8px 10px; min-width:0;
  }
  #mw-profile-counts .mwct-pc-num {
    font-size:18px; font-weight:800; color:var(--val-color);
    white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
  }
  #mw-profile-counts .mwct-pc-lbl,
  #mw-profile-counts .mwct-pc-cap {
    font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.5px; color:var(--muted);
  }
  #mw-profile-counts .mwct-pc-today {
    border-radius:10px; padding:8px 10px;
    background:linear-gradient(90deg,rgba(0,174,66,.16),rgba(0,174,66,.04));
    border:1px solid rgba(0,174,66,.35);
  }
  #mw-profile-counts .mwct-pc-row { display:flex; justify-content:space-between; align-items:baseline; gap:8px; }
  #mw-profile-counts .mwct-pc-pts { font-size:18px; font-weight:800; color:var(--mw-green); }
  #mw-profile-counts .mwct-pc-sub { font-size:11.5px; color:var(--muted); margin-top:2px; }
  #mw-profile-counts .mwct-pc-est {
    display:flex; justify-content:space-between; align-items:baseline; gap:8px; flex-wrap:wrap;
    padding-top:8px; border-top:1px dashed var(--border);
  }
  #mw-profile-counts .mwct-pc-money { font-weight:700; color:var(--val-color); font-size:12.5px; }
  #mw-profile-counts .mwct-pc-est { flex-direction:column; align-items:stretch; gap:8px; }
  #mw-profile-counts .mwct-pc-erow { display:flex; flex-direction:column; gap:1px; cursor:help; }
  #mw-profile-counts .mwct-pc-right { display:flex; justify-content:space-between; align-items:baseline; gap:8px; }
  #mw-profile-counts .mwct-pc-erow .mwct-pc-money { font-size:15px; font-weight:800; white-space:nowrap; }
  #mw-profile-counts .mwct-pc-ptsv { font-size:11px; color:var(--muted); white-space:nowrap; }
  #mw-profile-counts { position:relative; }
  #mw-profile-counts .mwct-heart {
    position:absolute; top:-9px; right:10px; display:inline-flex; align-items:center; gap:0;
    height:18px; padding:0 6px; border-radius:99px; font-size:11px; line-height:18px;
    background:#e0245e; color:#fff; text-decoration:none; overflow:hidden;
    box-shadow:0 2px 6px rgba(224,36,94,.35); transition:gap .15s;
  }
  #mw-profile-counts .mwct-heart span {
    max-width:0; overflow:hidden; white-space:nowrap; font-weight:700; transition:max-width .2s;
  }
  #mw-profile-counts .mwct-heart:hover { gap:5px; }
  #mw-profile-counts .mwct-heart:hover span { max-width:140px; }

  /* upload page: strumenti tag */
  .mwct-page-tools {
    margin:10px 0 12px; padding:12px; border-radius:12px;
    background:var(--stat-bg); border:1px solid var(--border); color:var(--text);
    font-size:13px; display:flex; flex-direction:column; gap:8px;
  }
  .mwct-page-tools .mwct-tt-head { display:flex; justify-content:space-between; align-items:center; }
  .mwct-page-tools .mwct-tt-title { font-weight:700; font-size:13px; }
  .mwct-page-tools .mwct-tt-count {
    font-size:11px; font-weight:700; padding:2px 8px; border-radius:99px;
    background:rgba(0,174,66,.15); color:var(--mw-green);
  }
  .mwct-page-tools .mwct-tt-count.full { background:rgba(214,69,69,.15); color:var(--danger); }
  .mwct-page-tools .mwct-tt-row { display:flex; gap:8px; }
  .mwct-page-tools .mwct-tt-input {
    flex:1; min-width:0; padding:8px 10px; border-radius:8px; outline:none;
    border:1px solid var(--border); background:var(--bg); color:var(--text); font-size:13px;
  }
  .mwct-page-tools .mwct-tt-input:focus { border-color:var(--mw-green); }
  .mwct-page-tools .mwct-tt-actions { display:flex; gap:6px; flex-wrap:wrap; }
  .mwct-page-tools .mwct-tt-btn {
    all:unset; cursor:pointer; display:inline-flex; align-items:center; gap:5px;
    padding:6px 11px; border-radius:8px; font-size:12px; font-weight:600;
    background:var(--bg); color:var(--text); border:1px solid var(--border);
    transition:border-color .12s, filter .12s;
  }
  .mwct-page-tools .mwct-tt-btn:hover:not(:disabled) { border-color:var(--mw-green); }
  .mwct-page-tools .mwct-tt-btn:disabled { opacity:.5; cursor:default; }
  .mwct-page-tools .mwct-tt-btn.primary { background:var(--mw-green); border-color:var(--mw-green); color:#fff; padding:8px 16px; font-size:13px; }
  .mwct-page-tools .mwct-tt-btn.primary:hover:not(:disabled) { filter:brightness(1.08); }
  .mwct-page-tools .mwct-tt-btn.danger:hover:not(:disabled) { border-color:var(--danger); color:var(--danger); }
  .mwct-page-tools .mwct-tt-status { font-size:12px; color:var(--muted); min-height:0; }
  .mwct-page-tools .mwct-tt-status:empty { display:none; }
  .mwct-page-tools .mwct-tt-status.ok { color:var(--mw-green); }
  .mwct-page-tools .mwct-tt-sub {
    font-size:11px; font-weight:600; text-transform:uppercase; letter-spacing:.5px;
    color:var(--muted); margin-top:2px;
  }
  .mwct-page-tools .mwct-tt-chips { display:flex; flex-wrap:wrap; gap:6px; }
  .mwct-page-tools .mwct-tt-chip {
    all:unset; cursor:pointer; padding:3px 10px; border-radius:999px; font-size:12px;
    background:var(--bg); color:var(--text); border:1px solid var(--border);
  }
  .mwct-page-tools .mwct-tt-chip:hover { border-color:var(--mw-green); color:var(--mw-green); }
  .mwct-page-tools .mwct-tt-chip.used { opacity:.45; text-decoration:line-through; }
  `;

  function injectStyles() {
    try {
      if (document.getElementById('mwct-style')) return;
      const st = document.createElement('style');
      st.id = 'mwct-style';
      st.textContent = CSS_TEXT;
      document.documentElement.appendChild(st);
    } catch (_) {}
  }

  /* ================================================================
     DOM HELPERS
  ================================================================ */
  function elText(el) { return ((el && el.textContent) || '').replace(/\s+/g, ' ').trim(); }

  function parseNum(raw) {
    if (raw === null || raw === undefined) return null;
    let s = String(raw).replace(/[\u00a0\s]/g, '');
    let mult = 1;
    const suf = s.slice(-1).toLowerCase();
    if (suf === 'k') { mult = 1e3; s = s.slice(0, -1); }
    else if (suf === 'm') { mult = 1e6; s = s.slice(0, -1); }
    s = s.replace(/,(?=\d{3}(\D|$))/g, '').replace(/\.(?=\d{3}(\D|$))/g, '');
    const m = s.match(/-?\d+(\.\d+)?/);
    if (!m) return null;
    const v = parseFloat(m[0]) * mult;
    return Number.isFinite(v) ? v : null;
  }

  function fmtN(n) {
    if (n === null || n === undefined || Number.isNaN(Number(n))) return '–';
    return Number(n).toLocaleString(LOCALE(), { maximumFractionDigits: 0, useGrouping: 'always' });
  }
  const fmtCur = (v, cur) => {
    try { return new Intl.NumberFormat(LOCALE(), { style: 'currency', currency: cur, currencyDisplay: 'narrowSymbol', useGrouping: 'always' }).format(Number(v) || 0); }
    catch (_) { return (cur === 'EUR' ? '€' : '$') + (Number(v) || 0).toFixed(2); }
  };
  function fmtUsd(v) { return fmtCur(v, 'USD'); }
  function fmtEur(v) { return fmtCur(v, 'EUR'); }

  /* Valuta principale = quella delle gift card del mercato dell'utente
     (salvata dalla pagina punti). Prima di saperla: € se il fuso orario
     è europeo, altrimenti $. L'altra valuta resta visibile nel tooltip. */
  let MAIN_CUR = (() => {
    try { return /^Europe\//.test(Intl.DateTimeFormat().resolvedOptions().timeZone || '') ? 'EUR' : 'USD'; }
    catch (_) { return 'EUR'; }
  })();
  try {
    chrome.storage.local.get('mwct_cur').then(({ mwct_cur }) => {
      if (mwct_cur === 'EUR' || mwct_cur === 'USD') MAIN_CUR = mwct_cur;
    }).catch(() => {});
  } catch (_) {}
  function ptsToMoney(pts, cur) { return fmtCur((Number(pts) || 0) * (cur === 'USD' ? POINT_TO_USD : POINT_TO_EUR), cur); }
  // Importo nella valuta principale
  function money(pts) { return ptsToMoney(pts, MAIN_CUR); }
  // Testo per il tooltip con l'altra valuta e il cambio usato
  function moneyTip(pts) {
    const other = MAIN_CUR === 'EUR' ? 'USD' : 'EUR';
    return t('moneyTip', {
      other: ptsToMoney(pts, other),
      eur: Math.round(40 / POINT_TO_EUR), usd: Math.round(40 / POINT_TO_USD)
    });
  }

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function hAttr(tag, attrs) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }
  function btn(label, cls, onClick) {
    const b = h('button', cls || 'mwct-btn sm', label);
    b.type = 'button';
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }

  /* buildId discovery — pattern used by every MakerWorld _next/data call */
  let _buildId = null;
  function getBuildId() {
    if (_buildId) return _buildId;
    try {
      for (const s of document.querySelectorAll('script[src]')) {
        const src = s.src || '';
        if (src.includes('buildManifest')) {
          const parts = src.split('/');
          const id = parts[5] || null;
          if (id) { _buildId = id; return id; }
        }
      }
      for (const s of document.querySelectorAll('script[src]')) {
        const m = (s.src || '').match(/_next\/static\/([^/]+)\//);
        if (m && m[1] && !m[1].startsWith('chunks') && !m[1].startsWith('css')) {
          _buildId = m[1]; return _buildId;
        }
      }
      const nd = document.getElementById('__NEXT_DATA__');
      if (nd) {
        const j = JSON.parse(nd.textContent || '{}');
        if (j.buildId) { _buildId = j.buildId; return _buildId; }
      }
    } catch (_) {}
    return null;
  }

  function tryPaths(obj, paths) {
    try {
      for (const p of paths) {
        let cur = obj, ok = true;
        for (const k of p) { if (cur && (k in cur)) cur = cur[k]; else { ok = false; break; } }
        if (ok && typeof cur !== 'undefined') return cur;
      }
    } catch (_) {}
    return null;
  }

  async function fetchJson(url, depth) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const redir = j && j.pageProps && j.pageProps.__N_REDIRECT;
    const m = typeof redir === 'string' && url.match(/^(https:\/\/makerworld\.com\/_next\/data\/[^/]+)\//);
    if (m && redir.startsWith('/') && (depth || 0) < 2) {
      const [path, query] = redir.split('?');
      const q = query || (url.split('?')[1] || '');
      return fetchJson(`${m[1]}${path.replace(/\/$/, '')}.json${q ? '?' + q : ''}`, (depth || 0) + 1);
    }
    return j;
  }

  function ymd(d) {
    return d.getUTCFullYear() + '-' +
      String(d.getUTCMonth() + 1).padStart(2, '0') + '-' +
      String(d.getUTCDate()).padStart(2, '0');
  }
  function yesterdayYmd() { const d = new Date(); d.setUTCDate(d.getUTCDate() - 1); return ymd(d); }
  function daysAgoYmd(n) { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return ymd(d); }

  /* ================================================================
     TAG ENGINE
  ================================================================ */
  function tagsField() { return document.querySelector(TAG_FIELD_SEL); }

  function tagChips() {
    const out = [];
    try {
      const field = tagsField();
      if (field) {
        field.querySelectorAll('div[draggable="true"]').forEach(d => {
          const span = d.querySelector('span');
          const svg = d.querySelector('svg');
          const text = span ? elText(span) : '';
          if (text && text.length <= 100) out.push({ el: d, text, closeEl: svg || d });
        });
        if (out.length) return out;
      }
      document.querySelectorAll('[class*="MuiChip-label"]').forEach(span => {
        const t = elText(span);
        if (t && t.length <= 100) {
          const parent = span.closest('[class*="MuiChip-root"]') || span.parentElement;
          const closeEl = parent
            ? (parent.querySelector('[class*="MuiChip-delete"], [class*="deleteIcon"], svg') || parent)
            : span;
          out.push({ el: parent || span, text: t, closeEl });
        }
      });
    } catch (_) {}
    return out;
  }

  function tagLimit() {
    try {
      const field = tagsField() || document;
      const m = (field.textContent || '').match(/Tags?\s*\((\d+)\s*\/\s*(\d+)\)/i);
      if (m) return { used: parseInt(m[1], 10), max: parseInt(m[2], 10) };
    } catch (_) {}
    return { used: tagChips().length, max: 10 };
  }

  /* Trova l'input del campo tag: prima dentro [data-upload-field$=".tags"],
     poi il secondo input.MuiAutocomplete-input (layout precedente del sito). */
  function findTagInput(settings) {
    // 1. Nuovo sito: input dentro il campo tag [data-upload-field$=".tags"]
    try {
      const field = tagsField();
      if (field) {
        for (const sel of ['input.MuiAutocomplete-input', 'input[role="combobox"]', 'input[type="text"]', 'input:not([type])']) {
          const el = field.querySelector(sel);
          if (el) return el;
        }
      }
    } catch (_) {}
    // 2. Vecchio sito: secondo input.MuiAutocomplete-input
    try {
      const autos = document.querySelectorAll('input.MuiAutocomplete-input');
      if (autos.length >= 2) return autos[1];
      if (autos.length === 1) return autos[0];
    } catch (_) {}
    try {
      const hints = String((settings || SETTINGS).tagPlaceholderHints || '').split(/[\n,;]+/).map(s => s.trim()).filter(Boolean);
      for (const hint of hints) {
        try {
          const el = document.querySelector(`[placeholder*="${CSS.escape(hint)}" i]`);
          if (el && el.tagName === 'INPUT') return el;
        } catch (_) {}
      }
      for (const inp of document.querySelectorAll('input[type="text"], input:not([type])')) {
        const ph = ((inp.placeholder || '') + ' ' + (inp.getAttribute('aria-label') || '')).toLowerCase();
        if (ph.includes('tag') || ph.includes('etichett')) return inp;
      }
    } catch (_) {}
    return null;
  }

  function retrieveTags() { return tagChips().map(c => c.text); }

  function fireInput(el, value) {
    try {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    } catch (_) {
      try { el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); } catch (_2) {}
    }
  }

  function fireEnter(el) {
    ['keydown', 'keypress', 'keyup'].forEach(type => {
      try {
        el.dispatchEvent(new KeyboardEvent(type, {
          key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
          bubbles: true, cancelable: true
        }));
      } catch (_) {}
    });
  }

  /* Inserisce i tag uno alla volta: scrive nell'input del campo tag e
     simula Invio, con 50 ms tra un tag e l'altro per dare tempo a React. */
  function insertTags(tags) {
    return new Promise(resolve => {
      try {
        // Prima l'input dentro il campo tag (nuovo sito), poi fallback sul layout precedente
        const input = findTagInput();
        if (!input) { resolve({ inserted: 0, skipped: 0, reason: 'no-input' }); return; }

        const list = (tags || []).map(t => String(t).trim()).filter(Boolean);
        if (!list.length) { resolve({ inserted: 0, skipped: 0, reason: 'empty' }); return; }

        // Setter nativo: React non vede le modifiche fatte con el.value = ...
        const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;

        function triggerInputEvent(el, value) {
          nativeSetter.call(el, value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
        }

        let index = 0, inserted = 0, skipped = 0;
        const getExisting = () => new Set(tagChips().map(c => c.text.toLowerCase()));

        function typeNextTag() {
          try {
            if (index >= list.length) {
              setTimeout(() => {
                try { removeUploadingBackdrop(); } catch (_) {}
                resolve({ inserted, skipped, reason: 'done' });
              }, 200);
              return;
            }
            const tag = list[index];
            if (!tag) { index++; setTimeout(typeNextTag, 50); return; }
            if (getExisting().has(tag.toLowerCase())) { skipped++; index++; setTimeout(typeNextTag, 50); return; }
            if (tagChips().length >= (tagLimit().max || 10)) {
              resolve({ inserted, skipped, reason: 'reached-limit' }); return;
            }
            input.focus();
            triggerInputEvent(input, tag);
            fireEnter(input);
            inserted++;
            index++;
            setTimeout(typeNextTag, 50); // tempo per React
          } catch (_) {
            index++;
            setTimeout(typeNextTag, 50);
          }
        }
        typeNextTag();
      } catch (e) {
        resolve({ inserted: 0, skipped: 0, reason: 'error' });
      }
    });
  }

  function removeUploadingBackdrop() {
    try {
      const els = document.querySelectorAll('div.MuiBackdrop-root');
      const target = Array.from(els).find(el => (el.textContent || '').toLowerCase().includes('uploading'));
      if (target && target.parentNode) target.parentNode.removeChild(target);
    } catch (_) {}
  }

  /* Remove-all: iterate the SVG close icons inside the draggable chips,
     clicking one every 170 ms until none remain. */
  async function removeAllTags() {
    let removed = 0;
    try {
      for (let guard = 0; guard < 60; guard++) {
        const field = tagsField() || document;
        let el = null;
        try {
          el = field.querySelector('div[draggable="true"] svg') ||
               document.querySelector('div[draggable="true"] svg');
        } catch (_) {}
        if (!el) break;
        const chip = el.closest('div[draggable="true"]') || el;
        try {
          el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
        } catch (_) {
          try { chip.remove(); } catch (_2) {}
        }
        removed++;
        await sleep(170);
      }
    } catch (_) {}
    return removed;
  }

  /* ================================================================
     TAG SUGGESTIONS / POPULAR SEARCHES
  ================================================================ */
  async function loadSuggestions(kind, keyword) {
    if (kind === 'popular') {
      try {
        const list = await MWCT_API.popularTags();
        if (Array.isArray(list) && list.length) {
          return list.slice(0, 20).map(x => ({ label: `${x.word} (${x.score})`, value: x.word }));
        }
      } catch (e) { console.debug('[MWCT] popularTags:', e && e.message); }
    }
    if (kind === 'suggest' && keyword) {
      try {
        const list = await MWCT_API.tagSuggest(keyword);
        if (Array.isArray(list) && list.length) {
          return list.slice(0, 20).map(x => ({
            label: `${x.text} (${(x.count || 0).toLocaleString()})`, value: x.text
          }));
        }
      } catch (e) { console.debug('[MWCT] tagSuggest:', e && e.message); }
    }
    const page = new Set();
    try {
      document.querySelectorAll('[data-upload-field$=".tags"] div[draggable="true"] span, [class*="MuiChip-label"]')
        .forEach(el => { const t = elText(el); if (t && t.length <= 60) page.add(t); });
    } catch (_) {}
    return Array.from(page).slice(0, 20).map(t => ({ label: t, value: t }));
  }

  /* ================================================================
     NATIVE CANVAS CHART (no Chart.js)
  ================================================================ */
  function chartTheme(dark) {
    return dark ? {
      text: '#c9d4ea', grid: 'rgba(255,255,255,.10)', axis: 'rgba(255,255,255,.25)',
      tooltipBg: '#22263a', tooltipText: '#e8ecf6'
    } : {
      text: '#3a4152', grid: 'rgba(0,0,0,.08)', axis: 'rgba(0,0,0,.25)',
      tooltipBg: '#ffffff', tooltipText: '#1b1f27'
    };
  }

  function attachChartTooltip(canvas) {
    try {
      if (canvas.__mwctTipBound) return;
      canvas.__mwctTipBound = true;
      const tip = document.createElement('div');
      tip.className = 'mwct-tooltip';
      canvas.parentElement.appendChild(tip);
      canvas.addEventListener('mousemove', ev => {
        try {
          const st = canvas.__mwctChartState;
          if (!st || !st.labels.length) { tip.style.display = 'none'; return; }
          const rect = canvas.getBoundingClientRect();
          const x = ev.clientX - rect.left;
          const slot = st.plotW / Math.max(1, st.labels.length);
          let idx = Math.floor((x - st.padL) / slot);
          idx = Math.max(0, Math.min(st.labels.length - 1, idx));
          const lines = [st.labels[idx]];
          (st.datasets || []).forEach(ds => {
            const v = ds.data[idx];
            if (v !== undefined) lines.push(`${ds.label}: ${Number(v).toLocaleString()}`);
          });
          tip.textContent = lines.join('\n');
          tip.style.whiteSpace = 'pre';
          tip.style.display = 'block';
          const tw = tip.offsetWidth, th = tip.offsetHeight;
          let lx = ev.clientX - rect.left + 12;
          if (lx + tw > rect.width - 6) lx = lx - tw - 18;
          tip.style.left = lx + 'px';
          tip.style.top = Math.max(2, Math.min(rect.height - th - 4, ev.clientY - rect.top - th - 6)) + 'px';
        } catch (_) { tip.style.display = 'none'; }
      });
      canvas.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
    } catch (_) {}
  }

  function drawChart(canvas, labels, datasets, opts) {
    try {
      if (!canvas || !canvas.getContext) return;
      opts = opts || {};
      const dark = !!opts.dark;
      const th = chartTheme(dark);
      labels = labels || [];
      datasets = (datasets || []).filter(ds => Array.isArray(ds.data));
      const type = opts.type === 'line' ? 'line' : 'bar';

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || canvas.parentElement.clientWidth || 600;
      const cssH = canvas.clientHeight || canvas.parentElement.clientHeight || 260;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const padL = 48, padR = 10, padT = 26, padB = 30;
      const plotW = Math.max(10, cssW - padL - padR);
      const plotH = Math.max(10, cssH - padT - padB);

      const stacked = type === 'bar' && !!opts.stacked;
      let max = 0;
      if (stacked) {
        labels.forEach((_, i) => {
          let s = 0;
          datasets.forEach(ds => { const v = Number(ds.data[i]) || 0; if (v > 0) s += v; });
          if (s > max) max = s;
        });
      } else {
        datasets.forEach(ds => ds.data.forEach(v => { if (Number(v) > max) max = Number(v); }));
      }
      if (!max) max = 1;
      // Scala "rotonda": 4 tacche con passo 1/2/5 × 10^n
      const rawStep = max / 4;
      const mag = Math.pow(10, Math.floor(Math.log10(rawStep)));
      const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= rawStep) || rawStep;
      const niceMax = step * 4;

      ctx.font = '11px Segoe UI, system-ui, sans-serif';
      ctx.strokeStyle = th.grid;
      ctx.fillStyle = th.text;
      ctx.lineWidth = 1;

      for (let g = 0; g <= 4; g++) {
        const val = niceMax * g / 4;
        const y = padT + plotH - (plotH * g / 4);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        ctx.fillText(Math.round(val).toLocaleString(), padL - 6, y);
      }

      const n = labels.length;
      const slot = plotW / Math.max(1, n);
      const tickStep = Math.max(1, Math.ceil(n / 10));
      ctx.textAlign = 'center'; ctx.textBaseline = 'top';
      for (let i = 0; i < n; i += tickStep) {
        const x = padL + slot * i + slot / 2;
        const lbl = String(labels[i]).slice(5); // MM-DD
        ctx.fillText(lbl, Math.min(cssW - 14, Math.max(padL + 8, x)), padT + plotH + 6);
      }

      const yOf = v => padT + plotH - (Number(v) / niceMax) * plotH;

      // Evidenzia il giorno selezionato
      if (Number.isInteger(opts.highlight) && opts.highlight >= 0 && opts.highlight < n) {
        ctx.fillStyle = dark ? 'rgba(255,255,255,.10)' : 'rgba(0,0,0,.07)';
        ctx.fillRect(padL + slot * opts.highlight, padT, Math.max(1, slot), plotH);
      }

      if (stacked) {
        // Barre impilate: larghezza minima 1px anche con centinaia di giorni
        const barW = Math.max(1, slot > 3 ? slot * 0.72 : slot);
        for (let i = 0; i < n; i++) {
          let acc = 0;
          const x = padL + slot * i + (slot - barW) / 2;
          datasets.forEach(ds => {
            const v = Number(ds.data[i]) || 0;
            if (v <= 0) return;
            const y0 = yOf(acc), y1 = yOf(acc + v);
            ctx.fillStyle = ds.backgroundColor || ds.borderColor || 'rgba(63,81,181,.95)';
            ctx.fillRect(x, y1, barW, Math.max(1, y0 - y1));
            acc += v;
          });
        }
      }

      datasets.forEach((ds, di) => {
        const color = ds.borderColor || 'rgba(63,81,181,.95)';
        if (stacked) return;
        if (type === 'bar') {
          const groupW = Math.max(1, slot * 0.72);
          const barW = Math.max(1, groupW / Math.max(1, datasets.length));
          ctx.fillStyle = ds.backgroundColor || color;
          ds.data.forEach((v, i) => {
            const val = Number(v) || 0;
            if (val <= 0) return;
            const x = padL + slot * i + (slot - groupW) / 2 + barW * di;
            const y = yOf(val);
            // prima era barW - 1 → larghezza 0 con molti giorni (grafico vuoto)
            ctx.fillRect(x, y, Math.max(1, barW > 3 ? barW - 1 : barW), padT + plotH - y);
          });
        } else {
          ctx.strokeStyle = color;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ds.data.forEach((v, i) => {
            const x = padL + slot * i + slot / 2;
            const y = yOf(Number(v) || 0);
            if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.fillStyle = color;
          ds.data.forEach((v, i) => {
            const x = padL + slot * i + slot / 2;
            const y = yOf(Number(v) || 0);
            ctx.beginPath(); ctx.arc(x, y, 2.4, 0, Math.PI * 2); ctx.fill();
          });
        }
      });

      // legend
      let lx = padL;
      ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      datasets.forEach(ds => {
        const color = ds.borderColor || 'rgba(63,81,181,.95)';
        ctx.fillStyle = color;
        ctx.fillRect(lx, 8, 9, 9);
        lx += 13;
        ctx.fillStyle = th.text;
        ctx.fillText(ds.label || '', lx, 12);
        lx += ctx.measureText(ds.label || '').width + 14;
      });

      canvas.__mwctChartState = { labels, datasets, padL, plotW, onClick: opts.onClick || null };
      attachChartTooltip(canvas);
      if (!canvas.__mwctClickBound) {
        canvas.__mwctClickBound = true;
        canvas.addEventListener('click', ev => {
          try {
            const st = canvas.__mwctChartState;
            if (!st || !st.onClick || !st.labels.length) return;
            const rect = canvas.getBoundingClientRect();
            const slotW = st.plotW / Math.max(1, st.labels.length);
            let idx = Math.floor((ev.clientX - rect.left - st.padL) / slotW);
            idx = Math.max(0, Math.min(st.labels.length - 1, idx));
            st.onClick(idx);
          } catch (_) {}
        });
      }
    } catch (e) {
      console.debug('[MWCT] drawChart:', e && e.message);
    }
  }

  function drawBarChart(canvas, labels, datasets, opts) {
    drawChart(canvas, labels, datasets, Object.assign({ type: 'bar' }, opts || {}));
  }

  /* ================================================================
     POINTS DATA (point-bill API, aggregazione per giorno UTC)
  ================================================================ */
  async function fetchPointsHits() {
    const j = await fetchJson('https://makerworld.com/api/v1/point-service/point-bill/my?filter=all&limit=10000');
    const hits = Array.isArray(j && j.hits) ? j.hits.slice()
      : (Array.isArray(j && j.records) ? j.records.slice()
      : (Array.isArray(j && j.data) ? j.data.slice() : []));
    hits.sort((a, b) => new Date(a.createTime || a.createdAt) - new Date(b.createTime || b.createdAt));
    return hits;
  }

  function modelTitleFromEntry(entry) {
    try {
      const t = entry.type || '';
      if (t === 'boost_exchange_point' && entry.extInfoBoostExchangePoint && entry.extInfoBoostExchangePoint.designTitle)
        return String(entry.extInfoBoostExchangePoint.designTitle).trim();
      if (t === 'instance_reward_v2' && entry.instanceRewardV2 && entry.instanceRewardV2.designTitle)
        return String(entry.instanceRewardV2.designTitle).trim();
      if (t === 'design_reward_v2' && entry.designRewardV2 && entry.designRewardV2.title)
        return String(entry.designRewardV2.title).trim();
    } catch (_) {}
    return null;
  }

  function aggregateHits(hits) {
    const dateMap = new Map();
    const modelMap = new Map();
    const dayEntries = new Map(); // dateKey → [{ time, title, type, reg, exc }]
    hits.forEach(entry => {
      const when = entry.createTime || entry.createdAt;
      if (!when) return;
      const d = new Date(when);
      const dateKey = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const reg = Number(entry.pointChangeRegular) || 0;
      const exc = Number(entry.pointChangeExclusive) || 0;
      if (!dateMap.has(dateKey)) dateMap.set(dateKey, { regular: 0, exclusivePos: 0, exclusiveOut: 0, out: 0 });
      const o = dateMap.get(dateKey);
      if (reg !== 0) { if (reg >= 0) o.regular += reg; else o.out += Math.abs(reg); }
      if (exc !== 0) {
        if (exc >= 0) o.exclusivePos += exc;
        else { o.exclusiveOut += Math.abs(exc); o.out += Math.abs(exc); }
      }
      const title = modelTitleFromEntry(entry);
      if (reg !== 0 || exc !== 0) {
        if (!dayEntries.has(dateKey)) dayEntries.set(dateKey, []);
        dayEntries.get(dateKey).push({
          time: d, title: title || null, type: entry.type || '',
          reg: Math.round(reg * 100) / 100, exc: Math.round(exc * 100) / 100
        });
      }
      if (title) {
        const posReg = Number(entry.pointChangeRegular) > 0 ? Number(entry.pointChangeRegular) : 0;
        const posExc = Number(entry.pointChangeExclusive) > 0 ? Number(entry.pointChangeExclusive) : 0;
        const pts = Math.round((posReg + posExc) * 100) / 100;
        if (pts > 0) {
          if (!modelMap.has(title)) modelMap.set(title, { total: 0, reg: 0, exc: 0, lastDate: null });
          const m = modelMap.get(title);
          m.total = Math.round((m.total + pts) * 100) / 100;
          m.reg = Math.round((m.reg + posReg) * 100) / 100;
          m.exc = Math.round((m.exc + posExc) * 100) / 100;
          m.lastDate = dateKey;
        }
      }
    });

    const labels = Array.from(dateMap.keys()).sort();
    const dailyRegular = labels.map(k => Math.round((dateMap.get(k).regular || 0) * 100) / 100);
    const dailyExclusiveEarned = labels.map(k => Math.round((dateMap.get(k).exclusivePos || 0) * 100) / 100);
    const dailyExclusiveOut = labels.map(k => Math.round((dateMap.get(k).exclusiveOut || 0) * 100) / 100);
    const dailyOut = labels.map(k => Math.round((dateMap.get(k).out || 0) * 100) / 100);
    const dailyExclusiveNet = labels.map((k, i) =>
      Math.round(((dailyExclusiveEarned[i] || 0) - (dailyExclusiveOut[i] || 0)) * 100) / 100);

    const cumulativeExclusive = [];
    dailyExclusiveNet.reduce((acc, cur) => {
      const next = acc + cur; cumulativeExclusive.push(next); return next;
    }, 0);

    const monthMap = new Map();
    labels.forEach((d, i) => {
      const mk = d.slice(0, 7);
      if (!monthMap.has(mk)) monthMap.set(mk, { exclusiveEarned: 0, exclusiveRedeemed: 0, days: 0 });
      const o = monthMap.get(mk);
      o.exclusiveEarned += dailyExclusiveEarned[i] || 0;
      o.exclusiveRedeemed += dailyExclusiveOut[i] || 0;
      o.days += 1;
    });

    return {
      labels, dateMap, dayEntries,
      dailyRegular, dailyExclusiveEarned, dailyExclusiveOut, dailyOut,
      cumulativeExclusive, monthMap, modelMap
    };
  }

  /* Total points: _next/data points.json → pageProps.pointInfo.point */
  async function fetchTotalPoints() {
    try {
      const id = getBuildId();
      if (id) {
        const j = await fetchJson(`https://makerworld.com/_next/data/${id}/${pageLang()}/points.json`);
        const info = tryPaths(j, [
          ['pageProps', 'pointInfo'],
          ['props', 'pageProps', 'pointInfo']
        ]);
        if (info) {
          const v = Number(info.point ?? info.availablePoint ?? info.totalPoint);
          if (Number.isFinite(v)) return v;
        }
      }
    } catch (_) {}
    try {
      const v = await MWCT_API.totalPoints();
      if (v !== null && v !== undefined) return Number(v);
    } catch (_) {}
    return null;
  }

  /* ================================================================
     GIFT CARD INDICATOR
  ================================================================ */
  function detectMarket() {
    try {
      const sel = document.getElementsByClassName('MuiSelect-nativeInput')[0];
      if (sel && sel.value) return sel.value;
    } catch (_) {}
    return null;
  }

  function startMarketPolling(rootEl) {
    try {
      if (marketTimer) return;
      marketTimer = setInterval(() => {
        try {
          const cur = detectMarket();
          if (cur && cur !== rootEl.__mwctMarket) {
            rootEl.__mwctMarket = cur;
            if (rootEl.isConnected) renderGiftcardsIndicator(rootEl);
          }
          if (!rootEl.isConnected && marketTimer) { clearInterval(marketTimer); marketTimer = null; }
        } catch (_) {}
      }, 2000);
      rootEl.__mwctMarket = detectMarket();
    } catch (_) {}
  }

  async function renderGiftcardsIndicator(box) {
    try {
      box.textContent = '';
      box.appendChild(h('div', 'mwct-sub', '…'));
      const market = box.__mwctMarket || detectMarket();
      if (!market) {
        box.textContent = '';
        box.appendChild(h('div', 'mwct-sub',
          t('noMarket')));
        return;
      }

      const j = await fetchJson(
        `https://makerworld.com/api/v1/point-service/product/products?shop=${encodeURIComponent(market)}`);
      const hits = (j && (j.hits || j.products || j.data || j.list)) || [];
      const cards = (Array.isArray(hits) ? hits : [])
        .filter(p => p && p.title && /Gift Card for/i.test(p.title) && Number(p.price) > 0)
        .sort((a, b) => Number(a.price) - Number(b.price));
      if (!cards.length) {
        box.textContent = '';
        box.appendChild(h('div', 'mwct-sub', t('noGiftMarket')));
        return;
      }
      const gc = cards[0];
      const price = Number(gc.price);
      let value = null, currency = null;
      try {
        const src = gc.selfBuiltGiftcard || gc.giftcard || {};
        value = Number(src.value) || null;
        currency = (src.shop && src.shop.currency) || null;
      } catch (_) {}
      const realValue = !!value;
      if (!value) value = price * (currency === 'USD' ? POINT_TO_USD : POINT_TO_EUR); // riserva: tasso noto
      const symbols = { USD: '$', EUR: '€', GBP: '£', CNY: '¥', JPY: '¥', KRW: '₩', AUD: 'A$', CAD: 'C$', BRL: 'R$' };
      const sym = symbols[currency] || (currency || '€');
      if (realValue && price) saveRate(currency, value / price);

      const totalPoints = await fetchTotalPoints();
      box.textContent = '';
      if (totalPoints === null) {
        box.appendChild(h('div', 'mwct-sub', t('noTotal')));
        return;
      }
      const count = Math.floor(totalPoints / price);
      const remaining = price - (totalPoints % price);
      const card = h('div', 'mwct-card');
      card.style.background = 'linear-gradient(90deg,rgba(255,213,79,.22),rgba(255,193,7,.12))';
      const strong = h('div', null,
        t('giftCount', { n: count, s: count !== 1 ? 's' : '' }) +
        (count > 0 ? t('giftNext', { r: remaining.toLocaleString(LOCALE()) }) : ''));
      strong.style.fontWeight = '800';
      strong.style.fontSize = '16px';
      strong.style.color = '#e08000';
      const sub = h('div', 'mwct-sub',
        t('giftSub', { tot: sym + (value * count).toFixed(2), price: price.toLocaleString(LOCALE()), pts: totalPoints.toLocaleString(LOCALE()) }));
      card.append(strong, sub);

      const prog = h('div', 'mwct-progress');
      const fill = h('div', 'mwct-progress-bar');
      fill.style.width = Math.min(100, Math.round((totalPoints % price) / price * 100)) + '%';
      prog.appendChild(fill);
      card.appendChild(prog);
      box.appendChild(card);
    } catch (e) {
      try {
        box.textContent = '';
        box.appendChild(h('div', 'mwct-sub', t('noGift')));
      } catch (_) {}
    }
  }

  /* ================================================================
     PROFILE PAGE INJECT — /en/@handle
  ================================================================ */
  /* Punti di oggi/ieri (UTC, come MakerWorld) — cache 60 s per non
     ripetere la chiamata point-bill a ogni re-render. */
  let _aggCache = { t: 0, agg: null, p: null };
  // Storico punti aggregato, condiviso da profilo e card (cache 60 s)
  async function getPointsAgg() {
    if (_aggCache.agg && Date.now() - _aggCache.t < 60000) return _aggCache.agg;
    if (_aggCache.p) return _aggCache.p;
    _aggCache.p = fetchPointsHits().then(h => {
      const agg = aggregateHits(h);
      _aggCache = { t: Date.now(), agg, p: null };
      return agg;
    }).catch(e => { _aggCache.p = null; throw e; });
    return _aggCache.p;
  }

  async function fetchTodayPoints() {
    const agg = await getPointsAgg();
    const pick = k => {
      const o = agg.dateMap.get(k);
      return o ? { reg: Math.round(o.regular * 100) / 100, exc: Math.round(o.exclusivePos * 100) / 100 }
               : { reg: 0, exc: 0 };
    };
    return { today: pick(ymd(new Date())), yesterday: pick(yesterdayYmd()) };
  }

  function attachProfileCounts() {
    try {
      const match = (location.pathname || '').match(/^\/[a-z]{2}(?:-[a-z]{2})?\/@([^\/?#]+)/i);
      if (!match) return;
      const wrap = document.getElementById('userInfo_wrap');
      if (!wrap) return;
      // Controlla la presenza reale del nodo (non un flag): se React lo
      // cancella viene reinserito senza bisogno di F5.
      if (wrap.querySelector('#mw-profile-counts')) return;
      if (wrap.dataset.mwProfileLoading === '1') return;
      wrap.dataset.mwProfileLoading = '1';
      const handleFromUrl = decodeURIComponent(match[1]).toLowerCase();

      function render(user) {
        try {
          if (!user) return;
          const handleFromJson = String(user.handle || user.username || user.name || '').toLowerCase();
          if (handleFromJson !== handleFromUrl) return; // solo sul proprio profilo
          if (wrap.querySelector('#mw-profile-counts')) return;

          const mwc = user.MWCount || {};
          const num = v => (typeof v === 'number' ? v : null);
          const downloads = num(mwc.myDesignDownloadCount);
          const prints    = num(mwc.myDesignPrintCount);

          const node = h('div');
          node.id = 'mw-profile-counts';
          node.setAttribute('data-dark', pageIsDark() ? '1' : '0');

          // Tessere download / stampe (numeri esatti, MakerWorld mostra "54.9 k")
          const tiles = h('div', 'mwct-pc-tiles');
          [[t('downloads'), downloads], [t('prints'), prints]].forEach(([label, v]) => {
            if (v === null) return;
            const t = h('div', 'mwct-pc-tile');
            t.append(h('div', 'mwct-pc-num', v.toLocaleString(LOCALE())), h('div', 'mwct-pc-lbl', label));
            tiles.appendChild(t);
          });
          node.appendChild(tiles);

          // Punti di oggi
          const today = h('div', 'mwct-pc-today');
          today.innerHTML = `<div class="mwct-pc-row"><span class="mwct-pc-cap">${t('today')}</span>` +
            `<span class="mwct-pc-pts">…</span></div><div class="mwct-pc-sub">${t('loadingPts')}</div>`;
          node.appendChild(today);

          // Valori REALI al cambio gift card (524 pts = 40 €, 490 pts = 40 $):
          // punti guadagnati da sempre (dallo storico) e saldo attuale.
          const earnBox = h('div', 'mwct-pc-est');
          const mkRow = label => {
            const r = h('div', 'mwct-pc-erow');
            const right = h('span', 'mwct-pc-right');
            const ptsEl = h('span', 'mwct-pc-ptsv', '');
            const v = h('span', 'mwct-pc-money', '…');
            right.append(v, ptsEl);
            r.append(h('span', 'mwct-pc-cap', label), right);
            earnBox.appendChild(r);
            return pts => {
              if (pts === null || pts === undefined || !isFinite(pts)) { ptsEl.textContent = ''; v.textContent = '–'; return; }
              ptsEl.textContent = fmtN(pts) + ' pts';
              v.textContent = money(pts);
              r.title = moneyTip(pts);
            };
          };
          const setEarned = mkRow(t('earnedTotal'));
          const setBalance = mkRow(t('balance'));
          node.appendChild(earnBox);
          getPointsAgg().then(agg => {
            const sum = a => a.reduce((x, y) => x + (y > 0 ? y : 0), 0);
            setEarned(Math.round((sum(agg.dailyRegular) + sum(agg.dailyExclusiveEarned)) * 100) / 100);
          }).catch(() => setEarned(null));
          fetchTotalPoints().then(setBalance).catch(() => setBalance(null));

          // Piccolo cuore per le donazioni
          try {
            const heart = hAttr('a', {
              class: 'mwct-heart', href: DONATE_URL, target: '_blank', rel: 'noopener noreferrer',
              title: t('supportTip')
            });
            heart.innerHTML = `❤<span>${t('supportShort')}</span>`;
            node.appendChild(heart);
          } catch (_) {}

          const first = wrap.firstElementChild;
          if (first && first.parentNode) first.parentNode.insertBefore(node, first.nextSibling);
          else wrap.appendChild(node);

          fetchTodayPoints().then(({ today: td, yesterday: yd }) => {
            const tot = td.reg + td.exc, ytot = yd.reg + yd.exc;
            today.querySelector('.mwct-pc-pts').textContent = `+${fmtN(tot)} pts`;
            const parts = [`regular ${fmtN(td.reg)}`, `exclusive ${fmtN(td.exc)}`];
            if (tot > 0) { parts.push(money(tot)); today.title = moneyTip(tot); }
            today.querySelector('.mwct-pc-sub').textContent = parts.join(' · ') + `  —  ${t('yesterday')} +${fmtN(ytot)}`;
          }).catch(() => {
            today.querySelector('.mwct-pc-pts').textContent = '–';
            today.querySelector('.mwct-pc-sub').textContent = t('ptsNA');
          });
        } catch (_) {}
      }

      const done = () => { wrap.dataset.mwProfileLoading = ''; };
      // Dati freschi da en.json (il __NEXT_DATA__ in pagina è quello del
      // primo caricamento e invecchia navigando); fallback su __NEXT_DATA__.
      const fromNextData = () => {
        try {
          const nd = document.getElementById('__NEXT_DATA__');
          const j = nd ? JSON.parse(nd.textContent || '{}') : {};
          const pp = j.pageProps || (j.props && j.props.pageProps);
          return pp && pp.session && pp.session.user;
        } catch (_) { return null; }
      };
      const buildId = getBuildId();
      if (!buildId) { render(fromNextData()); done(); return; }
      fetchJson(`https://makerworld.com/_next/data/${buildId}/${pageLang()}.json`)
        .then(j => {
          const pp = j.pageProps || (j.props && j.props.pageProps);
          render((pp && pp.session && pp.session.user) || fromNextData());
        })
        .catch(() => render(fromNextData()))
        .finally(done);
    } catch (_) {}
  }

  /* ================================================================
     MODEL CARDS INJECT — pagina profilo /en/@handle
     Usa API: /api/v1/design-service/published/{uid}/design
     Inietta Views (non mostrate da MakerWorld) sotto ogni card.
     MutationObserver dedicato per React re-render e infinite scroll.
  ================================================================ */
  let _cardDataCache = null; // { handle, models: Map<id, data> }
  let _cardObserver  = null;
  let _cardLoading   = null; // handle in caricamento

  /* Cerca il numero di visualizzazioni (click sulla scheda) in un oggetto
     modello. Il nome del campo non è documentato: prima nomi noti, poi
     qualunque chiave numerica che contenga view/visit/read/click.
     Esclude "exposure"/"impression" (= comparse in lista, non click). */
  function pickViews(m) {
    if (!m || typeof m !== 'object') return null;
    const num = v => {
      if (typeof v === 'number' && Number.isFinite(v)) return v;
      if (v && typeof v === 'object' && typeof v.default === 'number') return v.default; // {default: n}
      return null;
    };
    for (const k of ['viewCount', 'visitCount', 'views', 'pageView', 'pageViewCount', 'pv', 'readCount', 'clickCount', 'designViewCount']) {
      const v = num(m[k]);
      if (v !== null) return v;
    }
    for (const k of Object.keys(m)) {
      if (/expos|impress|review|preview/i.test(k)) continue;
      if (/view|visit|read|click/i.test(k)) {
        const v = num(m[k]);
        if (v !== null) return v;
      }
    }
    return null;
  }

  // Views dei propri modelli dal creator center (dall'inizio a ieri)
  async function fetchCreatorViews() {
    try {
      const id = getBuildId();
      if (!id) return null;
      const j = await fetchJson(
        `https://makerworld.com/_next/data/${id}/${pageLang()}/my/data-overview/model.json?startDate=2022-01-01&endDate=${yesterdayYmd()}`);
      const arr = tryPaths(j, [
        ['props', 'pageProps', 'statisticalList'],
        ['pageProps', 'statisticalList'],
        ['props', 'pageProps', 'data', 'statisticalList']
      ]);
      if (!Array.isArray(arr) || !arr.length) {
        return null;
      }
      const out = new Map();
      arr.forEach(m => {
        const v = pickViews(m);
        const mid = m.designId ?? m.id;
        if (v !== null && mid != null) out.set(String(mid), v);
      });
      return out;
    } catch (e) {
      return null;
    }
  }

  const normTitle = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

  // Handle dell'utente loggato (cache): serve a capire se il profilo è il proprio
  let _myHandle;
  async function getMyHandle() {
    if (_myHandle !== undefined) return _myHandle;
    const fromUser = u => (u && String(u.handle || u.username || u.name || '').replace(/^@/, '').toLowerCase()) || null;
    try {
      const id = getBuildId();
      if (id) {
        const j = await fetchJson(`https://makerworld.com/_next/data/${id}/${pageLang()}.json`);
        const pp = j.pageProps || (j.props && j.props.pageProps);
        _myHandle = fromUser(pp && pp.session && pp.session.user);
        if (_myHandle) return _myHandle;
      }
    } catch (_) {}
    try {
      const nd = document.getElementById('__NEXT_DATA__');
      const j = nd ? JSON.parse(nd.textContent || '{}') : {};
      _myHandle = fromUser(j.props && j.props.pageProps && j.props.pageProps.session && j.props.pageProps.session.user);
    } catch (_) { _myHandle = null; }
    return _myHandle;
  }

  async function attachModelCardStats() {
    try {
      // Funziona su /en/@handle, /en/@handle/upload, /en/@handle/collections, ecc.
      // E su chiunque usi il plugin, non solo il proprio profilo
      const makerMatch = location.pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)\/@([^/?#\/]+)/i);
      if (!makerMatch) return;
      const lang   = makerMatch[1];
      const handle = decodeURIComponent(makerMatch[2]);

      // Cache valida per questo handle → inietta subito + observer
      if (_cardDataCache && _cardDataCache.handle === handle) {
        injectCardBadges(_cardDataCache.models, lang);
        if (!_cardObserver) setupCardObserver(_cardDataCache.models, lang);
        return;
      }

      // Evita caricamenti paralleli per lo stesso handle
      if (_cardLoading === handle) return;
      _cardLoading = handle;

      // Reset observer vecchio
      if (_cardObserver) { try { _cardObserver.disconnect(); } catch (_) {} _cardObserver = null; }

      // 1. Legge userId da __NEXT_DATA__ già in pagina
      let userId = null;
      try {
        const nd = document.getElementById('__NEXT_DATA__');
        if (nd) {
          const j = JSON.parse(nd.textContent || '{}');
          const pp = j.props?.pageProps || {};
          // __NEXT_DATA__ è quello del PRIMO caricamento: va usato solo se
          // l'handle corrisponde, altrimenti navigando si prende l'utente sbagliato.
          const same = o => o && String(o.handle || o.name || '').replace(/^@/, '').toLowerCase() === handle.toLowerCase();
          userId = (same(pp.userInfo) && pp.userInfo.uid)
                || (same(pp.profile) && pp.profile.uid)
                || (same(pp.session?.user) && pp.session.user.uid)
                || null;
        }
      } catch (_) {}

      // Fallback: fetch la pagina profilo per estrarre userId
      if (!userId) {
        try {
          const r = await fetch(
            `https://makerworld.com/${lang}/@${encodeURIComponent(handle)}`,
            { credentials: 'same-origin' }
          );
          if (r.ok) {
            const html = await r.text();
            const doc  = new DOMParser().parseFromString(html, 'text/html');
            const nd2  = doc.getElementById('__NEXT_DATA__');
            if (nd2) {
              const j = JSON.parse(nd2.textContent || '{}');
              userId = j.props?.pageProps?.userInfo?.uid || null;
            }
          }
        } catch (_) {}
      }
      if (!userId) { console.debug('[MWCT] userId non trovato per @' + handle); return; }

      // 2. Pagina tutti i modelli con l'API reale
      const allModels = new Map();
      let offset = 0, total = Infinity;
      while (offset < total) {
        const r = await fetch(
          `https://makerworld.com/api/v1/design-service/published/${userId}/design` +
          `?handle=%40${encodeURIComponent(handle)}&limit=20&offset=${offset}&lang=${lang}`,
          { credentials: 'same-origin' }
        );
        if (!r.ok) break;
        const j = await r.json();
        total = Number(j.total) || 0;
        const hits = Array.isArray(j.hits) ? j.hits : [];
        if (!hits.length) break;
        
        
        hits.forEach(m => allModels.set(String(m.id), {
          downloadCount: m.downloadCount ?? 0,
          printCount:    m.printCount    ?? 0,
          viewCount:     pickViews(m),
          likeCount:     m.likeCount     ?? null,
          title:         String(m.title || '').trim()
        }));
        offset += hits.length;
        if (offset >= total) break;
      }

      if (!allModels.size) return;

      // 3. Se l'API pubblica non dà le views, prova il creator center
      //    (/my/data-overview/model.json) — funziona solo sui PROPRI modelli.
      const missing = Array.from(allModels.values()).every(d => !d.viewCount);
      if (missing) {
        const views = await fetchCreatorViews();
        if (views && views.size) {
          views.forEach((v, id) => { const d = allModels.get(id); if (d) d.viewCount = v; });
        }
      }
      // 4. Punti REALI per modello dallo storico punti — solo sul proprio profilo
      try {
        const me = await getMyHandle();
        if (me && me === handle.toLowerCase()) {
          const agg = await getPointsAgg();
          const byTitle = new Map();
          agg.modelMap.forEach((o, title) => byTitle.set(normTitle(title), o));
          allModels.forEach(d => {
            const o = d.title && byTitle.get(normTitle(d.title));
            if (o) d.real = { pts: o.total, reg: o.reg || 0, exc: o.exc || 0 };
            else d.real = null;
          });
          allModels.__own = true;
        }
      } catch (_) {}

      _cardDataCache = { handle, models: allModels };
      injectCardBadges(allModels, lang);
      setupCardObserver(allModels, lang);

    } catch (e) {
      console.debug('[MWCT] attachModelCardStats:', e && e.message);
    } finally {
      _cardLoading = null;
    }
  }

  function injectCardBadges(models, lang) {
    try {
      const dark = pageIsDark();
      // I link delle card sono tipo /en/models/123456-nome-modello#profileId-...
      // quindi si estrae l'id con una regex invece di un match esatto sull'href.
      const seen = new Set();
      document.querySelectorAll('a[href*="/models/"]').forEach(link => {
        const m = (link.getAttribute('href') || '').match(/\/models\/(\d+)/);
        if (!m) return;
        const id = m[1];
        if (seen.has(id)) return;          // più link per la stessa card (immagine + titolo)
        seen.add(id);
        const data = models.get(id);
        if (!data) return;
        // Se React ha ridisegnato la card il badge sparisce → viene rimesso
        if (document.querySelector(`.mwct-card-badge[data-mwct-id="${id}"]`)) return;
        const card = link.parentElement;
        if (!card) return;

        const wdl = (data.downloadCount || 0) + (data.printCount || 0) * 2;
        const badge = document.createElement('div');
        badge.className = 'mwct-card-badge';
        badge.setAttribute('data-mwct-id', id);
        badge.setAttribute('data-dark', dark ? '1' : '0');

        // Like/download/stampe li mostra già MakerWorld: qui solo le VIEWS
        const rows = [
          data.viewCount != null && { icon: '👁', val: Number(data.viewCount).toLocaleString(LOCALE()), tip: t('viewsTip') },
        ].filter(Boolean);

        badge.innerHTML = rows.map(r =>
          `<span class="mwct-card-stat" title="${r.tip}">` +
          `<span class="mwct-card-icon">${r.icon}</span>${r.val}</span>`
        ).join('');

        // Guadagno: punti REALI dallo storico (proprio profilo) oppure stima WDL
        try {
          const extra = document.createElement('span');
          extra.className = 'mwct-card-stat mwct-card-earn';
          if (data.real && data.real.pts > 0) {
            extra.textContent = `🪙 ${fmtN(data.real.pts)} pts · ${money(data.real.pts)}`;
            extra.title = t('realPtsTip', { reg: fmtN(data.real.reg), exc: fmtN(data.real.exc) }) + '\n' + moneyTip(data.real.pts);
            badge.appendChild(extra);
          } else if (wdl > 0) {
            const pts = MWCT_API.estimatePoints(data.downloadCount || 0, data.printCount || 0, {}).pts;
            if (pts > 0) {
              extra.textContent = `WDL ${wdl.toLocaleString(LOCALE())} · ≈ ${money(pts)}`;
              extra.title = t('wdlTip') + '\n' + moneyTip(pts);
              extra.classList.add('est');
              badge.appendChild(extra);
            } else if (models.__own && data.real === null) {
              extra.textContent = `WDL ${wdl.toLocaleString(LOCALE())} · 0 pts`;
              extra.title = t('noPtsTip');
              extra.classList.add('est');
              badge.appendChild(extra);
            }
          }
        } catch (_) {}

        // Niente da mostrare → badge nascosto (resta come marcatore "già fatto")
        if (!badge.childNodes.length) badge.style.display = 'none';
        card.appendChild(badge);
      });
    } catch (_) {}
  }

  function setupCardObserver(models, lang) {
    // Disconnetti observer precedente
    if (_cardObserver) { try { _cardObserver.disconnect(); } catch (_) {} _cardObserver = null; }

    // Osserva tutto il body: il container delle card viene sostituito da React
    // al cambio tab, quindi osservarne uno specifico non basta. Debounce 250 ms.
    let t = null;
    _cardObserver = new MutationObserver(() => {
      clearTimeout(t);
      t = setTimeout(() => injectCardBadges(models, lang), 250);
    });
    _cardObserver.observe(document.body, { childList: true, subtree: true });
  }
  function attachPointsChart() {
    try {
      if (!/^\/[a-z]{2}(-[a-z]{2})?\/points/i.test(location.pathname)) return;
      if (document.getElementById('mwct-points-root')) return;

      // Il pannello va dentro il primo figlio di .pageContent
      function findInsertTarget() {
        const pc = document.querySelector('.pageContent');
        if (pc && pc.firstElementChild) return pc.firstElementChild;
        // Nessun fallback "largo": se React non ha ancora renderizzato
        // .pageContent si riprova al prossimo giro dell'observer.
        return null;
      }

      const insertTarget = findInsertTarget();
      if (!insertTarget) {
        console.debug('[MWCT] .pageContent non ancora pronto, riprovo più tardi');
        return;
      }

      const dark = pageIsDark();
      const root = document.createElement('div');
      root.id = 'mwct-points-root';
      root.setAttribute('data-dark', dark ? '1' : '0');

      /* ---------- static skeleton ---------- */
      root.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;padding-right:150px;">
          <h3 class="mwct-h3">${t('pointsTitle')}</h3>
        </div>
        <a class="mwct-donate mwct-donate-abs" target="_blank" rel="noopener noreferrer"
           href="${DONATE_URL}">${t('support')}</a>
        <div id="mw-giftcards-indicator"></div>
        <div id="mwct-tabs">
          <button class="mwct-tab active" data-tab="overview" type="button">${t('tabOverview')}</button>
          <button class="mwct-tab" data-tab="models" type="button">${t('tabModels')}</button>
          <button class="mwct-tab" data-tab="global" type="button">${t('tabGlobal')}</button>
        </div>

        <div id="mwct-panel-overview">
          <div id="mwct-last-info" class="mwct-card">
            <div class="mwct-grid2" style="align-items:center;">
              <div id="mwct-last-amount" class="mwct-lastamount">0 pts</div>
              <div style="flex:1;min-width:0;">
                <div id="mwct-last-desc" class="mwct-sub">${t('noActivity')}</div>
                <div id="mwct-last-small" class="mwct-sub">${t('exclShown')}</div>
              </div>
            </div>
          </div>
          <div class="mwct-grid2">
            <div class="mwct-chartwrap">
              <div class="mwct-chartnav">
                <button class="mwct-navbtn" data-nav="first" type="button" title="${t('navFirst')}">«</button>
                <button class="mwct-navbtn" data-nav="prev" type="button" title="${t('navPrev')}">‹</button>
                <select id="mwct-win" class="mwct-select" title="${t('visibleDays')}">
                  <option value="14">${t('nDays', { n: 14 })}</option>
                  <option value="30" selected>${t('nDays', { n: 30 })}</option>
                  <option value="60">${t('nDays', { n: 60 })}</option>
                  <option value="90">${t('nDays', { n: 90 })}</option>
                  <option value="0">${t('all')}</option>
                </select>
                <button class="mwct-navbtn" data-nav="next" type="button" title="${t('navNext')}">›</button>
                <button class="mwct-navbtn" data-nav="last" type="button" title="${t('navLast')}">»</button>
                <span id="mwct-win-label" class="mwct-sub" style="margin:0 0 0 6px;"></span>
              </div>
              <div class="mwct-cvbox"><canvas id="mw-points-chart"></canvas></div>
              <div id="mwct-chart-msg" class="mwct-sub">${t('loading')}</div>
              <div id="mwct-day" class="mwct-card" style="display:none"></div>
              <div id="mwct-details" style="display:none;margin-top:50px;border-top:1px dashed var(--border);padding-top:6px;max-height:400px;overflow-y:auto;"></div>
            </div>
            <div class="mwct-side">
              <button id="mwct-details-toggle" class="mwct-btn ghost sm" type="button" style="margin-bottom:12px;">${t('details')}</button>
              <div id="mwct-goal"></div>
              <div id="mwct-monthly"></div>
              <div id="mwct-predictions"></div>
            </div>
          </div>
        </div>

        <div id="mwct-panel-models" style="display:none">
          <div class="mwct-pt-row" style="flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <label class="mwct-label">${t('startDate')}
              <input id="mwct-model-start" class="mwct-dateinput" type="date" /></label>
            <label class="mwct-label">${t('metric')}
              <select id="mwct-model-metric" class="mwct-select">
                <option value="points">${t('points')}</option>
                <option value="downloads_prints">${t('dlPr')}</option>
              </select></label>
            <button id="mwct-model-refresh" class="mwct-btn sm" type="button">${t('refreshModels')}</button>
            <span class="mwct-sub">${t('endAuto')}</span>
          </div>
          <div class="mwct-grid2">
            <div style="flex:1;min-width:200px;">
              <select id="mwct-model-select" class="mwct-select" multiple size="6"></select>
              <div class="mwct-pt-row" style="margin-top:6px;">
                <button id="mwct-model-load" class="mwct-btn sm" type="button">${t('loadChart')}</button>
                <button id="mwct-model-clear" class="mwct-btn ghost sm" type="button">${t('clear')}</button>
              </div>
            </div>
            <div class="mwct-chartwrap">
              <div class="mwct-cvbox" style="height:260px;"><canvas id="mwct-model-chart"></canvas></div>
              <div id="mwct-model-msg" class="mwct-sub"></div>
            </div>
          </div>
        </div>

        <div id="mwct-panel-global" style="display:none">
          <div class="mwct-pt-row" style="flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <label class="mwct-label">${t('startDate')}
              <input id="mwct-global-start" class="mwct-dateinput" type="date" /></label>
            <button id="mwct-global-refresh" class="mwct-btn sm" type="button">${t('refreshData')}</button>
            <span class="mwct-sub">${t('endAuto')}</span>
          </div>
          <div class="mwct-cvbox" style="height:280px;"><canvas id="mwct-global-chart"></canvas></div>
          <div id="mwct-global-msg" class="mwct-sub"></div>
        </div>

        <div class="mwct-sub" style="margin-top:10px;border-top:1px dashed var(--border);padding-top:6px;">
          ${t('footer')}
        </div>
      `;
      insertTarget.appendChild(root);

      wirePointsTabs(root);
      wireModelsTab(root);
      wireGlobalTab(root);
      wireDetailsToggle(root);

      startMarketPolling(root);
      const giftDiv = root.querySelector('#mw-giftcards-indicator');
      if (giftDiv) renderGiftcardsIndicator(giftDiv).catch(() => {});
      refreshPointsData(root).catch(() => {});

      if (pointsTimer) { clearInterval(pointsTimer); pointsTimer = null; }
      pointsTimer = setInterval(() => {
        try {
          if (!root.isConnected) { clearInterval(pointsTimer); pointsTimer = null; return; }
          refreshPointsData(root).catch(() => {});
        } catch (_) {}
      }, 30000);
    } catch (e) {
      console.error('[MWCT] attachPointsChart ERROR:', e);
    }
  }

  function teardownPointsChart() {
    try {
      if (pointsTimer) { clearInterval(pointsTimer); pointsTimer = null; }
      if (marketTimer) { clearInterval(marketTimer); marketTimer = null; }
      const c = document.getElementById('mwct-points-root');
      if (c) c.remove();
      modelCache = { list: null, meta: null, details: {} };
    } catch (_) {}
  }

  /* ---------- points overview rendering ---------- */
  let LAST_AGG = null;

  async function refreshPointsData(root) {
    const msg = root.querySelector('#mwct-chart-msg');
    try {
      const hits = await fetchPointsHits();
      if (!hits.length) { if (msg) msg.textContent = t('noPointsData'); return; }
      const agg = aggregateHits(hits);
      LAST_AGG = agg;

      renderLastInfo(root, agg);
      renderGoalWidget(root, agg);
      renderMonthly(root, agg);
      renderPredictions(root, agg);
      renderDetails(root, agg);

      agg.filled = buildFilledDays(agg);
      wireOverviewChart(root);
      renderOverviewChart(root);
      if (msg) msg.textContent = '';
    } catch (e) {
      if (msg) msg.textContent = t('errChart') + (e && e.message ? e.message : e);
    }
  }

  /* ---------- overview chart: finestra di giorni scorrevole ---------- */

  // Serie giornaliera continua (anche i giorni a zero), dal primo giorno a oggi UTC
  function buildFilledDays(agg) {
    const days = [], reg = [], exc = [];
    if (!agg.labels.length) return { days, reg, exc };
    const today = ymd(new Date());
    const d = new Date(agg.labels[0] + 'T00:00:00Z');
    for (let guard = 0; guard < 5000; guard++) {
      const k = ymd(d);
      if (k > today) break;
      const o = agg.dateMap.get(k);
      days.push(k);
      reg.push(o ? Math.round(o.regular * 100) / 100 : 0);
      exc.push(o ? Math.round(o.exclusivePos * 100) / 100 : 0);
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return { days, reg, exc };
  }

  function chartWin(root) {
    if (!root.__mwctWin) root.__mwctWin = { size: 30, end: null, sel: null }; // end=null → segue l'ultimo giorno
    return root.__mwctWin;
  }

  function wireOverviewChart(root) {
    if (root.__mwctChartWired) return;
    root.__mwctChartWired = true;
    const win = chartWin(root);
    const total = () => (LAST_AGG && LAST_AGG.filled ? LAST_AGG.filled.days.length : 0);
    const endOf = () => (win.end === null ? total() : win.end);
    const shift = delta => {
      const n = total();
      if (!win.size || !n) return;
      let e = Math.max(Math.min(win.size, n), Math.min(n, endOf() + delta));
      win.end = e >= n ? null : e;
      renderOverviewChart(root);
    };

    root.querySelectorAll('.mwct-navbtn').forEach(b => b.addEventListener('click', () => {
      const step = Math.max(1, Math.round((win.size || 30) / 2));
      const nav = b.dataset.nav;
      if (nav === 'prev') shift(-step);
      else if (nav === 'next') shift(step);
      else if (nav === 'first') { win.end = Math.min(win.size, total()); if (win.end >= total()) win.end = null; renderOverviewChart(root); }
      else if (nav === 'last') { win.end = null; renderOverviewChart(root); }
    }));

    const sel = root.querySelector('#mwct-win');
    if (sel) sel.addEventListener('change', () => {
      win.size = Number(sel.value) || 0;
      renderOverviewChart(root);
    });

    // Rotella del mouse sul grafico = scorre di 1 giorno
    const canvas = root.querySelector('#mw-points-chart');
    if (canvas) {
      canvas.style.cursor = 'pointer';
      canvas.addEventListener('wheel', ev => {
        if (!win.size) return;
        ev.preventDefault();
        shift(ev.deltaY > 0 || ev.deltaX > 0 ? 1 : -1);
      }, { passive: false });
    }

    // Ridisegna quando cambia la larghezza (resize finestra / sidebar)
    try {
      let t = null;
      new ResizeObserver(() => { clearTimeout(t); t = setTimeout(() => renderOverviewChart(root), 150); })
        .observe(root.querySelector('.mwct-cvbox'));
    } catch (_) {}
  }

  function renderOverviewChart(root) {
    try {
      const agg = LAST_AGG;
      if (!agg || !agg.filled) return;
      const { days, reg, exc } = agg.filled;
      const win = chartWin(root);
      const n = days.length;
      const size = win.size ? Math.min(win.size, n) : n;
      const end = win.end === null ? n : Math.max(size, Math.min(n, win.end));
      const start = Math.max(0, end - size);

      const vDays = days.slice(start, end);
      const vReg = reg.slice(start, end), vExc = exc.slice(start, end);
      if (!win.sel || days.indexOf(win.sel) < 0) win.sel = days[n - 1] || null;
      const hl = vDays.indexOf(win.sel);

      drawBarChart(root.querySelector('#mw-points-chart'), vDays, [
        { label: t('ptsRegular'),   data: vReg, borderColor: 'rgba(63,81,181,.95)',  backgroundColor: 'rgba(92,110,220,.85)' },
        { label: t('ptsExclusive'), data: vExc, borderColor: 'rgba(240,110,20,.95)', backgroundColor: 'rgba(240,110,20,.85)' }
      ], {
        dark: pageIsDark(), stacked: true, highlight: hl,
        onClick: idx => { win.sel = vDays[idx]; renderOverviewChart(root); }
      });

      const lbl = root.querySelector('#mwct-win-label');
      if (lbl && vDays.length) {
        const sum = vReg.reduce((a, b) => a + b, 0) + vExc.reduce((a, b) => a + b, 0);
        const sumExc = vExc.reduce((a, b) => a + b, 0);
        lbl.textContent = t('winLabel', { from: vDays[0], to: vDays[vDays.length - 1], pts: fmtN(sum), val: money(sumExc) });
      }
      const sel = root.querySelector('#mwct-win');
      if (sel && String(sel.value) !== String(win.size)) sel.value = String(win.size);

      renderDayPanel(root);
    } catch (e) {
      console.debug('[MWCT] renderOverviewChart:', e && e.message);
    }
  }

  // Pannello del giorno selezionato, con frecce per andare giorno per giorno
  function renderDayPanel(root) {
    const box = root.querySelector('#mwct-day');
    const agg = LAST_AGG;
    if (!box || !agg || !agg.filled) return;
    const win = chartWin(root);
    const days = agg.filled.days;
    const i = days.indexOf(win.sel);
    if (i < 0) { box.style.display = 'none'; return; }
    const day = win.sel;
    const r = agg.filled.reg[i] || 0, e = agg.filled.exc[i] || 0;
    const entries = (agg.dayEntries && agg.dayEntries.get(day)) || [];

    box.style.display = 'block';
    box.textContent = '';

    const head = h('div');
    head.style.cssText = 'display:flex;align-items:center;gap:8px;flex-wrap:wrap;';
    const prev = btn('‹', 'mwct-navbtn');
    const next = btn('›', 'mwct-navbtn');
    prev.disabled = i <= 0;
    next.disabled = i >= days.length - 1;
    const go = d => {
      const j = i + d;
      if (j < 0 || j >= days.length) return;
      win.sel = days[j];
      // Se il giorno esce dalla finestra visibile, sposta la finestra
      const n = days.length;
      if (win.size) {
        const end = win.end === null ? n : win.end;
        const start = end - Math.min(win.size, n);
        if (j < start) win.end = j + Math.min(win.size, n);
        else if (j >= end) win.end = (j + 1 >= n) ? null : j + 1;
      }
      renderOverviewChart(root);
    };
    prev.addEventListener('click', () => go(-1));
    next.addEventListener('click', () => go(1));

    const dt = new Date(day + 'T00:00:00Z');
    const wd = dt.toLocaleDateString(LOCALE(), { weekday: 'long', timeZone: 'UTC' });
    const title = h('b', null, `${day} (${wd})`);
    const tot = h('span', 'mwct-sub', t('dayTotals', { reg: fmtN(r), exc: fmtN(e), val: money(e) }));
    tot.style.margin = '0';
    head.append(prev, title, next, tot);
    box.appendChild(head);

    if (!entries.length) {
      box.appendChild(h('div', 'mwct-sub', t('noMovement')));
      return;
    }
    // Raggruppa per modello/tipo
    const groups = new Map();
    entries.forEach(en => {
      const k = en.title || en.type || '—';
      if (!groups.has(k)) groups.set(k, { reg: 0, exc: 0, n: 0 });
      const g = groups.get(k);
      g.reg += en.reg; g.exc += en.exc; g.n++;
    });
    const tbl = h('table', 'mwct-tbl');
    tbl.style.marginTop = '6px';
    const hr = h('tr');
    [[t('modelEntry'), ''], ['#', 'r'], [t('regular'), 'r'], [t('exclusive'), 'r']].forEach(([t, c]) => hr.appendChild(h('th', c, t)));
    tbl.appendChild(hr);
    Array.from(groups.entries())
      .sort((a, b) => (b[1].reg + b[1].exc) - (a[1].reg + a[1].exc))
      .forEach(([k, g]) => {
        const tr = h('tr');
        tr.append(
          h('td', '', k), h('td', 'r', String(g.n)),
          h('td', 'r', fmtN(Math.round(g.reg * 100) / 100)),
          h('td', 'r', fmtN(Math.round(g.exc * 100) / 100))
        );
        tbl.appendChild(tr);
      });
    const sc = h('div', 'mwct-scroll');
    sc.style.maxHeight = '220px';
    sc.appendChild(tbl);
    box.appendChild(sc);
  }

  function renderLastInfo(root, agg) {
    try {
      const amount = root.querySelector('#mwct-last-amount');
      const desc = root.querySelector('#mwct-last-desc');
      const small = root.querySelector('#mwct-last-small');
      const i = agg.labels.length - 1;
      if (i < 0) {
        amount.textContent = '0 pts';
        desc.textContent = t('noActivity');
        return;
      }
      const date = agg.labels[i];
      const reg = agg.dailyRegular[i] || 0;
      const exc = agg.dailyExclusiveEarned[i] || 0;
      const out = agg.dailyOut[i] || 0;
      const earned = Math.round(((reg > 0 ? reg : 0) + (exc > 0 ? exc : 0)) * 100) / 100;
      amount.textContent = (earned > 0 ? '+' : '') + earned + ' pts';
      desc.textContent = t('lastDesc', { date, reg, exc, out });
      small.textContent = t('exclApprox', { val: money(exc) });
    } catch (_) {}
  }

  /* Obiettivo MENSILE: punti exclusive guadagnati nel mese corrente (UTC)
     confrontati con una cifra scelta dall'utente in € o $. Mostra anche la
     previsione di fine mese al ritmo attuale e quando l'obiettivo verrà raggiunto. */
  async function renderGoalWidget(root, agg) {
    try {
      const el = root.querySelector('#mwct-goal');
      if (!el) return;
      let goal = { amount: 300, cur: 'eur' };
      try {
        const { mwct_goal } = await chrome.storage.local.get('mwct_goal');
        if (mwct_goal && Number(mwct_goal.amount) > 0) {
          goal = { amount: Number(mwct_goal.amount), cur: mwct_goal.cur === 'usd' ? 'usd' : 'eur' };
        }
      } catch (_) {}
      const rate = goal.cur === 'usd' ? POINT_TO_USD : POINT_TO_EUR;
      const fmt = goal.cur === 'usd' ? fmtUsd : fmtEur;

      const now = new Date();
      const monthKey = ymd(now).slice(0, 7);
      const earnedPts = (agg.monthMap.get(monthKey) || {}).exclusiveEarned || 0;
      const value = earnedPts * rate;
      const dayOfMonth = now.getUTCDate();
      const daysInMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
      const pacePts = earnedPts / Math.max(1, dayOfMonth);           // punti/giorno nel mese
      const forecast = pacePts * daysInMonth * rate;
      const percent = Math.max(0, Math.min(1, value / goal.amount));
      const reached = value >= goal.amount;

      let etaText;
      if (reached) etaText = '';
      else if (pacePts > 0) {
        const daysNeeded = Math.ceil((goal.amount / rate - earnedPts) / pacePts);
        const d = new Date(now); d.setUTCDate(d.getUTCDate() + daysNeeded);
        etaText = t('goalEta', { date: d.toLocaleDateString(LOCALE(), { day: 'numeric', month: 'long', timeZone: 'UTC' }) });
      } else etaText = t('goalNoEta');

      /* anello di avanzamento */
      const size = 64, stroke = 8, r = (size - stroke) / 2, cxy = size / 2;
      const circ = 2 * Math.PI * r;
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('width', size); svg.setAttribute('height', size);
      svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
      const mk = (color, off) => {
        const c = document.createElementNS(NS, 'circle');
        c.setAttribute('cx', cxy); c.setAttribute('cy', cxy); c.setAttribute('r', r);
        c.setAttribute('stroke', color); c.setAttribute('stroke-width', stroke); c.setAttribute('fill', 'none');
        if (off !== undefined) {
          c.setAttribute('stroke-dasharray', String(circ)); c.setAttribute('stroke-dashoffset', String(off));
          c.setAttribute('stroke-linecap', 'round'); c.setAttribute('transform', `rotate(-90 ${cxy} ${cxy})`);
        }
        return c;
      };
      svg.append(mk('rgba(127,127,127,.3)'), mk(`hsl(${Math.round(percent * 120)},75%,45%)`, circ * (1 - percent)));
      const pctTxt = document.createElementNS(NS, 'text');
      pctTxt.setAttribute('x', cxy); pctTxt.setAttribute('y', cxy + 4); pctTxt.setAttribute('text-anchor', 'middle');
      pctTxt.setAttribute('font-size', '13'); pctTxt.setAttribute('font-weight', '700'); pctTxt.setAttribute('fill', 'currentColor');
      pctTxt.textContent = Math.round(percent * 100) + '%';
      svg.appendChild(pctTxt);

      el.textContent = '';
      const card = h('div', 'mwct-card');
      const title = h('div', null, `${t('goalTitle')} · ${now.toLocaleDateString(LOCALE(), { month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
      title.style.cssText = 'font-weight:700;margin-bottom:6px;';
      const row = h('div', 'mwct-goalrow');
      const info = h('div'); info.style.flex = '1';
      const amounts = h('div', null, `${fmt(value)} / ${fmt(goal.amount)}`);
      amounts.style.cssText = 'font-weight:800;font-size:15px;';
      const line1 = h('div', 'mwct-sub', reached ? t('goalReached')
        : t('goalProgress', { pct: Math.round(percent * 100), left: fmt(goal.amount - value) }));
      if (reached) { line1.style.color = 'var(--pos)'; line1.style.fontWeight = '700'; }
      const line2 = h('div', 'mwct-sub', t('goalForecast', { val: fmt(forecast) }));
      info.append(amounts, line1, line2);
      if (etaText) info.appendChild(h('div', 'mwct-sub', etaText));
      row.append(svg, info);

      /* modifica obiettivo: importo + valuta */
      const inputRow = h('div', 'mwct-pt-row');
      inputRow.style.cssText = 'margin-top:8px;display:flex;gap:6px;align-items:center;';
      const input = hAttr('input', { type: 'number', min: '1', step: '10', class: 'mwct-goalnum', title: t('goalHint') });
      input.value = String(goal.amount);
      const cur = h('select', 'mwct-select');
      cur.style.minWidth = '0';
      [['eur', '€'], ['usd', '$']].forEach(([v, l]) => {
        const o = h('option', null, l); o.value = v; if (v === goal.cur) o.selected = true; cur.appendChild(o);
      });
      const save = btn(t('save'), 'mwct-btn sm', async () => {
        const v = Number(input.value) || 0;
        if (v > 0) { try { await chrome.storage.local.set({ mwct_goal: { amount: v, cur: cur.value } }); } catch (_) {} }
        if (LAST_AGG) renderGoalWidget(root, LAST_AGG);
      });
      input.addEventListener('keydown', ev => { if (ev.key === 'Enter') save.click(); });
      cur.addEventListener('change', () => save.click());
      inputRow.append(input, cur, save);

      card.append(title, row, inputRow);
      el.appendChild(card);
    } catch (_) {}
  }

  function renderMonthly(root, agg) {
    try {
      const el = root.querySelector('#mwct-monthly');
      if (!el) return;
      const keys = Array.from(agg.monthMap.keys()).sort();
      if (!keys.length) { el.textContent = ''; return; }
      let sumEarned = 0;
      keys.forEach(k => sumEarned += agg.monthMap.get(k).exclusiveEarned || 0);
      const avgMonth = sumEarned / keys.length * POINT_TO_USD;

      const wrap = h('div', 'mwct-card');
      wrap.appendChild(h('div', null, t('monthlyTitle')));
      wrap.lastChild.style.fontWeight = '700';
      wrap.appendChild(h('div', 'mwct-sub',
        t('monthlyTotals', { usd: fmtUsd(sumEarned * POINT_TO_USD), eur: fmtEur(sumEarned * POINT_TO_EUR), avg: fmtUsd(avgMonth) })));

      const tbl = h('table', 'mwct-tbl');
      const thead = h('tr');
      [[t('month'), ''], [t('earnedUsd'), 'r'], [t('earnedEur'), 'r'], [t('redeemedUsd'), 'r'], [t('days'), 'r']].forEach(([t, cls]) => {
        const th = h('th', cls || '', t); thead.appendChild(th);
      });
      tbl.appendChild(thead);
      keys.forEach(k => {
        const o = agg.monthMap.get(k);
        const tr = h('tr');
        tr.appendChild(h('td', '', k));
        tr.appendChild(h('td', 'r', fmtUsd(o.exclusiveEarned * POINT_TO_USD)));
        tr.appendChild(h('td', 'r', fmtEur(o.exclusiveEarned * POINT_TO_EUR)));
        tr.appendChild(h('td', 'r', fmtUsd(o.exclusiveRedeemed * POINT_TO_USD)));
        tr.appendChild(h('td', 'r', String(o.days)));
        tbl.appendChild(tr);
      });
      const scroll = h('div', 'mwct-scroll');
      scroll.appendChild(tbl);
      wrap.appendChild(scroll);
      el.textContent = '';
      el.appendChild(wrap);
    } catch (_) {}
  }

  function renderPredictions(root, agg) {
    try {
      const el = root.querySelector('#mwct-predictions');
      if (!el) return;
      el.textContent = '';
      const wrap = h('div', 'mwct-card');
      wrap.appendChild(h('div', null, t('projTitle')));
      wrap.lastChild.style.fontWeight = '700';

      const cum = agg.cumulativeExclusive[agg.cumulativeExclusive.length - 1] || 0;
      const recent = agg.dailyExclusiveEarned.slice(-30).filter(v => v > 0);
      const avgDaily = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : 0;
      if (avgDaily <= 0) {
        wrap.appendChild(h('div', 'mwct-sub', t('projNone')));
        el.appendChild(wrap);
        return;
      }
      const lastLabel = agg.labels[agg.labels.length - 1] || ymd(new Date());
      const base = new Date(lastLabel + 'T00:00:00Z');
      [7, 14, 30].forEach(days => {
        const pts = cum + avgDaily * days;
        const d = new Date(base); d.setUTCDate(d.getUTCDate() + days);
        const p = h('div', 'mwct-pred');
        const b = h('b', null, `+${Math.round(pts).toLocaleString()} pts`);
        p.append(t('projIn', { n: days, date: ymd(d) }), b,
          document.createTextNode(` ≈ ${fmtUsd(pts * POINT_TO_USD)} / ${fmtEur(pts * POINT_TO_EUR)}`));
        wrap.appendChild(p);
      });
      // milestone lines
      const msTitle = h('div', 'mwct-sub', t('projWhen'));
      wrap.appendChild(msTitle);
      [100, 500, 1000, 5000].forEach(ms => {
        const daysNeeded = Math.max(0, Math.ceil(ms / avgDaily));
        const d = new Date(base); d.setUTCDate(d.getUTCDate() + daysNeeded);
        const p = h('div', 'mwct-pred');
        const b = h('b', null, `${Math.round(cum + ms).toLocaleString()} pts`);
        p.append(`+${ms} pts → `, b, document.createTextNode(t('projOn', { date: ymd(d), usd: fmtUsd((cum + ms) * POINT_TO_USD) })));
        wrap.appendChild(p);
      });
      el.appendChild(wrap);
    } catch (_) {}
  }

  function renderDetails(root, agg) {
    try {
      const el = root.querySelector('#mwct-details');
      if (!el) return;
      const tbl = h('table', 'mwct-tbl');
      const head = h('tr');
      [[t('date'), ''], [t('regular'), 'r'], [t('exclusive'), 'r'], [t('out'), 'r'], ['$', 'r'], ['€', 'r']].forEach(([t, cls]) => {
        head.appendChild(h('th', cls || '', t));
      });
      tbl.appendChild(head);
      agg.labels.forEach((d, i) => {
        const exc = agg.dailyExclusiveEarned[i] || 0;
        const tr = h('tr');
        tr.appendChild(h('td', '', d));
        tr.appendChild(h('td', 'r', String(agg.dailyRegular[i] || 0)));
        tr.appendChild(h('td', 'r', String(exc)));
        tr.appendChild(h('td', 'r', String(agg.dailyOut[i] || 0)));
        tr.appendChild(h('td', 'r', fmtUsd(exc * POINT_TO_USD)));
        tr.appendChild(h('td', 'r', fmtEur(exc * POINT_TO_EUR)));
        tbl.appendChild(tr);
      });
      const scroll = h('div', 'mwct-scroll');
      scroll.appendChild(tbl);

      const extra = h('div', null);
      extra.style.marginTop = '8px';
      const ranking = Array.from(agg.modelMap.entries())
        .map(([title, o]) => ({ title, total: o.total, lastDate: o.lastDate }))
        .sort((a, b) => (b.total || 0) - (a.total || 0));
      extra.appendChild(h('div', null, t('topModels')));
      extra.lastChild.style.fontWeight = '700';
      const ol = h('ol');
      ol.style.margin = '4px 0 0 18px';
      ranking.slice(0, 8).forEach(m => {
        const li = h('li', null, `${m.title} — ${m.total} pts (${t('last')}: ${m.lastDate || '–'})`);
        ol.appendChild(li);
      });
      extra.appendChild(ol);
      el.textContent = '';
      el.append(scroll, extra);
    } catch (_) {}
  }

  function wireDetailsToggle(root) {
    try {
      const tg = root.querySelector('#mwct-details-toggle');
      const d = root.querySelector('#mwct-details');
      if (!tg || !d) return;
      tg.addEventListener('click', () => {
        const show = d.style.display === 'none';
        d.style.display = show ? 'block' : 'none';
        tg.textContent = show ? t('hideDetails') : t('details');
      });
    } catch (_) {}
  }

  /* ---------- tabs ---------- */
  function wirePointsTabs(root) {
    try {
      const tabs = root.querySelectorAll('.mwct-tab');
      const panels = {
        overview: root.querySelector('#mwct-panel-overview'),
        models: root.querySelector('#mwct-panel-models'),
        global: root.querySelector('#mwct-panel-global')
      };
      tabs.forEach(tb => {
        tb.addEventListener('click', async () => {
          tabs.forEach(x => x.classList.toggle('active', x === tb));
          Object.entries(panels).forEach(([k, p]) => {
            if (p) p.style.display = (k === tb.dataset.tab) ? 'block' : 'none';
          });
          try {
            if (tb.dataset.tab === 'models') await loadModelsIfNeeded(root);
            if (tb.dataset.tab === 'global') await loadGlobalData(root);
          } catch (_) {}
        });
      });
    } catch (_) {}
  }

  /* ---------- models trend tab ---------- */
  function extractDaily(v, keys) {
    for (const k of keys) {
      const raw = v && v[k];
      if (typeof raw === 'number') return raw;
      if (raw && typeof raw.default === 'number') return raw.default;
    }
    return 0;
  }

  async function fetchModelsList(startDate, endDate) {
    const id = getBuildId();
    if (!id) throw new Error('buildId not found');
    const j = await fetchJson(
      `https://makerworld.com/_next/data/${id}/${pageLang()}/my/data-overview/model.json?startDate=${startDate}&endDate=${endDate}`);
    const arr = tryPaths(j, [
      ['props', 'pageProps', 'statisticalList'],
      ['pageProps', 'statisticalList'],
      ['props', 'initialProps', 'pageProps', 'statisticalList'],
      ['props', 'pageProps', 'data', 'statisticalList']
    ]);
    return Array.isArray(arr) ? arr : [];
  }

  async function fetchModelDetail(designId, publishTime, endDate) {
    if (modelCache.details[designId]) return modelCache.details[designId];
    const id = getBuildId();
    if (!id) throw new Error('buildId not found');
    const start = (publishTime || '').split('T')[0] || daysAgoYmd(90);
    const j = await fetchJson(
      `https://makerworld.com/_next/data/${id}/${pageLang()}/my/data-overview/model/${designId}.json?designId=${designId}&startDate=${start}&endDate=${endDate}`);
    const data = tryPaths(j, [
      ['props', 'pageProps', 'modelData'],
      ['pageProps', 'modelData'],
      ['props', 'initialProps', 'pageProps', 'modelData']
    ]) || {};
    modelCache.details[designId] = data;
    return data;
  }

  async function loadModelsIfNeeded(root) {
    const startInput = root.querySelector('#mwct-model-start');
    const sel = root.querySelector('#mwct-model-select');
    const msg = root.querySelector('#mwct-model-msg');
    try {
      if (!startInput.value) startInput.value = daysAgoYmd(30);
      const startDate = startInput.value;
      const endDate = yesterdayYmd();
      if (modelCache.list && modelCache.meta &&
          modelCache.meta.startDate === startDate && modelCache.meta.endDate === endDate) {
        // cache still valid
      } else {
        modelCache.list = await fetchModelsList(startDate, endDate);
        modelCache.meta = { startDate, endDate };
        modelCache.details = {};
      }
      sel.textContent = '';
      (modelCache.list || []).forEach(m => {
        const opt = document.createElement('option');
        opt.value = String(m.designId || '');
        opt.textContent = String(m.title || m.name || m.designId || '');
        opt.dataset.publish = m.publishTime || '';
        sel.appendChild(opt);
      });
      if (msg) msg.textContent = t('modelsLoaded', { n: (modelCache.list || []).length });
    } catch (e) {
      if (msg) msg.textContent = t('errModels') + (e && e.message ? e.message : e);
    }
  }

  function wireModelsTab(root) {
    try {
      const start = root.querySelector('#mwct-model-start');
      const metric = root.querySelector('#mwct-model-metric');
      const refresh = root.querySelector('#mwct-model-refresh');
      const load = root.querySelector('#mwct-model-load');
      const clear = root.querySelector('#mwct-model-clear');
      start.value = daysAgoYmd(30);
      refresh.addEventListener('click', () => {
        modelCache.list = null; modelCache.meta = null; modelCache.details = {};
        loadModelsIfNeeded(root);
      });
      metric.addEventListener('change', () => renderModelChart(root));
      load.addEventListener('click', () => renderModelChart(root));
      clear.addEventListener('click', () => {
        const sel = root.querySelector('#mwct-model-select');
        Array.from(sel.options).forEach(o => { o.selected = false; });
        const cv = root.querySelector('#mwct-model-chart');
        const ctx = cv.getContext('2d'); ctx.clearRect(0, 0, cv.width, cv.height);
      });
    } catch (_) {}
  }

  async function renderModelChart(root) {
    const sel = root.querySelector('#mwct-model-select');
    const msg = root.querySelector('#mwct-model-msg');
    const metricSel = root.querySelector('#mwct-model-metric');
    const canvas = root.querySelector('#mwct-model-chart');
    try {
      const opts = Array.from(sel.selectedOptions || []);
      if (!opts.length) { msg.textContent = t('noModelSel'); return; }
      msg.textContent = t('loadingModel');
      const endDate = yesterdayYmd();
      const perModel = [];
      for (const o of opts) {
        try {
          const data = await fetchModelDetail(o.value, o.dataset.publish || '', endDate);
          perModel.push({ id: o.value, title: o.textContent, dateList: data.dateList || [] });
        } catch (_) {}
      }
      if (!perModel.length) { msg.textContent = t('noModelData'); return; }

      const labelSet = new Set();
      perModel.forEach(pm => pm.dateList.forEach(d =>
        labelSet.add(String(d.intervalVal || '').replace(/\//g, '-'))));
      const labels = Array.from(labelSet).sort();

      let datasets = [];
      if ((metricSel ? metricSel.value : 'points') === 'downloads_prints') {
        const dl = new Map(), pr = new Map();
        perModel.forEach(pm => pm.dateList.forEach(d => {
          const k = String(d.intervalVal || '').replace(/\//g, '-');
          dl.set(k, (dl.get(k) || 0) + extractDaily(d, ['downloadCount', 'download', 'downloads']));
          pr.set(k, (pr.get(k) || 0) + extractDaily(d, ['printCount', 'print', 'prints']));
        }));
        datasets = [
          { label: t('downloads'), data: labels.map(l => dl.get(l) || 0), borderColor: 'rgba(33,150,243,.95)' },
          { label: t('prints'),    data: labels.map(l => pr.get(l) || 0), borderColor: 'rgba(156,39,176,.95)' }
        ];
      } else {
        datasets = perModel.map((pm, idx) => {
          const map = new Map(pm.dateList.map(d => [
            String(d.intervalVal || '').replace(/\//g, '-'),
            extractDaily(d, ['pointFromModelExclusive', 'pointFromModel'])
          ]));
          const color = `hsl(${(idx * 60) % 360},70%,45%)`;
          return { label: pm.title, data: labels.map(l => map.get(l) || 0), borderColor: color };
        });
      }
      drawChart(canvas, labels, datasets, { type: 'line', dark: pageIsDark() });
      msg.textContent = '';
    } catch (e) {
      if (msg) msg.textContent = t('errChart2') + (e && e.message ? e.message : e);
    }
  }

  /* ---------- global trend tab ---------- */
  async function loadGlobalData(root) {
    const msg = root.querySelector('#mwct-global-msg');
    const canvas = root.querySelector('#mwct-global-chart');
    try {
      const startInput = root.querySelector('#mwct-global-start');
      if (!startInput.value) startInput.value = daysAgoYmd(30);
      msg.textContent = t('loadingGlobal');
      const id = getBuildId();
      if (!id) { msg.textContent = 'buildId not found'; return; }
      const j = await fetchJson(
        `https://makerworld.com/_next/data/${id}/${pageLang()}/my/data-overview/model.json?startDate=${startInput.value}&endDate=${yesterdayYmd()}`);
      const data = tryPaths(j, [
        ['props', 'pageProps', 'statisticalData'],
        ['pageProps', 'statisticalData'],
        ['props', 'initialProps', 'pageProps', 'statisticalData'],
        ['props', 'pageProps', 'data', 'statisticalData']
      ]) || {};
      const dateList = data.dateList || [];
      if (!dateList.length) { msg.textContent = t('noGlobal'); return; }
      const labels = dateList.map(d => String(d.intervalVal || '').replace(/\//g, '-'));
      const downloads = dateList.map(d => extractDaily(d, ['downloadCount', 'download', 'downloads']));
      const prints = dateList.map(d => extractDaily(d, ['printCount', 'print', 'prints']));
      drawChart(canvas, labels, [
        { label: t('downloads'), data: downloads, borderColor: 'rgba(33,150,243,.95)' },
        { label: t('prints'),    data: prints,    borderColor: 'rgba(156,39,176,.95)' }
      ], { type: 'line', dark: pageIsDark() });
      msg.textContent = '';
    } catch (e) {
      if (msg) msg.textContent = t('errGlobal') + (e && e.message ? e.message : e);
    }
  }

  function wireGlobalTab(root) {
    try {
      const start = root.querySelector('#mwct-global-start');
      const refresh = root.querySelector('#mwct-global-refresh');
      start.value = daysAgoYmd(30);
      refresh.addEventListener('click', () => loadGlobalData(root));
    } catch (_) {}
  }

  /* ================================================================
     UPLOAD / EDIT PAGE INJECT — tag toolbar next to the tag field
  ================================================================ */
  function attachUploadTagTools() {
    try {
      const field = tagsField();
      if (!field) return;
      // Solo presenza reale del box: se React lo rimuove viene rimesso
      if (document.getElementById('mwct-upload-tools')) return;

      const box = h('div', 'mwct-page-tools');
      box.id = 'mwct-upload-tools';
      box.setAttribute('data-dark', pageIsDark() ? '1' : '0');

      /* header: titolo + contatore tag */
      const head = h('div', 'mwct-tt-head');
      const count = h('span', 'mwct-tt-count', '');
      head.append(h('span', 'mwct-tt-title', t('tagTools')), count);
      const refreshCount = () => {
        const lim = tagLimit();
        count.textContent = `${lim.used}/${lim.max || 10}`;
        count.classList.toggle('full', !!(lim.max && lim.used >= lim.max));
      };

      /* riga input + inserisci */
      const row = h('div', 'mwct-tt-row');
      const input = hAttr('input', { type: 'text', class: 'mwct-tt-input', placeholder: t('tagPh') });
      const bInsert = h('button', 'mwct-tt-btn primary', t('insert'));
      bInsert.type = 'button';
      row.append(input, bInsert);

      /* azioni secondarie */
      const actions = h('div', 'mwct-tt-actions');
      const bCopy = h('button', 'mwct-tt-btn', t('copyTags'));
      const bPaste = h('button', 'mwct-tt-btn', t('lastCopied'));
      const bRemove = h('button', 'mwct-tt-btn danger', t('removeAll'));
      [bCopy, bPaste, bRemove].forEach(b => { b.type = 'button'; });
      bPaste.style.display = 'none';
      actions.append(bCopy, bPaste, bRemove);

      const status = h('div', 'mwct-tt-status', '');
      const say = (t, ok) => { status.textContent = t; status.classList.toggle('ok', !!ok); };

      /* suggerimenti mentre scrivi + ricerche popolari */
      const sugTitle = h('div', 'mwct-tt-sub', t('popular'));
      const chips = h('div', 'mwct-tt-chips');

      const parseTags = v => {
        v = String(v || '').trim();
        if (v.startsWith('[')) { try { const p = JSON.parse(v); if (Array.isArray(p)) return p.map(String).map(s => s.trim()).filter(Boolean); } catch (_) {} }
        return v.split(',').map(s => s.trim()).filter(Boolean);
      };

      async function doInsert(tags) {
        if (!tags.length) { say(t('noValidTag')); return; }
        bInsert.disabled = true;
        const res = await insertTags(tags);
        bInsert.disabled = false;
        refreshCount();
        if (res.reason === 'no-input') { say(t('noTagField')); return; }
        let m = t('inserted', { n: res.inserted });
        if (res.skipped) m += t('alreadyThere', { n: res.skipped });
        if (res.reason === 'reached-limit') m += t('limitReached');
        say(m + t('checkTags'), res.inserted > 0);
      }

      function renderChips(list, title) {
        sugTitle.textContent = title;
        chips.textContent = '';
        if (!list.length) { chips.appendChild(h('span', 'mwct-tt-status', t('noSuggest'))); return; }
        const present = new Set(retrieveTags().map(t => t.toLowerCase()));
        list.slice(0, 14).forEach(({ label, value }) => {
          const c = h('button', 'mwct-tt-chip', label);
          c.type = 'button';
          if (present.has(String(value).toLowerCase())) c.classList.add('used');
          c.title = t('addTag');
          c.addEventListener('click', async () => {
            c.disabled = true;
            await doInsert([value]);
            c.classList.add('used');
            c.disabled = false;
          });
          chips.appendChild(c);
        });
      }

      const loadPopular = () => loadSuggestions('popular', '')
        .then(list => renderChips(list, t('popular'))).catch(() => {});

      let sugTimer = null;
      input.addEventListener('input', () => {
        clearTimeout(sugTimer);
        const parts = input.value.split(',');
        const last = (parts[parts.length - 1] || '').trim();
        if (last.length < 2 || input.value.trim().startsWith('[')) { sugTimer = setTimeout(loadPopular, 300); return; }
        sugTimer = setTimeout(() => {
          loadSuggestions('suggest', last).then(list => renderChips(list, t('suggestFor', { w: last }))).catch(() => {});
        }, 350);
      });
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); bInsert.click(); }
      });

      bInsert.addEventListener('click', async () => {
        await doInsert(parseTags(input.value));
        input.value = '';
      });

      bCopy.addEventListener('click', () => {
        const tags = retrieveTags();
        if (!tags.length) { say(t('noTagsModel')); return; }
        try { navigator.clipboard.writeText(tags.join(', ')); } catch (_) {}
        try { chrome.storage.local.set({ mwct_lastTags: tags }); } catch (_) {}
        bPaste.style.display = '';
        say(t('copied', { n: tags.length }), true);
      });

      bPaste.addEventListener('click', async () => {
        try {
          const { mwct_lastTags } = await chrome.storage.local.get('mwct_lastTags');
          if (Array.isArray(mwct_lastTags) && mwct_lastTags.length) await doInsert(mwct_lastTags);
        } catch (_) {}
      });

      bRemove.addEventListener('click', async () => {
        if (!confirm(t('confirmRemove'))) return;
        bRemove.disabled = true;
        const n = await removeAllTags();
        bRemove.disabled = false;
        refreshCount();
        say(n ? t('removed', { n }) : t('noneToRemove'), n > 0);
      });

      box.append(head, row, actions, status, sugTitle, chips);
      try { field.parentNode.insertBefore(box, field); } catch (_) { field.appendChild(box); }

      refreshCount();
      try {
        new MutationObserver(() => { if (box.isConnected) refreshCount(); })
          .observe(field, { childList: true, subtree: true });
      } catch (_) {}
      try {
        chrome.storage.local.get('mwct_lastTags').then(({ mwct_lastTags }) => {
          if (Array.isArray(mwct_lastTags) && mwct_lastTags.length) {
            bPaste.style.display = '';
            bPaste.title = mwct_lastTags.join(', ');
          }
        });
      } catch (_) {}
      loadPopular();
    } catch (_) {}
  }

  /* ================================================================
     PAGINA MODELLO — pulsante "Copia tag" sotto l'elenco dei tag.
     I tag copiati finiscono anche in "Ultimi copiati" della pagina upload.
  ================================================================ */
  const _modelTagsCache = new Map(); // modelId → [tag]

  function normTags(arr) {
    if (!Array.isArray(arr)) return [];
    return arr.map(x => (typeof x === 'string' ? x : (x && (x.name || x.tag || x.text || x.label)) || ''))
      .map(s => String(s).trim()).filter(Boolean);
  }

  async function fetchModelTags(modelId) {
    if (_modelTagsCache.has(modelId)) return _modelTagsCache.get(modelId);
    let tags = [];
    // 1. Dati Next.js della pagina corrente (il __NEXT_DATA__ in pagina può
    //    essere quello di un'altra pagina se si è navigato, quindi si rilegge)
    try {
      const id = getBuildId();
      if (id) {
        const j = await fetchJson(`https://makerworld.com/_next/data/${id}${location.pathname}.json`);
        const d = tryPaths(j, [['pageProps', 'design'], ['props', 'pageProps', 'design']]);
        if (d) tags = normTags(d.tags || d.tagList || d.designTags);
      }
    } catch (_) {}
    // 2. __NEXT_DATA__ solo se riguarda proprio questo modello
    if (!tags.length) {
      try {
        const nd = document.getElementById('__NEXT_DATA__');
        const j = nd ? JSON.parse(nd.textContent || '{}') : {};
        const d = j.props && j.props.pageProps && j.props.pageProps.design;
        if (d && String(d.id) === String(modelId)) tags = normTags(d.tags || d.tagList || d.designTags);
      } catch (_) {}
    }
    // 3. Ripiego sul DOM: link di ricerca dei tag
    if (!tags.length) {
      const seen = new Set();
      document.querySelectorAll('a[href*="keyword="]').forEach(a => {
        const tx = elText(a);
        if (tx && tx.length <= 60 && !seen.has(tx.toLowerCase())) { seen.add(tx.toLowerCase()); tags.push(tx); }
      });
    }
    if (tags.length) _modelTagsCache.set(modelId, tags);
    return tags;
  }

  // Trova il contenitore dei tag cercando gli elementi il cui testo è un tag
  function findTagsContainer(tags) {
    try {
      const lower = tags.map(s => s.toLowerCase());
      const want = new Set(lower);
      const need = Math.min(3, tags.length);
      // testo massimo accettabile: tutti i tag + un margine (evita di prendere <main>)
      const maxLen = tags.join(' ').length * 1.6 + 120;
      for (const el of document.querySelectorAll('a, span, div')) {
        if (el.children.length > 1) continue;
        const raw = el.textContent || '';
        if (raw.length > 80 || !want.has(elText(el).toLowerCase())) continue;
        // risale finché l'antenato contiene almeno `need` tag diversi
        let c = el.parentElement;
        for (let depth = 0; c && c !== document.body && depth < 6; depth++, c = c.parentElement) {
          const tx = elText(c);
          if (tx.length > maxLen) break;
          const lt = tx.toLowerCase();
          if (lower.filter(tg => lt.includes(tg)).length >= Math.min(need + 2, tags.length)) return c;
        }
      }
    } catch (_) {}
    return null;
  }

  let _modelTagsBusy = false;
  async function attachModelTagCopy() {
    try {
      const m = location.pathname.match(/^\/[a-z]{2}(?:-[a-z]{2})?\/models\/(\d+)/i);
      if (!m) return;
      const modelId = m[1];
      const existing = document.getElementById('mwct-model-tags');
      if (existing && existing.dataset.model === modelId) return;
      if (existing) existing.remove();
      if (_modelTagsBusy) return;
      _modelTagsBusy = true;

      const tags = await fetchModelTags(modelId);
      if (!tags.length || document.getElementById('mwct-model-tags')) return;
      const container = findTagsContainer(tags);
      if (!container) return; // l'elenco non è ancora nel DOM: riprova al prossimo giro

      const bar = h('div', 'mwct-page-tools mwct-mt');
      bar.id = 'mwct-model-tags';
      bar.dataset.model = modelId;
      bar.setAttribute('data-dark', pageIsDark() ? '1' : '0');
      const b = h('button', 'mwct-tt-btn primary', t('copyTagsN', { n: tags.length }));
      b.type = 'button';
      const note = h('span', 'mwct-tt-status', '');
      b.addEventListener('click', () => {
        try { navigator.clipboard.writeText(tags.join(', ')); } catch (_) {}
        try { chrome.storage.local.set({ mwct_lastTags: tags }); } catch (_) {}
        b.textContent = t('copiedShort', { n: tags.length });
        note.textContent = t('copied', { n: tags.length });
        note.classList.add('ok');
        setTimeout(() => { if (b.isConnected) b.textContent = t('copyTagsN', { n: tags.length }); }, 2500);
      });
      bar.append(b, note);
      container.insertAdjacentElement('afterend', bar);
    } catch (_) {
    } finally {
      _modelTagsBusy = false;
    }
  }

  /* ================================================================
     SPA NAVIGATION
  ================================================================ */
  function syncTheme() {
    const dark = pageIsDark() ? '1' : '0';
    document.querySelectorAll('#mwct-points-root, .mwct-page-tools, #mw-profile-counts, .mwct-card-badge')
      .forEach(el => { if (el.getAttribute('data-dark') !== dark) el.setAttribute('data-dark', dark); });
  }

  // Riattacca i widget della pagina corrente (idempotente)
  function attachAll() {
    attachProfileCounts();
    attachUploadTagTools();
    attachPointsChart();
    attachModelCardStats();
    attachModelTagCopy();
    syncTheme();
  }

  function handleRouteChange() {
    try {
      if (!/^\/[a-z]{2}(-[a-z]{2})?\/points/i.test(location.pathname)) teardownPointsChart();
      // Fuori dal profilo l'observer delle card non serve più
      if (!/^\/[a-z]{2}(-[a-z]{2})?\/@/i.test(location.pathname) && _cardObserver) {
        try { _cardObserver.disconnect(); } catch (_) {}
        _cardObserver = null;
      }
      attachAll();
    } catch (e) {
      console.debug('[MWCT] handleRouteChange:', e && e.message);
    }
  }

  /* Il content script gira in un "isolated world": sovrascrivere
     history.pushState qui NON intercetta le navigazioni di Next.js
     (la pagina usa il proprio oggetto history). Si controlla quindi
     l'URL a intervalli regolari. */
  let _lastHref = location.href;
  function onUrlMaybeChanged() {
    if (location.href === _lastHref) return;
    _lastHref = location.href;
    // 600 ms per lasciare a React il tempo di renderizzare
    setTimeout(() => { try { handleRouteChange(); } catch (_) {} }, 600);
  }
  try {
    window.addEventListener('popstate', onUrlMaybeChanged);
    setInterval(onUrlMaybeChanged, 500);
  } catch (_) {}

  /* ================================================================
     BOOT
  ================================================================ */
  function boot() {
    try {
      injectStyles();
      handleRouteChange();
      // Debounced observer: riattacca i widget quando MakerWorld ridisegna
      let timer = null;
      new MutationObserver(() => {
        clearTimeout(timer);
        timer = setTimeout(() => { try { attachAll(); } catch (_) {} }, 400);
      }).observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (e) {
      console.debug('[MWCT] boot error:', e && e.message);
    }
  }

  try {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => setTimeout(boot, 400));
    } else {
      setTimeout(boot, 400);
    }
  } catch (_) {}
})();
