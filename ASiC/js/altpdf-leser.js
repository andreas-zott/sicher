// ==========================================================================
// ASiC Handel — Alt-PDFs lesen (ab Ausgabestand 1.55-28)
// ==========================================================================
// Liest aus einem PDF, das die App früher erstellt hat (Gesamtbericht,
// Checkliste oder Maßnahmenplan), die Begehung wieder heraus:
// Betriebsdaten vom Deckblatt, Bewertungen und Beschreibungen aus der
// Checkliste, Maßnahmen mit Status und Zuständigkeit, Namen unter den
// Unterschriften. Die Prüfpunkte werden dem aktuellen Katalog zugeordnet –
// über Nummer UND Fragetext, damit umnummerierte oder umformulierte Fragen
// älterer Revisionen beim richtigen Punkt landen.
//
// Reine Rechenfunktionen ohne Seitenzugriff: Die Textstücke mit Lage
// (x, y, Schrifthöhe) liefert altbestand.js über pdf.js. So lässt sich der
// Leser auch ohne Browser prüfen. Fotos und Unterschriften (Bilder) liest
// der Leser nicht – das PDF selbst bleibt dafür im PDF-Archiv.
// ==========================================================================

(function (global) {
    'use strict';

    // ---------------------------------------------------------- Zeilen
    // Textstücke einer Seite zu Zeilen zusammenfassen (gleiche Höhe auf der
    // Seite, von links nach rechts). Das Bewertungsfeld („OK“, „MANGEL“ …)
    // steht 0,5 pt höher als der Fragetext – deshalb etwas Spielraum.
    function zeilenAusSeiten(seiten) {
        const alle = [];
        seiten.forEach((seite, s) => {
            const stuecke = (seite.items || [])
                .map(i => ({
                    str: String(i.str || '').replace(/\u0000/g, ''),
                    x: +i.x || 0, y: +i.y || 0, h: Math.abs(+i.h || 0)
                }))
                .filter(i => i.str.trim() !== '')
                .sort((a, b) => b.y - a.y || a.x - b.x);
            const zeilen = [];
            stuecke.forEach(st => {
                const z = zeilen.find(z => Math.abs(z.y - st.y) <= Math.max(1.3, Math.min(z.hMax, st.h) * 0.2));
                if (z) {
                    z.teile.push(st);
                    z.hMax = Math.max(z.hMax, st.h);
                } else {
                    zeilen.push({ y: st.y, hMax: st.h, teile: [st] });
                }
            });
            zeilen.sort((a, b) => b.y - a.y);
            zeilen.forEach(z => {
                z.teile.sort((a, b) => a.x - b.x);
                // Schrift der Zeile = Schrift des längsten Stücks (nicht das kleine Bewertungsfeld)
                const haupt = z.teile.reduce((m, t) => (t.str.length > m.str.length ? t : m), z.teile[0]);
                alle.push({
                    seite: s + 1,
                    y: z.y,
                    x: z.teile[0].x,
                    h: Math.round(haupt.h * 10) / 10,
                    hx: haupt.x,
                    teile: z.teile.map(t => ({ text: t.str.replace(/\s+/g, ' ').trim(), x: t.x, h: t.h })),
                    text: z.teile.map(t => t.str).join(' ').replace(/\s+/g, ' ').trim()
                });
            });
        });
        return alle;
    }

    // ---------------------------------------------------------- Hilfen
    function normText(t) {
        return String(t || '')
            .toLowerCase()
            .replace(/ß/g, 'ss').replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue')
            .replace(/[„“”"'’]/g, '')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
    }

    // Ähnlichkeit zweier Fragetexte (0 … 1): Anteil gemeinsamer Wörter
    // (Dice-Koeffizient über die Wortmengen, kurze Füllwörter zählen nicht).
    function aehnlichkeit(a, b) {
        const wa = new Set(normText(a).split(' ').filter(w => w.length > 2));
        const wb = new Set(normText(b).split(' ').filter(w => w.length > 2));
        if (!wa.size || !wb.size) return 0;
        let gemeinsam = 0;
        wa.forEach(w => { if (wb.has(w)) gemeinsam++; });
        return (2 * gemeinsam) / (wa.size + wb.size);
    }

    // Datum „17.9.2025“, „17.09.25“ oder „2025-09-17“ → „2025-09-17“
    function datumIso(text) {
        const t = String(text || '').trim();
        let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
        if (m) return m[1] + '-' + m[2] + '-' + m[3];
        m = /(\d{1,2})\.\s?(\d{1,2})\.\s?(\d{2,4})/.exec(t);
        if (!m) return '';
        let j = +m[3];
        if (j < 100) j += 2000;
        const mo = +m[2], d = +m[1];
        if (mo < 1 || mo > 12 || d < 1 || d > 31 || j < 2000 || j > 2100) return '';
        const dt = new Date(j, mo - 1, d);
        if (dt.getMonth() !== mo - 1) return '';
        return j + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    }

    function leerStrich(t) {
        const s = String(t || '').trim();
        return /^[-–—]$/.test(s) ? '' : s;
    }

    // Bewertungsfeld der Checkliste → Bewertung der App
    const BEWERTUNG = [
        [/^(OK|O\.K\.|I\.?\s?O\.?|JA|IN ORDNUNG)$/i, 'ok'],
        [/^(MANGEL|NEIN|M)$/i, 'mangel'],
        [/^(N\.?\s?V\.?|N\.?\s?A\.?|NICHT VORHANDEN|ENTFÄLLT|ENTF\.?)$/i, 'na'],
        [/^([-–—]|OFFEN|\?)$/i, '']
    ];
    function bewertungAus(text) {
        for (const [re, w] of BEWERTUNG) if (re.test(String(text).trim())) return w;
        return null;
    }

    // Kommentarzeile der Checkliste („→ …“). Ältere jsPDF-Fassungen
    // schreiben den Pfeil als unlesbares Zeichenpaar – das fällt hier weg.
    function kommentarText(t) {
        return String(t || '')
            .replace(/^\s*(→|->|=>|»)\s*/, '')
            .replace(/^\s*[^\wÄÖÜäöüß„"(]{1,3}\s+/, '')
            .trim();
    }

    const DECKBLATT_FELDER = {
        'MARKTNUMMER': 'marktnummer',
        'MARKT-NR.': 'marktnummer',
        'MARKTNR.': 'marktnummer',
        'POSTLEITZAHL UND ORT': 'plzOrt',
        'PLZ/ORT': 'plzOrt',
        'PLZ UND ORT': 'plzOrt',
        'STRASSE UND HAUSNUMMER': 'strasse',
        'STRAßE UND HAUSNUMMER': 'strasse',
        'STRASSE': 'strasse',
        'STRAßE': 'strasse',
        'DATUM': 'datum',
        'PRÜFER': 'pruefername',
        'PRUEFER': 'pruefername',
        'MARKTLEITUNG': 'marktleitung',
        'TEILNEHMER': 'teilnehmer',
        'FIRMA': 'firma',
        'MARKT': 'firma'
    };

    const STATUS_WERTE = { 'offen': 'offen', 'in bearbeitung': 'bearbeitung', 'erledigt': 'erledigt' };
    const ZUSTAENDIG_WERTE = {
        'marktmanager': 'marktmanager', 'technik': 'technik', 'inventar': 'inventar',
        'vermieter': 'vermieter', 'nicht zugeordnet': ''
    };

    // ---------------------------------------------------------- Lesen
    // seiten: [{ items: [{str, x, y, h}] }, …]   (y von unten, wie in pdf.js)
    function lesen(seiten) {
        const zeilen = zeilenAusSeiten(seiten);
        const r = {
            appPdf: false,
            revision: '',
            companyInfo: {},
            punkte: [],
            massnahmen: [],
            unterschriften: { pruefer: '', marktleitung: '', verantwortlich: '' },
            deckblattZahlen: null,
            hatCheckliste: false,
            hatMassnahmen: false,
            keineMaengel: false,
            seiten: seiten.length,
            zeichen: zeilen.reduce((s, z) => s + z.text.length, 0)
        };

        let teil = 'anfang';      // anfang | deckblatt | checkliste | massnahmen | unterschriften | ende
        let feld = null;          // Deckblatt: aktuelles Feld
        let kategorie = '';
        let punkt = null;         // aktueller Prüfpunkt der Checkliste
        let mass = null;          // aktuelle Maßnahme
        let massTeil = '';        // frage | text | kommentar | status
        let vorZahlen = null;

        function punktAbschliessen() {
            if (punkt) {
                punkt.text = punkt.text.replace(/\s+/g, ' ').trim();
                punkt.comment = punkt.comment.replace(/\s+/g, ' ').trim();
                r.punkte.push(punkt);
            }
            punkt = null;
        }
        function massAbschliessen() {
            if (mass) {
                ['frage', 'description', 'comment'].forEach(k => { mass[k] = mass[k].replace(/\s+/g, ' ').trim(); });
                // Hinweis „(Offen aus Vorbegehung …)“ gehört nicht zur Frage
                const v = /\s*\((Offen aus Vorbegehung[^)]*)\)\s*$/.exec(mass.frage);
                if (v) { mass.vorbegehungText = v[1]; mass.frage = mass.frage.slice(0, v.index).trim(); }
                r.massnahmen.push(mass);
            }
            mass = null;
            massTeil = '';
        }

        for (let i = 0; i < zeilen.length; i++) {
            const z = zeilen[i];
            const t = z.text;

            // Seitenzahlen „2/18“ und leere Zeilen überspringen
            if (/^\d{1,3}\s?\/\s?\d{1,3}$/.test(t)) continue;

            const rev = /ASiC\s+Handel\s+(?:Rev\.?|Revision)\s*([0-9][0-9.\-a-z]*)/i.exec(t);
            if (rev) { r.revision = rev[1].replace(/\.$/, ''); r.appPdf = true; continue; }

            if (/^Protokoll zur Marktbegehung$/i.test(t) || /^\(Arbeitsschutz\s*&\s*Prävention\)$/i.test(t)) {
                r.appPdf = true;
                if (teil === 'anfang') teil = 'deckblatt';
                continue;
            }

            // ---------------- Kopfzeilen älterer Checklisten („Marktnummer: 3190    PLZ/Ort: …“)
            if (teil !== 'unterschriften' && (/^Marktnummer:\s/.test(t) || /^Prüfer:\s.*Marktleitung:\s.*Teilnehmer:/.test(t))) {
                const paare = t.split(/\s{2,}|\s(?=(?:PLZ\/Ort|Straße|Datum|Marktleitung|Teilnehmer):)/);
                paare.forEach(p => {
                    const m = /^([^:]+):\s*(.*)$/.exec(p.trim());
                    if (!m) return;
                    const k = DECKBLATT_FELDER[m[1].trim().toUpperCase()];
                    if (k && !r.companyInfo[k]) r.companyInfo[k] = leerStrich(m[2]);
                });
                continue;
            }

            // ---------------- Deckblatt
            if (teil === 'deckblatt' || teil === 'anfang') {
                const key = DECKBLATT_FELDER[t.toUpperCase()];
                if (key && t === t.toUpperCase()) { feld = key; r.companyInfo[key] = r.companyInfo[key] || ''; teil = 'deckblatt'; continue; }
                if (/^STATUS DER BEGEHUNG/.test(t)) { feld = null; continue; }
                if (/^[\d\s]+$/.test(t) && z.teile.length >= 3) { vorZahlen = t.split(/\s+/).map(Number); continue; }
                if (/^In Ordnung\s+Mangel\s+N\.V\.\s+Offen$/.test(t) && vorZahlen && vorZahlen.length === 4) {
                    r.deckblattZahlen = { ok: vorZahlen[0], mangel: vorZahlen[1], na: vorZahlen[2], offen: vorZahlen[3] };
                    continue;
                }
                if (feld && z.seite === 1) {
                    r.companyInfo[feld] = (r.companyInfo[feld] ? r.companyInfo[feld] + ' ' : '') + t;
                    continue;
                }
            }

            // ---------------- Abschnittswechsel
            if (/^(Gesamtbericht|Checkliste|.*–\s*Checkliste)$/.test(t) && z.h >= 14) {
                punktAbschliessen(); feld = null; teil = 'checkliste'; continue;
            }
            if (/^Maßnahmen$|^Massnahmen$|^Maßnahmenplan$|^Aktionsplan$/.test(t) && z.h >= 12) {
                punktAbschliessen(); massAbschliessen(); feld = null; teil = 'massnahmen'; r.hatMassnahmen = true; continue;
            }
            if (/^Unterschriften$/.test(t)) {
                punktAbschliessen(); massAbschliessen(); teil = 'unterschriften'; continue;
            }
            if (/^(Fotodokumentation|Fotos zu den Maßnahmen|Quellen zu den Maßnahmen|Quellenverzeichnis|Quellen und Rechtsgrundlagen|Quellen)$/.test(t) && z.h >= 12) {
                punktAbschliessen(); massAbschliessen(); teil = 'ende'; continue;
            }

            // ---------------- Prüfpunkt mit Bewertungsfeld
            const pm = /^(\S+(?:\s\S+)?)\s+(\d{1,2}\.\d{1,3})\s+(.*)$/.exec(t);
            if (pm && teil !== 'massnahmen' && teil !== 'unterschriften' && teil !== 'ende') {
                const bewertung = bewertungAus(pm[1]);
                if (bewertung !== null) {
                    punktAbschliessen(); feld = null;
                    if (teil !== 'checkliste') teil = 'checkliste';
                    r.hatCheckliste = true;
                    const textTeil = z.teile.find(tt => /^\d{1,2}\.\d{1,3}\s/.test(tt.text)) || z.teile[z.teile.length - 1];
                    punkt = {
                        altId: pm[2], text: pm[3], rating: bewertung, comment: '', kategorie,
                        x: textTeil.x, h: textTeil.h
                    };
                    continue;
                }
            }

            if (teil === 'checkliste') {
                if (punkt && Math.abs(z.x - punkt.x) < 3) {
                    const istKommentar = punkt.comment !== '' || z.h < punkt.h - 0.25 || /^\s*(→|->)/.test(t);
                    if (istKommentar) punkt.comment += ' ' + (punkt.comment ? t : kommentarText(t));
                    else punkt.text += ' ' + t;
                    continue;
                }
                // Kategorieüberschrift (links, größere Schrift)
                if (z.h >= 10 && z.teile.length === 1 && !/^\d/.test(t)) {
                    punktAbschliessen();
                    kategorie = t;
                    continue;
                }
                continue;
            }

            // ---------------- Maßnahmen
            if (teil === 'massnahmen') {
                const mm = /^(\d{1,3})\.\s+\[([^\]]*)\]\s*(.*)$/.exec(t);
                const mm2 = /^(\d{1,3})\.\s+Manuell erfasste Maßnahme(.*)$/.exec(t);
                if ((mm || mm2) && z.h >= 9.5) {
                    massAbschliessen();
                    mass = {
                        nr: +(mm || mm2)[1], altId: mm ? mm[2].trim() : '', frage: mm ? mm[3] : (mm2[2] || ''),
                        description: '', comment: '', status: '', zustaendig: '', statusGelesen: false,
                        responsible: '', dueDate: '', h: z.h, x: z.x
                    };
                    massTeil = 'frage';
                    continue;
                }
                if (/^Keine Mängel erfasst\.?$/.test(t)) { r.keineMaengel = true; continue; }
                if (!mass) continue;   // Verantwortungs-Hinweis, Gruppenüberschriften
                if (/^Zuständig:\s.*\(\d+\s+Maßnahmen?\)$/.test(t)) { massTeil = 'pause'; continue; }
                if (/^Nr\.\s\d+$/.test(t)) continue;
                if (/^STATUS(\s+ZUSTÄNDIG)?$/.test(t)) { massTeil = 'status'; continue; }
                if (massTeil === 'status') {
                    const st = z.teile[0] ? z.teile[0].text : t;
                    const rest = z.teile.slice(1).map(tt => tt.text).join(' ');
                    let status = STATUS_WERTE[st.toLowerCase()];
                    let zust = rest;
                    if (status === undefined) {
                        const m = /^(Offen|In Bearbeitung|Erledigt)\s*(.*)$/i.exec(t);
                        if (m) { status = STATUS_WERTE[m[1].toLowerCase()]; zust = m[2]; }
                    }
                    if (status !== undefined) {
                        mass.status = status;
                        mass.statusGelesen = true;
                        const zk = ZUSTAENDIG_WERTE[String(zust).trim().toLowerCase()];
                        mass.zustaendig = zk !== undefined ? zk : '';
                    }
                    massTeil = 'pause';
                    continue;
                }
                const bm = /^Beschreibung des Mangels:\s*(.*)$/.exec(t);
                if (bm) { mass.comment = bm[1]; massTeil = 'kommentar'; continue; }
                const vm = /^Verantwortlich(?:er)?:\s*(.*)$/.exec(t);
                if (vm) { mass.responsible = leerStrich(vm[1]); continue; }
                const fm = /^(?:Frist|Fällig(?:keit)?|Termin):\s*(.*)$/.exec(t);
                if (fm) { mass.dueDate = datumIso(fm[1]); continue; }
                const sm = /^Status:\s*(Offen|In Bearbeitung|Erledigt)/i.exec(t);
                if (sm) { mass.status = STATUS_WERTE[sm[1].toLowerCase()]; mass.statusGelesen = true; continue; }
                if (massTeil === 'frage' && Math.abs(z.h - mass.h) < 0.3) { mass.frage += ' ' + t; continue; }
                if (massTeil === 'kommentar') { mass.comment += ' ' + t; continue; }
                if (massTeil === 'frage' || massTeil === 'text') { mass.description += (mass.description ? ' ' : '') + t; massTeil = 'text'; continue; }
                continue;
            }

            // ---------------- Unterschriften
            if (teil === 'unterschriften') {
                z.teile.forEach(tt => {
                    // bis 1.55-30 „Marktleitung“, ab 1.55-31 „Verantwortliche Person“
                    const m = /^(Prüfer|Marktleitung|Verantwortliche Person):\s*(.*)$/.exec(tt.text);
                    if (m) r.unterschriften[{ 'Prüfer': 'pruefer', 'Marktleitung': 'marktleitung', 'Verantwortliche Person': 'verantwortlich' }[m[1]]] = leerStrich(m[2]);
                });
                // beide Namen können in einer Zeile stehen
                const beide = /^Prüfer:\s*(.*?)\s+(Marktleitung|Verantwortliche Person):\s*(.*)$/.exec(t);
                if (beide) {
                    r.unterschriften.pruefer = leerStrich(beide[1]);
                    r.unterschriften[beide[2] === 'Marktleitung' ? 'marktleitung' : 'verantwortlich'] = leerStrich(beide[3]);
                }
                continue;
            }
        }
        punktAbschliessen();
        massAbschliessen();

        // Betriebsdaten aufräumen
        Object.keys(r.companyInfo).forEach(k => { r.companyInfo[k] = leerStrich(String(r.companyInfo[k]).replace(/\s+/g, ' ')); });
        r.companyInfo.datumText = r.companyInfo.datum || '';
        r.companyInfo.datum = datumIso(r.companyInfo.datum);
        if (!r.companyInfo.pruefername && r.unterschriften.pruefer) r.companyInfo.pruefername = r.unterschriften.pruefer;
        if (!r.companyInfo.marktleitung && r.unterschriften.marktleitung) r.companyInfo.marktleitung = r.unterschriften.marktleitung;
        // Unterschrift „Verantwortliche Person“ mit anderem Namen als die Marktleitung
        const vp = r.unterschriften.verantwortlich;
        r.companyInfo.verantwortlich = vp && vp !== r.companyInfo.marktleitung ? vp : '';
        if (r.punkte.length || r.massnahmen.length) r.appPdf = true;

        // Fremde PDFs: Marktnummer und Datum im Text suchen (nur Vorschlag)
        if (!r.companyInfo.marktnummer || !r.companyInfo.datum) {
            const alles = zeilen.map(z => z.text).join('\n');
            if (!r.companyInfo.marktnummer) {
                const m = /Markt(?:nummer|[\s-]*Nr\.?|nr\.?)?\s*[:#]?\s*(\d{3,5})\b/i.exec(alles);
                if (m) { r.companyInfo.marktnummer = m[1]; r.geraten = true; }
            }
            if (!r.companyInfo.datum) {
                const m = /\b(\d{1,2}\.\s?\d{1,2}\.\s?\d{2,4})\b/.exec(alles);
                const iso = m ? datumIso(m[1]) : '';
                if (iso) { r.companyInfo.datum = iso; r.geraten = true; }
            }
        }

        r.art = r.hatCheckliste && (r.hatMassnahmen || r.massnahmen.length)
            ? 'gesamtbericht'
            : r.hatCheckliste ? 'checkliste'
                : (r.hatMassnahmen || r.massnahmen.length) ? 'massnahmenplan' : 'unbekannt';
        return r;
    }

    // ---------------------------------------------------------- Zuordnen
    // katalog: AUDIT_CATEGORIES der App. Liefert je gelesenem Prüfpunkt die
    // Nummer im aktuellen Katalog (zielId) und wie sicher das ist:
    //   gleich      Nummer und Text passen
    //   text        über den Text gefunden (andere Nummer in der alten Revision)
    //   abweichend  Nummer passt, Text weicht stärker ab – bitte ansehen
    //   frei        freier Prüfpunkt („Sonstiges“), Text kommt mit
    //   offen       nicht gefunden – bitte zuordnen oder weglassen
    function zuordnen(r, katalog) {
        const liste = [];
        const freie = new Set();
        (katalog || []).forEach(c => (c.items || []).forEach(it => {
            if (it.frei) freie.add(it.id);
            else liste.push({ id: it.id, text: it.text, kategorie: c.name });
        }));
        const nachId = new Map(liste.map(e => [e.id, e]));

        function finde(altId, text, kat) {
            if (freie.has(altId) && (/sonstiges/i.test(kat || '') || !nachId.has(altId))) {
                // freie Punkte nur, wenn der Text keinem Katalogpunkt gleicht
                let best = null, bw = 0;
                liste.forEach(e => { const w = aehnlichkeit(text, e.text); if (w > bw) { bw = w; best = e; } });
                if (!best || bw < 0.85) return { zielId: altId, sicherheit: 'frei', wert: 1 };
            }
            const gleicheNr = nachId.get(altId);
            const wNr = gleicheNr ? aehnlichkeit(text, gleicheNr.text) : 0;
            if (gleicheNr && wNr >= 0.8) return { zielId: altId, sicherheit: 'gleich', wert: wNr };
            let best = null, bw = 0;
            liste.forEach(e => { const w = aehnlichkeit(text, e.text); if (w > bw) { bw = w; best = e; } });
            if (best && bw >= 0.72 && bw > wNr + 0.05) return { zielId: best.id, sicherheit: 'text', wert: bw };
            if (gleicheNr && wNr >= 0.45) return { zielId: altId, sicherheit: 'abweichend', wert: wNr };
            if (best && bw >= 0.55) return { zielId: best.id, sicherheit: 'abweichend', wert: bw };
            return { zielId: '', sicherheit: 'offen', wert: Math.max(bw, wNr) };
        }

        r.punkte.forEach(p => Object.assign(p, finde(p.altId, p.text, p.kategorie)));

        // Maßnahmen: zuerst über den Prüfpunkt der Checkliste (gleiche alte
        // Nummer), sonst über den Fragetext der Maßnahme.
        const ausCheckliste = new Map(r.punkte.map(p => [p.altId, p]));
        r.massnahmen.forEach(m => {
            if (!m.altId) { Object.assign(m, { zielId: '', sicherheit: 'manuell', wert: 1 }); return; }
            const p = ausCheckliste.get(m.altId);
            if (p) { Object.assign(m, { zielId: p.zielId, sicherheit: p.sicherheit, wert: p.wert }); return; }
            Object.assign(m, finde(m.altId, m.frage, ''));
        });

        // Doppelte Ziele (zwei alte Punkte → derselbe neue) kennzeichnen
        const gezaehlt = {};
        r.punkte.forEach(p => { if (p.zielId) gezaehlt[p.zielId] = (gezaehlt[p.zielId] || 0) + 1; });
        r.punkte.forEach(p => { p.doppelt = !!(p.zielId && gezaehlt[p.zielId] > 1); });
        return r;
    }

    // ---------------------------------------------------------- Prüfen
    // Hinweise für die Vorschau: was fehlt, was nicht passt.
    function hinweise(r) {
        const h = [];
        if (!r.appPdf) h.push({ art: 'warn', text: 'Das PDF stammt nicht erkennbar aus ASiC Handel. Die Bewertungen bitte von Hand nacherfassen.' });
        if (r.appPdf && !r.punkte.length && !r.massnahmen.length && !r.keineMaengel) h.push({ art: 'warn', text: 'Im PDF wurden keine Prüfpunkte und keine Maßnahmen gefunden (z. B. eingescanntes PDF oder nur Fotodokumentation).' });
        if (r.art === 'massnahmenplan') {
            const d = r.deckblattZahlen;
            h.push({ art: 'warn', text: 'Nur Maßnahmenplan: Die Mängel sind bekannt, die übrigen Prüfpunkte stehen nicht im PDF und bleiben offen. In der Auswertung zählen nur bewertete Punkte – ohne Ergänzung wirkt der Markt mit 100 % Mängelquote. '
                + (d ? 'Laut Deckblatt waren es ' + d.ok + ' OK, ' + d.mangel + ' Mängel, ' + d.na + ' N.V. und ' + d.offen + ' offen. ' : '')
                + 'Bitte die übrigen Punkte nacherfassen oder mit „Alle offenen auf OK setzen“ ergänzen.' });
        }
        if (r.geraten) h.push({ art: 'warn', text: 'Marktnummer bzw. Datum wurden im Text des PDFs geraten – bitte prüfen.' });
        if (!r.companyInfo.marktnummer) h.push({ art: 'warn', text: 'Keine Marktnummer gefunden – bitte eintragen.' });
        if (!r.companyInfo.datum) h.push({ art: 'warn', text: 'Kein gültiges Datum gefunden – bitte eintragen.' });
        const offen = r.punkte.filter(p => p.sicherheit === 'offen').length;
        const abw = r.punkte.filter(p => p.sicherheit === 'abweichend').length;
        const text = r.punkte.filter(p => p.sicherheit === 'text').length;
        const dop = r.punkte.filter(p => p.doppelt).length;
        if (offen) h.push({ art: 'warn', text: offen + (offen === 1 ? ' Prüfpunkt ließ' : ' Prüfpunkte ließen') + ' sich keinem Punkt des aktuellen Katalogs zuordnen – bitte zuordnen oder weglassen.' });
        if (abw) h.push({ art: 'info', text: abw + (abw === 1 ? ' Prüfpunkt hat' : ' Prüfpunkte haben') + ' einen abweichenden Fragetext (ältere Revision) – Zuordnung bitte ansehen.' });
        if (text) h.push({ art: 'info', text: text === 1 ? '1 Prüfpunkt hat heute eine andere Nummer und wurde über den Fragetext zugeordnet.' : text + ' Prüfpunkte haben heute eine andere Nummer und wurden über den Fragetext zugeordnet.' });
        if (dop) h.push({ art: 'warn', text: 'Mehrere alte Prüfpunkte zeigen auf denselben Punkt im Katalog – nur einer wird übernommen.' });
        const ohneZiel = r.massnahmen.filter(m => m.altId && !m.zielId).length;
        if (ohneZiel) h.push({ art: 'warn', text: ohneZiel === 1 ? '1 Maßnahme gehört zu keinem Punkt des aktuellen Katalogs – sie wird als manuell erfasste Maßnahme übernommen.' : ohneZiel + ' Maßnahmen gehören zu keinem Punkt des aktuellen Katalogs – sie werden als manuell erfasste Maßnahmen übernommen.' });
        if (r.deckblattZahlen && r.hatCheckliste) {
            const z = { ok: 0, mangel: 0, na: 0 };
            r.punkte.forEach(p => { if (z[p.rating] !== undefined) z[p.rating]++; });
            const d = r.deckblattZahlen;
            if (z.ok !== d.ok || z.mangel !== d.mangel || z.na !== d.na) {
                h.push({ art: 'warn', text: 'Die gelesenen Zahlen (' + z.ok + ' OK, ' + z.mangel + ' Mängel, ' + z.na + ' N.V.) weichen vom Deckblatt ab (' + d.ok + ' / ' + d.mangel + ' / ' + d.na + '). Bitte die Bewertungen prüfen.' });
            }
        }
        return h;
    }

    // Marktnummer und Datum aus dem Dateinamen, wie ihn die App vergibt:
    // „Massnahmenplan_3190_2025-09-17.pdf“, „Checkliste_3190_2025-09-17.pdf“ …
    function ausDateiname(name) {
        const n = String(name || '');
        const m = /_([A-Za-z0-9äöüß-]{1,20})_(\d{4}-\d{2}-\d{2})(?:[ _(].*)?\.pdf$/i.exec(n);
        if (m) return { marktnummer: m[1], datum: datumIso(m[2]) };
        const b = /Markt[_ -]?(\d{3,5})/i.exec(n);
        const d = /(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{2,4})/.exec(n);
        return { marktnummer: b ? b[1] : '', datum: d ? datumIso(d[1]) : '' };
    }

    const api = { zeilenAusSeiten, lesen, zuordnen, hinweise, aehnlichkeit, datumIso, normText, ausDateiname };
    global.AltPdfLeser = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
