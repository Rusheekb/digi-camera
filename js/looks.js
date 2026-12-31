// Looks = named parameter sets for the render engine. What each one aims at,
// and the measurements behind the numbers, is in docs/RESEARCH.md.

export const BASE = {
  strength: 0.8,   // scales the whole edit; most people keep such filters at 47 to 80%
  flash: 1,        // light on people (1: as much as they need, see edit.js; more: a flash)
  drop: 1,         // how far what is behind them steps back (1: as usual for this kind of scene; 2: into the dark)
  ev: 0,           // overall exposure
  evLook: 0,       // ... and what a look adds of its own
  wb: 1,           // how much of a colour cast is removed (1: as usual for this kind of light)
  dusk: 0,         // richer evening skies
  warm: 0,         // manual warmth
  tan: 0.5,        // depth of skin colour
  shine: 0.5,      // what shines on skin (0.5: as it is)
  smooth: 0.35,    // skin smoothing
  clean: 0.5,      // noise and compression clean-up away from the subject
  contrast: 0.18,  // 0.18: what the photo lacks
  punch: 1,        // automatic black and white points
  vib: 0.10,
  deep: 1,         // deeper skies and greens
  clarity: 0.24,   // local contrast away from skin
  sharp: 0.35,
  glow: 0,         // soft bloom
  grain: 0,
};

export const LOOKS = [
  { id: 'g7x', name: 'G7X', hint: 'Looks at the light in your photo and gives it what it lacks', p: {} },
  { id: 'night', name: 'Night', hint: 'More light on you, the background falls into the dark',
    p: { flash: 1.25, drop: 1.6, contrast: 0.24, shine: 0.65 } },
  { id: 'sunset', name: 'Sunset', hint: 'Evening light stays warm, the sky gets richer',
    p: { wb: 0.45, drop: 1.25, dusk: 0.35, vib: 0.30, deep: 1.5, tan: 0.6, contrast: 0.22 } },
  { id: 'day', name: 'Day', hint: 'Brighter and fresher, with clear colours',
    p: { evLook: 0.13, drop: 0.5, vib: 0.30, deep: 1.5, clarity: 0.30 } },
  { id: 'soft', name: 'Soft', hint: 'Glowing skin, gentle contrast, a little bloom',
    p: { evLook: 0.06, drop: 0.6, glow: 0.7, smooth: 0.65, contrast: 0.12, clarity: 0.08, sharp: 0.2, shine: 0.4, tan: 0.45 } },
  { id: 'clean', name: 'Clean', hint: 'Colours and contrast, no extra light on people',
    p: { flash: 0, drop: 0, smooth: 0.2 } },
];

// Sliders in the editor. fmt shows the value the way a camera would.
const pct = (v) => String(Math.round(v * 100));
const signed = (v) => (Math.round(v * 100) > 0 ? '+' : '') + Math.round(v * 100);
const stops = (k) => (v) => { const x = v * k; return Math.abs(x) < 0.05 ? '0' : (x > 0 ? '+' : '−') + Math.abs(x).toFixed(1); };

export const TOOLS = [
  { key: 'strength', label: 'Strength', min: 0, max: 1, fmt: pct },
  { key: 'flash', label: 'Light', min: 0, max: 1.6, fmt: pct },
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
