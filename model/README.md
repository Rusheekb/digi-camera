# The people finder

Finds hair, skin, face and clothes in a photo, on the device. digi uses it to
light the person and the background separately.

| file | what it is |
|---|---|
| `people.bin` | the network's weights, 4.3 MB |
| `nn.wasm` | a small engine that runs it, 22 KB, built from `src/nn.c` |
| `../js/nn.js` | loads the two and runs them |
| `src/convert.py` | makes `people.bin` from the original model file |
| `src/build.sh` | compiles `src/nn.c` |
| `src/test/` | compares the result with the original |

## Where the network comes from

It is Google's **MediaPipe Multiclass Selfie Segmentation** (256 x 256), by Adel
Ahmadyan, Google. [Model card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf),
[original file](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite).
The model card licenses it under the Apache License, Version 2.0, a copy of
which is in `LICENSE`.

**What was changed:** consecutive linear layers were merged, which does not change
the result, and the weights are stored as 8 and 16 bit integers, which changes it
slightly. The file format is our own. Nothing was retrained.

What the model card says about its limits applies here too: masks are not pixel
perfect, and they get worse in poor light, with strong backlight, noise, motion
and things in front of the person. It also finds people with the darkest skin
somewhat less exactly than others (mean overlap 68% against 77% for everyone).

## Why not use MediaPipe itself

The current version of its web package (`@mediapipe/tasks-vision` 1.5.0) contains
code that reports usage to a Google server. digi promises that nothing leaves the
device, so it runs the network with its own engine, which has no code for network
access at all. It is also smaller (22 KB instead of 13.8 MB) and was about
twice as fast in our test.

## Accuracy

Compared with the original on 232 photos: the person mask overlaps by 99.5% on
average and 90.6% in the worst photo. No photo showed a visible change, meaning a
connected area of at least 0.1% of the frame that is more than one or two pixels
wide. The worst photos are ones where the original is undecided as well. 29 of the
232 photos were also used to choose which layers get 16 bits.

## Speed

One run takes about 0.2 s in Chromium on a shared 4-core server (2.3 GHz), one
thread. It needs WebAssembly SIMD: Chrome 91, Firefox 89, Safari 16.4 or newer.
Not measured on phones.

## Rebuild

```sh
model/src/build.sh                      # needs clang and wasm-ld (18 was used)
pip install numpy tflite
python -I model/src/convert.py selfie_multiclass_256x256.tflite model/people.bin \
  --precise 1,3,5,6,8,9,11,13,14,16,18,23,24,28,33,34,38,43,44,48,53,63,73,83,93,95,100,105,110,115,117,119,121,123,124
```

`convert.py --list` prints the network's operations with their numbers. The
comments at the top of `nn.c` explain how the engine works.

To check a change:

```sh
pip install opencv-python-headless ai_edge_litert
cd model/src/test
python -I prep.py <folder with .jpg files> data
python -I reference.py selfie_multiclass_256x256.tflite data reference.f32
node compare.mjs ../../nn.wasm ../../people.bin data reference.f32
```

## File format of people.bin

Little endian, everything 4 bytes wide unless noted.

1. Header, 64 bytes: magic number `DNN1` (0x314E4E44), size of parts 1 and 2 in bytes, number of operations, input width
   and height, output width, height and channels, arena size in bytes, place of the input picture in the arena; two floats
   `scale` and `bias` (network input = pixel * scale + bias); four unused.
2. One record of 80 bytes per operation, in the order of `struct Op` in `nn.c`: kind, two inputs (numbers of earlier
   operations or -1), whether to compute all rows at once, rows per step, activation function, place in the arena, height,
   width, channels, rows that are kept, filter height and width, stride, padding at the top and left, weight format
   (0 float32, 1 float16, 2 int8, 3 int16), and the places of weights, scales and biases, counted from the end of part 2.
3. The constants, each aligned to 4 bytes. Convolution weights are ordered [output channel][row][column][input channel],
   depthwise ones [row][column][channel]. Scales and biases are float32.
