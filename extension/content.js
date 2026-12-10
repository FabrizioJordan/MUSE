// Reads the active HTML media element on YouTube / YouTube Music.
console.log("[MUSE] Detector iniciado en:", location.href);
let lastSignature = "";
let timer;

function getMediaState() {
  const media = document.querySelector("video");
  if (!media) return null;

  const title =
    document.querySelector("h1.ytd-watch-metadata yt-formatted-string")?.textContent?.trim() ||
    document.querySelector("ytmusic-player-bar .title")?.textContent?.trim() ||
    document.title.replace(/\s*-\s*YouTube\s*$/, "").replace(/\s*-\s*YouTube Music\s*$/, "").trim();

  const artist =
    document.querySelector("ytmusic-player-bar .byline")?.textContent?.trim() ||
    document.querySelector("#owner yt-formatted-string")?.textContent?.trim() ||
    "";

  const thumbnail =
    document.querySelector("ytmusic-player-bar img")?.src ||
    document.querySelector("video")?.poster ||
    "";

  const videoId = new URL(location.href).searchParams.get("v") || "";

  return {
    title: title || "Reproducción de YouTube",
    artist,
    videoId,
    thumbnail,
    currentTime: Number.isFinite(media.currentTime) ? media.currentTime : 0,
    duration: Number.isFinite(media.duration) ? media.duration : 0,
    paused: media.paused,
    playbackRate: media.playbackRate,
    source: location.hostname === "music.youtube.com" ? "YouTube Music" : "YouTube",
    url: location.href,
    updatedAt: Date.now()
  };
}

function publish(force = false) {
  const state = getMediaState();
  if (!state) return;
  const signature = JSON.stringify({
    title: state.title, artist: state.artist, thumbnail: state.thumbnail,
    paused: state.paused, currentBucket: Math.floor(state.currentTime)
  });
  if (!force && signature === lastSignature) return;
  lastSignature = signature;
  try {
    chrome.runtime.sendMessage({
      type: "MUSE_STATE",
      state
    }).catch(() => {});
  } catch (error) {
    console.warn("[MUSE] Contexto de extensión invalidado:", error.message);
  }
}

function startPolling() {
  clearInterval(timer);
  timer = setInterval(() => publish(), 1000);
  publish(true);
}
startPolling();

document.addEventListener("yt-navigate-finish", () => setTimeout(() => publish(true), 800));
document.addEventListener("visibilitychange", () => { if (!document.hidden) publish(true); });

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "MUSE_COMMAND") return;
  const media = document.querySelector("video");
  if (!media) {
    sendResponse({ ok: false, message: "No se encontró un reproductor." });
    return;
  }

  switch (message.command) {
    case "toggle":
      if (media.paused) {
        media.play()
          .then(() => sendResponse({ ok: true }))
          .catch((error) => sendResponse({
            ok: false,
            message: "No se pudo reproducir: " + error.message
          }));
      } else {
        media.pause();
        sendResponse({ ok: true });
      }
      return true;

    case "play":
      media.play()
        .then(() => sendResponse({ ok: true }))
        .catch((error) => sendResponse({
          ok: false,
          message: "No se pudo reproducir: " + error.message
        }));
      return true;

    case "pause":
      media.pause();
      sendResponse({ ok: true });
      return;

    case "next": {
      const button = document.querySelector(
        "#movie_player .ytp-next-button"
      );

      if (button && !button.disabled) {
        button.click();
        sendResponse({ ok: true });
      } else {
        sendResponse({
          ok: false,
          message: "YouTube no ofrece un siguiente video en este momento."
        });
      }
      return;
    }

    case "previous": {
      const button = document.querySelector(
        "#movie_player .ytp-prev-button"
      );

      if (button && !button.disabled) {
        button.click();
        sendResponse({ ok: true });
      } else {
        sendResponse({
          ok: false,
          message: "No hay un video anterior disponible. Puede que necesites estar en una lista de reproducción."
        });
      }
      return;
    }

    case "seek": {
      const seconds = Number(message.seconds);

      if (!Number.isFinite(seconds) || !Number.isFinite(media.duration)) {
        sendResponse({ ok: false, message: "Posición inválida." });
        return;
      }

      media.currentTime = Math.max(0, Math.min(seconds, media.duration));

      sendResponse({ ok: true });
      return;
    }

    default:
      sendResponse({
        ok: false,
        message: "Comando desconocido."
      });
  }
});
