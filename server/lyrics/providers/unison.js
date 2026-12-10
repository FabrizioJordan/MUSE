
const API_URL = "https://unison.betterlyrics.org/lyrics";
const TIMEOUT = 12000;

async function requestJSON(url) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(TIMEOUT)
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `Unison respondió HTTP ${response.status}`
    );
  }

  return response.json();
}

function getTrack(result) {
  return result?.success && result?.data?.lyrics
    ? result.data
    : null;
}

function hasUsableLyrics(result) {
  const track = getTrack(result);

  if (!track || typeof track.lyrics !== "string") {
    return false;
  }

  const lyrics = track.lyrics.trim();

  if (!lyrics) return false;

  const format = String(track.format || "").toLowerCase();

  if (format === "lrc") {
    return lyrics.split(/\r?\n/).some(line => {
      const timestamps = [
        ...line.matchAll(
          /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g
        )
      ];

      if (!timestamps.length) return false;

      return line
        .replace(
          /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g,
          ""
        )
        .trim().length > 0;
    });
  }

  if (format === "plain") {
    return true;
  }

  if (format === "ttml") {
    return (
      /<p\b/i.test(lyrics) &&
      /\bbegin\s*=/i.test(lyrics)
    );
  }

  return false;
}

function wrapResult(data, matchedBy) {
  if (!data) return null;

  return {
    data,
    matchedBy
  };
}

async function searchByVideoId(videoId) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId || "")) {
    return null;
  }

  const params = new URLSearchParams({
    v: videoId
  });

  const url = `${API_URL}?${params.toString()}`;

  console.log("[MUSE][UNISON] Buscando por ID de YouTube.");

  const result = await requestJSON(url);

  if (!getTrack(result)) {
    console.log(
      "[MUSE][UNISON] El ID no devolvió letras."
    );

    return null;
  }

  if (!hasUsableLyrics(result)) {
    console.log(
      "[MUSE][UNISON] El resultado por ID no tiene un formato utilizable."
    );

    return null;
  }

  console.log(
    "[MUSE][UNISON] Resultado válido por ID de YouTube."
  );

  return wrapResult(result, "youtube-video-id");
}

async function searchByMetadata({ title, artist, duration }) {
  const cleanTitle = String(title || "").trim();
  const cleanArtist = String(artist || "").trim();

  if (!cleanTitle || !cleanArtist) {
    return null;
  }

  const params = new URLSearchParams({
    song: cleanTitle,
    artist: cleanArtist
  });

  const numericDuration = Number(duration);

  if (
    Number.isFinite(numericDuration) &&
    numericDuration > 0
  ) {
    params.set(
      "duration",
      String(Math.round(numericDuration))
    );
  }

  const url = `${API_URL}?${params.toString()}`;

  console.log(
    "[MUSE][UNISON] Buscando por título y artista:",
    cleanTitle,
    "-",
    cleanArtist
  );

  const result = await requestJSON(url);

  if (!getTrack(result)) {
    console.log(
      "[MUSE][UNISON] La búsqueda por metadatos no devolvió letras."
    );

    return null;
  }

  if (!hasUsableLyrics(result)) {
    console.log(
      "[MUSE][UNISON] El resultado por metadatos no tiene un formato utilizable."
    );

    return null;
  }

  console.log(
    "[MUSE][UNISON] Resultado válido por metadatos."
  );

  return wrapResult(result, "metadata");
}

async function search(song = {}) {
  const errors = [];

  let videoResult = null;
  let metadataResult = null;

  // 1. Intentamos primero por ID.
  if (song.videoId) {
    try {
      videoResult = await searchByVideoId(song.videoId);
    } catch (error) {
      errors.push(error);

      console.warn(
        "[MUSE][UNISON] Falló la búsqueda por ID:",
        error.message
      );
    }
  }

  // 2. Si el resultado por ID no es sincronizado,
  // buscamos también por título y artista.
  const videoTrack = videoResult?.data?.data;
  const videoIsSynced =
    videoTrack?.format === "lrc" ||
    videoTrack?.format === "ttml";

  if (!videoIsSynced) {
    try {
      metadataResult = await searchByMetadata(song);
    } catch (error) {
      errors.push(error);

      console.warn(
        "[MUSE][UNISON] Falló la búsqueda por metadatos:",
        error.message
      );
    }
  }

  // 3. Si los metadatos encontraron letras sincronizadas,
  // tienen prioridad sobre las letras simples del ID.
  const metadataTrack = metadataResult?.data?.data;
  const metadataIsSynced =
    metadataTrack?.format === "lrc" ||
    metadataTrack?.format === "ttml";

  if (metadataIsSynced) {
    return metadataResult;
  }

  // 4. Si no hay una alternativa sincronizada,
  // conservamos el resultado válido por ID.
  if (videoResult) {
    return videoResult;
  }

  if (metadataResult) {
    return metadataResult;
  }

  if (errors.length > 0) {
    throw new Error(
      `Fallaron las consultas de Unison: ${
        errors.map(error => error.message).join("; ")
      }`
    );
  }

  return null;
}

module.exports = {
  search
};
