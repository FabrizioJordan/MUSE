
const $ = (id) => document.getElementById(id);

let ws;
let latestState = null;
let serverConnected = false;
let extensionConnected = false;
let isSeeking = false;
let lyricsTrackKey = "";
let lyricsLines = [];
let lyricsCache = new Map();
let activeLyricIndex = -1;
let lyricsRequestId = 0;
let lyricsFollowEnabled = false;

function setConnection() {
  const status = $("connection");

  if (!serverConnected) {
    status.textContent = "Desconectado";
  } else if (extensionConnected) {
    status.textContent = "PC conectada";
  } else {
    status.textContent = "Servidor conectado · extensión desconectada";
  }

  status.classList.toggle("online", serverConnected && extensionConnected);
  $("player").classList.toggle("hidden", !serverConnected);
  $("pairing").classList.toggle("hidden", serverConnected);
}

function connect() {
  const token = $("token").value.trim();

  if (!token) {
    $("pairMessage").textContent = "Introduce la clave de tu PC.";
    return;
  }

  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(`${protocol}//${location.host}`);
  ws = socket;

  socket.addEventListener("open", () => {
    socket.send(JSON.stringify({
      type: "auth",
      role: "dashboard",
      token
    }));
  });

  socket.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);

    if (msg.type === "authenticated") {
      serverConnected = true;
      sessionStorage.setItem("museToken", token);
      $("notice").textContent = "";
      setConnection();

    } else if (msg.type === "extension-status") {
      extensionConnected = !!msg.connected;
      setConnection();

    } else if (msg.type === "state") {
      latestState = msg.state;
      renderState(latestState);

    } else if (msg.type === "error") {
      $("notice").textContent = msg.message;

    } else if (msg.type === "command-result") {
      $("notice").textContent = msg.ok
        ? ""
        : (msg.message || "No se pudo ejecutar el comando.");
    }
  });

  socket.addEventListener("close", () => {
    if (ws !== socket) return;

    serverConnected = false;
    extensionConnected = false;
    setConnection();
  });

  socket.addEventListener("error", () => {
    $("pairMessage").textContent =
      "No se pudo conectar. Comprueba que MUSE esté iniciado.";
  });
}

function sendCommand(command, extra = {}) {
  if (!serverConnected || ws?.readyState !== WebSocket.OPEN) {
    $("notice").textContent = "No hay conexión con MUSE.";
    return;
  }

  if (!extensionConnected) {
    $("notice").textContent = "La extensión de Chrome no está conectada.";
    return;
  }

  ws.send(JSON.stringify({
    type: "command",
    command,
    ...extra
  }));
}

function renderState(s) {
  $("title").textContent = s.title || "Reproducción de YouTube";
  $("artist").textContent = s.artist || s.source || "";
  $("source").textContent = (s.source || "YOUTUBE").toUpperCase();

  $("playButton").textContent = s.paused ? "▶" : "Ⅱ";

  if (!isSeeking) {
    $("current").textContent = formatTime(s.currentTime);
    $("seek").value = s.duration
      ? Math.round(s.currentTime / s.duration * 1000)
      : 0;
  }

  $("duration").textContent = formatTime(s.duration);
  $("seek").disabled = !s.duration;

  const img = $("artwork");

  if (s.thumbnail) {
    img.src = s.thumbnail;
    img.style.display = "block";
    $("artPlaceholder").style.display = "none";
  } else {
    img.style.display = "none";
    $("artPlaceholder").style.display = "grid";
  }

  loadLyrics(s);
  updateActiveLyric(s.currentTime);
}

function formatTime(value) {
  if (!Number.isFinite(value)) return "0:00";

  const n = Math.max(0, Math.floor(value));

  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}


function showLyricsMessage(message) {
  $("lyricsStatus").textContent = message;
  $("lyricsStatus").classList.remove("hidden");
  $("lyricsLines").classList.add("hidden");
}
function showLyricsMessage(message) {
  $("lyricsStatus").textContent = message;
  $("lyricsStatus").classList.remove("hidden");
  $("lyricsLines").classList.add("hidden");
  $("lyricsMeta").classList.add("hidden");
  $("lyricsChoices").classList.add("hidden");
  $("lyricsCredits").classList.add("hidden");
}

function setLyricsMeta(text) {
  $("lyricsMeta").textContent = text;
  $("lyricsMeta").classList.remove("hidden");
}

function parseLRC(text) {
  const lines = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const regex = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
    const timestamps = [...rawLine.matchAll(regex)];

    if (!timestamps.length) continue;

    const lyric = rawLine.replace(regex, "").trim();
    if (!lyric) continue;

    for (const match of timestamps) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const fraction = match[3] || "0";

      const time = minutes * 60 + seconds +
        Number("0." + fraction);

      lines.push({ time, text: lyric });
    }
  }

  return lines.sort((a, b) => a.time - b.time);
}

function parseTTML(xml) {
  const parser = new DOMParser();
  const documentXML = parser.parseFromString(xml, "application/xml");

  if (documentXML.querySelector("parsererror")) return [];

  const paragraphs = [
    ...documentXML.getElementsByTagNameNS("*", "p")
  ];

  const result = [];

  function parseTime(value) {
    if (!value) return null;

    const parts = value.trim().split(":");

    if (parts.length === 3) {
      return Number(parts[0]) * 3600 +
        Number(parts[1]) * 60 +
        parseFloat(parts[2]);
    }

    if (parts.length === 2) {
      return Number(parts[0]) * 60 + parseFloat(parts[1]);
    }

    if (/^[\d.]+s$/.test(value)) {
      return parseFloat(value);
    }

    return null;
  }

  for (const paragraph of paragraphs) {
    const text = paragraph.textContent.trim();
    const time =
      parseTime(paragraph.getAttribute("begin")) ??
      parseTime(paragraph.querySelector("[begin]")?.getAttribute("begin"));

    if (text && time !== null && Number.isFinite(time)) {
      result.push({ time, text });
    }
  }

  return result.sort((a, b) => a.time - b.time);
}

function displayPlainLyrics(text) {
  const container = $("lyricsLines");
  container.replaceChildren();
  lyricsLines = [];
  activeLyricIndex = -1;

  for (const line of text.split(/\r?\n/)) {
    const element = document.createElement("div");
    element.className = "lyric-line";
    element.textContent = line || "\u00A0";
    container.appendChild(element);
  }

  $("lyricsStatus").classList.add("hidden");
  container.classList.remove("hidden");
}

function displaySyncedLyrics(lines) {
  const container = $("lyricsLines");
  container.replaceChildren();

  lines.forEach((line, index) => {
    const element = document.createElement("button");

    element.type = "button";
    element.className = "lyric-line";
    element.textContent = line.text;
    element.dataset.index = index;

    element.addEventListener("click", () => {
      sendCommand("seek", { seconds: line.time });
    });

    container.appendChild(element);
  });

  $("lyricsStatus").classList.add("hidden");
  container.classList.remove("hidden");
  activeLyricIndex = -1;
}

function normalizeLyricsText(value) {
  return (value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\(.*?\)|\[.*?\]/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function similarityScore(a, b) {
  const first = normalizeLyricsText(a);
  const second = normalizeLyricsText(b);

  if (!first || !second) return 0;
  if (first === second) return 1;

  if (first.includes(second) || second.includes(first)) {
    return 0.85;
  }

  const wordsA = new Set(first.split(/\s+/));
  const wordsB = new Set(second.split(/\s+/));

  let common = 0;

  for (const word of wordsA) {
    if (wordsB.has(word)) common++;
  }

  return common / Math.max(wordsA.size, wordsB.size);
}

function scoreLyricsMatch(record, title, artist, duration) {
  const titleScore = similarityScore(
    record.trackName || record.name,
    title
  );

  const artistScore = similarityScore(
    record.artistName,
    artist
  );

  const durationDifference = Math.abs(
    Number(record.duration || 0) - duration
  );

  return (
    titleScore * 5 +
    artistScore * 4 -
    Math.min(durationDifference, 60) / 15
  );
}

function getVideoId(state) {
  if (/^[a-zA-Z0-9_-]{11}$/.test(state.videoId || "")) {
    return state.videoId;
  }

  const url = state.url || "";

  return url.match(/[?&]v=([a-zA-Z0-9_-]{11})/)?.[1] || "";
}

async function fetchJSON(url, timeout = 10000, headers = {}) {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(timeout)
  });

  if (response.status === 404) return null;

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return response.json();
}


function renderLyricsResult(result, currentTime = 0) {
  const followBtn = $("lyricsFollowBtn");

  // Por defecto, el seguimiento queda desactivado.
  lyricsFollowEnabled = false;

  if (followBtn) {
    followBtn.disabled = true;
    followBtn.setAttribute("aria-pressed", "false");
    followBtn.textContent = "↗ Seguir letra";
  }

  if (result.message) {
    lyricsLines = [];
    showLyricsMessage(result.message);
    return;
  }

  let lines = result.lines || [];

  // Convertir TTML recibido desde Unison.
  if (result.ttmlLyrics) {
    lines = parseTTML(result.ttmlLyrics);
  }

  lyricsLines = lines;

  setLyricsMeta(result.label || result.provider || "Letras");

  if (result.credits?.length) {
    $("lyricsCredits").replaceChildren();

    for (const part of result.credits) {
      if (part.text) {
        $("lyricsCredits").append(
          document.createTextNode(part.text)
        );
      } else {
        const link = document.createElement("a");
        link.textContent = part.label;
        link.href = part.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        $("lyricsCredits").append(link);
      }
    }

    $("lyricsCredits").classList.remove("hidden");
  } else {
    $("lyricsCredits").classList.add("hidden");
  }

  if (lines.length) {
    displaySyncedLyrics(lines);

    if (followBtn) {
      followBtn.disabled = false;

      // Solo activar automáticamente si es una coincidencia exacta.
      lyricsFollowEnabled = result.matchedBy === "exact";

      followBtn.setAttribute(
        "aria-pressed",
        String(lyricsFollowEnabled)
      );

      followBtn.textContent = lyricsFollowEnabled
        ? "Ⅱ Pausar seguimiento"
        : "↗ Seguir letra";
    }

    updateActiveLyric(currentTime);
  } else if (result.plainLyrics) {
    displayPlainLyrics(result.plainLyrics);
  } else if (result.instrumental) {
    showLyricsMessage("Esta canción es instrumental.");
  } else {
    showLyricsMessage("La fuente no devolvió letras utilizables.");
  }
}



function makeLRCLIBResult(data, title, artist, duration, source) {
  if (!data || data.instrumental) {
    return data?.instrumental
      ? { message: "Esta canción es instrumental." }
      : null;
  }

  const titleScore = similarityScore(data.trackName || data.name, title);
  const artistScore = similarityScore(data.artistName, artist);
  const durationDifference = Math.abs(Number(data.duration || 0) - duration);

  const exact =
    titleScore >= 0.99 &&
    artistScore >= 0.99 &&
    durationDifference <= 2;

  const label = exact
    ? `${source} · COINCIDENCIA EXACTA`
    : `${source} · OTRA VERSIÓN (${data.trackName || data.name})`;

  const lines = data.syncedLyrics
    ? parseLRC(data.syncedLyrics)
    : [];

  return {
    provider: source,
    label,
    lines,
    plainLyrics: data.plainLyrics || "",
    message: "",
    trackName: data.trackName || data.name,
    artistName: data.artistName,
    duration: data.duration
  };
}

async function searchLRCLIB(title, artist, duration, requestId) {
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist
  });

  const records = await fetchJSON(
    `https://lrclib.net/api/search?${params}`,
    10000,
    { "X-User-Agent": "MUSE-Music-Remote/0.3.0" }
  );

  if (requestId !== lyricsRequestId || !Array.isArray(records)) {
    return null;
  }

  const ranked = records
    .map(record => ({
      record,
      score: scoreLyricsMatch(record, title, artist, duration)
    }))
    .filter(item => item.score >= 4)
    .sort((a, b) => b.score - a.score);

  if (!ranked.length) return null;

  const best = ranked[0].record;

  // Mostramos hasta tres versiones cuando hay alternativas.
  const choices = ranked.slice(0, 3).map(item => item.record);

  if (choices.length > 1) {
    const select = $("lyricsChoices");
    select.replaceChildren();

    choices.forEach((record, index) => {
      const option = document.createElement("option");
      option.value = String(index);

      const difference = Math.round(
        Math.abs(Number(record.duration || 0) - duration)
      );

      option.textContent =
        `${record.trackName || record.name} · ${record.artistName} · ${formatTime(record.duration)}`
        + (difference > 2 ? " · otra duración" : "");

      select.appendChild(option);
    });

    select.classList.remove("hidden");

    select.onchange = () => {
      const selected = choices[Number(select.value)];
      const result = makeLRCLIBResult(
        selected,
        title,
        artist,
        duration,
        "LRCLIB Search"
      );

      if (!result) return;

      lyricsCache.set(`${title}|${artist}|${duration}`, result);
      renderLyricsResult(result, latestState?.currentTime || 0);
    };
  }

  return makeLRCLIBResult(best, title, artist, duration, "LRCLIB Search");
}


async function loadExternalLyrics(state, onUpdate) {
  const params = new URLSearchParams({
    title: state.title || "",
    artist: state.artist || "",
    duration: String(Math.round(state.duration || 0)),
    videoId: getVideoId(state)
  });

  const token = sessionStorage.getItem("museToken");

  const response = await fetch(
    `/api/lyrics/search?${params}`,
    {
      headers: {
        "X-MUSE-Token": token
      },
      signal: AbortSignal.timeout(25000)
    }
  );

  if (!response.ok) {
    throw new Error(`MUSE Lyrics Wrapper HTTP ${response.status}`);
  }

  if (!response.body) {
    throw new Error("El navegador no permite leer la respuesta progresivamente.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";
  let latestResult = null;

  while (true) {
    const { value, done } = await reader.read();

    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const messages = buffer.split("\n");
    buffer = messages.pop() || "";

    for (const message of messages) {
      if (!message.trim()) continue;

      const result = JSON.parse(message);

      if (result.type === "lyrics-update") {
        latestResult = result.data;

        if (typeof onUpdate === "function") {
          onUpdate(result.data);
        }
      }
    }
  }

  buffer += decoder.decode();

  if (buffer.trim()) {
    const result = JSON.parse(buffer);

    if (result.type === "lyrics-update") {
      latestResult = result.data;

      if (typeof onUpdate === "function") {
        onUpdate(result.data);
      }
    }
  }

  return latestResult || {
    found: false,
    message: "No encontramos letras en las fuentes disponibles."
  };
}




async function loadLyrics(state) {
  const title = (state.title || "").trim();
  const artist = (state.artist || "").trim();
  const duration = Math.round(state.duration || 0);

  if (
    !title ||
    title === "Reproducción de YouTube" ||
    !artist ||
    duration < 1 ||
    duration > 3600
  ) {
    lyricsTrackKey = "";
    lyricsLines = [];
    showLyricsMessage("No se pudo identificar la canción y el artista.");
    return;
  }

  const key = `${title}|${artist}|${duration}`;

  if (key === lyricsTrackKey) return;

  lyricsTrackKey = key;
  lyricsLines = [];
  activeLyricIndex = -1;

  const requestId = ++lyricsRequestId;

  $("lyricsChoices").classList.add("hidden");
  $("lyricsCredits").classList.add("hidden");

  showLyricsMessage("Buscando en varias fuentes...");

  if (lyricsCache.has(key)) {
    const cached = lyricsCache.get(key);

    if (cached.message) {
      showLyricsMessage(cached.message);
    } else {
      renderLyricsResult(cached, state.currentTime);
    }

    return;
  }

  try {
    const result = await loadExternalLyrics(state, (update) => {
      if (requestId !== lyricsRequestId) return;

      if (!update?.found) return;

      if (update.instrumental) {
        const instrumental = {
          message: "Esta canción es instrumental."
        };

        lyricsCache.set(key, instrumental);
        showLyricsMessage(instrumental.message);
        return;
      }

      lyricsCache.set(key, update);
      renderLyricsResult(update, state.currentTime);

      console.log(
        `[MUSE][LYRICS] Actualización recibida: ${update.provider} · ${new Date().toLocaleTimeString("es-UY", { hour12: false })}`
      );
    });

    if (requestId !== lyricsRequestId) return;

    // Si ya recibimos una actualización progresiva,
    // no necesitamos volver a renderizar el resultado final.
    if (result?.found) {
      if (result.instrumental) {
        const instrumental = {
          message: "Esta canción es instrumental."
        };

        lyricsCache.set(key, instrumental);
        showLyricsMessage(instrumental.message);
      } else {
        lyricsCache.set(key, result);
      }
    } else if (!lyricsCache.has(key)) {
      showLyricsMessage(
        result?.message || "No encontramos letras en las fuentes disponibles."
      );
    }

  } catch (error) {
    if (requestId !== lyricsRequestId) return;

    console.error("[MUSE] Lyrics Wrapper:", error);

    showLyricsMessage("No se pudo conectar con el servicio de letras.");
  }
}


function updateActiveLyric(currentTime) {
  if (!lyricsFollowEnabled) return;
  if (!lyricsLines.length) return;

  let low = 0;
  let high = lyricsLines.length - 1;
  let found = -1;

  while (low <= high) {
    const middle = Math.floor((low + high) / 2);

    if (lyricsLines[middle].time <= currentTime) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }

  if (found === activeLyricIndex) return;

  activeLyricIndex = found;

  const container = $("lyricsLines");
  const elements = container.children;

  for (let i = 0; i < elements.length; i++) {
    elements[i].classList.toggle("active", i === found);
  }

  if (found >= 0 && elements[found]) {
    elements[found].scrollIntoView({
      behavior: "smooth",
      block: "center"
    });
  }
}


const lyricsFollowBtn = $("lyricsFollowBtn");

if (lyricsFollowBtn) {
  lyricsFollowBtn.addEventListener("click", () => {
    lyricsFollowEnabled = !lyricsFollowEnabled;

    lyricsFollowBtn.setAttribute(
      "aria-pressed",
      String(lyricsFollowEnabled)
    );

    lyricsFollowBtn.textContent = lyricsFollowEnabled
      ? "Ⅱ Pausar seguimiento"
      : "↗ Seguir letra";

    if (lyricsFollowEnabled && latestState) {
      updateActiveLyric(latestState.currentTime);
    }
  });
}

// Conexión
$("connectBtn").addEventListener("click", connect);

// Controles
document.querySelectorAll("[data-command]").forEach((button) => {
  button.addEventListener("click", () => {
    sendCommand(button.dataset.command);
  });
});

// Barra de progreso: mostrar la posición mientras se arrastra
$("seek").addEventListener("input", () => {
  if (!latestState?.duration) return;

  isSeeking = true;

  const seconds = Number($("seek").value) / 1000 * latestState.duration;
  $("current").textContent = formatTime(seconds);
});

// Al soltar la barra, enviar la posición a YouTube
$("seek").addEventListener("change", () => {
  if (!latestState?.duration) {
    isSeeking = false;
    return;
  }

  const seconds = Number($("seek").value) / 1000 * latestState.duration;

  sendCommand("seek", { seconds });

  isSeeking = false;
});

// Reconexión automática usando la clave guardada en esta sesión
const saved = sessionStorage.getItem("museToken");

if (saved) {
  $("token").value = saved;
  connect();
}
