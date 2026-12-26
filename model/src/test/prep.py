"""Squash photos to 256x256 and store them as raw RGBA, so that every engine sees the same pixels.

usage: python -I prep.py <folder with .jpg files> <out folder>
writes photos.rgba (N x 256 x 256 x 4 bytes) and photos.txt (one file name per line)
"""
import glob, os, sys
import cv2
import numpy as np

src, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
names, frames = [], []
for path in sorted(glob.glob(os.path.join(src, '*.jpg'))):
    bgr = cv2.imread(path, cv2.IMREAD_COLOR)
    if bgr is None:
        continue
    small = cv2.resize(bgr, (256, 256), interpolation=cv2.INTER_AREA)
    frames.append(cv2.cvtColor(small, cv2.COLOR_BGR2RGBA))
    names.append(os.path.basename(path))
np.stack(frames).tofile(os.path.join(out, 'photos.rgba'))
with open(os.path.join(out, 'photos.txt'), 'w') as f:
    f.write('\n'.join(names) + '\n')
print(len(names), 'photos')
