// The last touch on a photo, in numbers: what the finished picture takes from the second
// look (blend.js), that no border is left in the light (calm.js), and where skin shines
// (shine.js). Runs in Node, without a browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calm, prepareCalm } from '../js/calm.js';
import { clamp } from '../js/maths.js';
import { wanted, correction } from '../js/blend.js';
import { shineOf, spanOf } from '../js/shine.js';
import { lackOf } from '../js/shape.js';

let seed = 5; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const w = 160, h = 200, n = w * h, grid = (f) => Float32Array.from({ length: n }, (_, i) => f(i % w, Math.floor(i / w)));
const finite = (maps, what) => { for (const v of maps) for (const x of v) assert.ok(Number.isFinite(x), `${what}: every number is one`); };

// ── No border in the light where the photo has none ──
{
  const gam = (x) => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055), lin = (v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  // base(x, y): the photo in 0..255; gain(x, y): how many times as much light the edit has there; who(x, y): how sure it is a person.
  const run = (base, gain, who, faces = []) => {
    const photo = new Uint8Array(n * 4), edit = new Uint8Array(n * 4), person = grid(who);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x, c = base(x, y); for (let j = 0; j < 3; j++) { photo[i * 4 + j] = c[j]; edit[i * 4 + j] = Math.min(255, gam(Math.min(1, lin(c[j]) * gain(x, y)))); } edit[i * 4 + 3] = 255 * person[i]; }
    const [l, a, b] = calm(prepareCalm(photo, w, h, person), edit, faces); finite([l, a, b], 'calm');
    return { l, a, b, ln: (x, y) => Math.log(gain(x, y)) / 3 + l[y * w + x] };      // ln of the lightness, which is about the third root of the light
  };
  const smooth = (x, y) => [150 - 40 * x / w, 140 - 30 * y / h, 130 - 20 * x / w], nobody = () => 0;
  const jump = (r, x, d) => { let s = 0; for (let y = 60; y < 140; y++) s += r.ln(x + d, y) - r.ln(x - d, y); return s / 80; };

  // A wall gets twice the light on the right of a line that is not there: the line goes.
  const wall = run(smooth, (x) => (x < 80 ? 1 : 2), nobody);
  assert.ok(Math.abs(jump(wall, 80, 3)) < 0.35 * Math.log(2) / 3, `${(300 * jump(wall, 80, 3) / Math.log(2)).toFixed(0)}% of a border in the light on a smooth wall is left`);

  // Where the wall ends in the photo as well, the light may change.
  const corner = run((x) => (x < 80 ? [60, 60, 66] : [190, 180, 170]), (x) => (x < 80 ? 1 : 2), nobody);
  assert.ok(jump(corner, 80, 3) > 0.7 * Math.log(2) / 3, `only ${(300 * jump(corner, 80, 3) / Math.log(2)).toFixed(0)}% of the light is left at an edge the photo has`);

  // The light of a flash ends where the person ends, if one can see where that is.
  const body = (x, y) => (Math.abs(x - 80) < 34 && y > 50 ? 1 : 0), lit = run((x, y) => (body(x, y) ? [176, 128, 104] : [70, 74, 84]), (x, y) => (body(x, y) ? 2.6 : 0.7), body, [{ x: 80, y: 90, size: 40 }]);
  assert.ok(lit.ln(80, 90) - lit.ln(20, 90) > 0.75 * Math.log(2.6 / 0.7) / 3, 'a person in the light of a flash stays brighter than the room');
  assert.ok(Math.abs(lit.l[90 * w + 80]) < 0.03, `a face changes its brightness by ${(100 * lit.l[90 * w + 80]).toFixed(1)}%`);

  // Teeth do not get darker with the white wall behind the person.
  const tooth = (x, y) => Math.abs(x - 80) < 9 && Math.abs(y - 100) < 4, smile = run((x, y) => (tooth(x, y) ? [246, 240, 228] : body(x, y) ? [130, 84, 62] : [250, 248, 244]), (x, y) => (body(x, y) ? 1 : 0.55), body, [{ x: 80, y: 90, size: 40 }]);
  assert.ok(smile.ln(80, 100) > -0.08, `white teeth in front of a wall that gets darker lose ${(-100 * smile.ln(80, 100)).toFixed(0)}% of their brightness`);

  // Light that changes slowly is left alone, and so is an edit that does nothing.
  for (const [what, gain, most] of [['slowly changing light', (x) => 1 + x / w, 0.02], ['no edit', () => 1, 0.004]]) {
    let worst = 0; for (const v of run(smooth, gain, nobody).l) worst = Math.max(worst, Math.abs(v));
    assert.ok(worst < most, `${what} is changed by ${(100 * worst).toFixed(1)}%`);
  }
}

// ── What the finished picture takes from the second look ──
// photo: lightness 0..1 and both colours (as in measure() of calm.js); first, second: what each edit changes of ln(lightness).
{
  const zero = () => new Float32Array(n), body = (x, y) => (Math.abs(x - 80) < 40 && y > 40 ? 1 : 0);
  const run = ({ photo, a = () => 0, b = () => 0, first = () => 0, second = () => 0, person = body, skin = () => 0, hair = () => 0, sky = () => 0, facing = null, lack = null, glints = null, brows = null, traits = null, was = null, faces = [], dusk = 0, amount = 1, rear = 1 }) => {
    const both = (f) => [grid(f), zero(), zero()], r = wanted({ w, h, O: [grid((x, y) => Math.log(photo(x, y))), grid(a), grid(b)], first: both(first), second: both(second), person: grid(person), skin: grid((x, y) => person(x, y) * skin(x, y)), hair: grid((x, y) => person(x, y) * hair(x, y)), sky: grid(sky), facing: facing && grid(facing), lack: lack && grid(lack), glints: glints && grid(glints), brows: brows && grid(brows), traits: traits && grid(traits), was: was && grid(was), face: 40, faces, dusk, amount, rear });
    finite([...r.on, ...r.back], 'blend'); return { on: (x, y) => r.on[0][y * w + x], tint: (x, y) => [r.on[1][y * w + x], r.on[2][y * w + x]], back: (x, y) => r.back[0][y * w + x], behind: (x, y) => [r.back[1][y * w + x], r.back[2][y * w + x]] };
  };
  const all = () => 1, tan = { a: () => 0.08, b: () => 0.13, skin: all };

  // Skin in the dark gets the light it lacks; skin that is bright already does not.
  const dim = run({ photo: () => 0.35, second: () => 0.5, ...tan }).on(80, 120), fair = run({ photo: () => 0.85, second: () => 0.3, ...tan }).on(80, 120);
  assert.ok(dim > 0.4 && fair < 0.03, `more light on dark skin: ${dim.toFixed(2)}, on bright skin: ${fair.toFixed(2)}`);
  // White cloth gets all of it, up to white; a coloured shirt only half.
  const white = run({ photo: () => 0.75, second: () => 0.18 }).on(80, 120), red = run({ photo: () => 0.5, second: () => 0.18, a: () => 0.3 }).on(80, 120);
  assert.ok(white > 0.15 && red < 0.11, `more light on a white shirt: ${white.toFixed(2)}, on a red one: ${red.toFixed(2)}`);
  // Black hair under a veil of light becomes black again; blond hair stays as it is.
  const black = run({ photo: () => 0.45, second: () => -0.55, hair: all }).on(80, 120), blond = run({ photo: () => 0.6, second: () => -0.1, hair: all }).on(80, 120);
  assert.ok(black < -0.35 && Math.abs(blond) < 0.02, `light on black hair: ${black.toFixed(2)}, on blond hair: ${blond.toFixed(2)}`);
  // Dark brown hair keeps its brown, hair that has turned blue loses that; a black shirt that is a little red becomes black.
  const [brown, blue, shirt] = [[0.10, 0.09, 1], [0, -0.10, 1], [0.10, 0.05, 0]].map(([a, b, hair]) => run({ photo: () => 0.2, a: () => a, b: () => b, hair: () => hair }).tint(80, 120));
  assert.ok(Math.min(...brown) > -0.01 && Math.max(...brown) < 0.05, `the colour of brown hair changes by ${brown.map((x) => x.toFixed(3))}`);
  assert.ok(blue[1] > 0.04 && shirt[0] < -0.04, `blue in black hair changes by ${blue[1].toFixed(3)}, red in a black shirt by ${shirt[0].toFixed(3)}`);
  // Pale blonde hair gets a little richer, chestnut hair in the sun does not.
  const [blonde, chestnut] = [[0.02, 0.10], [0.20, 0.25]].map(([a, b]) => run({ photo: () => 0.55, a: () => a, b: () => b, hair: all }).tint(80, 120));
  assert.ok(blonde[1] > 0.008 && Math.max(...chestnut.map(Math.abs)) < 0.005, `blonde hair gets ${blonde[1].toFixed(3)} yellower, chestnut hair ${chestnut.map((x) => x.toFixed(3))}`);
  // Shoulders and arms are richer than the face, in good light more than in the dark, and not brighter.
  for (const [dusk, richer] of [[0, 1.04], [1, 1.01]]) {
    const beach = run({ photo: () => 0.55, ...tan, dusk, faces: [{ x: 80, y: 70, size: 30 }] }), [face, chest] = [[80, 70], [80, 160]].map(([x, y]) => [beach.on(x, y), Math.hypot(...beach.tint(x, y).map((v, i) => v + [0.08, 0.13][i]))]);
    assert.ok(chest[0] < face[0] + 0.003 && chest[0] > face[0] - 0.05 && chest[1] > richer * face[1] && chest[1] < 1.15 * face[1], `light on face and chest: ${face[0].toFixed(3)}, ${chest[0].toFixed(3)}; colour: ${face[1].toFixed(3)}, ${chest[1].toFixed(3)}`);
  }
  // One side of a face in the shade gets softer, but not without a flash.
  // A chest keeps more of its shape than a face.
  const shade = (amount, faces, dusk = 1) => { const r = run({ photo: (x) => (x > 84 ? 0.45 : 0.62), ...tan, faces, amount, dusk }); return r.on(94, 120) - r.on(66, 120); }, close = [{ x: 80, y: 120, size: 60 }];
  assert.ok(shade(1, close) > 0.07 && Math.abs(shade(0, close)) < 0.01, `the shade gets lighter by ${shade(1, close).toFixed(2)}, without a flash by ${shade(0, close).toFixed(2)}`);
  assert.ok(shade(1, []) > 0.04 && shade(1, []) < 0.85 * shade(1, close), `on the body it gets lighter by ${shade(1, []).toFixed(2)}`);
  // In good light a face keeps more of the light it has.
  assert.ok(shade(1, close, 0) > 0.02 && shade(1, close, 0) < 0.7 * shade(1, close), `in good light the shade gets lighter by ${shade(1, close, 0).toFixed(2)}`);
  // Where the network says that light is missing there is more of it, but it only moves on skin: the whole does not get brighter.
  const said = run({ photo: () => 0.45, ...tan, faces: close, dusk: 1, lack: (x) => (x < 80 ? 0.3 : 0) }), [left, right] = [66, 94].map((x) => said.on(x, 120)), silent = run({ photo: () => 0.45, ...tan, faces: close, dusk: 1 }).on(80, 120);
  assert.ok(left - right > 0.05 && left - right < 0.2 && Math.abs((left + right) / 2 - silent) < 0.03, `light where it lacks: ${left.toFixed(2)}, where it does not: ${right.toFixed(2)}, without the network ${silent.toFixed(2)}`);
  // There is as much light on the skin as before, only spread in another way: what a bright side loses the rest gets.
  const sides = (x) => (x > 80 ? 0.80 : 0.50), spread = run({ photo: sides, ...tan, faces: close, dusk: 1 }), total = (f) => { let t = 0; for (let y = 60; y < 190; y += 2) for (let x = 46; x < 115; x += 2) t += f(x, y); return t; };
  const kept = total((x, y) => (sides(x) * Math.exp(spread.on(x, y))) ** 3) / total((x) => sides(x) ** 3);
  assert.ok(spread.on(105, 120) < -0.02 && spread.on(55, 120) > 0.02 && kept > 0.93 && kept < 1.10, `${(100 * kept).toFixed(0)}% of the light is still there; the bright side changes by ${spread.on(105, 120).toFixed(2)}, the other by ${spread.on(55, 120).toFixed(2)}`);
  // The network sees shapes, not edges. Where its light changes and the photo has no edge, there is no line either.
  const line = run({ photo: () => 0.45, ...tan, faces: close, dusk: 1, lack: (x) => (x < 80 ? 0.4 : -0.1) }), steepest = Math.max(...Array.from({ length: 60 }, (_, i) => Math.abs(line.on(51 + i, 120) - line.on(50 + i, 120))));
  assert.ok(steepest < 0.02, `the light on smooth skin changes by ${steepest.toFixed(3)} from one place to the next`);
  // Teeth and eyes get no darker and no other colour, whatever happens to the skin around them.
  const tooth = (x, y) => (Math.abs(x - 80) < 7 && Math.abs(y - 130) < 4 ? 1 : 0), grin = (glints) => { const r = run({ photo: (x, y) => (tooth(x, y) ? 0.86 : 0.5), a: (x, y) => (tooth(x, y) ? 0.005 : 0.08), b: (x, y) => (tooth(x, y) ? 0.03 : 0.13), skin: all, faces: close, dusk: 1, glints }); return [r.on(80, 130), Math.hypot(...r.tint(80, 130))]; }, seen = grin(tooth), unseen = grin(null);
  assert.ok(seen[0] > -0.03 && seen[0] > unseen[0] + 0.03 && seen[1] < 0.03, `teeth get ${(-100 * seen[0]).toFixed(0)}% darker (${(-100 * unseen[0]).toFixed(0)}% if nobody knows that they are teeth), their colour changes by ${seen[1].toFixed(3)}`);
  // At blue dusk the skin gets its warmth back, and the white of the eyes in it must not stay blue: it gets the same, until it is nearly neutral.
  const white2 = (glints) => { const r = run({ photo: (x, y) => (tooth(x, y) ? 0.6 : 0.4), a: (x, y) => (tooth(x, y) ? -0.02 : 0.05), b: (x, y) => (tooth(x, y) ? -0.12 : -0.02), skin: (x, y) => 1 - tooth(x, y), faces: close, dusk: 1, glints }); return [-0.12 + r.tint(80, 130)[1], -0.02 + r.tint(80, 110)[1]]; }, [clean, stained] = [white2(tooth), white2(null)];
  assert.ok(clean[0] > stained[0] + 0.02 && clean[0] < 0.06 && clean[1] > 0.05, `the white of an eye at dusk: ${clean[0].toFixed(3)} (${stained[0].toFixed(3)} if nobody knows what it is, -0.120 in the photo), the skin ${clean[1].toFixed(3)}`);
  // Eyebrows the maps take for hair are lit like the skin around them, or they would look painted. They stay darker than it, and lose the blue of cold light.
  const brow = (x, y) => (Math.abs(x - 80) < 12 && Math.abs(y - 100) < 3 ? 1 : 0), frown = (brows) => { const r = run({ photo: (x, y) => (brow(x, y) ? 0.25 : 0.42), a: (x, y) => (brow(x, y) ? 0 : 0.08), b: (x, y) => (brow(x, y) ? -0.03 : 0.12), second: (x, y) => (brow(x, y) ? -0.2 : 0.4), skin: (x, y) => 1 - brow(x, y), hair: brow, faces: close, dusk: 1, brows }); return [r.on(80, 100), r.on(80, 120), r.tint(80, 100)[1] - 0.03]; }, [black2, natural] = [frown(null), frown(brow)];
  assert.ok(natural[0] > 0.6 * natural[1] && natural[0] < 1.05 * natural[1] && black2[0] < 0.2 * black2[1] && natural[2] > 0.03 && Math.abs(natural[1] - black2[1]) < 0.02, `light on eyebrows ${natural[0].toFixed(2)}, on the skin ${natural[1].toFixed(2)}, without the map of eyebrows ${black2[0].toFixed(2)}; their yellow: ${natural[2].toFixed(3)}`);
  // Eyes stay as clear as in the photo when a face in the dark gets a lot of light, and are a little clearer than that.
  const iris = (x, y) => Math.hypot(x - 80, y - 100) < 3, socket = (x, y) => (Math.hypot(x - 80, (y - 100) * 1.4) < 9 ? 1 : 0), look = (traits, dusk) => { const r = run({ photo: (x, y) => (iris(x, y) ? 0.22 : 0.40), second: (x, y) => (iris(x, y) ? 0.75 : 0.45), ...tan, faces: close, dusk, traits }); return r.on(80, 100) - r.on(80, 116); }, [veiled, clear, sunny] = [look(null, 1), look(socket, 1), look(socket, 0)];
  assert.ok(clear < veiled - 0.05 && clear < -0.02 && clear > -0.45 && sunny < 0.04 && sunny > clear, `an eye loses ${(100 * veiled).toFixed(0)}% of its contrast, ${(100 * clear).toFixed(0)}% if one knows that it is one, in good light ${(100 * sunny).toFixed(0)}%`);
  // The fine shades of a face come back where the edits have wiped them out in the dark: here half of a pattern as wide as a lid or a side of the nose.
  const lids = (x) => Math.sin(2 * Math.PI * x / 16), fine = (dusk) => { const r = run({ photo: (x) => 0.4 * Math.exp(0.08 * lids(x)), first: (x) => -0.04 * lids(x), ...tan, faces: close, dusk }), all = (x) => 0.04 * lids(x) + r.on(x, 120); return [68, 84].reduce((t, x) => t + (all(x) - all(x + 8)) / 2, 0) / 0.16; }, [masked, kept2] = [fine(0), fine(1)];
  assert.ok(kept2 > 0.65 && kept2 < 1.1 && masked > 0.6 && masked < 1.1, `a face in the dark keeps ${(100 * kept2).toFixed(0)}% of its fine shades, in good light ${(100 * masked).toFixed(0)}%; the first edit has left 50%`);
  // Light from behind draws a line around an arm. In the dark, with more light, it would be white: it becomes like the skin beside it. In the sun it stays.
  const rim = (x) => x >= 40 && x < 43, arm = (x) => (x >= 40 && x < 100 ? 1 : 0), halo = (dusk) => { const r = run({ photo: (x) => (rim(x) ? 0.62 : arm(x) ? 0.38 : 0.2), a: (x) => (rim(x) ? 0 : 0.08), b: (x) => (rim(x) ? -0.03 : 0.12), second: () => 0.4, person: arm, skin: all, faces: [{ x: 80, y: 20, size: 60 }], dusk }); return Math.log(0.62 / 0.38) + r.on(41, 120) - r.on(52, 120); };
  assert.ok(halo(1) < 0.5 * halo(0) && halo(0) > 0.2, `a line of light around an arm is ${(100 * halo(1)).toFixed(0)}% brighter than the arm, in the sun ${(100 * halo(0)).toFixed(0)}%`);
  // A gap between an arm and the body that only the second look sees, and that the first edit has lit: it goes dark again.
  const hole = (x, y) => (Math.hypot(x - 80, y - 150) < 8 ? 1 : 0), dug = run({ photo: (x, y) => (hole(x, y) || !body(x, y) ? 0.2 : 0.45), ...tan, first: (x, y) => (body(x, y) ? 0.6 : 0), second: (x, y) => (body(x, y) && !hole(x, y) ? 0.7 : 0), person: (x, y) => body(x, y) * (1 - hole(x, y)), was: body, dusk: 1 });
  assert.ok(Math.abs(dug.back(80, 150) + 0.6 - dug.back(10, 150)) < 0.05 && Math.abs(dug.back(10, 150)) < 0.1, `light in a gap changes by ${dug.back(80, 150).toFixed(2)}, the first edit has added 0.60`);
  // Light that is added to a shadow is white: what was red in it has the colour of the other skin then.
  const glow = (x) => (x > 84 ? 1 : 0), patch = run({ photo: (x) => (glow(x) ? 0.34 : 0.60), a: (x) => (glow(x) ? 0.19 : 0.08), b: (x) => (glow(x) ? 0.10 : 0.13), ...{ skin: all }, faces: close, dusk: 1 }), reds = [100, 60].map((x) => patch.tint(x, 120)[0] + (glow(x) ? 0.19 : 0.08));
  assert.ok(reds[0] - reds[1] < 0.8 * 0.11, `a red shadow is ${(reds[0] - reds[1]).toFixed(3)} redder than the skin beside it, in the photo 0.110`);
  // A light spot has the colour of skin, not the blue of the window it comes from. A warmer one may stay warmer.
  const spot = (x, y) => (Math.hypot(x - 80, y - 110) < 5 ? 1 : 0), gleam = (a, b) => { const r = run({ photo: (x, y) => (spot(x, y) ? 0.78 : 0.55), a: (x, y) => (spot(x, y) ? a : 0.08), b: (x, y) => (spot(x, y) ? b : 0.13), skin: all, faces: close, dusk: 1 }); return [a + r.tint(80, 110)[0], b + r.tint(80, 110)[1]]; }, cool = gleam(0.03, -0.03);
  assert.ok(Math.min(...cool) > 0.02 && Math.atan2(cool[1], cool[0]) > 0.35, `the colour of a blue spot of light on skin: ${cool.map((x) => x.toFixed(3))}`);
  // Pale skin stays pale in good light. In the dark it has lost its colour, and gets it back.
  const [fair2, faded] = [0, 1].map((dusk) => { const t = run({ photo: () => 0.7, a: () => 0.045, b: () => 0.055, skin: all, faces: close, dusk }).tint(80, 120); return Math.hypot(0.045 + t[0], 0.055 + t[1]) / Math.hypot(0.045, 0.055); });
  assert.ok(fair2 < 1.75 && faded > fair2 + 0.2, `pale skin has ${fair2.toFixed(2)} times its colour in good light, ${faded.toFixed(2)} times in the dark`);
  // Light hair in the dark is lit like the skin beside it and shows its colour; dark hair and hair in good light are not.
  const locks = (L, dusk) => { const top = (x, y) => (y < 80 ? 1 : 0), r = run({ photo: (x, y) => (top(x, y) ? L : 0.45), a: () => 0.05, b: () => 0.06, second: () => 0.4, skin: (x, y) => 1 - top(x, y), hair: top, dusk }); return [r.on(80, 60), r.on(80, 140), r.tint(80, 60)[1]]; };
  const [pale, day, deep] = [locks(0.5, 1), locks(0.5, 0), locks(0.2, 1)];
  assert.ok(pale[0] > 0.7 * pale[1] && pale[2] > 0.03 && day[0] < 0.5 * day[1] && deep[0] < 0.5 * deep[1], `light on blonde hair in the dark ${pale[0].toFixed(2)} (skin ${pale[1].toFixed(2)}), in good light ${day[0].toFixed(2)}, on dark hair ${deep[0].toFixed(2)}`);
  // A cream top the map takes for skin is not lit like skin.
  const top = (x, y) => y > 130, cream = run({ photo: (x, y) => (top(x, y) ? 0.8 : 0.45), a: (x, y) => (top(x, y) ? 0.01 : 0.08), b: (x, y) => (top(x, y) ? 0.05 : 0.13), skin: all, dusk: 1, lack: (x, y) => (top(x, y) ? -0.4 : 0.2) }).on(80, 165);
  assert.ok(Math.abs(cream) < 0.06, `the light on a cream top changes by ${cream.toFixed(2)}`);
  // Lips stay red.
  const lip = (x, y) => Math.abs(x - 80) < 8 && Math.abs(y - 130) < 4, living = run({ photo: () => 0.55, a: (x, y) => (lip(x, y) ? 0.16 : 0.08), b: () => 0.11, skin: all, faces: [{ x: 80, y: 110, size: 40 }], dusk: 1 }), red2 = living.tint(80, 130)[0] - living.tint(80, 100)[0];
  assert.ok(red2 > 0.01 && red2 < 0.06, `lips get ${red2.toFixed(3)} redder than the face`);
  // Cold light makes lips mauve: they get back what is yellow in red. Lipstick that is really purple stays.
  const [mauve, purple] = [0.085, -0.02].map((blue) => { const r = run({ photo: () => 0.5, a: (x, y) => (lip(x, y) ? 0.16 : 0.08), b: (x, y) => (lip(x, y) ? blue : 0.10), skin: all, faces: [{ x: 80, y: 110, size: 40 }], dusk: 1 }); return blue + r.tint(80, 130)[1] - 0.10 - r.tint(80, 100)[1]; });
  assert.ok(mauve > 0 && mauve < 0.03 && purple < -0.06, `lips in cold light are ${mauve.toFixed(3)} yellower than the face (-0.015 in the photo), purple lipstick ${purple.toFixed(3)} (-0.120)`);

  // A phone in front of a bright sky, held by a hand nobody has found: the second look takes light away from it, and
  // from the sky beside it, where the map of the sky is unsure. No smoke around it.
  const phone = (x, y) => Math.abs(x - 135) < 10 && Math.abs(y - 60) < 22, beside = (x, y) => Math.abs(x - 135) < 14 && Math.abs(y - 60) < 26;
  const smoke = run({ photo: (x, y) => (phone(x, y) ? 0.2 : 0.93), second: (x, y) => (phone(x, y) ? -0.6 : beside(x, y) ? -0.2 : 0), sky: (x, y) => (phone(x, y) ? 0 : beside(x, y) ? 0.5 : 1), person: (x, y) => (x < 70 && y > 80 ? 1 : 0) });
  const veil = Math.max(...[[122, 60], [135, 35], [148, 70], [118, 88]].map(([x, y]) => Math.abs(smoke.back(x, y) - smoke.back(20, 20))));
  assert.ok(veil < 0.02 && smoke.back(135, 60) < -0.3, `around a dark phone the sky is off by ${(100 * veil).toFixed(0)}%, the phone by ${smoke.back(135, 60).toFixed(2)}`);
  // What is bright all over behind people steps back a little, a colourful landscape less than a pale room, and it keeps its colour. A dark room stays as it is.
  const land = run({ photo: () => 0.8, a: () => -0.05, b: () => -0.15 }), [open, bright, dark] = [land, run({ photo: () => 0.8 }), run({ photo: () => 0.25 })].map((r) => r.back(10, 20));
  assert.ok(bright < -0.05 && open < -0.02 && open > bright && Math.abs(dark) < 0.01, `light behind people: a landscape ${open.toFixed(2)}, a white room ${bright.toFixed(2)}, a dark one ${dark.toFixed(2)}`);
  // Behind somebody in the dark it stays about as bright as it was; in good light it gets darker, and so it does if the look or the slider wants that.
  const [evening, noon, meant] = [[1, 1], [0, 1], [1, 0]].map(([dusk, rear]) => { const r = run({ photo: (x, y) => (body(x, y) ? 0.35 : 0.5), first: (x, y) => (body(x, y) ? 0.2 : -0.3), dusk, rear }); return r.back(10, 20) - 0.3; });
  assert.ok(evening > -0.12 && noon < -0.25 && meant < -0.25, `light behind somebody in the dark: ${evening.toFixed(2)}, in good light ${noon.toFixed(2)}, if it is meant to get dark ${meant.toFixed(2)}`);
  // What the first edit has darkened there keeps its colour, but a blue sky gets no bluer.
  const warm = run({ photo: () => 0.8, a: () => 0.05, b: () => 0.15 }).behind(10, 20)[1], cold = land.behind(10, 20)[1];
  assert.ok(warm > 0.004 && cold > 0 && cold < 0.02, `the yellow of a warm wall behind people changes by ${warm.toFixed(3)}, the blue of a sky by ${cold.toFixed(3)}`);
}

// ── Black, white, tiny and narrow pictures, faces at the edge of the picture ──
for (const [cw, ch] of [[8, 8], [8, 300], [300, 9]]) for (const v of [0, 255, 128]) for (const full of [false, true]) {
  const k = cw * ch, some = () => Uint8Array.from({ length: k * 4 }, () => 255 * rnd()).buffer;
  const out = correction({ photo: new Uint8Array(k * 4).fill(v).buffer, first: some(), second: full ? some() : null, parts: full ? some() : null, w: cw, h: ch, of: `${cw} ${ch} ${v}`, faces: [{ x: 0, y: ch, size: 4 }], span: 4, amount: 1 });
  for (const m of [out.on, out.back]) assert.ok(m.length === k * 4 && m.every((x) => (x & 0x7c00) !== 0x7c00), `${cw} x ${ch}, all ${v}, ${full ? 'both looks' : 'one look'}`);
}

// ── Where skin shines ── The mean of many faces, seen from the front and turned to the side.
{
  const mean = JSON.parse(await readFile(new URL('./face.json', import.meta.url))), size = 0.42 * h;      // x, y, z of 468 points; 1 is the size of the face
  const face = (turn) => { const c = Math.cos(turn), s = Math.sin(turn), P = new Float32Array(468 * 3); for (let i = 0; i < 468; i++) { const [x, y, z] = mean.slice(i * 3, i * 3 + 3); P[i * 3] = 0.5 + (x * c + z * s) * size / w; P[i * 3 + 1] = 0.5 + y * size / h; P[i * 3 + 2] = (z * c - x * s) * size / w; } return { P }; };
  const whole = grid(() => 1), looks = [{ w: 4, h: 4, n: new Float32Array(48), m: new Float32Array(16), d: new Float32Array(16), s: new Float32Array(16) }];      // the shape network has seen nobody
  const at = (f, i) => Math.floor(f.P[i * 3 + 1] * h) * w + Math.floor(f.P[i * 3] * w), share = (m, over) => m.reduce((a, x) => a + (x > over ? 1 : 0), 0) / (size * size);
  const flat = grid(() => -1), shines = (points, skin = whole, form = looks, dusk = 0) => shineOf(points, w, h, form, skin, flat, size, dusk), front = face(0), a = shines([front]).shine, side = face(0.75), b = shines([side]).shine;
  assert.ok(Math.abs(spanOf([front], w, h) * h - size) < 0.1 * size, 'the size of the face');
  let top = 0; a.forEach((x, i) => { if (x > a[top]) top = i; }); const lips = Math.max(a[at(front, 0)], a[at(front, 17)]);
  assert.ok(a[top] > 90 && Math.abs(top % w - w / 2) < 0.05 * size && lips < 30, `it shines the most (${a[top]}) ${((top % w - w / 2) / size).toFixed(2)} beside the middle of the face, and on the lips ${lips}`);
  assert.ok(share(a, 60) > 0.002 && share(a, 60) < 0.10, `${(100 * share(a, 60)).toFixed(1)}% of a face shines`);
  assert.ok(share(b, 60) < 0.05, `${(100 * share(b, 60)).toFixed(1)}% of a face seen from the side shines`);
  assert.equal(Math.max(...shines([], grid(() => 0)).shine), 0, 'nobody, no shine');
  assert.ok(Math.max(...shines([front], whole, looks, 1).shine) > a[top], 'in the dark a face shines more');

  // An arm, round, from the left to the right: it shines along its middle, less than a face, and more where the photo is brighter.
  const m = 32, arm = { w: m, h: m, n: new Float32Array(m * m * 3), m: new Float32Array(m * m).fill(1), d: new Float32Array(m * m), s: new Float32Array(m * m), g: new Float32Array(m * m * 3) };
  for (let i = 0; i < m * m; i++) { const y = ((Math.floor(i / m) + 0.5) / m - 0.5) * 2.2, up = clamp(-y, -0.98, 0.98); arm.n[i * 3 + 1] = up; arm.n[i * 3 + 2] = Math.sqrt(1 - up * up); arm.g[i * 3] = i % m < m / 2 ? 1.5 : 0; }
  const bright = grid((x) => (Math.abs(x - 120) < 5 ? -0.8 : -1.2)), limb = shineOf([], w, h, [arm], whole, bright, 0.2 * h, 1), row = (y) => { let t = 0; for (let x = 0; x < w; x++) t += limb.shine[y * w + x]; return t / w; }, part = (v, from) => { let t = 0; for (let y = 0; y < h; y++) for (let x = from; x < from + 8; x++) t += v[y * w + x]; return t; };
  assert.ok(row(Math.round(0.42 * h)) > 3 * row(Math.round(0.85 * h)), `an arm shines ${row(Math.round(0.42 * h)).toFixed(0)} along its middle, ${row(Math.round(0.85 * h)).toFixed(0)} below`);
  assert.ok(part(limb.shine, 116) > 1.2 * part(limb.shine, 40), 'an arm shines more where the photo shows that it does');
  assert.ok(limb.facing[(h / 2) * w + 80] > 240 && limb.facing[5 * w + 80] < 90, 'the middle of an arm looks into the lens, its upper side does not');
  // What the network says about missing light, as one number for each place: here 1.5 (ln of the light) on the left, that is 0.5 of the lightness.
  const lacks = lackOf([arm], w, h), said = (x) => (lacks[(h / 2) * w + x] - 127.5) / 127.5;
  assert.ok(Math.abs(said(20) - 0.5) < 0.02 && Math.abs(said(140)) < 0.02, `light is missing: ${said(20).toFixed(2)} and ${said(140).toFixed(2)}`);
  assert.equal(lackOf(looks, w, h), null, 'a network that says nothing about light');
}

console.log('light test passed');
