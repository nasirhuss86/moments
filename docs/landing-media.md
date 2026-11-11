# Landing page media: where files go, and prompts to generate them

Put files in **`public/landing/`** using the exact names below. The page picks them up automatically, with no code changes. If a file is missing, that spot keeps the current drawn artwork, so you can add them one at a time.

For each slot the page looks for a still image (`.webp`, then `.jpg`, then `.png`) and an optional `.mp4` loop. When both exist, the video plays and the image is the fallback, which is used on slow connections and when "reduce motion" is turned on.

| File name | Where it shows | Look | Video? |
|---|---|---|---|
| `hero` | Top hero backdrop: under the ciphertext and the lens, behind the headline (like Spaceship's silhouettes); returns when the hero seals on scroll | two people in silhouette against a deep blue/violet light wall | yes |
| `chapter-sealed` | Sticky scene 1 · Encryption | violet + cobalt blue | yes |
| `chapter-vault` | Sticky scene 2 · Secure Vault | crimson red + blue rim | yes |
| `chapter-pull` | Sticky scene 3 · Automations | teal/cyan + cobalt | yes |
| `chapter-share` | Sticky scene 4 · Sharing | amber/gold + hot pink | yes |
| `security` | "Private by design" full-screen section (subject on the right half) | warm face light against a saturated blue wall | yes |
| `final` | Closing scene before the footer ("Keep what matters. Only you can see it.") | violet + pink split light, looking up | yes |
| `card-albums` | Product card art panel: Photos & albums (fills the panel; replaces the icon) | violet → electric blue still life | yes |
| `card-automations` | Product card: Automations | mint / teal still life | yes |
| `card-sharing` | Product card: Sharing | amber / hot-pink still life | yes |
| `card-vault` | Product card: Secure Vault | magenta / purple still life | yes |
| `icon-albums` | Product card: Photos & albums | violet → blue glossy icon | no (still only) |
| `icon-automations` | Product card: Automations | mint → teal | no |
| `icon-sharing` | Product card: Sharing | amber → orange | no |
| `icon-vault` | Product card: Secure Vault | pink-red → purple | no |

Example: `public/landing/chapter-vault.webp` + `public/landing/chapter-vault.mp4`.

---

## Export specs

**Scene stills (chapters + final)**
- 16:9, about **2400 × 1350**, WebP quality ~80, **under 400 KB**.
- **Pure black background (#000)**: no room, wall, floor, props or text. The page fades the edges into its own coloured light, so black disappears seamlessly. This is the "no background" look.
- Keep the subject in the **middle 40% of the width** and the **upper two-thirds**. Phones crop the sides, and the headline sits over the bottom third.

**Scene videos**
- 5–8 seconds, **seamless loop**, no audio, 1920 × 1080, MP4 (H.264), **under 4 MB**.
- Use **image-to-video** from your approved still, so the video matches it.
- To get a seamless loop, use your tool's **"end frame = start frame"** option (Runway, Kling and Luma have one). Otherwise generate it and ping-pong it in an editor.
- To shrink and clean up any export:
  ```
  ffmpeg -i input.mp4 -an -vf "scale=1920:-2,fps=30" -c:v libx264 -crf 26 -preset slow -pix_fmt yuv420p -movflags +faststart chapter-vault.mp4
  ```

**Icons**
- Square, **1024 × 1024**, **transparent background** (PNG or WebP with alpha), under 250 KB.
- If your generator can't do transparency, generate on pure black and remove the background (remove.bg, Photoshop or Firefly "remove background").

**General**
- Use fictional people only, with no likeness of real people or celebrities.
- No logos, no brand names, and no text inside the images.

---

## Shared style line

Add this to the end of every scene prompt so the set looks consistent:

> cinematic studio portrait, single coloured gel key light, deep crushed shadows, high contrast, isolated on a pure black background, no environment, subject centred with generous empty black space around, shallow depth of field, shot on 85mm, subtle film grain, photorealistic, editorial, 16:9 — no text, no logo, no watermark

Negative prompt, for tools that take one: `background, room, wall, floor, furniture, text, letters, logo, watermark, extra fingers, deformed hands, blurry face, oversaturated skin`

---

## Scene prompts

### 1 · `chapter-sealed`: violet, Encryption
**Image**
> A young woman holding an old instant photograph close to her face with both hands, the photo itself glowing softly as the only light source, washing her face in violet and cobalt-blue light, her eyes looking down at the photo with a quiet smile, hands and photo in sharp focus, face slightly softer. + shared style line

**Video (image-to-video)**
> Very slow push-in toward her face. The glow from the photograph gently breathes brighter and dimmer. A few tiny violet light particles drift upward from the photo. Her hair moves slightly as if from a faint breeze, and she blinks once. Camera otherwise locked. Seamless loop.

### 2 · `chapter-vault`: crimson, Secure Vault
**Image**
> Side profile of a man with his eyes closed, calm and protective, a hard crimson-red key light from the left sculpting his face, a thin electric-blue rim light outlining the back of his head and shoulder, holding a small glowing red key against his chest. + shared style line

**Video**
> Locked-off camera. The red key light slowly pulses like a heartbeat. The blue rim light sweeps very slightly from top to bottom. He breathes in slowly, chest rising. The key's glow flickers subtly. Seamless loop.

### 3 · `chapter-pull`: teal, Automations
**Image**
> A young person wearing large over-ear headphones, eyes closed, head tilted slightly back, lost in music, lit from below by a teal-cyan light and from behind by a deep cobalt rim light, faint teal reflections on the headphones. + shared style line

**Video**
> Slow orbit of about 10 degrees around the subject. They nod gently to a beat. The teal light below pulses in rhythm like an audio visualiser. Soft cyan light streaks pass behind them. Seamless loop.

### 4 · `chapter-share`: amber, Sharing
**Image**
> Close-up of two hands reaching toward each other from opposite sides of the frame, one passing a small glowing amber card to the other, the card emitting warm golden light onto the fingers, a soft hot-pink rim light on the edges of the hands, almost touching like a handshake. + shared style line (use "close-up macro shot" instead of "studio portrait")

**Video**
> The hands move slowly toward each other until the card is gently taken. The amber glow brightens at the moment of contact, then settles. Tiny golden dust particles float in the light. Locked camera. Seamless loop: the hands return to the start position.

### `hero`: blue silhouettes (top of page)
**Image**
> Two people standing in full silhouette, backs partly turned, against a glowing deep-blue and violet light wall, the light brightest behind their heads and fading to black at the edges, faces not visible. + shared style line (the background here is the blue light itself, not black)

**Video**
> Very slow push-in. The blue light behind them breathes gently brighter and dimmer. One figure turns their head slightly. Seamless loop.

### `security`: face in warm light on blue (security section)
**Image**
> A woman in three-quarter profile on the right half of the frame, a warm orange key light on her face, the rest of the frame a saturated electric-blue wall, calm and confident expression, left half of the frame empty for text. + shared style line (blue wall instead of black)

**Video**
> Locked camera. She blinks and turns her head a few degrees toward the light. The blue wall's glow drifts slowly. Seamless loop.

### `final`: violet + pink, closing scene
**Image**
> A woman looking up into a soft light above her, hopeful and peaceful, face split-lit by violet light on one side and warm pink light on the other, hair glowing at the edges, eyes catching the light. + shared style line

**Video**
> Extremely slow push-in. The violet and pink lights slowly trade intensity, so one side brightens as the other dims. Her hair moves softly. She takes a gentle breath and her eyes glisten. Seamless loop.

---

## Icon prompts (feature cards)

Shared icon style line:

> 3D app icon, glossy frosted glass and soft plastic, layered overlapping translucent shapes, smooth rounded corners, soft studio lighting from the top-left, subtle inner glow, gentle reflections, centred, isolated on a transparent background, clean minimal, high detail, 1:1 — no text, no letters, no logo

| File | Prompt (+ icon style line) |
|---|---|
| `icon-albums` | three rounded photo cards fanned and stacked, front card frosted glass, violet to electric blue gradient |
| `icon-automations` | a rounded square play button with a frosted glass triangle and a small downward arrow, mint green to teal gradient |
| `icon-sharing` | two overlapping circles, one solid amber-orange, one frosted glass, overlap glowing brighter, like two people sharing |
| `icon-vault` | a rounded vault tile with a frosted glass keyhole in the centre, hot pink-red to purple gradient |

---

## Got a GIF? (e.g. from ChatGPT)

GIFs work as a source, but don't put the GIF on the page directly. GIF has only 256 colours, so smooth coloured light turns into visible bands and dots, and GIFs are usually 5–10× bigger than the same clip as MP4. Name the GIF after its slot and convert it:

```
npm run landing:gif -- C:\Users\you\Downloads\chapter-vault.gif
```

- **Scene GIFs** (`hero`, `chapter-*`, `security`) become `public/landing/<name>.mp4` (a smooth H.264 loop) plus `<name>.webp` (the first frame, used as the still).
- **Icon GIFs** (`icon-*`) become an animated `public/landing/<name>.webp` that keeps transparency.

The GIF itself isn't copied into the site. You can pass several files at once. A name that doesn't match a slot is rejected with the list of valid names.

Tip: if the GIF tool lets you choose, ask for **"no dithering, smooth gradients, 24–30 fps, seamless loop"**. If it can export MP4 instead, take the MP4: it looks better.

## Which tools

- **Stills:** Midjourney v7, Flux 1.1 Pro, Ideogram 3 or Adobe Firefly. For Midjourney, add `--ar 16:9 --style raw` to scene prompts and `--ar 1:1` to icon prompts.
- **Video (image-to-video):** Runway Gen-4, Kling 2.x, Google Veo 3, or Luma Ray. Start from your approved still.
- **Transparency for icons:** Ideogram and Firefly can output transparent PNGs directly. For others, use remove.bg.

After adding files, refresh `/welcome`. If something looks too bright or too dark against the page, tell me which file and I'll tune its blend or position.

---

## Feature icon sheet ("Everything in your control" grid)

These are monochrome, satin-silver icons in the Spaceship "Take total control" style. Generate all six in **one image** (a 3×2 grid on a transparent background), then cut it up:

```
npm run landing:icons -- C:\Users\you\Downloads\icon-sheet.png
```

This writes `public/landing/feature-places.png`, `-duplicates`, `-favourites`, `-trash`, `-api` and `-publish`. Grid order, left to right and top to bottom: **places, duplicates, favourites / trash, api, publish**. Until the files exist, the page shows the current silver tiles.

**Prompt (one image, 3:2, transparent):**

> A matching set of six 3D icons arranged in a perfectly even 3 columns × 2 rows grid, each icon centred in its own equal square cell, filling about 65% of its cell, all the same visual size and weight, identical lighting from the top-left. Style: chunky, simplified solid shapes with soft rounded edges and a smooth satin-metal gradient from bright white at the top-left to mid charcoal grey at the bottom-right, gentle soft shading for depth, small details cut into the shapes as darker grey holes and grooves, no outlines, no container tile or background plate, no text, monochrome greyscale only, minimal premium app-icon look. Fully transparent background, no shadow outside the shapes.
> Top row, left to right: (1) a map location pin, a teardrop with a round hole through its centre; (2) two overlapping rounded squares, the back one darker and offset up-left, the front one brighter; (3) a plump rounded heart.
> Bottom row, left to right: (4) a trash bin with a lid, with a curved circular "restore" arrow cut into its front; (5) chunky code brackets "< / >" made of three thick rounded bars; (6) a globe sphere with a tilted ring orbiting it.

Settings: 1536×1024 (3:2), PNG, background **transparent**. In ChatGPT add "Output as a PNG with a transparent background." If the background comes back solid, remove it (remove.bg or Photoshop) before slicing.

**If the grid comes out uneven:** generate each icon on its own with the same prompt, replacing the grid part with "a single icon centred, square 1:1", and drop each file in as `public/landing/feature-<name>.png`.

---

## Lens photos and clips (hero)

The tiles under the hero lens use real photos and short clips once you add them. Until then they show the drawn scenes. Any aspect ratio works: each tile takes its file's own shape (landscape, portrait, square, 9:16 phone clips) and tiles stack masonry-style into the shortest column. Only extremes get trimmed: panoramas wider than about 2.4:1 and screenshots taller than 1:2.2. Put any photos (jpg, png, webp) and short videos (mp4, mov, webm) in one folder and run:

```
npm run landing:lens -- "C:\path\to\folder"
```

Each photo becomes a 640px WebP (about 40–90 KB). Each video becomes a 640px, 6-second, muted MP4 capped near 1 MB, plus a poster image. The result is up to 24 tiles, of which up to 8 can be clips. The command writes `public/landing/lens/manifest.json`, and running it again replaces the set. Files are used in name order, so name them to interleave clips with photos. The first copy of each clip plays live while the hero is on screen (up to 8 on desktop, 4 on phones); repeats and the rest show posters. To use a different 6-second window, or to crop or rotate a clip, trim it with ffmpeg first and import the trimmed file. With reduce-motion on, every tile shows its poster.

Tips:
- Use colourful, varied, landscape-ish shots (travel, food, people, pets, events), the kind of things people keep in a photo library.
- Clips work best when they're calm and continuous: waves, city lights, candles, a slow pan.
- Use only media you have the rights to: your own, licensed stock, or AI-generated.

---

## Product card scenes (`card-*`)

These fill the art panel of each product card (the coloured half with the icon today). When a `card-*` file exists it replaces the icon; otherwise the icon stays.

**Export:** 4:3, about **1600 × 1200**, WebP under 300 KB. Pure black background with at most a dark glossy surface under the object, so it sits with the neon portraits. Keep the object in the **middle 60%**: the wide cards show it almost square, the small cards crop it to about 3:2, and phones show it full width.

**Shared still-life line** (add to each prompt):

> cinematic product still life, single coloured gel key light, deep crushed shadows, high contrast, isolated on a pure black background with a faint reflection on a black glossy surface, object centred with generous empty space around it, shallow depth of field, shot on 100mm macro, subtle film grain, photorealistic, editorial, 4:3 — no text, no logo, no watermark, no people

| File | Prompt (+ shared line) | Video (image-to-video, optional) |
|---|---|---|
| `card-albums` | A loose stack of instant photographs fanned out and floating just above the surface at slight angles, the top photo glowing softly from within, violet and electric-blue light spilling from it onto the photos below, tiny dust particles drifting in the beam | The photos drift apart a few millimetres and settle back; the glow breathes; dust floats upward. Locked camera, seamless loop. |
| `card-automations` | A pair of over-ear headphones resting beside a small film reel, thin streaks of mint-green and teal light curving in from the left edge and flowing into the reel as if something were arriving, lit from below by teal light with a cobalt rim | The light streaks keep flowing into the reel; the reel turns slowly; the teal under-light pulses gently. Locked camera, seamless loop. |
| `card-sharing` | A sealed envelope with a glowing amber wax seal stamped with a simple keyhole shape, a thin golden thread running from the seal out of frame, warm orange key light with a soft hot-pink rim on the paper edges | The wax seal's glow pulses like a heartbeat; the golden thread shimmers; tiny warm sparks rise. Locked camera, seamless loop. |
| `card-vault` | A small heavy steel safe with its door slightly open, magenta and pink light spilling out through the gap, a key standing in the lock, a cool purple rim light along the steel edges | The door opens a few more degrees and closes back; the light from inside swells and fades. Locked camera, seamless loop. |
