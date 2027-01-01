// Verbindung zu Home Assistant über WebSocket, verbindet sich selbst neu.
import WebSocket from "ws";
import { EventEmitter } from "node:events";
import { log } from "./protokoll.js";

const relevant = id => id.startsWith("light.") || id.startsWith("script.");

export class HomeAssistant extends EventEmitter {
  constructor(url, token) {
    super();
    Object.assign(this, { url, token, verbunden: false, zustaende: new Map(), register: new Map(), offen: new Map(), id: 1, pause: 1000 });
  }

  start() { this.#verbinden(); }

  stop() { this.beendet = true; clearTimeout(this.neuTimer); clearInterval(this.puls); this.ws?.terminate(); }

  #verbinden() {
    if (this.beendet) return;
    const ws = (this.ws = new WebSocket(this.url, { handshakeTimeout: 10000, maxPayload: 64 * 1024 * 1024 }));
    ws.on("message", roh => {
      let m;
      try { m = JSON.parse(roh); } catch { return; }
      for (const n of Array.isArray(m) ? m : [m]) this.#nachricht(n, ws);
    });
    ws.on("error", e => log("fehler", `Home Assistant: ${e.message}`));
    ws.on("close", () => this.#getrennt(ws));
  }

  #getrennt(ws) {
    if (ws !== this.ws) return;
    clearInterval(this.puls);
    for (const o of this.offen.values()) { clearTimeout(o.timer); o.reject(new Error("Verbindung getrennt")); }
    this.offen.clear();
    if (this.verbunden) { this.verbunden = false; log("warnung", "Verbindung zu Home Assistant getrennt"); this.emit("getrennt"); }
    if (this.beendet) return;
    this.neuTimer = setTimeout(() => this.#verbinden(), this.pause);
    this.pause = Math.min(this.pause * 2, 30000);
  }

  #nachricht(m, ws) {
    if (ws !== this.ws) return;
    switch (m.type) {
      case "auth_required": ws.send(JSON.stringify({ type: "auth", access_token: this.token })); break;
      case "auth_invalid": log("fehler", "Home Assistant lehnt die Anmeldung ab"); this.pause = 30000; ws.close(); break;
      case "auth_ok": this.#bereit(ws).catch(e => { log("fehler", `Einlesen fehlgeschlagen: ${e.message}`); ws.terminate(); }); break;
      case "result": case "pong": {
        const o = this.offen.get(m.id);
        if (!o) return;
        this.offen.delete(m.id); clearTimeout(o.timer);
        if (m.success === false) o.reject(new Error(m.error?.message ?? "unbekannter Fehler")); else o.resolve(m.result);
        break;
      }
      case "event": this.#ereignis(m.event); break;
    }
  }

  sende(daten, frist = 15000) {
    return new Promise((resolve, reject) => {
      if (this.ws?.readyState !== WebSocket.OPEN) return reject(new Error("Home Assistant ist nicht verbunden"));
      const id = this.id++;
      const timer = setTimeout(() => { this.offen.delete(id); reject(new Error("Keine Antwort von Home Assistant")); }, frist);
      this.offen.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, ...daten }));
    });
  }

  async #bereit(ws) {
    // Erst abonnieren, dann einlesen: so geht dazwischen keine Änderung verloren.
    await this.sende({ type: "subscribe_events", event_type: "state_changed" });
    for (const t of ["entity_registry_updated", "device_registry_updated", "area_registry_updated"])
      await this.sende({ type: "subscribe_events", event_type: t });
    await this.#einlesen();
    this.verbunden = true;
    this.pause = 1000;
    log("info", `Mit Home Assistant verbunden, ${this.zustaende.size} Lampen und Skripte gefunden`);
    this.emit("bereit");
    // Regelmäßig anklopfen, damit eine tote Verbindung auffällt.
    clearInterval(this.puls);
    this.puls = setInterval(() => this.sende({ type: "ping" }, 10000).catch(() => ws.terminate()), 30000);
  }

  async #einlesen() {
    const [zust, ent, ger, raeume] = await Promise.all([
      this.sende({ type: "get_states" }),
      this.sende({ type: "config/entity_registry/list" }),
      this.sende({ type: "config/device_registry/list" }),
      this.sende({ type: "config/area_registry/list" }),
    ]);
    const raum = new Map(raeume.map(r => [r.area_id, r.name]));
    const geraet = new Map(ger.map(g => [g.id, g.area_id]));
    this.register = new Map(ent.filter(e => relevant(e.entity_id)).map(e => [e.entity_id, {
      regId: e.id, versteckt: !!e.hidden_by, raum: raum.get(e.area_id ?? geraet.get(e.device_id)) ?? "",
    }]));
    this.zustaende = new Map(zust.filter(z => relevant(z.entity_id)).map(z => [z.entity_id, z]));
  }

  #ereignis(ev) {
    if (ev.event_type === "state_changed") {
      const { entity_id, new_state } = ev.data;
      if (!relevant(entity_id)) return;
      if (new_state) this.zustaende.set(entity_id, new_state); else this.zustaende.delete(entity_id);
      if (this.verbunden) this.emit("zustand", entity_id);
    } else {
      // Mehrere Änderungen am Stück zusammenfassen.
      clearTimeout(this.registerTimer);
      this.registerTimer = setTimeout(() => {
        if (this.verbunden) this.#einlesen().then(() => this.emit("bereit")).catch(e => log("warnung", `Neu einlesen: ${e.message}`));
      }, 1000);
    }
  }

  dienst(domain, service, entityId, daten = {}) {
    return this.sende({ type: "call_service", domain, service, service_data: daten, target: { entity_id: entityId } });
  }
}
