// GLSL for the digi render pipeline (WebGL2 / GLSL ES 3.00).
//
// Pass order (see engine.js):
//   SMOOTH  crop + mirror the source, skin-aware bilateral smoothing   (full res)
//   COPY    downsample for the low-frequency "scene light" map         (tiny)
//   BLUR    separable gaussian, reused for the light map and bloom
//   BLOOM   relight + highlight extraction for halation                 (small)
//   GRADE   lens, light, colour, tone curve, grain                      (full res)

export const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.0,1.0); }`;

const HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 o;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
vec3 toLin(vec3 c){ return pow(max(c,0.0), vec3(2.2)); }
vec3 toGam(vec3 c){ return pow(max(c,0.0), vec3(1.0/2.2)); }
`;

// Soft skin-tone likelihood from chroma (YCbCr cluster), input in gamma space.
const SKIN = `
float skinMask(vec3 c){
  float y = dot(c, vec3(0.299,0.587,0.114));
  vec2 cc = vec2((c.b-y)*0.564, (c.r-y)*0.713);
  vec2 d = (cc - vec2(-0.075, 0.095)) / vec2(0.060, 0.058);
  return exp(-dot(d,d)) * smoothstep(0.10, 0.28, y);
}`;

// Scene light shared by BLOOM and GRADE so the glow matches the relit image.
const LIGHT = `
uniform float uEv, uTemp, uTint, uDehdr, uVig, uAspect;
uniform float uFlash, uAmbient, uFlashPow, uFlashFill, uFlashR, uFlashCool, uFlashNeutral;
uniform vec2 uFlashC;

// Direct on-camera flash: bright at the subject, falling off fast behind it.
float flashMask(vec2 uv, float skinLow){
  vec2 p = vec2(uv.x, 1.0-uv.y) - uFlashC;
  if(uAspect > 1.0) p.x *= uAspect; else p.y /= uAspect;
  if(p.y > 0.0) p.y *= 0.62;            // bodies continue below the face
  float d = length(p)/uFlashR;
  float m = 1.0/(1.0 + d*d*d);
  return clamp(m*(0.66 + 0.95*skinLow), 0.0, 1.0);
}

// How bright the subject under the flash point already is (linear).
float subjectLum(sampler2D low){
  vec2 c = vec2(uFlashC.x, 1.0-uFlashC.y);
  vec2 r = 0.22*uFlashR*(uAspect > 1.0 ? vec2(1.0/uAspect, 1.0) : vec2(1.0, uAspect));
  vec3 s = toLin(texture(low, c).rgb)*2.0 + toLin(texture(low, c+vec2(r.x,0.0)).rgb) + toLin(texture(low, c-vec2(r.x,0.0)).rgb)
         + toLin(texture(low, c+vec2(0.0,r.y)).rgb) + toLin(texture(low, c-vec2(0.0,r.y)).rgb);
  return dot(s/6.0, LUMA);
}

// scene = mean luminance of the whole frame. In daylight the flash cannot
// overpower the sun, so it works as fill: the subject holds its exposure while
// the background is taken down, which is what gives daytime flash its mood.
// subj  = subjectLum(): the flash exposes for the subject, so a dim subject
// gets a lot of light and an already bright one very little.
vec3 light(vec3 c, vec2 uv, vec4 low, float scene, float subj){
  float bl = dot(toLin(low.rgb), LUMA);
  float day = smoothstep(0.10, 0.38, scene);
  // Undo phone HDR: push large dark areas back down, bright areas slightly up.
  c *= pow(clamp(bl/0.30, 0.3, 1.3), uDehdr);
  c *= exp2(uEv);
  vec3 wb = vec3(exp2(uTemp*0.55), exp2(-uTint*0.30), exp2(-uTemp*0.70));
  wb /= dot(wb, LUMA);
  float m = flashMask(uv, low.a);
  // A flash lights the subject evenly no matter how dim the room was.
  float fill = pow(clamp(0.34/max(mix(bl, subj, 0.75), 0.012), 0.55, 9.0), uFlashFill);
  vec3 amb = wb * mix(uAmbient, min(uAmbient+0.20, 1.0), day) * vec3(1.05, 1.0, 0.92);
  vec3 fl  = mix(wb, vec3(1.0), uFlashNeutral) * vec3(1.0-uFlashCool, 1.0, 1.0+uFlashCool*1.6) * mix(uFlashPow, 1.06, day) * fill;
  c *= mix(wb, mix(amb, fl, m), uFlash);
  float l = dot(c, LUMA);
  c *= 1.0 + uFlash*m*0.18*(1.0-day)*smoothstep(0.18, 0.85, l);   // specular pop on lit skin
  vec2 q = (uv-0.5)*2.0;
  float r2 = dot(q,q)*0.5;
  c *= 1.0 - uVig*0.62*pow(r2, 1.35);
  return c;
}`;

export const FS_SMOOTH = HEAD + SKIN + `
uniform sampler2D uSrc;
uniform vec4 uCrop;
uniform float uMirror, uSkin, uRadius;
uniform vec2 uPx;
vec3 samp(vec2 uv){
  vec2 i = vec2(uv.x, 1.0-uv.y);
  if(uMirror > 0.5) i.x = 1.0-i.x;
  return texture(uSrc, uCrop.xy + i*uCrop.zw).rgb;
}
void main(){
  vec3 c0 = samp(vUv);
  float sk = skinMask(c0);
  vec3 res = c0;
  if(uSkin > 0.001 && sk > 0.02){
    vec3 sum = c0; float ws = 1.0;
    for(int i=0;i<24;i++){
      float fi = float(i);
      float r = sqrt((fi+0.5)/24.0)*uRadius;
      float a = fi*2.39996323;
      vec3 c = samp(vUv + vec2(cos(a), sin(a))*r*uPx);
      vec3 d = c-c0;
      float w = exp(-dot(d,d)*75.0);
      sum += c*w; ws += w;
    }
    res = mix(c0, sum/ws, clamp(uSkin*sk*1.5, 0.0, 0.9));
  }
  o = vec4(res, sk);
}`;

export const FS_COPY = HEAD + `
uniform sampler2D uImg;
void main(){ o = texture(uImg, vUv); }`;

export const FS_BLUR = HEAD + `
uniform sampler2D uImg;
uniform vec2 uDir;
void main(){
  vec4 c = texture(uImg, vUv)*0.2270270270;
  c += (texture(uImg, vUv+uDir*1.3846153846) + texture(uImg, vUv-uDir*1.3846153846))*0.3162162162;
  c += (texture(uImg, vUv+uDir*3.2307692308) + texture(uImg, vUv-uDir*3.2307692308))*0.0702702703;
  o = c;
}`;

export const FS_BLOOM = HEAD + LIGHT + `
uniform sampler2D uImg, uLow;
uniform float uBloomThr;
void main(){
  float scene = dot(toLin(textureLod(uImg, vec2(0.5), 16.0).rgb), LUMA);
  vec3 c = light(toLin(texture(uImg, vUv).rgb), vUv, texture(uLow, vUv), scene, subjectLum(uLow));
  float l = max(c.r, max(c.g, c.b));
  float k = max(l-uBloomThr, 0.0)/max(l, 1e-3);          // only the excess glows
  o = vec4(sqrt(clamp(c*k, 0.0, 1.0)), 1.0);
}`;

export const FS_GRADE = HEAD + LIGHT + `
uniform sampler2D uImg, uLow, uBloomTex;
uniform vec2 uPx;
uniform float uScale, uSoftLod, uSeed;
uniform float uStrength, uSoft, uSharp, uCA, uBloom, uSkin;
uniform float uCanon, uSat, uVib, uContrast, uBlacks, uWhites, uGrain;
uniform float uHiCut, uFade, uSplit, uBronze, uSheen;

vec3 lin2lab(vec3 c){
  float l = 0.4122214708*c.r + 0.5363325363*c.g + 0.0514459929*c.b;
  float m = 0.2119034982*c.r + 0.6806995451*c.g + 0.1073969566*c.b;
  float s = 0.0883024619*c.r + 0.2817188376*c.g + 0.6299787005*c.b;
  l = pow(max(l,0.0),1.0/3.0); m = pow(max(m,0.0),1.0/3.0); s = pow(max(s,0.0),1.0/3.0);
  return vec3(0.2104542553*l + 0.7936177850*m - 0.0040720468*s,
              1.9779984951*l - 2.4285922050*m + 0.4505937099*s,
              0.0259040371*l + 0.7827717662*m - 0.8086757660*s);
}
vec3 lab2lin(vec3 c){
  float l = c.x + 0.3963377774*c.y + 0.2158037573*c.z;
  float m = c.x - 0.1055613458*c.y - 0.0638541728*c.z;
  float s = c.x - 0.0894841775*c.y - 1.2914855480*c.z;
  l = l*l*l; m = m*m*m; s = s*s*s;
  return vec3( 4.0767416621*l - 3.3077115913*m + 0.2309699292*s,
              -1.2684380046*l + 2.6097574011*m - 0.3413193965*s,
              -0.0041960863*l - 0.7034186147*m + 1.7076147010*s);
}
float band(float h, float c, float w){
  float d = abs(h-c); d = min(d, 6.2831853-d);
  return exp(-d*d/(w*w));
}
// The colour of the edited G7X look, measured from reference photos: skin is
// pulled to one bronzed red-orange (about 40 degrees in OKLab) and made richer,
// blues lean teal, greens go olive, yellows lean to orange.
vec3 cameraColor(vec3 c, float skin){
  vec3 lab = lin2lab(c);
  float C = length(lab.yz);
  float h = atan(lab.z, lab.y); if(h < 0.0) h += 6.2831853;
  float wRed = band(h, 0.51, 0.34);
  float wSkn = band(h, 0.98, 0.42) * smoothstep(0.015, 0.05, C) * (1.0-smoothstep(0.17, 0.27, C));
  float wYel = band(h, 1.88, 0.34);
  float wGrn = band(h, 2.48, 0.45);
  float wBlu = band(h, 4.50, 0.50);
  float k = uCanon;
  float sk = wSkn*smoothstep(0.04, 0.45, skin);        // skin by hue and by chroma cluster
  h += k*(wRed*0.09 - wYel*0.12 - wGrn*0.14 - wBlu*0.04);
  h += k*wSkn*0.30*(0.76 - h);
  h += uBronze*sk*0.70*(0.72 - h);
  C *= 1.0 + k*(-wBlu*0.18 - wGrn*0.12 + wRed*0.04 - wYel*0.05);
  C *= 1.0 + uBronze*sk*0.50*(1.0 - smoothstep(0.07, 0.13, C));   // enrich pale skin, leave rich skin alone
  lab.x *= 1.0 - uBronze*sk*0.05;
  float protect = max(wSkn, skin)*0.6;
  C *= 1.0 + uVib*(1.0 - smoothstep(0.0, 0.24, C))*(1.0 - protect);
  C *= uSat;
  lab.x += k*wSkn*0.012;
  lab.yz = vec2(cos(h), sin(h))*C;
  return max(lab2lin(lab), 0.0);
}
float sc(float x, float k){
  const float p = 0.48;
  x = clamp(x, 0.0, 1.0);
  return x < p ? p*pow(x/p, k) : 1.0 - (1.0-p)*pow((1.0-x)/(1.0-p), k);
}
float hash(vec2 p){
  vec3 p3 = fract(vec3(p.xyx)*0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y)*p3.z);
}
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
void main(){
  vec2 uv = vUv;
  vec4 s0 = texture(uImg, uv);
  vec3 orig = s0.rgb; float skin = s0.a;

  // --- lens: wide-open softness, in-camera sharpening, a trace of fringing
  vec3 soft = textureLod(uImg, uv, uSoftLod).rgb;
  vec2 d = uPx*max(uScale, 0.75);
  vec3 nb = (texture(uImg, uv+vec2(d.x,0.0)).rgb + texture(uImg, uv-vec2(d.x,0.0)).rgb
           + texture(uImg, uv+vec2(0.0,d.y)).rgb + texture(uImg, uv-vec2(0.0,d.y)).rgb)*0.25;
  vec3 g = mix(orig, soft, uSoft*0.65) + (orig-nb)*uSharp;
  vec2 dc = uv-0.5;
  float ca = uCA*dot(dc,dc)*4.0;
  g.r += texture(uImg, 0.5+dc*(1.0+ca)).r - orig.r;
  g.b += texture(uImg, 0.5+dc*(1.0-ca)).b - orig.b;

  // --- skin sheen: lift what is already brighter than its surroundings
  vec3 wide = textureLod(uImg, uv, uSoftLod + 2.6).rgb;
  float hl = max(dot(orig, LUMA) - dot(wide, LUMA), 0.0);
  g *= 1.0 + uSheen*skin*min(hl*4.5, 0.6);

  // --- light
  float scene = dot(toLin(textureLod(uImg, vec2(0.5), 16.0).rgb), LUMA);
  vec3 c = light(toLin(clamp(g, 0.0, 1.0)), uv, texture(uLow, uv), scene, subjectLum(uLow));
  vec3 bl = texture(uBloomTex, uv).rgb; bl = bl*bl;
  c += bl*uBloom*2.4*vec3(1.0, 0.96, 0.90)*(1.0 - clamp(c, 0.0, 1.0));
  c *= 1.0 + 0.04*uSkin*skin;

  // --- colour
  c = cameraColor(c, skin);

  // --- tone: small dynamic range, highlights allowed to clip, real blacks
  c *= uWhites;
  const float knee = 0.80;
  vec3 over = max(c-knee, 0.0)/(1.0-knee);
  c = min((min(c, knee) + (1.0-knee)*(1.0 - exp(-over)))/0.965, 1.0);   // short shoulder, then clip
  vec3 t = toGam(c);
  float k = 1.0 + uContrast*1.15;
  float L = dot(t, LUMA);
  vec3 perCh = vec3(sc(t.r,k), sc(t.g,k), sc(t.b,k));
  vec3 lumaP = t*(sc(L,k)/max(L, 1e-4));
  t = mix(lumaP, perCh, 0.55);
  t = max((t-uBlacks)/(1.0-uBlacks), 0.0);
  float hi = smoothstep(0.82, 1.0, max(t.r, max(t.g, t.b)));
  t = mix(t, vec3(dot(t, LUMA)), hi*0.30);
  // Muted highlights: the top of the range is pulled down instead of clipping.
  t -= uHiCut*pow(t, vec3(2.5));
  // Split tone: blue comes out of the highlights (cream), shadows go olive.
  float Lt = dot(t, LUMA);
  float wh = smoothstep(0.35, 1.0, Lt), ws = 1.0 - smoothstep(0.0, 0.45, Lt);
  t += uSplit*(wh*vec3(0.020, 0.004, -0.060) + ws*vec3(0.000, 0.012, -0.022)*smoothstep(0.0, 0.08, Lt));
  // Matte blacks with an olive cast.
  t = t*(1.0-uFade) + uFade*vec3(0.92, 1.0, 0.45);

  // --- sensor noise: fine luminance grain, a little chroma speckle in shadows
  vec2 gp = gl_FragCoord.xy/max(uScale, 1.0);
  float n = vnoise(gp + uSeed*17.13) + vnoise(gp*1.7 + uSeed*5.71 + 31.7) - 1.0;
  vec3 cn = vec3(vnoise(gp*0.6+uSeed*3.1+11.0), vnoise(gp*0.6+uSeed*7.3+47.0), vnoise(gp*0.6+uSeed*1.9+83.0)) - 0.5;
  float lt = dot(t, LUMA);
  t += n*uGrain*0.085*(1.0 - 0.55*lt) + cn*uGrain*0.045*(1.0-lt);

  o = vec4(mix(orig, clamp(t, 0.0, 1.0), uStrength), 1.0);
}`;
