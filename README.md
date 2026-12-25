# digi

A camera and photo converter for the look everyone posts from the Canon PowerShot G7 X: dense, slightly underexposed colour, warm light, bronzed glowing skin, highlights that stay soft instead of blowing out, and a flash that lets the background fall away.

- **Camera** — a live viewfinder that already shows the finished look. Flash, focal length (24/35/50/85mm), aspect ratio and an optional date stamp, like the back of a compact.
- **Convert** — pick photos you already have and restyle them. Seven looks, thirteen adjustments, hold-to-compare, tap the subject to aim the flash, save one or all at full resolution.
- **Roll** — everything you shoot or convert, stored on the device.

Everything runs in the browser on your device (WebGL 2). Photos are never uploaded. It installs to the home screen and works offline.

Why it looks the way it does — and how each trait of the real camera maps to a step in the renderer — is written up in [docs/RESEARCH.md](docs/RESEARCH.md).

## Run it

No build step and no dependencies.

```bash
npm start
```

Then open http://localhost:5173. Cameras only work on `https://` or `localhost`, so to use it on a phone, host the folder somewhere with https. It is a plain static site, so GitHub Pages works as-is: **Settings → Pages → Deploy from a branch → pick the branch, folder `/ (root)`**.

On a phone, use the browser's *Add to Home Screen* to install it.

## Looks

| Look | What it is |
| --- | --- |
| Flash | Warm flash on the subject while the background drops away. Works at night and as fill flash in daylight |
| Sun | Hard sunlight and deep shadows, highlights held well below white |
| Coast | Daylight: bronzed skin, teal water, deep sky |
| Golden | Golden hour: amber light, matte olive shadows |
| Dream | Soft and glowing, pinker skin |
| Night | No flash: warm, grainy, glowing lights |
| Y2K | Cooler, harder, clipped: the early-digital variant |

All of them are plain parameter sets in [`js/looks.js`](js/looks.js); add your own there.

## How it works

One WebGL 2 engine ([`js/engine.js`](js/engine.js), shaders in [`js/shaders.js`](js/shaders.js)) renders both the live preview and the full-resolution export, so they match:

1. **Skin smoothing** — an edge-preserving blur limited to skin tones.
2. **Scene light** — a tiny blurred copy of the frame tells the shader how bright each region and the subject are.
3. **Flash** — the subject is exposed to a fixed brightness while the rest drops and stays warm. In daylight it becomes fill flash: the subject holds, the background goes down.
4. **Halation** — bright areas bleed a soft warm glow.
5. **Lens** — softness, light sharpening, corner falloff and a trace of fringing.
6. **Colour** — in OKLab: skin pulled to one rich red-orange tan with glossy highlights, blues toward teal, greens toward olive, yellows toward orange.
7. **Tone** — underexposed, an S-curve, and highlights pulled below white rather than clipped; optional matte blacks and a cream/olive split tone.
8. **Sensor** — fine luminance grain and a little chroma speckle in the shadows.

## Limits worth knowing

- **Flash is simulated from a single image.** There is no depth map, so the falloff is centred on the point you tap (or the largest face, where the browser can detect one) rather than following true distance. For real light, the camera also fires the screen (front camera) or the phone's LED (rear camera, where the browser allows it).
- **Still resolution depends on the browser.** Android Chrome can take a full-resolution still; iOS Safari only exposes video frames, so photos there are about 2–3 MP. Zoom is a digital crop.
- **Converted photos carry no EXIF** and are capped at 4096 px on the long edge.
- It is an interpretation of a look, tuned against measurements of reference photos in the style — not a measured profile of the camera.

## Test

```bash
npm test
```

Boots the app in headless Chromium with a fake camera, takes photos, converts one, and checks the roll. Needs [Playwright](https://playwright.dev) (`npm install`, then `npx playwright install chromium`). Screenshots land in `tests/out/`.

---

digi is an independent project. It is not affiliated with or endorsed by Canon; "Canon", "PowerShot" and "G7 X" are trademarks of Canon Inc., used here only to describe the style being referenced.
