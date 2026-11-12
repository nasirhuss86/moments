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
| `journey-1` … `journey-4` | "From camera roll to vault" stage: one clip per step (Drop, Seal, Store, Relive) | near-black, cobalt + violet glow, one photo travelling through | video only (**needs a small code change**, see the last section) |
| `search-1` … `search-3` | "Find any moment" panel behind the live search bar: one clip per query (sunset, birthday, passport) | wall of sealed tiles, matching ones decrypt | video only (**needs a small code change**) |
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
- Length per slot: see **Video lengths** below. Every scene loop is seamless, no audio, 1920 × 1080, MP4 (H.264), **under 4 MB**.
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

## Video lengths

Every slot fits in a single generation (15 s max). Most tools only offer 5 s or 10 s: pick the one inside the range and keep the whole clip, because trimming a clip made with "end frame = start frame" breaks the loop.

| Slot | Target | OK range | How it plays | Why this length |
|---|---|---|---|---|
| `hero` | 8 s | 8–10 s | seamless loop | Backdrop for the whole pinned hero (about 2.4 screens of scroll); a short loop gets noticed. |
| `chapter-sealed`, `-vault`, `-pull`, `-share` | 8 s | 6–10 s | seamless loop | Each chapter is on screen for one screen of scroll, about 3–6 s of reading, so the restart is never seen. |
| `security` | 8 s | 6–10 s | seamless loop | Same as the chapters. |
| `final` | 6 s | 5–8 s | seamless loop | Seen briefly before the footer. |
| `card-*` (×4) | 5 s | 5 s | seamless loop | Small panels, up to four playing at once; short clips keep the page light. |
| `journey-1` … `journey-4` | 5 s each | 5 s | chained: each clip starts on the previous clip's last frame, and clip 4 ends on clip 1's first frame | One clip per step. The step timer becomes 5 s to match (4.8 s today). 20 s in total, so it can't be one generation anyway. |
| `search-1` … `search-3` | 5 s each | 5 s | each starts and ends on the same sealed frame | One clip per query. The typing is retimed to the clip (about 4 s per query today). |

**Why four journey clips instead of one 15 s video:** a four-beat prompt drifts (the photo changes between steps, beats run long or short), and clicking a step has to jump to a clean start. Four focused 5 s clips look better and can be redone one at a time.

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
**The woman (both slots):** match the Spaceship "Security as standard" portrait: a fair-skinned white woman in her early thirties, wavy shoulder-length dirty-blonde hair with darker roots, a plain black t-shirt, natural skin texture and a calm, serious expression. She must be **fictional**, not a likeness of Spaceship's model. Generate `security` first, then use it as the **character reference** for `final` (Midjourney `--cref`, or attach it in ChatGPT and say "the same woman") so both scenes show the same person.

**Image**
> A fictional fair-skinned white woman in her early thirties with wavy, shoulder-length dirty-blonde hair darker at the roots, wearing a plain black t-shirt, framed from the chest up in three-quarter profile on the right half of the frame, gazing calmly off to the right. A warm amber key light from the right catches her cheek, nose and eye while the rest of her face falls into soft shadow. Behind her, a large soft circular pool of saturated electric-blue light on the wall, brightest behind her head and fading to black at the frame edges, the blue rimming her hair. Calm, confident, serious expression, natural skin texture. Left half of the frame empty for text. + shared style line (blue light behind her instead of plain black)

**Video**
> Locked camera. She blinks and turns her head a few degrees toward the light. The blue wall's glow drifts slowly. Seamless loop.

### `final`: violet + pink, closing scene
**Image** (attach the `security` image as the character reference)
> The same fictional woman: fair skin, wavy shoulder-length dirty-blonde hair darker at the roots, plain black t-shirt. Framed from the chest up, centred, she looks up into a soft light above her, hopeful and peaceful, her face split-lit by violet light on one side and warm pink light on the other, her hair glowing at the edges and her eyes catching the light, natural skin texture. + shared style line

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

---

## Section videos: journey and search

These two sections are drawn in code today: the key-ring "Sealing" stage in **From camera roll to vault**, and the typing search box in **Find any moment, instantly**. The videos replace the drawn art, but **the text stays live HTML on top**: the step pill ("Sealing · AES-256-GCM") and the search bar with its results. Video generators garble lettering, and the live text stays sharp, translatable and in sync. So the clips must contain **no text, numbers or UI at all**.

They aren't picked up automatically yet. Once the files are in `public/landing/`, the page needs a small change: the stage plays `journey-N` for step N and the step timer follows the clip, and the search panel plays `search-N` with the typing timed to it. Until the files exist, the current drawn versions stay.

**Export (both sets)**
- **1:1**, generate at 1440 × 1440 or the tool's square maximum, and export at **1080 × 1080**, 24–30 fps, MP4 (H.264), no audio, **under 2 MB per clip**.
- **Near-black background** with no visible edges, frame or vignette. The page sits it inside its dark card and fades the edges.
- **Safe area:**
  - Journey: keep the action in the **middle 80%**. Desktop crops a little off the top and bottom, phones a little off the sides.
  - Search: the search bar and results cover roughly the **top half**, so put the action in the lower half and the centre.
- Shrink each export:
  ```
  ffmpeg -i input.mp4 -an -vf "scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,fps=30" -c:v libx264 -crf 27 -preset slow -pix_fmt yuv420p -movflags +faststart journey-1.mp4
  ```
- Grab a clip's last frame to start the next clip:
  ```
  ffmpeg -sseof -0.1 -i journey-1.mp4 -frames:v 1 -update 1 journey-1-last.png
  ```

**Tools:** you need one that takes a **start frame and an end frame** (Kling 2.x, Runway Gen-4, Luma Ray, Higgsfield) and ideally a **reference image** so the same photo stays identical across clips (Kling "elements", Veo 3 "ingredients").

**Shared motion line** (add to every clip prompt, and to the two start stills):

> premium 3D motion design, product-launch film look, dark near-black graphite void, soft cobalt-blue and violet glow, frosted glass and dark brushed-metal materials, thin luminous lines, shallow depth of field, slow smooth camera movement, gentle easing, 1:1, photoreal render — no text, no letters, no numbers, no logos, no UI, no watermark

Negative prompt: `text, letters, numbers, words, logo, watermark, UI, screen, interface, people, hands, fast cuts, camera shake, flicker, morphing photo, warped faces`

### Journey (`journey-1` … `journey-4`, 5 s each, chained)

The whole set is **one photo** travelling through the four steps, so start with that photo:

**Reference photo** (generate a still and use it as the reference in every clip):
> A warm candid golden-hour phone photo of a young woman laughing on a beach with a golden retriever, sun flare, natural vivid colours, slightly imperfect framing like a real camera-roll photo, 4:3

**Start still** (the first frame of clip 1 and the last frame of clip 4):
> A loose fan of about eight photo prints floating in a dark void at slight angles, like a camera roll, the reference photo at the front in sharp focus, the others softly out of focus with warm colours, faint cobalt and violet glow behind them, a faint dotted grid fading into darkness. + shared motion line

| Clip | Start frame | Prompt (+ shared motion line) | End frame |
|---|---|---|---|
| `journey-1` · **Drop** | start still | The reference photo lifts out of the fan, turns to face the camera and drifts down into a shallow frosted-glass tray. Where it lands, the tray glows cobalt and a ring of light ripples outward. The other photos dim and drift back into the dark. Slow push-in. | The photo lies flat in the tray, face up, centred, filling the middle third. |
| `journey-2` · **Seal** | last frame of clip 1 | Three thin luminous rings, violet and cobalt, appear around the photo at different tilts, spin like a gyroscope and close in until they lock into concentric circles. As they lock, the photo breaks into large coloured pixel blocks, then into shimmering random-colour noise like static made of tiny squares. A small solid metal padlock forms at the centre and clicks shut with one soft pulse of light. Locked camera. | A square tile of shimmering colour noise with a closed padlock, rings slowly turning around it. |
| `journey-3` · **Store** | last frame of clip 2 | The noise tile splits cleanly along a grid into six small glowing cubes. They fly in a smooth arc into a sleek dark server monolith with rows of thin blue-lit slots, and each slot lights up as a cube slides in. Two copies peel off and slide into a second monolith further back. Slow sideways dolly. | Two quiet glowing monoliths, an empty centre and a faint grid of light on the floor. |
| `journey-4` · **Relive** | last frame of clip 3 | The cubes slide back out and fly to the centre, reassembling into the noise tile. The padlock opens and fades, the noise resolves into pixel blocks and then into the sharp, colourful reference photo. Warm photos fan out behind it like an album opening, and colour floods back into the scene. Slow pull-back. | **The start still**, so the four clips loop. |

### Search (`search-1` … `search-3`, 5 s each)

The library is a wall of sealed tiles. A beam passes over it and only the matches decrypt and come forward, which is the "searched on your device" idea. The live search bar types the query on top.

**Start still** (the first and last frame of all three clips):
> A vast wall of small square tiles receding in soft perspective, each tile a shimmering block of random-colour pixel noise, dim and quiet, gaps between tiles glowing faintly cobalt, darker toward the top of the frame, depth of field falling off into the distance. + shared motion line

Timing in each clip, to match the typing:
- **0–1.5 s:** the beam sweeps while the query types.
- **1.5–3.5 s:** the matches decrypt, come forward and hold while the results show.
- **3.5–5 s:** everything settles back to the start still.

| Clip | Query on screen | Prompt (+ shared motion line) |
|---|---|---|
| `search-1` | sunset | A soft horizontal band of cobalt light sweeps across the tile wall from left to right. About a dozen tiles light up as it passes, their noise resolving into clear photos of sunsets: an orange sky over the sea, a coastline at golden hour, palm silhouettes. They lift out of the wall and glide into a neat floating stack in the lower centre, glowing warm orange. Then they slide back into place and seal over again. Locked camera. |
| `search-2` | birthday | Same sweep. The matching tiles resolve into birthday photos: candles glowing on a cake, confetti in the air, balloons, a table of friends seen softly from behind. One tile shows candle flames flickering. They gather into a stack in the lower centre with a warm pink-gold glow, then slide back and seal. Locked camera. |
| `search-3` | passport | Same sweep, slower and more focused. Only three tiles light up. One resolves into a scanned identity document page with a photo box and blurred, unreadable lines (no legible text), and two become travel photos: an aeroplane window over clouds and a suitcase by a departures gate. They come forward into a small stack in the lower centre with a cool blue-white glow, then return and seal. Locked camera. |

If a clip comes out with legible or garbled text on the document, regenerate it with "all text blurred and unreadable" or crop it out: the live results row already says "passport-scan.pdf".
