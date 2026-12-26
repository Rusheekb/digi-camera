/* nn.c: a very small neural-network runtime for the networks in model/ (people, faces).
 *
 * It is compiled to WebAssembly without libc and without imports (see build.sh). Everything that can be
 * decided ahead of time - the list of operations, tensor shapes, where each tensor lives in memory - is
 * decided by convert.py and stored in the model file. This file only executes that list.
 *
 * How it is organised
 *   - Activations are float32. A row of pixels is stored as blocks of 8 channels, and a block holds 8 floats
 *     for each pixel of the row, so that neighbouring pixels are next to each other:
 *         value(y, x, channel) = row(y)[(channel / 8 * pixels + x) * 8 + channel % 8]
 *     Widths are padded to a multiple of 4 pixels and channels to a multiple of 8.
 *   - Every operation can compute a few output rows at a time. Operations that feed each other are run in
 *     that way, row by row, and keep only the last few rows of their output (a ring buffer). So the largest
 *     activations (128 x 128 x 384 floats = 25 MB) never exist in full and the work stays in the cache.
 *   - Nearly all the time goes into 1x1 convolutions, i.e. matrix products. Their weights are integers with
 *     one scale per output channel. The left operand is quantised on the fly, just before it is used, to 15 bits
 *     plus sign, for i32x4.dot_i16x8_s. The rounding error of that is negligible, unlike that of the weights.
 *     Layers can also have float weights, these use a float kernel (slower).
 *
 * Calls, in this order: reserve, plan, load, then any number of times run. nn.js shows how.
 */
#include <stdint.h>
#include <wasm_simd128.h>

typedef v128_t V;
#define EXPORT(name) __attribute__((export_name(name)))
#define INLINE static inline __attribute__((always_inline))
#define KERNEL static __attribute__((noinline))
#define F4(x) wasm_f32x4_splat(x)
#define LD(p) wasm_v128_load(p)
#define SPLAT32(p) wasm_v128_load32_splat(p)
#define ST(p, v) wasm_v128_store(p, v)
#define ADD4(a, b) wasm_f32x4_add(a, b)
#define SUB4(a, b) wasm_f32x4_sub(a, b)
#define MUL4(a, b) wasm_f32x4_mul(a, b)
/* pmin/pmax are single instructions on x86, unlike min/max with their rules for NaN and -0 */
#define MAX4(a, b) wasm_f32x4_pmax(a, b)
#define MIN4(a, b) wasm_f32x4_pmin(a, b)
#define TO_FLOAT(v) wasm_f32x4_convert_i32x4(v)
#define MADD4(a, b, sum) ADD4(MUL4(a, b), sum)
/* Keeps clang from moving all loads of a loop in front of the arithmetic. JavaScript engines follow the order
 * they are given, and would run out of registers (there are 16) and copy values to the stack and back. */
#define IN_ORDER __asm__ volatile("" ::: "memory")

/* ---------------------------------------------------------------- model file, see convert.py */

enum { INPUT, CONV, DEPTHWISE, ADD, MUL, SCALE, SWAP, ATTEND, AVERAGE, BILINEAR, NEAREST, OUTPUT, PRELU, POOL, FLAT };
enum { LINEAR, RELU, HARD_SWISH, SIGMOID, SOFTMAX };
enum { F32, F16, I8, I16 };

typedef struct {
  int32_t magic, head_bytes, ops;
  int32_t in_w, in_h, out_w, out_h, out_c;
  int32_t arena_bytes, input_offset;
  float in_scale, in_bias;               /* pixel value 0..255 -> network input */
  int32_t extra_offset, extra_size;      /* a second, small result (what kind of scene this is), if there is one */
  int32_t reserved[2];
} Header;

typedef struct {                         /* one operation and the tensor that it produces */
  int32_t kind, in0, in1;                /* inputs: numbers of earlier operations, or -1 */
  int32_t root;                          /* 1: compute the whole output. 0: only rows that later ops ask for */
  int32_t strip;                         /* rows to compute at a time */
  int32_t act;
  int32_t offset, h, w, c, rows;         /* output: place in the arena, shape, rows kept in memory */
  int32_t kh, kw, stride, top, left;     /* filter size, stride, padding. SWAP uses kh, kw, stride as a, b, c */
  int32_t format;                        /* of the weights */
  int32_t weights, scales, bias;         /* byte offsets of constants in the file, counted from head_bytes */
} Op;

typedef struct { int a, b; float t; } Between;                     /* a + (b - a) * t */

typedef struct {                         /* run-time state of an operation */
  int32_t done;                          /* rows computed so far */
  void *w;                               /* packed weights, or for BILINEAR a table with one Between per column */
  float *bias, *scale;                   /* per output channel */
  float peak;                            /* largest left operand value that cannot overflow the int32 sums */
} State;

extern unsigned char __heap_base;
static Header *head;
static Op *ops;
static State *states;
static uint8_t *arena, *scratch;         /* scratch: working memory of the operation that is running */
static float *zeros;                     /* one block of a row, all zeros */

typedef int16_t Weight;                  /* int8 weights are widened when they are loaded */
#define GROUP 2                          /* input channels that one i32x4.dot_i16x8_s takes together */
#define INTEGER(o) ((o)->format >= I8)   /* does this convolution use the integer kernel? */

INLINE int min(int a, int b) { return a < b ? a : b; }
INLINE int max(int a, int b) { return a > b ? a : b; }
INLINE int round_up(int x, int m) { return (x + m - 1) / m * m; }
INLINE int pixels(const Op *o) { return round_up(o->w, 4); }
INLINE int blocks(const Op *o) { return (o->c + 7) / 8; }
INLINE float *block(const Op *o, int y, int b) {
  return (float *)(arena + o->offset) + ((y % o->rows) * blocks(o) + b) * pixels(o) * 8;
}
static void clear(void *to, int bytes) { for (int i = 0; i < bytes; i += 16) ST((char *)to + i, F4(0)); }

/* ---------------------------------------------------------------- exp and friends */

static V exp4(V x) {                     /* 2^n * p(r), the classic Cephes expf */
  x = MAX4(MIN4(x, F4(88.f)), F4(-87.f));
  V n = wasm_f32x4_nearest(MUL4(x, F4(1.44269504088896341f)));
  V r = SUB4(SUB4(x, MUL4(n, F4(0.693359375f))), MUL4(n, F4(-2.12194440e-4f)));
  V p = F4(1.9875691500e-4f);
  p = ADD4(MUL4(p, r), F4(1.3981999507e-3f));
  p = ADD4(MUL4(p, r), F4(8.3334519073e-3f));
  p = ADD4(MUL4(p, r), F4(4.1665795894e-2f));
  p = ADD4(MUL4(p, r), F4(1.6666665459e-1f));
  p = ADD4(MUL4(p, r), F4(5.0000001201e-1f));
  p = ADD4(ADD4(MUL4(MUL4(p, r), r), r), F4(1.f));
  V e = wasm_i32x4_shl(wasm_i32x4_add(wasm_i32x4_trunc_sat_f32x4(n), wasm_i32x4_splat(127)), 23);
  return MUL4(p, e);
}

static void activate(float *x, int n, int act) {      /* RELU is part of the kernels, these are not */
  if (act == HARD_SWISH)
    for (int i = 0; i < n; i += 4) {
      V v = LD(x + i);
      ST(x + i, MUL4(MUL4(v, MIN4(MAX4(ADD4(v, F4(3.f)), F4(0)), F4(6.f))), F4(1.f / 6)));
    }
  if (act == SIGMOID)
    for (int i = 0; i < n; i += 4) ST(x + i, wasm_f32x4_div(F4(1.f), ADD4(F4(1.f), exp4(wasm_f32x4_neg(LD(x + i))))));
}

INLINE float highest(V v) {
  v = MAX4(v, wasm_i32x4_shuffle(v, v, 2, 3, 0, 1));
  return wasm_f32x4_extract_lane(MAX4(v, wasm_i32x4_shuffle(v, v, 1, 0, 3, 2)), 0);
}

/* softmax of n values, `count` times; n >= 4. Runs over the end by up to 3 floats. */
static void softmax(float *x, int n, int count) {
  for (int i = 0; i < count; i++) {
    float *p = x + i * n;
    V m = LD(p + n - 4), last;
    for (int k = 0; k + 4 < n; k += 4) m = MAX4(m, LD(p + k));
    m = F4(highest(m));
    last = SUB4(LD(p + n - 4), m);
    for (int k = 0; k + 4 < n; k += 4) ST(p + k, SUB4(LD(p + k), m));
    ST(p + n - 4, last);
  }
  for (int i = 0; i < n * count; i += 4) ST(x + i, exp4(LD(x + i)));
  for (int i = 0; i < count; i++, x += n) {
    float s = 0;
    for (int k = 0; k < n; k++) s += x[k];
    s = 1 / s;
    for (int k = 0; k < n; k++) x[k] *= s;
  }
}

/* ---------------------------------------------------------------- matrix kernels
 *
 * All of them compute a block (8 channels) of one output row, n pixels, four at a time. `a` points at the left
 * operand of the first pixel, the next pixel is `px` further. For a filter of several rows, the left operand
 * consists of `segs` runs of `len` values, `jump` apart. `w` is a panel of packed weights, read from start to
 * end once per four pixels. The inner loops are deliberately not unrolled: that needs too many registers. */

KERNEL void panel_f32(const float *a, int px, int n, int len, int segs, int jump, const float *w, const float *bias,
                      float low, float *out) {
  for (; n > 0; n -= 4, a += 4 * px, out += 32) {
    const float *a0 = a, *a1 = a0 + px, *a2 = a1 + px, *a3 = a2 + px, *p = w;
    V s00 = LD(bias), s01 = LD(bias + 4), s10 = s00, s11 = s01, s20 = s00, s21 = s01, s30 = s00, s31 = s01, x;
    for (int s = segs; s > 0; s--, a0 += jump, a1 += jump, a2 += jump, a3 += jump)
      for (int k = len; k > 0; k--, p += 8) {
        const V w0 = LD(p), w1 = LD(p + 4);
        x = SPLAT32(a0++); s00 = MADD4(x, w0, s00); s01 = MADD4(x, w1, s01); IN_ORDER;
        x = SPLAT32(a1++); s10 = MADD4(x, w0, s10); s11 = MADD4(x, w1, s11); IN_ORDER;
        x = SPLAT32(a2++); s20 = MADD4(x, w0, s20); s21 = MADD4(x, w1, s21); IN_ORDER;
        x = SPLAT32(a3++); s30 = MADD4(x, w0, s30); s31 = MADD4(x, w1, s31); IN_ORDER;
      }
    const V l = F4(low);
    ST(out, MAX4(s00, l)); ST(out + 4, MAX4(s01, l)); ST(out + 8, MAX4(s10, l)); ST(out + 12, MAX4(s11, l));
    ST(out + 16, MAX4(s20, l)); ST(out + 20, MAX4(s21, l)); ST(out + 24, MAX4(s30, l)); ST(out + 28, MAX4(s31, l));
  }
}

/* Left operand int16, `unit` is the value of one step. `len` counts pairs of input channels. */
KERNEL void panel_int(const int16_t *a, int px, int n, int len, int segs, int jump, const int16_t *w,
                      const float *scale, const float *bias, float unit, float low, float *out) {
  for (; n > 0; n -= 4, a += 4 * px, out += 32) {
    const int16_t *a0 = a, *a1 = a0 + px, *a2 = a1 + px, *a3 = a2 + px, *p = w;
    V s00 = wasm_i32x4_splat(0), s01 = s00, s10 = s00, s11 = s00, s20 = s00, s21 = s00, s30 = s00, s31 = s00, x;
#define DOT(s) s##0 = wasm_i32x4_add(s##0, wasm_i32x4_dot_i16x8(x, w0)); s##1 = wasm_i32x4_add(s##1, wasm_i32x4_dot_i16x8(x, w1)); IN_ORDER
    for (int s = segs; s > 0; s--, a0 += jump, a1 += jump, a2 += jump, a3 += jump)
      for (int k = len; k > 0; k--, a0 += 2, a1 += 2, a2 += 2, a3 += 2, p += 16) {
        const V w0 = LD(p), w1 = LD(p + 8);
        x = SPLAT32(a0); DOT(s0);
        x = SPLAT32(a1); DOT(s1);
        x = SPLAT32(a2); DOT(s2);
        x = SPLAT32(a3); DOT(s3);
      }
#undef DOT
    const V u = F4(unit), l = F4(low), k0 = MUL4(LD(scale), u), k1 = MUL4(LD(scale + 4), u), b0 = LD(bias), b1 = LD(bias + 4);
#define FINISH(at, s, k, b) ST(out + at, MAX4(MADD4(TO_FLOAT(s), k, b), l))
    FINISH(0, s00, k0, b0); FINISH(4, s01, k1, b1); FINISH(8, s10, k0, b0); FINISH(12, s11, k1, b1);
    FINISH(16, s20, k0, b0); FINISH(20, s21, k1, b1); FINISH(24, s30, k0, b0); FINISH(28, s31, k1, b1);
#undef FINISH
  }
}

/* ---------------------------------------------------------------- the left operand of a convolution
 *
 * The kernels want all channels of a pixel next to each other, and integers. So the input rows of a strip are
 * copied to the scratch memory in that form: `depth` values per pixel, with the padding that the filter needs. */

/* Input rows that an op with a filter needs in order to compute the output rows y0..y1-1 */
#define FIRST_ROW(o, y0) ((y0) * (o)->stride - (o)->top)
#define LAST_ROW(o, y1) (((y1) - 1) * (o)->stride - (o)->top + (o)->kh)

INLINE int depth_of(const Op *in) { return in->c <= 4 ? 4 : round_up(in->c, 8); }    /* 4 for the RGB input */
INLINE int width_of(const Op *o) { return max((o->w - 1) * o->stride + o->kw, pixels(o)); }  /* with padding */

typedef struct {
  const uint8_t *data;
  int row;                               /* bytes from one input row to the next */
  int px, len, jump;                     /* see the kernels */
  float unit;
} Left;

static void left_f32(const Op *o, int y0, int y1, Left *l) {
  const Op *in = &ops[o->in0];
  const int depth = depth_of(in), values = width_of(o) * depth + 8;
  l->data = scratch; l->row = values * 4; l->px = o->stride * depth; l->len = o->kw * depth; l->jump = values - l->len;
  float *to = (float *)scratch;
  for (int y = FIRST_ROW(o, y0); y < LAST_ROW(o, y1); y++, to += values) {
    clear(to, values * 4);
    if (y < 0 || y >= in->h) continue;
    for (int b = 0; b < blocks(in); b++) {
      const float *from = block(in, y, b);
      float *q = to + o->left * depth + b * 8;
      for (int x = 0; x < in->w; x++, from += 8, q += depth) { ST(q, LD(from)); ST(q + 4, LD(from + 4)); }
    }
  }
}

/* floats * k, rounded to int32. Adding 1.5 * 2^23 leaves the rounded integer in the low bits of the float. */
#define ROUND4(p) wasm_i32x4_sub(ADD4(MUL4(LD(p), k), magic), magic)

static void left_int(const Op *o, const State *s, int y0, int y1, Left *l) {
  const Op *in = &ops[o->in0];
  const int depth = depth_of(in), values = width_of(o) * depth + 8, first = FIRST_ROW(o, y0), last = LAST_ROW(o, y1);
  l->data = scratch; l->row = values * 2; l->px = o->stride * depth;
  l->len = o->kw * depth / GROUP; l->jump = values - o->kw * depth;
  V m = F4(0);                                                     /* largest absolute value */
  for (int y = max(first, 0); y < min(last, in->h); y++)
    for (int b = 0; b < blocks(in); b++) {
      const float *x = block(in, y, b);
      for (int i = 0; i < in->w * 8; i += 4) m = MAX4(m, wasm_f32x4_abs(LD(x + i)));
    }
  const float top = highest(m);
  const V k = F4(top > 0 ? s->peak / top : 0), magic = F4(12582912.f);
  l->unit = top / s->peak;
  int16_t *to = (int16_t *)scratch;
  for (int y = first; y < last; y++, to += values) {
    if (o->kh * o->kw > 1) clear(to, values * 2);
    if (y < 0 || y >= in->h) continue;
    for (int b = 0; b < blocks(in); b++) {
      const float *x = block(in, y, b);
      int16_t *q = to + o->left * depth + b * 8;
      for (int i = 0; i < in->w; i++, x += 8, q += depth) ST(q, wasm_i16x8_narrow_i32x4(ROUND4(x), ROUND4(x + 4)));
    }
  }
}

static void conv(const Op *o, const State *s, int y0, int y1) {
  const float low = o->act == RELU ? 0 : -__builtin_inff();
  const int integer = INTEGER(o), n = pixels(o);
  Left l;
  if (integer) left_int(o, s, y0, y1, &l); else left_f32(o, y0, y1, &l);
  for (int b = 0; b < blocks(o); b++)                              /* block by block, so its weights stay in L1 */
    for (int y = y0; y < y1; y++) {
      const void *a = l.data + (y - y0) * o->stride * l.row;
      const int c = b * 8, panel = c * l.len * o->kh;              /* where the block's weights start, in groups */
      float *out = block(o, y, b);
      if (!integer) panel_f32(a, l.px, n, l.len, o->kh, l.jump, (float *)s->w + panel, s->bias + c, low, out);
      else panel_int(a, l.px, n, l.len, o->kh, l.jump, (Weight *)s->w + panel * GROUP, s->scale + c, s->bias + c, l.unit, low, out);
      if (o->act > RELU) activate(out, n * 8, o->act);
    }
}

/* ---------------------------------------------------------------- depthwise convolution */

/* n pixels of a 3x3 filter on the rows r0, r1, r2 of one block. w: 8 biases, then 9 x 8 weights.
 * Four channels at a time: then all weights fit in registers. */
KERNEL void depthwise3(const float *r0, const float *r1, const float *r2, int advance, int n, const float *w, float low,
                       float *out) {
  const V l = F4(low);
  for (int half = 0; half < 8; half += 4) {
    const float *a = r0 + half, *b = r1 + half, *c = r2 + half;
    float *to = out + half;
    const V bias = LD(w + half), w0 = LD(w + half + 8), w1 = LD(w + half + 16), w2 = LD(w + half + 24), w3 = LD(w + half + 32),
            w4 = LD(w + half + 40), w5 = LD(w + half + 48), w6 = LD(w + half + 56), w7 = LD(w + half + 64), w8 = LD(w + half + 72);
    for (int i = n; i > 0; i--, a += advance, b += advance, c += advance, to += 8) {
      V s = MADD4(LD(a), w0, bias); IN_ORDER;
      s = MADD4(LD(a + 8), w1, s); IN_ORDER;
      s = MADD4(LD(a + 16), w2, s); IN_ORDER;
      s = MADD4(LD(b), w3, s); IN_ORDER;
      s = MADD4(LD(b + 8), w4, s); IN_ORDER;
      s = MADD4(LD(b + 16), w5, s); IN_ORDER;
      s = MADD4(LD(c), w6, s); IN_ORDER;
      s = MADD4(LD(c + 8), w7, s); IN_ORDER;
      s = MADD4(LD(c + 16), w8, s);
      ST(to, MAX4(s, l));
    }
  }
}

static void depthwise(const Op *o, const State *s, int y0, int y1) {
  const Op *in = &ops[o->in0];
  const int kh = o->kh, kw = o->kw, three = kh == 3 && kw == 3;
  const float low = o->act == RELU ? 0 : -__builtin_inff();
  /* pixels begin..end-1 are those for which the filter does not stick out on the left or right */
  const int begin = (o->left + o->stride - 1) / o->stride, end = min(o->w, (in->w - kw + o->left) / o->stride + 1);
  for (int y = y0; y < y1; y++)
    for (int b = 0; b < blocks(o); b++) {
      const float *w = (float *)s->w + b * 8 * (kh * kw + 1), *rows[5];
      float *out = block(o, y, b);
      for (int i = 0; i < kh; i++) {
        const int r = FIRST_ROW(o, y) + i;
        rows[i] = r >= 0 && r < in->h ? block(in, r, b) : zeros;
      }
      for (int x = 0; x < o->w; x++) {
        const int from = x * o->stride - o->left;                  /* column under the left edge of the filter */
        if (three && x == begin && end > begin) {
          depthwise3(rows[0] + from * 8, rows[1] + from * 8, rows[2] + from * 8, o->stride * 8, end - begin, w, low, out + x * 8);
          x = end - 1;
          continue;
        }
        V u = LD(w), v = LD(w + 4);
        for (int i = 0; i < kh; i++)
          for (int j = max(0, -from); j < min(kw, in->w - from); j++) {
            const float *p = rows[i] + (from + j) * 8, *q = w + 8 + (i * kw + j) * 8;
            u = MADD4(LD(p), LD(q), u);
            v = MADD4(LD(p + 4), LD(q + 4), v);
          }
        ST(out + x * 8, MAX4(u, F4(low))); ST(out + x * 8 + 4, MAX4(v, F4(low)));
      }
      if (o->act > RELU) activate(out, pixels(o) * 8, o->act);
    }
}

/* ---------------------------------------------------------------- the other operations, most compute one row */

static void input_row(const Op *o, int y) {                        /* RGBA bytes -> floats; alpha has weight 0 */
  const uint8_t *p = arena + head->input_offset + y * o->w * 4;
  float *out = block(o, y, 0);
  for (int i = 0; i < o->w; i++, p += 4, out += 8) {
    const V v = wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(wasm_v128_load32_zero(p)));
    ST(out, ADD4(MUL4(TO_FLOAT(v), F4(head->in_scale)), F4(head->in_bias)));
    ST(out + 4, F4(0));
  }
}

/* The second input may have fewer channels. The missing ones count as 0. */
static void add_row(const Op *o, int y) {
  const Op *second = &ops[o->in1];
  const float *a = block(&ops[o->in0], y, 0), *b = block(second, y, 0);
  float *out = block(o, y, 0);
  const int both = pixels(o) * blocks(second) * 8, all = pixels(o) * blocks(o) * 8;
  for (int i = 0; i < both; i += 4) ST(out + i, ADD4(LD(a + i), LD(b + i)));
  for (int i = both; i < all; i += 4) ST(out + i, LD(a + i));
}

/* x where it is positive, x * slope where it is not; one slope per channel (all 0: the usual RELU) */
static void prelu_row(const Op *o, const State *s, int y) {
  for (int b = 0; b < blocks(o); b++) {
    const float *a = block(&ops[o->in0], y, b), *f = (float *)s->w + b * 8;
    float *out = block(o, y, b);
    const V f0 = LD(f), f1 = LD(f + 4), nil = F4(0);
    for (int i = 0; i < pixels(o) * 8; i += 8) {
      const V u = LD(a + i), v = LD(a + i + 4);
      ST(out + i, MADD4(MIN4(u, nil), f0, MAX4(u, nil)));
      ST(out + i + 4, MADD4(MIN4(v, nil), f1, MAX4(v, nil)));
    }
  }
}

/* the largest value of each 2 x 2 pixels */
static void pool_row(const Op *o, int y) {
  const Op *in = &ops[o->in0];
  for (int b = 0; b < blocks(o); b++) {
    const float *p = block(in, 2 * y, b), *q = block(in, 2 * y + 1, b);
    float *out = block(o, y, b);
    for (int x = 0; x < o->w; x++, p += 16, q += 16, out += 8)
      for (int i = 0; i < 8; i += 4) ST(out + i, MAX4(MAX4(LD(p + i), LD(p + i + 8)), MAX4(LD(q + i), LD(q + i + 8))));
  }
}

/* x * factor + bias, both per channel. MUL: the factor is the only pixel in a row of the second input. */
static void scale_row(const Op *o, const State *s, int y) {
  const Op *second = o->kind == MUL ? &ops[o->in1] : 0;
  for (int b = 0; b < blocks(o); b++) {
    const float *a = block(&ops[o->in0], y, b), *f = second ? block(second, second->h == 1 ? 0 : y, b) : (float *)s->w + b * 8;
    float *out = block(o, y, b);
    const V f0 = LD(f), f1 = LD(f + 4), b0 = second ? F4(0) : LD(s->bias + b * 8), b1 = second ? F4(0) : LD(s->bias + b * 8 + 4);
    for (int i = 0; i < pixels(o) * 8; i += 8) {
      ST(out + i, MADD4(LD(a + i), f0, b0));
      ST(out + i + 4, MADD4(LD(a + i + 4), f1, b1));
    }
  }
}

/* Regroups pixels into patches and back: takes all pixels, row after row, as an array [n][a][b][c] and swaps
 * the axes a and b. */
static void swap(const Op *o) {
  const Op *in = &ops[o->in0];
  const int a = o->kh, b = o->kw, c = o->stride;
  for (int i = 0; i < o->h * o->w; i++) {
    const int n = i / (a * b * c), j = i / (a * c) % b, k = i / c % a, from = ((n * a + k) * b + j) * c + i % c;
    for (int q = 0; q < blocks(o); q++) {
      const float *x = block(in, from / in->w, q) + from % in->w * 8;
      float *out = block(o, i / o->w, q) + i % o->w * 8;
      ST(out, LD(x)); ST(out + 4, LD(x + 4));
    }
  }
}

static void store4(float *out, V v0, V v1) {                       /* the same 8 channels for four pixels */
  for (int i = 0; i < 32; i += 8) { ST(out + i, v0); ST(out + i + 4, v1); }
}

/* Attention over one row: softmax of the scores (first input, one per pixel), then the weighted sum of the
 * pixels of the second input. */
static void attend_row(const Op *o, int y) {
  const Op *values = &ops[o->in1];
  const float *score = block(&ops[o->in0], y, 0);
  float *weight = (float *)scratch;
  for (int i = 0; i < values->w; i++) weight[i] = score[i * 8];
  softmax(weight, values->w, 1);
  for (int b = 0; b < blocks(o); b++) {
    const float *x = block(values, y, b);
    V s = F4(0), t = F4(0);
    for (int i = 0; i < values->w; i++, x += 8) {
      s = MADD4(LD(x), SPLAT32(weight + i), s);
      t = MADD4(LD(x + 4), SPLAT32(weight + i), t);
    }
    store4(block(o, y, b), s, t);
  }
}

static void average(const Op *o) {                                 /* of the whole image, per channel */
  const Op *in = &ops[o->in0];
  const V k = F4(1.f / (in->w * in->h));
  for (int b = 0; b < blocks(o); b++) {
    V s = F4(0), t = F4(0);
    for (int y = 0; y < in->h; y++) {                              /* summed per row first, that is more exact */
      const float *x = block(in, y, b);
      V u = F4(0), v = F4(0);
      for (int i = 0; i < in->w; i++, x += 8) { u = ADD4(u, LD(x)); v = ADD4(v, LD(x + 4)); }
      s = ADD4(s, u); t = ADD4(t, v);
    }
    store4(block(o, 0, b), MUL4(s, k), MUL4(t, k));
  }
}

static Between sample(int i, int in, int out) {                    /* bilinear, half-pixel centres */
  float x = (i + 0.5f) * in / out - 0.5f;
  if (x < 0) x = 0;
  const int a = (int)x;
  return (Between){ a, min(a + 1, in - 1), x - a };
}

static void bilinear_row(const Op *o, const State *s, int y) {
  const Op *in = &ops[o->in0];
  const Between v = sample(y, in->h, o->h), *columns = s->w;
  float *mix = (float *)scratch;
  for (int b = 0; b < blocks(o); b++) {
    const float *p = block(in, v.a, b), *q = block(in, v.b, b);
    float *out = block(o, y, b);
    for (int i = 0; i < in->w * 8; i += 4) { const V x = LD(p + i); ST(mix + i, MADD4(SUB4(LD(q + i), x), F4(v.t), x)); }
    for (int x = 0; x < o->w; x++, out += 8) {
      const float *l = mix + columns[x].a * 8, *r = mix + columns[x].b * 8;
      const V t = SPLAT32(&columns[x].t), l0 = LD(l), l1 = LD(l + 4);
      ST(out, MADD4(SUB4(LD(r), l0), t, l0));
      ST(out + 4, MADD4(SUB4(LD(r + 4), l1), t, l1));
    }
  }
}

static void nearest_row(const Op *o, int y) {
  const Op *in = &ops[o->in0];
  const int times = o->w / in->w;
  for (int b = 0; b < blocks(o); b++) {
    const float *x = block(in, y * in->h / o->h, b);
    float *out = block(o, y, b);
    for (int i = 0; i < in->w; i++, x += 8)
      for (int j = 0; j < times; j++, out += 8) { ST(out, LD(x)); ST(out + 4, LD(x + 4)); }
  }
}

/* The result, as the caller wants it: channels of a pixel next to each other. The last convolution computed 2 x 2
 * output pixels per input pixel, as four groups of channels. */
static float *result_row(const Op *o, int y) { return (float *)(arena + o->offset) + y * o->w * o->c; }
static void output_row(const Op *o, int y) {
  const Op *in = &ops[o->in0];
  float *out = result_row(o, y);
  for (int k = 0; k < 2 * o->c; k++) {
    const int channel = y % 2 * 2 * o->c + k;
    const float *x = block(in, y / 2, channel / 8) + channel % 8;
    for (int i = 0; i < in->w; i++) out[i * 2 * o->c + k] = x[i * 8];
  }
  if (o->act == SOFTMAX) softmax(out, o->c, o->w); else activate(out, o->w * o->c, o->act);
}

/* The same without any change of size: the numbers of a tensor in their natural order. */
static void flat_row(const Op *o, int y) {
  float *out = result_row(o, y);
  for (int c = 0; c < o->c; c++) {
    const float *x = block(&ops[o->in0], y, c / 8) + c % 8;
    for (int i = 0; i < o->w; i++) out[i * o->c + c] = x[i * 8];
  }
}

/* ---------------------------------------------------------------- running */

/* How many rows of input k must exist before output rows up to y1 can be computed.
 * (convert.py contains the same rules, it needs them to size the ring buffers) */
static int rows_needed(const Op *o, int k, int y1) {
  const Op *in = &ops[k ? o->in1 : o->in0];
  switch (o->kind) {
    case CONV: case DEPTHWISE: return LAST_ROW(o, y1);
    case SWAP: case AVERAGE: return in->h;
    case BILINEAR: return sample(y1 - 1, in->h, o->h).b + 1;
    case NEAREST: return (y1 - 1) * in->h / o->h + 1;
    case OUTPUT: return (y1 + 1) / 2;
    case POOL: return 2 * y1;
  }
  return y1;
}

/* Makes sure that rows 0..upto-1 of an operation's output have been computed, and first, by recursion, the
 * rows of its inputs that this takes. */
static void produce(int i, int upto) {
  const Op *o = &ops[i];
  State *s = &states[i];
  upto = min(upto, o->h);
  while (s->done < upto) {
    const int y0 = s->done, y1 = min(y0 + o->strip, o->h);
    if (o->in0 >= 0) produce(o->in0, rows_needed(o, 0, y1));
    if (o->in1 >= 0) produce(o->in1, rows_needed(o, 1, y1));
    switch (o->kind) {
      case CONV: conv(o, s, y0, y1); break;
      case DEPTHWISE: depthwise(o, s, y0, y1); break;
      case SWAP: swap(o); break;
      case AVERAGE: average(o); break;
      default:
        for (int y = y0; y < y1; y++) switch (o->kind) {
          case INPUT: input_row(o, y); break;
          case ADD: add_row(o, y); break;
          case MUL: case SCALE: scale_row(o, s, y); break;
          case ATTEND: attend_row(o, y); break;
          case BILINEAR: bilinear_row(o, s, y); break;
          case NEAREST: nearest_row(o, y); break;
          case OUTPUT: output_row(o, y); break;
          case PRELU: prelu_row(o, s, y); break;
          case POOL: pool_row(o, y); break;
          case FLAT: flat_row(o, y); break;
        }
    }
    s->done = y1;
  }
}

EXPORT("run") void run(void) {
  for (int i = 0; i < head->ops; i++) states[i].done = 0;
  for (int i = 0; i < head->ops; i++) if (ops[i].root) produce(i, ops[i].h);
}

/* ---------------------------------------------------------------- loading */

static uint8_t *memory_end;                                        /* first free byte */
static void *take(int bytes) {                                     /* 64-byte aligned; memory is never given back */
  uint8_t *p = (uint8_t *)(((uintptr_t)memory_end + 63) & ~(uintptr_t)63);
  memory_end = p + bytes;
  int missing = (int)(((uintptr_t)memory_end + 65535) / 65536) - (int)__builtin_wasm_memory_size(0);
  if (missing > 0 && __builtin_wasm_memory_grow(0, missing) == (__SIZE_TYPE__)-1) __builtin_trap();
  return p;
}

/* 1. Returns where to put the first head_bytes bytes of the model file. */
EXPORT("reserve") void *reserve(int head_bytes) {
  memory_end = &__heap_base;
  head = take(head_bytes);
  return head;
}

/* 2. Lays out the memory. Returns where to put the rest of the file. That is inside the arena, which is not
 *    used yet at that moment, so the file takes no extra memory. */
EXPORT("plan") void *plan(int payload_bytes) {
  ops = (Op *)(head + 1);
  states = take(head->ops * sizeof(State));
  int work = 0, widest = 0;
  for (int i = 0; i < head->ops; i++) {
    const Op *o = &ops[i], *in = &ops[max(o->in0, 0)];
    State *s = &states[i];
    const int channels = blocks(o) * 8;
    widest = max(widest, pixels(o));
    if (o->kind == CONV) {
      const int rows = (o->strip - 1) * o->stride + o->kh, integer = INTEGER(o);
      s->bias = take(channels * 4);
      if (integer) s->scale = take(channels * 4);
      s->w = take(channels * o->kh * o->kw * depth_of(in) * (integer ? (int)sizeof(Weight) : 4));
      work = max(work, rows * (width_of(o) * depth_of(in) + 32) * (integer ? 2 : 4) + 2 * 4 * o->strip * pixels(o));
    }
    if (o->kind == DEPTHWISE) s->w = take(channels * (o->kh * o->kw + 1) * 4);
    if (o->kind == SCALE) { s->w = take(channels * 4); s->bias = take(channels * 4); }
    if (o->kind == PRELU) s->w = take(channels * 4);
    if (o->kind == BILINEAR) { s->w = take(o->w * sizeof(Between)); work = max(work, in->w * 32); }
    if (o->kind == ATTEND) work = max(work, in->w * 4);
  }
  scratch = take(work + 64);
  zeros = take(widest * 32);
  arena = take(max(head->arena_bytes, payload_bytes) + 64);
  return arena;
}

static float half_to_float(uint16_t h) {
  union { uint32_t i; float f; } u = { (h & 0x7fffu) << 13 };      /* right digits, exponent too small by 112 */
  u.f *= 0x1p112f;
  u.i |= (h & 0x8000u) << 16;
  return u.f;
}

/* weight number i in the file, as it is stored (integers still have to be multiplied by their scale) */
INLINE float stored(const uint8_t *p, int format, int i) {
  switch (format) {
    case I8: return ((const int8_t *)p)[i];
    case I16: return ((const int16_t *)p)[i];
    case F16: return half_to_float(((const uint16_t *)p)[i]);
  }
  return ((const float *)p)[i];
}

static void load_conv(const Op *o, State *s, const uint8_t *file) {
  const int c_in = ops[o->in0].c, depth = depth_of(&ops[o->in0]), taps = o->kh * o->kw, size = taps * c_in;
  const int integer = INTEGER(o), format = o->format, group = integer ? GROUP : 1;
  const uint8_t *from = file + o->weights;
  const float *scales = format >= I8 ? (const float *)(file + o->scales) : 0;
  float worst = 1;
  for (int c = 0; c < o->c; c++) {
    s->bias[c] = ((const float *)(file + o->bias))[c];
    if (!integer) continue;
    float magnitude = 0;
    for (int i = 0; i < size; i++) magnitude += __builtin_fabsf(stored(from, format, c * size + i));
    s->scale[c] = scales[c];
    if (magnitude > worst) worst = magnitude;
  }
  s->peak = 2147000000.f / worst;
  if (s->peak > 32767) s->peak = 32767;
  float *f = s->w;
  Weight *q = s->w;
  for (int p = 0; p < o->c; p += 8)                                /* 8 output channels next to each other */
    for (int t = 0; t < taps; t++)
      for (int g = 0; g < depth; g += group)
        for (int c = p; c < p + 8; c++)
          for (int i = g; i < g + group; i++) {
            const float w = c < o->c && i < c_in ? stored(from, format, c * size + t * c_in + i) : 0;
            if (integer) *q++ = (Weight)w; else *f++ = scales && c < o->c ? w * scales[c] : w;
          }
}

/* 3. Unpacks the weights into the order in which the kernels read them. */
EXPORT("load") void load(void) {
  const uint8_t *file = arena;
  for (int i = 0; i < head->ops; i++) {
    const Op *o = &ops[i];
    State *s = &states[i];
    const float *bias = (const float *)(file + o->bias);
    if (o->kind == CONV) load_conv(o, s, file);
    if (o->kind == DEPTHWISE) {
      float *to = s->w;
      for (int p = 0; p < o->c; p += 8)
        for (int t = -1; t < o->kh * o->kw; t++)
          for (int c = p; c < p + 8; c++) *to++ = c >= o->c ? 0 : t < 0 ? bias[c] : stored(file + o->weights, o->format, t * o->c + c);
    }
    if (o->kind == SCALE)
      for (int c = 0; c < o->c; c++) { ((float *)s->w)[c] = ((const float *)(file + o->weights))[c]; s->bias[c] = bias[c]; }
    if (o->kind == PRELU) for (int c = 0; c < o->c; c++) ((float *)s->w)[c] = ((const float *)(file + o->weights))[c];
    if (o->kind == BILINEAR) for (int x = 0; x < o->w; x++) ((Between *)s->w)[x] = sample(x, ops[o->in0].w, o->w);
  }
}

EXPORT("input") void *input(void) { return arena + head->input_offset; }
/* A network can end with several results (FLAT). They follow each other in memory. */
EXPORT("output") void *output(void) {
  int i = head->ops - 1;
  while (ops[i].kind == FLAT && ops[i - 1].kind == FLAT) i--;
  return result_row(&ops[i], 0);
}
EXPORT("extra") void *extra(void) { return arena + head->extra_offset; }
