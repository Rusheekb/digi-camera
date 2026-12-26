// Compares the output of a model file with that of the reference interpreter, as numbers and as segmentations.
// usage: node compare.mjs nn.wasm model.bin <folder from prep.py> reference.f32 [every n-th photo] [photos to list]
// "every n-th" must be the same number that reference.py was called with.
import fs from 'node:fs';
import { createNet } from '../../../js/nn.js';
import { Comparison } from './metrics.mjs';

const [wasm, model, data, reference, step = '1', list = '0'] = process.argv.slice(2);
const net = await createNet(fs.readFileSync(wasm), fs.readFileSync(model));
const size = net.width * net.height * net.channels, pixels = net.width * net.height * 4;
const photos = fs.openSync(data + '/photos.rgba'), ref = fs.openSync(reference);
const names = fs.readFileSync(data + '/photos.txt', 'utf8').trim().split('\n');
const count = fs.statSync(reference).size / (size * 4), quality = new Comparison(net.channels);
let max = 0;
for (let i = 0; i < count; i++) {
  const rgba = new Uint8Array(pixels), want = new Float32Array(size);
  fs.readSync(photos, rgba, 0, pixels, i * step * pixels);
  fs.readSync(ref, new Uint8Array(want.buffer), 0, size * 4, i * size * 4);
  const got = net.run(rgba);
  for (let k = 0; k < size; k++) { const d = Math.abs(got[k] - want[k]); if (!(d <= max)) max = d; }
  quality.add(names[i * step], want, got);
}
console.log(`${model.split('/').pop()}: ${count} photos, largest difference of a probability ${max.toExponential(2)}`);
console.log(quality.report(+list).join('\n'));
