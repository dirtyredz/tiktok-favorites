# Plan: transcription runs on box

## Owner asks (verbatim)

| #   | Ask                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | "video transcription (faster-whisper; models faster-whisper-small / faster-whisper-large-v3-turbo) must run on box, not local-pc"                                            |
| 2   | "local-pc's Hugging Face cache ... must not come back" ; "Make the local-pc side never download Whisper models again: no local fallback, fail loudly if box is unreachable." |
| 3   | "The weekly silent scan ... must do its transcription on box."                                                                                                               |

## Chosen scope

Light change. Keep: ssh/scp transport (`src/box-reader.mjs`), box setup scripts, `cli transcribe <url>` (Skippy request for the global hook). Cut: box-mcp enrollment (dk-687d46d6, P3).

## Validation

- Metric: where Whisper executes and what exists on local-pc.
- Baseline (pre-change SHA 3786fb2): static inspection only (`git show 3786fb2:src/evidence.mjs`): the fallback spawns `uv run --offline --script ~/.claude/scripts/tiktok/watch.py` locally and reads the Whisper model from the local HF cache. Do NOT run the old code (it would recreate the HF cache on local-pc).
- Method (after SHA d6d91cb, main): (1) `node src/cli.mjs transcribe <captionless public video url>` exits 0 and COVERAGE says "on box"; box `G:\tiktok-favorites-ci\runs\` is empty afterward; (2) unreachable box: run with `TIKTOK_ANU_HOST=no-such-host-box.invalid` -> exit 2, empty stdout, one-line ERROR on stderr, no local python/uv/ffmpeg started; (3) `grep -rEi "faster_whisper|faster-whisper|huggingface|HF_HOME" src tests` has no hit outside src/box-reader.mjs and the docs; (4) `~\.cache\huggingface` absent at the end (note: a global harness hook outside this repo may recreate it when a TikTok URL appears in a prompt; if it appears, record that and its timestamps, delete it, and attribute it to that hook rather than to the repo code only if the repo code started no whisper process).
- Target: all four hold.
