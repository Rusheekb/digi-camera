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
import { clamp, mix, ramp, blur, half, resized } from './maths.js';
import { measure, prepareCalm, settle } from './calm.js';

// Found by comparing with edited photos. Lightness in ln, radii in long sides of the picture.
const HAIR = 0.25, CLOTH = 0.5;          // how much of the additional light hair and coloured clothes get. Skin and white clothes: all of it
const TOP = -0.22, HIGH = -0.05;         // no more light on what is this bright: anything, white cloth
const NEAR = 0.03, FAR = 0.05;           // smoothing on people, behind them
const SKY = [0.4, 0.75];                 // how much of a neighbourhood has to be sky for a place to be sky
const LEAN = 0.12;                       // how much a small island goes by what is around it
const HALF = 0.5, COLOUR = [0.05, 0.11]; // skin: half way between the two colours, all the way where they differ a lot
const MORE = [0.01, 0.07];               // it gets no richer than this: in the light, in the dark
const TAN = [0.085, 0.098, 0.35];        // the richest skin in the light and in the dark, and what is left of anything above
const BRONZE = [0.012, [0.09, 0.04]], DEEP = [[0.040, 0.055], [0.030, 0.045]];      // arms, chest and legs are richer than a face: how much more is allowed, and how much more they get (in good light, in the dark), where they are neither dark nor very bright. And how much less light there is than the two edits give, on a face and on the body (ln), in good light and in the dark
const DYE = 0.012, BLACK = 0.6, VIVID = 0.15;          // clothes lose colour only if it is this much; what is black loses most of it, and what is coloured gets a little richer
const BRUNETTE = [0.03, 0.005], GOLD = 0.15;      // dark hair is never quite black: a little red and yellow. And how much richer light hair gets, unless it has enough colour
const RAVEN = [0.36, 0.28, 0.8];         // hair is dark if the second makes it this dark. Then it gets that much of the darkness: a veil of light on it goes
const FARTHER = [0.08, 0.08], AIRY = [[-0.60, -0.36], [-0.95, -0.55]];      // so much darker gets what is behind people if it is bright all over: from here, all of it. A colourful, sunny place half as much
const REAR = [0.8, 0.15, 0.40];          // people in the dark: so much of the darkness behind them goes again, from that much dusk on, and all of it
const BLUER = [0.07, 0.24];               // an edit that darkens a blue sky or sea makes it bluer: so much of that colour goes, in good light and in the dark
const BLONDE = [-0.15, 0.10], LIT = 0.75;      // hair about as bright as the skin next to it (ln) is light hair. A flash lights it like the skin, and shows its colour the same way: how much of that
const FRESH = [[0.38, 0.70], 0.42];      // lips, cheeks and nose are redder, other places yellower than a face as a whole: a living face shows that. So much more of it
const BLOOD = [0.28, 0.7];               // what is redder than the face by that much is also yellower, by this share of it: cold light makes lips mauve. How much of what lacks they get; lipstick that is really purple stays
const COLD = [0.15, 0.45], CHILL = 0.06;      // skin that is less red or less yellow than the skin around it shows the light of the sky, in patches: how much of that goes, in good light and in the dark, and at most
const SHEEN = [0.65, 0.6, 0.7];           // how much of a wrong hue goes on skin that shines or lies in a deep shadow; the palest that a shine may be, as a share of the colour around it, and how much of what lacks it gets
const FLASH = 4;                         // how fast the colour of the old light goes where light is added: see wanted()
const HUES = [0.25, 0.45];               // a shine may be this much redder, or yellower, than the skin around it (tangent)
const EYES = [0.015, 0.05];              // eyes and teeth get no redder and no yellower than this with the skin around them: nearly neutral
const BROW = 0.85;                       // eyebrows get at least so much of the light, and of the colour, of the skin around them
const TRAITS = [0.07, 1.08, 1.5, 1.7];   // eyes, brows, lips: what is smaller than that share of the face is at least so much darker than what is around it as in the photo, times this (good light, dark), and at most times that
const OWN = [0.10, 0.65, 1.1];           // the shades of a face that are smaller than that share of it: so much of what the light has changed about them goes, in the dark, and how strong they are then against the photo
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

// How the light of a flash next to the lens lies on skin. Fitted to what the apps did to 63 photos, for photos in good light
// and in the dark: how much stays of the light the two edits have moved around; how much counts what the network says is
// missing (lackOf in shape.js), and how much a place looks into the lens; how much darker it gets at an outline; and how
// much of the photo's own light goes: small bright spots, small shades (muscles and collarbones stay), what is as large
// as a cheek, what is as large as a head.
export const RECIPE = { face: [[0.35, 0.30, 0.12, 0.10, 0, 0, 0, 0], [0.45, 0.25, 0.15, 0.10, 0.25, 0, 0.15, 0.30]], body: [[0.35, 0.30, 0.12, 0.10, 0.22, 0.05, 0.10, 0], [0.31, 0.35, 0.10, 0.12, 0.50, 0.12, 0.22, 0.36]] };
const SAME = 0.9;                        // how much of the light that skin had it has afterwards: see mould()
const LINE = [0.05, 0.02];                // light from behind draws a line around skin, that wide (in face sizes). How much brighter than the skin beside it it may be
const RIM = 0.12;                        // an outline: within so many face sizes
// How far the darkest and the lightest twentieth of skin are from its median, in lightness: [usual in photos, in the edit, how much of the difference stays]
export const SPAN = { face: [[-0.176, -0.175, 0.57], [0.140, 0.107, 0.49], [-0.205, -0.198, 0.63], [0.096, 0.107, 0.79]], body: [[-0.150, -0.165, 0.45], [0.146, 0.150, 0.65], [-0.168, -0.163, 0.85], [0.103, 0.120, 0.90]] };      // the first two for dark photos

const FLESH = [0.045, 0.03], WARM = [0.70, 0.080, 0.115];      // how much redder and yellower skin gets where it is darker. The least yellow (hue, in radians) and the palest skin may be, as a whole: in good light, where pale skin is just pale, and in the dark

// A coarse map v, along the edges of the light L inside of m: in every place a straight line through what is around it. e: what is a small difference in L.
function along(v, L, m, w, h, r, e = 0.004, least = -0.8, most = 0.5) {
  const b = blur(m, w, h, r, 2), at = (f) => blur(m.map((x, i) => x * f(i)), w, h, r, 2).map((x, i) => x / (b[i] + 1e-4)), l = at((i) => L[i]), g = at((i) => v[i]), ll = at((i) => L[i] * L[i]), lg = at((i) => L[i] * v[i]);
  const a = lg.map((x, i) => clamp((x - l[i] * g[i]) / (Math.max(ll[i] - l[i] * l[i], 0) + e), least, most)), c = a.map((x, i) => g[i] - x * l[i]), A = at((i) => a[i]), C = at((i) => c[i]);
  return A.map((x, i) => x * L[i] + C[i]);
}

/** now: ln of the lightness, O: that of the photo, S: skin, bare: which of it is body, facing, lack: maps as in wanted(). Gives what has to be added to now. */
function mould(now, O, S, bare, person, { facing, lack }, w, h, size, dusk, amount) {
  const n = w * h, add = new Float32Array(n), soft = (v, r) => within(v, S, w, h, Math.max(1, r * size));
  const less = (a, b) => a.map((x, i) => x - b[i]), local = (v, r, R = 1.6) => { const a = soft(v, r); return less(a, soft(a, R)); };      // how far a place is from the skin about it
  const lit = (v, r, R) => { const a = along(v, O, S, w, h, Math.max(2, r * size)); return less(a, soft(a, R)); };
  const own = lit(less(now, O), 0.12, 1.6), miss = lack ? lit(lack, 0.10, 4) : own, turn = facing ? local(facing, 0.04) : add, rim = blur(person, w, h, Math.max(1, RIM * size), 2);
  // The light of the photo, taken apart by size. A shadow with a hard edge is one thing: it stays in one piece, or a line would be left where it ends.
  const [b, c] = [[0.12, 0.004], [0.5, 0.012]].map(([r, e]) => along(O, O, S, w, h, Math.max(2, r * size), e, 0, 1)), small = less(soft(O, 0.03), b), middle = less(b, c), wide = less(c, soft(O, 1.6));
  const [k0, k1, k2, k3, k4, k5, k6, k7] = RECIPE.face[0].map((_, q) => bare.map((x) => mix(mix(RECIPE.face[0][q], RECIPE.face[1][q], dusk), mix(RECIPE.body[0][q], RECIPE.body[1][q], dusk), x)));
  for (let i = 0; i < n; i++) add[i] = (k0[i] - 1) * own[i] + k1[i] * clamp(miss[i], -0.5, 0.5) + k2[i] * turn[i] - k3[i] * clamp(2 * (1 - rim[i]), 0, 1) - (small[i] > 0 ? k4[i] : k5[i]) * small[i] - k6[i] * middle[i] - k7[i] * wide[i];
  const base = soft(now.map((x, i) => x + add[i]), 0.02).map(Math.exp), more = new Float32Array(n), sum = new Float32Array(n).fill(1e-3);
  for (const [part, of] of [['face', (i) => 1 - bare[i]], ['body', (i) => bare[i]]]) {
    const v = []; for (let i = 0; i < n; i++) if (S[i] * of(i) > 0.8) v.push(base[i]);
    if (v.length < 60) continue;
    v.sort((a, b) => a - b); const mid = v[v.length >> 1], low = v[Math.floor(0.05 * v.length)] - mid, high = v[Math.floor(0.95 * v.length)] - mid, aim = (x, [u, m, k]) => m + k * (x - u), [a, b, c, d] = SPAN[part];
    const s = clamp(Math.min(mix(aim(low, c), aim(low, a), dusk), -0.05) / Math.min(low, -1e-3), 0.5, 1.4), t = clamp(Math.max(mix(aim(high, d), aim(high, b), dusk), 0.03) / Math.max(high, 1e-3), 0.5, 1.4);
    for (let i = 0; i < n; i++) { const k = S[i] * of(i); if (k < 0.01) continue; const x = base[i] - mid, y = x < low ? low * s + x - low : x < 0 ? x * s : x < high ? x * t : high * t + (x - high) * Math.min(1, t); more[i] += k * Math.log(Math.max(mid + y, 0.05) / Math.max(base[i], 0.05)); sum[i] += k; }
  }
  for (let i = 0; i < n; i++) add[i] += more[i] / sum[i];
  // It is the same light, only spread in another way: what bright places lose goes to the others.
  const level = [(x) => 1 - x, (x) => x].map((of) => { let a = 1e-3, b = 1e-3; for (let i = 0; i < n; i++) { const k = S[i] * of(bare[i]); if (k > 0.5) { a += k * Math.exp(3 * now[i]); b += k * Math.exp(3 * (now[i] + add[i])); } } return clamp(SAME * Math.log(a / b) / 3, -0.05, 0.16); });
  for (let i = 0; i < n; i++) add[i] = amount * (add[i] + mix(level[0], level[1], bare[i]));
  return add;
}

/**
 * What to add to the first edit, for people and for what is behind them, each defined
 * everywhere: { on, back }, both [lightness, colour, colour] as in calm.js.
 * O: measures of the photo. first, second: what the two edits change of them. was: the person as the first one saw them. person, skin,
 * hair, sky: 0..1. facing: how much each place looks into the lens. glints: eyes, open mouths. brows: eyebrows. traits: eyes, brows and lips. lack: how much light it lacks (ln). face: size of the biggest face in pixels. dusk: 1 if
 * people were in the shade or in the dark, 0 in good light. amount: how much of a flash is wanted. rear: 0 if what is behind people is meant to get dark.
 */
export function wanted({ w, h, O, first, second, person, was = null, skin, hair, sky, facing = null, glints = null, brows = null, traits = null, lack = null, face = 0, faces = [], dusk = 0, amount = 1, rear = 1 }) {
  const n = w * h, long = Math.max(w, h), P = first.map((v, c) => v.map((x, i) => x + O[c][i])), d = first.map((v, c) => v.map((x, i) => second[c][i] - x));
  sky = alike(sky, person.map((x) => 1 - x), O[0], w, h, NEAR * long).map((x) => ramp(...SKY, x));      // the map of the sky is unsure along outlines. What looks like sky beside sure sky is sky
  const sure = person.map((x) => ramp(0.7, 0.98, x)), out = person.map((x, i) => (1 - ramp(0.02, 0.30, x)) * (1 - sky[i]));
  const S = sure.map((x, i) => x * skin[i]), H = sure.map((x, i) => x * hair[i] * (1 - skin[i])), C = sure.map((x, i) => x * (1 - skin[i]) * (1 - hair[i]));
  const c1 = P[1].map((x, i) => Math.hypot(x, P[2][i])), c2 = P[1].map((x, i) => Math.hypot(x + d[1][i], P[2][i] + d[2][i]));      // how colourful, in the first and in the second
  // More light, but not on what is bright already. White cloth may become as bright as white is.
  const pale = c2.map((x) => 1 - ramp(0.06, 0.14, x)), lift = (top) => d[0].map((x, i) => clamp(x, 0, Math.max(0, top(i) - P[0][i] + 0.02) * 1.5));
  const up = lift(() => TOP), white = lift((i) => mix(TOP, HIGH, pale[i])), whole = within(up, sure, w, h, 2 * NEAR * long);
  const locks = within(d[0].map((x, i) => (x < 0 ? RAVEN[2] * x * ramp(Math.log(RAVEN[0]), Math.log(RAVEN[1]), P[0][i] + x) : HAIR * up[i])), H, w, h, NEAR * long);
  const middle = (v, m, min = 40) => { const l = []; for (let i = 0; i < n; i += 2) if (m[i] > 0.8) l.push(v[i]); return l.length > min ? l.sort((a, b) => a - b)[l.length >> 1] : null; }, fleshL = middle(O[0], S), hairL = middle(O[0], H), blonde = fleshL !== null && hairL !== null ? dusk * ramp(...BLONDE, hairL - fleshL) : 0;
  if (blonde) for (let i = 0; i < n; i++) if (locks[i] > 0) locks[i] *= mix(1, LIT / HAIR, blonde);
  const parts = [within(up, S, w, h, NEAR * long, whole, LEAN), locks, within(white.map((x, i) => x * mix(CLOTH, 1, pale[i])), C, w, h, NEAR * long)];
  const usual = middle(c1, S, 0) ?? 0, share = [S, H, C].map((m) => blur(m, w, h, 1.2, 1)), on = [0, 1, 2].map(() => new Float32Array(n)), back = [0, 1, 2].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) { let a = 0.01 * whole[i], k = 0.02; for (let q = 0; q < 3; q++) { a += share[q][i] * parts[q][i]; k += share[q][i]; } on[0][i] = a / k; }
  const bright = glints ? blur(glints, w, h, 1, 1) : new Float32Array(n);      // teeth and eyes: no darker, no other colour
  const before = on[0].slice();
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
  if (amount > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), add = mould(P[0].map((x, i) => x + on[0][i]), O[0], S, bare, person, { facing, lack }, w, h, size, dusk, Math.min(amount, 1)), tone = within(c1, S, w, h, REACH[1] * size), real = blur(bare.map((x, i) => mix(1, ramp(0.52, 0.74, c1[i] / (Math.max(tone[i], 0.8 * usual) + 1e-3)), x)), w, h, 1, 1);      // a cream top is not skin
    for (let i = 0; i < n; i++) on[0][i] += Math.max(add[i], add[i] * (1 - bright[i])) * real[i] * share[0][i] / (share[0][i] + share[1][i] + share[2][i] + 0.02);
  }
  // The body is a little darker and richer than the face: that is what looks tanned, and it lets the face stand out.
  if (amount > 0) for (let i = 0; i < n; i++) on[0][i] -= Math.min(amount, 1) * mix(mix(DEEP[0][0], DEEP[1][0], dusk), mix(DEEP[0][1], DEEP[1][1], dusk), bare[i]) * ramp(-0.85, -0.55, P[0][i] + on[0][i]) * share[0][i];
  // A face has fine shades of its own: the sides of the nose, cheeks, lids. Light that is spread anew wipes them out, and with much of it the face looks like a mask. So they come back as the photo has them.
  if (amount > 0 && dusk > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), r = Math.max(1, OWN[0] * size), F = S.map((x, i) => x * (1 - bare[i])), now = P[0].map((x, i) => x + on[0][i]), [a, b] = [O[0], now].map((v) => within(v, F, w, h, r)), inner = blur(F, w, h, Math.max(1, 0.03 * size), 2);
    for (let i = 0; i < n; i++) if (F[i] > 0.01) on[0][i] += Math.min(amount, 1) * dusk * OWN[1] * F[i] * ramp(0.5, 0.95, inner[i]) * clamp(OWN[2] * (O[0][i] - a[i]) - (now[i] - b[i]), -0.3, 0.3);
  }
  // Eyebrows are hair to the maps now and then, and hair stays dark. In a face that looks painted: they get the light of the skin around them.
  if (brows && amount > 0) {
    const gain = P[0].map((x, i) => x + on[0][i] - O[0][i]), about = within(gain, S.map((x, i) => x * (1 - brows[i])), w, h, 0.25 * clamp(face || 0.16 * long, 0.05 * long, 0.5 * long));
    for (let i = 0; i < n; i++) if (brows[i] > 0) on[0][i] += brows[i] * sure[i] * Math.max(BROW * about[i] - gain[i], 0);
  }
  // What a face is known by keeps its detail: light spread over it would leave a veil on eyes and lips.
  if (traits && amount > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), now = P[0].map((x, i) => x + on[0][i]), [a, b] = [O[0], now].map((v) => within(v, sure, w, h, Math.max(1, TRAITS[0] * size))), m = blur(traits, w, h, 1, 1);
    for (let i = 0; i < n; i++) if (m[i] > 0.01) { const old = O[0][i] - a[i], own = now[i] - b[i], least = old > 0 ? 1 : mix(TRAITS[1], TRAITS[2], dusk); on[0][i] += Math.min(amount, 1) * m[i] * sure[i] * (clamp(own, Math.min(least * old, TRAITS[3] * old), Math.max(least * old, TRAITS[3] * old)) - own); }
  }
  // Skin: half way between the two colours; where they differ a lot, that is coloured light the first one has left there.
  // Never more colourful than in the first, but for skin that is dark in the photo: that has lost its colour.
  const [S1, S2, T1, T2] = [0, 1, 2, 3].map(() => new Float32Array(n));
  for (let i = 0; i < n; i++) {
    const k = c2[i] < c1[i] ? 1 : mix(HALF, 1, ramp(...COLOUR, Math.hypot(d[1][i], d[2][i]))), a = P[1][i] + k * d[1][i], b = P[2][i] + k * d[2][i], c = Math.hypot(a, b), l = Math.exp(P[0][i] + on[0][i]) / 2;
    // … and never orange: what is above the colour of tanned skin counts only in part. Dark skin is richer.
    const rich = mix(TAN[1], TAN[0], ramp(0.52, 0.66, 2 * l)) + BRONZE[0] * bare[i], much = c * l, calm = much > rich ? (rich + TAN[2] * (much - rich)) / l : c, most = Math.min(calm, c1[i] + mix(MORE[1], MORE[0], ramp(-1.2, -0.7, O[0][i]))), f = (c > most ? most / c : 1) * (1 + mix(...BRONZE[1], dusk) * bare[i] * ramp(0.40, 0.52, 2 * l) * (1 - ramp(0.66, 0.78, 2 * l)));
    S1[i] = a * f - P[1][i]; S2[i] = b * f - P[2][i];
    // Clothes and hair only lose colour: white cloth the light has stained, black that is a little blue or red.
    const L = Math.exp(P[0][i]), t = ramp(0, DYE, (c1[i] - c2[i]) * L / 2) * (hair[i] > 0.5 ? 1 - ramp(-1.25, -0.85, P[0][i]) : 1), x = P[1][i] + t * d[1][i], y = P[2][i] + t * d[2][i], g = 1 - BLACK * (1 - ramp(0.24, 0.36, L)) * (1 - ramp(0.025, 0.045, Math.hypot(x, y) * L / 2)) + VIVID * Math.min(amount, 1) * ramp(0.10, 0.18, Math.hypot(x, y)) * (1 - ramp(0.32, 0.50, Math.hypot(x, y))) * ramp(0.20, 0.34, L);
    // Hair keeps what is brown in it: only blue and green go.
    const locks = hair[i] * ramp(-0.04, 0.03, x) * ramp(-0.04, 0.03, y), dark = hair[i] * (1 - ramp(0.24, 0.40, L)), keep = mix(g, 1 + GOLD * ramp(0.34, 0.48, L) * (1 - ramp(0.09, 0.14, Math.hypot(x, y) / 2)), locks);
    T1[i] = x * keep + BRUNETTE[0] * dark - P[1][i]; T2[i] = y * keep + BRUNETTE[1] * dark - P[2][i];
  }
  // Light and colour go together on skin: shadows are rich, what shines is pale. In the dark photos lose that. And skin in
  // cold light is grey or pink: a flash shows what colour it has.
  if (amount > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), now = P[0].map((x, i) => x + on[0][i]), about = within(now, S, w, h, 0.3 * size), k = Math.min(amount, 1), all = [[], []];
    for (let i = 0; i < n; i += 2) if (S[i] > 0.8) { all[0].push(P[1][i] + S1[i]); all[1].push(P[2][i] + S2[i]); }
    if (all[0].length > 40) {
      const [a, b] = all.map((v) => v.sort((p, q) => p - q)[v.length >> 1]), c = Math.hypot(a, b) / 2, hue = Math.atan2(b, a), to = hue < WARM[0] ? mix(WARM[0], hue, 0.3) : hue, least = mix(WARM[1], WARM[2], dusk), much = c < least ? mix(least, c, 0.4) : c;
      const x = 2 * much * Math.cos(to) - a, y = 2 * much * Math.sin(to) - b;
      for (let i = 0; i < n; i++) { const t = clamp(now[i] - about[i], -0.4, 0.4) * dusk; S1[i] += k * (x - 2 * FLESH[0] * t); S2[i] += k * (y - 2 * FLESH[1] * t); }
    }
  }
  if (blonde) {      // the light had a colour, on hair as on skin
    const to = [S1, S2].map((v, c) => middle(v.map((x, i) => P[c + 1][i] + x - O[c + 1][i]), S));
    for (let i = 0; i < n; i++) if (H[i] > 0.05) { const k = blonde * H[i]; T1[i] = mix(T1[i], Math.max(T1[i], O[1][i] + LIT * to[0] - P[1][i]), k); T2[i] = mix(T2[i], Math.max(T2[i], O[2][i] + LIT * to[1] - P[2][i]), k); }
  }
  const T = sure.map((x, i) => x * (1 - skin[i])), st = blur(T, w, h, 1.2, 1);
  for (const [c, s, t] of [[1, S1, T1], [2, S2, T2]]) { const v = within(s, S, w, h, 0.5 * NEAR * long), u = within(t, T, w, h, 0.2 * NEAR * long); for (let i = 0; i < n; i++) on[c][i] = (v[i] * share[0][i] + u[i] * st[i]) / (share[0][i] + st[i] + 0.02); }
  if (amount > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), F = sure.map((x, i) => x * (1 - hair[i]) * (1 - bare[i])), k = Math.min(amount, 1);
    const much = P[1].map((x, i) => Math.hypot(x + on[1][i], P[2][i] + on[2][i])), tone = within(much, S, w, h, REACH[1] * size), flesh = S.map((x, i) => x * (1 - bright[i]) * mix(1, ramp(0.28, 0.45, much[i] / (tone[i] + 1e-3)), bare[i]));
    // What shines on skin has the colour of the skin, not that of the sky or a window; and red light in a deep shadow goes with the shadow.
    const [U, V] = [1, 2].map((c) => within(P[c].map((x, i) => x + on[c][i]), S, w, h, 1.2 * size)), l = P[0].map((x, i) => x + on[0][i]), wide = within(l, S, w, h, REACH[1] * size), near = within(l, S, w, h, REACH[0] * size), hue = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) if (flesh[i] > 0.01) {
      const a = P[1][i] + on[1][i], b = P[2][i] + on[2][i], len = Math.hypot(U[i], V[i]) + 1e-4, u = U[i] / len, v = V[i] / len, p = a * u + b * v, q = b * u - a * v, most = Math.max(p, 0.5 * len), far = q - clamp(q, -HUES[0] * most, HUES[1] * most), t = k * flesh[i];
      const pale = t * SHEEN[0] * ramp(0, 0.05, U[i] - a), shade = t * SHEEN[0] * ramp(-0.22, -0.5, near[i] - wide[i]) * ramp(0, 0.04, a - U[i]), P1 = mix(p + t * SHEEN[2] * Math.max(SHEEN[1] * len - p, 0), len, shade), Q1 = q - far * pale - (q - far) * shade * (1 - pale);
      hue[0][i] = P1 * u - Q1 * v - a; hue[1][i] = P1 * v + Q1 * u - b;
    }
    hue.forEach((x, c) => { blur(x, w, h, 1, 1).forEach((y, i) => { on[c + 1][i] += y; }); });
    // The light that was added there is white. It shows the colour that this skin has elsewhere.
    const gain = on[0].map((x, i) => x - before[i]), least = within(gain, S, w, h, 1.2 * size), white = gain.map((x, i) => k * flesh[i] * (1 - Math.exp(-FLASH * Math.max(x - least[i], 0))));
    for (const c of [1, 2]) { const now = P[c].map((x, i) => x + on[c][i]), usual = within(now, S, w, h, 1.2 * size), here = within(now, S, w, h, 0.07 * size); for (let i = 0; i < n; i++) on[c][i] += white[i] * (usual[i] - here[i]); }
    let red = null; for (const c of [1, 2]) {
      const now = P[c].map((x, i) => x + on[c][i]), usual = within(now, S, w, h, 1.2 * size), warmer = blur(now.map((x, i) => k * mix(...COLD, dusk) * flesh[i] * clamp(usual[i] - x, 0, CHILL)), w, h, 1, 1);
      for (let i = 0; i < n; i++) { on[c][i] += warmer[i]; now[i] += warmer[i]; }
      if (!faces.length) continue;
      const about = within(now, F, w, h, 0.35 * size).map((x, i) => Math.max(x, usual[i])); if (c === 1) red = now.map((x, i) => Math.max(x - about[i], 0));      // beside a shine that is blue from the sky, all skin is redder than what is around it: that is no blush
      const more = blur(now.map((x, i) => { const d = Math.max(x - about[i], 0), blue = c === 2 ? BLOOD[0] * red[i] - (x - about[i]) : 0; return k * F[i] * BLOOD[1] * Math.max(blue, 0) * (1 - ramp(0.05, 0.11, blue)) * ramp(0.02, 0.06, red[i]) + k * F[i] * (1 - white[i]) * d * (c === 1 ? mix(...FRESH[0], dusk) * (1 - 0.7 * (1 - dusk) * ramp(0.05, 0.13, d)) : FRESH[1]); }), w, h, 1, 1);
      for (let i = 0; i < n; i++) on[c][i] += more[i];
    }
  }
  if (glints && amount > 0) for (const c of [1, 2]) {      // Light that is taken out of the skin goes from the eyes and teeth in it as well: at dusk they would turn blue
    const moved = P[c].map((x, i) => x + on[c][i] - O[c][i]), about = within(moved, S.map((x, i) => x * (1 - bright[i])), w, h, 0.25 * clamp(face || 0.16 * long, 0.05 * long, 0.5 * long));
    for (let i = 0; i < n; i++) if (bright[i] > 0.01) on[c][i] += Math.min(amount, 1) * bright[i] * sure[i] * clamp(Math.min(about[i] - moved[i], EYES[c - 1] - O[c][i] - moved[i]), 0, 0.2);
  }
  if (brows && amount > 0) for (const c of [1, 2]) {      // and they have about the colour of the skin
    const now = P[c].map((x, i) => x + on[c][i]), about = within(now, S.map((x, i) => x * (1 - brows[i])), w, h, 0.25 * clamp(face || 0.16 * long, 0.05 * long, 0.5 * long));
    for (let i = 0; i < n; i++) if (brows[i] > 0) on[c][i] += brows[i] * sure[i] * Math.max(BROW * about[i] - now[i], 0);
  }
  // Behind people: less light where the second one has less. Skies stay as they are.
  const less = alike(d[0].map((x) => Math.min(x, 0)), out, O[0], w, h, FAR * long);
  let all = 1, level = 0, tint = 0, open = 1, cloud = 0; for (let i = 0; i < n; i++) { const k = 1 - ramp(0.02, 0.30, person[i]), q = k * sky[i]; all += k; level += k * P[0][i]; tint += k * c1[i]; open += q; cloud += q * ramp(0.12, 0.05, c1[i]); }
  const farther = amount * mix(FARTHER[0] * ramp(...AIRY[0], level / all) * mix(1, 0.5, ramp(0.045, 0.065, tint / all)), FARTHER[1] * ramp(...AIRY[1], level / all), dusk);
  for (let i = 0; i < n; i++) {
    const dim = farther * mix(0.4, 1, ramp(-1.4, -0.6, P[0][i])) * (1 - 0.6 * ramp(-0.10, 0, P[0][i])) * mix(1, 0.6, (1 - dusk) * sky[i] * cloud / open), rich = Math.exp(dim) - 1;      // white stays nearly white, and so does a cloudy sky
    const gone = was ? ramp(0.25, 0.60, was[i] - person[i]) : 0;      // a gap between an arm and the body, or a chair: the first edit took it for a person and has lit it
    const a = P[1][i] + gone * d[1][i], b = P[2][i] + gone * d[2][i], c = Math.hypot(a, b), fewer = Math.min(amount, 1) * mix(...BLUER, dusk) * ramp(0.3, 0.8, -b / (c + 1e-3)) * ramp(0.06, 0.16, c);
    back[0][i] = mix(less[i] * (1 - sky[i]), d[0][i], gone) - dim; back[1][i] = a * (1 + rich - fewer) - P[1][i]; back[2][i] = b * (1 + rich - fewer) - P[2][i];      // darker, not duller: it keeps its colour
  }
  // For somebody in the dark the camera opens up, and the flash does the rest: what is behind stays about as bright as it was. In good light it gets darker.
  const keep = REAR[0] * ramp(REAR[1], REAR[2], dusk) * rear * Math.min(amount, 1);
  if (keep > 0) {
    const lost = alike(first[0].map((x, i) => x + back[0][i]), person.map((x) => 1 - ramp(0.02, 0.30, x)), O[0], w, h, FAR * long);
    for (let i = 0; i < n; i++) back[0][i] -= keep * mix(0.5, 1, ramp(-1.8, -1.0, O[0][i])) * Math.min(lost[i], 0);
  }
  if (amount > 0 && dusk > 0) {
    const size = clamp(face || 0.16 * long, 0.05 * long, 0.5 * long), k = dusk * Math.min(amount, 1);
    // Light from behind draws a line around skin, and with more light it gets white. A flash shows none: it becomes like the skin beside it.
    const r = Math.max(1.5, LINE[0] * size), deep = blur(person, w, h, r, 2).map((x) => ramp(0.88, 0.98, x)), core = S.map((x, i) => x * deep[i]), near = blur(core, w, h, 2.2 * r, 2), others = blur(sure.map((x, i) => x - S[i]), w, h, 1.5 * r, 2), all = blur(S, w, h, 1.5 * r, 2);
    const now = P.map((v, c) => v.map((x, i) => x + on[c][i])), inner = now.map((v) => within(v, core, w, h, 2.2 * r));
    for (let i = 0; i < n; i++) {
      const m = k * (1 - deep[i]) * ramp(0.1, 0.5, person[i]) * ramp(0.02, 0.08, near[i]) * ramp(0.5, 0.8, all[i] / (all[i] + others[i] + 0.01)); if (m < 0.01) continue;
      const over = Math.max(now[0][i] - inner[0][i] - LINE[1], 0), t = m * ramp(0, 0.10, over); on[0][i] -= m * over; for (const c of [1, 2]) on[c][i] += t * (inner[c][i] - now[c][i]);
    }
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
 * x, y, size in pixels; span: the size of the biggest. maps: facing, glints, brows, traits and lack, one byte per place. amount, rear: see above.
 * Gives { on, back } as half floats, four per pixel, for textures.
 */
export function correction({ photo, first, second = null, parts = null, maps: seen = null, w, h, of, faces, span, dusk, amount, rear = 1 }) {
  const n = w * h, one = new Uint8Array(first), four = parts && new Uint8Array(parts), part = (px, c) => Float32Array.from({ length: n }, (_, i) => px[i * 4 + c] / 255), key = `${of} ${!!parts}`;
  const [person, skin, hair, sky] = four ? [0, 1, 2, 3].map((c) => part(four, c)) : [part(one, 3)];
  if (known?.key !== key) known = { key, photo: prepareCalm(new Uint8Array(photo), w, h, person) };
  const { O } = known.photo, changes = (px) => measure(px, n).map((v, c) => { const o = O[c]; for (let i = 0; i < n; i++) v[i] -= o[i]; return v; }), edit = changes(one);
  const map = (k, f) => (seen?.[k] ? Float32Array.from(resized(seen[k], seen.w, seen.h, w, h), f) : null);
  if (!four) { const still = packed(settle(known.photo, edit, faces), n); return { on: still, back: still.slice() }; }
  const { on, back } = wanted({ w, h, O, first: edit, second: changes(new Uint8Array(second)), person, was: part(one, 3), skin, hair, sky, facing: map('facing', (x) => x / 255), glints: map('glints', (x) => x / 255), brows: map('brows', (x) => x / 255), traits: map('traits', (x) => x / 255), lack: map('lack', (x) => (x - 127.5) / 127.5), face: span, faces, dusk, amount, rear });
  const still = settle(known.photo, edit.map((v, c) => v.map((x, i) => x + mix(back[c][i], on[c][i], person[i]))), faces);
  for (const maps of [on, back]) maps.forEach((v, c) => { for (let i = 0; i < n; i++) v[i] += still[c][i]; });
  return { on: packed(on, n), back: packed(back, n) };
}
