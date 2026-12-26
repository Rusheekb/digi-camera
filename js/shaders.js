// GLSL for the digi render pipeline (WebGL2 / GLSL ES 3.00).
//
//   PREP   crop + mirror the photo, clean skin and sensor noise   (full size)
//   GLOW   bright parts only, blurred; used by the soft look      (small)
//   BLUR   separable gaussian for GLOW                            (small)
//   GRADE  relight, white balance, colour, tone, sharpening       (full size)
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
  float gloss = uSheen*skin*smoothstep(-0.20, 0.70, form)*mix(smoothstep(uDome.y - 0.35, uDome.y, at.marks.g), at.face.a, known);     // forehead, nose, cheekbones, shoulders catch it. A gentle slope: a steep one turns soft shading into pale patches
  gloss *= 1.0 - smoothstep(0.45, 1.40, own + subj - usual + log(1.0 - exp(min(at.map.y, -0.02))));      // what shines already needs no more: beyond that it is a white patch
  subj += mix(0.57, 1.40, known)*gloss + uSheen*clamp(hp*8.0, 0.0, 0.6)*mix(0.7 - 0.25*hair, 0.7, skin);
  float m = exp(-uDrop), back = log(mix(m, max(exp(uLift), m), uSpill*max(at.map.z, 0.0)));
  if(back < 0.0) back *= 1.0 - max(max(uLamps*at.marks.r, uHold*at.pale*smoothstep(0.68, 0.94, L)), uAiry*max(-at.map.z, 0.0));      // a lamp is far brighter than it looks: it stays bright. White walls stay white, and a sunny day stays sunny
  float x = own + mix(back, subj, person) + uEv;
  return pow(1.0/(1.0+exp(-x)), 1.0/3.0);
}
// Keep the flash off the first pixels of background: a dark fringe goes
// unnoticed, a bright one looks like a cut-out.
float tight(float m){ return smoothstep(0.22, 0.74, m); }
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

export const FS_GRADE = HEAD + LIGHT + `
uniform sampler2D uGlowTex;
uniform vec2 uPx;
uniform float uScale, uDetailLod, uSeed, uStrength;
uniform vec2 uNoise;
uniform float uSharp, uClarity, uGlow, uContrast;
uniform vec2 uVeil, uWhite;      // haze to remove (linear light) and white point: background, person
uniform vec3 uCastDir;           // where a colour cast on the person came from, and how strong it was
uniform float uSkinHue, uSkinH, uSkinSat, uSkinC, uPeak, uSat, uVib, uDeep, uDusk, uMellow, uKeepSky, uWarm, uGrain;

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
void main(){
  vec2 s = srcUv(vUv);
  if(uStrength < 0.0){ o = vec4(texture(uSrc, s).rgb, 1.0); return; }   // compare with the original
  vec4 px = texture(uImg, vUv);
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float person = tight(maskAt(uPerson, s, guide)), skin = px.a, hair = max(-maskAt(uSkinMap, s, guide), 0.0)*person;
  Spot at = spotAt(s); at.marks.r *= 1.0-person;
  float lamp = at.marks.r, sky = max(-at.map.z, 0.0)*(1.0-person);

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
  float Ld = max(L0 + uSharp*mix(mix(1.0, 0.75, person), 0.55, skin)*fine + uClarity*mix(mix(1.0, 0.45, min(uDrop, 1.0))*(1.0 - 0.8*min(sky, 1.0)), mix(1.0, 0.5, skin), person)*mid*(1.0 - 0.8*smoothstep(0.04, 0.13, abs(mid))), 0.0);   // texture, not outlines: no halos. Clouds stay soft
  float form = clamp(3.0*log(L0) + 2.2*log((wide+0.01)/(l0+0.01)) - uBase - at.marks.a - at.map.x, -0.9, 0.9);
  float rich = hair*max(smoothstep(0.07, 0.17, length(lab.yz)/max(L0, 0.05))*smoothstep(0.08, 0.18, L0), at.blond*smoothstep(0.03, 0.12, L0));      // the colour of black is noise
  float L = relight(Ld, person, skin, hair, rich, at, form, max(mid, 0.0));
  // On the outline of a person every pixel is a mixture of both sides. The mask
  // is a linear function of colour there, so its slope tells what each side
  // looks like: light them separately and mix them again. Without this, dark
  // skin or hair in front of a bright wall gets a thin bright line around it.
  vec4 mk = texture(uPerson, s);
  float share = clamp(dot(mk.rgb, px.rgb) + mk.a, 0.0, 1.0), steep = length(mk.rgb);
  float edge = uHasPerson*smoothstep(0.55, 0.80, steep)*(1.0 - smoothstep(2.6, 4.2, steep))*smoothstep(0.02, 0.10, share)*(1.0 - smoothstep(0.93, 0.99, share))*(1.0 - smoothstep(0.02, 0.12, at.vague));      // only where the two sides differ a lot and the outline is certain
  #define MASK(q) maskAt(uPerson, q, textureLod(uSrc, q, uGuideLod).rgb)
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
  if(uHasPerson*steep > 0.35){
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
  L *= 1.0 - uDeep*(green*0.55 + blue*0.70)*min(C, 0.16);
  C *= 1.0 - uDeep*green*0.12;
  C *= 1.0 + 0.80*blue*(1.0-person)*min(uDrop, 1.6)*uDeep*smoothstep(0.006, 0.025, C)*(1.0 - smoothstep(0.08, 0.18, C));   // an under-exposed sky goes navy, not grey
  C *= 1.0 + uDusk*sky*smoothstep(0.004, 0.020, C)*(1.0 - smoothstep(0.10, 0.22, C/max(L, 0.05)));      // ... and so does an evening sky
  C *= 1.0 + 0.15*min(uDrop, 1.6)*(1.0-person)*(1.0 - lamp)*(1.0 - smoothstep(0.10, 0.25, C/max(L, 0.05)));      // darker walls look greyer than they are
  C *= 1.0 + uVib*back*(1.0 - smoothstep(0.02, 0.20, C));
  float amber = uMellow*(1.0-person)*(1.0-lamp)*(1.0-sky)*smoothstep(0.30, 0.55, h)*(1.0 - smoothstep(1.5, 1.9, h))*(1.0 - smoothstep(0.42, 0.68, L)), much = C/max(L, 0.05) - 0.125;
  if(much > 0.0) C = mix(C, L*(0.125 + 0.075*(1.0 - exp(-much/0.075))), amber);      // a dim room in lamplight is brown, not orange: the lamps carry the colour
  // Richer, never loud: how much colour may be added to what is there. A sky may
  // gain the most, clothes hardly any.
  float had = length(lab.yz)*L/L0, gain = C/max(had, 1e-4), most = mix(mix(0.40, mix(1.0, 1.7, blue), sky), 0.12, person);
  if(gain > 1.0) C *= mix((1.0 + most*(1.0 - exp((1.0-gain)/most)))/gain, 1.0, max(skin, hair));
  float top = mix(0.140, 0.105, blue), knee = 0.6*top;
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

  // --- back to RGB. A colour too bright for the screen first gives back most of the
  // light it was given: a red dress stays red instead of turning pink. (Skin does
  // not, but paint, lipstick and nails are not skin.) What still does not fit gets
  // paler and keeps its hue: mixing it with grey would turn orange light pink.
  // (Paler versions of pure blue are just outside at first: hence the half percent.)
  vec3 rgb = fromLab(q);
  float high = max(rgb.r, max(rgb.g, rgb.b));
  if(high > 1.0){ q *= mix(max(pow(high, -0.30), min(L0/q.x, 1.0)), 1.0, max(tone, hair)); rgb = fromLab(q); }
  #define OUT(c) (min(c.r, min(c.g, c.b)) < -0.005*max(c.r, max(c.g, c.b)) || max(c.r, max(c.g, c.b)) > 1.001)
  if(OUT(rgb)){
    float fits = 0.0, none = 1.0;
    for(int i=0;i<7;i++){ float m = 0.5*(fits + none); vec3 c = fromLab(vec3(q.x, q.yz*m)); if(OUT(c)) none = m; else fits = m; }
    rgb = fromLab(vec3(q.x, q.yz*fits));
  }
  if(uGlow > 0.0){
    vec3 b = texture(uGlowTex, vUv).rgb; b *= b;
    rgb = 1.0 - (1.0-clamp(rgb, 0.0, 1.0))*(1.0 - uGlow*mix(0.25, 1.0, smoothstep(0.15, 0.62, t))*b);      // black stays black
  }
  vec3 c = toGam(clamp(rgb, 0.0, 1.0));
  vec2 gp = gl_FragCoord.xy;
  if(uGrain > 0.0){
    vec2 gq = floor(gp/max(uScale, 1.0));
    c += (hash(gq+uSeed) + hash(gq*1.37+uSeed+19.1) - 1.0)*uGrain*0.10*(1.0-0.6*t);
  }
  c += (hash(gp+uSeed+7.7) - 0.5)/255.0;                       // dither: no banding in skies and walls

  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
