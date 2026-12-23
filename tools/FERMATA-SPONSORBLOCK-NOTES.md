# YoutubeCar Personal – Fermata-style ad skip + SponsorBlock

This patch targets only YoutubeCar-v17-Personal.apk.

## What changes

1. Disables the old narrow Google-domain shouldInterceptAd interceptor.
2. Replaces the previous player ad code (repeated skip-button clicking, forced muting and seeking) with a Fermata-style player-level attempt: when YouTube marks the player as ad-showing or ad-interrupting, the active video element is sought to its duration.
3. Adds a separate SponsorBlock client. It retrieves crowd-sourced in-video segments from the public SponsorBlock API and skips:
   sponsor, selfpromo, interaction, intro, outro, preview, hook and music_offtopic.
   filler is not enabled by default.
4. Uses SponsorBlock four-character SHA-256 prefix lookup; the full YouTube video ID is not sent in the API request. No cookies are sent.

## Important distinctions

- Fermata-style player seeking addresses YouTube-inserted video ads that expose the player ad state. It is not a general network ad-blocking engine and cannot promise that every ad format will be skipped.
- SponsorBlock skips community-submitted segments inside the video's content. It does not block YouTube's own ad breaks.
- If SponsorBlock is unavailable, playback fails open and continues normally.
- Categories are enabled by default for this candidate. The integration exposes YTCarSponsorBlock.configure({enabled:false}) to disable it from the page context; categories can also be changed through that API.

## Source and licensing

Fermata is GPL-3.0. This patch reimplements the observed player-level behavior independently; it does not copy Fermata source files. The SponsorBlock client is independently authored and uses the documented public SponsorBlock API. SponsorBlock API documentation:
https://github.com/ajayyy/SponsorBlock/wiki/API-Docs
https://github.com/ajayyy/SponsorBlock/wiki/K-Anonymity

## Build/signing

The workflow decodes the Personal APK with Apktool, applies the patch, rebuilds it and uploads an APK candidate. To sign it with the same certificate as the installed Personal APK (so it can update in place without uninstalling or losing app data), configure these GitHub Actions secrets:

- YTCAR_KEYSTORE_BASE64
- YTCAR_KEYSTORE_PASSWORD
- YTCAR_KEY_ALIAS
- YTCAR_KEY_PASSWORD

Without these secrets, the workflow publishes an unsigned APK only. Do not uninstall the installed app just to test an unsigned APK.
