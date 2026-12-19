# Vertical Short Video / Product-Selling Video

Content design for vertical social media short videos.

---

## 1. Decide the Video Type First (It Determines the Whole Structure)

The type determines the golden structure and the storyboard composition, and **is the first thing to pin down**. When the user's request has no clear type, you **must ask** (offer the types in the table below as options); do not guess — with the wrong type, the structure of the whole video is wrong. If this request also needs a batch confirmation, combine them into one question round.

| Type | Structural features | On-camera talent needed? |
|---|---|---|
| **Unboxing** | Packaging reveal → first look → key features → in use. Strong curiosity, fast pace | No (hands + product are enough) |
| **Review** | Voiceover walking through the strengths, honest weaknesses, verdict | Yes |
| **Story skit** | The product solves a pain point in a small situation (problem → struggle → product → relief) | Yes |
| **Tutorial** | Step-by-step demonstration of "how to use it / how to get this effect" | No |
| **Comparison** | Side-by-side evidence of before/after or us vs. others | No |

When the type conflicts with lower-level choices, **the type's structural conventions win**.

## 2. Golden Structure (It Determines the Storyboard Table)

Plan every video along this timeline (default total length 15–45 seconds, tightened to the user's target length):

- **0–3 s hook (mandatory, most important)** — make people stop scrolling. One striking visual + one hook line. Hook templates:
  - **Pain point**: "Still struggling with [annoying problem]? Watch this."
  - **Suspense**: "I didn't believe it until…" / "Watch till the end"
  - **Contrast**: an extreme before vs. after in the very first frame
  - **Number**: "3 reasons it sold out" / "9 bucks vs. 90 bucks, can you tell the difference?"
- **3–10 s setup / interest** — introduce the product and the promise, keep the momentum
- **10–20 s demonstration** — show it working — the core selling-point moment (in use, unboxing reveal, tutorial step, transformation process)
- **20–30 s proof / value** — results, benefit delivered, credibility (texture close-ups, before/after, "look at this")
- **Closing call to action** — tell viewers exactly what to do. **Never end without a CTA**

Each beat maps to one or more shots. Every shot must have: purpose, on-screen action, camera treatment, subtitle copy, duration.

**When only a single shot is possible** — **compress the golden structure into one shot** (usually hook + demonstration, done as one continuous action), or deliver the full structure as a planning document.

## 3. Aspect Ratio and Safe Zones

- **Portrait 9:16**
- Subject **centered or in the upper third**
- **Leave room at the top for the hook subtitle**, and **put no key content in the interaction zone at the bottom** (where the like, comment, and cart buttons sit) — that part is covered by the platform UI

## 4. Shot Design

Every shot prompt must include:

- **Composition** — rule of thirds, product subject centered, diagonal composition for dynamism, frame within a frame for focus
- **Lighting** — three-point lighting: key light about 45° from the front side, fill light to soften shadows, rim light to separate the subject from the background. Soft, even light for beauty / food; strong contrast for digital / hardcore styles
- **Camera angle by intent** — eye level = natural and approachable; top-down = clean product display; low angle = authority / premium; 45° = flattering for people
- **Camera movement** — push in (emphasis), pull out (reveal the environment), pan (sweep across a row), tracking (follow the action), orbit (rotate around the product subject to show it). **Stack sparingly**
- **Category cues** — food → steam, texture macro, warm light; beauty → clean skin texture, swatch close-ups, soft light; apparel → movement, drape, full body first then details; digital → sharp edges, screen-lighting-up shots, dark premium settings

## 5. Handling On-Camera Talent

When a person must appear on camera, **describe the on-camera talent directly in the text-to-video prompt**: write a detailed, fixed character description (face shape, age, hairstyle, clothing, expression) and **reuse it verbatim in every shot prompt**.

**Do not generate a person image first and then use it to make the video** — that intermediate person image is a common failure point (the platform blocks it).

For product shots (no talent on camera), likewise keep the product description consistent across every prompt.

Strict cross-video character consistency **depends on character consistency assets**; reusing text descriptions can only approximate it. When the user has a hard requirement for this, say so honestly; do not force it and then deliver a pile of videos whose characters do not match.

## 6. Script Writing

- **Conversational**, not written language. Speak to a single viewer (use "you")
- **Short sentences** (about 10 words or fewer each), so subtitles fit and the pace stays fast
- **Value up front** — the first sentence is the hook
- **One core message per video**, ending with a CTA
- Deliverable form: hook line → beat-by-beat voiceover → CTA line, with a time-coded subtitle list

## 7. Subtitle and Audio Plan (Delivered as a Plan, Not as Finished Footage)

- **Subtitles are mandatory**: clear bold sans-serif, sized for a phone screen, placed in the lower third, **white text with black outline** (the universal high-contrast scheme). Every voiceover line gets a subtitle, **with the hook line largest**. Keep each line short (about 10 words or fewer)
- **Audio layers**: the video itself carries the voiceover and ambient sound. **Do not put background music into the generated clips**; it is a separate post-production layer
- **Background music**: give it as a plan — match the mood (upbeat / warm / tense / inspirational) and the editing rhythm (fast cuts with fast-paced music). Recommend a **style direction** rather than specific copyrighted tracks. Do not generate music
- **Pacing**: fast cuts of 1–3 seconds suit energetic / unboxing / hook content; slower 3–8 seconds suit story / emotion / tutorial. Give an information point about every 5 seconds so attention does not drop
- **Transitions**: hard cut (default, rhythmic), fade in / fade out (soft), push-pull (emphasis). **Prefer hard cuts for product-selling videos**

---

## 8. Delivery

Implement the requirements of the sections above (hook, safe zones, structure, subtitle plan) when writing prompts and planning; then deliver per this skill's Output section.

**State the delivered form honestly** — if it is a single-shot video, say it is a single shot; when there is only a planning document, say clearly that it is a storyboard / script / subtitle plan, **not finished footage**, and do not let the user think they have a publishable video.
