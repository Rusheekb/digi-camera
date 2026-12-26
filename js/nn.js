// nn.js: loads and runs the networks made by convert.py. No dependencies, no network access of its own.
// Works in the main thread, in a module worker and in Node.

const view = b => (b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength));

/**
 * @param {ArrayBuffer} wasmBytes   contents of nn.wasm
 * @param {ArrayBuffer} modelBytes  contents of a .bin file written by convert.py
 * @returns {Promise<{width: number, height: number, channels: number,
 *                    run: (rgba: Uint8Array | Uint8ClampedArray) => Float32Array, extra: () => Float32Array}>}
 *   run() takes width * height RGBA pixels and returns width * height * channels probabilities, row by row,
 *   the channels of a pixel next to each other. Every call returns a new array. extra() is the second, small
 *   result of that run, or empty if the network has none.
 */
export async function createNet(wasmBytes, modelBytes) {
  const file = view(modelBytes);
  const [magic, headBytes, , width, height, outWidth, outHeight, channels, , , , , , extraSize] = new Int32Array(file.slice(0, 64).buffer);
  if (magic !== 0x314e4e44) throw new Error('nn: not a model file');
  const { instance } = await WebAssembly.instantiate(view(wasmBytes));
  const { memory, reserve, plan, load, run, input, output, extra } = instance.exports;
  const put = (at, bytes) => new Uint8Array(memory.buffer).set(bytes, at);
  put(reserve(headBytes), file.subarray(0, headBytes));
  put(plan(file.length - headBytes), file.subarray(headBytes));
  load();
  return {
    width, height, channels,
    run(rgba) {
      if (rgba.length !== width * height * 4) throw new Error(`nn: expected ${width} x ${height} RGBA pixels`);
      put(input(), rgba);
      run();
      const at = output();
      return new Float32Array(memory.buffer.slice(at, at + outWidth * outHeight * channels * 4));
    },
    extra: () => new Float32Array(memory.buffer.slice(extra(), extra() + extraSize * 4)),
  };
}
