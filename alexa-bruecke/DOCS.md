# Alexa Brücke

Gibt ausgewählte Lampen und Skripte aus Home Assistant über Matter an Alexa weiter. Alles läuft lokal auf dem Raspberry Pi.

## Installieren

1. In Home Assistant unter Einstellungen → Apps (früher Add-ons) → App installieren oben rechts im Menü „Repositories“ wählen und die Adresse dieses GitHub-Repositorys eintragen.
2. „Alexa Brücke“ auswählen und installieren. Der Pi baut sie selbst, das dauert einige Minuten.
3. „Watchdog“ und „In Seitenleiste anzeigen“ einschalten, dann starten.

## Koppeln

Lampen und Skripte anhaken, danach in der Alexa-App: Geräte → + → Gerät hinzufügen → Matter, QR-Code scannen. Alexa meldet ein nicht zertifiziertes Gerät. Das ist bei einem Eigenbau normal.

Bricht das Koppeln ab: alten Matter Hub stoppen, in der Konfiguration den Matter-Port 5540 eintragen, neu starten und erneut koppeln.

## Gut zu wissen

- Dieselbe Lampe nicht gleichzeitig über den alten Hub und die Alexa Brücke freigeben, sonst gibt es sie in Alexa doppelt.
- Den Namen am besten vor dem Koppeln festlegen. Alexa übernimmt spätere Änderungen oft nicht, dann in der Alexa-App umbenennen.
- Skripte erscheinen als Schalter. Einschalten startet das Skript, danach springt der Schalter zurück.
- Auswahl und Kopplung liegen in den Daten des Add-ons und sind im Home-Assistant-Backup enthalten.

## Berechtigungen

Das Add-on nutzt das Heimnetz direkt (host_network), weil Matter Geräte über mDNS und IPv6 sucht, und darf Home Assistant steuern. Die Oberfläche ist nur über die Seitenleiste von Home Assistant erreichbar.
