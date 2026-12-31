// What a photo gets depends on the light in it. Feeds plan() in js/edit.js made-up
// scenes and checks the rules it promises to keep. Needs no browser: node tests/edit.mjs
import assert from 'node:assert/strict';
import { plan, told } from '../js/edit.js';
import { PROBE } from '../js/maths.js';
import { LOOKS, lookParams } from '../js/looks.js';

const lg = (L) => Math.log(L ** 3 / (1 - L ** 3)), ex = (x) => Math.cbrt(1 / (1 + Math.exp(-x))), DAY = { indoors: 0, night: 0, golden: 0, day: 1 }, ROOM = { indoors: 1, night: 0, golden: 0, day: 0 };

// A person (a fifth of the picture: face and skin, hair, clothes) in front of something. Everything is a lightness; tint: the colour of the light.
function scene({ face = 0.64, back = 0.6, sky = 0, shirt = 0.55, deep = 0.3, fair = 0.3, place = DAY, faces = null, person = true, tint = [0, 0], colours = 0.05, seen = tint, ...more } = {}) {
  const rows = [], put = (n, L, who, up, part, a, b) => { for (let i = 0; i < n; i++) { const k = ((i * 7919) % 97) / 97 - 0.5; rows.push([Math.min(0.99, Math.max(0.02, L * (1 + 0.24 * k))), who, up, part, Math.max(-part, 0), a + tint[0], b + tint[1]]); } };
  if (person) { put(90, face, 1, 0, 1, 0.09, 0.09); put(40, 0.2, 1, 0, -1, 0.01, 0.01); put(150, shirt, 1, 0, 0, 0, 0); }
  put(400, back, 0, 0, 0, -colours, 0); put(300, back * 0.7, 0, 0, 0, colours, 0); put(20, 0.98, 0, 0, 0, 0, 0); put(20, 0.06, 0, 0, 0, 0, 0); if (sky) put(400, sky, 0, 1, 0, 0, -colours);
  const cast = { u: seen[0], v: seen[1] }, skin = person ? { L: face, u: 0.09 + tint[0], v: 0.09 + tint[1], deep, fair, trust: 1, tells: 1, sure: 1 } : null, golden = place.golden || 0;
  return { hasPerson: person, bare: false, faces: faces || (person ? [{ x: 0.5, y: 0.4, L: face, deep, fair, less: 0 }] : []), skin, silhouette: 0, doubt: 0, place, open: golden + place.day, golden, lamplit: 0, cast, castS: cast, probe: Float32Array.from(rows.flat().length ? rows.flat() : Array(PROBE).fill(0)), ...more };
}
const edit = (s, look = 'g7x', over = {}) => { const V = plan(scene(s), { ...lookParams(look), ...over }); return { ...V, light: V.all + V.people, ends: ex(lg(V.face) + V.all + V.people), told: told(scene(s), V) }; }, say = (o) => `${o.light.toFixed(2)} (${o.told})`;

// ── The rule: light only where it lacks ──
const good = edit(), against = edit({ face: 0.42, back: 0.62, sky: 0.88 }), dark = edit({ face: 0.30, back: 0.14, shirt: 0.2, place: { ...ROOM, night: 1 } }), lit = edit({ face: 0.74, back: 0.13, shirt: 0.4, place: ROOM }), glare = edit({ face: 0.88, back: 0.85, shirt: 0.9 });
assert.ok(Math.abs(good.light) < 0.15 && Math.abs(good.back) < 0.12, `a face in good light gets no more: ${say(good)}`);
assert.ok(against.light > 0.6 && against.light < 1.8 && against.people > 0.4 && against.ends < 0.62, `a face in front of a bright sky gets some, and stays a little darker than one in good light: ${say(against)}, ends at ${against.ends.toFixed(2)}`);
assert.ok(dark.light > 1.2 && dark.light < 1.6 && dark.all + dark.back < 0.6 && dark.people > 0.5, `a face in the dark gets a lot, but no more than about two stops, and the darkness stays: ${say(dark)}, behind ${(dark.all + dark.back).toFixed(2)}`);
assert.ok(lit.light < 0.25 && lit.light > -0.3, `a face that a flash has lit already gets no more: ${say(lit)}`);
assert.ok(glare.light < 0 && glare.ends > 0.76, `a face in glaring light gets a little less: ${say(glare)}, ends at ${glare.ends.toFixed(2)}`);
assert.match(good.told, /^Good light/); assert.match(against.told, /^Light from behind: more light on the face/); assert.match(dark.told, /^Dark place: more light on the face/); assert.match(glare.told, /toned down/);

for (const back of [0.05, 0.2, 0.5, 0.8]) for (const face of [0.12, 0.2, 0.3]) for (const look of LOOKS) if (look.id !== 'night') { const o = edit({ face, back, shirt: face, place: ROOM }, look.id); assert.ok(o.light < 1.65, `${look.name}, a face of ${face} in front of ${back}: more light than looks real: ${say(o)}`); }

// Not one brightness for everybody: who was brighter stays brighter, and a little more light in the photo never changes the edit in a jump.
for (const [what, more] of [['by day', {}], ['before a sky', { sky: 0.88 }], ['in the dark', { back: 0.14, shirt: 0.2, place: { ...ROOM, night: 1 } }], ['at sunset', { place: { ...DAY, day: 0, golden: 1 }, sky: 0.7 }]]) for (const look of LOOKS) {
  let last = null; for (let face = 0.16; face < 0.92; face += 0.01) {
    const now = edit({ face, ...more }, look.id); if (last) assert.ok(now.ends > last.ends - 1e-4 && Math.abs(now.light - last.light) < 0.35, `${what}, ${look.name}: faces of ${(face - 0.01).toFixed(2)} and ${face.toFixed(2)} end at ${last.ends.toFixed(3)} and ${now.ends.toFixed(3)}, light ${last.light.toFixed(2)} and ${now.light.toFixed(2)}`);
    last = now;
  }
}
// The light changes slowly when the place gets darker as well.
{ let last = null; for (let back = 0.08; back < 0.92; back += 0.01) { const now = edit({ face: 0.4, back, place: ROOM }); now.room = ex(lg(back) + now.all + now.back); if (last) for (const [k, most] of [['light', 0.12], ['room', 0.03]]) assert.ok(Math.abs(now[k] - last[k]) < most, `a room of ${back.toFixed(2)}: ${k} jumps from ${last[k].toFixed(2)} to ${now[k].toFixed(2)}`); last = now; } }

// Deep skin stays deep, fair skin fair.
const tones = [[0.30, 1, 0], [0.42, 0.7, 0.1], [0.50, 0.3, 0.3], [0.56, 0, 0.9]].map(([face, deep, fair]) => edit({ face, deep, fair, back: 0.6, sky: 0.88 }).ends);
for (let i = 1; i < tones.length; i++) assert.ok(tones[i] > tones[i - 1] + 0.03, `people of different skin side by side: ${tones.map((x) => x.toFixed(2))}`);

// A white shirt shows how much light there is: then a dark face is a dark face. Friends: the brightest face must not burn out.
const shirt = [0.3, 0.93].map((shirt) => edit({ face: 0.42, shirt, back: 0.5 }).light), friends = edit({ face: 0.45, back: 0.4, place: ROOM, faces: [{ L: 0.45, less: 0, deep: 0.3, fair: 0.3 }, { L: 0.76, less: 0, deep: 0.3, fair: 0.3 }] });
assert.ok(shirt[1] < 0.75 * shirt[0], `light on a face over a dark shirt ${shirt[0].toFixed(2)}, over a white one ${shirt[1].toFixed(2)}`);
assert.ok(ex(lg(0.76) + friends.light) < 0.86, `the brighter one of two friends ends at ${ex(lg(0.76) + friends.light).toFixed(2)}`);

// A back needs less light than a face. Where next to nothing was recorded, more light would show noise; dark skin is no such case.
const facing = edit({ face: 0.38, sky: 0.88 }), behind = edit({ face: 0.38, sky: 0.88, bare: true }), window = { face: 0.27, back: 0.97, shirt: 0.15, place: ROOM, seen: [0, 0] }, rich = edit(window), noInfo = edit({ ...window, tint: [-0.07, -0.07] }), deepOne = edit({ ...window, tint: [-0.03, -0.03], deep: 1, fair: 0 }), paleOne = edit({ ...window, tint: [-0.03, -0.03], deep: 0 });
assert.ok(behind.light > 0.3 && behind.light < 0.75 * facing.light, `someone from behind ${say(behind)}, a face ${say(facing)}`);
assert.ok(noInfo.light > 0.5 && noInfo.light < 1.05 && rich.light > noInfo.light + 0.1 && deepOne.light > paleOne.light, `almost black in front of a window: ${noInfo.light.toFixed(2)}, with colour in it ${rich.light.toFixed(2)}, deep skin ${deepOne.light.toFixed(2)}, other skin ${paleOne.light.toFixed(2)}`);

// What was tapped gets light, also a black cat, but never more than looks real. The spot may be so small that the sample of the photo has nothing of it.
{
  const tap = { skin: null, faces: [], aim: { x: 0.5, y: 0.5 }, place: ROOM }, cup = edit({ ...tap, face: 0.62, shirt: 0.62 }), cat = edit({ ...tap, face: 0.12, shirt: 0.12, silhouette: 1 }), tiny = edit({ ...tap, person: false, hasPerson: true, middle: 0.6 }), tinyDark = edit({ ...tap, person: false, hasPerson: true, middle: 0.1 });
  for (const [what, o, lo, hi] of [['a cup', cup, 0.3, 0.6], ['a black cat', cat, 0.8, 1.65], ['a spot', tiny, 0.3, 0.6], ['a dark spot', tinyDark, 0.8, 1.65]]) { assert.ok(o.light > lo && o.light < hi && o.all < 1, `tapped: ${what} gets ${o.light.toFixed(2)}, everything ${o.all.toFixed(2)}`); assert.match(o.told, /what you tapped/); }
}

// ── Colour: one correction for the whole picture ──
const warm = [0.02, 0.07], lamp = edit({ tint: warm, place: ROOM }), dusk = edit({ tint: warm, place: { ...DAY, day: 0, golden: 1 } }), blue = edit({ tint: [-0.01, -0.05] }), neutral = edit();
// White things lose some more of the light that is left. Not in the evening sun, and there is nothing to lose where the light is white or blue.
assert.ok(lamp.rest[2] > 0.3 && Math.hypot(lamp.rest[0], lamp.rest[1]) > 0.015 && Math.hypot(lamp.rest[0], lamp.rest[1]) < 0.7 * Math.hypot(...warm), `light left under a lamp: ${lamp.rest.map((x) => x.toFixed(3))}`);
assert.ok(dusk.rest[2] === 0 && blue.rest[2] === 0 && Math.hypot(neutral.rest[0], neutral.rest[1]) < 1e-6, `light that white things lose: evening ${dusk.rest[2]}, blue light ${blue.rest[2]}, white light ${neutral.rest.map((x) => x.toFixed(3))}`);
assert.ok(lamp.cast[1] > 0.4 * warm[1] && lamp.cast[1] < warm[1], `most of the yellow of a lamp goes, not all of it: ${lamp.cast[1].toFixed(3)} of ${warm[1]}`);
assert.ok(dusk.cast[1] < 0.5 * lamp.cast[1], `evening light stays warm: ${dusk.cast[1].toFixed(3)}`); assert.match(dusk.told, /evening colours kept/); assert.match(lamp.told, /yellow light removed/);
assert.ok(dusk.deep < 0.5 * neutral.deep, `evening skies keep their colours: ${dusk.deep.toFixed(2)}, by day ${neutral.deep.toFixed(2)}`);
const sun = edit({ tint: warm, place: DAY }); assert.ok(sun.cast[1] > 0 && sun.cast[1] < 0.6 * lamp.cast[1], `sunlight by day stays as well: ${sun.cast[1].toFixed(3)}`);
assert.ok(blue.cast[1] < -0.02 && Math.hypot(...neutral.cast) < 0.004, `blue light ${blue.cast[1].toFixed(3)}, neutral light ${Math.hypot(...neutral.cast).toFixed(3)}`);
// Skin: what is a colour that skin has stays as it is, whatever it is.
const skinOf = (hue, much, more = {}, look = 'g7x', over = {}) => {
  const s = scene({ seen: [0, 0], ...more }); s.skin.u = much * Math.cos(hue); s.skin.v = much * Math.sin(hue); const V = plan(s, { ...lookParams(look), ...over }), [a, b] = V.from, [c, d] = V.turn;
  return { V, hue: Math.atan2(V.to[1], V.to[0]), much: Math.hypot(...V.to), moved: Math.hypot(V.to[0] - V.from[0], V.to[1] - V.from[1]), white: Math.hypot(V.to[0] - a * c + b * d, V.to[1] - a * d - b * c) };      // white: the colour that something white gets from it
};
const shade = { face: 0.36, sky: 0.88 }, tell = (o) => `hue ${o.hue.toFixed(2)}, colour ${o.much.toFixed(3)}`;
for (const [more, much] of [[{}, [0.08, 0.1, 0.12]], [shade, [0.105, 0.115]]]) for (const hue of [0.77, 0.82, 0.88, 0.91]) for (const c of much) { const o = skinOf(hue, c, more); assert.ok(o.moved < 0.003, `skin of a natural colour (hue ${hue}, colour ${c}) becomes ${tell(o)}`); }
// Tanned and brown skin keeps its warmth, also where the app adds light: with a firmer limit people looked grey, and judges who did not know which was which liked them less.
for (const [more, much] of [[{}, 0.125], [shade, 0.14], [{ deep: 1, fair: 0, face: 0.45 }, 0.15]]) { const o = skinOf(0.8, much, more); assert.ok(o.much > 0.96 * much, `warm skin of colour ${much} becomes ${tell(o)}`); }
// Pale skin stays pale, but not grey: it gets a little more of the colour it has, also where it was nearly burnt out. In the shade it is the shade that took the colour: there it gets more. What is white stays white.
{
  const [pale, bright, grey] = [{}, { face: 0.93, back: 0.8, shirt: 0.9 }, shade].map((more) => skinOf(0.8, 0.035, more));
  assert.ok(pale.much > 0.045 && pale.much < 0.065 && bright.much > 0.045 && bright.much < 0.065 && grey.much > 0.06 && grey.much < 0.11, `pale skin: ${tell(pale)}, nearly burnt out ${tell(bright)}, in the shade ${tell(grey)}`);
  for (const [what, o, most] of [['pale skin', pale, 0.002], ['skin that is nearly burnt out', bright, 0.002], ['no colour at all', skinOf(0.8, 0.012, { face: 0.93 }), 0.002], ['skin in the shade', grey, 0.04]]) assert.ok(o.white < most, `${what}: something white gets a colour of ${o.white.toFixed(4)}`);
}
// Yellow light that is taken out of a room must not turn people pink: who looked natural in the photo still does.
for (const place of [ROOM, DAY]) for (const hue of [0.70, 0.76, 0.85]) { const o = skinOf(hue, 0.09, { seen: [0.005, 0.045], tint: [0.005, 0.045], place }), [a, b] = o.V.from; assert.ok(Math.atan2(b, a) < hue - 0.08 && o.hue > Math.min(hue, 0.76) - 0.07, `yellow light goes, skin of hue ${hue} would get hue ${Math.atan2(b, a).toFixed(2)} and becomes ${tell(o)}`); }
// Only under a red lamp cloth can be mistaken for skin and the other way round. An orange shirt in a hall with warm lamps is a shirt.
{ const bar = { face: 0.32, back: 0.12, shirt: 0.2, place: { ...ROOM, night: 1 } }, [red, orange] = [0.35, 0.78].map((hue) => skinOf(hue, 0.28, bar).V.neon); assert.ok(red > 0.9 && orange === 0, `cloth counts as skin: under a red lamp ${red.toFixed(2)}, in a warm hall ${orange.toFixed(2)}`); }
// Pink, yellow and orange skin goes back most of the way, all the more where the app adds light; it does not jump, and pinker stays pinker.
for (const look of LOOKS) for (const much of [0.06, 0.12, 0.2]) for (const more of [{}, shade]) {
  const pink = skinOf(0.25, much, more, look.id), yellow = skinOf(1.45, much, more, look.id); let last = null;
  assert.ok(pink.hue > (much < 0.15 ? 0.58 : 0.41) && pink.hue < 0.75 && yellow.hue < (much < 0.15 ? 1.18 : 1.30) && yellow.hue > 0.90 && Math.max(pink.much, yellow.much) < 0.2, `${look.name}: pink skin of colour ${much} becomes ${tell(pink)}, yellow skin ${tell(yellow)}`);
  for (let hue = 0; hue < 1.6; hue += 0.02) { const o = skinOf(hue, much, more, look.id); if (last) assert.ok(o.hue > last.hue - 1e-6 && Math.abs(o.hue - last.hue) < 0.06, `${look.name}: skin of hue ${(hue - 0.02).toFixed(2)} and ${hue.toFixed(2)} becomes ${tell(last)} and ${tell(o)}`); last = o; }
}
{ const [good, lit] = [{}, shade].map((more) => skinOf(0.8, 0.28, more)); assert.ok(good.much < 0.215 && lit.much < good.much - 0.015 && lit.much > 0.12, `orange skin of colour 0.28: ${tell(good)}; where light is added ${tell(lit)}`); }
{ const [pale, usual, brown] = [0, 0.5, 1].map((tan) => skinOf(0.8, 0.11, {}, 'g7x', { tan })); assert.ok(pale.much < 0.92 * usual.much && brown.much > 1.08 * usual.much, `Tan: ${tell(pale)}; ${tell(usual)}; ${tell(brown)}`); }
{ const s = skinOf(-0.6, 0.30); assert.ok(s.moved > 0.03 && s.moved < 0.12, `under a violet lamp people stay violet in part: ${tell(s)}, moved by ${s.moved.toFixed(3)}`); }

// In a room where everything is orange that is the point of the photo: less light is added there, and skin keeps some of that colour, or it would look grey.
{
  const room = { face: 0.42, tint: [0.14, 0.14], colours: 0, seen: [0.04, 0.04], place: ROOM }, all = scene(room), only = scene(room); for (let i = 0; i < only.probe.length; i += PROBE) if (!only.probe[i + 1]) only.probe[i + 5] = only.probe[i + 6] = 0;
  const [more, less] = [only, all].map((s) => plan(s, lookParams('g7x'))), [a, b] = [less, more].map((V) => Math.hypot(...V.to)); assert.ok(less.all + less.people < 0.8 * (more.all + more.people), `light in an orange room ${(less.all + less.people).toFixed(2)}, in a white one ${(more.all + more.people).toFixed(2)}`);
  assert.ok(a > b && a > 0.17 && a < 0.24, `skin in an orange room: ${a.toFixed(3)}, in a white one ${b.toFixed(3)}`);
}

// Haze: a grey veil over everything goes. If the darkest there is lies on somebody's skin, it is a shadow and stays.
{
  const hazy = (part) => { const s = scene({ face: 0.45 }); for (let i = 0; i < s.probe.length; i += PROBE) s.probe[i] = Math.max(s.probe[i], s.probe[i + 3] > 0.6 ? part : 0.30); return plan(s, lookParams('g7x')).veil; }, veil = hazy(0.45), shadow = (() => { const s = scene({ face: 0.45 }); let k = 0; for (let i = 0; i < s.probe.length; i += PROBE) s.probe[i] = s.probe[i + 3] > 0.6 ? (k++ % 3 ? 0.45 : 0.22) : Math.max(s.probe[i], 0.30); return plan(s, lookParams('g7x')).veil; })();
  assert.ok(veil > 0.012 && shadow < 0.3 * 0.22 ** 3 + 1e-6, `haze taken away: ${veil.toFixed(4)}, with a shadow on skin ${shadow.toFixed(4)}`);
}

// ── What must not change ──
for (const look of LOOKS) {      // strength 0 is the photo itself
  const V = edit({ face: 0.35, sky: 0.9, tint: warm }, look.id, { strength: 0 });
  for (const k of ['all', 'people', 'back', 'veil', 'clarity', 'sharp', 'glow', 'grain', 'smooth', 'clean', 'colour', 'fill']) assert.ok(Math.abs(V[k]) < 1e-9 || k === 'fill', `${look.name}, strength 0: ${k} is ${V[k]}`);
  assert.equal(V.told, '', 'nothing to tell');
  assert.ok(V.white === 1 && V.gain.every((g) => Math.abs(g - 1) < 1e-9) && Math.max(...V.contrast.map(Math.abs)) < 1e-9 && Math.hypot(V.to[0] - V.from[0], V.to[1] - V.from[1]) < 1e-9, `${look.name}, strength 0 leaves the photo alone`);
}
// What it says is about the photo, also when the edit is turned down.
for (const strength of [0.1, 0.4, 0.8, 1]) assert.match(edit({ face: 0.30, back: 0.14, shirt: 0.2, place: { ...ROOM, night: 1 } }, 'g7x', { strength }).told, /^Dark place/, `strength ${strength}`);
// A black and white photo gets no colours, a silhouette no light, and a picture without anybody no flash.
const grey = plan((() => { const s = scene({ face: 0.45, sky: 0.88 }); for (let i = 0; i < s.probe.length; i += PROBE) s.probe[i + 5] = s.probe[i + 6] = 0; s.skin.u = s.skin.v = 0; return s; })(), lookParams('g7x')), black = edit({ face: 0.12, sky: 0.8, silhouette: 1 }), empty = edit({ person: false });
assert.ok(grey.skin === 0 && grey.colour === 0 && grey.gain.every((g) => Math.abs(g - 1) < 1e-6) && grey.people > 0.3, `black and white: skin ${grey.skin}, colours ${grey.colour}, light ${grey.people.toFixed(2)}`);
assert.ok(Math.abs(black.light) < 0.05 && black.ends < 0.2, `a silhouette stays one: ${say(black)}`); assert.ok(empty.people === 0 && Math.abs(empty.all) < 0.15, `nobody there: ${say(empty)}`);
// Where nobody can tell where a person ends, everything gets the same light: no outline.
const vague = edit({ face: 0.35, sky: 0.88, doubt: 0.5 }), clear = edit({ face: 0.35, sky: 0.88 });
assert.ok(vague.people < 0.75 * clear.people && Math.abs(vague.light - clear.light) < 0.05, `an unsure outline: ${vague.people.toFixed(2)} more on the person, a clear one ${clear.people.toFixed(2)}`);

// ── The looks differ ──
const night = edit({ face: 0.5, back: 0.3, place: ROOM }, 'night'), plain = edit({ face: 0.5, back: 0.3, place: ROOM }), none = edit({ face: 0.35, sky: 0.88 }, 'clean');
assert.ok(night.people > plain.people + 0.2 && night.back < plain.back - 0.4, `Night: more light on people (${night.people.toFixed(2)}, G7X ${plain.people.toFixed(2)}), less behind (${night.back.toFixed(2)}, ${plain.back.toFixed(2)})`);
assert.ok(none.people === 0 && Math.abs(none.back) < 1e-9, 'Clean adds no light on people'); assert.match(none.told, /no light/i);

console.log('edit test passed');
