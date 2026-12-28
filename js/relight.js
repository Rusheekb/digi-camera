// The second look at a photo: a look (looks.js) as numbers for the renderer, like
// plan() in scene.js, but for the light of a flash that was worked out from the shape
// of people and rooms (shape.js, light.js). That light goes round a cheek and gets
// weaker with the distance, so the present light on the person can go: more light,
// one colour of skin from the face to the hands, white clothes that are white.
//
// It is also wrong more often. So it is only drawn small, and blend.js takes from it
// what the first edit lacks.
import { clamp, mix, ramp } from './maths.js';
import { PROBE, SCALED, USUAL, RELIEF, SKIN_HI, FACE_FROM, BACK_FROM, BACK_BLACK, TONE_L, TONE_C, TONE_H, logit, expit, cube, table, pull, uncurve, unclip, balance, castGains, skinError } from './scene.js';

// Lightness of a face for the lightness it had: fair, tan and deep skin. The same faces as in
// scene.js, but here the light has a shape, so there can be more of it.
const FAIR_TO = [0.40, 0.58, 0.650, 0.690, 0.715, 0.745, 0.78, 0.82, 0.96];
const FACE_TO = [0.37, 0.545, 0.610, 0.638, 0.658, 0.695, 0.74, 0.79, 0.96];
const DEEP_TO = [0.25, 0.36, 0.440, 0.512, 0.572, 0.630, 0.70, 0.79, 0.96];
// How bright the background is in the end, with the share of the flash that gets there: outdoors, in rooms.
const BACK_OUT = [0, 0.105, 0.200, 0.287, 0.368, 0.448, 0.538, 0.642, 0.745, 0.820, 0.89], BACK_IN = [0, 0.150, 0.260, 0.305, 0.325, 0.370, 0.425, 0.49, 0.565, 0.64, 0.76];

const LEAST = 0.45;      // the present light on people goes down by at least this much (ln): the flash makes up for it

const lightTo = (L, { deep, fair, tan = 0 }) => Math.max(mix(mix(table(L, FACE_FROM, FACE_TO), table(L, FACE_FROM, FAIR_TO), fair) - 0.035 * tan * (1 - fair) * ramp(0.36, 0.48, L) * (1 - ramp(0.58, 0.66, L)), table(L, FACE_FROM, DEEP_TO), deep), L - 0.03);      // brown skin stays brown
const faceLift = (L, who) => logit(cube(lightTo(L, who))) - logit(cube(L));

// Less light on what is behind the person: a camera set to less exposure makes bright walls darker
// as well (fall = 1), a curve that keeps highlights would not (0).
const sink = (y, fall, g) => { const kept = expit(logit(y) + g); return g < 0 ? mix(kept, Math.max(y, 1e-5) * Math.exp(g), fall) : kept; };

/** scene: from analyse() with a form. look: as for plan(). */
export function relight(scene, look) {
  const P = { ...look };
  for (const key of SCALED) P[key] *= P.strength;
  const { hasPerson, skin, bgL, pL, allL, cast, castS } = scene;
  const u = { ...P }, deep = skin ? skin.deep : 0, usual = P.strength / USUAL, full = Math.min(usual, 1);

  // Colour of the light. Most of the light on the person comes from the flash, so hardly any of the old colour is left.
  let su = castS.u, sv = castS.v;
  if (skin) { const [du, dv] = skinError(skin.u - su, skin.v - sv, skin.L, mix(mix(mix(0.122, 0.105, scene.lamplit), 0.145, scene.open), SKIN_HI, deep)), k = 0.85 * scene.colour * skin.tells; su += du * k; sv += dv * k; }
  const sh = sv; if (sv < 0) sv = mix(sv, 0.04 * (Math.exp(sv / 0.04) - 1), scene.open);      // under an open sky a strong blue cast is mostly things that are blue
  const keep = mix(cast.v > 0 ? P.keepWarm * (1 - 0.6 * ramp(0.02, 0.06, cast.v)) * (1 - 0.5 * scene.lamplit) : P.keepCool, 0.7, scene.golden), expect = skin ? Math.max(faceLift(skin.L, skin), 0) * P.flash / USUAL : 0;
  const old = Math.exp(-0.9), more = Math.max(Math.exp(expect) - old, 0), some = Math.min(1, P.wb / (0.85 * USUAL) * (1 - (sv > 0 ? mix(0.6, 0.25, scene.lamplit) : 0.4) * Math.exp(-0.9 * expect)) * 0.92);
  const share = Math.min(1, P.wb / (0.85 * USUAL)) * mix(some, more / (more + old), 0.7), lamps = Math.max(scene.lamplit, ramp(0.05, 0.09, Math.hypot(su, sv)));
  u.wbS = castGains(su * share, sv * share);
  u.wbH = castGains((su > 0 ? mix(0.35, 0.80, lamps) * su : su) * share, (sh > 0 ? mix(0.45, 0.80, lamps) * sh : sh) * share); u.ember = Math.max(scene.lamplit, skin ? skin.red : 0);      // hair is not blue. Golden it may be, but not from orange lamps
  const w0 = scene.whites, cu = Math.min(su, Math.max(castS.u, 0), w0 ? Math.max(w0.u, 0) + 0.012 : 1), cv = Math.min(sv, Math.max(castS.v, 0), w0 ? Math.max(w0.v, 0) + 0.012 : 1), all = skin ? skin.tells * ramp(0.21, 0.28, Math.hypot(skin.u, skin.v)) : 0;
  u.wbC = castGains(mix(cu, su, all) * share, mix(cv, sv, all) * share); u.wbN = castGains(cu * share, cv * share);      // how warm skin is says less about clothes than white things do
  const far = Math.hypot(su, sv) * share;
  u.castDir = [su * share / Math.max(far, 1e-4), sv * share / Math.max(far, 1e-4), ramp(0.03, 0.09, far) ** 2 + 0.12 * ramp(0.008, 0.03, far)];      // shadows carry less of it than the lit parts
  // Behind them: the lamps that light the people light the room as well. Red ones make a room brown, not red.
  const same = 0.6 * (1 - scene.open) * scene.muted; let bu = Math.max(cast.u, mix(cast.u, su, same), 0.75 * (scene.red - 0.045) * ramp(0.3, 0.8, scene.lamplit) * scene.colour), bv = Math.max(cast.v, mix(cast.v, sv, same));
  const warmth = bv > 0 ? Math.max(keep, 0.6 * (1 - 0.45 * ramp(0.06, 0.13, bv))) : keep;      // a neutral person in front of a warm room: that is what a flash looks like
  bu *= P.wb * (bu > 0 && bv > 0 ? mix(0.85, 1 - warmth, 0.85) : 0.85) * (1 - 0.5 * scene.golden); bv *= P.wb * (1 - warmth);
  if (w0) { bu = Math.min(bu, Math.max(0.6 * w0.u, 0)); bv = Math.min(bv, Math.max(0.55 * w0.v, 0)); }      // a white wall or curtain may stay a little warm. Green or blue it must not get
  u.wbB = castGains(bu, bv);
  const dusk = Math.max(scene.golden, P.dusk);
  u.keepSky = dusk;      // the colours of an evening sky are what the photo is about
  u.tinted = Math.min(1, P.wb / (0.85 * USUAL)) * 0.85 * scene.colour;
  const [a1, b1, k1] = skin ? balance(skin.u, skin.v, u.wbS) : [0, 0, 1];

  // Light on the subject.
  const lit = P.flash * (1 - scene.silhouette) * (1 - 0.45 * scene.aside), k = 1 + P.contrast;
  u.round = hasPerson ? P.round * lit : 0;
  u.dome = [hasPerson ? 1.5 * P.round * lit : 0, scene.dome];
  let lift = 0, given = 1;
  if (hasPerson) {
    const knee = (x, at) => (x > at ? at + 0.3 * (x - at) : x), dark = (L) => 1 - ramp(0.46, 0.62, L);
    // The usual brightness, a little more for a big face, in front of a dark room and in lamplight, and less in front of a bright one.
    const meant = (L, who) => lightTo(L, who) + ramp(0.38, 0.56, L) * mix(0.020, 0.010, who.fair) * (1 - ramp(0.62, 0.74, L)) * (1 - ramp(0.2, 0.7, scene.golden)) + 0.012 * (1 - 0.6 * who.deep) - 0.02 * (1 - ramp(0.10, 0.22, scene.size)) + mix(0.20, 0.12, scene.open) * clamp(0.40 - bgL[2], -0.35, 0.3 * dark(L)) * (bgL[2] > 0.4 ? 0.5 : 1) + 0.03 * scene.lamplit * dark(L);
    const aim = (L, who) => logit(cube(uncurve(unclip(knee(meant(L, who), mix(0.775, 0.735, ramp(0.56, 0.64, L)))), k))) - logit(cube(L * k1)) - 0.2 * u.round;
    const blind = Math.min(aim(clamp(pL[1] * 1.25, 0.2, 0.7), { deep: 0, fair: 0.4 }), 1.2);      // no skin to go by
    const need = skin ? mix(blind, aim(skin.L, skin), skin.trust) : blind;
    // Something on the person is bright already: then the exposure was right, unless the face is in deep shade.
    const room = logit(mix(0.80, 0.70, deep)) - logit(cube(pL[2]));
    lift = need > 0 ? Math.min(need, Math.max(room, (skin ? 0.85 - 0.5 * mix(ramp(0.42, 0.62, skin.L), ramp(0.18, 0.36, skin.L), deep) : 0.35) * need)) : need;
    if (!skin && need > 0) lift = Math.min(lift, Math.max(logit(cube(0.72)) - logit(cube(pL[2])), 0.35 * need));      // nobody's skin in view: then light clothes decide how much is enough
    given = need > 0 ? lift / need : 1;
  }
  u.lift = (lift + P.punchy) * lit / USUAL;
  u.deepSkin = deep;
  u.less = given * lit / USUAL;
  const shapely = 1 + 0.6 * deep;
  u.flat = (1 - clamp((0.17 * shapely / Math.max(scene.shape, 0.02)) ** 0.58, 0.5, 1.8)) * P.flat / USUAL;
  u.even = [0.75 * (1 - Math.exp(-Math.max(u.lift, 0))), 0.75 * Math.min(1, lit / USUAL)];
  u.form = hasPerson ? (clamp((RELIEF * shapely / Math.max(scene.relief, 0.02)) ** 0.57, 0.8, 2.3) - 1) * P.form / USUAL : 0;
  u.mould = scene.face ? 1.3 * P.mould * lit * (1 - 0.35 * deep) : 0;
  u.shine = P.shine * (1 + 0.35 * deep) * (1 - scene.silhouette);
  u.spill = P.spill * Math.min(1, P.flash) * (1 - scene.silhouette);      // no flash, no light on the walls

  // Behind them.
  const rear = Math.min(bgL[2] + 0.4 * (bgL[3] - bgL[2]), 0.92), face = skin ? skin.L : 0.5;
  const meant = mix(mix(table(rear, BACK_FROM, BACK_IN), table(rear, BACK_FROM, BACK_OUT), scene.open), table(rear, BACK_FROM, BACK_BLACK), P.black) + (skin ? 0.15 * clamp(0.5 - face, -0.2, 0.2) * ramp(0.25, 0.5, rear) + 0.3 * clamp(0.42 - face, 0, 0.2) * ramp(0.06, 0.2, rear) : 0);      // where the face is dark the camera gives everything more light
  const back = skin ? mix(meant, Math.min(meant, 0.86 * rear), ramp(0.38, 0.52, face + 0.14 * deep)) : meant;      // a black wall behind somebody who is well lit stays black
  const away = []; for (let i = 0; i < scene.probe.length; i += PROBE) if (scene.probe[i + 1] < 0.2) away.push(scene.probe[i + 14]);
  const reach = away.length > 40 ? Float32Array.from(away).sort()[away.length >> 1] : 0;      // how much of the flash reaches most of the background
  const sunny = scene.open * (1 - ramp(0.15, 0.55, scene.golden)) * ramp(0.028, 0.05, scene.hues) * ramp(0.42, 0.58, rear) * mix(0.35, 1, ramp(0.01, 0.07, scene.above));      // blue sky, green trees: that is what the photo was taken for
  const dim = scene.lamplit * (1 - scene.open) * ramp(0.20, 0.32, rear);      // people in a bar: the flash makes the room dark
  const harsh = scene.open * ramp(0.55, 0.72, bgL[4] - bgL[1]) * (1 - ramp(0.42, 0.55, rear));      // spots of sun all over a dark hedge take the eye off the person
  const target = mix(back, 0.96 * rear, 0.90 * sunny) - 0.14 * harsh - 0.11 * dim - 0.030 * ramp(0.32, 0.55, rear) * ramp(0.38, 0.52, face) - scene.open * mix(0.015, 0.06, scene.golden) * ramp(0.35, 0.65, rear) * (1 - sunny);
  const drop = hasPerson ? P.drop / USUAL * Math.min(logit(cube(rear)) - logit(cube(uncurve(target, k))), -Math.log(0.12 + 0.55 * Math.min(reach, 1) * (1 - scene.open))) * (1 - 0.4 * ramp(0.88, 0.98, bgL[2])) * (1 - 0.7 * scene.silhouette) * (1 - 0.75 * ramp(0.14, 0.30, scene.doubt)) * (1 - 0.6 * scene.aside) * (skin ? 1 : 0.5) : 0;
  u.drop = Math.max(drop, 0);
  u.vib += 0.25 * sunny * P.strength; u.sunny = sunny * Math.min(usual, 1.25); u.bluer = u.sunny * scene.cleanSky; u.raven = scene.raven; u.skyTone = scene.skyTone;
  u.hold = 0.75 * (1 - 0.7 * ramp(0.25, 0.9, dusk)) * (1 - P.black);
  u.scarlet = skin ? skin.red * (1 - ramp(0.57, 0.615, Math.atan2(skin.v, skin.u))) : 0;
  u.overcast = (1 - scene.blueSky) * (1 - dusk) * (1 - P.black);      // where no part of the sky is blue, a little blue in it does not make it a blue sky
  u.airy = mix(0.60, mix(0.60, 0.30, scene.cleanSky), scene.blueSky) * (1 - dusk) * (1 - P.black);      // a blue sky gets a deeper blue, a white one would get grey
  u.vivid = 0.35 * (1 - scene.lamplit) * (1 - P.black);      // a red coat on the wall, flowers, food: strong colours need light to glow
  u.lamps = 0.9 - 0.10 * P.black;
  u.mellow = 0.9 * scene.muted * (1 - scene.open) * (1 - dusk) * Math.min(1, P.wb / (0.85 * USUAL));
  u.dusk = (0.8 * dusk * Math.min(u.drop, 1.6) + 0.7 * P.dusk) * P.deep;

  // Skin colour. Most of the light is that of the flash: so is the colour of the skin.
  let hue = 0, sat = 1, toneL = 0.68, skinC = 0.085, skinH = 0.81;
  if (skin) {
    toneL = Math.cbrt(expit(logit(cube(skin.L * k1)) + u.lift));
    const fair = skin.fair * ramp(0.28, 0.45, skin.L) * (1 - 0.9 * skin.red), tanned = 1 - ramp(0.15, 0.45, fair), sure = Math.max(ramp(0.05, 0.40, skin.tells), skin.red);      // pale skin stays pale, brown skin gets its gold. sure: is that the colour of skin at all, or of the light that shines into the lens?
    const h1 = Math.atan2(b1, a1), c1 = Math.hypot(a1, b1) * toneL, tame = (c) => (c > 0.083 ? 0.083 + 0.55 * (c - 0.083) : c);      // the richest skin is what looks orange
    const r = Math.log(tame(table(toneL, TONE_L, TONE_C) * mix(0.82, 1.18, P.tan) * mix(1, 1.12, scene.golden) * (1 - 0.26 * fair) * (1 + 0.08 * tanned) * (1 + deep * mix(-0.22, 0.16, ramp(0.44, 0.60, toneL))) * (1 - scene.lamplit * mix(0.05, 0.22, ramp(0.42, 0.60, skin.L)))) / Math.max(c1, 0.02));
    const off = h1 - table(toneL, TONE_L, TONE_H) + 0.06 * (1 - tanned) - 0.06 * deep - 0.05 * (P.tan - 0.5) + 0.02 + 0.09 * fair - 0.025 * scene.open;
    hue = -clamp(pull(pull(off, 0.10, 0.12, 0.40) + 0.45 * (off - clamp(off, -0.27, 0.27)), 0.10, 1, off > 0 ? 1 : 2.2), -0.6, 0.6) * full * skin.sure + (scene.open * (0.03 + 0.045 * scene.golden) - 0.018) * full * skin.sure;
    hue = Math.min(hue, mix(0.7, Math.max(0.77 - h1, 0.02), ramp(0.3, 0.6, deep)));      // brown skin in blue shade is brown, not mustard
    if (skin.red) hue = Math.max(hue, mix(hue, Math.min(0.70 - h1, 0.6), skin.red * full * skin.sure));      // skin in red or pink light has no hue of its own: it gets the usual one
    hue *= sure; skinH = h1 + hue;
    const richer = mix(0.75, 0.42, Math.max(ramp(0.45, 0.58, skin.L), skin.fair) * (1 - 0.8 * (skin.tan || 0) * (1 - skin.fair)));      // a face that is bright already keeps most of its colour: the light on it stays what it is
    sat = mix(1, clamp(Math.exp((r < 0 ? pull(r, 0.10, 0.6, 0.95) : richer * r) * full * skin.sure), mix(0.80, 0.5, ramp(0.25, 1.0, u.lift)), 1.9), sure);
    skinC = c1 * sat / Math.max(1 - 2.6 * (toneL - 0.64) ** 2 - 6 * Math.max(toneL - 0.72, 0) ** 2, 0.3);
  }
  u.fair = skin ? Math.max(skin.fair * ramp(0.28, 0.45, skin.L), ramp(0.45, 0.58, skin.L) * (1 - ramp(0.09, 0.13, Math.hypot(skin.u, skin.v)))) : 0;
  u.skinHue = hue; u.skinSat = sat; u.toneL = toneL; u.skinC = skinC; u.skinH = skinH;
  u.ev = (P.ev + P.evLook) * 1.2 + (hasPerson ? 0 : clamp(logit(cube(0.56)) - logit(cube(allL[3])), -0.5, 0.8) * 0.6 * P.strength);

  // What is left of the present light, and what the flash adds.
  u.strands = mix(1.1, 1.8, ramp(0.115, 0.06, scene.threads)) * (1 - 0.3 * ramp(1.2, 2, u.lift));      // hair that shows its strands keeps the contrast it has. Dull hair gets more
  u.sculpt = lit / USUAL;
  const low = (inside) => { const v = []; for (let i = 0; i < scene.probe.length; i += PROBE) if ((scene.probe[i + 1] > 0.8) === inside && (inside || scene.probe[i + 1] < 0.2)) v.push(cube(scene.probe[i])); return v.length > 40 ? Float32Array.from(v).sort()[Math.floor(0.012 * v.length)] : 0; };
  u.haze = [clamp(low(false) - cube(uncurve(mix(0.105, 0.145, scene.open), k)) * Math.exp(u.drop), 0, 0.03), clamp(low(true) - cube(uncurve(0.13, k)) / Math.exp(0.5 * Math.max(u.lift, 0)), 0, 0.03)].map((x) => x * P.punch / USUAL);
  if (skin) { const y = cube(skin.L * k1); u.lift += (logit(y) - logit(Math.max(y - 0.25 * u.haze[1] - scene.fog, 0.3 * y))) * Math.min(1, lit); }      // the face still ends up as bright as planned
  const left = Math.exp(-Math.max(u.drop, LEAST) * Math.min(1, lit / USUAL)), flash = Math.max(Math.exp(u.lift) - left, 0);
  const total = Math.exp(-drop), rest = Math.max(0.35 * total, Math.min(0.6 * left, 0.9 * total)), spill = Math.min(flash * u.spill, (total - rest) / Math.max(reach, 1e-3));      // nearer things end up brighter than planned, further ones darker, but not much darker than the old light on the person
  u.flashes = [left, flash, Math.min(Math.max(total - spill * reach, rest), 3), spill];
  u.fall = 0.6 * Math.min(1, lit / USUAL) * (1 - dusk);

  // Predict the result on a sample of pixels: how bright the brightest things and the skin get.
  const { probe } = scene, [bins, binsS, binsK] = Array.from({ length: 3 }, () => new Float64Array(256)); let count = 0, countS = 0, countK = 0;
  for (let i = 0; i < probe.length; i += PROBE) {
    const L = probe[i], y = clamp(cube(L), 1e-5, 0.9999), m = probe[i + 1], sky = Math.max(-probe[i + 4], 0), white = ramp(0.86, 0.97, L), skinny = Math.max(probe[i + 6], 0);
    const yf = Math.max(y - u.haze[1] * (1 - 0.75 * skinny), 0.4 * y), yb = Math.max(y - u.haze[0], 0.4 * y), g1 = Math.log(u.flashes[0] + u.flashes[1] * Math.exp(probe[i + 13])) - u.less * probe[i + 5], g2 = Math.log(u.flashes[2] + u.flashes[3] * probe[i + 14]);
    const kept = Math.max(0.9 * Math.max(white, probe[i + 4]), u.vivid * ramp(0.15, 0.27, Math.hypot(probe[i + 8], probe[i + 9])) * ramp(0.25, 0.45, L), u.hold * probe[i + 10] * ramp(0.62, 0.92, L), u.airy * sky);
    const out = Math.cbrt(m * expit(logit(yf) + g1 * (g1 > 0 ? mix(0.75, 1, skinny) : 1) + u.ev) + (1 - m) * sink(yb, u.fall * (1 - sky) * (1 - 0.8 * white), g2 * (g2 < 0 ? 1 - kept : 1) + u.ev)), bin = clamp(Math.floor(out * 256), 0, 255);
    bins[bin]++; count++;
    if (m > 0.7) { binsS[bin]++; countS++; if (probe[i + 6] > 0.7) { binsK[bin]++; countK++; } }
  }
  const at = (q, H, n) => { let a = 0; for (let i = 0; i < 256; i++) { a += H[i]; if (a >= q * n) return (i + 0.5) / 256; } return 1; };
  const hi = at(0.995, bins, count), hiS = countS ? at(0.99, binsS, countS) : hi;
  u.peak = Math.max(countK > 30 ? at(0.95, binsK, countK) : 0, toneL + 0.05);
  u.veil = [0, 0];
  u.white = 1 - clamp(0.955 - hi, 0, 0.12) * P.punch * (hasPerson ? 0.3 : 1);
  u.whiteS = mix(1 - clamp(0.92 - hiS, 0, 0.12) * P.punch, u.white, scene.silhouette);
  return u;
}
