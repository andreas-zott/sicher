<?php

header('Content-Type: application/json; charset=utf-8');

/*
|--------------------------------------------------------------------------
| ASiC Handel – Hinweis "gerade geöffnet" (ab Ausgabestand 1.54-11)
|--------------------------------------------------------------------------
|
| Reiner Hinweis, KEINE Sperre: Öffnet ein Gerät eine Begehung aus dem
| Team-Archiv, meldet es das hier. Andere Geräte sehen dann im Team-Archiv
| "geöffnet auf <Gerätename> · vor … Minuten". Beim Speichern, Archivieren,
| Zurücksetzen oder Öffnen einer anderen Begehung meldet sich das Gerät ab;
| ohne Abmeldung läuft der Hinweis nach 4 Stunden von selbst ab.
|
| GET                         -> { ok, offen: [ {fileName, geraet, geraetId, seit} ] }
| POST {aktion:"oeffnen",     fileName, geraetId, geraet}
| POST {aktion:"schliessen",  geraetId}
|
| Gespeichert wird nur in <Datenordner>/_offen/offen.json (Dateiname der
| Begehung, Gerätename, zufällige Gerätekennung, Zeitpunkt) – keine
| Begehungsdaten.
|
*/

$asicConfig = require __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'schutz.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';  // ab Rev. 1.55: Anmeldung

$asicGrenzen = asicGrenzen(is_array($asicConfig) ? $asicConfig : []);
$datenOrdner = (string) ($asicConfig['datenOrdner'] ?? '');
$apiKey = (string) ($asicConfig['apiKey'] ?? '');

if ($datenOrdner === '') {
    asicFehlerAntwort(500, 'Datenordner ist in config.php nicht eingetragen.');
}

asicZugriffPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, $asicGrenzen, 'offen.php');
$asicSitzung = asicAnmeldungPruefen(is_array($asicConfig) ? $asicConfig : [], $datenOrdner, false, true);

if (!is_dir($datenOrdner)) {
    asicFehlerAntwort(500, 'Datenordner nicht gefunden.');
}

const ASIC_OFFEN_DAUER = 4 * 60 * 60;   // Sekunden, danach läuft der Hinweis ab

$ordner = $datenOrdner . DIRECTORY_SEPARATOR . '_offen';
if (!is_dir($ordner) && !@mkdir($ordner, 0775, true)) {
    asicFehlerAntwort(500, 'Ordner für Hinweise konnte nicht angelegt werden.');
}
$datei = $ordner . DIRECTORY_SEPARATOR . 'offen.json';


/*
 * Datei unter Sperre lesen, ändern, schreiben
 */
$fh = @fopen($datei, 'c+');
if (!$fh) {
    asicFehlerAntwort(500, 'Hinweisdatei konnte nicht geöffnet werden.');
}
flock($fh, LOCK_EX);

$inhalt = stream_get_contents($fh);
$liste = json_decode($inhalt !== false && $inhalt !== '' ? $inhalt : '[]', true);
if (!is_array($liste)) {
    $liste = [];
}

// Abgelaufene Einträge entfernen
$jetzt = time();
$liste = array_values(array_filter($liste, function ($e) use ($jetzt) {
    return is_array($e)
        && isset($e['seitTs'])
        && ($jetzt - (int) $e['seitTs']) < ASIC_OFFEN_DAUER;
}));

$geaendert = false;


if ($_SERVER['REQUEST_METHOD'] === 'POST') {

    // Bremse: höchstens 120 Meldungen je Absender in 10 Minuten
    if (asicEreignisse($datenOrdner, 'offen', 600, true) > 120) {
        flock($fh, LOCK_UN);
        fclose($fh);
        asicFehlerAntwort(429, 'Zu viele Meldungen – bitte später erneut versuchen.');
    }

    $roh = file_get_contents('php://input');
    $daten = json_decode($roh !== false ? $roh : '', true);
    if (!is_array($daten)) {
        flock($fh, LOCK_UN);
        fclose($fh);
        asicFehlerAntwort(400, 'Ungültige Anfrage.');
    }

    $aktion = (string) ($daten['aktion'] ?? '');
    $geraetId = (string) ($daten['geraetId'] ?? '');

    if (!preg_match('/^[a-z0-9]{8,40}$/', $geraetId)) {
        flock($fh, LOCK_UN);
        fclose($fh);
        asicFehlerAntwort(400, 'Ungültige Gerätekennung.');
    }

    // Ein Gerät hat höchstens eine Begehung geöffnet: alte Meldung entfernen
    $vorher = count($liste);
    $liste = array_values(array_filter($liste, function ($e) use ($geraetId) {
        return ($e['geraetId'] ?? '') !== $geraetId;
    }));
    $geaendert = count($liste) !== $vorher;

    if ($aktion === 'oeffnen') {

        $fileName = basename((string) ($daten['fileName'] ?? ''));
        $gueltig =
            preg_match('/^Begehung_[0-9]{2}\.[0-9]{2}\.[0-9]{4}_Markt[a-zA-Z0-9äöüÄÖÜß_-]+\.json$/u', $fileName) ||
            preg_match('/^ASiC-Handel_[a-zA-Z0-9äöüÄÖÜß_-]+_[0-9]{4}-[0-9]{2}-[0-9]{2}\.json$/u', $fileName);

        if (!$gueltig || !is_file($datenOrdner . DIRECTORY_SEPARATOR . $fileName)) {
            flock($fh, LOCK_UN);
            fclose($fh);
            asicFehlerAntwort(400, 'Unbekannte Begehung.');
        }

        // Gerätename: nur Text, gekürzt
        $geraet = trim(preg_replace('/[\x00-\x1F\x7F<>]+/u', ' ', (string) ($daten['geraet'] ?? '')));
        if (function_exists('mb_substr')) {
            $geraet = mb_substr($geraet, 0, 40);
        } else {
            $geraet = substr($geraet, 0, 40);
        }

        $liste[] = [
            'fileName' => $fileName,
            'geraet' => $geraet,
            'person' => $asicSitzung ? (string) ($asicSitzung['benutzer']['name'] ?? '') : '',   // ab Rev. 1.55
            'geraetId' => $geraetId,
            'seit' => date('c', $jetzt),
            'seitTs' => $jetzt
        ];
        $geaendert = true;

    } elseif ($aktion !== 'schliessen') {
        flock($fh, LOCK_UN);
        fclose($fh);
        asicFehlerAntwort(400, 'Unbekannte Aktion.');
    }

} elseif ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    flock($fh, LOCK_UN);
    fclose($fh);
    asicFehlerAntwort(405, 'Nur GET oder POST erlaubt.');
}


if ($geaendert || $inhalt !== json_encode($liste)) {
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($liste));
    fflush($fh);
}

flock($fh, LOCK_UN);
fclose($fh);


echo json_encode([
    'ok' => true,
    'dauerSek' => ASIC_OFFEN_DAUER,
    'offen' => array_map(function ($e) {
        return [
            'fileName' => $e['fileName'],
            'geraet' => $e['geraet'],
            'person' => (string) ($e['person'] ?? ''),
            'geraetId' => $e['geraetId'],
            'seit' => $e['seit']
        ];
    }, $liste)
], JSON_UNESCAPED_UNICODE);
