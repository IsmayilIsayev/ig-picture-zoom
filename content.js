(() => {
  "use strict";

  // Alt-text samples that indicate a profile picture (Instagram localizes these).
  // These are Instagram's own localized strings used for matching — keep as-is.
  const PROFILE_ALT_PATTERNS = [
    "profile picture",
    "profil şəkli",
    "profil fotoğrafı",
    "profil fotoğraf",
    "profil resmi",
    "foto de perfil",
    "photo de profil",
    "profilbild",
    "foto del profilo",
    "фото профиля",
    "profielfoto",
    "zdjęcie profilowe"
  ];

  const PREVIEW_ID = "ig-pp-zoom-preview";
  // Smallest rendered avatar (px) that triggers the big preview — avoids popping
  // a large circle next to tiny comment-thread avatars.
  const MIN_PREVIEW_AVATAR = 40;
  // Delay before the preview appears, so incidental mouse passes don't fire it.
  const HOVER_INTENT_MS = 130;

  let hideTimer = null;
  let showTimer = null;

  // Download URL and username of the currently shown image.
  let currentDownloadUrl = null;
  let currentUsername = null;

  // ---- Runtime theme detection ----
  // Instagram has its own in-app light/dark toggle, independent of the OS theme,
  // so we infer the theme from the page background luminance instead of
  // prefers-color-scheme, and set data-theme on our injected elements.
  function isDarkIg() {
    try {
      const bg = getComputedStyle(document.body).backgroundColor || "";
      const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
      if (m) {
        const lum = 0.2126 * +m[1] + 0.7152 * +m[2] + 0.0722 * +m[3];
        return lum < 128;
      }
    } catch (e) {
      /* fall through */
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  function applyTheme(el) {
    el.dataset.theme = isDarkIg() ? "dark" : "light";
  }

  // The element that shows the enlarged image (single instance on the page).
  // Clicking the image opens the full-resolution version in a new tab.
  function getPreview() {
    let el = document.getElementById(PREVIEW_ID);
    if (!el) {
      el = document.createElement("div");
      el.id = PREVIEW_ID;

      const img = document.createElement("img");
      img.alt = "";
      img.setAttribute("role", "button");
      img.tabIndex = 0;
      img.setAttribute("aria-label", "Open full-resolution image in a new tab");
      const openFull = () => {
        if (currentDownloadUrl) window.open(currentDownloadUrl, "_blank", "noopener");
      };
      img.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openFull();
      });
      img.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openFull();
        }
      });
      // If the shown image fails to load, keep the last good src (no broken glyph).
      img.addEventListener("error", () => {
        const spinner = el.querySelector(".ig-pp-spinner");
        if (spinner) spinner.style.display = "none";
      });
      el.appendChild(img);

      // Spinner shown until the HD image loads.
      const spinner = document.createElement("div");
      spinner.className = "ig-pp-spinner";
      el.appendChild(spinner);

      document.body.appendChild(el);
    }
    return el;
  }

  // Checks whether the given img element is a profile picture.
  function isProfilePic(img) {
    if (!(img instanceof HTMLImageElement)) return false;

    const alt = (img.getAttribute("alt") || "").toLowerCase();
    if (PROFILE_ALT_PATTERNS.some((p) => alt.includes(p))) return true;

    // No alt: treat square + circular-looking images as profile pictures.
    const w = img.width || img.naturalWidth;
    const h = img.height || img.naturalHeight;
    if (!w || !h) return false;
    const square = Math.abs(w - h) <= 3;
    const reasonable = w >= 16 && w <= 340; // from small avatar to large profile picture
    if (square && reasonable) {
      // The image itself, or its wrapping container, is circular.
      const r = parseFloat(getComputedStyle(img).borderRadius) || 0;
      if (r >= w * 0.3) return true;
      const parent = img.parentElement;
      if (parent) {
        const pr = parseFloat(getComputedStyle(parent).borderRadius) || 0;
        if (pr >= (parent.offsetWidth || w) * 0.3) return true;
      }
    }
    return false;
  }

  // Picks the highest-quality image source. Modern Instagram CDN URLs are signed,
  // so we do NOT strip size segments from the path (that yields 403/404). Instead
  // we prefer the largest candidate from srcset, otherwise the current src.
  function largestSrcset(img) {
    if (!img.srcset) return null;
    const candidates = img.srcset
      .split(",")
      .map((s) => {
        const [url, size] = s.trim().split(/\s+/);
        return { url, num: size ? parseFloat(size) : 0 };
      })
      .filter((c) => c.url);
    if (!candidates.length) return null;
    candidates.sort((a, b) => b.num - a.num);
    return candidates[0].url;
  }
  function bestSrc(img) {
    return largestSrcset(img) || img.currentSrc || img.src || "";
  }

  // Find the username (to fetch the HD image) — first the profile link, then the alt text.
  const NON_USER_SEGMENTS = new Set([
    "p", "reel", "reels", "explore", "stories", "direct", "accounts", "about"
  ]);
  function getUsername(img) {
    const a = img.closest('a[href^="/"]');
    if (a) {
      const seg = (a.getAttribute("href") || "").split("/").filter(Boolean)[0];
      if (seg && !NON_USER_SEGMENTS.has(seg)) return seg;
    }
    const alt = img.getAttribute("alt") || "";
    const m = alt.match(/^([A-Za-z0-9._]+)(?:['’]s|'| )/);
    if (m) return m[1];
    return null;
  }

  // Requests the HD profile picture from the background service worker by username.
  // Background does two steps: web_profile_info -> user.id -> /users/{id}/info/ (full-res).
  // Result object: { url, hasStory }. Cached with a short TTL so the story ring
  // does not go stale within a session.
  const HD_TTL_MS = 5 * 60 * 1000;
  const hdCache = new Map(); // username -> { info, ts }
  function fetchHd(username) {
    const cached = hdCache.get(username);
    if (cached && Date.now() - cached.ts < HD_TTL_MS) {
      return Promise.resolve(cached.info);
    }
    const p = new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: "GET_HD_PP", username }, (resp) => {
          if (chrome.runtime.lastError) {
            resolve(null);
            return;
          }
          resolve(
            resp && resp.ok ? { url: resp.url, hasStory: !!resp.hasStory } : null
          );
        });
      } catch (e) {
        resolve(null);
      }
    });
    p.then((info) => hdCache.set(username, { info, ts: Date.now() }));
    return p;
  }

  // Token to track which hover is active (prevents wrong replacement on fast hovers).
  let previewToken = 0;

  function showPreview(img) {
    clearTimeout(hideTimer);
    const token = ++previewToken;
    const preview = getPreview();
    applyTheme(preview);
    const previewImg = preview.querySelector("img");
    const spinner = preview.querySelector(".ig-pp-spinner");
    // Reset the story ring from the previous hover.
    preview.classList.remove("has-story");
    spinner.style.display = "none";
    // Show the existing image immediately (fast), then replace with HD.
    const initial = bestSrc(img);
    previewImg.src = initial;
    currentDownloadUrl = initial; // download at least this until HD arrives
    currentUsername = getUsername(img);

    const username = currentUsername;
    if (username) {
      // Show the spinner until the HD image arrives.
      spinner.style.display = "block";
      fetchHd(username).then((info) => {
        // Apply only if this hover is still active.
        if (token !== previewToken) return;
        // Active story ring.
        preview.classList.toggle("has-story", !!(info && info.hasStory));
        if (info && info.url) {
          // Preload the HD image so it is complete when shown.
          const pre = new Image();
          pre.onload = () => {
            if (token !== previewToken) return;
            previewImg.src = info.url;
            currentDownloadUrl = info.url;
            spinner.style.display = "none";
          };
          pre.onerror = () => {
            if (token === previewToken) spinner.style.display = "none";
          };
          pre.src = info.url;
        } else {
          spinner.style.display = "none";
        }
      });
    }

    const rect = img.getBoundingClientRect();
    preview.style.display = "block";

    // Compute size and place the preview NEXT TO the avatar (without covering it).
    requestAnimationFrame(() => {
      const pw = preview.offsetWidth;
      const ph = preview.offsetHeight;
      const gap = 14; // gap between avatar and preview
      const ringPad = 12; // extra room so the story ring (::before) does not clip
      const margin = 8 + ringPad; // minimum margin from the screen edge

      // Default: show to the right of the avatar.
      let left = rect.right + gap;
      let placedRight = true;

      // No room on the right — switch to the left.
      if (left + pw + margin > window.innerWidth) {
        left = rect.left - gap - pw;
        placedRight = false;
      }
      // If neither side fits — keep within bounds.
      left = Math.max(margin, Math.min(left, window.innerWidth - pw - margin));

      // Vertically center-align with the avatar.
      let top = rect.top + rect.height / 2 - ph / 2;
      top = Math.max(margin, Math.min(top, window.innerHeight - ph - margin));

      // Animation grows from the avatar's side.
      preview.style.transformOrigin = placedRight ? "left center" : "right center";
      preview.style.left = left + "px";
      preview.style.top = top + "px";
      preview.classList.add("visible");
    });
  }

  function hidePreview() {
    const el = document.getElementById(PREVIEW_ID);
    if (!el) return;
    // Hide with a delay so the cursor can move onto the download button / preview.
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      el.classList.remove("visible");
      setTimeout(() => {
        el.style.display = "none";
      }, 180);
    }, 320);
  }

  function hideNow() {
    clearTimeout(showTimer);
    const el = document.getElementById(PREVIEW_ID);
    if (el) {
      el.classList.remove("visible");
      el.style.display = "none";
    }
  }

  // Finds the avatar img under the cursor. Instagram often puts a transparent
  // click-overlay (link/div) over avatars, so the direct target may not be the
  // img — we check the whole element stack. Only avatars large enough to be
  // worth previewing are returned.
  function bigEnough(img) {
    return img.getBoundingClientRect().width >= MIN_PREVIEW_AVATAR;
  }
  function findAvatarAt(target, x, y) {
    const direct = target.closest && target.closest("img");
    if (direct && isProfilePic(direct) && bigEnough(direct)) return direct;
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (el === preview || (preview && preview.contains(el))) continue;
      if (el.tagName === "IMG" && isProfilePic(el) && bigEnough(el)) return el;
    }
    return null;
  }

  // ---- Transient toast for download feedback ----
  let toastEl = null;
  let toastTimer = null;
  function toast(message, isError) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "ig-pp-toast";
      toastEl.setAttribute("role", "status");
      toastEl.setAttribute("aria-live", "polite");
      document.body.appendChild(toastEl);
    }
    applyTheme(toastEl);
    toastEl.textContent = message;
    toastEl.dataset.error = isError ? "1" : "0";
    toastEl.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("visible"), 2200);
  }

  // Removes characters that are unsafe in a download filename.
  function safeFilename(name) {
    return (name || "instagram").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100);
  }

  // Sends a download request and shows a success/error toast.
  function requestDownload(url, filename) {
    try {
      chrome.runtime.sendMessage(
        { type: "DOWNLOAD_PP", url, filename: safeFilename(filename) },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            toast("Download failed", true);
          } else {
            toast("Saved to downloads");
          }
        }
      );
    } catch (err) {
      /* silently ignore if the extension context is gone */
    }
  }

  // ---- Hover download button for post (feed/explore) images ----

  const IMGDL_ID = "ig-pp-img-dl";
  let imgDlEl = null;
  let imgDlTarget = null;
  let postDlCounter = 0;

  // Is the given img a post/content image? (not a profile pic, large enough, from IG CDN)
  function isPostImage(img) {
    if (!(img instanceof HTMLImageElement)) return false;
    if (isProfilePic(img)) return false;
    const r = img.getBoundingClientRect();
    if (r.width < 180 || r.height < 180) return false;
    const src = img.currentSrc || img.src || "";
    return /scontent|cdninstagram|fbcdn/.test(src);
  }

  // Finds the post image under the cursor (IG places a transparent overlay over the image).
  function findPostImageAt(target, x, y) {
    const direct = target.closest && target.closest("img");
    if (direct && isPostImage(direct)) return direct;
    const stack = document.elementsFromPoint(x, y);
    for (const el of stack) {
      if (el.id === IMGDL_ID) continue;
      if (el.tagName === "IMG" && isPostImage(el)) return el;
    }
    return null;
  }

  function getImgDl() {
    if (imgDlEl) return imgDlEl;
    imgDlEl = document.createElement("button");
    imgDlEl.id = IMGDL_ID;
    imgDlEl.type = "button";
    imgDlEl.title = "Download image";
    imgDlEl.setAttribute("aria-label", "Download this image");
    imgDlEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    imgDlEl.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!imgDlTarget) return;
      const url = bestSrc(imgDlTarget);
      if (!url) return;
      postDlCounter += 1;
      requestDownload(url, "instagram_post_" + postDlCounter + ".jpg");
    });
    document.body.appendChild(imgDlEl);
    return imgDlEl;
  }

  function showImgDl(img) {
    const btn = getImgDl();
    const r = img.getBoundingClientRect();
    if (r.width < 180 || r.height < 180) {
      btn.style.display = "none";
      imgDlTarget = null;
      return;
    }
    imgDlTarget = img;
    applyTheme(btn);
    const size = 34;
    const m = 12;
    btn.style.left = r.right - size - m + "px";
    btn.style.top = r.top + m + "px";
    btn.style.display = "flex";
  }

  function hideImgDl() {
    if (imgDlEl) imgDlEl.style.display = "none";
    imgDlTarget = null;
  }

  let currentImg = null;
  let preview = null;

  // Whole-page event delegation (also works for avatars loaded later in the SPA).
  document.addEventListener(
    "mouseover",
    (e) => {
      if (!preview) preview = getPreview();
      // Over the download button — do nothing (keep the button visible).
      if (imgDlEl && imgDlEl.contains(e.target)) return;
      // Over the preview — keep it open.
      if (preview.contains(e.target)) {
        clearTimeout(hideTimer);
        return;
      }
      const img = findAvatarAt(e.target, e.clientX, e.clientY);
      if (img) {
        clearTimeout(hideTimer);
        if (img !== currentImg) {
          currentImg = img;
          // Hover-intent delay before showing the preview.
          clearTimeout(showTimer);
          showTimer = setTimeout(() => showPreview(img), HOVER_INTENT_MS);
        }
        hideImgDl(); // no post button while over an avatar
      } else {
        if (currentImg) {
          currentImg = null;
          clearTimeout(showTimer);
          hidePreview();
        }
        // Over a post image — show the download button.
        const post = findPostImageAt(e.target, e.clientX, e.clientY);
        if (post) showImgDl(post);
        else hideImgDl();
      }
    },
    true
  );

  // If the cursor is over neither the avatar nor the preview — hide.
  // (mouseover doesn't always fire when moving to empty space; this is a
  // reliable check. The avatar+preview form a single hover-safe zone.)
  function inRect(r, pad, x, y) {
    return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
  }
  document.addEventListener(
    "mousemove",
    (e) => {
      if (!currentImg) return;
      const p = document.getElementById(PREVIEW_ID);
      if (p && p.contains(e.target)) {
        clearTimeout(hideTimer); // over the preview — keep open
        return;
      }
      const overAvatar = inRect(currentImg.getBoundingClientRect(), 8, e.clientX, e.clientY);
      const overPreview =
        p && p.style.display !== "none" && inRect(p.getBoundingClientRect(), 12, e.clientX, e.clientY);
      if (!overAvatar && !overPreview) {
        currentImg = null;
        clearTimeout(showTimer);
        hidePreview();
      }
    },
    true
  );

  // Escape closes the preview immediately.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      currentImg = null;
      hideNow();
    }
  });

  // On scroll, hide the preview and refresh the badge.
  window.addEventListener(
    "scroll",
    () => {
      currentImg = null;
      clearTimeout(showTimer);
      hidePreview();
      hideImgDl();
      scheduleBadgeUpdate();
    },
    true
  );

  // ---- IG-style download badge in the corner of the real profile picture ----

  const BADGE_ID = "ig-pp-dl-badge";
  let badgeEl = null;
  let badgeAvatar = null;

  function getBadge() {
    if (badgeEl) return badgeEl;
    badgeEl = document.createElement("button");
    badgeEl.id = BADGE_ID;
    badgeEl.type = "button";
    badgeEl.title = "Download full-HD profile picture";
    badgeEl.setAttribute("aria-label", "Download full-HD profile picture");
    badgeEl.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
    badgeEl.addEventListener("click", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const username = badgeEl.dataset.username;
      const fallback = badgeAvatar ? bestSrc(badgeAvatar) : null;
      const info = username ? await fetchHd(username) : null;
      const hd = (info && info.url) || fallback;
      if (!hd) return;
      requestDownload(hd, (username || "instagram_pp") + "_hd.jpg");
    });
    document.body.appendChild(badgeEl);
    return badgeEl;
  }

  // Finds the main (large) profile picture on the page — the header avatar.
  function findMainAvatar() {
    const header = document.querySelector("header");
    const scope = header || document.body;
    let best = null;
    let bestW = 0;
    scope.querySelectorAll("img").forEach((img) => {
      if (!isProfilePic(img)) return;
      const w = img.getBoundingClientRect().width;
      if (w > bestW) {
        bestW = w;
        best = img;
      }
    });
    // Show the badge only on a sufficiently large avatar (not on small feed avatars).
    return best && bestW >= 88 ? best : null;
  }

  function updateBadge() {
    const avatar = findMainAvatar();
    const badge = getBadge();
    if (!avatar) {
      badge.style.display = "none";
      badgeAvatar = null;
      return;
    }
    const r = avatar.getBoundingClientRect();
    // Hide if not visible.
    if (r.bottom < 0 || r.top > window.innerHeight || r.width < 88) {
      badge.style.display = "none";
      return;
    }
    badgeAvatar = avatar;
    applyTheme(badge);
    const username = getUsername(avatar) || pageUsername();
    if (username) badge.dataset.username = username;

    const size = 36;
    // Bottom-right corner (like IG's story "+" badge).
    const offset = r.width * 0.14;
    const left = r.right - size - offset;
    const top = r.bottom - size - offset;
    badge.style.left = left + "px";
    badge.style.top = top + "px";
    badge.style.display = "flex";
  }

  // Username from the URL path (e.g. instagram.com/username/).
  function pageUsername() {
    const seg = location.pathname.split("/").filter(Boolean)[0];
    if (seg && !NON_USER_SEGMENTS.has(seg)) return seg;
    return null;
  }

  let badgeRaf = 0;
  function scheduleBadgeUpdate() {
    if (badgeRaf) return;
    badgeRaf = requestAnimationFrame(() => {
      badgeRaf = 0;
      updateBadge();
    });
  }

  window.addEventListener("resize", scheduleBadgeUpdate, true);

  // Refresh the badge when the SPA page changes / the avatar loads later.
  const mo = new MutationObserver(() => scheduleBadgeUpdate());
  mo.observe(document.body, { childList: true, subtree: true });

  scheduleBadgeUpdate();
})();
