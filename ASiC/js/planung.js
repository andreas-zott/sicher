// ==========================================================================
// ASiC Handel — Begehungsplanung (ab Rev. 1.60)
// ==========================================================================
// Für jeden Markt der Marktliste: wann war die letzte Regelbegehung, wann
// ist die nächste fällig (12 Monate), ist die unangemeldete Nachbegehung
// (spätestens 6 Monate nach der Regelbegehung) erledigt? Quelle sind die
// Begehungen im Team-Archiv (list.php liefert Datum, Art, Prüfer und offene
// Maßnahmen je Datei) und – solange es dort keine gibt – das von Hand
// eingetragene Datum der letzten Regelbegehung in der Marktliste.
//
// Ausgabe als Liste mit Ampel, Filter nach Sifa, Gebiet, Status und Art,
// und als Excel-Datei (js/xlsx.js). "Begehung starten" legt auf dem Gerät
// eine neue Regelbegehung (Betriebsdaten aus der Marktliste) oder eine
// Nachbegehung als Wiederholungsbegehung der letzten Begehung an.
// ==========================================================================

(function () {
    'use strict';

    const REGEL_MONATE = 12;
    const NACH_MONATE = 6;
    const BALD_TAGE = 30;
    const FILTER_SPEICHER = 'asicPlanungFilter';

    const el = id => document.getElementById(id);
    let begehungen = [];     // Einträge aus list.php (jüngste Fassung je Begehung)
    let teamFehler = '';
    let zeilen = [];         // berechnete Zeilen je Markt
    let unfaelle = { aktiv: false, unfaelle: [] };   // ab 1.60-2: aus der Unfall-App (unfaelle.php)

    function heute() { return todayIsoLocal(); }
    function plusMonate(iso, n) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
        if (!m) return '';
        const d = new Date(+m[1], +m[2] - 1 + n, +m[3]);
        // 31.01. + 1 Monat -> letzter Tag des Monats statt 03.03.
        if (d.getDate() !== +m[3]) d.setDate(0);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function tageBis(iso) {
        if (!iso) return null;
        const a = new Date(heute() + 'T00:00:00'), b = new Date(iso + 'T00:00:00');
        return Math.round((b - a) / 86400000);
    }
    function datumDe(iso) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
        return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
    }
    function ampel(faellig, erledigt) {
        if (erledigt) return 'gruen';
        if (!faellig) return 'grau';
        const t = tageBis(faellig);
        return t < 0 ? 'rot' : t <= BALD_TAGE ? 'gelb' : 'gruen';
    }
    const STATUS_TEXT = { rot: 'überfällig', gelb: 'bald fällig', gruen: 'in Ordnung', grau: 'noch keine' };
    const RANG = { rot: 0, gelb: 1, grau: 2, gruen: 3 };

    function berechnen() {
        const jeMarkt = {};
        begehungen.forEach(b => {
            const n = marktNrNormal(b.marktnummer);
            if (!n || !/^\d{4}-\d{2}-\d{2}$/.test(String(b.datumISO || ''))) return;
            (jeMarkt[n] = jeMarkt[n] || []).push(b);
        });
        zeilen = maerkteListe().map(m => {
            const liste = (jeMarkt[marktNrNormal(m.nr)] || []).slice().sort((a, b) => String(a.datumISO).localeCompare(String(b.datumISO)));
            const regel = liste.filter(b => !b.art || b.art === 'regel');
            let letzteRegel = regel.length ? regel[regel.length - 1].datumISO : '';
            let quelle = letzteRegel ? 'Team-Archiv' : '';
            if (m.regel && m.regel > letzteRegel) { letzteRegel = m.regel; quelle = 'von Hand'; }
            const faelligRegel = letzteRegel ? plusMonate(letzteRegel, REGEL_MONATE) : '';
            const nachListe = liste.filter(b => b.art === 'nach' && letzteRegel && b.datumISO > letzteRegel);
            const letzteNach = nachListe.length ? nachListe[nachListe.length - 1].datumISO : '';
            const faelligNach = letzteRegel ? plusMonate(letzteRegel, NACH_MONATE) : '';
            const letzte = liste.length ? liste[liste.length - 1] : null;
            const sRegel = ampel(faelligRegel, false);
            const sNach = letzteRegel ? ampel(faelligNach, !!letzteNach) : 'grau';
            const uf = unfaelle.aktiv ? unfaelleFuerMarkt(m.nr, unfaelle.unfaelle) : [];
            return {
                unfaelle: uf, unfallOffen: uf.filter(u => !u.untersucht).length,
                m, letzteRegel, quelle, faelligRegel, sRegel,
                letzteNach, faelligNach, sNach,
                tageRegel: faelligRegel ? tageBis(faelligRegel) : null,
                tageNach: faelligNach && !letzteNach ? tageBis(faelligNach) : null,
                letzte, offen: letzte ? Number(letzte.offen || 0) : null
            };
        });
    }

    // ---- Filter ---------------------------------------------------------------
    function filterLesen() {
        try { return JSON.parse(localStorage.getItem(FILTER_SPEICHER) || '{}') || {}; } catch (e) { return {}; }
    }
    function filterMerken() {
        try {
            localStorage.setItem(FILTER_SPEICHER, JSON.stringify({ sifa: el('bp-sifa').value, gebiet: el('bp-gebiet').value, status: el('bp-status').value, art: el('bp-art').value }));
        } catch (e) { /* weiter */ }
    }
    function optionen(select, werte, alt) {
        const vorher = alt !== undefined ? alt : select.value;
        select.textContent = '';
        const o0 = document.createElement('option'); o0.value = ''; o0.textContent = 'Alle'; select.append(o0);
        werte.forEach(w => { const o = document.createElement('option'); o.value = w.wert; o.textContent = w.text; select.append(o); });
        if (werte.some(w => w.wert === vorher)) select.value = vorher;
    }
    function statusDerZeile(z, art) {
        if (art === 'regel') return [z.sRegel];
        if (art === 'nach') return [z.sNach];
        return [z.sRegel, z.sNach];
    }
    function naechsteFaelligkeit(z, art) {
        const d = [];
        if (art !== 'nach' && z.faelligRegel) d.push(z.faelligRegel);
        if (art !== 'regel' && z.faelligNach && !z.letzteNach) d.push(z.faelligNach);
        return d.length ? d.sort()[0] : '9999';
    }
    function suchePasst(z, s) {
        return !s || [z.m.nr, z.m.ort, z.m.plz, z.m.strasse, z.m.leitung, z.m.vertrieb, z.m.sifa].join(' ').toLowerCase().includes(s);
    }
    function gefiltert() {
        const sifa = el('bp-sifa').value, gebiet = el('bp-gebiet').value, st = el('bp-status').value, art = el('bp-art').value;
        const s = el('bp-suche').value.trim().toLowerCase();
        return zeilen.filter(z => {
            if (sifa && (z.m.sifa || '–') !== sifa) return false;
            if (gebiet && (z.m.gebiet || '–') !== gebiet) return false;
            const stati = statusDerZeile(z, art);
            if (st === 'unfall') return z.unfallOffen > 0 && suchePasst(z, s);
            if (st === 'handeln' && !stati.some(x => x === 'rot' || x === 'gelb')) return false;
            if (st && st !== 'handeln' && !stati.includes(st)) return false;
            return suchePasst(z, s);
        }).sort((a, b) => {
            const sa = (a.m.sifa || '~').localeCompare(b.m.sifa || '~', 'de');
            if (sa) return sa;
            const ga = (parseInt(a.m.gebiet, 10) || 999) - (parseInt(b.m.gebiet, 10) || 999);
            if (ga) return ga;
            // nächste Fälligkeit zuerst; Märkte ohne Begehung ans Ende der Gruppe
            const fa = naechsteFaelligkeit(a, art).localeCompare(naechsteFaelligkeit(b, art));
            if (fa) return fa;
            return String(a.m.nr).localeCompare(String(b.m.nr), 'de', { numeric: true });
        });
    }

    // ---- Anzeige ----------------------------------------------------------------
    function tageText(t) {
        if (t === null || t === undefined) return '';
        if (t < 0) return 'seit ' + (-t) + (t === -1 ? ' Tag' : ' Tagen') + ' überfällig';
        if (t === 0) return 'heute fällig';
        return 'in ' + t + (t === 1 ? ' Tag' : ' Tagen');
    }

    function anzeigen() {
        const liste = gefiltert();
        const art = el('bp-art').value;
        // Kacheln: schlechtester Status je Markt (bzw. der gewählten Art)
        const n = { rot: 0, gelb: 0, gruen: 0, grau: 0 };
        liste.forEach(z => { const st = statusDerZeile(z, art).sort((a, b) => RANG[a] - RANG[b])[0]; n[st]++; });
        Object.keys(n).forEach(k => { el('bp-n-' + k).textContent = n[k]; });
        const ku = el('bp-kachel-unfall');
        if (ku) {
            ku.hidden = !unfaelle.aktiv;
            el('bp-n-unfall').textContent = liste.filter(z => z.unfallOffen > 0).length;
        }
        const ou = el('bp-status').querySelector('option[value="unfall"]');
        if (ou) ou.hidden = !unfaelle.aktiv;
        const box = el('bp-liste');
        box.textContent = '';
        if (!maerkteListe().length) {
            box.innerHTML = '<p class="s-hint">Noch keine Marktliste auf diesem Gerät. Ein Administrator importiert sie unter <a href="einstellungen.html#maerkte">Einstellungen → Märkte</a>.</p>';
            return;
        }
        if (!liste.length) { box.innerHTML = '<p class="s-hint">Kein Markt passt zum Filter.</p>'; return; }
        let gruppe = null;
        liste.forEach(z => {
            const g = (z.m.sifa ? 'Sifa ' + z.m.sifa : 'ohne Sifa') + (z.m.gebiet ? ' · Gebiet ' + z.m.gebiet : '');
            if (g !== gruppe) {
                gruppe = g;
                const h = document.createElement('h3');
                h.className = 'bp-gruppe';
                h.textContent = g;
                box.append(h);
            }
            box.append(karte(z, art));
        });
    }

    function zelle(titel, status, haupt, neben) {
        const d = document.createElement('div');
        d.className = 'bp-zelle';
        if (status) {
            const p = document.createElement('span');
            p.className = 'bp-punkt bp-' + status;
            p.title = STATUS_TEXT[status];
            d.append(p);
        }
        const t = document.createElement('div');
        const k = document.createElement('div'); k.className = 'bp-klein'; k.textContent = titel;
        const h = document.createElement('div'); h.className = 'bp-haupt'; h.textContent = haupt;
        t.append(k, h);
        if (neben) { const n2 = document.createElement('div'); n2.className = 'bp-klein'; n2.textContent = neben; t.append(n2); }
        d.append(t);
        return d;
    }

    function karte(z, art) {
        const c = document.createElement('div');
        const schlimm = statusDerZeile(z, art).sort((a, b) => RANG[a] - RANG[b])[0];
        c.className = 'bp-karte bp-rand-' + schlimm;
        const kopf = document.createElement('div');
        kopf.className = 'bp-kopf';
        const nr = document.createElement('span'); nr.className = 'bp-nr'; nr.textContent = z.m.nr;
        const adr = document.createElement('span'); adr.className = 'bp-adr';
        adr.textContent = [z.m.strasse, marktPlzOrt(z.m)].filter(Boolean).join(', ');
        kopf.append(nr, adr);
        const info = document.createElement('div');
        info.className = 'bp-klein';
        info.textContent = [z.m.leitung, z.m.vertrieb ? 'VL ' + z.m.vertrieb : '', z.m.gbo ? 'GBO ' + datumDe(z.m.gbo) : ''].filter(Boolean).join(' · ');
        const raster = document.createElement('div');
        raster.className = 'bp-raster';
        if (art !== 'nach') {
            raster.append(zelle('Regelbegehung', z.sRegel,
                z.faelligRegel ? 'fällig ' + datumDe(z.faelligRegel) : 'noch keine',
                z.letzteRegel ? 'zuletzt ' + datumDe(z.letzteRegel) + (z.quelle === 'von Hand' ? ' (von Hand)' : '') + ' · ' + tageText(z.tageRegel) : ''));
        }
        if (art !== 'regel') {
            raster.append(zelle('Nachbegehung', z.sNach,
                z.letzteNach ? 'erledigt ' + datumDe(z.letzteNach) : (z.faelligNach ? 'fällig ' + datumDe(z.faelligNach) : 'nach der Regelbegehung'),
                z.letzteNach ? '' : tageText(z.tageNach)));
        }
        if (unfaelle.aktiv) {
            const uz = zelle('Unfälle (12 Monate)', z.unfaelle.length ? (z.unfallOffen ? 'rot' : 'gruen') : null,
                z.unfaelle.length ? (z.unfallOffen ? z.unfallOffen + ' nicht untersucht' : 'alle untersucht') : 'keine meldepflichtigen', '');
            if (z.unfaelle.length) {
                const ul = document.createElement('ul');
                ul.className = 'bp-unfall-liste';
                z.unfaelle.forEach(u => {
                    const li = document.createElement('li');
                    li.className = u.untersucht ? 'bp-unfall-ok' : 'bp-unfall-offen';
                    li.textContent = unfallText(u) + (u.untersucht ? ' – untersucht ' + datumDe(u.untersucht.datum) : ' – nicht untersucht');
                    ul.append(li);
                });
                uz.lastChild.append(ul);
            }
            raster.append(uz);
        }
        raster.append(zelle('Offene Maßnahmen', null, z.offen === null ? '–' : String(z.offen),
            z.letzte ? 'letzte Begehung ' + datumDe(z.letzte.datumISO) + (z.letzte.art === 'nach' ? ' (Nach)' : '') : ''));
        const akt = document.createElement('div');
        akt.className = 'bp-aktionen';
        // hervorgehoben: was als Nächstes dran ist
        const naechste = (z.sRegel === 'rot' || z.sRegel === 'grau' || z.letzteNach || !z.letzteRegel) ? 'regel' : 'nach';
        const b1 = document.createElement('button');
        b1.type = 'button'; b1.className = 'btn btn-small ' + (naechste === 'regel' ? 'btn-primary' : 'btn-secondary');
        b1.textContent = 'Regelbegehung starten';
        b1.addEventListener('click', () => starten(z, 'regel'));
        const b2 = document.createElement('button');
        b2.type = 'button'; b2.className = 'btn btn-small ' + (naechste === 'nach' ? 'btn-primary' : 'btn-secondary');
        b2.textContent = 'Nachbegehung starten';
        b2.addEventListener('click', () => starten(z, 'nach'));
        akt.append(b1, b2);
        if (z.unfallOffen) {
            const b3 = document.createElement('button');
            b3.type = 'button'; b3.className = 'btn btn-small btn-primary bp-btn-unfall';
            b3.textContent = 'Unfall untersuchen';
            b3.addEventListener('click', () => starten(z, 'unfall', z.unfaelle.find(u => !u.untersucht)));
            akt.prepend(b3);
            b1.className = b1.className.replace('btn-primary', 'btn-secondary');
            b2.className = b2.className.replace('btn-primary', 'btn-secondary');
        }
        c.append(kopf, info, raster, akt);
        return c;
    }

    // ---- Begehung starten --------------------------------------------------------
    async function starten(z, art, unfall) {
        try {
            if (art === 'nach' && z.letzte && z.letzte.fileName) {
                // Wiederholungsbegehung der letzten Begehung: offene Mängel werden übernommen
                const record = await fetchServerRecord(z.letzte.fileName);
                const ergebnis = await startFollowUpAudit(record, 'team');
                if (!ergebnis) return;
                // leere Betriebsdaten aus der Marktliste ergänzen
                try {
                    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
                    if (s && s.companyInfo) {
                        const ci = s.companyInfo;
                        if (!ci.strasse && z.m.strasse) ci.strasse = z.m.strasse;
                        if (!ci.plzOrt && marktPlzOrt(z.m)) ci.plzOrt = marktPlzOrt(z.m);
                        if (!ci.marktleitung && z.m.leitung) ci.marktleitung = z.m.leitung;
                        ci.begehungsart = 'nach';
                        localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
                    }
                } catch (e) { /* Betriebsdaten bleiben wie übernommen */ }
                showToast('Nachbegehung angelegt' + (ergebnis.uebernommen ? ' – ' + ergebnis.uebernommen + ' offene Maßnahme(n) übernommen' : ''));
            } else {
                if (!(await neueBegehungFuerMarkt(z.m, art, unfall))) return;
                showToast((art === 'nach' ? 'Nachbegehung' : art === 'unfall' ? 'Unfalluntersuchung' : 'Regelbegehung') + ' für Markt ' + z.m.nr + ' angelegt');
            }
            setTimeout(() => { window.location.href = 'index.html'; }, 400);
        } catch (err) {
            console.error('Begehung konnte nicht angelegt werden:', err);
            showToast('Nicht angelegt: ' + (err && err.message ? err.message : 'unbekannter Fehler'), 'error');
        }
    }

    // ---- Excel ------------------------------------------------------------------
    function excel() {
        const liste = gefiltert();
        if (!liste.length) { melde('Keine Märkte im Filter.', 'error'); return; }
        const stil = { rot: 6, gelb: 7, gruen: 8, grau: 9 };
        const zelleStatus = s => ({ v: STATUS_TEXT[s], s: stil[s] });
        const d = iso => (iso ? window.xlsxDatum(iso) : '');
        const kopf = ['Sifa', 'Gebiet', 'Marktnummer', 'PLZ', 'Ort', 'Straße', 'Marktleitung', 'Vertriebsleiter',
            'Letzte Regelbegehung', 'Quelle', 'Regelbegehung fällig', 'Status Regel', 'Tage bis fällig',
            'Letzte Nachbegehung', 'Nachbegehung fällig', 'Status Nach', 'Offene Maßnahmen', 'Letzte Begehung', 'GBO']
            .concat(unfaelle.aktiv ? ['Meldepfl. Unfälle (12 Monate)', 'davon nicht untersucht', 'Unfälle'] : []);
        const daten = liste.map(z => [
            z.m.sifa || '', /^\d+$/.test(z.m.gebiet || '') ? Number(z.m.gebiet) : (z.m.gebiet || ''),
            /^\d+$/.test(z.m.nr) ? Number(z.m.nr) : z.m.nr, z.m.plz || '', z.m.ort || '', z.m.strasse || '', z.m.leitung || '', z.m.vertrieb || '',
            d(z.letzteRegel), z.quelle, d(z.faelligRegel), zelleStatus(z.sRegel), z.tageRegel === null ? '' : z.tageRegel,
            d(z.letzteNach), z.letzteNach ? '' : d(z.faelligNach), zelleStatus(z.sNach), z.offen === null ? '' : z.offen,
            z.letzte ? d(z.letzte.datumISO) : '', d(z.m.gbo)
        ].concat(unfaelle.aktiv ? [z.unfaelle.length, z.unfallOffen ? { v: z.unfallOffen, s: 6 } : 0,
            z.unfaelle.map(u => unfallText(u) + (u.untersucht ? ' (untersucht ' + datumDe(u.untersucht.datum) + ')' : ' (nicht untersucht)')).join('; ')] : []));
        const filterText = ['Sifa: ' + (el('bp-sifa').value || 'alle'), 'Gebiet: ' + (el('bp-gebiet').value || 'alle'),
            'Status: ' + el('bp-status').selectedOptions[0].textContent, el('bp-art').selectedOptions[0].textContent].join(' · ');
        const blob = window.xlsxErstellen([
            { name: 'Begehungsplanung', titel: 'ASiC Begehungsplanung · Stand ' + datumDe(heute()) + ' · ' + filterText,
              kopf: true, breiten: [12, 8, 12, 8, 18, 24, 20, 20, 13, 12, 13, 13, 10, 13, 13, 13, 10, 13, 12].concat(unfaelle.aktiv ? [12, 12, 60] : []),
              zeilen: [kopf].concat(daten) },
            { name: 'Erläuterung', zeilen: [
                [{ v: 'So rechnet die Begehungsplanung', s: 2 }],
                ['Regelbegehung: fällig ' + REGEL_MONATE + ' Monate nach der letzten Regelbegehung (Team-Archiv, sonst von Hand in der Marktliste).'],
                ['Nachbegehung (unangemeldet): fällig spätestens ' + NACH_MONATE + ' Monate nach der Regelbegehung; erledigt, sobald danach eine Nachbegehung im Team-Archiv liegt.'],
                ['Status: überfällig = Fälligkeit überschritten; bald fällig = in den nächsten ' + BALD_TAGE + ' Tagen; in Ordnung; noch keine = keine Regelbegehung bekannt.'],
                ['Tage bis fällig: negativ = so viele Tage überfällig.'],
                ['Offene Maßnahmen: aus der jüngsten Begehung des Markts (nicht erledigt).'],
                ['Unfälle: meldepflichtige Arbeitsunfälle der letzten 12 Monate aus der Unfall-App (ohne Wegeunfälle, ohne Namen); untersucht = Unfalluntersuchung in ASiC gespeichert.'],
                ['Erstellt mit ASiC Handel Rev. ' + (typeof APP_REVISION !== 'undefined' ? APP_REVISION : '') + ' am ' + datumDe(heute()) + '.']
              ], breiten: [120] }
        ]);
        const name = 'ASiC-Begehungsplanung_' + heute() + (el('bp-sifa').value ? '_' + el('bp-sifa').value.replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue').replace(/ß/g, 'ss').replace(/[^A-Za-z0-9-]+/g, '-') : '') + '.xlsx';
        (async () => {
            if (navigator.canShare && typeof File !== 'undefined') {
                const f = new File([blob], name, { type: blob.type });
                if (navigator.canShare({ files: [f] })) {
                    try { await navigator.share({ files: [f], title: 'ASiC Begehungsplanung' }); melde('Excel-Datei geteilt: ' + liste.length + (liste.length === 1 ? ' Markt.' : ' Märkte.'), 'ok'); return; }
                    catch (err) { if (err && err.name === 'AbortError') return; }
                }
            }
            if (typeof laeuftInTauri === 'function' && laeuftInTauri() && typeof tauriDateiAblegen === 'function') {
                try { await tauriDateiAblegen(blob, name, true); melde('Excel-Datei gespeichert: ' + name, 'ok'); return; } catch (e) { /* Download */ }
            }
            dateiHerunterladen(blob, name);
            melde('Excel-Datei heruntergeladen: ' + name + ' (' + liste.length + (liste.length === 1 ? ' Markt).' : ' Märkte).'), 'ok');
        })();
    }

    function melde(t, art) {
        const s = el('bp-status-text');
        s.textContent = t || '';
        s.className = 's-status' + (art ? ' is-' + art : '');
    }

    // ---- Laden ------------------------------------------------------------------
    async function laden() {
        melde('Wird geladen …');
        el('bp-fehler').hidden = true;
        const aufGithub = window.location.hostname.endsWith('.github.io') && !getNasBaseUrl();
        // Marktliste und Team-Archiv parallel
        const [mk, liste, uf] = await Promise.allSettled([
            aufGithub ? Promise.reject(new Error('ohne Server'))
                : nasSchluesselHolen().then(k => (k ? maerkteVomServer(true) : Promise.reject(new Error('ohne Schlüssel')))),
            aufGithub ? Promise.reject(new Error('Keine Server-Adresse eingetragen (Einstellungen).')) : getServerFiles(),
            aufGithub ? Promise.resolve(unfaelleAusSpeicher()) : unfaelleVomServer(true)
        ]);
        unfaelle = uf.status === 'fulfilled' ? uf.value : unfaelleAusSpeicher();
        const ufHinweis = uf.status === 'rejected' ? ' Unfallhinweise: ' + ((uf.reason && uf.reason.message) || 'nicht abrufbar') + (unfaelle.aktiv ? ' (letzter Stand auf dem Gerät).' : '')
            : (unfaelle.hinweis ? ' ' + unfaelle.hinweis : '');
        if (liste.status === 'fulfilled') {
            begehungen = nurNeuesteFassung(liste.value);
            teamFehler = '';
        } else {
            teamFehler = (liste.reason && liste.reason.message) || 'Team-Archiv nicht erreichbar.';
        }
        if (teamFehler || ufHinweis) {
            el('bp-fehler').textContent = (teamFehler ? 'Team-Archiv nicht geladen: ' + teamFehler + ' Angezeigt werden nur die Angaben der Marktliste.' : '') + ufHinweis;
            el('bp-fehler').hidden = false;
        }
        berechnen();
        const f = filterLesen();
        const sifas = [...new Set(zeilen.map(z => z.m.sifa || '–'))].sort((a, b) => a === '–' ? 1 : b === '–' ? -1 : a.localeCompare(b, 'de'));
        optionen(el('bp-sifa'), sifas.map(s => ({ wert: s, text: s === '–' ? 'ohne Sifa' : s })), f.sifa || el('bp-sifa').value);
        gebieteAuffrischen(f.gebiet);
        if (f.status !== undefined && [...el('bp-status').options].some(o => o.value === f.status)) el('bp-status').value = f.status;
        if (f.art !== undefined && [...el('bp-art').options].some(o => o.value === f.art)) el('bp-art').value = f.art;
        anzeigen();
        melde(begehungen.length + ' Begehungen im Team-Archiv, ' + zeilen.length + ' Märkte in der Marktliste'
            + (mk.status === 'rejected' && !aufGithub ? ' (Marktliste vom Gerät)' : '') + ' · Stand ' + new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr', teamFehler ? 'error' : 'ok');
    }

    function gebieteAuffrischen(gewuenscht) {
        const sifa = el('bp-sifa').value;
        const g = [...new Set(zeilen.filter(z => !sifa || (z.m.sifa || '–') === sifa).map(z => z.m.gebiet || '–'))]
            .sort((a, b) => (parseInt(a, 10) || 999) - (parseInt(b, 10) || 999));
        optionen(el('bp-gebiet'), g.map(x => ({ wert: x, text: x === '–' ? 'ohne Gebiet' : 'Gebiet ' + x })), gewuenscht);
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (!el('bp-liste')) return;
        el('bp-sifa').addEventListener('change', () => { gebieteAuffrischen(); filterMerken(); anzeigen(); });
        ['bp-gebiet', 'bp-status', 'bp-art'].forEach(id => el(id).addEventListener('change', () => { filterMerken(); anzeigen(); }));
        el('bp-suche').addEventListener('input', anzeigen);
        el('bp-excel').addEventListener('click', excel);
        el('bp-neu').addEventListener('click', laden);
        document.querySelectorAll('.bp-kachel').forEach(k => k.addEventListener('click', () => {
            el('bp-status').value = el('bp-status').value === k.dataset.status ? '' : k.dataset.status;
            filterMerken(); anzeigen();
        }));
        // sofort mit der Kopie auf dem Gerät, dann vom Server
        unfaelle = unfaelleAusSpeicher();
        berechnen();
        anzeigen();
        laden();
    });

    // für Tests
    window.planung = { berechnen: () => { berechnen(); return zeilen; }, plusMonate, setzeBegehungen: b => { begehungen = b; } };
})();
