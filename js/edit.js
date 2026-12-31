// What a photo needs. Looks at the light in it (scene.js has measured it) and turns
// that and a look (looks.js) into numbers for the renderer (shaders.js).
//
// The rule behind all of it: the result has to look like the same moment, taken with
// a better camera. So the light that is there stays. A face in good light gets none
// added, one in front of a bright sky gets some, one in the dark gets a lot; and what
// everything in the picture lacks, everything gets, not only the people in it. Where
// the numbers come from is in docs/RESEARCH.md.
//
// Light is moved in logit units of the linear brightness: more light never burns out,
// less light never goes below black. Lightness, colour and hue are OKLab's.
import { clamp, mix, ramp, percentiles, balance, castGains, PROBE } from './maths.js';

const USUAL = 0.8;           // the strength that the numbers here are made for
const cube = (x) => x * x * x;
const lg = (L) => { const y = clamp(cube(L), 2e-5, 0.9995); return Math.log(y / (1 - y)); };
const ex = (x) => Math.cbrt(1 / (1 + Math.exp(-x)));
const band = (x, lo, hi, below, above = below) => (x < lo ? (lo - x) * below : x > hi ? (hi - x) * above : 0);      // how far to go back into [lo, hi]

/** The lightness a face should have: by day and in rooms, or lit by a flash in the dark. */
const usual = ({ deep, fair }, dark, open, golden) => mix(0.62 + 0.02 * (1 - open) + 0.05 * fair - 0.095 * deep, 0.71 + 0.03 * fair - 0.115 * deep, dark) - 0.07 * golden;

/** The lightness a face of lightness L ends up at. Most of the way, not all of it: nobody is pushed to one common brightness. */
const faceTo = (L, T, dark = 0) => L + band(L, T - 0.02, T + 0.07, 0.80 + 0.10 * dark, 0.45);

/** Up to about two stops look like better light. More than that looks like a lamp that was not there, so what goes beyond fades out towards `most`. */
const soft = (x, most) => (x <= 0.6 ? x : 0.6 + (most - 0.6) * (1 - Math.exp((0.6 - x) / (most - 0.6))));

/** How much more light one face needs than another (logit units), in the same picture. */
export function needs(L, who, open, golden) { return lg(faceTo(L, usual(who, 0, open, golden))) - lg(L); }

/** The same for something that is not a person and was tapped: some light in any case, but no more than looks real. */
export function tapNeeds(L, most = 1.25) { return soft(Math.max(lg(L + band(L, 0.50, 0.74, 0.7)) - lg(L), 0.35), most); }

export function plan(scene, look) {
  const P = look, s = P.strength / USUAL, { hasPerson, probe, cast, castS, golden, open, lamplit, faces = [] } = scene, night = scene.place ? scene.place.night : 0;
  const skin = hasPerson && scene.skin && scene.skin.trust > 0.25 ? scene.skin : null, n = probe.length / PROBE, V = {};
  const at = (k) => { const v = new Float32Array(n); for (let i = 0, j = k; i < n; i++, j += PROBE) v[i] = probe[j]; return v; };
  const L0 = at(0), person = at(1), sky = at(2), part = at(3), U = at(5), W = at(6);

  // A black and white photo, or one in a single tone, gets no other colours.
  const A = U.map((x, i) => x * L0[i]), B = W.map((x, i) => x * L0[i]), [ma, mb] = [A, B].map((v) => percentiles(v, null, [0.5], -0.4, 0.4)[0]);
  const mono = 1 - ramp(0.010, 0.026, percentiles(A.map((x, i) => Math.hypot(x - ma, B[i] - mb)), null, [0.95], 0, 0.4)[0]);

  // Where everything around is orange or red, that is the point of the photo: evening sun in a room, a bar in red light. The less is changed there, the better.
  const behind = person.map((x, i) => (1 - x) * Math.min(L0[i] * 4, 1)), [ru, rv] = [U, W].map((v) => (behind.some((x) => x) ? percentiles(v, behind, [0.5], -0.4, 0.4)[0] : 0));
  const mood = ramp(0.14, 0.22, Math.hypot(ru, rv)) * ramp(0.5, 0.85, (ru * 0.68 + rv * 0.73) / Math.max(Math.hypot(ru, rv), 1e-6));

  // The colour of the light: one correction for the whole picture, or people would look as if they had been put there.
  // Warm lamps and evening light stay a little warm: that is what the place looks like. By day most of the yellow is sun and leaves.
  const own = skin ? 0.6 * skin.trust * skin.tells * (1 - mood) : 0, u = mix(cast.u, castS.u, own), v = mix(cast.v, castS.v, own), far = Math.hypot(u, v);
  const take = P.wb * s * (v > 0 ? 0.75 * (1 - 0.3 * lamplit) * (1 - 0.6 * open * (1 - golden)) : 0.6) * (1 - 0.6 * golden) * (1 - mono) * (Math.min(far, 0.05) + 0.45 * Math.max(far - 0.05, 0)) / Math.max(far, 1e-6);
  V.cast = [u * take, v * take]; V.gain = castGains(...V.cast);
  const L = L0.map((x, i) => x * balance(U[i], W[i], V.gain)[2]), rear = person.map((x, i) => (1 - x) * (1 - 0.8 * sky[i]));
  const middle = (m) => (rear.reduce((a, x) => a + x, 0) > 0.01 * n ? percentiles(m, rear, [0.5])[0] : null);

  // Black and white: haze goes, and the brightest places come up to white.
  let [p1, p98] = percentiles(L, null, [0.01, 0.98]), back = middle(L) ?? 0.5;
  const dark = (1 - ramp(0.18, 0.46, back)) * (1 - 0.75 * open * (1 - golden));      // people in front of darkness: the light on them can only come from the camera
  const black = 0.115 - 0.035 * dark, white = 0.94 - 0.04 * (1 - open) - 0.03 * night;
  V.veil = clamp((cube(p1) - cube(black)) * 0.85, 0, 0.03) * Math.min(P.punch * s, 1.2);
  V.white = 1 + (clamp(cube(white / Math.max(p98, 0.4)), 1, 1.35) ** 0.8 - 1) * P.punch * s;
  const tone = (x) => Math.cbrt(clamp(Math.max(cube(x) - V.veil, 0.3 * cube(x)) * V.white, 0, 0.999)), T = L.map(tone);
  let p2, p50; [p2, p50, p98] = percentiles(T, null, [0.02, 0.5, 0.98]); back = middle(T) ?? p50;

  // How much light people need. The scene says what a face in it usually looks like.
  const calm = scene.aim ? 1 : 1 - (scene.silhouette || 0);      // whoever taps a silhouette or a black cat wants light on it
  let face = 0, lift = 0;
  if (hasPerson) {
    if (skin) {
      // In the shade nobody can tell fair skin from other skin.
      // One person: the face counts, and so does the rest of the skin, or a hand that is well lit would burn out.
      const bare = part.map((x) => (x > 0.6 ? x : 0)), alone = faces.length < 2 && bare.some((x) => x), both = (l, m) => (alone ? ex(0.5 * lg(l) + 0.5 * lg(percentiles(m, bare, [0.5])[0])) : l);
      const [, , k] = balance(skin.u, skin.v, V.gain), who = { deep: skin.deep, fair: mix(0.3, skin.fair, ramp(0.36, 0.52, skin.L)) }, aim = usual(who, dark, open, golden) - 0.05 * (P.tan - 0.5);
      face = both(tone(skin.L * k), T); V.fair = who.fair;
      const to = Math.max(faceTo(face, aim, dark), Math.min(both(skin.L, L0) + 0.012, aim + 0.07));      // never duller than it was in the photo
      const kept = ramp(0.25, 0.37, (skin.L + 0.4 * (Math.hypot(skin.u, skin.v) - 0.10)) / (1 - 0.16 * skin.deep));      // someone almost black and without colour in front of a bright window: more light would mostly show noise
      lift = soft(lg(to) - lg(face), mix(mix(0.9, 1.25, kept), 1.6, dark) * (1 - 0.3 * Math.max(mood, golden))) * skin.trust * calm * (1 - 0.4 * mood);
      if (lift > 0 && scene.bare) lift *= mix(0.6, 1, dark);      // a back needs less light than a face
      if (lift > 0 && faces.length > 1) lift = Math.min(lift, Math.max(...faces.map((f) => Math.max(lg(aim + 0.10) - lg(tone(f.L * k)), 0))));      // the brightest face must not burn out
      if (lift > 0 && bare.some((x) => x)) lift = Math.min(lift, Math.max(lg(0.84) - lg(percentiles(T, bare, [0.9])[0]), 0.5 * lift));      // and where a lamp lights one side of a face, that side must not either
      // White cloth tells how much light there is already: then a dark face is a dark face, and stays one.
      const cloth = person.map((x, i) => (x > 0.8 ? 1 - Math.min(Math.abs(part[i]) * 1.4, 1) : 0)), share = cloth.reduce((a, x) => a + x, 0) / n;
      if (lift > 0 && share > 0.02) lift = mix(lift, Math.min(lift, Math.max(Math.max(lg(0.935) - lg(percentiles(T, cloth, [0.95])[0]), 0) + 0.35, 0.35 * lift)), ramp(0.02, 0.06, share));
    } else {      // somebody from behind, a pet, or the place that was tapped
      face = person.reduce((a, x) => a + x, 0) > 3 ? percentiles(T, person, [0.5])[0] : tone(scene.middle);      // a tapped spot can be smaller than the gaps in the sample
      lift = (scene.aim ? tapNeeds(face, mix(1.25, 1.6, dark)) : clamp(lg(face + band(face, 0.44, 0.74, 0.5)) - lg(face), -0.4, 0.9)) * calm;
    }
  }

  // What the whole picture lacks. With people in it: as much of their light as it can take.
  const poor = lg(p50 + band(p50, 0.45 - 0.24 * night, 0.70, 0.55)) - lg(p50);
  let all;
  if (!hasPerson) all = clamp(poor, -0.5, 0.9);
  else if (lift > 0) {
    const lacks = Math.max(lg(mix(0.42, 0.20, Math.max(dark, night))) - lg(Math.max(back, 0.05)), 0), room = Math.max(lg(0.95) - lg(Math.min(p98, 0.985)), 0);
    all = Math.max(Math.min(lift, 0.65 * lacks, 0.3 + 0.7 * room), 0.22 * lift * (1 - dark) * (1 - ramp(0.70, 0.85, back)));
    all = mix(all, 0.6 * lift, 0.7 * ramp(0.14, 0.30, scene.doubt || 0));      // if nobody knows where the person ends, light for one is light for all
  } else all = 0.6 * lift;
  const more = Math.max(P.flash - 1, 0), fewer = Math.min(P.flash, 1), people = (lift - all) * fewer + 1.6 * more * calm;

  // What is behind them steps back a little where it is dark anyway, or so bright that it blinds.
  const glare = 0.55 * open * ramp(0.66, 0.80, back) * (1 - ramp(0.86, 0.93, back)), step = 0.42 * dark + 0.05 * (1 - open) * (1 - ramp(0.75, 0.88, back)) + glare, clear = 1 - 0.75 * ramp(0.14, 0.30, scene.doubt || 0);
  const down = -(step * Math.min(P.drop, 1) + 1.1 * Math.max(P.drop - 1, 0)) * (hasPerson ? clear : more + Math.max(P.drop - 1, 0) > 0 ? 1 : 0.5);
  V.all = all * s; V.people = hasPerson ? people * s : 0; V.back = down * s; V.less = hasPerson && (faces.length > 1 || scene.tap) ? fewer * s : 0;
  V.tap = V.all + V.people - V.less * (scene.tap || 0);      // the light on what was tapped
  V.ev = (P.ev + P.evLook * s) * 1.2;
  V.fill = 0.30 * dark * ramp(0.3, 1.4, V.people);      // light from the front reaches into the shadows of a face

  // Contrast: only what is missing.
  const flat = clamp(0.08 + 0.55 * (0.765 - (p98 - p2)), 0, 0.30), by = 1.2 * (P.contrast - 0.18);
  V.contrast = [(flat + by) * s, (Math.min(0.8 * flat + 0.10 * clamp(V.people, 0, 1.6), 0.22) + by) * s];
  V.level = [lg(clamp(back, 0.2, 0.72)) + V.all + 0.6 * V.back, lg(hasPerson ? face : p50) + V.all + V.people];

  // Skin: its usual colour goes to where skin belongs, and the more of the light is ours, the closer.
  V.skin = 0; V.from = V.to = [0, 0]; V.turn = [1, 0]; V.hue = 0.785; V.wide = 0.75; V.most = 0.2; V.neon = 0;
  if (skin && mono < 1) {
    const [a, b, k] = balance(skin.u, skin.v, V.gain), before = skin.L * k, after = ex(lg(face) + V.all + V.people), r = after / Math.max(before, 0.03), fades = r > 1 ? (1 + (r - 1) * ramp(0.08, 0.30, before)) / r : 1;
    const hue = Math.atan2(b, a), c = Math.max(Math.hypot(a, b) * fades, 0.01), ours = ramp(0.5, 1.9, V.all + V.people), neon = ramp(0.20, 0.27, Math.hypot(skin.u, skin.v)) * ramp(0.2, 0.6, dark), { deep } = skin, { fair } = V, tan = P.tan - 0.5;
    const good = (0.125 - 0.03 * fair * (1 - ours) + 0.03 * deep + 0.012 * ours) * (1 + 0.36 * tan), sure = Math.min(s, 1.2) * (skin.sure ?? 1);
    const h = hue + band(hue, mix(0.765 + 0.025 * dark - 0.05 * fair, 0.80, ours) + 0.05 * tan, 0.86 + 0.04 * (1 - ours) + 0.05 * tan, 0.85 + 0.10 * ours) * sure;
    const C = c * Math.exp(band(Math.log(Math.max(c, 0.02)), Math.log(good * (0.80 + 0.15 * ours)), Math.log(good * (1.12 + 0.08 * golden - 0.02 * neon)), 0.80 + 0.1 * ours + 0.15 * neon) * sure), less = Math.min(1, C / c) * (1 - (0.18 + 0.45 * Math.max(neon, 0.7 * ours)) * Math.min(s, 1.2));
    const from = [c * Math.cos(hue), c * Math.sin(hue)], to = [C * Math.cos(h), C * Math.sin(h)], away = [from[0] - to[0], from[1] - to[1]], far = Math.hypot(...away);
    // In a room full of orange light, skin in its usual colour looks grey. So if everything around has that colour too, some of it stays.
    const around = far > 0.01 ? percentiles(U.map((x, i) => { const q = balance(x, W[i], V.gain); return (q[0] * away[0] + q[1] * away[1]) / far; }), behind, [0.5], -0.4, 0.4)[0] : 0, stays = 0.45 * ramp(0.08, 0.18, around);
    Object.assign(V, { skin: (1 - mono) * (1 - ramp(0.20, 0.26, far)) * (1 - 0.6 * mood), from, to: to.map((x, i) => mix(x, from[i], stays)), turn: [Math.cos(h - hue) * less, Math.sin(h - hue) * less], hue, wide: 0.75 + 0.6 * neon, most: 1.55 * good / clamp(s, 0.05, 1), neon });
  }
  V.colour = (1 - mono) * Math.min(s, 1.2); V.deep = P.deep * mix(0.3, 1, open * (1 - golden) * (1 - night)); V.open = open; V.vib = P.vib * (P.vib > 0 ? s : 1); V.warm = P.warm; V.dusk = P.dusk * golden;
  V.cold = ramp(0, 0.015, -V.cast[1]);      // blue light was taken out: grey hair may turn golden

  V.shine = (P.shine - 0.5) * 0.5; V.smooth = 0.55 * P.smooth * s; V.soft = (0.05 + 0.5 * P.smooth) * Math.min(s, 1); V.clean = P.clean * Math.min(s, 1); V.denoise = 0.85 * ramp(0.3, 1.8, Math.max(V.all + V.people, V.tap));      // more light shows the noise too
  V.clarity = P.clarity * s; V.sharp = P.sharp * s; V.glow = P.glow * s; V.grain = P.grain * s;
  V.face = face; V.lift = lift; V.dark = dark; V.lights = fewer; V.strength = s;
  return V;
}

/** What this photo got, in a few words. Nothing if the edit is turned down so far that there is nothing to tell. */
export function told(scene, V) {
  if (V.strength < 0.1) return '';
  const [all, people] = [V.all, V.tap - V.all].map((x) => x / V.strength), light = all + people, who = !scene.skin || scene.bare ? 'the person' : scene.faces.length > 1 ? 'the faces' : 'the face';
  const what = V.lift > 0.25 && V.lights < 0.1 ? (all > 0.25 ? 'A bit brighter as a whole, no extra light on people' : 'No light added: colours and contrast only')
    : scene.aim && light > 0.2 ? 'More light on what you tapped'
      : !scene.hasPerson ? (light > 0.25 ? 'A bit brighter' : light < -0.15 ? 'A bit darker' : 'Good light: colours and contrast only')
        : light > 0.35 && V.dark > 0.5 ? `Dark place: more light on ${who}` : people > 0.45 ? `${scene.open > 0.5 ? 'Light from behind' : 'In the shade'}: more light on ${who}`
          : light > 0.2 ? `A little more light on ${who}` : light < -0.2 ? 'Very bright: toned down' : 'Good light: colours and contrast only';
  return what + (scene.golden > 0.5 ? ' · evening colours kept' : V.cast[1] > 0.018 ? ' · yellow light removed' : V.cast[1] < -0.014 ? ' · blue light removed' : '');
}
