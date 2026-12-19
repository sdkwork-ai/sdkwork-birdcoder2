# Brand Design

The decision layer for brand assets (tool `image.generate` / `image.edit`): Logo, brand mascot / IP character, full brand VI package, IP merchandise extension. Responsible for identifying request scope, collecting brand information, and direction confirmation. When to ask, prompts, reference material, failure handling, and delivery rules are in SKILL.md "image and video action Rules"; the anchor chain for each branch follows `references/image/series-consistency.md`.

## Reference (Load on Demand)

Identify intent first, then load only the one that matches:

| reference | When to load | Deliverables |
|---|---|---|
| `references/brand/brand-logo.md` | Logo / brand mark only | Multi-direction concept drafts + final + showcase images |
| `references/brand/brand-mascot.md` | Brand mascot, IP character, brand spokes-character | Concept drafts + turnaround (three-view) + expressions + poses + applications |
| `references/brand/brand-full-package.md` | Full brand identity package, VI system, a whole set of brand materials | Multiple images: VI manual, social media templates, packaging mockups, IP turnaround (three-view), and so on |
| `references/brand/ip-materials.md` | IP merchandise extension, blind-box 3×3 grid, material series, merchandise mockups | Batch output by the selected material type |

---

## 1. Identify Intent First: Determine the Request Scope (Mandatory, No Guessing)

The output size of different brand request scopes **differs by more than 5×**. The cost of guessing wrong is the user's money wasted, plus a string of confirmations for useless generation requests.

| User says | Decision |
|---|---|
| Full package, VI, visual identity system, a whole set of brand materials, brand manual, corporate identity design | Full package |
| Logo, mark, trademark, brand mark, with **no other materials mentioned** | Logo only |
| Mascot, IP image, brand character, brand figure, spokes-character | Mascot only |
| Using an existing IP character for merchandise, blind boxes, sticker packs, material variants | IP merchandise extension |
| Only "brand design", "do my branding", "brand visuals" | **Unclear → must ask** |

### How to Ask When Unclear

Ask with one consolidated user question; every option must state its **output size** so the user can judge:

- **Complete VI package** — a whole set of Logo, VI manual, social media templates, packaging mockups, IP image, and so on; 5+ images, delivered in several batches
- **Logo only** — multi-direction concept drafts first; showcase images after one is chosen
- **Mascot / IP character only** — the character image plus turnaround (three-view), expressions, and poses

Combine the scope, any missing required information (Section 2), and the direction confirmation of Section 3 into one question round; do not split them across several rounds.

⚠️ **Do not default to the full package.** The full package is the most expensive option; defaulting to it when the user has not explicitly asked for it is spending the user's money for them.

### Progression

These are not mutually exclusive; they build on each other:

- The full package **already includes** the Logo and IP image stages — once in the full package, do the Logo stage per `references/brand/brand-logo.md` and the IP image stage per the character design logic of `references/brand/brand-mascot.md`; **do not write a separate, shallower version inside the full package**.
- The user did the Logo first, then says "now extend it into a full set" — use the confirmed Logo directly as the full-package anchor; **do not redo the Logo**.
- The user did the mascot first, then wants merchandise — use the confirmed character turnaround directly as the unified reference image for `references/brand/ip-materials.md`; **do not redesign the character**.
- The user did the full package first, then says "I'd like to see a few more Logo options" — enter the concept exploration of `references/brand/brand-logo.md`, carrying the already confirmed brand information; **do not ask everything again from scratch**.

---

## 2. Brand Information Collection (Shared by All Branches)

**Required** (ask if missing, because the whole design grows from here):
- **Brand name** — local language + English (if it is a bilingual brand)
- **Industry / category** — determines style inference, material types, and visual language

**Optional** (infer if not given, and tell the user your inference in the reply):
- Brand tagline / slogan
- Style direction
- Color preferences
- Logo concept description (for example "a cup with an eye in the middle")
- Target audience
- **Existing Logo image** — when the user already has a Logo, **skip the Logo creation stage** and use it directly as the anchor reference image for all subsequent materials

### Inference Rules

When the user has not given them, infer in this order; do not leave them blank, and do not keep asking:

- **No style given** → match by industry + the character of the brand name (see the table below)
- **No colors given** → derive primary + secondary + neutral colors from the style direction
- **No Logo concept given** → generate a mark concept from the meaning of the brand name
- **No slogan given** → generate one from the brand positioning

### Inferring Style by Industry

| Industry | Default style | Default palette | Default visual motif |
|---|---|---|---|
| Milk tea / coffee | Neo-Swiss, bold | High-contrast color clash | Digital tech feel (progress bars, battery levels) |
| Skincare / beauty | Minimalist, understated luxury | Soft pink + gold | Organic curves |
| Streetwear / apparel | Street avant-garde | Black + neon | Graffiti / pixel |
| Food / bakery | Warm handmade | Warm brown + off-white | Hand-drawn illustration |
| Tech / internet | Futuristic minimal | Cool blue + white | Geometric lines |
| Maternity / kids | Soft and lively | Multicolor macaron | Rounded cartoon |

This table is a starting point, not an end point. The character of the brand name itself, and any clues the user gives, take priority over the table.

## 3. Direction Confirmation (Before Generating)

After inference is complete, **present the plan to the user for confirmation first**, then start generating. This step exists to keep the whole set from going in the wrong direction.

You must state clearly: style direction, color system (primary / secondary / neutral), Logo concept, slogan, and the basic IP image concept (when the scope includes it).

Then explain the order that follows: **Logo first; the remaining materials after the Logo is confirmed** — because all the remaining materials must use the confirmed Logo as a reference image.

Give the user three choices: confirm and start / adjust one item / start over.

---

## 4. Anchor Chain

Brand materials only hold up when they are consistent everywhere; every branch follows the anchor chain in `references/image/series-consistency.md` (anchor table in its Section 3). Two brand-specific points:

- **When the user already has the corresponding asset (Logo, character image), that is the anchor**; do not make a new one.
- Invariants of full-package materials: Logo mark, color system, typography system, graphic motifs.

---

## 5. General Brand Design Baselines

- **Unify the language of on-image text.** Default to the brand's target market; follow the user if they specify one. The language must be consistent across the whole set of materials.
- **Do not plagiarize.** Competitors or reference brands the user mentions serve only as methodological references (proportion logic, simplicity, tone); ⚠️ **never copy protected marks, character designs, or trade dress**.
- **Do not fabricate credentials.** ⚠️ Do not invent awards, certifications, patents, or partner logos on materials. Honor badges the user did not provide must not be drawn.
- **The Logo must scale.** The mark must hold up at very small sizes (favicon, app badge) and very large sizes (storefront sign, billboard). The test is whether it is still recognizable when shrunk very small.
- **One set of materials, one design system.** Keep colors, typography, graphic motifs, and white-space rhythm consistent across materials, so the whole set looks designed in one go.

## 6. Format and On-Image Text

- Choose the format by the material's use; each reference has specific requirements.
- The only exception to keeping specs out of the image (see SKILL.md): color swatch labels in the VI manual, where the color values themselves are the manual's content.
