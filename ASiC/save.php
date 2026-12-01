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
asicZugriffPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, $asicGrenzen, 'save.php');
$asicSitzung = asicAnmeldungPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, false, true);




/*
|--------------------------------------------------------------------------
| Nur POST zulassen
|--------------------------------------------------------------------------
*/

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {

    http_response_code(405);

    echo json_encode([
        'ok' => false,
        'message' => 'Nur POST erlaubt.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| JSON vom Browser einlesen
|--------------------------------------------------------------------------
*/

/*
|--------------------------------------------------------------------------
| Ab 1.54-6: Groessengrenze und Speicher-Bremse
|--------------------------------------------------------------------------
| Groesse: grenzen.maxGroesseMB in config.php (Voreinstellung 20 MB).
| Bremse: hoechstens grenzen.speichernMax Speichervorgaenge je Absender
| innerhalb von grenzen.speichernFenster Sekunden (Voreinstellung 60 in
| 10 Minuten). Schuetzt den Datenordner davor, vollgeschrieben zu werden.
*/

$maxBytes = $asicGrenzen['maxGroesseMB'] * 1024 * 1024;

if ((int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > $maxBytes) {
    asicFehlerAntwort(413, 'Die Begehung ist zu groß (mehr als ' . $asicGrenzen['maxGroesseMB'] . ' MB).');
}

asicSpeichernBremse($datenOrdner, $asicGrenzen);

$input = file_get_contents('php://input', false, null, 0, $maxBytes + 1);

if ($input !== false && strlen($input) > $maxBytes) {
    asicFehlerAntwort(413, 'Die Begehung ist zu groß (mehr als ' . $asicGrenzen['maxGroesseMB'] . ' MB).');
}

if ($input === false || trim($input) === '') {

    http_response_code(400);

    echo json_encode([
        'ok' => false,
        'message' => 'Keine Daten empfangen.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| JSON dekodieren
|--------------------------------------------------------------------------
*/

$data = json_decode($input, true);

if (
    !is_array($data) ||
    json_last_error() !== JSON_ERROR_NONE
) {

    http_response_code(400);

    echo json_encode([
        'ok' => false,
        'message' => 'Ungültiges JSON.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| Steuerdaten der App (ab Ausgabestand 1.54-9)
|--------------------------------------------------------------------------
|
| "_speichern" gehoert nicht zur Begehung und wird nicht mitgespeichert:
|   basisDatei     Datei, die das Geraet zuletzt geladen/gespeichert hat
|   basisStand     deren savedAt zu diesem Zeitpunkt
|   basisUnbekannt true = Stand unbekannt (aelterer Merker), nicht pruefen
|   modus          "normal" | "ueberschreiben" | "neueFassung"
| Fehlt "_speichern" (aeltere App, Version 2), wird wie bisher ohne
| Pruefung gespeichert.
|
*/

$steuerung =
    isset($data['_speichern']) && is_array($data['_speichern'])
        ? $data['_speichern']
        : null;

unset($data['_speichern']);


/*
|--------------------------------------------------------------------------
| companyInfo sicherstellen
|--------------------------------------------------------------------------
*/

if (
    !isset($data['companyInfo']) ||
    !is_array($data['companyInfo'])
) {

    $data['companyInfo'] = [];
}


/*
|--------------------------------------------------------------------------
| Betriebsdaten
|--------------------------------------------------------------------------
*/

$firma =
    trim(
        (string) (
            $data['companyInfo']['firma'] ?? ''
        )
    );


$marktnummer =
    trim(
        (string) (
            $data['companyInfo']['marktnummer'] ?? ''
        )
    );


$datumISO =
    trim(
        (string) (
            $data['companyInfo']['datum'] ?? ''
        )
    );


/*
|--------------------------------------------------------------------------
| Fehlende Pflichtdaten prüfen
|--------------------------------------------------------------------------
*/

if ($datumISO === '') {

    http_response_code(400);

    echo json_encode([
        'ok' => false,
        'message' => 'Bitte zuerst ein Datum eingeben.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


if ($marktnummer === '') {

    http_response_code(400);

    echo json_encode([
        'ok' => false,
        'message' => 'Bitte zuerst eine Marktnummer eingeben.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| Datum validieren und deutsches Format erzeugen
|--------------------------------------------------------------------------
|
| Erwartet normalerweise:
| 2026-08-25
|
| Daraus wird:
| 25.08.2026
|
|--------------------------------------------------------------------------
*/

$dateObject =
    DateTime::createFromFormat(
        'Y-m-d',
        $datumISO
    );


if (
    !$dateObject ||
    $dateObject->format('Y-m-d') !== $datumISO
) {

    http_response_code(400);

    echo json_encode([
        'ok' => false,
        'message' => 'Das Datum hat ein ungültiges Format.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


$datumDE =
    $dateObject->format('d.m.Y');


/*
|--------------------------------------------------------------------------
| Sicheren Dateinamen erzeugen
|--------------------------------------------------------------------------
*/

function cleanFilePart(
    string $value,
    string $fallback
): string {

    $value =
        trim($value);


    if ($value === '') {
        $value = $fallback;
    }


    /*
     * Umlaute und ß bleiben erhalten.
     * Problematische Zeichen werden zu "-".
     */
    $value =
        preg_replace(
            '/[^a-zA-Z0-9äöüÄÖÜß_-]+/u',
            '-',
            $value
        );


    $value =
        trim(
            $value,
            '-_'
        );


    if ($value === '') {
        return $fallback;
    }


    return $value;
}


$marktnummerDatei =
    cleanFilePart(
        $marktnummer,
        'ohne-Marktnummer'
    );


/*
|--------------------------------------------------------------------------
| Optional: Marktname nur für Metadaten,
| nicht als eindeutiger Schlüssel
|--------------------------------------------------------------------------
*/

$firmaDatei =
    cleanFilePart(
        $firma,
        'Markt'
    );


/*
|--------------------------------------------------------------------------
| Dateiname
|--------------------------------------------------------------------------
|
| Beispiel:
|
| Begehung_25.08.2026_Markt123.json
|
|--------------------------------------------------------------------------
*/

$dateiname =
    'Begehung_' .
    $datumDE .
    '_Markt' .
    $marktnummerDatei .
    '.json';


/*
|--------------------------------------------------------------------------
| Datenordner anlegen
|--------------------------------------------------------------------------
*/

if (!is_dir($datenOrdner)) {

    if (
        !mkdir(
            $datenOrdner,
            0775,
            true
        )
    ) {

        http_response_code(500);

        echo json_encode([
            'ok' => false,
            'message' =>
                'Der Datenordner konnte nicht erstellt werden.'
        ], JSON_UNESCAPED_UNICODE);

        exit;
    }
}


/*
|--------------------------------------------------------------------------
| Gleichzeitiges Bearbeiten erkennen (ab Ausgabestand 1.54-9)
|--------------------------------------------------------------------------
|
| Eine Sperre im Datenordner sorgt dafuer, dass Pruefen und Schreiben
| nicht von zwei Geraeten gleichzeitig laufen. Hat seit dem Laden auf
| diesem Geraet jemand anderes dieselbe Datei gespeichert (oder liegt fuer
| Markt und Datum schon eine fremde Datei vor), antwortet der Server mit
| 409 und den Angaben zum Stand auf dem Server. Die App fragt dann nach:
| ueberschreiben, als eigene Fassung speichern oder abbrechen.
| Eigene Fassungen heissen Begehung_<Datum>_Markt<Nr>_Fassung-<n>.json.
|
*/

$sperre =
    @fopen(
        $datenOrdner . DIRECTORY_SEPARATOR . '.speichern.lock',
        'c'
    );

if ($sperre) {
    flock($sperre, LOCK_EX);
}


$fassungMuster =
    '/^Begehung_' . preg_quote($datumDE, '/') .
    '_Markt' . preg_quote($marktnummerDatei, '/') .
    '_Fassung-([0-9]{1,3})\.json$/u';


if ($steuerung !== null) {

    $modus =
        in_array(
            ($steuerung['modus'] ?? ''),
            ['normal', 'ueberschreiben', 'neueFassung'],
            true
        )
            ? $steuerung['modus']
            : 'normal';

    $basisDatei =
        is_string($steuerung['basisDatei'] ?? null)
            ? $steuerung['basisDatei']
            : '';

    $basisStand =
        is_string($steuerung['basisStand'] ?? null)
            ? $steuerung['basisStand']
            : '';


    // Wer in einer eigenen Fassung arbeitet, speichert dort weiter.
    if (preg_match($fassungMuster, $basisDatei)) {
        $dateiname = $basisDatei;
    }


    if ($modus === 'neueFassung') {

        $nr = 2;

        while (
            $nr < 1000 &&
            file_exists(
                $datenOrdner . DIRECTORY_SEPARATOR .
                'Begehung_' . $datumDE . '_Markt' . $marktnummerDatei .
                '_Fassung-' . $nr . '.json'
            )
        ) {
            $nr++;
        }

        $dateiname =
            'Begehung_' . $datumDE . '_Markt' . $marktnummerDatei .
            '_Fassung-' . $nr . '.json';
    }


    $vorhanden =
        $datenOrdner . DIRECTORY_SEPARATOR . $dateiname;

    if (
        $modus === 'normal' &&
        empty($steuerung['basisUnbekannt']) &&
        file_exists($vorhanden)
    ) {

        $alt =
            json_decode(
                (string) @file_get_contents($vorhanden),
                true
            );

        $altStand =
            is_array($alt) && isset($alt['_nas']['savedAt'])
                ? (string) $alt['_nas']['savedAt']
                : date('c', filemtime($vorhanden));

        if (
            $basisDatei !== $dateiname ||
            $basisStand !== $altStand
        ) {

            http_response_code(409);

            echo json_encode([
                'ok' => false,
                'konflikt' => true,
                'fremd' => $basisDatei !== $dateiname,
                'message' =>
                    'Im Team-Archiv liegt ein neuerer Stand dieser Begehung.',
                'fileName' => $dateiname,
                'savedAt' => $altStand,
                'datum' => $datumDE,
                'marktnummer' => $marktnummer
            ], JSON_UNESCAPED_UNICODE);

            exit;
        }
    }
}


$jetzt =
    date('c');


/*
|--------------------------------------------------------------------------
| Herkunft "aus Alt-PDF eingelesen" (ab Ausgabestand 1.55-28)
|--------------------------------------------------------------------------
|
| "_import" setzt nur altbestand.html (Administratoren). Von anderen Konten
| wird es nicht angenommen. Wird eine eingelesene Begehung spaeter in der
| App bearbeitet und erneut gespeichert, bleibt der Merker erhalten.
|
*/

$istAdmin =
    $asicSitzung !== null &&
    (($asicSitzung['benutzer']['rolle'] ?? '') === 'admin');

if (isset($data['_import']) && (!is_array($data['_import']) || !$istAdmin)) {
    unset($data['_import']);
}

$zielVorher =
    $datenOrdner . DIRECTORY_SEPARATOR . $dateiname;

if (!isset($data['_import']) && is_file($zielVorher)) {

    $vorher =
        json_decode(
            (string) @file_get_contents($zielVorher),
            true
        );

    if (is_array($vorher) && isset($vorher['_import']) && is_array($vorher['_import'])) {
        $data['_import'] = $vorher['_import'];
    }
}


/*
|--------------------------------------------------------------------------
| Server-Metadaten hinzufügen
|--------------------------------------------------------------------------
*/

$data['_nas'] = [

    'fileName' =>
        $dateiname,

    'savedAt' =>
        $jetzt,

    // ab Rev. 1.55: wer gespeichert hat (nur bei eingeschalteter Anmeldung)
    'gespeichertVon' =>
        $asicSitzung ? $asicSitzung['kennung'] : '',

    'gespeichertVonName' =>
        $asicSitzung ? (string) ($asicSitzung['benutzer']['name'] ?? '') : '',

    'datumISO' =>
        $datumISO,

    'datumDE' =>
        $datumDE,

    'marktnummer' =>
        $marktnummer,

    'firma' =>
        $firma
];


/*
|--------------------------------------------------------------------------
| JSON erzeugen
|--------------------------------------------------------------------------
*/

$json =
    json_encode(
        $data,
        JSON_PRETTY_PRINT |
        JSON_UNESCAPED_UNICODE |
        JSON_UNESCAPED_SLASHES
    );


if ($json === false) {

    http_response_code(500);

    echo json_encode([
        'ok' => false,
        'message' =>
            'Die Daten konnten nicht in JSON umgewandelt werden.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| Zieldatei
|--------------------------------------------------------------------------
*/

$datei =
    $datenOrdner .
    DIRECTORY_SEPARATOR .
    $dateiname;


/*
|--------------------------------------------------------------------------
| Temporäre Datei schreiben
|--------------------------------------------------------------------------
|
| Dadurch wird verhindert, dass bei einem Abbruch
| eine halbfertige JSON-Datei zurückbleibt.
|
|--------------------------------------------------------------------------
*/

$tempDatei =
    $datei . '.tmp';


if (
    file_put_contents(
        $tempDatei,
        $json,
        LOCK_EX
    ) === false
) {

    http_response_code(500);

    echo json_encode([
        'ok' => false,
        'message' =>
            'Die JSON-Datei konnte nicht geschrieben werden.'
    ], JSON_UNESCAPED_UNICODE);

    exit;
}


/*
|--------------------------------------------------------------------------
| Vorherigen Stand sichern
|--------------------------------------------------------------------------
|
| Der Dateiname besteht nur aus Datum und Marktnummer. Wird am selben Tag
| fuer denselben Markt erneut gespeichert, wuerde die alte Datei sonst
| kommentarlos verloren gehen. Deshalb wird sie vorher mit Zeitstempel in
| den Unterordner "versionen" kopiert. list.php/load.php sehen diesen
| Unterordner nicht (kein Treffer im Hauptordner). Schlaegt die Sicherung
| fehl, wird trotzdem gespeichert - die Sicherung ist nur ein Zusatz.
|
*/

if (is_file($datei)) {

    $versionenOrdner =
        $datenOrdner .
        DIRECTORY_SEPARATOR .
        'versionen';

    if (
        is_dir($versionenOrdner) ||
        @mkdir($versionenOrdner, 0775, true)
    ) {

        $sicherung =
            $versionenOrdner .
            DIRECTORY_SEPARATOR .
            preg_replace('/\.json$/', '', $dateiname) .
            '_' .
            date('Ymd-His') .
            '.json';

        @copy($datei, $sicherung);

        // Ab 1.54-6: nur die neuesten grenzen.maxVersionen Staende in
        // versionen/ behalten. Ab 1.54-7 wandern aeltere Staende
        // komprimiert nach versionen/archiv/ (siehe schutz.php).
        asicVersionenAufraeumen(
            $versionenOrdner,
            preg_replace('/\.json$/', '', $dateiname),
            $asicGrenzen['maxVersionen'],
            $asicGrenzen['versionenArchiv'],
            $asicGrenzen['maxArchivMB']
        );
    }
}


/*
|--------------------------------------------------------------------------
| Vorhandene Datei ersetzen
|--------------------------------------------------------------------------
*/

if (
    !rename(
        $tempDatei,
        $datei
    )
) {

    /*
     * Fallback für Systeme, auf denen rename()
     * eine vorhandene Datei nicht ersetzen kann.
     */
    if (
        file_exists($datei)
    ) {
        @unlink($datei);
    }


    if (
        !rename(
            $tempDatei,
            $datei
        )
    ) {

        @unlink($tempDatei);

        http_response_code(500);

        echo json_encode([
            'ok' => false,
            'message' =>
                'Die gespeicherte Datei konnte nicht ersetzt werden.'
        ], JSON_UNESCAPED_UNICODE);

        exit;
    }
}


/*
|--------------------------------------------------------------------------
| Erfolg
|--------------------------------------------------------------------------
*/

echo json_encode([

    'ok' =>
        true,

    'message' =>
        'Begehung auf dem Server gespeichert.',

    'fileName' =>
        $dateiname,

    'datum' =>
        $datumDE,

    'marktnummer' =>
        $marktnummer,

    'firma' =>
        $firma,

    'savedAt' =>
        $jetzt,

    'fassung' =>
        preg_match($fassungMuster, $dateiname, $treffer)
            ? (int) $treffer[1]
            : 0

], JSON_UNESCAPED_UNICODE);
