// ==========================================================================
// ASiC Handel — ASA-Bericht (ab Ausgabestand 1.55-26)
// ==========================================================================
// Kennzahlen aus dem Team-Archiv für die Sitzung des Arbeitsschutzausschusses:
// Begehungen, Mängel, Maßnahmen, auffällige Märkte – für einen wählbaren
// Zeitraum und wahlweise nur für einen Prüfer. Ausgabe als PDF (wird im
// PDF-Archiv unter „Jahresberichte und Auswertungen“ abgelegt) und als
// Excel-Datei (.xlsx, wird im Browser erzeugt).
//
// Nutzt die bereits geladenen Team-Daten (teamAuswertungAlleDaten aus
// auswertung-team.js). Nur für Administratoren sichtbar – ohne Anmeldung
// auf dem Server für alle.
// ==========================================================================

(function () {
    'use strict';

    const el = id => document.getElementById(id);
    const MONATE = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];

    function iso(d) {
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    function datumDe(isoText) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoText || ''));
        return m ? m[3] + '.' + m[2] + '.' + m[1] : String(isoText || '');
    }
    function zahl(n, stellen) {
        return Number(n || 0).toLocaleString('de-DE', { minimumFractionDigits: stellen || 0, maximumFractionDigits: stellen || 0 });
    }
    function prozent(teil, ganz) {
        return ganz ? Math.round(teil * 100 / ganz) + ' %' : '–';
    }

    // ---- Zeitraum -----------------------------------------------------------
    function zeitraum(wahl, vonFrei, bisFrei) {
        const h = new Date();
        const j = h.getFullYear(), q = Math.floor(h.getMonth() / 3), hj = h.getMonth() < 6 ? 0 : 1;
        const spanne = (y1, m1, y2, m2) => [new Date(y1, m1, 1), new Date(y2, m2 + 1, 0)];
        let r;
        switch (wahl) {
            case 'q': r = spanne(j, q * 3, j, q * 3 + 2); break;
            case 'qv': { const qq = q === 0 ? 3 : q - 1, jj = q === 0 ? j - 1 : j; r = spanne(jj, qq * 3, jj, qq * 3 + 2); break; }
            case 'h': r = spanne(j, hj * 6, j, hj * 6 + 5); break;
            case 'hv': r = hj === 0 ? spanne(j - 1, 6, j - 1, 11) : spanne(j, 0, j, 5); break;
            case 'jv': r = spanne(j - 1, 0, j - 1, 11); break;
            case 'frei': {
                const v = vonFrei ? new Date(vonFrei + 'T00:00:00') : new Date(j, 0, 1);
                const b = bisFrei ? new Date(bisFrei + 'T00:00:00') : h;
                r = v <= b ? [v, b] : [b, v];
                break;
            }
            default: r = spanne(j, 0, j, 11);
        }
        const von = iso(r[0]), bis = iso(r[1]);
        const namen = { q: 'Quartal', qv: 'Vorquartal', h: 'Halbjahr', hv: 'Vorhalbjahr', j: 'Jahr', jv: 'Vorjahr', frei: 'Zeitraum' };
        let titel;
        if (wahl === 'q' || wahl === 'qv') titel = (Math.floor(r[0].getMonth() / 3) + 1) + '. Quartal ' + r[0].getFullYear();
        else if (wahl === 'h' || wahl === 'hv') titel = (r[0].getMonth() < 6 ? '1.' : '2.') + ' Halbjahr ' + r[0].getFullYear();
        else if (wahl === 'j' || wahl === 'jv') titel = 'Jahr ' + r[0].getFullYear();
        else titel = datumDe(von) + ' – ' + datumDe(bis);
        return { von, bis, titel, art: namen[wahl] || 'Zeitraum', text: datumDe(von) + ' – ' + datumDe(bis) };
    }

    // ---- Kennzahlen ---------------------------------------------------------
    function katKarte() {
        const k = {};
        (typeof AUDIT_CATEGORIES !== 'undefined' ? AUDIT_CATEGORIES : []).forEach(c => c.items.forEach(i => { k[i.id] = c.name; }));
        return k;
    }

    function berechnen(alle, z, pruefer) {
        const daten = alle.filter(r => {
            const c = r && r.companyInfo || {};
            const d = String(c.datum || '');
            if (!d || d < z.von || d > z.bis) return false;
            return !pruefer || String(c.pruefername || '').trim() === pruefer;
        }).sort((a, b) => String(a.companyInfo.datum).localeCompare(String(b.companyInfo.datum)));
        const kat = katKarte();
        const jePruefer = {}, jeMonat = {}, punkte = {}, kategorien = {}, maerkte = {};
        let maengel = 0;
        const zeilen = daten.map(r => {
            const c = r.companyInfo || {};
            const markt = String(c.marktnummer || '').trim() || '–';
            const ratings = r.ratings || {};
            const m = Object.keys(ratings).filter(id => ratings[id] === 'mangel');
            maengel += m.length;
            m.forEach(id => {
                punkte[id] = (punkte[id] || 0) + 1;
                const kn = kat[id] || 'Sonstiges';
                kategorien[kn] = (kategorien[kn] || 0) + 1;
            });
            const p = String(c.pruefername || '').trim() || 'ohne Angabe';
            jePruefer[p] = (jePruefer[p] || 0) + 1;
            const monat = String(c.datum).slice(0, 7);
            jeMonat[monat] = (jeMonat[monat] || 0) + 1;
            const mass = (r.measures || []).filter(Boolean);
            const st = { offen: 0, bearbeitung: 0, erledigt: 0 };
            mass.forEach(x => { st[x.status === 'erledigt' ? 'erledigt' : x.status === 'bearbeitung' ? 'bearbeitung' : 'offen']++; });
            const z2 = { datum: c.datum, markt, ort: String(c.plzOrt || '').trim(), pruefer: p, maengel: m.length,
                         massnahmen: mass.length, offen: st.offen, bearbeitung: st.bearbeitung, erledigt: st.erledigt, r };
            maerkte[markt] = z2;   // sortiert nach Datum: der letzte Eintrag ist die jüngste Begehung
            return z2;
        });
        // Maßnahmen: Stand der jüngsten Begehung je Markt (Wiederholungsbegehungen
        // übernehmen offene Maßnahmen – sonst würden sie doppelt gezählt)
        const letzte = Object.values(maerkte);
        const zust = {};
        (typeof ZUSTAENDIGKEITEN !== 'undefined' ? ZUSTAENDIGKEITEN : []).forEach(e => { zust[e.wert] = { name: e.text || e.label || e.wert, gesamt: 0, offen: 0, bearbeitung: 0, erledigt: 0 }; });
        zust[''] = { name: 'Nicht zugeordnet', gesamt: 0, offen: 0, bearbeitung: 0, erledigt: 0 };
        const mst = { gesamt: 0, offen: 0, bearbeitung: 0, erledigt: 0 };
        letzte.forEach(l => (l.r.measures || []).filter(Boolean).forEach(x => {
            const s = x.status === 'erledigt' ? 'erledigt' : x.status === 'bearbeitung' ? 'bearbeitung' : 'offen';
            const k = typeof sichereZustaendigkeit === 'function' ? sichereZustaendigkeit(x.zustaendig) : '';
            const g = zust[k] || zust[''];
            g.gesamt++; g[s]++; mst.gesamt++; mst[s]++;
        }));
        const top = Object.keys(punkte).map(id => {
            const f = typeof findItemById === 'function' ? findItemById(id) : null;
            const item = f && f.item;
            return { id, text: item ? (item.frei ? 'Sonstiges (freier Prüfpunkt)' : item.text) : id, kategorie: kat[id] || 'Sonstiges', anzahl: punkte[id] };
        }).sort((a, b) => b.anzahl - a.anzahl || a.id.localeCompare(b.id, 'de', { numeric: true }));
        const katListe = Object.keys(kategorien).map(k => ({ name: k, anzahl: kategorien[k] })).sort((a, b) => b.anzahl - a.anzahl);
        const monate = [];
        for (let d = new Date(z.von + 'T00:00:00'); iso(d) <= z.bis; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
            const k = iso(d).slice(0, 7);
            monate.push({ monat: k, text: MONATE[d.getMonth()] + ' ' + d.getFullYear(), anzahl: jeMonat[k] || 0 });
            if (monate.length > 60) break;
        }
        const auffaellig = letzte.slice().sort((a, b) => b.maengel - a.maengel || b.offen - a.offen).slice(0, 10);
        const offenListe = letzte.filter(l => l.offen + l.bearbeitung > 0).sort((a, b) => (b.offen + b.bearbeitung) - (a.offen + a.bearbeitung)).slice(0, 10);
        return {
            z, pruefer, zeilen, begehungen: zeilen.length, maerkte: letzte.length, maengel,
            schnitt: zeilen.length ? maengel / zeilen.length : 0,
            jePruefer: Object.keys(jePruefer).sort((a, b) => jePruefer[b] - jePruefer[a]).map(p => ({ name: p, anzahl: jePruefer[p] })),
            monate, top, katListe, mst, zust: Object.keys(zust).map(k => zust[k]).filter(g => g.gesamt), auffaellig, offenListe
        };
    }

    // ---- PDF ----------------------------------------------------------------
    function baueAsaPdf(k) {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });
        const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 16, B = W - 2 * M;
        doc.setFillColor(204, 7, 30);
        doc.rect(0, 0, W, 38, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont(undefined, 'bold'); doc.setFontSize(19);
        doc.text('ASA-Bericht Arbeitssicherheit', W / 2, 17, { align: 'center' });
        doc.setFont(undefined, 'normal'); doc.setFontSize(11);
        doc.text(k.z.titel + ' (' + k.z.text + ')' + (k.pruefer ? ' · Prüfer: ' + k.pruefer : ''), W / 2, 27, { align: 'center' });
        let y = 48;
        const logo = typeof firmenlogo !== 'undefined' ? firmenlogo : null;
        if (logo && logo.daten && logo.w && logo.h) {
            try { const lh = 13, lw = lh * logo.w / logo.h; doc.addImage(logo.daten, 'PNG', (W - lw) / 2, 43, lw, lh); y = 64; } catch (e) { /* ohne Logo */ }
        }
        doc.setFontSize(8.5); doc.setTextColor(100, 116, 139);
        doc.text('Grundlage: Team-Archiv · erstellt am ' + new Date().toLocaleDateString('de-DE') + ' · ASiC Handel Rev. ' + (typeof APP_REVISION !== 'undefined' ? APP_REVISION : ''), W / 2, y, { align: 'center' });
        y += 9;

        const platz = n => { if (y + n > H - 16) { doc.addPage(); y = 18; } };
        const ueber = t => {
            platz(16);
            doc.setFont(undefined, 'bold'); doc.setFontSize(13); doc.setTextColor(28, 34, 38);
            doc.text(t, M, y); y += 2;
            doc.setDrawColor(204, 7, 30); doc.setLineWidth(0.5); doc.line(M, y, M + B, y);
            y += 6;
        };
        const hinweis = t => {
            doc.setFont(undefined, 'normal'); doc.setFontSize(8); doc.setTextColor(100, 116, 139);
            const l = doc.splitTextToSize(t, B); platz(l.length * 3.6); doc.text(l, M, y); y += l.length * 3.6 + 2;
        };
        // Tabelle: spalten [{t, w, r(echtsbündig)}], zeilen [[…]]
        const tabelle = (spalten, zeilen) => {
            const kopf = () => {
                platz(14);
                doc.setFillColor(28, 34, 38); doc.rect(M, y - 4.2, B, 6.2, 'F');
                doc.setFont(undefined, 'bold'); doc.setFontSize(8.3); doc.setTextColor(255, 255, 255);
                let x = M + 1.5;
                spalten.forEach(s => { doc.text(s.t, s.r ? x + s.w - 3 : x, y, s.r ? { align: 'right' } : undefined); x += s.w; });
                y += 5.2;
            };
            kopf();
            doc.setFont(undefined, 'normal'); doc.setFontSize(8.5); doc.setTextColor(30, 41, 59);
            zeilen.forEach((z, i) => {
                const teile = spalten.map((s, j) => doc.splitTextToSize(String(z[j] == null ? '' : z[j]), s.w - 3));
                const h = Math.max(...teile.map(t => t.length)) * 3.8 + 1.6;
                if (y + h > H - 16) { doc.addPage(); y = 18; kopf(); doc.setFont(undefined, 'normal'); doc.setFontSize(8.5); doc.setTextColor(30, 41, 59); }
                if (i % 2) { doc.setFillColor(244, 246, 248); doc.rect(M, y - 3.6, B, h, 'F'); }
                let x = M + 1.5;
                spalten.forEach((s, j) => { doc.text(teile[j], s.r ? x + s.w - 3 : x, y, s.r ? { align: 'right' } : undefined); x += s.w; });
                y += h;
            });
            y += 4;
        };
        // Kennzahl-Kacheln
        const kacheln = werte => {
            platz(24);
            const w = (B - (werte.length - 1) * 4) / werte.length;
            werte.forEach((v, i) => {
                const x = M + i * (w + 4);
                doc.setFillColor(246, 247, 249); doc.setDrawColor(225); doc.roundedRect(x, y, w, 19, 2, 2, 'FD');
                doc.setFont(undefined, 'bold'); doc.setFontSize(16); doc.setTextColor(v[2] ? 204 : 28, v[2] ? 7 : 34, v[2] ? 30 : 38);
                doc.text(String(v[0]), x + w / 2, y + 9, { align: 'center' });
                doc.setFont(undefined, 'normal'); doc.setFontSize(7.8); doc.setTextColor(90, 100, 110);
                doc.text(v[1], x + w / 2, y + 15, { align: 'center' });
            });
            y += 26;
        };
        // Balken
        const balken = (zeilen, farbe) => {
            const max = Math.max(1, ...zeilen.map(z => z[1]));
            zeilen.forEach(z => {
                platz(7);
                doc.setFont(undefined, 'normal'); doc.setFontSize(8.5); doc.setTextColor(30, 41, 59);
                const t = doc.splitTextToSize(z[0], 58)[0];
                doc.text(t, M, y);
                const bw = (B - 76) * z[1] / max;
                doc.setFillColor(farbe[0], farbe[1], farbe[2]);
                if (bw > 0) doc.rect(M + 62, y - 3.2, bw, 4, 'F');
                doc.text(zahl(z[1]), M + 64 + bw, y);
                y += 6;
            });
            y += 3;
        };

        ueber('1  Begehungen');
        kacheln([[zahl(k.begehungen), 'Begehungen'], [zahl(k.maerkte), 'Märkte begangen'], [zahl(k.maengel), 'Mängel festgestellt', true], [zahl(k.schnitt, 1), 'Mängel je Begehung']]);
        if (!k.begehungen) {
            hinweis('Im gewählten Zeitraum liegt keine Begehung im Team-Archiv.');
        } else {
            if (k.jePruefer.length > 1 || !k.pruefer) {
                doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Begehungen je Prüfer', M, y); y += 6;
                balken(k.jePruefer.map(p => [p.name, p.anzahl]), [90, 100, 110]);
            }
            if (k.monate.length > 1) {
                doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Begehungen je Monat', M, y); y += 6;
                balken(k.monate.map(m => [m.text, m.anzahl]), [90, 100, 110]);
            }

            ueber('2  Mängel');
            doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Kategorien mit den meisten Mängeln', M, y); y += 6;
            balken(k.katListe.slice(0, 10).map(c => [c.name, c.anzahl]), [204, 7, 30]);
            doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Die häufigsten Mängel', M, y); y += 6;
            tabelle([{ t: 'Nr.', w: 16 }, { t: 'Prüfpunkt', w: B - 16 - 40 - 18 }, { t: 'Kategorie', w: 40 }, { t: 'Anzahl', w: 18, r: true }],
                k.top.slice(0, 10).map(p => [p.id, p.text, p.kategorie, zahl(p.anzahl)]));

            ueber('3  Maßnahmen');
            kacheln([[zahl(k.mst.gesamt), 'Maßnahmen'], [zahl(k.mst.offen), 'offen', true], [zahl(k.mst.bearbeitung), 'in Bearbeitung'], [prozent(k.mst.erledigt, k.mst.gesamt), 'erledigt']]);
            if (k.zust.length) {
                tabelle([{ t: 'Zuständig', w: B - 4 * 26 }, { t: 'Gesamt', w: 26, r: true }, { t: 'Offen', w: 26, r: true }, { t: 'In Bearb.', w: 26, r: true }, { t: 'Erledigt', w: 26, r: true }],
                    k.zust.map(g => [g.name, zahl(g.gesamt), zahl(g.offen), zahl(g.bearbeitung), prozent(g.erledigt, g.gesamt)]));
            }
            hinweis('Maßnahmen: Stand der jeweils jüngsten Begehung je Markt im Zeitraum. Wiederholungsbegehungen übernehmen offene Maßnahmen; so wird keine doppelt gezählt.');

            ueber('4  Auffällige Märkte');
            doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Die meisten Mängel (jüngste Begehung)', M, y); y += 6;
            tabelle([{ t: 'Markt', w: 18 }, { t: 'Ort', w: B - 18 - 22 - 34 - 18 - 18 }, { t: 'Datum', w: 22 }, { t: 'Prüfer', w: 34 }, { t: 'Mängel', w: 18, r: true }, { t: 'Offen', w: 18, r: true }],
                k.auffaellig.map(a => [a.markt, a.ort, datumDe(a.datum), a.pruefer, zahl(a.maengel), zahl(a.offen + a.bearbeitung)]));
            if (k.offenListe.length) {
                doc.setFont(undefined, 'bold'); doc.setFontSize(9.5); doc.setTextColor(28, 34, 38); platz(30); doc.text('Die meisten offenen Maßnahmen', M, y); y += 6;
                tabelle([{ t: 'Markt', w: 18 }, { t: 'Ort', w: B - 18 - 22 - 26 - 26 - 26 }, { t: 'Datum', w: 22 }, { t: 'Offen', w: 26, r: true }, { t: 'In Bearb.', w: 26, r: true }, { t: 'Erledigt', w: 26, r: true }],
                    k.offenListe.map(a => [a.markt, a.ort, datumDe(a.datum), zahl(a.offen), zahl(a.bearbeitung), zahl(a.erledigt)]));
            }
        }
        const n = doc.getNumberOfPages();
        for (let i = 1; i <= n; i++) {
            doc.setPage(i);
            doc.setFont(undefined, 'normal'); doc.setFontSize(7.5); doc.setTextColor(150);
            doc.text('ASiC Handel · ASA-Bericht ' + k.z.titel, M, H - 8);
            doc.text('Seite ' + i + ' von ' + n, W - M, H - 8, { align: 'right' });
        }
        return doc;
    }

    // ---- Excel (.xlsx) ohne Zusatzbibliothek --------------------------------
    // ZIP ohne Kompression (gespeichert) mit CRC-32 – Excel, Numbers und
    // LibreOffice lesen das problemlos.
    const CRC = (() => {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
        return t;
    })();
    function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
    function zip(dateien) {
        const enc = new TextEncoder(), teile = [], zentral = [];
        let pos = 0;
        dateien.forEach(([name, text]) => {
            const n = enc.encode(name), d = enc.encode(text), crc = crc32(d);
            const lh = new DataView(new ArrayBuffer(30));
            lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
            lh.setUint32(14, crc, true); lh.setUint32(18, d.length, true); lh.setUint32(22, d.length, true); lh.setUint16(26, n.length, true);
            const ch = new DataView(new ArrayBuffer(46));
            ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
            ch.setUint32(16, crc, true); ch.setUint32(20, d.length, true); ch.setUint32(24, d.length, true); ch.setUint16(28, n.length, true);
            ch.setUint32(42, pos, true);
            teile.push(new Uint8Array(lh.buffer), n, d);
            zentral.push(new Uint8Array(ch.buffer), n);
            pos += 30 + n.length + d.length;
        });
        const groesse = zentral.reduce((s, x) => s + x.length, 0);
        const e = new DataView(new ArrayBuffer(22));
        e.setUint32(0, 0x06054b50, true); e.setUint16(8, dateien.length, true); e.setUint16(10, dateien.length, true);
        e.setUint32(12, groesse, true); e.setUint32(16, pos, true);
        return new Blob(teile.concat(zentral, [new Uint8Array(e.buffer)]), { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const x = s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
    function spalteName(i) { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
    // blatt: { name, zeilen: [[wert|{v, s}]], breiten: [..], kopf: true (erste Zeile = Kopf, Filter, fixiert), titel: 'Text' }
    // Stile: 0 normal, 1 Kopf (weiß auf rot), 2 fett, 3 Prozent, 4 Datum, 5 Titel
    function blattXml(b) {
        const zeilen = [];
        let r = 0;
        const z0 = b.titel ? 2 : 0;
        if (b.titel) zeilen.push(`<row r="1"><c r="A1" t="inlineStr" s="5"><is><t>${x(b.titel)}</t></is></c></row>`);
        b.zeilen.forEach((z, i) => {
            r = i + 1 + z0;
            const zellen = z.map((w, j) => {
                const ref = spalteName(j) + r;
                let v = w, s = (b.kopf && i === 0) ? 1 : 0;
                if (w && typeof w === 'object' && !(w instanceof Date)) { v = w.v; if (w.s != null) s = w.s; }
                if (v === '' || v == null) return s ? `<c r="${ref}" s="${s}"/>` : '';
                if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}" s="${s}"><v>${v}</v></c>`;
                return `<c r="${ref}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${x(v)}</t></is></c>`;
            }).join('');
            zeilen.push(`<row r="${r}">${zellen}</row>`);
        });
        const breit = (b.breiten || []).map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('');
        const kopfZeile = 1 + z0;
        const fix = b.kopf ? `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${kopfZeile}" topLeftCell="A${kopfZeile + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
        const filter = b.kopf && b.zeilen.length > 1 ? `<autoFilter ref="A${kopfZeile}:${spalteName(b.zeilen[0].length - 1)}${r}"/>` : '';
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${fix}${breit ? '<cols>' + breit + '</cols>' : ''}<sheetData>${zeilen.join('')}</sheetData>${filter}</worksheet>`;
    }
    function xlsx(blaetter) {
        const ns = 'http://schemas.openxmlformats.org/';
        const d = [
            ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="${ns}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${blaetter.map((b, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
            ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}package/2006/relationships"><Relationship Id="rId1" Type="${ns}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
            ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="${ns}spreadsheetml/2006/main" xmlns:r="${ns}officeDocument/2006/relationships"><sheets>${blaetter.map((b, i) => `<sheet name="${x(b.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
            ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="${ns}package/2006/relationships">${blaetter.map((b, i) => `<Relationship Id="rId${i + 1}" Type="${ns}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${blaetter.length + 1}" Type="${ns}officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
            ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${ns}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFCC071E"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFCC071E"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]
        ];
        blaetter.forEach((b, i) => d.push(['xl/worksheets/sheet' + (i + 1) + '.xml', blattXml(b)]));
        return zip(d);
    }
    // Excel-Datumswert aus ISO-Datum
    function excelDatum(isoText) {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(isoText || ''));
        if (!m) return String(isoText || '');
        return { v: Math.round((Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86400000), s: 4 };
    }
    function baueAsaXlsx(k) {
        const t = 'ASA-Bericht ' + k.z.titel + ' (' + k.z.text + ')' + (k.pruefer ? ' · Prüfer: ' + k.pruefer : '');
        const q = (a, b) => (b ? { v: a / b, s: 3 } : '');
        return xlsx([
            { name: 'Übersicht', titel: t, kopf: true, breiten: [34, 16], zeilen: [
                ['Kennzahl', 'Wert'],
                ['Begehungen', k.begehungen], ['Märkte begangen', k.maerkte], ['Mängel festgestellt', k.maengel],
                ['Mängel je Begehung', Math.round(k.schnitt * 10) / 10],
                ['Maßnahmen (jüngste Begehung je Markt)', k.mst.gesamt], ['davon offen', k.mst.offen],
                ['davon in Bearbeitung', k.mst.bearbeitung], ['davon erledigt', k.mst.erledigt],
                ['Erledigungsquote', q(k.mst.erledigt, k.mst.gesamt)],
                ['', ''], [{ v: 'Begehungen je Prüfer', s: 2 }, '']
            ].concat(k.jePruefer.map(p => [p.name, p.anzahl]))
             .concat([['', ''], [{ v: 'Begehungen je Monat', s: 2 }, '']]).concat(k.monate.map(m => [m.text, m.anzahl])) },
            { name: 'Begehungen', titel: t, kopf: true, breiten: [12, 10, 26, 24, 9, 12, 9, 13, 10], zeilen:
                [['Datum', 'Markt', 'PLZ/Ort', 'Prüfer', 'Mängel', 'Maßnahmen', 'Offen', 'In Bearbeitung', 'Erledigt']]
                .concat(k.zeilen.map(z => [excelDatum(z.datum), /^\d+$/.test(z.markt) ? Number(z.markt) : z.markt, z.ort, z.pruefer, z.maengel, z.massnahmen, z.offen, z.bearbeitung, z.erledigt])) },
            { name: 'Mängel', titel: t, kopf: true, breiten: [8, 9, 80, 28, 9], zeilen:
                [['Rang', 'Nr.', 'Prüfpunkt', 'Kategorie', 'Anzahl']].concat(k.top.map((p, i) => [i + 1, p.id, p.text, p.kategorie, p.anzahl])) },
            { name: 'Kategorien', titel: t, kopf: true, breiten: [36, 10, 12], zeilen:
                [['Kategorie', 'Mängel', 'Anteil']].concat(k.katListe.map(c => [c.name, c.anzahl, q(c.anzahl, k.maengel)])) },
            { name: 'Maßnahmen', titel: t, kopf: true, breiten: [22, 10, 10, 15, 10, 16], zeilen:
                [['Zuständig', 'Gesamt', 'Offen', 'In Bearbeitung', 'Erledigt', 'Erledigungsquote']]
                .concat(k.zust.map(g => [g.name, g.gesamt, g.offen, g.bearbeitung, g.erledigt, q(g.erledigt, g.gesamt)])) },
            { name: 'Märkte', titel: t + ' · jüngste Begehung je Markt', kopf: true, breiten: [10, 26, 12, 24, 9, 9, 13, 10], zeilen:
                [['Markt', 'PLZ/Ort', 'Datum', 'Prüfer', 'Mängel', 'Offen', 'In Bearbeitung', 'Erledigt']]
                .concat(Object.values(k.zeilen.reduce((m, z) => { m[z.markt] = z; return m; }, {}))
                    .sort((a, b) => b.maengel - a.maengel || String(a.markt).localeCompare(String(b.markt), 'de', { numeric: true }))
                    .map(z => [/^\d+$/.test(z.markt) ? Number(z.markt) : z.markt, z.ort, excelDatum(z.datum), z.pruefer, z.maengel, z.offen, z.bearbeitung, z.erledigt])) }
        ]);
    }

    // ---- Ausgabe --------------------------------------------------------------
    async function teilenOderLaden(blob, name, titel) {
        if (navigator.canShare && typeof File !== 'undefined') {
            const f = new File([blob], name, { type: blob.type });
            if (navigator.canShare({ files: [f] })) {
                try { await navigator.share({ files: [f], title: titel }); return 'geteilt'; }
                catch (err) { if (err && err.name === 'AbortError') return 'abgebrochen'; }
            }
        }
        if (typeof laeuftInTauri === 'function' && laeuftInTauri() && typeof tauriDateiAblegen === 'function') {
            try { await tauriDateiAblegen(blob, name, true); return 'gespeichert'; } catch (e) { /* Download */ }
        }
        dateiHerunterladen(blob, name);
        return 'heruntergeladen';
    }

    function init() {
        const bereich = el('asa-bereich');
        if (!bereich) return;
        const wahl = el('asa-zeitraum'), von = el('asa-von'), bis = el('asa-bis'), frei = el('asa-frei');
        const pruefer = el('asa-pruefer'), info = el('asa-info'), st = el('asa-status');
        const melde = (t, art) => { st.textContent = t || ''; st.className = 's-status' + (art ? ' is-' + art : ''); };
        try { const g = localStorage.getItem('asicAsaZeitraum'); if (g && [...wahl.options].some(o => o.value === g)) wahl.value = g; } catch (e) { /* weiter */ }
        const daten = () => (typeof teamAuswertungAlleDaten !== 'undefined' ? teamAuswertungAlleDaten : []) || [];
        function auffrischen() {
            frei.hidden = wahl.value !== 'frei';
            const alt = pruefer.value;
            const namen = [...new Set(daten().map(r => String((r.companyInfo || {}).pruefername || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
            pruefer.textContent = '';
            const o0 = document.createElement('option'); o0.value = ''; o0.textContent = 'Alle Prüfer'; pruefer.append(o0);
            namen.forEach(n => { const o = document.createElement('option'); o.value = n; o.textContent = n; pruefer.append(o); });
            if (namen.includes(alt)) pruefer.value = alt;
            const z = zeitraum(wahl.value, von.value, bis.value);
            const k = berechnen(daten(), z, pruefer.value);
            info.textContent = z.titel + ' (' + z.text + '): ' + k.begehungen + (k.begehungen === 1 ? ' Begehung' : ' Begehungen') + ' in ' + k.maerkte + (k.maerkte === 1 ? ' Markt' : ' Märkten') + ', ' + k.maengel + ' Mängel';
        }
        [wahl, von, bis, pruefer].forEach(e => e.addEventListener('change', () => {
            if (e === wahl) { try { localStorage.setItem('asicAsaZeitraum', wahl.value); } catch (x2) { /* weiter */ } }
            auffrischen();
        }));
        // nach dem Laden des Team-Archivs aktualisieren
        let zuletzt = -1;
        setInterval(() => { const n = daten().length; if (n !== zuletzt) { zuletzt = n; auffrischen(); } }, 1000);
        auffrischen();

        el('asa-pdf').addEventListener('click', async () => {
            if (!daten().length) { melde('Das Team-Archiv ist noch nicht geladen.', 'error'); return; }
            if (typeof window.jspdf === 'undefined') { melde('PDF-Bibliothek nicht geladen – Seite neu laden.', 'error'); return; }
            const z = zeitraum(wahl.value, von.value, bis.value);
            const k = berechnen(daten(), z, pruefer.value);
            melde('PDF wird erstellt …');
            try {
                const doc = baueAsaPdf(k);
                const blob = doc.output('blob');
                const name = 'ASiC-ASA-Bericht_' + z.von + '_bis_' + z.bis + (k.pruefer ? '_' + k.pruefer.replace(/[^A-Za-z0-9äöüÄÖÜß-]+/g, '-') : '') + '.pdf';
                let ablage = '';
                if (typeof autoPdfArchivAn === 'function' && autoPdfArchivAn() && typeof serverFunktionenVerfuegbar === 'function' && serverFunktionenVerfuegbar()) {
                    try {
                        const r = await pdfSenden({ markt: 'alle', datum: todayIsoLocal(), art: 'asa', pdf: await blobAlsBase64(blob) });
                        ablage = r.ergebnis === 'ok' ? ' Im PDF-Archiv abgelegt („Jahresberichte und Auswertungen“).'
                            : r.ergebnis === 'doppelt' ? ' Liegt bereits im PDF-Archiv.' : r.ergebnis === 'fehler' ? ' PDF-Archiv: ' + (r.meldung || 'nicht abgelegt') + '.' : '';
                    } catch (e) { /* Ablage ist ein Zusatz */ }
                }
                const wie = await teilenOderLaden(blob, name, 'ASA-Bericht ' + z.titel);
                melde('ASA-Bericht ' + z.titel + ': ' + k.begehungen + ' Begehungen, ' + k.maengel + ' Mängel.' + (wie === 'heruntergeladen' ? ' PDF heruntergeladen.' : '') + ablage, 'ok');
            } catch (err) {
                console.error('ASA-Bericht fehlgeschlagen:', err);
                melde('ASA-Bericht nicht erstellt: ' + (err && err.message ? err.message : 'unbekannter Fehler'), 'error');
            }
        });
        el('asa-xlsx').addEventListener('click', async () => {
            if (!daten().length) { melde('Das Team-Archiv ist noch nicht geladen.', 'error'); return; }
            const z = zeitraum(wahl.value, von.value, bis.value);
            const k = berechnen(daten(), z, pruefer.value);
            try {
                const blob = baueAsaXlsx(k);
                const name = 'ASiC-ASA-Bericht_' + z.von + '_bis_' + z.bis + (k.pruefer ? '_' + k.pruefer.replace(/[^A-Za-z0-9äöüÄÖÜß-]+/g, '-') : '') + '.xlsx';
                const wie = await teilenOderLaden(blob, name, 'ASA-Bericht ' + z.titel);
                melde('Excel-Datei erstellt' + (wie === 'heruntergeladen' ? ' und heruntergeladen' : '') + ': ' + name, 'ok');
            } catch (err) {
                console.error('ASA-Excel fehlgeschlagen:', err);
                melde('Excel-Datei nicht erstellt: ' + (err && err.message ? err.message : 'unbekannter Fehler'), 'error');
            }
        });

        // Nur Administratoren (mit Anmeldung); ohne Anmeldung auf dem Server alle
        (async () => {
            const s = window.asicAnmeldung ? await window.asicAnmeldung : null;
            bereich.hidden = !!(s && s.aktiv && !(s.benutzer && s.benutzer.rolle === 'admin'));
        })();
    }

    // für Tests
    window.asaBericht = { zeitraum, berechnen, baueAsaPdf, baueAsaXlsx };
    document.addEventListener('DOMContentLoaded', init);
})();
