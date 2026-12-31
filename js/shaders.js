// GLSL for the digi render pipeline (WebGL2 / GLSL ES 3.00).
//
//   PREP   crop + mirror the photo, clean skin and sensor noise   (full size)
//   GLOW   bright parts only, blurred; used by the soft look      (small)
//   BLUR   separable gaussian for GLOW                            (small)
//   GRADE  light, white balance, colour, contrast, sharpening     (full size)
//
// js/scene.js supplies what is known about the photo: masks as local linear
// functions of the photo's own colours (so edges stay sharp at any size), and
// small maps of the light and of what is where. js/edit.js decides what to do.

export const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform vec4 uCrop;
uniform float uMirror, uHasPerson, uGuideLod;
uniform sampler2D uSrc, uPerson, uSkinMap;
const vec3 LUMA = vec3(0.25, 0.65, 0.10);

vec2 srcUv(vec2 uv){
  vec2 i = vec2(uv.x, 1.0-uv.y);
  if(uMirror > 0.5) i.x = 1.0-i.x;
  return uCrop.xy + i*uCrop.zw;
}
float maskAt(sampler2D m, vec2 s, vec3 guide){
  vec4 k = texture(m, s);
  return uHasPerson*clamp(dot(k.rgb, guide) + k.a, -1.0, 1.0);
}
float hash(vec2 p){
  vec3 q = fract(vec3(p.xyx)*0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y)*q.z);
}`;

export const FS_PREP = HEAD + `
uniform float uSmooth, uDenoise, uClean, uRadius, uTapLod, uWide;
uniform vec2 uPx, uNoise;     // uNoise: standard deviation of the noise, background and person
void main(){
  vec2 s = srcUv(vUv);
  vec3 c0 = texture(uSrc, s).rgb;
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float skin = max(maskAt(uSkinMap, s, guide), 0.0), person = max(maskAt(uPerson, s, guide), 0.0);
  // Three reasons to clean up: it is skin, it gets brighter (and so does its
  // noise), or there is noise to begin with.
  float noise = mix(uNoise.x, uNoise.y, person), lifted = uDenoise*person*mix(0.15, 1.0, smoothstep(0.002, 0.007, noise*(1.0 + uDenoise)));      // clean stays crisp
  float amount = 1.0 - (1.0 - uSmooth*smoothstep(0.35, 0.85, skin))*(1.0 - max(uClean*(1.0-person), lifted))
                     *(1.0 - min(uClean*2.4, 0.95)*smoothstep(0.0025, 0.0085, noise));
  vec3 res = c0;
  if(amount > 0.01){
    // Edge-aware average. Skin gets a wide range (blotches, hard phone
    // sharpening); everything else only loses noise. The taps read a mip level
    // that matches their spacing, so grain cannot get through between them.
    float lod = max(uTapLod + log2(mix(0.45, 1.0, skin)), 0.0);
    vec2 r = uRadius*mix(0.45, 1.0, skin)*uPx;
    vec3 mid = textureLod(uSrc, s, lod).rgb;
    float level = clamp(dot(mid, LUMA)*2.0, 0.2, 1.0);       // in the dark, eyes and lips are small differences too
    float tight = 1.0/(mix(1.0/900.0, 1.0/500.0, skin)*level*level + 3.0*noise*noise);
    vec3 sum = mid; float ws = 1.0;
    for(int i=0;i<28;i++){
      float fi = float(i);
      float a = fi*2.39996323;
      vec3 c = textureLod(uSrc, srcUv(vUv + vec2(cos(a), sin(a))*sqrt((fi+0.5)/28.0)*r), lod).rgb;
      vec3 d = c-mid;
      float w = exp(-dot(d,d)*tight);
      sum += c*w; ws += w;
    }
    // Put the fine detail back: all of it where it is stronger than the noise
    // (lashes, hair, edges), little of it where it is not. Pores survive.
    // In a noisy photo single pixels cannot be trusted: a line has neighbours.
    vec2 px = uPx*uCrop.zw;
    vec3 near = (c0 + texture(uSrc, s+vec2(px.x,0.0)).rgb + texture(uSrc, s-vec2(px.x,0.0)).rgb + texture(uSrc, s+vec2(0.0,px.y)).rgb + texture(uSrc, s-vec2(0.0,px.y)).rgb)*0.2;
    float grain = smoothstep(0.003, 0.010, noise);
    vec3 fine = mix(c0, near, grain*(1.0 - 0.6*skin)) - mid;
    float real = smoothstep((mix(1.6, 1.0, grain)*noise + 0.002*level)*(1.0+lifted), (mix(4.5, 3.0, grain)*noise + 0.012*level)*(1.0+lifted), abs(dot(fine, LUMA)));
    float rest = mix(0.35, 0.65, skin)*(1.0 - smoothstep(0.002 + 0.003*skin, 0.010 + 0.004*skin, noise))*(1.0 - 0.6*lifted) + mix(0.12, 0.55*(1.0 - 0.5*lifted), skin);
    res = mix(c0, sum/ws + fine*mix(rest, mix(1.0, 0.92, skin), real), amount);
    // Pores and drops that glitter are dots. Anything that goes on in some direction (a hair, an edge) has two
    // neighbours that are as bright, and a jewel or the light in an eye stands out much more.
    if(uSmooth*skin > 0.05){
      float open = 0.0, low = 1.0, high = 0.0, here = dot(res, LUMA), q = 0.17*uRadius, clean = min(3.0*uSmooth, 0.85)*smoothstep(0.35, 0.85, skin);
      for(int i=0;i<4;i++){
        vec2 d = vec2(cos(0.7853981634*float(i)), sin(0.7853981634*float(i)))*q*uPx*uCrop.zw, n = max(0.7, 1.2/q)*d, l = vec2(dot(textureLod(uSrc, s+n, 0.0).rgb, LUMA), dot(textureLod(uSrc, s-n, 0.0).rgb, LUMA));
        open = max(open, min(dot(textureLod(uSrc, s+d, 0.5).rgb, LUMA), dot(textureLod(uSrc, s-d, 0.5).rgb, LUMA)));
        low = min(low, min(l.x, l.y)); high = max(high, max(l.x, l.y));
      }
      float over = max(here - open, 0.0), under = max(low - here, 0.0);
      res *= 1.0 - clean*(1.0 - smoothstep(0.16, 0.32, over))*(1.0 - smoothstep(0.5, 1.0, over/max(open, 0.02)))*over/max(here, 0.02);
      // Dark dots go as well where all around is even: pores, stray hair, dust. A beard is never even, and a mole is larger or much darker.
      res *= 1.0 + clean*(1.0 - smoothstep(0.7, 2.0, (high - low)/max(under, 0.004)))*(1.0 - smoothstep(0.14, 0.32, under/max(low, 0.02)))*under/max(here, 0.02);
    }
  }
  // Skies and walls are stored in steps of 1/255. Darkening them pulls the steps
  // apart until they show as rings: average over them, at random distances.
  // Not over what is burnt out: there a step of 1/255 is the edge of something.
  float smoothed = (1.0 - smoothstep(0.2, 0.6, skin))*(1.0 - smoothstep(0.003, 0.007, noise))*(1.0 - smoothstep(0.980, 0.992, max(c0.r, max(c0.g, c0.b))));
  if(smoothed > 0.0) for(int i=0;i<2;i++){
    float a = 6.2831853*hash(gl_FragCoord.xy + 37.0*float(i)), q = uWide*(0.5 + 0.5*float(i))*(0.25 + 0.75*hash(gl_FragCoord.yx + 11.0 + 53.0*float(i)));
    vec2 d1 = vec2(cos(a), sin(a))*q*uPx, d2 = vec2(-sin(a), cos(a))*q*uPx;
    vec3 m = (textureLod(uSrc, srcUv(vUv+d1), 2.5).rgb + textureLod(uSrc, srcUv(vUv-d1), 2.5).rgb + textureLod(uSrc, srcUv(vUv+d2), 2.5).rgb + textureLod(uSrc, srcUv(vUv-d2), 2.5).rgb)*0.25, e = abs(m - res);
    res = mix(res, m, smoothed*(1.0 - smoothstep(1.3/255.0, 2.8/255.0, max(e.r, max(e.g, e.b)))));
  }
  // Dither, so that smooth dark skin does not turn into steps when it is lifted.
  o = vec4(res + (hash(gl_FragCoord.xy) - 0.5)/255.0, skin);
}`;

export const FS_BLUR = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
uniform sampler2D uImg;
uniform vec2 uDir;
void main(){
  vec4 c = texture(uImg, vUv)*0.2270270270;
  c += (texture(uImg, vUv+uDir*1.3846153846) + texture(uImg, vUv-uDir*1.3846153846))*0.3162162162;
  c += (texture(uImg, vUv+uDir*3.2307692308) + texture(uImg, vUv-uDir*3.2307692308))*0.0702702703;
  o = c;
}`;

const LIGHT = `
uniform sampler2D uImg, uAround, uLayer, uOn, uOff;
uniform vec3 uGain;           // white balance, for OKLab's cone responses
uniform vec3 uShift;          // light in logit units: everywhere, on people, behind them
uniform vec2 uLevel, uCurve;  // brightness (logit) that contrast turns around, and contrast: behind people, on them
uniform float uVeil, uWhite, uLess, uFill, uEv, uShine;

vec3 toLin(vec3 c){ return mix(c/12.92, pow((c+0.055)/1.055, vec3(2.4)), step(0.04045, c)); }
vec3 toGam(vec3 c){ return mix(c*12.92, 1.055*pow(max(c, 0.0), vec3(1.0/2.4))-0.055, step(0.0031308, c)); }
// OKLab, with white-balance gains applied to its cone responses.
vec3 toLab(vec3 c, vec3 gain){
  vec3 m = vec3(dot(c, vec3(0.4122214708, 0.5363325363, 0.0514459929)),
                dot(c, vec3(0.2119034982, 0.6806995451, 0.1073969566)),
                dot(c, vec3(0.0883024619, 0.2817188376, 0.6299787005)));
  m = pow(max(m, 0.0), vec3(1.0/3.0))*gain;
  return vec3(dot(m, vec3(0.2104542553, 0.7936177850, -0.0040720468)),
              dot(m, vec3(1.9779984951, -2.4285922050, 0.4505937099)),
              dot(m, vec3(0.0259040371, 0.7827717662, -0.8086757660)));
}
vec3 fromLab(vec3 c){
  vec3 m = vec3(c.x + 0.3963377774*c.y + 0.2158037573*c.z,
                c.x - 0.1055613458*c.y - 0.0638541728*c.z,
                c.x - 0.0894841775*c.y - 1.2914855480*c.z);
  m = m*m*m;
  return vec3(dot(m, vec3(4.0767416621, -3.3077115913, 0.2309699292)),
              dot(m, vec3(-1.2684380046, 2.6097574011, -0.3413193965)),
              dot(m, vec3(-0.0041960863, -0.7034186147, 1.7076147010)));
}
// Lightness as light in logit units, and back: more light never burns out, less light keeps what is bright alive.
float lg(float L){ float y = clamp(L*L*L, 2e-5, 0.9995); return log(y/(1.0-y)); }
float ex(float x){ return pow(1.0/(1.0+exp(-x)), 1.0/3.0); }
// Haze goes, and white is white.
float toned(float L){ float y = max(L, 0.0); y *= y*y; return pow(min(max(y - uVeil, 0.3*y)*uWhite, 0.999), 1.0/3.0); }

struct Place {
  float skin, hair, face, lips;      // what is here. face: only faces whose points are known
  float person, share;               // the person, as the mask has it, and how much of the light on people this place gets
  float sky, lamp, near, zone;       // zone: how much of the person is right around here
};
Place placeAt(vec2 s, vec3 guide, float skin){
  vec4 a = texture(uAround, s), l = texture(uLayer, s);
  // White cloth in front of a white wall: what tells them apart there is mostly noise. Then the outline goes by the colour around, and gets soft instead of frayed.
  float alike = 1.0 - smoothstep(0.05, 0.12, distance(texture(uOn, s).rgb, texture(uOff, s).rgb));
  if(alike > 0.0) guide = mix(guide, textureLod(uSrc, s, uGuideLod + 2.0).rgb, alike);
  float m = max(maskAt(uPerson, s, guide), 0.0), sky = a.r*(1.0-m), lamp = a.b*(1.0-m);
  return Place(skin, max(-maskAt(uSkinMap, s, guide), 0.0)*m, l.a*uHasPerson, l.b*uHasPerson, m, smoothstep(0.12, 0.88, m), sky, lamp, 0.75*a.g*(1.0-sky)*(1.0-lamp), uHasPerson*texture(uOn, s).a);
}

// How much more light a place of lightness l gets with everything else, and on top of that as a part of a person. White cloth keeps its folds.
float onAll(float l, float all, float sky){ return all*(1.0 - 0.6*sky)*(all > 0.0 ? 1.0 - 0.5*smoothstep(0.72, 0.92, l) : 1.0); }
float onThem(float l, float people, float skin){ return people*(people > 0.0 ? 1.0 - (1.0 - min(1.3*skin, 1.0))*smoothstep(0.62, 0.88, l)*(0.6 + 0.3*smoothstep(0.86, 0.96, l)) : 1.0); }

// The new brightness (logit) of a pixel of lightness L that lies in light of the lightness base. raw: its linear colour.
// The light changes on a smooth layer: detail, and the way light falls on a face, stay as they are.
float lit(float L, float base, vec3 raw, inout Place at, vec2 s){
  float x = lg(L), all = uShift.x, people = uShift.y - uLess*(texture(uAround, s).a*255.0 - 128.0)/60.0, back = (1.0 - 0.6*at.sky)*(1.0-at.lamp)*uShift.z;
  // Small holes in the mask are filled. What is bright at an uncertain edge belongs to what is behind.
  float W = max(at.share, smoothstep(0.62, 0.90, uHasPerson*texture(uOff, s).a)*smoothstep(0.90, 0.99, at.zone));
  W *= 1.0 - smoothstep(0.50, 0.80, L)*(1.0 - smoothstep(0.55, 0.95, at.share));
  W += (1.0-W)*at.near;
  // Black stays black, white cloth keeps its folds, and the sky is out of reach.
  float keep = smoothstep(0.06, 0.24, base), shift = onAll(base, all, at.sky) + W*onThem(base, people, at.skin);
  if(all + people > 0.0) shift *= keep;
  shift += (1.0-W)*back;
  // On the outline a pixel has some of both sides in it. The colours of both sides tell how much of each:
  // light them separately, and mix them again. Otherwise there would be a bright line around people.
  float edge = smoothstep(0.02, 0.12, at.zone)*(1.0 - smoothstep(0.90, 0.985, at.zone)*smoothstep(0.90, 0.99, at.person));
  if(edge > 0.0 && abs(people) + abs(uShift.z) > 0.05){
    vec3 F = texture(uOn, s).rgb, B = texture(uOff, s).rgb; F *= F; B *= B;
    vec3 gap = B - F, d = raw - F; float g2 = max(dot(gap, gap), 1e-6), part = clamp(dot(d, gap)/g2, 0.0, 1.0), rest = length(d - part*gap)/sqrt(g2);
    part = max(part, 1.0 - smoothstep(0.02, 0.50, max(at.person, at.zone)));
    float f = toned(toLab(F, uGain).x), b = toned(toLab(B, uGain).x), kf = smoothstep(0.06, 0.24, f), kb = smoothstep(0.06, 0.24, b);
    float f1 = ex(lg(f) + (onAll(f, all, 0.0) + onThem(f, people, max(maskAt(uSkinMap, s, sqrt(F)), 0.0)))*(all + people > 0.0 ? kf : 1.0)), b1 = ex(lg(b) + onAll(b, all, at.sky)*(all > 0.0 ? kb : 1.0) + back + people*at.near*kb);
    float both = lg(pow(mix(f1*f1*f1, b1*b1*b1, part), 1.0/3.0)) - lg(pow(mix(f*f*f, b*b*b, part), 1.0/3.0));
    edge *= (1.0 - smoothstep(0.12, 0.30, rest))*smoothstep(0.02, 0.12, sqrt(g2))*smoothstep(0.02, 0.15, max(part, 1.0-at.share));
    shift = mix(shift, both, edge); W = mix(W, 1.0-part, edge);
  }
  at.share = W;
  float level = lg(base) + shift;
  shift += max(uLevel.y - level, 0.0)*uFill*at.skin*keep;      // light from the front reaches into the shadows of a face
  shift += uShine*at.skin*smoothstep(0.0, 0.9, x + shift - uLevel.y);      // what shines on skin already
  x += shift;
  // Contrast, most in the middle.
  float d = x - mix(uLevel.x, uLevel.y, W), c = mix(uCurve.x, uCurve.y, W)*(1.0 - 0.6*at.sky)*(1.0 - 0.8*smoothstep(0.80, 0.95, L));      // not in the brightest places, or folds and clouds would burn out
  return x + 1.15*c*d/(1.0 + 0.25*abs(d)) + uEv;
}
float baseOf(vec2 s, float was, float now){ vec2 k = texture(uLayer, s).rg; return clamp(toned((k.x*was + k.y)*now/max(was, 0.02)), 0.0, 1.0); }
`;

export const FS_GLOW = HEAD + LIGHT + `
void main(){
  vec2 s = srcUv(vUv);
  vec4 c = texture(uImg, vUv);
  vec3 raw = toLin(c.rgb), lab = toLab(raw, uGain); Place at = placeAt(s, textureLod(uSrc, s, uGuideLod).rgb, c.a);
  float L = ex(lit(toned(lab.x), baseOf(s, toLab(raw, vec3(1.0)).x, lab.x), raw, at, s));
  vec3 lin = max(fromLab(vec3(L, lab.yz*L/max(lab.x, 0.02))), 0.0);
  o = vec4(sqrt(min(lin*smoothstep(0.42, 0.88, L)*mix(0.25, 1.0, at.person), 1.0)), 1.0);      // people glow, a white sky or wall behind them hardly: that would be haze
}`;

export const FS_GRADE = HEAD + LIGHT + `
uniform sampler2D uGlowTex;
uniform vec3 uRest;      // the light that is left in the photo (a/L, b/L), and how much of it goes from what is white
uniform vec2 uPx, uNoise, uFrom, uTo, uTurn;      // colour of the skin (a/L, b/L): as it is, as it should be; and how differences from it are turned
uniform float uScale, uDetailLod, uOriginal, uSeed, uSkin, uHue, uWide, uMost, uNeon, uColour, uDeep, uOpen, uVib, uDusk, uCold, uWarm, uClarity, uSharp, uSoft, uGlow, uGrain;

// The colour nearby, for local contrast. Leaves out whatever is much brighter or
// darker than this pixel, or the sky would glow around a dark head. w: how much the brightness differs there.
vec4 nearby(vec2 uv, vec3 c, float here){
  vec2 d = exp2(uDetailLod)/vec2(textureSize(uImg, 0));
  vec3 sum = c*0.5; float ws = 0.5, low = here, high = here;
  for(int i=0;i<8;i++){
    float a = float(i)*0.7853982 + 0.39;
    vec3 q = textureLod(uImg, uv + vec2(cos(a), sin(a))*d*(i%2 == 0 ? 0.6 : 1.3), uDetailLod - 1.0).rgb; float y = dot(q, LUMA), e = (y-here)/0.10, w = exp(-e*e);
    sum += q*w; ws += w; low = min(low, y); high = max(high, y);
  }
  return vec4(sum/ws, high-low);
}
float core(float x, float t){ return sign(x)*max(abs(x)-t, 0.0); }   // leave noise alone
// Back to RGB. A colour too bright for the screen first gives back most of the light it was given: a red dress
// stays red instead of turning pink. What still does not fit gets paler and keeps its hue. had: lightness
// before; keep: 1 for skin and hair. (Paler versions of pure blue are just outside at first: hence the half percent.)
#define OUT(c) (min(c.r, min(c.g, c.b)) < -0.005*max(c.r, max(c.g, c.b)) || max(c.r, max(c.g, c.b)) > 1.001)
vec3 onScreen(vec3 q, float had, float keep){
  vec3 rgb = fromLab(q);
  float high = max(rgb.r, max(rgb.g, rgb.b));
  if(high > 1.0){ q *= mix(max(pow(high, -0.30), min(had/q.x, 1.0)), 1.0, keep); rgb = fromLab(q); }
  if(OUT(rgb)){
    float fits = 0.0, none = 1.0;
    for(int i=0;i<7;i++){ float m = 0.5*(fits + none); vec3 c = fromLab(vec3(q.x, q.yz*m)); if(OUT(c)) none = m; else fits = m; }
    rgb = fromLab(vec3(q.x, q.yz*fits));
  }
  return rgb;
}
void main(){
  vec2 s = srcUv(vUv);
  if(uOriginal > 0.5){ o = vec4(texture(uSrc, s).rgb, 1.0); return; }   // compare with the original
  vec4 px = texture(uImg, vUv);
  Place at = placeAt(s, textureLod(uSrc, s, uGuideLod).rgb, px.a);
  float skin = at.skin, flesh = min(1.3*skin, 1.0), person = at.share;

  // --- detail, measured before the light changes
  float l0 = dot(px.rgb, LUMA); vec2 d = uPx*max(uScale, 0.75);
  vec4 next = vec4(dot(texture(uImg, vUv+vec2(d.x,0.0)).rgb, LUMA), dot(texture(uImg, vUv-vec2(d.x,0.0)).rgb, LUMA),
                   dot(texture(uImg, vUv+vec2(0.0,d.y)).rgb, LUMA), dot(texture(uImg, vUv-vec2(0.0,d.y)).rgb, LUMA)), wide = nearby(vUv, px.rgb, l0);
  float noise = mix(uNoise.x, uNoise.y, person), fine = clamp(core(l0-dot(next, vec4(0.25)), 0.004 + 1.5*noise), -0.07, 0.07), mid = clamp(core(l0-dot(wide.rgb, LUMA), 0.5*noise), -0.14, 0.14);
  // No lines along outlines: crisper never means brighter or darker than what is right beside it, and local contrast stays away from strong edges.
  float low = min(min(next.x, next.y), min(next.z, next.w)), high = max(max(next.x, next.y), max(next.z, next.w)), by = max(uSharp, 0.7);
  fine = clamp(fine, -max(l0-low, 0.0)/by - 0.004, max(high-l0, 0.0)/by + 0.004); mid *= 1.0 - 0.9*smoothstep(0.08, 0.22, wide.w);

  // --- the colour of the light
  vec3 raw = toLin(px.rgb), was = toLab(raw, vec3(1.0)), lab = toLab(raw, uGain);
  float L0 = max(lab.x, 0.004), grey = length(was.yz)/max(was.x, 0.05);
  // What is grey in the photo is not given a colour by that: not white cloth, not a wall, not black hair. Nor is what is burnt out: it can only get paler.
  float plain = max((1.0 - min(1.4*skin, 1.0))*(1.0 - smoothstep(0.022 + 0.02*at.hair, 0.05 + 0.04*at.hair, grey))*(1.0 - 0.8*uCold*at.hair), smoothstep(0.93, 0.995, max(px.r, max(px.g, px.b))));
  vec2 way = was.yz/max(length(was.yz), 1e-5); lab.yz = mix(lab.yz, way*clamp(dot(lab.yz, way), 0.0, grey*lab.x), plain);

  // --- light
  float L1 = toned(L0), x0 = lg(L1), x = lit(L1, baseOf(s, was.x, L0), raw, at, s), L = ex(x), more = smoothstep(0.4, 1.5, x-x0);
  if(more > 0.0){ vec3 near = toLab(toLin(wide.rgb), uGain); lab.yz = mix(lab.yz, near.yz*lab.x/max(near.x, 0.02), 0.9*more*(1.0-plain)); }      // more light shows the noise in the colours too
  // More light on a colour makes it richer, less in what is nearly black: there it is noise.
  float r = L/max(L0, 0.03); lab.yz *= 1.0 + (r-1.0)*(r > 1.0 ? smoothstep(0.08, 0.30, L0) : 1.0);

  // --- skin: the usual colour of it goes to where it belongs, and colours like it go along. What differs from that keeps its difference. Only red patches get a little calmer: cheeks stay pinker than the rest
  float C = length(lab.yz), h = C > 1e-6 ? atan(lab.z, lab.y) : 0.0, on = max(skin, uNeon*person*(1.0-at.hair)*smoothstep(0.13, 0.20, C/max(L, 0.05))*exp(-(h-uHue)*(h-uHue)/0.1225));      // under a red lamp the network takes skin for cloth
  float paint = 0.0;      // no skin has so much colour: painted nails, face paint, a red nose
  if(uSkin*on > 0.0){
    float l = max(L, 0.05), e = length(lab.yz/l - uFrom)/uWide, top = uMost*max(L, 0.2); paint = smoothstep(1.7, 2.4, C/(l*max(length(uFrom), 0.07)))*smoothstep(0.30, 0.45, L)*(1.0-uNeon);
    vec2 off = lab.yz/l - uFrom, red = vec2(sin(uHue), -cos(uHue)); float redder = max(dot(off, red), 0.0); off -= 0.35*redder*red;
    float k = exp(-e*e)*on*uSkin*(1.0 - 0.75*at.lips*smoothstep(0.10, 0.35, redder/max(length(uFrom), 0.1)))*(1.0-paint);      // lips stay red. Where nothing is redder than the skin there are none: in a blurred face the points can be wrong
    // Pale skin gets more colour, but not more blotches: only what lies between it and white is stretched, so white stays white. No other difference grows.
    float size = max(length(uFrom), 1e-3), held = 1.0/max(length(uTurn), 1.0); vec2 tint = uFrom/size; off = held*off + (1.0-held)*clamp(dot(off, tint), -size, 0.0)*tint;
    vec2 to = l*(uTo + vec2(off.x*uTurn.x - off.y*uTurn.y, off.x*uTurn.y + off.y*uTurn.x)); float c = length(to);
    if(c > top) to *= (top + 0.12*(c-top))/c;
    // Where the light is another one, skin may have the right colour already: the side in the sun of somebody who sits in blue shade, a face behind a grey beard. What is there already keeps its hue, the rest is turned only as far as it has to be.
    vec2 is = lab.yz/l - 0.35*redder*red*(1.0 - smoothstep(0.70, 0.90, h)); float turn = atan(uTurn.y, uTurn.x), apart = sign(turn)*atan(uFrom.x*is.y - uFrom.y*is.x, dot(uFrom, is) + 1e-6);
    float there = clamp((apart - 0.16)/max(abs(turn), 0.12), 0.0, 1.0)*(1.0 - smoothstep(2.1, 3.1, abs(apart))), back = there*atan(is.x*to.y - is.y*to.x, dot(is, to) + 1e-6);
    to = mat2(cos(back), -sin(back), sin(back), cos(back))*to;
    lab.yz = mix(lab.yz, to, k);
  }

  // --- other colours: leaves less yellow, skies less violet, pale colours a little fresher
  // White under a lamp has just the colour of the light that is left there: a wall, a shirt. It gets whiter, bright or in the shade.
  // What has a colour of its own keeps it: a pink wall, blond hair, the paper of an old photo.
  float free = (1.0-flesh)*uColour, rear = free*(1.0-person); vec2 own = (lab.yz/max(L, 0.05) - uRest.xy)/(0.012 + 0.5*length(uRest.xy));
  lab.yz -= uRest.xy*uRest.z*exp(-dot(own, own))*smoothstep(0.35, 0.75, L)*free*(1.0-at.hair)*L;
  C = length(lab.yz); h = C > 1e-6 ? atan(lab.z, lab.y) : 0.0; float h1 = h < 0.0 ? h + 6.2831853 : h;
  float green = exp(-(h-2.05)*(h-2.05)/0.1444)*smoothstep(1.70, 1.85, h)*smoothstep(0.045, 0.085, C)*rear*uOpen*uDeep, blue = exp(-(h1-4.3)*(h1-4.3)/0.25)*smoothstep(0.015, 0.05, C)*rear*uDeep;
  L *= (1.0 - 0.05*green)*(1.0 - 0.07*blue*smoothstep(0.55, 0.75, L));
  h += 0.45*green*clamp(2.12-h, -0.1, 0.35) - 0.45*blue*clamp(h1-4.40, 0.0, 0.4);
  C *= (1.0 - 0.12*green)*(1.0 + 0.10*blue*(1.0 - smoothstep(0.08, 0.14, C)))*(1.0 + uDusk*at.sky*uColour)*(1.0 + uVib*(uVib > 0.0 ? exp(-C*C/0.0049)*free*(1.0 - 0.7*person) : 1.0 - 0.5*flesh));

  // --- finish: crisp where there is structure, calm on skin
  float crisp = (1.0-skin)*(1.0 - 0.8*at.sky)*(1.0 - 0.8*smoothstep(0.0018, 0.0055, uNoise.x*2.0)), scale = L/max(L0, 0.05);
  L += min(scale, 1.6)*(mid*(uClarity*crisp - uSoft*skin*(1.0 - 0.8*at.lips)) + fine*uSharp*mix(mix(0.8, 1.0, person)*(1.0 - 0.8*at.sky), mix(0.7, 1.0, at.lips), skin));
  vec3 q = vec3(max(L, 0.0), C*vec2(cos(h), sin(h)));
  q.yz += uWarm*vec2(0.006, 0.030)*smoothstep(0.0, 0.5, L)*(1.0 - 0.6*skin);

  vec3 rgb = onScreen(q, L0, max(skin*(1.0-paint), at.hair));
  if(uGlow > 0.0){
    vec3 b = texture(uGlowTex, vUv).rgb; b *= b;
    rgb = 1.0 - (1.0-clamp(rgb, 0.0, 1.0))*(1.0 - uGlow*mix(0.25, 1.0, smoothstep(0.15, 0.62, L))*b);      // black stays black
  }
  vec3 c = toGam(clamp(rgb, 0.0, 1.0));
  vec2 gp = gl_FragCoord.xy;
  if(uGrain > 0.0){
    vec2 gq = floor(gp/max(uScale, 1.0));
    c += (hash(gq+uSeed) + hash(gq*1.37+uSeed+19.1) - 1.0)*uGrain*0.10*(1.0-0.6*L);
  }
  c += (hash(gp+uSeed+7.7) - 0.5)/255.0;                       // dither: no banding in skies and walls
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
