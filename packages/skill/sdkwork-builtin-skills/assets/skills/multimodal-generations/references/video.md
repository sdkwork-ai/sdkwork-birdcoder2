# Video Guidance

Use `video.generate` for a new clip from text or a supplied first frame, `video.extend` to continue
a supplied source clip, `video.avatar` for a digital-human clip driven by text or audio, and
`video.motion` for motion transfer from a reference video. Each is a separate action; a request to
continue a clip is not a new text-to-video prompt.

For a vertical product-selling or social-media short video, also read `video/short-video.md`
before writing prompts and planning the shots. The plan, prompt, and returned footage are distinct
deliverables: a shot plan does not mean a video was assembled, and generated clips are not an
assembled edit. Assemble clips only when the user
requests that outcome and execution tools are available. Link optional music, effects, speech, or
designed overlays to the same `multimodal-generations` skill with their separate actions; do not
invoke a second music/video skill or claim that `video.generate` produces a finished edit.
Use `generationMode` to explicitly choose a supported first/last-frame or reference mode; use
`referenceAssets` `[role, url]` pairs for an audio/reference-video source that must retain its role.

## Prompt And Shot

Describe what the subject is doing or how the state changes, how the camera moves, the lighting and
mood, and the end state. Prefer one clear camera move per clip. Do not put a storyboard's multiple
events into one clip and call the whole storyboard complete. State duration, aspect ratio, and
resolution only when fixed or meaningful for the use.

## Reference Material

- Supply a first-frame image when the subject or style must be anchored; use `lastFrame` only
  together with a first frame.
- Pass supplied reference URLs in order. A text description does not replace the actual frame.
- For an avatar, supply a portrait and exactly one driver: a non-empty text prompt or an audio URL.
- For motion transfer, supply the character image and the reference video URL; do not substitute a
  text description for the motion source.
- For `video.extend`, pass the supplied source video in `referenceVideos` and describe only how the
  clip should continue in `prompt`. Keep the source video intact and do not pass `lastFrame`;
  extension is not image-to-video or a new generation.

## Parameters And Limitations

Do not guess a provider or model to force an unsupported value. A duration, aspect ratio, or
resolution that the service rejects is a limitation, not a value to hide in prose. Never silently
downgrade to a different clip, fewer frames, or a still image.

## Failure And Continuation

Video work is asynchronous and may be billed after acceptance. A timeout or interruption does not
prove the job failed. When a generation id exists, retrieve that id; do not send a second create
merely to check progress or after an unknown outcome. Report a missed or failed clip honestly and
let the user choose the next action. Never describe an unfinished clip as delivered.
