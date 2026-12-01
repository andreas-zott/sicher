<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Schutzfunktionen (ab Ausgabestand 1.54-6)
|--------------------------------------------------------------------------
|
| Wird von save.php, list.php, load.php, offen.php und pruefen.php eingebunden.
| Hier nichts anpassen – die Grenzwerte stehen (optional) in config.php
| unter 'grenzen'. Fehlen sie dort, gelten die Voreinstellungen unten.
|
| - Bremse gegen das Durchprobieren des Zugriffsschlüssels
|   (zu viele Fehlversuche je Absender -> HTTP 429)
| - Bremse gegen massenhaftes Speichern (save.php)
| - Größengrenze für eine Begehung
| - Begrenzung der aufbewahrten Vorgängerstände in versionen/
|
| Die Zähler liegen als kleine Dateien im Unterordner _schutz/ des
| Datenordners (nur ein Prüfwert der IP-Adresse, nicht die Adresse selbst).
| Ist der Ordner nicht beschreibbar, arbeitet die App ohne Bremse weiter
| (nie aussperren, weil der Zähler klemmt).
|
| Hinweis: Gezählt wird je IP-Adresse (REMOTE_ADDR). Kommen alle Geräte
| über denselben Proxy, teilen sie sich die Zähler – die Voreinstellungen
| sind deshalb großzügig gewählt. X-Forwarded-For wird bewusst NICHT
| ausgewertet, weil jeder Absender diese Kopfzeile fälschen kann.
|
|--------------------------------------------------------------------------
*/

// Direkter Aufruf im Browser: nichts ausgeben
if (realpath((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')) === realpath(__FILE__)) {
    http_response_code(404);
    exit;
}

function asicGrenzen(array $config): array
{
    $g = (isset($config['grenzen']) && is_array($config['grenzen'])) ? $config['grenzen'] : [];
    $zahl = function ($schluessel, $vorgabe) use ($g) {
        return isset($g[$schluessel]) && is_numeric($g[$schluessel]) ? max(0, (int) $g[$schluessel]) : $vorgabe;
    };
    return [
        'maxGroesseMB'       => max(1, $zahl('maxGroesseMB', 20)),
        'speichernMax'       => $zahl('speichernMax', 60),
        'speichernFenster'   => max(1, $zahl('speichernFenster', 600)),
        'fehlversuchMax'     => $zahl('fehlversuchMax', 20),
        'fehlversuchFenster' => max(1, $zahl('fehlversuchFenster', 900)),
        'maxVersionen'       => $zahl('maxVersionen', 20),
        // ab 1.54-7: aeltere Staende archivieren statt loeschen
        'versionenArchiv'    => !isset($g['versionenArchiv']) || (bool) $g['versionenArchiv'],
        'maxArchivMB'        => $zahl('maxArchivMB', 500),
    ];
}

function asicFehlerAntwort(int $code, string $meldung): void
{
    http_response_code($code);
    echo json_encode(['ok' => false, 'message' => $meldung], JSON_UNESCAPED_UNICODE);
    exit;
}

// Unterordner für die Zähler. Nur wenn der Datenordner schon existiert -
// sonst würde ein Aufruf von list.php einen falsch eingetragenen Pfad
// stillschweigend anlegen.
function asicSchutzOrdner(string $datenOrdner): ?string
{
    if ($datenOrdner === '' || !is_dir($datenOrdner)) {
        return null;
    }
    $ordner = $datenOrdner . DIRECTORY_SEPARATOR . '_schutz';
    if (!is_dir($ordner) && !@mkdir($ordner, 0775, true)) {
        return null;
    }
    return is_writable($ordner) ? $ordner : null;
}

function asicAbsenderKennung(): string
{
    return substr(hash('sha256', 'asic|' . (string) ($_SERVER['REMOTE_ADDR'] ?? 'unbekannt')), 0, 32);
}

// Zählt Ereignisse ($art) des aktuellen Absenders im Zeitfenster.
// $hinzufuegen = true trägt vorher ein neues Ereignis ein.
function asicEreignisse(string $datenOrdner, string $art, int $fensterSek, bool $hinzufuegen): int
{
    $ordner = asicSchutzOrdner($datenOrdner);
    if ($ordner === null) {
        return 0;
    }

    // Gelegentlich alte Zählerdateien entfernen (älter als 1 Tag)
    if (mt_rand(1, 50) === 1) {
        foreach (glob($ordner . DIRECTORY_SEPARATOR . '*.json') ?: [] as $alt) {
            if (@filemtime($alt) < time() - 86400) {
                @unlink($alt);
            }
        }
    }

    $datei = $ordner . DIRECTORY_SEPARATOR . preg_replace('/[^a-z]/', '', $art) . '_' . asicAbsenderKennung() . '.json';
    $fh = @fopen($datei, 'c+');
    if ($fh === false) {
        return 0;
    }
    flock($fh, LOCK_EX);
    $liste = json_decode((string) stream_get_contents($fh), true);
    if (!is_array($liste)) {
        $liste = [];
    }
    $jetzt = time();
    $liste = array_values(array_filter($liste, function ($t) use ($jetzt, $fensterSek) {
        return is_int($t) && $t > $jetzt - $fensterSek;
    }));
    if ($hinzufuegen) {
        $liste[] = $jetzt;
    }
    if (count($liste) > 1000) {
        $liste = array_slice($liste, -1000);
    }
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($liste));
    fflush($fh);
    flock($fh, LOCK_UN);
    fclose($fh);
    return count($liste);
}

// Prüft den Zugriffsschlüssel mit Fehlversuch-Bremse. $angegeben = der vom
// Absender mitgeschickte Wert. Beendet bei Fehler das Skript (JSON) bzw.
// gibt false zurück, wenn $alsJson = false (für pruefen.php).
function asicSchluesselPruefen(string $apiKey, string $angegeben, string $datenOrdner, array $grenzen, bool $alsJson = true): bool
{
    if ($apiKey === '') {
        return true;
    }
    $max = $grenzen['fehlversuchMax'];
    $fenster = $grenzen['fehlversuchFenster'];

    if ($max > 0 && asicEreignisse($datenOrdner, 'fehl', $fenster, false) >= $max) {
        header('Retry-After: ' . $fenster);
        if ($alsJson) {
            asicFehlerAntwort(429, 'Zu viele fehlgeschlagene Versuche mit dem Zugriffsschlüssel. Bitte in ' . ceil($fenster / 60) . ' Minuten erneut versuchen.');
        }
        http_response_code(429);
        return false;
    }

    if (!hash_equals($apiKey, $angegeben)) {
        if ($max > 0) {
            asicEreignisse($datenOrdner, 'fehl', $fenster, true);
        }
        if ($alsJson) {
            asicFehlerAntwort(401, 'Ungültiger oder fehlender Zugriffsschlüssel.');
        }
        http_response_code(401);
        return false;
    }
    return true;
}

// ---------------------------------------------------------------------------
// Unterschriebene Anfragen (ab Ausgabestand 1.54-16)
// ---------------------------------------------------------------------------
// Die App schickt den Zugriffsschlüssel nicht mehr mit. Sie hält ihn im
// Browser als nicht auslesbaren Krypto-Schlüssel und unterschreibt jede
// Anfrage (HMAC-SHA-256). In der Kopfzeile X-Api-Key steht dann:
//
//   asic1:<Unix-Zeit>:<Zufallswert, 32 hex>:<Unterschrift, 64 hex>
//
// Unterschrieben wird (Zeilen mit \n verbunden):
//   asic1 · Methode · Endpunkt (z. B. save.php) · Abfrage-Teil der Adresse ·
//   Zeit · Zufallswert · SHA-256 des Anfrage-Inhalts
//
// Der Server prüft die Unterschrift mit dem apiKey aus config.php, lässt nur
// 5 Minuten Zeitabweichung zu und nimmt jeden Zufallswert nur einmal an
// (eine mitgeschnittene Anfrage lässt sich nicht wiederholen).
//
// 'klartextSchluessel' in config.php: true = ältere App-Stände, die den
// Schlüssel noch im Klartext schicken, werden weiter angenommen (Übergang).
// Fehlt der Eintrag, gilt true. Nach Umstellung aller Geräte auf false setzen.

const ASIC_SIGNATUR_FENSTER = 300;   // Sekunden erlaubte Zeitabweichung

function asicKlartextErlaubt(array $config): bool
{
    return !array_key_exists('klartextSchluessel', $config) || (bool) $config['klartextSchluessel'];
}

// Merkt Zeitpunkt der letzten Klartext-Anfrage (Anzeige in pruefen.php)
function asicKlartextMerken(string $datenOrdner): void
{
    $ordner = asicSchutzOrdner($datenOrdner);
    if ($ordner !== null) {
        @file_put_contents($ordner . DIRECTORY_SEPARATOR . 'klartext.txt', (string) time(), LOCK_EX);
    }
}

function asicKlartextZuletzt(string $datenOrdner): ?int
{
    $datei = $datenOrdner . DIRECTORY_SEPARATOR . '_schutz' . DIRECTORY_SEPARATOR . 'klartext.txt';
    if (!is_file($datei)) {
        return null;
    }
    $t = (int) @file_get_contents($datei);
    return $t > 0 ? $t : null;
}

// Zufallswert nur einmal annehmen. Ist _schutz/ nicht beschreibbar, entfällt
// diese Prüfung (nie aussperren, weil eine Datei klemmt).
function asicZufallswertNeu(string $datenOrdner, string $nonce): bool
{
    $ordner = asicSchutzOrdner($datenOrdner);
    if ($ordner === null) {
        return true;
    }
    $fh = @fopen($ordner . DIRECTORY_SEPARATOR . 'zufallswerte.json', 'c+');
    if ($fh === false) {
        return true;
    }
    flock($fh, LOCK_EX);
    $liste = json_decode((string) stream_get_contents($fh), true);
    if (!is_array($liste)) {
        $liste = [];
    }
    $grenze = time() - 2 * ASIC_SIGNATUR_FENSTER;
    $liste = array_filter($liste, function ($t) use ($grenze) {
        return is_int($t) && $t > $grenze;
    });
    $neu = !isset($liste[$nonce]);
    if ($neu) {
        $liste[$nonce] = time();
        if (count($liste) > 20000) {
            asort($liste);
            $liste = array_slice($liste, -20000, null, true);
        }
        ftruncate($fh, 0);
        rewind($fh);
        fwrite($fh, json_encode($liste));
        fflush($fh);
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return $neu;
}

// Prüft eine unterschriebene Anfrage. Liefert '' (in Ordnung) oder den
// Grund: 'format', 'zeit', 'signatur', 'wiederholt'.
function asicSignaturGrund(string $apiKey, string $wert, string $endpunkt, string $datenOrdner): string
{
    $teile = explode(':', $wert);
    if (count($teile) !== 4 || $teile[0] !== 'asic1'
        || !preg_match('/^[0-9]{9,11}$/', $teile[1])
        || !preg_match('/^[a-f0-9]{32}$/', $teile[2])
        || !preg_match('/^[a-f0-9]{64}$/', $teile[3])) {
        return 'format';
    }
    [, $zeit, $nonce, $signatur] = $teile;
    if (abs(time() - (int) $zeit) > ASIC_SIGNATUR_FENSTER) {
        return 'zeit';
    }
    $inhalt = @hash_file('sha256', 'php://input');
    if ($inhalt === false) {
        $inhalt = hash('sha256', '');
    }
    $nachricht = implode("\n", [
        'asic1',
        strtoupper((string) ($_SERVER['REQUEST_METHOD'] ?? '')),
        $endpunkt,
        (string) ($_SERVER['QUERY_STRING'] ?? ''),
        $zeit,
        $nonce,
        $inhalt,
    ]);
    if (!hash_equals(hash_hmac('sha256', $nachricht, $apiKey), $signatur)) {
        return 'signatur';
    }
    if (!asicZufallswertNeu($datenOrdner, $nonce)) {
        return 'wiederholt';
    }
    return '';
}

// Zugriffsprüfung für save.php, list.php, load.php, offen.php.
// Beendet das Skript bei Fehler mit JSON (401 bzw. 429).
function asicZugriffPruefen(array $config, string $datenOrdner, array $grenzen, string $endpunkt): void
{
    $apiKey = (string) ($config['apiKey'] ?? '');
    if ($apiKey === '') {
        return;
    }
    $angegeben = (string) ($_SERVER['HTTP_X_API_KEY'] ?? '');

    if ($angegeben === '') {
        // gar kein Schlüssel mitgeschickt
        asicSchluesselPruefen($apiKey, '', $datenOrdner, $grenzen);
        return;
    }

    if (strncmp($angegeben, 'asic1:', 6) !== 0) {
        // Klartext (ältere App-Stände)
        if (!asicKlartextErlaubt($config)) {
            // nicht als Fehlversuch zählen: ein noch nicht neu geladenes Gerät
            // würde sonst alle Geräte hinter derselben Adresse aussperren
            http_response_code(401);
            echo json_encode(['ok' => false, 'grund' => 'klartext',
                'message' => 'Dieses Gerät schickt den Zugriffsschlüssel noch im Klartext (älterer App-Stand). Bitte die App neu laden.'], JSON_UNESCAPED_UNICODE);
            exit;
        }
        asicSchluesselPruefen($apiKey, $angegeben, $datenOrdner, $grenzen);
        asicKlartextMerken($datenOrdner);
        return;
    }

    $max = $grenzen['fehlversuchMax'];
    $fenster = $grenzen['fehlversuchFenster'];
    if ($max > 0 && asicEreignisse($datenOrdner, 'fehl', $fenster, false) >= $max) {
        header('Retry-After: ' . $fenster);
        asicFehlerAntwort(429, 'Zu viele fehlgeschlagene Versuche mit dem Zugriffsschlüssel. Bitte in ' . ceil($fenster / 60) . ' Minuten erneut versuchen.');
    }

    $grund = asicSignaturGrund($apiKey, $angegeben, $endpunkt, $datenOrdner);
    if ($grund === '') {
        return;
    }
    // Zeitabweichung ist kein Rateversuch: nicht als Fehlversuch zählen,
    // Serverzeit mitschicken, damit die App ihre Uhr ausgleichen kann.
    if ($grund !== 'zeit' && $max > 0) {
        asicEreignisse($datenOrdner, 'fehl', $fenster, true);
    }
    $meldung = [
        'format'     => 'Ungültiger oder fehlender Zugriffsschlüssel.',
        'signatur'   => 'Ungültiger oder fehlender Zugriffsschlüssel.',
        'zeit'       => 'Die Uhrzeit des Geräts weicht zu stark von der Serverzeit ab.',
        'wiederholt' => 'Diese Anfrage wurde bereits verarbeitet.',
    ][$grund];
    http_response_code(401);
    echo json_encode(['ok' => false, 'grund' => $grund, 'serverZeit' => time(), 'message' => $meldung], JSON_UNESCAPED_UNICODE);
    exit;
}

// Bremse für save.php
function asicSpeichernBremse(string $datenOrdner, array $grenzen): void
{
    $max = $grenzen['speichernMax'];
    if ($max <= 0) {
        return;
    }
    $fenster = $grenzen['speichernFenster'];
    if (asicEreignisse($datenOrdner, 'speichern', $fenster, false) >= $max) {
        header('Retry-After: ' . $fenster);
        asicFehlerAntwort(429, 'Zu viele Speichervorgänge in kurzer Zeit. Bitte in einigen Minuten erneut speichern.');
    }
    asicEreignisse($datenOrdner, 'speichern', $fenster, true);
}

// Behält in versionen/ nur die neuesten $max Stände je Begehung.
// Ab 1.54-7: Ältere Stände werden NICHT gelöscht, sondern komprimiert
// (gzip, .json.gz) nach versionen/archiv/ verschoben – sofern
// grenzen.versionenArchiv nicht auf false steht. Damit das Archiv den
// Datenträger nicht füllen kann, gilt grenzen.maxArchivMB als Obergrenze
// für das ganze Archiv: Wird sie überschritten, werden die ältesten
// Archivdateien entfernt (0 = keine Obergrenze).
function asicVersionenAufraeumen(string $versionenOrdner, string $basisName, int $max, bool $archivieren = true, int $maxArchivMB = 500): void
{
    if ($max <= 0 || !is_dir($versionenOrdner)) {
        return;
    }
    $muster = '/^' . preg_quote($basisName, '/') . '_[0-9]{8}-[0-9]{6}\.json$/u';
    $treffer = [];
    foreach (scandir($versionenOrdner) ?: [] as $name) {
        if (preg_match($muster, $name)) {
            $treffer[] = $name;
        }
    }
    sort($treffer, SORT_STRING); // Zeitstempel im Namen -> älteste zuerst
    $zuviel = count($treffer) - $max;
    if ($zuviel <= 0) {
        return;
    }

    $archivOrdner = $versionenOrdner . DIRECTORY_SEPARATOR . 'archiv';
    if ($archivieren && !is_dir($archivOrdner) && !@mkdir($archivOrdner, 0775, true)) {
        $archivieren = false; // Archiv nicht anlegbar -> wie bisher löschen
    }

    for ($i = 0; $i < $zuviel; $i++) {
        $quelle = $versionenOrdner . DIRECTORY_SEPARATOR . $treffer[$i];
        if ($archivieren && asicInsArchiv($quelle, $archivOrdner . DIRECTORY_SEPARATOR . $treffer[$i])) {
            continue;
        }
        if (!$archivieren) {
            @unlink($quelle);
        }
        // Archivieren fehlgeschlagen: Datei bleibt lieber liegen, als dass
        // ein Stand verloren geht.
    }

    if ($archivieren && $maxArchivMB > 0) {
        asicArchivBegrenzen($archivOrdner, $maxArchivMB * 1024 * 1024);
    }
}

// Komprimiert eine Datei ins Archiv (bzw. verschiebt sie unkomprimiert,
// wenn zlib fehlt). Liefert true, wenn die Quelle danach entfernt ist.
function asicInsArchiv(string $quelle, string $zielOhneEndung): bool
{
    if (function_exists('gzencode')) {
        $inhalt = @file_get_contents($quelle);
        if ($inhalt === false) {
            return false;
        }
        $gz = gzencode($inhalt, 9);
        if ($gz === false || @file_put_contents($zielOhneEndung . '.gz', $gz, LOCK_EX) === false) {
            return false;
        }
        @touch($zielOhneEndung . '.gz', (int) @filemtime($quelle));
        return @unlink($quelle);
    }
    return @rename($quelle, $zielOhneEndung);
}

// Entfernt die ältesten Archivdateien, bis die Gesamtgröße passt.
function asicArchivBegrenzen(string $archivOrdner, int $maxBytes): void
{
    $dateien = [];
    $summe = 0;
    foreach (scandir($archivOrdner) ?: [] as $name) {
        if (!preg_match('/^Begehung_.+\.json(\.gz)?$/u', $name)) {
            continue;
        }
        $pfad = $archivOrdner . DIRECTORY_SEPARATOR . $name;
        $groesse = (int) @filesize($pfad);
        $dateien[] = [(int) @filemtime($pfad), $pfad, $groesse];
        $summe += $groesse;
    }
    if ($summe <= $maxBytes) {
        return;
    }
    usort($dateien, function ($a, $b) { return $a[0] <=> $b[0]; }); // älteste zuerst
    foreach ($dateien as $d) {
        if ($summe <= $maxBytes) {
            break;
        }
        if (@unlink($d[1])) {
            $summe -= $d[2];
        }
    }
}

// Kennzahlen für pruefen.php
function asicArchivInfo(string $datenOrdner): array
{
    $ordner = $datenOrdner . DIRECTORY_SEPARATOR . 'versionen' . DIRECTORY_SEPARATOR . 'archiv';
    $anzahl = 0;
    $bytes = 0;
    if (is_dir($ordner)) {
        foreach (scandir($ordner) ?: [] as $name) {
            if (preg_match('/^Begehung_.+\.json(\.gz)?$/u', $name)) {
                $anzahl++;
                $bytes += (int) @filesize($ordner . DIRECTORY_SEPARATOR . $name);
            }
        }
    }
    return ['vorhanden' => is_dir($ordner), 'anzahl' => $anzahl, 'bytes' => $bytes];
}
