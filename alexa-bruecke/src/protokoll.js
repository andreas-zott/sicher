// Kleines Protokoll: Ausgabe im Add-on-Log und die letzten 200 Zeilen für die Oberfläche.
const zeilen = [];
export function log(art, text) {
  zeilen.push({ zeit: Date.now(), art, text });
  if (zeilen.length > 200) zeilen.shift();
  console.log(`${new Date().toISOString()} [${art}] ${text}`);
}
export const protokoll = () => zeilen;
