<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Begehung aus dem Team-Archiv löschen (ab Rev. 1.55-7)
|--------------------------------------------------------------------------
|
| POST {datei: "Begehung_06.11.2026_Markt4711.json"}
|
| Nur mit Zugriffsschlüssel, eingeschalteter Anmeldung, Rolle
| Administrator und eingeschaltetem Schalter "Löschen im Archiv"
| (Benutzerverwaltung). Löscht die Datei endgültig samt ihrer älteren
| Stände in versionen/ und versionen/archiv/. Jeder Vorgang steht im
| Protokoll.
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

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
    asicJson(405, ['ok' => false, 'message' => 'Nicht erlaubt.']);
}
if ($datenOrdner === '' || !is_dir($datenOrdner)) {
    asicJson(500, ['ok' => false, 'message' => 'Der Datenordner ist nicht erreichbar (siehe pruefen.php).']);
}

asicZugriffPruefen($asicConfig, $datenOrdner, $grenzen, 'loeschen.php');
$sitzung = asicAnmeldungPruefen($asicConfig, $datenOrdner);
asicNurEigeneSeite();
asicArchivLoeschenPruefen($asicConfig, $datenOrdner, $sitzung);

$anfrage = asicAnfrageJson();
$dateiname = basename((string) ($anfrage['datei'] ?? ''));

// Nur die bekannten Namensmuster (wie load.php), Fassungen eingeschlossen
$automatisch = preg_match('/^Begehung_[0-9]{2}\.[0-9]{2}\.[0-9]{4}_Markt[a-zA-Z0-9äöüÄÖÜß_-]+\.json$/u', $dateiname);
$manuell = preg_match('/^ASiC-Handel_[a-zA-Z0-9äöüÄÖÜß_-]+_[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$/u', $dateiname);
if (!$automatisch && !$manuell) {
    asicJson(400, ['ok' => false, 'message' => 'Ungültiger Dateiname.']);
}

$datei = $datenOrdner . DIRECTORY_SEPARATOR . $dateiname;
$echt = realpath($datei);
if ($echt === false || !is_file($echt) || dirname($echt) !== realpath($datenOrdner)) {
    asicJson(404, ['ok' => false, 'message' => 'Diese Begehung ist auf dem Server nicht (mehr) vorhanden.']);
}

if (!@unlink($echt)) {
    asicJson(500, ['ok' => false, 'message' => 'Die Datei lässt sich auf dem Server nicht löschen (Schreibrecht im Datenordner?).']);
}

// Ältere Stände derselben Datei entfernen
$basis = preg_replace('/\.json$/', '', $dateiname);
$muster = '/^' . preg_quote($basis, '/') . '_[0-9]{8}-[0-9]{6}\.json(\.gz)?$/u';
$staende = 0;
foreach ([$datenOrdner . DIRECTORY_SEPARATOR . 'versionen',
          $datenOrdner . DIRECTORY_SEPARATOR . 'versionen' . DIRECTORY_SEPARATOR . 'archiv'] as $ordner) {
    if (!is_dir($ordner)) {
        continue;
    }
    foreach (scandir($ordner) ?: [] as $name) {
        if (preg_match($muster, $name) && @unlink($ordner . DIRECTORY_SEPARATOR . $name)) {
            $staende++;
        }
    }
}

asicProtokoll($datenOrdner, $asicConfig, 'archiv-geloescht', (string) $sitzung['kennung'],
    'Team-Archiv ' . $dateiname . ($staende ? ' (+' . $staende . ' ältere Stände)' : ''));
asicJson(200, ['ok' => true, 'datei' => $dateiname, 'staende' => $staende]);
