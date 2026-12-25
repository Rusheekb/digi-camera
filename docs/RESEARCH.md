# What makes the "G7X look"

Research notes behind digi's renderer. The goal was to pin down why photos from the Canon PowerShot G7 X (mostly the Mark II and Mark III) are so liked on TikTok and Instagram, and to separate what the camera does from what people do to the files afterwards.

**How much to trust this.** There is no authoritative technical breakdown of the look. The sources are camera reviews, Canon's own support pages, creator settings guides and editing recipes, plus four reference photos in the target style that were measured directly (next section). Where a point comes from a source it is linked; where it is my own reasoning from how cameras work, it says so. Where the written sources and the reference photos disagree, the renderer follows the photos.

## What the reference photos measure

Four photos in the edited style people post (a sunlit café, a flash portrait against stone at dusk, a fill-flash portrait under a heavy sky, a beach lunch) were sampled for tone and colour. Colour is given in OKLab (L lightness, C chroma, h hue in degrees).

| Trait | Measurement | Consequence for the renderer |
| --- | --- | --- |
| Underexposed | Median brightness 10–42% in three of four; mean 19–42% | Looks default to about a quarter to half a stop under |
| Highlights held below white | Brightest 0.5% of pixels sits at 83–91% in three of four; a white dress reads 78% | Highlights are pulled down (`hiCut`), not clipped |
| Strong warm cast | Highlights average cream, e.g. (0.78, 0.73, 0.61); the dusk flash shot is amber throughout | Warm white balance plus a split tone that takes blue out of highlights |
| Bronzed, saturated skin | Hue 36–46°, chroma 0.09–0.12, lightness 0.49–0.70 (ordinary phone skin measured 39–55° at chroma about 0.06) | Skin is pulled to about 41° and enriched toward chroma 0.11 (`bronze`), with glossy highlights (`sheen`) |
| Muted teal blues | Sea 218°, sky 245° at chroma 0.06 | Blues lean slightly teal and are desaturated |
| Olive greens | Grass 115°, dark | Greens shift toward yellow and lose saturation |
| Blacks | True black in three; lifted to about 8% with an olive tint in one | Matte blacks are optional (`fade`), used in `Golden` and `Dream` |
| Flash in daylight | Subject bright against a darkened sky | Flash acts as fill in daylight: subject held, background lowered |

The most important correction from these measurements: the written sources describe highlights that clip, and an earlier version of the renderer did that. The photos people actually post are the reverse — darker, with highlights kept soft and well under white. Only the `Y2K` look still clips.

## The short version

The look is the opposite of a phone photo. A phone evens everything out: HDR lifts the shadows, holds the highlights, sharpens every pore and keeps the background as bright as the subject. A G7X flash shot does none of that. One small hard light hits the subject, the background drops into warm darkness, skin goes smooth, bronzed and glossy, highlights stay soft, and the colour is warm and dense because the whole frame sits a little underexposed. It reads as a moment that happened, lit like a party snapshot from 2008, at a quality a phone flash cannot reach.

Five things produce it, in rough order of importance.

## 1. Direct flash

This is the centre of the look. A pop-up flash sits right next to the lens, so the light is frontal and hard.

- **The background falls away.** Light from a small flash drops with the square of distance, so a subject at one metre is far brighter than a wall at four. The camera exposes for the subject, and the room goes dim. *(Physics, my reasoning. MPB's review describes the result as "direct flash, shiny faces, bold contrast and an unfiltered feel" with an early-2000s character.)*
- **Skin looks smoothed.** Frontal light fills pores and fine lines because it casts no shadows into them, and slightly hot exposure flattens what texture is left. One writer who tested the camera put it simply: the flash "blurs your skin".
- **Mixed colour.** The flash is close to daylight-neutral, while indoor ambient light is warm. The subject comes out clean and the background stays amber. *(My reasoning.)*
- **Creators turn the flash down a little.** Guides suggest flash on with flash exposure compensation around −1/3, or −2/3 for mirror selfies, shot at the wide end. Canon's spec sheet gives the flash range as 50 cm – 7 m at wide angle.

*In digi:* the `Flash` look and the flash switch. A blurred copy of the frame measures how bright the subject under the flash point already is; the subject is then exposed to a fixed level, while everything away from it drops to about half. The whole frame stays warm, as in the reference photos. In daylight it works as fill flash: the subject holds its exposure and the background is lowered. Skin smoothing is a separate edge-preserving blur restricted to skin tones.

## 2. No HDR: a short tonal range with real contrast

A one-inch sensor producing a single-exposure JPEG has much less dynamic range than a phone's multi-frame HDR. Reviewers list this as the camera's weakness: Tom's Guide notes its "few image-quality shortcomings revolve around dynamic range", with skies blowing out while a face stays well exposed. For this look it is a feature: shadows go properly dark and the picture has a shape. In the unedited file the highlights clip; in the edited photos people post they are pulled back down.

People then push it further in editing. One widely shared recipe raises contrast and whites and deliberately lets bright skin and flash reflections clip "like an early sensor" (Contrast +30, Highlights +20, Shadows −20, Whites +25, Blacks −20).

*In digi:* a "de-HDR" step re-darkens large shadow areas that a phone lifted, then an S-curve. Following the reference photos rather than this recipe, highlights are then pulled below white instead of being clipped; `Y2K` is the one look that keeps the clipped rendering.

## 3. Canon colour, set warm

- **Skin.** Reviews consistently praise skin rendering. Canon's default JPEG colour is commonly described as shifting reds and yellows toward orange, which pulls varied skin hues toward one consistent tone, and nudging blues toward cyan. These are enthusiast analyses, not Canon documentation.
- **Settings people use.** The popular recipe is Portrait picture style (Canon describes it as giving clear skin tone with slightly more sharpness), white balance on Cloudy for warmth, and exposure compensation dialled down for "denser colours". Aperture priority at f/1.8, ISO 125–400, 4:3 aspect ratio.
- **Consumer cameras saturate.** Imaging Resource notes that most consumer cameras render colour more saturated than life because people prefer it.

*In digi:* colour is adjusted in OKLab. Hues in the skin range are compressed toward a single red-orange tan and enriched, yellows lean orange, blues lean teal and are muted, greens go olive. White balance sits warm with a touch of magenta.

## 4. The lens wide open

The 24–100mm equivalent f/1.8–2.8 lens is not clinically sharp at full aperture. MPB describes wide-open images as "a bit soft and glowy, with some vignetting"; RTINGS notes significant light falloff toward the edges. That softness, plus genuine optical background blur from the larger sensor, is a large part of why the files feel gentle next to a phone's hard sharpening.

*In digi:* a small softness blend, halation (highlights above a threshold are blurred and added back, slightly warm), corner falloff, a trace of chromatic fringing, and only mild sharpening. Optical background blur is **not** simulated — it needs depth information a single photo does not have, and faking it badly looks worse than leaving it out.

## 5. Clean files, light edits

The look is not heavy film emulation. One preset maker is explicit that the G7X look has a clean natural texture and needs no added grain. Edits that circulate are small and push in one direction — brighter, warmer, more colourful:

| Recipe | Values |
| --- | --- |
| iPhone-style (Lemon8) | Exposure 10, Brilliance 40, Highlights −37, Shadows 10, Saturation 33, Vibrance 50, Tint 5, Sharpness 21, Vignette −13 |
| Y2K digicam (Lightroom) | Exposure +0.2, Contrast +30, Highlights +20, Shadows −20, Whites +25, Blacks −20, Temp −8 to −15, Tint toward green, Vibrance −10, Saturation +5, Texture +15, Clarity +10 |

The two recipes disagree on temperature, which is why digi ships both a warm family (`Flash`, `Sun`, `Coast`, `Golden`, `Dream`, `Night`) and a cool, harder `Y2K` look.

*In digi:* grain is low by default (and higher only in `Night`, where a real camera would be at high ISO). The date stamp is off by default: it belongs to older digicams more than to the G7X, but people ask for it.

## From finding to parameter

| Finding | Renderer step | Parameters in `js/looks.js` |
| --- | --- | --- |
| Subject lit, background dark | Flash relight | `flash`, `ambient`, `flashPow`, `flashFill`, `flashR` |
| Flash smooths skin | Skin-masked bilateral blur | `skin` |
| Warm flash, warm room | Per-region white balance | `temp`, `tint`, `flashNeutral`, `flashCool` |
| No HDR, muted highlights | De-HDR, S-curve, highlight pull-down | `dehdr`, `contrast`, `hiCut`, `blacks`, `fade` |
| Bronzed glossy skin | Skin hue and chroma target, sheen | `bronze`, `sheen` |
| Teal blues, olive greens, cream highlights | OKLab hue adjustments, split tone | `canon`, `sat`, `vib`, `split` |
| Soft, glowy wide open | Softness blend, halation | `soft`, `bloom`, `bloomThr` |
| Edge falloff | Vignette, fringing | `vig`, `ca` |
| Clean texture | Low grain | `grain` |
| Underexpose for dense colour | Exposure | `ev` |

## What this does not capture

- **True flash geometry.** Real falloff follows distance; digi's follows a point on the image.
- **Optical depth of field.**
- **Exact Canon colour.** The hue adjustments follow published descriptions, not a measured profile.
- **Motion.** Flash freezes a subject while a slow shutter smears the background lights; nothing here simulates that.

## Sources

- [MPB — Canon G7 X Mark III review](https://www.mpb.com/en-us/content/kit-guides/review-canon-g7-x-iii-compact-zoom-camera)
- [RTINGS — Canon PowerShot G7 X Mark III review](https://www.rtings.com/camera/reviews/canon/powershot-g7-x-mark-iii)
- [Canon — PowerShot G7 X Mark III specifications](https://www.canon.co.uk/cameras/powershot-g7-x-mark-iii/specifications/)
- [Canon — Using Picture Style effectively (G7 X Mark II)](https://asia.canon/en/support/8202883400)
- [Canon — Setting up your camera for TikTok](https://canon.com.au/get-inspired/setting-up-your-camera-for-tiktok)
- [Tom's Guide — Canon G7 X review](https://www.tomsguide.com/us/canon-g7-x-camera,review-2423.html)
- [Imaging Resource — Canon G7 X image quality](https://imaging-resource.com/PRODS/canon-g7x/canon-g7xA5.HTM)
- [AOL — I tested the viral Canon PowerShot G7 X](https://www.aol.com/lifestyle/tested-viral-canon-powershot-g7-175100985.html)
- [Fstoppers — Is the Canon G7 X Mark III making film cameras obsolete (again)?](https://fstoppers.com/originals/canon-g7-x-mark-iii-making-film-cameras-obsolete-again-654214)
- [Gridfiti — Best Canon G7X settings](https://gridfiti.com/best-canon-g7x-settings)
- [Layers of Beauty — Canon G7X settings for Instagram](https://layersofbeauty.com/canon-g7x-settings-for-instagram/)
- [Ted's Cameras — Canon G7X settings](https://www.teds.com.au/blogs/product-guides/canon-g7x-settings)
- [Lou Marks Presets — How to get the Canon G7X look in Lightroom](https://loumarkspresets.com/blogs/lightroom/canon-g7x-lightroom-edit)
- [Brilliant Presets — Y2K photo edit](https://brilliantpresets.com/blog/y2k-photo-edit/)
- [Lemon8 — Canon G7X Lightroom settings](https://www.lemon8-app.com/@mirandaapleaase/7355217869556482565?region=us)
- [PhotographyTalk — Canon color science](https://www.photographytalk.com/canon-color-science-does-it-live-up)
- [Gray Porter — G7X Mark III vs iPhone](https://www.grayporter.com/guides/g7x-mark-iii-vs-iphone)

These were read as search-result summaries; the pages themselves could not be opened from the build environment, so quoted settings should be checked against the originals before being relied on.
