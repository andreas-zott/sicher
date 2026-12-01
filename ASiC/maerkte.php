<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Marktstammdaten (ab Ausgabestand 1.55-25)
|--------------------------------------------------------------------------
|
| GET  maerkte.php?aktion=liste   alle Märkte (Marktnummer, Straße, PLZ, Ort,
|                                 Markt-E-Mail, Marktleitung) und der Stand
| POST {aktion:'speichern', stand, maerkte:[…]}
|                                 ersetzt die ganze Liste (nur Administratoren)
|
| Lesen: Zugriffsschlüssel (wie list.php) und – wenn die Anmeldung
| eingeschaltet ist – eine Anmeldung; eine in config.php unter
| „ohneAnmeldung“ eingetragene Adresse darf ohne Anmeldung lesen.
| Schreiben: Zugriffsschlüssel und Rolle „admin“ (ohne Anmeldung genügt der
| Schlüssel). „stand“ verhindert, dass zwei Geräte sich gegenseitig
| Änderungen überschreiben: Passt er nicht mehr, kommt 409 zurück.
|
| Gespeichert wird in <Datenordner>/_benutzer/maerkte.json.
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

if ($datenOrdner === '' || asicKontoOrdner($datenOrdner) === null) {
    asicJson(500, ['ok' => false, 'message' => 'Datenordner fehlt oder ist nicht beschreibbar (config.php).']);
}

const ASIC_MAERKTE_MAX = 3000;

// Einen Markt bereinigen; null = unbrauchbar (keine gültige Marktnummer)
function asicMarktSauber($m): ?array
{
    if (!is_array($m)) {
        return null;
    }
    $text = function ($wert, int $max): string {
        $s = is_scalar($wert) ? (string) $wert : '';
        $s = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $s) ?? '';
        $s = trim(preg_replace('/\s+/u', ' ', $s) ?? '');
        return function_exists('mb_substr') ? mb_substr($s, 0, $max) : substr($s, 0, $max);
    };
    $nr = $text($m['nr'] ?? '', 12);
    if (!preg_match('/^[0-9A-Za-z][0-9A-Za-z\-]{0,11}$/', $nr)) {
        return null;
    }
    $mail = strtolower($text($m['email'] ?? '', 120));
    if ($mail !== '' && !filter_var($mail, FILTER_VALIDATE_EMAIL)) {
        $mail = '';
    }
    $plz = $text($m['plz'] ?? '', 10);
    return [
        'nr'      => $nr,
        'strasse' => $text($m['strasse'] ?? '', 120),
        'plz'     => preg_match('/^[0-9A-Za-z \-]{0,10}$/', $plz) ? $plz : '',
        'ort'     => $text($m['ort'] ?? '', 80),
        'email'   => $mail,
        'leitung' => $text($m['leitung'] ?? '', 80),
    ];
}

function asicMaerkteLesen(string $datenOrdner): array
{
    $d = asicKontoDatei($datenOrdner, 'maerkte.json');
    $liste = is_array($d['maerkte'] ?? null) ? $d['maerkte'] : [];
    return ['maerkte' => array_values($liste), 'stand' => (string) ($d['stand'] ?? ''),
            'von' => (string) ($d['von'] ?? '')];
}

$methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($methode === 'GET') {
    asicZugriffPruefen($asicConfig, $datenOrdner, $grenzen, 'maerkte.php');
    asicAnmeldungPruefen($asicConfig, $datenOrdner, false, true);
    $d = asicMaerkteLesen($datenOrdner);
    asicJson(200, ['ok' => true, 'maerkte' => $d['maerkte'], 'stand' => $d['stand'], 'anzahl' => count($d['maerkte'])]);
}

if ($methode !== 'POST') {
    asicJson(405, ['ok' => false, 'message' => 'Nicht erlaubt.']);
}

asicNurEigeneSeite();
asicZugriffPruefen($asicConfig, $datenOrdner, $grenzen, 'maerkte.php');
$sitzung = asicAnmeldungPruefen($asicConfig, $datenOrdner, true);
$ich = $sitzung !== null ? (string) $sitzung['kennung'] : '';

$roh = (string) file_get_contents('php://input', false, null, 0, 1500000);
$anfrage = json_decode($roh, true);
if (!is_array($anfrage) || ($anfrage['aktion'] ?? '') !== 'speichern' || !is_array($anfrage['maerkte'] ?? null)) {
    asicJson(400, ['ok' => false, 'message' => 'Ungültige Anfrage.']);
}
if (count($anfrage['maerkte']) > ASIC_MAERKTE_MAX) {
    asicJson(400, ['ok' => false, 'message' => 'Zu viele Märkte (höchstens ' . ASIC_MAERKTE_MAX . ').']);
}

// bereinigen, doppelte Marktnummern: der letzte Eintrag gilt
$sauber = [];
foreach ($anfrage['maerkte'] as $m) {
    $s = asicMarktSauber($m);
    if ($s !== null) {
        $sauber[strtolower($s['nr'])] = $s;
    }
}
$sauber = array_values($sauber);
usort($sauber, function ($a, $b) { return strnatcasecmp($a['nr'], $b['nr']); });

$erwartet = (string) ($anfrage['stand'] ?? '');
$konflikt = false;
$neuStand = date('c');
asicKontoDatei($datenOrdner, 'maerkte.json', function ($d) use ($sauber, $erwartet, $neuStand, $ich, &$konflikt) {
    $jetzt = (string) ($d['stand'] ?? '');
    if ($jetzt !== '' && $erwartet !== $jetzt) {
        $konflikt = true;
        return null;
    }
    return ['stand' => $neuStand, 'von' => $ich, 'maerkte' => $sauber];
});
if ($konflikt) {
    $d = asicMaerkteLesen($datenOrdner);
    asicJson(409, ['ok' => false, 'grund' => 'stand',
        'message' => 'Die Marktliste wurde inzwischen auf einem anderen Gerät geändert. Bitte neu laden und die Änderung wiederholen.',
        'maerkte' => $d['maerkte'], 'stand' => $d['stand']]);
}
asicProtokoll($datenOrdner, $asicConfig, 'maerkte-gespeichert', $ich !== '' ? $ich : '-', count($sauber) . ' Märkte');
asicJson(200, ['ok' => true, 'stand' => $neuStand, 'anzahl' => count($sauber), 'maerkte' => $sauber]);
