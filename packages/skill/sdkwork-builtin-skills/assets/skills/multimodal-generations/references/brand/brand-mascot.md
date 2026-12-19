# Brand Mascot / IP Character

A brand character with a face, a body, and a personality, plus a usable character asset pack.

> For brand information gathering, inference rules, and direction confirmation, see `references/brand-design.md`; for the anchor chain, see `references/image/series-consistency.md`.

## Positioning — It Is a Brand Character, Not a Logo, and Not Game Concept Art

Two boundaries together define this scene; it **deliberately sits in the middle**:

**Not an abstract logo.** Do not compress the character into a monochrome silhouette, monogram, or trademark symbol. The deliverable is **a character whose face and body are visible**. If the user wants an abstract mark → `references/brand/brand-logo.md`.

**Not game character concept art.** Do not make rendered or painterly character art, combat poses, dramatic lighting, realistic materials, or scene illustrations. If the user wants a playable character asset → that is another scene; handle it as an ordinary image per `references/image.md`.

| This scene (brand mascot) | Not — abstract logo | Not — game character |
|---|---|---|
| Full character, face + body + personality | Single-feature silhouette / monogram | Painterly character art |
| Clean flat or soft illustration coloring | Monochrome trademark | Rendered materials, dramatic lighting |
| Turnaround, expressions, simple poses | Favicon / stamp-style simplification | Action poses, backgrounds, scenes |
| Approachable, warm, brand-safe | Reads as a symbol at first glance | Reads as a hero / enemy asset |

**Hard prohibitions**: no abstract logo-style simplification, no rendered game character art, no realistic 3D, no gory combat, no busy scene backgrounds (use a solid color or simple brand-color background).

## Required Inputs

- **Brand name / what it represents** — the character must stand for something. If missing, ask for the brand name and a one-sentence summary (what it does, who it is for).
- **Style** — soft illustration vs flat vector. **Do not block on this**; default to **soft illustration** (an approachable modern mascot) and state the default; switch to flat vector when the user wants maximum reuse for icons / stickers.

Optional (infer and tell the user): use case (corporate / product / app / IP / marketing campaign / event), character archetype and personality, color constraints, reference mascots (method reference only).

## Default Style (Overridable)

**Default: soft illustration mascot** — rounded forms, soft gradients or soft cel shading, warm and approachable, likable at first glance. Clean solid color or single brand-color background.

**Switchable: flat vector mascot** — bold flat color blocks, clean outlines, minimal shading; highest reuse at small sizes and on stickers / icons / merchandise.

Either way: on-brand, likable, reproducible across views, and still clearly readable when scaled down. Lock the style in Step 1; keep it consistent across every deliverable afterward.

---

## Character Design Logic (Core Method)

The mascot must be **recognizable, likable, and reproducible**. Build it deliberately, in order:

1. **Pick an archetype** — an animal, a fantasy creature, food/an object with a face, an anthropomorphized product; pick one that fits the brand story.
2. **Define the silhouette** — a memorable body shape (round, tall, soft, sturdy) that is still recognizable as a pure silhouette. This is a **character** silhouette, not a logo-style simplification.
3. **Give signature features** — 2–3 exclusive details (ear shape, a tuft of hair, a patch of pattern, an accessory, a color block); **keep them unchanged in every image**; this is what makes the character recognizable again and again.
4. **Define personality and pose language** — such as cheerful / curious / calm; one default friendly idle pose, and how it gestures.
5. **Define colors** — a small palette tied to the brand; also plan a monochrome / simplified version for small sizes.
6. **Proportions favor likability** — usually a slightly large head, clear expressive eyes; at the same time, **avoid details the model cannot reproduce stably across views**.

When the user cites an existing mascot / IP, **use it only as a method reference** (proportion logic, likability, simplicity); **never copy a protected character's design, face, or trade dress**.

## Adapt to the Use Case

Infer the type, and adjust the character's function:

- **Corporate / brand mascot** — durable, trustworthy, works across touchpoints
- **Product mascot** — conveys the product benefit, can extend into a family
- **App character** — clear at icon size, can express in-app emotions, suits stickers
- **IP / merchandise character** — collectible appeal, potential for plush / figurine, rich expressions
- **Marketing campaign mascot** — impactful, memorable, one distinct personality point
- **Event mascot** — themed, approachable, usable for badges / wayfinding / costume reference

---

## Consistency Handoff (the Core of This Scene)

> General rules for the anchor chain are in `references/image/series-consistency.md`. This section covers only this scene's specific anchor and invariants.

- **Anchor**: the approved master design (front, neutral friendly pose, full body). Until it is locked, do not make the turnaround, expressions, or poses first.
- **Derivation scope**: every view, expression, pose, and application is generated with it as the reference image.
- **Invariants**: proportions, signature features (list each one), colors, style; change only the requested view / expression / pose / context.
- Later views tend to drift; when deriving, bring both the approved master design and already-approved views as multiple references.

Bind the approved master design to a semantic role name (such as "character master design"), and reference it by that name in all later materials.

---

## Flow

### Step 1 — Brief and Style Lock

Gather (infer defaults; ask only when blocked): brand name + use case, what it represents (audience / offering / desired personality tone), character archetype and personality (or let you propose), style (default soft illustration), color constraints and reference mascots (method reference only).

### Step 2 — Concept Characters

1. Produce **at least 4 different mascot concepts** (different archetype ideas or personality impressions), square format.
2. Each concept: full character, front 3/4 friendly pose, solid color or single brand-color background, the locked style, a clear face and likable proportions. **No logo-style simplification, no scenes, no rendered game concept art.**
3. Give each concept one sentence of personality + design rationale (silhouette recognizability, signature features).

### Step 3 — Lock the Approved Master Design

- Narrow to one preferred direction; make **targeted** reference-based revisions (adjust proportions, colors, a feature, expression) until the user accepts. Each time, bring the actual image of the previous version into the request as the reference image.
- Save that one **approved master design** (front, neutral friendly, full body) — every later asset derives from this image.

### Step 4 — Character Asset Pack (All with the Approved Master Design as Reference)

1. **Turnaround** — front / side / back (add 3/4 when useful), same character, consistent height and proportions, neutral pose, solid background.
2. **Expression set** — 6+ expressions (happy, surprised, sad, thinking, excited, sleepy, etc.), each expression exaggerated and readable when scaled down, head design kept consistent, composition suited to stickers.
3. **Basic poses** — 3–5 on-brand poses (waving, thumbs up, pointing, holding the product, idle), matching the character's personality; **no combat / action character art**.
4. Use a solid color or simple brand-color background for every image.

### Step 5 — Brand Applications

Also derived from the approved master design:
- **App icon / avatar** — the character's head or half body, placed in an icon-friendly square
- **Sticker set** — a few expression stickers, with die-cut-friendly edges
- **Packaging / merchandise mockup** — the character on restrained product / packaging samples
- **(Optional) mascot + brand name lockup** — the character alongside the accurate brand name

### Step 6 — Delivery

4+ concept characters (with rationale), the approved master design, the character asset pack (turnaround + expression set + basic poses), brand applications.
