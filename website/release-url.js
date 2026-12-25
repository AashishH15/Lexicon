(function (root) {
  'use strict';

  var ALLOWED_REPO_RELEASES_PREFIX = '/aashishh15/lexicon/releases';
  var ASSET_PATH_RE = /^\/aashishh15\/lexicon\/releases\/download\/[^/]+\/[^/]+$/;
  var PAGE_PATH_RE = /^\/aashishh15\/lexicon\/releases(?:\/.*)?$/;
  var UNSAFE_CHARS_RE = /[\u0000-\u001f\u007f\\]/;
  var ENCODED_SEP_RE = /%(?:2f|5c)/i;

  function validateGitHubUrl(raw, kind) {
    if (typeof raw !== 'string') return null;
    if (raw.length === 0 || raw !== raw.trim()) return null;
    if (UNSAFE_CHARS_RE.test(raw)) return null;

    var parsed;
    try {
      parsed = new URL(raw);
    } catch (e) {
      return null;
    }

    if (parsed.protocol !== 'https:') return null;
    if (parsed.username !== '' || parsed.password !== '') return null;
    if (parsed.port !== '') return null;
    // Exact match rejects lookalike suffixes and trailing-dot hostnames.
    if (parsed.hostname !== 'github.com') return null;
    if (ENCODED_SEP_RE.test(parsed.pathname)) return null;

    var lowerPath = parsed.pathname.toLowerCase();
    if (!lowerPath.startsWith(ALLOWED_REPO_RELEASES_PREFIX)) return null;

    if (kind === 'asset') {
      if (!ASSET_PATH_RE.test(lowerPath)) return null;
    } else if (kind === 'page') {
      if (!PAGE_PATH_RE.test(lowerPath)) return null;
    } else {
      return null;
    }

    return parsed.href;
  }

  var api = { validateGitHubUrl: validateGitHubUrl };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  root.LexiconReleaseUrl = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
