/*!
 * MakerWorld Creator Toolkit
 * Copyright (C) 2026 Marco Baglioni (Molder2k) — https://makerworld.com/en/@Molder2k
 * Licensed under the GNU General Public License v3.0 (GPL-3.0). See LICENSE.
 * https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit
 */
// MakerWorld Creator Toolkit — popup: versione + link, in italiano o inglese
// secondo la lingua del browser.
try {
  document.getElementById('app-ver').textContent = 'v' + chrome.runtime.getManifest().version;
} catch (_) {}

try {
  if (!/^it/i.test(navigator.language || '')) {
    const EN = {
      p1: 'Points & earnings', p1s: 'Chart, single days, gift cards, projections',
      p2s: 'Official model statistics',
      hint: 'On your profile you get exact downloads and prints, today\'s points and the views of every model. ' +
            'On a model page you can copy its tags; on the upload page you get the tag tools.',
      p3: 'Models by Molder2k', p3s: 'Discover the models of the toolkit author',
      local: '100% local', donate: '❤ Donate'
    };
    document.documentElement.lang = 'en';
    document.querySelectorAll('[data-i]').forEach(el => {
      const v = EN[el.dataset.i];
      if (v) el.textContent = v;
    });
  }
} catch (_) {}
