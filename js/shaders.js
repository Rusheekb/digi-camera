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
}`;

export const FS_PREP = HEAD + `
uniform float uSmooth, uDenoise, uClean, uRadius, uTapLod;
uniform vec2 uPx, uNoise;     // uNoise: standard deviation of the noise, background and person
void main(){
  vec2 s = srcUv(vUv);
  vec3 c0 = texture(uSrc, s).rgb;
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float skin = max(maskAt(uSkinMap, s, guide), 0.0), person = max(maskAt(uPerson, s, guide), 0.0);
  // Three reasons to clean up: it is skin, it gets brighter (and so does its
  // noise), or there is noise to begin with.
  float noise = mix(uNoise.x, uNoise.y, person), lifted = uDenoise*person;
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
  // Dither, so that smooth dark skin does not turn into steps when it is lifted.
  o = vec4(res + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)))*43758.5453) - 0.5)/255.0, skin);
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
uniform sampler2D uImg, uLight, uMarks, uTint;
uniform vec3 uWbS, uWbB;
uniform vec2 uDome;           // fall-off toward the edges of the skin: strength, and where it is zero
uniform float uTinted, uDeepSkin, uLift, uLess, uFlat, uRound, uForm, uSheen, uDrop, uSpill, uEv;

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
// Where the light on the skin has another colour than on the face: that colour.
vec2 tintAt(vec2 s){ return (texture(uTint, s).rg*255.0 - 128.0)/400.0; }
// The camera under-exposes the room and the flash tops the person up; behind
// them only a share of it arrives. Applied in logit space: more light never
// clips, less light keeps highlights alive. All numbers are logit units.
// map = light map from scene.js, marks = lamps, how squarely skin faces the
// camera, and what differs from person to person; form = bumps and hollows of
// the skin (ln units), hp = small highlights, rich = hair that has a colour.
// Returns lightness and gloss.
// Skin takes all of the flash. Black hair and dark clothes take little and stay
// black, white clothes do not burn. Brown and blonde hair is lit where it lies
// in the shade and left alone where it is bright already.
float takes(float L, float rel, float skin, float hair, float rich){
  float dark = smoothstep(-2.9, -0.35, rel);
  float cloth = (0.10 + 0.78*dark)*(1.0 - 0.65*smoothstep(0.60, 0.85, L))*(1.0 - 0.45*uDeepSkin*smoothstep(0.0, 1.2, rel));
  float black = (0.12 + 0.60*dark)*(1.0 - smoothstep(0.24, 0.44, L)), brown = mix(0.95, 0.20, smoothstep(0.15, 0.50, L));
  return mix(cloth*(1.0-hair) + black*(hair-rich) + brown*rich, 1.0, skin);
}
vec2 relight(float L, float person, float skin, float hair, float rich, vec4 map, vec4 marks, float form, float hp){
  float y = clamp(L*L*L, 1e-5, 0.9995);
  float subj = uLift - uLess*marks.b - uFlat*map.x*(uFlat < 0.0 ? skin : 1.0);
  if(subj > 0.0) subj *= takes(L, log(y) - map.y, skin, hair, rich);
  subj += uRound*(smoothstep(0.45, 1.0, map.w) - 0.80) + uDome.x*skin*min(marks.g - uDome.y, 0.08);   // light from the camera fades toward the edges of a body, a face, an arm
  subj += uForm*skin*form*(form > 0.0 ? 1.0 : 0.7);
  float gloss = uSheen*skin*smoothstep(0.04, 0.34, form*(1.0 + uForm))*smoothstep(uDome.y - 0.35, uDome.y, marks.g);     // cheekbones, nose, shoulders catch it
  subj += 0.80*gloss + uSheen*clamp(hp*8.0, 0.0, 0.6)*mix(0.7 - 0.25*hair, 0.7, skin);
  float m = exp(-uDrop), back = log(mix(m, max(exp(uLift), m), uSpill*map.z));
  if(back < 0.0) back *= 1.0 - 0.9*marks.r;                      // a lamp is far brighter than it looks: it stays bright
  float x = log(y/(1.0-y)) + mix(back, subj, person) + uEv;
  return vec2(pow(1.0/(1.0+exp(-x)), 1.0/3.0), gloss*person);
}
// Lamps and how squarely skin faces the camera 0..1, the rest in logit units.
vec4 marksAt(vec2 s){ vec4 k = texture(uMarks, s); return vec4(k.rg, (k.ba*255.0 - 128.0)/60.0); }
// Keep the flash off the first pixels of background: a dark fringe goes
// unnoticed, a bright one looks like a cut-out.
float tight(float m){ return smoothstep(0.22, 0.74, m); }
`;

export const FS_GLOW = HEAD + LIGHT + `
void main(){
  vec2 s = srcUv(vUv);
  vec4 c = texture(uImg, vUv);
  float person = tight(maskAt(uPerson, s, textureLod(uSrc, s, uGuideLod).rgb));
  vec3 lab = toLab(toLin(c.rgb), mix(uWbB, uWbS*gainFor(uTinted*tintAt(s)), person));
  float L = relight(lab.x, person, c.a, 0.0, 0.0, texture(uLight, s), marksAt(s), 0.0, 0.0).x;
  vec3 lin = max(fromLab(vec3(L, lab.yz*L/max(lab.x, 0.02))), 0.0);
  o = vec4(sqrt(min(lin*smoothstep(0.55, 0.95, L), 1.0)), 1.0);
}`;

export const FS_GRADE = HEAD + LIGHT + `
uniform sampler2D uGlowTex;
uniform vec2 uPx;
uniform float uScale, uDetailLod, uBase, uSeed, uStrength;
uniform vec2 uNoise;
uniform float uSharp, uClarity, uGlow, uContrast;
uniform vec2 uVeil, uWhite;      // haze to remove (linear light) and white point: background, person
uniform vec2 uCastDir;           // where a strong colour cast on the person came from
uniform float uSkinHue, uSkinH, uSkinSat, uSkinC, uSat, uVib, uDeep, uWarm, uGrain;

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
float hash(vec2 p){
  vec3 q = fract(vec3(p.xyx)*0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y)*q.z);
}
void main(){
  vec2 s = srcUv(vUv);
  if(uStrength < 0.0){ o = vec4(texture(uSrc, s).rgb, 1.0); return; }   // compare with the original
  vec4 px = texture(uImg, vUv);
  vec3 guide = textureLod(uSrc, s, uGuideLod).rgb;
  float person = tight(maskAt(uPerson, s, guide)), skin = px.a, hair = max(-maskAt(uSkinMap, s, guide), 0.0)*person;
  vec4 map = texture(uLight, s);
  vec4 marks = marksAt(s); marks.r *= 1.0-person;
  float lamp = marks.r;

  // --- detail, measured before the light changes
  float l0 = dot(px.rgb, LUMA);
  vec2 d = uPx*max(uScale, 0.75);
  float l1 = dot(texture(uImg, vUv+vec2(d.x,0.0)).rgb + texture(uImg, vUv-vec2(d.x,0.0)).rgb
               + texture(uImg, vUv+vec2(0.0,d.y)).rgb + texture(uImg, vUv-vec2(0.0,d.y)).rgb, LUMA)*0.25;
  float wide = around(vUv, l0);
  float noise = mix(uNoise.x, uNoise.y, person), fine = clamp(core(l0-l1, 0.006 + 1.5*noise), -0.07, 0.07), mid = clamp(core(l0-wide, 0.012 + noise), -0.14, 0.14);

  // --- light
  vec3 lab = toLab(toLin(px.rgb), mix(mix(uWbB, vec3(1.0), 0.75*lamp), uWbS*gainFor(uTinted*mix(0.6 - 0.3*hair, 1.0, skin)*tintAt(s)), person));
  lab.yz -= uCastDir*min(dot(lab.yz, uCastDir), 0.0)*person*(1.0 - smoothstep(0.22, 0.48, lab.x));   // no blue shadows after removing orange light
  float L0 = max(lab.x, 0.004);
  float Ld = max(L0 + uSharp*mix(1.0, 0.55, skin)*fine + uClarity*mix(mix(1.0, 0.45, min(uDrop, 1.0)), mix(1.0, 0.5, skin), person)*mid*(1.0 - 0.8*smoothstep(0.04, 0.13, abs(mid))), 0.0);   // texture, not outlines: no halos
  float form = clamp(3.0*log(L0) + 2.2*log((wide+0.01)/(l0+0.01)) - uBase - marks.a - map.x, -0.9, 0.9);
  float rich = hair*smoothstep(0.07, 0.17, length(lab.yz)/max(L0, 0.05));
  vec2 lit = relight(Ld, person, skin, hair, rich, map, marks, form, max(mid, 0.0));
  float L = lit.x;
  // On the outline of a person every pixel is a mixture of both sides. The mask
  // is a linear function of colour there, so its slope tells what each side
  // looks like: light them separately and mix them again. Without this, dark
  // skin or hair in front of a bright wall gets a thin bright line around it.
  vec4 mk = texture(uPerson, s);
  float share = clamp(dot(mk.rgb, px.rgb) + mk.a, 0.0, 1.0), steep = length(mk.rgb);
  float edge = uHasPerson*smoothstep(0.55, 0.80, steep)*(1.0 - smoothstep(2.6, 4.2, steep))*smoothstep(0.02, 0.10, share)*(1.0 - smoothstep(0.93, 0.99, share))*(1.0 - smoothstep(0.02, 0.12, texture(uTint, s).b));      // only where the two sides differ a lot and the outline is certain
  if(edge > 0.0){
    vec3 dir = mk.rgb/(steep*steep);
    float f = toLab(toLin(clamp(px.rgb + dir*(1.0-share), 0.0, 1.0)), uWbS).x, b = toLab(toLin(clamp(px.rgb - dir*share, 0.0, 1.0)), uWbB).x;
    f = relight(f, 1.0, skin, hair, rich, map, marks, 0.0, 0.0).x; b = relight(b, 0.0, skin, hair, rich, map, marks, 0.0, 0.0).x;
    L = mix(L, pow(share*f*f*f + (1.0-share)*b*b*b, 1.0/3.0), edge);
  }

  // --- colour: exposure keeps saturation, bright light washes it out
  float C = length(lab.yz)*L/L0;
  float h = dot(lab.yz, lab.yz) > 1e-12 ? atan(lab.z, lab.y) : 0.0; if(h < 0.0) h += 6.2831853;      // atan(0, 0) is undefined
  if(max(skin, hair) > 0.01 && h > 3.8) h -= 6.2831853;                             // mauve shadows are just below red
  // Only what has the colour of skin is treated as skin. A bracelet or a blue
  // light on the cheek keeps its colour, and so do lips and a red phone.
  float off = h - uSkinH + uSkinHue, cs = C/max(L, 0.05);
  float tone = skin*(1.0 - smoothstep(0.70, 1.30, abs(off))*smoothstep(0.04, 0.10, cs));
  float lips = smoothstep(0.18, 0.42, -off)*smoothstep(0.03, 0.07, cs);
  float far = abs(uSkinHue) > 0.001 ? clamp(off/uSkinHue, 0.0, 1.0) : 0.0;          // skin already lit by warm light needs less of the shift
  h += uSkinHue*tone*(1.0 - 0.5*lips)*(1.0 - 0.85*far);
  C *= mix(1.0, uSkinSat, tone*(1.0 - 0.8*lips));
  tone *= 1.0 - 0.9*lips;
  float want = uSkinC*max(1.0 - 2.6*(L-0.64)*(L-0.64) - 6.0*pow(max(L-0.72, 0.0), 2.0), 0.3);
  cs = C/max(L, 0.05);
  h -= uStrength*smoothstep(0.22, 0.34, cs)*tone*(h - 0.81);       // skin under orange lamps
  h += 0.10*uStrength*smoothstep(0.76, 0.96, L)*tone;                    // skin highlights turn cream, not pink
  C *= mix(1.0, (0.20 + 0.30*max(cs-0.20, 0.0))/max(cs, 0.20), tone*uStrength);
  // Even out grey shadows and red patches. Teeth, eyes and lips are left alone:
  // much brighter than the skin around them, not in the skin's hue range, or
  // clearly redder than skin.
  float dh = h - uSkinH, warm = smoothstep(-1.1, -0.5, dh)*(1.0 - smoothstep(0.5, 1.0, dh));
  float shade = 1.0 - smoothstep(-1.0, -0.5, map.x);                // a whole area in shadow: no eyes there, but skin that lost its colour
  float evens = uStrength*tone*max(max(smoothstep(0.07, 0.12, cs), shade), warm*(1.0 - smoothstep(0.05, 0.35, form))*smoothstep(0.02, 0.05, cs))*smoothstep(0.12, mix(0.35, 0.24, shade), L);
  h -= evens*dh*max(0.85*(1.0 - smoothstep(0.09, 0.16, cs)), 0.60*(1.0 - smoothstep(1.05, 1.60, C/max(want, 0.01))));
  C = mix(C, want, 0.55*evens);
  // Hair keeps its warmth: shadows of brown hair turn purple without it.
  float brown = uStrength*hair*smoothstep(-1.6, -0.6, h)*(1.0 - smoothstep(1.3, 1.9, h))*smoothstep(0.002, 0.008, C);
  h += 0.7*brown*max(0.80-h, 0.0)*(1.0 - smoothstep(0.05, 0.09, C));
  C *= 1.0 + 0.30*brown*(1.0 - smoothstep(0.03, 0.07, C));
  h -= 0.80*uStrength*hair*clamp(h - 1.08, 0.0, 0.8)*(1.0 - smoothstep(2.2, 2.6, h));      // blonde is golden, not green
  // Black hair, beards and clothes stay black: lifted shadows turn violet.
  C *= 1.0 - 0.65*uStrength*person*band(h < 0.0 ? h + 6.2831853 : h, 5.3, 0.75)*(1.0 - smoothstep(0.16, 0.36, L));
  float back = 1.0-skin;
  float green = band(h, 2.15, 0.50)*back, blue = band(h, 4.40, 0.60)*back;
  h += green*0.12*uDeep;                                       // grass and leaves: deeper, less yellow
  L *= 1.0 - uDeep*(green*0.55 + blue*0.70)*min(C, 0.16);
  C *= 1.0 - uDeep*green*0.12;
  C *= 1.0 + 0.80*blue*(1.0-person)*min(uDrop, 1.6)*uDeep*smoothstep(0.006, 0.025, C)*(1.0 - smoothstep(0.08, 0.18, C));   // an under-exposed sky goes navy, not grey
  C *= uSat*(1.0 + uVib*back*(1.0 - smoothstep(0.02, 0.20, C)));
  C *= 1.0 - mix(0.60, 0.35, skin)*(1.0-0.7*lamp)*uStrength*smoothstep(0.78, 1.0, L);
  C *= 1.0 - 0.55*uStrength*person*back*smoothstep(0.62, 0.82, L)*(1.0 - smoothstep(0.035, 0.075, C/max(L, 0.05)));      // white clothes are white
  C *= 1.0 - 0.45*min(lit.y, 1.0);                                       // gloss is white light

  // --- tone
  float v = mix(uVeil.x, uVeil.y, person)*(1.0 - 0.8*rich), e = min(0.1*v, 0.0008), y = L*L*L - v;
  float t = pow(0.5*(y + sqrt(y*y + 4.0*e*e)), 1.0/3.0);
  t = curve(t + (1.0-mix(uWhite.x, uWhite.y, person))*(1.0-0.8*max(skin, hair))*smoothstep(0.45, 1.0, t), 1.0 + uContrast);
  t = mix(t, t < 0.70 ? t : 0.70 + 0.18*(1.0 - exp(-(t-0.70)/0.18)), skin*uStrength*mix(0.4, 1.0, smoothstep(0.03, 0.08, cs)));   // skin never burns out
  t = mix(t, t < 0.85 ? t : 0.85 + 0.13*(1.0 - exp(-(t-0.85)/0.13)), person*(1.0-skin)*uStrength);   // white clothes keep their folds
  C *= min(t/max(L, 0.02), 1.2);
  C *= 1.0 - 0.8*uStrength*smoothstep(0.93, 1.0, t);
  vec3 q = vec3(t, vec2(cos(h), sin(h))*C);
  q.yz += uWarm*vec2(0.006, 0.030)*smoothstep(0.0, 0.5, t)*(1.0 - 0.6*skin);

  // --- back to RGB, easing chroma in where the colour does not fit the screen
  vec3 rgb = fromLab(q);
  float g = t*t*t;
  vec3 over = (rgb - g);
  vec3 room = mix(vec3(g), vec3(1.0-g), step(0.0, over))/max(abs(over), 1e-5);
  rgb = g + over*min(1.0, min(room.r, min(room.g, room.b)));
  if(uGlow > 0.0){
    vec3 b = texture(uGlowTex, vUv).rgb; b *= b;
    rgb = 1.0 - (1.0-clamp(rgb, 0.0, 1.0))*(1.0 - uGlow*b);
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
