// ==========================================================================
// ASiC Handel — Excel-Dateien (.xlsx) ohne Zusatzbibliothek (ab Rev. 1.60)
// ==========================================================================
// Gemeinsam genutzt von ASA-Bericht (asa-bericht.js) und Begehungsplanung
// (planung.js). ZIP ohne Kompression (gespeichert) mit CRC-32 – Excel,
// Numbers und LibreOffice lesen das problemlos.
//
// xlsxErstellen([{ name, titel?, kopf?, breiten?, zeilen: [[wert | {v, s}]] }]) -> Blob
// Stile (s): 0 normal, 1 Kopf (weiß auf rot), 2 fett, 3 Prozent, 4 Datum,
//            5 Titel, 6 rot hinterlegt, 7 gelb, 8 grün, 9 grau
// xlsxDatum('2026-11-29') -> {v: Excel-Datumswert, s: 4}
// ==========================================================================

(function () {
    'use strict';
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
            ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="${ns}spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd.mm.yyyy"/></numFmts><fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FFCC071E"/><name val="Calibri"/></font></fonts><fills count="7"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFCC071E"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF8D7DA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF3CD"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFD4EDDA"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE9ECEF"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="10"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="9" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="4" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="2" fillId="5" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="0" fontId="0" fillId="6" borderId="0" xfId="0" applyFill="1"/></cellXfs><cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles></styleSheet>`]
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

    window.xlsxErstellen = xlsx;
    window.xlsxDatum = excelDatum;
})();
