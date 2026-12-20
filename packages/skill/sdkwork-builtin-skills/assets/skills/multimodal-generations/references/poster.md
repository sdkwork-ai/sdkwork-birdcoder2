# Poster Direction And Image Generation

Choose the task before choosing a tool. Copy hierarchy and layout are design work; a generated
background or finished poster is an image-generation deliverable. Print notices, social campaigns,
and editable layouts share this one poster guide, not separate skills.

## Decide The Deliverable

- **Visual direction or editable design**: agree on purpose, audience, placement (print size or
  channel ratio), and the single action/message. Define one dominant visual idea, then the hierarchy
  (headline, supporting line, details, CTA), with size, weight, and position for the reading order
  at a glance. Specify a dominant color, one attention accent, neutrals, a type pairing, and the
  margins/grid for every zone. Deliver copy per block, the layout spec, and an asset list (logo, QR
  or product image with sizes). A copy sheet plus design spec is not a rendered poster.
- **Campaign or operations poster**: capture the offer/event, audience, channel, deadline, and next
  step. Use a hook headline, concise value statement, offer details, urgency if factual, and a CTA
  with its action channel (QR, link, or store). Adapt margins and type size to the placement:
  readable at a distance in print, useful in the first frame of a feed. Keep prices, dates, and
  claims accurate and consistent. If the next action is unclear, the message fails; keep one campaign
  per poster, and split a mixed message into a series.
- **Finished poster image**: use `image.generate`; when images are supplied as constraints, use
  `image.edit`. A clear request for a poster is sufficient authorization for that image. Agree on
  size and copy for a multi-poster set or an expensive batch before creating it. An editable design
  request does not by itself authorize image generation.

## Direct The Image

State the visual concept in one sentence before crafting the image prompt. Include the subject,
action or state, environment, style, lighting, composition, color, mood, and rendering detail;
match the requested print or social ratio, and regenerate for a material format change rather than
silently cropping. Focus on a strong first focal point, controlled background, and one accent that
carries attention. Give explicit hierarchy: the eye must read headline, supporting line, details,
and CTA in that order. Make the subject large enough for the channel and leave margins or breathing
room around type. Cut words before shrinking type; put the full copy sheet in the user-facing
answer or editable design rather than overcrowding the picture.

Keep the image's copy minimal and in the requested language, punctuation, and case. Avoid design
notes, font names, color codes, coordinates, or parameter labels in the generated image. Generated
text may be unreliable; where required copy cannot be rendered reliably, plan actual text as an
editable overlay. Do not promise lettering or a finished overlay that was not produced. Pass every
supplied logo, brand, or product image with its role and preserve its visible shape, color, and
marks unless changed by the user.

## Format Presets

Pick one placement and carry its ratio through the whole set; do not crop a generated poster into a
different channel silently.

| Placement | Request ratio / size | Copy priority |
|---|---|---|
| A4/A3 print notice | 2480×3508 (A4), 3508×4961 (A3); match print ratio | headline, date/place, action |
| Feed square | 1:1, 1080×1080 | headline, visual hook, CTA |
| Feed portrait | 4:5, 1080×1350 | headline, one proof point, CTA |
| Story / short-video cover | 9:16, 1080×1920 | first-frame hook, short headline, action |
| Web banner / hero | 16:9 or 3:2, 1920×1080 or 1536×1024 | message, brand, CTA |

For a finished poster, first generate the visual anchor (or background art) at the target ratio,
then add real editable text or use `image.edit` for a specific visual change; do not ask the model to
render a long copy sheet. Use `imageCount` only for deliberate variants, and keep the same seed and
reference roles when the set must read as one campaign.

## Check And Deliver

Return what exists: the design and its asset requests, or the actual generated poster images, copy
sheet, and final prompt. If only the design exists, say so explicitly. Review the real returned
images for readable text, the required elements, visual hierarchy, placement, aspect ratio, and the
CTA before calling a poster ready. Report pieces that missed the brief or were not produced.
