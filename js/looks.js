// Looks = named parameter sets for the render engine. The targets were
// measured from reference photos of the edited G7X style (docs/RESEARCH.md):
// underexposed and dense, strongly warm, highlights held below white, bronzed
// glossy skin, teal blues, olive greens, soft detail.

export const BASE = {
  strength: 1,     // blend of the whole look over the original
  ev: -0.25,       // exposure, stops (the style sits under a normal exposure)
  temp: 0.22,      // white balance: + warm / - cool
  tint: 0.04,      // + magenta / - green
  dehdr: 0.20,     // undo phone HDR (re-darken lifted shadows)
  contrast: 0.40,  // S-curve
  blacks: 0.012,   // black point
  whites: 1.0,     // highlight gain
  hiCut: 0.10,     // pull the top of the range below white (muted highlights)
  fade: 0,         // matte, olive-tinted blacks
  split: 0.5,      // split tone: cream highlights, olive shadows
  sat: 1.04,
  vib: 0.16,
  canon: 1,        // hue rendering: teal blues, olive greens, orange yellows
  bronze: 0.6,     // skin pulled to a rich red-orange tan
  sheen: 0.6,      // glossy skin highlights
  skin: 0.42,      // skin smoothing
  flash: 0,        // direct-flash relight
  flashX: 0.5, flashY: 0.42, flashR: 0.5,
  flashPow: 1.15, flashFill: 0.85, flashCool: 0, flashNeutral: 0.35, ambient: 0.48,
  bloom: 0.30,     // highlight glow
  bloomThr: 0.58,
  soft: 0.42,      // lens softness
  sharp: 0.20,     // in-camera sharpening
  vig: 0.30,       // lens falloff
  ca: 0.0012,      // chromatic fringing toward the corners
  grain: 0.12,
};

export const LOOKS = [
  { id: 'flash', name: 'Flash', hint: 'Warm flash on the subject, background falls away',
    p: { flash: 0.85, ev: -0.10, temp: 0.26, contrast: 0.40, skin: 0.55, bronze: 0.55, sheen: 0.8, bloom: 0.34, vig: 0.36, grain: 0.14 } },
  { id: 'sun', name: 'Sun', hint: 'Hard sunlight, deep shadows, muted highlights',
    p: { ev: -0.40, dehdr: 0.30, temp: 0.20, contrast: 0.50, hiCut: 0.14, sat: 0.98, split: 0.7, bloom: 0.26, vig: 0.34, grain: 0.14 } },
  { id: 'coast', name: 'Coast', hint: 'Daylight: bronzed skin, teal water, deep sky',
    p: { ev: -0.28, temp: 0.20, contrast: 0.44, hiCut: 0.11, sat: 1.10, vib: 0.24, bronze: 0.8, sheen: 0.6, bloom: 0.22, vig: 0.24, grain: 0.08 } },
  { id: 'golden', name: 'Golden', hint: 'Golden hour: amber light, matte olive shadows',
    p: { ev: -0.26, temp: 0.36, tint: 0.06, contrast: 0.42, fade: 0.05, split: 0.8, sat: 1.08, vib: 0.22, bronze: 0.75, bloom: 0.40, bloomThr: 0.5, vig: 0.34, grain: 0.10 } },
  { id: 'dream', name: 'Dream', hint: 'Soft and glowing, pinker skin',
    p: { ev: -0.12, temp: 0.18, tint: 0.09, contrast: 0.28, fade: 0.03, hiCut: 0.08, skin: 0.75, bloom: 0.58, bloomThr: 0.45, soft: 0.62, sharp: 0.12, vig: 0.24, grain: 0.08 } },
  { id: 'night', name: 'Night', hint: 'No flash: warm, grainy, glowing lights',
    p: { ev: 0.0, temp: 0.30, contrast: 0.44, blacks: 0.02, hiCut: 0.08, bloom: 0.52, bloomThr: 0.5, soft: 0.46, vig: 0.42, grain: 0.36 } },
  { id: 'y2k', name: 'Y2K', hint: 'Cooler, harder, clipped: early digital',
    p: { flash: 0.6, ev: 0.0, temp: -0.08, tint: -0.04, contrast: 0.52, whites: 1.12, hiCut: 0, split: 0, blacks: 0.03, sat: 1.02, vib: 0, bronze: 0.2, sheen: 0.3, skin: 0.3, bloom: 0.20, soft: 0.22, sharp: 0.48, grain: 0.20, flashNeutral: 0.85, flashCool: 0.06, flashPow: 1.3 } },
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
  { key: 'temp', label: 'Warmth', min: -0.6, max: 0.8, fmt: (v) => (v > 0 ? '+' : '') + Math.round(v * 100) },
  { key: 'sat', label: 'Colour', min: 0.5, max: 1.6, fmt: (v) => (v >= 1 ? '+' : '') + Math.round((v - 1) * 100) },
  { key: 'bronze', label: 'Tan', min: 0, max: 1, fmt: pct },
  { key: 'hiCut', label: 'Mute', min: 0, max: 0.25, fmt: (v) => Math.round(v * 400) + '' },
  { key: 'fade', label: 'Fade', min: 0, max: 0.12, fmt: (v) => Math.round(v / 0.12 * 100) + '' },
  { key: 'bloom', label: 'Glow', min: 0, max: 1, fmt: pct },
  { key: 'skin', label: 'Skin', min: 0, max: 1, fmt: pct },
  { key: 'grain', label: 'Grain', min: 0, max: 1, fmt: pct },
  { key: 'vig', label: 'Vignette', min: 0, max: 1, fmt: pct },
];
