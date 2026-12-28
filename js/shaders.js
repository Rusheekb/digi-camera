// GLSL for the digi render pipeline (WebGL2 / GLSL ES 3.00).
//
//   PREP   crop + mirror the photo, clean skin and sensor noise   (full size)
//   GLOW   bright parts only, blurred; used by the soft look      (small)
//   BLUR   separable gaussian for GLOW                            (small)
//   GRADE  relight, white balance, colour, tone, sharpening       (full size)
//   RELIGHT  the same photo in the light of a flash worked out from its shape   (small)
//
// js/scene.js supplies what is known about the photo: masks as local linear
// functions of the photo's own colours (so edges stay sharp at any size), a
// small map of how the light falls, and all the numbers.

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
    float tight = 1.0/(mix(1.0/900.0, 1.0/110.0, skin)*level*level + 3.0*noise*noise);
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
    vec3 fine = mix(c0, near, grain) - mid;
    float real = smoothstep((mix(1.6, 1.0, grain)*noise + 0.002*level)*(1.0+lifted), (mix(4.5, 3.0, grain)*noise + 0.012*level)*(1.0+lifted), abs(dot(fine, LUMA)));
    float rest = mix(0.35, 0.65, skin)*(1.0 - smoothstep(0.002 + 0.003*skin, 0.010 + 0.004*skin, noise))*(1.0 - 0.6*lifted) + 0.12;
    res = mix(c0, sum/ws + fine*mix(rest, mix(1.0, 0.92, skin), real), amount);
    // Pores and drops that glitter are dots. Anything that goes on in some direction (a hair, an edge) has two
    // neighbours that are as bright, and a jewel or the light in an eye stands out much more.
    if(uSmooth*skin > 0.05){
      float open = 0.0, low = 1.0, high = 0.0, here = dot(res, LUMA), q = 0.17*uRadius, clean = min(2.2*uSmooth, 0.85)*smoothstep(0.35, 0.85, skin);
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

const LAB = `
uniform sampler2D uImg, uLight, uMarks, uTint, uFace;
uniform vec3 uWbS, uWbB;
uniform vec2 uDome;           // fall-off toward the edges of the skin: strength, and where it is zero
uniform vec2 uEven;           // how far darker and brighter parts of the body are brought to the light on the face
uniform float uBase, uTinted, uDeepSkin, uLift, uLess, uFlat, uRound, uForm, uMould, uSheen, uDrop, uHold, uAiry, uLamps, uSpill, uEv;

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
// Gains that remove the colour c (a/L, b/L) from the light.
vec3 gainFor(vec2 c){
  return 1.0/vec3(1.0 + dot(c, vec2(0.3963377774, 0.2158037573)), 1.0 - dot(c, vec2(0.1055613458, 0.0638541728)), 1.0 - dot(c, vec2(0.0894841775, 1.2914855480)));
}
// What scene.js knows about this place in the photo.
struct Spot {
  vec4 map;       // light compared with the face (ln), brightness of the skin around here (ln), reach of the flash (below 0: sky), fall-off toward the edges of the body
  vec4 marks;     // lamps, how squarely skin faces the camera, less light for this person, how bright they were (logit units)
  vec4 face;      // faces whose shape is known: the light that is missing here, how far to go by that, lips, where it shines
  float blond;    // light hair, however dark it may be here: it lies in the shade
  vec2 tint;      // where the light on the skin has another colour than on the face: that colour
  float vague;    // the outline of the person is not to be trusted
  float pale;     // bright things here have no colour of their own
};
Spot spotAt(vec2 s){
  vec4 k = texture(uMarks, s), f = texture(uFace, s), t = texture(uTint, s);
  return Spot(texture(uLight, s), vec4(k.rg, (k.ba*255.0 - 128.0)/60.0), vec4((f.r*255.0 - 128.0)/127.0, f.g, max(f.b*255.0 - 128.0, 0.0)/127.0, f.a), max(128.0 - f.b*255.0, 0.0)/128.0, (t.rg*255.0 - 128.0)/400.0, t.b, t.a);
}
// Keep the flash off the first pixels of background: a dark fringe goes
// unnoticed, a bright one looks like a cut-out.
float tight(float m){ return smoothstep(0.22, 0.74, m); }
// The same where the background gets darker by drop: the darker, the more a bright fringe would show.
float whole(float m, float drop){ return mix(tight(m), smoothstep(0.42, 0.92, m), clamp(drop, 0.0, 1.0)); }
`;

const LIGHT = LAB + `
// Skin takes all of the flash. Black hair and dark clothes take little and stay
// black, white clothes do not burn. Brown and blonde hair is lit where it lies
// in the shade and left alone where it is bright already. However strong the
// light, a black jacket does not turn grey.
float takes(float L, float rel, float skin, float hair, float rich, float light){
  float dark = smoothstep(-2.9, -0.35, rel);
  float cloth = (0.20 + 0.72*dark)*(1.0 - 0.65*smoothstep(0.60, 0.85, L))*(1.0 - 0.45*uDeepSkin*smoothstep(0.0, 1.2, rel));
  cloth /= 1.0 + light*cloth/mix(1.1, 8.0, dark*dark*dark);
  float black = (0.12 + 0.60*dark)*(1.0 - 0.6*smoothstep(0.24, 0.72, L)), brown = mix(0.95, mix(0.20, 0.65, smoothstep(0.7, 1.5, uLift)), smoothstep(0.15, 0.50, L));
  return mix(cloth*(1.0-hair) + black*(hair-rich) + brown*rich, 1.0, skin);
}
// The camera under-exposes the room and the flash tops the person up; behind
// them only a share of it arrives. Applied in logit space: more light never
// clips, less light keeps highlights alive. All numbers are logit units.
// form = bumps and hollows of the skin (ln units), hp = small highlights,
// rich = hair that has a colour. Returns the lightness.
float relight(float L, float person, float skin, float hair, float rich, Spot at, float form, float hp){
  float y = clamp(L*L*L, 1e-5, 0.9995);
  float known = at.face.g, guess = 1.0 - known;      // where the shape of a face is not known, distance from its edges has to do
  float area = clamp(at.map.y - uBase - at.marks.a, -1.2, 1.2);      // this part of the body compared with the face
  float subj = uLift - uLess*at.marks.b - guess*(uFlat*(at.map.x - area)*(uFlat < 0.0 ? skin : 1.0) + area*(area < 0.0 ? uEven.x : uEven.y*mix(0.4, 1.0, skin)));
  float own = log(y/(1.0-y)), usual = at.map.y + subj;      // usual: how bright the skin around here will be
  if(subj > 0.0) subj *= takes(L, log(y) - at.map.y, skin, hair, rich, subj);
  subj -= 0.15*guess*skin*clamp(subj, 0.0, 1.0);      // the camera points at the face: shoulders and arms stay a little darker, and look tanned
  subj += guess*(uRound*(smoothstep(0.45, 1.0, at.map.w) - 0.80) + uDome.x*skin*min(at.marks.g - uDome.y, 0.08));   // light from the camera fades toward the edges of a body, a face, an arm
  subj += known*uMould*at.face.r*(at.face.r < 0.0 ? 0.75 : 1.0)*(1.0 - 0.7*hair);
  subj += (0.3 + 0.7*guess)*uForm*skin*form*(form > 0.0 ? 1.0 : 0.7);
  subj -= 0.45*known*skin*max(subj, 0.0)*smoothstep(0.35, 0.90, -form)*(1.0 - at.face.b);      // brows, lashes, nostrils swallow the light
  float gloss = uSheen*skin*mix(0.30, 1.0, smoothstep(-0.50, 1.10, form))*mix(smoothstep(uDome.y - 0.35, uDome.y, at.marks.g), at.face.a, known);     // forehead, nose, cheekbones, shoulders catch it
  gloss *= 1.0 - smoothstep(-0.40, 1.90, own + subj - usual + log(1.0 - exp(min(at.map.y, -0.02))));      // what shines already needs less. Both have gentle slopes: steep ones turn a soft shine into a flat patch with an edge
  subj += mix(0.57, 1.05, known)*gloss + uSheen*clamp(hp*8.0, 0.0, 0.6)*mix(0.7 - 0.25*hair, 0.7, skin);
  float m = exp(-uDrop), back = log(mix(m, max(exp(uLift), m), uSpill*max(at.map.z, 0.0)));
  if(back < 0.0) back *= 1.0 - max(max(uLamps*at.marks.r, uHold*at.pale*smoothstep(0.68, 0.94, L)), uAiry*max(-at.map.z, 0.0));      // a lamp is far brighter than it looks: it stays bright. White walls stay white, and a sunny day stays sunny
  float x = own + mix(back, subj, person) + uEv;
  return pow(1.0/(1.0+exp(-x)), 1.0/3.0);
}
`;

export const FS_GLOW = HEAD + LIGHT + `
void main(){
  vec2 s = srcUv(vUv);
  vec4 c = texture(uImg, vUv);
  float person = tight(maskAt(uPerson, s, textureLod(uSrc, s, uGuideLod).rgb));
  Spot at = spotAt(s);
  vec3 lab = toLab(toLin(c.rgb), mix(uWbB, uWbS*gainFor(uTinted*c.a*at.tint), person));
  float L = relight(lab.x, person, c.a, 0.0, 0.0, at, 0.0, 0.0);
  vec3 lin = max(fromLab(vec3(L, lab.yz*L/max(lab.x, 0.02))), 0.0);
  o = vec4(sqrt(min(lin*smoothstep(0.42, 0.88, L)*mix(0.25, 1.0, person), 1.0)), 1.0);      // people glow, a white sky or wall behind them hardly: that would be haze
}`;

// What both edits need to work on colours and tones.
const TONE = `
uniform vec2 uPx, uNoise;
uniform float uScale, uDetailLod, uStrength, uContrast;
uniform vec2 uWhite;             // white point: background, person
uniform vec3 uCastDir;           // where a colour cast on the person came from, and how strong it was
uniform float uSkinHue, uSkinH, uSkinSat, uSkinC, uFair, uPeak, uSat, uVib, uDeep, uDusk, uMellow, uKeepSky, uClear, uWarm;
#define MASK(q) maskAt(uPerson, q, textureLod(uSrc, q, uGuideLod).rgb)

// Average brightness nearby, for local contrast. Leaves out whatever is much
// brighter or darker than this pixel, or the sky would glow around a dark head.
float around(vec2 uv, float here){
  vec2 d = exp2(uDetailLod)/vec2(textureSize(uImg, 0));
  float sum = here*0.5, ws = 0.5;
  for(int i=0;i<8;i++){
    float a = float(i)*0.7853982 + 0.39;
    float l = dot(textureLod(uImg, uv + vec2(cos(a), sin(a))*d*(i%2 == 0 ? 0.6 : 1.3), uDetailLod - 1.0).rgb, LUMA), e = (l-here)/0.10;
    float w = exp(-e*e);
    sum += l*w; ws += w;
  }
  return sum/ws;
}
float band(float h, float c, float w){
  float d = abs(h-c); d = min(d, 6.2831853-d);
  return exp(-d*d/(w*w));
}
float curve(float x, float k){
  const float p = 0.50;
  x = clamp(x, 0.0, 1.0);
  return x < p ? mix(x, p*pow(x/p, k), smoothstep(0.0, 0.25, x)) : 1.0 - (1.0-p)*pow((1.0-x)/(1.0-p), k);
}
float core(float x, float t){ return sign(x)*max(abs(x)-t, 0.0); }   // leave noise alone
// Back to RGB. A colour too bright for the screen first gives back most of the light it
// was given: a red dress stays red instead of turning pink. (Skin does not, but paint,
// lipstick and nails are not skin.) What still does not fit gets paler and keeps its hue:
// mixing it with grey would turn orange light pink. had: lightness before; keep: 1 for skin and hair.
// (Paler versions of pure blue are just outside at first: hence the half percent.)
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
`;

export const FS_GRADE = HEAD + LIGHT + TONE + `
uniform sampler2D uGlowTex;
uniform float uSeed, uSharp, uClarity, uGlow, uGrain;
uniform vec2 uVeil;              // haze to remove (linear light): background, person
// What blend.js and calm.js found out about this edit: what to add to it, on people and behind them (lightness,
// colour), who is a person, and where skin shines.
uniform sampler2D uOnMap, uBackMap, uWhoMap, uShineMap, uDone;
uniform float uCalmed, uWho, uShine, uShineLod, uAlpha, uReach, uLater;
uniform vec2 uLod;
// On the outline of a person nothing gets brighter or darker than what lies on both sides of it,
// unless it was so in the photo. A mask is never right to the pixel, and light that ends a little
// too late or too soon would draw a line around people. uDone: this picture, small, with the person
// in its alpha. uReach: how far to look, in pixels. uLod: which size of it, and of the photo, shows that much.
const vec4 CRISPER = vec4(-0.2, 0.25, 0.7, 1.4);      // sharpening: behind people, clothes and hair, skin, eyes and lips. A calm background makes a face look sharp
float ln(vec3 c){ return log(pow(dot(c, LUMA), 2.2) + 0.0012)/3.0; }      // of the lightness
float vivid(vec3 c){ float y = dot(c, LUMA); return length(c - y)/max(y, 0.06); }
vec3 outlined(vec3 c, float who){
  float least = who, most = who;
  for(int i=0;i<8;i++){ float a = float(i)*0.7853982, m = textureLod(uDone, vUv + vec2(cos(a), sin(a))*2.0*uReach*uPx, uLod.x).a; least = min(least, m); most = max(most, m); }
  if(least > 0.93 || most < 0.07) return c;      // no outline near
  vec4 sum = vec4(0.0); vec2 k = vec2(0.0);      // on the person, behind: now, before
  vec3 on = vec3(0.0), off = on, onWas = on, offWas = on;      // the same for the colour
  for(int j=0;j<3;j++) for(int i=0;i<8;i++){
    float a = (float(i) + 0.33*float(j))*0.7853982, r = j == 0 ? 0.55 : j == 1 ? 1.2 : 2.0, w = j == 0 ? 0.038 : j == 1 ? 0.052 : 0.031; vec2 v = vUv + vec2(cos(a), sin(a))*r*uReach*uPx;
    vec4 q = textureLod(uDone, v, uLod.x); vec3 p = textureLod(uImg, v, uLod.y).rgb; float now = ln(q.rgb), was = ln(p);
    vec2 side = w*clamp(vec2(q.a - 0.94, 0.06 - q.a)/0.05, 0.0, 1.0);
    sum += side.xxyy*vec4(now, was, now, was); k += side; on += side.x*q.rgb; off += side.y*q.rgb; onWas += side.x*p; offWas += side.y*p;
  }
  sum /= k.xxyy + 1e-4;
  vec3 before = textureLod(uImg, vUv, 0.0).rgb; float l = ln(c), was = ln(before), sure = clamp(min(k.x, k.y)/0.08, 0.0, 1.0);
  // A pixel on the outline has some of both sides in it. How much, the photo tells; it gets the same share of what they have become.
  vec4 y = exp(3.0*sum); float gap = y.w - y.y, part = clamp((exp(3.0*was) - y.y)/(abs(gap) > 0.0001 ? gap : 0.0001), 0.0, 1.0), both = log(mix(y.x, y.z, part))/3.0, clear = smoothstep(0.08, 0.20, abs(sum.w - sum.y));
  float rim = max(was - max(sum.y, sum.w) - 0.02, 0.0);      // light on the outline that the photo has: it stays, but is not lit once more
  float top = mix(max(sum.x, sum.z), both, clear) + 0.02, hi = max(top + 0.3*rim, min(top + rim, was + 0.03)), lo = mix(min(sum.x, sum.z), both, clear) - 0.05 - 1.2*max(min(sum.y, sum.w) - was, 0.0);
  float to = sure*(clamp(l, lo, hi) - l);
  if(abs(to) > 0.0005) c = pow(max((pow(c, vec3(2.2)) + 0.0012)*exp(3.0*to) - 0.0012, 0.0), vec3(1.0/2.2));
  // Nor is it more colourful than both of them: half corrected skin would be an orange line.
  float much = vivid(c), limit = 1.05*max(vivid(on/(k.x + 1e-4)), vivid(off/(k.y + 1e-4))) + 0.02 + max(vivid(before) - max(vivid(onWas/(k.x + 1e-4)), vivid(offWas/(k.y + 1e-4))), 0.0);
  return mix(vec3(dot(c, LUMA)), c, mix(1.0, min(limit/max(much, 1e-3), 1.0), sure));
}
void main(){
  vec2 s = srcUv(vUv);
  if(uStrength < 0.0){ o = vec4(texture(uSrc, s).rgb, 1.0); return; }   // compare with the original
  vec4 px = texture(uImg, vUv);
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float person = tight(maskAt(uPerson, s, guide)), skin = px.a, hair = max(-maskAt(uSkinMap, s, guide), 0.0)*person;
  Spot at = spotAt(s); at.marks.r *= 1.0-person;
  float lamp = at.marks.r, sky = max(-at.map.z, 0.0)*(1.0-person);
  float day = smoothstep(0.1, 0.6, sky)*(1.0-uKeepSky);      // a sky by day

  // --- detail, measured before the light changes
  float l0 = dot(px.rgb, LUMA);
  vec2 d = uPx*max(uScale, 0.75);
  float l1 = dot(texture(uImg, vUv+vec2(d.x,0.0)).rgb + texture(uImg, vUv-vec2(d.x,0.0)).rgb
               + texture(uImg, vUv+vec2(0.0,d.y)).rgb + texture(uImg, vUv-vec2(0.0,d.y)).rgb, LUMA)*0.25;
  float wide = around(vUv, l0);
  float noise = mix(uNoise.x, uNoise.y, person), fine = clamp(core(l0-l1, 0.006 + 1.5*noise), -0.07, 0.07), mid = clamp(core(l0-wide, 0.012 + noise), -0.14, 0.14);

  // --- light
  vec3 bare = toLab(toLin(px.rgb), vec3(1.0)); float grey = length(bare.yz)/max(bare.x, 0.05);
  float glow = smoothstep(0.015, 0.05, dot(at.tint, vec2(0.7068, -0.7074)));      // red light, not just something red: all of the skin around here has that colour
  vec3 lab = toLab(toLin(px.rgb), mix(mix(uWbB, vec3(1.0), max(0.75*lamp, uKeepSky*min(1.6*sky, 1.0))), uWbS*gainFor(uTinted*max(skin, at.face.g*(1.0-hair))*(1.0 - smoothstep(0.24, 0.34, grey))*at.tint), person));      // the whites of the eyes were lit by the same lamp. Red nails have lost no warmth
  lab.yz -= uCastDir.xy*min(dot(lab.yz, uCastDir.xy), 0.0)*person*(1.0 - smoothstep(0.22, 0.48, lab.x))*mix(uCastDir.z, 1.0, hair*min(4.0*uCastDir.z, 1.0));   // no blue shadows and no navy hair after removing orange light
  // What was white or grey in the photo is not given a colour by all this: not
  // white cloth when the skin next to it is made warmer, not a wall or a cloud.
  float plain = (1.0-skin)*(1.0-hair)*(1.0 - smoothstep(0.022, 0.050, grey))*smoothstep(0.25, 0.50, bare.x);
  if(plain > 0.0){ vec2 way = bare.yz/max(length(bare.yz), 1e-5); lab.yz = mix(lab.yz, way*clamp(dot(lab.yz, way), 0.0, grey*lab.x), plain); }
  float L0 = max(lab.x, 0.004);
  float Ld = max(L0 + uSharp*mix(mix(CRISPER.x, CRISPER.y, person), mix(CRISPER.z, CRISPER.w, max(at.face.a, at.face.b)), max(skin, max(at.face.a, at.face.b)))*fine + uClarity*mix(mix(1.0, 0.45, min(uDrop, 1.0))*(1.0 - 0.8*min(sky, 1.0)), mix(1.0, 0.5, skin), person)*mid*(1.0 - 0.8*smoothstep(0.04, 0.13, abs(mid))), 0.0);   // texture, not outlines: no halos. Clouds stay soft
  float form = clamp(3.0*log(L0) + 2.2*log((wide+0.01)/(l0+0.01)) - uBase - at.marks.a - at.map.x, -0.9, 0.9);
  float rich = hair*max(smoothstep(0.07, 0.17, length(lab.yz)/max(L0, 0.05))*smoothstep(0.08, 0.18, L0), at.blond*smoothstep(0.03, 0.12, L0));      // the colour of black is noise
  at.map.z *= mix(1.0, 0.95/max(uAiry, 0.1), day*smoothstep(0.70, 0.82, bare.x)*(1.0 - smoothstep(0.07, 0.12, grey)));      // clouds keep their light: only the blue between them gets darker
  float L = relight(Ld, person, skin, hair, rich, at, form, max(mid, 0.0));
  // On the outline of a person every pixel is a mixture of both sides (with a second look, outlined() sees to that at the end). The mask
  // is a linear function of colour there, so its slope tells what each side
  // looks like: light them separately and mix them again. Without this, dark
  // skin or hair in front of a bright wall gets a thin bright line around it.
  vec4 mk = texture(uPerson, s);
  float share = clamp(dot(mk.rgb, px.rgb) + mk.a, 0.0, 1.0), steep = length(mk.rgb);
  float edge = uHasPerson*smoothstep(0.55, 0.80, steep)*(1.0 - smoothstep(2.6, 4.2, steep))*smoothstep(0.02, 0.10, share)*(1.0 - smoothstep(0.93, 0.99, share))*(1.0 - smoothstep(0.02, 0.12, at.vague))*(1.0 - uLater);      // only where the two sides differ a lot and the outline is certain
  if(edge > 0.0){      // and where there is an outline: further inside, that slope is only shade, and an arm would get a dark stripe along its edge
    vec2 r = uPx*uCrop.zw*max(3.0, 5.0*uScale);
    vec4 near = vec4(MASK(s + vec2(r.x, 0.0)), MASK(s - vec2(r.x, 0.0)), MASK(s + vec2(0.0, r.y)), MASK(s - vec2(0.0, r.y)));
    edge *= smoothstep(0.06, 0.18, max(max(near.x, near.y), max(near.z, near.w)) - min(min(near.x, near.y), min(near.z, near.w)));
  }
  if(edge > 0.0){
    vec3 dir = mk.rgb/(steep*steep);
    float f = toLab(toLin(clamp(px.rgb + dir*(1.0-share), 0.0, 1.0)), uWbS).x, b = toLab(toLin(clamp(px.rgb - dir*share, 0.0, 1.0)), uWbB).x;
    float was = share*f*f*f + (1.0-share)*b*b*b;      // the change is what counts: no change of light, no change here
    f = relight(f, 1.0, skin, hair, rich, at, 0.0, 0.0); b = relight(b, 0.0, skin, hair, rich, at, 0.0, 0.0);
    L = mix(L, L0*pow((share*f*f*f + (1.0-share)*b*b*b)/max(was, 1e-5), 1.0/3.0), edge);
  }
  // Whatever lay between its two sides before still does afterwards. The exact
  // mixture is never known, and a pixel too bright here draws a line around people.
  if(uHasPerson*(1.0 - uLater)*steep > 0.35){
    vec2 e = uPx*uCrop.zw*max(1.5, 2.2*uScale);
    vec2 g = vec2(MASK(s + vec2(e.x, 0.0)) - MASK(s - vec2(e.x, 0.0)), MASK(s + vec2(0.0, e.y)) - MASK(s - vec2(0.0, e.y)));
    float here = smoothstep(0.15, 0.45, length(g)); g = normalize(g + 1e-6);
    if(here > 0.0){
      vec4 lo = vec4(9.0), hi = vec4(-9.0);      // before, after
      for(int i=0;i<2;i++){
        vec2 v = vUv + (i == 0 ? 1.0 : -1.0)*g*uPx*max(1.5, 2.2*uScale), q = srcUv(v);
        vec4 c = textureLod(uImg, v, 0.0); float m = tight(MASK(q)), k = max(-maskAt(uSkinMap, q, textureLod(uSrc, q, uGuideLod).rgb), 0.0)*m;
        float l = max(toLab(toLin(c.rgb), mix(uWbB, uWbS*gainFor(uTinted*c.a*at.tint), m)).x, 0.004), r = relight(l, m, c.a, k, 0.0, at, 0.0, 0.0);
        lo.xy = min(lo.xy, vec2(l, r)); hi.xy = max(hi.xy, vec2(l, r));
      }
      L = mix(L, clamp(L, lo.y - 0.025 - 1.5*max(lo.x - L0, 0.0), hi.y + 0.025 + 1.5*max(L0 - hi.x, 0.0)), here);
    }
  }

  if(L > Ld) L = mix(L, Ld, skin*person*smoothstep(0.62, 0.95, L0));      // teeth, a shiny forehead: with more light they would lose their drawing

  // --- colour: exposure keeps saturation, bright light washes it out
  float C = length(lab.yz)*L/L0;
  float h = dot(lab.yz, lab.yz) > 1e-12 ? atan(lab.z, lab.y) : 0.0; if(h < 0.0) h += 6.2831853;      // atan(0, 0) is undefined
  if(max(skin, hair) > 0.01 && h > 3.8) h -= 6.2831853;                             // mauve shadows are just below red
  float h0 = grey > 0.02 ? atan(bare.z, bare.y) : 0.0;
  h = mix(h, min(h, h0 + 0.04), person*(1.0-skin)*smoothstep(1.0, 1.2, h0)*(1.0 - smoothstep(1.8, 2.0, h0)));      // yellow in the photo is not green without the lamp
  // Only what has the colour of skin is treated as skin. A bracelet or a blue
  // light on the cheek keeps its colour, and so do lips and a red phone.
  float off = h - uSkinH + uSkinHue, cs = C/max(L, 0.05);
  float tone = skin*(1.0 - smoothstep(0.70, 1.30, abs(off))*smoothstep(0.04, 0.10, cs));
  tone *= 1.0 - at.face.g*smoothstep(0.24, 0.32, cs)*(1.0 - smoothstep(0.50, 0.62, h))*smoothstep(0.30, 0.42, L)*smoothstep(0.75, 0.95, uSkinSat)*(1.0 - glow);      // no face is this red, unless the light is: a clown's nose, paint
  float lips = mix(smoothstep(0.18, 0.42, -off)*smoothstep(0.03, 0.07, cs)*(1.0 - glow), 1.0, smoothstep(0.15, 0.70, at.face.b)*smoothstep(-0.02, 0.10, -off));      // a finger or a beard there is not a lip
  lips *= smoothstep(0.45, 0.80, C/max(uSkinC, 0.03));      // teeth are not lips
  float far = abs(uSkinHue) > 0.001 ? clamp(off/uSkinHue, 0.0, 1.0) : 0.0;          // skin already lit by warm light needs less of the shift
  h += uSkinHue*tone*(1.0 - 0.9*lips)*(1.0 - 0.85*far);
  C = mix(C, uSkinSat > 1.0 ? max(C, min(C*uSkinSat, 1.12*uSkinC)) : C*uSkinSat, tone*(1.0 - 0.8*lips));      // more colour only where it is missing: a red cheek gets no redder
  C *= 1.0 + mix(0.14, 0.30, at.face.b)*uStrength*lips*skin*(1.0 - smoothstep(0.17, 0.27, cs));      // fresh, but lipstick is what it is
  tone *= 1.0 - 0.9*lips;
  float body = uStrength*(1.0 - at.face.g), want = uSkinC*(1.0 + 0.07*body)*max(1.0 - 2.6*(L-0.64)*(L-0.64) - 6.0*pow(max(L-0.72, 0.0), 2.0), 0.3);      // shoulders, arms and legs are a little richer and more golden than a face
  cs = C/max(L, 0.05);
  h -= uStrength*smoothstep(0.22, 0.34, cs)*tone*(h - 0.81);       // skin under orange lamps
  h += 0.10*uStrength*smoothstep(0.76, 0.96, L)*tone;                    // skin highlights turn cream, not pink
  C *= mix(1.0, (0.20 + 0.30*max(cs-0.20, 0.0))/max(cs, 0.20), tone*uStrength);
  // Even out grey shadows and red patches. Teeth, eyes and lips are left alone:
  // much brighter than the skin around them, not in the skin's hue range, or
  // clearly redder than skin.
  float dh = h - uSkinH - 0.05*body, warm = smoothstep(-1.1, -0.5, dh)*(1.0 - smoothstep(0.5, 1.0, dh));
  float shade = 1.0 - smoothstep(-1.0, -0.5, at.map.x);                // a whole area in shadow: no eyes there, but skin that lost its colour
  float evens = uStrength*tone*max(max(smoothstep(0.07, 0.12, cs), shade), warm*(1.0 - smoothstep(0.05, 0.35, form))*smoothstep(0.02, 0.05, cs))*smoothstep(0.12, mix(0.35, 0.24, shade), L);
  evens = max(evens, uStrength*tone*at.face.g*smoothstep(0.03, 0.22, -at.face.r*uMould));      // bright, pale skin that gets less light would turn grey
  h -= evens*dh*(dh > 0.0 ? mix(mix(0.50, 0.80, at.face.g), 1.0, smoothstep(0.30, 0.55, dh)) : 1.0)*max(mix(0.96, 0.80, smoothstep(0.03, 0.07, cs))*(1.0 - smoothstep(0.09, 0.16, cs)), 0.45*(1.0 - smoothstep(1.05, 1.60, C/max(want, 0.01))));
  C = mix(C, want, 0.42*evens);
  // Hair keeps its warmth: shadows of brown hair turn purple without it.
  float brown = uStrength*hair*smoothstep(-1.6, -0.6, h)*(1.0 - smoothstep(1.3, 1.9, h))*smoothstep(0.002, 0.008, C);
  h += 0.7*brown*max(0.80-h, 0.0)*(1.0 - smoothstep(0.05, 0.09, C));
  C *= 1.0 + 0.30*brown*(1.0 - smoothstep(0.03, 0.07, C));
  h -= 0.80*uStrength*hair*clamp(h - 1.25, 0.0, 0.7)*(1.0 - smoothstep(2.2, 2.6, h));      // blonde is golden: neither green nor ginger
  // Black hair, beards and clothes stay black: lifted shadows turn violet.
  C *= 1.0 - 0.65*uStrength*person*band(h < 0.0 ? h + 6.2831853 : h, 5.3, 0.75)*(1.0 - smoothstep(0.16, 0.36, L));
  float back = 1.0-skin;
  float green = band(h, 2.15, 0.50)*back, blue = band(h, 4.40, 0.60)*back;
  h += green*0.12*uDeep;                                       // grass and leaves: deeper, less yellow
  h -= back*(1.0-person)*smoothstep(1.15, 1.50, h)*(1.0 - smoothstep(1.55, 1.85, h))*mix(0.20, 0.75, uKeepSky*max(sky, 0.5))*smoothstep(0.03, 0.08, cs)*(1.0 - smoothstep(0.66, 0.90, L))*(h - 1.15);      // a gold that gets darker turns orange, not mustard. Leaves stay green, and so does the sea
  h += 0.15*uKeepSky*sky*band(h, 4.0, 0.35);                             // an evening sky is blue, not turquoise
  // By day only what is really blue gets a richer blue. Clouds and haze stay pale, or the sky would look like bad weather.
  float pure = C/max(L, 0.05), cloud = day*(1.0 - smoothstep(0.07, 0.13, pure))*smoothstep(0.52, 0.72, bare.x);
  L *= 1.0 - uDeep*(green*0.55 + blue*0.70*mix(1.0, mix(0.3, 1.3, uClear), day)*(1.0-cloud))*min(C, 0.16);
  C *= 1.0 - uDeep*green*0.12;
  C *= 1.0 + 0.80*blue*(1.0-person)*min(uDrop, 1.6)*uDeep*smoothstep(0.006, 0.025, C)*(1.0 - mix(smoothstep(0.08, 0.18, C), smoothstep(0.22, 0.32, pure), day))*(1.0-cloud);      // an under-exposed sky goes navy, not grey
  C *= 1.0 + uDusk*sky*smoothstep(0.004, 0.020, C)*(1.0 - smoothstep(0.10, 0.22, C/max(L, 0.05)));      // ... and so does an evening sky
  C *= 1.0 + 0.15*min(uDrop, 1.6)*(1.0-person)*(1.0 - lamp)*(1.0-cloud)*(1.0 - smoothstep(0.10, 0.25, C/max(L, 0.05)));      // darker walls look greyer than they are
  C *= 1.0 + uVib*back*(1.0-cloud)*(1.0 - smoothstep(0.02, 0.20, C));
  float amber = uMellow*(1.0-person)*(1.0-lamp)*(1.0-sky)*smoothstep(0.30, 0.55, h)*(1.0 - smoothstep(1.5, 1.9, h))*(1.0 - smoothstep(0.42, 0.68, L)), much = C/max(L, 0.05) - 0.125;
  if(much > 0.0) C = mix(C, L*(0.125 + 0.075*(1.0 - exp(-much/0.075))), amber);      // a dim room in lamplight is brown, not orange: the lamps carry the colour
  // Richer, never loud: how much colour may be added to what is there. A sky may
  // gain the most, clothes hardly any.
  float had = length(lab.yz)*L/L0, gain = C/max(had, 1e-4), most = mix(mix(0.40, mix(1.0, 1.7, blue), sky), 0.12, person);
  if(gain > 1.0) C *= mix((1.0 + most*(1.0 - exp((1.0-gain)/most)))/gain, 1.0, max(skin, hair));
  float top = mix(0.140, mix(0.105, 0.150, day), blue), knee = 0.6*top;
  if(C > knee) C = mix(C, max(knee + (top-knee)*(1.0 - exp((knee-C)/(top-knee))), min(C, had)), sky);
  C *= uSat*(1.0 - mix(0.60, 0.35, skin)*(1.0-0.7*max(lamp, sky))*uStrength*smoothstep(0.78, 1.0, L));
  if(person*back > 0.01 && L > 0.62){      // white clothes are white. The cloth around here decides, or the creases of a cream shirt would look like stains
    vec3 near = toLab(toLin(textureLod(uImg, vUv, uDetailLod + 1.0).rgb), uWbS);
    float own = C/max(L, 0.05), col = mix(min(own, length(near.yz)/max(near.x, 0.05)), own, smoothstep(0.060, 0.085, own));      // stripes and prints are no creases
    C *= 1.0 - 0.50*uStrength*person*back*smoothstep(0.62, 0.82, L)*(1.0 - smoothstep(0.028, 0.072, col));
  }
  C = mix(C, min(C, uSkinC*max(1.0 - 0.4*uSheen, 0.7)), min(2.0*uSheen, 1.0)*tone*person*mix(0.5, 1.0, at.face.g)*smoothstep(uPeak - 0.03, uPeak + 0.06, L));      // shine is white light. Only the brightest places on the skin are pale: anywhere else that is a grey smear

  // --- tone
  float v = mix(uVeil.x, uVeil.y, person)*(1.0 - 0.8*rich), e = min(0.1*v, 0.0008), y = L*L*L - v;
  float t = pow(0.5*(y + sqrt(y*y + 4.0*e*e)), 1.0/3.0);
  t = curve(t + (1.0-mix(uWhite.x, uWhite.y, person))*(1.0-0.8*max(skin, hair))*smoothstep(0.45, 1.0, t), 1.0 + uContrast);
  t = mix(t, t < 0.73 ? t : 0.73 + 0.19*(1.0 - exp(-(t-0.73)/0.19)), skin*uStrength*mix(0.4, 1.0, smoothstep(0.03, 0.08, cs)));   // skin never burns out
  t = mix(t, t < 0.85 ? t : 0.85 + 0.13*(1.0 - exp(-(t-0.85)/0.13)), person*(1.0-skin)*uStrength);   // white clothes keep their folds
  C *= min(t/max(L, 0.02), 1.2);
  C *= 1.0 - 0.8*uStrength*smoothstep(0.93, 1.0, t);
  vec3 q = vec3(t, vec2(cos(h), sin(h))*C);
  q.yz += uWarm*vec2(0.006, 0.030)*smoothstep(0.0, 0.5, t)*(1.0 - 0.6*skin);

  vec3 rgb = onScreen(q, L0, max(tone, hair));
  if(uGlow > 0.0){
    vec3 b = texture(uGlowTex, vUv).rgb; b *= b;
    rgb = 1.0 - (1.0-clamp(rgb, 0.0, 1.0))*(1.0 - uGlow*mix(0.25, 1.0, smoothstep(0.15, 0.62, t))*b);      // black stays black
  }
  float who = person;
  if(uCalmed > 0.0){
    who = whole(maskAt(uWhoMap, s, guide), uWho);
    vec3 to = uCalmed*mix(texture(uBackMap, s).rgb, texture(uOnMap, s).rgb, who), l = toLab(clamp(rgb, 0.0, 1.0) + 0.0012, vec3(1.0));
    if(to.x > 0.0) to.x *= (1.0 - who*smoothstep(0.80, 0.95, l.x))*(1.0 - 0.6*skin*smoothstep(0.25, 0.85, form));      // teeth, a shiny forehead: more light would only wash them out
    float strand = clamp((fine + mid)/max(l0, 0.12), -0.5, 0.5);
    to.x += 0.3*uCalmed*hair*(1.0-skin)*strand*(1.0 - smoothstep(0.10, 0.35, abs(strand)));      // hard light shows single strands. In the sun they show already
    to.x -= uCalmed*skin*(1.0 - at.face.b)*smoothstep(0.05, 0.40, to.x)*0.6*clamp((l0-l1)/max(l0, 0.05), -0.05, 0.05);      // more light shows the grain of a dark photo too
    float x = l.x*exp(to.x);
    rgb = fromLab(vec3(x, (l.yz/l.x + 0.5*to.yz)*x)) - 0.0012;
  }
  if(uShine > 0.0 && skin > 0.55){      // the flash mirrored in the skin: small soft spots, with the colour of the skin and with its pores
    rgb = clamp(rgb, 0.0, 1.0); const vec3 Y = vec3(0.2126, 0.7152, 0.0722);
    float fine = clamp(log((dot(toLin(px.rgb), Y) + 0.01)/(dot(toLin(textureLod(uImg, vUv, uShineLod).rgb), Y) + 0.01)), -0.35, 0.35), base = (dot(rgb, Y) + 0.01)*exp(-fine);
    float gloss = min(uShine*texture(uShineMap, s).r*clamp((skin - 0.55)/0.35, 0.0, 1.0)*clamp(exp(3.0*fine), 0.4, 1.8)*clamp(base/0.22, 0.3, 1.2)*mix(0.6, 1.0, smoothstep(0.015, 0.06, dot(toLin(textureLod(uImg, vUv, uShineLod).rgb), Y))), 0.92);      // less in the dark: noise has no pores
    rgb = 1.0 - (1.0-rgb)*(1.0 - gloss*mix(vec3(mix(0.10, 0.28, smoothstep(0.10, 0.40, base))), vec3(1.0), rgb/max(max(rgb.r, max(rgb.g, rgb.b)), 0.001)));
  }
  vec3 c = toGam(clamp(rgb, 0.0, 1.0));
  if(uReach > 0.0) c = outlined(c, who);
  vec2 gp = gl_FragCoord.xy;
  if(uGrain > 0.0){
    vec2 gq = floor(gp/max(uScale, 1.0));
    c += (hash(gq+uSeed) + hash(gq*1.37+uSeed+19.1) - 1.0)*uGrain*0.10*(1.0-0.6*t);
  }
  c += (hash(gp+uSeed+7.7) - 0.5)/255.0;                       // dither: no banding in skies and walls

  o = vec4(clamp(c, 0.0, 1.0), mix(1.0, who, uAlpha));
}`;


// ── the second edit ─────────────────────────────────────────────────────────
// The same photo in the light of a flash that was worked out from the shape of people
// and rooms (relight.js). Only drawn small, and never shown: blend.js takes from it
// what the first edit lacks. So there is no sharpening here, no glow and no grain.
const FLASHLIGHT = `
uniform sampler2D uFlashMap, uHeaven, uDye;      // light of the flash on everything; skies; the colour of dark cloth
uniform vec3 uWbH, uWbC, uWbN;                   // white balance: hair, clothes, what the flash reaches behind people
uniform vec4 uFlash;                             // on the person: present light that is left, flash; behind them: the same
uniform vec2 uHaze, uSkyTone;                    // linear light to take away first: background, person
uniform float uVivid, uEmber, uRaven, uRosy, uOvercast, uScarlet, uSculpt, uSunny, uBluer, uFall, uTone, uStrands;
// How much of what, found by comparing with edited photos:
const float KEEP = 2.0, SIDES = 0.25, EVENED = 0.45;      // detail in bright light, richer colour where a face turns away, blotches on cheeks
const vec2 CHEEK = vec2(0.3, 0.2), BROWN = vec2(0.3, 0.036), CRISP = vec2(0.8, 0.4);      // detail that is left on cheeks; colour of dark hair; crisp edges
float softly(float y, float v, float most){ v = min(v, most*y); float e = min(0.1*v, 0.0008); y -= v; return max(0.5*(y + sqrt(y*y + 4.0*e*e)), 1e-5); }
float shifted(float y, float g){ y = clamp(y, 1e-5, 0.9995); return 1.0/(1.0 + exp(-log(y/(1.0-y)) - g)); }
// ln of how much more light a bit of the person gets
float onPerson(float y, float skin, float hair, float rich, float dyed, float tint, float bright, vec4 f, Spot at){
  float g = log(uFlash.x + uFlash.y*exp(f.r)) - uLess*at.marks.b, share = uFlash.y/(uFlash.x + uFlash.y);
  if(g > 0.0){
    float on = smoothstep(0.0, 0.3, g);      // no hard line where the light begins
    float level = uBase + at.marks.a + f.a, rel = log(y) - at.map.y, area = level - at.map.y, dark = smoothstep(-2.4, -0.2, mix(rel, area, 0.85)), lock = min(mix(rel, area, 0.8), rel + 0.4);
    float dull = 1.0 - smoothstep(0.040, 0.090, tint), bold = dyed*smoothstep(0.13, 0.20, tint)*smoothstep(0.22, 0.34, bright), under = 1.0 - smoothstep(-0.6, 0.1, area);
    dyed *= smoothstep(-4.2, -3.0, area);      // black cloth has no colour, only noise
    float low = level - log(y), cloth = mix(mix(0.55, 1.0, dyed), 1.0, dark), black = mix(mix(0.15, 0.80, smoothstep(-2.4, -0.2, lock))*(1.0 - 0.5*smoothstep(1.4, 2.8, g)), 0.80, 0.85*at.face.g*(1.0 - 0.95*smoothstep(0.7, 1.2, -rel)));      // black cloth stays black. Brown or green in the dark is not black: that gets its light
    // Lashes, brows, nostrils and dark eyes swallow the light, like black hair.
    float deep = 1.0 - (0.22 + 0.34*smoothstep(1.4, 2.8, g))*at.face.g*smoothstep(0.9, 1.9, low)*(1.0-at.face.a) - (0.08*smoothstep(0.3, 1.2, low) + 0.25*smoothstep(1.4, 2.8, g)*smoothstep(0.9, 1.9, low))*at.face.a - 0.45*(1.0-at.face.g)*dull*smoothstep(1.0, 1.7, low);
    cloth *= 1.0 - 0.32*(1.0-dyed)*smoothstep(1.3, 2.6, g)*smoothstep(1.7, 3.0, low);
    cloth *= 1.0 - 0.36*(1.0-dyed)*(1.0-dark)*smoothstep(1.7, 2.6, g);      // hardly any light at all: what is black there stays black, or its noise would be fog
    cloth *= (1.0 - 0.40*dyed*(1.0 - bold*under)*smoothstep(0.32, 0.62, pow(y, 1.0/3.0)))*(1.0 + 0.5*bold*under - 0.30*bold*smoothstep(-0.5, 0.4, area)*smoothstep(1.2, 1.8, g));      // jeans do not bleach. White cloth gets white. A green dress glows, a pink hoodie that is brighter than the face already does not glare
    g *= mix(cloth*(1.0-hair) + black*(hair-rich) + mix(mix(0.95, 0.76, smoothstep(-2.6, -1.7, lock)), 0.42, smoothstep(-0.7, 0.1, lock))*rich, deep, skin);      // blonde hair shines already
    g -= 0.6*on*at.face.g*(hair-rich)*smoothstep(0.9, 1.5, -rel);      // a flash leaves them black
    g -= on*uEmber*hair*(1.0 - 0.8*at.blond)*share*smoothstep(-2.4, -1.0, rel)*(0.9 + clamp(rel + 0.5, 0.0, 1.2));      // hair in the light of lamps: that light goes
    g -= 0.6*on*rich*(1.0-at.blond)*share*clamp(log(y) - level - 0.4, 0.0, 1.6);
    g += 0.35*on*skin*(1.0-at.face.g)*(1.0-dull)*share*clamp(low - 0.1, 0.0, 1.2);
    g -= on*mix(mix(0.75, 0.50, smoothstep(0.7, 1.1, log(y) - level)), 0.20, at.face.g)*skin*share*clamp(log(y) - level - 0.12, 0.0, 1.4);      // skin has one colour: a bright rim on it is the present light, and that goes
  }
  return g + uSculpt*at.face.g*at.face.r*(1.0-hair) - 0.075*uSculpt*at.face.b;
}
float onBack(float y, float grey, vec4 f, Spot at, vec3 heaven){
  float g = log(uFlash.z + uFlash.w*f.g), L = pow(y, 1.0/3.0), fair = min(uSunny, 1.0); grey = mix(grey, heaven.y, heaven.z);
  float cloud = smoothstep(0.62, mix(0.90, 0.84, fair), mix(L, 0.4*L + 0.6*heaven.x, heaven.z))*(1.0 - smoothstep(mix(0.015, 0.060, max(fair, 0.6*uOvercast)), mix(0.050, 0.130, max(fair, 0.6*uOvercast)), grey))*(1.0 - 0.85*min(uBluer, 1.0));      // clouds stay white: the sky between them gets darker
  if(g < 0.0) g *= mix(0.30, 1.0, smoothstep(0.10, 0.36, L))*(1.0 - max(max(max(uLamps*at.marks.r, 0.9*max(smoothstep(0.86, 0.97, L), at.map.z)), max(uHold*at.pale*smoothstep(0.62, 0.92, L), uVivid*(1.0-heaven.z)*smoothstep(0.15, 0.27, grey)*smoothstep(0.25, 0.45, L))), mix(uAiry, max(0.80*uAiry + 0.52*min(4.0*uAiry, 1.0), 0.95*fair), cloud)*max(-at.map.z, 0.0)));
  return g - 0.75*uBluer*max(-at.map.z, 0.0)*(1.0-cloud)*mix(0.65, 1.0, smoothstep(0.06, 0.13, grey));      // what a polarising filter does to a clean blue sky
}
`;

export const FS_RELIGHT = HEAD + LAB + FLASHLIGHT + TONE + `
uniform float uMasks;            // 1: what is what, instead of the picture
float hueOf(float h){ return h < 0.0 ? h + 6.2831853 : h; }
void main(){
  vec2 s = srcUv(vUv);
  vec4 px = texture(uImg, vUv);
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float mask = maskAt(uPerson, s, guide), person = whole(mask, uDrop), skin = px.a, rim;
  { vec2 r = uPx*uCrop.zw*max(2.0, 4.0*uScale); float inner = 0.2*(mask + MASK(s + vec2(r.x, 0.0)) + MASK(s - vec2(r.x, 0.0)) + MASK(s + vec2(0.0, r.y)) + MASK(s - vec2(0.0, r.y)));
    rim = uHasPerson*smoothstep(0.0, 0.06, inner*(1.0-inner))*(1.0 - smoothstep(0.85, 0.96, inner)); }      // the outline of a person is sharp enough: more would draw a line around them
  float kind = maskAt(uSkinMap, s, guide), hair = max(-kind, 0.0)*person, seam = smoothstep(0.60, 0.95, texture(uTint, s).b)*person;
  skin = max(skin, seam*(0.5 + 0.5*kind)); hair = max(hair, seam*(0.5 - 0.5*kind));      // where hair begins a pixel is half skin, half hair, and no cloth
  Spot at = spotAt(s); at.marks.r *= 1.0-person;
  hair = max(hair, at.face.g*(1.0-skin)*person*smoothstep(0.8, 1.2, at.map.y - 3.0*log(max(toLab(toLin(px.rgb), uWbS).x, 0.02))));      // what is dark in a face and no skin is hair, or black glass
  vec4 far = texture(uHeaven, s);
  if(uMasks > 0.5){ o = vec4(person, skin, hair, far.a); return; }
  vec3 bare = toLab(toLin(px.rgb), vec3(1.0)); float grey = length(bare.yz)/max(bare.x, 0.05), h0 = grey > 0.02 ? atan(bare.z, bare.y) : 0.0;
  // Brightness and colour of the sky around here, and whether this pixel is a part of it.
  vec2 hue = (far.yz*255.0 - 128.0)/400.0; float like = (1.0 - smoothstep(0.05, 0.14, far.x - bare.x))*(1.0 - smoothstep(0.04, 0.10, length(bare.yz/max(bare.x, 0.05) - hue)));
  vec3 heaven = vec3(far.x, length(hue), min(2.0*far.a, 1.0)*mix(like, 1.0, max(max(2.0*far.a - 1.0, 0.0), smoothstep(0.02, 0.15, mask))));
  at.map.z = max(at.map.z, 0.0) - heaven.z;
  float lamp = at.marks.r, sky = max(-at.map.z, 0.0)*(1.0-person);

  // --- detail, measured before the light changes
  float l0 = dot(px.rgb, LUMA), wide = around(vUv, l0), noise = mix(uNoise.x, uNoise.y, person), mid = clamp(core(l0-wide, 0.012 + noise), -0.14, 0.14);

  // --- light
  vec4 fl = texture(uFlashMap, s); float share = uFlash.y/(uFlash.x + uFlash.y);
  float glow = smoothstep(0.015, 0.05, dot(at.tint, vec2(0.7068, -0.7074)));      // red light, not just something red: all of the skin around here has that colour
  // A brown shirt or a pink hoodie is meant to have that colour. White cloth in lamplight or at dusk is not.
  vec3 broad = toLin(textureLod(uImg, vUv, uDetailLod + 1.0).rgb), area = toLab(broad, vec3(1.0)), about = toLab(broad, uWbS);
  float dye = person*(1.0-skin)*(1.0-hair)*max(2.0*at.marks.g - 1.0, 0.0), own = 0.7*dye*(1.0 - smoothstep(0.1, 0.6, uEmber)*(1.0-uScarlet));
  vec3 wbS = mix(mix(mix(uWbC, uWbS, max(skin, at.face.g)), uWbH, hair)*gainFor(uTinted*max(skin, at.face.g*(1.0-hair))*(1.0 - smoothstep(0.24, 0.34, grey))*at.tint), vec3(1.0), own);
  float struck = uFlash.w*fl.g/(uFlash.z + uFlash.w*fl.g)*(1.0-person)*(1.0-sky)*(1.0-lamp);      // how much of the light on what is behind comes from the flash
  vec3 lab = toLab(toLin(px.rgb), mix(mix(mix(uWbB, uWbN, min(struck, 0.6)), vec3(1.0), max(0.75*lamp, uKeepSky*min(1.6*sky, 1.0))), wbS, person));      // the whites of the eyes were lit by the same lamp. Red nails have lost no warmth
  lab.yz -= uCastDir.xy*min(dot(lab.yz, uCastDir.xy), 0.0)*person*(1.0 - smoothstep(0.22, 0.48, lab.x))*mix(uCastDir.z, 1.0, hair*min(4.0*uCastDir.z, 1.0));   // no blue shadows and no navy hair after removing orange light
  vec2 way = bare.yz/max(length(bare.yz), 1e-5);
  float plain = (1.0-skin)*(1.0-hair)*(1.0 - smoothstep(0.022, 0.050, grey))*smoothstep(0.25, 0.50, bare.x);      // what was white or grey is not given a colour by all this
  if(plain > 0.0) lab.yz = mix(lab.yz, way*clamp(dot(lab.yz, way), 0.0, grey*lab.x), plain);
  vec4 vat = texture(uDye, s); float dim = max(dye*(1.0 - smoothstep(0.16, 0.30, area.x)), 0.0);      // brown or green cloth in the dark: the colour of single pixels is noise there, that of the area is not
  if(dim > 0.0){ vec3 all = toLab(mix(broad, max(fromLab(area.x*vec3(1.0, (vat.xy*255.0 - 128.0)/400.0)), 0.0), min(vat.z/max(dim, 0.05), 1.0)), wbS); lab.yz = mix(lab.yz, all.yz*lab.x/max(all.x, 0.02), max(0.9*dim, 0.95*min(vat.z, dye))); }
  {      // light of one colour here, of another there: taking blue away must not make yellow of it, nor red teal
    float on = person*(1.0-skin)*(1.0-hair)*(1.0-dim)*(1.0 - 0.9*(1.0-uScarlet)*smoothstep(0.12, 0.20, grey)*smoothstep(0.35, 0.60, h0)*(1.0 - smoothstep(1.3, 1.6, h0))) + min(2.0*struck, 1.0), along = dot(lab.yz, way);
    lab.yz = mix(lab.yz, way*max(along, 0.0) + 0.5*(lab.yz - way*along), on);
    lab.yz *= mix(1.0, min(1.0, grey*lab.x/max(length(lab.yz), 1e-4)), on);
  }
  if(skin > 0.01){      // little light, much noise: there the colour comes from a wider area, unless that is something else
    vec3 soft = toLab(toLin(textureLod(uImg, vUv, max(uDetailLod - 0.5, 0.0)).rgb), wbS); float e = (soft.x - lab.x)/0.05;
    lab.yz = mix(lab.yz, soft.yz*lab.x/max(soft.x, 0.02), 0.85*skin*(1.0 - smoothstep(0.30, 0.48, lab.x))*exp(-e*e)*(1.0 - max(at.face.b, at.face.a)));
  }
  if(uKeepSky > 0.0) lab.yz += uKeepSky*sky*lab.x*vec2(-0.003, -0.012)*(1.0 - smoothstep(0.010, 0.045, length(lab.yz)/max(lab.x, 0.05)))*(1.0 - smoothstep(0.72, 0.88, lab.x));      // where an evening sky is grey it was blue. The glow of the sun is not
  if(uBluer > 0.0){ float all = length(uSkyTone); lab.yz += 0.65*min(uBluer, 1.0)*sky*lab.x*max(all - length(lab.yz)/max(lab.x, 0.05), 0.0)*uSkyTone/max(all, 0.01); }      // a clear sky is blue down to the horizon
  float L0 = max(lab.x, 0.004), cheek = at.face.g*skin*person*(1.0-at.face.a)*(1.0-at.face.b)*(1.0 - smoothstep(0.03, 0.09, -mid));      // smooth skin of a face. Brows, lashes and nostrils are much darker than what is around them
  float Ld = max(L0 + uStrength*(CRISP.x*at.face.g*mix(1.0, CHEEK.y, cheek) + CRISP.y*skin*(1.0-at.face.g))*person*(1.0 - 0.85*rim)*mid*smoothstep(0.010, 0.045, abs(mid)), 0.0);
  Ld = max(Ld - EVENED*uStrength*cheek*mid*(1.0 - 0.85*rim), 0.0);      // patches on a cheek, pale lines beside a nose: the light that is added would show them even more
  float form = clamp(3.0*log(L0) + 2.2*log((wide+0.01)/(l0+0.01)) - uBase - at.marks.a - at.map.x, -0.9, 0.9);
  float dusky = clamp(0.55*exp(-at.map.y/3.0), 1.0, 1.7), murky = 1.0 - smoothstep(0.16, 0.30, area.x);      // in the dark, brown hair is as dark as black hair is elsewhere, and the colour of single pixels is noise: there the area decides
  vec2 tuft = mix(vec2(length(lab.yz)/max(L0, 0.05), L0), vec2(length(area.yz)/max(area.x, 0.05), area.x), murky);
  float rich = hair*max(smoothstep(0.07, 0.17, tuft.x)*smoothstep(0.08, 0.18, tuft.y*dusky), max(0.8*smoothstep(0.09, 0.18, length(area.yz)/max(area.x, 0.05))*smoothstep(0.18, 0.32, area.x*dusky), at.blond)*smoothstep(0.03, 0.10, area.x));
  float L;
  {
    vec3 bg = toLin(px.rgb), fg = mix(bg, broad, 0.35*dim);
    vec3 cf = toLab(fg, mix(mix(mix(uWbC, uWbS, max(skin, at.face.g)), uWbH, hair)*gainFor(uTinted*skin*at.tint), vec3(1.0), own)), cb = toLab(bg, mix(uWbB, vec3(1.0), max(0.75*lamp, uKeepSky*min(1.6*sky, 1.0))));
    float more = pow(clamp(Ld/L0, 0.84, mix(1.22, 1.45, hair)), 3.0), veil = max(at.map.w, 0.0)*min(1.25*uStrength, 1.0), yf = softly(cf.x*cf.x*cf.x*more, uHaze.y*(1.0 - 0.75*max(skin, dye)*mix(1.0, smoothstep(0.26, 0.46, cf.x), 1.0-at.face.g)) + veil, mix(0.6, 0.85, min(100.0*veil, 1.0)*(1.0-skin))), yb = softly(cb.x*cb.x*cb.x*more, uHaze.x, 0.6);
    // The contrast that follows would turn brown hair black: that is what the last term is for.
    float a = shifted(yf, onPerson(yf, skin, hair, rich, max(2.0*at.marks.g - 1.0, 0.0), length(about.yz)/max(about.x, 0.05), about.x, fl, at) + 0.42*uStrength*hair*smoothstep(0.10, 0.20, L0)*(1.0 - smoothstep(0.42, 0.58, L0)) + uEv), gb = onBack(yb, grey, fl, at, heaven), b = shifted(yb, gb + uEv);
    if(gb > 0.0){ gb *= smoothstep(0.04, 0.20, 0.4*cb.x + 0.6*about.x)*(1.0 - 0.7*sky); b = shifted(yb, gb + uEv); }      // leaves and walls come out of the dark. What is black stays black, and so does the night sky
    if(gb < 0.0) b = mix(b, shifted(yb*exp(gb), uEv), uFall*(1.0-lamp)*(1.0-sky)*(1.0 - 0.8*smoothstep(0.86, 0.97, L0)));      // less exposure makes bright walls darker as well. Lamps and skies burn on
    // The curve that keeps bright things from burning out flattens them as well: skin would look like
    // wax and white cloth lose its folds. What is finer than the light keeps the contrast it had.
    float bits = clamp(2.2*log((wide + core(l0-wide, 0.5*noise) + 0.01)/(wide + 0.01)), -0.5, 0.5)*(1.0 - 0.85*rim);
    a = min(a*exp(KEEP*mix(1.0, CHEEK.x, cheek)*uStrength*person*max(1.0 - (1.0-a)/max(1.0-yf, 0.05), 0.0)*bits), max(a, 0.97));
    // Taking haze away and the curve at the end stretch the contrast of what is dark: hair would
    // turn into hard streaks, leaves and rocks into gravel. They keep about what they had.
    float grain = clamp(2.2*log((wide + core(l0-wide, 0.7*noise) + 0.01)/(wide + 0.01)), -1.2, 1.2);
    if(hair > 0.01) a = clamp(a*exp(hair*(1.0-skin)*(1.0-0.5*at.blond)*(1.0 - 0.85*rim)*(uStrands/((1.0+uContrast)*clamp(cf.x*cf.x*cf.x*more/yf, 1.0, 2.0)) - 1.0)*grain), 1e-5, max(a, 0.97));
    b = clamp(b*exp((1.0-lamp)*(1.05/((1.0+uContrast)*clamp(cb.x*cb.x*cb.x*more/yb, 1.0, 2.0)) - 1.0)*grain), 1e-5, max(b, 0.97));
    L = pow(person*a + (1.0-person)*b, 1.0/3.0);
    // The colour of the mixture as well: brown and navy make grey, but a lit arm in front of a dark sky is just a darker brown at its edge.
    float both = smoothstep(0.02, 0.12, person*(1.0-person));
    if(both > 0.0){
      float la = pow(a, 1.0/3.0), lb = pow(b, 1.0/3.0);
      vec3 sum = toLab(max(person*fromLab(vec3(la, cf.yz*la/max(cf.x, 0.02))) + (1.0-person)*fromLab(vec3(lb, cb.yz*lb/max(cb.x, 0.02))), 0.0), vec3(1.0));
      L = mix(L, sum.x, both); lab.yz = mix(lab.yz, sum.yz*L0/max(sum.x, 0.02), both);
    }
    L = mix(L, max(L, L0), smoothstep(0.90, 0.97, min(px.r, min(px.g, px.b)))*smoothstep(0.06, 0.20, bare.x - area.x));      // small things that are pure white: snow, a sparkle, writing
  }

  // --- colour, as in GRADE, but most of the light on the person has one colour now
  float C = length(lab.yz)*L/L0;
  float h = dot(lab.yz, lab.yz) > 1e-12 ? hueOf(atan(lab.z, lab.y)) : 0.0;
  if(max(skin, hair) > 0.01 && h > 3.8) h -= 6.2831853;
  h = mix(h, min(h, h0 + 0.04), person*(1.0-skin)*smoothstep(1.0, 1.2, h0)*(1.0 - smoothstep(1.8, 2.0, h0)));      // yellow in the photo is not green without the lamp
  float off = h - uSkinH + uSkinHue, cs = C/max(L, 0.05), flesh = smoothstep(0.8, 1.0, skin);
  float tone = skin*(1.0 - smoothstep(0.70, 1.30, abs(off))*smoothstep(mix(0.04, 0.08, flesh), mix(0.10, 0.14, flesh), cs));
  tone *= 1.0 - at.face.g*smoothstep(0.24, 0.32, cs)*(1.0 - smoothstep(0.50, 0.62, h))*smoothstep(0.30, 0.42, L)*smoothstep(0.75, 0.95, uSkinSat)*(1.0 - glow);
  float lips = mix(smoothstep(0.18, 0.42, -off)*smoothstep(0.03, 0.07, cs)*(1.0 - glow), 1.0, smoothstep(0.15, 0.70, at.face.b)*smoothstep(-0.02, 0.10, -off));
  lips *= smoothstep(0.45, 0.80, C/max(uSkinC, 0.03));
  tone = mix(tone, skin, uScarlet*(1.0-at.face.a)); lips *= mix(1.0, smoothstep(0.15, 0.50, at.face.b), uScarlet);      // in red light the colour of a pixel says nothing: where the lips are does
  float shy = abs(uSkinHue) > 0.001 ? clamp(off/uSkinHue, 0.0, 1.0) : 0.0;
  h += uSkinHue*tone*(1.0 - 0.9*lips*(1.0 - 0.8*(1.0 - smoothstep(-0.35, 0.10, h))*(1.0 - smoothstep(0.16, 0.24, cs))))*(1.0 - 0.85*shy);
  C = mix(C, uSkinSat > 1.0 ? max(C, min(C*uSkinSat, 1.12*uSkinC)) : C*uSkinSat, tone*(1.0 - 0.8*lips));
  C *= 1.0 + 0.8*mix(0.14, 0.42, at.face.b)*uStrength*lips*skin*(1.0 - smoothstep(0.17, 0.27, cs));
  tone *= 1.0 - 0.9*lips;
  { float mouth = min(1.25*uStrength, 1.0)*lips*smoothstep(0.10, 0.50, at.face.b)*(1.0 - smoothstep(0.90, 1.10, h)); h -= 0.6*mouth*max(h - 0.46, 0.0); L *= 1.0 - 0.05*mouth; }      // lips are pink or red and darker than the cheek. As bright as that they would be orange
  C *= 1.0 - 0.8*(1.0-at.face.g)*skin*person*(1.0 - smoothstep(0.25, 0.40, L))*band(hueOf(h), 3.9, 1.6);      // dark glasses are black, not navy
  float body = uStrength*(1.0 - at.face.g), want = uSkinC*(1.0 + 0.15*body*(1.0 - 0.7*uFair))*max(1.0 - 2.6*(L-0.64)*(L-0.64) - mix(6.0, 4.0, body)*pow(max(L-0.72, 0.0), 2.0), 0.3);
  cs = C/max(L, 0.05);
  h -= uStrength*smoothstep(0.22, 0.34, cs)*tone*(h - 0.81);
  h += 0.10*uStrength*max(smoothstep(0.76, 0.96, L), uDeepSkin*smoothstep(uTone + 0.02, uTone + 0.20, L))*tone;
  C *= mix(1.0, (0.20 + 0.30*max(cs-0.20, 0.0))/max(cs, 0.20), tone*uStrength);
  float dh = h - uSkinH - 0.035*body, warm = smoothstep(-1.1, -0.5, dh)*(1.0 - smoothstep(0.5, 1.0, dh));
  float shade = 1.0 - smoothstep(-1.0, -0.5, at.map.x);
  float evens = uStrength*tone*max(max(smoothstep(mix(0.07, 0.035, share), mix(0.12, 0.085, share), cs), shade), warm*(1.0 - smoothstep(0.05, 0.35, form))*smoothstep(0.02, 0.05, cs))*smoothstep(0.12, mix(0.35, 0.24, shade), L);
  {      // light from a window or a screen is violet on skin once the lamps' orange is gone. In the light of a flash it has the colour of the rest
    float odd = 0.85*min(1.25*uStrength, 1.0)*tone*smoothstep(mix(0.35, 0.6, at.face.g), mix(0.85, 1.2, at.face.g), abs(dh))*(1.0 - smoothstep(0.07, 0.13, cs))*(1.0-at.face.a)*(1.0-at.face.b);
    vec2 e = mix(C*vec2(cos(h), sin(h)), mix(0.90, 0.75, at.face.g)*want*vec2(cos(uSkinH), sin(uSkinH)), odd); C = length(e); h = C > 1e-6 ? atan(e.y, e.x) : h; cs = C/max(L, 0.05); dh = h - uSkinH - 0.035*body;
  }
  float rosy = 1.0 - uRosy*at.face.g*(1.0 - smoothstep(0.25, 0.60, abs(dh)));      // rosy cheeks and a red nose belong to a living face
  h -= rosy*evens*dh*(dh > 0.0 ? mix(mix(0.50, 0.80, at.face.g), 1.0, smoothstep(0.30, 0.55, dh)) : 1.0)*max(max(mix(0.96, 0.80, smoothstep(0.03, 0.07, cs))*(1.0 - smoothstep(0.09, 0.16, cs)), 0.45*(1.0 - smoothstep(1.05, 1.60, C/max(want, 0.01)))), 0.90*share*smoothstep(mix(0.10, 0.03, body), mix(0.35, 0.16, body), -dh)*(1.0 - smoothstep(0.20, 0.28, cs)));      // an arm in blue dusk is as golden as the face once the flash reaches it
  // In a photo that was almost black there is hardly any colour left, and that is patchy: it gets the one that this person has.
  float murk = min(1.25*uStrength, 1.0)*tone*max(0.8*smoothstep(0.86, 0.945, share)*(1.0 - smoothstep(0.24, 0.34, cs)), uScarlet); h -= mix(0.8, 1.0, uScarlet)*murk*(h - uSkinH - 0.02*body)*(1.0 - smoothstep(0.8, 1.6, abs(dh))*(1.0-uScarlet));
  if(dh < 0.0) h -= 0.75*min(evens*1.25, 1.0)*body*smoothstep(0.0, 0.6, share)*smoothstep(0.03, 0.12, uSkinH + 0.02*body - h)*(1.0 - smoothstep(0.20, 0.28, cs))*(h - uSkinH - 0.02*body);
  float glint = share*uStrength*tone*(1.0-at.face.g)*band(3.0*log(L0) - uBase - at.marks.a - fl.a, 0.55, 0.40);      // sky light along an arm: it goes, so what is under it has the colour of the rest. A white strap is much brighter
  C = mix(C, want, max(max(mix(0.42, 0.75, share)*evens, 0.9*glint), 0.7*murk));
  C *= 1.0 + SIDES*uStrength/0.8*tone*at.face.g*(1.0-at.face.a)*clamp(-3.0*log(max(L, 0.05)/uTone) - 0.05, 0.0, 0.7);
  { cs = C/max(L, 0.05); float most = mix(0.24, 0.11, smoothstep(0.35, 0.90, L)), red = max(tone, 0.8*uEmber*person*(1.0-at.face.b)*(1.0-lips)*band(h, 0.65, 0.40)); if(cs > most) C *= mix(1.0, (most + 0.35*(cs - most))/cs, red*min(1.25*uStrength, 1.0)); }      // the brighter skin is lit, the less colour it can have: what is left of a red lamp goes
  // Dark eyes mirror a blue sky or a screen. Lit by a flash they are brown, not grey-blue. Blue eyes are much bluer than that.
  C *= 1.0 - 0.9*max(at.face.a, at.face.g*(1.0 - smoothstep(0.22, 0.38, L)))*person*band(hueOf(h), 3.9, 1.6)*(1.0 - smoothstep(0.10, 0.17, grey)*band(hueOf(h0), 4.1, 1.0));      // nor is there anything teal about lashes
  { float hq = h < -1.0 ? h + 6.2831853 : h, odd = 0.85*at.face.g*person*(1.0 - at.face.b)*(1.0-at.face.a)*(1.0 - smoothstep(0.36 + 0.14*(1.0-skin), 0.52 + 0.16*(1.0-skin), L))*(1.0 - smoothstep(-0.1, 0.3, hq)*(1.0 - smoothstep(1.4, 1.9, hq))); vec2 e = mix(C*vec2(cos(h), sin(h)), L*0.055*vec2(0.76, 0.65), odd); C = length(e); h = C > 1e-6 ? atan(e.y, e.x) : h; }      // brows are brown or black, not purple
  { float warmEye = uStrength*at.face.a*person*(1.0 - smoothstep(0.030, 0.090, C/max(L, 0.05)))*smoothstep(0.03, 0.10, L); vec2 e = mix(C*vec2(cos(h), sin(h)), L*mix(0.050, 0.022, smoothstep(0.35, 0.60, L))*vec2(0.72, 0.69), warmEye); C = length(e); h = C > 1e-6 ? atan(e.y, e.x) : h; }
  C *= 1.0 - 0.45*at.face.a*person*smoothstep(0.9, 1.3, h)*(1.0 - smoothstep(1.9, 2.3, h))*smoothstep(0.05, 0.12, C/max(L, 0.05));      // brown eyes are not yellow
  C *= 1.0 - 0.17*uStrength/0.8*at.face.a*person;      // the whites of the eyes are white
  if(hair > 0.01){      // hair is somewhere between black, brown and gold: blue in it is the sky, unless it is dyed
    float ha = C*cos(h), hb = C*sin(h), least = 0.40*max(ha, 0.0) + 0.004*L, dyedHair = smoothstep(0.15, 0.24, grey)*smoothstep(0.25, 0.40, bare.x)*band(hueOf(h0), 4.9, 1.1);
    float natural = min(1.2*uStrength, 1.0)*smoothstep(0.20, 0.70, hair)*(1.0-dyedHair)*smoothstep(0.06, 0.18, L);
    hb = mix(hb, max(hb, least), natural); ha = mix(ha, max(ha, 0.0), natural*(1.0 - 0.6*at.blond)); C = length(vec2(ha, hb)); h = C > 1e-6 ? atan(hb, ha) : h;
  }
  float brown = uStrength*hair*smoothstep(-1.6, -0.6, h)*(1.0 - smoothstep(1.3, 1.9, h))*smoothstep(0.002, 0.008, C);
  h += 0.7*brown*max(mix(0.64, 0.92, at.blond)-h, 0.0)*(1.0 - smoothstep(0.05, mix(0.09, 0.13, at.blond), C));
  C *= 1.0 + 0.30*brown*(1.0 - smoothstep(0.03, 0.07, C));
  if(hair > 0.01){ float usual = length(toLab(broad, mix(wbS, uWbH, 0.5)).yz)/max(area.x, 0.08); C = max(C, 0.85*uStrength*hair*min(usual, 0.16)*L*smoothstep(0.02, 0.10, L0 - area.x)*(1.0 - smoothstep(0.80, 0.95, L))); }      // light on hair has the colour of the hair: no frost
  h -= 0.80*uStrength*hair*clamp(h - 1.25, 0.0, 0.7)*(1.0 - smoothstep(2.2, 2.6, h));
  if(hair > 0.01) C = max(C, mix(C, 0.100*L, 0.9*uStrength*hair*at.blond*smoothstep(0.045, 0.075, C/max(L, 0.05))*band(h, 1.10, 0.55)*(1.0 - smoothstep(0.72, 0.90, L))));      // blonde is not ashen
  C *= 1.0 - uEmber*hair*(1.0 - 0.7*at.blond)*(0.45*smoothstep(0.10, 0.18, C/max(L, 0.05)) + 0.35*smoothstep(0.25, 0.60, C/max(L, 0.05)));      // lamplight on brown hair is orange, the hair is not
  C *= 1.0 - BROWN.x*uStrength*hair*(1.0-at.blond)*(1.0 - smoothstep(0.17, 0.30, L));
  if(hair > 0.01){      // black hair is a very dark brown, not grey. In a cool light it is blue-black: that is not made brown
    float ink = min(uStrength/0.8, 1.0)*hair*(1.0-at.blond)*max((1.0 - smoothstep(0.26, 0.42, L))*(1.0 - smoothstep(0.10, 0.18, grey)), (1.0 - smoothstep(0.30, 0.42, area.x))*(1.0 - smoothstep(-0.03, 0.0, dot(area.yz, vec2(0.45, 0.90))/max(area.x, 0.05)))*(1.0 - smoothstep(0.30, 0.45, grey)));
    vec2 v = C*vec2(cos(h), sin(h)), was = mix(bare.yz/max(bare.x, 0.05), area.yz/max(area.x, 0.05), max(murky, 0.5)); float gold = smoothstep(-0.005, 0.030, dot(was, vec2(0.80, 0.60)));
    vec2 e = mix(v, mix(L*vec2(clamp(0.35*was.x, 0.0, 0.02), clamp(0.95*was.y*uRaven, -0.110, 0.004)), clamp(C, BROWN.y*L, max(BROWN.y, 0.02 + 1.5*grey)*L)*vec2(0.80, 0.60), gold), ink); C = length(e); h = C > 1e-6 ? atan(e.y, e.x) : h;
  }
  { float less = min(uStrength/0.8, 1.0)*uRaven*hair*(1.0-at.blond)*(1.0-at.face.g)*0.40*max(L - 0.14, 0.0)*(1.0 - smoothstep(0.26, 0.46, L)); C *= 1.0 - less/max(L, 0.05); L -= less; }      // and between its shiny strands it is really black
  C *= 1.0 - 0.65*uStrength*person*(1.0 - 0.8*hair)*band(hueOf(h), 5.3, 0.75)*(1.0 - smoothstep(0.16, 0.36, L));
  float back = 1.0-skin;
  float green = band(h, 2.15, 0.50)*back, blue = band(h, 4.40, 0.60)*back;
  h += green*0.12*uDeep;
  h -= back*(1.0-person)*smoothstep(1.15, 1.50, h)*(1.0 - smoothstep(1.55, 1.85, h))*mix(0.20, 0.75, uKeepSky*max(sky, 0.5))*smoothstep(0.03, 0.08, cs)*(1.0 - smoothstep(0.66, 0.90, L))*(h - 1.15);
  h += 0.5*uStrength*sky*blue*clamp(4.47 - hueOf(h), 0.0, 0.22);      // a deep blue, not cyan
  h += 0.15*uKeepSky*sky*band(h, 4.0, 0.35);
  L *= 1.0 - uDeep*(green*0.55 + blue*0.70)*min(C, 0.16);
  C *= 1.0 - uDeep*green*0.12;
  C *= 1.0 + 0.35*blue*(1.0-person)*min(uDrop, 1.6)*uDeep*smoothstep(0.006, 0.025, C)*(1.0 - smoothstep(0.08, 0.18, C))*(1.0 - 0.9*smoothstep(0.10, 0.17, C/max(L, 0.05)));
  { float hq = hueOf(h), cool = smoothstep(2.6, 3.4, hq)*(1.0 - smoothstep(5.6, 6.1, hq));      // an evening sky: its gold is strong enough, more would be mustard
    C *= 1.0 + uDusk*sky*mix(0.08, 0.45, cool)*smoothstep(0.002, 0.020, C)*(1.0 - smoothstep(0.05, 0.15, C/max(L, 0.05))); }
  C *= 1.0 + 0.34*uSunny*sky*blue*smoothstep(0.03, 0.07, C/max(L, 0.05))*(1.0 - smoothstep(0.17, 0.27, C/max(L, 0.05)));      // a sunny sky: what a polarising filter does
  C *= 1.0 - (0.17 - 0.19*min(uBluer, 1.0))*uStrength/0.8*sky*blue*smoothstep(0.06, 0.12, C/max(L, 0.05));      // deep blue, not electric
  C *= 1.0 + 0.15*min(uDrop, 1.6)*(1.0 - 0.6*green)*(1.0-person)*(1.0 - lamp)*(1.0 - 0.8*uKeepSky*sky)*(1.0 - smoothstep(0.10, 0.25, C/max(L, 0.05)));
  C *= 1.0 + uVib*back*(1.0 - 0.6*green)*(1.0 - smoothstep(0.02, 0.20, C));
  float amber = uMellow*(1.0-person)*(1.0-lamp)*(1.0-sky)*smoothstep(0.30, 0.55, h)*(1.0 - smoothstep(1.5, 1.9, h))*(1.0 - smoothstep(0.42, 0.68, L)), much = C/max(L, 0.05) - 0.125;
  if(much > 0.0) C = mix(C, L*(0.125 + 0.075*(1.0 - exp(-much/0.075))), amber);
  float had = length(lab.yz)*L/L0, gain = C/max(had, 1e-4), most = mix(mix(0.40, mix(1.0, 1.7, blue), sky), 0.12, person);
  if(gain > 1.0) C *= mix((1.0 + most*(1.0 - exp((1.0-gain)/most)))/gain, 1.0, max(skin, hair));
  float top = mix(0.140, mix(0.105, 0.150, min(uSunny, 1.0)), blue), knee = 0.6*top;
  if(C > knee) C = mix(C, max(knee + (top-knee)*(1.0 - exp((knee-C)/(top-knee))), min(C, had)), sky);
  C *= uSat*(1.0 - mix(0.60, 0.35, skin)*(1.0-0.7*max(lamp, sky))*uStrength*smoothstep(0.78, 1.0, L));
  if(person*back > 0.01 && L > 0.22){      // white clothes are white
    float now = C/max(L, 0.05), col = mix(min(now, length(about.yz)/max(about.x, 0.05)), now, smoothstep(0.060, 0.085, now));      // stripes and prints are no creases
    float h1 = hueOf(h), q = share*(1.0-hair)*max(smoothstep(0.35, 0.65, h1)*(1.0 - smoothstep(1.75, 2.05, h1)), band(h1, 4.5, 0.6));      // the colours that light has: lamps, dusk
    float white = q*smoothstep(0.35, 0.85, 3.0*log(max(area.x, 0.02)) - at.map.y - 0.6*uDeepSkin)*(1.0-dye);      // much brighter than the skin next to it, but for its colour: white. Jeans are not
    C *= 1.0 - mix(0.50, mix(0.80, 0.55, smoothstep(0.2, 0.5, h1)*(1.0 - smoothstep(2.2, 2.6, h1))), q)*(1.0 - 0.9*dye)*uStrength/0.8*person*back*max(smoothstep(mix(0.62, 0.52, q), mix(0.82, 0.70, q), L), white*smoothstep(0.22, 0.42, L))*(1.0 - smoothstep(mix(0.028, 0.060, q), mix(0.072, 0.115, q), col));
    C *= 1.0 - 0.85*min(share*1.5, 1.0)*uStrength/0.8*person*back*(1.0-hair)*max(1.0 - 2.0*at.marks.g, 0.0)*smoothstep(0.34, 0.55, L);      // one dress, yellow here and blue there: that is the light
  }
  C *= 1.0 - 0.75*uEmber*person*(1.0-skin)*(1.0-hair)*(1.0 - smoothstep(0.13, 0.22, area.x))*smoothstep(0.08, 0.18, C/max(L, 0.05));      // what is nearly black under a lamp is black, not brown
  { float ink = 0.6*min(uStrength/0.8, 1.0)*person*(1.0-skin)*(1.0-hair)*(1.0-at.face.g)*(1.0 - smoothstep(0.24, 0.36, area.x))*(1.0 - smoothstep(0.075, 0.13, length(area.yz)/max(area.x, 0.05)))*(1.0 - smoothstep(0.30, 0.48, L)); vec2 v = mix(C*vec2(cos(h), sin(h)), L*vec2(0.014, -0.036), ink); C = length(v); h = C > 1e-6 ? atan(v.y, v.x) : h; }      // black in the light of a flash is blue-black
  C = mix(C, min(C, uSkinC*max(1.0 - 0.4*uSheen, 0.7)), min(2.0*uSheen, 1.0)*tone*person*mix(0.5, 1.0, at.face.g)*smoothstep(uPeak - 0.03, uPeak + 0.06, L));

  // --- tone
  float t = curve(L + (1.0-mix(uWhite.x, uWhite.y, person))*(1.0-0.8*max(skin, hair))*smoothstep(0.45, 1.0, L), 1.0 + uContrast);
  t = mix(t, t < 0.73 ? t : 0.73 + 0.19*(1.0 - exp(-(t-0.73)/0.19)), skin*uStrength*mix(0.4, 1.0, smoothstep(0.03, 0.08, cs)));
  t = mix(t, t < 0.85 ? t : 0.85 + 0.13*(1.0 - exp(-(t-0.85)/0.13)), person*(1.0-skin)*uStrength);
  if(person*back > 0.01){ float neon = person*back*(1.0-hair)*smoothstep(0.13, 0.19, C)*band(h > 3.1415927 ? h - 6.2831853 : h, -0.15, 0.65); t = mix(t, min(t, 0.66 + 0.4*max(t - 0.66, 0.0)), min(1.25*uStrength, 1.0)*neon); }      // a pink hoodie is pink, not neon
  C *= min(t/max(L, 0.02), 1.2);
  C *= 1.0 - 0.8*uStrength*smoothstep(0.93, 1.0, t);
  vec3 q = vec3(t, vec2(cos(h), sin(h))*C);
  q.yz += uWarm*vec2(0.006, 0.030)*smoothstep(0.0, 0.5, t)*(1.0 - max(0.6*skin, 0.7*hair));
  o = vec4(toGam(clamp(onScreen(q, L0, max(tone, hair)), 0.0, 1.0)), person);
}`;
