---
name: multimodal-generations
description: "Use when the user asks to generate or transform images, video, music, sound effects, speech, or audio transcripts through SDKWork Generations."
owner: "sdkwork-generations"
module: "sdkwork-generations"
standards: AGENT_SKILLS_SPEC.md, SKILL_CAPABILITY_PROTOCOL_SPEC.md, MEDIA_RESOURCE_SPEC.md, PRIVACY_SPEC.md
---

# Multimodal Generations

One product entry for the `sdkwork-generations` application API. Route the request to one action,
use the matching reference for creative decisions, run the owning script, and report only what the
service returned. Images, video, music, sound effects, speech, transcription, and translation share
the same capability protocol, polling flow, idempotency rules, and failure semantics.

## When to use

Use this skill when the user asks for:

- a new image, an edit of supplied images, or a consistent image series;
- a brand logo, mascot or IP character, full visual identity package, or IP merchandise set;
- a new video from text or a supplied first frame, a digital-human video, or motion transfer;
- a short vertical product or social-media video;
- music from a description or lyrics, a sound effect, or synthesized speech;
- a transcript or English translation of an audio URL.

Do not use this skill for:

- a downloadable 3D model; this service does not expose that capability here;
- template-based image-to-video effects such as hugging, costume transformation, or holiday
  effects; this service does not expose those templates;
- pixel-preserving image processing such as cropping, denoising, upscaling, restoration, or
  background removal without regenerating the picture;
- trimming, extending, or editing an existing video — only the sampled video actions below are
  bound;
- searching, uploading, or managing Drive files, or editing a knowledge-base article.

## Inputs

- The requested outcome, user constraints, and any supplied image, video, or audio URLs with their
  roles.
- The action table below and `references/request-contract.md` for the exact JSON input, operation
  binding, polling, and output.
- `references/image.md` for image work; `references/video.md` for video; `references/audio.md` for
  music, sound, speech, and audio analysis.
- `references/brand-design.md` for logo, mascot/IP, full brand package, or IP merchandise work;
  `references/video/short-video.md` for short vertical product or social-media videos.
- `scripts/run.mjs` to create and wait; `scripts/retrieve.mjs` to continue an existing generation.
- The runtime capability bridge supplied by the signed-in application; otherwise
  `sdkwork-capability` or the executable named by `SDKWORK_CAPABILITY_BIN`.

## Workflow

1. Classify the request using the routing table. If the request mixes independent outcomes, handle
   them as separate actions rather than pretending one result contains both.
2. Read the matching modality reference. For image series or e-commerce modules, also read
   `references/image/series-consistency.md` or `references/image/ecommerce-detail.md`. Read
   `references/brand-design.md` before brand asset work and `references/video/short-video.md`
   before a short vertical video.
3. Ask once only when a required material or a material scope choice is missing. For a multi-asset
   or expensive batch, confirm the deliverable set and fixed specs before starting; a clear simple
   request proceeds with its stated values.
4. Build the JSON input for `scripts/run.mjs`. Use only fields supported by that action; omit
   unspecified optional fields. Preserve all supplied reference URLs and their user-given order.
5. Run `node scripts/run.mjs` with the JSON object on standard input. Keep the returned or supplied
   `idempotencyKey` for retries of the same create.
6. Read `status`. On `ok`, inspect `result.completed`, `result.requiresUserAction`, `result.results`,
   and `result.action`. When `result.completed` is true, deliver the returned result URLs or text;
   when `result.completed` is false, report the actual terminal state. When a job is still running,
   call `node scripts/retrieve.mjs` with `{"generationId":"..."}` and the same polling settings;
   never start a second create for that job.
7. On a non-`ok` status, stop dependent work and report the typed outcome. The runtime owns sign-in,
   consent, context, permission, balance, and grant flows. Do not collect credentials or retry a
   refused action as another action, account, or modality.
8. Review only the returned artifacts. If a value or media URL is missing, report that it was not
   produced; the prompt is not a deliverable.

## Routing

| User intent | `action` | Owning operation |
|---|---|---|
| New image from text | `image.generate` | `generations.images.textToImage` |
| Edit or derive an image from references | `image.edit` | `generations.images.imageEdit` |
| Video from text or an image | `video.generate` | `generations.videos.textToVideo` or `generations.videos.imageToVideo` |
| Digital-human video from a portrait | `video.avatar` | `generations.videos.avatar` |
| Transfer motion from a reference video | `video.motion` | `generations.videos.motionMimicry` |
| Music from text or lyrics | `music.generate` | `generations.music.textToMusic` or `generations.music.lyricsToMusic` |
| Sound effect | `soundEffect.generate` | `generations.soundEffects.create` |
| Speech synthesis | `speech.generate` | `generations.voice.speech` |
| Audio transcription | `audio.transcribe` | `generations.voice.transcription` |
| Audio translation to English | `audio.translate` | `generations.voice.translation` |

## Rules

- Follow `SKILL_CAPABILITY_PROTOCOL_SPEC.md`: use only the owning app-api operations through the
  runtime capability bridge. No login, token, raw HTTP, account, or payer logic belongs in this
  skill or its scripts.
- Use one action per invocation. Do not use an image action for video/audio work or invent an
  unbound operation. Do not switch endpoints, providers, or modalities after a failure.
- A new logical action gets a new idempotency key. A retry, resumed wait, or post-refresh replay of
  the same action reuses the original key. A timeout or unknown create outcome is reported, never
  submitted again as a fresh creation.
- Reference materials are constraints. Pass every supplied reference; never silently drop,
  reorder, sample, or substitute a text description for missing image/video/audio material. State
  each reference's role when they serve different purposes.
- Keep user-fixed attributes unchanged: subject, count, language, copy, story, duration, aspect
  ratio, voice, and source content. Fill only open choices; never render parameter notes or field
  labels into an image or video.
- Follow `MEDIA_RESOURCE_SPEC.md` for provenance and `PRIVACY_SPEC.md` for minimization. Do not
  include unrelated private names, transcripts, or source files in prompts, logs, or outputs.
- For transcription and translation, the meaningful deliverable is the returned text
  (`results[].previewText`), not an invented media URL. For generation, deliver only returned
  non-null `results[].url` values. Never invent a URL, transcript, or media result.
- A failed job is not permission to try a chain of alternative models, prompts, or modalities.
  Preserve hard constraints; report which items succeeded and where the flow stopped.
- Use the user's language for user-facing text. Do not expose vendor slugs, model ids, operation
  names, generation ids, queue mechanics, or raw API errors in user-facing copy.

## Verification

Repository maintenance, from the repository root:

```bash
node ../sdkwork-specs/tools/check-agent-skills.mjs --root .
```

A completed invocation satisfies all of these:

- the response has matching `protocolVersion` and `requestId`;
- `status` is `ok`, the selected `action` matches the routing table, and all reported output came
  from `result.results` (URL or `previewText`);
- `result.completed` is true for a successful deliverable; a still-running job is continued with the
  original `generationId`, not a second create;
- the result respects every user-fixed constraint and every supplied reference, or the discrepancy
  is explicitly reported.

## Output

Report the completed outcome, actual count, and returned artifact URLs or text. Mention a missing
result, a rejected constraint, or a partial batch plainly. Keep generation ids only for a necessary
continuation and leave no repository artifacts. The service retains generation records and media.
