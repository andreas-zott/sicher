<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – PDF-Archiv (ab Rev. 1.55-3)
|--------------------------------------------------------------------------
|
| POST {aktion:'ablegen', markt, datum, art, name, pdf (Base64)}
|      Legt ein in der App erstelltes PDF im PDF-Ordner ab.
|      Ab 1.55-28 zusätzlich {eingelesen: true, original: '<Dateiname>'}
|      für Alt-PDFs, die ein Administrator über altbestand.html einliest
|      (nur mit Administrator-Sitzung, sonst ohne Wirkung).
|      Erlaubt für alle angemeldeten Konten (bzw. ohne Anmeldung mit
|      Zugriffsschlüssel).
| POST {aktion:'loeschen', id}  ein PDF endgültig löschen (ab 1.55-7; nur
|      Administratoren und nur mit eingeschaltetem "Löschen im Archiv")
| GET  ?aktion=liste            Liste der abgelegten PDFs
| GET  ?aktion=datei&id=<id>    ein PDF ansehen
|      Nur mit Anmeldung und dem Recht "PDF-Archiv einsehen"
|      (Administratoren immer). Jeder Abruf steht im Anmeldeprotokoll.
|
| Ablage: <pdfOrdner>/Markt_<Nr>/<Datum>_<Art>_<Uhrzeit>.pdf
|         (Jahresberichte ab 1.55-14: <pdfOrdner>/Jahresberichte/...)
|         pdfOrdner aus config.php (z. B. ein eingebundenes Netzlaufwerk),
|         sonst <Datenordner>/pdf. Das Verzeichnis der Ablagen (wer, wann,
|         Prüfsumme) liegt in <Datenordner>/_pdf/index.json, damit im
|         PDF-Ordner nur PDFs liegen.
|
|--------------------------------------------------------------------------
*/

header('Content-Type: application/json; charset=utf-8');

$asicConfig = require __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
$asicConfig = is_array($asicConfig) ? $asicConfig : [];
require_once __DIR__ . DIRECTORY_SEPARATOR . 'schutz.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';

$datenOrdner = (string) ($asicConfig['datenOrdner'] ?? '');
$grenzen = asicGrenzen($asicConfig);
$pdfMaxMB = isset($asicConfig['pdfMaxMB']) && is_numeric($asicConfig['pdfMaxMB']) ? max(1, (int) $asicConfig['pdfMaxMB']) : 14;

if ($datenOrdner === '' || !is_dir($datenOrdner)) {
    asicJson(500, ['ok' => false, 'message' => 'Der Datenordner ist nicht erreichbar (siehe pruefen.php).']);
}

asicZugriffPruefen($asicConfig, $datenOrdner, $grenzen, 'pdf.php');
// Ab 1.55-11: Eine App unter einer in 'ohneAnmeldung' eingetragenen Adresse
// (z. B. GitHub Pages) darf PDFs ohne Anmeldung ABLEGEN. Ansehen und Löschen
// verlangen weiter eine Sitzung (asicPdfDarfLesen, asicArchivLoeschenPruefen).
$sitzung = asicAnmeldungPruefen($asicConfig, $datenOrdner, false, ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'POST');
$asicFremdeApp = $sitzung === null && asicAnmeldungAktiv($asicConfig);

const ASIC_PDF_ARTEN = [
    'gesamtbericht'  => 'Gesamtbericht',
    'checkliste'     => 'Checkliste',
    'massnahmenplan' => 'Massnahmenplan',
    'fotos'          => 'Fotodokumentation',
    'jahresbericht'  => 'Jahresbericht',   // Ablage im Unterordner "Jahresberichte"
    'teamauswertung' => 'Team-Gesamtauswertung',   // ebenfalls unter "Jahresberichte"
    'asa'            => 'ASA-Bericht',   // ab 1.55-26, ebenfalls unter "Jahresberichte"
    'altbestand'     => 'Altbestand',    // ab 1.55-28: eingelesenes Alt-PDF, das nicht aus der App stammt
];

// Verzeichnis der Ablagen (getrennt vom PDF-Ordner)
function asicPdfIndex(string $datenOrdner, ?callable $aendern = null): array
{
    $ordner = $datenOrdner . DIRECTORY_SEPARATOR . '_pdf';
    if (!is_dir($ordner) && !@mkdir($ordner, 0770, true)) {
        asicJson(500, ['ok' => false, 'message' => 'Der Ordner _pdf im Datenordner lässt sich nicht anlegen.']);
    }
    $datei = $ordner . DIRECTORY_SEPARATOR . 'index.json';
    $sperre = @fopen($ordner . DIRECTORY_SEPARATOR . '.index.lock', 'c');
    if ($sperre === false) {
        asicJson(500, ['ok' => false, 'message' => 'Das PDF-Verzeichnis ist nicht beschreibbar.']);
    }
    flock($sperre, $aendern ? LOCK_EX : LOCK_SH);
    $roh = is_file($datei) ? @file_get_contents($datei) : '';
    $d = $roh ? json_decode($roh, true) : null;
    if (!is_array($d) || !isset($d['eintraege']) || !is_array($d['eintraege'])) {
        $d = ['version' => 1, 'eintraege' => []];
    }
    if ($aendern) {
        $neu = $aendern($d);
        if (is_array($neu)) {
            $tmp = $datei . '.tmp';
            if (@file_put_contents($tmp, json_encode($neu, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) !== false) {
                @rename($tmp, $datei);
                @chmod($datei, 0660);
            }
            $d = $neu;
        }
    }
    flock($sperre, LOCK_UN);
    fclose($sperre);
    return $d;
}

function asicPdfDarfLesen(array $config, ?array $sitzung): bool
{
    if (!asicAnmeldungAktiv($config) || $sitzung === null) {
        return false;
    }
    $b = $sitzung['benutzer'] ?? [];
    return ($b['rolle'] ?? '') === 'admin' || !empty($b['pdfLesen']);
}

$methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';

/* ---------------------------------------------------------------- Lesen */
if ($methode === 'GET') {
    $aktion = (string) ($_GET['aktion'] ?? '');
    if (!asicAnmeldungAktiv($asicConfig)) {
        asicJson(403, ['ok' => false, 'grund' => 'anmeldung-aus', 'message' => 'Das PDF-Archiv lässt sich nur mit eingeschalteter Anmeldung in der App ansehen. Die Dateien liegen im PDF-Ordner auf dem Server.']);
    }
    if (!asicPdfDarfLesen($asicConfig, $sitzung)) {
        asicJson(403, ['ok' => false, 'grund' => 'recht', 'message' => 'Für das PDF-Archiv fehlt die Berechtigung. Bitte an einen Administrator wenden.']);
    }
    $pdfOrdner = asicPdfOrdner($asicConfig, false);

    if ($aktion === 'liste') {
        $index = asicPdfIndex($datenOrdner);
        $liste = [];
        foreach ($index['eintraege'] as $id => $e) {
            if (!is_array($e) || $pdfOrdner === null || !is_file($pdfOrdner . DIRECTORY_SEPARATOR . ($e['pfad'] ?? ''))) {
                continue;
            }
            $liste[] = [
                'id' => (string) $id, 'markt' => (string) ($e['markt'] ?? ''), 'datum' => (string) ($e['datum'] ?? ''),
                'art' => (string) ($e['art'] ?? ''), 'artText' => str_replace(['Massnahmen', 'Gefaehrdungs'], ['Maßnahmen', 'Gefährdungs'], ASIC_PDF_ARTEN[$e['art'] ?? ''] ?? 'PDF'),
                'datei' => basename((string) $e['pfad']), 'groesse' => (int) ($e['groesse'] ?? 0),
                'zeit' => (string) ($e['zeit'] ?? ''), 'von' => (string) ($e['vonName'] ?? ''),
                // ab 1.55-28: für die Doppelt-Prüfung beim Einlesen von Alt-PDFs
                'sha256' => (string) ($e['sha256'] ?? ''),
                'eingelesen' => !empty($e['eingelesen']),
                'original' => (string) ($e['original'] ?? ''),
            ];
        }
        usort($liste, function ($a, $b) { return strcmp($b['zeit'], $a['zeit']); });
        asicJson(200, ['ok' => true, 'pdfs' => $liste]);
    }

    if ($aktion === 'datei') {
        $id = (string) ($_GET['id'] ?? '');
        if (!preg_match('/^[a-f0-9]{16}$/', $id)) {
            asicJson(400, ['ok' => false, 'message' => 'Ungültige Angabe.']);
        }
        $index = asicPdfIndex($datenOrdner);
        $e = $index['eintraege'][$id] ?? null;
        $voll = ($pdfOrdner !== null && is_array($e)) ? $pdfOrdner . DIRECTORY_SEPARATOR . (string) $e['pfad'] : '';
        $echt = $voll !== '' ? realpath($voll) : false;
        if ($echt === false || strpos($echt, realpath($pdfOrdner) . DIRECTORY_SEPARATOR) !== 0 || !is_file($echt)) {
            asicJson(404, ['ok' => false, 'message' => 'Das PDF ist nicht mehr vorhanden.']);
        }
        asicProtokoll($datenOrdner, $asicConfig, 'pdf-abruf', (string) $sitzung['kennung'], basename($echt));
        header_remove('Content-Type');
        header('Content-Type: application/pdf');
        header('Content-Length: ' . filesize($echt));
        header('Content-Disposition: inline; filename="' . basename($echt) . '"');
        header('Cache-Control: no-store, private');
        header('X-Content-Type-Options: nosniff');
        readfile($echt);
        exit;
    }
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
}

if ($methode !== 'POST') {
    asicJson(405, ['ok' => false, 'message' => 'Nicht erlaubt.']);
}

/* ---------------------------------------------------------------- Löschen (ab 1.55-7) */
if (($_SERVER['CONTENT_LENGTH'] ?? 0) < 2000 && ($_SERVER['HTTP_X_ASIC'] ?? '') === '1') {
    $kurz = json_decode((string) file_get_contents('php://input', false, null, 0, 2000), true);
    if (is_array($kurz) && ($kurz['aktion'] ?? '') === 'loeschen') {
        asicArchivLoeschenPruefen($asicConfig, $datenOrdner, $sitzung);
        $id = (string) ($kurz['id'] ?? '');
        if (!preg_match('/^[a-f0-9]{16}$/', $id)) {
            asicJson(400, ['ok' => false, 'message' => 'Ungültige Angabe.']);
        }
        $pdfOrdner = asicPdfOrdner($asicConfig, false);
        $geloescht = '';
        $fehler = '';
        asicPdfIndex($datenOrdner, function ($index) use ($id, $pdfOrdner, &$geloescht, &$fehler) {
            $e = $index['eintraege'][$id] ?? null;
            if (!is_array($e)) {
                $fehler = 'Das PDF ist nicht mehr vorhanden.';
                return null;
            }
            if ($pdfOrdner !== null) {
                $voll = $pdfOrdner . DIRECTORY_SEPARATOR . (string) $e['pfad'];
                $echt = realpath($voll);
                if ($echt !== false && strpos($echt, realpath($pdfOrdner) . DIRECTORY_SEPARATOR) === 0 && is_file($echt)) {
                    if (!@unlink($echt)) {
                        $fehler = 'Das PDF lässt sich auf dem Server nicht löschen (Schreibrecht im PDF-Ordner?).';
                        return null;
                    }
                    $ordner = dirname($echt);
                    if ($ordner !== realpath($pdfOrdner) && count(scandir($ordner) ?: []) <= 2) {
                        @rmdir($ordner);
                    }
                }
            }
            $geloescht = basename((string) $e['pfad']);
            unset($index['eintraege'][$id]);
            return $index;
        });
        if ($fehler !== '') {
            asicJson($fehler === 'Das PDF ist nicht mehr vorhanden.' ? 404 : 500, ['ok' => false, 'message' => $fehler]);
        }
        asicProtokoll($datenOrdner, $asicConfig, 'archiv-geloescht', (string) $sitzung['kennung'], 'PDF ' . $geloescht);
        asicJson(200, ['ok' => true, 'datei' => $geloescht]);
    }
}

/* ---------------------------------------------------------------- Ablegen */
$maxBytes = (int) ceil($pdfMaxMB * 1024 * 1024 * 4 / 3) + 4096;
if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $maxBytes) {
    asicJson(413, ['ok' => false, 'message' => 'Das PDF ist zu groß für das Archiv (mehr als ' . $pdfMaxMB . ' MB).']);
}
// Bremse wie beim Speichern
if ($grenzen['speichernMax'] > 0 && asicEreignisse($datenOrdner, 'pdf', $grenzen['speichernFenster'], true) > $grenzen['speichernMax']) {
    asicJson(429, ['ok' => false, 'message' => 'Zu viele PDF-Ablagen in kurzer Zeit. Bitte später erneut versuchen.']);
}

$roh = (string) file_get_contents('php://input', false, null, 0, $maxBytes + 1);
$anfrage = json_decode($roh, true);
if (!is_array($anfrage) || ($anfrage['aktion'] ?? '') !== 'ablegen') {
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
}

$markt = trim((string) ($anfrage['markt'] ?? ''));
$datum = (string) ($anfrage['datum'] ?? '');
$art = (string) ($anfrage['art'] ?? '');
if (!preg_match('/^[A-Za-z0-9-]{1,20}$/', $markt)) {
    asicJson(400, ['ok' => false, 'message' => 'Für das PDF-Archiv fehlt eine gültige Marktnummer.']);
}
if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $datum) || !checkdate((int) substr($datum, 5, 2), (int) substr($datum, 8, 2), (int) substr($datum, 0, 4))) {
    asicJson(400, ['ok' => false, 'message' => 'Für das PDF-Archiv fehlt ein gültiges Datum.']);
}
if (!isset(ASIC_PDF_ARTEN[$art])) {
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte PDF-Art.']);
}
$pdf = base64_decode((string) ($anfrage['pdf'] ?? ''), true);
if ($pdf === false || strlen($pdf) < 100 || strncmp($pdf, '%PDF-', 5) !== 0) {
    asicJson(400, ['ok' => false, 'message' => 'Die Datei ist kein gültiges PDF.']);
}
if (strlen($pdf) > $pdfMaxMB * 1024 * 1024) {
    asicJson(413, ['ok' => false, 'message' => 'Das PDF ist zu groß für das Archiv (mehr als ' . $pdfMaxMB . ' MB).']);
}

// Fremde App ohne Anmeldung: Schalter "PDF-Archiv" des Administrators gilt
// hier auf dem Server (die App kennt ihn nicht). Aus = still nicht ablegen.
if ($asicFremdeApp && !asicTeamEinstellungen($asicConfig, $datenOrdner)['autoPdfArchiv']) {
    asicJson(200, ['ok' => true, 'ausgeschaltet' => true]);
}

$pdfOrdner = asicPdfOrdner($asicConfig);
if ($pdfOrdner === null) {
    asicJson(500, ['ok' => false, 'message' => 'Der PDF-Ordner ist nicht erreichbar oder nicht beschreibbar (siehe pruefen.php).']);
}

$pruefsumme = hash('sha256', $pdf);
$kennung = $sitzung ? (string) $sitzung['kennung'] : '';
$vonName = $sitzung ? (string) ($sitzung['benutzer']['name'] ?? $kennung) : '';

// Ab 1.55-28: Alt-PDF einlesen (altbestand.html) – nur Administratoren.
// Der Merker steht im Verzeichnis, der Dateiname bekommt "_eingelesen".
$eingelesen = !empty($anfrage['eingelesen']) && $sitzung !== null && (($sitzung['benutzer']['rolle'] ?? '') === 'admin');
if (!empty($anfrage['eingelesen']) && !$eingelesen) {
    asicJson(403, ['ok' => false, 'message' => 'Alt-PDFs einlesen dürfen nur Administratoren.']);
}
if ($art === 'altbestand' && !$eingelesen) {
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte PDF-Art.']);
}
$original = '';
if ($eingelesen) {
    $original = preg_replace('/[^\p{L}\p{N} ._()\-]+/u', '_', (string) ($anfrage['original'] ?? ''));
    $original = trim((string) $original);
    $original = function_exists('mb_substr') ? mb_substr($original, 0, 120) : substr($original, 0, 120);
}

$ergebnis = null;
asicPdfIndex($datenOrdner, function ($index) use ($pdf, $pruefsumme, $markt, $datum, $art, $pdfOrdner, $kennung, $vonName, $eingelesen, $original, &$ergebnis) {
    // dasselbe PDF schon abgelegt (z. B. zweimal geteilt)? Dann nicht doppelt.
    foreach ($index['eintraege'] as $id => $e) {
        if (is_array($e) && ($e['sha256'] ?? '') === $pruefsumme && is_file($pdfOrdner . DIRECTORY_SEPARATOR . ($e['pfad'] ?? ''))) {
            $ergebnis = ['ok' => true, 'doppelt' => true, 'datei' => basename((string) $e['pfad']), 'id' => (string) $id];
            return null;
        }
    }
    $unter = in_array($art, ['jahresbericht', 'teamauswertung', 'asa'], true) ? 'Jahresberichte' : 'Markt_' . $markt;
    if (!is_dir($pdfOrdner . DIRECTORY_SEPARATOR . $unter) && !@mkdir($pdfOrdner . DIRECTORY_SEPARATOR . $unter, 0770, true)) {
        $ergebnis = ['fehler' => 'Der Unterordner im PDF-Ordner lässt sich nicht anlegen.'];
        return null;
    }
    $basis = $datum . '_' . ASIC_PDF_ARTEN[$art] . ($eingelesen ? '_eingelesen' : '') . '_' . date('His');
    $name = $basis . '.pdf';
    for ($n = 2; is_file($pdfOrdner . DIRECTORY_SEPARATOR . $unter . DIRECTORY_SEPARATOR . $name); $n++) {
        $name = $basis . '-' . $n . '.pdf';
    }
    $pfad = $unter . '/' . $name;
    $ziel = $pdfOrdner . DIRECTORY_SEPARATOR . $unter . DIRECTORY_SEPARATOR . $name;
    if (@file_put_contents($ziel . '.tmp', $pdf) === false || !@rename($ziel . '.tmp', $ziel)) {
        @unlink($ziel . '.tmp');
        $ergebnis = ['fehler' => 'Das PDF konnte nicht gespeichert werden.'];
        return null;
    }
    @chmod($ziel, 0660);
    $id = substr(hash('sha256', $pfad . '|' . microtime(true)), 0, 16);
    $index['eintraege'][$id] = [
        'pfad' => $pfad, 'markt' => $markt, 'datum' => $datum, 'art' => $art,
        'groesse' => strlen($pdf), 'sha256' => $pruefsumme, 'zeit' => date('c'),
        'von' => $kennung, 'vonName' => $vonName,
    ];
    if ($eingelesen) {
        $index['eintraege'][$id]['eingelesen'] = true;
        $index['eintraege'][$id]['original'] = $original;
    }
    $ergebnis = ['ok' => true, 'datei' => $name, 'id' => $id];
    return $index;
});

if (isset($ergebnis['fehler'])) {
    asicJson(500, ['ok' => false, 'message' => $ergebnis['fehler']]);
}
asicJson(200, $ergebnis ?? ['ok' => false, 'message' => 'Unbekannter Fehler.']);
