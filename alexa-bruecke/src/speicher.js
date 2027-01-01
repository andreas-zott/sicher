// Merkt sich die Auswahl dauerhaft in /data/auswahl.json.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

export class Speicher {
  constructor(ordner) {
    mkdirSync(ordner, { recursive: true });
    this.datei = join(ordner, "auswahl.json");
    // Eine beschädigte Datei führt absichtlich zum Abbruch: Ein stiller Neuanfang
    // würde alle Geräte in Alexa entfernen.
    this.daten = existsSync(this.datei)
      ? JSON.parse(readFileSync(this.datei, "utf8"))
      : { kennung: randomBytes(6).toString("hex"), naechste: 1, eintraege: [] };
    if (!existsSync(this.datei)) this.sichern();
  }
  get kennung() { return this.daten.kennung; }
  get eintraege() { return this.daten.eintraege; }
  finde(entityId) { return this.eintraege.find(e => e.entityId === entityId); }
  neu(entityId, regId) {
    // Der Schlüssel bleibt für immer gleich, damit Alexa das Gerät wiedererkennt.
    const e = { schluessel: `g${this.daten.naechste++}`, entityId, regId, name: "", aktiv: false, art: null };
    this.eintraege.push(e);
    return e;
  }
  sichern() {
    const tmp = this.datei + ".tmp";
    writeFileSync(tmp, JSON.stringify(this.daten, null, 2));
    renameSync(tmp, this.datei);
  }
}
