// Looks = named parameter sets for the render engine. The numbers come from
// the research in docs/RESEARCH.md: what the camera does (direct flash, f/1.8
// softness, limited dynamic range, Portrait-style colour) plus the edits people
// commonly stack on top (brighter, warmer, punchier, slight vignette).

export const BASE = {
  strength: 1,     // blend of the whole look over the original
  ev: 0,           // exposure, stops
  temp: 0.12,      // white balance: + warm / - cool
  tint: 0.04,      // + magenta / - green
  dehdr: 0.11,     // undo phone HDR (restore large-scale contrast)
  contrast: 0.36,  // S-curve
  blacks: 0.018,   // black point
  whites: 1.03,    // highlight gain (lets bright things clip)
  sat: 1.06,
  vib: 0.18,
  canon: 1,        // compact-camera hue rendering
  skin: 0.45,      // skin smoothing
  flash: 0,        // direct-flash relight
  flashX: 0.5, flashY: 0.42, flashR: 0.5,
  flashPow: 1.38, flashFill: 0.72, flashCool: 0.035, ambient: 0.46,
  bloom: 0.28,     // highlight glow
  bloomThr: 0.62,
  soft: 0.28,      // wide-open lens softness
  sharp: 0.32,     // in-camera sharpening
  vig: 0.28,       // lens falloff
  ca: 0.0012,      // chromatic fringing toward the corners
  grain: 0.10,
};

export const LOOKS = [
  { id: 'flash', name: 'Flash', hint: 'Direct flash, dark background, glowing skin',
    p: { flash: 0.85, ev: 0.05, temp: 0.10, contrast: 0.42, whites: 1.08, skin: 0.62, bloom: 0.34, vig: 0.34, grain: 0.12, sat: 1.08 } },
  { id: 'portrait', name: 'Portrait', hint: 'Warm daylight, Portrait picture style',
    p: { ev: -0.12, temp: 0.17, tint: 0.05, contrast: 0.38, sat: 1.10, vib: 0.26, skin: 0.40, bloom: 0.24, grain: 0.05 } },
  { id: 'golden', name: 'Golden', hint: 'Sunset: underexposed for dense colour',
    p: { ev: -0.38, temp: 0.34, tint: 0.06, contrast: 0.46, whites: 1.05, sat: 1.16, vib: 0.30, bloom: 0.40, bloomThr: 0.55, vig: 0.34, grain: 0.06 } },
  { id: 'dream', name: 'Dream', hint: 'f/1.8 glow, soft and pink',
    p: { ev: 0.04, temp: 0.14, tint: 0.09, contrast: 0.24, blacks: 0.008, skin: 0.72, bloom: 0.50, bloomThr: 0.48, soft: 0.55, sharp: 0.18, vig: 0.22, grain: 0.06 } },
  { id: 'night', name: 'Night', hint: 'No flash, high ISO, city lights',
    p: { ev: 0.10, temp: 0.22, contrast: 0.44, blacks: 0.03, whites: 1.05, bloom: 0.50, bloomThr: 0.52, soft: 0.34, vig: 0.40, grain: 0.36, sat: 1.04 } },
  { id: 'y2k', name: 'Y2K', hint: 'Cooler, harder, early-digital',
    p: { flash: 0.55, temp: -0.10, tint: -0.05, contrast: 0.52, whites: 1.12, blacks: 0.03, sat: 1.02, vib: 0.0, skin: 0.30, bloom: 0.20, soft: 0.20, sharp: 0.50, grain: 0.20, flashCool: 0.07 } },
  { id: 'standard', name: 'Standard', hint: 'Clean camera colour, no flash',
    p: { temp: 0.06, tint: 0.02, contrast: 0.30, skin: 0.25, bloom: 0.16, soft: 0.20, vig: 0.18, grain: 0.04 } },
];

export const lookById = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];

export function lookParams(id) {
  return { ...BASE, ...lookById(id).p };
}

const pct = (v) => Math.round(v * 100) + '';
const signed = (v) => (v > 0 ? '+' : '') + v.toFixed(1);

// Adjustments exposed in the Convert editor.
export const TOOLS = [
  { key: 'strength', label: 'Strength', min: 0, max: 1, fmt: pct },
  { key: 'flash', label: 'Flash', min: 0, max: 1, fmt: pct },
  { key: 'ev', label: 'Exposure', min: -1.5, max: 1.5, fmt: signed },
  { key: 'contrast', label: 'Contrast', min: 0, max: 1, fmt: pct },
  { key: 'temp', label: 'Warmth', min: -0.6, max: 0.6, fmt: (v) => (v > 0 ? '+' : '') + Math.round(v * 100) },
  { key: 'sat', label: 'Colour', min: 0.5, max: 1.6, fmt: (v) => (v >= 1 ? '+' : '') + Math.round((v - 1) * 100) },
  { key: 'bloom', label: 'Glow', min: 0, max: 1, fmt: pct },
  { key: 'skin', label: 'Skin', min: 0, max: 1, fmt: pct },
  { key: 'grain', label: 'Grain', min: 0, max: 1, fmt: pct },
  { key: 'vig', label: 'Vignette', min: 0, max: 1, fmt: pct },
];
