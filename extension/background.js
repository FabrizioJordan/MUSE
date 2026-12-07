// MUSE Chrome extension background service worker.
// Keep this token identical to MUSE_TOKEN in the server's .env file.
const MUSE_TOKEN = "jordan2128lulaganador";
const SOCKET_URL = "ws://127.0.0.1:8766";
let socket;
let retryDelay = 1000;

function connect() {
  if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) return;
  socket = new WebSocket(SOCKET_URL);

  socket.addEventListener("open", () => {
    console.log("[MUSE] Conectado al servidor");
    retryDelay = 1000;
    socket.send(JSON.stringify({ type: "auth", role: "extension", token: MUSE_TOKEN }));
  });

  socket.addEventListener("message", async (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type !== "command") return;

    const tabs = await chrome.tabs.query({
      url: ["https://www.youtube.com/*", "https://music.youtube.com/*"]
    });

    const targetTab =
      tabs.find(tab => tab.audible) ||
      tabs.find(tab => tab.active) ||
      tabs[0];

    if (!targetTab) {
      socket?.send(JSON.stringify({ type: "command-result", ok: false, message: "No hay una pestaña activa de YouTube." }));
      return;
    }

    try {
      const result = await chrome.tabs.sendMessage(targetTab.id, {
        type: "MUSE_COMMAND",
        command: message.command,
        seconds: message.seconds
      });
      socket?.send(JSON.stringify({ type: "command-result", ok: !!result?.ok, message: result?.message || "" }));
    } catch {
      socket?.send(JSON.stringify({ type: "command-result", ok: false, message: "No se pudo contactar la pestaña." }));
    }
  });

  socket.addEventListener("close", scheduleReconnect);
  socket.addEventListener("error", () => socket.close());
}

function scheduleReconnect() {
  setTimeout(connect, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 15000);
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "MUSE_STATE" && socket?.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify({ type: "state", state: message.state }));
  }
});

connect();
