// ==========================================================================
// ASiC Handel — Einstellungen (Server-Adresse + Zugriffsschlüssel)
// ==========================================================================
// Ab Rev. 1.52 im Design der Hilfe-Seite: Statuskacheln, Verbindungstest
// und Eintragen des Schlüssels (gespeicherter Wert wird nicht mehr angezeigt). Gespeichert wird weiterhin nur im
// localStorage dieses Geräts ('nasBaseUrl'); der Zugriffsschlüssel ab 1.54-16
// geschützt (siehe nasSchluesselSpeichern in app.js).
// ==========================================================================

function initSettingsPage() {
    const input = document.getElementById('nas-base-url');
    const keyInput = document.getElementById('nas-api-key');
    const status = document.getElementById('settings-status');
    const btnSave = document.getElementById('btn-save-settings');
    const btnReset = document.getElementById('btn-reset-settings');
    const btnTest = document.getElementById('btn-test-connection');
    const btnToggle = document.getElementById('btn-toggle-key');
    const keyHinterlegt = document.getElementById('key-hinterlegt');
    const keyHinterlegtText = document.getElementById('key-hinterlegt-text');
    const keyEingabe = document.getElementById('key-eingabe');
    const btnKeyAendern = document.getElementById('btn-key-aendern');
    const btnKeyEntfernen = document.getElementById('btn-key-entfernen');
    const btnKeyAbbrechen = document.getElementById('btn-key-abbrechen');

    // Ein gespeicherter Schluessel wird nie wieder ins Feld geladen oder
    // angezeigt (nur "hinterlegt · endet auf …1234"). Das Feld dient nur
    // zum Eintragen eines NEUEN Werts.
    let keyBearbeiten = false;

    if (!input) return;

    // Aktuelle Werte beim Laden anzeigen
    const nameInput = document.getElementById('geraet-name');
    input.value = getNasBaseUrl();
    keyInput.value = '';
    zeigeKeyZustand();
    // Ein noch als Text gespeicherter Schluessel wird hier umgestellt
    nasSchluesselHolen().then(() => { zeigeKeyZustand(); updateTiles(); }).catch(() => {});
    if (nameInput) nameInput.value = geraetName();
    updateTiles();
    setStatus('', '');

    function setTile(id, text, state) {
        const tile = document.getElementById(id);
        if (!tile) return;
        tile.classList.remove('is-ok', 'is-alert');
        if (state) tile.classList.add(state);
        const t = tile.querySelector('[data-st-text]');
        if (t) t.textContent = text;
    }

    function updateTiles() {
        const base = getNasBaseUrl();
        const info = nasSchluesselInfo();
        setTile('st-server', base ? base + (adresseSicher(base) ? '' : ' – nicht HTTPS, wird nicht verwendet') : 'gleiche Adresse wie die App', adresseSicher(base) ? '' : 'is-alert');
        setTile('st-key', info ? 'hinterlegt (' + info.laenge + ' Zeichen' + (info.art === 'gesperrt' ? ', geschützt)' : ', ungeschützt)') : 'nicht hinterlegt', '');
        setTile('st-version', typeof APP_REVISION !== 'undefined'
            ? 'Rev. ' + APP_REVISION + ' · Ausgabestand ' + appAusgabestand() + (typeof APP_REVISION_DATE !== 'undefined' ? ' · ' + formatDate(APP_REVISION_DATE) : '')
            : '–', '');
    }

    function keyVerbergen() {
        keyInput.type = 'password';
        btnToggle.setAttribute('aria-pressed', 'false');
        btnToggle.setAttribute('aria-label', 'Eingabe anzeigen');
    }

    function zeigeKeyZustand() {
        const info = nasSchluesselInfo();
        const hinterlegt = !!info && !keyBearbeiten;
        keyHinterlegt.hidden = !hinterlegt;
        keyEingabe.hidden = hinterlegt;
        btnKeyAbbrechen.hidden = !(info && keyBearbeiten);
        if (info) {
            keyHinterlegtText.textContent = '✓ Schlüssel hinterlegt'
                + (info.laenge > 8 && info.ende ? ' · endet auf\u00a0…' + info.ende : '')
                + (info.art === 'klartext' ? ' · noch nicht geschützt – wird beim Öffnen über HTTPS umgestellt' : '');
        }
        if (!keyBearbeiten) {
            keyInput.value = '';
            keyVerbergen();
        }
    }

    // Neu eingetragener Schluessel (Text) oder '' = gespeicherten verwenden
    function neuerKey() {
        return keyBearbeiten || !nasSchluesselInfo() ? keyInput.value : '';
    }

    // Schluessel fuer den Verbindungstest: neu eingetragener Wert (nur fuer
    // diesen Test, nicht gespeichert) oder der gespeicherte
    async function testSchluessel() {
        const neu = neuerKey();
        if (!neu) return nasSchluesselInfo() ? undefined : null;
        if (!kryptoSchluesselMoeglich()) {
            throw new Error('Der Zugriffsschlüssel lässt sich nur verwenden, wenn die App über HTTPS geöffnet ist.');
        }
        return { art: 'gesperrt', key: await nasSchluesselImportieren(neu) };
    }

    function setStatus(text, state) {
        status.textContent = text;
        status.classList.remove('is-ok', 'is-error');
        if (state) status.classList.add(state);
    }

    // Unterschied zwischen Eingabe und gespeichertem Stand anzeigen
    function markDirty() {
        const geaendert = input.value.trim() !== getNasBaseUrl() || keyInput.value !== ''
            || (nameInput && nameInput.value.trim() !== geraetName());
        setStatus(geaendert ? 'Noch nicht gespeichert.' : '', '');
    }
    input.addEventListener('input', markDirty);
    keyInput.addEventListener('input', markDirty);
    if (nameInput) nameInput.addEventListener('input', markDirty);

    btnToggle.addEventListener('click', () => {
        const zeigen = keyInput.type === 'password';
        keyInput.type = zeigen ? 'text' : 'password';
        btnToggle.setAttribute('aria-pressed', zeigen ? 'true' : 'false');
        btnToggle.setAttribute('aria-label', zeigen ? 'Eingabe verbergen' : 'Eingabe anzeigen');
    });

    btnKeyAendern.addEventListener('click', () => {
        keyBearbeiten = true;
        keyInput.value = '';
        zeigeKeyZustand();
        keyInput.focus();
    });

    btnKeyAbbrechen.addEventListener('click', () => {
        keyBearbeiten = false;
        zeigeKeyZustand();
        markDirty();
    });

    btnKeyEntfernen.addEventListener('click', async () => {
        const wahl = await zeigeHinweisFenster({
            titel: 'Zugriffsschlüssel entfernen',
            sub: 'Nur auf diesem Gerät',
            punkte: [
                'Der Zugriffsschlüssel wird auf diesem Gerät gelöscht.',
                'Das Team-Archiv ist danach erst wieder erreichbar, wenn der Schlüssel neu eingetragen ist.'
            ],
            knoepfe: [
                { w: 'ja', text: 'Entfernen', art: 'warn' },
                { w: '', text: 'Abbrechen' }
            ]
        });
        if (wahl !== 'ja') return;
        await nasSchluesselLoeschen();
        keyBearbeiten = false;
        zeigeKeyZustand();
        updateTiles();
        setTile('st-conn', 'noch nicht getestet', '');
        setStatus('Schlüssel entfernt.', '');
        showToast('Schlüssel entfernt');
    });

    btnSave.addEventListener('click', async () => {
        const value = input.value.trim().replace(/\/+$/, '');
        const key = neuerKey(); // bewusst nicht getrimmt, Schlüssel könnten führende/folgende Zeichen enthalten
        let ablage = null;
        if (!adresseSicher(value)) {
            setStatus('Nicht gespeichert: Die Server-Adresse muss mit https:// beginnen.', 'is-error');
            return;
        }
        try {
            if (value) {
                localStorage.setItem('nasBaseUrl', value);
            } else {
                localStorage.removeItem('nasBaseUrl');
            }
            // Leeres Feld = bisherigen Schluessel behalten (Entfernen eigens)
            if (key) ablage = await nasSchluesselSpeichern(key);
            if (nameInput) {
                const name = nameInput.value.trim().slice(0, 40);
                if (name) localStorage.setItem('asicGeraetName', name); else localStorage.removeItem('asicGeraetName');
                nameInput.value = name;
            }
            input.value = value;
            keyBearbeiten = false;
            zeigeKeyZustand();
            keyInput.value = '';
            showToast('Einstellungen gespeichert');
            updateTiles();
            setStatus(ablage === 'gesperrt' ? 'Gespeichert. Der Schlüssel ist geschützt abgelegt und lässt sich nicht mehr auslesen.' : 'Gespeichert.', 'is-ok');
        } catch (e) {
            showToast('Speichern fehlgeschlagen: ' + (e && e.message ? e.message : 'unbekannter Fehler'), 'error');
            setStatus('Speichern fehlgeschlagen' + (e && e.message ? ': ' + e.message : '.'), 'is-error');
        }
    });

    btnReset.addEventListener('click', async () => {
        const wahl = await zeigeHinweisFenster({
            titel: 'Server-Verbindung zurücksetzen',
            sub: 'Nur auf diesem Gerät',
            punkte: [
                'Server-Adresse und Zugriffsschlüssel werden auf diesem Gerät gelöscht.',
                'Begehungen, Fotos und Archiv bleiben unverändert.'
            ],
            knoepfe: [
                { w: 'ja', text: 'Zurücksetzen', art: 'warn' },
                { w: '', text: 'Abbrechen' }
            ]
        });
        if (wahl !== 'ja') return;
        input.value = '';
        try {
            localStorage.removeItem('nasBaseUrl');
        } catch (e) {}
        await nasSchluesselLoeschen();
        keyBearbeiten = false;
        zeigeKeyZustand();
        updateTiles();
        setTile('st-conn', 'noch nicht getestet', '');
        setStatus('Zurückgesetzt.', '');
        showToast('Zurückgesetzt');
    });

    // Verbindungstest: fragt list.php mit den GERADE EINGETRAGENEN Werten ab
    // (auch wenn sie noch nicht gespeichert sind). Liest und verändert nichts.
    btnTest.addEventListener('click', async () => {
        const base = input.value.trim().replace(/\/+$/, '');
        if (!adresseSicher(base)) {
            setTile('st-conn', 'unsichere Adresse', 'is-alert');
            setStatus('Die Server-Adresse muss mit https:// beginnen.', 'is-error');
            return;
        }
        let key;
        try {
            key = await testSchluessel();
        } catch (e) {
            setStatus(e.message, 'is-error');
            return;
        }
        btnTest.disabled = true;
        setTile('st-conn', 'wird getestet …', '');
        setStatus('Verbindung wird getestet …', '');
        try {
            const r = await pruefeServerVerbindung(base, key);
            setTile('st-conn', r.kachel, r.kachelZustand);
            setStatus(r.meldung, r.meldungZustand);
        } finally {
            btnTest.disabled = false;
        }
    });
}

// ===== Verbindungstest (gemeinsam fuer Knopf und Diagnose) =====
// Fragt list.php mit den uebergebenen Werten ab. Liest und veraendert nichts.
// schluessel: undefined = gespeicherter, null = ohne, sonst Objekt (siehe nasFetch)
async function pruefeServerVerbindung(base, schluessel) {
    if (!adresseSicher(base)) {
        return { ok: false, kachel: 'unsichere Adresse', kachelZustand: 'is-alert',
            meldung: 'Die Server-Adresse muss mit https:// beginnen.', meldungZustand: 'is-error',
            kurz: 'nicht geprüft – Server-Adresse ohne https://' };
    }
    const opts = { cache: 'no-store' };

    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 10000) : null;
    if (ctrl) opts.signal = ctrl.signal;

    try {
        const res = await nasFetch('list.php', '', opts, schluessel, base || '');
        let data = null;
        try { data = await res.json(); } catch (e) { data = null; }

        if (res.ok && data && data.ok) {
            const n = Array.isArray(data.files) ? data.files.length : 0;
            return {
                ok: true, anzahl: n,
                kachel: 'in Ordnung · ' + n + (n === 1 ? ' Begehung' : ' Begehungen'), kachelZustand: 'is-ok',
                meldung: 'Verbindung in Ordnung. Im Team-Archiv ' + (n === 1 ? 'liegt 1 Begehung.' : 'liegen ' + n + ' Begehungen.'), meldungZustand: 'is-ok',
                kurz: 'in Ordnung – ' + n + (n === 1 ? ' Begehung' : ' Begehungen') + ' im Team-Archiv'
            };
        }
        if (data && data.message) {
            return { ok: false, kachel: 'Fehler', kachelZustand: 'is-alert',
                meldung: 'Server meldet: ' + data.message + ' (HTTP ' + res.status + ')', meldungZustand: 'is-error',
                kurz: 'Fehler – Server meldet: „' + data.message + '“ (HTTP ' + res.status + ')' };
        }
        if (res.status === 404) {
            return { ok: false, kachel: 'Server-Skripte fehlen', kachelZustand: 'is-alert',
                meldung: 'Unter dieser Adresse gibt es keine Server-Skripte (HTTP 404). Adresse prüfen oder die EDV fragen.', meldungZustand: 'is-error',
                kurz: 'Fehler – keine Server-Skripte unter dieser Adresse (HTTP 404)' };
        }
        return { ok: false, kachel: 'unerwartete Antwort', kachelZustand: 'is-alert',
            meldung: 'Unerwartete Antwort vom Server (HTTP ' + res.status + '). Möglicherweise wird PHP nicht ausgeführt oder eine Anmeldeseite ist vorgeschaltet.', meldungZustand: 'is-error',
            kurz: 'Fehler – unerwartete Antwort (HTTP ' + res.status + '), PHP läuft nicht oder Anmeldeseite vorgeschaltet' };
    } catch (err) {
        const abbruch = err && err.name === 'AbortError';
        return { ok: false, kachel: abbruch ? 'keine Antwort' : 'nicht erreichbar', kachelZustand: 'is-alert',
            meldung: abbruch
                ? 'Der Server hat nicht innerhalb von 10 Sekunden geantwortet.'
                : 'Server nicht erreichbar. Netzverbindung, VPN und Adresse prüfen' + (base ? ' – bei anderer Adresse ggf. auch CORS.' : '.'),
            meldungZustand: 'is-error',
            kurz: abbruch ? 'Fehler – keine Antwort innerhalb von 10 s'
                : 'Fehler – Server nicht erreichbar (keine Antwort; Netz/VPN/Adresse' + (base ? ' oder CORS-Freigabe' : '') + ')' };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

// ===== Diagnose (ab Ausgabestand 1.54-3) =====
// Stellt den technischen Zustand dieses Geraets als Text zusammen - fuer
// die EDV. Bewusst OHNE Begehungsinhalte, Namen und Zugriffsschluessel.

function diagnoseGeraet() {
    const ua = navigator.userAgent || '';
    let geraet = 'unbekannt';
    if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) geraet = 'iPad';
    else if (/iPhone/.test(ua)) geraet = 'iPhone';
    else if (/Android/.test(ua)) geraet = 'Android';
    else if (/Windows/.test(ua)) geraet = 'Windows';
    else if (/Macintosh/.test(ua)) geraet = 'Mac';
    else if (/Linux/.test(ua)) geraet = 'Linux';
    let browser = 'unbekannt';
    let m;
    if ((m = ua.match(/Edg\/([\d]+)/))) browser = 'Edge ' + m[1];
    else if ((m = ua.match(/(?:CriOS|Chrome)\/([\d]+)/))) browser = 'Chrome ' + m[1];
    else if ((m = ua.match(/(?:FxiOS|Firefox)\/([\d]+)/))) browser = 'Firefox ' + m[1];
    else if ((m = ua.match(/Version\/([\d.]+).*Safari/))) browser = 'Safari ' + m[1];
    if (/Tauri/i.test(ua) || window.__TAURI__) browser += ' (Desktop-/Android-App)';
    return geraet + ' · ' + browser;
}

function diagnoseMB(bytes) {
    if (!bytes && bytes !== 0) return '?';
    const mb = bytes / 1048576;
    return mb >= 1024 ? (mb / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 }) + ' GB'
        : mb.toLocaleString('de-DE', { maximumFractionDigits: mb < 10 ? 1 : 0 }) + ' MB';
}

async function erstelleDiagnoseText() {
    const zeilen = [];
    const z = (titel, wert) => zeilen.push(titel + ': ' + wert);
    const sicher = async (fn, ersatz) => { try { return await fn(); } catch (e) { return ersatz; } };

    zeilen.push('ASiC Handel – Diagnose');
    z('Erstellt', new Date().toLocaleString('de-DE'));

    const build = appAusgabestand();
    z('App', 'Rev. ' + APP_REVISION + ' (' + formatDate(APP_REVISION_DATE) + ') · Ausgabestand ' + build);

    // Service Worker / Cache
    let sw = 'nicht unterstützt';
    if ('serviceWorker' in navigator) {
        sw = navigator.serviceWorker.controller ? 'aktiv' : 'nicht aktiv (Seite einmal neu laden)';
        const namen = await sicher(async () => (await caches.keys()).filter(k => k.startsWith('asic-handel-')), []);
        if (namen.length) {
            const passt = namen.includes('asic-handel-v' + build);
            sw += ' · Cache ' + namen.join(', ') + (passt ? ' ✓' : ' – passt nicht zu Ausgabestand ' + build + ', Seite neu laden');
        } else {
            sw += ' · kein App-Cache';
        }
    }
    z('Service Worker', sw);

    const installiert = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
    z('Aufgerufen über', location.origin + location.pathname.replace(/[^/]*$/, '') + ' · installierte App: ' + (installiert ? 'ja' : 'nein'));

    const base = getNasBaseUrl();
    const info = nasSchluesselInfo();
    z('Server-Adresse', base || 'gleiche Adresse wie die App');
    z('Zugriffsschlüssel', info
        ? 'hinterlegt (' + info.laenge + ' Zeichen, ' + (info.art === 'gesperrt' ? 'geschützt abgelegt, Anfragen unterschrieben' : 'noch als Text – wird erst über HTTPS umgestellt und verwendet') + ')'
        : 'nicht hinterlegt');

    if (serverFunktionenVerfuegbar()) {
        const r = await pruefeServerVerbindung(base);
        z('Verbindungstest', r.kurz);
    } else {
        z('Verbindungstest', 'nicht möglich – App läuft auf GitHub Pages ohne eingetragene Server-Adresse');
    }

    // Hinweis "gerade geoeffnet" (ab 1.54-12)
    z('Gerätename', geraetName() || 'nicht eingetragen');
    if (serverFunktionenVerfuegbar()) {
        const offen = await sicher(async () => {
            const res = await nasFetch('offen.php', '', { cache: 'no-store' });
            if (res.status === 404) return 'offen.php fehlt auf dem Server (HTTP 404)';
            if (!res.ok) return 'HTTP ' + res.status;
            const j = await res.json();
            const n = Array.isArray(j.offen) ? j.offen.length : 0;
            return 'erreichbar ✓ · ' + n + (n === 1 ? ' Begehung' : ' Begehungen') + ' gerade geöffnet';
        }, 'nicht erreichbar');
        z('Hinweis „geöffnet“', offen);
    }
    const letzte = (() => { try { return JSON.parse(localStorage.getItem('asicOffenLetzteMeldung') || 'null'); } catch (e) { return null; } })();
    z('Letzte Öffnen-Meldung', letzte ? formatZeitpunkt(letzte.zeit) + ' · ' + letzte.aktion + ' · ' + letzte.ergebnis : 'noch keine');

    // Aktuelle Begehung (nur Zustand, keine Inhalte)
    loadState();
    const zustand = sicherungsZustand();
    const stand = leseServerStand();
    const zustandText = {
        leer: 'leer (keine Begehung in Bearbeitung)',
        gesichert: 'im Team-Archiv gesichert' + (stand ? ' (' + formatZeitpunkt(stand.zeit) + ')' : ''),
        geaendert: 'seit der Sicherung' + (stand ? ' am ' + formatZeitpunkt(stand.zeit) : '') + ' geändert, Änderungen nur auf diesem Gerät',
        ungesichert: 'noch nicht im Team-Archiv gesichert (nur auf diesem Gerät)'
    }[zustand];
    z('Aktuelle Begehung', zustandText);

    const archiv = await sicher(async () => (await getAllArchivedAudits()).length, null);
    z('Lokales Archiv', archiv === null ? 'nicht lesbar' : archiv + (archiv === 1 ? ' Begehung' : ' Begehungen'));
    const fotos = await sicher(async () => (await getAllPhotos()).length, null);
    z('Fotos (aktuelle Begehung)', fotos === null ? 'nicht lesbar' : String(fotos));

    let speicher = 'keine Angabe';
    if (navigator.storage && navigator.storage.estimate) {
        const est = await sicher(() => navigator.storage.estimate(), null);
        if (est) speicher = diagnoseMB(est.usage) + ' belegt von ' + diagnoseMB(est.quota);
        if (navigator.storage.persisted) {
            const dauerhaft = await sicher(() => navigator.storage.persisted(), null);
            if (dauerhaft !== null) speicher += ' · dauerhaft: ' + (dauerhaft ? 'ja' : 'nein');
        }
    }
    z('Speicher auf dem Gerät', speicher);

    z('Gerät', diagnoseGeraet() + ' · ' + (navigator.onLine ? 'online' : 'OFFLINE'));
    z('Browser-Kennung', navigator.userAgent || '–');

    const log = leseFehlerLog();
    zeilen.push('Letzte Fehlermeldungen:' + (log.length ? '' : ' keine'));
    log.slice(-5).reverse().forEach(e => {
        zeilen.push('  ' + formatZeitpunkt(e.zeit) + ' · ' + e.seite + ' · ' + e.text);
    });
    return zeilen.join('\n');
}

async function kopiereText(text, preEl) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
            return true;
        }
    } catch (e) { /* weiter mit Ersatzweg */ }
    // Ersatz: Text markieren und klassisch kopieren
    try {
        const range = document.createRange();
        range.selectNodeContents(preEl);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        return document.execCommand('copy');
    } catch (e) {
        return false;
    }
}

function initDiagnose() {
    const btnErstellen = document.getElementById('btn-diagnose-erstellen');
    const btnKopieren = document.getElementById('btn-diagnose-kopieren');
    const btnMail = document.getElementById('btn-diagnose-mail');
    const pre = document.getElementById('diagnose-text');
    const status = document.getElementById('diagnose-status');
    if (!btnErstellen || !pre) return;

    const setStatus = (text, zustand) => {
        status.textContent = text;
        status.classList.remove('is-ok', 'is-error');
        if (zustand) status.classList.add(zustand);
    };

    btnErstellen.addEventListener('click', async () => {
        btnErstellen.disabled = true;
        setStatus('Diagnose wird erstellt, Verbindung wird getestet …', '');
        try {
            pre.textContent = await erstelleDiagnoseText();
            pre.hidden = false;
            btnKopieren.disabled = false;
            btnMail.disabled = false;
            setStatus('Fertig. Mit „Kopieren“ in eine Nachricht an die EDV einfügen oder direkt per Mail senden.', 'is-ok');
        } catch (err) {
            setStatus('Diagnose konnte nicht erstellt werden: ' + (err && err.message ? err.message : 'unbekannter Fehler'), 'is-error');
        } finally {
            btnErstellen.disabled = false;
        }
    });

    btnKopieren.addEventListener('click', async () => {
        const ok = await kopiereText(pre.textContent, pre);
        if (ok) {
            showToast('Diagnose kopiert');
            setStatus('In die Zwischenablage kopiert.', 'is-ok');
        } else {
            setStatus('Kopieren hier nicht möglich – bitte den Text markieren und manuell kopieren.', 'is-error');
        }
    });

    btnMail.addEventListener('click', () => {
        const betreff = 'ASiC Handel – Diagnose (Ausgabestand ' + appAusgabestand() + ')';
        window.location.href = 'mailto:?subject=' + encodeURIComponent(betreff) + '&body=' + encodeURIComponent(pre.textContent);
    });
}

// ===== Über ASiC Handel (ab Ausgabestand 1.54-21 / 2.2.0-10) =====
// Siebenmal kurz hintereinander auf die Kachel „App-Version“ tippen.
// Rein lokale Anzeige: keine Daten, keine Netzwerkzugriffe, kein PDF.
function initUeber() {
    const kachel = document.getElementById('st-version');
    if (!kachel) return;
    let zaehler = 0, zuletzt = 0;
    kachel.addEventListener('click', () => {
        const jetzt = Date.now();
        zaehler = (jetzt - zuletzt < 1500) ? zaehler + 1 : 1;
        zuletzt = jetzt;
        if (zaehler >= 7) { zaehler = 0; zeigeUeber(); }
    });
}

const UEBER_SATZ = 'Arbeitsschutz ist Teamarbeit – danke an das Team Arbeitssicherheit für den gemeinsamen Weg.';
const UEBER_MOTTO = 'Sicher geprüft. Sicher gehandelt.';

function zeigeUeber() {
    if (document.querySelector('.ueber-hinter')) return;
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const zeile = (titel, wert) => { const p = el('p', 'ueber-zeile'); p.appendChild(el('span', 'ueber-titel', titel)); p.appendChild(el('span', 'ueber-wert', wert)); return p; };
    const vorher = document.activeElement;
    const hinter = el('div', 'ueber-hinter');
    const karte = el('div', 'ueber-karte');
    karte.setAttribute('role', 'dialog');
    karte.setAttribute('aria-modal', 'true');
    karte.setAttribute('aria-labelledby', 'ueber-kopf');
    const logo = el('div', 'ueber-logo', 'ASiC');
    logo.setAttribute('aria-hidden', 'true');
    const kopf = el('h2', 'ueber-kopf', 'Über ASiC Handel');
    kopf.id = 'ueber-kopf';
    karte.append(logo, kopf,
        zeile('Idee und Entwicklung', 'Andreas Zott'),
        zeile('Technische Umsetzung', 'mit Claude (Anthropic)'),
        zeile('Grundidee', '05.05.2025'),
        zeile('Probelauf', 'August 2025, in Zusammenarbeit mit dem Team Arbeitssicherheit REWE Dortmund'));
    if (UEBER_SATZ) karte.appendChild(el('p', 'ueber-satz', '„' + UEBER_SATZ + '“'));
    if (UEBER_MOTTO) karte.appendChild(el('p', 'ueber-motto', '„' + UEBER_MOTTO + '“'));
    const stand = (typeof APP_REVISION !== 'undefined' ? 'Rev. ' + APP_REVISION + ' · ' : '') + 'Ausgabestand ' + appAusgabestand();
    karte.appendChild(el('p', 'ueber-stand', stand));
    const knopf = el('button', 'btn ueber-schliessen', 'Schließen');
    knopf.type = 'button';
    karte.appendChild(knopf);
    hinter.appendChild(karte);
    document.body.appendChild(hinter);
    const zu = () => {
        hinter.remove();
        document.removeEventListener('keydown', taste);
        if (vorher && vorher.focus) vorher.focus();
    };
    const taste = e => { if (e.key === 'Escape') zu(); if (e.key === 'Tab') { e.preventDefault(); knopf.focus(); } };
    knopf.addEventListener('click', zu);
    hinter.addEventListener('click', e => { if (e.target === hinter) zu(); });
    document.addEventListener('keydown', taste);
    knopf.focus();
}

// ===== Anmeldung (ab Rev. 1.55) =====
// Anzeige "Beim Speichern automatisch ins Team-Archiv" (ab 1.55-2) – legt ein
// Administrator fest (Benutzerverwaltung) bzw. ohne Anmeldung config.php
async function initTeamAutoInfo() {
    const ziel = document.getElementById('team-auto-info');
    if (!ziel) return;
    const s = window.asicAnmeldung ? await window.asicAnmeldung : null;
    const an = typeof autoTeamArchivAn === 'function' ? autoTeamArchivAn() : true;
    let wer = '';
    if (s && s.aktiv) wer = s.benutzer && s.benutzer.rolle === 'admin' ? ' – änderbar unter Benutzerverwaltung' : ' (vom Administrator festgelegt)';
    else if (s) wer = ' (vom Server festgelegt)';
    const pdf = typeof autoPdfArchivAn === 'function' ? autoPdfArchivAn() : true;
    ziel.textContent = 'Beim Speichern und Archivieren automatisch ins Team-Archiv: ' + (an ? 'an' : 'aus')
        + ' · Erstellte PDFs im PDF-Archiv ablegen: ' + (pdf ? 'an' : 'aus')
        + (s && s.aktiv && s.benutzer && s.benutzer.rolle === 'admin' ? ' · Löschen im Archiv: ' + (s.archivLoeschen ? 'an' : 'aus') : '') + wer;
}

async function initAnmeldung() {
    const bereich = document.getElementById('anmeldung');
    if (!bereich || !window.asicAnmeldung) return;
    const s = await window.asicAnmeldung;
    if (!s || !s.aktiv || !s.angemeldet || !s.benutzer) return;
    const b = s.benutzer;
    bereich.hidden = false;
    document.getElementById('an-wer').textContent = 'Angemeldet als ' + b.name + ' (' + b.kennung + ') · '
        + (b.rolle === 'admin' ? 'Administrator' : 'Prüfer') + (b.quelle === 'entra' ? ' · Firmenkonto' : '');
    // ab 1.55-21: Firmenkonten ändern ihr Passwort bei Microsoft;
    // ab 1.55-22: mit Notfall-Passwort lässt sich dieses hier ändern
    const pwKnopf = document.getElementById('btn-an-passwort');
    if (pwKnopf && b.quelle === 'entra') {
        if (b.notfall) pwKnopf.textContent = 'Notfall-Passwort ändern';
        else pwKnopf.hidden = true;
    }
    const ende = s.ende ? new Date(s.ende) : null;
    if (ende && !isNaN(ende)) {
        document.getElementById('an-bis').textContent = 'Die Anmeldung gilt bis '
            + ende.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ', '
            + ende.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr. Danach fragt die App beim nächsten Speichern oder Öffnen erneut nach der Anmeldung.';
    }
    document.getElementById('btn-an-benutzer').hidden = b.rolle !== 'admin';
    document.getElementById('btn-an-pdf').hidden = !b.pdfLesen;
    // ab 1.55-16: direkt zum Jahresbericht (Benutzerverwaltung, nur Administratoren)
    document.getElementById('btn-an-jahresbericht').hidden = b.rolle !== 'admin';
    // ab 1.55-28: Alt-PDFs einlesen (nur Administratoren)
    const altpdf = document.getElementById('btn-an-altpdf');
    if (altpdf) altpdf.hidden = b.rolle !== 'admin';
    // bebilderte Anleitung für Administratoren
    const adminAnleitung = document.getElementById('btn-an-adminanleitung');
    if (adminAnleitung) adminAnleitung.hidden = b.rolle !== 'admin';
    document.getElementById('btn-an-abmelden').addEventListener('click', async () => {
        const st = document.getElementById('an-status');
        try {
            await fetch('anmeldung.php', {
                method: 'POST', credentials: 'same-origin', cache: 'no-store',
                headers: { 'Content-Type': 'application/json', 'X-ASiC': '1' },
                body: JSON.stringify({ aktion: 'abmelden' })
            });
            location.replace('anmeldung.html?ziel=index.html');
        } catch (e) {
            st.textContent = 'Abmelden ist nur mit Verbindung zum Server möglich.';
            st.className = 's-status is-error';
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    initAnmeldung();
    initTeamAutoInfo();
    initSettingsPage();
    initDiagnose();
    initUeber();
    if (typeof renderFooterMeta === 'function') renderFooterMeta();
});

// ==========================================================================
// Märkte – Stammdaten (ab Ausgabestand 1.55-25)
// ==========================================================================
// Alle sehen die Liste (Kopie auf dem Gerät) und können sie neu laden.
// Administratoren – oder alle, wenn der Server keine Anmeldung nutzt –
// können Märkte anlegen, ändern, löschen, importieren und exportieren.
// Gespeichert wird immer die ganze Liste (maerkte.php).

// --- Excel (.xlsx) ohne Zusatzbibliothek lesen ------------------------------
// Eine .xlsx-Datei ist ein ZIP-Archiv mit XML-Dateien. Entpackt wird mit
// DecompressionStream (Safari ab iPadOS 16.4, Edge, Chrome).
async function xlsxZeilen(puffer) {
    const b = new Uint8Array(puffer);
    const dv = new DataView(puffer);
    let eocd = -1;
    for (let i = b.length - 22; i >= Math.max(0, b.length - 70000); i--) {
        if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Die Datei ist keine gültige Excel-Datei (.xlsx).');
    const anzahl = dv.getUint16(eocd + 10, true);
    let pos = dv.getUint32(eocd + 16, true);
    const dateien = {};
    const dec = new TextDecoder('utf-8');
    for (let n = 0; n < anzahl; n++) {
        if (dv.getUint32(pos, true) !== 0x02014b50) break;
        const methode = dv.getUint16(pos + 10, true);
        const groesse = dv.getUint32(pos + 20, true);
        const nameLen = dv.getUint16(pos + 28, true);
        const extraLen = dv.getUint16(pos + 30, true);
        const kommLen = dv.getUint16(pos + 32, true);
        const lokal = dv.getUint32(pos + 42, true);
        const name = dec.decode(b.subarray(pos + 46, pos + 46 + nameLen));
        dateien[name] = { methode, groesse, lokal };
        pos += 46 + nameLen + extraLen + kommLen;
    }
    async function lesen(name) {
        const f = dateien[name];
        if (!f) return null;
        const start = f.lokal + 30 + dv.getUint16(f.lokal + 26, true) + dv.getUint16(f.lokal + 28, true);
        const roh = b.subarray(start, start + f.groesse);
        if (f.methode === 0) return dec.decode(roh);
        if (f.methode !== 8 || typeof DecompressionStream === 'undefined') {
            throw new Error('Dieses Gerät kann Excel-Dateien nicht entpacken. Bitte die Liste in Excel als CSV speichern und diese importieren.');
        }
        const strom = new Blob([roh]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return dec.decode(await new Response(strom).arrayBuffer());
    }
    const xml = s => new DOMParser().parseFromString(s, 'application/xml');
    const kinder = (el, name) => Array.from(el.getElementsByTagName(name));
    // Tabellenblatt: "Marktliste", sonst das erste
    const mappe = xml(await lesen('xl/workbook.xml') || '<w/>');
    const blaetter = kinder(mappe, 'sheet');
    if (!blaetter.length) throw new Error('In der Excel-Datei wurde kein Tabellenblatt gefunden.');
    const blatt = blaetter.find(s => /marktliste|märkte|maerkte/i.test(s.getAttribute('name') || '')) || blaetter[0];
    const rid = blatt.getAttribute('r:id') || blatt.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
    let pfad = 'xl/worksheets/sheet1.xml';
    const rels = await lesen('xl/_rels/workbook.xml.rels');
    if (rels && rid) {
        const r = kinder(xml(rels), 'Relationship').find(x => x.getAttribute('Id') === rid);
        if (r) {
            const ziel = r.getAttribute('Target') || '';
            pfad = ziel.startsWith('/') ? ziel.slice(1) : 'xl/' + ziel.replace(/^\.\//, '');
        }
    }
    const geteilt = [];
    const ss = await lesen('xl/sharedStrings.xml');
    if (ss) kinder(xml(ss), 'si').forEach(si => geteilt.push(kinder(si, 't').map(t => t.textContent).join('')));
    const tab = await lesen(pfad);
    if (!tab) throw new Error('Das Tabellenblatt konnte nicht gelesen werden.');
    const spalte = ref => {
        const m = /^([A-Z]+)/.exec(ref || '');
        if (!m) return -1;
        return m[1].split('').reduce((s, c) => s * 26 + c.charCodeAt(0) - 64, 0) - 1;
    };
    const zeilen = [];
    kinder(xml(tab), 'row').forEach(row => {
        const z = [];
        kinder(row, 'c').forEach((c, i) => {
            const idx = spalte(c.getAttribute('r'));
            const typ = c.getAttribute('t') || 'n';
            const v = kinder(c, 'v')[0];
            let wert = '';
            if (typ === 's') wert = v ? (geteilt[Number(v.textContent)] || '') : '';
            else if (typ === 'inlineStr') wert = kinder(c, 't').map(t => t.textContent).join('');
            else wert = v ? v.textContent : '';
            if (typ === 'n' && /^\d+\.0+$/.test(wert)) wert = wert.replace(/\.0+$/, '');
            z[idx >= 0 ? idx : i] = wert;
        });
        zeilen.push(Array.from(z, x => (x === undefined ? '' : String(x))));
    });
    return zeilen;
}

// --- CSV lesen (Trennzeichen ; , oder Tab, Anführungszeichen) ----------------
function csvZeilen(text) {
    text = text.replace(/^﻿/, '');
    const erste = text.split(/\r?\n/, 1)[0] || '';
    const trenn = [';', '\t', ','].map(t => [t, erste.split(t).length]).sort((a, b) => b[1] - a[1])[0][0];
    const zeilen = [];
    let z = [], feld = '', inQ = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (inQ) {
            if (c === '"' && text[i + 1] === '"') { feld += '"'; i++; }
            else if (c === '"') inQ = false;
            else feld += c;
        } else if (c === '"') inQ = true;
        else if (c === trenn) { z.push(feld); feld = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && text[i + 1] === '\n') i++;
            z.push(feld); zeilen.push(z); z = []; feld = '';
        } else feld += c;
    }
    if (feld !== '' || z.length) { z.push(feld); zeilen.push(z); }
    return zeilen;
}

function textAusDatei(puffer) {
    try { return new TextDecoder('utf-8', { fatal: true }).decode(puffer); }
    catch (e) { return new TextDecoder('windows-1252').decode(puffer); }
}

// --- Spalten erkennen und Märkte bilden ---------------------------------------
const MK_SPALTEN = {
    nr: ['ku-nr', 'kunr', 'ku nr', 'kundennummer', 'marktnummer', 'markt-nr', 'marktnr', 'markt nr', 'nr', 'filiale', 'filialnummer'],
    strasse: ['adresse', 'straße', 'strasse', 'straße und hausnummer', 'strasse und hausnummer', 'anschrift'],
    plz: ['plz', 'postleitzahl'],
    ort: ['ort', 'stadt'],
    plzOrt: ['plz/ort', 'plz ort', 'postleitzahl und ort'],
    email: ['markt-e-mail', 'markt-email', 'marktmail', 'markt e-mail', 'e-mail markt', 'e-mail', 'email', 'mail'],
    leitung: ['inhaber/geschäftsführer/marktmanager', 'marktmanager', 'marktleitung', 'marktleiter', 'marktleiterin', 'inhaber/marktmanager', 'geschäftsführer/marktmanager'],
    bereich: ['bereich'],
    // ab Rev. 1.60 (Begehungsplanung)
    gebietSifa: ['gebiet sifa', 'gebiet/sifa', 'sifa-gebiet', 'sifa gebiet'],
    sifa: ['sifa', 'fachkraft für arbeitssicherheit'],
    gebiet: ['gebiet'],
    vertrieb: ['vertriebsleiter', 'vertriebsleitung', 'vertriebsleiterin'],
    gbo: ['gbo', 'letzte gbo', 'gefährdungsbeurteilung'],
    regel: ['letzte regelbegehung', 'regelbegehung (manuell)', 'letzte regelbegehung (manuell)']
};

// Datum aus Excel (Zahl), ISO oder TT.MM.JJJJ -> JJJJ-MM-TT ('' wenn keins)
function mkDatum(wert) {
    const s = String(wert == null ? '' : wert).trim();
    if (!s) return '';
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return m[1] + '-' + m[2] + '-' + m[3];
    m = /^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/.exec(s);
    if (m) {
        const j = m[3].length === 2 ? '20' + m[3] : m[3];
        return j + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
    }
    if (/^\d{4,5}(\.\d+)?$/.test(s)) {
        const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000);
        if (d.getUTCFullYear() > 1990 && d.getUTCFullYear() < 2100) return d.toISOString().slice(0, 10);
    }
    return '';
}

function mkDatumDe(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
    return m ? m[3] + '.' + m[2] + '.' + m[1] : '';
}

function mkKopfNormal(s) {
    return String(s || '').toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
}

function mkAusZeilen(zeilen) {
    let kopfIdx = -1, karte = null;
    for (let i = 0; i < Math.min(zeilen.length, 15) && kopfIdx < 0; i++) {
        const kopf = zeilen[i].map(mkKopfNormal);
        const k = {};
        Object.keys(MK_SPALTEN).forEach(feld => {
            const idx = MK_SPALTEN[feld].map(n => kopf.indexOf(n)).find(x => x >= 0);
            if (idx !== undefined) k[feld] = idx;
        });
        if (k.nr !== undefined && (k.strasse !== undefined || k.ort !== undefined || k.plzOrt !== undefined || k.email !== undefined)) { kopfIdx = i; karte = k; }
    }
    if (!karte) throw new Error('Keine passenden Spalten gefunden. Benötigt wird mindestens „Ku-Nr“ oder „Marktnummer“ und eine Adressspalte.');
    const erg = { maerkte: [], seh: 0, ohneNr: 0 };
    const zelle = (z, f) => (karte[f] === undefined ? '' : String(z[karte[f]] || '').trim());
    const gesehen = {};
    zeilen.slice(kopfIdx + 1).forEach(z => {
        if (!z.some(x => String(x || '').trim())) return;
        if (/^seh$/i.test(zelle(z, 'bereich'))) { erg.seh++; return; }
        const nr = marktNrNormal(zelle(z, 'nr'));
        if (!/^[0-9a-z][0-9a-z-]{0,11}$/i.test(nr)) { erg.ohneNr++; return; }
        let plz = zelle(z, 'plz'), ort = zelle(z, 'ort');
        if (!plz && !ort && zelle(z, 'plzOrt')) {
            const m = /^(\d{4,5})\s+(.*)$/.exec(zelle(z, 'plzOrt'));
            if (m) { plz = m[1]; ort = m[2]; } else ort = zelle(z, 'plzOrt');
        }
        if (/^\d{4}$/.test(plz)) plz = '0' + plz;
        let email = zelle(z, 'email').toLowerCase();
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) email = '';
        // Sifa und Gebiet: "8 Zott" -> Gebiet 8, Sifa Zott (Spalte "Gebiet SIFA")
        let gebiet = zelle(z, 'gebiet'), sifa = zelle(z, 'sifa');
        const gs = zelle(z, 'gebietSifa');
        if (gs) {
            const g = /^(\d+)\s*(.*)$/.exec(gs);
            if (g) { gebiet = gebiet || g[1]; sifa = sifa || g[2].trim(); } else sifa = sifa || gs;
        }
        const m = { nr, strasse: zelle(z, 'strasse'), plz, ort, email, leitung: zelle(z, 'leitung'),
                    sifa, gebiet, vertrieb: zelle(z, 'vertrieb'), gbo: mkDatum(zelle(z, 'gbo')), regel: mkDatum(zelle(z, 'regel')) };
        if (gesehen[nr] !== undefined) erg.maerkte[gesehen[nr]] = m;
        else { gesehen[nr] = erg.maerkte.length; erg.maerkte.push(m); }
    });
    return erg;
}

async function mkDateiLesen(datei) {
    const puffer = await datei.arrayBuffer();
    const name = (datei.name || '').toLowerCase();
    const kopf = new Uint8Array(puffer.slice(0, 4));
    if (/\.xlsx$/.test(name) || (kopf[0] === 0x50 && kopf[1] === 0x4b)) return mkAusZeilen(await xlsxZeilen(puffer));
    if (/\.xls$/.test(name)) throw new Error('Ältere Excel-Dateien (.xls) bitte in Excel als .xlsx oder CSV speichern.');
    const text = textAusDatei(puffer);
    if (/\.json$/.test(name) || /^\s*[[{]/.test(text)) {
        const j = JSON.parse(text);
        const liste = Array.isArray(j) ? j : (j && Array.isArray(j.maerkte) ? j.maerkte : []);
        return mkAusZeilen([['marktnummer', 'straße', 'plz', 'ort', 'markt-e-mail', 'marktleitung', 'sifa', 'gebiet', 'vertriebsleiter', 'gbo', 'letzte regelbegehung']]
            .concat(liste.map(m => [m.nr || m.marktnummer || '', m.strasse || '', m.plz || '', m.ort || '', m.email || '', m.leitung || m.marktleitung || '',
                m.sifa || '', m.gebiet || '', m.vertrieb || '', m.gbo || '', m.regel || ''])));
    }
    return mkAusZeilen(csvZeilen(text));
}

function mkCsv(maerkte) {
    const q = s => {
        s = String(s || '');
        return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const zeilen = [['Marktnummer', 'Straße', 'PLZ', 'Ort', 'Markt-E-Mail', 'Marktleitung', 'Sifa', 'Gebiet', 'Vertriebsleiter', 'GBO', 'Letzte Regelbegehung'].join(';')];
    maerkte.forEach(m => zeilen.push([m.nr, m.strasse, m.plz, m.ort, m.email, m.leitung, m.sifa, m.gebiet, m.vertrieb, mkDatumDe(m.gbo), mkDatumDe(m.regel)].map(q).join(';')));
    return '﻿' + zeilen.join('\r\n') + '\r\n';
}

function mkGleich(a, b) {
    return ['nr', 'strasse', 'plz', 'ort', 'email', 'leitung', 'sifa', 'gebiet', 'vertrieb', 'gbo', 'regel'].every(k => String(a[k] || '') === String(b[k] || ''));
}

// --- Bereich in den Einstellungen --------------------------------------------
async function initMaerkte() {
    const info = document.getElementById('mk-info');
    if (!info) return;
    const status = document.getElementById('mk-status');
    const suche = document.getElementById('mk-suche');
    const ul = document.getElementById('mk-liste');
    const mehr = document.getElementById('mk-mehr');
    const admin = document.getElementById('mk-admin');
    const form = document.getElementById('mk-form');
    const datei = document.getElementById('mk-datei');
    let darfAendern = false;
    let bearbeitet = null;   // Marktnummer des Markts im Formular, '' = neu

    function melde(text, art) {
        status.textContent = text || '';
        status.className = 's-status' + (art ? ' is-' + art : '');
    }

    function zeigeInfo() {
        const d = maerkteAusSpeicher();
        const n = d.maerkte.length;
        let t = n ? (n === 1 ? '1 Markt' : n + ' Märkte') + ' auf diesem Gerät' : 'Noch keine Marktliste auf diesem Gerät';
        if (d.stand) t += ' · Stand ' + new Date(d.stand).toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
        info.textContent = t;
    }

    function zeigeListe() {
        const alle = maerkteAusSpeicher().maerkte;
        const s = suche.value.trim().toLowerCase();
        const treffer = s ? alle.filter(m => [m.nr, m.strasse, m.plz, m.ort, m.email, m.leitung, m.sifa, m.vertrieb].join(' ').toLowerCase().includes(s)) : alle;
        const max = s ? 60 : 20;
        ul.textContent = '';
        treffer.slice(0, max).forEach(m => {
            const li = document.createElement('li');
            li.className = 'mk-zeile';
            const text = document.createElement('div');
            text.className = 'mk-text';
            const kopf = document.createElement('div');
            kopf.className = 'mk-kopf';
            const nr = document.createElement('span');
            nr.className = 'mk-nr';
            nr.textContent = m.nr;
            const adr = document.createElement('span');
            adr.textContent = [m.strasse, marktPlzOrt(m)].filter(Boolean).join(', ') || '–';
            kopf.append(nr, adr);
            const sub = document.createElement('div');
            sub.className = 'mk-sub';
            const mail = m.email || marktMail(m.nr);
            sub.textContent = [m.leitung, mail + (m.email ? '' : ' (Muster)'),
                (m.sifa || m.gebiet) ? 'Sifa ' + [m.sifa, m.gebiet ? 'Gebiet ' + m.gebiet : ''].filter(Boolean).join(', ') : ''].filter(Boolean).join(' · ');
            text.append(kopf, sub);
            li.append(text);
            if (darfAendern) {
                const akt = document.createElement('div');
                akt.className = 'mk-aktionen';
                const b1 = document.createElement('button');
                b1.type = 'button'; b1.className = 'btn btn-secondary btn-small'; b1.textContent = 'Ändern';
                b1.addEventListener('click', () => formOeffnen(m));
                const b2 = document.createElement('button');
                b2.type = 'button'; b2.className = 'btn btn-secondary btn-small mk-loeschen'; b2.textContent = 'Löschen';
                b2.addEventListener('click', () => loeschen(m));
                akt.append(b1, b2);
                li.append(akt);
            }
            ul.append(li);
        });
        mehr.textContent = treffer.length > max
            ? 'Angezeigt: ' + max + ' von ' + treffer.length + (s ? ' Treffern' : ' Märkten') + ' – zum Eingrenzen die Suche benutzen.'
            : (s && !treffer.length ? 'Kein Markt gefunden.' : '');
    }

    async function laden(still) {
        if (!still) melde('Marktliste wird geladen …');
        try {
            const d = await maerkteVomServer(!!still);
            zeigeInfo(); zeigeListe();
            if (!still) melde('Marktliste aktualisiert: ' + d.maerkte.length + ' Märkte.', 'ok');
            return true;
        } catch (e) {
            if (!still) melde(e.message || 'Marktliste nicht abrufbar.', 'error');
            return false;
        }
    }

    async function speichern(liste, meldung) {
        melde('Wird auf dem Server gespeichert …');
        const d = maerkteAusSpeicher();
        let res, j = null;
        try {
            res = await nasFetch('maerkte.php', '', {
                method: 'POST', cache: 'no-store',
                headers: { 'Content-Type': 'application/json', 'X-ASiC': '1' },
                body: JSON.stringify({ aktion: 'speichern', stand: d.stand || '', maerkte: liste })
            });
            j = await res.json().catch(() => null);
        } catch (e) {
            melde('Nicht gespeichert: ' + (e.message || 'keine Verbindung zum Server.'), 'error');
            return false;
        }
        if (res.status === 409 && j) {
            maerkteMerken(j.maerkte, j.stand);
            zeigeInfo(); zeigeListe();
            melde(j.message, 'error');
            return false;
        }
        if (!res.ok || !j || !j.ok) {
            melde('Nicht gespeichert: ' + ((j && j.message) || 'HTTP ' + res.status), 'error');
            return false;
        }
        maerkteMerken(j.maerkte, j.stand);
        zeigeInfo(); zeigeListe();
        melde(meldung || 'Gespeichert.', 'ok');
        return true;
    }

    function formOeffnen(m) {
        bearbeitet = m ? m.nr : '';
        document.getElementById('mk-form-titel').textContent = m ? 'Markt ' + m.nr + ' bearbeiten' : 'Markt hinzufügen';
        const w = m || {};
        document.getElementById('mk-nr').value = w.nr || '';
        document.getElementById('mk-strasse').value = w.strasse || '';
        document.getElementById('mk-plz').value = w.plz || '';
        document.getElementById('mk-ort').value = w.ort || '';
        document.getElementById('mk-email').value = w.email || '';
        document.getElementById('mk-leitung').value = w.leitung || '';
        document.getElementById('mk-sifa').value = w.sifa || '';
        document.getElementById('mk-gebiet').value = w.gebiet || '';
        document.getElementById('mk-vertrieb').value = w.vertrieb || '';
        document.getElementById('mk-gbo').value = w.gbo || '';
        document.getElementById('mk-regel').value = w.regel || '';
        document.getElementById('mk-email').placeholder = w.nr ? marktMail(w.nr) : 'leer = nach Muster aus der Marktnummer';
        form.hidden = false;
        form.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.getElementById(m ? 'mk-strasse' : 'mk-nr').focus();
    }

    async function loeschen(m) {
        const w = await zeigeHinweisFenster({
            titel: 'Markt ' + m.nr + ' löschen?',
            sub: [m.strasse, marktPlzOrt(m)].filter(Boolean).join(', '),
            punkte: ['Der Markt verschwindet für alle Geräte aus der Marktliste. Gespeicherte Begehungen bleiben unverändert.'],
            knoepfe: [{ w: 'ja', text: 'Löschen', art: 'warn' }, { w: '', text: 'Abbrechen' }]
        });
        if (w !== 'ja') return;
        const liste = maerkteAusSpeicher().maerkte.filter(x => x.nr !== m.nr);
        speichern(liste, 'Markt ' + m.nr + ' gelöscht.');
    }

    form.addEventListener('submit', async e => {
        e.preventDefault();
        const nr = marktNrNormal(document.getElementById('mk-nr').value);
        if (!/^[0-9a-z][0-9a-z-]{0,11}$/i.test(nr)) { melde('Bitte eine gültige Marktnummer eintragen.', 'error'); return; }
        const email = document.getElementById('mk-email').value.trim().toLowerCase();
        if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { melde('Die Markt-E-Mail ist ungültig.', 'error'); return; }
        const neu = {
            nr, email,
            strasse: document.getElementById('mk-strasse').value.trim(),
            plz: document.getElementById('mk-plz').value.trim(),
            ort: document.getElementById('mk-ort').value.trim(),
            leitung: document.getElementById('mk-leitung').value.trim(),
            sifa: document.getElementById('mk-sifa').value.trim(),
            gebiet: document.getElementById('mk-gebiet').value.trim(),
            vertrieb: document.getElementById('mk-vertrieb').value.trim(),
            gbo: document.getElementById('mk-gbo').value || '',
            regel: document.getElementById('mk-regel').value || ''
        };
        let liste = maerkteAusSpeicher().maerkte.slice();
        const doppelt = liste.find(x => marktNrNormal(x.nr) === nr && x.nr !== bearbeitet);
        if (doppelt && !(await zeigeHinweisFenster({
            titel: 'Markt ' + nr + ' gibt es schon',
            punkte: ['Den vorhandenen Eintrag ersetzen?'],
            knoepfe: [{ w: 'ja', text: 'Ersetzen', art: 'primaer' }, { w: '', text: 'Abbrechen' }]
        }))) return;
        liste = liste.filter(x => x.nr !== bearbeitet && marktNrNormal(x.nr) !== nr);
        liste.push(neu);
        if (await speichern(liste, 'Markt ' + nr + ' gespeichert.')) form.hidden = true;
    });
    document.getElementById('btn-mk-abbrechen').addEventListener('click', () => { form.hidden = true; melde(''); });
    document.getElementById('btn-mk-neu').addEventListener('click', () => formOeffnen(null));
    document.getElementById('btn-mk-laden').addEventListener('click', () => laden(false));
    document.getElementById('btn-mk-export').addEventListener('click', () => {
        const liste = maerkteAusSpeicher().maerkte;
        if (!liste.length) { melde('Die Marktliste ist leer.', 'error'); return; }
        const name = 'ASiC-Maerkte_' + todayIsoLocal() + '.csv';
        const blob = new Blob([mkCsv(liste)], { type: 'text/csv;charset=utf-8' });
        if (typeof laeuftInTauri === 'function' && laeuftInTauri()) tauriDateiAblegen(blob, name, true).catch(() => dateiHerunterladen(blob, name));
        else dateiHerunterladen(blob, name);
        melde('Exportiert: ' + name, 'ok');
    });
    document.getElementById('btn-mk-import').addEventListener('click', () => { datei.value = ''; datei.click(); });
    datei.addEventListener('change', async () => {
        const f = datei.files && datei.files[0];
        if (!f) return;
        melde('Datei wird gelesen …');
        let erg;
        try { erg = await mkDateiLesen(f); }
        catch (e) { melde(e.message || 'Die Datei konnte nicht gelesen werden.', 'error'); return; }
        if (!erg.maerkte.length) { melde('In der Datei wurden keine Märkte gefunden.', 'error'); return; }
        const alt = maerkteAusSpeicher().maerkte;
        const altNach = {};
        alt.forEach(m => { altNach[marktNrNormal(m.nr)] = m; });
        let neu = 0, geaendert = 0, gleich = 0;
        erg.maerkte.forEach(m => {
            const a = altNach[marktNrNormal(m.nr)];
            if (!a) neu++;
            else if (mkGleich(a, m) || mkGleich(a, Object.assign({}, m, { email: m.email || a.email, leitung: m.leitung || a.leitung }))) gleich++;
            else geaendert++;
        });
        const inDatei = {};
        erg.maerkte.forEach(m => { inDatei[marktNrNormal(m.nr)] = 1; });
        const fehlen = alt.filter(m => !inDatei[marktNrNormal(m.nr)]).length;
        const punkte = ['Neu: ' + neu + ' · geändert: ' + geaendert + ' · unverändert: ' + gleich];
        if (erg.seh) punkte.push(erg.seh + ' Zeilen mit Bereich „SEH“ ausgelassen');
        if (erg.ohneNr) punkte.push(erg.ohneNr + ' Zeilen ohne gültige Marktnummer übersprungen');
        if (fehlen) punkte.push(fehlen + ' Märkte der bisherigen Liste fehlen in der Datei – „Liste ersetzen“ entfernt sie');
        const w = await zeigeHinweisFenster({
            titel: erg.maerkte.length + ' Märkte in „' + f.name + '“',
            sub: 'Wie sollen sie übernommen werden?',
            punkte,
            knoepfe: [{ w: 'ersetzen', text: 'Liste ersetzen', art: 'primaer' },
                      { w: 'ergaenzen', text: 'Nur ergänzen und aktualisieren' }, { w: '', text: 'Abbrechen' }]
        });
        if (!w) { melde('Import abgebrochen.'); return; }
        let liste;
        if (w === 'ersetzen') liste = erg.maerkte;
        else {
            const nach = Object.assign({}, altNach);
            erg.maerkte.forEach(m => {
                const a = nach[marktNrNormal(m.nr)];
                // leere Felder der Datei ueberschreiben vorhandene Angaben nicht
                nach[marktNrNormal(m.nr)] = a ? Object.fromEntries(Object.keys(m).map(k => [k, m[k] || a[k] || ''])) : m;
            });
            liste = Object.values(nach);
        }
        speichern(liste, 'Import gespeichert: ' + liste.length + ' Märkte.');
    });
    suche.addEventListener('input', zeigeListe);

    zeigeInfo();
    zeigeListe();

    // Wer darf ändern? Mit Anmeldung nur Administratoren; ohne Anmeldung
    // entscheidet der Server (Zugriffsschlüssel). Ohne Server: nur ansehen.
    const s = window.asicAnmeldung ? await window.asicAnmeldung : null;
    darfAendern = !!(s && (s.aktiv ? (s.benutzer && s.benutzer.rolle === 'admin') : true));
    admin.hidden = !darfAendern;
    zeigeListe();
    let schluessel = null;
    try { schluessel = await nasSchluesselHolen(); } catch (e) { /* weiter */ }
    if (navigator.onLine !== false && schluessel) laden(true);
}

document.addEventListener('DOMContentLoaded', () => { initMaerkte(); });
