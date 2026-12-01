<?php
/*
|--------------------------------------------------------------------------
| ASiC Handel – Benutzerverwaltung für Administratoren (ab Rev. 1.55)
|--------------------------------------------------------------------------
|
| GET  benutzer.php?aktion=liste      alle Konten (ohne Passwort-Hashes)
| GET  benutzer.php?aktion=protokoll  die letzten Einträge des Protokolls
| POST {aktion:'anlegen', kennung, name, rolle}        -> Startpasswort
| POST {aktion:'zuruecksetzen', kennung}               -> neues Startpasswort
| POST {aktion:'aendern', kennung, name?, rolle?, aktiv?}
| POST {aktion:'loeschen', kennung}
|
| Verlangt den Zugriffsschlüssel (wie save.php) UND eine Anmeldung mit der
| Rolle "admin". Der letzte aktive Administrator kann nicht gesperrt,
| herabgestuft oder gelöscht werden.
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

if (!asicAnmeldungAktiv($asicConfig)) {
    asicJson(404, ['ok' => false, 'message' => 'Die Anmeldung ist auf diesem Server nicht eingeschaltet.']);
}

asicZugriffPruefen($asicConfig, $datenOrdner, $grenzen, 'benutzer.php');
$sitzung = asicAnmeldungPruefen($asicConfig, $datenOrdner, true);
$ich = $sitzung['kennung'];

$methode = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($methode === 'GET') {
    $aktion = (string) ($_GET['aktion'] ?? '');
    if ($aktion === 'liste') {
        $liste = [];
        foreach (asicBenutzerAlle($datenOrdner) as $kennung => $b) {
            $o = asicBenutzerOeffentlich((string) $kennung, is_array($b) ? $b : []);
            $o['gesperrtBis'] = ($t = asicKontoGesperrtBis($datenOrdner, $asicConfig, (string) $kennung)) > time() ? date('c', $t) : '';
            $liste[] = $o;
        }
        usort($liste, function ($a, $b) { return strcasecmp($a['name'], $b['name']); });
        asicJson(200, ['ok' => true, 'ich' => $ich, 'benutzer' => $liste,
                       'einstellungen' => asicTeamEinstellungen($asicConfig, $datenOrdner)]);
    }
    if ($aktion === 'protokoll') {
        asicJson(200, ['ok' => true, 'eintraege' => asicProtokollLesen($datenOrdner, 200)]);
    }
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
}

if ($methode !== 'POST') {
    asicJson(405, ['ok' => false, 'message' => 'Nicht erlaubt.']);
}

asicNurEigeneSeite();
$anfrage = asicAnfrageJson();
$aktion = (string) ($anfrage['aktion'] ?? '');
$kennung = asicKennungNormal((string) ($anfrage['kennung'] ?? ''));

// Einstellung für alle Geräte: beim Speichern automatisch ins Team-Archiv
if ($aktion === 'einstellung') {
    $namen = ['autoTeamArchiv' => 'automatisch ins Team-Archiv', 'autoPdfArchiv' => 'PDFs automatisch im PDF-Archiv',
              'archivLoeschen' => 'Löschen im Archiv'];
    $schluessel = '';
    foreach ($namen as $k => $text) {
        if (array_key_exists($k, $anfrage)) {
            $schluessel = $k;
        }
    }
    if ($schluessel === '' || !is_bool($anfrage[$schluessel])) {
        asicJson(400, ['ok' => false, 'message' => 'Ungültige Einstellung.']);
    }
    $wert = $anfrage[$schluessel];
    asicKontoDatei($datenOrdner, 'einstellungen.json', function ($d) use ($wert, $ich, $schluessel) {
        $d[$schluessel] = $wert;
        $d['geaendert'] = date('c');
        $d['von'] = $ich;
        return $d;
    });
    asicProtokoll($datenOrdner, $asicConfig, 'einstellung-geaendert', $ich, $namen[$schluessel] . ': ' . ($wert ? 'an' : 'aus'));
    asicJson(200, ['ok' => true, 'einstellungen' => asicTeamEinstellungen($asicConfig, $datenOrdner)]);
}

// Ab 1.55-14: Briefkopf für den Jahresbericht (für alle Administratoren gleich)
if ($aktion === 'briefkopf') {
    $neu = asicBriefkopfSauber(is_array($anfrage['briefkopf'] ?? null) ? $anfrage['briefkopf'] : []);
    if ($neu['email'] !== '' && !filter_var($neu['email'], FILTER_VALIDATE_EMAIL)) {
        asicJson(400, ['ok' => false, 'message' => 'Die E-Mail-Adresse im Briefkopf ist ungültig.']);
    }
    asicKontoDatei($datenOrdner, 'einstellungen.json', function ($d) use ($neu, $ich) {
        $d['briefkopf'] = $neu;
        $d['geaendert'] = date('c');
        $d['von'] = $ich;
        return $d;
    });
    asicProtokoll($datenOrdner, $asicConfig, 'einstellung-geaendert', $ich, 'Briefkopf für den Jahresbericht');
    asicJson(200, ['ok' => true, 'einstellungen' => asicTeamEinstellungen($asicConfig, $datenOrdner)]);
}

if (!in_array($aktion, ['anlegen', 'zuruecksetzen', 'aendern', 'loeschen'], true)) {
    asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
}
if (!asicKennungGueltig($kennung)) {
    asicJson(400, ['ok' => false, 'message' => 'Der Anmeldename darf nur Kleinbuchstaben, Ziffern und . _ - @ enthalten (2 bis 64 Zeichen).']);
}

function asicNameSauber($name): string
{
    $name = trim(preg_replace('/\s+/u', ' ', (string) $name));
    return mb_substr($name, 0, 80);
}

function asicAktiveAdmins(array $liste): int
{
    $n = 0;
    foreach ($liste as $b) {
        if (is_array($b) && !empty($b['aktiv']) && ($b['rolle'] ?? '') === 'admin') {
            $n++;
        }
    }
    return $n;
}

$fehler = '';

/* ---------------------------------------------------------------- anlegen */
if ($aktion === 'anlegen') {
    $name = asicNameSauber($anfrage['name'] ?? '');
    $rolle = ($anfrage['rolle'] ?? '') === 'admin' ? 'admin' : 'pruefer';
    if ($name === '') {
        asicJson(400, ['ok' => false, 'message' => 'Bitte einen Namen angeben.']);
    }
    $start = asicStartpasswort();
    $hash = asicPasswortHash($start);
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $name, $rolle, $hash, &$fehler) {
        if (isset($liste[$kennung])) {
            $fehler = 'Diesen Anmeldenamen gibt es schon.';
            return null;
        }
        $liste[$kennung] = ['name' => $name, 'rolle' => $rolle, 'aktiv' => true, 'mussAendern' => true,
                            'hash' => $hash, 'angelegt' => date('c'), 'letzteAnmeldung' => ''];
        return $liste;
    });
    if ($fehler !== '') {
        asicJson(409, ['ok' => false, 'message' => $fehler]);
    }
    asicProtokoll($datenOrdner, $asicConfig, 'benutzer-angelegt', $kennung, 'durch ' . $ich . ', Rolle ' . $rolle);
    asicJson(200, ['ok' => true, 'kennung' => $kennung, 'startpasswort' => $start]);
}

/* ---------------------------------------------------------------- zurücksetzen */
if ($aktion === 'zuruecksetzen') {
    $start = asicStartpasswort();
    $hash = asicPasswortHash($start);
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $hash, &$fehler) {
        if (!isset($liste[$kennung])) {
            $fehler = 'Diesen Benutzer gibt es nicht.';
            return null;
        }
        $liste[$kennung]['hash'] = $hash;
        $liste[$kennung]['mussAendern'] = true;
        $liste[$kennung]['geaendert'] = date('c');
        return $liste;
    });
    if ($fehler !== '') {
        asicJson(404, ['ok' => false, 'message' => $fehler]);
    }
    asicSitzungenEntfernen($datenOrdner, $kennung, $kennung === $ich ? $sitzung['hash'] : '');
    asicFehlversuch($datenOrdner, $asicConfig, $kennung, true);
    asicProtokoll($datenOrdner, $asicConfig, 'passwort-zurueckgesetzt', $kennung, 'durch ' . $ich);
    asicJson(200, ['ok' => true, 'kennung' => $kennung, 'startpasswort' => $start]);
}

/* ---------------------------------------------------------------- ändern */
if ($aktion === 'aendern') {
    $aenderung = [];
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, $anfrage, $ich, &$fehler, &$aenderung) {
        if (!isset($liste[$kennung])) {
            $fehler = 'Diesen Benutzer gibt es nicht.';
            return null;
        }
        $b = $liste[$kennung];
        if (array_key_exists('name', $anfrage)) {
            $name = asicNameSauber($anfrage['name']);
            if ($name === '') {
                $fehler = 'Bitte einen Namen angeben.';
                return null;
            }
            $b['name'] = $name;
            $aenderung[] = 'Name';
        }
        if (array_key_exists('rolle', $anfrage)) {
            $b['rolle'] = $anfrage['rolle'] === 'admin' ? 'admin' : 'pruefer';
            $aenderung[] = 'Rolle ' . $b['rolle'];
        }
        if (array_key_exists('aktiv', $anfrage)) {
            $b['aktiv'] = (bool) $anfrage['aktiv'];
            $aenderung[] = $b['aktiv'] ? 'entsperrt' : 'gesperrt';
        }
        if (array_key_exists('pdfLesen', $anfrage)) {
            $b['pdfLesen'] = (bool) $anfrage['pdfLesen'];
            $aenderung[] = $b['pdfLesen'] ? 'PDF-Archiv erlaubt' : 'PDF-Archiv entzogen';
        }
        $neu = $liste;
        $neu[$kennung] = $b;
        if (asicAktiveAdmins($neu) === 0) {
            $fehler = 'Mindestens ein aktiver Administrator muss bleiben.';
            return null;
        }
        if ($kennung === $ich && (empty($b['aktiv']) || $b['rolle'] !== 'admin')) {
            $fehler = 'Das eigene Konto kann man nicht sperren oder herabstufen.';
            return null;
        }
        return $neu;
    });
    if ($fehler !== '') {
        asicJson(400, ['ok' => false, 'message' => $fehler]);
    }
    if (array_key_exists('aktiv', $anfrage) && !$anfrage['aktiv']) {
        asicSitzungenEntfernen($datenOrdner, $kennung);
    }
    asicProtokoll($datenOrdner, $asicConfig, 'benutzer-geaendert', $kennung, 'durch ' . $ich . ': ' . implode(', ', $aenderung));
    asicJson(200, ['ok' => true]);
}

/* ---------------------------------------------------------------- löschen */
if ($aktion === 'loeschen') {
    if ($kennung === $ich) {
        asicJson(400, ['ok' => false, 'message' => 'Das eigene Konto kann man nicht löschen.']);
    }
    asicBenutzerAendern($datenOrdner, function ($liste) use ($kennung, &$fehler) {
        if (!isset($liste[$kennung])) {
            $fehler = 'Diesen Benutzer gibt es nicht.';
            return null;
        }
        unset($liste[$kennung]);
        if (asicAktiveAdmins($liste) === 0) {
            $fehler = 'Mindestens ein aktiver Administrator muss bleiben.';
            return null;
        }
        return $liste;
    });
    if ($fehler !== '') {
        asicJson(400, ['ok' => false, 'message' => $fehler]);
    }
    asicSitzungenEntfernen($datenOrdner, $kennung);
    asicProtokoll($datenOrdner, $asicConfig, 'benutzer-geloescht', $kennung, 'durch ' . $ich);
    asicJson(200, ['ok' => true]);
}

asicJson(400, ['ok' => false, 'message' => 'Unbekannte Aktion.']);
