# Audio Guidance

## Music

`music.generate` creates a track from a description or from supplied lyrics. State genre, mood,
tempo, instrumentation, and vocal intent when known. Use `lyrics` when the user supplies a lyric
text; otherwise describe the track in `prompt`. `isInstrumental` removes vocals only when the user
wants an instrumental. A title and tags are optional metadata, not a substitute for the musical
description. Preserve lyrics as supplied; do not silently rewrite their language or meaning.

## Sound Effects

`soundEffect.generate` creates one short effect from a concrete description: source, action, space,
and character of the sound. Keep duration within the requested value; a longer request is not a
reason to create several sounds. `responseFormat` is used only when the user or a consuming system
needs a specific format. Return the actual audio URL; do not describe a sound that was not returned.

## Speech

`speech.generate` turns text into speech. Preserve the spoken text, language, names, and punctuation
unless the user asks for an edit. Use `voice` and `speed` only when supplied or required by the
destination. Do not invent a voice id; let the service choose its default when unspecified.

## Audio Analysis

`audio.transcribe` and `audio.translate` accept one accessible audio URL. `language` is a hint, not a
promise about detection. The returned text is the deliverable; it can arrive in
`results[].previewText` with no media URL. Do not fabricate a transcript from silence, a prompt, or a
filename. Translation is to the service's target language; do not label a translation as a
transcript or claim a language it did not return.

Never infer identity or other sensitive attributes from a voice. Do not expose an unreviewed
transcript or private audio URL beyond the user who supplied it. If the service returns an error,
report that error's typed status rather than guessing a replacement result.
