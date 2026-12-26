// How much do two sets of probabilities (256 x 256 x channels) differ as segmentations? Used by compare.mjs.
const W = 256, H = 256, N = W * H;
const CLASSES = ['background', 'hair', 'body skin', 'face skin', 'clothes', 'other'];
const VISIBLE = Math.round(N / 1000);                              // a changed blob of 0.1 % of the frame

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const covered = n => n > N / 100;                                  // classes with less than 1 % of the frame do not count

function argmax(p, channels) {
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++)
    for (let k = 1; k < channels; k++) if (p[i * channels + k] > p[i * channels + out[i]]) out[i] = k;
  return out;
}

// Pixels in the largest connected blob of a mask, after an opening with a 3 x 3 square. The opening removes
// everything that is only one or two pixels wide, such as an outline that moved by a pixel.
function largestBlob(mask) {
  const square = [-W - 1, -W, -W + 1, -1, 0, 1, W - 1, W, W + 1], opened = new Uint8Array(N), stack = [];
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (square.every(d => mask[i + d])) for (const d of square) opened[i + d] = 1;
    }
  let largest = 0;
  for (let start = 0; start < N; start++) {
    if (!opened[start]) continue;
    let size = 0;
    opened[start] = 0;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop(), x = i % W;
      size++;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, i - W, i + W])
        if (opened[j]) { opened[j] = 0; stack.push(j); }
    }
    largest = Math.max(largest, size);
  }
  return largest;
}

export class Comparison {
  constructor(channels) { this.channels = channels; this.photos = []; }

  add(name, want, got) {
    const c = this.channels, iou = [];
    let error = 0;
    for (let i = 0; i < want.length; i++) error += Math.abs(want[i] - got[i]);
    if (c > 1) {
      const a = argmax(want, c), b = argmax(got, c);
      const inA = new Int32Array(c), inB = new Int32Array(c), inBoth = new Int32Array(c);
      for (let i = 0; i < N; i++) { inA[a[i]]++; inB[b[i]]++; if (a[i] === b[i]) inBoth[a[i]]++; }
      for (let k = 0; k < c; k++) iou.push(covered(inA[k]) ? inBoth[k] / (inA[k] + inB[k] - inBoth[k]) : NaN);
    }
    // the person mask: 1 - background, or the only channel
    const person = (p, i) => (c > 1 ? p[i * c] < 0.5 : p[i] > 0.5), changed = new Uint8Array(N);
    let both = 0, either = 0;
    for (let i = 0; i < N; i++) {
      const p = person(want, i), q = person(got, i);
      both += p && q; either += p || q; changed[i] = p !== q;
    }
    this.photos.push({
      name, iou, error: error / want.length, person: covered(either) ? both / either : NaN,
      changed: either - both, blob: largestBlob(changed),
    });
  }

  /** @returns {string[]} lines of text. list: how many of the visibly changed photos to name */
  report(list = 0) {
    const lines = [], { photos } = this;
    const row = (title, get) => {
      const values = photos.map(p => ({ name: p.name, iou: get(p) })).filter(p => p.iou >= 0).sort((a, b) => a.iou - b.iou);
      if (!values.length) return;
      lines.push(`  ${title.padEnd(11)} IoU mean ${mean(values.map(v => v.iou)).toFixed(4)}, worst ${values[0].iou.toFixed(3)} (${values[0].name})` +
        `, then ${values.slice(1, 4).map(v => v.iou.toFixed(3)).join(' ')}   [${values.length} photos]`);
    };
    if (this.channels > 1) CLASSES.forEach((title, k) => row(title, p => p.iou[k]));
    row('person mask', p => p.person);
    const visible = photos.filter(p => p.blob >= VISIBLE).sort((a, b) => b.blob - a.blob);
    lines.push(`  mean absolute error of the probabilities ${mean(photos.map(p => p.error)).toExponential(2)}, ` +
      `${(mean(photos.map(p => p.changed)) / N * 100).toFixed(3)} % of the person mask's pixels changed`);
    lines.push(`  photos with a visible change of the person mask: ${visible.length} of ${photos.length} ` +
      visible.slice(0, list).map(p => `${p.name} (${p.blob} pixels)`).join(', '));
    return lines;
  }
}
