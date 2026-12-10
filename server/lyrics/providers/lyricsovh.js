
const API_URL = "https://api.lyrics.ovh/v1";

async function requestJSON(url, timeout = 12000) {
  const response = await fetch(url, {
    headers: {
      "Accept": "application/json",
      "User-Agent": "MUSE-Music-Remote/0.4.0"
    },
    signal: AbortSignal.timeout(timeout)
  });

  if (response.status === 404) return null;

  if (!response.ok) {
    throw new Error(`Lyrics.ovh respondió HTTP ${response.status}`);
  }

  return response.json();
}

async function search({ title, artist }) {
  if (!title?.trim() || !artist?.trim()) {
    return null;
  }

  const url =
    `${API_URL}/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;

  const result = await requestJSON(url);

  if (!result?.lyrics?.trim()) {
    return null;
  }

  return {
    provider: "Lyrics.ovh",
    lyrics: result.lyrics,
    format: "plain",
    matchedBy: "metadata"
  };
}

module.exports = { search };
