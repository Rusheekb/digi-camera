# What makes the "G7X look", and how digi makes it

People do not post what comes out of a Canon PowerShot G7 X. They post a photo from it **after an edit**. digi has to bring any photo to the same place, whatever light it was taken in.

This document says what the look is, why people like it, what the edit does in numbers, and how each finding ended up in the code.

## In short

1. **It is about light, and the light depends on the place.** In the dark the person is lit from the front and the background is dark. By day, at a window and at sunset, the pictures people love keep the light that was there: hard sun stays hard, a face in the shade stays a little darker than one in the sun.
2. **It is neutral.** Whites are white. Colour casts are taken out, not added. The only warm things are skin, lamps and sunsets.
3. **It is clean.** True black, no fade, no grain, no haze, no light leaks. Hair, lashes and fabric are crisp; skin is smooth but not blurred.
4. **Skin looks like skin.** Rich and clear, golden or brown, never grey and never orange, with the shading the face had.
5. **It is not vintage.** Apps that offer a G7X effect keep it apart from their vintage and film filters.

digi got this wrong twice. The first versions tinted the whole picture warm, muted the colours and pulled the highlights down. That is a film look, and the results looked old and orange. The next ones were neutral and clean, but they put the light of a flash on nearly every person, by day as well, and darkened everything behind them. Users said that this light ruined their photos rather than helping them. [They were right](#why-light-that-is-added-looks-fake).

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

### The light in pictures people love

The same pictures, sorted by the light they were taken in. Only those that look neither vintage nor orange and are of good quality. The three numbers are the lightness L that a quarter, half and three quarters of them stay below.

| Light | Pictures | Face | Behind the person |
| --- | --- | --- | --- |
| Day, sun | 49 | 0.53, 0.59, 0.66 | 0.47, 0.55, 0.65 |
| Day, shade or cloud | 33 | 0.51, 0.59, 0.68 | 0.50, 0.60, 0.67 |
| Day, with flash | 28 | 0.62, 0.68, 0.76 | 0.36, 0.47, 0.55 |
| Room, no flash | 28 | 0.51, 0.63, 0.67 | 0.35, 0.53, 0.65 |
| Room, with flash | 98 | 0.62, 0.68, 0.75 | 0.20, 0.32, 0.49 |
| Night, with flash | 96 | 0.61, 0.69, 0.74 | 0.10, 0.13, 0.20 |
| Sunset, no flash | 15 | 0.42, 0.54, 0.58 | 0.52, 0.65, 0.73 |
| Sunset, with flash | 89 | 0.56, 0.62, 0.68 | 0.36, 0.49, 0.64 |

So there is no one brightness that a face should have, and no one darkness for what is behind it. What all of these pictures share is something else: their darkest 1% is close to black, their brightest close to white, colours are clear, and nobody looks as if the light on them came from another picture.

### Why light that is added looks fake

Before the present edit was built, five AI judges compared four versions of 60 photos without knowing which was which: the untouched photo, digi with its calculated flash, and two drafts of a new edit. They put **the untouched photo before digi's flash version on 39 of 60**. Asked how real the light on people looked, from 1 to 5, they gave the photo 3.3, the flash version 2.7 and the draft that was then built 3.9. The words they used for the flash version were "lit separately", "pasted in" and "the background darkened". For the draft they said "the same moment, shot with a better camera". What makes the difference:

- **Every face was brought to the same brightness**, also one that was in good light already.
- **The shading of the face was replaced.** The light came from the left in the picture and from the front on the face.
- **People got a white balance of their own**, and so they had another colour than the place they stood in.
- **The background got darker by day too**, so that people looked cut out.
- **Every outline is a risk.** The more the two sides differ, the more a small mistake there shows.

The present edit avoids all five: it does less, it does it to everything in the picture where that is possible, and it leaves the shading of the photo alone.

### What makes it look vintage or orange instead

Measured on the examples that do look that way:

- Warmth over the *whole* picture. One preset sold as "G7X" takes a white top from colour strength 3 to 12 (in Lab again).
- Lifted blacks and capped whites. Film presets put the darkest 1% at 13 to 30 of 255 and the brightest at 199 to 236.
- Muted colours with teal skies, grain, blur and bloom. One creator turns Tezza's default grain from 65 to 19, and its blur and bloom to zero.

### What people complain about

Skin that turns [orange](https://www.youtube.com/watch?v=5kykPMo_Xo4) when saturation is raised everywhere. Deep skin that comes out washed out or grey (same video). Masks that spill over the edge of the person. Too much smoothing. Faces that no longer look like the person. [Over-faded presets](https://www.reddit.com/r/Lightroom/comments/1txdajn/looking_for_filmlook_lightroom_presets_that_are/).

## From finding to code

Reading a photo happens in a background thread. [`js/segment.js`](../js/segment.js) and [`js/faces.js`](../js/faces.js) find people and faces on a copy of at most 1024 pixels on the long edge, [`js/scene.js`](../js/scene.js) works out light and colour on one of at most 512. Only the noise is measured on the full photo, in [`js/engine.js`](../js/engine.js). [`js/edit.js`](../js/edit.js) decides what this photo gets. Rendering happens in [`js/shaders.js`](../js/shaders.js) on the graphics chip at full resolution. The numbers of each look are in [`js/looks.js`](../js/looks.js).

### What a photo gets

`plan()` in `edit.js` is the heart of digi. It asks what the photo lacks, and a photo that lacks nothing gets next to nothing. Light is changed in a unit in which no amount of light can burn anything out and no lack of it turns anything black (the logarithm of y / (1 − y), where y is the linear brightness). One such unit is about one and a half stops in the dark and less and less towards white.

| Question | Answer | Name in the code |
| --- | --- | --- |
| How bright should this face be? | By day and in rooms about 0.62, for deep skin up to 0.095 less, for fair skin up to 0.05 more. In the dark about 0.71, as from a flash. At sunset 0.07 less. The face goes 80% of the way to the edge of that range, 90% in the dark. One that is brighter already comes back by 45% of what is too much | `usual`, `faceTo` |
| How much light still looks real? | About two stops. In the blind test, moderate light scored 4.0 to 4.2 of 5 points for looking real, and the four photos with the most light 3.3 and less. So beyond 0.6 units light grows more and more slowly, up to 1.25 units, or 1.6 in the dark, and up to 30% less in evening sun. Someone almost in the dark stays darker than under a real flash | `soft` |
| Would something burn out? | Then it gets less. The brightest face in a group, the lit side of a face under a lamp and white clothes all set a limit. White clothes also show how much light there is: next to them, a dark face is dark skin and stays so | `lift`, `share` |
| Someone from behind, or almost black in front of a window? | A back is not a face: it gets 60% of the light. Where next to nothing was recorded, more light would mostly show noise, so the limit is lower | `scene.bare`, `kept` |
| Is only the person dark, or everything? | What the picture as a whole lacks, everything gets. Only the rest goes to the people alone. With light from behind, a part of their light also goes to everything else | `all`, `people` |
| Friends in different light? | Each of them gets the difference to the others at their own face | `needs`, `less` |
| Does the background step back? | A little where it is dark anyway, and by day only if it is so bright that it blinds | `step`, `glare`, `drop` |
| What colour is the light? | One white balance for the whole picture. Of the yellow of a lamp about half to three quarters go. At sunset most of it stays. By day as well: there most of the yellow is sun and leaves, and photos without it look grey. Blue shade goes by about 60% | `estimateCast`, `take` |
| Black, white, contrast? | Haze goes, white comes up to white, and contrast is added only as far as it is missing | `veil`, `white`, `flat` |
| Is everything around orange or red? | Evening sun in a room or a bar in red light: there the light is the point of the photo. People get less light than elsewhere, the white balance goes by the place and not by their skin, and most of the colour stays on them | `mood` |
| Is it a black and white photo, or lit by a coloured lamp? | Then no colours are added, and skin keeps the colour of that lamp | `mono`, `neon`, `far` |

A small line on the picture says in words what it was, for example "Light from behind: more light on the face" (`told`).

Whenever two rules meet, the change between them is gradual. The tests go through faces of every brightness in front of backgrounds of every brightness, and nowhere may the edit jump.

### How the light is changed

- **Only the broad light.** The photo is split into a smooth layer, which holds the light, and everything finer. The smooth layer follows edges (a guided filter, `baseOf`). It alone decides how much a place gets. So the pores, the hair and the shading of a face stay as they are, and nothing gets a glow around it.
- **Black hair and clothes stay black**, white cloth keeps its folds, and the sky is out of reach of any light on people (`keep`, `white`, `sky`).
- **In the dark, the light comes from the front**: the shadows of a face are filled a little (`fill`). By day they are not.
- **Clean outlines.** A pixel on the edge of a person has a bit of both sides in it. The colours next to it tell how much of each. Both sides are lit separately and mixed again in the same shares. Without this, a dark person in front of a bright sky gets a pale line around them (`edge` in `lit`).
- **Where both sides look alike**, such as a white shirt in front of a white wall, the outline follows the colour around it and not each pixel. There, single pixels are mostly noise, and the edge would look frayed (`alike`).
- **If digi is unsure where a person ends**, more of the light goes to the whole picture, or fades out there, instead of leaving a visible border (`doubt`, `looseBorders`).

Where people are comes from a small neural network that finds hair, skin, face and clothes; small people and faces get a second, closer look. Its rough outline is turned into a rule such as "in this spot, pixels of this colour belong to the person", and the rule is applied to the full-size photo. So the outline follows hair and shoulders closely at any size (`guidedCoefficients`, `vote`, `mend`).

### Colour and finish

| Finding | What digi does | Where |
| --- | --- | --- |
| Skin comes in many colours, from rosy to golden | What lies within the range of natural skin is how this person looks, and stays: about 42 to 54 degrees in hue, and a colour strength of up to 0.13 of the brightness, a little less for fair skin, more for deep skin and in golden light. What lies outside comes from the light or the camera. It goes back to the edge of that range, except for the last 1 to 3 degrees. Only so much may change, so people under a red or a blue lamp stay red or blue. What differs from the usual colour goes along with it: red cheeks stay redder, white make-up and a white beard stay white. Pale skin gets more colour, but not more blotches. Lips, eyes, painted nails, a red nose, face paint and jewellery are left out. If the points of a blurred face say "lips" where nothing is redder than the skin, there are none | `from`, `to`, `rosy`, `rich`, `pale`, `turn`, `paint` |
| Two lights can meet on one face | Say the sun on one side and blue shade on the other. Each part of the skin is turned only as far as it has to be: the shade gets warmer, and the sunny side, which has the right colour already, keeps it. The same rule protects a face above a long grey beard. The beard counts as skin and pulls the usual colour towards grey | `apart`, `there` |
| More light on a colour makes it richer | It gets richer by as much, except where it is nearly black: there it is noise | `r` in `FS_GRADE` |
| What is grey stays grey | White cloth, walls and black hair get no tint from the white balance, and what is burnt out can only get paler. Under a lamp, what has just the colour of the light that is left there, like a wall or a shirt, gets a little whiter. A pink wall, blond hair and the paper of an old photo have a colour of their own and keep it | `plain`, `rest` |
| Clear colours, not loud ones | By day, leaves get a little less yellow and pale skies a little deeper and less violet. Evening skies keep their colours. All of this only behind people. A colour the screen cannot show at its new brightness gives way in brightness first, so red and blue clothes stay red and blue | `green`, `blue`, `onScreen` |
| Clean, crisp files | Noise is measured at full size on 48 small patches spread over the photo and up to 16 on skin; the quietest ones count. It is removed by that amount, once for the person and once for the rest, most of all where a dark face is lifted. Leaves and cloth are not taken for noise. Skin is smoothed only a little: pores and freckles stay, and in a noisy photo about half of its fine texture, less where a dark face is lifted. Bright dots from pores or sweat are toned down; jewellery and the light in the eyes stay. Sharpening leaves noise alone and never makes anything brighter or darker than what is right beside it, and local contrast stays away from strong edges. So no lines appear along outlines | `noiseOf`, `clean`, `smooth`, `sharp`, `clarity` |
| People keep 47 to 80% of the effect, mostly | `strength` is 0.8 by default, and the numbers above are made for that. It scales every part of the edit; blending with the original instead would add haze | `USUAL` |

The network also says what kind of place this is: indoors, night, golden hour or daylight. That decides what a face in it usually looks like, and whether warm light is a fault or the point of the photo.

**Where the range for skin comes from.** It was set by eye on several hundred photos and then moved to what won in the blind tests below. It contains the skin colour that people liked best in [a study at the University of Leeds](https://etheses.whiterose.ac.uk/2090) *(summary)*, about 45 degrees and 0.11 to 0.13 of the brightness in the units used here.

A look only changes these numbers. `Night` adds more light than people need and lets the background fall into the dark, `Sunset` keeps evening light and makes the sky richer, `Day` is brighter and fresher, `Soft` is for people who want it glowy, and `Clean` adds no light to people at all.

### What was tried and dropped

The version before this one had a fourth network that read the shape of people and rooms, worked out a flash from it, spread the light on skin anew and painted highlights on cheekbones. In blind comparisons it was better than the version before it, but the untouched photo was better still on 52 of 85 photos. That question had been asked only once, before the flash was added. Without it digi downloads 6 MB instead of 11 at the first visit.

**Less colour in the skin.** To get rid of the last orange faces, two versions held the colour of skin back more firmly, above all where the app adds light. While it was being built, that looked more natural. The judges saw it the other way round: on 45 photos in which it made the most difference, the more colourful version came first in 33 of 45 comparisons. Without the colour, people looked grey. The first five rounds of that test taken together say the same: wherever two versions differed by more than 4% in the colour of the skin, the more colourful one won, 95 of 158 times. So ordinary faces keep their warmth, and only what is really wrong is changed.

## How good it is

### Judged blind

Numbers only say how close typical colours are. So after each round of work the pictures were also laid side by side without names, in shuffled order, and compared by AI models that were not told which was which. They are not people, and their points are opinions. They show which version is better, not how good a photo is.

| What was compared | Photos | Result |
| --- | --- | --- |
| this edit (before the latest work on skin and outlines), the untouched photo and the flash version before it | 61, never used before | before the photo on 56 and before the flash version on 55. The photo before the flash version on 34, which can be chance. How real the light looks: 4.0 of 5 points, 3.4 and 2.7 |
| the same after small corrections | 24 others, never used before | before the photo on 20 and before the flash version on 22. How real the light looks: 4.2, 3.7 and 2.5 |
| this edit, as above, and the pictures of the real apps | 9 | the app's picture first on 5, digi's on 4. digi's before the photo on 7 |
| with and without the limit on light for people | the 24 that the limit changed most | with it before the one without on 20, and before the photo on 20 |
| with and without the rule for orange and red rooms | 7, by two judges each | with it before the one without in 13 of 14 comparisons, and before the photo in 10 of 14 |

The photos of the last two rows had been used to set the numbers as well, so those rows only show that the changes helped. After the last round the rule for orange and red rooms was moved a little further in the same direction and checked by eye only.

**Skin and outlines.** The latest work was about single faults: skin that is orange, pink, patchy or smooth like plastic, and faint lines along outlines. In each round, the untouched photo, the version before this work and a new one were compared on photos never used before, each photo by one judge who also named the faults.

| Round | Photos | New before old | Clearly visible skin faults: new, old, photo |
| --- | --- | --- | --- |
| 1 | 80 | 44, can be chance | 5, 9, 24 |
| 2 | 75 | 32, can be chance | 9, 6, 32 |
| 3 | 75 | 42, can be chance | 4, 5, 29 |
| 4 | 45 | 20, can be chance | 1, 1, 22 |
| 5, with less colour in the skin | 45, where the skin changed most | 12 | 9, 3, 36 |
| 6, the present version without the rule for two lights | 30, where the edit changed most | **22** | 3, 11, 18 |

In round 6 the new version came before the untouched photo on 24 of 30. Its 30 photos are special: only 66 of 755 fresh photos (9%) changed visibly, by a limit set beforehand for the colour of the face and for the rest of the picture, and these 30 are from those. On all others the old and the new version look nearly the same. After that round only the rule for two lights on one face was added (see below).

In all six rounds together, skin "smooth like plastic" was noted on 6 photos of the new versions and 20 of the old one, orange skin on 41 and 70. Grey or pale skin went the other way, 50 and 13; half of the 50 are from round 5. In round 6 it was 7 of 30, nearly all slight.

Lines along outlines are too fine for judges who see small pictures: in all six rounds together they noted a fault there, nearly always a slight one, on 46 of 350 photos with the new versions, 53 with the old one and 32 without any edit. Measured at full size on 80 photos not used for this work, the part of the outline with a visible light line fell from 3.8% to 2.0%, with a dark one from 4.3% to 2.4%. Photos with such a line along more than a tenth of the outline: 6 instead of 17.

**Two lights on one face.** The version of round 6 had a fault that was found only afterwards. Where most of a person is in blue shade, all of their skin was turned towards warm, and the side in the sun, which had been right, went yellow. By calculation this concerned more than a twentieth of the skin in 159 of 1,584 photos with people. Now each part is turned only as far as it has to be. The share of the skin that ends up clearly yellower than natural skin, and yellower than in the photo, fell from 14.6% to 0.3% on the 61 photos with the most of it, and from 3.8% to 0.1% on 98 others that were not used to set the rule. On 45 ordinary photos no difference can be seen.

Two judges then compared four versions of the 14 photos that the rule changes most, seven photos each. With the rule, the picture came before the one without it on 13, before the version before this work on 11, which can be chance, and before the untouched photo on 13. These photos had been looked at while the rule was made, so this shows that it helps, not how often. On one of them, a face above a long grey beard, the new version came last: the beard had pulled the face towards yellow. The rule was then made stricter, so that skin which is right already keeps its colour there too. That last step was checked by measuring and by eye only.

**Earlier rounds** compared versions of digi with each other and with the real apps:

| Rounds | Compared | Result |
| --- | --- | --- |
| 1, 2, 3 and 6 | the orange version and the neutral one | the neutral one preferred on 25 or 26 of 26 photos, and on all 40 |
| 7 | the neutral one and the untouched photo, 40 snapshots | the edit preferred on 37 and 36, by two judges |
| 9 and 10 | the neutral one without and with a calculated flash that follows the shape of people | with it better on 20 of 32 stock photos and on 37 of 60 photos from the apps |
| 10 and 11 | digi and the pictures of the real apps | the app's picture first on 65 of 100 and 42 of 56 |

The lesson: nearly every version won against the one before it, and users still disliked the result. Better than last time is not the same as better than the photo.

**Next to the real apps.** From their pictures, the apps redraw people with an image model. That can invent what the photo does not show: the shape of a muscle, single shiny strands of hair, an eye that was in the dark. digi changes the light and the colour of the pixels that are there, on the phone, and sends nothing anywhere.

**What is still not right:**

- Skin in mixed light, such as one side of a face in the sun and the other in the shade of a blue sky, or a strong red light on a part of it, can still look patchy, a little orange or a little pale.
- In a room lit by nothing but a red lamp, faces can get too pale.
- A few outlines still show a faint light or dark line.
- Orange or red cloth in the shade can look a little pink once it gets more light.
- Someone who is almost black in front of a window is sometimes better left as they were. The same goes for some photos in golden or red light.
- A face in the shade next to a hand in the sun stays rather dark.
- Strong green light, as from old ceiling lamps, goes only in part.
- All of this was tested in a desktop browser and judged by AI models. It still has to prove itself on real phones and with real people.

## Skin of every depth

Flash and careless filters wash deep skin out. Two things look alike to a computer: deep skin in good light, and light skin in bad light. The first must not be brightened much, the second must.

digi looks at each face for signs that do not change with exposure: how far the teeth and the shine stand out from the skin, how dark the brows and pupils are against it, how the lips differ from it in brightness and colour, how reddish the whites of the eyes look, and how colourful the skin is for its brightness. Signs that cannot be seen, like teeth in a closed mouth, do not count. Friends in one photo are compared with each other, since they stand in the same light, and each gets their own amount of light. The weights were fitted to 701 faces, each of them also in four other kinds of light. One of the signs is an older score, for shine and colour, that was fitted to 568 photos.

It is a guess and it is sometimes wrong. On 147 stock portraits sorted by eye it recognised 27 of 30 people with deep skin, and took 7 of the 117 others for it, 4 of those with brown skin. All of these portraits were also used for the fit, so expect less on new photos. In a test with faces left out of the fit, it put a deep and a lighter skin tone in the right order in 94 to 97 of 100 cases. The `Light` slider corrects mistakes. Strongly coloured light (neon, one orange lamp) is the hardest case. The network itself is also somewhat less exact for the darkest skin, see [model/README.md](../model/README.md).

## What this does not do

- **No real light.** Where a photo is black there is nothing to bring back.
- **No flash that follows the shape of a face**, and no cast shadow on the wall. digi changes how much light there is, not where it comes from.
- **No background blur** and no change of perspective.
- **No redrawing.** Several of the apps above redraw faces and distant lights with an image model. digi only changes the light and colour of the pixels that are there.

## Sources

Tutorials and posts are linked where they are used. Also read:

- Camera behaviour *(summaries)*: [DPReview](https://www.dpreview.com/reviews/8561317209/canon-powershot-g7x-mark-iii-review/), [TechRadar](https://www.techradar.com/reviews/canon-powershot-g7-x-mark-iii), [PhotographyBlog](https://www.photographyblog.com/reviews/canon_powershot_g7_x_mark_iii_review), [Photo Review](https://www.photoreview.com.au/reviews/compact-fixed-lens-cameras/canon-powershot-g7-x-mark-iii/), [RTINGS](https://www.rtings.com/camera/reviews/canon/powershot-g7-x-mark-iii), [MPB](https://www.mpb.com/en-us/content/kit-guides/review-canon-g7-x-iii-compact-zoom-camera), [Canon's specifications](https://www.canon.co.uk/cameras/powershot-g7-x-mark-iii/specifications/)
- Flash settings *(summaries)*: [Debbie Photos](https://www.debbiephotos.com/canon-g7-x-mark-ii-settings-for-flash-photos/), [Lemon8, best settings](https://www.lemon8-app.com/experience/best-settings-for-canon-g7x-digital-camera?region=us), [Lemon8, sunset](https://www.lemon8-app.com/experience/how-to-optimize-canon-g7x-for-beautiful-sunset-photography?region=us)
- What owners say: [a review](https://www.youtube.com/watch?v=hkH_qssL-MI), [G7X next to other cameras](https://www.reddit.com/gallery/1yp4eva), [why a Sony does not do this](https://www.reddit.com/r/AskPhotography/comments/1rvqr74/how_can_i_get_that_typical_canon_g7x_tiktok_look/), ["the crispiness and the way the colors look"](https://www.reddit.com/r/Cameras/comments/1gu9jxo/i_have_the_canon_eos_5d_camera_is_there_a_way_to/), [flash at sunset](https://www.reddit.com/r/Cameras/comments/1sbe2o0/iphone_17_pro_or_canon_g7x_mark_iii/)
- Real G7X files edited on a phone: [Facetune](https://www.tiktok.com/@beacalista/video/7514490297292836101), [Tezza, Facetune and AirBrush](https://www.tiktok.com/@holl_ward/video/7636472249175805191)
