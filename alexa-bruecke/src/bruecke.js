// Verbindet beide Seiten: Auswahl, Befehle von Alexa, Zustände aus Home Assistant.
import { beiBefehl } from "./matter.js";
import { lampenart, gleicheArt, zuMatter, zuHelligkeit } from "./umrechnung.js";
import { log } from "./protokoll.js";

const RUHE = 1500;            // so lange nach einem Befehl Zwischenwerte ignorieren
const SKRIPT_AUS = 1000;      // Skript-Schalter springt danach zurück
const NACHSICHT = 90000;      // so lange darf Home Assistant weg sein (Neustart)
const kuerzen = s => { let t = String(s).trim(); while (Buffer.byteLength(t) > 32) t = [...t].slice(0, -1).join(""); return t.trim(); };

export class Bruecke {
  constructor(ha, matter, speicher, zeiten = {}) {
    Object.assign(this, { ha, matter, speicher, sperre: new Map(), wartend: new Map(), skriptTimer: new Map() });
    // Erst wenn die gespeicherten Geräte angelegt sind, darf der Abgleich loslaufen.
    this.kette = new Promise(r => { this.freigeben = r; });
    this.nachsicht = zeiten.nachsicht ?? NACHSICHT;
    beiBefehl((s, a) => this.#befehl(s, a));
    ha.on("bereit", () => { clearTimeout(this.wegTimer); this.#nacheinander(() => this.#abgleich()); });
    ha.on("zustand", id => { const e = speicher.finde(id); if (e?.aktiv) this.#nacheinander(() => this.#uebernehmen(e)); });
    ha.on("getrennt", () => this.#wegMelden());
  }

  #wegMelden() {
    clearTimeout(this.wegTimer);
    this.wegTimer = setTimeout(() => this.#nacheinander(async () => {
      if (this.ha.verbunden) return;
      for (const s of this.matter.geraete.keys()) await this.matter.erreichbar(s, false);
    }), this.nachsicht);
  }

  // Alle Änderungen laufen der Reihe nach, damit sich nichts überholt.
  #nacheinander(fn) {
    const p = this.kette.then(fn);
    this.kette = p.catch(e => log("fehler", e.message));
    return p;
  }

  name(e) { return e.name || kuerzen(this.ha.zustaende.get(e.entityId)?.attributes?.friendly_name ?? e.letzterName ?? e.entityId.split(".")[1]); }

  /** Vor dem Matter-Start: alle ausgewählten Geräte aus dem Speicher anlegen, auch ohne Home Assistant. */
  async vorbereiten() {
    for (const e of this.speicher.eintraege.filter(e => e.aktiv && e.art)) {
      try { await this.matter.hinzufuegen(e, this.name(e), null, true); }
      catch (f) { log("fehler", `${this.name(e)} konnte nicht angelegt werden: ${f.message}`); }
    }
    this.freigeben();
    if (!this.ha.verbunden) this.#wegMelden();
  }

  async #abgleich() {
    const nachReg = new Map([...this.ha.register].map(([id, r]) => [r.regId, id]));
    let geaendert = false;
    for (const e of this.speicher.eintraege) {
      // In Home Assistant umbenannte Entitäten wiederfinden.
      const neu = e.regId && nachReg.get(e.regId);
      if (neu && neu !== e.entityId && !this.speicher.finde(neu)) {
        log("info", `${e.entityId} heißt jetzt ${neu}`);
        e.entityId = neu; geaendert = true;
      }
      if (!e.aktiv) continue;
      const art = this.#art(e.entityId);
      if (art && !gleicheArt(art, e.art)) {
        if (this.matter.geraete.has(e.schluessel)) { log("info", `${this.name(e)}: Funktionen haben sich geändert`); await this.matter.entfernen(e.schluessel); }
        e.art = art; geaendert = true;
      }
      const n = this.name(e);
      if (n !== e.letzterName) { e.letzterName = n; geaendert = true; }
      if (e.art && !this.matter.geraete.has(e.schluessel)) await this.matter.hinzufuegen(e, n, null, true);
      await this.#uebernehmen(e);
    }
    if (geaendert) this.speicher.sichern();
  }

  #art(entityId) {
    if (entityId.startsWith("script.")) return { typ: "skript" };
    return lampenart(this.ha.zustaende.get(entityId)?.attributes);
  }

  async #uebernehmen(e) {
    if (!this.ha.verbunden || !e.aktiv || !this.matter.geraete.has(e.schluessel)) return;
    const z = this.ha.zustaende.get(e.entityId);
    const da = !!z && z.state !== "unavailable";
    await this.matter.erreichbar(e.schluessel, da);
    if (!da || e.art.typ === "skript" || z.state === "unknown") return;
    if (this.sperre.has(e.schluessel)) return; // wird nach der Ruhezeit nachgeholt
    await this.matter.setzen(e.schluessel, zuMatter(e.art, z));
  }

  // Alexa schickt z. B. „an“ und „50 %“ getrennt: kurz sammeln, dann ein einziger Aufruf.
  #befehl(schluessel, aenderung) {
    const alt = this.wartend.get(schluessel);
    if (alt) {
      if ("hs" in aenderung || "xy" in aenderung || "mired" in aenderung) { delete alt.a.hs; delete alt.a.xy; delete alt.a.mired; }
      Object.assign(alt.a, aenderung);
      return;
    }
    const w = { a: { ...aenderung } };
    this.wartend.set(schluessel, w);
    setTimeout(() => { this.wartend.delete(schluessel); this.#ausfuehren(schluessel, w.a); }, 40);
  }

  async #ausfuehren(schluessel, a) {
    const e = this.speicher.eintraege.find(x => x.schluessel === schluessel);
    if (!e?.aktiv) return;
    const n = this.name(e);
    if (e.art.typ === "skript") {
      if (!a.an) return;
      clearTimeout(this.skriptTimer.get(schluessel));
      this.skriptTimer.set(schluessel, setTimeout(() => this.#nacheinander(() => this.matter.setzen(schluessel, { onOff: { onOff: false } })), SKRIPT_AUS));
      return this.#rufe(`Alexa startet „${n}“`, "script", "turn_on", e.entityId);
    }
    clearTimeout(this.sperre.get(schluessel));
    this.sperre.set(schluessel, setTimeout(() => { this.sperre.delete(schluessel); this.#nacheinander(() => this.#uebernehmen(e)); }, RUHE));
    if (a.an === false) return this.#rufe(`Alexa: „${n}“ aus`, "light", "turn_off", e.entityId);
    const d = {}, text = [];
    if (a.stufe != null) { d.brightness = zuHelligkeit(a.stufe); text.push(`${Math.round((d.brightness / 255) * 100)} %`); }
    if (a.hs) { d.hs_color = a.hs.map(v => Math.round(v * 10) / 10); text.push("Farbe"); }
    else if (a.xy) { d.xy_color = a.xy.map(v => Math.round(v * 1e4) / 1e4); text.push("Farbe"); }
    else if (a.mired) { d.color_temp_kelvin = Math.round(1e6 / a.mired); text.push(`${d.color_temp_kelvin} K`); }
    return this.#rufe(`Alexa: „${n}“ ${text.join(", ") || "an"}`, "light", "turn_on", e.entityId, d);
  }

  async #rufe(text, domain, dienst, entityId, daten) {
    try { await this.ha.dienst(domain, dienst, entityId, daten); log("info", text); }
    catch (f) { log("fehler", `${text} – fehlgeschlagen: ${f.message}`); }
  }

  /** Aus der Oberfläche: anhaken, abhaken, Namen ändern. */
  aendern(entityId, { aktiv, name }) {
    return this.#nacheinander(async () => {
      const bekannt = this.ha.zustaende.has(entityId);
      let e = this.speicher.finde(entityId);
      if (!e && !bekannt) throw new Error("Gibt es in Home Assistant nicht");
      const art = this.#art(entityId) ?? e?.art;
      if (aktiv && !art) throw new Error("Lampe ist gerade nicht erreichbar, bitte einschalten und erneut anhaken");
      e ??= this.speicher.neu(entityId, this.ha.register.get(entityId)?.regId);
      if (name !== undefined) e.name = kuerzen(name);
      if (aktiv !== undefined && aktiv !== e.aktiv) {
        e.aktiv = aktiv;
        if (aktiv) {
          e.art = art; e.letzterName = this.name(e);
          await this.matter.hinzufuegen(e, this.name(e), null, true);
          await this.#uebernehmen(e);
        } else await this.matter.entfernen(e.schluessel);
        log("info", `„${this.name(e)}“ ${aktiv ? "freigegeben" : "nicht mehr freigegeben"}`);
      } else if (e.aktiv && name !== undefined) {
        await this.matter.setzen(e.schluessel, { bridgedDeviceBasicInformation: { nodeLabel: this.name(e), productLabel: this.name(e) } });
      }
      this.speicher.sichern();
    });
  }

  async testen(entityId) {
    if (!this.ha.zustaende.has(entityId)) throw new Error("Gibt es in Home Assistant nicht");
    const skript = entityId.startsWith("script.");
    await this.ha.dienst(skript ? "script" : "light", skript ? "turn_on" : "toggle", entityId);
    log("info", `Test: ${entityId}`);
  }

  liste() {
    const zeilen = new Map();
    for (const [id, z] of this.ha.zustaende) {
      const r = this.ha.register.get(id);
      if (r?.versteckt && !this.speicher.finde(id)?.aktiv) continue;
      zeilen.set(id, { id, titel: z.attributes?.friendly_name ?? id, raum: r?.raum ?? "", zustand: z.state, aktiv: false, name: "" });
    }
    for (const e of this.speicher.eintraege) {
      if (!e.aktiv && !zeilen.has(e.entityId)) continue;
      const z = zeilen.get(e.entityId) ?? { id: e.entityId, titel: e.letzterName ?? e.entityId, raum: "", zustand: this.ha.verbunden ? "fehlt" : "unbekannt" };
      zeilen.set(e.entityId, { ...z, aktiv: e.aktiv, name: e.name });
    }
    return [...zeilen.values()].sort((a, b) => a.titel.localeCompare(b.titel, "de"));
  }
}
