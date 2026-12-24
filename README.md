# digi

A camera and photo converter for the look everyone posts from the Canon PowerShot G7 X: direct flash, glowing skin, warm colour, soft f/1.8 highlights, and a background that falls away into the dark.

- **Camera** — a live viewfinder that already shows the finished look. Flash, focal length (24/35/50/85mm), aspect ratio and an optional date stamp, like the back of a compact.
- **Convert** — pick photos you already have and restyle them. Seven looks, ten adjustments, hold-to-compare, tap the subject to aim the flash, save one or all at full resolution.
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
| Flash | The signature shot: direct flash on the subject, dim warm background, smoothed bright skin |
| Portrait | Warm daylight, Portrait picture style, slight underexposure |
| Golden | Sunset: a third of a stop under for dense colour, amber glow |
| Dream | Wide-open softness and bloom, pinker skin |
| Night | No flash: high-ISO grain, glowing lights |
| Y2K | Cooler, harder, clipped: the early-digital variant |
| Standard | Clean camera colour without the flash |

All of them are plain parameter sets in [`js/looks.js`](js/looks.js); add your own there.

## How it works

One WebGL 2 engine ([`js/engine.js`](js/engine.js), shaders in [`js/shaders.js`](js/shaders.js)) renders both the live preview and the full-resolution export, so they match:

1. **Skin** — an edge-preserving blur limited to skin tones (what direct flash does to pores).
2. **Scene light** — a tiny blurred copy of the frame tells the shader how bright each region and the subject are.
3. **Flash** — the subject is exposed to a fixed brightness and neutral colour while the rest drops and stays warm; it backs off automatically in daylight, where a flash is only fill.
4. **Halation** — clipped highlights bleed a soft warm glow.
5. **Lens** — a little softness, in-camera sharpening, corner falloff and a trace of fringing.
6. **Colour** — in OKLab: skin hues pulled together, reds and yellows toward orange, blues toward cyan, greens calmed.
7. **Tone** — a short shoulder that lets highlights clip, an S-curve, real blacks. The opposite of phone HDR.
8. **Sensor** — fine luminance grain and a little chroma speckle in the shadows.

## Limits worth knowing

- **Flash is simulated from a single image.** There is no depth map, so the falloff is centred on the point you tap (or the largest face, where the browser can detect one) rather than following true distance. For real light, the camera also fires the screen (front camera) or the phone's LED (rear camera, where the browser allows it).
- **Still resolution depends on the browser.** Android Chrome can take a full-resolution still; iOS Safari only exposes video frames, so photos there are about 2–3 MP. Zoom is a digital crop.
- **Converted photos carry no EXIF** and are capped at 4096 px on the long edge.
- It is an interpretation of a look, tuned by eye against descriptions and settings guides — not a measured profile of the camera.

## Test

```bash
npm test
```

Boots the app in headless Chromium with a fake camera, takes photos, converts one, and checks the roll. Needs [Playwright](https://playwright.dev) (`npm install`, then `npx playwright install chromium`). Screenshots land in `tests/out/`.

---

digi is an independent project. It is not affiliated with or endorsed by Canon; "Canon", "PowerShot" and "G7 X" are trademarks of Canon Inc., used here only to describe the style being referenced.
