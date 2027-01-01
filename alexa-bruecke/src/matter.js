// Der Matter-Teil: eine Brücke mit einem Gerät je ausgewählter Lampe oder Skript.
import "@matter/nodejs";
import { Endpoint, Environment, Logger, ServerNode, VendorId, MaybePromise } from "@matter/main";
import { AggregatorEndpoint } from "@matter/main/endpoints/aggregator";
import { OnOffLightDevice } from "@matter/main/devices/on-off-light";
import { DimmableLightDevice } from "@matter/main/devices/dimmable-light";
import { ColorTemperatureLightDevice } from "@matter/main/devices/color-temperature-light";
import { ExtendedColorLightDevice } from "@matter/main/devices/extended-color-light";
import { OnOffPlugInUnitDevice } from "@matter/main/devices/on-off-plug-in-unit";
import { OnOffServer } from "@matter/main/behaviors/on-off";
import { LevelControlServer } from "@matter/main/behaviors/level-control";
import { ColorControlServer } from "@matter/main/behaviors/color-control";
import { BridgedDeviceBasicInformationServer } from "@matter/main/behaviors/bridged-device-basic-information";
import { readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { log } from "./protokoll.js";

// Befehle von Alexa landen hier: (schluessel, aenderung)
let empfaenger = () => {};
export const beiBefehl = fn => { empfaenger = fn; };
const melde = (verhalten, aenderung) => empfaenger(verhalten.endpoint.id, aenderung);
const danach = (ergebnis, fn) => MaybePromise.then(ergebnis, fn);

const schalten = Basis => class extends Basis {
  on() { return danach(super.on(), () => melde(this, { an: true })); }
  off() { return danach(super.off(), () => melde(this, { an: false })); }
};
const dimmen = Basis => class extends Basis {
  #stufe(mitSchalten) { if (mitSchalten || this.agent.get(OnOffServer).state.onOff) melde(this, { stufe: this.state.currentLevel }); }
  moveToLevelLogic(l, t, w, o) { return danach(super.moveToLevelLogic(l, t, w, o), () => this.#stufe(w)); }
  stepLogic(m, s, t, w, o) { return danach(super.stepLogic(m, s, t, w, o), () => this.#stufe(w)); }
};
const weiss = Basis => class extends Basis {
  moveToColorTemperatureLogic(m, t) { return danach(super.moveToColorTemperatureLogic(m, t), () => melde(this, { mired: m })); }
};
const bunt = Basis => class extends weiss(Basis) {
  #hs() { melde(this, { hs: [(this.state.currentHue / 254) * 360, (this.state.currentSaturation / 254) * 100] }); }
  moveToHueLogic(...a) { return danach(super.moveToHueLogic(...a), () => this.#hs()); }
  moveToSaturationLogic(...a) { return danach(super.moveToSaturationLogic(...a), () => this.#hs()); }
  moveToColorLogic(x, y, t) { return danach(super.moveToColorLogic(x, y, t), () => melde(this, { xy: [this.state.currentX / 65536, this.state.currentY / 65536] })); }
};

const Info = BridgedDeviceBasicInformationServer;
const LichtSchalter = schalten(OnOffServer.with("Lighting"));
const Dimmer = dimmen(LevelControlServer.with("OnOff", "Lighting"));
const TYPEN = {
  skript: OnOffPlugInUnitDevice.with(Info, schalten(OnOffServer.with("Lighting"))),
  schaltbar: OnOffLightDevice.with(Info, LichtSchalter),
  dimmbar: DimmableLightDevice.with(Info, LichtSchalter, Dimmer),
  weiss: ColorTemperatureLightDevice.with(Info, LichtSchalter, Dimmer, weiss(ColorControlServer.with("ColorTemperature"))),
  farbe: ExtendedColorLightDevice.with(Info, LichtSchalter, Dimmer, bunt(ColorControlServer.with("HueSaturation", "Xy", "ColorTemperature"))),
};

function hauptanschluss() {
  try {
    const zeile = readFileSync("/proc/net/route", "utf8").split("\n").slice(1).map(z => z.split("\t")).filter(z => z[1] === "00000000")
      .sort((a, b) => Number(a[6]) - Number(b[6]))[0];
    return zeile?.[0];
  } catch { return undefined; }
}

export class Matter {
  constructor({ ordner, port, kennung, netzwerk, ausfuehrlich }) {
    Object.assign(this, { port, kennung, geraete: new Map(), fehler: null });
    const vars = Environment.default.vars;
    vars.set("storage.path", ordner);
    vars.set("runtime.signals", false);
    Logger.level = ausfuehrlich ? "debug" : "warn";
    // Nur das Heimnetz benutzen, nicht die Docker- oder VPN-Netze des Pi.
    this.anschluss = netzwerk || hauptanschluss();
    if (this.anschluss && !networkInterfaces()[this.anschluss]) {
      log("fehler", `Netzwerkanschluss „${this.anschluss}“ gibt es nicht. Vorhanden: ${Object.keys(networkInterfaces()).join(", ")}`);
      this.anschluss = hauptanschluss();
    }
    if (this.anschluss) vars.set("mdns.networkInterface", this.anschluss);
  }

  async anlegen() {
    this.server = await ServerNode.create({
      id: "alexa-bruecke",
      network: { port: this.port },
      productDescription: { name: "Alexa Brücke", deviceType: AggregatorEndpoint.deviceType },
      basicInformation: {
        vendorName: "Eigenbau", vendorId: VendorId(0xfff1), productId: 0x8000,
        productName: "Alexa Bruecke", productLabel: "Alexa Bruecke", nodeLabel: "Alexa Bruecke",
        serialNumber: this.kennung, uniqueId: `${this.kennung}-bruecke`,
        hardwareVersion: 1, hardwareVersionString: "1", softwareVersion: 1, softwareVersionString: "1.0.0",
      },
    });
    this.sammler = new Endpoint(AggregatorEndpoint, { id: "geraete" });
    await this.server.add(this.sammler);
    this.server.lifecycle.commissioned.on(() => log("info", "Mit Alexa gekoppelt"));
    this.server.lifecycle.decommissioned.on(() => log("warnung", "Kopplung mit Alexa wurde aufgehoben"));
  }

  async starten() {
    await this.server.start();
    log("info", `Matter-Brücke läuft auf Port ${this.port}${this.anschluss ? `, Anschluss ${this.anschluss}` : ""}`);
  }

  async hinzufuegen(e, name, werte, erreichbar) {
    const typ = e.art.typ;
    const start = structuredClone(werte ?? { onOff: { onOff: false } });
    if (typ === "dimmbar" || typ === "weiss" || typ === "farbe") start.levelControl = { currentLevel: 254, minLevel: 1, maxLevel: 254, onLevel: null, ...start.levelControl };
    if (typ === "weiss" || typ === "farbe") {
      const { min, max } = e.art;
      start.colorControl = {
        colorMode: 2, enhancedColorMode: 2, colorTemperatureMireds: Math.min(max, Math.max(min, 370)),
        colorTempPhysicalMinMireds: min, colorTempPhysicalMaxMireds: max, coupleColorTempToLevelMinMireds: min, startUpColorTemperatureMireds: null, remainingTime: 0,
        ...start.colorControl,
      };
    }
    const g = new Endpoint(TYPEN[typ], {
      id: e.schluessel, ...start,
      bridgedDeviceBasicInformation: {
        nodeLabel: name, productName: typ === "skript" ? "Skript" : "Lampe", productLabel: name, vendorName: "Home Assistant",
        serialNumber: `${this.kennung}-${e.schluessel}`, uniqueId: `${e.schluessel}-${this.kennung}`, reachable: erreichbar,
      },
    });
    await this.sammler.add(g);
    this.geraete.set(e.schluessel, g);
  }

  async entfernen(schluessel) {
    const g = this.geraete.get(schluessel);
    if (!g) return;
    this.geraete.delete(schluessel);
    // close() statt delete(): die Gerätenummer bleibt reserviert, falls es wieder angehakt wird.
    await g.close();
  }

  async setzen(schluessel, werte) { await this.geraete.get(schluessel)?.set(werte); }
  async erreichbar(schluessel, ja) {
    const g = this.geraete.get(schluessel);
    if (g && g.state.bridgedDeviceBasicInformation.reachable !== ja) await g.set({ bridgedDeviceBasicInformation: { reachable: ja } });
  }

  get status() {
    const s = this.server;
    if (!s) return { laeuft: false, gekoppelt: false, zuhoerer: 0 };
    const k = s.state.commissioning;
    const sitzungen = Object.values(s.state.sessions?.sessions ?? {});
    return {
      laeuft: s.lifecycle.isOnline, gekoppelt: k.commissioned,
      zuhoerer: sitzungen.filter(x => x.numberOfActiveSubscriptions > 0).length,
      zuletzt: Math.max(0, ...sitzungen.map(x => x.lastActiveTimestamp ?? 0)) || null,
      ...(k.commissioned ? {} : { code: k.pairingCodes.manualPairingCode, qr: k.pairingCodes.qrPairingCode }),
    };
  }

  async zuruecksetzen() { await this.server.erase(); if (!this.server.lifecycle.isOnline) await this.server.start(); }
  async beenden() { await this.server?.close(); }
}
