(function () {
 'use strict';

 document.documentElement.classList.add('js');

 const GITHUB_REPO = 'AashishH15/Lexicon';
 const API_RELEASES_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases`;
 const RELEASES_PER_PAGE = 100;
 const MAX_RELEASE_PAGES = 10;
 const API_LATEST_RELEASE_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
 const API_REPO_URL = `https://api.github.com/repos/${GITHUB_REPO}`;
 const FALLBACK_RELEASE_PAGE = `https://github.com/${GITHUB_REPO}/releases/latest`;
 const FALLBACK_EXTENSION_RELEASES_PAGE = `https://github.com/${GITHUB_REPO}/releases`;
 const EXTENSION_STORE_STATUS = { chrome: 'live', firefox: 'live' };
 const EXTENSION_STORE_LISTINGS = {
   chrome: {
     label: 'Chrome Web Store',
     url: 'https://chromewebstore.google.com/detail/lexicon/mpobgieneiepladgdcdmjneggffjaoai',
   },
   firefox: {
     label: 'Firefox Add-ons',
     url: 'https://addons.mozilla.org/en-US/firefox/addon/lexicon-writer/',
   },
 };
 const validateGitHubUrl = (window.LexiconReleaseUrl && window.LexiconReleaseUrl.validateGitHubUrl)
 ? window.LexiconReleaseUrl.validateGitHubUrl
 : function () { return null; };

 const primaryDownloadBtn = document.getElementById('primary-download-btn');
 const primaryDownloadText = document.getElementById('primary-download-text');
 const releaseVersionText = document.getElementById('release-version');
 const downloadCountBadge = document.getElementById('download-count-badge');
 const downloadCountText = document.getElementById('download-count-text');
  const platformToggleBtn = document.getElementById('platform-toggle');
  const platformMenu = document.getElementById('platform-menu');

  let heroVisible = true;

  function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

 
 function isAppleSiliconGPU() {
 try {
 const canvas = document.createElement('canvas');
 const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
 if (!gl) return false;
 const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
 if (!debugInfo) return false;
 const renderer = gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) || '';
 return /Apple M|Apple GPU|ANGLE.*Apple/i.test(renderer);
 } catch (e) {
 return false;
 }
 }

 
 function isMobileOrTabletDevice() {
 const ua = navigator.userAgent || '';
 if (/Windows/i.test(ua) && !/Windows Phone/i.test(ua)) return false;
 if (/Mobi|Android|iPhone|iPad|iPod/i.test(ua)) return true;
 // iPadOS Safari reports a desktop Macintosh UA with multi-touch points.
 return /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
 }

 async function detectEnvironment() {
 if (isMobileOrTabletDevice()) {
 return { key: 'desktop_overview', label: 'View desktop downloads', isMobileOrTablet: true };
 }
 const ua = navigator.userAgent || '';
 const isWin = /Windows|Win32|Win64/i.test(ua);
 const isMac = /Macintosh|Mac OS X/i.test(ua);
 const isLinux = /Linux|X11/i.test(ua) && !/Android/i.test(ua);

 let arch = 'x64';

 if (navigator.userAgentData && typeof navigator.userAgentData.getHighEntropyValues === 'function') {
 try {
 const hints = await navigator.userAgentData.getHighEntropyValues(['architecture', 'bitness']);
 const hintsArch = (hints.architecture || '').toLowerCase();
 const hintsBitness = (hints.bitness || '').toString();

 if (hintsArch === 'arm' || hintsArch === 'arm64') {
 arch = 'arm64';
 } else if (hintsBitness === '32') {
 arch = 'x86';
 } else {
 arch = 'x64';
 }
 } catch (err) {
 console.warn('Client Hints detection failed:', err);
 }
 } else {
 if (/ARM64|aarch64/i.test(ua)) {
 arch = 'arm64';
 } else if (/Win64|x86_64|x64|WOW64/i.test(ua)) {
 arch = 'x64';
  } else if (/Win32/i.test(ua) && !/Win64|WOW64/i.test(ua)) {
 arch = 'x86';
 }
 }

 if (isLinux) {
 return { key: 'linux_x64', label: 'Download for Linux (DEB)' };
 }

 if (isMac) {
 const isArmMac = arch === 'arm64' || isAppleSiliconGPU() || /Macintosh.*Apple/i.test(ua);
 if (isArmMac) {
 return { key: 'mac_arm64', label: 'Download for macOS (Apple Silicon)' };
 }
 return { key: 'mac_x64', label: 'Download for macOS (Intel)' };
 }

 if (isWin) {
 if (arch === 'arm64') return { key: 'win_arm64', label: 'Download for Windows (ARM64)' };
 if (arch === 'x86') return { key: 'win_x86', label: 'Download for Windows (32-bit)' };
 return { key: 'win_x64', label: 'Download for Windows (x64)' };
 }

 return { key: 'win_x64', label: 'Download for Windows (x64)' };
 }

 
 const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

 function parseSemver(value) {
   if (typeof value !== 'string') return null;
   const match = SEMVER_RE.exec(value.trim());
   if (!match) return null;
   return {
     major: Number(match[1]),
     minor: Number(match[2]),
     patch: Number(match[3]),
     prerelease: match[4] ? match[4].split('.') : [],
   };
 }

 function compareSemver(left, right) {
   if (left.major !== right.major) return left.major < right.major ? -1 : 1;
   if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
   if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;
   const pa = left.prerelease;
   const pb = right.prerelease;
   if (pa.length === 0 && pb.length === 0) return 0;
   if (pa.length === 0) return 1;
   if (pb.length === 0) return -1;
   const len = Math.min(pa.length, pb.length);
   for (let i = 0; i < len; i++) {
     if (pa[i] === pb[i]) continue;
     const na = /^\d+$/.test(pa[i]);
     const nb = /^\d+$/.test(pb[i]);
     if (na && nb) return Number(pa[i]) < Number(pb[i]) ? -1 : 1;
     if (na !== nb) return na ? -1 : 1;
     return pa[i] < pb[i] ? -1 : 1;
   }
   if (pa.length === pb.length) return 0;
   return pa.length < pb.length ? -1 : 1;
 }

 const DESKTOP_ASSET_KEYS = ['win_x64', 'win_arm64', 'win_x86', 'mac_arm64', 'mac_x64', 'linux_x64', 'linux_flatpak'];
 const installerMeta = new Map();

 function getInstallerOs(key) {
   if (key && key.startsWith('win_')) return 'windows';
   if (key && key.startsWith('mac_')) return 'macos';
   if (key && key.startsWith('linux_')) return 'linux';
   return null;
 }

 function formatAssetSize(bytes) {
   if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
   return `~${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
 }

 function initPreClickInstallNote(env) {
   const noteEl = document.getElementById('hero-install-note');
   const textEl = document.getElementById('hero-install-note-text');
   const linkEl = document.getElementById('hero-install-note-link');
   if (!noteEl || !textEl || !linkEl) return;

   if (env.isMobileOrTablet) {
     noteEl.hidden = true;
     return;
   }

   const os = getInstallerOs(env.key);
   if (os === 'windows') {
     textEl.textContent = 'Windows may show \u201CWindows protected your PC\u201D because builds aren\u2019t code-signed yet. ';
     linkEl.textContent = 'What to expect';
     linkEl.setAttribute('href', '#support-windows');
     noteEl.hidden = false;
   } else if (os === 'macos') {
     textEl.textContent = 'macOS may say Lexicon is from an unidentified developer because builds aren\u2019t notarized yet. ';
     linkEl.textContent = 'How to open it';
     linkEl.setAttribute('href', '#support-macos');
     noteEl.hidden = false;
   } else {
     noteEl.hidden = true;
   }
 }

 function showDownloadStartedCallout(key) {
   const calloutEl = document.getElementById('download-started-callout');
   const fileEl = document.getElementById('download-started-file');
   const tipTextEl = document.getElementById('download-started-tip-text');
   const linkEl = document.getElementById('download-started-link');
   if (!calloutEl || !tipTextEl || !linkEl) return;

   const os = getInstallerOs(key);
   if (!os) return;

   const meta = installerMeta.get(key) || null;
   if (fileEl) {
     if (meta && meta.name) {
       const sizeText = formatAssetSize(meta.size);
       fileEl.textContent = sizeText ? `${meta.name} (${sizeText})` : meta.name;
       fileEl.hidden = false;
     } else {
       fileEl.textContent = '';
       fileEl.hidden = true;
     }
   }

   if (os === 'windows') {
     tipTextEl.textContent = 'Not code-signed yet \u2014 if SmartScreen appears, click More info \u2192 Run anyway. ';
     linkEl.textContent = 'See Windows setup steps';
     linkEl.setAttribute('href', '#support-windows');
   } else if (os === 'macos') {
     tipTextEl.textContent = 'Not notarized yet \u2014 if Gatekeeper blocks Lexicon, check System Settings \u2192 Privacy & Security \u2192 Open Anyway. ';
     linkEl.textContent = 'See macOS setup steps';
     linkEl.setAttribute('href', '#support-macos');
   } else if (key === 'linux_flatpak') {
     const flatpakFile = meta && meta.name ? meta.name : 'Lexicon_<version>_x86_64.flatpak';
     tipTextEl.textContent = `Install with flatpak install --user ${flatpakFile}. Models and data stay in ~/.local/share/Lexicon. `;
     linkEl.textContent = 'See Linux setup steps';
     linkEl.setAttribute('href', '#support-linux');
   } else {
     const debFile = meta && meta.name ? meta.name : 'Lexicon_*.deb';
     tipTextEl.textContent = `Open the .deb package with Software Center or run sudo apt install ./${debFile}. `;
     linkEl.textContent = 'See Linux setup steps';
     linkEl.setAttribute('href', '#support-linux');
   }

   calloutEl.hidden = false;
 }

 function initDownloadCalloutControls(env) {
   const calloutEl = document.getElementById('download-started-callout');
   const closeBtn = document.getElementById('download-started-close');
   if (closeBtn && calloutEl) {
     closeBtn.addEventListener('click', function () {
       calloutEl.hidden = true;
     });
   }
   if (primaryDownloadBtn && !env.isMobileOrTablet) {
     primaryDownloadBtn.addEventListener('click', function () {
       showDownloadStartedCallout(env.key);
     });
   }
   DESKTOP_ASSET_KEYS.forEach(function (key) {
     const el = document.getElementById(`dl-${key.replace('_', '-')}`);
     if (el) {
       el.addEventListener('click', function () {
         showDownloadStartedCallout(key);
       });
     }
   });
 }

 function findNewerBetaRelease(releases, stableTagName) {
   if (!Array.isArray(releases)) return null;
   const stableVer = parseSemver(stableTagName);
   let best = null;
   for (const rel of releases) {
     if (!rel || rel.draft || !rel.prerelease) continue;
     const ver = parseSemver(rel.tag_name);
     if (!ver) continue;
     if (stableVer && compareSemver(ver, stableVer) <= 0) continue;
     const relAssets = rel.assets || [];
     if (!DESKTOP_ASSET_KEYS.some(key => Boolean(matchAsset(relAssets, key)))) continue;
     if (!best || compareSemver(ver, best.ver) > 0) {
       best = { release: rel, ver };
     }
   }
   return best ? best.release : null;
 }

 function findNewestReleaseWithAsset(releases, key) {
   if (!Array.isArray(releases)) return null;
   let best = null;
   for (const rel of releases) {
     if (!rel || rel.draft) continue;
     const asset = matchAsset(rel.assets || [], key);
     if (!asset) continue;
     const safeUrl = validateGitHubUrl(asset.browser_download_url, 'asset');
     if (!safeUrl) continue;
     const ver = parseSemver(rel.tag_name);
     if (!ver) continue;
     if (!best || compareSemver(ver, best.ver) > 0) {
       best = { release: rel, assetUrl: safeUrl, ver };
     }
   }
   return best;
 }

 function matchAsset(assets, key) {
 if (!assets || !assets.length) return null;

 return assets.find(asset => {
 const name = asset.name.toLowerCase();
 if (name.endsWith('.sig') || name.endsWith('.json')) return false;

 if (key === 'linux_x64') {
 return name.endsWith('.deb') || (name.includes('linux') && name.endsWith('.tar.gz'));
 }
 if (key === 'linux_flatpak') {
 return name.endsWith('.flatpak') && (name.includes('x86_64') || name.includes('x64'));
 }
 if (key === 'win_x64') {
 return name.endsWith('.exe') && name.includes('x64');
 }
 if (key === 'win_arm64') {
 return name.endsWith('.exe') && (name.includes('arm64') || name.includes('aarch64'));
 }
 if (key === 'win_x86') {
 return name.endsWith('.exe') && (name.includes('x86') || name.includes('i686'));
 }
 if (key === 'mac_arm64') {
 return name.endsWith('.dmg') && (name.includes('aarch64') || name.includes('arm64'));
 }
 if (key === 'mac_x64') {
 return name.endsWith('.dmg') && (name.includes('x64') || name.includes('x86_64'));
 }

 return false;
 });
 }

 
  function hasNextReleasePage(linkHeader) {
    if (!linkHeader || typeof linkHeader !== 'string') return false;
    return linkHeader.split(',').some((entry) => {
      const params = entry.split(';').slice(1);
      return params.some((param) => {
        const match = param.trim().match(/^rel\s*=\s*(?:"([^"]+)"|([^\s;]+))$/i);
        if (!match) return false;
        const rel = (match[1] || match[2] || '').toLowerCase();
        return rel.split(/\s+/).includes('next');
      });
    });
  }

  async function fetchAllReleases() {
    const allReleases = [];
    for (let page = 1; page <= MAX_RELEASE_PAGES; page += 1) {
      const url = page === 1
        ? `${API_RELEASES_URL}?per_page=${RELEASES_PER_PAGE}`
        : `${API_RELEASES_URL}?per_page=${RELEASES_PER_PAGE}&page=${page}`;
      const res = await fetch(url).catch(() => null);
      if (!res || !res.ok) break;
      const batch = await res.json().catch(() => null);
      if (!Array.isArray(batch) || batch.length === 0) break;
      allReleases.push(...batch);
      // GitHub Link headers point to /repositories/<id>/releases, so check rel="next" and build the trusted URL above.
      if (!hasNextReleasePage(res.headers && res.headers.get('link'))) break;
    }
    return allReleases;
  }

 async function initReleaseInfo() {
    const env = await detectEnvironment();

    if (primaryDownloadText) {
      primaryDownloadText.textContent = env.label;
    }

    initPreClickInstallNote(env);
    initDownloadCalloutControls(env);

    const mobileNote = document.querySelector('.hero-mobile-note');
    if (env.isMobileOrTablet) {
      if (mobileNote) mobileNote.classList.add('is-visible');
      if (primaryDownloadBtn) {
        primaryDownloadBtn.href = '#platform-toggle';
        primaryDownloadBtn.addEventListener('click', function (e) {
          e.preventDefault();
          e.stopPropagation();
          if (platformToggleBtn && typeof platformToggleBtn.scrollIntoView === 'function') {
            platformToggleBtn.scrollIntoView({ block: 'center', behavior: 'instant' });
          }
          setPlatformMenuOpen(true, false);
        });
      }
    }

    try {
      const [latestRes, releases] = await Promise.all([
        fetch(API_LATEST_RELEASE_URL).catch(() => null),
        fetchAllReleases(),
      ]);

      let latestRelease = null;
      if (latestRes && latestRes.ok) {
        latestRelease = await latestRes.json();
      }

      if (!latestRelease && Array.isArray(releases) && releases.length > 0) {
        latestRelease = releases.find((r) => !r.prerelease && !r.draft) || releases[0];
      }
      if (!latestRelease) throw new Error("Could not fetch release info from GitHub API");

      const stableTagName = latestRelease.tag_name || 'v0.11.0';
      const newerBeta = findNewerBetaRelease(releases, stableTagName);
      const primaryRelease = newerBeta || latestRelease;
      const isPreReleasePrimary = Boolean(primaryRelease.prerelease);
      const primaryTagName = primaryRelease.tag_name || stableTagName;
      const primaryAssets = primaryRelease.assets || [];

 if (releaseVersionText) {
 releaseVersionText.textContent = isPreReleasePrimary
   ? `Pre-release: ${primaryTagName}`
   : `Latest version: ${primaryTagName}`;
 }

 const releaseBetaBadge = document.getElementById('release-beta-badge');
 if (releaseBetaBadge) {
   releaseBetaBadge.hidden = !isPreReleasePrimary;
 }
 const primaryBetaBadge = document.getElementById('primary-beta-badge');
 if (primaryBetaBadge) {
   primaryBetaBadge.hidden = !isPreReleasePrimary || Boolean(env.isMobileOrTablet);
 }

 const betaReleaseNote = document.getElementById('beta-release-note');
 const betaReleaseLink = document.getElementById('beta-release-link');
 if (betaReleaseNote && betaReleaseLink) {
   if (isPreReleasePrimary && !latestRelease.prerelease) {
     const safeStableUrl = validateGitHubUrl(latestRelease.html_url, 'page');
     betaReleaseLink.textContent = stableTagName;
     betaReleaseLink.href = safeStableUrl || FALLBACK_RELEASE_PAGE;
     betaReleaseNote.hidden = false;
   } else {
     betaReleaseNote.hidden = true;
   }
 }

 let totalDownloads = 0;
 if (Array.isArray(releases)) {
 releases.forEach(rel => {
 if (rel.assets && Array.isArray(rel.assets)) {
 rel.assets.forEach(asset => {
 totalDownloads += (asset.download_count || 0);
 });
 }
 });
 } else {
 totalDownloads = primaryAssets.reduce((sum, asset) => sum + (asset.download_count || 0), 0);
 }

 const roundedDownloads = Math.floor(totalDownloads / 5) * 5;
 if (downloadCountBadge && downloadCountText && roundedDownloads > 0) {
 downloadCountText.textContent = `${roundedDownloads}+ downloads`;
 downloadCountBadge.style.visibility = 'visible';
 }
 const trustDownloads = document.getElementById('trust-downloads');
 if (trustDownloads && roundedDownloads > 0) {
   trustDownloads.textContent = roundedDownloads + '+';
 }

 const matchedPrimary = matchAsset(primaryAssets, env.key);
 if (primaryDownloadBtn && !env.isMobileOrTablet) {
 const assetUrl = matchedPrimary && validateGitHubUrl(matchedPrimary.browser_download_url, 'asset');
 const pageUrl = validateGitHubUrl(primaryRelease.html_url, 'page');
 primaryDownloadBtn.href = assetUrl || pageUrl || FALLBACK_RELEASE_PAGE;
 }

  const flatpakBetaBadge = document.getElementById('dl-linux-flatpak-beta');
  DESKTOP_ASSET_KEYS.forEach(key => {
  const asset = matchAsset(primaryAssets, key);
  const el = document.getElementById(`dl-${key.replace('_', '-')}`);
  if (!el) return;
  const safeAssetUrl = asset && validateGitHubUrl(asset.browser_download_url, 'asset');
  if (key === 'linux_flatpak') {
    if (safeAssetUrl) {
      el.href = safeAssetUrl;
      installerMeta.set(key, { name: asset.name, size: asset.size });
      if (flatpakBetaBadge) flatpakBetaBadge.hidden = !isPreReleasePrimary;
    } else {
      const fallbackFlatpak = findNewestReleaseWithAsset(releases, 'linux_flatpak');
      if (fallbackFlatpak) {
        el.href = fallbackFlatpak.assetUrl;
        const fbAsset = matchAsset(fallbackFlatpak.release.assets || [], 'linux_flatpak');
        if (fbAsset) installerMeta.set(key, { name: fbAsset.name, size: fbAsset.size });
        if (flatpakBetaBadge) flatpakBetaBadge.hidden = !fallbackFlatpak.release.prerelease;
      } else {
        el.href = FALLBACK_RELEASE_PAGE;
        if (flatpakBetaBadge) flatpakBetaBadge.hidden = true;
      }
    }
    return;
  }
  if (safeAssetUrl && asset) {
    installerMeta.set(key, { name: asset.name, size: asset.size });
  }
  el.href = safeAssetUrl || FALLBACK_RELEASE_PAGE;
  });

  // Fallback GitHub release links shown while store listings are in review.
  // Never overwrite #dl-extension-chrome or #dl-extension-firefox store buttons.
  let extensionRelease = latestRelease;
  if (Array.isArray(releases)) {
  const withExtension = releases.find(rel => rel.assets && rel.assets.some(a => /^lexicon-(chrome|firefox)-/i.test(a.name)));
  if (withExtension) extensionRelease = withExtension;
  }
  const extensionAssets = extensionRelease.assets || [];
  const chromeGithubLink = document.getElementById('dl-extension-chrome-github');
  const firefoxGithubLink = document.getElementById('dl-extension-firefox-github');
  const extensionTagEl = document.getElementById('extension-github-release-tag');
  const extensionPkgVersionEl = document.getElementById('extension-github-pkg-version');
  const chromeGithubAsset = extensionAssets.find(a => /^lexicon-chrome-(?!.*-cws\.zip$).*\.zip$/i.test(a.name));
  const firefoxGithubAsset =
  extensionAssets.find(a => /^lexicon-firefox-.*\.xpi$/i.test(a.name)) ||
  extensionAssets.find(a => /^lexicon-firefox-.*\.zip$/i.test(a.name));
  const safeChromeGithubUrl = chromeGithubAsset && validateGitHubUrl(chromeGithubAsset.browser_download_url, 'asset');
  const safeFirefoxGithubUrl = firefoxGithubAsset && validateGitHubUrl(firefoxGithubAsset.browser_download_url, 'asset');
  if (chromeGithubLink) chromeGithubLink.href = safeChromeGithubUrl || FALLBACK_EXTENSION_RELEASES_PAGE;
  if (firefoxGithubLink) firefoxGithubLink.href = safeFirefoxGithubUrl || FALLBACK_EXTENSION_RELEASES_PAGE;
  if (extensionTagEl && extensionRelease.tag_name && (safeChromeGithubUrl || safeFirefoxGithubUrl)) {
  extensionTagEl.textContent = extensionRelease.tag_name;
  }
  const matchedExtAsset = (safeChromeGithubUrl && chromeGithubAsset) || (safeFirefoxGithubUrl && firefoxGithubAsset) || null;
  if (extensionPkgVersionEl && matchedExtAsset) {
    const verMatch = /^lexicon-(?:chrome|firefox)-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.(?:zip|xpi)$/i.exec(matchedExtAsset.name);
    if (verMatch) {
      const pkgVer = verMatch[1];
      const pkgSemver = parseSemver(pkgVer);
      const targetSemver = parseSemver('0.1.1');
      const isOlder = pkgSemver && targetSemver && compareSemver(pkgSemver, targetSemver) < 0;
      extensionPkgVersionEl.textContent = (isOlder ? 'Earlier v' : 'v') + pkgVer;
    }
  }

 } catch (err) {
 console.warn('Could not fetch GitHub release details automatically:', err);
 if (primaryDownloadBtn && !env.isMobileOrTablet) {
 primaryDownloadBtn.href = FALLBACK_RELEASE_PAGE;
 }
 if (releaseVersionText) {
 releaseVersionText.textContent = 'Latest release on GitHub';
 }
  // Leave the live download count hidden when GitHub is unavailable.
 const chromeGithubLink = document.getElementById('dl-extension-chrome-github');
 const firefoxGithubLink = document.getElementById('dl-extension-firefox-github');
 if (chromeGithubLink) chromeGithubLink.href = FALLBACK_EXTENSION_RELEASES_PAGE;
 if (firefoxGithubLink) firefoxGithubLink.href = FALLBACK_EXTENSION_RELEASES_PAGE;
 const betaReleaseNote = document.getElementById('beta-release-note');
 if (betaReleaseNote) betaReleaseNote.hidden = true;
 const releaseBetaBadge = document.getElementById('release-beta-badge');
 if (releaseBetaBadge) releaseBetaBadge.hidden = true;
 const primaryBetaBadge = document.getElementById('primary-beta-badge');
 if (primaryBetaBadge) primaryBetaBadge.hidden = true;
 const flatpakBetaBadge = document.getElementById('dl-linux-flatpak-beta');
 if (flatpakBetaBadge) flatpakBetaBadge.hidden = true;
 }
 }

 
 async function initStarsBadge() {
 const starsContainer = document.getElementById('github-stars-container');
 const starsCountText = document.getElementById('github-stars-count');
 if (!starsContainer || !starsCountText) return;

 try {
 const response = await fetch(API_REPO_URL);
 if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`);
 const data = await response.json();
 const stars = data.stargazers_count;
 if (typeof stars === 'number') {
 starsCountText.textContent = stars;
 starsContainer.style.display = 'inline-flex';
 const trustStars = document.getElementById('trust-stars');
 if (trustStars) trustStars.textContent = String(stars);
 }
 } catch (err) {
 console.warn('Could not fetch GitHub repository stars automatically:', err);
  // Leave the live star count hidden when GitHub is unavailable.
  starsContainer.style.display = 'none';
 }
 }

 
 function positionPlatformMenu() {
 if (!platformToggleBtn || !platformMenu || !platformMenu.classList.contains('active')) return;
 platformMenu.classList.remove('open-up');
 platformMenu.style.removeProperty('--platform-menu-max-h');
 const anchorEl = platformMenu.offsetParent || platformToggleBtn;
 const anchorRect = anchorEl.getBoundingClientRect();
 const menuHeight = platformMenu.scrollHeight;
 const margin = 16;
 const navEl = document.getElementById('navbar');
 const navBottom = navEl ? Math.max(0, navEl.getBoundingClientRect().bottom) : 0;
 const spaceBelow = window.innerHeight - anchorRect.bottom - margin - 8;
 const spaceAbove = anchorRect.top - navBottom - margin - 8;
 if (spaceBelow < menuHeight && spaceAbove > spaceBelow) {
 platformMenu.classList.add('open-up');
 platformMenu.style.setProperty('--platform-menu-max-h', Math.max(100, Math.floor(spaceAbove)) + 'px');
 } else {
 platformMenu.style.setProperty('--platform-menu-max-h', Math.max(100, Math.floor(spaceBelow)) + 'px');
 }
 }

 function setPlatformMenuOpen(open, restoreFocus) {
 if (!platformToggleBtn || !platformMenu) return;
 platformMenu.classList.toggle('active', open);
 platformToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
 if (open) {
 positionPlatformMenu();
 } else {
 platformMenu.classList.remove('open-up');
 platformMenu.style.removeProperty('--platform-menu-max-h');
 if (restoreFocus) platformToggleBtn.focus();
 }
 }

 function initPlatformDropdown() {
 if (!platformToggleBtn || !platformMenu) return;

 platformToggleBtn.addEventListener('click', function (e) {
 e.stopPropagation();
 setPlatformMenuOpen(!platformMenu.classList.contains('active'), false);
 });

 platformMenu.querySelectorAll('a').forEach(function (item) {
 item.addEventListener('click', function () {
 setPlatformMenuOpen(false, false);
 });
 });

 document.addEventListener('keydown', function (e) {
 if (e.key === 'Escape' && platformMenu.classList.contains('active')) {
 e.preventDefault();
 setPlatformMenuOpen(false, true);
 }
 });

 document.addEventListener('click', function (e) {
 if (platformMenu.classList.contains('active') && !platformMenu.contains(e.target) && e.target !== platformToggleBtn) {
 setPlatformMenuOpen(false, false);
 }
 });

 window.addEventListener('resize', positionPlatformMenu, { passive: true });
 }

  function initSmoothScroll() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (typeof window.Lenis === 'undefined') return;

  const lenis = new Lenis({
  duration: 1.15,
  smoothWheel: true,
  });

  function raf(time) {
  lenis.raf(time);
  requestAnimationFrame(raf);
  }
  requestAnimationFrame(raf);

  document.querySelectorAll('a[href^="#"]').forEach(function (link) {
  link.addEventListener('click', function (e) {
  const href = link.getAttribute('href');
  if (href === '#') {
  e.preventDefault();
  lenis.scrollTo(0);
  return;
  }
  const target = document.querySelector(href);
  if (!target) return;
  e.preventDefault();
  lenis.scrollTo(target, { offset: -92 });
  });
  });
  }

  function initRevealAnimations() {
  const revealSelector =
  '.section-header, .bento-card, .proofread-live, .editor-live, .export-live-card, .appearance-live-card, .extension-live-card, .extension-card, .manifesto-card, .tutorial-card, .privacy-card, .faq-item, .setup-step-box, .support-card, .privacy-comparison-table, .footer';
 const revealEls = Array.prototype.slice.call(document.querySelectorAll(revealSelector));

 if (!('IntersectionObserver' in window)) {
 revealEls.forEach(function (el) { el.classList.add('reveal', 'visible'); });
 return;
 }

 const observer = new IntersectionObserver(function (entries) {
 entries.forEach(function (entry) {
 if (!entry.isIntersecting) return;
 const el = entry.target;
 const siblings = Array.prototype.slice.call(el.parentElement.children)
 .filter(function (n) { return n.classList && n.classList.contains('reveal'); });
 const index = siblings.indexOf(el);
 el.style.transitionDelay = Math.min(index * 80, 400) + 'ms';
 el.classList.add('visible');
 observer.unobserve(el);
 });
 }, { threshold: 0.08, rootMargin: '0px 0px -32px 0px' });

  revealEls.forEach(function (el) {
  el.classList.add('reveal');
  Array.prototype.forEach.call(el.children, function (child, i) {
  child.style.setProperty('--ci', String(i));
  });
  observer.observe(el);
  });
  }

  function initHeroVisibility() {
  const targets = [
  document.querySelector('.proofread-live'),
  document.querySelector('.editor-live')
  ].filter(function (el) { return !!el; });
  if (!targets.length || !('IntersectionObserver' in window)) return;
  const observer = new IntersectionObserver(function (entries) {
  heroVisible = entries.some(function (e) { return e.isIntersecting; });
  }, { threshold: 0.05 });
  targets.forEach(function (el) { observer.observe(el); });
  }

  function initTypingDemo() {
  const typeEl = document.querySelector('.pl-type');
  const caret = document.querySelector('.pl-caret');
  const chip = document.querySelector('.proofread-chip');
  const chipLabel = document.querySelector('.proofread-chip-label');
  const chipFix = document.querySelector('.proofread-chip-fix');
  const chipApply = document.querySelector('.chip-apply');
  const metricsEl = document.querySelector('.proofread-live-metrics');
  if (!typeEl || !caret || !chip) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const scripts = [
  { text: 'The quik brown fox jumps over the lazy dog.', err: 'quik', fix: 'quick', label: 'Spelling', clarityBefore: 74 },
  { text: "Its a calm, private way to write your first draft.", err: 'Its', fix: "It's", label: 'Grammar', clarityBefore: 79 },
  { text: 'The report was written by the team in under an hour.', err: 'was written by the team', fix: 'the team wrote', label: 'Passive voice', clarityBefore: 71 },
  { text: 'At the end of the day, we need to deliver on time.', err: 'At the end of the day', fix: 'Ultimately', label: 'Clich\u00E9', clarityBefore: 76 },
  { text: 'I think the report is solid. I think we can ship it.', err: 'I think we can ship it', fix: 'We can ship it', label: 'Repetitive opener', clarityBefore: 70 }
  ];

  function updateMetrics(clarity, count) {
  if (!metricsEl) return;
  metricsEl.textContent = 'Clarity ' + clarity + ' \u00B7 ' + count + (count === 1 ? ' char' : ' chars');
  }

  if (reduced) {
  typeEl.textContent = scripts[0].text.replace(scripts[0].err, scripts[0].fix);
  const staticCount = scripts[0].text.length - scripts[0].err.length + scripts[0].fix.length;
  updateMetrics(100, staticCount);
  return;
  }

  function typeScript(script) {
  return new Promise(function (resolve) {
  typeEl.innerHTML = '';
  const errStart = script.text.indexOf(script.err);
  const errEnd = errStart + script.err.length;
  let i = 0;
  let errSpan = null;
  const out = document.createElement('span');
  typeEl.appendChild(out);
  function tick() {
  if (i >= script.text.length) { setTimeout(resolve, 300); return; }
  const ch = script.text.charAt(i);
  if (i === errStart) {
  errSpan = document.createElement('span');
  errSpan.className = 'err';
  out.appendChild(errSpan);
  }
  const holder = (errSpan && i < errEnd) ? errSpan : out;
  holder.appendChild(document.createTextNode(ch));
  i += 1;
  updateMetrics(script.clarityBefore, i);
  setTimeout(tick, 32 + Math.random() * 28);
  }
  tick();
  });
  }

  async function applyFix(script) {
  await sleep(500);
  const errEl = typeEl.querySelector('.err');
  if (errEl) {
  errEl.classList.remove('err');
  errEl.classList.add('fixed');
  errEl.textContent = script.fix;
  }
  chipApply.textContent = 'Applied';
  chip.classList.add('chip-applied');
  const finalCount = script.text.length - script.err.length + script.fix.length;
  updateMetrics(100, finalCount);
  }

  async function runLoop() {
  let s = 0;
  while (true) {
  if (!heroVisible) { await sleep(500); continue; }
  const script = scripts[s % scripts.length];
  s += 1;
  updateMetrics(script.clarityBefore, 0);
  await typeScript(script);
  await sleep(650);
  chipLabel.textContent = script.label;
  chipFix.textContent = script.err + ' \u2192 ' + script.fix;
  chip.classList.add('chip-show');
  await applyFix(script);
  await sleep(1900);
  chip.classList.remove('chip-show', 'chip-applied');
  chipApply.textContent = 'Apply';
  typeEl.innerHTML = '';
  }
  }

  setTimeout(runLoop, 2400);
  }

  function initEditorDemo() {
  const typeEl = document.querySelector('.el-type');
  const sceneWrap = document.querySelector('.el-scene-wrap');
  const palette = document.querySelector('.cmd-palette');
  const metric = document.querySelector('[data-editor-metric]');
  if (!typeEl || !sceneWrap || !palette) return;

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const scripts = [
  {
  cmd: 'math',
  prefix: 'The area of a circle is ',
  metric: 'LaTeX \u00B7 KaTeX math',
  scene: '<div class="el-scene el-scene-math">A = \u03C0r\u00B2</div>'
  },
  {
  cmd: 'quote',
  prefix: 'Add a moment of calm: ',
  metric: 'Slash commands',
  scene: '<div class="el-scene el-scene-quote">A quiet desk, a clear page, nothing else.</div>'
  },
  {
  cmd: 'table',
  prefix: 'Chapter status: ',
  metric: 'Rich tables',
  scene: '<table class="el-scene el-scene-table"><thead><tr><th>Task</th><th>Status</th></tr></thead><tbody><tr><td>Chapter 3</td><td>In progress</td></tr><tr><td>Proofread pass</td><td>Done</td></tr></tbody></table>'
  }
  ];

  const rows = Array.prototype.slice.call(palette.querySelectorAll('.cmd-row'));

  if (reduced) {
  typeEl.textContent = scripts[0].prefix + '/' + scripts[0].cmd;
  sceneWrap.innerHTML = scripts[0].scene;
  sceneWrap.style.maxHeight = (sceneWrap.scrollHeight + 2) + 'px';
  return;
  }

  function typeText(text, done) {
  let i = 0;
  function tick() {
  if (i >= text.length) { done(); return; }
  typeEl.appendChild(document.createTextNode(text.charAt(i)));
  i += 1;
  setTimeout(tick, 34 + Math.random() * 26);
  }
  tick();
  }

  async function runLoop() {
  let s = 0;
  while (true) {
  if (!heroVisible) { await sleep(500); continue; }
  const script = scripts[s % scripts.length];
  s += 1;
  typeEl.innerHTML = '';
  sceneWrap.style.maxHeight = '0px';
  sceneWrap.innerHTML = '';
  palette.classList.remove('show');
  if (metric) metric.textContent = script.metric;
  await new Promise(function (resolve) { typeText(script.prefix, resolve); });
  typeEl.appendChild(document.createTextNode('/'));
  palette.classList.add('show');
  await sleep(420);
  await new Promise(function (resolve) {
  let i = 0;
  function tick() {
  if (i >= script.cmd.length) { resolve(); return; }
  const ch = script.cmd.charAt(i);
  typeEl.appendChild(document.createTextNode(ch));
  i += 1;
  const partial = script.cmd.slice(0, i);
  rows.forEach(function (row) {
  const active = row.getAttribute('data-cmd').indexOf(partial) === 0;
  row.classList.toggle('active', active);
  });
  setTimeout(tick, 85);
  }
  tick();
  });
  await sleep(350);
  palette.classList.remove('show');
  sceneWrap.innerHTML = script.scene;
  sceneWrap.style.maxHeight = (sceneWrap.scrollHeight + 2) + 'px';
  await sleep(2600);
  }
  }

  setTimeout(runLoop, 2400);
  }

  function initExportStudioDemo() {
    const card = document.getElementById('export-demo-card');
    if (!card) return;

    const formatButtons = Array.prototype.slice.call(card.querySelectorAll('.export-chip'));
    const themeButtons = Array.prototype.slice.call(card.querySelectorAll('.export-preset-chip'));
    const previewBox = document.getElementById('export-live-preview');
    const titleEl = document.getElementById('export-snippet-title');
    const textEl = document.getElementById('export-snippet-text');
    const docTag = document.getElementById('export-doc-tag');
    const metricsText = document.getElementById('export-metrics-text');
    const progressFill = document.getElementById('export-progress-fill');
    const statusBadge = document.getElementById('export-status-badge');

    const themesData = {
      academic: {
        tag: 'Academic Paper Template',
        title: 'A Quantitative Analysis of Local-First Systems',
        text: 'Abstract. Local-first software architectures eliminate remote cloud dependencies, preserve user data privacy, and deliver responsive typing.',
        class: 'theme-academic'
      },
      novel: {
        tag: 'Novel Manuscript Template',
        title: 'Chapter 1: The Midnight Call',
        text: 'The rain tapped rhythmically against the window pane. Arthur sat at his mahogany desk, staring at the blank sheet of paper before him...',
        class: 'theme-novel'
      },
      minimalist: {
        tag: 'Minimalist Blog Post',
        title: 'Designing for Quiet Focus in Modern Web Apps',
        text: 'Great interfaces don’t shout. They step out of the way, giving your prose maximum breathing room and visual calm.',
        class: 'theme-minimalist'
      },
      executive: {
        tag: 'Executive Summary Brief',
        title: 'Q3 Product Strategy & Privacy Compliance Report',
        text: 'Key Takeaways: Local-first AI rewrites can support a privacy review without requiring a cloud writing service.',
        class: 'theme-executive'
      }
    };

    const formatsData = {
      pdf: 'PDF export · Selectable text layer',
      epub: 'EPUB 3 · Reflowable eBook',
      docx: 'DOCX · Tracked Changes Redlines',
      html: 'HTML · Self-Contained Web Document'
    };

    let activeFormat = 'pdf';
    let activeTheme = 'academic';
    let autoTimer = null;
    const themeKeys = ['academic', 'novel', 'minimalist', 'executive'];
    const formatKeys = ['pdf', 'epub', 'docx', 'html'];
    let lastCombo = null;
    let autoPauseUntil = 0;
    const AUTO_RESUME_DELAY = 10000;

    function triggerExportAnimation(fmtKey) {
      if (!progressFill) return;
      progressFill.style.transition = 'none';
      progressFill.style.width = '0%';
      progressFill.style.opacity = '1';
      setTimeout(function () {
        progressFill.style.transition = 'width 0.8s ease';
        progressFill.style.width = '100%';
        if (statusBadge) statusBadge.textContent = 'Rendering ' + fmtKey.toUpperCase() + '\u2026';
        setTimeout(function () {
          if (statusBadge) statusBadge.textContent = 'Export Complete ✓';
          setTimeout(function () {
            progressFill.style.transition = 'opacity 0.4s ease';
            progressFill.style.opacity = '0';
            setTimeout(function () {
              progressFill.style.width = '0%';
              progressFill.style.opacity = '1';
              if (statusBadge) statusBadge.textContent = 'Ready for 1-click export';
            }, 400);
          }, 600);
        }, 800);
      }, 20);
    }

    function updateState(formatKey, themeKey, isUserClick) {
      activeFormat = formatKey || activeFormat;
      activeTheme = themeKey || activeTheme;

      formatButtons.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-format') === activeFormat);
      });

      themeButtons.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-theme') === activeTheme);
      });

      if (metricsText && formatsData[activeFormat]) {
        metricsText.textContent = formatsData[activeFormat];
      }

      const tData = themesData[activeTheme];
      if (tData && previewBox) {
        previewBox.className = 'export-live-snippet-box ' + tData.class;
        if (docTag) docTag.textContent = tData.tag;
        if (titleEl) titleEl.textContent = tData.title;
        if (textEl) textEl.textContent = tData.text;
      }

      triggerExportAnimation(activeFormat);

      // User picks only pause the auto-cycle; it resumes on its own after
      // a while (same behavior as the Appearance Studio widget).
      if (isUserClick) {
        autoPauseUntil = Date.now() + AUTO_RESUME_DELAY;
        lastCombo = { format: activeFormat, theme: activeTheme };
      }
    }

    const liveBar = card.querySelector('.proofread-live-bar');
    const previewHeader = card.querySelector('.export-preview-header');

    // Lock bar, header, and preview heights to their tallest state so auto-cycling
    // themes, formats, and export status pills never push mobile content up or down.
    function lockExportHeights() {
      const savedClass = previewBox ? previewBox.className : '';
      const savedTag = docTag ? docTag.textContent : '';
      const savedTitle = titleEl ? titleEl.textContent : '';
      const savedText = textEl ? textEl.textContent : '';
      const savedMetric = metricsText ? metricsText.textContent : '';
      const savedStatus = statusBadge ? statusBadge.textContent : '';

      if (liveBar && metricsText) {
        liveBar.style.minHeight = '';
        let maxBar = 0;
        formatKeys.forEach(function (fmt) {
          metricsText.textContent = formatsData[fmt];
          maxBar = Math.max(maxBar, liveBar.offsetHeight);
        });
        metricsText.textContent = savedMetric;
        if (maxBar > 0) liveBar.style.minHeight = maxBar + 'px';
      }

      if (previewHeader && docTag && statusBadge) {
        previewHeader.style.minHeight = '';
        let maxHeader = 0;
        const statusSamples = ['Ready for 1-click export', 'Rendering DOCX\u2026', 'Export Complete \u2713'];
        themeKeys.forEach(function (key) {
          docTag.textContent = themesData[key].tag;
          statusSamples.forEach(function (statusText) {
            statusBadge.textContent = statusText;
            maxHeader = Math.max(maxHeader, previewHeader.offsetHeight);
          });
        });
        docTag.textContent = savedTag;
        statusBadge.textContent = savedStatus;
        if (maxHeader > 0) previewHeader.style.minHeight = maxHeader + 'px';
      }

      if (previewBox && titleEl && textEl) {
        previewBox.style.minHeight = '';
        let maxPreview = 0;
        themeKeys.forEach(function (key) {
          const tData = themesData[key];
          previewBox.className = 'export-live-snippet-box ' + tData.class;
          titleEl.textContent = tData.title;
          textEl.textContent = tData.text;
          maxPreview = Math.max(maxPreview, previewBox.offsetHeight);
        });
        previewBox.className = savedClass;
        titleEl.textContent = savedTitle;
        textEl.textContent = savedText;
        if (maxPreview > 0) previewBox.style.minHeight = maxPreview + 'px';
      }
    }

    function scheduleExportHeightLock() {
      const fontsReady = (document.fonts && document.fonts.ready) || Promise.resolve();
      const fallback = setTimeout(lockExportHeights, 2000);
      fontsReady.then(function () {
        clearTimeout(fallback);
        lockExportHeights();
      });
    }

    let exportResizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(exportResizeTimer);
      exportResizeTimer = setTimeout(scheduleExportHeightLock, 150);
    });

    lockExportHeights();
    scheduleExportHeightLock();

    formatButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        updateState(btn.getAttribute('data-format'), activeTheme, true);
      });
    });

    themeButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        updateState(activeFormat, btn.getAttribute('data-theme'), true);
      });
    });

    // Random walk through all 16 combinations (4 formats x 4 themes), never
    // showing the exact combo twice in a row; user picks pause the walk,
    // and it resumes on its own after a while. Hover or keyboard focus
    // pauses it too, and it never starts at all under prefers-reduced-motion
    // (WCAG 2.2.2: auto-updating content needs a pause mechanism).
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      let hoverPaused = false;
      card.addEventListener('mouseenter', function () { hoverPaused = true; });
      card.addEventListener('mouseleave', function () { hoverPaused = false; });
      card.addEventListener('focusin', function () { hoverPaused = true; });
      card.addEventListener('focusout', function () {
        hoverPaused = card.contains(document.activeElement);
      });
      autoTimer = setInterval(function () {
        if (Date.now() < autoPauseUntil || hoverPaused) return;
        let combo;
        for (let attempt = 0; attempt < 6; attempt++) {
          combo = {
            format: formatKeys[Math.floor(Math.random() * formatKeys.length)],
            theme: themeKeys[Math.floor(Math.random() * themeKeys.length)]
          };
          if (!lastCombo || combo.format !== lastCombo.format || combo.theme !== lastCombo.theme) break;
        }
        lastCombo = combo;
        updateState(combo.format, combo.theme, false);
      }, 3800);
    }
  }

  function initAppearanceDemo() {
    const card = document.getElementById('appearance-demo-card');
    if (!card) return;

    const page = document.getElementById('appearance-page');
    const wrap = document.getElementById('appearance-page-wrap');
    const metrics = document.getElementById('appearance-metrics');
    const titleEl = document.getElementById('appearance-title');
    const parEls = [
      document.getElementById('appearance-par-1'),
      document.getElementById('appearance-par-2')
    ].filter(Boolean);
    if (!page || !wrap || !titleEl) return;

    // Same catalogs as the desktop app (frontend/src/typographyPresets.js,
    // paperTextures.js, readingMode.js). Identical stacks, colors, and
    // grain/shadow pairs so the demo shows exactly what ships.
    const TYPOGRAPHY = {
      current: {
        label: 'Sans / Serif',
        heading: '"Newsreader", Georgia, serif',
        body: '"Geist Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif'
      },
      editorial: {
        label: 'Serif / Editorial',
        heading: '"Newsreader", Georgia, "Times New Roman", serif',
        body: '"Newsreader", Georgia, "Times New Roman", serif'
      },
      modern: {
        label: 'Sans / Modern',
        heading: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif',
        body: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif'
      },
      mono: {
        label: 'Mono / Code',
        heading: '"JetBrains Mono", ui-monospace, "SFMono-Regular", monospace',
        body: '"JetBrains Mono", ui-monospace, "SFMono-Regular", monospace'
      }
    };

    const PAPER = {
      'plain-white': { label: 'Plain White', page: '#FFFFFF', surround: '#F7F6F3', grain: 0, shadow: 0, ink: '#111111' },
      'warm-cream': { label: 'Warm Cream', page: '#FEFBF0', surround: '#F3EEE0', grain: 0.04, shadow: 0.08, ink: '#111111' },
      linen: { label: 'Linen', page: '#F5EFE0', surround: '#E2DACD', grain: 0.06, shadow: 0.12, ink: '#111111' },
      newsprint: { label: 'Newsprint', page: '#F2F3F1', surround: '#E2E4E0', grain: 0.1, shadow: 0.15, ink: '#111111' },
      'dark-slate': { label: 'Dark Slate', page: '#242424', surround: '#1B1B1B', grain: 0.05, shadow: 0.45, ink: '#EDECE8' }
    };

    const READING = {
      off: { label: 'Off' },
      bionic: { label: 'Bionic' },
      'open-dyslexic': { label: 'OpenDyslexic' }
    };

    const OPEN_DYSLEXIC_STACK = '"OpenDyslexic", "Geist Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';

    const SAMPLE = {
      title: 'Notes on clear writing.',
      par1: 'Lexicon proofreads when enabled and can rewrite with a downloaded local model on supported builds. Built-in proofreading and local models run on your machine; configured remote servers are an explicit exception.',
      par2: 'Pick a typeface pairing, warm up the paper, or switch to Bionic or OpenDyslexic. The page follows you instantly.'
    };

    const chips = Array.prototype.slice.call(card.querySelectorAll('.appearance-chip'));
    const groups = { typography: [], paper: [], reading: [] };
    chips.forEach(function (chip) {
      const group = chip.closest('.appearance-chip-group').getAttribute('data-group');
      if (groups[group]) groups[group].push(chip);
    });

    const state = { typography: 'current', paper: 'plain-white', reading: 'off' };
    let autoTimer = null;

    // Same prefix rule as the app's bionic plugin: the first ~half of each
    // letter/number run (apostrophe-internal words count as one run), min 1.
    const WORD_RE = /[\p{L}\p{N}]+(?:['\u2019][\p{L}\p{N}]+)*/gu;

    function bionicHtml(text) {
      const safe = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      let html = '';
      let last = 0;
      let m;
      WORD_RE.lastIndex = 0;
      while ((m = WORD_RE.exec(safe)) !== null) {
        const prefixLen = Math.max(1, Math.ceil(m[0].length / 2));
        html += safe.slice(last, m.index);
        html += '<b class="lex-bionic-prefix">' + safe.slice(m.index, m.index + prefixLen) + '</b>';
        html += safe.slice(m.index + prefixLen, m.index + m[0].length);
        last = m.index + m[0].length;
      }
      html += safe.slice(last);
      return html;
    }

    function renderPage() {
      const type = TYPOGRAPHY[state.typography];
      const paper = PAPER[state.paper];
      const reading = READING[state.reading];

      const fonts =
        state.reading === 'open-dyslexic'
          ? { heading: OPEN_DYSLEXIC_STACK, body: OPEN_DYSLEXIC_STACK }
          : { heading: type.heading, body: type.body };
      page.style.setProperty('--app-heading-font', fonts.heading);
      page.style.setProperty('--app-body-font', fonts.body);

      wrap.style.setProperty('--app-surround-color', paper.surround);
      wrap.style.setProperty('--app-grain-opacity', String(paper.grain));
      page.style.setProperty('--app-page-color', paper.page);
      page.style.setProperty('--app-ink-color', paper.ink);
      page.style.setProperty('--app-shadow-strength', String(paper.shadow));

      const bionic = state.reading === 'bionic';
      if (bionic) {
        titleEl.innerHTML = bionicHtml(SAMPLE.title);
        parEls.forEach(function (el, i) { el.innerHTML = bionicHtml(SAMPLE['par' + (i + 1)]); });
      } else {
        titleEl.textContent = SAMPLE.title;
        parEls.forEach(function (el, i) { el.textContent = SAMPLE['par' + (i + 1)]; });
      }

      metrics.textContent = type.label + ' \u00B7 ' + paper.label + ' \u00B7 Reading: ' + reading.label;
    }

    function syncChips() {
      Object.keys(groups).forEach(function (group) {
        groups[group].forEach(function (chip) {
          chip.classList.toggle('active', chip.getAttribute('data-value') === state[group]);
        });
      });
    }

    // Picking a combo by hand only pauses the auto-cycle for a while; it
    // resumes the random walk on its own after that.
    const AUTO_RESUME_DELAY = 10000;
    let autoPauseUntil = 0;

    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        const group = chip.closest('.appearance-chip-group').getAttribute('data-group');
        state[group] = chip.getAttribute('data-value');
        syncChips();
        renderPage();
        autoPauseUntil = Date.now() + AUTO_RESUME_DELAY;
        lastCombo = { typography: state.typography, paper: state.paper, reading: state.reading };
      });
    });

    renderPage();

    // Random walk through all 60 combinations (4 typography x 5 paper x 3
    // reading modes), never showing the exact combo twice in a row. Reading
    // mode participates so Bionic and OpenDyslexic get their moment too;
    // user picks, hover, and keyboard focus pause the walk, and it resumes
    // on its own after a while. Under prefers-reduced-motion it never starts
    // at all (WCAG 2.2.2: auto-updating content needs a pause mechanism).
    const TYPOGRAPHY_IDS = Object.keys(TYPOGRAPHY);
    const PAPER_IDS = Object.keys(PAPER);
    const READING_IDS = Object.keys(READING);
    let lastCombo = null;
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      let hoverPaused = false;
      card.addEventListener('mouseenter', function () { hoverPaused = true; });
      card.addEventListener('mouseleave', function () { hoverPaused = false; });
      card.addEventListener('focusin', function () { hoverPaused = true; });
      card.addEventListener('focusout', function () {
        hoverPaused = card.contains(document.activeElement);
      });
      autoTimer = setInterval(function () {
        if (Date.now() < autoPauseUntil || hoverPaused) return;
        let combo;
        for (let attempt = 0; attempt < 6; attempt++) {
          combo = {
            typography: TYPOGRAPHY_IDS[Math.floor(Math.random() * TYPOGRAPHY_IDS.length)],
            paper: PAPER_IDS[Math.floor(Math.random() * PAPER_IDS.length)],
            reading: READING_IDS[Math.floor(Math.random() * READING_IDS.length)]
          };
          if (!lastCombo || combo.typography !== lastCombo.typography || combo.paper !== lastCombo.paper || combo.reading !== lastCombo.reading) break;
        }
        lastCombo = combo;
        state.typography = combo.typography;
        state.paper = combo.paper;
        state.reading = combo.reading;
        syncChips();
        renderPage();
      }, 4200);
    }

    // Lock the bar and page to their tallest states so switching typography,
    // paper texture, or reading mode never resizes the widget (including
    // metrics label wrapping, Bionic prefixes, and OpenDyslexic metrics).
    const liveBar = card.querySelector('.proofread-live-bar');

    function lockPageHeight() {
      if (liveBar && metrics) {
        const savedMetrics = metrics.textContent;
        liveBar.style.minHeight = '';
        let maxBar = 0;
        TYPOGRAPHY_IDS.forEach(function (tId) {
          PAPER_IDS.forEach(function (pId) {
            READING_IDS.forEach(function (rId) {
              metrics.textContent = TYPOGRAPHY[tId].label + ' \u00B7 ' + PAPER[pId].label + ' \u00B7 Reading: ' + READING[rId].label;
              maxBar = Math.max(maxBar, liveBar.offsetHeight);
            });
          });
        });
        metrics.textContent = savedMetrics;
        if (maxBar > 0) liveBar.style.minHeight = maxBar + 'px';
      }

      const savedHeading = page.style.getPropertyValue('--app-heading-font');
      const savedBody = page.style.getPropertyValue('--app-body-font');
      const savedTitleHtml = titleEl.innerHTML;
      const savedParHtml = parEls.map(function (el) { return el.innerHTML; });
      page.style.minHeight = '';
      let max = 0;
      const fontCandidates = Object.keys(TYPOGRAPHY).map(function (id) {
        return { heading: TYPOGRAPHY[id].heading, body: TYPOGRAPHY[id].body };
      });
      fontCandidates.push({ heading: OPEN_DYSLEXIC_STACK, body: OPEN_DYSLEXIC_STACK });

      [false, true].forEach(function (bionic) {
        if (bionic) {
          titleEl.innerHTML = bionicHtml(SAMPLE.title);
          parEls.forEach(function (el, i) { el.innerHTML = bionicHtml(SAMPLE['par' + (i + 1)]); });
        } else {
          titleEl.textContent = SAMPLE.title;
          parEls.forEach(function (el, i) { el.textContent = SAMPLE['par' + (i + 1)]; });
        }
        fontCandidates.forEach(function (fonts) {
          page.style.setProperty('--app-heading-font', fonts.heading);
          page.style.setProperty('--app-body-font', fonts.body);
          max = Math.max(max, page.offsetHeight);
        });
      });

      titleEl.innerHTML = savedTitleHtml;
      parEls.forEach(function (el, i) { el.innerHTML = savedParHtml[i]; });
      page.style.setProperty('--app-heading-font', savedHeading);
      page.style.setProperty('--app-body-font', savedBody);
      if (max > 0) page.style.minHeight = max + 'px';
    }

    function scheduleHeightLock() {
      const fontsReady = (document.fonts && document.fonts.ready) || Promise.resolve();
      const fallback = setTimeout(lockPageHeight, 2000);
      fontsReady.then(function () {
        clearTimeout(fallback);
        lockPageHeight();
      });
    }

    let resizeLockTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(resizeLockTimer);
      resizeLockTimer = setTimeout(scheduleHeightLock, 150);
    });

    renderPage();
    lockPageHeight();
    scheduleHeightLock();
  }

  function initExtensionDemo() {
    const card = document.getElementById('extension-demo-card');
    const typeEl = document.getElementById('extension-type');
    const chip = document.getElementById('extension-chip');
    const chipLabel = document.getElementById('extension-chip-label');
    const chipFix = document.getElementById('extension-chip-fix');
    const chipApply = document.getElementById('extension-chip-apply');
    const urlEl = document.getElementById('extension-url');
    const metaEl = document.getElementById('extension-compose-meta');
    const metricsEl = document.getElementById('extension-metrics');
    const tabs = Array.prototype.slice.call(document.querySelectorAll('.extension-tab'));
    if (!card || !typeEl || !chip || !tabs.length) return;

    const scenes = {
      email: {
        url: 'mail.example.com/compose',
        meta: 'To: sam@example.com \u00B7 Subject: Quick follow-up',
        metric: 'Email field \u00B7 Local-first engine',
        text: 'Hi Sam, thanks for the note. I already receive the report yesterday.',
        err: 'receive',
        fix: 'received',
        label: 'Grammar'
      },
      social: {
        url: 'social.example.com/compose',
        metaPrefix: 'New post',
        charLimit: 240,
        metric: 'Social post \u00B7 Local-first engine',
        text: 'Shipping the calm writing app today. Its finally offline-first.',
        err: 'Its',
        fix: "It's",
        label: 'Grammar'
      },
      forum: {
        url: 'forum.example.com/new-topic',
        meta: 'New topic \u00B7 Writing Tools',
        metric: 'Forum editor \u00B7 Local-first engine',
        text: 'Has anyone tried a quik private grammar checker that stays local?',
        err: 'quik',
        fix: 'quick',
        label: 'Spelling'
      }
    };

    const sceneOrder = ['email', 'social', 'forum'];
    let activeScene = 'email';
    let demoVisible = true;
    let loopToken = 0;
    let pendingScene = null;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    function setTab(sceneKey) {
      tabs.forEach(function (tab) {
        const on = tab.getAttribute('data-scene') === sceneKey;
        tab.classList.toggle('active', on);
        tab.setAttribute('aria-selected', on ? 'true' : 'false');
      });
    }

    function updateComposeMeta(scene, typedLen) {
      if (!metaEl) return;
      if (typeof scene.charLimit === 'number') {
        const left = Math.max(0, scene.charLimit - typedLen);
        metaEl.textContent = scene.metaPrefix + ' \u00B7 ' + left + ' characters left';
        return;
      }
      metaEl.textContent = scene.meta;
    }

    function applySceneChrome(scene) {
      if (urlEl) urlEl.textContent = scene.url;
      updateComposeMeta(scene, 0);
      if (metricsEl) metricsEl.textContent = scene.metric;
      setTab(activeScene);
    }

    function showStatic(scene) {
      const fixed = scene.text.replace(scene.err, scene.fix);
      typeEl.innerHTML = '';
      typeEl.appendChild(document.createTextNode(fixed));
      chipLabel.textContent = scene.label;
      chipFix.textContent = scene.err + ' \u2192 ' + scene.fix;
      chipApply.textContent = 'Applied';
      chip.classList.add('visible');
      applySceneChrome(scene);
      updateComposeMeta(scene, fixed.length);
    }

    function typeScript(scene, token) {
      return new Promise(function (resolve) {
        typeEl.innerHTML = '';
        chip.classList.remove('visible');
        chipApply.textContent = 'Apply Fix';
        updateComposeMeta(scene, 0);
        const errStart = scene.text.indexOf(scene.err);
        const errEnd = errStart + scene.err.length;
        let i = 0;
        let errSpan = null;
        const out = document.createElement('span');
        typeEl.appendChild(out);

        function tick() {
          if (token !== loopToken) {
            resolve();
            return;
          }
          if (i >= scene.text.length) {
            setTimeout(resolve, 280);
            return;
          }
          const ch = scene.text.charAt(i);
          if (i === errStart) {
            errSpan = document.createElement('span');
            errSpan.className = 'err';
            out.appendChild(errSpan);
          }
          const holder = (errSpan && i < errEnd) ? errSpan : out;
          holder.appendChild(document.createTextNode(ch));
          i += 1;
          updateComposeMeta(scene, i);
          setTimeout(tick, 28 + Math.random() * 24);
        }
        tick();
      });
    }

    async function applyFix(scene) {
      await sleep(420);
      const errEl = typeEl.querySelector('.err');
      if (errEl) {
        errEl.classList.remove('err');
        errEl.classList.add('fixed');
        errEl.textContent = scene.fix;
      }
      chipApply.textContent = 'Applied';
      const fixedLen = scene.text.length - scene.err.length + scene.fix.length;
      updateComposeMeta(scene, fixedLen);
    }

    async function playScene(sceneKey, token) {
      activeScene = sceneKey;
      const scene = scenes[sceneKey];
      applySceneChrome(scene);
      await typeScript(scene, token);
      if (token !== loopToken) return;
      chipLabel.textContent = scene.label;
      chipFix.textContent = scene.err + ' \u2192 ' + scene.fix;
      chipApply.textContent = 'Apply Fix';
      chip.classList.add('visible');
      await applyFix(scene);
      if (token !== loopToken) return;
      await sleep(1700);
    }

    async function runLoop() {
      let s = 0;
      while (true) {
        if (!demoVisible) {
          await sleep(500);
          continue;
        }
        const token = loopToken;
        let key;
        if (pendingScene) {
          key = pendingScene;
          pendingScene = null;
          const idx = sceneOrder.indexOf(key);
          s = idx >= 0 ? idx + 1 : s + 1;
        } else {
          key = sceneOrder[s % sceneOrder.length];
          s += 1;
        }
        await playScene(key, token);
        if (token !== loopToken) {
          await sleep(120);
        }
      }
    }

    tabs.forEach(function (tab) {
      tab.addEventListener('click', function () {
        const key = tab.getAttribute('data-scene');
        if (!key || !scenes[key]) return;
        activeScene = key;
        applySceneChrome(scenes[key]);
        if (reduced) {
          showStatic(scenes[key]);
          return;
        }
        pendingScene = key;
        loopToken += 1;
      });
    });

    if ('IntersectionObserver' in window) {
      const observer = new IntersectionObserver(function (entries) {
        demoVisible = entries.some(function (e) { return e.isIntersecting; });
      }, { threshold: 0.12 });
      observer.observe(card);
    }

    if (reduced) {
      showStatic(scenes.email);
      return;
    }

    setTimeout(runLoop, 900);
  }

  function initAiWowDemo() {
    const card = document.getElementById('ai-wow-demo');
    if (!card) return;

    const typeTextEl = document.getElementById('ai-type-text');
    const statusBadge = document.getElementById('ai-wow-status-badge');
    const grammarChip = document.getElementById('ai-grammar-chip');
    const chipBtn = document.getElementById('ai-chip-btn');
    const toolbar = document.getElementById('ai-wow-toolbar');
    const toolButtons = Array.prototype.slice.call(card.querySelectorAll('.ai-toolbar-btn'));
    const diffCard = document.getElementById('ai-wow-diff');
    const diffLabel = document.getElementById('ai-diff-label');
    const diffRemoved = document.getElementById('ai-diff-removed');
    const diffAdded = document.getElementById('ai-diff-added');
    const caret = document.getElementById('ai-caret');

    if (!typeTextEl || !grammarChip || !toolbar || !diffCard) return;

    const toolsData = {
      concise: {
        source: 'The algorithm works efficiently.',
        result: 'The algorithm is efficient.',
        label: 'Lex Rewrite \u00B7 Concise'
      },
      rewrite: {
        source: 'The algorithm works efficiently.',
        result: 'The algorithm runs efficiently.',
        label: 'Lex Rewrite \u00B7 Rewrite'
      },
      active: {
        source: 'The report was written by the team.',
        result: 'The team wrote the report.',
        label: 'Lex Rewrite \u00B7 Active Voice'
      },
      professional: {
        source: 'The algorithm works efficiently.',
        result: 'The algorithm performs optimally.',
        label: 'Lex Rewrite \u00B7 Professional'
      },
      friendly: {
        source: 'The algorithm works efficiently.',
        result: 'This algorithm works really well.',
        label: 'Lex Rewrite \u00B7 Friendly'
      },
      summary: {
        source: 'The algorithm works efficiently.',
        result: 'An efficient algorithm.',
        label: 'Lex Rewrite \u00B7 Summary'
      },
      keypoints: {
        source: 'The algorithm works efficiently.',
        result: '\u2022 Runs efficiently  \u2022 Reliable performance',
        label: 'Lex Rewrite \u00B7 Key Points'
      }
    };
    const toolKeys = ['concise', 'rewrite', 'active', 'professional', 'friendly', 'summary', 'keypoints'];

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      typeTextEl.textContent = toolsData.concise.result;
      return;
    }

    let inView = true;
    if ('IntersectionObserver' in window) {
      inView = false;
      const observer = new IntersectionObserver(function (entries) {
        inView = entries.some(function (entry) { return entry.isIntersecting; });
      }, { threshold: 0.15 });
      observer.observe(card);
    }

    let autoTimer = null;
    let autoIndex = 0;
    let activeTool = 'concise';
    let interactive = false;
    let introToken = 0;

    function sleepMs(ms) {
      return new Promise(function (resolve) { setTimeout(resolve, ms); });
    }

    async function waitForView() {
      while (!inView) {
        await sleepMs(400);
      }
    }

    async function typeString(str, speed) {
      typeTextEl.innerHTML = '';
      for (let i = 0; i < str.length; i++) {
        typeTextEl.textContent += str.charAt(i);
        await sleepMs(speed || 36);
      }
    }

    function setHighlightedSource(source) {
      typeTextEl.innerHTML = '';
      const span = document.createElement('span');
      span.className = 'ai-highlighted';
      span.textContent = source;
      typeTextEl.appendChild(span);
      typeTextEl.style.color = '';
    }

    function applyTool(toolKey, isUserClick) {
      const data = toolsData[toolKey];
      if (!data) return;
      activeTool = toolKey;

      toolButtons.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-tool') === toolKey);
      });

      setHighlightedSource(data.source);
      if (diffLabel) diffLabel.textContent = data.label;
      if (diffRemoved) diffRemoved.textContent = data.source;
      if (diffAdded) diffAdded.textContent = data.result;

      grammarChip.classList.remove('visible');
      toolbar.classList.add('visible');
      diffCard.classList.add('visible');
      if (caret) caret.style.display = 'none';

      if (statusBadge) {
        statusBadge.textContent = isUserClick
          ? 'Lex \u00B7 ' + toolKey.charAt(0).toUpperCase() + toolKey.slice(1)
          : 'Lex Rewriting\u2026';
      }

      if (isUserClick && autoTimer) {
        clearInterval(autoTimer);
        autoTimer = null;
        // Resume auto-cycle after a short pause so the demo stays alive
        setTimeout(function () {
          if (!interactive || autoTimer) return;
          startAutoCycle();
        }, 8000);
      }
    }

    function startAutoCycle() {
      if (autoTimer) clearInterval(autoTimer);
      autoTimer = setInterval(function () {
        if (!inView) return;
        autoIndex = (autoIndex + 1) % toolKeys.length;
        applyTool(toolKeys[autoIndex], false);
        if (statusBadge) statusBadge.textContent = 'Local-first engine \u00B7 Try a tool';
      }, 3800);
    }

    function enterInteractiveMode() {
      interactive = true;
      applyTool('concise', false);
      if (statusBadge) statusBadge.textContent = 'Local-first engine \u00B7 Try a tool';
      startAutoCycle();
    }

    toolButtons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!interactive) return;
        const key = btn.getAttribute('data-tool');
        autoIndex = Math.max(0, toolKeys.indexOf(key));
        applyTool(key, true);
        if (statusBadge) {
          const label = (toolsData[key] && toolsData[key].label) || key;
          statusBadge.textContent = label.replace('Lex Rewrite \u00B7 ', 'Lex \u00B7 ') + ' Applied \u2713';
        }
      });
    });

    async function runIntroOnce(token) {
      grammarChip.classList.remove('visible');
      if (chipBtn) chipBtn.classList.remove('clicked');
      toolbar.classList.remove('visible');
      diffCard.classList.remove('visible');
      typeTextEl.innerHTML = '';
      typeTextEl.style.color = '';
      if (caret) caret.style.display = '';
      if (statusBadge) statusBadge.textContent = 'Local by default \u00B7 On-device';

      await waitForView();
      if (token !== introToken) return;
      await sleepMs(800);
      if (token !== introToken) return;

      if (statusBadge) statusBadge.textContent = 'Typing Draft\u2026';
      await typeString('The algorithm works ', 32);
      if (token !== introToken) return;

      const typoSpan = document.createElement('span');
      typoSpan.className = 'pl-squiggle';
      typeTextEl.appendChild(typoSpan);
      const typoWord = 'efficient';
      for (let i = 0; i < typoWord.length; i++) {
        typoSpan.textContent += typoWord.charAt(i);
        await sleepMs(38);
        if (token !== introToken) return;
      }

      await sleepMs(400);
      if (token !== introToken) return;

      if (statusBadge) statusBadge.textContent = '1 Grammar Suggestion';
      grammarChip.classList.add('visible');
      await sleepMs(1000);
      if (token !== introToken) return;

      if (chipBtn) chipBtn.classList.add('clicked');
      await sleepMs(300);
      if (token !== introToken) return;

      typeTextEl.innerHTML = 'The algorithm works efficiently.';
      grammarChip.classList.remove('visible');
      if (statusBadge) statusBadge.textContent = 'Spelling Fixed \u2713';
      await sleepMs(900);
      if (token !== introToken) return;

      if (statusBadge) statusBadge.textContent = 'Lex Ready \u00B7 Local-first engine';
      setHighlightedSource('The algorithm works efficiently.');
      await sleepMs(600);
      if (token !== introToken) return;

      enterInteractiveMode();
    }

    setTimeout(function () {
      introToken += 1;
      runIntroOnce(introToken);
    }, 1000);
  }

  function initMobileNav() {
    const toggle = document.getElementById('nav-toggle');
    const links = document.getElementById('nav-links');
    if (!toggle || !links) return;

    function closeMenu() {
      links.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open menu');
    }

    function openMenu() {
      links.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Close menu');
    }

    toggle.addEventListener('click', function () {
      if (links.classList.contains('is-open')) closeMenu();
      else openMenu();
    });

    links.querySelectorAll('a').forEach(function (anchor) {
      anchor.addEventListener('click', closeMenu);
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') closeMenu();
    });

    document.addEventListener('click', function (event) {
      if (!links.classList.contains('is-open')) return;
      if (links.contains(event.target) || toggle.contains(event.target)) return;
      closeMenu();
    });
  }

  function initFaqAccordion() {
    const items = Array.prototype.slice.call(document.querySelectorAll('.faq-item'));
    if (!items.length) return;

    function setExpanded(item, expanded) {
      const summary = item.querySelector('summary');
      const answer = item.querySelector('.faq-answer');

      item.classList.toggle('is-open', expanded);
      if (summary) summary.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      if (answer) answer.setAttribute('aria-hidden', expanded ? 'false' : 'true');
    }

    items.forEach(function (item) {
      const summary = item.querySelector('summary');
      if (!summary) return;

      // Keep native open so the browser never tears the panel out of layout
      // mid-close (that snap/jitter). Visual state is class-driven only.
      item.open = true;
      setExpanded(item, false);

      summary.addEventListener('click', function (event) {
        event.preventDefault();

        const willOpen = !item.classList.contains('is-open');

        items.forEach(function (other) {
          if (other !== item) setExpanded(other, false);
        });

        setExpanded(item, willOpen);
      });
    });

    function openFromHash(hash) {
      if (!hash || hash.length < 2) return;
      const targetId = hash.slice(1);
      const target = document.getElementById(targetId);
      if (!target || !target.classList.contains('faq-item')) return;
      items.forEach(function (other) {
        setExpanded(other, other === target);
      });
    }

    openFromHash(window.location.hash);
    window.addEventListener('hashchange', function () {
      openFromHash(window.location.hash);
    });
    document.addEventListener('click', function (event) {
      const anchor = event.target && typeof event.target.closest === 'function'
        ? event.target.closest('a[href^="#support-"]')
        : null;
      if (!anchor) return;
      openFromHash(anchor.getAttribute('href'));
    });
  }

  function initNavBarMorph() {
    const navbar = document.getElementById('navbar');
    if (!navbar) return;
    const update = function () {
      navbar.classList.toggle('scrolled', window.scrollY > 24);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
  }

  function initCursorAwareDots() {
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var zones = Array.prototype.slice.call(document.querySelectorAll('.demo-showcase, .widget-canvas, .editor-live-zone, .export-journey, .appearance-zone, .extension-zone'));
    if (!zones.length) return;

    var DOT_GAP = 22;
    var DOT_RADIUS = 1.5;
    var DOT_COLOR = 'rgba(0, 0, 0, 0.085)';
    var PAD_TOP = 48;
    var PAD_BOTTOM = 48;
    var PAD_SIDE = 36;
    var MAX_WIDTH = 1176;
    var MAX_SHIFT = 10;
    var RADIUS = 100;
    var LERP = 0.18;
    var THRESH = 0.05;

    var items = [];
    var lastClient = { x: -9999, y: -9999 };
    var mouse = { x: -9999, y: -9999 };
    var rafId = null;

    // Canvases live at body level with z-index -1 so the dot pattern always
    // paints behind cards and widgets (never over them), and are anchored in
    // page coordinates so scrolling can never desync the cursor mapping.
    // The target is the widget itself (not its full-width wrapper), so the
    // artboard hugs the widget instead of spanning the whole container.
    zones.forEach(function (zone) {
      var canvas = document.createElement('canvas');
      canvas.className = 'dot-canvas';
      document.body.appendChild(canvas);
      items.push({
        zone: zone,
        target: zone.querySelector('.faux-window, .ai-wow-demo, .editor-live, .export-live-card, .appearance-live-card, .extension-live-card') || zone,
        canvas: canvas,
        ctx: canvas.getContext('2d'),
        dots: [],
        offsets: null,
        cssW: 0,
        cssH: 0,
        rect: { left: 0, top: 0, width: 0, height: 0 }
      });
    });

    document.documentElement.classList.add('dots-live');

    function build(item) {
      var zoneRect = item.target.getBoundingClientRect();
      var zoneW = zoneRect.width;
      // Keep the padded artboard inside the viewport so it cannot widen mobile pages.
      var viewW = document.documentElement.clientWidth;
      var width = Math.min(zoneW + PAD_SIDE * 2, MAX_WIDTH, viewW);
      var height = zoneRect.height + PAD_TOP + PAD_BOTTOM;
      var dpr = window.devicePixelRatio || 1;
      var x, y, cols, rows, startX, startY, dots = [];
      var pageLeft = zoneRect.left + window.scrollX;
      var left = Math.min(
        Math.max(pageLeft - (width - zoneW) / 2, window.scrollX),
        window.scrollX + viewW - width
      );
      item.cssW = width;
      item.cssH = height;
      item.canvas.style.width = width + 'px';
      item.canvas.style.height = height + 'px';
      item.canvas.style.left = left + 'px';
      item.canvas.style.top = (zoneRect.top + window.scrollY - PAD_TOP) + 'px';
      item.canvas.width = Math.round(width * dpr);
      item.canvas.height = Math.round(height * dpr);
      item.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      item.rect.left = left;
      item.rect.top = zoneRect.top + window.scrollY - PAD_TOP;
      item.rect.width = width;
      item.rect.height = height;
      // Center the grid both ways so the side pads always show the same
      // number of dot columns as the top and bottom pads show rows.
      cols = Math.max(1, Math.floor(width / DOT_GAP));
      rows = Math.max(1, Math.floor(height / DOT_GAP));
      startX = (width - (cols - 1) * DOT_GAP) / 2;
      startY = (height - (rows - 1) * DOT_GAP) / 2;
      for (y = startY; y < height; y += DOT_GAP) {
        for (x = startX; x < width; x += DOT_GAP) {
          dots.push({ x: x, y: y });
        }
      }
      item.dots = dots;
      item.offsets = new Float32Array(dots.length * 2);
      draw(item);
    }

    function draw(item) {
      var ctx = item.ctx;
      var i, d;
      ctx.clearRect(0, 0, item.cssW, item.cssH);
      ctx.fillStyle = DOT_COLOR;
      ctx.beginPath();
      for (i = 0; i < item.dots.length; i++) {
        d = item.dots[i];
        ctx.moveTo(d.x + item.offsets[i * 2] + DOT_RADIUS, d.y + item.offsets[i * 2 + 1]);
        ctx.arc(d.x + item.offsets[i * 2], d.y + item.offsets[i * 2 + 1], DOT_RADIUS, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    function update(item) {
      var mx = mouse.x - item.rect.left;
      var my = mouse.y - item.rect.top;
      var r2 = RADIUS * RADIUS;
      var animating = false;
      var i, d, dx, dy, d2, dist, fall, shift, tx, ty, ix, nx, ny;
      for (i = 0; i < item.dots.length; i++) {
        d = item.dots[i];
        dx = d.x - mx;
        dy = d.y - my;
        d2 = dx * dx + dy * dy;
        tx = 0;
        ty = 0;
        if (d2 < r2 && d2 > 0.01) {
          dist = Math.sqrt(d2);
          fall = 1 - dist / RADIUS;
          shift = MAX_SHIFT * fall * fall;
          tx = (dx / dist) * shift;
          ty = (dy / dist) * shift;
        }
        ix = i * 2;
        nx = item.offsets[ix] + (tx - item.offsets[ix]) * LERP;
        ny = item.offsets[ix + 1] + (ty - item.offsets[ix + 1]) * LERP;
        if (Math.abs(nx - tx) > THRESH || Math.abs(ny - ty) > THRESH) animating = true;
        item.offsets[ix] = nx;
        item.offsets[ix + 1] = ny;
      }
      return animating;
    }

    function loop() {
      var any = false;
      items.forEach(function (item) {
        if (update(item)) any = true;
      });
      if (any) {
        items.forEach(function (item) { draw(item); });
        rafId = window.requestAnimationFrame(loop);
      } else {
        rafId = null;
      }
    }

    function refreshMouse() {
      mouse.x = lastClient.x + window.scrollX;
      mouse.y = lastClient.y + window.scrollY;
    }

    function onMouseMove(e) {
      lastClient.x = e.clientX;
      lastClient.y = e.clientY;
      refreshMouse();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(loop);
      }
    }

    function onScroll() {
      refreshMouse();
      if (rafId === null) {
        rafId = window.requestAnimationFrame(loop);
      }
    }

    var resizeTimer = null;
    function onResize() {
      if (resizeTimer) window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(function () {
        items.forEach(build);
      }, 150);
    }

    items.forEach(build);

    // Rebuild a canvas whenever its target's size changes, not just on
    // window resize: the appearance widget locks its page height after
    // fonts finish loading, which resizes the card after this init ran and
    // would otherwise leave the dot artboard bottom-heavy.
    if (typeof ResizeObserver === 'function') {
      var resizeObserver = new ResizeObserver(function () { onResize(); });
      items.forEach(function (item) { resizeObserver.observe(item.target); });
    }

    if (reduceMotion) return;

    window.addEventListener('mousemove', onMouseMove, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
  }

  function initMobileHeroVideo() {
    const video = document.querySelector('.faux-window-body video');
    if (!video) return;
    const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const saveData = Boolean(navigator.connection && navigator.connection.saveData);
    if (reduceMotion || saveData) {
      video.removeAttribute('autoplay');
      video.autoplay = false;
      video.pause();
      video.setAttribute('preload', 'none');
      return;
    }
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.autoplay = true;
    video.setAttribute('preload', 'auto');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');

    const playPromise = video.play();
    if (playPromise !== undefined) {
      playPromise.catch(function () {
        const playOnTouch = function () {
          video.play();
          document.removeEventListener('touchstart', playOnTouch);
          document.removeEventListener('click', playOnTouch);
        };
        document.addEventListener('touchstart', playOnTouch, { passive: true });
        document.addEventListener('click', playOnTouch, { passive: true });
      });
    }
  }

  function applyStoreStatus(btn, status, storeKey) {
    const listing = Object.prototype.hasOwnProperty.call(EXTENSION_STORE_LISTINGS, storeKey)
      ? EXTENSION_STORE_LISTINGS[storeKey]
      : null;
    if (!listing) return false;
    const tagEl = btn.querySelector('.extension-dl-tag');
    const isPending = status !== 'live';

    if (isPending) {
      btn.removeAttribute('href');
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('tabindex', '-1');
      btn.classList.add('is-store-pending');
      btn.classList.remove('btn-primary-cta');
      btn.classList.add('btn-secondary');
      if (tagEl) tagEl.textContent = listing.label + ' \u00B7 In review';
    } else {
      btn.setAttribute('href', listing.url);
      btn.removeAttribute('aria-disabled');
      btn.removeAttribute('tabindex');
      btn.classList.remove('is-store-pending');
      if (tagEl) tagEl.textContent = listing.label;
    }

    return !isPending;
  }

  function initExtensionDownloadHighlight() {
    const chromeBtn = document.getElementById('dl-extension-chrome');
    const firefoxBtn = document.getElementById('dl-extension-firefox');
    const reviewNote = document.getElementById('extension-store-review-note');
    const manualInstall = document.getElementById('extension-manual-install');
    const row = document.querySelector('.extension-downloads');
    if (!chromeBtn || !firefoxBtn || !row) return;

    const chromeLive = applyStoreStatus(chromeBtn, EXTENSION_STORE_STATUS.chrome, 'chrome');
    const firefoxLive = applyStoreStatus(firefoxBtn, EXTENSION_STORE_STATUS.firefox, 'firefox');

    const allStoresLive = chromeLive && firefoxLive;
    if (reviewNote) {
      reviewNote.hidden = allStoresLive;
    }
    if (manualInstall) {
      manualInstall.hidden = allStoresLive;
    }

    const ua = navigator.userAgent || '';
    // Prefer Firefox when that engine is present. Everything Chromium-based
    // (Chrome, Edge, Brave, Opera) maps to the Chrome extension package.
    const preferFirefox = /Firefox\//i.test(ua) && !/Seamonkey/i.test(ua);

    const primary = preferFirefox ? firefoxBtn : chromeBtn;
    const secondary = preferFirefox ? chromeBtn : firefoxBtn;
    const primaryLive = preferFirefox ? firefoxLive : chromeLive;
    const secondaryLive = preferFirefox ? chromeLive : firefoxLive;

    primary.classList.remove('btn-primary-cta', 'btn-secondary');
    secondary.classList.remove('btn-primary-cta', 'btn-secondary');
    if (primaryLive) {
      primary.classList.add('btn-primary-cta');
      secondary.classList.add('btn-secondary');
    } else if (secondaryLive) {
      primary.classList.add('btn-secondary');
      secondary.classList.add('btn-primary-cta');
    } else {
      primary.classList.add('btn-secondary');
      secondary.classList.add('btn-secondary');
    }

    // Put the matching browser first so it leads on wrap/mobile too.
    const note = row.querySelector('.extension-dl-note');
    row.insertBefore(primary, row.firstChild);
    row.insertBefore(secondary, note || null);
  }

  function initExpressDemo() {
    const card = document.getElementById('express-demo-card');
    if (!card) return;

    const langBtns = Array.prototype.slice.call(card.querySelectorAll('.express-lang-btn'));
    const toneBtns = Array.prototype.slice.call(card.querySelectorAll('.express-tone-btn'));
    const sourceTextEl = document.getElementById('express-source-text');
    const badgeEl = document.getElementById('express-lang-badge');
    const outputBoxEl = document.getElementById('express-output-box');
    const toneHintEl = document.getElementById('express-tone-hint');

    if (!sourceTextEl || !badgeEl || !outputBoxEl || !toneHintEl) return;

    const data = {
      chinese: {
        badge: 'CHINESE -> ENGLISH',
        source: '我对玛丽亚在2024年取得的成绩感到非常满意。',
        tones: {
          auto: {
            text: 'I am very pleased with the results Maria achieved in 2024.',
            hint: 'Faithful to the original source register'
          },
          professional: {
            text: 'I am highly impressed with Maria\'s performance metrics and deliverables for 2024.',
            hint: 'Polished, authoritative, and business-ready'
          },
          casual: {
            text: 'So thrilled with Maria\'s results this year!',
            hint: 'Relaxed, conversational, and direct'
          },
          friendly: {
            text: 'Really happy to see Maria\'s wonderful achievements in 2024!',
            hint: 'Warm, approachable, and encouraging'
          },
          formal: {
            text: 'I express my highest satisfaction regarding the outcomes attained by Maria in 2024.',
            hint: 'Dignified, precise, and reserved'
          },
          concise: {
            text: 'Very pleased with Maria\'s 2024 results.',
            hint: 'Direct, brief, and punchy'
          }
        }
      },
      french: {
        badge: 'FRENCH -> ENGLISH',
        source: 'Je suis très satisfait des résultats obtenus par Marie en 2024.',
        tones: {
          auto: {
            text: 'I am very satisfied with the results Marie achieved in 2024.',
            hint: 'Faithful to the original source register'
          },
          professional: {
            text: 'I am highly pleased with Marie\'s performance and accomplishments throughout 2024.',
            hint: 'Polished, authoritative, and business-ready'
          },
          casual: {
            text: 'Super happy with Marie\'s results this year!',
            hint: 'Relaxed, conversational, and direct'
          },
          friendly: {
            text: 'Really thrilled with Marie\'s wonderful results in 2024!',
            hint: 'Warm, approachable, and encouraging'
          },
          formal: {
            text: 'I convey my utmost satisfaction regarding the results attained by Marie in 2024.',
            hint: 'Dignified, precise, and reserved'
          },
          concise: {
            text: 'Very pleased with Marie\'s 2024 results.',
            hint: 'Direct, brief, and punchy'
          }
        }
      },
      german: {
        badge: 'GERMAN -> ENGLISH',
        source: 'Ich bin sehr zufrieden mit Marias Ergebnissen im Jahr 2024.',
        tones: {
          auto: {
            text: 'I am very pleased with Maria\'s results in 2024.',
            hint: 'Faithful to the original source register'
          },
          professional: {
            text: 'I am highly pleased with Maria\'s performance metrics and achievements in 2024.',
            hint: 'Polished, authoritative, and business-ready'
          },
          casual: {
            text: 'Super happy with Maria\'s results this year!',
            hint: 'Relaxed, conversational, and direct'
          },
          friendly: {
            text: 'Really thrilled with Maria\'s wonderful results in 2024!',
            hint: 'Warm, approachable, and encouraging'
          },
          formal: {
            text: 'I convey my utmost satisfaction regarding the results attained by Maria in 2024.',
            hint: 'Dignified, precise, and reserved'
          },
          concise: {
            text: 'Very pleased with Maria\'s 2024 results.',
            hint: 'Direct, brief, and punchy'
          }
        }
      },
      hindi: {
        badge: 'HINDI -> ENGLISH',
        source: 'मैं 2024 में मारिया के परिणामों से बहुत खुश हूँ।',
        tones: {
          auto: {
            text: 'I am very happy with Maria\'s results in 2024.',
            hint: 'Faithful to the original source register'
          },
          professional: {
            text: 'I am extremely pleased with Maria\'s performance outcomes in 2024.',
            hint: 'Polished, authoritative, and business-ready'
          },
          casual: {
            text: 'So happy about Maria\'s 2024 results!',
            hint: 'Relaxed, conversational, and direct'
          },
          friendly: {
            text: 'Really thrilled with Maria\'s wonderful results in 2024!',
            hint: 'Warm, approachable, and encouraging'
          },
          formal: {
            text: 'I convey my complete satisfaction with the results achieved by Maria in 2024.',
            hint: 'Dignified, precise, and reserved'
          },
          concise: {
            text: 'Very pleased with Maria\'s 2024 results.',
            hint: 'Direct, brief, and punchy'
          }
        }
      },
      spanish: {
        badge: 'SPANISH -> ENGLISH',
        source: 'Estoy muy contento con los resultados de Maria en 2024.',
        tones: {
          auto: {
            text: 'I am very pleased with Maria\'s results in 2024.',
            hint: 'Faithful to the original source register'
          },
          professional: {
            text: 'I am highly satisfied with Maria\'s performance metrics for 2024.',
            hint: 'Polished, authoritative, and business-ready'
          },
          casual: {
            text: 'I\'m super happy with Maria\'s results in 2024!',
            hint: 'Relaxed, conversational, and direct'
          },
          friendly: {
            text: 'I\'m really glad to see Maria\'s great results in 2024.',
            hint: 'Warm, approachable, and encouraging'
          },
          formal: {
            text: 'I express utmost satisfaction regarding the results of Maria in 2024.',
            hint: 'Dignified, precise, and reserved'
          },
          concise: {
            text: 'Very pleased with Maria\'s 2024 results.',
            hint: 'Direct, brief, and punchy'
          }
        }
      }
    };

    let currentLang = 'chinese';
    let currentTone = 'auto';

    // Auto-cycle: walk every tone of one language, then move to the next.
    // Orders derive from the data so new languages or tones join freely.
    // Manual picks and hover pause the cycle; reduced motion disables it.
    const LANG_ORDER = Object.keys(data);
    const TONE_ORDER = Object.keys(data.chinese.tones);
    const CYCLE_MS = 2200;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let cycleTimer = null;
    let userTookOver = false;

    function stepCycle() {
      const toneIndex = TONE_ORDER.indexOf(currentTone);
      if (toneIndex >= 0 && toneIndex < TONE_ORDER.length - 1) {
        currentTone = TONE_ORDER[toneIndex + 1];
      } else {
        const langIndex = LANG_ORDER.indexOf(currentLang);
        currentLang = LANG_ORDER[(langIndex + 1) % LANG_ORDER.length];
        currentTone = TONE_ORDER[0];
      }
      render();
    }

    function startCycle() {
      if (reduceMotion || userTookOver || cycleTimer) return;
      cycleTimer = setInterval(stepCycle, CYCLE_MS);
    }

    function stopCycle() {
      if (cycleTimer) {
        clearInterval(cycleTimer);
        cycleTimer = null;
      }
    }

    function render() {
      const langData = data[currentLang] || data.chinese;
      const toneData = langData.tones[currentTone] || langData.tones.auto;

      badgeEl.textContent = langData.badge;
      sourceTextEl.textContent = langData.source;
      outputBoxEl.textContent = toneData.text;
      toneHintEl.textContent = toneData.hint;

      langBtns.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-lang') === currentLang);
      });

      toneBtns.forEach(function (btn) {
        btn.classList.toggle('active', btn.getAttribute('data-tone') === currentTone);
      });
    }

    langBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const lang = btn.getAttribute('data-lang');
        if (lang && data[lang]) {
          userTookOver = true;
          stopCycle();
          currentLang = lang;
          render();
        }
      });
    });

    toneBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        const tone = btn.getAttribute('data-tone');
        if (tone) {
          userTookOver = true;
          stopCycle();
          currentTone = tone;
          render();
        }
      });
    });

    const sourcePane = card.querySelector('.express-source-pane');
    const resultPane = card.querySelector('.express-result-pane');
    const resultHeader = resultPane ? resultPane.querySelector('.express-pane-header') : null;

    // Lock source and result panes (plus the hint header) to their tallest
    // language/tone states so auto-cycling never jumps mobile scroll height.
    function lockExpressHeights() {
      const savedBadge = badgeEl.textContent;
      const savedSource = sourceTextEl.textContent;
      const savedOutput = outputBoxEl.textContent;
      const savedHint = toneHintEl.textContent;

      if (sourcePane) {
        sourcePane.style.minHeight = '';
        let maxSource = 0;
        LANG_ORDER.forEach(function (langKey) {
          badgeEl.textContent = data[langKey].badge;
          sourceTextEl.textContent = data[langKey].source;
          maxSource = Math.max(maxSource, sourcePane.offsetHeight);
        });
        badgeEl.textContent = savedBadge;
        sourceTextEl.textContent = savedSource;
        if (maxSource > 0) sourcePane.style.minHeight = maxSource + 'px';
      }

      if (resultHeader) {
        resultHeader.style.minHeight = '';
        let maxHeader = 0;
        LANG_ORDER.forEach(function (langKey) {
          TONE_ORDER.forEach(function (toneKey) {
            toneHintEl.textContent = data[langKey].tones[toneKey].hint;
            maxHeader = Math.max(maxHeader, resultHeader.offsetHeight);
          });
        });
        toneHintEl.textContent = savedHint;
        if (maxHeader > 0) resultHeader.style.minHeight = maxHeader + 'px';
      }

      if (resultPane) {
        resultPane.style.minHeight = '';
        let maxResult = 0;
        LANG_ORDER.forEach(function (langKey) {
          TONE_ORDER.forEach(function (toneKey) {
            const toneData = data[langKey].tones[toneKey];
            toneHintEl.textContent = toneData.hint;
            outputBoxEl.textContent = toneData.text;
            maxResult = Math.max(maxResult, resultPane.offsetHeight);
          });
        });
        toneHintEl.textContent = savedHint;
        outputBoxEl.textContent = savedOutput;
        if (maxResult > 0) resultPane.style.minHeight = maxResult + 'px';
      }
    }

    function scheduleExpressHeightLock() {
      const fontsReady = (document.fonts && document.fonts.ready) || Promise.resolve();
      const fallback = setTimeout(lockExpressHeights, 2000);
      fontsReady.then(function () {
        clearTimeout(fallback);
        lockExpressHeights();
      });
    }

    let expressResizeTimer = null;
    window.addEventListener('resize', function () {
      clearTimeout(expressResizeTimer);
      expressResizeTimer = setTimeout(scheduleExpressHeightLock, 150);
    });

    card.addEventListener('mouseenter', stopCycle);
    card.addEventListener('mouseleave', startCycle);

    render();
    lockExpressHeights();
    scheduleExpressHeightLock();
    startCycle();
  }

  function initAppGallery() {
    const root = document.getElementById('app-gallery');
    if (!root) return;
    const tabs = Array.prototype.slice.call(root.querySelectorAll('[role="tab"]'));
    const panels = Array.prototype.slice.call(root.querySelectorAll('[role="tabpanel"]'));
    const captionEl = document.getElementById('gallery-caption');
    if (!tabs.length || !panels.length) return;

    const captions = [
      'Desktop Editor: populated Clarity & Tone header, inline code left untouched, and unclipped Review cards.',
      'Local AI & GPU: Settings \u2192 Lex\u2019s Engine with Light, Standard (GPU active), and Quality tiers.',
      'Browser Extension: inline suggestion chip, excluded password and OTP fields, and connected popup.',
      'Themes & Export: Dark Slate paper texture with matching dark review empty state.'
    ];

    function selectTab(index, moveFocus) {
      const targetIndex = (index + tabs.length) % tabs.length;
      tabs.forEach(function (tab, i) {
        const active = i === targetIndex;
        tab.setAttribute('aria-selected', active ? 'true' : 'false');
        tab.setAttribute('tabindex', active ? '0' : '-1');
        tab.classList.toggle('is-active', active);
      });
      panels.forEach(function (panel, i) {
        const active = i === targetIndex;
        panel.setAttribute('aria-hidden', active ? 'false' : 'true');
        panel.classList.toggle('is-active', active);
      });
      if (captionEl && captions[targetIndex]) {
        captionEl.textContent = captions[targetIndex];
      }
      if (moveFocus) tabs[targetIndex].focus();
    }

    tabs.forEach(function (tab, idx) {
      tab.addEventListener('click', function () {
        selectTab(idx, false);
      });
      tab.addEventListener('keydown', function (event) {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          selectTab(idx + 1, true);
        } else if (event.key === 'ArrowLeft') {
          event.preventDefault();
          selectTab(idx - 1, true);
        } else if (event.key === 'Home') {
          event.preventDefault();
          selectTab(0, true);
        } else if (event.key === 'End') {
          event.preventDefault();
          selectTab(tabs.length - 1, true);
        }
      });
    });

    const lightbox = document.getElementById('gallery-lightbox');
    const lightboxImg = document.getElementById('gallery-lightbox-img');
    const lightboxCaption = document.getElementById('gallery-lightbox-caption');
    const lightboxClose = document.getElementById('gallery-lightbox-close');
    const zoomBtn = document.getElementById('gallery-zoom-btn');
    const mobileQuery = window.matchMedia('(max-width: 640px)');

    function openLightbox() {
      if (!lightbox || !lightboxImg || typeof lightbox.showModal !== 'function') return;
      if (!mobileQuery.matches) return;
      const activePanel = root.querySelector('.gallery-panel.is-active');
      const img = activePanel ? activePanel.querySelector('img') : null;
      if (!img) return;
      lightboxImg.src = img.currentSrc || img.src;
      lightboxImg.alt = img.alt || '';
      if (lightboxCaption && captionEl) {
        lightboxCaption.textContent = captionEl.textContent || '';
      }
      lightbox.showModal();
    }

    if (lightbox) {
      panels.forEach(function (panel) {
        const img = panel.querySelector('img');
        if (img) img.addEventListener('click', openLightbox);
      });
      if (zoomBtn) zoomBtn.addEventListener('click', openLightbox);
      if (lightboxClose) {
        lightboxClose.addEventListener('click', function () {
          lightbox.close();
        });
      }
      lightbox.addEventListener('click', function (event) {
        if (event.target === lightbox) lightbox.close();
      });
    }

    selectTab(0, false);
  }

  document.addEventListener('DOMContentLoaded', function () {
    initSmoothScroll();
    initReleaseInfo();
    initStarsBadge();
    initPlatformDropdown();
    initExtensionDownloadHighlight();
    initMobileNav();
    initMobileHeroVideo();
    initFaqAccordion();
    initRevealAnimations();
    initHeroVisibility();
    initTypingDemo();
    initEditorDemo();
    initExpressDemo();
    initExportStudioDemo();
    initAppearanceDemo();
    initAppGallery();
    initExtensionDemo();
    initAiWowDemo();
    initNavBarMorph();
    initCursorAwareDots();
  });
})();