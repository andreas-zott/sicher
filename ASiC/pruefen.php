<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel 1.55-33 – Prüfseite für die Server-Einrichtung
|--------------------------------------------------------------------------
|
| Aufruf im Browser:  https://<server>/<pfad>/ASiC/pruefen.php
| Ist in config.php ein Zugriffsschlüssel gesetzt, fragt die Seite ihn
| über ein Formular ab (nicht über die Adresse).
|
| Die Seite prüft PHP-Version, Konfiguration, Datenordner (anlegen, Schreib-
| recht), den Schutz des Datenordners vor direktem Abruf, HTTPS und die
| Upload-Grenze. Sie schreibt nur eine kurze Testdatei in den Datenordner
| und löscht sie sofort wieder. Gespeicherte Begehungen werden nicht
| gelesen, verändert oder angezeigt.
|
| Empfehlung: Nach erfolgreicher Einrichtung löschen oder umbenennen – die
| Seite zeigt Server-Pfade an.
|
|--------------------------------------------------------------------------
*/

header('Content-Type: text/html; charset=utf-8');
header('X-Robots-Tag: noindex');
header('Cache-Control: no-store');

$ergebnisse = [];

function eintrag(array &$liste, string $status, string $titel, string $text)
{
    $liste[] = ['status' => $status, 'titel' => $titel, 'text' => $text];
}

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

function groesseInBytes(string $wert): int
{
    $wert = trim($wert);
    if ($wert === '' || $wert === '-1') {
        return -1;
    }
    $zahl = (int) $wert;
    $einheit = strtolower(substr($wert, -1));
    switch ($einheit) {
        case 'g': $zahl *= 1024;
        // weiter
        case 'm': $zahl *= 1024;
        // weiter
        case 'k': $zahl *= 1024;
    }
    return $zahl;
}

// Liefert "host[:port]" aus dem Host-Header, wenn dieser Name auf diesen
// Server zeigt (eigene Adresse oder Loopback), sonst null.
function eigenerHost(string $hostKopf): ?string
{
    if (!preg_match('/^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]{1,253})(:[0-9]{1,5})?$/', $hostKopf, $m)) {
        return null;
    }
    $name = trim($m[1], '[]');
    if (filter_var($name, FILTER_VALIDATE_IP)) {
        $adressen = [$name];
    } else {
        $adressen = @gethostbynamel($name) ?: [];
    }
    $eigene = array_filter([(string) ($_SERVER['SERVER_ADDR'] ?? ''), '127.0.0.1', '::1']);
    foreach ($adressen as $ip) {
        if (in_array($ip, $eigene, true) || strpos($ip, '127.') === 0) {
            return $hostKopf;
        }
    }
    return null;
}

function normPfad(string $pfad): string
{
    $pfad = str_replace('\\', '/', $pfad);
    return rtrim($pfad, '/');
}

/* ---------- 1. Konfiguration laden ---------- */

$configDatei = __DIR__ . DIRECTORY_SEPARATOR . 'config.php';
$config = null;
if (is_file($configDatei)) {
    $config = require $configDatei;
}
$apiKey = is_array($config) ? (string) ($config['apiKey'] ?? '') : '';

$schutzDatei = __DIR__ . DIRECTORY_SEPARATOR . 'schutz.php';
if (is_file($schutzDatei)) {
    require_once $schutzDatei;
}
$grenzen = function_exists('asicGrenzen') ? asicGrenzen(is_array($config) ? $config : []) : null;

// config.php setzt fuer JSON-Antworten eine strikte CSP ohne Stile. Diese
// Seite ist HTML mit eingebettetem <style> und dem Schluessel-Formular -
// daher hier gezielt ersetzen.
header("Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");

/* ---------- Zugang zur Prüfseite ---------- */
// Der Schluessel wird nur ueber das Formular (POST) angenommen, nie in der
// Adresse - dort landete er in Server-Logs, Browser-Verlauf und
// Proxy-Protokollen. Fehlversuche werden gebremst (wie bei save.php).
$schluesselInAdresse = isset($_GET['schluessel']);
if ($apiKey !== '') {
    $angegeben = isset($_POST['schluessel']) ? (string) $_POST['schluessel'] : null;

    $datenOrdnerFuerSchutz = is_array($config) ? trim((string) ($config['datenOrdner'] ?? '')) : '';
    $zugang = false;
    if ($angegeben !== null) {
        $zugang = $grenzen !== null
            ? asicSchluesselPruefen($apiKey, $angegeben, $datenOrdnerFuerSchutz, $grenzen, false)
            : hash_equals($apiKey, $angegeben);
    }

    if (!$zugang) {
        if (http_response_code() !== 429) {
            http_response_code(401);
        }
        $gesperrt = http_response_code() === 429;
        echo '<!doctype html><html lang="de"><meta charset="utf-8"><meta name="robots" content="noindex"><title>Prüfseite</title>'
            . '<body style="font-family:system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:0 1rem">'
            . '<h1>ASiC Handel – Prüfseite</h1>'
            . ($gesperrt
                ? '<p style="color:#cc071e"><strong>Zu viele Fehlversuche.</strong> Bitte später erneut versuchen.</p>'
                : '<p>In <code>config.php</code> ist ein Zugriffsschlüssel gesetzt. Bitte hier eingeben:</p>'
                    . ($angegeben !== null && $angegeben !== '' ? '<p style="color:#cc071e">Der Schlüssel war nicht richtig.</p>' : '')
                    . ($schluesselInAdresse ? '<p style="color:#cc071e">Ein Schlüssel in der Adresse (<code>?schluessel=…</code>) wird nicht angenommen, weil er so in Server-Logs und im Browser-Verlauf landet. Bitte hier eingeben.</p>' : '')
                    . '<form method="post" action="pruefen.php" autocomplete="off">'
                    . '<input type="password" name="schluessel" required style="width:100%;padding:.6rem;font-size:1rem;box-sizing:border-box" aria-label="Zugriffsschlüssel">'
                    . '<button type="submit" style="margin-top:.75rem;padding:.6rem 1.2rem;font-size:1rem">Prüfen</button>'
                    . '</form>')
            . '</body></html>';
        exit;
    }
}

/* ---------- 2. PHP ---------- */

if (version_compare(PHP_VERSION, '7.0.0', '<')) {
    eintrag($ergebnisse, 'fehler', 'PHP-Version', 'PHP ' . PHP_VERSION . ' ist zu alt. Benötigt wird mindestens PHP 7.0, empfohlen 8.x.');
} elseif (version_compare(PHP_VERSION, '8.0.0', '<')) {
    eintrag($ergebnisse, 'hinweis', 'PHP-Version', 'PHP ' . PHP_VERSION . ' funktioniert. Empfohlen ist eine unterstützte 8.x-Version.');
} else {
    eintrag($ergebnisse, 'ok', 'PHP-Version', 'PHP ' . PHP_VERSION);
}

if (function_exists('json_encode') && function_exists('json_decode')) {
    eintrag($ergebnisse, 'ok', 'JSON-Funktionen', 'vorhanden');
} else {
    eintrag($ergebnisse, 'fehler', 'JSON-Funktionen', 'Die PHP-Erweiterung „json“ fehlt.');
}

/* ---------- 3. config.php ---------- */

$datenOrdner = '';
if (!is_file($configDatei)) {
    eintrag($ergebnisse, 'fehler', 'config.php', 'Die Datei config.php fehlt im App-Ordner.');
} elseif (!is_array($config)) {
    eintrag($ergebnisse, 'fehler', 'config.php', 'config.php liefert keine gültigen Einstellungen. Bitte die Datei aus dem Paket verwenden.');
} else {
    $datenOrdner = trim((string) ($config['datenOrdner'] ?? ''));
    if ($datenOrdner === '') {
        eintrag($ergebnisse, 'fehler', 'config.php', 'In config.php ist kein Datenordner eingetragen.');
    } else {
        eintrag($ergebnisse, 'ok', 'config.php', 'gefunden, Datenordner: <code>' . h($datenOrdner) . '</code>');
    }
}

foreach (['save.php', 'list.php', 'load.php', 'schutz.php'] as $skript) {
    if (!is_file(__DIR__ . DIRECTORY_SEPARATOR . $skript)) {
        eintrag($ergebnisse, 'fehler', $skript, 'Die Datei fehlt im App-Ordner.');
    }
}

/* ---------- 4. Datenordner ---------- */

$ordnerOk = false;
if ($datenOrdner !== '') {
    if (!is_dir($datenOrdner)) {
        if (@mkdir($datenOrdner, 0775, true)) {
            eintrag($ergebnisse, 'ok', 'Datenordner anlegen', 'Der Ordner war noch nicht vorhanden und wurde jetzt angelegt.');
        } else {
            eintrag($ergebnisse, 'fehler', 'Datenordner anlegen', 'Der Ordner existiert nicht und konnte nicht angelegt werden. Bitte von Hand anlegen und dem Webserver-Benutzer'
                . (function_exists('posix_geteuid') && function_exists('posix_getpwuid') ? ' (<code>' . h((string) (posix_getpwuid(posix_geteuid())['name'] ?? '')) . '</code>)' : '')
                . ' Lese- und Schreibrecht geben.');
        }
    } else {
        eintrag($ergebnisse, 'ok', 'Datenordner vorhanden', '<code>' . h(realpath($datenOrdner) ?: $datenOrdner) . '</code>');
    }

    if (is_dir($datenOrdner)) {
        $test = $datenOrdner . DIRECTORY_SEPARATOR . 'pruef_' . bin2hex(random_bytes(6)) . '.tmp';
        $test2 = $test . '.ok';
        $schreiben = @file_put_contents($test, '{"pruefung":true}', LOCK_EX) !== false;
        $umbenennen = $schreiben && @rename($test, $test2);
        $loeschen = $umbenennen ? @unlink($test2) : @unlink($test);
        if ($schreiben && $umbenennen && $loeschen) {
            $ordnerOk = true;
            eintrag($ergebnisse, 'ok', 'Schreibrecht', 'Testdatei geschrieben, umbenannt und wieder gelöscht.');
        } else {
            eintrag($ergebnisse, 'fehler', 'Schreibrecht', 'Im Datenordner kann nicht vollständig geschrieben werden ('
                . ($schreiben ? 'Schreiben ok' : 'Schreiben fehlgeschlagen') . ', '
                . ($umbenennen ? 'Umbenennen ok' : 'Umbenennen fehlgeschlagen') . ', '
                . ($loeschen ? 'Löschen ok' : 'Löschen fehlgeschlagen') . '). Bitte Rechte des Webserver-Benutzers prüfen.');
        }

        $versionen = $datenOrdner . DIRECTORY_SEPARATOR . 'versionen';
        if (is_dir($versionen) || @mkdir($versionen, 0775, true)) {
            eintrag($ergebnisse, 'ok', 'Unterordner versionen', 'vorhanden bzw. angelegt (hier landen ältere Stände desselben Tages).');
        } else {
            eintrag($ergebnisse, 'hinweis', 'Unterordner versionen', 'konnte nicht angelegt werden. Speichern funktioniert trotzdem, ältere Stände desselben Tages werden dann aber nicht gesichert.');
        }

        $anzahl = count(glob($datenOrdner . DIRECTORY_SEPARATOR . 'Begehung_*.json') ?: [])
            + count(glob($datenOrdner . DIRECTORY_SEPARATOR . 'ASiC-Handel_*.json') ?: []);
        eintrag($ergebnisse, 'info', 'Gespeicherte Begehungen', $anzahl . ' Datei(en) im Datenordner.');
    }
}

/* ---------- 5. Lage des Datenordners und Schutz ---------- */

if ($datenOrdner !== '' && is_dir($datenOrdner)) {
    $root = normPfad((string) (realpath((string) ($_SERVER['DOCUMENT_ROOT'] ?? '')) ?: ''));
    $ordner = normPfad((string) (realpath($datenOrdner) ?: ''));
    $innerhalb = $root !== '' && $ordner !== '' && (strpos($ordner . '/', $root . '/') === 0);

    if (!$innerhalb) {
        eintrag($ergebnisse, 'ok', 'Lage des Datenordners', 'außerhalb des Web-Verzeichnisses – die Dateien sind nicht über eine Internetadresse abrufbar (Variante A).');
    } else {
        $relativ = substr($ordner, strlen($root));
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || (($_SERVER['SERVER_PORT'] ?? '') === '443');
        // Ab 1.54-6: Der Host-Header kommt vom Absender. Damit die Seite nicht
        // dazu missbraucht werden kann, beliebige andere Adressen abzurufen
        // (SSRF), wird nur ein Host verwendet, der auf diesen Server zeigt.
        $host = eigenerHost((string) ($_SERVER['HTTP_HOST'] ?? ''));
        $basis = ($https ? 'https://' : 'http://') . ($host ?? 'localhost');
        $name = 'pruef_zugriff_' . bin2hex(random_bytes(4)) . '.json';
        $datei = $datenOrdner . DIRECTORY_SEPARATOR . $name;
        $url = $basis . str_replace('%2F', '/', rawurlencode($relativ)) . '/' . rawurlencode($name);

        if ($host === null) {
            eintrag($ergebnisse, 'hinweis', 'Schutz des Datenordners', 'Der Datenordner liegt im Web-Verzeichnis (Variante B). Die aufgerufene Adresse zeigt nicht direkt auf diesen Server (z. B. wegen Proxy), deshalb wurde der automatische Test übersprungen. Bitte von Hand prüfen: Eine Datei im Datenordner darf im Browser <strong>nicht</strong> abrufbar sein (erwartet: Fehler 403 oder 404).');
        } elseif (@file_put_contents($datei, '{"pruefung":true}') === false) {
            eintrag($ergebnisse, 'hinweis', 'Schutz des Datenordners', 'Der Datenordner liegt im Web-Verzeichnis (Variante B). Der Schutz konnte nicht geprüft werden, weil keine Testdatei geschrieben werden konnte.');
        } else {
            $kontext = stream_context_create([
                'http' => ['method' => 'GET', 'timeout' => 5, 'ignore_errors' => true, 'follow_location' => 0],
                'ssl'  => ['verify_peer' => false, 'verify_peer_name' => false],
            ]);
            $antwort = @file_get_contents($url, false, $kontext);
            $statusZeile = isset($http_response_header[0]) ? $http_response_header[0] : '';
            @unlink($datei);
            $code = preg_match('/\s(\d{3})\s?/', $statusZeile, $m) ? (int) $m[1] : 0;

            if ($code === 0) {
                eintrag($ergebnisse, 'hinweis', 'Schutz des Datenordners', 'Der Datenordner liegt im Web-Verzeichnis (Variante B). Der Server konnte sich für den Test nicht selbst aufrufen. Bitte von Hand prüfen: Eine Datei im Datenordner darf im Browser <strong>nicht</strong> abrufbar sein (erwartet: Fehler 403 oder 404).');
            } elseif ($code === 200 && strpos((string) $antwort, 'pruefung') !== false) {
                eintrag($ergebnisse, 'fehler', 'Schutz des Datenordners', 'Der Datenordner liegt im Web-Verzeichnis und ist <strong>nicht geschützt</strong>: Eine Testdatei war unter <code>' . h($url) . '</code> abrufbar. '
                    . 'Apache: AllowOverride für diesen Ordner erlauben, damit die mitgelieferte .htaccess wirkt. nginx: Sperrregel setzen (siehe Anleitung). IIS: web.config im Ordner daten belassen. '
                    . 'Alternativ den Datenordner außerhalb des Web-Verzeichnisses anlegen (Variante A).');
            } else {
                eintrag($ergebnisse, 'ok', 'Schutz des Datenordners', 'Der Datenordner liegt im Web-Verzeichnis (Variante B) und ist gesperrt – direkter Abruf einer Testdatei wurde mit HTTP ' . $code . ' abgewiesen.');
            }
        }
    }
}

/* ---------- 6. HTTPS ---------- */

$httpsAktiv = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https')
    || (($_SERVER['SERVER_PORT'] ?? '') === '443');
if ($httpsAktiv) {
    eintrag($ergebnisse, 'ok', 'HTTPS', 'Die Seite wurde über HTTPS aufgerufen.');
} else {
    eintrag($ergebnisse, 'fehler', 'HTTPS', 'Die Seite wurde ohne HTTPS aufgerufen. Offline-Betrieb und „Zum Home-Bildschirm“ funktionieren auf dem iPad nur über HTTPS mit gültigem Zertifikat.');
}

/* ---------- 7. Upload-Grenze ---------- */

$post = groesseInBytes((string) ini_get('post_max_size'));
if ($post === -1 || $post >= 20 * 1024 * 1024) {
    eintrag($ergebnisse, 'ok', 'Upload-Grenze', 'post_max_size = ' . h((string) ini_get('post_max_size')));
} else {
    eintrag($ergebnisse, 'hinweis', 'Upload-Grenze', 'post_max_size = ' . h((string) ini_get('post_max_size')) . '. Empfohlen sind mindestens 20M, da Begehungen Vorschaubilder und Unterschriften enthalten können. Bei Überschreitung meldet die App „Keine Daten empfangen.“');
}

/* ---------- 8. Zugriffsschlüssel, Zeitzone ---------- */

if ($apiKey === '') {
    eintrag($ergebnisse, 'hinweis', 'Zugriffsschlüssel', 'Kein Zugriffsschlüssel gesetzt. Das ist nur vertretbar, wenn der Server ausschließlich im Firmennetz erreichbar ist.');
} elseif (strlen($apiKey) < 24) {
    eintrag($ergebnisse, 'hinweis', 'Zugriffsschlüssel', 'gesetzt, aber kurz (' . strlen($apiKey) . ' Zeichen). Empfohlen sind mindestens 32 Zeichen.');
} else {
    eintrag($ergebnisse, 'ok', 'Zugriffsschlüssel', 'gesetzt (' . strlen($apiKey) . ' Zeichen). Denselben Wert auf jedem iPad unter Einstellungen eintragen.');
}

if ($apiKey !== '' && function_exists('asicKlartextErlaubt')) {
    $klartextErlaubt = asicKlartextErlaubt(is_array($config) ? $config : []);
    $zuletzt = asicKlartextZuletzt(is_array($config) ? trim((string) ($config['datenOrdner'] ?? '')) : '');
    $zuletztText = $zuletzt ? 'Letzte Anfrage mit Klartext-Schlüssel: ' . date('d.m.Y H:i', $zuletzt) . '.' : 'Bisher keine Anfrage mit Klartext-Schlüssel.';
    if ($klartextErlaubt) {
        eintrag($ergebnisse, 'hinweis', 'Unterschriebene Anfragen', 'Die App unterschreibt ihre Anfragen; der Schlüssel geht nicht über das Netz. Ältere App-Stände, die ihn im Klartext schicken, werden noch angenommen. ' . $zuletztText . ' Sind alle Geräte aktualisiert, in config.php <code>\'klartextSchluessel\' =&gt; false</code> setzen.');
    } else {
        eintrag($ergebnisse, 'ok', 'Unterschriebene Anfragen', 'Nur unterschriebene Anfragen werden angenommen (<code>klartextSchluessel</code> = false). ' . $zuletztText);
    }
}


if ($grenzen === null) {
    eintrag($ergebnisse, 'fehler', 'schutz.php', 'Die Datei schutz.php fehlt im App-Ordner (ab 1.54-6 erforderlich). save.php, list.php und load.php funktionieren ohne sie nicht.');
} else {
    $fmt = function ($n, $text) { return $n > 0 ? $text : 'aus'; };
    eintrag($ergebnisse, 'ok', 'Grenzen (Missbrauchsschutz)',
        'Größe je Begehung: ' . $grenzen['maxGroesseMB'] . ' MB · Speichern: '
        . $fmt($grenzen['speichernMax'], 'höchstens ' . $grenzen['speichernMax'] . ' in ' . round($grenzen['speichernFenster'] / 60) . ' Min. je Absender')
        . ' · Fehlversuche Schlüssel: '
        . $fmt($grenzen['fehlversuchMax'], 'Sperre nach ' . $grenzen['fehlversuchMax'] . ' für ' . round($grenzen['fehlversuchFenster'] / 60) . ' Min.')
        . ' · versionen/: ' . $fmt($grenzen['maxVersionen'], 'höchstens ' . $grenzen['maxVersionen'] . ' Stände je Begehung'
            . ($grenzen['versionenArchiv'] ? ', ältere ins Archiv (max. ' . ($grenzen['maxArchivMB'] > 0 ? $grenzen['maxArchivMB'] . ' MB' : 'unbegrenzt') . ')' : ', ältere werden gelöscht')));
    if ($datenOrdner !== '' && is_dir($datenOrdner) && $grenzen['versionenArchiv']) {
        $archiv = asicArchivInfo($datenOrdner);
        $mb = round($archiv['bytes'] / 1048576, 1);
        $voll = $grenzen['maxArchivMB'] > 0 && $archiv['bytes'] > 0.8 * $grenzen['maxArchivMB'] * 1048576;
        eintrag($ergebnisse, $voll ? 'hinweis' : 'info', 'Versionen-Archiv',
            $archiv['vorhanden']
                ? $archiv['anzahl'] . ' archivierte Stände, ' . str_replace('.', ',', (string) $mb) . ' MB'
                    . ($voll ? ' – über 80 % der Obergrenze. Bald fallen die ältesten Stände weg; ggf. maxArchivMB erhöhen oder das Archiv sichern.' : '')
                    . (function_exists('gzencode') ? '' : ' (zlib fehlt: Stände werden unkomprimiert archiviert)')
                : 'noch leer (wird beim ersten Überlauf von versionen/ angelegt).');
    }
    if ($datenOrdner !== '' && is_dir($datenOrdner)) {
        if (asicSchutzOrdner($datenOrdner) !== null) {
            eintrag($ergebnisse, 'ok', 'Unterordner _schutz', 'vorhanden und beschreibbar (Zähler für die Grenzen).');
        } else {
            eintrag($ergebnisse, 'hinweis', 'Unterordner _schutz', 'konnte nicht angelegt werden – die Grenzen für Speichern und Fehlversuche sind dadurch wirkungslos. Schreibrecht im Datenordner prüfen.');
        }
    }
}

/* ---------- 9. Anmeldung (ab Rev. 1.55) ---------- */

$kontoDatei = __DIR__ . DIRECTORY_SEPARATOR . 'konto.php';
$einrichtung = false;          // Formular "Ersten Administrator anlegen" zeigen
$einrichtMeldung = '';
$einrichtOk = '';
if (!is_file($kontoDatei)) {
    if (is_array($config) && !empty($config['anmeldung'])) {
        eintrag($ergebnisse, 'fehler', 'Anmeldung', 'In config.php ist die Anmeldung eingeschaltet, aber die Datei konto.php fehlt im App-Ordner. Bitte alle Dateien des Pakets hochladen.');
    }
} else {
    require_once $kontoDatei;
    $cfg = is_array($config) ? $config : [];
    if (!asicAnmeldungAktiv($cfg)) {
        eintrag($ergebnisse, 'info', 'Automatisch ins Team-Archiv', asicAutoTeamArchivVorgabe($cfg) ? 'an (config.php: autoTeamArchiv)' : 'aus (config.php: autoTeamArchiv)');
        eintrag($ergebnisse, 'hinweis', 'Anmeldung', 'ausgeschaltet. Ist die App aus dem Internet erreichbar, in config.php <code>\'anmeldung\' =&gt; true</code> setzen – dann ist sie nur mit Benutzername und Passwort nutzbar.');
    } elseif ($datenOrdner === '' || !is_dir($datenOrdner) || asicKontoOrdner($datenOrdner) === null) {
        eintrag($ergebnisse, 'fehler', 'Anmeldung', 'eingeschaltet, aber der Unterordner _benutzer im Datenordner lässt sich nicht anlegen. Schreibrecht im Datenordner prüfen.');
    } else {
        $einst = asicAnmeldeEinstellungen($cfg);

        // Ersten Administrator anlegen (nur solange es noch kein Konto gibt)
        if (($_POST['aktion'] ?? '') === 'einrichten' && count(asicBenutzerAlle($datenOrdner)) === 0) {
            $kennung = asicKennungNormal((string) ($_POST['kennung'] ?? ''));
            $name = trim(preg_replace('/[\x00-\x1F\x7F<>]/u', '', (string) ($_POST['name'] ?? '')));
            $pw = (string) ($_POST['passwort'] ?? '');
            if ($apiKey === '') {
                $einrichtMeldung = 'Bitte zuerst in config.php einen Zugriffsschlüssel setzen.';
            } elseif (!asicKennungGueltig($kennung)) {
                $einrichtMeldung = 'Der Anmeldename ist ungültig (2–64 Zeichen: Kleinbuchstaben, Ziffern, . _ - @).';
            } elseif ($name === '' || mb_strlen($name) > 80) {
                $einrichtMeldung = 'Bitte einen Namen angeben (höchstens 80 Zeichen).';
            } elseif ($pw !== (string) ($_POST['passwort2'] ?? '')) {
                $einrichtMeldung = 'Die beiden Passwörter stimmen nicht überein.';
            } elseif (($f = asicPasswortFehler($pw, $kennung, $einst)) !== '') {
                $einrichtMeldung = $f;
            } else {
                $hash = asicPasswortHash($pw);
                $angelegt = asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $name, $hash) {
                    if (count($liste) > 0) {
                        return null;
                    }
                    $liste[$kennung] = ['name' => $name, 'rolle' => 'admin', 'aktiv' => true, 'mussAendern' => false,
                                        'hash' => $hash, 'angelegt' => date('c'), 'letzteAnmeldung' => ''];
                    return $liste;
                });
                if (is_array($angelegt) && isset($angelegt[$kennung])) {
                    asicProtokoll($datenOrdner, $cfg, 'einrichtung', $kennung, 'über pruefen.php');
                    $einrichtOk = 'Administrator „' . $name . '“ (' . $kennung . ') ist angelegt. Jetzt in der App anmelden und unter Einstellungen → Benutzerverwaltung weitere Konten anlegen.';
                } else {
                    $einrichtMeldung = 'Das Konto konnte nicht gespeichert werden.';
                }
            }
        }

        $alle = asicBenutzerAlle($datenOrdner);
        $admins = count(array_filter($alle, function ($b) { return ($b['rolle'] ?? '') === 'admin' && !empty($b['aktiv']); }));
        $aktive = count(array_filter($alle, function ($b) { return !empty($b['aktiv']); }));
        $regel = 'Sitzung ' . $einst['sitzungStunden'] . ' Std. · Sperre nach ' . $einst['anmeldeVersuche'] . ' Fehlversuchen für '
            . $einst['anmeldeSperreMinuten'] . ' Min. · Passwort mind. ' . $einst['passwortMinLaenge'] . ' Zeichen · Protokoll '
            . $einst['protokollMonate'] . ' Monate';
        if (count($alle) === 0) {
            $einrichtung = true;
            eintrag($ergebnisse, $apiKey === '' ? 'fehler' : 'hinweis', 'Anmeldung',
                'eingeschaltet, aber es gibt noch kein Konto – niemand kann die App öffnen. '
                . ($apiKey === '' ? 'Für die Einrichtung muss in config.php ein Zugriffsschlüssel gesetzt sein.' : 'Unten den ersten Administrator anlegen.'));
        } else {
            eintrag($ergebnisse, $admins > 0 ? 'ok' : 'fehler', 'Anmeldung',
                'eingeschaltet · ' . $aktive . ' aktive(s) Konto/Konten, davon ' . $admins . ' Administrator(en). ' . h($regel) . '.'
                . ($admins > 0 ? '' : ' Es gibt keinen aktiven Administrator mehr – bitte die IT ansprechen.'));
        }
        if (!asicIstHttps()) {
            eintrag($ergebnisse, 'fehler', 'Anmeldung ohne HTTPS', 'Diese Seite wurde nicht über HTTPS aufgerufen. Passwörter und das Anmelde-Cookie dürfen nur verschlüsselt übertragen werden.');
        }

        $team = asicTeamEinstellungen($cfg, $datenOrdner);
        eintrag($ergebnisse, 'info', 'Automatisch ins Team-Archiv',
            ($team['autoTeamArchiv'] ? 'an' : 'aus') . ($team['geaendert'] !== ''
                ? ' – festgelegt am ' . h(date('d.m.Y H:i', strtotime($team['geaendert']))) . ' Uhr von ' . h($team['von']) . ' (Benutzerverwaltung)'
                : ' – Voreinstellung; ändern können Administratoren in der App (Benutzerverwaltung).'));

        // PDF-Archiv (ab 1.55-3)
        $pdfOrdnerPfad = asicPdfOrdner($cfg);
        if ($pdfOrdnerPfad === null) {
            eintrag($ergebnisse, 'fehler', 'PDF-Archiv', 'Der PDF-Ordner (' . h(trim((string) ($cfg['pdfOrdner'] ?? '')) ?: 'Datenordner/pdf') . ') ist nicht erreichbar oder nicht beschreibbar. Pfad und Schreibrecht des PHP-Benutzers prüfen.');
        } else {
            $anzahlPdf = count(glob($pdfOrdnerPfad . DIRECTORY_SEPARATOR . 'Markt_*' . DIRECTORY_SEPARATOR . '*.pdf') ?: []);
            $imWeb = strpos(realpath($pdfOrdnerPfad) . DIRECTORY_SEPARATOR, realpath(__DIR__) . DIRECTORY_SEPARATOR) === 0;
            eintrag($ergebnisse, $imWeb ? 'hinweis' : 'ok', 'PDF-Archiv',
                h($pdfOrdnerPfad) . ' · beschreibbar · ' . $anzahlPdf . ' PDF(s) · automatisch ablegen: ' . ($team['autoPdfArchiv'] ? 'an' : 'aus')
                . ($imWeb ? '. Der Ordner liegt im Web-Verzeichnis – nur mit den Sperrdateien des Datenordners sicher; besser außerhalb (pdfOrdner in config.php).' : ''));
        }

        // Torwächter (tor.php über .htaccess / web.config)
        $merker = asicKontoOrdner($datenOrdner, false) . DIRECTORY_SEPARATOR . 'tor.txt';
        $torZeit = is_file($merker) ? (int) @filemtime($merker) : 0;
        eintrag($ergebnisse, $torZeit ? 'ok' : 'hinweis', 'Torwächter (Seiten nur nach Anmeldung)',
            $torZeit
                ? 'in Betrieb – zuletzt aktiv am ' . date('d.m.Y H:i', $torZeit) . ' Uhr. Test: <code>index.html</code> in einem privaten Browserfenster öffnen; es muss die Anmeldeseite erscheinen.'
                : 'noch nie aktiv gewesen. Bitte <code>index.html</code> einmal im Browser öffnen und diese Seite neu laden. Bleibt der Hinweis, greift die Umleitung auf tor.php nicht (Apache: mod_rewrite und AllowOverride; IIS/nginx: Regel aus der Installationsanleitung). Die Daten sind trotzdem geschützt, die App-Seiten selbst aber frei abrufbar.');

        // Ab 1.55-25: Marktliste (Stammdaten)
        $mk = asicKontoDatei($datenOrdner, 'maerkte.json');
        $mkAnzahl = is_array($mk['maerkte'] ?? null) ? count($mk['maerkte']) : 0;
        eintrag($ergebnisse, $mkAnzahl ? 'ok' : 'hinweis', 'Marktliste (Stammdaten)',
            $mkAnzahl
                ? $mkAnzahl . ' Märkte, Stand ' . h(date('d.m.Y H:i', strtotime((string) ($mk['stand'] ?? 'now')) ?: time())) . ' Uhr (<code>_benutzer/maerkte.json</code>).'
                : 'noch leer. Ein Administrator importiert sie in der App unter Einstellungen → Märkte (Excel oder CSV).');

        // Ab 1.55-11: Team-Archiv für eingetragene fremde Adressen ohne Anmeldung
        $ohne = (is_array($config) && isset($config['ohneAnmeldung']) && is_array($config['ohneAnmeldung'])) ? array_map('strval', $config['ohneAnmeldung']) : [];
        if ($ohne) {
            eintrag($ergebnisse, 'hinweis', 'Team-Archiv ohne Anmeldung',
                'zugelassen für ' . h(implode(', ', $ohne)) . ' – nur Speichern, Liste, Laden und PDFs ablegen (nicht ansehen), nur mit unterschriebenem Zugriffsschlüssel. Für diese Adressen schützt das Team-Archiv dann allein der Zugriffsschlüssel. Die Adressen müssen zusätzlich in der CORS-Liste von config.php stehen.');
        }

    }
}

eintrag($ergebnisse, 'info', 'Serverzeit', date('d.m.Y H:i') . ' Uhr (Zeitzone ' . h(date_default_timezone_get()) . ')');

/* ---------- Ausgabe ---------- */

$fehler = count(array_filter($ergebnisse, function ($e) { return $e['status'] === 'fehler'; }));
$hinweise = count(array_filter($ergebnisse, function ($e) { return $e['status'] === 'hinweis'; }));
$symbol = ['ok' => '✓', 'fehler' => '✕', 'hinweis' => '!', 'info' => 'i'];
?>
<!doctype html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>ASiC Handel – Prüfseite</title>
<style>
  :root { --ink:#1c2226; --muted:#5f6b73; --line:#e2e6e9; --ok:#2e7d4f; --err:#cc071e; --warn:#b7791f; --info:#3d6683; }
  body { margin:0; background:#eef0ee; color:var(--ink); font:16px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif; }
  main { max-width:52rem; margin:0 auto; padding:1.5rem 1rem 3rem; }
  h1 { font-size:1.5rem; margin:.2rem 0 .3rem; }
  .kicker { color:var(--err); font-weight:700; font-size:.78rem; letter-spacing:.06em; text-transform:uppercase; }
  .gesamt { margin:1rem 0 1.25rem; padding:.9rem 1rem; border-radius:12px; background:#fff; border:1px solid var(--line); border-left:5px solid var(--ok); }
  .gesamt.fehler { border-left-color:var(--err); }
  .gesamt.hinweis { border-left-color:var(--warn); }
  ul { list-style:none; margin:0; padding:0; background:#fff; border:1px solid var(--line); border-radius:12px; }
  li { display:grid; grid-template-columns:2rem 12rem minmax(0,1fr); gap:.6rem; padding:.7rem 1rem; border-top:1px solid var(--line); }
  li:first-child { border-top:0; }
  .s { display:grid; place-items:center; width:1.6rem; height:1.6rem; border-radius:50%; color:#fff; font-weight:700; font-size:.85rem; }
  .ok .s { background:var(--ok); } .fehler .s { background:var(--err); } .hinweis .s { background:var(--warn); } .info .s { background:var(--info); }
  .t { font-weight:600; }
  code { background:#f3f4f5; padding:.05rem .3rem; border-radius:4px; font-size:.9em; word-break:break-all; }
  .fuss { margin-top:1.25rem; color:var(--muted); font-size:.9rem; }
  @media (max-width:600px) { li { grid-template-columns:2rem minmax(0,1fr); } li .x { grid-column:2; } }
  .einrichten { margin-top:1.25rem; background:#fff; border:1px solid var(--line); border-left:5px solid var(--warn); border-radius:12px; padding:1rem 1.1rem; }
  .einrichten h2 { font-size:1.15rem; margin:0 0 .4rem; }
  .einrichten label { display:block; font-weight:600; margin:.7rem 0 0; }
  .einrichten input { display:block; width:100%; box-sizing:border-box; margin-top:.25rem; padding:.55rem; font-size:1rem; border:1px solid var(--line); border-radius:8px; }
  .einrichten button { margin-top:1rem; padding:.6rem 1.2rem; font-size:1rem; }
  .einrichten .meldung { color:var(--err); font-weight:600; }
</style>
</head>
<body>
<main>
  <div class="kicker">ASiC Handel 1.55-33</div>
  <h1>Prüfseite für die Server-Einrichtung</h1>
  <div class="gesamt <?= $fehler ? 'fehler' : ($hinweise ? 'hinweis' : '') ?>">
    <?php if ($fehler): ?>
      <strong><?= $fehler ?> Problem(e) gefunden.</strong> Speichern auf dem Server funktioniert erst, wenn die rot markierten Punkte behoben sind.
    <?php elseif ($hinweise): ?>
      <strong>Einsatzbereit, mit <?= $hinweise ?> Hinweis(en).</strong> Die gelb markierten Punkte sollten geprüft werden.
    <?php else: ?>
      <strong>Alles in Ordnung.</strong> Die App kann auf diesem Server speichern.
    <?php endif; ?>
  </div>
  <ul>
    <?php foreach ($ergebnisse as $e): ?>
      <li class="<?= h($e['status']) ?>">
        <span class="s" aria-hidden="true"><?= $symbol[$e['status']] ?></span>
        <span class="t"><?= h($e['titel']) ?></span>
        <span class="x"><?= $e['text'] ?></span>
      </li>
    <?php endforeach; ?>
  </ul>
  <?php if ($einrichtOk !== ''): ?>
    <div class="gesamt" style="margin-top:1.25rem"><strong>Erledigt.</strong> <?= h($einrichtOk) ?></div>
  <?php elseif ($einrichtung && $apiKey !== ''): ?>
    <form class="einrichten" method="post" action="pruefen.php" autocomplete="off">
      <h2>Ersten Administrator anlegen</h2>
      <p>Dieses Konto verwaltet später in der App alle weiteren Benutzer. Das Formular erscheint nur, solange es noch kein Konto gibt.</p>
      <?php if ($einrichtMeldung !== ''): ?><p class="meldung"><?= h($einrichtMeldung) ?></p><?php endif; ?>
      <input type="hidden" name="aktion" value="einrichten">
      <label>Zugriffsschlüssel (zur Bestätigung noch einmal)<input type="password" name="schluessel" required></label>
      <label>Name<input type="text" name="name" maxlength="80" required value="<?= h((string) ($_POST['name'] ?? '')) ?>"></label>
      <label>Anmeldename<input type="text" name="kennung" maxlength="64" required autocapitalize="off" spellcheck="false" value="<?= h((string) ($_POST['kennung'] ?? '')) ?>"></label>
      <label>Passwort (mind. <?= (int) $einst['passwortMinLaenge'] ?> Zeichen)<input type="password" name="passwort" required autocomplete="new-password"></label>
      <label>Passwort wiederholen<input type="password" name="passwort2" required autocomplete="new-password"></label>
      <button type="submit">Administrator anlegen</button>
    </form>
  <?php endif; ?>
  <p class="fuss">Die Prüfseite zeigt Server-Pfade an. Bitte nach erfolgreicher Einrichtung löschen oder umbenennen.
  Für eine spätere Kontrolle kann sie jederzeit wieder hochgeladen werden.</p>
</main>
</body>
</html>
