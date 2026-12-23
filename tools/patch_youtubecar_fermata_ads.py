#!/usr/bin/env python3
"""Patch a decompiled YoutubeCar Personal APK with Fermata-style ad seeking and SponsorBlock."""
from __future__ import annotations
import argparse
import re
from pathlib import Path


def replace_function(source: str, start_marker: str, end_marker: str, replacement: str) -> str:
    start = source.find(start_marker)
    if start < 0:
        raise RuntimeError(f"Could not find expected JavaScript marker: {start_marker}")
    end = source.find(end_marker, start)
    if end < 0:
        raise RuntimeError(f"Could not find function boundary marker: {end_marker}")
    return source[:start] + replacement + "\n\n" + source[end:]


def patch_js(decoded: Path, sponsor_source: Path) -> dict:
    asset = decoded / "assets" / "player-bridge.js"
    if not asset.is_file():
        raise FileNotFoundError(f"Missing expected asset: {asset}")
    source = asset.read_text(encoding="utf-8")
    old_fn_start = "    function handleYoutubeAds() {"
    next_fn = "    function handleVoiceSearchAutoPlay() {"
    new_fn = r'''    // Fermata-style player ad handling: seek the active ad media element to its end.
    // No network engine, forced mute, or repeated skip-button clicking is used here.
    var lastFermataAdVideo = null;
    var lastFermataAdSeekAt = 0;
    function handleYoutubeAds() {
      var player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
      var isAd = !!(player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')));
      if (!isAd) {
        lastFermataAdVideo = null;
        return;
      }
      var video = document.querySelector('video');
      if (!video) return;
      var now = Date.now();
      if (lastFermataAdVideo === video && now - lastFermataAdSeekAt < 900) return;
      lastFermataAdVideo = video;
      lastFermataAdSeekAt = now;
      try {
        if (Number.isFinite(video.duration) && video.duration > 0 && video.currentTime < video.duration - 0.15) {
          video.currentTime = video.duration;
        }
      } catch (error) {}
    }'''
    source = replace_function(source, old_fn_start, next_fn, new_fn)
    ad_css = "        'ytm-promoted-sparkles-web-renderer, ytm-ad-slot-renderer, ytd-ad-slot-renderer, ytm-banner-promo-renderer, .ytp-ad-overlay-container, .ytp-ad-message-container { display: none !important; }',\n"
    if ad_css in source:
        source = source.replace(ad_css, "", 1)
    elif "ytm-promoted-sparkles-web-renderer" in source:
        raise RuntimeError("Found a changed ad CSS rule; refusing to remove an unexpected selector list")
    sponsor_js = sponsor_source.read_text(encoding="utf-8").strip()
    marker = "/* YTCAR_SPONSORBLOCK_INTEGRATION */"
    if marker in source:
        raise RuntimeError("SponsorBlock patch marker already exists; refusing duplicate injection")
    if not source.rstrip().endswith("})();"):
        raise RuntimeError("Unexpected player-bridge.js ending; refusing unsafe SponsorBlock injection")
    source = source.rstrip() + "\n\n" + marker + "\n" + sponsor_js + "\n"
    asset.write_text(source, encoding="utf-8")
    return {"player_bridge": str(asset), "sponsorblock_injected": True, "legacy_ad_css_removed": ad_css not in source}


def patch_smali(decoded: Path) -> dict:
    smali = decoded / "smali" / "com" / "otonoj1301" / "ytcar" / "mod" / "MediaButtonHelper.smali"
    if not smali.is_file():
        raise FileNotFoundError(f"Missing expected Smali class: {smali}")
    source = smali.read_text(encoding="utf-8")
    pattern = re.compile(
        r"(?ms)^\.method public static shouldInterceptAd\(Landroid/webkit/WebResourceRequest;\)Landroid/webkit/WebResourceResponse;\n.*?^\.end method$"
    )
    replacement = (
        ".method public static shouldInterceptAd(Landroid/webkit/WebResourceRequest;)Landroid/webkit/WebResourceResponse;\n"
        "    .locals 1\n\n"
        "    # Legacy Google-domain interception disabled; YouTube ads are handled at player level.\n"
        "    const/4 v0, 0x0\n"
        "    return-object v0\n"
        ".end method"
    )
    updated, count = pattern.subn(replacement, source, count=1)
    if count != 1:
        raise RuntimeError(f"Expected exactly one shouldInterceptAd Smali method, found {count}")
    smali.write_text(updated, encoding="utf-8")
    return {"legacy_network_interceptor_disabled": True, "smali_file": str(smali)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("decoded_dir", type=Path, help="Apktool decoded project directory")
    parser.add_argument("sponsorblock_js", type=Path, help="Independent SponsorBlock JS source")
    args = parser.parse_args()
    decoded = args.decoded_dir.resolve()
    if not decoded.is_dir():
        raise SystemExit(f"Decoded directory does not exist: {decoded}")
    if not args.sponsorblock_js.is_file():
        raise SystemExit(f"SponsorBlock source does not exist: {args.sponsorblock_js}")
    result = {"js": patch_js(decoded, args.sponsorblock_js.resolve()), "smali": patch_smali(decoded)}
    print(result)


if __name__ == "__main__":
    main()
