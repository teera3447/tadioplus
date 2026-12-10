(() => {
  "use strict";
  const WORKER_URL = "https://tadioplus-remote.txdxxplus2.workers.dev";
  const $ = id => document.getElementById(id);
  const pairPanel = $("pairPanel"), remotePanel = $("remotePanel");
  let socket = null, roomId = "", controllerToken = "", currentState = null;

  function setConnection(online, label) {
    const el = $("connection");
    el.textContent = label || (online ? "เชื่อมต่อแล้ว" : "ยังไม่เชื่อมต่อ");
    el.className = "pill " + (online ? "online" : "offline");
  }
  function send(action, payload = {}) {
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      $("pairError").textContent = "การเชื่อมต่อขาดหาย กรุณาเชื่อมต่อใหม่";
      return;
    }
    socket.send(JSON.stringify({ type: "command", action, payload, requestId: crypto.randomUUID() }));
  }
  function showState(state) {
    currentState = state;
    $("deviceKind").textContent = state.kind === "radio" ? "KTS RADIO PLAYER" : "TADIO+ TV PLAYER";
    $("nowTitle").textContent = state.title || "Tadio+";
    $("playStatus").textContent = state.playing ? "กำลังเล่น" : "หยุดชั่วคราว";
    $("volume").value = Math.round((state.volume ?? 1) * 100);
    $("volumeText").textContent = $("volume").value + "%";
    $("channelPosition").textContent = state.channelCount ? `${state.channelIndex + 1} / ${state.channelCount}` : "- / -";
    document.querySelector(".mainPlay").textContent = state.playing ? "Ⅱ" : "▶";
    setConnection(true);
  }
  async function connect() {
    $("pairError").textContent = "";
    roomId = $("roomId").value.trim();
    const code = $("pairCode").value.trim();
    if (!roomId || !/^\d{6}$/.test(code)) {
      $("pairError").textContent = "กรุณากรอก Room ID และ Pairing Code 6 หลัก";
      return;
    }
    $("connectBtn").disabled = true;
    $("connectBtn").textContent = "กำลังเชื่อมต่อ…";
    try {
      const response = await fetch(WORKER_URL + "/api/room/join", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ roomId, code })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "จับคู่ไม่สำเร็จ");
      controllerToken = data.controllerToken;
      socket = new WebSocket(WORKER_URL.replace(/^http/, "ws") + "/room/" + roomId + "?token=" + encodeURIComponent(controllerToken));
      socket.addEventListener("open", () => {
        pairPanel.classList.add("hidden"); remotePanel.classList.remove("hidden");
        setConnection(true);
      });
      socket.addEventListener("message", event => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "state") showState(msg.state);
          if (msg.type === "ack" && !msg.ok) $("playStatus").textContent = msg.message || "สั่งงานไม่สำเร็จ";
        } catch {}
      });
      socket.addEventListener("close", () => setConnection(false, "หลุดการเชื่อมต่อ"));
      socket.addEventListener("error", () => setConnection(false, "เชื่อมต่อผิดพลาด"));
    } catch (error) {
      $("pairError").textContent = error.message;
    } finally {
      $("connectBtn").disabled = false;
      $("connectBtn").textContent = "เชื่อมต่อรีโมท";
    }
  }
  $("connectBtn").addEventListener("click", connect);
  $("pairCode").addEventListener("input", e => e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6));
  // QR Code carries both room ID and the six-digit PIN; scan to prefill and join.
  const qrParams = new URLSearchParams(location.search);
  const qrRoom = qrParams.get("room") || "";
  const qrPin = qrParams.get("pin") || "";
  if (qrRoom && qrPin) {
    $("roomId").value = qrRoom;
    $("pairCode").value = qrPin.replace(/\D/g, "").slice(0, 6);
    $("pairError").textContent = "อ่านข้อมูลจาก QR Code แล้ว กำลังเชื่อมต่อ…";
    setTimeout(connect, 250);
  }
  document.querySelectorAll("[data-action]").forEach(button => {
    button.addEventListener("click", () => send(button.dataset.action));
  });
  $("volume").addEventListener("input", e => {
    const volume = Number(e.target.value) / 100;
    $("volumeText").textContent = e.target.value + "%";
    send("setVolume", { volume });
  });
  $("disconnectBtn").addEventListener("click", () => {
    if (socket) socket.close(1000, "Disconnected by user");
    socket = null; controllerToken = ""; currentState = null;
    remotePanel.classList.add("hidden"); pairPanel.classList.remove("hidden");
    setConnection(false);
  });
})();
