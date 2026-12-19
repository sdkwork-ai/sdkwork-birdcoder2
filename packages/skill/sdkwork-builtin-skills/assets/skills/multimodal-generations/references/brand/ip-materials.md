# IP Merchandise Extension

Extend an approved IP character across a full range of materials: figurines, sticker packs, outfit variants, scenes, posters, merchandise, material series.

> For the anchor chain, see `references/image/series-consistency.md`; for how to design the character itself, see `references/brand/brand-mascot.md`.

## Prerequisite: An Approved Character Must Exist First

This scene **only extends; it does not design the character**. Before starting, there must already be a user-confirmed character image to serve as the shared reference.

- **The user provided a character reference image** → use it directly as the base
- **The user already made the character this round** (went through `references/brand/brand-mascot.md`) → use that approved master design
- **Neither** → make the character first, then come back. Character design logic is in `references/brand/brand-mascot.md`

⚠️ Every material must bring this character image into the generation request as the reference image. **Do not redraw the character from a text-only re-description** — then every material becomes a different character and cross-material consistency is lost. If the reference image cannot be passed, this scene cannot be delivered: explain the situation and stop; do not switch to text-only generation.

## Character Confirmation (If It Must Be Produced First)

When the user has only a text description and the design must be locked first, produce two images for the user to confirm:

### Character ID Card (Portrait)

A portrait card design:
- **Left**: full-body 3D character (chibi big-head proportions, designer toy style), displayed in a white rounded area, with a colored outer border and a hanging-hole decoration at the top
- **Right**: character profile area — text fields such as character name, species, personality, zodiac sign, MBTI, hobbies, catchphrase, each filled with specific content

Overall: clean modern typography, professional character sheet format, white background with a subtle halftone dot texture; the character part is a 3D render, the text area is flat graphic design.

### Turnaround (Landscape)

Front, side, and back views of the character, standard standing pose, arms hanging naturally, **arranged horizontally**.

⚠️ Hard requirements:
- **The three views must be the same character**, with exactly matching proportions
- Four horizontal dashed alignment guides run across all views, marking the heights of the top of the head, lower face, hands, and feet
- Semi-matte vinyl material feel, soft highlights, smooth diffuse shading
- Pure black background, extremely clean minimal layout
- Title text centered at the top

### Confirmation Loop

Show both images together; use one consolidated user question to ask whether the user is satisfied; the options must cover: **both are fine**, **redo only the character ID card**, **redo only the turnaround**, **redo both**. Revise whichever image the user points to; **loop until the user confirms**. ⚠️ Every redo is a billed generation; the user decides.

After confirmation, **record this turnaround as the shared reference image for all later materials** (bind a semantic role name, such as "character turnaround"). Cross-material consistency follows `references/image/series-consistency.md`.

---

## Material Types (Multi-Select with one consolidated user question)

After the character is confirmed, offer the material types below as multi-select options, and state that **each type produces one image; as many types as selected, that many images**:

| Material | Format | Deliverable |
|---|---|---|
| Figure Pose Showcase (Blind-Box 3×3 Grid) | Square | One 3×3 grid, 8 different poses |
| Sticker Pack Set | Square | One 3×3 grid, 9 expressions |
| Outfit Variants Series (Outfit Cards) | Portrait | One multi-card layout, 6 outfits |
| Miniature Scene Snow Globes | Portrait | One image, 3 scene globes |
| Cinematic Concept Scene Poster | Landscape | One image, multiple cinematic scenes |
| Merchandise Showcase (Mockup) | Square | One flat lay, multiple merchandise items |
| Material Series Blind-Box Poster | Portrait | One image, 6 material variants + boxes |
| Material Extension Catalog Page | Portrait | One image, catalog layout of 6 materials |

After the user selects, generate each type according to the descriptions below.

---

## Required Result for Each Material

What follows is **what to achieve**; write the actual prompts yourself from the current character information. Items marked ⚠️ are hard requirements left by past pitfalls and must be carried into the prompt.

### Figure Pose Showcase (Blind-Box 3×3 Grid, Square)

A 3×3 grid layout showing the character as a collectible figurine in **8 different poses**, with **the center reserved for a brand identity area**.

Pose sources: sitting, waving, thinking, chin in hand, hugging a heart, one leg raised, arms crossed, V sign.

- Each figurine: smooth matte plastic texture + restrained highlights
- Clean light gray studio background, soft multi-point lighting, a contact shadow under each figurine
- Chibi proportions (big head, small body, rounded forms)
- 3D render, designer toy collectible aesthetic, professional product photography composition

### Sticker Pack Set (Square)

A 3×3 grid of **9 expression stickers**, dark background.

⚠️ Each sticker sits on a **white rounded-rectangle card**, slightly tilted (do not set them perfectly square; that looks stiff).

Expression sources: laughing out loud, fuming with anger, waving hello, confused with a question mark, playful wink, singing with music notes, determined fist, starry eyes with hearts, crying with tears.

- **2D flat vector illustration style** (not 3D), bold clean outlines, minimal shading
- Vivid colors from the brand palette
- ⚠️ **Every expression must be exaggerated and highly readable at small sizes** — this is the core requirement of stickers
- Social media sticker pack aesthetic, cute, clean flat design

### Outfit Variants Series (Outfit Cards, Portrait)

**6 character variant cards**, white rounded-rectangle cards slightly tilted, **connected with colored paper clip and thin string graphics**, two-column layout, pure black background.

Each card shows the character in a different themed outfit, each numbered (#01–#06). Theme sources: cinema usher uniform (vest + bow tie), beach look (swim trunks + surfboard), casual suit (with a teacup), onesie pajamas, explorer look (shirt + backpack + explorer hat), cowboy look (plaid shirt + overalls + cowboy hat).

- 3D designer toy vinyl figure style, matte semi-gloss surface
- Studio three-point lighting, soft shadows, chibi proportions
- ⚠️ **Every variant must keep the character's core design recognizable**; only the clothing and accessories are themed

### Miniature Scene Snow Globes (Portrait)

**3 miniature scenes** sealed in **tall slim capsule-shaped clear glass domes** (elongated oval: cylindrical body + hemispherical top), viewed from a 3/4 top-down angle, pure black background.

⚠️ The glass domes are the visual subject of this image; the material must be obvious at a glance:
- Real glass properties — visible reflections, restrained refraction on the curved surface, thin edge highlights, specular glints on the dome's outer surface
- **The glass's transparency, reflections, and material feel must be obvious at a glance**

⚠️ The three domes are **stacked vertically, staggered left and right**, forming a wave-like visual flow (do not line them up in one straight column).

⚠️ The scenes inside the domes are **simplified miniature models** with a handmade resin / plastic toy feel — props should look like small-scale mass-produced parts (smooth simplified forms, visible parting lines, slightly chunky proportions), **not realistic environments**.

⚠️ Lighting is **neutral white studio light** from above plus soft fill light; **no warm or yellow cast**.

Scene sources: the character sitting in a small armchair (with a simplified fireplace block, a tiny bookshelf, and a small lamp beside it, on a white textured mound base); the character sitting in a small gaming chair facing a small monitor (simplified keyboard and console blocks with painted LED details, on a colored brick platform base); the character beside a small round table (simplified greenery, injection-molded mini string lights, on a round brick-patterned pedestal base).

3D render, product photography lighting, collectible miniature toy aesthetic, sharp focus on the glass dome surface texture.

### Cinematic Concept Scene Poster (Landscape)

A set of posters placing the character in multiple cinematic scenes.

Scene sources (each with clear lighting and color grading):
- **Racing** — the character driving a go-kart on a futuristic city track, golden sunset light, strong motion blur, wide-angle perspective, speed lines
- **Cinema** — the character standing at a cinema concession counter (popcorn buckets, branded cups), indoor ambient light, red-blue contrast grading
- **Space Exploration** — the character in a white spacesuit standing on an alien desert surface, with a huge moon, a ringed planet, and a starry sky behind, deep blue-purple cool tones, a glowing companion robot beside it
- **Pirate Adventure** — the character on a ship deck looking through a telescope, a compass mark on the sail, a lighthouse island on the distant sea, golden-hour side backlight with sea reflections

3D vinyl toy render style, cinematic composition, dramatic lighting, widescreen ratio.

### Merchandise Showcase (Mockup, Square)

A clean showcase layout of the character's branded merchandise, **pure white background**, professional e-commerce photography style.

Item sources: a plush backpack with the character's signature features (centered), a U-shaped neck pillow printed with the character's face, a set of four character cards in different looks (colored borders), an event ticket with bold typography, three small plush keychains in different looks.

- Flat-lay composition, even studio lighting, no harsh shadows
- Minimal modern layout, high-resolution detail of fabric and print textures

### Material Series Blind-Box Poster (Portrait)

Character variants in **6 different materials**, placed on a **staggered matte black stepped display stand**, pure charcoal-black background.

⚠️ Layout rule: each figure stands on a small gray square base, placed **to the right of its corresponding box** (box on the left, figure on the right).

⚠️ The boxes are tall slim cuboids, with fine matte paper texture, a **simplified line-drawing character illustration** on the front, and **the illustration must directly correspond to that variant's material theme**. Box colors echo their respective figures.

Material variant sources (box color / figure material pairs):
- Kraft brown box with colored stripes / inlaid wood material with visible grain
- Pure white box with polka-dot elements / translucent material with granular filling
- Pure black box with silver line drawing / polished chrome steel with mirror reflections
- Deep purple gradient box / rainbow tie-dye plush with fuzzy texture
- Dark green box with gold speckles / aged verdigris bronze with patina
- Dark blue box / translucent blue glass with subsurface scattering

Professional studio lighting (key light from the upper front), restrained rim light outlining; slight gloss contrast between box printing and the matte base. 3D PBR render, physically accurate material simulation, premium collectible toy photography, strong contrast.

### Material Extension Catalog Page (Portrait)

**6 material variants** arranged in a 3-row × 2-column vertical grid, pure black background.

⚠️ Construction of each display unit:
- A dark gray **horizontal capsule (rounded rectangle) backplate**
- The character model on the **left side** of the capsule, **slightly overflowing the frame edge** to create a 3D pop-out effect
- The **right side** of the capsule shows the material name (bold white text), with a small gray number below (1/6 to 6/6)
- ⚠️ **Do not add extra description paragraphs or detail text** — this is a catalog page; information must be restrained

The material variants keep **consistent proportions and a front-facing standing pose**, changing only the material: inlaid wood (colored geometric wood block texture), clear acrylic (amber filling, visible bubbles), polished chrome steel (environment reflections), soft plush (rainbow fuzzy texture), oxidized bronze (verdigris patina aged surface), translucent blue-gray glass (frosted surface with light refraction).

Consistent softbox lighting that brings out each material's unique surface properties. Clean information layout, product catalog aesthetic, 3D high-fidelity material study render, dark premium background.

---

## General Rules

1. **Character name substitution** — wherever the character name appears in the prompt, replace it with the user's actual character name.
2. **No watermarks** — prompts contain no watermark-related descriptions.
3. **Revision loop** — the character confirmation stage supports the user giving feedback and regenerating repeatedly until satisfied.
4. **Batch progress** — in the material generation stage, multiple selected materials can proceed in parallel (no more than 5 per batch); there is no need to wait for user confirmation image by image.
