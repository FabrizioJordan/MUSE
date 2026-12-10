
const BASE_URL = "https://lrclib.net/api";

const USER_AGENT = "MUSE-Music-Remote/0.4.0";

async function requestJSON(url, timeout = 10000) {
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
      "X-User-Agent": USER_AGENT
    },
    signal: AbortSignal.timeout(timeout)
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    throw new Error(
      `LRCLIB respondió HTTP ${response.status}`
    );
  }

  return response.json();
}

// Comprueba que el formato sincronizado tenga timestamps
// y texto, usando el mismo formato que parseLRC en index.js.
function hasUsableSyncedLyrics(value = "") {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  return value.split(/\r?\n/).some(line => {
    const timestamps = [
      ...line.matchAll(
        /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g
      )
    ];

    if (!timestamps.length) {
      return false;
    }

    const text = line
      .replace(
        /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g,
        ""
      )
      .trim();

    return text.length > 0;
  });
}

function hasAnyLyrics(result) {
  return Boolean(
    result &&
    (
      result.syncedLyrics?.trim() ||
      result.plainLyrics?.trim() ||
      result.instrumental
    )
  );
}

function getSearchQueries(title) {
  const queries = [title];

  // Si el título incluye un sufijo separado por guion,
  // también buscamos sin ese sufijo.
  const withoutSuffix = title
    .replace(/\s+-\s+[^-]+$/, "")
    .trim();

  if (
    withoutSuffix &&
    withoutSuffix.toLowerCase() !== title.toLowerCase()
  ) {
    queries.push(withoutSuffix);
  }

  return [...new Set(queries)];
}

function getCandidateKey(candidate) {
  if (candidate?.id !== undefined && candidate?.id !== null) {
    return `id:${candidate.id}`;
  }

  return [
    candidate?.trackName || "",
    candidate?.artistName || "",
    candidate?.duration || ""
  ]
    .join("|")
    .toLowerCase();
}

async function search({ title, artist, duration }) {
  const cleanTitle = String(title || "").trim();

  if (!cleanTitle) {
    return {
      exact: null,
      alternatives: []
    };
  }

  const errors = [];
  let exact = null;

  // 1. Primero intentamos la coincidencia exacta.
  const exactParams = new URLSearchParams({
    track_name: cleanTitle,
    artist_name: String(artist || "").trim(),
    duration: String(Math.round(Number(duration) || 0))
  });

  const exactUrl =
    `${BASE_URL}/get?${exactParams.toString()}`;

  try {
    console.log(
      "[MUSE][LRCLIB] Probando coincidencia exacta:",
      cleanTitle
    );

    exact = await requestJSON(exactUrl);

    if (exact && hasUsableSyncedLyrics(exact.syncedLyrics)) {
      console.log(
        "[MUSE][LRCLIB] Coincidencia exacta con sincronización válida."
      );

      return {
        exact,
        alternatives: []
      };
    }

    if (exact) {
      console.log(
        "[MUSE][LRCLIB] Coincidencia exacta encontrada, pero sin sincronización utilizable. Buscando alternativas."
      );
    } else {
      console.log(
        "[MUSE][LRCLIB] No se encontró coincidencia exacta."
      );
    }
  } catch (error) {
    errors.push(error);

    console.warn(
      "[MUSE][LRCLIB] Falló la búsqueda exacta:",
      error.message
    );
  }

  // 2. Buscamos alternativas por título.
  // No dependemos del artista del canal de YouTube:
  // puede no ser el intérprete real.
  const queries = getSearchQueries(cleanTitle);

  const searchResults = await Promise.all(
    queries.map(async query => {
      const params = new URLSearchParams({ q: query });

      const url =
        `${BASE_URL}/search?${params.toString()}`;

      try {
        console.log(
          "[MUSE][LRCLIB] Probando búsqueda alternativa:",
          query
        );

        const results = await requestJSON(url);

        const validResults = Array.isArray(results)
          ? results
          : [];

        console.log(
          `[MUSE][LRCLIB] ${validResults.length} resultado(s) para:`,
          query
        );

        return validResults;
      } catch (error) {
        errors.push(error);

        console.warn(
          "[MUSE][LRCLIB] Falló la búsqueda alternativa:",
          query,
          error.message
        );

        return [];
      }
    })
  );

  // 3. Combinamos y eliminamos duplicados.
  const alternativesMap = new Map();

  for (const results of searchResults) {
    for (const candidate of results) {
      if (!candidate || !hasAnyLyrics(candidate)) {
        continue;
      }

      const key = getCandidateKey(candidate);

      if (!alternativesMap.has(key)) {
        alternativesMap.set(key, candidate);
      }
    }
  }

  const alternatives = [...alternativesMap.values()];

  console.log(
    `[MUSE][LRCLIB] Búsqueda finalizada: ${alternatives.length} alternativa(s).`
  );

  // Si todas las consultas fallaron, dejamos que index.js
  // registre el error mediante su manejo habitual.
  if (!exact && alternatives.length === 0 && errors.length > 0) {
    throw new Error(
      `Fallaron las consultas de LRCLIB: ${
        errors.map(error => error.message).join("; ")
      }`
    );
  }

  return {
    exact: hasAnyLyrics(exact) ? exact : null,
    alternatives
  };
}

module.exports = {
  search
};
