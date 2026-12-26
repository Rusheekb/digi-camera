# digi

The photo everyone posts from a Canon PowerShot G7 X is two steps: a flash shot, then an edit. digi does both in one tap, on photos you take now or already have.

It lights the person like a flash would, takes the background a step darker, removes colour casts and gives skin a clean, natural glow. Whites stay white, blacks stay black, and nothing gets a vintage tint.

It works best on photos with people in them. Food, pets and places get the edit without the flash.

- **Camera**: a live viewfinder that already shows the finished look. Flash, focal length (24/35/50/85mm), aspect ratio and an optional date stamp, like the back of a compact.
- **Convert**: pick photos you already have. Six looks, thirteen sliders, hold to compare, tap something to put the flash on it, save one or all at full resolution.
- **Roll**: everything you shoot or convert, stored on the device.

Everything runs in the browser on your device. Photos are never uploaded and nothing is reported anywhere. The first visit downloads 6 MB that find people and faces. After that it works offline, and it installs to the home screen.

What the look is, why people love it, and how that became code: [docs/RESEARCH.md](docs/RESEARCH.md).

## Run it

No build step and no dependencies.

```bash
npm start
```

Then open http://localhost:5173. Cameras only work on `https://` or `localhost`, so to use it on a phone, host the folder somewhere with https. It is a plain static site, so GitHub Pages works as-is: **Settings → Pages → Deploy from a branch → pick the branch, folder `/ (root)`**.

On a phone, use the browser's *Add to Home Screen* to install it.

**Updates.** When you publish a change, people who already have the app get it by themselves. It is fetched in the background as a whole and used from the next start. Two things to remember when you change files: a new file the app needs goes into the list `SHELL` in [`sw.js`](sw.js), and a changed network needs its new size in `FILES` in [`js/segment.js`](js/segment.js).

## Looks

| Look | Use it for |
| --- | --- |
| G7X | Almost everything. Clean flash on you, everything else a step darker |
| Night | Parties, streets, bars. Hard flash, the background falls to black |
| Sunset | Golden hour and dusk. Flash on you, the sky keeps its colour |
| Day | Daylight. Fill flash, bright and crisp, clear colours |
| Soft | Glowing skin, gentle contrast, a little bloom |
| Clean | Photos that were already taken with flash. Only the edit |

`Strength` turns the whole edit up or down. `Flash` is the light on the person and `Background` is everything behind them; those two change a photo the most. `Warmth` and `Grain` start at zero, for anyone who does want them.

All looks are plain sets of numbers in [`js/looks.js`](js/looks.js). Add your own there.

## How it works

1. **Read** ([`js/scene.js`](js/scene.js), in a background thread): one small neural network finds the people, their skin, hair and clothes, and whether the photo was taken indoors, at night, at golden hour or in daylight. Two more ([`js/faces.js`](js/faces.js)) find each face and its shape. From that and the photo itself, digi works out the colour of the light, how bright each face is, where the sky and the lamps are, and how noisy the file is.
2. **Clean** ([`js/shaders.js`](js/shaders.js)): noise is removed where it was measured, skin is smoothed, edges are left alone.
3. **Light**: the background is under-exposed and the person topped up with flash, the way the camera does it. Dull faces gain a lot, bright ones hardly change. On a face the light follows its shape, so forehead, nose and cheekbones catch it.
4. **Colour**: white balance for the person and the room separately, natural skin, fresh lips, deeper skies and greens.
5. **Finish**: true black and white, contrast, sharpening.

Steps 2 to 5 run on the graphics chip (WebGL 2) at full resolution. The viewfinder uses the same steps on a smaller picture.

The networks and the engine that runs them are in [`model/`](model/README.md): where they come from, their licence, how exact and how fast they are. They find faces. They do not recognise anyone.

## Limits worth knowing

- **The light is calculated, not real.** Where a photo is black, nothing can be brought back. For real light, the camera also flashes the screen (front camera) or the phone's LED (rear camera, where the browser allows it).
- **It needs a fairly recent browser** to find people: Chrome 91, Firefox 114, Safari 16.4 or newer. Older ones still get the colour edit, without the flash. The tests only run in Chromium.
- **It guesses how deep someone's skin is** so that it does not wash it out, and it can guess wrong. `Flash` corrects it.
- **Still resolution depends on the browser.** Android Chrome can take a full-resolution still. iOS Safari only gives video frames, about 2 to 3 MP. The `HQ` button opens the phone's own camera app instead and converts that photo. Zoom is a digital crop.
- **Converted photos carry no EXIF** and are capped at 4096 px on the long edge.

## Test

```bash
npm test
```

Needs [Playwright](https://playwright.dev) (`npm install`, then `npx playwright install chromium`) and takes about four minutes. It runs four scripts, which also work on their own with `node tests/<name>.mjs`:

- `scene`: how photos are read and what is planned for them, without a browser
- `render`: pictures whose result is known in advance: no change at strength 0, no steps in skies, no blots, no dark dots
- `smoke`: the whole app with a fake camera: take photos, convert some, save. Screenshots land in `tests/out/`
- `robust`: what goes wrong on real phones: lost connection, full storage, a camera that is taken away, half an update

---

digi is an independent project. It is not affiliated with or endorsed by Canon; "Canon", "PowerShot" and "G7 X" are trademarks of Canon Inc., used here only to describe the style being referenced. The three networks that find people and faces are from Google's MediaPipe, under the Apache License 2.0, see [model/README.md](model/README.md).
