<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Anmelden, Abmelden, Passwort ändern (ab Rev. 1.55)
|--------------------------------------------------------------------------
|
| GET  anmeldung.php?aktion=status   Ist die Anmeldung aktiv, wer ist angemeldet?
| POST {aktion:'anmelden', kennung, passwort}
| POST {aktion:'abmelden'}
| POST {aktion:'passwort', alt, neu}
|
| POST-Aufrufe brauchen die Kopfzeile "X-ASiC: 1" (Schutz gegen Anfragen
| von fremden Seiten). Der Zugriffsschlüssel wird hier NICHT verlangt:
| Die Einstellungen, in denen er eingetragen wird, liegen selbst hinter
| der Anmeldung.
|
|--------------------------------------------------------------------------
*/

header('Content-Type: application/json; charset=utf-8');

$asicConfig = require __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
$asicConfig = is_array($asicConfig) ? $asicConfig : [];
require_once __DIR__ . DIRECTORY_SEPARATOR . 'schutz.php';
require_once __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';

$datenOrdner = (string) ($asicConfig['datenOrdner'] ?? '');
$einst = asicAnmeldeEinstellungen($asicConfig);
$grenzen = asicGrenzen($asicConfig);
$methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';

function asicStatusAntwort(?array $s, bool $aktiv): void
{
    asicJson(200, [
        'ok' => true,
        'aktiv' => $aktiv,
        'angemeldet' => $s !== null,
        'benutzer' => $s ? asicBenutzerOeffentlich($s['kennung'], $s['benutzer']) : null,
        'ende' => $s ? date('c', $s['ende']) : null,
        'passwortMinLaenge' => asicAnmeldeEinstellungen($GLOBALS['asicConfig'])['passwortMinLaenge'],
        'autoTeamArchiv' => asicTeamEinstellungen($GLOBALS['asicConfig'], (string) $GLOBALS['datenOrdner'])['autoTeamArchiv'],
        'autoPdfArchiv' => asicTeamEinstellungen($GLOBALS['asicConfig'], (string) $GLOBALS['datenOrdner'])['autoPdfArchiv'],
        'archivLoeschen' => asicTeamEinstellungen($GLOBALS['asicConfig'], (string) $GLOBALS['datenOrdner'])['archivLoeschen'],
        // ab 1.55-18: liegt ein Firmenlogo im App-Ordner? (PDF-Deckblatt)
        'logo' => is_file(__DIR__ . DIRECTORY_SEPARATOR . 'briefkopf-logo.png'),
    ]);
}

if (!asicAnmeldungAktiv($asicConfig)) {
    if ($methode === 'GET') {
        asicStatusAntwort(null, false);
    }
    asicJson(404, ['ok' => false, 'message' => 'Die Anmeldung ist auf diesem Server nicht eingeschaltet.']);
}

if (asicKontoOrdner($datenOrdner) === null) {
    asicJson(500, ['ok' => false, 'message' => 'Der Datenordner ist nicht erreichbar oder nicht beschreibbar (siehe pruefen.php).']);
}

if ($methode === 'GET') {
    if (($_GET['aktion'] ?? '') !== 'status') {
        asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
    }
    asicStatusAntwort(asicSitzung($datenOrdner), true);
}

if ($methode !== 'POST') {
    asicJson(405, ['ok' => false, 'message' => 'Nicht erlaubt.']);
}

asicNurEigeneSeite();
$anfrage = asicAnfrageJson();
$aktion = (string) ($anfrage['aktion'] ?? '');

/* ---------------------------------------------------------------- anmelden */
if ($aktion === 'anmelden') {
    $kennung = asicKennungNormal((string) ($anfrage['kennung'] ?? ''));
    $passwort = (string) ($anfrage['passwort'] ?? '');

    // Bremse je Absender (dieselbe wie beim Zugriffsschlüssel)
    $max = $grenzen['fehlversuchMax'];
    if ($max > 0 && asicEreignisse($datenOrdner, 'anmeldefehl', $grenzen['fehlversuchFenster'], false) >= $max) {
        header('Retry-After: ' . $grenzen['fehlversuchFenster']);
        asicJson(429, ['ok' => false, 'message' => 'Zu viele fehlgeschlagene Anmeldungen von diesem Netz. Bitte in '
            . ceil($grenzen['fehlversuchFenster'] / 60) . ' Minuten erneut versuchen.']);
    }

    // Sperre je Konto
    $bis = asicKontoGesperrtBis($datenOrdner, $asicConfig, $kennung);
    if ($bis > time()) {
        asicProtokoll($datenOrdner, $asicConfig, 'anmeldung-gesperrt', $kennung);
        asicJson(429, ['ok' => false, 'message' => 'Zu viele falsche Passwörter. Die Anmeldung ist bis '
            . date('H:i', $bis) . ' Uhr gesperrt.']);
    }

    $alle = asicBenutzerAlle($datenOrdner);
    $b = asicKennungGueltig($kennung) ? ($alle[$kennung] ?? null) : null;
    // Auch für unbekannte Namen einen Hash prüfen: gleiche Antwortzeit
    $hash = is_array($b) ? (string) ($b['hash'] ?? '') : '$2y$10$rGQHBW1E4/HFIUeZBR0jHOa3Hd/.BT0eyDjmcFxwWoABz1emEtI0i';
    $passt = password_verify($passwort, $hash) && is_array($b);

    if (!$passt || empty($b['aktiv'])) {
        asicFehlversuch($datenOrdner, $asicConfig, $kennung);
        if ($max > 0) {
            asicEreignisse($datenOrdner, 'anmeldefehl', $grenzen['fehlversuchFenster'], true);
        }
        asicProtokoll($datenOrdner, $asicConfig, 'anmeldung-fehl', $kennung, is_array($b) && empty($b['aktiv']) && $passt ? 'Konto gesperrt' : '');
        asicJson(401, ['ok' => false, 'message' => 'Anmeldename oder Passwort ist falsch.']);
    }

    asicFehlversuch($datenOrdner, $asicConfig, $kennung, true);
    $neuHash = password_needs_rehash($hash, defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT)
        ? asicPasswortHash($passwort) : null;
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $neuHash) {
        if (!isset($liste[$kennung])) {
            return null;
        }
        $liste[$kennung]['letzteAnmeldung'] = date('c');
        if ($neuHash) {
            $liste[$kennung]['hash'] = $neuHash;
        }
        return $liste;
    });
    $ende = asicSitzungStarten($datenOrdner, $asicConfig, $kennung);
    asicProtokoll($datenOrdner, $asicConfig, 'anmeldung', $kennung);
    asicJson(200, ['ok' => true, 'benutzer' => asicBenutzerOeffentlich($kennung, $b), 'ende' => date('c', $ende)]);
}

/* ---------------------------------------------------------------- abmelden */
if ($aktion === 'abmelden') {
    $s = asicSitzung($datenOrdner);
    asicSitzungBeenden($datenOrdner);
    if ($s) {
        asicProtokoll($datenOrdner, $asicConfig, 'abmeldung', $s['kennung']);
    }
    asicJson(200, ['ok' => true]);
}

/* ---------------------------------------------------------------- passwort */
if ($aktion === 'passwort') {
    $s = asicSitzung($datenOrdner);
    if ($s === null) {
        asicJson(401, ['ok' => false, 'grund' => 'anmeldung', 'message' => 'Bitte zuerst anmelden.']);
    }
    $kennung = $s['kennung'];
    $alt = (string) ($anfrage['alt'] ?? '');
    $neu = (string) ($anfrage['neu'] ?? '');

    $bis = asicKontoGesperrtBis($datenOrdner, $asicConfig, $kennung);
    if ($bis > time()) {
        asicJson(429, ['ok' => false, 'message' => 'Zu viele falsche Passwörter. Bitte nach ' . date('H:i', $bis) . ' Uhr erneut versuchen.']);
    }
    if (!password_verify($alt, (string) ($s['benutzer']['hash'] ?? ''))) {
        asicFehlversuch($datenOrdner, $asicConfig, $kennung);
        asicProtokoll($datenOrdner, $asicConfig, 'passwort-fehl', $kennung);
        asicJson(400, ['ok' => false, 'message' => 'Das bisherige Passwort stimmt nicht.']);
    }
    $fehler = asicPasswortFehler($neu, $kennung, $einst);
    if ($fehler === '' && hash_equals($alt, $neu)) {
        $fehler = 'Das neue Passwort muss sich vom bisherigen unterscheiden.';
    }
    if ($fehler !== '') {
        asicJson(400, ['ok' => false, 'message' => $fehler]);
    }
    $hash = asicPasswortHash($neu);
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $hash) {
        if (!isset($liste[$kennung])) {
            return null;
        }
        $liste[$kennung]['hash'] = $hash;
        $liste[$kennung]['mussAendern'] = false;
        $liste[$kennung]['geaendert'] = date('c');
        return $liste;
    });
    // Andere Sitzungen dieses Kontos beenden (z. B. ein verlorenes Gerät)
    asicSitzungenEntfernen($datenOrdner, $kennung, $s['hash']);
    asicFehlversuch($datenOrdner, $asicConfig, $kennung, true);
    asicProtokoll($datenOrdner, $asicConfig, 'passwort-geaendert', $kennung);
    $b = asicBenutzerAlle($datenOrdner)[$kennung] ?? $s['benutzer'];
    asicJson(200, ['ok' => true, 'benutzer' => asicBenutzerOeffentlich($kennung, $b)]);
}

asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
