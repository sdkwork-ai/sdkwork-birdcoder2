# Image Guidance

Use `image.generate` for a new image and `image.edit` when supplied image URLs are constraints.

## Boundaries

- An app icon is a square, single-focus system asset; a matching UI icon set is a different task.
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
user fixed. With references, describe what changes; state each reference's role when the roles
differ. Keep on-image copy short, in the requested language, and free of design notes, parameter
names, or dimensions.

## Format And Fidelity

- Infer portrait, landscape, or square from the intended composition; a scene-mandated size or
  ratio wins.
- Use the same aspect ratio and size across a coherent set.
- Preserve a product, person, garment, mark, or character's shape, proportions, material, color,
  and real visible text unless the user explicitly asks to change them.

## Quantity And Consistency

Generate the requested count; if unspecified, one image. For several options, keep a shared style
anchor and vary only the local choices. For a consistent series, first produce an anchor, then use
its returned URL as a reference for the later pieces; do not fan out independent text-only images.

## Review

Check the returned image, not the prompt: the named subject and elements are present, the actual
size matches the confirmed spec, requested copy is legible, and no specification text was rendered.
For a series, check frame uniformity, preserved invariants, and near-duplicate results. Report a
piece that missed the brief without pretending it succeeded.
