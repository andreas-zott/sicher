// ==========================================================================
// ASiC Handel — Alt-PDFs einlesen (ab Ausgabestand 1.55-28)
// ==========================================================================
// Nur für Administratoren (Seite altbestand.html). Ablauf je PDF:
//  1. Lesen auf dem Gerät: pdf.js (lokal unter js/pdfjs/) holt die Texte,
//     altpdf-leser.js macht daraus Betriebsdaten, Bewertungen, Maßnahmen.
//  2. Doppelt-Prüfung: Team-Archiv (list.php, Markt + Datum), PDF-Archiv
//     (pdf.php, Prüfsumme bzw. Markt + Datum) und „Mein Verlauf“ dieses
//     Geräts.
//  3. Vorschau: Betriebsdaten, Zuordnung, Bewertungen und Maßnahmen lassen
//     sich korrigieren; nicht erkannte PDFs werden von Hand nacherfasst.
//  4. Einlesen: PDF ins PDF-Archiv (pdf.php, Merker „eingelesen“), danach
//     die Begehung ins Team-Archiv (save.php, Merker „_import“). Eine
//     schon vorhandene Begehung wird nie überschrieben.
// Texte aus dem PDF und vom Server nur per textContent – nie als HTML.
// ==========================================================================

(function () {
    'use strict';

    const el = id => document.getElementById(id);
    const AUSGABE = (typeof appAusgabestand === 'function' ? appAusgabestand() : '') || '';
    const BEWERTUNGEN = [['', '–'], ['ok', 'OK'], ['mangel', 'Mangel'], ['na', 'N.V.']];
    const STATUS = [['offen', 'Offen'], ['bearbeitung', 'In Bearbeitung'], ['erledigt', 'Erledigt']];
    const ZUSTAENDIG = [['', 'Nicht zugeordnet'], ['marktmanager', 'Marktmanager'], ['technik', 'Technik'], ['inventar', 'Inventar'], ['vermieter', 'Vermieter']];
    const ART_TEXT = {
        gesamtbericht: 'Gesamtbericht', checkliste: 'Checkliste', massnahmenplan: 'Maßnahmenplan', unbekannt: 'nicht erkannt'
    };

    let eintraege = [];        // je gewähltem PDF ein Eintrag
    let aktiv = null;          // Eintrag in der Vorschau
    let teamListe = null;      // list.php
    let pdfListe = null;       // pdf.php?aktion=liste
    let lokaleListe = null;    // „Mein Verlauf“ dieses Geräts
    let benutzerName = '';
    let laeuft = false;

    // ------------------------------------------------------------ Hilfen
    function fehler(text) {
        el('ab-fehler').textContent = text || '';
        el('ab-fehler').hidden = !text;
    }

    function knoten(tag, klasse, text) {
        const n = document.createElement(tag);
        if (klasse) n.className = klasse;
        if (text !== undefined && text !== null) n.textContent = text;
        return n;
    }

    function auswahl(werte, wert, klasse) {
        const s = knoten('select', klasse);
        werte.forEach(([v, t]) => {
            const o = knoten('option', '', t);
            o.value = v;
            if (v === wert) o.selected = true;
            s.append(o);
        });
        return s;
    }

    function datumDe(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
        return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
    }

    function groesse(b) {
        return b >= 1048576 ? (b / 1048576).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
    }

    function nrNormal(nr) {
        return typeof marktNrNormal === 'function'
            ? marktNrNormal(nr)
            : String(nr || '').trim().replace(/^0+(?=\d)/, '').toLowerCase();
    }

    function fehlerText(err) {
        const t = err && err.message ? err.message : String(err || 'unbekannter Fehler');
        return t === 'Failed to fetch' || t === 'Load failed' ? 'Der Server ist nicht erreichbar.' : t;
    }

    async function pruefsumme(puffer) {
        try {
            if (!window.crypto || !crypto.subtle) return '';
            const h = await crypto.subtle.digest('SHA-256', puffer);
            return Array.from(new Uint8Array(h)).map(b => b.toString(16).padStart(2, '0')).join('');
        } catch (e) {
            return '';
        }
    }

    // Datei lesen (Blob.arrayBuffer fehlt in älteren Safari-Fassungen)
    function dateiPuffer(datei) {
        if (typeof datei.arrayBuffer === 'function') return datei.arrayBuffer();
        return new Promise((ok, nein) => {
            const r = new FileReader();
            r.onload = () => ok(r.result);
            r.onerror = () => nein(r.error || new Error('Die Datei ließ sich nicht lesen.'));
            r.readAsArrayBuffer(datei);
        });
    }

    function katalogPunkte() {
        const liste = [];
        AUDIT_CATEGORIES.forEach(c => c.items.forEach(it => liste.push({ id: it.id, text: it.text, frei: !!it.frei, kategorie: c })));
        return liste;
    }

    function punktTextKurz(it, freieTexte) {
        if (it.frei) return (freieTexte && freieTexte[it.id]) || 'Freier Prüfpunkt';
        return it.text;
    }

    // ------------------------------------------------------------ pdf.js
    let pdfjsBereit = null;
    function pdfjsLaden() {
        if (pdfjsBereit) return pdfjsBereit;
        pdfjsBereit = (async () => {
            if (!window.pdfjsLib) throw new Error('Die PDF-Lesefunktion (js/pdfjs/pdf.min.js) wurde nicht geladen. Bitte die Seite neu laden.');
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'js/pdfjs/pdf.worker.min.js' + (AUSGABE ? '?v=' + encodeURIComponent(AUSGABE) : '');
            return window.pdfjsLib;
        })();
        return pdfjsBereit;
    }

    // Ersatz, falls der Browser den Hintergrund-Worker nicht startet (z. B.
    // in der Desktop-App): Worker-Skript in die Seite laden, pdf.js liest
    // dann im Vordergrund (etwas langsamer, sonst gleich).
    let workerImVordergrund = null;
    function workerVordergrundLaden() {
        if (workerImVordergrund) return workerImVordergrund;
        workerImVordergrund = new Promise((ok, nein) => {
            const s = document.createElement('script');
            s.src = window.pdfjsLib.GlobalWorkerOptions.workerSrc;
            s.onload = () => ok();
            s.onerror = () => nein(new Error('Die PDF-Lesefunktion ließ sich nicht starten.'));
            document.head.append(s);
        });
        return workerImVordergrund;
    }

    async function textSeiten(puffer) {
        const lib = await pdfjsLaden();
        async function lies() {
            const aufgabe = lib.getDocument({
                data: new Uint8Array(puffer.slice(0)),
                isEvalSupported: false,      // kein eval (CSP, Sicherheit)
                disableFontFace: true,
                useSystemFonts: false,
                stopAtErrors: false,
                verbosity: 0
            });
            const pdf = await aufgabe.promise;
            const seiten = [];
            for (let p = 1; p <= pdf.numPages; p++) {
                const seite = await pdf.getPage(p);
                const tc = await seite.getTextContent();
                seiten.push({
                    items: tc.items.map(i => ({
                        str: i.str, x: i.transform[4], y: i.transform[5],
                        h: i.height || Math.abs(i.transform[3]) || 0
                    }))
                });
                seite.cleanup();
            }
            try { await pdf.destroy(); } catch (e) { /* egal */ }
            return seiten;
        }
        try {
            return await lies();
        } catch (err) {
            if (err && (err.name === 'PasswordException')) throw new Error('Das PDF ist mit einem Passwort geschützt.');
            if (err && err.name === 'InvalidPDFException') throw new Error('Die Datei ist kein gültiges PDF.');
            if (window.pdfjsWorker) throw err;
            await workerVordergrundLaden();
            return await lies();
        }
    }

    // ------------------------------------------------------------ Vergleichslisten
    async function vergleichsListenLaden(neu) {
        if (neu || !teamListe) {
            teamListe = await getServerFiles();
        }
        if (neu || !pdfListe) {
            try {
                const res = await nasFetch('pdf.php', 'aktion=liste', { cache: 'no-store' });
                const j = await res.json().catch(() => ({}));
                pdfListe = res.ok && j.ok ? (j.pdfs || []) : [];
            } catch (e) {
                pdfListe = [];
            }
        }
        if (!lokaleListe) {
            try {
                lokaleListe = typeof getAllArchivedAudits === 'function' ? await getAllArchivedAudits() : [];
            } catch (e) {
                lokaleListe = [];
            }
        }
    }

    function dopplungen(e) {
        const markt = nrNormal(e.ci.marktnummer);
        const datum = e.ci.datum;
        const d = { team: [], pdfGleich: null, pdfAehnlich: [], lokal: 0, offen: false };
        if (markt && datum) {
            d.team = (teamListe || []).filter(f => nrNormal(f.marktnummer) === markt && f.datumISO === datum);
            d.pdfAehnlich = (pdfListe || []).filter(p => nrNormal(p.markt) === markt && p.datum === datum);
            d.lokal = (lokaleListe || []).filter(r => r && r.companyInfo && nrNormal(r.companyInfo.marktnummer) === markt && r.companyInfo.datum === datum).length;
            try {
                const ci = (typeof state !== 'undefined' && state && state.companyInfo) || {};
                d.offen = nrNormal(ci.marktnummer) === markt && ci.datum === datum && typeof begehungHatInhalt === 'function' && begehungHatInhalt();
            } catch (err) { d.offen = false; }
        }
        if (e.sha) d.pdfGleich = (pdfListe || []).find(p => p.sha256 && p.sha256 === e.sha) || null;
        return d;
    }

    // ------------------------------------------------------------ Modell
    // Aus dem Leseergebnis das bearbeitbare Modell der Vorschau bauen.
    function modellAus(r) {
        const m = {
            ratings: {}, comments: {}, freieTexte: {},
            mass: {},              // itemId -> Maßnahme aus dem PDF bzw. bearbeitet
            manuell: [],           // Maßnahmen ohne Prüfpunkt
            zuordnung: {},         // altId -> zielId ('' = weglassen) für unsichere Punkte
            herkunft: {}           // zielId -> { altId, sicherheit }
        };
        const genommen = new Set();
        r.punkte.forEach(p => {
            if (!p.zielId || p.sicherheit === 'offen') { m.zuordnung[p.altId] = ''; return; }
            if (genommen.has(p.zielId)) return;
            genommen.add(p.zielId);
            if (p.rating) m.ratings[p.zielId] = p.rating;
            if (p.rating === 'mangel' && p.comment) m.comments[p.zielId] = p.comment;
            if (p.sicherheit === 'frei') m.freieTexte[p.zielId] = p.text;
            m.herkunft[p.zielId] = { altId: p.altId, sicherheit: p.sicherheit, text: p.text };
        });
        r.massnahmen.forEach(x => {
            const daten = {
                description: x.description || '', comment: x.comment || '',
                status: x.status || 'offen', zustaendig: x.zustaendig || '',
                responsible: x.responsible || '', dueDate: x.dueDate || '',
                altId: x.altId, frage: x.frage
            };
            if (x.zielId && x.sicherheit !== 'offen') {
                if (m.mass[x.zielId]) return;
                m.mass[x.zielId] = daten;
                // Maßnahmenplan ohne Checkliste: Mangel aus der Maßnahme ableiten
                if (!r.hatCheckliste) {
                    m.ratings[x.zielId] = 'mangel';
                    if (x.comment) m.comments[x.zielId] = x.comment;
                    if (x.sicherheit === 'frei' && x.frage) m.freieTexte[x.zielId] = x.frage;
                    if (!m.herkunft[x.zielId]) m.herkunft[x.zielId] = { altId: x.altId, sicherheit: x.sicherheit, text: x.frage };
                }
            } else if (x.altId) {
                daten.offenAlt = x.altId;
                m.manuell.push(daten);
                if (!r.hatCheckliste && !(x.altId in m.zuordnung)) m.zuordnung[x.altId] = '';
            } else {
                m.manuell.push(daten);
            }
        });
        return m;
    }

    // Unsicheren alten Punkt einem Katalogpunkt zuordnen (oder weglassen)
    function zuordnungSetzen(e, altId, zielId) {
        const m = e.modell;
        const vorher = m.zuordnung[altId];
        if (vorher) {
            if (m.herkunft[vorher] && m.herkunft[vorher].altId === altId) {
                delete m.ratings[vorher]; delete m.comments[vorher]; delete m.herkunft[vorher];
                if (m.mass[vorher] && m.mass[vorher].altId === altId) {
                    const md = m.mass[vorher];
                    delete m.mass[vorher];
                    md.offenAlt = altId;
                    m.manuell.push(md);
                }
            }
        }
        m.zuordnung[altId] = zielId;
        if (!zielId) return;
        const p = e.r.punkte.find(x => x.altId === altId);
        const md = m.manuell.find(x => x.offenAlt === altId);
        const rating = p ? p.rating : (md ? 'mangel' : '');
        if (rating) m.ratings[zielId] = rating; else delete m.ratings[zielId];
        const kom = p ? p.comment : (md ? md.comment : '');
        if (rating === 'mangel' && kom) m.comments[zielId] = kom;
        m.herkunft[zielId] = { altId, sicherheit: 'hand', text: p ? p.text : (md ? md.frage : '') };
        const ziel = katalogPunkte().find(it => it.id === zielId);
        if (ziel && ziel.frei && !String(m.freieTexte[zielId] || '').trim()) m.freieTexte[zielId] = p ? p.text : (md ? md.frage : '');
        if (md) {
            m.manuell = m.manuell.filter(x => x !== md);
            delete md.offenAlt;
            m.mass[zielId] = md;
        }
    }

    // Datensatz fürs Team-Archiv (gleiches Format wie eine Begehung der App)
    function datensatz(e) {
        const m = e.modell;
        const ci = e.ci;
        const ratings = {}, comments = {}, freieTexte = {};
        const measures = [];
        let n = 0;
        const neueId = () => 'imp' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7) + (n++);
        katalogPunkte().forEach(it => {
            const r = m.ratings[it.id];
            if (!r) return;
            if (it.frei && !String(m.freieTexte[it.id] || '').trim()) return;
            ratings[it.id] = r;
            if (it.frei) freieTexte[it.id] = String(m.freieTexte[it.id]).trim();
            if (r !== 'mangel') return;
            const kom = String(m.comments[it.id] || '').trim();
            if (kom) comments[it.id] = kom;
            const md = m.mass[it.id] || {};
            measures.push({
                id: neueId(),
                itemId: it.id,
                description: String(md.description || '').trim() || (!it.frei && typeof getMeasureText === 'function' ? getMeasureText(it.id) : '') || '',
                comment: kom,
                responsible: md.responsible || '',
                dueDate: md.dueDate || '',
                zustaendig: md.zustaendig || '',
                status: md.status || 'offen',
                photoThumbnails: []
            });
        });
        m.manuell.forEach(md => {
            const text = [md.frage ? (md.offenAlt ? '[' + md.offenAlt + '] ' : '') + md.frage : '', md.description].filter(Boolean).join(' – ');
            measures.push({
                id: neueId(), itemId: '', description: text || 'Maßnahme aus Alt-PDF',
                comment: md.comment || '', responsible: md.responsible || '', dueDate: md.dueDate || '',
                zustaendig: md.zustaendig || '', status: md.status || 'offen', photoThumbnails: []
            });
        });

        const weg = e.r.punkte.filter(p => (p.sicherheit === 'offen' || !p.zielId) && !m.zuordnung[p.altId]);
        const umgestellt = e.r.punkte
            .filter(p => p.zielId && p.sicherheit !== 'gleich' && p.sicherheit !== 'frei' && p.sicherheit !== 'offen')
            .map(p => ({ alt: p.altId, neu: p.zielId, art: p.sicherheit }));
        Object.keys(m.zuordnung).forEach(a => { if (m.zuordnung[a]) umgestellt.push({ alt: a, neu: m.zuordnung[a], art: 'hand' }); });

        return {
            companyInfo: {
                marktnummer: ci.marktnummer, plzOrt: ci.plzOrt, strasse: ci.strasse, datum: ci.datum,
                pruefername: ci.pruefername, marktleitung: ci.marktleitung, teilnehmer: ci.teilnehmer,
                verantwortlich: ci.verantwortlich && ci.verantwortlich !== ci.marktleitung ? ci.verantwortlich : ''
            },
            ratings, comments, measures,
            signatures: { pruefer: null, marktleitung: null },
            notApplicable: {}, subgroupNotApplicable: {}, freieTexte,
            _import: {
                quelle: 'alt-pdf',
                datei: e.name,
                groesse: e.size,
                sha256: e.sha || '',
                erkennung: e.r.appPdf && (e.r.punkte.length || e.r.massnahmen.length) ? 'app-pdf' : 'von-hand',
                pdfArt: e.r.art,
                revision: e.r.revision || '',
                eingelesenAm: new Date().toISOString(),
                eingelesenVon: benutzerName,
                pdfArchivId: e.pdfId || '',
                umgestellt,
                nichtUebernommen: weg.map(p => ({ alt: p.altId, text: p.text, bewertung: p.rating })),
                ausgabestand: AUSGABE
            }
        };
    }

    function zahlen(m) {
        const z = { ok: 0, mangel: 0, na: 0, offen: 0, gesamt: 0 };
        katalogPunkte().forEach(it => {
            if (it.frei && !m.ratings[it.id]) return;
            z.gesamt++;
            const r = m.ratings[it.id];
            if (r === 'ok') z.ok++; else if (r === 'mangel') z.mangel++; else if (r === 'na') z.na++; else z.offen++;
        });
        return z;
    }

    function zahlenText(z) {
        return z.ok + ' OK · ' + z.mangel + ' Mängel · ' + z.na + ' N.V. · ' + z.offen + ' offen';
    }

    // Zustand eines Eintrags für die Liste
    function zustand(e) {
        if (e.fehler) return { k: 'fehler', t: 'Fehler' };
        if (e.erledigt) return { k: 'fertig', t: e.erledigt };
        if (e.ausgelassen) return { k: 'aus', t: 'ausgelassen' };
        if (!e.r) return { k: 'laden', t: 'wird gelesen …' };
        const d = e.d || {};
        if (d.team && d.team.length) return { k: 'doppelt', t: 'schon im Team-Archiv' };
        if (!e.ci.marktnummer || !e.ci.datum) return { k: 'pruefen', t: 'Angaben fehlen' };
        if (!e.r.appPdf || (!e.r.punkte.length && !e.r.massnahmen.length)) return { k: 'pruefen', t: 'von Hand erfassen' };
        if (e.hinweise.some(h => h.art === 'warn') || d.lokal || d.offen) return { k: 'pruefen', t: 'bitte prüfen' };
        if (!e.r.hatCheckliste) return { k: 'pruefen', t: 'nur Maßnahmen – bitte ergänzen' };
        return { k: 'bereit', t: 'bereit' };
    }

    // ------------------------------------------------------------ Dateien lesen
    async function dateienHinzufuegen(liste) {
        const pdfs = Array.from(liste || []).filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
        if (!pdfs.length) {
            el('ab-status').textContent = 'Keine PDF-Datei gewählt.';
            return;
        }
        el('ab-liste-bereich').hidden = false;
        fehler('');
        const neu = pdfs.map(f => ({
            id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
            file: f, name: f.name, size: f.size, r: null, ci: {}, hinweise: []
        }));
        eintraege = eintraege.concat(neu);
        zeigeListe();
        try {
            await vergleichsListenLaden(false);
        } catch (err) {
            fehler('Das Team-Archiv ist nicht abrufbar: ' + fehlerText(err) + ' Ohne diese Prüfung lässt sich nichts einlesen.');
        }
        for (const e of neu) {
            try {
                const puffer = await dateiPuffer(e.file);
                e.sha = await pruefsumme(puffer);
                const seiten = await textSeiten(puffer);
                e.r = AltPdfLeser.zuordnen(AltPdfLeser.lesen(seiten), AUDIT_CATEGORIES);
                e.hinweise = AltPdfLeser.hinweise(e.r);
                const c = e.r.companyInfo;
                e.ci = {
                    marktnummer: c.marktnummer || '', datum: c.datum || '', plzOrt: c.plzOrt || '',
                    strasse: c.strasse || '', pruefername: c.pruefername || '', marktleitung: c.marktleitung || '',
                    teilnehmer: c.teilnehmer || '', verantwortlich: c.verantwortlich || ''
                };
                // Fehlt etwas, hilft der Dateiname („Massnahmenplan_3190_2025-09-17.pdf“)
                const ausName = AltPdfLeser.ausDateiname(e.name);
                if (!e.ci.marktnummer && ausName.marktnummer) e.ci.marktnummer = ausName.marktnummer;
                if (!e.ci.datum && ausName.datum) e.ci.datum = ausName.datum;
                marktErgaenzen(e.ci, false);
                e.modell = modellAus(e.r);
                e.d = dopplungen(e);
            } catch (err) {
                e.fehler = fehlerText(err);
            }
            zeigeListe();
        }
    }

    // Adresse und Marktleitung aus der Marktliste, wo leer
    function marktErgaenzen(ci, ueberschreiben) {
        if (typeof marktFinden !== 'function') return false;
        const mk = marktFinden(ci.marktnummer);
        if (!mk) return false;
        const neu = { strasse: mk.strasse || '', plzOrt: typeof marktPlzOrt === 'function' ? marktPlzOrt(mk) : '', marktleitung: mk.leitung || '' };
        let geaendert = false;
        Object.keys(neu).forEach(k => {
            if (neu[k] && (ueberschreiben || !ci[k])) { if (ci[k] !== neu[k]) geaendert = true; ci[k] = neu[k]; }
        });
        return geaendert;
    }

    // ------------------------------------------------------------ Liste
    function zeigeListe() {
        const ziel = el('ab-liste');
        ziel.textContent = '';
        const sichtbar = eintraege;
        sichtbar.forEach(e => {
            if (e.r && !e.erledigt && !e.fehler) e.d = dopplungen(e);
            const z = zustand(e);
            const zeile = knoten('div', 'ab-zeile ab-z-' + z.k);
            const text = knoten('div', 'ab-zeile-text');
            const t1 = knoten('strong', '', e.name);
            const t2 = knoten('div', 'pa-info');
            if (e.fehler) {
                t2.textContent = e.fehler;
            } else if (e.r) {
                const teile = [];
                teile.push(e.r.appPdf ? (ART_TEXT[e.r.art] || 'PDF') + (e.r.revision ? ' · Rev. ' + e.r.revision : '') : 'kein App-PDF');
                teile.push(e.ci.marktnummer ? 'Markt ' + e.ci.marktnummer : 'Markt ?');
                teile.push(e.ci.datum ? datumDe(e.ci.datum) : 'Datum ?');
                if (e.modell && (e.r.punkte.length || e.r.massnahmen.length)) teile.push(zahlenText(zahlen(e.modell)));
                teile.push(groesse(e.size));
                t2.textContent = teile.join(' · ');
            } else {
                t2.textContent = groesse(e.size);
            }
            text.append(t1, t2);
            const d = e.d || {};
            const marken = knoten('div', 'ab-marken');
            const marke = (t, k) => marken.append(knoten('span', 'srv-badge ' + (k || ''), t));
            marke(z.t, 'ab-m-' + z.k);
            if (!e.erledigt) {
                if (d.team && d.team.length) marke('Team-Archiv: ' + d.team.map(f => f.fileName).join(', '), 'srv-badge-offen');
                if (d.pdfGleich) marke('dieses PDF liegt schon im PDF-Archiv', 'srv-badge-offen');
                else if (d.pdfAehnlich && d.pdfAehnlich.length) marke(d.pdfAehnlich.length + ' PDF zu Markt und Datum im PDF-Archiv', 'srv-badge-frisch');
                if (d.lokal) marke('in „Mein Verlauf“ dieses Geräts', 'srv-badge-frisch');
                if (d.offen) marke('gerade im Prüfkatalog geöffnet', 'srv-badge-frisch');
            }
            text.append(marken);
            const knoepfe = knoten('div', 'pa-knoepfe');
            if (e.r && !e.erledigt && !e.ausgelassen) {
                const k = knoten('button', 'btn btn-secondary', 'Ansehen & einlesen');
                k.type = 'button';
                k.addEventListener('click', () => oeffneVorschau(e));
                knoepfe.append(k);
            }
            if (!e.erledigt) {
                const w = knoten('button', 'btn-link photo-delete', e.ausgelassen ? 'Wieder aufnehmen' : 'Entfernen');
                w.type = 'button';
                w.addEventListener('click', () => {
                    if (e.ausgelassen) { e.ausgelassen = false; zeigeListe(); return; }
                    eintraege = eintraege.filter(x => x !== e);
                    if (aktiv === e) schliesseVorschau();
                    zeigeListe();
                });
                knoepfe.append(w);
            }
            zeile.append(text, knoepfe);
            ziel.append(zeile);
        });
        const bereit = eintraege.filter(e => zustand(e).k === 'bereit').length;
        const fertig = eintraege.filter(e => e.erledigt).length;
        el('ab-alle').disabled = !bereit || laeuft;
        el('ab-alle').textContent = bereit ? 'Alle bereiten einlesen (' + bereit + ')' : 'Alle bereiten einlesen';
        el('ab-zusammenfassung').textContent = eintraege.length
            ? eintraege.length + (eintraege.length === 1 ? ' PDF' : ' PDFs') + ' · ' + bereit + ' bereit · ' + fertig + ' eingelesen. „Bereit“ heißt: aus der App, vollständig erkannt, nicht im Team-Archiv.'
            : '';
        el('ab-liste-bereich').hidden = !eintraege.length;
    }

    // ------------------------------------------------------------ Vorschau
    function oeffneVorschau(e) {
        aktiv = e;
        el('ab-editor').hidden = false;
        el('ab-ed-titel').textContent = e.name;
        el('ab-ed-art').textContent = e.r.appPdf
            ? 'Erkannt: ' + (ART_TEXT[e.r.art] || 'PDF') + ' aus ASiC Handel' + (e.r.revision ? ' (Rev. ' + e.r.revision + ')' : '') + ' · ' + e.r.seiten + (e.r.seiten === 1 ? ' Seite' : ' Seiten')
            : 'Kein PDF aus ASiC Handel erkannt · ' + e.r.seiten + (e.r.seiten === 1 ? ' Seite' : ' Seiten') + (e.r.zeichen < 50 ? ' · kaum Text (eingescannt?)' : '');
        const hl = el('ab-ed-hinweise');
        hl.textContent = '';
        e.hinweise.forEach(h => hl.append(knoten('li', 'ab-h-' + h.art, h.text)));
        hl.hidden = !e.hinweise.length;

        const felder = { marktnummer: 'ab-marktnummer', datum: 'ab-datum', plzOrt: 'ab-plzort', strasse: 'ab-strasse', pruefername: 'ab-pruefer', marktleitung: 'ab-marktleitung', teilnehmer: 'ab-teilnehmer', verantwortlich: 'ab-verantwortlich' };
        Object.keys(felder).forEach(k => { el(felder[k]).value = e.ci[k] || ''; });
        const nurPdf = !e.r.appPdf && !e.r.punkte.length && !e.r.massnahmen.length;
        document.querySelector('input[name="ab-ablage"][value="' + (e.ablage || 'beides') + '"]').checked = true;
        el('ab-ed-bew-hinweis').textContent = nurPdf
            ? 'Im PDF wurden keine Bewertungen gefunden. Bitte anhand des PDFs (Knopf „PDF ansehen“) nacherfassen – Bereiche zum Aufklappen.'
            : 'Aus dem PDF übernommen. Ändern, wo nötig – Bereiche zum Aufklappen.';
        nurAuffaellige = false;
        el('ab-ed-nur').textContent = 'Nur geänderte und unsichere zeigen';
        zeigeDoppelt();
        zeigeZuordnung();
        el('ab-ed-katalog').textContent = '';
        zeigeKatalog(nurPdf);
        zeigeMassnahmen();
        el('ab-ed-status').textContent = '';
        el('ab-editor').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    function schliesseVorschau() {
        aktiv = null;
        el('ab-editor').hidden = true;
    }

    function zeigeDoppelt() {
        const e = aktiv;
        e.d = dopplungen(e);
        const p = el('ab-ed-doppelt');
        const t = [];
        if (e.d.team.length) t.push('Für Markt ' + e.ci.marktnummer + ' am ' + datumDe(e.ci.datum) + ' liegt schon eine Begehung im Team-Archiv (' + e.d.team.map(f => f.fileName).join(', ') + '). Sie wird nicht überschrieben – möglich ist nur „Nur PDF-Archiv“.');
        if (e.d.pdfGleich) t.push('Genau dieses PDF liegt bereits im PDF-Archiv (' + e.d.pdfGleich.datei + ') und wird nicht noch einmal abgelegt.');
        else if (e.d.pdfAehnlich.length) t.push('Im PDF-Archiv liegen schon ' + e.d.pdfAehnlich.length + ' PDF(s) zu diesem Markt und Datum (' + e.d.pdfAehnlich.map(x => x.artText).join(', ') + ').');
        if (e.d.lokal) t.push('In „Mein Verlauf“ dieses Geräts liegt eine Begehung zu Markt und Datum. Liegt sie nicht im Team-Archiv, ist es meist besser, sie dort über „Auf Server speichern“ hochzuladen – sie enthält Fotos und Unterschriften.');
        if (e.d.offen) t.push('Diese Begehung ist auf diesem Gerät gerade im Prüfkatalog geöffnet.');
        p.textContent = t.join(' ');
        p.hidden = !t.length;
        const team = document.querySelector('input[name="ab-ablage"][value="beides"]');
        team.disabled = !!e.d.team.length;
        if (e.d.team.length) document.querySelector('input[name="ab-ablage"][value="pdf"]').checked = true;
    }

    function zielAuswahl(wert) {
        const s = knoten('select', 'ab-ziel');
        const leer = knoten('option', '', '– weglassen –');
        leer.value = '';
        s.append(leer);
        AUDIT_CATEGORIES.forEach(c => {
            const g = document.createElement('optgroup');
            g.label = c.name;
            c.items.forEach(it => {
                const o = knoten('option', '', it.id + '  ' + (it.frei ? 'Freier Prüfpunkt' : (it.text.length > 90 ? it.text.slice(0, 88) + ' …' : it.text)));
                o.value = it.id;
                if (it.id === wert) o.selected = true;
                g.append(o);
            });
            s.append(g);
        });
        return s;
    }

    function zeigeZuordnung() {
        const e = aktiv;
        const ziel = el('ab-ed-zuordnen');
        ziel.textContent = '';
        const alte = Object.keys(e.modell.zuordnung);
        el('ab-ed-zuordnen-karte').hidden = !alte.length;
        alte.forEach(altId => {
            const p = e.r.punkte.find(x => x.altId === altId);
            const md = e.r.massnahmen.find(x => x.altId === altId);
            const zeile = knoten('div', 'ab-zu-zeile');
            const kopf = knoten('div', 'ab-zu-kopf');
            kopf.append(knoten('span', 'ab-nr', 'alt ' + altId));
            const rating = p ? p.rating : (md ? 'mangel' : '');
            kopf.append(knoten('span', 'ab-bew ab-bew-' + (rating || 'offen'), (BEWERTUNGEN.find(b => b[0] === rating) || BEWERTUNGEN[0])[1]));
            kopf.append(knoten('span', 'ab-zu-text', p ? p.text : (md ? md.frage : '')));
            const s = zielAuswahl(e.modell.zuordnung[altId]);
            s.addEventListener('change', () => {
                zuordnungSetzen(e, altId, s.value);
                zeigeKatalog(false);
                zeigeMassnahmen();
            });
            zeile.append(kopf, s);
            ziel.append(zeile);
        });
    }

    let nurAuffaellige = false;

    function zeigeKatalog(alleZu) {
        const e = aktiv;
        const m = e.modell;
        const ziel = el('ab-ed-katalog');
        const offenVorher = new Set(Array.from(ziel.querySelectorAll('details[open]')).map(d => d.dataset.kat));
        ziel.textContent = '';
        AUDIT_CATEGORIES.forEach(c => {
            const det = document.createElement('details');
            det.className = 'ab-kat';
            det.dataset.kat = c.id;
            if (offenVorher.has(c.id) || (alleZu === false && nurAuffaellige)) det.open = true;
            const sum = document.createElement('summary');
            const z = { ok: 0, mangel: 0, na: 0, offen: 0 };
            c.items.forEach(it => {
                const r = m.ratings[it.id];
                if (it.frei && !r) return;
                if (r === 'ok') z.ok++; else if (r === 'mangel') z.mangel++; else if (r === 'na') z.na++; else z.offen++;
            });
            const unsicher = c.items.some(it => m.herkunft[it.id] && ['text', 'abweichend', 'hand'].includes(m.herkunft[it.id].sicherheit));
            sum.append(knoten('span', 'ab-kat-name', c.name));
            sum.append(knoten('span', 'ab-kat-zahlen' + (z.mangel ? ' ab-kat-mangel' : ''), z.ok + ' OK · ' + z.mangel + ' M · ' + z.na + ' N.V.' + (z.offen ? ' · ' + z.offen + ' offen' : '') + (unsicher ? ' · ⚑' : '')));
            det.append(sum);
            let sichtbar = 0;
            c.items.forEach(it => {
                const h = m.herkunft[it.id];
                const auffaellig = (h && ['text', 'abweichend', 'hand'].includes(h.sicherheit)) || m.ratings[it.id] === 'mangel';
                if (nurAuffaellige && !auffaellig) return;
                sichtbar++;
                det.append(punktZeile(e, it, h));
            });
            if (nurAuffaellige && !sichtbar) return;
            ziel.append(det);
        });
        const zz = zahlen(m);
        el('ab-ed-zahlen').textContent = zahlenText(zz);
    }

    function punktZeile(e, it, h) {
        const m = e.modell;
        const zeile = knoten('div', 'ab-punkt' + (m.ratings[it.id] === 'mangel' ? ' ab-punkt-mangel' : ''));
        const kopf = knoten('div', 'ab-punkt-kopf');
        kopf.append(knoten('span', 'ab-nr', it.id));
        const txt = knoten('span', 'ab-punkt-text');
        if (it.frei) {
            const fi = knoten('input', 'ab-frei');
            fi.type = 'text';
            fi.maxLength = 300;
            fi.placeholder = 'Freier Prüfpunkt – Frage eintragen';
            fi.value = m.freieTexte[it.id] || '';
            fi.addEventListener('input', () => { m.freieTexte[it.id] = fi.value; });
            txt.append(fi);
        } else {
            txt.textContent = it.text;
        }
        if (h && h.sicherheit !== 'gleich' && h.sicherheit !== 'frei') {
            const art = { text: 'im PDF Nr. ' + h.altId + ' (anders nummeriert)', abweichend: 'im PDF Nr. ' + h.altId + ', Text weicht ab', hand: 'von Hand zugeordnet (PDF Nr. ' + h.altId + ')' }[h.sicherheit] || '';
            const hin = knoten('span', 'ab-herkunft', art);
            if (h.text) hin.title = 'Text im PDF: ' + h.text;
            txt.append(hin);
        }
        kopf.append(txt);
        const s = auswahl(BEWERTUNGEN, m.ratings[it.id] || '', 'ab-bew-wahl');
        s.setAttribute('aria-label', 'Bewertung ' + it.id);
        s.addEventListener('change', () => {
            if (s.value) m.ratings[it.id] = s.value; else delete m.ratings[it.id];
            if (s.value !== 'mangel') delete m.comments[it.id];
            const det = zeile.closest('details');
            const neu = punktZeile(e, it, h);
            zeile.replaceWith(neu);
            if (det) det.open = true;
            zeigeMassnahmen();
            el('ab-ed-zahlen').textContent = zahlenText(zahlen(m));
        });
        kopf.append(s);
        zeile.append(kopf);
        if (m.ratings[it.id] === 'mangel') {
            const k = knoten('input', 'ab-kommentar');
            k.type = 'text';
            k.maxLength = 1000;
            k.placeholder = 'Beschreibung des Mangels (optional)';
            k.value = m.comments[it.id] || '';
            k.addEventListener('input', () => { if (k.value.trim()) m.comments[it.id] = k.value; else delete m.comments[it.id]; });
            zeile.append(k);
        }
        return zeile;
    }

    function zeigeMassnahmen() {
        const e = aktiv;
        const m = e.modell;
        const ziel = el('ab-ed-massnahmen');
        ziel.textContent = '';
        let n = 0;
        katalogPunkte().forEach(it => {
            if (m.ratings[it.id] !== 'mangel') return;
            if (!m.mass[it.id]) {
                m.mass[it.id] = {
                    description: (!it.frei && typeof getMeasureText === 'function' ? getMeasureText(it.id) : '') || '',
                    comment: '', status: 'offen', zustaendig: '', responsible: '', dueDate: '', ausKatalog: true
                };
            }
            n++;
            ziel.append(massZeile(m.mass[it.id], it.id + '  ' + punktTextKurz(it, m.freieTexte), n));
        });
        m.manuell.forEach(md => {
            n++;
            ziel.append(massZeile(md, (md.offenAlt ? 'alt ' + md.offenAlt + ' (nicht zugeordnet) – ' : 'Manuell erfasste Maßnahme – ') + (md.frage || ''), n));
        });
        if (!n) ziel.append(knoten('p', 's-hint', 'Keine Mängel – keine Maßnahmen.'));
        el('ab-ed-m-zahl').textContent = n ? '(' + n + ')' : '';
    }

    function massZeile(md, titel, nr) {
        const z = knoten('div', 'ab-mass');
        z.append(knoten('div', 'ab-mass-titel', nr + '. ' + titel));
        if (md.ausKatalog) z.append(knoten('div', 'ab-herkunft', 'nicht im PDF – Vorschlag aus dem Katalog'));
        const ta = knoten('textarea', 'ab-mass-text');
        ta.rows = 2;
        ta.maxLength = 4000;
        ta.value = md.description || '';
        ta.setAttribute('aria-label', 'Maßnahme');
        ta.addEventListener('input', () => { md.description = ta.value; });
        z.append(ta);
        const reihe = knoten('div', 'ab-mass-reihe');
        const l1 = knoten('label', '', 'Status ');
        const s1 = auswahl(STATUS, md.status || 'offen');
        s1.addEventListener('change', () => { md.status = s1.value; });
        l1.append(s1);
        const l2 = knoten('label', '', 'Zuständig ');
        const s2 = auswahl(ZUSTAENDIG, md.zustaendig || '');
        s2.addEventListener('change', () => { md.zustaendig = s2.value; });
        l2.append(s2);
        reihe.append(l1, l2);
        z.append(reihe);
        return z;
    }

    function feldwerteUebernehmen() {
        if (!aktiv) return;
        const ci = aktiv.ci;
        ci.marktnummer = el('ab-marktnummer').value.trim();
        ci.datum = el('ab-datum').value;
        ci.plzOrt = el('ab-plzort').value.trim();
        ci.strasse = el('ab-strasse').value.trim();
        ci.pruefername = el('ab-pruefer').value.trim();
        ci.marktleitung = el('ab-marktleitung').value.trim();
        ci.teilnehmer = el('ab-teilnehmer').value.trim();
        ci.verantwortlich = el('ab-verantwortlich').value.trim();
        const w = document.querySelector('input[name="ab-ablage"]:checked');
        aktiv.ablage = w ? w.value : 'beides';
    }

    // ------------------------------------------------------------ Einlesen
    async function pdfAblegen(e) {
        if (e.d && e.d.pdfGleich) return { id: e.d.pdfGleich.id, datei: e.d.pdfGleich.datei, doppelt: true };
        const art = e.r.appPdf && e.r.art !== 'unbekannt' ? e.r.art : 'altbestand';
        const b64 = await blobAlsBase64(e.file);
        const res = await nasFetch('pdf.php', '', {
            method: 'POST', cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                aktion: 'ablegen', markt: e.ci.marktnummer, datum: e.ci.datum, art,
                name: e.name, pdf: b64, eingelesen: true, original: e.name
            })
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) {
            const err = new Error((j && j.message) || ('PDF-Archiv: Fehler ' + res.status));
            err.status = res.status;
            throw err;
        }
        if (j.ausgeschaltet) throw new Error('Das PDF-Archiv ist für diese Verbindung ausgeschaltet.');
        return { id: j.id || '', datei: j.datei || '', doppelt: !!j.doppelt };
    }

    async function teamSpeichern(e) {
        const daten = datensatz(e);
        daten._speichern = { modus: 'normal', basisDatei: null, basisStand: null, basisUnbekannt: false };
        const res = await nasFetch('save.php', '', {
            method: 'POST', cache: 'no-store',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(daten)
        });
        const j = await parseJsonResponse(res);
        if (res.status === 409 && j && j.konflikt) {
            const err = new Error('Für Markt ' + e.ci.marktnummer + ' am ' + datumDe(e.ci.datum) + ' liegt inzwischen schon eine Begehung im Team-Archiv (' + (j.fileName || '') + '). Sie wurde nicht überschrieben.');
            err.doppelt = true;
            throw err;
        }
        if (!res.ok || !j || !j.ok) {
            const err = new Error((j && j.message) || ('Team-Archiv: Fehler ' + res.status));
            err.status = res.status;
            throw err;
        }
        return j;
    }

    // Liest einen Eintrag ein. still = ohne Rückfragen (Sammel-Einlesen)
    async function einlesen(e, still) {
        if (!/^[A-Za-z0-9-]{1,20}$/.test(e.ci.marktnummer || '')) throw new Error('Bitte eine gültige Marktnummer eintragen (nur Ziffern, Buchstaben, Bindestrich).');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(e.ci.datum || '')) throw new Error('Bitte das Datum der Begehung eintragen.');
        const heute = typeof todayIsoLocal === 'function' ? todayIsoLocal() : new Date().toISOString().slice(0, 10);
        if (e.ci.datum > heute) throw new Error('Das Datum liegt in der Zukunft.');
        await vergleichsListenLaden(true);
        e.d = dopplungen(e);
        const mitTeam = (e.ablage || 'beides') === 'beides';
        if (mitTeam && e.d.team.length) {
            const err = new Error('Für Markt ' + e.ci.marktnummer + ' am ' + datumDe(e.ci.datum) + ' liegt schon eine Begehung im Team-Archiv. Sie wird nicht überschrieben.');
            err.doppelt = true;
            throw err;
        }
        if (!still && mitTeam) {
            const z = zahlen(e.modell);
            const wahl = await zeigeHinweisFenster({
                titel: 'Alt-PDF einlesen',
                sub: 'Ins Team-Archiv und ins PDF-Archiv',
                karte: { markt: 'Markt ' + e.ci.marktnummer, datum: datumDe(e.ci.datum), ort: [e.ci.plzOrt, e.ci.strasse].filter(Boolean).join(', ') || e.name },
                punkte: [
                    zahlenText(z) + ' – so zählt die Begehung in der Auswertung.'
                        + (z.offen > z.gesamt / 2 ? ' Achtung: mehr als die Hälfte ist offen. Gezählt werden nur bewertete Punkte – die Mängelquote des Marktes kann dadurch zu hoch wirken.' : ''),
                    e.d.pdfGleich ? 'Das PDF liegt schon im PDF-Archiv und wird nicht doppelt abgelegt.' : 'Das PDF wird im PDF-Archiv abgelegt (Ordner Markt_' + e.ci.marktnummer + ').',
                    'Im Team-Archiv ist die Begehung als „aus Alt-PDF“ gekennzeichnet. Fotos und Unterschriften stehen nur im PDF.'
                ],
                knoepfe: [{ w: 'ja', text: 'Einlesen', art: 'primaer' }, { w: '', text: 'Abbrechen' }]
            });
            if (wahl !== 'ja') return false;
        }
        const pdf = await pdfAblegen(e);
        e.pdfId = pdf.id;
        let team = null;
        if (mitTeam) team = await teamSpeichern(e);
        e.erledigt = mitTeam
            ? 'eingelesen: ' + (team && team.fileName ? team.fileName : 'Team-Archiv') + ' + PDF-Archiv'
            : 'ins PDF-Archiv gelegt' + (pdf.doppelt ? ' (war schon da)' : '');
        if (team && teamListe) teamListe.push({ fileName: team.fileName, marktnummer: e.ci.marktnummer, datumISO: e.ci.datum });
        if (pdfListe && pdf.id && !pdf.doppelt) pdfListe.push({ id: pdf.id, markt: e.ci.marktnummer, datum: e.ci.datum, sha256: e.sha, datei: pdf.datei, artText: 'eingelesen' });
        return true;
    }

    async function einlesenAktiv() {
        if (!aktiv || laeuft) return;
        feldwerteUebernehmen();
        const e = aktiv;
        const st = el('ab-ed-status');
        st.textContent = 'Wird eingelesen …';
        laeuft = true;
        el('ab-ed-einlesen').disabled = true;
        try {
            const ok = await einlesen(e, false);
            if (!ok) { st.textContent = ''; return; }
            showToast('Eingelesen – ' + e.name);
            schliesseVorschau();
            zeigeListe();
            el('ab-liste').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } catch (err) {
            st.textContent = fehlerText(err);
            if (err && err.doppelt) zeigeDoppelt();
        } finally {
            laeuft = false;
            el('ab-ed-einlesen').disabled = false;
            zeigeListe();
        }
    }

    async function alleEinlesen() {
        if (laeuft) return;
        const liste = eintraege.filter(e => zustand(e).k === 'bereit');
        if (!liste.length) return;
        const wahl = await zeigeHinweisFenster({
            titel: 'Alle bereiten einlesen',
            sub: liste.length + (liste.length === 1 ? ' PDF' : ' PDFs') + ' ohne einzelne Vorschau',
            punkte: [
                'Eingelesen werden nur PDFs aus der App, die vollständig erkannt wurden und deren Begehung noch nicht im Team-Archiv liegt.',
                'Jede Begehung kommt ins Team-Archiv (gekennzeichnet „aus Alt-PDF“), jedes PDF ins PDF-Archiv.',
                'PDFs mit Hinweisen („bitte prüfen“) bleiben in der Liste – die bitte einzeln ansehen.'
            ],
            knoepfe: [{ w: 'ja', text: 'Einlesen', art: 'primaer' }, { w: '', text: 'Abbrechen' }]
        });
        if (wahl !== 'ja') return;
        laeuft = true;
        zeigeListe();
        const st = el('ab-status');
        let ok = 0;
        try {
            for (const e of liste) {
                st.textContent = 'Wird eingelesen: ' + e.name + ' (' + (ok + 1) + ' von ' + liste.length + ') …';
                e.ablage = 'beides';
                try {
                    await einlesen(e, true);
                    ok++;
                } catch (err) {
                    if (err && err.doppelt) { e.d = dopplungen(e); continue; }
                    e.fehlerEinlesen = fehlerText(err);
                    st.textContent = 'Abgebrochen bei ' + e.name + ': ' + fehlerText(err);
                    if (err && err.status === 429) st.textContent += ' Bitte in einigen Minuten weitermachen.';
                    return;
                } finally {
                    zeigeListe();
                }
            }
            st.textContent = ok + (ok === 1 ? ' PDF eingelesen.' : ' PDFs eingelesen.');
        } finally {
            laeuft = false;
            zeigeListe();
        }
    }

    async function pdfAnsehen() {
        if (!aktiv) return;
        const url = URL.createObjectURL(new Blob([aktiv.file], { type: 'application/pdf' }));
        let fenster = null;
        try { fenster = window.open(url, '_blank'); } catch (e) { fenster = null; }
        if (!fenster) {
            const a = document.createElement('a');
            a.href = url;
            a.download = aktiv.name;
            document.body.append(a);
            a.click();
            a.remove();
        }
        setTimeout(() => URL.revokeObjectURL(url), 300000);
    }

    // ------------------------------------------------------------ Bedienung
    function verdrahten() {
        const datei = el('ab-datei');
        datei.addEventListener('change', () => {
            dateienHinzufuegen(datei.files);
            datei.value = '';
        });
        const ablage = el('ab-ablage');
        ['dragenter', 'dragover'].forEach(t => ablage.addEventListener(t, ev => { ev.preventDefault(); ablage.classList.add('ab-ablage-drueber'); }));
        ['dragleave', 'drop'].forEach(t => ablage.addEventListener(t, ev => { ev.preventDefault(); ablage.classList.remove('ab-ablage-drueber'); }));
        ablage.addEventListener('drop', ev => { if (ev.dataTransfer) dateienHinzufuegen(ev.dataTransfer.files); });

        el('ab-alle').addEventListener('click', alleEinlesen);
        el('ab-leeren').addEventListener('click', () => {
            if (laeuft) return;
            eintraege = [];
            schliesseVorschau();
            el('ab-status').textContent = '';
            zeigeListe();
        });
        el('ab-ed-ansehen').addEventListener('click', pdfAnsehen);
        el('ab-ed-einlesen').addEventListener('click', einlesenAktiv);
        el('ab-ed-weiter').addEventListener('click', () => {
            feldwerteUebernehmen();
            schliesseVorschau();
            zeigeListe();
            el('ab-liste').scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        el('ab-ed-auslassen').addEventListener('click', () => {
            if (!aktiv) return;
            aktiv.ausgelassen = true;
            schliesseVorschau();
            zeigeListe();
        });
        el('ab-ed-auf').addEventListener('click', () => el('ab-ed-katalog').querySelectorAll('details').forEach(d => { d.open = true; }));
        el('ab-ed-zu').addEventListener('click', () => el('ab-ed-katalog').querySelectorAll('details').forEach(d => { d.open = false; }));
        el('ab-ed-offen-ok').addEventListener('click', async () => {
            if (!aktiv) return;
            const m = aktiv.modell;
            const offen = katalogPunkte().filter(it => !it.frei && !m.ratings[it.id]);
            if (!offen.length) return;
            const wahl = await zeigeHinweisFenster({
                titel: 'Offene Punkte auf OK setzen',
                sub: offen.length + ' Prüfpunkte ohne Bewertung',
                punkte: [
                    'Nur sinnvoll, wenn sicher ist, dass bei der Begehung alles Übrige in Ordnung war (z. B. Maßnahmenplan, der alle Mängel enthält).',
                    'Punkte, die es im Markt nicht gibt, danach bitte auf N.V. stellen.',
                    'Ohne diese Bewertungen zählen in der Auswertung nur die Mängel – die Mängelquote des Marktes wäre dann zu hoch.'
                ],
                knoepfe: [{ w: 'ja', text: 'Auf OK setzen', art: 'primaer' }, { w: '', text: 'Abbrechen' }]
            });
            if (wahl !== 'ja') return;
            offen.forEach(it => { m.ratings[it.id] = 'ok'; });
            zeigeKatalog(false);
        });
        el('ab-ed-nur').addEventListener('click', () => {
            nurAuffaellige = !nurAuffaellige;
            el('ab-ed-nur').textContent = nurAuffaellige ? 'Alle Prüfpunkte zeigen' : 'Nur geänderte und unsichere zeigen';
            zeigeKatalog(false);
        });

        // Betriebsdaten: Änderungen sofort übernehmen, Doppelt-Prüfung neu
        ['ab-marktnummer', 'ab-datum', 'ab-plzort', 'ab-strasse', 'ab-pruefer', 'ab-marktleitung', 'ab-teilnehmer', 'ab-verantwortlich'].forEach(id => {
            el(id).addEventListener('change', () => {
                feldwerteUebernehmen();
                if (!aktiv) return;
                if (id === 'ab-marktnummer' && marktErgaenzen(aktiv.ci, false)) {
                    el('ab-plzort').value = aktiv.ci.plzOrt || '';
                    el('ab-strasse').value = aktiv.ci.strasse || '';
                    el('ab-marktleitung').value = aktiv.ci.marktleitung || '';
                }
                if (id === 'ab-marktnummer' || id === 'ab-datum') zeigeDoppelt();
                zeigeListe();
            });
        });
        document.querySelectorAll('input[name="ab-ablage"]').forEach(r => r.addEventListener('change', feldwerteUebernehmen));

        const dl = el('ab-maerkte');
        if (dl && typeof marktVorschlaegeFuellen === 'function') marktVorschlaegeFuellen(dl);
    }

    (async function start() {
        let s = null;
        try { s = window.asicAnmeldung ? await window.asicAnmeldung : null; } catch (e) { s = null; }
        if (!s || !s.aktiv) {
            fehler('Alt-PDFs einlesen geht nur auf einem Server mit eingeschalteter Anmeldung (Administratoren).');
            return;
        }
        if (!s.benutzer || s.benutzer.rolle !== 'admin') {
            fehler('Alt-PDFs einlesen dürfen nur Administratoren.');
            return;
        }
        if (typeof serverFunktionenVerfuegbar === 'function' && !serverFunktionenVerfuegbar()) {
            fehler('Keine Server-Verbindung eingerichtet (Einstellungen → Server).');
            return;
        }
        benutzerName = s.benutzer.name || s.benutzer.kennung || '';
        el('ab-bereich').hidden = false;
        verdrahten();
        if (typeof maerkteImHintergrundAbgleichen === 'function') {
            try { maerkteImHintergrundAbgleichen(); } catch (e) { /* weiter */ }
        }
    })();

})();
