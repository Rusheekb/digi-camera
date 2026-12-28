// What the finished picture should look like, on a small version of it.
//
// Two edits of one photo are compared here. The first (GRADE) keeps to the light the photo
// has and is clean, but people in the dark stay too dark and rooms too bright. The second
// (RELIGHT) works out the light of a flash from the shape of people and rooms: that is
// stronger, and wrong more often. So the first one stays, and gets from the second only what
// it lacks: light on skin that is too dark, white clothes that are really white, and depth
// behind people. Light has no small patterns: it is smoothed inside of each area, never
// across an outline, and then it cannot leave a mark.
// No DOM, no WebGL: runs in the worker and in Node.
import { clamp, mix, ramp, blur, half } from './maths.js';
import { measure, prepareCalm, settle } from './calm.js';

// Found by comparing with edited photos. Lightness in ln, radii in long sides of the picture.
const HAIR = 0.25, CLOTH = 0.5;          // how much of the additional light hair and coloured clothes get. Skin and white clothes: all of it
const TOP = -0.22, HIGH = -0.05;         // no more light on what is this bright: anything, white cloth
const NEAR = 0.03, FAR = 0.05;           // smoothing on people, behind them
const SKY = [0.4, 0.75];                 // how much of a neighbourhood has to be sky for a place to be sky
const LEAN = 0.12;                       // how much a small island goes by what is around it
const HALF = 0.5, COLOUR = [0.05, 0.11]; // skin: half way between the two colours, all the way where they differ a lot
const MORE = [0.01, 0.07];               // it gets no richer than this: in the light, in the dark
const TAN = [0.085, 0.102, 0.35];        // the richest skin in the light and in the dark, and what is left of anything above
const BRONZE = [0.012, 0.09], DEEP = [0.030, 0.045];      // arms, chest and legs are richer than a face: how much more is allowed, and how much more they get, where they are neither dark nor very bright. And how much less light there is than the two edits give, on a face and on the body (ln)
const DYE = 0.012, BLACK = 0.6;          // clothes lose colour only if it is this much; what is black loses most of it
const BRUNETTE = [0.03, 0.005], GOLD = 0.15;      // dark hair is never quite black: a little red and yellow. And how much richer light hair gets, unless it has enough colour
const RAVEN = [0.36, 0.28, 0.8];         // hair is dark if the second makes it this dark. Then it gets that much of the darkness: a veil of light on it goes
const FARTHER = 0.08, AIRY = [-0.60, -0.36];      // so much darker gets what is behind people if it is bright all over: from here, all of it. A colourful, sunny place half as much
const EVEN = [0.7, 0.35], REACH = [0.07, 0.8], MOST = 0.38;      // shadows on skin: how far they go on a face and on the body (collarbones and muscles stay), what is small and what is wide (in faces), and the limit

// Mean of v inside of the area m. A small island leans on rest, the mean of a wider area.
const within = (v, m, w, h, r, rest = null, lean = 0) => { const a = blur(v.map((x, i) => x * m[i]), w, h, r, 2), b = blur(m, w, h, r, 2); return a.map((x, i) => (x + (rest ? lean * rest[i] : 0)) / (b[i] + lean + 1e-4)); };

// The same for what is behind people. That has outlines too, and no map knows them: a phone in
// front of the sky, a head nobody has found. So each place goes only by places that are about
// as bright in the photo (L, in ln; soft classes of it, as in a bilateral grid).
const DIM = -2.4, CLASSES = 7;
function alike(v, m, L, w, h, r) {
  const n = v.length, step = -DIM / (CLASSES - 1), top = new Float32Array(n), low = new Float32Array(n), a = new Float32Array(n), b = new Float32Array(n), c = new Float32Array(n);
  for (let q = 0; q < CLASSES; q++) {
    for (let i = 0; i < n; i++) { c[i] = Math.max(0, 1 - Math.abs((clamp(L[i], DIM, 0) - DIM) / step - q)); b[i] = m[i] * c[i]; a[i] = v[i] * b[i]; }
    blur(a, w, h, r, 2, a); blur(b, w, h, r, 2, b);
    for (let i = 0; i < n; i++) { top[i] += c[i] * a[i]; low[i] += c[i] * b[i]; }
  }
  return top.map((x, i) => x / (low[i] + 1e-4));
}

/**
 * What to add to the first edit, for people and for what is behind them, each defined
 * everywhere: { on, back }, both [lightness, colour, colour] as in calm.js.
 * O: measures of the photo. first, second: what the two edits change of them. person, skin,
 * hair, sky: 0..1. face: size of the biggest face in pixels. amount: how much of a flash is wanted.
 */
export function wanted({ w, h, O, first, second, person, skin, hair, sky, face = 0, faces = [], amount = 1 }) {
  const n = w * h, long = Math.max(w, h), P = first.map((v, c) => v.map((x, i) => x + O[c][i])), d = first.map((v, c) => v.map((x, i) => second[c][i] - x));
  sky = alike(sky, person.map((x) => 1 - x), O[0], w, h, NEAR * long).map((x) => ramp(...SKY, x));      // the map of the sky is unsure along outlines. What looks like sky beside sure sky is sky
  const sure = person.map((x) => ramp(0.7, 0.98, x)), out = person.map((x, i) => (1 - ramp(0.02, 0.30, x)) * (1 - sky[i]));
  const S = sure.map((x, i) => x * skin[i]), H = sure.map((x, i) => x * hair[i] * (1 - skin[i])), C = sure.map((x, i) => x * (1 - skin[i]) * (1 - hair[i]));
  const c1 = P[1].map((x, i) => Math.hypot(x, P[2][i])), c2 = P[1].map((x, i) => Math.hypot(x + d[1][i], P[2][i] + d[2][i]));      // how colourful, in the first and in the second
  // More light, but not on what is bright already. White cloth may become as bright as white is.
  const pale = c2.map((x) => 1 - ramp(0.06, 0.14, x)), lift = (top) => d[0].map((x, i) => clamp(x, 0, Math.max(0, top(i) - P[0][i] + 0.02) * 1.5));
  const up = lift(() => TOP), white = lift((i) => mix(TOP, HIGH, pale[i])), whole = within(up, sure, w, h, 2 * NEAR * long);
  const locks = within(d[0].map((x, i) => (x < 0 ? RAVEN[2] * x * ramp(Math.log(RAVEN[0]), Math.log(RAVEN[1]), P[0][i] + x) : HAIR * up[i])), H, w, h, NEAR * long);
  const parts = [within(up, S, w, h, NEAR * long, whole, LEAN), locks, within(white.map((x, i) => x * mix(CLOTH, 1, pale[i])), C, w, h, NEAR * long)];
  const share = [S, H, C].map((m) => blur(m, w, h, 1.2, 1)), on = [0, 1, 2].map(() => new Float32Array(n)), back = [0, 1, 2].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) { let a = 0.01 * whole[i], k = 0.02; for (let q = 0; q < 3; q++) { a += share[q][i] * parts[q][i]; k += share[q][i]; } on[0][i] = a / k; }
  // Which skin belongs to a face, and which to the rest of the body.
  const bare = new Float32Array(n).fill(1);
  for (const { x, y, size } of faces) for (let j = Math.max(0, Math.floor(y - size)); j < Math.min(h, y + size); j++) for (let i = Math.max(0, Math.floor(x - size)); i < Math.min(w, x + size); i++) bare[j * w + i] = Math.min(bare[j * w + i], ramp(0.60, 0.95, Math.hypot(i + 0.5 - x, j + 0.5 - y) / size));
  // Shadows on skin that the old light has left (eyes in the sun, one side of a face) get softer: a flash next to the
  // lens throws none. Seen is what is darker than the skin around it, but has its colour: a beard is not a shadow.
  if (amount > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), r = REACH[0] * size, R = REACH[1] * size, now = P[0].map((x, i) => x + on[0][i]), near = within(now, S, w, h, r), wide = within(now, S, w, h, R), tone = within(c1, S, w, h, R);
    const real = S.map((x, i) => x * ramp(0.62, 0.86, c1[i] / (tone[i] + 1e-3))), hole = near.map((x, i) => clamp(wide[i] - x, 0, 1)), dodge = within(hole.map((x, i) => x * real[i]), S, w, h, 0.6 * r);
    for (let i = 0; i < n; i++) on[0][i] += amount * MOST * (1 - Math.exp(-mix(...EVEN, bare[i]) * dodge[i] / MOST)) * share[0][i] / (share[0][i] + share[1][i] + share[2][i] + 0.02);
  }
  // The body is a little darker and richer than the face: that is what looks tanned, and it lets the face stand out.
  if (amount > 0) for (let i = 0; i < n; i++) on[0][i] -= Math.min(amount, 1) * mix(...DEEP, bare[i]) * ramp(-0.85, -0.55, P[0][i] + on[0][i]) * share[0][i];
  // Skin: half way between the two colours; where they differ a lot, that is coloured light the first one has left there.
  // Never more colourful than in the first, but for skin that is dark in the photo: that has lost its colour.
  const [S1, S2, T1, T2] = [0, 1, 2, 3].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const k = c2[i] < c1[i] ? 1 : mix(HALF, 1, ramp(...COLOUR, Math.hypot(d[1][i], d[2][i]))), a = P[1][i] + k * d[1][i], b = P[2][i] + k * d[2][i], c = Math.hypot(a, b), l = Math.exp(P[0][i] + on[0][i]) / 2;
    // … and never orange: what is above the colour of tanned skin counts only in part. Dark skin is richer.
    const rich = mix(TAN[1], TAN[0], ramp(0.52, 0.66, 2 * l)) + BRONZE[0] * bare[i], much = c * l, calm = much > rich ? (rich + TAN[2] * (much - rich)) / l : c, most = Math.min(calm, c1[i] + mix(MORE[1], MORE[0], ramp(-1.2, -0.7, O[0][i]))), f = (c > most ? most / c : 1) * (1 + BRONZE[1] * bare[i] * ramp(0.40, 0.52, 2 * l) * (1 - ramp(0.66, 0.78, 2 * l)));
    S1[i] = a * f - P[1][i]; S2[i] = b * f - P[2][i];
    // Clothes and hair only lose colour: white cloth the light has stained, black that is a little blue or red.
    const L = Math.exp(P[0][i]), t = ramp(0, DYE, (c1[i] - c2[i]) * L / 2) * (hair[i] > 0.5 ? 1 - ramp(-1.25, -0.85, P[0][i]) : 1), x = P[1][i] + t * d[1][i], y = P[2][i] + t * d[2][i], g = 1 - BLACK * (1 - ramp(0.24, 0.36, L)) * (1 - ramp(0.025, 0.045, Math.hypot(x, y) * L / 2));
    // Hair keeps what is brown in it: only blue and green go.
    const locks = hair[i] * ramp(-0.04, 0.03, x) * ramp(-0.04, 0.03, y), dark = hair[i] * (1 - ramp(0.24, 0.40, L)), keep = mix(g, 1 + GOLD * ramp(0.34, 0.48, L) * (1 - ramp(0.09, 0.14, Math.hypot(x, y) / 2)), locks);
    T1[i] = x * keep + BRUNETTE[0] * dark - P[1][i]; T2[i] = y * keep + BRUNETTE[1] * dark - P[2][i];
  }
  const T = sure.map((x, i) => x * (1 - skin[i])), st = blur(T, w, h, 1.2, 1);
  for (const [c, s, t] of [[1, S1, T1], [2, S2, T2]]) { const v = within(s, S, w, h, 0.5 * NEAR * long), u = within(t, T, w, h, 0.2 * NEAR * long); for (let i = 0; i < n; i++) on[c][i] = (v[i] * share[0][i] + u[i] * st[i]) / (share[0][i] + st[i] + 0.02); }
  // Behind people: less light where the second one has less. Skies stay as they are.
  const less = alike(d[0].map((x) => Math.min(x, 0)), out, O[0], w, h, FAR * long);
  let all = 1, level = 0, tint = 0, open = 1, cloud = 0; for (let i = 0; i < n; i++) { const k = 1 - ramp(0.02, 0.30, person[i]), q = k * sky[i]; all += k; level += k * P[0][i]; tint += k * c1[i]; open += q; cloud += q * ramp(0.12, 0.05, c1[i]); }
  const farther = amount * FARTHER * ramp(...AIRY, level / all) * mix(1, 0.5, ramp(0.045, 0.065, tint / all));
  for (let i = 0; i < n; i++) {
    const dim = farther * mix(0.4, 1, ramp(-1.4, -0.6, P[0][i])) * (1 - 0.6 * ramp(-0.10, 0, P[0][i])) * mix(1, 0.6, sky[i] * cloud / open), rich = Math.exp(dim) - 1;      // white stays nearly white, and so does a cloudy sky
    back[0][i] = less[i] * (1 - sky[i]) - dim; back[1][i] = rich * P[1][i]; back[2][i] = rich * P[2][i];      // darker, not duller: it keeps its colour
  }
  return { on, back };
}

const packed = (maps, n) => { const out = new Float32Array(n * 4); maps.forEach((v, c) => { for (let i = 0; i < n; i++) out[i * 4 + c] = v[i]; }); return half(out); };

let known = null;            // what was found out about the last photo
/**
 * The sums for settle() in engine.js. photo, first, second: buffers with small versions of
 * the photo and of both edits, RGBA, the person in the alpha of the first. parts: what is a
 * person, skin, hair, sky, as one more picture. Without second and parts only borders in the
 * light are looked for. of: which photo it is, so that another edit of it is quicker. faces:
 * x, y, size in pixels; span: the size of the biggest. amount: see above.
 * Gives { on, back } as half floats, four per pixel, for textures.
 */
export function correction({ photo, first, second = null, parts = null, w, h, of, faces, span, amount }) {
  const n = w * h, one = new Uint8Array(first), four = parts && new Uint8Array(parts), part = (px, c) => Float32Array.from({ length: n }, (_, i) => px[i * 4 + c] / 255), key = `${of} ${!!parts}`;
  const [person, skin, hair, sky] = four ? [0, 1, 2, 3].map((c) => part(four, c)) : [part(one, 3)];
  if (known?.key !== key) known = { key, photo: prepareCalm(new Uint8Array(photo), w, h, person) };
  const { O } = known.photo, changes = (px) => measure(px, n).map((v, c) => { const o = O[c]; for (let i = 0; i < n; i++) v[i] -= o[i]; return v; }), edit = changes(one);
  if (!four) { const still = packed(settle(known.photo, edit, faces), n); return { on: still, back: still.slice() }; }
  const { on, back } = wanted({ w, h, O, first: edit, second: changes(new Uint8Array(second)), person, skin, hair, sky, face: span, faces, amount });
  const still = settle(known.photo, edit.map((v, c) => v.map((x, i) => x + mix(back[c][i], on[c][i], person[i]))), faces);
  for (const maps of [on, back]) maps.forEach((v, c) => { for (let i = 0; i < n; i++) v[i] += still[c][i]; });
  return { on: packed(on, n), back: packed(back, n) };
}
