
const PROMOTIONAL_TAGS = [
  "official music video",
  "video clip oficial",
  "cover audio + letra",
  "cover audio letra",
  "cover audio",
  "cover letra",
  "official video",
  "video oficial",
  "official audio",
  "audio oficial",
  "con letra",
  "visualizer",
  "lyrics",
  "lyric",
  "letra",
  "official",
  "video",
  "audio",
  "hd",
  "4k",
  "promocional"
];

const PROMOTIONAL_REPLACEMENTS = [
  {
    pattern: /\bcover\s+audio\s*\+\s*letra\b/gi,
    replacement: "cover"
  },
  {
    pattern: /\bcover\s+audio\s+letra\b/gi,
    replacement: "cover"
  },
  {
    pattern: /\bcover\s+audio\b/gi,
    replacement: "cover"
  },
  {
    pattern: /\bcover\s+letra\b/gi,
    replacement: "cover"
  }
];

const VERSION_TAGS = {
  live: [
    "live version",
    "live",
    "en vivo"
  ],
  acoustic: [
    "acoustic version",
    "acoustic",
    "acustico",
    "acustica"
  ],
  remix: [
    "remix"
  ],
  remastered: [
    "remastered version",
    "remastered",
    "remaster"
  ],
  instrumental: [
    "instrumental"
  ],
  spedup: [
    "sped up",
    "sped-up"
  ],
  slowed: [
    "slowed"
  ],
  nightcore: [
    "nightcore"
  ],
  karaoke: [
    "karaoke"
  ],
  demo: [
    "demo version",
    "demo"
  ],
  cover: [
    "cover version",
    "cover"
  ]
};

function normalize(value = "") {
  return String(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function cleanSearchTitle(value = "", promotionalTags = PROMOTIONAL_TAGS) {
  let title = String(value);

  // Primero conservamos explícitamente "Cover" en estas expresiones.
  for (const item of PROMOTIONAL_REPLACEMENTS) {
    title = title.replace(item.pattern, item.replacement);
  }

  title = title.replace(
    /[\[(]\s*(cover)\s*[\])]/gi,
    "$1"
  );

  // Elimina años entre paréntesis o corchetes.
  title = title.replace(
    /[\[(]\s*(?:19|20)\d{2}\s*[\])]/g,
    " "
  );

  // Elimina años aislados al final del título.
  title = title.replace(
    /(?:^|\s)[-–—|,:]?\s*(?:19|20)\d{2}\s*$/g,
    " "
  );

  // Elimina etiquetas promocionales, de mayor a menor longitud.
  const tags = [...promotionalTags]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);

  for (const tag of tags) {
    const escaped = escapeRegExp(tag);

    const pattern = new RegExp(
      `(^|[\\s|,;:()\\[\\]{}–—-])${escaped}(?=$|[\\s|,;:()\\[\\]{}–—-])`,
      "gi"
    );

    title = title.replace(pattern, "$1");
  }

  // Limpia paréntesis y corchetes vacíos.
  title = title
    .replace(/\(\s*\)/g, " ")
    .replace(/\[\s*\]/g, " ");

  // Limpia separadores sobrantes.
  title = title
    .replace(/\s+/g, " ")
    .replace(/^[\s|,;:–—-]+|[\s|,;:–—-]+$/g, "")
    .trim();

  return title;
}

function getVersionTags(value = "") {
  const normalized = normalize(cleanSearchTitle(value));
  const found = new Set();

  for (const [category, aliases] of Object.entries(VERSION_TAGS)) {
    for (const alias of aliases) {
      const normalizedAlias = normalize(alias);

      if (
        normalized === normalizedAlias ||
        normalized.endsWith(` ${normalizedAlias}`)
      ) {
        found.add(category);
        break;
      }
    }
  }

  return [...found].sort();
}

function removeVersionSuffix(value = "") {
  let normalized = normalize(cleanSearchTitle(value));

  for (const aliases of Object.values(VERSION_TAGS)) {
    const sortedAliases = [...aliases]
      .map(normalize)
      .sort((a, b) => b.length - a.length);

    for (const alias of sortedAliases) {
      const suffix = new RegExp(
        `(?:^|\\s)${escapeRegExp(alias)}$`
      );

      normalized = normalized.replace(suffix, "").trim();
    }
  }

  return normalized;
}

function normalizeBaseTitle(value = "") {
  return removeVersionSuffix(value);
}

// Normaliza el título conservando la versión, pero usando nombres canónicos.
// Por ejemplo: "Song - Live Version" y "Song (Live)" coinciden.
function normalizeVersion(value = "") {
  const baseTitle = normalizeBaseTitle(value);
  const versions = getVersionTags(value);

  return [baseTitle, ...versions]
    .filter(Boolean)
    .join(" ")
    .trim();
}

function similarity(a = "", b = "") {
  const left = String(a);
  const right = String(b);

  if (left === right) return 1;
  if (!left.length || !right.length) return 0;

  const previous = Array.from(
    { length: right.length + 1 },
    (_, index) => index
  );

  for (let i = 1; i <= left.length; i++) {
    let diagonal = previous[0];
    previous[0] = i;

    for (let j = 1; j <= right.length; j++) {
      const oldValue = previous[j];

      const cost =
        left[i - 1] === right[j - 1] ? 0 : 1;

      previous[j] = Math.min(
        previous[j] + 1,
        previous[j - 1] + 1,
        diagonal + cost
      );

      diagonal = oldValue;
    }
  }

  const distance = previous[right.length];

  return 1 - distance / Math.max(left.length, right.length);
}

function sameVersions(a = [], b = []) {
  if (a.length !== b.length) return false;

  return a.every((version, index) => version === b[index]);
}

function scoreCandidate(candidate, song) {
  const candidateTitle =
    candidate?.trackName ||
    candidate?.name ||
    candidate?.title ||
    "";

  const candidateArtist =
    candidate?.artistName ||
    candidate?.artist ||
    "";

  const candidateDuration = Number(
    candidate?.duration || 0
  );

  const songDuration = Number(song?.duration || 0);

  const titleScore = similarity(
    normalizeBaseTitle(candidateTitle),
    normalizeBaseTitle(song?.title || "")
  );

  const artistScore = similarity(
    normalize(candidateArtist),
    normalize(song?.artist || "")
  );

  const candidateVersions = getVersionTags(candidateTitle);
  const songVersions = getVersionTags(song?.title || "");

  const versionMatch = sameVersions(
    candidateVersions,
    songVersions
  );

  const durationDiff =
    candidateDuration > 0 && songDuration > 0
      ? Math.abs(candidateDuration - songDuration)
      : null;

  const durationScore =
    durationDiff === null
      ? 0
      : Math.max(0, 1 - durationDiff / 30);

  const score =
    titleScore * 0.50 +
    artistScore * 0.35 +
    durationScore * 0.15;

  return {
    candidate,
    score,
    titleScore,
    artistScore,
    durationScore,
    durationDiff,
    candidateVersions,
    songVersions,
    versionMatch
  };
}

function rankCandidates(candidates, song) {
  if (!Array.isArray(candidates)) return [];

  return candidates
    .map(candidate => scoreCandidate(candidate, song))
    .filter(result => {
      const titleAndArtistMatch =
        result.titleScore >= 0.65 &&
        result.artistScore >= 0.55;

      const titleAndDurationMatch =
        result.titleScore >= 0.75 &&
        result.durationDiff !== null &&
        result.durationDiff <= 10;

      return (
        result.versionMatch &&
        (titleAndArtistMatch || titleAndDurationMatch)
      );
    })
    .sort((a, b) => b.score - a.score)
    .map(result => ({
      ...result.candidate,
      score: result.score,
      titleScore: result.titleScore,
      artistScore: result.artistScore,
      durationDiff: result.durationDiff,
      versionMatch: result.versionMatch
    }));
}

function scoreResult(result, song) {
  if (!result || !song) return 0;

  let score = 0;

  if (result.matchedBy === "youtube-video-id") {
    score += 60;
  } else if (result.matchedBy === "exact") {
    score += 80;
  }

  if (!result.unverifiedMetadata) {
    const candidateTitle =
      result.trackName ||
      result.candidateTitle ||
      result.title ||
      "";

    const candidateArtist =
      result.artistName ||
      result.candidateArtist ||
      result.artist ||
      "";

    if (candidateTitle) {
      score += similarity(
        normalizeBaseTitle(candidateTitle),
        normalizeBaseTitle(song.title || "")
      ) * 30;

      const candidateVersions = getVersionTags(candidateTitle);
      const songVersions = getVersionTags(song.title || "");

      if (!sameVersions(candidateVersions, songVersions)) {
        score -= 100;
      }
    }

    if (candidateArtist && song.artist) {
      score += similarity(
        normalize(candidateArtist),
        normalize(song.artist)
      ) * 30;
    }
  }

  return score;
}

function chooseBestResult(results, song) {
  if (!Array.isArray(results) || results.length === 0) {
    return null;
  }

  const validResults = results.filter(Boolean);

  if (!validResults.length) return null;

  // Las letras sincronizadas siempre tienen prioridad.
  const syncedResults = validResults.filter(result =>
    (Array.isArray(result.lines) && result.lines.length > 0) ||
    Boolean(result.ttmlLyrics)
  );

  const candidates = syncedResults.length
    ? syncedResults
    : validResults;

  return candidates.reduce((best, current) => {
    if (!best) return current;

    return scoreResult(current, song) > scoreResult(best, song)
      ? current
      : best;
  }, null);
}

module.exports = {
  PROMOTIONAL_TAGS,
  VERSION_TAGS,
  normalize,
  cleanSearchTitle,
  normalizeVersion,
  getVersionTags,
  similarity,
  scoreCandidate,
  rankCandidates,
  scoreResult,
  chooseBestResult
};
