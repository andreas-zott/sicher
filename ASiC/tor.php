<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Torwächter für die App-Dateien (ab Rev. 1.55)
|--------------------------------------------------------------------------
|
| Liefert die Seiten und Programmdateien der App nur nach der Anmeldung
| aus. Der Webserver leitet dazu alle Anfragen hierher um, außer den frei
| zugänglichen Dateien (Anmeldeseite, Impressum, Datenschutz, CSS,
| Schriften, Icons, manifest.json) und den PHP-Skripten, die selbst prüfen.
|
|   Apache: Regel steht in .htaccess (braucht mod_rewrite)
|   IIS, nginx: Regel siehe INSTALLATION.txt
|
| Frei (ohne Anmeldung) liefert tor.php außerdem erster-start.html aus.
|
| Ohne angemeldete Sitzung:
|   - Seiten (.html)      -> Weiterleitung auf anmeldung.html
|   - alle anderen Dateien -> 401
| Ist die Anmeldung in config.php ausgeschaltet, liefert tor.php alles
| unverändert aus.
|
|--------------------------------------------------------------------------
*/

$asicConfig = require __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
$asicConfig = is_array($asicConfig) ? $asicConfig : [];
require_once __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';

$datenOrdner = (string) ($asicConfig['datenOrdner'] ?? '');

$typen = [
    'html'  => 'text/html; charset=utf-8',
    'js'    => 'text/javascript; charset=utf-8',
    'css'   => 'text/css; charset=utf-8',
    'json'  => 'application/json; charset=utf-8',
    'png'   => 'image/png',
    'jpg'   => 'image/jpeg',
    'svg'   => 'image/svg+xml',
    'ico'   => 'image/x-icon',
    'woff2' => 'font/woff2',
    'woff'  => 'font/woff',
];

function asicTorEnde(int $code, string $text): void
{
    http_response_code($code);
    header('Content-Type: text/plain; charset=utf-8');
    echo $text;
    exit;
}

// Pfad prüfen: nur Dateien dieses App-Ordners, keine versteckten oder
// internen Ordner, nur bekannte Dateiarten
$pfad = str_replace('\\', '/', (string) ($_GET['pfad'] ?? ''));
$pfad = ltrim($pfad, '/');
if ($pfad === '' || substr($pfad, -1) === '/') {
    $pfad .= 'index.html';
}
$teile = explode('/', $pfad);
foreach ($teile as $teil) {
    if ($teil === '' || $teil[0] === '.' || $teil[0] === '_' || $teil === '..') {
        asicTorEnde(404, 'Nicht gefunden.');
    }
}
if (in_array(strtolower($teile[0]), ['daten', 'tools'], true)) {
    asicTorEnde(404, 'Nicht gefunden.');
}
$endung = strtolower(pathinfo($pfad, PATHINFO_EXTENSION));
if (!isset($typen[$endung]) || ($endung === 'json' && $pfad !== 'manifest.json')) {
    asicTorEnde(404, 'Nicht gefunden.');
}
$basis = realpath(__DIR__);
$datei = realpath(__DIR__ . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $pfad));
if ($datei === false || !is_file($datei) || strpos($datei, $basis . DIRECTORY_SEPARATOR) !== 0) {
    asicTorEnde(404, 'Nicht gefunden.');
}

// Merker für pruefen.php: der Torwächter ist in Betrieb (höchstens einmal je Minute schreiben)
$kontoOrdner = $datenOrdner !== '' ? asicKontoOrdner($datenOrdner) : null;
if ($kontoOrdner !== null) {
    $merker = $kontoOrdner . DIRECTORY_SEPARATOR . 'tor.txt';
    if (!is_file($merker) || @filemtime($merker) < time() - 60) {
        @file_put_contents($merker, date('c'));
    }
}

// Ab 1.55-23 bzw. 1.1-9: die Anleitung „Erster Start“ ist auch ohne Anmeldung
// erreichbar (Link auf der Anmeldeseite; sie enthält keine Daten und keine Skripte).
$frei = in_array($pfad, ['erster-start.html'], true);

if (asicAnmeldungAktiv($asicConfig) && !$frei) {
    $s = $kontoOrdner !== null ? asicSitzung($datenOrdner) : null;
    $istSeite = $endung === 'html';
    if ($s === null || !empty($s['benutzer']['mussAendern'])) {
        if ($istSeite) {
            $ziel = rawurlencode($pfad);
            $aktion = $s !== null ? '&aktion=passwort' : '';
            header('Cache-Control: no-store');
            header('Location: anmeldung.html?ziel=' . $ziel . $aktion, true, 302);
            exit;
        }
        asicTorEnde(401, 'Bitte anmelden.');
    }
    // die Admin-Anleitung nur für Administratoren
    if (asicAnmeldungAktiv($asicConfig) && $pfad === 'admin-anleitung.html' && (string) ($s['benutzer']['rolle'] ?? '') !== 'admin') {
        header('Cache-Control: no-store');
        header('Location: einstellungen.html', true, 302);
        exit;
    }
}

// Ausliefern (die Kopfzeilen aus config.php sind für PHP-Antworten gedacht
// und werden hier für Seiten und Dateien passend ersetzt)
header('Content-Type: ' . $typen[$endung]);
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: SAMEORIGIN');
header('Referrer-Policy: same-origin');
// Die Sicherheitsrichtlinie gilt für alle Dateiarten: Der Service Worker
// (sw.js) übernimmt sie aus seiner eigenen Antwort. Die strikte Richtlinie
// aus config.php ("default-src 'none'") würde ihm jeden Abruf verbieten.
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https: ipc: http://ipc.localhost; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-src 'self' blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'self'");
if ($endung === 'html') {
    header('Cache-Control: no-cache, private');
} elseif (isset($_GET['v'])) {
    header('Cache-Control: private, max-age=31536000, immutable');
} else {
    header('Cache-Control: no-cache, private');
}
$groesse = filesize($datei);
$stand = gmdate('D, d M Y H:i:s', filemtime($datei)) . ' GMT';
$etag = '"' . substr(sha1($datei . '|' . $groesse . '|' . filemtime($datei)), 0, 20) . '"';
header('Last-Modified: ' . $stand);
header('ETag: ' . $etag);
if (trim((string) ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '')) === $etag) {
    http_response_code(304);
    exit;
}
header('Content-Length: ' . $groesse);
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'HEAD') {
    exit;
}
readfile($datei);
