// Looks = named parameter sets for the render engine. What each one aims at,
// and the measurements behind the numbers, is in docs/RESEARCH.md.

export const BASE = {
  strength: 0.8,   // scales the whole edit; most people keep such filters at 60 to 80%
  flash: 1,        // light on the subject (1 = up to a normal flash exposure)
  flat: 1,         // how far the light on the person is brought to a normal amount of shape
  round: 0.5,      // frontal light: brightest facing the camera, falling off at the edges
  form: 1,         // the same for cheekbones, nose, shoulders: how far they are brought to a normal height
  mould: 1,        // on faces whose shape is known: how much of the present light is replaced by that of the flash
  punchy: 0,       // extra flash on top of that, in logit units
  drop: 1.1,       // under-exposure of the background (1 = as usual for this kind of scene)
  black: 0,        // how far the background falls to black instead
  spill: 0.7,      // share of the flash that still reaches things near the person
  ev: 0,           // overall exposure
  evLook: 0,       // ... and what a look adds of its own
  wb: 0.85,        // neutral whites: how much of a colour cast is removed
  keepWarm: 0.40,  // ... except this share of warm light in the background (lamps, sunset)
  keepCool: 0.25,  // ... and of cool light (dusk)
  dusk: 0,         // treat any sky as an evening sky: keep its colours and make them richer
  warm: 0,         // manual warmth
  tan: 0.5,        // depth of skin colour
  shine: 0.7,      // specular highlights on skin and hair
  smooth: 0.32,    // skin smoothing
  clean: 0.5,      // noise and compression clean-up away from the subject
  contrast: 0.18,  // S-curve
  punch: 1,        // automatic black and white points
  blacks: 0,       // extra black, in linear light
  sat: 1.0,
  vib: 0.12,
  deep: 0.6,       // deeper skies and greens
  clarity: 0.18,   // local contrast away from skin
  sharp: 0.35,
  glow: 0,         // soft bloom
  grain: 0,
};

export const LOOKS = [
  { id: 'g7x', name: 'G7X', hint: 'Clean flash on you, everything else a step darker', p: {} },
  { id: 'night', name: 'Night', hint: 'Hard flash: the background falls to black',
    p: { black: 0.9, spill: 0.3, punchy: 0.5, shine: 1.0, mould: 1.3, round: 0.9, contrast: 0.26, keepWarm: 0.35, wb: 0.95 } },
  { id: 'sunset', name: 'Sunset', hint: 'Flash at golden hour, sky kept rich',
    p: { drop: 1.35, dusk: 1, keepWarm: 0.45, keepCool: 0.6, punchy: 0.15, vib: 0.35, deep: 0.9, tan: 0.6, shine: 0.7, mould: 1.1, contrast: 0.22 } },
  { id: 'day', name: 'Day', hint: 'Fill flash in daylight: bright, crisp, clear colours',
    p: { drop: 0.35, evLook: 0.11, punchy: 0.15, vib: 0.35, deep: 0.9, contrast: 0.12, clarity: 0.24 } },
  { id: 'soft', name: 'Soft', hint: 'Glowing skin, gentle contrast, a little bloom',
    p: { drop: 0.6, evLook: 0.06, glow: 0.7, smooth: 0.65, contrast: 0.12, clarity: 0.04, sharp: 0.2, shine: 0.4, punch: 0.9, tan: 0.45 } },
  { id: 'clean', name: 'Clean', hint: 'Only the edit, no added flash. For photos taken with flash',
    p: { flash: 0, drop: 0, shine: 0.2, smooth: 0.2, tan: 0.45 } },
];

// Sliders in the editor. fmt shows the value the way a camera would.
const pct = (v) => String(Math.round(v * 100));
const signed = (v) => (Math.round(v * 100) > 0 ? '+' : '') + Math.round(v * 100);
const stops = (k) => (v) => { const x = v * k; return Math.abs(x) < 0.05 ? '0' : (x > 0 ? '+' : '−') + Math.abs(x).toFixed(1); };

export const TOOLS = [
  { key: 'strength', label: 'Strength', min: 0, max: 1, fmt: pct },
  { key: 'flash', label: 'Flash', min: 0, max: 1.6, fmt: pct },
  { key: 'drop', label: 'Background', min: 0, max: 2, fmt: pct },
  { key: 'ev', label: 'Exposure', min: -1, max: 1, fmt: stops(1.5) },
  { key: 'contrast', label: 'Contrast', min: 0, max: 0.5, fmt: (v) => pct(v * 2) },
  { key: 'warm', label: 'Warmth', min: -1, max: 1, fmt: signed },
  { key: 'vib', label: 'Colour', min: -0.6, max: 1, fmt: signed },
  { key: 'tan', label: 'Tan', min: 0, max: 1, fmt: pct },
  { key: 'shine', label: 'Shine', min: 0, max: 1.5, fmt: pct },
  { key: 'smooth', label: 'Smooth', min: 0, max: 1, fmt: pct },
  { key: 'sharp', label: 'Sharp', min: 0, max: 1, fmt: pct },
  { key: 'glow', label: 'Glow', min: 0, max: 1, fmt: pct },
  { key: 'grain', label: 'Grain', min: 0, max: 1, fmt: pct },
];

export const lookById = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];

export function lookParams(id) {
  return { ...BASE, ...lookById(id).p };
}
