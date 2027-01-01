import http from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { log, protokoll } from "./protokoll.js";
import { Speicher } from "./speicher.js";
import { HomeAssistant } from "./homeassistant.js";
import { Matter } from "./matter.js";
import { Bruecke } from "./bruecke.js";

const env = process.env;
const DATEN = env.DATEN ?? "/data";
const optDatei = join(DATEN, "options.json");
const opt = existsSync(optDatei) ? JSON.parse(readFileSync(optDatei, "utf8")) : {};
const WEB_PORT = Number(env.WEB_PORT ?? 8498);
// Nur der Supervisor (Seitenleiste von Home Assistant) darf auf die Oberfläche zugreifen.
const ERLAUBT = new Set((env.ERLAUBTE_IPS ?? "172.30.32.2,127.0.0.1").split(","));
const seite = join(dirname(fileURLToPath(import.meta.url)), "..", "public", "index.html");

const speicher = new Speicher(DATEN);
const ha = new HomeAssistant(env.HA_URL ?? "ws://supervisor/core/websocket", env.HA_TOKEN ?? env.SUPERVISOR_TOKEN);
const matter = new Matter({ ordner: join(DATEN, "matter"), port: Number(opt.matter_port ?? 5550), kennung: speicher.kennung, netzwerk: opt.netzwerk, ausfuehrlich: opt.ausfuehrliches_protokoll });
const bruecke = new Bruecke(ha, matter, speicher, { nachsicht: env.NACHSICHT && Number(env.NACHSICHT) });

let qrText, qrBild;
async function zustand() {
  const m = matter.status;
  if (m.qr && m.qr !== qrText) { qrBild = await QRCode.toString(m.qr, { type: "svg", margin: 1 }); qrText = m.qr; }
  return { ha: ha.verbunden, matter: { ...m, qr: m.qr ? qrBild : undefined, port: matter.port, fehler: matter.fehler }, liste: bruecke.liste(), protokoll: protokoll().slice(-80) };
}

async function koerper(req) {
  let t = "";
  for await (const c of req) { t += c; if (t.length > 10000) throw new Error("Anfrage zu groß"); }
  return JSON.parse(t || "{}");
}

const web = http.createServer(async (req, res) => {
  const json = (code, d) => { res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(d)); };
  const ip = (req.socket.remoteAddress ?? "").replace("::ffff:", "");
  if (!ERLAUBT.has(ip)) { res.writeHead(403); return res.end("Bitte über Home Assistant öffnen"); }
  const pfad = new URL(req.url, "http://x").pathname.replace(/^\/+/, "/");
  try {
    if (req.method === "GET" && pfad === "/") { res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); return res.end(readFileSync(seite)); }
    if (req.method === "GET" && pfad === "/health") return json(matter.status.laeuft || matter.fehler ? 200 : 503, { laeuft: matter.status.laeuft });
    if (req.method === "GET" && pfad === "/api/zustand") return json(200, await zustand());
    if (req.method === "POST") {
      const d = await koerper(req);
      if (!matter.status.laeuft && pfad !== "/api/test") throw new Error(matter.fehler ?? "Matter startet noch, bitte kurz warten");
      if (pfad === "/api/zuruecksetzen") { await matter.zuruecksetzen(); log("warnung", "Kopplung zurückgesetzt"); return json(200, {}); }
      if (!/^(light|script)\.[a-z0-9_]+$/.test(d.id ?? "")) throw new Error("Ungültige Entität");
      if (pfad === "/api/eintrag") {
        await bruecke.aendern(d.id, { aktiv: typeof d.aktiv === "boolean" ? d.aktiv : undefined, name: typeof d.name === "string" ? d.name : undefined });
        return json(200, {});
      }
      if (pfad === "/api/test") { await bruecke.testen(d.id); return json(200, {}); }
    }
    json(404, { fehler: "Nicht gefunden" });
  } catch (e) { json(400, { fehler: e.message }); }
});
web.on("error", e => { log("fehler", `Oberfläche: ${e.message}`); process.exit(1); });
web.listen(WEB_PORT, () => log("info", `Oberfläche bereit auf Port ${WEB_PORT}`));

process.on("unhandledRejection", e => log("fehler", e?.message ?? String(e)));
let ende = false;
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, async () => {
  if (ende) return; ende = true;
  log("info", "Wird beendet");
  setTimeout(() => process.exit(0), 8000).unref();
  ha.stop();
  await matter.beenden().catch(() => {});
  process.exit(0);
});

ha.start();
try {
  await matter.anlegen();
  await bruecke.vorbereiten();
  await matter.starten();
} catch (e) {
  const ursache = `${e.message} ${e.cause?.message ?? ""}`;
  matter.fehler = /EADDRINUSE|in use/i.test(ursache)
    ? `Port ${matter.port} ist schon belegt. Bitte in der Konfiguration einen anderen Matter-Port eintragen.` : `Matter startet nicht: ${ursache}`;
  matter.fehler += " Neuer Versuch folgt automatisch.";
  log("fehler", matter.fehler);
  // Abbrechen, start.js versucht es dann erneut. Bis dahin ist die Meldung in der Oberfläche zu sehen.
  setTimeout(() => process.exit(1), 30000);
}
