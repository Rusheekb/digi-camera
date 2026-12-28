# What makes the "G7X look", and how digi makes it

People do not post what comes out of a Canon PowerShot G7 X. They post a flash photo from it **after an edit**. digi has to do both steps at once, on a photo that usually had no flash at all.

This document says what the look is, why people like it, what the edit does in numbers, and how each finding ended up in the code.

## In short

1. **It is a change of light, not a colour filter.** The person is lit from the front, face and body alike; everything behind them stays as it was or gets darker. Nearly every good example does this, and no colour preset can.
2. **It is neutral.** Whites are white. Colour casts are taken out, not added. The only warm things are skin, lamps and sunsets.
3. **It is clean.** True black, no fade, no grain, no haze, no light leaks. Hair, lashes and fabric are crisp; skin is smooth but not blurred.
4. **Skin glows.** Forehead, cheekbones, nose and shoulders have small, pale highlights. The tone between them stays rich: golden or brown, never grey and never orange.
5. **It is not vintage.** Apps that offer a G7X effect keep it apart from their vintage and film filters.

The first versions of digi got points 2, 3 and 5 wrong: they tinted the whole picture warm, muted the colours and pulled the highlights down. That is a film look, and it is why the results looked old and orange.

## What this is based on

| Source | Amount |
| --- | --- |
| Images from Instagram, Pinterest and image search | 1,791 collected, 1,495 looked at and sorted: 751 show the look, 158 are before/after comparisons, 139 are recipes or presets |
| TikTok tutorials and app demos | 79 collected, 72 of them usable, 113 before/after pairs cut out of them |
| Reddit posts about the G7 X | 97 |
| YouTube tutorials and reviews, read as transcripts | 7 |
| Photos supplied as the target for this project | 4 |
| Finished photos measured region by region | 402 with flash (141 indoors, 129 at night, 99 at sunset, 33 by day), 349 without |
| Faces sorted by eye into light, medium, tan and deep skin | 701: 554 from finished photos, 147 from stock photos |

In 90 of the 113 pairs the photo is the same before and after, so face, body, hair, clothes and background could be compared one by one.

**The numbers in this document.** Brightness changes are given in stops, as on a camera: one stop more is twice the light, one stop less is half. Colours are given in OKLab, a way of writing colours that follows what the eye sees: lightness L from 0 (black) to 1 (white), colour strength C from 0 (grey) to about 0.3 (very strong), and hue as an angle: about 30 degrees is red, 45 the orange of skin, 110 yellow, 260 blue.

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
| White clothes | neutral, L about 0.8. A colour cast on them falls, for example from 15 to 4 or from 7 to 3 (colour strength in Lab, an older system whose numbers are roughly a hundred times larger) |
| Blacks | the darkest 5% stay black or get blacker, with a handful of exceptions |
| Skin hue | ends at about 39 to 45 degrees, whether it was grey, mauve or orange before |
| Skin colour strength | about 0.07 to 0.11. Too orange goes down, too grey goes up. Highlights have *less* colour than the base tone |
| Detail | hair, lashes and fabric about 20 to 40% crisper; fine skin texture about 30 to 50% softer |
| Grain, fade, vignette, haze | none added |
| Strength people keep | 47 to 80% of full in most demos. A photo that already had flash gets 3 to 5% |

### What finished photos look like, measured

The pairs show what the edit changes. The finished flash photos show where it should end up.

| What | In finished flash photos |
| --- | --- |
| Brightness of the face (L) | light skin 0.73, medium 0.67, tan 0.63, deep 0.56 |
| Colour of the face | strength 0.07 for light skin, 0.09 to 0.10 for the others. Hue 43 to 47 degrees for everyone |
| Highlights on the face | the brightest 5% are 0.10 above the usual tone, the brightest 1% 0.14 above. They have about 80% of its colour |
| Lips | a quarter more colour than the skin and 17 degrees redder |
| Background (L) | night 0.15, indoors 0.26, sunset 0.52, day 0.59 |
| Background with distance | half a stop darker right beside the person, about one and a half stops far away |

The four target photos of this project fit: faces at L 0.54 to 0.65, colour strength 0.08 to 0.12, hue 36 to 44 degrees; white clothes near neutral at L 0.8.

### What makes it look vintage or orange instead

Measured on the examples that do look that way:

- Warmth over the *whole* picture. One preset sold as "G7X" takes a white top from colour strength 3 to 12 (in Lab again).
- Lifted blacks and capped whites. Film presets put the darkest 1% at 13 to 30 of 255 and the brightest at 199 to 236.
- Muted colours with teal skies, grain, blur and bloom. One creator turns Tezza's default grain from 65 to 19, and its blur and bloom to zero.

### What people complain about

Skin that turns [orange](https://www.youtube.com/watch?v=5kykPMo_Xo4) when saturation is raised everywhere. Deep skin that comes out washed out or grey (same video). Masks that spill over the edge of the person. Too much smoothing. Faces that no longer look like the person. [Over-faded presets](https://www.reddit.com/r/Lightroom/comments/1txdajn/looking_for_filmlook_lightroom_presets_that_are/).

## From finding to code

Reading a photo happens in a background thread. [`js/segment.js`](../js/segment.js) and [`js/faces.js`](../js/faces.js) find people and faces on a copy of at most 1024 pixels on the long edge, [`js/scene.js`](../js/scene.js) works out light and colour on one of at most 512. Only the noise is measured on the full photo, in [`js/engine.js`](../js/engine.js). Rendering happens in [`js/shaders.js`](../js/shaders.js) on the graphics chip at full resolution. The numbers of each look are in [`js/looks.js`](../js/looks.js).

**Light**

| Finding | What digi does | Where |
| --- | --- | --- |
| Person and background are lit separately | A small neural network finds hair, skin, face and clothes; small people and faces get a second, closer look. Its rough outline is turned into a rule such as "in this spot, pixels of this colour belong to the person". The rule is applied to the full-size photo, so the outline follows hair and shoulders closely at any size | `segment.js`, `guidedCoefficients`, `vote`, `mend` |
| The room is under-exposed, the flash tops the person up | The same as in the camera: less light behind, more light in front. The calculation can never push a bright area to pure white or a dark one to pure black. A table gives the brightness the background gets from the one it had, taken from finished photos: one for rooms and night, one for outdoors by day and at sunset. Light walls stay light | `drop`, `flash`, `BACK_IN`, `BACK_OUT` |
| Dull faces gain a lot, bright ones nothing | A table from the brightness a face has to the one it gets, for light, tan and deep skin | `FACE_FROM`, `FAIR_TO`, `FACE_TO`, `DEEP_TO` |
| The light comes from the front | 478 points are placed on each face, and 468 of them give its shape. digi works out where the light in the photo comes from and replaces part of it with light from the camera. Neck, chest and arms are brought closer to the level of the face, by at most three quarters of the difference | `shapeOf`, `relightFace`, `mould`, `even` |
| Small, pale highlights | They go where the face points at the camera, and to bumps that already shine. The brightest places on the skin, and only those, get less colour than the skin around them: a pale patch in the shade looks grey. On arms and shoulders they are weaker, on deep skin stronger | `shine` |
| Black hair and clothes stay black | The darker something is compared with the skin next to it, the less light it gets. Brown, red and blonde hair gets more, blonde hair in the shade as well | `subjectShift`, `takes`, `blond` |
| Flash fades with distance | Things next to the person and at the bottom of the frame keep some of the light. Lamps and candles keep their brightness | `spill`, `findLamps` |
| The sky must not be darkened like a wall | A clear day sky gets a deeper and richer blue. In one with clouds only what is really blue gets that: clouds and haze stay as bright and as white as they were, or the sky would look like bad weather. An evening sky gets richer. A burnt-out sky stays white. Where a sky slowly gets darker toward the corners it is followed to the end, so that it has no visible border. A person who is only an outline against it stays one | `findSky`, `learnSky`, `clear`, `airy`, `dusk`, `silhouette` |

**Colour**

| Finding | What digi does | Where |
| --- | --- | --- |
| Whites are neutral, casts go | The colour of the light is worked out once for the room and once for the person, who gets a neutral flash. The background keeps part of a sunset or of lamp light | `estimateCast`, `wb`, `keepWarm`, `keepCool` |
| A dim room in lamplight is brown, not orange | Where its walls are very strongly orange, that colour is reduced to a moderate one. The lamps keep theirs. If skin is orange and even white things are yellowish, more of the lamp's colour is taken out of the whole room | `mellow` |
| Skin has one hue and a healthy strength of colour | Both move toward what finished photos have at this brightness. Too much colour goes almost completely, since that is what looks orange. Shoulders, arms and legs are a little richer and more golden than the face, as in the finished photos. Lips, eyes, painted nails, marks painted on a face, jewellery and a red phone are left out | `TONE_H`, `TONE_C`, `skinHue`, `skinSat`, `tan` |
| Fresh lips | They keep their own hue and get a little more colour, unless there is lipstick on them | `FS_GRADE` |
| Clear colours, not loud ones | Blue skies and greens get deeper; how much colour can be added to anything is limited. Leaves stay green. A colour the screen cannot show at its new brightness gives way a little in brightness and in strength, so red and blue clothes stay red and blue | `deep`, `vib`, end of `FS_GRADE` |

**Finish**

| Finding | What digi does | Where |
| --- | --- | --- |
| Clean, crisp files | Noise is measured at full size on 48 small patches spread over the photo and up to 16 on skin; the quietest ones count. It is removed by that amount, once for the person and once for the rest, most of all where a dark face is lifted. Leaves and cloth are not taken for noise. Skin is smoothed, and bright dots on it, from pores or sweat, are toned down; freckles, jewellery and the light in the eyes stay. Sharpening leaves noise and outlines alone | `noiseOf`, `clean`, `smooth`, `sharp`, `clarity` |
| True black and white | digi first calculates the result for a small sample of the pixels and then sets the darkest tone to black and the brightest to white | `punch`, `veil` |
| People keep 47 to 80% of the effect, mostly | `strength` is 0.8 by default. It scales the light itself; blending with the original instead would add haze | `SCALED` |

The network also says what kind of place this is: indoors, night, golden hour or daylight. That decides how dark the background may get and whether warm light is a fault or the point of the photo.

A look only changes these numbers. `Night` lets the background fall to black, `Sunset` keeps the sky, `Day` is fill flash, `Soft` is for people who want it glowy, and `Clean` is only the edit, for photos that already had flash.

If digi is unsure where a person ends, the flash fades out there instead of leaving a visible border (`looseBorders`). It never changes the shape of anything.

### The second look

These rules know where a person is, but not what shape they have. That gives clean pictures with too little flash in them. A real flash follows the curve of a cheek and fades with distance, and that is what the pictures of the real apps had and digi's did not. When judges who did not know which picture was whose put an app's picture first, their reasons were nearly always these: the face, chest and hands are clearly the brightest skin, the light on the body has no patches, there is soft gloss, white clothes are really white, and the room is darker.

So a moment after the first edit is on the screen, digi looks at the photo again. A fourth network ([`js/shape.js`](../js/shape.js), [model/README.md](../model/README.md)) says for every part of the picture which way it faces, how far away it is, what is person or sky, and how much light it lacks compared with a photo in good light from the front. It learned the last one from photos that had such light and were made bad on purpose. From this a second edit is worked out on a copy of 512 pixels:

| Finding | What digi does | Where |
| --- | --- | --- |
| The old light has to go before a new one comes | On skin it can be seen, since skin has nearly the same colour all over. Elsewhere it is estimated from the direction things face. Most of it is taken out, muscles and collarbones stay | `fitLight`, `light` in `light.js` |
| A flash is brightest where a surface faces it, and fades with distance | That is calculated from the shape. What is twice as far away as the face gets about a quarter of the light | `light`, `reach` |
| The present light goes down on the person, the flash comes on top | Skin gets one colour from the face to the hands, white clothes become white, and coloured light behind the person stays as a hint | `relight.js`, `FS_RELIGHT` |

This edit is much stronger than the first one, and wrong more often: a network this small misses a finger or a phone in a hand now and then. On its own it lost to the first edit. So the first edit stays, and gets from the second only what it lacks ([`js/blend.js`](../js/blend.js)):

- **More light, never less, on people**, and none on what is bright already. Hair gets a quarter of it and coloured clothes half, so black hair stays black. Only blonde hair in the dark is lit like the skin next to it, because a flash does that.
- **The light on skin is spread anew** (`mould`), the way a flash next to the lens would spread it. Where the two edits make a place brighter or darker than the skin around it, about a third of that stays. On top comes a share of the light that the network says is missing, a little for places that look into the lens, and a little less at the outline of the body. Then part of the old light goes, small bright patches first. How far the brightest and the darkest skin lie apart follows the pictures of the apps. A shadow with a hard edge is treated as one piece, or a line would be left where it ends. Nothing gets brighter as a whole by this.
- **A face keeps its features.** Even light alone makes a face look flat. Eyes, brows and lips stay at least as dark against the skin as in the photo, half as much again in the dark. The fine shades of a face in the dark, which the added light had washed out, come back. Eyebrows are lit like the skin around them, eyes and teeth are nearly neutral.
- **Skin half way between the two colours**, but never much richer than in the first edit, and never orange. Pale skin in good light stays pale. Shoulders, arms, chest and legs end a little darker and richer than the face. In the pictures of the apps that is what looks tanned, and it lets the face stand out.
- **Clean black and white**: white clothes lose a colour cast, black ones what little colour they have.
- **Hair with colour**: dark hair loses the grey veil that extra light puts on it, but keeps what is brown in it. In the pictures of the apps, black hair is never a neutral black but a very dark, warm brown, and pale blonde hair is richer than in the photo. Hair that has enough colour gets no more: it would turn orange.
- **Depth**: behind people in good light it gets darker where the second edit is darker. Skies stay as in the first edit, but the network knows better where there is sky, also between palm leaves, and the first edit goes by that from then on. A place that is bright all over steps back a little. Behind people in the dark it stays about as bright as it was: that is what the apps do, and it was one of the clearest differences to them. `Night` and the slider for the background still darken it.
- **What lies behind somebody stays behind**: the gap between an arm and the body stays dark, and the line that a light from behind draws around skin goes.

All of this is smoothed inside each area and never across an outline, so a mistake of the network leaves no mark.

Three more steps follow:

- **No border that the photo does not have** ([`js/calm.js`](../js/calm.js)). Every step of the edit from one pixel to the next is compared with the step the photo makes there. Steps that are larger shrink, and the light is put together again from the smaller ones ([Pérez, Gangnet and Blake 2003](https://doi.org/10.1145/882262.882269) describe the method). This also removes marks of the first edit, like a blot on a wall or a line across a forehead.
- **Gloss** ([`js/shine.js`](../js/shine.js)): small, soft highlights on the forehead, the ridge of the nose, the cheekbones and the chin, only where the face looks into the flash. On shoulders, arms and legs they are broader and weaker. They fade out gently. An earlier version had made patches with a hard edge on some foreheads.
- **Clean outlines** (`outlined` in `shaders.js`): a pixel on the edge of a person has a bit of both sides in it. The photo tells how much, and the pixel gets the same share of what the two sides have become. It cannot be brighter, darker or more colourful than both of them. Without this, a dark person in front of a bright sky gets a pale or orange line around them.

If this network has not arrived yet, or the download failed, the first edit is shown and saved as before.

## How close it gets

### Measured

Compared with what the real apps made of the same photos (up to 63 photos). The number is the distance between the typical colour of each region in OKLab, times 100: 2 is hard to see, 10 is obvious.

"The orange version" is digi before this rework, described under [In short](#in-short).

| Region | Photo before | The orange version | Before the second look | With it, first version | digi now |
| --- | --- | --- | --- | --- | --- |
| Face | 15.3 | 13.6 | 7.2 | 6.4 | **6.3** |
| Other skin | 14.2 | 12.6 | 7.5 | 6.3 | **6.3** |
| Clothes | 10.2 | 10.1 | 6.2 | 5.5 | **5.5** |
| Background | 12.1 | 10.6 | 7.6 | 7.4 | **7.4** |
| Skin, colour only | 2.4 | 2.9 | 1.5 | 1.3 | **1.3** |
| Distribution of light and dark | 8.3 | 9.2 | 6.6 | 6.4 | **6.1** |
| Hair | 5.5 | 7.1 | 5.2 | 4.3 | **4.1** |

Typical colours say nothing about where on a face the light is. Measured that way (how much brighter or darker than the rest of the face each spot is, in percent, on average) the photos differ from the pictures of the apps by 6.5, the first version with the second look by 5.8, and digi now by 5.3.

The orange version moved skin colour, tones and hair *away* from the real thing. The apps also differ from each other, so zero is not possible. These pairs were also used to set the numbers: the table shows how well digi fits them, not how it does on new photos.

### Judged blind

Numbers only say how close the typical colours are. So after each round of work the pictures were also laid side by side without names, in shuffled order, and compared by AI models that were not told which was which. They are not people, and their points are opinions. They show which version is better, not how good a photo is.

| Round | Photos | Compared | Result |
| --- | --- | --- | --- |
| 1 | 26 | orange version and rework | rework preferred on 25, by both judges |
| 2 | 26 | orange version and rework | rework preferred on 25, by both judges. Quality 3.0 → 7.0 of 10 |
| 3 | 26, not used before | orange version and rework | rework preferred on all 26, by both judges. Quality 3.2 → 7.1, likeness to the example photos 2.8 → 6.4. On a scale from 0 to 3: orange 2.6 → 0.3, vintage 2.3 → 0.1 |
| 4 | 40 | two states of the rework | a draw |
| 5 | 40 | two states of the rework | newer one better on 17, worse on 2, the same on 21 |
| 6 | 40 random snapshots, not used before | orange version and two states of the rework | both states above the orange version on all 40, by both judges. Quality 3.4 → 6.9. The two states looked the same on 37 and 38 |
| 7 | 40 random snapshots, not used before | two states of the rework | newer one better on 10 and 14, worse on 2 and 3, the same on 28 and 23. Quality 6.0 → 6.5 |
| 8 | 40 photos the apps have edited, 64 stock photos | digi without the second look, and the second edit alone | the second edit lost: 4 to 13, with the app's picture first on the other 23, and 25 to 39 on the stock photos. Since then only parts of it are used |
| 9 | 32 stock photos, not used before | digi without and with the second look | better with it on 20 |
| 10 | 100 sheets in five sittings, 56 different photos the apps have edited | digi without the second look, five states of digi with it, and the app's picture | first place: app 65, with it 25, without it 10. In the last three sittings (60 sheets) it was better with it on 37. Quality there: app 7.1, with it 6.2, without it 6.1 |
| 11 | 56 sheets in three sittings, 30 different photos the apps have edited | digi after round 10, three states of the new light on skin, and the app's picture | first place: app 42, new 7, before 7. The first two states were no better than digi before (18 of 38 sheets). The last one, digi now, was better on 15 of 18. Quality there: app 7.6, now 5.9, before 5.6 |

The snapshots of rounds 6 and 7 come from a public collection of everyday photos ([Open Images](https://storage.googleapis.com/openimages/web/index.html)): blurry, crowded, badly lit. In round 7 the newer state was called better than the untouched photo on 37 and 36 of 40.

**Next to the real apps** digi still usually comes second. In the last sitting its picture was put before the app's on 4 of 10 photos with decent light, and on none of the 8 with people in the dark or against the sun. The reasons given there are nearly always these: the whole face lit evenly, with no trace of the old light; sharp eyes, lashes and lips; small wet highlights exactly on cheekbones and shoulders; no pale line around an arm. From the pictures, the apps redraw people with an image model. That can invent what the photo does not show: the shape of a muscle, single shiny strands of hair, an eye that was in the dark. digi changes the light of the pixels that are there, on the phone. On average, brightness, colour, contrast and gloss of skin are now the same as in the pictures of the apps. What is missing is the invented part.

Skies were changed after that sitting: the judge had called the sky duller than the app's on 2 of the 18 photos. Pale parts of a day sky had become darker (by 5 of 100) and a third more colourful than in the photo, so that thin clouds looked grey-blue. Now both stay about the same, as they do in the pictures of the apps, and the blue parts get deeper.

The comparison is also harder for digi than real use is. The photos before the edit come from posts that show both versions, so they are small, recompressed screenshots, with faces of 36 to 180 pixels. The apps had the original. In a dark photo of that kind there is little left of an eye.

Each has its own weakness. On a scale from 0 to 3, the judge of the last sitting gave the apps 0.9 for orange and digi 0.7, but digi 1.3 for looking artificial and the apps 0.7.

**What still goes wrong.** A judge who only looked for faults found one that an ordinary user would notice on 22 of the 40 snapshots of round 7, and called 7 of the 40 results bad. Some of those faults are fixed since, among them torn patches of light on people out of focus and face paint that made hair and leaves pink. These remain:

- The outline of a person is sometimes wrong: flowers next to a face are lit like hair, a small hand is missed and stays dark.
- A face under a hat stays rather dark. A face with the sun behind it can stay milky.
- Two lamps of different colours on one face cannot be fully sorted out. A strongly coloured lamp very close to a face can be taken for face paint, and then its colour stays.
- Gold face paint is taken for skin in yellow light, orange nail polish turns skin-coloured, and a painted mark can fade when the whole photo is very orange.
- People who are nearly black in front of a sunset get light, but look flat and matte, sometimes with a thin pale line around them.
- Hard light that was there before gets softer and does not go away: sun in the eye sockets, a red lamp on the chest, a shadow across a white top.
- Photos that are already bright and clean change only a little. That is on purpose, but it is less of a transformation than people may expect.
- What is blurry stays blurry. On small photos of people in the dark, eyes and lips look soft once they are lit.
- Clothes in the dark can lose their colour: a brown shirt may turn nearly black. White clothes that look strongly yellow in the photo can stay cream.
- Trousers can be taken for bare legs, and then they get the colour of skin. White and pale beige ones are recognised as cloth by now (it happened on 1 of 294 test photos), stronger beige is too close to skin.
- A face with deep skin in deep shade can come out too light and a little grey. There digi cannot tell for certain how deep the skin is: a lighter face in the same shade looks nearly the same.

## Skin of every depth

Flash and careless filters wash deep skin out. Two things look alike to a computer: deep skin in good light, and light skin in bad light. The first must not be brightened much, the second must.

digi looks at each face for signs that do not change with exposure: how far the teeth and the shine stand out from the skin, how dark the brows and pupils are against it, how the lips differ from it in brightness and colour, how reddish the whites of the eyes look, and how colourful the skin is for its brightness. Signs that cannot be seen, like teeth in a closed mouth, do not count. Friends in one photo are compared with each other, since they stand in the same light, and each gets their own amount of flash. The weights were fitted to 701 faces, each of them also in four other kinds of light. One of the signs is an older score, for shine and colour, that was fitted to 568 photos.

It is a guess and it is sometimes wrong. On 147 stock portraits sorted by eye it recognised 27 of 30 people with deep skin, and took 7 of the 117 others for it, 4 of those with brown skin. All of these portraits were also used for the fit, so expect less on new photos. In a test with faces left out of the fit, it put a deep and a lighter skin tone in the right order in 94 to 97 of 100 cases. The `Flash` slider corrects mistakes. Strongly coloured light (neon, one orange lamp) is the hardest case. The network itself is also somewhat less exact for the darkest skin, see [model/README.md](../model/README.md).

## What this does not do

- **No real light.** Where a photo is black there is nothing to bring back.
- **Only a rough idea of shape and depth.** The network sees a photo as 160 x 160 places. A hand next to a phone or a finger can be missed.
- **No cast shadow** on the wall behind the person, which a real flash makes at close range.
- **No background blur** and no change of perspective.
- **No redrawing.** Several of the apps above redraw faces and distant lights with an image model. digi only changes the light and colour of the pixels that are there.

## Sources

Tutorials and posts are linked where they are used. Also read:

- Camera behaviour *(summaries)*: [DPReview](https://www.dpreview.com/reviews/8561317209/canon-powershot-g7x-mark-iii-review/), [TechRadar](https://www.techradar.com/reviews/canon-powershot-g7-x-mark-iii), [PhotographyBlog](https://www.photographyblog.com/reviews/canon_powershot_g7_x_mark_iii_review), [Photo Review](https://www.photoreview.com.au/reviews/compact-fixed-lens-cameras/canon-powershot-g7-x-mark-iii/), [RTINGS](https://www.rtings.com/camera/reviews/canon/powershot-g7-x-mark-iii), [MPB](https://www.mpb.com/en-us/content/kit-guides/review-canon-g7-x-iii-compact-zoom-camera), [Canon's specifications](https://www.canon.co.uk/cameras/powershot-g7-x-mark-iii/specifications/)
- Flash settings *(summaries)*: [Debbie Photos](https://www.debbiephotos.com/canon-g7-x-mark-ii-settings-for-flash-photos/), [Lemon8, best settings](https://www.lemon8-app.com/experience/best-settings-for-canon-g7x-digital-camera?region=us), [Lemon8, sunset](https://www.lemon8-app.com/experience/how-to-optimize-canon-g7x-for-beautiful-sunset-photography?region=us)
- What owners say: [a review](https://www.youtube.com/watch?v=hkH_qssL-MI), [G7X next to other cameras](https://www.reddit.com/gallery/1yp4eva), [why a Sony does not do this](https://www.reddit.com/r/AskPhotography/comments/1rvqr74/how_can_i_get_that_typical_canon_g7x_tiktok_look/), ["the crispiness and the way the colors look"](https://www.reddit.com/r/Cameras/comments/1gu9jxo/i_have_the_canon_eos_5d_camera_is_there_a_way_to/), [flash at sunset](https://www.reddit.com/r/Cameras/comments/1sbe2o0/iphone_17_pro_or_canon_g7x_mark_iii/)
- Light from a shape: [DAViD](https://arxiv.org/abs/2507.15365) and [Depth Anything 3](https://arxiv.org/abs/2511.10647), the two networks digi's own one learned from, and [MobileNetV4](https://arxiv.org/abs/2404.10518), which it is built on
- Real G7X files edited on a phone: [Facetune](https://www.tiktok.com/@beacalista/video/7514490297292836101), [Tezza, Facetune and AirBrush](https://www.tiktok.com/@holl_ward/video/7636472249175805191)
