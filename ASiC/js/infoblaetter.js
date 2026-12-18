// ===== Infoblätter (ab Ausgabestand 1.55-41 / 1.60-13) =====
// Administratoren legen unter Einstellungen PDF-Infoblätter ab und ordnen
// sie Prüfpunkten zu (Server: infoblaetter.php). Ist in der Begehung zu
// einem dieser Prüfpunkte eine Maßnahme offen (Status nicht „Erledigt“),
// zeigt das Export-Menü den Knopf „📎 Infoblätter senden“. Die passenden
// Blätter gehen dann getrennt vom Begehungsbericht raus – auf Wunsch zu einem
// PDF mit Deckblatt zusammengefasst (js/pdflib/pdf-lib.min.js, wird erst bei
// Bedarf geladen).
//
// Die Liste liegt als Kopie im Browser-Speicher, die PDFs in IndexedDB
// (Datenbank „asic-infoblaetter“) – so klappt das Senden auch bei schwachem
// Netz im Markt. Ändert ein Administrator ein Blatt, merkt die App das an der
// Prüfsumme und lädt es neu.
//
// Voraussetzung: js/app.js (nasFetch, showToast, escapeHtml, state …).
// Muss auf JEDER Seite eingebunden sein, die js/app.js lädt.

const IB_LISTE_KEY = 'asicInfoblaetter';
const IB_ZUSAMMEN_KEY = 'asicInfoblaetterZusammen';
const IB_WARN_MB = 15;   // ab hier Hinweis: Mail evtl. zu groß

// ---------------------------------------------------------------- Liste

function ibListeAusSpeicher() {
    try {
        const d = JSON.parse(localStorage.getItem(IB_LISTE_KEY) || 'null');
        if (d && Array.isArray(d.blaetter)) return d;
    } catch (e) { /* leer */ }
    return { blaetter: [], stand: '', zeit: '', maxMB: 5 };
}

function ibListeMerken(blaetter, stand, maxMB) {
    const d = { blaetter: Array.isArray(blaetter) ? blaetter : [], stand: stand || '', zeit: new Date().toISOString(), maxMB: maxMB || 5 };
    try { localStorage.setItem(IB_LISTE_KEY, JSON.stringify(d)); } catch (e) { /* Speicher voll */ }
    return d;
}

function ibServerDa() {
    return typeof serverFunktionenVerfuegbar === 'function' && serverFunktionenVerfuegbar()
        && typeof nasFetch === 'function';
}

// still = true: keine Anmelde-Rückfrage, Fehler nur als Rückgabe
async function ibListeVomServer(still) {
    if (!ibServerDa()) throw new Error('Kein Server eingerichtet (Einstellungen).');
    const res = await nasFetch('infoblaetter.php', 'aktion=liste', { cache: 'no-store' },
        undefined, undefined, still ? 'anmeldung' : undefined);
    let j = null;
    try { j = await res.json(); } catch (e) { /* kein JSON */ }
    if (res.status === 404 && !j) throw new Error('infoblaetter.php fehlt auf dem Server (Update einspielen).');
    if (!res.ok || !j || !j.ok) throw new Error((j && j.message) || ('Infoblätter nicht abrufbar (HTTP ' + res.status + ').'));
    return ibListeMerken(j.blaetter, j.stand, j.maxMB);
}

// ---------------------------------------------------------------- Dateien (IndexedDB)

function ibDb() {
    return new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') { reject(new Error('kein IndexedDB')); return; }
        const req = indexedDB.open('asic-infoblaetter', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('dateien', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        setTimeout(() => reject(new Error('Gerätespeicher antwortet nicht')), 5000);
    });
}

async function ibDbAktion(aktion, wert) {
    const db = await ibDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('dateien', aktion === 'lesen' || aktion === 'alle' ? 'readonly' : 'readwrite');
        const st = tx.objectStore('dateien');
        const req = aktion === 'lesen' ? st.get(wert)
            : aktion === 'alle' ? st.getAllKeys()
            : aktion === 'schreiben' ? st.put(wert)
            : st.delete(wert);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

// PDF eines Infoblatts holen: aus dem Gerätespeicher, sonst vom Server
async function ibDateiHolen(b) {
    try {
        const gespeichert = await ibDbAktion('lesen', b.id);
        if (gespeichert && gespeichert.sha256 === b.sha256 && gespeichert.blob) return gespeichert.blob;
    } catch (e) { /* weiter mit dem Server */ }
    if (!ibServerDa()) throw new Error('„' + b.titel + '“ liegt nicht auf diesem Gerät, und es ist kein Server erreichbar.');
    const res = await nasFetch('infoblaetter.php', 'aktion=datei&id=' + encodeURIComponent(b.id), { cache: 'no-store' });
    if (!res.ok) {
        let j = null;
        try { j = await res.json(); } catch (e) { /* PDF oder leer */ }
        throw new Error('„' + b.titel + '“: ' + ((j && j.message) || ('nicht abrufbar (HTTP ' + res.status + ')')));
    }
    const blob = new Blob([await res.arrayBuffer()], { type: 'application/pdf' });
    try { await ibDbAktion('schreiben', { id: b.id, sha256: b.sha256, blob }); } catch (e) { /* ohne Zwischenspeicher weiter */ }
    return blob;
}

// Im Hintergrund: fehlende/geänderte Blätter auf das Gerät holen, gelöschte entfernen
let ibVorladenLaeuft = false;
async function ibVorladen(liste) {
    if (ibVorladenLaeuft || navigator.onLine === false || !ibServerDa()) return;
    ibVorladenLaeuft = true;
    try {
        const ids = new Set(liste.blaetter.map(b => b.id));
        const vorhanden = await ibDbAktion('alle').catch(() => []);
        for (const id of vorhanden || []) {
            if (!ids.has(id)) await ibDbAktion('loeschen', id).catch(() => {});
        }
        for (const b of liste.blaetter) {
            const g = await ibDbAktion('lesen', b.id).catch(() => null);
            if (g && g.sha256 === b.sha256) continue;
            try { await ibDateiHolen(b); } catch (e) { break; }   // Netz weg: später
        }
    } catch (e) { /* nächster Versuch beim nächsten Seitenaufruf */ }
    ibVorladenLaeuft = false;
}

// ---------------------------------------------------------------- Passende Blätter

function ibOffeneMassnahmen() {
    const m = (typeof state !== 'undefined' && state && Array.isArray(state.measures)) ? state.measures : [];
    return m.filter(x => x && x.itemId && x.status !== 'erledigt');
}

function ibFrageKurz(itemId) {
    const f = typeof findItemById === 'function' ? findItemById(itemId) : null;
    const t = f && f.item ? String(f.item.text || '') : '';
    return t.length > 90 ? t.slice(0, 87).replace(/\s+\S*$/, '') + ' …' : t;
}

// [{ blatt, punkte: ['4.3', …] }] – nur Blätter mit mindestens einer offenen Maßnahme
function ibPassende(liste) {
    const offen = new Set(ibOffeneMassnahmen().map(m => m.itemId));
    const sortNr = (a, b) => String(a).localeCompare(String(b), 'de', { numeric: true });
    return (liste || ibListeAusSpeicher()).blaetter
        .map(b => ({ blatt: b, punkte: (b.fragen || []).filter(f => offen.has(f)).sort(sortNr) }))
        .filter(x => x.punkte.length > 0)
        .sort((a, b) => sortNr(a.punkte[0], b.punkte[0]) || a.blatt.titel.localeCompare(b.blatt.titel, 'de'));
}

function ibGroesseText(bytes) {
    const mb = (bytes || 0) / 1048576;
    return mb >= 1 ? mb.toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' MB'
        : Math.max(1, Math.round((bytes || 0) / 1024)) + ' KB';
}

// ---------------------------------------------------------------- Export-Menü

function ibMenueKnopfAktualisieren() {
    const knopf = document.querySelector('#export-menu-panel [data-action="infoblaetter"]');
    if (!knopf) return;
    const n = ibPassende().length;
    knopf.hidden = n === 0;
    knopf.textContent = '📎 Infoblätter senden (' + n + ')';
}

function ibMenueEinrichten() {
    const panel = document.getElementById('export-menu-panel');
    if (!panel || panel.querySelector('[data-action="infoblaetter"]')) return;
    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.className = 'menu-item ib-menu-item';
    knopf.dataset.action = 'infoblaetter';
    knopf.hidden = true;
    knopf.title = 'Infoblätter zu den offenen Maßnahmen getrennt vom Bericht senden';
    const mail = panel.querySelector('[data-action="mail"]');
    if (mail && mail.parentNode) mail.parentNode.insertBefore(knopf, mail.nextSibling);
    else panel.appendChild(knopf);
    knopf.addEventListener('click', e => {
        e.stopPropagation();
        panel.classList.remove('open');
        ibSendenDialog();
    });
    // beim Öffnen des Menüs neu zählen (Maßnahmen können sich geändert haben)
    const toggle = document.getElementById('export-menu-toggle');
    if (toggle) toggle.addEventListener('click', ibMenueKnopfAktualisieren, true);
    ibMenueKnopfAktualisieren();
}

// ---------------------------------------------------------------- Versand

function ibMailBetreff() {
    const markt = (state.companyInfo && state.companyInfo.marktnummer) || '-';
    return 'Infoblätter zur Begehung Markt ' + markt;
}

function ibMailText(auswahl) {
    const c = state.companyInfo || {};
    const markt = c.marktnummer || '-';
    const datum = c.datum && typeof formatDatumDe === 'function' ? ' vom ' + formatDatumDe(c.datum) : '';
    const pruefer = c.pruefername ? c.pruefername + '\n' : '';
    const zeilen = auswahl.map(x => '– ' + x.blatt.titel + ' (zu Prüfpunkt ' + x.punkte.join(', ') + ')').join('\n');
    return 'Sehr geehrte Damen und Herren,\n\nzu den offenen Maßnahmen aus der Arbeitssicherheitsbegehung' + datum
        + ' im Markt ' + markt + ' erhalten Sie anbei folgende Infoblätter zur Unterstützung bei der Umsetzung:\n\n'
        + zeilen + '\n\nMit freundlichen Grüßen\n' + pruefer + 'Fachkraft für Arbeitssicherheit (SiFa)';
}

function ibDateiname(teil) {
    const c = state.companyInfo || {};
    const markt = String(c.marktnummer || 'Markt').replace(/[^A-Za-z0-9-]+/g, '-');
    const datum = /^\d{4}-\d{2}-\d{2}$/.test(String(c.datum || '')) ? c.datum : new Date().toISOString().slice(0, 10);
    return 'Infoblaetter_' + markt + '_' + datum + (teil ? '_' + teil : '') + '.pdf';
}

function ibSauberName(titel) {
    return String(titel || 'Infoblatt').replace(/[ÄÖÜäöüß]/g, z => ({ Ä: 'Ae', Ö: 'Oe', Ü: 'Ue', ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' }[z]))
        .replace(/[^A-Za-z0-9._ -]+/g, '').replace(/\s+/g, '_').slice(0, 60) || 'Infoblatt';
}

let ibPdfLibLaden = null;
function ibPdfLib() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (ibPdfLibLaden) return ibPdfLibLaden;
    ibPdfLibLaden = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        const v = (document.querySelector('script[src*="js/app.js"]') || {}).src;
        const ver = v ? (new URL(v, location.href).searchParams.get('v') || '') : '';
        s.src = 'js/pdflib/pdf-lib.min.js' + (ver ? '?v=' + encodeURIComponent(ver) : '');
        s.onload = () => window.PDFLib ? resolve(window.PDFLib) : reject(new Error('pdf-lib nicht verfügbar'));
        s.onerror = () => { ibPdfLibLaden = null; reject(new Error('js/pdflib/pdf-lib.min.js konnte nicht geladen werden')); };
        document.head.appendChild(s);
    });
    return ibPdfLibLaden;
}

// Deckblatt mit jsPDF (gleiches Design wie die Berichte)
function ibDeckblatt(auswahl) {
    if (!window.jspdf || !window.jspdf.jsPDF) return null;
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const c = state.companyInfo || {};
    const breite = doc.internal.pageSize.getWidth();
    const rand = 18;
    doc.setFillColor(204, 7, 30);
    doc.rect(0, 0, breite, 38, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont(undefined, 'bold');
    doc.setFontSize(20);
    doc.text('Infoblätter zur Begehung', rand, 20);
    doc.setFont(undefined, 'normal');
    doc.setFontSize(10.5);
    doc.text('ASiC Handel – Arbeitssicherheit im Markt', rand, 29);

    let y = 52;
    doc.setTextColor(28, 34, 38);
    const zeile = (label, wert) => {
        if (!wert) return;
        doc.setFont(undefined, 'bold'); doc.setFontSize(10);
        doc.text(label, rand, y);
        doc.setFont(undefined, 'normal');
        const l = doc.splitTextToSize(String(wert), breite - rand * 2 - 42);
        doc.text(l, rand + 42, y);
        y += Math.max(6.5, l.length * 5 + 1.5);
    };
    zeile('Markt', c.marktnummer || '-');
    zeile('Anschrift', [c.strasse, c.plzOrt].filter(Boolean).join(', '));
    zeile('Begehung vom', c.datum && typeof formatDatumDe === 'function' ? formatDatumDe(c.datum) : c.datum);
    zeile('Erstellt von', c.pruefername);

    y += 6;
    doc.setFont(undefined, 'bold'); doc.setFontSize(12);
    doc.text('Enthaltene Infoblätter', rand, y);
    y += 3;
    doc.setDrawColor(220); doc.line(rand, y, breite - rand, y);
    y += 7;
    auswahl.forEach((x, i) => {
        doc.setFont(undefined, 'bold'); doc.setFontSize(10.5);
        const titel = doc.splitTextToSize((i + 1) + '.  ' + x.blatt.titel, breite - rand * 2);
        if (y + titel.length * 5 + 12 > 280) { doc.addPage(); y = 20; }
        doc.text(titel, rand, y);
        y += titel.length * 5;
        doc.setFont(undefined, 'normal'); doc.setFontSize(9);
        doc.setTextColor(90, 100, 110);
        x.punkte.forEach(p => {
            const l = doc.splitTextToSize('zur Maßnahme ' + p + ': ' + ibFrageKurz(p), breite - rand * 2 - 6);
            if (y + l.length * 4.2 > 285) { doc.addPage(); y = 20; }
            doc.text(l, rand + 6, y);
            y += l.length * 4.2 + 0.8;
        });
        doc.setTextColor(28, 34, 38);
        y += 4;
    });
    doc.setFontSize(8.5);
    doc.setTextColor(124, 135, 144);
    doc.text('Die Infoblätter folgen auf den nächsten Seiten.', rand, 287);
    return doc.output('arraybuffer');
}

// Ein PDF aus Deckblatt und allen Blättern; Blätter, die sich nicht
// einbinden lassen (z. B. verschlüsselt), kommen als eigene Datei zurück.
async function ibZusammenfassen(auswahl, dateien) {
    const PDFLib = await ibPdfLib();
    const ziel = await PDFLib.PDFDocument.create();
    ziel.setTitle(ibMailBetreff());
    ziel.setCreator('ASiC Handel');
    const deck = ibDeckblatt(auswahl);
    if (deck) {
        const d = await PDFLib.PDFDocument.load(deck);
        (await ziel.copyPages(d, d.getPageIndices())).forEach(p => ziel.addPage(p));
    }
    const einzeln = [];
    for (let i = 0; i < auswahl.length; i++) {
        try {
            const quelle = await PDFLib.PDFDocument.load(await dateien[i].arrayBuffer(), { ignoreEncryption: true });
            (await ziel.copyPages(quelle, quelle.getPageIndices())).forEach(p => ziel.addPage(p));
        } catch (e) {
            console.warn('Infoblatt nicht einbindbar:', auswahl[i].blatt.titel, e);
            einzeln.push(i);
        }
    }
    const bytes = await ziel.save();
    return { blob: new Blob([bytes], { type: 'application/pdf' }), einzeln };
}

// Dateien teilen / ablegen. Liefert 'ok' | 'abbruch' | 'geste' (Teilen braucht erneutes Antippen)
async function ibAusgeben(files) {
    const betreff = ibMailBetreff();
    const text = ibMailText(ibAusgabeAuswahl);
    // Android-App (ab 1.55-41 / 1.60-14): Teilen-Menü mit Anhang, Betreff, Text und Markt-E-Mail
    if (typeof laeuftAufAndroid === 'function' && laeuftAufAndroid()) {
        await androidTeilen(files.map(f => ({ blob: f, name: f.name })), betreff, text,
            typeof marktMail === 'function' ? marktMail(state.companyInfo && state.companyInfo.marktnummer) : '');
        showToast('Outlook im Teilen-Menü wählen');
        return 'ok';
    }
    if (typeof laeuftInTauri === 'function' && laeuftInTauri()) {
        let letzter = null;
        for (let i = 0; i < files.length; i++) {
            letzter = await tauriDateiAblegen(files[i], files[i].name, i === files.length - 1);
        }
        setTimeout(() => oeffneMailLink(mailtoMitMarkt(betreff, text)), letzter ? 800 : 0);
        showToast(files.length === 1 ? 'Infoblatt im Explorer markiert (Downloads\\ASiC Handel) – in die Mail ziehen'
            : files.length + ' Dateien unter Downloads\\ASiC Handel – in die Mail ziehen');
        return 'ok';
    }
    if (navigator.canShare && navigator.canShare({ files })) {
        try {
            await navigator.share({ files, title: betreff, text: teilenText(betreff, text) });
            showToast(files.length === 1 ? 'Infoblätter geteilt' : files.length + ' Dateien geteilt');
            return 'ok';
        } catch (err) {
            if (err && err.name === 'AbortError') return 'abbruch';
            if (err && err.name === 'NotAllowedError') return 'geste';
            console.error('Teilen fehlgeschlagen, falle auf Download zurück:', err);
        }
    }
    files.forEach((f, i) => setTimeout(() => dateiHerunterladen(f, f.name), i * 400));
    showToast(files.length === 1 ? 'Infoblätter heruntergeladen' : files.length + ' Dateien heruntergeladen');
    return 'ok';
}
let ibAusgabeAuswahl = [];

async function ibDateienBauen(auswahl, zusammen, melde) {
    const dateien = [];
    for (let i = 0; i < auswahl.length; i++) {
        melde('Lade Infoblatt ' + (i + 1) + ' von ' + auswahl.length + ' …');
        dateien.push(await ibDateiHolen(auswahl[i].blatt));
    }
    const files = [];
    if (zusammen) {
        melde('Fasse zu einem PDF zusammen …');
        const erg = await ibZusammenfassen(auswahl, dateien);
        files.push(new File([erg.blob], ibDateiname(''), { type: 'application/pdf' }));
        erg.einzeln.forEach(i => files.push(new File([dateien[i]], ibSauberName(auswahl[i].blatt.titel) + '.pdf', { type: 'application/pdf' })));
        if (erg.einzeln.length) showToast(erg.einzeln.length + ' Infoblatt/-blätter ließen sich nicht einbinden und gehen als eigene Datei mit.', 'hinweis');
    } else {
        auswahl.forEach((x, i) => files.push(new File([dateien[i]], ibSauberName(x.blatt.titel) + '.pdf', { type: 'application/pdf' })));
    }
    return files;
}

function ibSendenDialog() {
    const passende = ibPassende();
    if (!passende.length) { showToast('Zu den offenen Maßnahmen gibt es keine Infoblätter.', 'hinweis'); return; }
    let zusammen = true;
    try { zusammen = localStorage.getItem(IB_ZUSAMMEN_KEY) !== '0'; } catch (e) { /* Vorgabe */ }

    const overlay = document.createElement('div');
    overlay.className = 'srv-overlay';
    overlay.innerHTML = `
        <div class="srv-box" role="dialog" aria-modal="true" aria-labelledby="ib-d-titel">
            <div class="srv-kopf"><div><h2 class="srv-titel" id="ib-d-titel">Infoblätter senden</h2>
            <p class="srv-sub">Passend zu den offenen Maßnahmen – getrennt vom Begehungsbericht.</p></div>
            <button type="button" class="srv-x" aria-label="Schließen">×</button></div>
            <div class="srv-inhalt">
                <ul class="ib-liste">${passende.map((x, i) => `
                    <li><label class="ib-wahl"><input type="checkbox" data-i="${i}" checked>
                        <span><span class="ib-wahl-titel">${escapeHtml(x.blatt.titel)}</span>
                        <span class="ib-wahl-grund">zur Maßnahme ${escapeHtml(x.punkte.join(', '))} · ${escapeHtml(ibGroesseText(x.blatt.groesse))}</span></span>
                    </label></li>`).join('')}
                </ul>
                <label class="ib-wahl" style="margin-top:12px"><input type="checkbox" data-zusammen ${zusammen ? 'checked' : ''}>
                    <span><span class="ib-wahl-titel">Zu einem PDF zusammenfassen</span>
                    <span class="ib-wahl-grund">mit Deckblatt (Markt, Datum, welches Blatt zu welcher Maßnahme) – eine Datei lässt sich zuverlässiger mailen</span></span>
                </label>
                <p class="ib-summe" aria-live="polite"></p>
                <div class="srv-aktionen srv-aktionen-spalte">
                    <button type="button" class="btn btn-primary" data-los></button>
                    <button type="button" class="btn btn-secondary" data-abbruch>Abbrechen</button>
                </div>
            </div>
        </div>`;
    document.body.appendChild(overlay);
    document.documentElement.classList.add('srv-offen');

    const los = overlay.querySelector('[data-los]');
    const summe = overlay.querySelector('.ib-summe');
    const tauri = typeof laeuftInTauri === 'function' && laeuftInTauri();
    const teilenMoeglich = !!navigator.canShare;
    const losText = tauri ? '✉️ Mail mit Infoblättern vorbereiten' : teilenMoeglich ? '📤 Teilen (z. B. Outlook)' : '⬇️ Herunterladen';
    let bereit = null;   // fertig gebaute Dateien, falls Teilen ein neues Antippen braucht
    let beschaeftigt = false;

    const auswahl = () => passende.filter((x, i) => overlay.querySelector(`[data-i="${i}"]`).checked);
    function aktualisieren() {
        bereit = null;
        const a = auswahl();
        const bytes = a.reduce((s, x) => s + (x.blatt.groesse || 0), 0);
        summe.textContent = a.length ? a.length + (a.length === 1 ? ' Infoblatt' : ' Infoblätter') + ', zusammen etwa ' + ibGroesseText(bytes)
            + (bytes > IB_WARN_MB * 1048576 ? ' – das kann für eine Mail zu groß sein. Ggf. in zwei Mails aufteilen.' : '')
            : 'Bitte mindestens ein Infoblatt auswählen.';
        summe.classList.toggle('warnung', !a.length || bytes > IB_WARN_MB * 1048576);
        los.disabled = !a.length;
        los.textContent = losText;
    }
    overlay.querySelectorAll('input[type="checkbox"]').forEach(c => c.addEventListener('change', aktualisieren));
    aktualisieren();

    const ende = () => {
        overlay.remove();
        document.documentElement.classList.remove('srv-offen');
        document.removeEventListener('keydown', taste);
    };
    function taste(e) { if (e.key === 'Escape' && !beschaeftigt) ende(); }
    document.addEventListener('keydown', taste);
    overlay.querySelector('.srv-x').addEventListener('click', () => { if (!beschaeftigt) ende(); });
    overlay.querySelector('[data-abbruch]').addEventListener('click', () => { if (!beschaeftigt) ende(); });

    los.addEventListener('click', async () => {
        if (beschaeftigt) return;
        const a = auswahl();
        if (!a.length) return;
        const z = overlay.querySelector('[data-zusammen]').checked;
        try { localStorage.setItem(IB_ZUSAMMEN_KEY, z ? '1' : '0'); } catch (e) { /* egal */ }
        beschaeftigt = true;
        los.disabled = true;
        try {
            const files = bereit || await ibDateienBauen(a, z, t => { los.textContent = t; });
            ibAusgabeAuswahl = a;
            const r = await ibAusgeben(files);
            if (r === 'geste') {
                // Safari verlangt fürs Teilen ein frisches Antippen
                bereit = files;
                los.textContent = '📤 Jetzt teilen';
                los.disabled = false;
                beschaeftigt = false;
                return;
            }
            beschaeftigt = false;
            ende();
        } catch (err) {
            console.error('Infoblätter senden fehlgeschlagen:', err);
            showToast('Infoblätter: ' + (err && err.message ? err.message : 'unbekannter Fehler'), 'error');
            beschaeftigt = false;
            los.disabled = false;
            los.textContent = losText;
        }
    });
}

// ---------------------------------------------------------------- Start (Seiten mit Export-Menü)

document.addEventListener('DOMContentLoaded', () => {
    if (!document.getElementById('export-menu-panel')) return;
    ibMenueEinrichten();
    // Liste im Hintergrund auffrischen (still, ohne Anmelde-Rückfrage)
    if (navigator.onLine !== false && ibServerDa()) {
        setTimeout(async () => {
            try {
                const d = await ibListeVomServer(true);
                ibMenueKnopfAktualisieren();
                ibVorladen(d);
            } catch (e) { /* Kopie auf dem Gerät reicht */ }
        }, 1500);
    }
});

// ==========================================================================
// Einstellungen: Infoblätter pflegen (Abschnitt #infoblaetter)
// ==========================================================================

async function initInfoblaetterEinstellungen() {
    const bereich = document.getElementById('infoblaetter');
    if (!bereich) return;
    const listeEl = document.getElementById('ib-liste');
    const status = document.getElementById('ib-status');
    const info = document.getElementById('ib-info');
    const admin = document.getElementById('ib-admin');
    const form = document.getElementById('ib-form');
    const dateiFeld = document.getElementById('ib-datei');
    const titelFeld = document.getElementById('ib-titel');
    const fragenEl = document.getElementById('ib-fragen');
    const sucheFeld = document.getElementById('ib-suche');
    const auswahlInfo = document.getElementById('ib-auswahl-info');
    let darfAendern = false;
    let bearbeitet = null;   // Infoblatt oder null (neu)

    function melde(text, art) {
        status.textContent = text || '';
        status.className = 's-status' + (art ? ' ' + art : '');
    }

    function zeigeListe() {
        const d = ibListeAusSpeicher();
        info.textContent = d.blaetter.length
            ? d.blaetter.length + (d.blaetter.length === 1 ? ' Infoblatt' : ' Infoblätter') + ', zusammen '
              + ibGroesseText(d.blaetter.reduce((s, b) => s + (b.groesse || 0), 0))
              + (d.zeit ? ' · Stand auf diesem Gerät: ' + new Date(d.zeit).toLocaleString('de-DE', { dateStyle: 'short', timeStyle: 'short' }) : '')
            : 'Noch keine Infoblätter hinterlegt.';
        listeEl.innerHTML = d.blaetter.map(b => `
            <li class="ib-eintrag">
                <div class="ib-eintrag-text">
                    <div class="ib-eintrag-titel">${escapeHtml(b.titel)}</div>
                    <span class="ib-eintrag-info">${escapeHtml(b.name)} · ${escapeHtml(ibGroesseText(b.groesse))}${b.zeit ? ' · ' + escapeHtml(new Date(b.zeit).toLocaleDateString('de-DE')) : ''}${b.von ? ' · ' + escapeHtml(b.von) : ''}</span>
                    <span class="ib-eintrag-info">${b.fragen && b.fragen.length ? 'Prüfpunkte: ' + escapeHtml(b.fragen.join(', ')) : '⚠️ keinem Prüfpunkt zugeordnet – wird nie angeboten'}</span>
                </div>
                <div class="ib-eintrag-knoepfe">
                    <button type="button" class="btn btn-secondary btn-small" data-ansehen="${escapeHtml(b.id)}">Ansehen</button>
                    ${darfAendern ? `<button type="button" class="btn btn-secondary btn-small" data-bearbeiten="${escapeHtml(b.id)}">Bearbeiten</button>
                    <button type="button" class="btn btn-secondary btn-small" data-loeschen="${escapeHtml(b.id)}">Löschen</button>` : ''}
                </div>
            </li>`).join('');
    }

    async function laden(still) {
        if (!ibServerDa()) { if (!still) melde('Kein Server eingerichtet – Infoblätter liegen auf dem Server.', 'error'); return; }
        if (!still) melde('Wird geladen …');
        try {
            const d = await ibListeVomServer(!!still);
            zeigeListe();
            if (!still) melde('Liste aktualisiert: ' + d.blaetter.length + (d.blaetter.length === 1 ? ' Infoblatt.' : ' Infoblätter.'), 'ok');
            ibVorladen(d);
        } catch (e) {
            if (!still) melde(e.message || 'Infoblätter nicht abrufbar.', 'error');
        }
    }

    async function senden(daten, meldung) {
        let res, j = null;
        try {
            res = await nasFetch('infoblaetter.php', '', {
                method: 'POST', cache: 'no-store',
                headers: { 'Content-Type': 'application/json', 'X-ASiC': '1' },
                body: JSON.stringify(daten)
            });
            j = await res.json().catch(() => null);
        } catch (e) {
            melde('Nicht gespeichert: ' + (e.message || 'keine Verbindung zum Server.'), 'error');
            return null;
        }
        if (!res.ok || !j || !j.ok) {
            melde('Nicht gespeichert: ' + ((j && j.message) || (res.status === 413 ? 'Datei zu groß für den Server.' : 'HTTP ' + res.status)), 'error');
            return null;
        }
        ibListeMerken(j.blaetter, j.stand, ibListeAusSpeicher().maxMB);
        zeigeListe();
        melde(meldung, 'ok');
        if (j.verschluesselt) setTimeout(() => melde(meldung + ' Hinweis: Das PDF ist geschützt (verschlüsselt) – beim Zusammenfassen geht es ggf. als eigene Datei mit.', 'ok'), 50);
        return j;
    }

    // Fragenauswahl aus dem aktuellen Prüfkatalog
    function fragenBauen(gewaehlt) {
        const set = new Set(gewaehlt || []);
        fragenEl.innerHTML = AUDIT_CATEGORIES.map(k => {
            const punkte = k.items.filter(i => !i.frei);
            if (!punkte.length) return '';
            return `<fieldset><legend>${escapeHtml(k.name)}</legend>${punkte.map(i => `
                <label class="ib-frage" data-suche="${escapeHtml((i.id + ' ' + i.text + ' ' + k.name).toLowerCase())}">
                    <input type="checkbox" value="${escapeHtml(i.id)}" ${set.has(i.id) ? 'checked' : ''}>
                    <span><b>${escapeHtml(i.id)}</b> ${escapeHtml(i.text)}</span></label>`).join('')}</fieldset>`;
        }).join('');
        // Zuordnungen zu Prüfpunkten, die es nicht mehr gibt, bleiben erhalten
        const unbekannt = [...set].filter(id => !fragenEl.querySelector(`input[value="${CSS.escape(id)}"]`));
        if (unbekannt.length) {
            fragenEl.insertAdjacentHTML('beforeend', `<fieldset><legend>Nicht mehr im Prüfkatalog</legend>${unbekannt.map(id => `
                <label class="ib-frage" data-suche="${escapeHtml(id)}"><input type="checkbox" value="${escapeHtml(id)}" checked><span><b>${escapeHtml(id)}</b> (entfallen)</span></label>`).join('')}</fieldset>`);
        }
        auswahlZeigen();
    }
    function gewaehlteFragen() {
        return [...fragenEl.querySelectorAll('input:checked')].map(c => c.value);
    }
    function auswahlZeigen() {
        const g = gewaehlteFragen();
        auswahlInfo.textContent = g.length ? 'Zugeordnet: ' + g.join(', ') : 'Noch kein Prüfpunkt gewählt.';
    }
    fragenEl.addEventListener('change', auswahlZeigen);
    sucheFeld.addEventListener('input', () => {
        const q = sucheFeld.value.trim().toLowerCase();
        fragenEl.querySelectorAll('.ib-frage').forEach(l => { l.hidden = !!q && l.dataset.suche.indexOf(q) === -1; });
        fragenEl.querySelectorAll('fieldset').forEach(f => { f.hidden = !!q && !f.querySelector('.ib-frage:not([hidden])'); });
    });

    function formOeffnen(b) {
        bearbeitet = b || null;
        document.getElementById('ib-form-titel').textContent = b ? 'Infoblatt bearbeiten' : 'Infoblatt hinzufügen';
        document.getElementById('ib-datei-label').textContent = b ? 'PDF ersetzen (optional)' : 'PDF-Datei';
        document.getElementById('ib-datei-hinweis').textContent = 'Nur PDF, höchstens ' + (ibListeAusSpeicher().maxMB || 5) + ' MB.'
            + (b ? ' Aktuell: ' + b.name + ' (' + ibGroesseText(b.groesse) + ').' : '');
        titelFeld.value = b ? b.titel : '';
        dateiFeld.value = '';
        sucheFeld.value = '';
        fragenBauen(b ? b.fragen : []);
        form.hidden = false;
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        titelFeld.focus();
    }
    function formZu() { form.hidden = true; bearbeitet = null; }

    dateiFeld.addEventListener('change', () => {
        const f = dateiFeld.files && dateiFeld.files[0];
        if (f && !titelFeld.value.trim()) titelFeld.value = f.name.replace(/\.pdf$/i, '').replace(/[_]+/g, ' ').trim();
    });

    form.addEventListener('submit', async e => {
        e.preventDefault();
        const titel = titelFeld.value.trim();
        const fragen = gewaehlteFragen();
        const f = dateiFeld.files && dateiFeld.files[0];
        if (!titel) { melde('Bitte einen Titel eingeben.', 'error'); titelFeld.focus(); return; }
        if (!bearbeitet && !f) { melde('Bitte eine PDF-Datei auswählen.', 'error'); return; }
        if (!fragen.length && !confirm('Kein Prüfpunkt gewählt – das Infoblatt wird dann beim Export nie angeboten. Trotzdem speichern?')) return;
        let daten;
        if (f) {
            const maxMB = ibListeAusSpeicher().maxMB || 5;
            if (f.size > maxMB * 1048576) { melde('Die Datei ist zu groß (' + ibGroesseText(f.size) + ', höchstens ' + maxMB + ' MB).', 'error'); return; }
            const kopf = new Uint8Array(await f.slice(0, 1024).arrayBuffer());
            if (new TextDecoder('latin1').decode(kopf).indexOf('%PDF-') === -1) { melde('Das ist keine PDF-Datei.', 'error'); return; }
            melde('Wird hochgeladen …');
            daten = { aktion: 'hochladen', titel, fragen, name: f.name, pdf: await blobAlsBase64(f) };
            if (bearbeitet) daten.id = bearbeitet.id;
        } else {
            melde('Wird gespeichert …');
            daten = { aktion: 'aendern', id: bearbeitet.id, titel, fragen };
        }
        const j = await senden(daten, bearbeitet ? 'Infoblatt „' + titel + '“ gespeichert.' : 'Infoblatt „' + titel + '“ hinzugefügt.');
        if (j) { formZu(); ibVorladen(ibListeAusSpeicher()); }
    });
    document.getElementById('ib-abbrechen').addEventListener('click', formZu);
    document.getElementById('btn-ib-neu').addEventListener('click', () => formOeffnen(null));
    document.getElementById('btn-ib-laden').addEventListener('click', () => laden(false));

    listeEl.addEventListener('click', async e => {
        const knopf = e.target.closest('button');
        if (!knopf) return;
        const d = ibListeAusSpeicher();
        const id = knopf.dataset.ansehen || knopf.dataset.bearbeiten || knopf.dataset.loeschen;
        const b = d.blaetter.find(x => x.id === id);
        if (!b) return;
        if (knopf.dataset.ansehen) {
            // Fenster sofort öffnen (sonst blockiert Safari es nach dem Laden)
            const fenster = (typeof laeuftInTauri === 'function' && laeuftInTauri()) ? null : window.open('', '_blank');
            try {
                melde('Wird geladen …');
                const blob = await ibDateiHolen(b);
                melde('');
                if (fenster) fenster.location.href = URL.createObjectURL(blob);
                else dateiHerunterladen(blob, ibSauberName(b.titel) + '.pdf');
            } catch (err) {
                if (fenster) fenster.close();
                melde(err.message || 'Nicht abrufbar.', 'error');
            }
        } else if (knopf.dataset.bearbeiten) {
            formOeffnen(b);
        } else if (knopf.dataset.loeschen) {
            if (!confirm('Infoblatt „' + b.titel + '“ wirklich löschen? Es wird dann nirgends mehr angeboten.')) return;
            melde('Wird gelöscht …');
            await senden({ aktion: 'loeschen', id: b.id }, 'Infoblatt „' + b.titel + '“ gelöscht.');
        }
    });

    zeigeListe();
    // Wer darf ändern? Wie bei der Marktliste: mit Anmeldung nur
    // Administratoren, ohne Anmeldung entscheidet der Server (Schlüssel).
    const s = window.asicAnmeldung ? await window.asicAnmeldung : null;
    darfAendern = ibServerDa() && !!(s && (s.aktiv ? (s.benutzer && s.benutzer.rolle === 'admin') : true));
    admin.hidden = !darfAendern;
    zeigeListe();
    if (navigator.onLine !== false && ibServerDa()) laden(true);
}

document.addEventListener('DOMContentLoaded', () => { initInfoblaetterEinstellungen(); });
