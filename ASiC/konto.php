<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Benutzerkonten und Anmeldung (ab Rev. 1.55)
|--------------------------------------------------------------------------
|
| Wird von anmeldung.php, benutzer.php, tor.php, pruefen.php sowie von
| save.php, list.php, load.php und offen.php eingebunden. Hier nichts
| anpassen – die Einstellungen stehen in config.php ('anmeldung' …).
|
| Ablage im Unterordner _benutzer/ des Datenordners:
|   benutzer.json     Konten (Passwörter nur als Hash: Argon2id bzw. bcrypt)
|   sitzungen.json    angemeldete Sitzungen (nur Prüfwert des Cookies)
|   fehlversuche.json falsche Passwörter je Konto (nur Prüfwert des Namens)
|   protokoll-JJJJ-MM.log  Anmeldungen und Änderungen an Konten
|
| Das Sitzungs-Cookie enthält nur eine Zufallszahl. Auf dem Server liegt
| davon nur der SHA-256-Prüfwert – wer die Datei liest, kann sich damit
| nicht anmelden.
|
|--------------------------------------------------------------------------
*/

if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === realpath(__FILE__)) {
    http_response_code(404);
    exit;
}

const ASIC_COOKIE = 'asic_sitzung';

function asicAnmeldungAktiv(array $config): bool
{
    // Fehlt der Eintrag (ältere config.php), bleibt die Anmeldung aus –
    // ein Update sperrt so niemanden unbeabsichtigt aus.
    return !empty($config['anmeldung']);
}

function asicAnmeldeEinstellungen(array $config): array
{
    $zahl = function ($schluessel, $vorgabe, $min) use ($config) {
        return isset($config[$schluessel]) && is_numeric($config[$schluessel])
            ? max($min, (int) $config[$schluessel]) : $vorgabe;
    };
    return [
        'sitzungStunden'       => $zahl('sitzungStunden', 10, 1),
        'anmeldeVersuche'      => $zahl('anmeldeVersuche', 5, 1),
        'anmeldeSperreMinuten' => $zahl('anmeldeSperreMinuten', 15, 1),
        'passwortMinLaenge'    => $zahl('passwortMinLaenge', 10, 8),
        'protokollMonate'      => $zahl('protokollMonate', 6, 1),
    ];
}

function asicJson(int $code, array $daten): void
{
    http_response_code($code);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode($daten, JSON_UNESCAPED_UNICODE);
    exit;
}

function asicKontoOrdner(string $datenOrdner, bool $anlegen = true): ?string
{
    if ($datenOrdner === '' || !is_dir($datenOrdner)) {
        return null;
    }
    $ordner = $datenOrdner . DIRECTORY_SEPARATOR . '_benutzer';
    if (!is_dir($ordner)) {
        if (!$anlegen || !@mkdir($ordner, 0770, true)) {
            return null;
        }
    }
    return is_writable($ordner) ? $ordner : null;
}

// Liest eine JSON-Datei des Kontoordners und ändert sie unter Sperre.
// $aendern bekommt die Daten und gibt sie (geändert) zurück; null = nichts
// schreiben. Ohne $aendern wird nur gelesen.
function asicKontoDatei(string $datenOrdner, string $name, ?callable $aendern = null)
{
    $ordner = asicKontoOrdner($datenOrdner);
    if ($ordner === null) {
        return null;
    }
    $datei = $ordner . DIRECTORY_SEPARATOR . $name;
    $sperre = @fopen($ordner . DIRECTORY_SEPARATOR . '.konto.lock', 'c');
    if ($sperre === false) {
        return null;
    }
    flock($sperre, $aendern ? LOCK_EX : LOCK_SH);
    $roh = is_file($datei) ? @file_get_contents($datei) : '';
    $daten = $roh ? json_decode($roh, true) : null;
    if (!is_array($daten)) {
        $daten = [];
    }
    if ($aendern) {
        $neu = $aendern($daten);
        if (is_array($neu)) {
            $tmp = $datei . '.tmp';
            if (@file_put_contents($tmp, json_encode($neu, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)) !== false) {
                @rename($tmp, $datei);
                @chmod($datei, 0660);
            }
            $daten = $neu;
        }
    }
    flock($sperre, LOCK_UN);
    fclose($sperre);
    return $daten;
}

// Beim Speichern automatisch ins Team-Archiv (ab Rev. 1.55-2). Mit
// Anmeldung legt das ein Administrator in der App fest (Datei
// _benutzer/einstellungen.json); ohne Anmeldung oder solange nichts
// festgelegt ist, gilt 'autoTeamArchiv' aus config.php (Voreinstellung an).
function asicAutoTeamArchivVorgabe(array $config): bool
{
    return array_key_exists('autoTeamArchiv', $config) ? (bool) $config['autoTeamArchiv'] : true;
}

// PDF-Archiv (ab 1.55-3): erstellte PDFs automatisch auf dem Server ablegen
function asicAutoPdfArchivVorgabe(array $config): bool
{
    return array_key_exists('autoPdfArchiv', $config) ? (bool) $config['autoPdfArchiv'] : true;
}

// Löschen im Archiv (ab 1.55-7): nur Administratoren, nur wenn eingeschaltet
function asicArchivLoeschenVorgabe(array $config): bool
{
    return array_key_exists('archivLoeschen', $config) ? (bool) $config['archivLoeschen'] : false;
}

// Ordner für das PDF-Archiv: 'pdfOrdner' aus config.php (z. B. ein
// Netzlaufwerk), sonst <Datenordner>/pdf. Liefert null, wenn er sich nicht
// anlegen oder beschreiben lässt.
function asicPdfOrdner(array $config, bool $anlegen = true): ?string
{
    $ordner = trim((string) ($config['pdfOrdner'] ?? ''));
    if ($ordner === '') {
        $daten = (string) ($config['datenOrdner'] ?? '');
        if ($daten === '' || !is_dir($daten)) {
            return null;
        }
        $ordner = rtrim($daten, '/\\') . DIRECTORY_SEPARATOR . 'pdf';
    }
    $ordner = rtrim($ordner, '/\\');
    if (!is_dir($ordner) && (!$anlegen || !@mkdir($ordner, 0770, true))) {
        return null;
    }
    return is_writable($ordner) ? $ordner : null;
}

// Ab 1.55-14: Briefkopf für den Jahresbericht. Voreinstellung aus config.php
// ('briefkopf' => [...]), Änderungen der Administratoren in einstellungen.json.
const ASIC_BRIEFKOPF_FELDER = ['firma', 'abteilung', 'strasse', 'ort', 'land', 'ansprechpartner', 'telefon', 'email'];

function asicBriefkopfSauber($quelle): array
{
    $b = [];
    foreach (ASIC_BRIEFKOPF_FELDER as $f) {
        $w = is_array($quelle) ? (string) ($quelle[$f] ?? '') : '';
        $w = trim(preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $w) ?? '');
        $b[$f] = function_exists('mb_substr') ? mb_substr($w, 0, 120) : substr($w, 0, 120);
    }
    return $b;
}

function asicTeamEinstellungen(array $config, string $datenOrdner): array
{
    $e = ['autoTeamArchiv' => asicAutoTeamArchivVorgabe($config), 'autoPdfArchiv' => asicAutoPdfArchivVorgabe($config),
          'archivLoeschen' => asicArchivLoeschenVorgabe($config), 'geaendert' => '', 'von' => '',
          'briefkopf' => asicBriefkopfSauber($config['briefkopf'] ?? [])];
    if (!asicAnmeldungAktiv($config) || asicKontoOrdner($datenOrdner, false) === null) {
        return $e;
    }
    if (!is_file(asicKontoOrdner($datenOrdner, false) . DIRECTORY_SEPARATOR . 'einstellungen.json')) {
        return $e;
    }
    $d = asicKontoDatei($datenOrdner, 'einstellungen.json');
    if (is_array($d) && array_key_exists('autoTeamArchiv', $d)) {
        $e['autoTeamArchiv'] = (bool) $d['autoTeamArchiv'];
    }
    if (is_array($d) && array_key_exists('autoPdfArchiv', $d)) {
        $e['autoPdfArchiv'] = (bool) $d['autoPdfArchiv'];
    }
    if (is_array($d) && array_key_exists('archivLoeschen', $d)) {
        $e['archivLoeschen'] = (bool) $d['archivLoeschen'];
    }
    if (is_array($d) && isset($d['briefkopf']) && is_array($d['briefkopf'])) {
        $e['briefkopf'] = asicBriefkopfSauber($d['briefkopf']);
    }
    if (is_array($d)) {
        $e['geaendert'] = (string) ($d['geaendert'] ?? '');
        $e['von'] = (string) ($d['von'] ?? '');
    }
    return $e;
}

function asicBenutzerAlle(string $datenOrdner): array
{
    $d = asicKontoDatei($datenOrdner, 'benutzer.json');
    return (is_array($d) && isset($d['benutzer']) && is_array($d['benutzer'])) ? $d['benutzer'] : [];
}

function asicBenutzerAendern(string $datenOrdner, callable $aendern): ?array
{
    $d = asicKontoDatei($datenOrdner, 'benutzer.json', function ($d) use ($aendern) {
        $liste = (isset($d['benutzer']) && is_array($d['benutzer'])) ? $d['benutzer'] : [];
        $neu = $aendern($liste);
        if (!is_array($neu)) {
            return null;
        }
        return ['version' => 1, 'benutzer' => $neu];
    });
    return is_array($d) && isset($d['benutzer']) ? $d['benutzer'] : null;
}

// Anmeldename: Kleinbuchstaben, Ziffern, Punkt, Bindestrich, Unterstrich, @
// (eine E-Mail-Adresse passt – für die spätere Anmeldung per Firmenkonto)
function asicKennungNormal(string $kennung): string
{
    return strtolower(trim($kennung));
}

function asicKennungGueltig(string $kennung): bool
{
    return (bool) preg_match('/^[a-z0-9][a-z0-9._@-]{1,63}$/', $kennung);
}

function asicPasswortFehler(string $passwort, string $kennung, array $einst): string
{
    if (mb_strlen($passwort) < $einst['passwortMinLaenge']) {
        return 'Das Passwort muss mindestens ' . $einst['passwortMinLaenge'] . ' Zeichen lang sein.';
    }
    if (mb_strlen($passwort) > 200) {
        return 'Das Passwort ist zu lang.';
    }
    if (stripos($passwort, $kennung) !== false || stripos($kennung, $passwort) !== false) {
        return 'Das Passwort darf den Anmeldenamen nicht enthalten.';
    }
    if (preg_match('/^(.)\1+$/u', $passwort)) {
        return 'Das Passwort ist zu einfach.';
    }
    return '';
}

function asicPasswortHash(string $passwort): string
{
    $verfahren = defined('PASSWORD_ARGON2ID') ? PASSWORD_ARGON2ID : PASSWORD_BCRYPT;
    return password_hash($passwort, $verfahren);
}

// Lesbares Startpasswort, z. B. "Kxp7-mR4t-9vQe" (keine verwechselbaren Zeichen)
function asicStartpasswort(): string
{
    $zeichen = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    $teile = [];
    for ($t = 0; $t < 3; $t++) {
        $s = '';
        for ($i = 0; $i < 4; $i++) {
            $s .= $zeichen[random_int(0, strlen($zeichen) - 1)];
        }
        $teile[] = $s;
    }
    return implode('-', $teile);
}

function asicBenutzerOeffentlich(string $kennung, array $b): array
{
    return [
        'kennung'     => $kennung,
        'name'        => (string) ($b['name'] ?? $kennung),
        'rolle'       => ($b['rolle'] ?? '') === 'admin' ? 'admin' : 'pruefer',
        'aktiv'       => !empty($b['aktiv']),
        'mussAendern' => !empty($b['mussAendern']),
        // ab 1.55-3: darf das PDF-Archiv einsehen (Administratoren immer)
        'pdfLesen'    => !empty($b['pdfLesen']) || ($b['rolle'] ?? '') === 'admin',
        'letzteAnmeldung' => (string) ($b['letzteAnmeldung'] ?? ''),
        'angelegt'    => (string) ($b['angelegt'] ?? ''),
    ];
}

/* ---------------------------------------------------------------------
 | Protokoll
 * --------------------------------------------------------------------- */

function asicProtokoll(string $datenOrdner, array $config, string $ereignis, string $kennung, string $zusatz = ''): void
{
    $ordner = asicKontoOrdner($datenOrdner);
    if ($ordner === null) {
        return;
    }
    $zeile = date('c') . "\t" . $ereignis . "\t" . str_replace(["\t", "\n", "\r"], ' ', $kennung)
        . "\t" . (string) ($_SERVER['REMOTE_ADDR'] ?? '') . "\t" . str_replace(["\t", "\n", "\r"], ' ', $zusatz) . "\n";
    @file_put_contents($ordner . DIRECTORY_SEPARATOR . 'protokoll-' . date('Y-m') . '.log', $zeile, FILE_APPEND | LOCK_EX);

    // Gelegentlich alte Monate entfernen
    if (random_int(1, 50) === 1) {
        $grenze = date('Y-m', strtotime('-' . asicAnmeldeEinstellungen($config)['protokollMonate'] . ' months'));
        foreach (glob($ordner . DIRECTORY_SEPARATOR . 'protokoll-*.log') ?: [] as $datei) {
            if (preg_match('/protokoll-(\d{4}-\d{2})\.log$/', $datei, $m) && $m[1] < $grenze) {
                @unlink($datei);
            }
        }
    }
}

function asicProtokollLesen(string $datenOrdner, int $anzahl = 200): array
{
    $ordner = asicKontoOrdner($datenOrdner, false);
    if ($ordner === null) {
        return [];
    }
    $dateien = glob($ordner . DIRECTORY_SEPARATOR . 'protokoll-*.log') ?: [];
    rsort($dateien);
    $zeilen = [];
    foreach ($dateien as $datei) {
        $inhalt = @file($datei, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) ?: [];
        for ($i = count($inhalt) - 1; $i >= 0 && count($zeilen) < $anzahl; $i--) {
            $t = explode("\t", $inhalt[$i]);
            $zeilen[] = ['zeit' => $t[0] ?? '', 'ereignis' => $t[1] ?? '', 'kennung' => $t[2] ?? '',
                         'ip' => $t[3] ?? '', 'zusatz' => $t[4] ?? ''];
        }
        if (count($zeilen) >= $anzahl) {
            break;
        }
    }
    return $zeilen;
}

/* ---------------------------------------------------------------------
 | Fehlversuche je Konto (auch für unbekannte Namen – gleiches Verhalten,
 | damit sich nicht erraten lässt, welche Konten es gibt)
 * --------------------------------------------------------------------- */

function asicFehlKennung(string $kennung): string
{
    return substr(hash('sha256', 'asic-konto|' . $kennung), 0, 32);
}

function asicKontoGesperrtBis(string $datenOrdner, array $config, string $kennung): int
{
    $e = asicAnmeldeEinstellungen($config);
    $fenster = $e['anmeldeSperreMinuten'] * 60;
    $d = asicKontoDatei($datenOrdner, 'fehlversuche.json');
    $liste = is_array($d) && isset($d[asicFehlKennung($kennung)]) && is_array($d[asicFehlKennung($kennung)])
        ? $d[asicFehlKennung($kennung)] : [];
    $jetzt = time();
    $liste = array_values(array_filter($liste, function ($t) use ($jetzt, $fenster) { return is_int($t) && $t > $jetzt - $fenster; }));
    if (count($liste) >= $e['anmeldeVersuche']) {
        return max($liste) + $fenster;
    }
    return 0;
}

function asicFehlversuch(string $datenOrdner, array $config, string $kennung, bool $loeschen = false): void
{
    $e = asicAnmeldeEinstellungen($config);
    $fenster = $e['anmeldeSperreMinuten'] * 60;
    $schluessel = asicFehlKennung($kennung);
    asicKontoDatei($datenOrdner, 'fehlversuche.json', function ($d) use ($schluessel, $fenster, $loeschen) {
        $jetzt = time();
        foreach ($d as $k => $liste) {
            $d[$k] = array_values(array_filter(is_array($liste) ? $liste : [], function ($t) use ($jetzt, $fenster) {
                return is_int($t) && $t > $jetzt - $fenster;
            }));
            if (!$d[$k]) {
                unset($d[$k]);
            }
        }
        if ($loeschen) {
            unset($d[$schluessel]);
        } else {
            $d[$schluessel] = array_merge($d[$schluessel] ?? [], [$jetzt]);
        }
        return $d;
    });
}

/* ---------------------------------------------------------------------
 | Sitzungen
 * --------------------------------------------------------------------- */

function asicCookiePfad(): string
{
    $pfad = str_replace('\\', '/', dirname((string) ($_SERVER['SCRIPT_NAME'] ?? '/')));
    return rtrim($pfad, '/') . '/';
}

function asicIstHttps(): bool
{
    return (!empty($_SERVER['HTTPS']) && strtolower((string) $_SERVER['HTTPS']) !== 'off')
        || (int) ($_SERVER['SERVER_PORT'] ?? 0) === 443;
}

function asicCookieSetzen(string $wert, int $ablauf): void
{
    setcookie(ASIC_COOKIE, $wert, [
        'expires'  => $ablauf,
        'path'     => asicCookiePfad(),
        'secure'   => asicIstHttps(),
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
}

function asicSitzungStarten(string $datenOrdner, array $config, string $kennung): int
{
    $e = asicAnmeldeEinstellungen($config);
    $token = bin2hex(random_bytes(32));
    $ablauf = time() + $e['sitzungStunden'] * 3600;
    asicKontoDatei($datenOrdner, 'sitzungen.json', function ($d) use ($token, $kennung, $ablauf) {
        $jetzt = time();
        foreach ($d as $k => $s) {
            if (!is_array($s) || ($s['ende'] ?? 0) <= $jetzt) {
                unset($d[$k]);
            }
        }
        $d[hash('sha256', $token)] = ['kennung' => $kennung, 'start' => $jetzt, 'ende' => $ablauf];
        return $d;
    });
    asicCookieSetzen($token, $ablauf);
    return $ablauf;
}

function asicSitzungBeenden(string $datenOrdner): void
{
    $token = (string) ($_COOKIE[ASIC_COOKIE] ?? '');
    if ($token !== '') {
        $h = hash('sha256', $token);
        asicKontoDatei($datenOrdner, 'sitzungen.json', function ($d) use ($h) {
            unset($d[$h]);
            return $d;
        });
    }
    asicCookieSetzen('', time() - 3600);
}

// Alle Sitzungen eines Kontos beenden (gesperrt, gelöscht, Passwort neu)
function asicSitzungenEntfernen(string $datenOrdner, string $kennung, string $ausser = ''): void
{
    asicKontoDatei($datenOrdner, 'sitzungen.json', function ($d) use ($kennung, $ausser) {
        foreach ($d as $k => $s) {
            if (($s['kennung'] ?? '') === $kennung && $k !== $ausser) {
                unset($d[$k]);
            }
        }
        return $d;
    });
}

// Gibt ['kennung', 'benutzer', 'ende', 'hash'] der aktuellen Sitzung zurück oder null
function asicSitzung(string $datenOrdner): ?array
{
    $token = (string) ($_COOKIE[ASIC_COOKIE] ?? '');
    if (!preg_match('/^[0-9a-f]{64}$/', $token)) {
        return null;
    }
    $h = hash('sha256', $token);
    $sitzungen = asicKontoDatei($datenOrdner, 'sitzungen.json');
    $s = is_array($sitzungen) ? ($sitzungen[$h] ?? null) : null;
    if (!is_array($s) || ($s['ende'] ?? 0) <= time()) {
        return null;
    }
    $kennung = (string) ($s['kennung'] ?? '');
    $alle = asicBenutzerAlle($datenOrdner);
    $b = $alle[$kennung] ?? null;
    if (!is_array($b) || empty($b['aktiv'])) {
        return null;
    }
    return ['kennung' => $kennung, 'benutzer' => $b, 'ende' => (int) $s['ende'], 'hash' => $h];
}

// Ab 1.55-11: Eine App unter einer ANDEREN Adresse (z. B. GitHub Pages)
// kann sich nicht anmelden (fremdes Cookie). Steht ihre Adresse in
// config.php unter 'ohneAnmeldung', darf sie das Team-Archiv (save, list,
// load, offen) trotzdem nutzen – aber nur mit gültig UNTERSCHRIEBENEM
// Zugriffsschlüssel (die Unterschrift prüft asicZugriffPruefen vorher).
// Hinweis: Die Herkunft (Origin) setzt der Browser; außerhalb eines
// Browsers lässt sie sich vortäuschen. Für diese Endpunkte gilt dann
// praktisch wieder der Schutz durch den Zugriffsschlüssel allein.
function asicFremdeAppOhneAnmeldung(array $config): bool
{
    $liste = $config['ohneAnmeldung'] ?? [];
    if (!is_array($liste) || !$liste || (string) ($config['apiKey'] ?? '') === '') {
        return false;
    }
    $herkunft = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($herkunft === '' || !in_array($herkunft, array_map('strval', $liste), true)) {
        return false;
    }
    return strncmp((string) ($_SERVER['HTTP_X_API_KEY'] ?? ''), 'asic1:', 6) === 0;
}

// Für save/list/load/offen/benutzer: ohne gültige Anmeldung -> 401.
// Gibt die Sitzung zurück (oder null, wenn die Anmeldung abgeschaltet ist
// oder – nur mit $fremdeAppErlaubt – eine eingetragene fremde Adresse
// ohne Anmeldung zugreift).
function asicAnmeldungPruefen(array $config, string $datenOrdner, bool $nurAdmin = false, bool $fremdeAppErlaubt = false): ?array
{
    if (!asicAnmeldungAktiv($config)) {
        return null;
    }
    $s = asicSitzung($datenOrdner);
    if ($s === null && $fremdeAppErlaubt && !$nurAdmin && asicFremdeAppOhneAnmeldung($config)) {
        return null;
    }
    if ($s === null) {
        asicJson(401, ['ok' => false, 'grund' => 'anmeldung',
            'message' => 'Bitte anmelden. Die Anmeldung ist abgelaufen oder fehlt.']);
    }
    if (!empty($s['benutzer']['mussAendern'])) {
        asicJson(403, ['ok' => false, 'grund' => 'passwort',
            'message' => 'Bitte zuerst das Startpasswort ändern.']);
    }
    if ($nurAdmin && ($s['benutzer']['rolle'] ?? '') !== 'admin') {
        asicJson(403, ['ok' => false, 'grund' => 'rolle',
            'message' => 'Diese Funktion ist Administratoren vorbehalten.']);
    }
    return $s;
}

// Schutz gegen Anfragen von fremden Seiten (CSRF): Schreibende Aufrufe
// müssen die Kopfzeile X-ASiC tragen. Fremde Seiten können sie nicht ohne
// Vorabanfrage setzen, und die beantwortet der Server nicht.
// Darf diese Sitzung im Archiv löschen? Nur Administratoren, nur mit
// eingeschaltetem Schalter (ab 1.55-7). Sonst Abbruch mit 403.
function asicArchivLoeschenPruefen(array $config, string $datenOrdner, ?array $sitzung): void
{
    if (!asicAnmeldungAktiv($config) || $sitzung === null || (($sitzung['benutzer']['rolle'] ?? '') !== 'admin')) {
        asicJson(403, ['ok' => false, 'message' => 'Löschen ist Administratoren vorbehalten.']);
    }
    if (!asicTeamEinstellungen($config, $datenOrdner)['archivLoeschen']) {
        asicJson(403, ['ok' => false, 'message' => 'Löschen im Archiv ist ausgeschaltet (Benutzerverwaltung).']);
    }
}

function asicNurEigeneSeite(): void
{
    if (($_SERVER['HTTP_X_ASIC'] ?? '') !== '1') {
        asicJson(400, ['ok' => false, 'message' => 'Ungültige Anfrage.']);
    }
}

function asicAnfrageJson(): array
{
    $roh = (string) file_get_contents('php://input', false, null, 0, 20000);
    $d = json_decode($roh, true);
    return is_array($d) ? $d : [];
}
