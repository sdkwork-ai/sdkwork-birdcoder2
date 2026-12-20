# Image Guidance

Use `image.generate` for a new image and `image.edit` when supplied image URLs are constraints.

## Boundaries

- An app icon is a square, single-focus system asset; a matching UI icon set is a different task.
- For a finished poster, campaign/operations poster, or visual poster design, read `poster.md` first.
  Its design-only route needs no generation call; a finished image runs through `image.generate`.
- A photo enhancement, text removal, crop, upscale, or matte is pixel-preserving processing, not
  this generative workflow.
- A product detail image, carousel hero image, and listing copy are different deliverables.
- A logo, mascot or IP character, full brand identity package, or IP merchandise set belongs to the
  brand workflow: read `brand-design.md` first and do not answer it with shallower generic prompt
  guidance.
- Read `image/series-consistency.md` when the same character, product, or subject must recur. Read
  `image/ecommerce-detail.md` for a product detail page or module stack.

## Prompt

Describe the subject, action or state, environment, visual style, lighting, composition, color,
mood, and rendering detail. Keep the description complete; do not silently alter an attribute the
user fixed. When describing a new image, state an explicit light direction and a deliberate primary
focus, composition, and controlled background. Pass a complete detailed brief through verbatim.
With references, describe what changes and state each reference's role when the roles differ. Keep
on-image copy short, with the exact requested language, punctuation, case, and placement. Avoid
field labels, font names, color codes, size annotations, guide lines, and technical notes in the
picture; put the target size in the tool request rather than the prompt text.

## Format And Fidelity

- Infer portrait, landscape, or square from the intended composition; a scene-mandated size or
  ratio wins.
- Use the vendor's `resolution` tier (for example `1K`/`2K`) when that is how the target model
  expresses output detail; use `size` and `aspectRatio` for the concrete canvas.
- Use the same aspect ratio and size across a coherent set.
- Preserve a product, person, garment, mark, or character's shape, proportions, material, color,
  and real visible text unless the user explicitly asks to change them.

## Quantity And Consistency

Generate the requested count; if unspecified, one image. For several options, keep a shared style
anchor and vary only the local choices. For a consistent series, first produce an anchor, then use
its returned URL as a reference for the later pieces; do not fan out independent text-only images.

## Editing Playbook

- Pass every supplied image in `referenceImages`, in the user's order. Say which is the primary
  image and which carries product, character, style, or background information; never drop or
  reorder a reference silently.
- For a local change, use `image.edit` with a public `mask` URL that matches the source dimensions
  and follows the vendor's mask convention. Describe only the replacement inside the editable
  region and preserve everything outside it. Put the mask in the tool request, not in the prompt.
- Common edits: replace or extend a background, remove a distracting object, restyle a scene, change
  a product color or material, swap a pose or lighting, and combine a product with a room. Give one
  edit intent per call; split independent changes into separate generations.
- Keep the aspect ratio and size consistent across a series. Use `imageCount` for variants of the
  same edit and a fixed `seed` when reproducibility is requested.
- For faces, logos, and product edits, prefer `inputFidelity: "high"` where the vendor supports it.
  Use `background: "transparent"` for cutout or sticker work and choose `outputFormat` (`png`,
  `webp`, `jpeg`) deliberately instead of assuming the vendor default.

## Review

Check the returned image, not the prompt: the named subject and elements are present, the actual
size matches the confirmed spec, requested copy is legible, and no specification text was rendered.
For a series, check frame uniformity, preserved invariants, and near-duplicate results. Report a
piece that missed the brief without pretending it succeeded.
