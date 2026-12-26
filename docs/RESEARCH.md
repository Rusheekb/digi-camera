# What makes the "G7X look", and how digi makes it

People do not post what comes out of a Canon PowerShot G7 X. They post a flash photo from it **after an edit**. digi has to do both steps at once, on a photo that usually had no flash at all.

This document says what the look is, why people like it, what the edit does in numbers, and how each finding ended up in the code.

## In short

1. **It is a change of light, not a colour filter.** The person is lit from the front; everything behind them stays as it was or gets darker. Nearly every good example does this, and no colour preset can.
2. **It is neutral.** Whites are white. Colour casts are taken out, not added. The only warm things are skin, lamps and sunsets.
3. **It is clean.** True black, no fade, no grain, no haze, no light leaks. Hair, lashes and fabric are crisp; skin is smooth but not blurred.
4. **Skin glows.** Forehead, cheekbones, nose and shoulders have bright, pale highlights. The base tone keeps its depth.
5. **It is not vintage.** Apps that offer a G7X effect keep it apart from their vintage and film filters.

The version of digi before this one got points 2, 3 and 5 wrong: it tinted the whole picture warm, muted the colours and pulled the highlights down. That is a film look, and it is why the results looked old and orange.

## What this is based on

| Source | Amount |
| --- | --- |
| Images from Instagram, Pinterest and image search | 1,791 collected, 1,495 looked at and sorted: 751 show the look, 158 are before/after comparisons, 139 are recipes or presets |
| TikTok tutorials and app demos | 79 collected, 72 of them usable, 113 before/after pairs cut out of them |
| Reddit posts about the G7 X | 97 |
| YouTube tutorials and reviews, read as transcripts | 7 |
| Photos supplied as the target for this project | 4 |

In 90 of the 113 pairs the photo is the same before and after, so face, body, hair, clothes and background could be compared one by one. Colours are given in OKLab: lightness L from 0 to 1, colour strength C, hue in degrees.

**How far to trust it.** The pairs come from compressed video, so grain and sharpness are only judged roughly. Some tutorials are advertising. Pages marked *(summary)* were only read as search-result summaries. That something is popular *because* of a trait is what people say; it was not proven. None of the collected images are in this repository; they belong to the people who made them.

## Why people love these photos

Counted over the 97 Reddit posts (about half of them say something about the look), with what creators say in videos:

1. **The flash.** The most-named reason, in 16 posts, and people use it in full daylight too: "[the main draw for me and for a lot of my friends is the flash](https://www.youtube.com/watch?v=PSQSV8w8YF0)".
2. **What that flash does to skin.** It "[makes the skin glow rather than white + maintains color in the background](https://www.reddit.com/r/AskPhotography/comments/1f9a3ai/sony_rx100vii_vs_canon_g7x_mark_iii/)". That sentence is close to a specification.
3. **You stand out.** "[Photos that pop and make the subject look amazing do amazing numbers on socials](https://www.youtube.com/watch?v=5kykPMo_Xo4)."
4. **Flash at sunset** with the sky still visible is a signature picture, named in 5 posts.
5. **It looks like quality.** Seven posts ask for crisp, clean or high quality. Eight ask for soft or glowy. digi has a separate `Soft` look for the second group.
6. **It does not look like a phone photo**, which is what [most of the feed is](https://www.youtube.com/watch?v=PSQSV8w8YF0).
7. **Status and habit.** The camera is a known object and its look is a shared code. Some call that [clever marketing](https://www.reddit.com/r/Cameras/comments/1rtukpr/what_is_the_obsession_with_g7x_even_my_fiance/). An app can do nothing about this one.

Seven posts want warmth ("warm golden"), and the only one that uses the word orange [rejects it](https://www.reddit.com/gallery/1rq91d8). One to three of the 97 want something vintage.

Many people believe these photos need no editing. An owner disagrees: "[it just takes normal pictures… These photos have to have heavy presets/editing added to them](https://i.redd.it/ni9y036d7png1.jpeg)".

## Step one: the camera

What people set on a real G7 X, from three detailed tutorials that mostly agree ([1](https://www.youtube.com/watch?v=Esm9x_mPnok), [2](https://www.youtube.com/watch?v=LjszDWk5nGM), [3](https://www.youtube.com/watch?v=FXvwqs1tnWg)):

- Flash on, always.
- Exposure compensation well below zero, often −2. The room is under-exposed on purpose, and the flash alone brings the person up. This is where the dark background comes from.
- Low ISO for a clean file, RAW, automatic brightening (Auto Lighting Optimizer) off.
- White balance on Auto. The orange version of the look comes from setting it to *Flash* and [shifting it toward amber](https://www.tiktok.com/@activeaiah/video/7641404864148425992).

[One creator's screen](https://www.tiktok.com/@activeaiah/video/7664788495889698066) shows what the flash changes. Without it the preview is orange: cheek 233, 154, 96 and wall 186, 111, 74 in RGB. With it the skin is pale and neutral (234, 217, 212) and the wall dark grey (64, 68, 76).

## Step two: the edit

**By hand.** Five complete Lightroom recipes from three authors ([one from a video](https://www.youtube.com/watch?v=cjpEyBoGYGg), [others](https://loumarkspresets.com/blogs/lightroom/canon-g7x-lightroom-edit) *(summary)*) go the same way wherever they give a number: exposure up a little (+0.10 to +0.60), highlights down (−10 to −70), shadows up, blacks down (−10 to −25), orange saturation down (−5 to −29). None adds grain. One owner edits [real G7X files](https://www.tiktok.com/@helenatorresnoche/video/7524852286888152327) with Temperature −5 and −14 to get yellow out.

**In phone apps**, the person and the background are edited separately: skin smoothed and a little richer, the [background darkened](https://www.youtube.com/watch?v=LjszDWk5nGM).

**With one tap.** At least ten apps have a G7X effect. Demos: [Hypic](https://www.tiktok.com/@jaquelinearagonn/video/7686908991062035743), [Meitu](https://www.tiktok.com/@brenda_castroom12/video/7644669698075872530), [EPIK](https://www.tiktok.com/@arianainchima/video/7652556008929119509), [AirBrush](https://www.tiktok.com/@ronjaaslund/video/7646723412089392406), [BeautyPlus](https://www.tiktok.com/@luisummerrr/video/7676841316973792532), [BeautyCam](https://www.tiktok.com/@daniheartschu/video/7663723134398287118), [PrettyUp](https://www.tiktok.com/@zalles_beatriiz/video/7657237691242777876), [Wink](https://www.tiktok.com/@byvivins/video/7632590623815535890), [boothie](https://www.tiktok.com/@bennett.miaa/video/7666982674808048926), [Prequel](https://www.tiktok.com/@prequelapp/video/7387019771918732560). AirBrush, Meitu, PrettyUp and BeautyCam file it under relighting or flash. Hypic and Instagram list vintage and film separately.

### What the edit does, measured

| What | Before → after in the pairs |
| --- | --- |
| Person in dull light or backlit | +0.7 to +2.7 stops, up to +4 for very dark ones |
| Person who is already bright | left alone (within about half a stop) |
| Background | held, or 1 to 3 stops darker. Near things keep more light than far things, as with a real flash |
| White clothes | neutral, L about 0.8. A colour cast on them falls, for example from 15 to 4 or 7 to 3 (Lab) |
| Blacks | the darkest 5% stay black or get blacker, with a handful of exceptions |
| Skin hue | ends at about 39 to 45 degrees, whether it was grey, mauve or orange before |
| Skin colour strength | about 0.07 to 0.11. Too orange goes down, too grey goes up. Highlights have *less* colour than the base tone |
| Detail | hair, lashes and fabric about 20 to 40% crisper; fine skin texture about 30 to 50% softer |
| Grain, fade, vignette, haze | none added |
| Strength people keep | 47 to 80% of full in most demos. A photo that already had flash gets 3 to 5% |

The four target photos of this project fit: faces at L 0.54 to 0.65, colour strength 0.08 to 0.12, hue 36 to 44 degrees; white clothes near neutral at L 0.8.

### What makes it look vintage or orange instead

Measured on the examples that do look that way:

- Warmth over the *whole* picture. One preset sold as "G7X" takes a white top from colour strength 3 to 12.
- Lifted blacks and capped whites. Film presets put the darkest 1% at 13 to 30 of 255 and the brightest at 199 to 236.
- Muted colours with teal skies, grain, blur and bloom. One creator turns Tezza's default grain from 65 to 19, and its blur and bloom to zero.

### What people complain about

Skin that turns [orange](https://www.youtube.com/watch?v=5kykPMo_Xo4) when saturation is raised everywhere. Deep skin that comes out washed out or grey (same video). Masks that spill over the edge of the person. Too much smoothing. Faces that no longer look like the person. [Over-faded presets](https://www.reddit.com/r/Lightroom/comments/1txdajn/looking_for_filmlook_lightroom_presets_that_are/).

## From finding to code

Reading a photo happens in [`js/scene.js`](../js/scene.js), in a background thread, on a copy of 512 pixels. Rendering happens in [`js/shaders.js`](../js/shaders.js) on the graphics chip at full resolution. The numbers of each look are in [`js/looks.js`](../js/looks.js).

| Finding | What digi does | Where |
| --- | --- | --- |
| Person and background are lit separately | A small neural network finds skin, hair, face and clothes. The masks are stored as functions of the photo's own colours, so they follow hair and shoulders closely at any size | `segment.js`, `guidedCoefficients`, `vote` |
| The room is under-exposed, the flash tops the person up | The same sum as in the camera: background gain, flash gain, and more flash where the room light was missing. Calculated so that nothing can clip | `drop`, `flash`, `flat` |
| Dull faces gain a lot, bright ones nothing | A table from lightness before to lightness after, read off the pairs | `FACE_FROM`, `FACE_TO` |
| Black hair and clothes stay black | They get less light the darker they are compared with the skin next to them | `subjectShift` |
| Light falls off with distance | Things next to the person and at the bottom of the frame catch some light; the sky gets none. Lamps and candles keep their brightness | `spill`, `findSky`, `findLamps` |
| Frontal light has a shape | Slightly darker toward the edges of the body, brighter on cheekbones and nose | `round`, `form`, `shine` |
| Whites are neutral, casts go | The colour of the light is estimated once for the room and once for the person. The person gets a neutral flash; the background keeps part of a sunset or of lamp light | `estimateCast`, `wb`, `keepWarm`, `keepCool` |
| Skin ends at one hue, with healthy colour | Hue moves toward 43 degrees, colour strength toward a target that depends on lightness. Lips, eyes, jewellery and a red phone are left out | `skinHue`, `skinSat`, `tan` |
| Clean, crisp files | Noise is measured on plain patches at full size and removed where it is, most of all where a dark face is lifted. Sharpening leaves noise and outlines alone | `noiseOf`, `clean`, `sharp`, `clarity` |
| True black and white | The result is predicted on a sample of the photo to place both ends | `punch`, `blacks` |
| People keep 60 to 80% | `strength` is 0.8 by default. It scales the light itself; blending with the original instead would add haze | `SCALED` |

A look only changes these numbers. `Night` lets the background fall to black, `Sunset` keeps the sky, `Day` is fill flash, `Soft` is for people who want it glowy, and `Clean` is only the edit, for photos that already had flash.

Silhouettes are recognised and left as silhouettes. If the network is unsure where a person ends, the flash fades out there instead of leaving a visible border. digi never changes the shape of anything.

## How close it gets

Compared with what the real apps made of the same photos (up to 63 photos). The number is the distance between the typical colour of each region in OKLab, times 100: 2 is hard to see, 10 is obvious.

| Region | Photo before | digi before this version | digi now |
| --- | --- | --- | --- |
| Face | 15.3 | 13.6 | **8.4** |
| Other skin | 14.2 | 12.6 | **8.2** |
| Clothes | 10.2 | 10.1 | **6.5** |
| Background | 12.1 | 10.6 | **8.8** |
| Skin, colour only | 2.4 | 2.9 | **1.5** |
| Distribution of light and dark | 8.3 | 9.2 | **7.4** |
| Hair | 5.5 | 7.1 | **6.1** |

The old version moved skin colour, tones and hair *away* from the real thing. The new one still leaves hair slightly further from the apps' result than no edit would. The apps also differ from each other, so zero is not possible.

These pairs were also used to set the numbers. The table shows how well digi fits them, not how it does on new photos.

## Skin of every depth

Flash and careless filters wash deep skin out. Two things look alike to a computer: deep skin in good light, and light skin in bad light. The first must not be brightened much, the second must.

digi looks at each face for cues that do not change with exposure: how far the shine stands out from the base tone, how much colour the shine has compared with it, and how colourful the base tone is. Friends in one photo are compared with each other, since they stand in the same light, and each gets their own amount of flash. The weights were fitted to 568 photos.

It is a guess and it is sometimes wrong. On 174 stock portraits sorted by eye, it recognised 26 of 28 people with deep skin and 5 of 9 with brown skin; 21 of the 137 others got noticeably less flash than they should have. Mistakes were allowed to lean that way on purpose. The `Flash` slider corrects them. Strongly coloured light (neon, one orange lamp) is the hardest case. The network itself is also somewhat less exact for the darkest skin, see [model/README.md](../model/README.md).

## What this does not do

- **No real light.** Where a photo is black there is nothing to bring back.
- **No depth.** How far away things are is guessed from where they are in the picture.
- **No cast shadow** on the wall behind the person, which a real flash makes at close range.
- **No background blur** and no change of perspective.
- **No redrawing.** Several of the apps above redraw faces and distant lights with an image model. digi only changes the light and colour of the pixels that are there.

## Sources

Tutorials and posts are linked where they are used. Also read:

- Camera behaviour *(summaries)*: [DPReview](https://www.dpreview.com/reviews/8561317209/canon-powershot-g7x-mark-iii-review/), [TechRadar](https://www.techradar.com/reviews/canon-powershot-g7-x-mark-iii), [PhotographyBlog](https://www.photographyblog.com/reviews/canon_powershot_g7_x_mark_iii_review), [Photo Review](https://www.photoreview.com.au/reviews/compact-fixed-lens-cameras/canon-powershot-g7-x-mark-iii/), [RTINGS](https://www.rtings.com/camera/reviews/canon/powershot-g7-x-mark-iii), [MPB](https://www.mpb.com/en-us/content/kit-guides/review-canon-g7-x-iii-compact-zoom-camera), [Canon's specifications](https://www.canon.co.uk/cameras/powershot-g7-x-mark-iii/specifications/)
- Flash settings *(summaries)*: [Debbie Photos](https://www.debbiephotos.com/canon-g7-x-mark-ii-settings-for-flash-photos/), [Lemon8, best settings](https://www.lemon8-app.com/experience/best-settings-for-canon-g7x-digital-camera?region=us), [Lemon8, sunset](https://www.lemon8-app.com/experience/how-to-optimize-canon-g7x-for-beautiful-sunset-photography?region=us)
- What owners say: [a review](https://www.youtube.com/watch?v=hkH_qssL-MI), [G7X next to other cameras](https://www.reddit.com/gallery/1yp4eva), [why a Sony does not do this](https://www.reddit.com/r/AskPhotography/comments/1rvqr74/how_can_i_get_that_typical_canon_g7x_tiktok_look/), ["the crispiness and the way the colors look"](https://www.reddit.com/r/Cameras/comments/1gu9jxo/i_have_the_canon_eos_5d_camera_is_there_a_way_to/), [flash at sunset](https://www.reddit.com/r/Cameras/comments/1sbe2o0/iphone_17_pro_or_canon_g7x_mark_iii/)
- Real G7X files edited on a phone: [Facetune](https://www.tiktok.com/@beacalista/video/7514490297292836101), [Tezza, Facetune and AirBrush](https://www.tiktok.com/@holl_ward/video/7636472249175805191)
