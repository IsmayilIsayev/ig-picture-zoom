// Public app id used by Instagram's web client.
// It must be sent as a header for the requests to be accepted.
const IG_APP_ID = "936619743392459";

async function fetchInfoEndpoint(base, userId, label) {
  try {
    const res = await fetch(`${base}/api/v1/users/${userId}/info/`, {
      headers: { "x-ig-app-id": IG_APP_ID },
      credentials: "include",
    });
    console.info(`[PP Zoomer] ${label} endpoint status: ${res.status}`);
    if (!res.ok) return null;
    const json = await res.json();
    const url = json?.user?.hd_profile_pic_url_info?.url;
    if (url) {
      console.info(`[PP Zoomer] full-res URL obtained (${label}).`);
      return url;
    }
    console.warn(`[PP Zoomer] ${label} OK but hd_profile_pic_url_info is empty.`);
  } catch (e) {
    console.warn(`[PP Zoomer] ${label} request failed:`, e);
  }
  return null;
}

async function getHdProfilePic(username) {
  console.info(`[PP Zoomer] request received: ${username}`);

  // Step 1: get the user id + 320px HD url (fallback) via web_profile_info.
  const profileRes = await fetch(
    `https://www.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(username)}`,
    {
      headers: { "x-ig-app-id": IG_APP_ID },
      credentials: "include",
    }
  );
  console.info(`[PP Zoomer] web_profile_info status: ${profileRes.status}`);

  if (!profileRes.ok) {
    throw new Error(`web_profile_info request failed: ${profileRes.status}`);
  }

  const profileJson = await profileRes.json();
  const user = profileJson?.data?.user;
  if (!user) throw new Error("User not found (you may need to be logged in).");

  const fallbackUrl = user.profile_pic_url_hd || user.profile_pic_url;
  // If there is an active public story, show a gradient ring around the preview.
  const hasStory = !!user.has_public_story;

  // Step 2: for full-res, try www first (works with the web session), else
  // fall back to i.instagram.com (the mobile endpoint).
  const hdUrl =
    (await fetchInfoEndpoint("https://www.instagram.com", user.id, "www")) ||
    (await fetchInfoEndpoint("https://i.instagram.com", user.id, "i.instagram"));

  if (hdUrl) return { url: hdUrl, hasStory };

  console.warn("[PP Zoomer] both endpoints failed; using the 320px fallback.");
  if (!fallbackUrl) throw new Error("Could not obtain the profile picture URL.");
  return { url: fallbackUrl, hasStory };
}

// The "stp" query param in CDN urls carries size/crop transforms. Modern urls
// are signed, so removing it usually fails; we still try — if it works, the
// original size is returned.
async function tryGetOriginalSize(url) {
  try {
    const u = new URL(url);
    if (!u.searchParams.has("stp")) return url;
    u.searchParams.delete("stp");
    const candidate = u.toString();

    const res = await fetch(candidate, { method: "GET" });
    const type = res.headers.get("content-type") || "";
    if (res.ok && type.startsWith("image/")) return candidate;
  } catch (e) {
    console.warn("[PP Zoomer] original-size attempt failed:", e);
  }
  return url;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.type === "GET_HD_PP" && msg.username) {
    getHdProfilePic(msg.username)
      .then(async ({ url, hasStory }) => {
        const finalUrl = await tryGetOriginalSize(url);
        sendResponse({ ok: true, url: finalUrl, hasStory });
      })
      .catch((err) => {
        console.error("[PP Zoomer] error:", err);
        sendResponse({ ok: false, error: String(err.message || err) });
      });
    return true; // keep the message channel open for the async sendResponse
  }

  if (msg?.type === "DOWNLOAD_PP" && msg.url) {
    chrome.downloads.download(
      {
        url: msg.url,
        filename: msg.filename || "instagram_pp_hd.jpg",
        saveAs: false,
      },
      (id) => {
        if (chrome.runtime.lastError) {
          console.warn("[PP Zoomer] download error:", chrome.runtime.lastError.message);
          sendResponse({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          sendResponse({ ok: true, id });
        }
      }
    );
    return true; // async sendResponse for the download callback
  }
});

// ---- Right-click menu: open the full-size image ----
const MENU_ID = "ig-pp-open-full";

chrome.runtime.onInstalled.addListener(() => {
  // Remove any stale item first so re-installs/updates never hit a duplicate-id error.
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: MENU_ID,
      title: "Open full-size image",
      contexts: ["image"],
      documentUrlPatterns: [
        "https://www.instagram.com/*",
        "https://instagram.com/*",
      ],
    });
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) return;
  const src = info.srcUrl || "";
  // Note: modern Instagram CDN urls are signed, so stripping size segments may
  // fail; this is a best-effort attempt for older, unsigned urls.
  const full = src
    .replace(/\/s\d+x\d+\//g, "/")
    .replace(/\/p\d+x\d+\//g, "/");
  if (full) {
    chrome.tabs.create({ url: full, index: tab ? tab.index + 1 : undefined });
  }
});
