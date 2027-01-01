// Umrechnung zwischen Home Assistant und Matter sowie Erkennung der Lampenart.
const grenze = (x, a, b) => Math.min(b, Math.max(a, x));
export const FARBE = ["hs", "xy", "rgb", "rgbw", "rgbww"];

export function lampenart(attr = {}) {
  const m = attr.supported_color_modes;
  if (!Array.isArray(m) || !m.length) return null; // noch unbekannt
  const min = Math.max(1, Math.round(1e6 / (attr.max_color_temp_kelvin || 6535)));
  const max = Math.max(min + 1, Math.round(1e6 / (attr.min_color_temp_kelvin || 2000)));
  if (m.some(x => FARBE.includes(x))) return { typ: "farbe", min, max };
  if (m.includes("color_temp")) return { typ: "weiss", min, max };
  if (m.includes("brightness") || m.includes("white")) return { typ: "dimmbar" };
  return { typ: "schaltbar" };
}
export const gleicheArt = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const zuStufe = b => grenze(Math.round((b / 255) * 254), 1, 254);
export const zuHelligkeit = l => grenze(Math.round((l / 254) * 255), 1, 255);

/** Zustand aus Home Assistant in Matter-Werte übersetzen. */
export function zuMatter(art, z) {
  const a = z.attributes ?? {};
  const werte = { onOff: { onOff: z.state === "on" } };
  if (art.typ !== "schaltbar" && typeof a.brightness === "number") werte.levelControl = { currentLevel: zuStufe(a.brightness) };
  if (art.typ === "farbe" && FARBE.includes(a.color_mode) && Array.isArray(a.hs_color)) {
    werte.colorControl = {
      colorMode: 0, enhancedColorMode: 0,
      currentHue: grenze(Math.round((a.hs_color[0] / 360) * 254), 0, 254),
      currentSaturation: grenze(Math.round((a.hs_color[1] / 100) * 254), 0, 254),
    };
  } else if ((art.typ === "farbe" || art.typ === "weiss") && a.color_temp_kelvin) {
    werte.colorControl = { colorMode: 2, enhancedColorMode: 2, colorTemperatureMireds: grenze(Math.round(1e6 / a.color_temp_kelvin), art.min, art.max) };
  }
  return werte;
}
