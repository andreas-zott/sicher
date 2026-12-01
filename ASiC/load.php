<?php

header('Content-Type: application/json; charset=utf-8');


/*
|--------------------------------------------------------------------------
| Konfiguration
|--------------------------------------------------------------------------
|
| Datenordner und Zugriffsschluessel stehen zentral in config.php
| (im selben Ordner wie dieses Skript). Hier nichts aendern.
|
|--------------------------------------------------------------------------
*/

$asicConfig = require __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'schutz.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';  // ab Rev. 1.55: Anmeldung
$asicGrenzen = asicGrenzen(is_array($asicConfig) ? $asicConfig : []);

$datenOrdner = (string) ($asicConfig['datenOrdner'] ?? '');

/*
|--------------------------------------------------------------------------
| Optionaler Zugriffsschluessel (Wert in config.php)
|--------------------------------------------------------------------------
*/

$apiKey = (string) ($asicConfig['apiKey'] ?? '');

if ($datenOrdner === '') {

    http_response_code(500);

    echo json_encode([
        'ok' => false,
        'message' => 'Datenordner ist in config.php nicht eingetragen.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}

/*
 * Ab 1.54-6: Pruefung ueber schutz.php - mit Bremse gegen das
 * Durchprobieren des Schluessels (zu viele Fehlversuche -> HTTP 429).
 */
asicZugriffPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, $asicGrenzen, 'load.php');
$asicSitzung = asicAnmeldungPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, false, true);




/*
|--------------------------------------------------------------------------
| Nur GET zulassen
|--------------------------------------------------------------------------
*/

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    echo json_encode([
        'ok' => false,
        'message' => 'Nur GET erlaubt.'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}


/*
|--------------------------------------------------------------------------
| Dateiname aus der Anfrage lesen
|--------------------------------------------------------------------------
|
| ÄNDERUNG gegenüber der vorherigen Version: load.php versuchte bisher
| immer eine fest einprogrammierte Datei "daten/begehung.json" zu laden -
| die von save.php erzeugten Dateien heißen aber
| "Begehung_25.08.2026_Markt123.json" (Datum + Marktnummer im Namen).
| Dadurch konnte "Laden" nie eine der gespeicherten Dateien finden.
| Jetzt wird der gewünschte Dateiname als Parameter erwartet, z. B.:
| load.php?filename=Begehung_25.08.2026_Markt123.json
|
|--------------------------------------------------------------------------
*/

$angeforderterName = $_GET['filename'] ?? '';

if (trim($angeforderterName) === '') {
    http_response_code(400);
    echo json_encode([
        'ok' => false,
        'message' => 'Bitte einen Dateinamen angeben (?filename=...).'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}


/*
|--------------------------------------------------------------------------
| Sicherheit: Verzeichnis-Ausbruch verhindern
|--------------------------------------------------------------------------
|
| basename() entfernt jeden Pfadanteil (z. B. "../../"), sodass nur der
| reine Dateiname übrig bleibt. Zusaetzlich wird geprueft, dass der Name
| einem der beiden bekannten Namensmuster entspricht - so kann ueber
| diesen Parameter niemals eine beliebige andere Datei auf dem Server
| gelesen werden.
|
| Muster 1: von save.php selbst erzeugt
|   Begehung_25.08.2026_Markt123.json
| Muster 2: aus "JSON exportieren"/"JSON per Mail teilen" in der App,
| manuell z. B. per Dateifreigabe in diesen Ordner eingespielt
|   ASiC-Handel_Testmarkt_2026-08-25.json
|
|--------------------------------------------------------------------------
*/

$dateiname = basename($angeforderterName);

$mustergueltigAutomatisch = preg_match('/^Begehung_[0-9]{2}\.[0-9]{2}\.[0-9]{4}_Markt[a-zA-Z0-9äöüÄÖÜß_-]+\.json$/u', $dateiname);
$mustergueltigManuell = preg_match('/^ASiC-Handel_[a-zA-Z0-9äöüÄÖÜß_-]+_[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$/u', $dateiname);

if (!$mustergueltigAutomatisch && !$mustergueltigManuell) {
    http_response_code(400);
    echo json_encode([
        'ok' => false,
        'message' => 'Ungültiger Dateiname.'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

$datei = $datenOrdner . DIRECTORY_SEPARATOR . $dateiname;


/*
|--------------------------------------------------------------------------
| Datei laden
|--------------------------------------------------------------------------
*/

if (!file_exists($datei)) {
    http_response_code(404);
    echo json_encode([
        'ok' => false,
        'message' => 'Diese Begehung wurde auf dem Server nicht gefunden.'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

$json = file_get_contents($datei);

if ($json === false) {
    http_response_code(500);
    echo json_encode([
        'ok' => false,
        'message' => 'Gespeicherte Datei konnte nicht gelesen werden.'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

/*
 * JSON validieren
 */
$data = json_decode($json, true);

if ($data === null && json_last_error() !== JSON_ERROR_NONE) {
    http_response_code(500);
    echo json_encode([
        'ok' => false,
        'message' => 'Gespeicherte JSON-Datei ist ungültig.'
    ], JSON_UNESCAPED_UNICODE);
    exit;
}

echo $json;
