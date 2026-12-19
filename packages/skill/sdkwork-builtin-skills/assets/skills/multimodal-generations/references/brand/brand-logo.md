# Logo Design

Brand mark and premium showcase images.

> For brand information gathering, inference rules, and direction confirmation, see `references/brand-design.md`; for the anchor chain, see `references/image/series-consistency.md`.

## Scope Boundaries

**Applies to**: logo concept exploration → iterative convergence → final mark → showcase images in multiple background styles.

**Does not apply to** (these are other scenes):
- **A character with a face and body** → `references/brand/brand-mascot.md`. A logo is an abstract symbol; a mascot is a character.
- **A full set of brand materials** → `references/brand/brand-full-package.md`.
- **Vector files (SVG), web pages, packaged files**. The deliverables are raster images + showcase images.

## Required Inputs

- **Brand / product name** (local language + English, if bilingual) — without this you are blocked, because both the mark and the wordmark depend on it. Ask directly.
- **Logo type** — icon only / wordmark only / icon + wordmark lockup. This determines how to proceed. If the user cannot say, default to **icon + wordmark lockup** and state the assumption.

Optional (infer if not given and tell the user): industry / category, core concept (connection, flow, security, simplicity…), design preference (minimal ↔ complex, geometric ↔ organic, monochrome ↔ specified palette, cool ↔ warm, professional ↔ approachable).

---

## Flow

### Step 1 — Concept Exploration

**Produce at least 6 concepts**, each **genuinely different** (a different construction idea / compositional logic), not the same idea with tweaked parameters.

Draw from these directions to ensure variety:
- Geometric primitive marks
- Dot matrix / grid patterns
- Line systems / node networks
- Negative-space marks (form built from empty space)
- Monograms / initial marks
- Hybrid geometric-and-line constructions

Give each concept **one sentence of design rationale** that ties the visual to the brand concept (no empty phrases; say why this shape represents this brand).

Key points for concept prompts:
- A single centered mark, flat solid background, high contrast, clean edges, scalable vector feel, professional brand identity
- No photographic texture, no 3D bevel effects (unless the user asks)
- The wordmark must spell the brand's letters **exactly, letter by letter**, and state weight and case (such as "bold geometric sans-serif, all caps")

⚠️ This path **cannot produce a transparent background**; a clean flat solid background is enough. Do not promise transparency in the prompt.

### Step 2 — Iterative Convergence

- Help the user narrow 6+ down to 2–3 preferred directions
- Make **targeted** revisions (adjust color, spacing, weight, add gradients, refine the symbol, merge elements of two concepts)
- **Every revision must bring the actual image of the previous version into the request as the reference image**; do not refer to it by file name or verbal description
- **Do not redo the whole image** unless the user explicitly asks
- Once the user locks the final direction, **save it as the final mark** — all later showcase images must use this image as the reference. The final mark is this scene's anchor; derive from it per `references/image/series-consistency.md`

### Step 3 — Showcase Images

1. Pick **4** from the **background style library** below that match the product type and tone, and explain why each fits
2. Generate each showcase image with the final mark as the reference image:
   - Prompt requirements: use the provided logo image in full; keep shape, proportions, and colors unchanged; make it the subject in the described background scene; **do not redraw or alter the mark**
   - Choose the format by use (square or landscape)

### Step 4 — Delivery

- 6+ initial concepts (with design rationale)
- The final mark
- 4 showcase images in different background styles

---

## Background Style Library

**Dark series**
- **Absolute Void** — extreme minimalism, hardcore tech; near-black seamless space, one soft key light
- **Frosted Dome** — modern whitespace, premium products; frosted glass dome, soft diffused light, light falloff
- **Fluid Abyss** — AI-native sense of flow; dark flowing liquid / morphing forms, dynamic depth
- **Physical Studio** — studio lighting, editorial finish; dark seamless backdrop + controlled hard spotlight
- **Physical Fluid** — creative brands; metallic micro-sheen on a solid-color floor, restrained liquid reflections
- **Digital Hardware** — cyber / digital retro; dark scene + LED dot-matrix light accents

**Light series**
- **Paper Editorial** — humanist brands; specialty paper texture, print editorial layout feel
- **Iridescent Frosted Sand** — tech hardware; iridescent optical material, frosted translucency, restrained rainbow sheen
- **Morning Mist Light Field** — approachable AI products; soft morning-mist light field, light gradient
- **Sterile Studio** — algorithm-driven brands; clean bright seamless studio, spatial order, crisp shadows
- **Containerized UI** — SaaS platforms; logo presented inside a clean digital UI container / card
- **Swiss Flat** — enduring authority; absolutely flat solid-color field, Swiss-style negative space

---

## Design Principles

1. **Variety** — at least 6 genuinely different concepts, so the user has a real choice
2. **Start simple** — begin with a clean primitive; add complexity only when the concept needs it
3. **Meaningful** — every visual element must connect to the product's core concept; no pure decoration
4. **Scalable** — the mark must hold up from favicon to billboard
5. **Professional quality** — match the standard of premium brand identity
6. **Consistency** — every showcase image reuses the final mark; the mark is never redrawn or altered
