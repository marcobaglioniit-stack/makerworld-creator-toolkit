# MakerWorld Creator Toolkit

[![Get it on Microsoft Edge](https://img.shields.io/badge/Microsoft%20Edge-Get%20the%20extension-0078D7?logo=microsoftedge&logoColor=white)](https://microsoftedge.microsoft.com/addons/detail/makerworld-creator-toolki/ijobppchcphfnfpaojknjdbifnelpbib)

A free browser extension for **MakerWorld creators**. It adds the numbers you actually want right inside the MakerWorld pages.

🇮🇹 _Italiano più sotto._

## Features

**Points page**
- Daily points chart you can scroll: 14, 30, 60, 90 days or your whole history
- Click a day to see which models earned you points that day
- Gift card progress, monthly summary in € and $, monthly goal and projections

**Your profile**
- Exact downloads and prints (not rounded like "54.9k")
- Points earned today and yesterday
- Total points earned all-time and current balance, in € and $ at the real gift card rate

**Model cards**
- Views (people who opened the model) under every card
- On your own profile: the **real points** each model has earned (from your points history), in pts, € and $
- On other profiles: an estimate based on downloads and prints

**Model page**
- One click to copy all the tags of a model

**Upload page**
- Insert many tags at once, paste the tags you just copied, remove all tags
- Tag suggestions while you type, plus popular searches

The extension is available in English and Italian and follows your MakerWorld language.

## Install

**Microsoft Edge — recommended:** [**Install from Edge Add-ons**](https://microsoftedge.microsoft.com/addons/detail/makerworld-creator-toolki/ijobppchcphfnfpaojknjdbifnelpbib) (one click, automatic updates)

**Manual install (Chrome, Brave, Opera):**
1. Go to [**Releases**](https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit/releases/latest) and download `makerworld-creator-toolkit-x.y.z.zip`
2. **Extract** the zip into a folder you will keep (for example `Documents\MakerWorld Creator Toolkit`). Don't delete this folder later, or the extension stops working
3. Open `chrome://extensions` (Chrome, Brave, Opera) or `edge://extensions` (Edge)
4. Turn on **Developer mode** (top right in Chrome, left menu in Edge)
5. Click **Load unpacked** and select the extracted folder (the one that contains `manifest.json`)
6. Open [makerworld.com](https://makerworld.com) and reload the page

To update: download the new zip, extract it over the same folder, then press ↻ on the extension in the extensions page.

## Privacy

No external servers, no analytics, no tracking. The extension only talks to makerworld.com, using the login you already have. Read the full [Privacy Policy](PRIVACY.md).

## Source code

All the code is here, plain readable JavaScript, no minification and no remote code:

| Path | What it is |
|---|---|
| `manifest.json` | Extension manifest (permissions: `storage` + makerworld.com only) |
| `content/mwct.js` | Everything injected into MakerWorld pages |
| `shared/api.js` | Small helpers for MakerWorld's own API |
| `popup/` | The small menu that opens from the toolbar icon |
| `icons/` | Icons |
| `build.js` | Script that builds the zip published in Releases |

The zip in [Releases](https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit/releases/latest) contains exactly these files. You can also install the extension straight from the source: download this repository (**Code → Download ZIP**), extract it and use **Load unpacked** on the extracted folder.

To build the zip yourself: `npm install` then `node build.js` (the zip is created in `dist/`).

Bug reports and ideas are welcome in [Issues](https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit/issues).

## License

Copyright (C) 2026 **Marco Baglioni (Molder2k)**.

Released under the [GPL-3.0](LICENSE): you are free to use, study and modify this code. If you distribute a modified version, it must stay open source under the same license and keep the credit to the original author.

## Made by Molder2k

I'm a MakerWorld creator too. Check out my models: **[makerworld.com/en/@Molder2k](https://makerworld.com/en/@Molder2k)** 🎨

## Support

If the toolkit is useful to you, you can [buy me a coffee ❤](https://www.paypal.com/donate/?hosted_button_id=FJ546FRHMYSSW).

Questions or bugs: molder3k@gmail.com

---

## 🇮🇹 Italiano

Estensione gratuita per i **creator di MakerWorld**: aggiunge direttamente nelle pagine del sito i numeri che servono davvero.

- **Pagina punti:** grafico giornaliero da scorrere, dettaglio di ogni giorno con i modelli che hanno fatto punti, gift card, riepilogo mensile, obiettivo del mese e previsioni.
- **Profilo:** download e stampe esatti, punti di oggi e di ieri, punti guadagnati da sempre e saldo attuale in € e $ al cambio reale delle gift card.
- **Card dei modelli:** views sotto ogni card; sul tuo profilo i **punti reali** guadagnati da ogni modello (pts, € e $), sugli altri una stima da download e stampe.
- **Pagina di un modello:** un clic per copiare tutti i tag.
- **Pagina di upload:** inserisci tanti tag insieme, incolla i tag appena copiati, rimuovili tutti, suggerimenti mentre scrivi e ricerche popolari.

**Microsoft Edge, consigliato:** [**Installa da Edge Add-ons**](https://microsoftedge.microsoft.com/addons/detail/makerworld-creator-toolki/ijobppchcphfnfpaojknjdbifnelpbib) (un clic, aggiornamenti automatici)

**Installazione manuale (Chrome, Brave, Opera):**
1. Vai su [**Releases**](https://github.com/marcobaglioniit-stack/makerworld-creator-toolkit/releases/latest) e scarica lo zip
2. **Estrai** lo zip in una cartella che non cancellerai (es. `Documenti\MakerWorld Creator Toolkit`)
3. Apri `chrome://extensions` (Chrome, Brave, Opera) oppure `edge://extensions` (Edge)
4. Attiva la **Modalità sviluppatore**
5. Clicca **Carica estensione non pacchettizzata** e scegli la cartella estratta (quella con `manifest.json`)
6. Apri makerworld.com e ricarica la pagina

Per aggiornare: scarica il nuovo zip, estrailo nella stessa cartella e premi ↻ sull'estensione.

Nessun server esterno, nessun tracciamento: l'estensione parla solo con makerworld.com. [Informativa privacy](PRIVACY.md) (in inglese).

**Codice sorgente:** tutto il codice è in questo repository, leggibile e senza codice remoto. Lo zip delle Releases contiene esattamente questi file. Copyright (C) 2026 Marco Baglioni (Molder2k). Licenza [GPL-3.0](LICENSE): puoi usarlo e modificarlo liberamente, ma chi ne distribuisce una versione modificata deve lasciarla open source e citare l'autore.

Fatto da un creator MakerWorld: guarda i miei modelli su **[makerworld.com/en/@Molder2k](https://makerworld.com/en/@Molder2k)** 🎨

Ti è utile? [Offrimi un caffè ❤](https://www.paypal.com/donate/?hosted_button_id=FJ546FRHMYSSW) · Domande o bug: molder3k@gmail.com

---

_Independent project, not affiliated with MakerWorld or Bambu Lab._
