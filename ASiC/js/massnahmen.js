// ==========================================================================
// BEGEHUNGSLISTE — Maßnahmen-Seite
// Karten, Fotos, Kamera, Unterschriften, PDF/Teilen/Drucken
// ==========================================================================

let signaturePads = {};
let measurePhotosByMeasure = {};
let measurePhotoObjectUrls = [];

function revokeMeasurePhotoObjectUrls() {
    measurePhotoObjectUrls.forEach(url => URL.revokeObjectURL(url));
    measurePhotoObjectUrls = [];
}


// ==========================================================================
// MASSNAHMEN-KARTEN RENDERN
// ==========================================================================

async function renderMeasures() {
    const container = document.getElementById('measures-container');
    const noMeasures = document.getElementById('no-measures');

    if (!container) return;

    if (state.measures.length === 0) {
        container.style.display = 'none';

        if (noMeasures) {
            noMeasures.style.display = 'block';
        }

        return;
    }

    container.style.display = 'flex';

    if (noMeasures) {
        noMeasures.style.display = 'none';
    }


    // ----------------------------------------------------------------------
    // Alle Fotos einmal laden und nach Maßnahme gruppieren
    // ----------------------------------------------------------------------

    try {
        const allPhotos = await getAllPhotos();

        measurePhotosByMeasure = {};

        allPhotos.forEach(photo => {
            if (!photo.measureId) return;

            if (!measurePhotosByMeasure[photo.measureId]) {
                measurePhotosByMeasure[photo.measureId] = [];
            }

            measurePhotosByMeasure[photo.measureId].push(photo);
        });

    } catch (err) {
        console.error(
            'Fotos zu den Maßnahmen konnten nicht geladen werden:',
            err
        );

        measurePhotosByMeasure = {};
    }


    // ----------------------------------------------------------------------
    // Vorschaubilder nachrüsten
    // Fotos, die VOR dieser Funktion aufgenommen wurden (also ohne die
    // damals noch nicht vorhandene Miniatur-Erzeugung), bekommen hier
    // rückwirkend eine kleine Vorschau nachgetragen - nur für Fotos, die
    // tatsächlich lokal (IndexedDB) vorhanden sind und noch KEIN
    // zugehöriges Vorschaubild im JSON-Zustand haben. So landet beim
    // nächsten Speichern/Exportieren auch für ältere, bereits laufende
    // Begehungen ein Vorschaubild in der Datei.
    // ----------------------------------------------------------------------

    let nachgeruestet = false;

    for (const measure of state.measures) {
        const echteFotos = measurePhotosByMeasure[measure.id] || [];
        if (echteFotos.length === 0) continue;

        if (!measure.photoThumbnails) measure.photoThumbnails = [];
        const vorhandeneIds = new Set(measure.photoThumbnails.map(t => t.photoId));

        for (const photo of echteFotos) {
            if (vorhandeneIds.has(photo.id)) continue;

            try {
                const thumbBlob = await resizeImageFile(photo.blob, 220, 0.55);
                const thumbDataUrl = await blobToDataUrl(thumbBlob);
                measure.photoThumbnails.push({ photoId: photo.id, dataUrl: thumbDataUrl });
                nachgeruestet = true;
            } catch (thumbErr) {
                console.warn('Vorschaubild konnte nicht nachträglich erzeugt werden:', thumbErr);
            }
        }
    }

    if (nachgeruestet) {
        saveState();
    }


    revokeMeasurePhotoObjectUrls();


    // ----------------------------------------------------------------------
    // Maßnahmen-Karten erzeugen
    // ----------------------------------------------------------------------

    container.innerHTML = state.measures.map((measure, index) => {

        const found = findItemById(measure.itemId);

        const questionText = found
            ? `[${measure.itemId}] ${found.item.text}`
            : 'Manuell erfasste Maßnahme';

        const photos =
            measurePhotosByMeasure[measure.id] || [];


        // ------------------------------------------------------------------
        // Foto-Vorschauen
        // Alle Fotos werden gleich dargestellt: 180 × 180 px
        // Fallback: liegen lokal (IndexedDB) keine Fotos zu dieser Maßnahme
        // vor - z. B. weil die Begehung gerade erst vom Server geladen wurde,
        // auf einem anderen Geraet gespeichert - werden die im JSON
        // mitgelieferten kleinen Vorschaubilder gezeigt (nur Ansicht, kein
        // Löschen möglich, da kein echtes Foto in IndexedDB dahinter steht).
        // ------------------------------------------------------------------

        const photoThumbs = photos.length > 0
            ? photos.map(photo => {

                const url = URL.createObjectURL(photo.blob);

                measurePhotoObjectUrls.push(url);

                return `
                    <div class="measure-photo-thumb">

                        <img
                            src="${url}"
                            alt="Foto zur Maßnahme">

                        <button
                            type="button"
                            class="measure-photo-move"
                            ${aktionAttr('click', 'onMeasurePhotoMove', photo.id, measure.id)}
                            title="Zu einer anderen Maßnahme verschieben"
                            aria-label="Foto verschieben">
                            ⇄
                        </button>

                        <button
                            type="button"
                            class="measure-photo-delete"
                            ${aktionAttr('click', 'onMeasurePhotoDelete', photo.id, measure.id)}
                            title="Foto löschen"
                            aria-label="Foto löschen">
                            ✕
                        </button>

                    </div>
                `;

            }).join('')
            : (measure.photoThumbnails || []).map((t, ti) => `
                <div class="measure-photo-thumb measure-photo-thumb-readonly" title="Nur Vorschau — Originalfoto liegt auf einem anderen Gerät">
                    <img src="${escapeHtml(sicheresVorschaubild(t && t.dataUrl))}" alt="Vorschaubild zur Maßnahme">
                    <button type="button" class="measure-photo-move" ${aktionAttr('click', 'onMeasureThumbMove', measure.id, ti)}
                        title="Zu einer anderen Maßnahme verschieben" aria-label="Vorschau verschieben">⇄</button>
                    <button type="button" class="measure-photo-delete" ${aktionAttr('click', 'onMeasureThumbDelete', measure.id, ti)}
                        title="Vorschau entfernen" aria-label="Vorschau entfernen">✕</button>
                </div>
            `).join('');


        // ------------------------------------------------------------------
        // Maßnahmen-Karte
        // ------------------------------------------------------------------

        return `
            <div class="measure-card card" data-measure-id="${escapeHtml(measure.id)}">

                <!-- ====================================================== -->
                <!-- FRAGE -->
                <!-- ====================================================== -->

                <div class="measure-question">

                    <span class="measure-number">
                        ${index + 1}.
                    </span>

                    <span class="measure-question-text">
                        ${escapeHtml(questionText)}
                        ${measure.vorbegehung ? `<br><span class="vorbegehung-badge">↻ ${escapeHtml(vorbegehungHinweis(measure))}</span>` : ''}
                    </span>

                </div>


                <!-- ====================================================== -->
                <!-- FOTOS -->
                <!-- ====================================================== -->

                <div class="measure-photos">

                    <div class="measure-photos-header">

                        <span class="label">
                            Fotos
                        </span>


                        <!-- ------------------------------------------------ -->
                        <!-- KAMERA -->
                        <!-- ------------------------------------------------ -->

                        <button
                            type="button"
                            class="btn-link"
                            ${aktionAttr('click', 'openMeasureCamera', measure.id)}>
                            📷 Kamera öffnen
                        </button>


                        <!-- ------------------------------------------------ -->
                        <!-- FOTOS AUS GALERIE -->
                        <!-- ------------------------------------------------ -->

                        <label
                            class="btn-link"
                            for="photo-input-${escapeHtml(measure.id)}">
                            🖼️ Aus Fotos auswählen
                        </label>


                        <input
                            type="file"
                            id="photo-input-${escapeHtml(measure.id)}"
                            accept="image/*"
                            multiple
                            style="display:none;"
                            ${aktionAttr('change', 'onMeasurePhotosCaptured', measure.id, '$files')} data-reset-value>


                        <!-- ------------------------------------------------ -->
                        <!-- AUS DER FOTODOKUMENTATION (ab 1.55-37 / 1.60-9) -->
                        <!-- ------------------------------------------------ -->

                        <button
                            type="button"
                            class="btn-link"
                            ${aktionAttr('click', 'onMeasureFromFotodoku', measure.id)}>
                            📂 Aus Fotodokumentation
                        </button>

                    </div>


                    <!-- ---------------------------------------------------- -->
                    <!-- FOTO-VORSCHAU -->
                    <!-- ---------------------------------------------------- -->

                    ${
                        (photos.length > 0 || (measure.photoThumbnails && measure.photoThumbnails.length > 0))
                            ? `
                                <div class="measure-photo-grid">
                                    ${photoThumbs}
                                </div>
                              `
                            : ''
                    }

                </div>


                <!-- ====================================================== -->
                <!-- MASSNAHME -->
                <!-- ====================================================== -->

                <div class="measure-answer">

                    <span class="measure-answer-label">
                        Maßnahme
                    </span>

                    <textarea
                        ${FREIE_PUNKT_IDS.indexOf(measure.itemId) !== -1 ? 'placeholder="Maßnahme frei eintragen …"' : ''}
                        ${aktionAttr('input', 'updateMeasureField', measure.id, 'description', '$value')}>${escapeHtml(measure.description || '')}</textarea>

                    ${typeof massnahmeHinweis === 'function' && massnahmeHinweis(measure.itemId)
                        ? `<p class="measure-hinweis">ℹ️ ${escapeHtml(massnahmeHinweis(measure.itemId))}</p>`
                        : ''}

                    ${typeof massnahmeQrHtml === 'function' ? massnahmeQrHtml(measure.itemId) : ''}


                    ${
                        (state.comments && state.comments[measure.itemId])
                            ? `
                                <p class="measure-comment">
                                    Kommentar: ${escapeHtml(state.comments[measure.itemId])}
                                </p>
                              `
                            : ''
                    }

                </div>


                <!-- ====================================================== -->
                <!-- STATUS -->
                <!-- ====================================================== -->

                <div class="measure-status-row">

                    <span class="label">
                        Status
                    </span>

                    <select
                        class="status-badge ${escapeHtml(sichererStatus(measure.status))}"
                        ${aktionAttr('change', 'onMeasureStatusChange', measure.id, '$el')}>

                        <option
                            value="offen"
                            ${measure.status === 'offen' ? 'selected' : ''}>
                            Offen
                        </option>

                        <option
                            value="bearbeitung"
                            ${measure.status === 'bearbeitung' ? 'selected' : ''}>
                            In Bearbeitung
                        </option>

                        <option
                            value="erledigt"
                            ${measure.status === 'erledigt' ? 'selected' : ''}>
                            Erledigt
                        </option>

                    </select>

                    <span class="label zustaendig-label">
                        Zuständig
                    </span>

                    <select
                        class="status-badge zustaendig-badge ${sichereZustaendigkeit(measure.zustaendig) ? 'gesetzt' : 'leer'}"
                        aria-label="Zuständig für die Abstellung"
                        ${aktionAttr('change', 'onMeasureZustaendigChange', measure.id, '$el')}>

                        <option value="" ${sichereZustaendigkeit(measure.zustaendig) ? '' : 'selected'}>
                            Nicht zugeordnet
                        </option>
                        ${ZUSTAENDIGKEITEN.map(z => `
                        <option value="${escapeHtml(z.wert)}" ${sichereZustaendigkeit(measure.zustaendig) === z.wert ? 'selected' : ''}>
                            ${escapeHtml(z.text)}
                        </option>`).join('')}

                    </select>

                </div>

            </div>
        `;

    }).join('');
}


// --------------------------------------------------------------------------
// Absicherung von Werten aus importierten Dateien / Team-Archiv (1.54-5)
// --------------------------------------------------------------------------

// Nur echte eingebettete Bilder als Vorschau zulassen. Alles andere (z. B.
// ein praeparierter Wert mit Anfuehrungszeichen oder javascript:) wird
// verworfen.
function sicheresVorschaubild(dataUrl) {
    const s = String(dataUrl || '');
    return /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s) ? s : '';
}

// Status nur aus den bekannten Werten - wird auch als CSS-Klasse genutzt.
function sichererStatus(status) {
    return ['offen', 'bearbeitung', 'erledigt'].includes(status) ? status : 'offen';
}

// Zuständigkeit (ab 1.55-24) - nur bekannte Werte speichern.
function onMeasureZustaendigChange(measureId, selectEl) {
    const wert = sichereZustaendigkeit(selectEl.value);
    updateMeasureField(measureId, 'zustaendig', wert);
    selectEl.className = 'status-badge zustaendig-badge ' + (wert ? 'gesetzt' : 'leer');
}

// Ersetzt den frueheren Inline-Handler am Status-Auswahlfeld.
function onMeasureStatusChange(measureId, selectEl) {
    const wert = sichererStatus(selectEl.value);
    updateMeasureField(measureId, 'status', wert);
    selectEl.className = 'status-badge ' + wert;
}


// ==========================================================================
// KAMERA ÖFFNEN
// ==========================================================================

function openMeasureCamera(measureId) {

    const existingInput =
        document.getElementById(
            `camera-input-${measureId}`
        );


    if (existingInput) {
        existingInput.click();
        return;
    }


    // Temporäres Kamera-Input erzeugen
    const cameraInput =
        document.createElement('input');


    cameraInput.type = 'file';

    // Nur Bilder
    cameraInput.accept = 'image/*';

    // Rückseitige Kamera bevorzugen
    cameraInput.setAttribute(
        'capture',
        'environment'
    );

    // Eine Aufnahme pro Kamera-Aufruf
    cameraInput.multiple = false;

    cameraInput.id =
        `camera-input-${measureId}`;

    cameraInput.style.display = 'none';


    // ----------------------------------------------------------------------
    // Nach der Aufnahme
    // ----------------------------------------------------------------------

    cameraInput.addEventListener(
        'change',
        async () => {

            if (
                cameraInput.files &&
                cameraInput.files.length > 0
            ) {

                await onMeasurePhotosCaptured(
                    measureId,
                    cameraInput.files
                );
            }


            // Temporäres Element entfernen
            cameraInput.remove();
        }
    );


    document.body.appendChild(
        cameraInput
    );


    // Kamera öffnen
    cameraInput.click();
}


// ==========================================================================
// FOTOS AUFNEHMEN / SPEICHERN
// ==========================================================================

async function onMeasurePhotosCaptured(
    measureId,
    fileList
) {

    const files =
        Array.from(fileList).filter(
            file =>
                file.type &&
                file.type.startsWith('image/')
        );


    if (files.length === 0) {
        return;
    }


    let failed = 0;


    // ----------------------------------------------------------------------
    // Fotos verarbeiten
    // ----------------------------------------------------------------------

    for (const file of files) {

        try {

            const blob =
                await resizeImageFile(file);


            const record =
                await addPhoto(
                    blob,
                    '',
                    measureId
                );

            // Kleines Vorschaubild zusaetzlich im state.measures ablegen
            // (Teil des JSON-Exports/Server-Speicherns) - im Unterschied zum
            // Blob in IndexedDB ist das die einzige Version, die beim
            // Laden einer Begehung auf einem ANDEREN Geraet (z. B. aus dem
            // Team-Archiv) ueberhaupt verfuegbar ist, da IndexedDB
            // geraetegebunden ist. Bewusst klein gehalten (220px, niedrige
            // Qualitaet), um die Dateigroesse fuer den Mail-Versand nicht
            // relevant zu vergroessern.
            try {
                const thumbBlob = await resizeImageFile(file, 220, 0.55);
                const thumbDataUrl = await blobToDataUrl(thumbBlob);
                const measure = state.measures.find(m => m.id === measureId);
                if (measure) {
                    if (!measure.photoThumbnails) measure.photoThumbnails = [];
                    measure.photoThumbnails.push({ photoId: record.id, dataUrl: thumbDataUrl });
                    saveState();
                }
            } catch (thumbErr) {
                console.warn('Vorschaubild konnte nicht erzeugt werden:', thumbErr);
            }

        } catch (err) {

            console.error(
                'Foto konnte nicht verarbeitet werden:',
                err
            );

            failed++;
        }
    }


    // Karten neu laden
    await renderMeasures();


    // ----------------------------------------------------------------------
    // Rückmeldung
    // ----------------------------------------------------------------------

    if (failed > 0) {

        showToast(
            `${failed} Foto(s) konnten nicht gespeichert werden`,
            'error'
        );

    } else {

        showToast(
            files.length > 1
                ? `${files.length} Fotos hinzugefügt`
                : 'Foto hinzugefügt'
        );
    }
}


// ==========================================================================
// FOTO AUS DER FOTODOKUMENTATION ÜBERNEHMEN (ab 1.55-37 / 1.60-9)
// ==========================================================================
// Die Fotoseite zeigt alle Fotos ohne Maßnahme. „Übernehmen“ VERSCHIEBT ein
// Foto zur Maßnahme (es wird nicht kopiert): Es steht danach nur noch hier,
// erscheint im PDF genau einmal und belegt keinen zusätzlichen Speicher.
// Rückweg: ✕ am Foto → „Zurück in die Fotodokumentation“.

async function vorschauAnMassnahme(measureId, photo) {
    const measure = state.measures.find(m => m.id === measureId);
    if (!measure) return;
    if (!measure.photoThumbnails) measure.photoThumbnails = [];
    if (measure.photoThumbnails.some(t => t.photoId === photo.id)) return;
    try {
        const thumbBlob = await resizeImageFile(photo.blob, 220, 0.55);
        measure.photoThumbnails.push({ photoId: photo.id, dataUrl: await blobToDataUrl(thumbBlob) });
    } catch (err) {
        console.warn('Vorschaubild konnte nicht erzeugt werden:', err);
    }
}

function fotosAusFotodokuWaehlen(fotos, measureId) {
    return new Promise(resolve => {
        const idx = state.measures.findIndex(m => m.id === measureId);
        const urls = [];
        const kacheln = fotos.map(p => {
            const url = URL.createObjectURL(p.blob);
            urls.push(url);
            const kommentar = (p.comment || '').trim();
            return `<label class="fd-kachel">
                <input type="checkbox" value="${escapeHtml(p.id)}">
                <img src="${url}" alt="Foto aus der Fotodokumentation">
                <span class="fd-haken" aria-hidden="true">✓</span>
                ${kommentar ? `<span class="fd-kommentar">${escapeHtml(kommentar.length > 60 ? kommentar.slice(0, 58) + ' …' : kommentar)}</span>` : ''}
            </label>`;
        }).join('');
        const overlay = document.createElement('div');
        overlay.className = 'srv-overlay';
        overlay.innerHTML = `
            <div class="srv-box fd-box" role="dialog" aria-modal="true" aria-labelledby="fd-titel">
                <div class="srv-kopf"><div><h2 class="srv-titel" id="fd-titel">Aus Fotodokumentation übernehmen</h2>
                <p class="srv-sub">${escapeHtml(idx >= 0 ? massnahmeKurz(state.measures[idx], idx) : 'Maßnahme')}</p></div>
                <button type="button" class="srv-x" aria-label="Schließen">×</button></div>
                <div class="srv-inhalt">
                    <p class="fd-hinweis">Fotos antippen, die zu dieser Maßnahme gehören. Sie werden hierher <strong>verschoben</strong> und stehen danach nicht mehr auf der Fotoseite.</p>
                    <div class="fd-raster">${kacheln}</div>
                    <div class="srv-aktionen">
                        <button type="button" class="btn btn-primary" data-fd="ok" disabled>Übernehmen</button>
                        <button type="button" class="btn btn-secondary" data-fd="abbrechen">Abbrechen</button>
                    </div>
                </div>
            </div>`;
        document.body.appendChild(overlay);
        document.documentElement.classList.add('srv-offen');
        const ok = overlay.querySelector('[data-fd="ok"]');
        const gewaehlt = () => Array.from(overlay.querySelectorAll('.fd-raster input:checked')).map(i => i.value);
        overlay.querySelector('.fd-raster').addEventListener('change', () => {
            const n = gewaehlt().length;
            ok.disabled = n === 0;
            ok.textContent = n > 1 ? n + ' Fotos übernehmen' : (n === 1 ? '1 Foto übernehmen' : 'Übernehmen');
        });
        const ende = wert => {
            overlay.remove();
            urls.forEach(u => URL.revokeObjectURL(u));
            document.documentElement.classList.remove('srv-offen');
            document.removeEventListener('keydown', taste);
            resolve(wert);
        };
        function taste(e) { if (e.key === 'Escape') ende([]); }
        document.addEventListener('keydown', taste);
        overlay.addEventListener('click', e => { if (e.target === overlay) ende([]); });
        overlay.querySelector('.srv-x').addEventListener('click', () => ende([]));
        overlay.querySelector('[data-fd="abbrechen"]').addEventListener('click', () => ende([]));
        ok.addEventListener('click', () => ende(gewaehlt()));
    });
}

async function onMeasureFromFotodoku(measureId) {
    let fotos;
    try {
        fotos = await getUnlinkedPhotos();
    } catch (err) {
        console.error('Fotos konnten nicht geladen werden:', err);
        showToast('Fotos konnten nicht geladen werden', 'error');
        return;
    }
    if (!fotos.length) {
        showToast('Auf der Fotoseite liegen auf diesem Gerät keine Fotos', 'hinweis');
        return;
    }
    const ids = await fotosAusFotodokuWaehlen(fotos, measureId);
    if (!ids.length) return;
    let fehler = 0;
    const uebernommen = [];
    for (const id of ids) {
        const foto = fotos.find(p => p.id === id);
        try {
            await updatePhotoMeasure(id, measureId);
            if (foto) await vorschauAnMassnahme(measureId, foto);
            uebernommen.push(id);
        } catch (err) {
            console.error('Foto konnte nicht übernommen werden:', err);
            fehler++;
        }
    }
    saveState();
    await renderMeasures();
    if (fehler) {
        showToast(`${fehler} Foto(s) konnten nicht übernommen werden`, 'error');
        return;
    }
    zeigeRueckgaengig(uebernommen.length > 1 ? uebernommen.length + ' Fotos übernommen' : 'Foto übernommen', async () => {
        for (const id of uebernommen) await updatePhotoMeasure(id, null);
        const m = state.measures.find(x => x.id === measureId);
        if (m && m.photoThumbnails) m.photoThumbnails = m.photoThumbnails.filter(t => !uebernommen.includes(t.photoId));
        saveState();
        await renderMeasures();
    });
}

async function onMeasurePhotoZurFotodoku(photoId, measureId) {
    try {
        await updatePhotoMeasure(photoId, null);
        const measure = state.measures.find(m => m.id === measureId);
        const thumb = measure && measure.photoThumbnails ? measure.photoThumbnails.find(t => t.photoId === photoId) : null;
        if (measure && measure.photoThumbnails) measure.photoThumbnails = measure.photoThumbnails.filter(t => t.photoId !== photoId);
        saveState();
        await renderMeasures();
        zeigeRueckgaengig('Foto liegt wieder in der Fotodokumentation', async () => {
            await updatePhotoMeasure(photoId, measureId);
            const m = state.measures.find(x => x.id === measureId);
            if (m && thumb) {
                m.photoThumbnails = m.photoThumbnails || [];
                if (!m.photoThumbnails.some(t => t.photoId === photoId)) m.photoThumbnails.push(thumb);
            }
            saveState();
            await renderMeasures();
        });
    } catch (err) {
        console.error('Foto konnte nicht zurückgelegt werden:', err);
        showToast('Foto konnte nicht zurückgelegt werden', 'error');
    }
}


// ==========================================================================
// FOTO LÖSCHEN
// ==========================================================================

// ab 1.60-7 / 1.55-36: Löschen nur nach Rückfrage, danach einige Sekunden
// „Rückgängig“. Ein versehentlich falsch zugeordnetes Foto lässt sich über
// „Verschieben“ einer anderen Maßnahme zuordnen.

function massnahmeKurz(measure, index) {
    const found = measure && measure.itemId ? findItemById(measure.itemId) : null;
    const text = found ? found.item.text : (measure && measure.description) || 'Manuell erfasste Maßnahme';
    const kurz = text.length > 70 ? text.slice(0, 68).trim() + ' …' : text;
    return (index + 1) + '. ' + (measure && measure.itemId ? '[' + measure.itemId + '] ' : '') + kurz;
}

function zeigeRueckgaengig(text, beiRueckgaengig) {
    document.querySelectorAll('.toast').forEach(t => t.remove());
    const toast = document.createElement('div');
    toast.className = 'toast success toast-rueckgaengig';
    toast.setAttribute('role', 'status');
    const kopf = document.createElement('div');
    kopf.className = 'toast-kopf';
    const zeichen = document.createElement('span');
    zeichen.className = 'toast-zeichen';
    zeichen.setAttribute('aria-hidden', 'true');
    zeichen.textContent = '✓';
    const titel = document.createElement('strong');
    titel.className = 'toast-titel';
    titel.textContent = text;
    const knopf = document.createElement('button');
    knopf.type = 'button';
    knopf.className = 'toast-knopf';
    knopf.textContent = 'Rückgängig';
    kopf.append(zeichen, titel, knopf);
    toast.append(kopf);
    let erledigt = false;
    knopf.addEventListener('click', async ev => {
        ev.stopPropagation();
        if (erledigt) return;
        erledigt = true;
        toast.remove();
        try { await beiRueckgaengig(); showToast('Wiederhergestellt'); }
        catch (err) { console.error(err); showToast('Wiederherstellen fehlgeschlagen', 'error'); }
    });
    toast.addEventListener('click', () => toast.remove());
    document.body.appendChild(toast);
    setTimeout(() => { erledigt = true; toast.remove(); }, 8000);
}

async function fotoLoeschenFragen(titel, hinweis, mitFotodoku) {
    const knoepfe = [
        { w: 'loeschen', text: 'Löschen', art: 'warn' },
        { w: 'verschieben', text: 'Stattdessen verschieben …' }
    ];
    // ab 1.55-37 / 1.60-9: Foto ohne Löschen zurück auf die Fotoseite legen
    if (mitFotodoku) knoepfe.push({ w: 'fotodoku', text: 'Zurück in die Fotodokumentation' });
    knoepfe.push({ w: '', text: 'Abbrechen' });
    const wahl = await zeigeHinweisFenster({
        titel,
        sub: 'Aktionsplan',
        punkte: [hinweis, 'Gehört das Foto zu einer anderen Maßnahme, besser „Verschieben“ wählen.'],
        knoepfe
    });
    return wahl;
}

async function zielMassnahmeWaehlen(vonMeasureId) {
    const andere = state.measures.map((m, i) => ({ m, i })).filter(x => x.m.id !== vonMeasureId);
    if (andere.length === 0) {
        showToast('Es gibt keine andere Maßnahme', 'hinweis');
        return null;
    }
    const wahl = await zeigeHinweisFenster({
        titel: 'Foto verschieben',
        sub: 'Zu welcher Maßnahme gehört das Foto?',
        punkte: andere.map(x => ({ text: massnahmeKurz(x.m, x.i), w: x.m.id })),
        knoepfe: [{ w: '', text: 'Abbrechen' }]
    });
    return wahl || null;
}

async function onMeasurePhotoMove(photoId, measureId) {
    const ziel = await zielMassnahmeWaehlen(measureId);
    if (!ziel) return;
    try {
        await updatePhotoMeasure(photoId, ziel);
        const von = state.measures.find(m => m.id === measureId);
        const nach = state.measures.find(m => m.id === ziel);
        if (von && von.photoThumbnails) {
            const t = von.photoThumbnails.filter(x => x.photoId === photoId);
            von.photoThumbnails = von.photoThumbnails.filter(x => x.photoId !== photoId);
            if (nach) nach.photoThumbnails = (nach.photoThumbnails || []).concat(t);
        }
        saveState();
        await renderMeasures();
        const idx = state.measures.findIndex(m => m.id === ziel);
        showToast('Foto verschoben zu Maßnahme ' + (idx + 1));
    } catch (err) {
        console.error('Foto konnte nicht verschoben werden:', err);
        showToast('Foto konnte nicht verschoben werden', 'error');
    }
}

// Vorschaubilder ohne Original auf diesem Gerät (Begehung aus dem Team-Archiv)
async function onMeasureThumbMove(measureId, index) {
    const von = state.measures.find(m => m.id === measureId);
    if (!von || !von.photoThumbnails || !von.photoThumbnails[index]) return;
    const ziel = await zielMassnahmeWaehlen(measureId);
    if (!ziel) return;
    const nach = state.measures.find(m => m.id === ziel);
    if (!nach) return;
    const [t] = von.photoThumbnails.splice(index, 1);
    nach.photoThumbnails = (nach.photoThumbnails || []).concat([t]);
    saveState();
    await renderMeasures();
    showToast('Vorschau verschoben zu Maßnahme ' + (state.measures.indexOf(nach) + 1));
}

async function onMeasureThumbDelete(measureId, index) {
    const measure = state.measures.find(m => m.id === measureId);
    if (!measure || !measure.photoThumbnails || !measure.photoThumbnails[index]) return;
    const wahl = await fotoLoeschenFragen('Vorschau entfernen?',
        'Die Vorschau wird aus dieser Maßnahme entfernt. Das Originalfoto auf dem anderen Gerät bleibt unberührt.');
    if (wahl === 'verschieben') return onMeasureThumbMove(measureId, index);
    if (wahl !== 'loeschen') return;
    const [t] = measure.photoThumbnails.splice(index, 1);
    saveState();
    await renderMeasures();
    zeigeRueckgaengig('Vorschau entfernt', async () => {
        const m = state.measures.find(x => x.id === measureId);
        if (!m) throw new Error('Maßnahme nicht mehr vorhanden');
        m.photoThumbnails = m.photoThumbnails || [];
        m.photoThumbnails.splice(Math.min(index, m.photoThumbnails.length), 0, t);
        saveState();
        await renderMeasures();
    });
}

async function onMeasurePhotoDelete(
    photoId,
    measureId
) {

    const wahl = await fotoLoeschenFragen('Foto löschen?',
        'Das Foto wird aus dieser Maßnahme und von diesem Gerät gelöscht.', true);
    if (wahl === 'verschieben') return onMeasurePhotoMove(photoId, measureId);
    if (wahl === 'fotodoku') return onMeasurePhotoZurFotodoku(photoId, measureId);
    if (wahl !== 'loeschen') return;

    try {

        // für „Rückgängig“ merken
        const sicherung = (await getAllPhotos()).find(p => p.id === photoId) || null;
        const measureVorher = state.measures.find(m => m.id === measureId);
        const thumbVorher = measureVorher && measureVorher.photoThumbnails
            ? measureVorher.photoThumbnails.find(t => t.photoId === photoId) : null;

        await deletePhoto(photoId);

        const measure = state.measures.find(m => m.id === measureId);
        if (measure && measure.photoThumbnails) {
            measure.photoThumbnails = measure.photoThumbnails.filter(t => t.photoId !== photoId);
            saveState();
        }

        await renderMeasures();

        if (sicherung) {
            zeigeRueckgaengig('Foto gelöscht', async () => {
                await restorePhotos([sicherung]);
                const m = state.measures.find(x => x.id === measureId);
                if (m && thumbVorher) {
                    m.photoThumbnails = m.photoThumbnails || [];
                    if (!m.photoThumbnails.some(t => t.photoId === photoId)) m.photoThumbnails.push(thumbVorher);
                    saveState();
                }
                await renderMeasures();
            });
        } else {
            showToast('Foto gelöscht');
        }

    } catch (err) {

        console.error(
            'Foto konnte nicht gelöscht werden:',
            err
        );

        showToast(
            'Foto konnte nicht gelöscht werden',
            'error'
        );
    }
}


// ==========================================================================
// MASSNAHMEN-FELD AKTUALISIEREN
// ==========================================================================

function updateMeasureField(
    id,
    field,
    value
) {

    const measure =
        state.measures.find(
            m => m.id === id
        );


    if (!measure) {
        return;
    }


    measure[field] = value;

    saveState();
}


// ==========================================================================
// UNTERSCHRIFTEN-CANVAS
// ==========================================================================

function initSignaturePad(
    key,
    canvasId
) {

    const canvas =
        document.getElementById(
            canvasId
        );


    if (!canvas) {
        return;
    }


    const ratio =
        window.devicePixelRatio || 1;


    const rect =
        canvas.getBoundingClientRect();


    canvas.width =
        rect.width * ratio;

    canvas.height =
        rect.height * ratio;


    const ctx =
        canvas.getContext('2d');


    ctx.scale(
        ratio,
        ratio
    );


    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1c2226';


    let drawing = false;
    let hasStroke = false;


    // ----------------------------------------------------------------------
    // Touch-/Mausposition
    // ----------------------------------------------------------------------

    function pos(e) {

        const r =
            canvas.getBoundingClientRect();


        const point =
            e.touches
                ? e.touches[0]
                : e;


        return {
            x: point.clientX - r.left,
            y: point.clientY - r.top
        };
    }


    // ----------------------------------------------------------------------
    // Start
    // ----------------------------------------------------------------------

    function start(e) {

        e.preventDefault();

        drawing = true;
        hasStroke = true;


        const p = pos(e);

        ctx.beginPath();

        ctx.moveTo(
            p.x,
            p.y
        );
    }


    // ----------------------------------------------------------------------
    // Zeichnen
    // ----------------------------------------------------------------------

    function move(e) {

        if (!drawing) {
            return;
        }


        e.preventDefault();


        const p = pos(e);


        ctx.lineTo(
            p.x,
            p.y
        );


        ctx.stroke();
    }


    // ----------------------------------------------------------------------
    // Ende
    // ----------------------------------------------------------------------

    function end() {

        if (!drawing) {
            return;
        }


        drawing = false;


        state.signatures[key] =
            canvas.toDataURL(
                'image/png'
            );


        saveState();
    }


    // ----------------------------------------------------------------------
    // Maus
    // ----------------------------------------------------------------------

    canvas.addEventListener(
        'mousedown',
        start
    );

    canvas.addEventListener(
        'mousemove',
        move
    );

    window.addEventListener(
        'mouseup',
        end
    );


    // ----------------------------------------------------------------------
    // Touch / iPad
    // ----------------------------------------------------------------------

    canvas.addEventListener(
        'touchstart',
        start,
        { passive: false }
    );

    canvas.addEventListener(
        'touchmove',
        move,
        { passive: false }
    );

    canvas.addEventListener(
        'touchend',
        end
    );


    // ----------------------------------------------------------------------
    // Pad speichern
    // ----------------------------------------------------------------------

    signaturePads[key] = {

        canvas,
        ctx,
        ratio,

        clear: () => {

            ctx.clearRect(
                0,
                0,
                canvas.width,
                canvas.height
            );


            hasStroke = false;


            state.signatures[key] =
                null;


            saveState();
        }
    };
}


// ==========================================================================
// UNTERSCHRIFTEN WIEDERHERSTELLEN
// ==========================================================================

function restoreSignatures() {

    Object.keys(
        signaturePads
    ).forEach(key => {

        const dataUrl =
            state.signatures[key];


        const pad =
            signaturePads[key];


        if (!dataUrl || !pad) {
            return;
        }


        const img =
            new Image();


        img.onload = () => {

            pad.ctx.clearRect(
                0,
                0,
                pad.canvas.width,
                pad.canvas.height
            );


            pad.ctx.drawImage(
                img,
                0,
                0,
                pad.canvas.width /
                    pad.ratio,
                pad.canvas.height /
                    pad.ratio
            );
        };


        img.src = dataUrl;
    });
}


// ==========================================================================
// PDF
// ==========================================================================
//
// buildPdf(), pdfFilename() sowie das komplette Export-Menü
// (Modus-Auswahl, Drucken, Teilen, Mail) leben zentral in app.js.
// ==========================================================================


// ==========================================================================
// INITIALISIERUNG
// ==========================================================================

document.addEventListener(
    'DOMContentLoaded',
    () => {

        // --------------------------------------------------------------
        // Unterschriften
        // --------------------------------------------------------------

        initSignaturePad(
            'pruefer',
            'sig-pruefer-canvas'
        );

        initSignaturePad(
            'marktleitung',
            'sig-marktleitung-canvas'
        );


        // --------------------------------------------------------------
        // Prüfername
        // --------------------------------------------------------------

        const sigPrueferName =
            document.getElementById(
                'sig-pruefer-name'
            );


        if (sigPrueferName) {

            sigPrueferName.value =
                state.companyInfo.pruefername || '';


            sigPrueferName.addEventListener(
                'change',
                () => {

                    state.companyInfo.pruefername =
                        sigPrueferName.value;


                    saveState();

                    renderCompanyInfoStrip();
                }
            );
        }


        // --------------------------------------------------------------
        // Marktleitungsname
        // --------------------------------------------------------------

        const sigMarktleitungName =
            document.getElementById(
                'sig-marktleitung-name'
            );


        if (sigMarktleitungName) {

            // ab 1.55-31: "Verantwortliche Person" – vorbelegt mit der
            // Marktleitung, eine Änderung hier ändert die Betriebsdaten NICHT.
            sigMarktleitungName.value =
                unterschriftName(state.companyInfo);


            sigMarktleitungName.addEventListener(
                'change',
                () => {

                    const name = sigMarktleitungName.value.trim();
                    const ml = String(state.companyInfo.marktleitung || '').trim();

                    state.companyInfo.verantwortlich =
                        name === ml ? '' : name;

                    if (!name) {
                        sigMarktleitungName.value = ml;
                    }

                    saveState();
                }
            );
        }


        // --------------------------------------------------------------
        // Maßnahmen anzeigen
        // --------------------------------------------------------------

        renderMeasures();


        // --------------------------------------------------------------
        // Unterschriften wiederherstellen
        // --------------------------------------------------------------

        restoreSignatures();


        // --------------------------------------------------------------
        // Prüfer-Unterschrift löschen
        // --------------------------------------------------------------

        const clearPruefer =
            document.getElementById(
                'clear-sig-pruefer'
            );


        if (clearPruefer) {

            clearPruefer.addEventListener(
                'click',
                () => {

                    if (
                        signaturePads.pruefer
                    ) {
                        signaturePads.pruefer.clear();
                    }
                }
            );
        }


        // --------------------------------------------------------------
        // Marktleitung-Unterschrift löschen
        // --------------------------------------------------------------

        const clearMarktleitung =
            document.getElementById(
                'clear-sig-marktleitung'
            );


        if (clearMarktleitung) {

            clearMarktleitung.addEventListener(
                'click',
                () => {

                    if (
                        signaturePads.marktleitung
                    ) {
                        signaturePads.marktleitung.clear();
                    }
                }
            );
        }


        // --------------------------------------------------------------
        // Speichern
        // --------------------------------------------------------------

        const btnSave =
            document.getElementById(
                'btn-save-measures'
            );


        if (btnSave) {

            btnSave.addEventListener('click', speichernMitTeamArchiv);
        }

    }
);