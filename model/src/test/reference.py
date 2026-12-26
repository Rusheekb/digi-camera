"""Runs a .tflite model with the reference interpreter (ai_edge_litert) on the photos made by prep.py.

usage: python -I reference.py model.tflite <folder from prep.py> out.f32 [every n-th photo] [number of photos]
writes the probabilities as float32, photos x 256 x 256 x channels
"""
import os
import sys

import numpy as np
from ai_edge_litert.interpreter import Interpreter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import convert  # noqa: E402  (for the input normalisation that the model's metadata prescribes)
import tflite  # noqa: E402

path, data, out = sys.argv[1:4]
step, count = (int(a) for a in (sys.argv[4:] + ['1', '100000'])[:2])
photos = np.fromfile(os.path.join(data, 'photos.rgba'), np.uint8).reshape(-1, 256, 256, 4)[::step][:count]
mean, std = convert.normalisation(tflite.Model.GetRootAsModel(open(path, 'rb').read(), 0))
net = Interpreter(path, num_threads=4)
net.allocate_tensors()
source, target = net.get_input_details()[0]['index'], net.get_output_details()[0]['index']
with open(out, 'wb') as f:
    for photo in photos:
        net.set_tensor(source, ((photo[None, ..., :3].astype(np.float32) - mean) / std).astype(np.float32))
        net.invoke()
        y = net.get_tensor(target)[0]
        if y.shape[-1] > 1:                       # logits of several classes; a single class is a probability already
            y = np.exp(y - y.max(-1, keepdims=True))
            y /= y.sum(-1, keepdims=True)
        f.write(y.astype(np.float32).tobytes())
print(f'{len(photos)} photos, input = (pixel - {mean}) / {std}, output {y.shape}')
