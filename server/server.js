const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { WebSocketServer } = require("ws");
const crypto = require("crypto");
const { searchLyrics } = require("./lyrics");

const ROOT = path.resolve(__dirname, "..");
const DASHBOARD = path.join(ROOT, "dashboard");

// Load the project's .env file without requiring an extra dependency.
// Node.js does not automatically read .env when running `node server/server.js`.
const envPath = path.join(ROOT, ".env");
if (fs.existsSync(envPath)) {
  const envText = fs.readFileSync(envPath, "utf8");
  for (const rawLine of envText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }
}

const PORT = Number(process.env.PORT || 8766);
const TOKEN = process.env.MUSE_TOKEN;


if (!TOKEN || TOKEN.length < 20) {
  console.error("Configura MUSE_TOKEN en .env (mínimo 20 caracteres).");
  process.exit(1);
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml"
};

async function fetchLyricsProvider(url, timeout = 18000) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: {
      "Accept": "application/json",
      "User-Agent": "MUSE-Music-Remote/0.3.0"
    }
  });

  if (response.status === 404) return null;

  if (!response.ok) {
    throw new Error(`Proveedor respondió HTTP ${response.status}`);
  }

  return await response.json();
}

const server = http.createServer(async (req, res) => {
  const requestUrl = new URL(req.url, "http://localhost");



  // Endpoint unificado para buscar letras mediante MUSE Lyrics Wrapper.
  if (requestUrl.pathname === "/api/lyrics/search") {
    if (req.method !== "GET") {
      res.writeHead(405);
      return res.end("Method not allowed");
    }

    const suppliedToken = req.headers["x-muse-token"] || "";
    const suppliedBuffer = Buffer.from(suppliedToken);
    const expectedBuffer = Buffer.from(TOKEN);

    const authorized =
      suppliedBuffer.length === expectedBuffer.length &&
      crypto.timingSafeEqual(suppliedBuffer, expectedBuffer);

    if (!authorized) {
      res.writeHead(401);
      return res.end("Unauthorized");
    }

    const song = {
      title: requestUrl.searchParams.get("title") || "",
      artist: requestUrl.searchParams.get("artist") || "",
      duration: Number(requestUrl.searchParams.get("duration") || 0),
      videoId: requestUrl.searchParams.get("videoId") || ""
    };

    if (
      !song.title.trim() ||
      !song.artist.trim() ||
      !Number.isFinite(song.duration) ||
      song.duration < 0 ||
      song.duration > 3600
    ) {
      res.writeHead(400);
      return res.end("Invalid song information");
    }



    const sendUpdate = (data) => {
      if (!res.destroyed && !res.writableEnded) {
        res.write(JSON.stringify({
          type: "lyrics-update",
          data
        }) + "\n");
      }
    };

    try {
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no"
      });

      await searchLyrics(song, sendUpdate);

      return res.end();
    } catch (error) {
      console.error("[MUSE][WRAPPER] Error general:", error.message);

      if (!res.headersSent) {
        res.writeHead(500, {
          "Content-Type": "application/json; charset=utf-8"
        });

        return res.end(JSON.stringify({
          found: false,
          error: "Error interno buscando letras."
        }));
      }

      sendUpdate({
        found: false,
        message: "Error interno buscando letras."
      });

      return res.end();
    }


  }



  const pathname = decodeURIComponent(requestUrl.pathname);
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(DASHBOARD, relative);

  if (!file.startsWith(DASHBOARD + path.sep) && file !== path.join(DASHBOARD, "index.html")) {
    res.writeHead(403); return res.end("Forbidden");
  }

  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, {
      "Content-Type": mime[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
let extension = null;
let latestState = null;

wss.on("connection", (ws) => {
  console.log("[MUSE] Nueva conexión WebSocket");
  ws.isAuthenticated = false;
  ws.on("message", (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }

    if (!ws.isAuthenticated) {
      if (msg.type !== "auth" || msg.token !== TOKEN || !["extension", "dashboard"].includes(msg.role)) {
        ws.close(1008, "Unauthorized"); return;
      }
      ws.isAuthenticated = true;
      ws.role = msg.role;
      console.log(`[MUSE] Cliente autenticado: ${ws.role}`);
      if (ws.role === "extension") {
        if (extension && extension.readyState === 1) extension.close();

        extension = ws;

        broadcast({
          type: "extension-status",
          connected: true
        }, "dashboard");
      }

      if (ws.role === "dashboard") {
        ws.send(JSON.stringify({
          type: "extension-status",
          connected: !!extension && extension.readyState === 1
        }));
      }

      ws.send(JSON.stringify({ type: "authenticated" }));
      if (ws.role === "dashboard" && latestState) {
        ws.send(JSON.stringify({ type: "state", state: latestState }));
      }
      return;
    }

    if (ws.role === "extension" && msg.type === "state") {
      console.log(
        "[MUSE] Música recibida:",
        msg.state?.title,
        "-",
        msg.state?.artist
      );
      latestState = msg.state;
      broadcast({ type: "state", state: latestState }, "dashboard");
    } else if (ws.role === "dashboard" && msg.type === "command") {
      if (extension?.readyState === 1) extension.send(JSON.stringify(msg));
      else ws.send(JSON.stringify({ type: "error", message: "La extensión no está conectada." }));
    } else if (ws.role === "extension" && msg.type === "command-result") {
      broadcast(msg, "dashboard");
    }
  });

  ws.on("close", () => {
    if (extension === ws) {
      extension = null;

      broadcast({
        type: "extension-status",
        connected: false
      }, "dashboard");
    }
  });
});

function broadcast(data, role) {
  const payload = JSON.stringify(data);
  for (const client of wss.clients) {
    if (client.readyState === 1 && client.isAuthenticated && client.role === role) client.send(payload);
  }
}

function getLanAddresses() {
  const result = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const item of entries || []) {
      if (item.family === "IPv4" && !item.internal) result.push(item.address);
    }
  }
  return result;
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`MUSE activo en http://localhost:${PORT}`);
  for (const ip of getLanAddresses()) console.log(`Celular: http://${ip}:${PORT}`);
  console.log("Asegúrate de que el firewall permita Node.js en tu red privada.");
});
