/*!
 * MakerWorld Creator Toolkit
 * Copyright (C) 2026 Marco Baglioni (Molder2k) — https://makerworld.com/en/@Molder2k
 * Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE.
 * https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit
 */
// MakerWorld Creator Toolkit — helper per le API di MakerWorld.
// Tutte le richieste vanno solo a makerworld.com con la sessione già attiva
// dell'utente: nessuna chiave, nessun server esterno.

const MWCT_API = (() => {
  'use strict';

  /* ---- Build ID (required for _next/data/* endpoints) ---- */
  let _buildId = null;

  function getBuildId() {
    if (_buildId) return _buildId;
    try {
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

  /* ---- Safe fetch ---- */
  async function get(url) {
    const r = await fetch(url, { credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status + ' — ' + url);
    return r.json();
  }

  function nextDataUrl(path) {
    const id = getBuildId();
    if (!id) throw new Error('buildId not found on this page. Navigate to any MakerWorld page and retry.');
    return `https://makerworld.com/_next/data/${id}/${path}`;
  }

  /* ---- Tag suggestions ---- */
  async function tagSuggest(keyword) {
    // Returns array of {text, count} sorted by count desc
    const url = `https://makerworld.com/api/v1/search-service/suggest?keyword=${encodeURIComponent(keyword)}&type=design_tag`;
    const j = await get(url);
    const list = (j.suggestions || j.data || []).filter(x => x && x.text);
    list.sort((a, b) => (b.count || 0) - (a.count || 0));
    return list;
  }

  /* ---- Popular searches (top tags) ---- */
  // Parses __NEXT_DATA__ from the popular-searches page
  async function popularTags() {
    const r = await fetch('https://makerworld.com/' + ((location.pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i) || [])[1] || 'en') + '/my/creator-center/popular-searches', { credentials: 'same-origin' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    const parser = new DOMParser();
    const doc = parser.parseFromString(text, 'text/html');
    const nd = doc.getElementById('__NEXT_DATA__');
    if (!nd) throw new Error('__NEXT_DATA__ not found in popular-searches page');
    const j = JSON.parse(nd.textContent || '{}');
    const arr = ((j.props || {}).pageProps || {}).inspirationalWordsList || [];
    const mapped = arr
      .map(item => ({ word: (item.word || '').trim(), score: Math.min(100, Math.round(Number(item.score) || 0)) }))
      .filter(x => x.word.length > 0);
    // Deduplicate by word
    const uniq = new Map();
    mapped.forEach(item => {
      const key = item.word.toLowerCase();
      if (!uniq.has(key) || uniq.get(key).score < item.score) uniq.set(key, item);
    });
    const result = Array.from(uniq.values());
    result.sort((a, b) => b.score - a.score);
    return result; // [{word, score}]
  }

  /* ---- Total points (from Next.js page) ---- */
  async function totalPoints() {
    const lang = (location.pathname.match(/^\/([a-z]{2}(?:-[a-z]{2})?)(?:\/|$)/i) || [])[1] || 'en';
    const j = await get(nextDataUrl(lang + '/points.json'));
    // Try multiple paths the API might use
    const paths = [
      ['props', 'pageProps', 'totalPoints'],
      ['props', 'pageProps', 'points'],
      ['props', 'pageProps', 'data', 'totalPoints'],
      ['pageProps', 'totalPoints']
    ];
    for (const p of paths) {
      let cur = j;
      let ok = true;
      for (const k of p) { if (cur && k in cur) cur = cur[k]; else { ok = false; break; } }
      if (ok && cur !== undefined && cur !== null) return Number(cur);
    }
    return null;
  }

  /* ---- Stima punti da download/stampe (scaglioni WDL di MakerWorld) ---- */
  function estimatePoints(downloads, prints, opts) {
    opts = opts || {};
    const isExclusive   = opts.exclusive  || false;
    const boosts        = opts.boosts     || 0;
    const wdl           = (downloads || 0) + 2 * (prints || 0);
    let pts = 0;

    // Tier 1: 0-50 WDL, +15 per 10
    const t1 = Math.min(wdl, 50);
    pts += Math.floor(t1 / 10) * 15;

    // Tier 2: 51-500 WDL, +12 per 25
    if (wdl > 50) {
      const t2 = Math.min(wdl, 500) - 50;
      pts += Math.floor(t2 / 25) * 12;
    }

    // Tier 3: 501-1000 WDL, +20 per 50
    if (wdl > 500) {
      const t3 = Math.min(wdl, 1000) - 500;
      pts += Math.floor(t3 / 50) * 20;
    }

    // Tier 4: 1001+ WDL, +30 per 100
    if (wdl > 1000) {
      const t4 = wdl - 1000;
      pts += Math.floor(t4 / 100) * 30;
    }

    if (isExclusive) pts = Math.round(pts * 1.25);
    pts += boosts * (isExclusive ? 15 : 12);

    return { wdl, pts, isExclusive };
  }

  return { getBuildId, tagSuggest, popularTags, totalPoints, estimatePoints };
})();
