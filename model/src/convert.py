#!/usr/bin/env python3
"""Turns a MediaPipe model (.tflite) into the compact .bin file that nn.c runs: selfie segmentation, face
detection or face landmarks.

    python -I convert.py model.tflite model.bin [--weights int8|int16|float16|float32] [--precise 3,7,...] [--head head.npz]

Needs numpy and the `tflite` package (the flatbuffer schema of the .tflite format).

What happens here, so that the engine can stay small and simple:
  1. read     the .tflite graph, and the input normalisation that the model's own metadata prescribes
  2. simplify the graph without changing what it computes (fuse activations, multiply out linear layers)
  3. plan     which operations run together row by row, how many rows each of them has to keep in memory,
              and where every tensor lives
  4. quantise the weights and write the file
The file format is described in model/README.md.
"""
import argparse
import struct
import sys

import numpy as np
import tflite
from flatbuffers.table import Table

KINDS = ['input', 'conv', 'depthwise', 'add', 'mul', 'scale', 'swap', 'attend', 'average', 'bilinear', 'nearest', 'output',
         'prelu', 'pool', 'flat']
ACTIVATIONS = ['linear', 'relu', 'hard_swish', 'sigmoid', 'softmax']
FORMATS = ['float32', 'float16', 'int8', 'int16']
MAGIC = 0x314E4E44          # 'DNN1'


class Op:
    """One operation. `ins` holds the Ops it reads from; `shape` is (rows, width, channels) of its output.
    w: weights, conv [out, rows, columns, in], depthwise [rows, columns, channels], scale [channels]; b: bias"""

    def __init__(self, kind, ins, shape, act='linear', w=None, b=None, stride=1, pad=(0, 0), size=(1, 1), name=''):
        self.kind, self.ins, self.shape, self.act, self.w, self.b = kind, list(ins), tuple(int(n) for n in shape), act, w, b
        self.stride, self.pad, self.size, self.name = stride, pad, size, name
        self.format = 'float32'

    def is_1x1(self):
        return self.kind == 'conv' and self.size == (1, 1) and self.stride == 1


# ---------------------------------------------------------------- 1. read

def field(table, i):
    """Position of field i of a flatbuffer table, or 0. The metadata has a schema of its own, which the
    tflite package does not contain; these few lines are enough to get at the two numbers we need."""
    o = table.Offset(4 + 2 * i)
    return o + table.Pos if o else 0


def child(table, i, j=None):
    """table behind field i; with j: element j of the vector of tables in field i"""
    if j is None:
        return Table(table.Bytes, table.Indirect(field(table, i)))
    return Table(table.Bytes, table.Indirect(table.Vector(field(table, i) - table.Pos) + 4 * j))


def normalisation(model):
    """(mean, std) for the input: network input = (pixel - mean) / std, with pixels 0..255"""
    for i in range(model.MetadataLength()):
        if model.Metadata(i).Name() != b'TFLITE_METADATA':
            continue
        data = model.Buffers(model.Metadata(i).Buffer()).DataAsNumpy().tobytes()
        root = Table(bytearray(data), struct.unpack_from('<I', data)[0])
        tensor = child(child(root, 3, 0), 2, 0)              # subgraph_metadata[0].input_tensor_metadata[0]
        for j in range(tensor.VectorLen(field(tensor, 4) - tensor.Pos)):           # process_units
            unit = child(tensor, 4, j)
            if data[field(unit, 0)] == 1:                                           # NormalizationOptions
                options = child(unit, 1)
                return [struct.unpack_from('<f', data, options.Vector(field(options, k) - options.Pos))[0] for k in (0, 1)]
    sys.exit('the model has no metadata about its input normalisation')


def read(path):
    """-> list of Ops in execution order, first one 'input'"""
    model = tflite.Model.GetRootAsModel(open(path, 'rb').read(), 0)
    graph = model.Subgraphs(0)
    names = {v: k for k, v in vars(tflite.BuiltinOperator).items() if isinstance(v, int)}
    types = {tflite.TensorType.FLOAT32: np.float32, tflite.TensorType.FLOAT16: np.float16, tflite.TensorType.INT32: np.int32}
    shape = lambda t: tuple(int(n) for n in np.atleast_1d(graph.Tensors(t).ShapeAsNumpy()))
    const, made = {}, {}                                      # tensor number -> constant / Op that computes it
    for t in range(graph.TensorsLength()):
        buffer = model.Buffers(graph.Tensors(t).Buffer())
        if buffer.DataLength():
            const[t] = np.frombuffer(buffer.DataAsNumpy().tobytes(), types[graph.Tensors(t).Type()]).reshape(shape(t))

    source = int(graph.Inputs(0))
    made[source] = Op('input', [], shape(source)[1:], name='input')
    mean, std = normalisation(model)
    made[source].w, made[source].b = 1 / std, -mean / std
    ops = [made[source]]

    for n in range(graph.OperatorsLength()):
        o = graph.Operators(n)
        code = model.OperatorCodes(o.OpcodeIndex())
        kind = names[max(code.BuiltinCode(), code.DeprecatedBuiltinCode())]
        if kind == 'CUSTOM':
            kind = code.CustomCode().decode()
        ins, out = [int(i) for i in o.InputsAsNumpy()], int(o.Outputs(0))

        def options(cls):
            c = cls()
            c.Init(o.BuiltinOptions().Bytes, o.BuiltinOptions().Pos)
            return c

        def act(c):
            return {0: 'linear', 1: 'relu'}[c.FusedActivationFunction()]

        def add(kind, sources, **more):
            made[out] = Op(kind, [made[i] for i in sources], shape(out)[1:], name=f'{n}', **more)
            ops.append(made[out])

        def padding(c, k, i):                                 # SAME: what is missing, the odd pixel at the end
            (h, w), (kh, kw) = shape(i)[1:3], k
            s = c.StrideH()
            assert s == c.StrideW()
            if c.Padding() == 1:                              # VALID: no padding
                return (0, 0)
            return tuple(max((-(-m // s) - 1) * s + f - m, 0) // 2 for m, f in ((h, kh), (w, kw)))

        if kind == 'DEQUANTIZE':
            const[out] = const[ins[0]].astype(np.float32)
        elif kind == 'CONV_2D':
            c, w = options(tflite.Conv2DOptions), const[ins[1]]
            add('conv', ins[:1], act=act(c), w=w, b=const[ins[2]], stride=c.StrideH(), size=w.shape[1:3], pad=padding(c, w.shape[1:3], ins[0]))
        elif kind == 'DEPTHWISE_CONV_2D':
            c, w = options(tflite.DepthwiseConv2DOptions), const[ins[1]][0]
            assert c.DepthMultiplier() == 1
            add('depthwise', ins[:1], act=act(c), w=w, b=const[ins[2]], stride=c.StrideH(), size=w.shape[:2], pad=padding(c, w.shape[:2], ins[0]))
        elif kind in ('RELU', 'HARD_SWISH', 'LOGISTIC'):
            add('activation', ins, act={'RELU': 'relu', 'HARD_SWISH': 'hard_swish', 'LOGISTIC': 'sigmoid'}[kind])
        elif kind == 'PRELU':
            assert const[ins[1]].shape == (1, 1, shape(out)[-1])
            add('prelu', ins[:1], w=const[ins[1]].reshape(-1))
        elif kind == 'MAX_POOL_2D':
            c = options(tflite.Pool2DOptions)
            assert (c.FilterHeight(), c.FilterWidth(), c.StrideH(), c.StrideW()) == (2, 2, 2, 2) and shape(ins[0])[1] % 2 == 0
            add('pool', ins)
        elif kind == 'PAD':                                   # more channels, filled with 0: see 'add'
            before, after = const[ins[1]][:, 0], const[ins[1]][:, 1]
            assert not before.any() and not after[:3].any()
            made[out] = made[ins[0]]
        elif kind == 'CONCATENATION':                         # results one after the other, as they will be in memory anyway
            made[out] = [made[i] for i in ins]
        elif kind in ('ADD', 'MUL'):
            assert act(options(tflite.AddOptions if kind == 'ADD' else tflite.MulOptions)) == 'linear'
            if ins[1] in const:                               # per channel: becomes an op that does factor and bias
                channels, value = shape(out)[-1], const[ins[1]].reshape(-1)
                assert len(value) == channels
                one, nil = np.ones(channels, np.float32), np.zeros(channels, np.float32)
                add('scale', ins[:1], w=one if kind == 'ADD' else value, b=value if kind == 'ADD' else nil)
            else:
                if np.prod(made[ins[0]].shape) < np.prod(made[ins[1]].shape):        # the smaller one second
                    ins = ins[::-1]
                add(kind.lower(), ins)
        elif kind == 'RESHAPE':                               # same numbers in the same order: nothing to compute
            made[out] = made[ins[0]]
            if made[out].kind == 'swap' and shape(out)[0] == 1:
                made[out].shape = shape(out)[1:]
        elif kind == 'TRANSPOSE':
            assert const[ins[1]].tolist() == [0, 2, 1, 3]
            add('swap', ins[:1])
            made[out].swap = shape(ins[0])[1:]
        elif kind == 'SOFTMAX':
            add('softmax', ins)
        elif kind == 'SUM':
            assert const[ins[1]].tolist() == [2] or const[ins[1]] == 2
            add('sum', ins[:1])
        elif kind == 'AVERAGE_POOL_2D':
            c = options(tflite.Pool2DOptions)
            assert (c.FilterHeight(), c.FilterWidth()) == shape(ins[0])[1:3]
            add('average', ins)
        elif kind in ('RESIZE_BILINEAR', 'RESIZE_NEAREST_NEIGHBOR'):
            c = options(getattr(tflite, 'ResizeBilinearOptions' if 'BI' in kind else 'ResizeNearestNeighborOptions'))
            assert c.HalfPixelCenters() and not c.AlignCorners()
            add('bilinear' if 'BI' in kind else 'nearest', ins[:1])
        elif kind in ('TRANSPOSE_CONV', 'Convolution2DTransposeBias'):
            x, w, b = (ins[2], ins[1], ins[3]) if kind == 'TRANSPOSE_CONV' else ins
            if kind == 'TRANSPOSE_CONV':
                c = options(tflite.TransposeConvOptions)
                strides = c.StrideH(), c.StrideW()
            else:
                strides = struct.unpack('<iii', bytes(o.CustomOptionsAsNumpy()))[1:]
            assert strides == (2, 2) and const[w].shape[1:3] == (2, 2)
            add('spread', [x], w=const[w], b=const[b])        # each pixel becomes 2 x 2 pixels, w: [out, 2, 2, in]
        else:
            sys.exit(f'operation {kind} is not supported')
    results = [made[int(graph.Outputs(i))] for i in range(graph.OutputsLength())]
    if len(results) == 1:
        assert results[0] is ops[-1]
        return ops
    return heads(ops, results)


def heads(ops, results):
    """Networks with several results: layers that read the same tensor become one, their channels one after the other.
    The order of the numbers in the .bin file's result is printed; faces.js depends on it."""
    results = [r for group in results for r in (group if isinstance(group, list) else [group])]
    results = sorted((r for r in results if r.kind == 'conv'), key=lambda r: r.shape[2])       # drops 'tongue out', a sigmoid
    groups = {}
    for r in results:
        groups.setdefault(r.ins[0], []).append(r)
    keep = [o for o in ops if any(o is i for i in needed(results))]
    for source, parts in groups.items():
        first = parts[0]
        assert all((p.size, p.stride, p.pad, p.shape[:2]) == (first.size, first.stride, first.pad, first.shape[:2]) for p in parts)
        merged = Op('conv', [source], first.shape[:2] + (sum(p.shape[2] for p in parts),), w=np.concatenate([p.w for p in parts]),
                    b=np.concatenate([p.b for p in parts]), stride=first.stride, size=first.size, pad=first.pad, name='+'.join(p.name for p in parts))
        keep = [o for o in keep if all(o is not p for p in parts)] + [merged]
        print('result:', merged.shape[:2], 'pixels of', [p.shape[2] for p in parts], 'channels')
    ends = [Op('flat', [o], o.shape, name='result') for o in keep if o.kind == 'conv' and not users(keep, o)]
    return keep + ends


def needed(ops):
    seen, todo = [], list(ops)
    while todo:
        o = todo.pop()
        if all(o is not s for s in seen):
            seen.append(o)
            todo += o.ins
    return seen


# ---------------------------------------------------------------- 2. simplify

def users(ops, op):
    return [o for o in ops for i in o.ins if i is op]


def replace(ops, old, new):
    """drops `old`, its users read from `new` instead"""
    for o in ops:
        o.ins = [new if i is old else i for i in o.ins]
    ops.remove(old)


def simplify(ops, fold=True):
    if ops[-1].kind == 'flat':                                # the face networks
        for o in [o for o in ops if o.kind == 'activation']:
            before = o.ins[0]
            if before.kind in ('conv', 'depthwise') and before.act == 'linear' and len(users(ops, before)) == 1:
                before.act = o.act
                replace(ops, o, before)
            else:
                assert o.act == 'relu'
                o.kind, o.act, o.w = 'prelu', 'linear', np.zeros(o.shape[2], np.float32)
        assert all(o.kind in KINDS for o in ops)
        return ops

    # activation functions become part of the convolution before them
    for o in [o for o in ops if o.kind == 'activation']:
        before = o.ins[0]
        if before.kind in ('conv', 'depthwise') and before.act == 'linear' and len(users(ops, before)) == 1:
            before.act = o.act
            replace(ops, o, before)

    # score -> softmax over a row -> multiply -> sum over the row: one 'attend' operation
    for o in [o for o in ops if o.kind == 'sum']:
        product = o.ins[0]
        soft = next(i for i in product.ins if i.kind == 'softmax')
        values = next(i for i in product.ins if i.kind != 'softmax')
        score = soft.ins[0]
        assert score.shape == values.shape[:2] + (1,) and len(users(ops, product)) == len(users(ops, soft)) == 1
        o.kind, o.ins = 'attend', [score, values]
        ops.remove(product)
        ops.remove(soft)

    # factor, then bias: one 'scale' operation
    for o in [o for o in ops if o.kind == 'scale']:
        before = o.ins[0]
        if before.kind == 'scale' and len(users(ops, before)) == 1:
            before.w, before.b = before.w * o.w, before.b * o.w + o.b
            before.name += '+' + o.name
            replace(ops, o, before)

    # The end of the network: 2 x 2 transposed convolution, perhaps a 1x1 convolution, probabilities.
    # A transposed convolution with stride 2 and a 2 x 2 filter is a 1x1 convolution that computes the four
    # pixels as four groups of channels. The 1x1 convolution after it is linear too, so multiply the two.
    spread = next(o for o in ops if o.kind == 'spread')
    w, b = np.float64(spread.w).transpose(1, 2, 0, 3), np.float64(spread.b)                   # [2, 2, out, in]
    rest = ops[ops.index(spread) + 1:]
    act = 'softmax'
    for o in rest:
        if o.is_1x1() and o.act == 'linear':
            m = np.float64(o.w[:, 0, 0])
            w, b = m @ w, m @ b + o.b
        else:
            assert o.kind == 'activation' and o is rest[-1]
            act = o.act
        ops.remove(o)
    channels, (h, wide) = w.shape[2], spread.ins[0].shape[:2]
    spread.kind, spread.size, spread.shape = 'conv', (1, 1), (h, wide, 4 * channels)
    spread.w, spread.b = w.reshape(4 * channels, 1, 1, -1), np.tile(b, 4)
    ops.append(Op('output', [spread], (2 * h, 2 * wide, channels), act=act, name='output'))

    # Linear 1x1 layers directly before 1x1 convolutions: multiply them out where that saves work
    again = fold
    while again:
        again = False
        for a in ops:
            next_ones = users(ops, a)
            if a.act != 'linear' or not next_ones or not all(o.is_1x1() for o in next_ones):
                continue
            if a.kind == 'depthwise' and a.size == (1, 1):    # a factor and a bias per channel
                first = np.diag(np.float64(a.w[0, 0]))
            elif a.is_1x1():
                first = np.float64(a.w[:, 0, 0])
                middle, inputs = first.shape
                if sum(o.w.shape[0] for o in next_ones) * (inputs - middle) >= middle * inputs:
                    continue
            else:
                continue
            for o in next_ones:
                m = np.float64(o.w[:, 0, 0])
                o.w, o.b = (m @ first)[:, None, None], m @ np.float64(a.b) + o.b
                o.name = a.name + '+' + o.name
                o.ins = a.ins
            ops.remove(a)
            again = True
            break
    for o in ops:
        assert o.kind in KINDS, o.kind
        assert o.kind != 'conv' or o.ins[0].shape[2] % 8 == 0 or o.ins[0].kind == 'input'
    return ops


def add_head(ops, path):
    """A second, small result: average one layer over the picture and put a linear classifier on top. The file holds its
    weights `w` [result, channel], bias `b` and the number `layer` of the operation in the .tflite file to start from."""
    head = np.load(path)
    source = next(o for o in ops if o.name.split('+')[-1] == str(int(head['layer'])))
    mean = Op('average', [source], (1, 1, source.shape[2]), name='mean')
    score = Op('conv', [mean], (1, 1, len(head['b'])), w=np.float32(head['w'])[:, None, None], b=np.float32(head['b']), name='head')
    score.format = 'float32'
    at = ops.index(source) + 1
    ops[at:at] = [mean, score, Op('flat', [score], score.shape, name='extra')]


# ---------------------------------------------------------------- 3. plan

def rows_needed(o, k, y1):
    """rows of input k that must exist before output rows up to y1 can be computed (same rules as in nn.c)"""
    h = o.ins[k].shape[0]
    if o.kind in ('conv', 'depthwise'):
        return min(h, (y1 - 1) * o.stride - o.pad[0] + o.size[0])
    if o.kind in ('swap', 'average'):
        return h
    if o.kind == 'bilinear':
        return min(int(max((y1 - 0.5) * h / o.shape[0] - 0.5, 0)) + 1, h - 1) + 1
    if o.kind == 'nearest':
        return (y1 - 1) * h // o.shape[0] + 1
    if o.kind == 'output':
        return (y1 + 1) // 2
    if o.kind == 'pool':
        return 2 * y1
    return min(h, y1)


def first_row(o, k, y0):
    """first row of input k that is still read when output row y0 is computed"""
    h = o.ins[k].shape[0]
    if o.kind in ('conv', 'depthwise'):
        return max(0, y0 * o.stride - o.pad[0])
    if o.kind in ('swap', 'average'):
        return 0
    if o.kind == 'bilinear':
        return int(max((y0 + 0.5) * h / o.shape[0] - 0.5, 0))
    if o.kind == 'nearest':
        return y0 * h // o.shape[0]
    if o.kind == 'output':
        return y0 // 2
    if o.kind == 'pool':
        return 2 * y0
    return 0 if h == 1 else y0


def plan(ops, stream=True):
    """Sets for every op: root, strip, rows, offset. Returns the size of the arena and the input's place in it."""
    number = {o: i for i, o in enumerate(ops)}
    # A stage is a set of ops that run interleaved, strip by strip. An op belongs to the stage of its users if
    # they are all in the same one and none of them needs the complete output before it can start.
    stage = {}
    for o in reversed(ops):
        after = users(ops, o)
        stages = {stage[u] for u in after}
        o.root = not (stream and len(stages) == 1 and all(u.kind not in ('swap', 'average') for u in after))
        stage[o] = number[o] if o.root else stages.pop()
        # wide strips for narrow tensors: a panel of weights should be used for some 64 pixels once it is in L1
        o.strip = min(o.shape[0], max(1, 64 // o.shape[1])) if o.kind == 'conv' and o.size == (1, 1) else 1
        o.strip = min(o.strip, 4)
        if o.kind in ('swap', 'average'):
            o.strip = o.shape[0]
        o.done = o.rows = 0

    # play through what the engine does (see produce() in nn.c), to find out how many rows must be kept
    def produce(o, upto):
        while o.done < min(upto, o.shape[0]):
            y1 = min(o.done + o.strip, o.shape[0])
            for k, i in enumerate(o.ins):
                produce(i, rows_needed(o, k, y1))
            for k, i in enumerate(o.ins):
                i.rows = max(i.rows, i.done - first_row(o, k, o.done))
            o.rows = max(o.rows, y1 - o.done)
            o.done = y1

    for o in ops:
        if o.root:
            produce(o, o.shape[0])
            o.rows = o.shape[0]
    assert all(o.done == o.shape[0] for o in ops)

    def floats(o):                                            # memory for the rows that are kept, see nn.c
        h, w, c = o.shape
        if o.kind in ('output', 'flat') or o is picture:
            return h * w * c
        return o.rows * ((w + 3) // 4 * 4) * ((c + 7) // 8 * 8)

    # place: largest first, at the lowest address that is free during all the stages in which it is needed
    picture = Op('pixels', [], ops[0].shape[:2] + (1,))                                      # RGBA, 4 bytes = 1 float
    picture.rows = picture.shape[0]
    placed, flat = [], [o for o in ops if o.kind == 'flat']                                  # several results are placed as one
    extra = 4 * sum(floats(o) for o in flat[1:])
    for o in sorted([o for o in ops if o not in flat[1:]] + [picture], key=lambda o: -floats(o)):
        begin = 0 if o is picture else stage[o]
        end = stage[ops[0]] if o is picture else max([begin] + [stage[u] for u in users(ops, o)])
        if flat and o is flat[0]:
            begin, end = min(stage[f] for f in flat), len(ops)
        size = (floats(o) * 4 + 16 + (extra if flat and o is flat[0] else 0) + 63) // 64 * 64   # softmax() writes a little past the end
        o.offset = 0
        for at, bytes_, b, e in sorted(placed):
            if b <= end and e >= begin and at < o.offset + size and at + bytes_ > o.offset:
                o.offset = at + bytes_
        placed.append((o.offset, size, begin, end))
    for a, b in zip(flat, flat[1:]):
        b.offset = a.offset + 4 * floats(a)
    return max(p[0] + p[1] for p in placed), picture.offset


# ---------------------------------------------------------------- 4. quantise and write

def quantise(w, top):
    """[out, ...] floats -> integers -top..top and one scale per output channel. For int16, top is only 2047: that
    is accurate enough, and leaves room for the activations in the 32-bit sums of products (see `peak` in nn.c)."""
    flat = w.reshape(len(w), -1)
    scale = np.abs(flat).max(1) / top
    scale[scale == 0] = 1
    q = np.clip(np.rint(flat / scale[:, None]), -top, top)
    return q.astype(np.int8 if top < 128 else np.int16), scale.astype(np.float32)


def write(ops, path, stream=True):
    arena, picture = plan(ops, stream)
    payload = bytearray()

    def put(array):
        while len(payload) % 4:
            payload.append(0)
        at = len(payload)
        payload.extend(array.tobytes())
        return at

    table = b''
    for o in ops:
        weights = scales = bias = 0
        size, stride = o.size, o.stride
        if o.kind == 'conv' and o.format in ('int8', 'int16'):
            q, scale = quantise(np.float64(o.w), {'int8': 127, 'int16': 2047}[o.format])
            weights, scales, bias = put(q), put(scale), put(np.float32(o.b))
        elif o.kind in ('conv', 'depthwise'):
            weights, bias = put(np.asarray(o.w, o.format)), put(np.float32(o.b))
        elif o.kind == 'scale':
            weights, bias = put(np.float32(o.w)), put(np.float32(o.b))
        elif o.kind == 'prelu':
            weights = put(np.float32(o.w))
        elif o.kind == 'swap':
            size, stride = o.swap[:2], o.swap[2] // o.shape[2]
        ins = [ops.index(i) for i in o.ins] + [-1, -1]
        table += struct.pack('<20i', KINDS.index(o.kind), ins[0], ins[1], o.root, o.strip, ACTIVATIONS.index(o.act),
                             o.offset, *o.shape, o.rows, *size, stride, *o.pad, FORMATS.index(o.format),
                             weights, scales, bias)
    (h, w, _), (out_h, out_w, channels) = ops[0].shape, ops[-1].shape
    flat = [o for o in ops if o.kind == 'flat']
    if ops[-1].kind == 'flat':
        out_h, out_w, channels = 1, 1, sum(int(np.prod(o.shape)) for o in flat)
        flat = []
    head = struct.pack('<10i2f4i', MAGIC, 64 + len(table), len(ops), w, h, out_w, out_h, channels, arena, picture,
                       ops[0].w, ops[0].b, flat[0].offset if flat else 0, flat[0].shape[2] if flat else 0, 0, 0) + table
    with open(path, 'wb') as f:
        f.write(head + payload)
    return len(head) + len(payload), arena


def work(o):
    """multiplications per run"""
    if o.kind == 'conv':
        return o.shape[0] * o.shape[1] * o.w.size
    return o.shape[0] * o.shape[1] * o.w.size if o.kind == 'depthwise' else 0


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('source')
    parser.add_argument('target')
    parser.add_argument('--weights', choices=['int8', 'int16', 'float16', 'float32'], default='int8',
                        help='format of the convolution weights')
    parser.add_argument('--precise', default='', metavar='N,N,...',
                        help='with int8: store the weights of these operations (numbers as in --list) as int16')
    parser.add_argument('--head', metavar='FILE.npz', help='weights of a classifier for the whole picture, see add_head()')
    parser.add_argument('--no-fold', action='store_true', help='keep linear layers separate')
    parser.add_argument('--no-stream', action='store_true', help='compute every tensor completely, for debugging')
    parser.add_argument('--list', action='store_true', help='print the resulting operations')
    args = parser.parse_args()

    ops = simplify(read(args.source), not args.no_fold)
    precise = {int(n) for n in args.precise.split(',') if n}
    for i, o in enumerate(ops):
        if o.kind == 'conv':
            o.format = 'int16' if args.weights == 'int8' and i in precise else args.weights
        if o.kind == 'depthwise':                             # small, so not worth any loss
            o.format = 'float16' if args.weights.startswith('int') else args.weights
    if args.head:
        add_head(ops, args.head)
    size, arena = write(ops, args.target, not args.no_stream)
    if args.list:
        for i, o in enumerate(ops):
            print(f'{i:3} {o.kind:10}{o.name:12} {"x".join(map(str, o.shape)):13} from {[ops.index(j) for j in o.ins]!s:10}'
                  f' {"root" if o.root else f"{o.rows} rows":8} {o.act:10} {o.format if o.w is not None else "":8} {work(o) / 1e6:7.1f}M')
    print(f'{args.target}: {size} bytes, {len(ops)} operations, {sum(map(work, ops)) / 1e6:.0f}M multiplications, '
          f'arena {arena / 1e6:.1f} MB')


if __name__ == '__main__':
    main()
