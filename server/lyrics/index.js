
const lrclib = require("./providers/lrclib");
const unison = require("./providers/unison");
const lyricsovh = require("./providers/lyricsovh");

const {
  chooseBestResult,
  rankCandidates,
  cleanSearchTitle,
  normalize,
  normalizeVersion,
  scoreResult
} = require("./matcher");

function getLogTime() {
  return new Date().toLocaleTimeString("es-UY", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
}

async function runProvider(name, callback, song, logSong = song) {
  const startedAt = Date.now();

  console.log(
    `[${getLogTime()}] [MUSE][WRAPPER] ${name}: buscando "${logSong.title}" — ${logSong.artist}`
  );

  try {
    const result = await callback(song);

    console.log(
      `[${getLogTime()}] [MUSE][WRAPPER] ${name}: ${
        result ? "LETRAS ACEPTADAS" : "SIN COINCIDENCIA ACEPTADA"
      } (${Date.now() - startedAt} ms)`
    );

    return result;
  } catch (error) {
    console.error(
      `[${getLogTime()}] [MUSE][WRAPPER] ${name}: ERROR (${Date.now() - startedAt} ms) — ${error.message}`
    );

    return null;
  }
}



function parseLRC(text = "") {
  return text
    .split(/\r?\n/)
    .flatMap(line => {
      const timestamps = [
        ...line.matchAll(
          /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g
        )
      ];

      if (!timestamps.length) return [];

      const lyricText = line
        .replace(
          /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g,
          ""
        )
        .trim();

      if (!lyricText) return [];

      return timestamps.map(match => {
        const fraction = Number(
          (match[3] || "0").padEnd(3, "0")
        );

        return {
          time:
            Number(match[1]) * 60 +
            Number(match[2]) +
            fraction / 1000,
          text: lyricText
        };
      });
    })
    .sort((a, b) => a.time - b.time);
}



function normalizeLRCLIB(candidate, song) {
  if (!candidate) return null;

  if (candidate.instrumental) {
    return {
      provider: "LRCLIB",
      instrumental: true,
      label: "LRCLIB · INSTRUMENTAL",
      matchedBy: "metadata"
    };
  }

  const syncedLyrics = candidate.syncedLyrics || "";
  const plainLyrics = candidate.plainLyrics || "";

  const lines = syncedLyrics
    ? parseLRC(syncedLyrics)
    : [];

  if (!lines.length && !plainLyrics.trim()) {
    return null;
  }

  const candidateDuration = Number(candidate.duration || 0);
  const expectedDuration = Number(song.duration || 0);

  const durationMatches =
    candidateDuration > 0 &&
    expectedDuration > 0 &&
    Math.abs(candidateDuration - expectedDuration) <= 2;

  const exact =
    normalizeVersion(candidate.trackName || candidate.name || "") ===
      normalizeVersion(song.title) &&
    normalize(candidate.artistName || "") ===
      normalize(song.artist) &&
    durationMatches;

  return {
    provider: "LRCLIB",
    label: exact
      ? "LRCLIB · COINCIDENCIA EXACTA"
      : `LRCLIB · COINCIDENCIA ALTERNATIVA (${candidate.trackName || candidate.name || "alternativa"})`,
    lines,
    plainLyrics,
    matchedBy: exact ? "exact" : "alternative",
    trackName: candidate.trackName || candidate.name,
    artistName: candidate.artistName,
    duration: candidate.duration,
    expectedTitle: song.title,
    expectedArtist: song.artist
  };
}

function normalizeUnison(result, song) {
  const track = result?.data?.data;

  if (!track?.lyrics) return null;

  let lines = [];
  let plainLyrics = "";

  if (track.format === "lrc") {
    lines = parseLRC(track.lyrics);
  } else if (track.format === "plain") {
    plainLyrics = track.lyrics;
  } else if (track.format !== "ttml") {
    return null;
  }

  if (!lines.length && !plainLyrics && track.format !== "ttml") {
    return null;
  }

  const credits = [];

  if (track.videoId) {
    credits.push({
      label: "Lyrics from Unison",
      url: `https://unison.betterlyrics.org/song/${track.videoId}`
    });
  }

  if (track.submitter?.displayName && track.submitter?.keyId) {
    credits.push({
      label: track.submitter.displayName,
      url: `https://unison.betterlyrics.org/curator/${track.submitter.keyId}`
    });
  }

  return {
    provider: "Unison",
    label: `UNISON · ${track.format.toUpperCase()}`,
    lines,
    plainLyrics,
    ttmlLyrics: track.format === "ttml" ? track.lyrics : "",
    credits,
    matchedBy: result.matchedBy,
    trackName: track.title || "",
    artistName: track.artist || "",
    expectedTitle: song.title,
    expectedArtist: song.artist,
    videoId: track.videoId || ""
  };
}

function normalizeLyricsOVH(result, song) {
  if (!result?.lyrics?.trim()) return null;

  return {
    provider: "Lyrics.ovh",
    label: "LYRICS.OVH · LETRA SIN SINCRONIZACIÓN",
    lines: [],
    plainLyrics: result.lyrics,
    matchedBy: result.matchedBy,

    expectedTitle: song.title,
    expectedArtist: song.artist,

    trackName: "",
    artistName: "",

    unverifiedMetadata: true
  };
}

async function searchLyrics(song, sendUpdate) {
  const cleanedTitle = cleanSearchTitle(song.title);

  const parts = cleanedTitle.split(/\s+-\s+/);

  let searchSong = {
    ...song,
    title: cleanedTitle
  };

  if (parts.length === 2) {
    const left = parts[0].trim();
    const right = parts[1].trim();

    const channel = normalize(song.artist);
    const leftMatch = normalize(left);
    const rightMatch = normalize(right);

    // Si el canal coincide con uno de los dos segmentos,
    // ese segmento es la mejor pista para identificar al artista.
    if (channel && channel === leftMatch) {
      searchSong = {
        ...song,
        title: right,
        artist: left
      };
    } else if (channel && channel === rightMatch) {
      searchSong = {
        ...song,
        title: left,
        artist: right
      };
    } else {
      // Si el canal no coincide, conservamos la interpretación
      // habitual: canción a la izquierda, artista a la derecha.
      searchSong = {
        ...song,
        title: left,
        artist: right
      };
    }
  }

  console.log(
    `[${getLogTime()}] [MUSE][SEARCH] Título: "${searchSong.title}" | Artista: "${searchSong.artist}"`
  );


  const results = [];
  let lastSentResult = null;

  const sendBestResult = () => {
    const available = results.filter(
      result => result && !result.instrumental
    );

    const best = chooseBestResult(available, searchSong);

    if (!best) return;

    if (lastSentResult) {
      const winner = chooseBestResult(
        [lastSentResult, best],
        searchSong
      );

      if (winner !== best) return;
    }

    lastSentResult = best;

    const bestScore = scoreResult(best, searchSong);

    sendUpdate?.({
      found: true,
      ...best
    });

    console.log(
      `[MUSE][SEARCH] Mejor resultado: ${best.provider} | ` +
      `${best.label} | Puntuación: ${bestScore}`
    );
  };


  const tasks = [


    runProvider("LRCLIB", async () => {
      const result = await lrclib.search(searchSong);
      const candidates = [];

      const exact = normalizeLRCLIB(result?.exact, searchSong);

      if (exact) {
        candidates.push(exact);
      }

      const alternatives = result?.alternatives || [];

      console.log(
        "[MUSE][LRCLIB][DEBUG] Resultados recibidos:",
        alternatives.length
      );

      console.log(
        "[MUSE][LRCLIB][DEBUG] Títulos recibidos:",
        alternatives.map(candidate => ({
          title: candidate.trackName,
          artist: candidate.artistName,
          duration: candidate.duration,
          instrumental: candidate.instrumental
        }))
      );

      const ranked = rankCandidates(alternatives, searchSong);

      console.log(
        "[MUSE][LRCLIB][DEBUG] Resultados después de rankCandidates:",
        ranked.length,
        ranked.map(candidate => ({
          title: candidate.trackName,
          artist: candidate.artistName,
          score: candidate.score,
          titleScore: candidate.titleScore,
          artistScore: candidate.artistScore,
          versionMatch: candidate.versionMatch
        }))
      );

      for (const candidate of ranked) {
        const normalized = normalizeLRCLIB(candidate, searchSong);

        if (normalized) {
          candidates.push(normalized);
        } else {
          console.log(
            "[MUSE][LRCLIB][DEBUG] Descartado por normalizeLRCLIB:",
            candidate.trackName,
            "—",
            candidate.artistName
          );
        }
      }

      return chooseBestResult(candidates, searchSong);
    }, song, searchSong),



    runProvider("Unison", async () => {
      return normalizeUnison(await unison.search(searchSong), searchSong);
    }, song, searchSong),

    runProvider("Lyrics.ovh", async () => {
      return normalizeLyricsOVH(
        await lyricsovh.search(searchSong),
        searchSong
      );
    }, song, searchSong)
  ];

  await Promise.all(
    tasks.map(async task => {
      const result = await task;

      if (!result) return;

      results.push(result);

      if (!result.instrumental) {
        sendBestResult();
      }
    })
  );

  // Si todas las fuentes devolvieron instrumental,
  // recién ahora mostramos ese resultado.
  const instrumental = results.find(
    result => result.instrumental
  );

  if (instrumental && results.every(
    result => result.instrumental
  )) {
    sendUpdate?.({
      found: true,
      ...instrumental
    });

    return {
      found: true,
      ...instrumental
    };
  }

  const best = chooseBestResult(
    results.filter(result => !result.instrumental),
    searchSong
  );

  if (!best) {
    const emptyResult = {
      found: false,
      message: "No encontramos letras en las fuentes disponibles."
    };

    sendUpdate?.(emptyResult);
    return emptyResult;
  }

  return {
    found: true,
    ...best
  };
}

module.exports = { searchLyrics };
