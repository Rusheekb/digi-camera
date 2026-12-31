# digi

What everyone posts from a Canon PowerShot G7 X is two steps: a photo from a good compact camera, then an edit. digi does the edit in one tap, on photos you take now or already have.

It looks at the light in each photo and gives it what it lacks. A face in the dark or with the sun behind it gets more light, but never more than looks real. In good light only colours and contrast change. So no two photos get the same edit, and the result should look like the same moment, taken with a better camera.

Colour casts go, whites are white, blacks are black, skin has the colour of skin, and nothing gets a vintage tint. It works with and without people in the photo.

- **Camera**: a live viewfinder that already shows the light and colours of the finished photo. Flash, focal length (24/35/50/85mm), aspect ratio and an optional date stamp, like the back of a compact.
- **Convert**: pick photos you already have. Six looks, thirteen sliders, hold to compare, tap what needs light (a pet, a drink), save one photo or a whole batch at full resolution (up to 4096 px). A line on the picture says for a moment what this photo got.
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

**Updates.** When you publish a change, people who already have the app get it by themselves. It is fetched in the background as a whole and used from the next start. If it arrives within the first minute and nothing has been tapped yet, the app restarts itself with it at once. Two things to remember when you change files:

- A new file the app needs goes into the list `SHELL` in [`sw.js`](sw.js).
- A changed network needs its new size in `FILES` in [`js/segment.js`](js/segment.js). If the size stays the same, give the network cache a new name instead (the same one for `CACHE` in `js/segment.js` and `MODEL` in `sw.js`), or people keep the old file.

## Looks

| Look | Use it for |
| --- | --- |
| G7X | Almost everything. Each photo gets the light it lacks, clean colours and contrast |
| Night | Parties, streets, bars. More light on you, the background falls into the dark |
| Sunset | Golden hour and dusk. The light stays warm, the sky gets richer |
| Day | Daylight and travel. Brighter and fresher, with clear colours |
| Soft | Close-ups. Glowing skin, gentle contrast, a little bloom |
| Clean | Photos that have good light or a flash already. Colours and contrast, no extra light on people |

`Strength` turns the whole edit up or down. `Light` is the light on people: 100 is as much as they need, more looks like a flash, 0 adds none. `Background` is how far everything behind them steps back. `Warmth` and `Grain` start at zero, for anyone who does want them.

All looks are plain sets of numbers in [`js/looks.js`](js/looks.js). Add your own there.

## How it works

1. **Read** ([`js/scene.js`](js/scene.js), in a background thread): one small neural network finds the people, their skin, hair and clothes, and whether the photo was taken indoors, at night, at golden hour or in daylight. Two more ([`js/faces.js`](js/faces.js)) find each face, its eyes and its lips. From that and the photo itself, digi works out the colour of the light, how bright each face is, and where the sky and the lamps are.
2. **Decide** ([`js/edit.js`](js/edit.js)): what does this photo lack? More light for the people, more light for everything, another white balance, more contrast, or nothing much. This is the heart of the app, and it is short.
3. **Clean** ([`js/engine.js`](js/engine.js), [`js/shaders.js`](js/shaders.js)): noise is measured on the full-size photo and removed by that amount. Skin is smoothed only a little, so that pores and freckles stay; glittering pores and small dark dots are toned down, edges are left alone.
4. **Light**: only the broad light of the picture is changed. The shading of a face, the side the sun comes from and all fine detail stay as they are. What the whole picture lacks, everything gets; only the rest goes to the people alone. On outlines, both sides are worked out separately and mixed again, so that nobody gets a halo.
5. **Colour**: one white balance for the whole picture, so nobody looks pasted in. Skin keeps its own colour, and only what the light or the camera made too orange, too pink or too grey goes back. Where sun and shade meet on one face, each side is only changed as much as it needs. Lips stay red, vivid clothes keep their colour, leaves get a little less yellow and skies a little deeper.
6. **Finish**: true black and white where they are missing, some sharpness, less of it on skin and never as a line along an outline.

Steps 3 to 6 run on the graphics chip (WebGL 2) at full resolution. The viewfinder works on a smaller picture, reads the scene more roughly and leaves out the cleaning, so that it keeps up.

The networks and the engine that runs them are in [`model/`](model/README.md): where they come from, their licence, how exact and how fast they are. They find faces. They do not recognise anyone.

## Limits worth knowing

- **The light is calculated, not real.** Where a photo is black, nothing can be brought back. For real light, the camera also flashes the screen (front camera) or the phone's LED (rear camera, where the browser allows it).
- **It needs a fairly recent browser** to find people: Chrome 91, Firefox 114, Safari 16.4 or newer. Somewhat older ones (from about Chrome 89, Firefox 89 and Safari 15) still get the colour edit, without light on people. Before that the app does not run. The tests only run in Chromium; it has not been tried on a real phone, in Safari or in Firefox.
- **It guesses how deep someone's skin is** so that it does not wash it out, and it can guess wrong. `Light` corrects it.
- **Still resolution depends on the browser.** Android Chrome can take a full-resolution still. iOS Safari before 18.4 only gives video frames, about 2 to 3 MP; newer versions can take a still as well. The `HQ` button opens the phone's own camera app instead and converts that photo. Zoom is a digital crop.
- **Converted photos carry no EXIF** and are capped at 4096 px on the long edge.

## Test

```bash
npm test
```

Needs [Playwright](https://playwright.dev) (`npm install`, then `npx playwright install chromium`) and takes about five minutes. It runs five scripts, which also work on their own with `node tests/<name>.mjs`:

- `scene`: how photos are read, without a browser
- `edit`: what photos get in different light: none added in good light, some against the sun, a lot in the dark, never a jump between them, deep skin stays deep. Without a browser
- `render`: pictures whose result is known in advance: no change at strength 0, no steps in skies, no blots, no dark dots, no line around people, the shading of a face stays, a red dress stays red, painted nails stay red, the sunny side of a face does not turn yellow, the same picture at any size
- `smoke`: the whole app with a fake camera: take photos, convert some, save. Screenshots land in `tests/out/`
- `robust`: what goes wrong on real phones: lost connection, full storage, a camera that is taken away, half an update. `node tests/robust.mjs 1/3` runs the first of three parts, so that they can run side by side

---

digi is an independent project. It is not affiliated with or endorsed by Canon; "Canon", "PowerShot" and "G7 X" are trademarks of Canon Inc., used here only to describe the style being referenced. The three networks that find people and faces are from Google's MediaPipe, under the Apache License 2.0. See [model/README.md](model/README.md).
