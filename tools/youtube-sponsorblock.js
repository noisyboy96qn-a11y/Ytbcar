/*
 * YTCar SponsorBlock integration.
 * Independent client for the public SponsorBlock API; no Fermata source code copied.
 * SponsorBlock skips community-submitted in-video segments, not YouTube-inserted ads.
 */
(function () {
  'use strict';
  if (window.__YTCarSponsorBlockLoaded) return;
  var host = (location.hostname || '').toLowerCase();
  if (!(host === 'youtube.com' || host.endsWith('.youtube.com') ||
        host === 'youtu.be' || host.endsWith('.youtu.be'))) return;
  window.__YTCarSponsorBlockLoaded = true;

  var ENDPOINT = 'https://sponsor.ajay.app/api/skipSegments';
  var DEFAULT_CATEGORIES = [
    'sponsor', 'selfpromo', 'interaction', 'intro', 'outro',
    'preview', 'hook', 'music_offtopic'
  ];
  var state = {
    enabled: true, categories: DEFAULT_CATEGORIES.slice(), videoId: '',
    pendingId: '', loadedId: '', retryAt: 0, segments: [],
    lastSkipKey: '', lastSkipAt: 0, cache: new Map()
  };

  function validId(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value);
  }
  function idFromUrl(value) {
    try {
      var parsed = new URL(value, location.href);
      var direct = parsed.searchParams.get('v');
      if (validId(direct)) return direct;
      var parts = parsed.pathname.split('/').filter(Boolean);
      var index = parts.findIndex(function (part) {
        return part === 'shorts' || part === 'embed' || part === 'v';
      });
      if (index >= 0 && validId(parts[index + 1])) return parts[index + 1];
      if (parsed.hostname === 'youtu.be' && validId(parts[0])) return parts[0];
    } catch (error) {}
    return '';
  }
  function currentVideoId() {
    var id = idFromUrl(location.href);
    if (id) return id;
    var canonical = document.querySelector('link[rel="canonical"]');
    if (canonical) {
      id = idFromUrl(canonical.href);
      if (id) return id;
    }
    var player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    try {
      var data = player && player.getVideoData && player.getVideoData();
      if (data && validId(data.video_id)) return data.video_id;
    } catch (error) {}
    var response = window.ytInitialPlayerResponse;
    var detailsId = response && response.videoDetails && response.videoDetails.videoId;
    return validId(detailsId) ? detailsId : '';
  }
  function hashPrefix(value) {
    if (!window.crypto || !window.crypto.subtle || !window.TextEncoder) {
      return Promise.reject(new Error('Web Crypto unavailable; privacy-preserving lookup skipped'));
    }
    return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)).then(function (digest) {
      var bytes = new Uint8Array(digest);
      var hex = '';
      for (var i = 0; i < bytes.length; i++) hex += bytes[i].toString(16).padStart(2, '0');
      return hex.slice(0, 4);
    });
  }
  function normalizeSegments(input) {
    var valid = [];
    if (!Array.isArray(input)) return valid;
    input.forEach(function (entry) {
      var pair = entry && entry.segment;
      if (!Array.isArray(pair) || pair.length < 2) return;
      if (entry.actionType && entry.actionType !== 'skip') return;
      if (state.categories.indexOf(entry.category) < 0) return;
      var start = Number(pair[0]);
      var end = Number(pair[1]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return;
      valid.push({ start: start, end: end, category: entry.category || 'sponsor' });
    });
    valid.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    var merged = [];
    valid.forEach(function (segment) {
      var previous = merged[merged.length - 1];
      if (previous && segment.start <= previous.end + 0.05) {
        previous.end = Math.max(previous.end, segment.end);
      } else {
        merged.push(segment);
      }
    });
    return merged;
  }
  function fetchSegments(videoId) {
    var cacheKey = videoId + ':' + state.categories.join(',');
    var cached = state.cache.get(cacheKey);
    if (cached && cached.expires > Date.now()) {
      state.segments = cached.segments;
      state.loadedId = videoId;
      return;
    }
    if (state.pendingId === videoId || state.retryAt > Date.now()) return;
    state.pendingId = videoId;
    state.loadedId = '';
    state.segments = [];
    hashPrefix(videoId).then(function (prefix) {
      var params = new URLSearchParams();
      params.set('categories', JSON.stringify(state.categories));
      params.set('actionTypes', JSON.stringify(['skip']));
      params.set('service', 'YouTube');
      return fetch(ENDPOINT + '/' + prefix + '?' + params.toString(), {
        method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer'
      });
    }).then(function (response) {
      if (response.status === 404) return [];
      if (!response.ok) throw new Error('SponsorBlock HTTP ' + response.status);
      return response.json();
    }).then(function (payload) {
      if (state.videoId !== videoId) return;
      var segments = [];
      if (Array.isArray(payload)) {
        payload.forEach(function (entry) {
          if (entry && entry.videoID === videoId && Array.isArray(entry.segments)) {
            segments = entry.segments;
          }
        });
      }
      state.segments = normalizeSegments(segments);
      state.loadedId = videoId;
      state.cache.set(cacheKey, { segments: state.segments, expires: Date.now() + 10 * 60 * 1000 });
      if (state.cache.size > 24) state.cache.delete(state.cache.keys().next().value);
    }).catch(function () {
      state.retryAt = Date.now() + 30000;
    }).finally(function () {
      if (state.pendingId === videoId) state.pendingId = '';
    });
  }
  function playerIsShowingAd() {
    var player = document.getElementById('movie_player') || document.querySelector('.html5-video-player');
    return !!(player && (player.classList.contains('ad-showing') || player.classList.contains('ad-interrupting')));
  }
  function skipCurrentSegment(video) {
    if (!state.enabled || !video || video.ended || playerIsShowingAd() || state.segments.length === 0) return;
    var current = Number(video.currentTime);
    if (!Number.isFinite(current)) return;
    for (var i = 0; i < state.segments.length; i++) {
      var segment = state.segments[i];
      if (current < segment.start - 0.05 || current >= segment.end - 0.15) continue;
      var key = state.videoId + ':' + segment.start + ':' + segment.end;
      if (state.lastSkipKey === key && Date.now() - state.lastSkipAt < 1500) return;
      var target = segment.end;
      if (Number.isFinite(video.duration) && video.duration > 0) target = Math.min(target, video.duration - 0.1);
      if (target <= current + 0.1) return;
      state.lastSkipKey = key;
      state.lastSkipAt = Date.now();
      try {
        video.currentTime = target;
      } catch (error) {
        try {
          var player = document.getElementById('movie_player');
          if (player && typeof player.seekTo === 'function') player.seekTo(target, true);
        } catch (ignored) {}
      }
      return;
    }
  }
  function tick() {
    if (!state.enabled || state.categories.length === 0) return;
    var id = currentVideoId();
    if (!id) return;
    if (id !== state.videoId) {
      state.videoId = id;
      state.loadedId = '';
      state.pendingId = '';
      state.segments = [];
      state.lastSkipKey = '';
      state.retryAt = 0;
    }
    if (state.loadedId !== id) fetchSegments(id);
    if (state.loadedId === id) skipCurrentSegment(document.querySelector('video'));
  }
  document.addEventListener('timeupdate', function (event) {
    if (event.target && event.target.tagName === 'VIDEO') skipCurrentSegment(event.target);
  }, true);
  document.addEventListener('seeking', function (event) {
    if (event.target && event.target.tagName === 'VIDEO') skipCurrentSegment(event.target);
  }, true);
  window.addEventListener('yt-navigate-finish', tick, true);
  window.addEventListener('popstate', tick, true);
  window.YTCarSponsorBlock = {
    configure: function (options) {
      options = options || {};
      if (typeof options.enabled === 'boolean') state.enabled = options.enabled;
      if (Array.isArray(options.categories)) {
        state.categories = options.categories.filter(function (item) {
          return typeof item === 'string' && /^[a-z_]+$/.test(item);
        });
      }
      state.loadedId = '';
      state.pendingId = '';
      state.segments = [];
      state.retryAt = 0;
      tick();
    },
    status: function () {
      return { enabled: state.enabled, videoId: state.videoId, segmentCount: state.segments.length };
    }
  };
  tick();
  window.setInterval(tick, 900);
})();
