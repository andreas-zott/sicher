// Startet die Brücke und startet sie neu, falls sie einmal abbricht
// (z. B. Netzwerk beim Hochfahren des Pi noch nicht bereit, Port noch belegt).
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
const ziel = fileURLToPath(new URL("./index.js", import.meta.url));
let kind, ende = false;
function los() {
  kind = spawn(process.execPath, [ziel], { stdio: "inherit" });
  kind.on("exit", code => {
    if (ende) process.exit(0);
    console.log(`Brücke beendet (Code ${code}), Neustart in 5 Sekunden`);
    setTimeout(los, 5000);
  });
}
for (const s of ["SIGTERM", "SIGINT"]) process.on(s, () => { ende = true; if (kind.exitCode !== null) process.exit(0); kind.kill("SIGTERM"); });
los();
