// WebSocket, der auch eine still abgerissene Verbindung bemerkt.
// Der Server schickt alle 5 s ein Lebenszeichen.
/** @param {string} url @param {any} options */
export function openSocket(url, { onMessage, onAudio, onLost, WebSocketImpl = WebSocket, connectMs = 5000, silentMs = 12000 }) {
  return new Promise((ok, fail) => {
    const ws = new WebSocketImpl(url);
    ws.binaryType = "arraybuffer";
    let open = false;
    let closed = false;
    let timer;
    const shut = () => {
      closed = true;
      clearTimeout(timer);
      ws.close();
    };
    const lost = () => {
      if (closed) return;
      shut();
      if (open) onLost();
      else fail(new Error("Keine Verbindung"));
    };
    const alive = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(lost, ms);
    };
    alive(connectMs);
    ws.onopen = () => {
      if (closed) return;
      open = true;
      alive(silentMs);
      ok({
        send: (m) => { if (!closed && ws.readyState === 1) ws.send(m instanceof ArrayBuffer ? m : JSON.stringify(m)); },
        close: shut,
      });
    };
    ws.onmessage = (e) => {
      if (closed) return;
      alive(silentMs);
      if (typeof e.data !== "string") return onAudio?.(e.data);
      const m = JSON.parse(e.data);
      if (m.type !== "ping") onMessage(m);
    };
    ws.onerror = ws.onclose = lost;
  });
}
