# The networks

digi lights the person and the background separately, and lets the light follow the shape of a face and a body. Four small neural networks tell it where people and faces are and what shape they have. They run on the device.

| file | what it is |
|---|---|
| `people.bin` | finds hair, skin, face and clothes, and the kind of scene, 4.3 MB |
| `find.bin` | finds faces, 0.2 MB |
| `face.bin` | places 478 points on a face, 1.4 MB |
| `shape.bin` | tells for every part of a photo which way it faces, how far away it is and how much light it lacks, 5.0 MB. It is loaded after the others, and the app works without it |
| `nn.wasm` | a small engine that runs them, 25 KB, built from `src/nn.c` |
| `../js/nn.js` | loads the engine and a network, and runs it |
| `../js/segment.js`, `../js/faces.js`, `../js/shape.js` | download the files, prepare the picture, read the results |
| `src/convert.py` | makes the `.bin` files from the original models |
| `src/scene.npz` | the part that tells the kind of scene |
| `src/build.sh` | compiles `src/nn.c` |
| `src/test/` | compares `people.bin` with the original |

**When a `.bin` file changes, put its new size into `FILES` or `MORE` in `../js/segment.js`.** The app recognises a damaged or old file only by its size. If the new file has the same size as the old one, change the name of the cache as well: `CACHE` in `../js/segment.js` and `MODEL` in `../sw.js`, the same name in both.

None of these networks recognises who someone is, and nothing they find is stored. The face points say where forehead, nose, cheeks, eyes, brows and lips are. From these places digi also estimates how deep the skin is, so that it does not wash it out.

## Where they come from

### People and faces

These three are from Google's **MediaPipe**, licensed under the Apache License, Version 2.0. A copy is in `LICENSE`.

| network | authors named on its model card | original |
|---|---|---|
| Multiclass Selfie Segmentation, 256 x 256 ([card](https://storage.googleapis.com/mediapipe-assets/Model%20Card%20Multiclass%20Segmentation.pdf)) | Adel Ahmadyan | [selfie_multiclass_256x256.tflite](https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite) |
| BlazeFace, short range ([paper](https://arxiv.org/abs/2006.10204)) | Valentin Bazarevsky, Yury Kartynnik, Artsiom Ablavatski | [blaze_face_short_range.tflite](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite) |
| Face Mesh V2 | Geng Yan, Ivan Grishchenko | `face_landmarks_detector.tflite` inside [face_landmarker.task](https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task), which is a zip file |

**What was changed:** in the people network, consecutive linear layers were merged, which does not change the result. In the face networks, the layers that give the results were joined and one unused result was left out. Most weights are stored as 8 and 16 bit integers and the small depthwise layers as 16 bit floats, which changes the results slightly. The file format is our own. The networks were not retrained.

**What was added:** the kind of scene. The segmentation network has to understand a picture before it can find people in it. digi takes one of its inner layers and averages it over the whole picture, which gives 384 numbers. From these it calculates four scores: indoors, night, golden hour, daylight. Only these weights were trained here, on photos sorted by hand. On photos left out of the training it is right for 91 to 92 of 100. Telling a room from the open air works for 95 of 100, golden hour from everything else for 94 to 95.

What the model cards say about limits applies here too. Masks are not pixel perfect, and they get worse in poor light, with strong backlight, noise, motion and things in front of the person. The segmentation finds people with the darkest skin somewhat less exactly than others (mean overlap 68% against 77% for everyone). Faces that are turned away, covered or very small may not be found; digi then lights the person without knowing the shape of the face.

### Shapes

`shape.bin` was trained for digi, because no network was found that is small enough and may be used freely. A photo goes in as a square of 320 x 320 pixels. What comes out is 160 x 160 places with ten numbers each: the direction a surface faces (three), how likely it is a person, the logarithm of its distance, how likely it is sky, how sure the network is about the direction, and the light that is missing there (three: the logarithm of the factor for green, and by how much red and blue differ from it). Distances only mean something compared with each other.

- **Built on** the first part of MobileNetV4 ([paper](https://arxiv.org/abs/2404.10518)), with the weights `mobilenetv4_conv_medium.e250_r384_in12k` from [timm](https://huggingface.co/timm/mobilenetv4_conv_medium.e250_r384_in12k), Apache License 2.0.
- **Learned from** two large networks. [DAViD](https://microsoft.github.io/DAViD) by Microsoft (MIT licence) knows which way people face and where they end. [Depth Anything 3](https://huggingface.co/depth-anything/DA3MONO-LARGE), the model DA3MONO-LARGE (Apache License 2.0), knows distances and the sky. Neither is part of digi: they only labelled the photos it was trained on.
- **Trained on** 6,515 everyday photos of people from [Open Images](https://storage.googleapis.com/openimages/web/index.html) (listed there as CC BY 2.0), cut, turned, darkened and tinted in 120,000 different ways. The photos are not in this repository.
- **Taught good light with** 3,464 photos from the same collection, picked by calculation from about 19,700, in which people already stand in soft light from the front. Their light was taken away and bad light put in its place, worked out from the shapes: lamps from the side and from above with the shadows they cast, a bright background behind dark people, dim rooms. The network had to say how much light every place needs to look like the original again. That took another 90,000 samples.

## Why not use MediaPipe itself

The current version of its web package (`@mediapipe/tasks-vision` 1.5.0) contains code that reports usage to a Google server. digi promises that nothing leaves the device, so it runs the networks with its own engine, which has no code for network access at all. It is also much smaller (25 KB instead of 13.8 MB), and it ran the segmentation about twice as fast in our test.

## Accuracy

- **People.** Compared with the original on 232 photos, the person mask overlaps by 99.5% on average and 90.6% in the worst photo. No photo showed a visible change, meaning a connected area of at least 0.1% of the frame that is more than one or two pixels wide. The worst photos are ones where the original is undecided as well. 29 of the 232 photos were also used to choose which layers get 16 bits.
- **Face points.** Compared with the original on 99 faces. For each face we took the average distance of its points from the original's, in pixels of the 256 x 256 picture the network sees. It is at most 1 for half of the faces, less than 3 for 90% of them, and 6.6 for the worst one.

- **Shapes.** Compared with the two large networks on 216 stock photos that were not used for training. The direction is 20 degrees off on average, 16 for the half of the places the network is surer about. People overlap by 85%. In the logarithm of distance it is off by 0.25 on people and by 0.33 behind them, which is about a quarter and a third of the distance. In very dark photos everything is slightly worse (21 degrees, 83%). Before the network also learned about light it was a little better (19 degrees, 87%). This is rough, so digi never uses these numbers directly: see "The second look" in [docs/RESEARCH.md](../docs/RESEARCH.md). Storing the weights as 8 and 16 bit integers turns the directions by 0.2 degrees.

## Speed

On a shared 4-core server (2.3 GHz), one thread, in Node:

| network | time per run | multiplications | memory |
|---|---|---|---|
| people | 0.11 s | 3,655 million | 6.7 MB |
| face points | 7 ms, run twice per face | 113 million | 2.7 MB |
| face finder | 2 to 5 ms | 31 million | 0.8 MB |
| shapes | 0.08 s | 2,474 million | 9.0 MB |

A photo takes several runs, since small people and faces get a closer look. The engine needs WebAssembly SIMD, and digi runs it in a module worker: Chrome 91, Firefox 114, Safari 16.4 or newer. Not measured on phones.

## Rebuild

```sh
model/src/build.sh                      # needs clang and wasm-ld (18 was used)
pip install numpy tflite
cd model
python -I src/convert.py selfie_multiclass_256x256.tflite people.bin --head src/scene.npz \
  --precise 1,3,5,6,8,9,11,13,14,16,18,23,24,28,33,34,38,43,44,48,53,63,73,83,93,95,100,105,110,115,117,119,121,123,124
python -I src/convert.py face_landmarks_detector.tflite face.bin \
  --precise 1,3,6,9,12,15,34,43,58,77,80,86,89,96,102,108,114,117,120,207,210
python -I src/convert.py blaze_face_short_range.tflite find.bin --weights int16
```

`--precise` names the operations whose weights get 16 bits instead of 8. `convert.py --list` prints the operations of a network with their numbers. To choose operations of `people.bin`, print the list without `--head`: the head adds three operations in the middle, and all later numbers move by three. The comments at the top of `nn.c` explain how the engine works.

To check a change to `people.bin`:

```sh
pip install opencv-python-headless ai_edge_litert
cd model/src/test
python -I prep.py <folder with .jpg files> data
python -I reference.py selfie_multiclass_256x256.tflite data reference.f32
node compare.mjs ../../nn.wasm ../../people.bin data reference.f32
```

## File format of the .bin files

Little endian, everything 4 bytes wide unless noted.

1. Header, 64 bytes: magic number `DNN1` (0x314E4E44), size of parts 1 and 2 in bytes, number of operations, input width and height, output width, height and channels, size in bytes of the working memory for intermediate results (the "arena"), place of the input picture in it; two floats `scale` and `bias` (network input = pixel * scale + bias); place and size of a second, small result (the kind of scene), or 0; two unused.
2. One record of 80 bytes per operation, in the order of `struct Op` in `nn.c`: kind, two inputs (numbers of earlier operations or -1), whether to compute all rows at once (1) or only when a later operation asks for them (0), rows per step, activation function (0 none, 1 relu, 2 hard swish, 3 sigmoid, 4 softmax), place of the result in the working memory, its height, width and channels, how many of its rows are kept, filter height and width, stride, padding at the top and left, weight format (0 float32, 1 float16, 2 int8, 3 int16), and the places of weights, scales and biases, counted from the end of part 2.
3. The constants, each aligned to 4 bytes. Convolution weights are ordered [output channel][row][column][input channel], depthwise ones [row][column][channel]. Scales and biases are float32.
