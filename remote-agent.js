(() => {
  "use strict";
  const script = document.currentScript;
  const WORKER_URL = script?.dataset.worker || "https://tadioplus-remote.txdxxplus2.workers.dev";
  const kind = script?.dataset.kind === "radio" ? "radio" : "tv";
  const playlistPath = script?.dataset.playlist || (kind === "radio" ? "tadio_radio1.m3u" : "tadio1.m3u");
  const playerSelector = script?.dataset.player || (kind === "radio" ? "audio" : "video");
  let room = null, socket = null, entries = [], channelIndex = 0, panel;
  const $ = (selector, root = document) => root.querySelector(selector);

  function playerElement() { return $(playerSelector); }
  function videoJsPlayer(el) {
    if (!el || !window.videojs) return null;
    try { return window.videojs.getPlayer(el.id) || window.videojs(el); } catch { return null; }
  }
  function getMedia() {
    const el = playerElement();
    return { el, api: videoJsPlayer(el) };
  }
  function getTitle() {
    const el = playerElement();
    const api = videoJsPlayer(el);
    if (entries[channelIndex]?.name) return entries[channelIndex].name;
    return el?.getAttribute("aria-label") || (api?.currentSrc?.() ? "กำลังเล่นสื่อ" : "Tadio+");
  }
  function state() {
    const { el, api } = getMedia();
    const paused = api ? api.paused() : (el ? el.paused : true);
    const volume = api ? api.volume() : (el ? el.volume : 1);
    const muted = api ? api.muted() : (el ? el.muted : false);
    return {
      kind, title: getTitle(), playing: !paused, volume, muted,
      channelIndex, channelCount: entries.length
    };
  }
  function sendState() {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: "state", state: state() }));
  }
  function showPairing(data) {
    panel = document.createElement("aside");
    panel.id = "tadioplus-remote-pair";
    panel.style.cssText = "position:fixed;z-index:2147483000;right:12px;bottom:12px;background:#171d29;color:#fff;border:1px solid #52627d;border-radius:14px;padding:14px;font:14px system-ui;max-width:290px;box-shadow:0 8px 32px #0008";
    const remoteUrl = new URL("remote.html", document.baseURI);
    remoteUrl.searchParams.set("room", data.roomId);
    remoteUrl.searchParams.set("pin", data.code);
    panel.innerHTML = `<b style="display:block;margin-bottom:7px">Tadio+ Remote พร้อมจับคู่</b><div id="tadio-remote-qr" style="width:164px;height:164px;background:#fff;padding:8px;border-radius:10px;margin:8px auto;display:grid;place-items:center"></div><div style="font-size:12px;color:#bdc9dc;text-align:center">สแกน QR Code ด้วยมือถือ</div><div style="font-size:12px;color:#bdc9dc;margin-top:10px">PIN 6 หลัก</div><strong style="display:block;font-size:32px;letter-spacing:7px;text-align:center">${data.code}</strong><div id="tadio-remote-status" style="font-size:12px;color:#9fe4b6;margin-top:7px">รอมือถือเชื่อมต่อ</div><button id="tadio-remote-hide" style="margin-top:9px;padding:6px 10px;border:0;border-radius:8px;width:100%">ซ่อน</button>`;
    document.body.appendChild(panel);
    const drawQR = () => {
      const target = $("#tadio-remote-qr", panel);
      if (window.QRCode) new QRCode(target, { text: remoteUrl.toString(), width: 148, height: 148, correctLevel: QRCode.CorrectLevel.M });
      else target.textContent = "ไม่สามารถโหลด QR Code ได้";
    };
    if (window.QRCode) drawQR();
    else {
      const qrScript = document.createElement("script");
      qrScript.src = "https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";
      qrScript.onload = drawQR;
      qrScript.onerror = () => { $("#tadio-remote-qr", panel).textContent = "QR Code โหลดไม่สำเร็จ"; };
      document.head.appendChild(qrScript);
    }
    $("#tadio-remote-hide", panel).onclick = () => panel.remove();
  }
  async function loadPlaylist() {
    try {
      const url = new URL(playlistPath, document.baseURI);
      const response = await fetch(url.toString(), { cache: "no-store" });
      if (!response.ok) return;
      const text = await response.text();
      let name = "";
      for (const line of text.split(/\r?\n/)) {
        if (line.startsWith("#EXTINF")) {
          name = line.split(",").slice(1).join(",").trim() || "ช่อง / สถานี";
        } else if (line.trim() && !line.startsWith("#")) {
          entries.push({ name: name || `รายการ ${entries.length + 1}`, url: line.trim() });
          name = "";
        }
      }
    } catch (error) { console.warn("Tadio+ Remote playlist:", error); }
  }
  function selectChannel(index) {
    if (!entries.length) return false;
    channelIndex = (index + entries.length) % entries.length;
    const item = entries[channelIndex];
    const { el, api } = getMedia();
    if (!el) return false;
    if (api && kind === "tv") {
      api.src({ src: item.url, type: "application/x-mpegURL" });
      api.play().catch(() => {});
    } else {
      el.src = item.url;
      el.play().catch(() => {});
    }
    sendState();
    return true;
  }
  function execute(action, payload) {
    const { el, api } = getMedia();
    if (!el) return { ok: false, message: "ไม่พบเครื่องเล่นบนหน้านี้" };
    const play = () => api ? api.play() : el.play();
    const pause = () => api ? api.pause() : el.pause();
    const volume = v => api ? api.volume(v) : (el.volume = v);
    const mute = v => api ? api.muted(v) : (el.muted = v);
    try {
      switch (action) {
        case "play": play(); break;
        case "pause": pause(); break;
        case "toggle": (api ? api.paused() : el.paused) ? play() : pause(); break;
        case "mute": mute(true); break;
        case "unmute": mute(false); break;
        case "setVolume": volume(Math.max(0, Math.min(1, Number(payload?.volume) || 0))); break;
        case "channelNext": if (!selectChannel(channelIndex + 1)) return { ok: false, message: "ไม่พบรายการ M3U" }; break;
        case "channelPrev": if (!selectChannel(channelIndex - 1)) return { ok: false, message: "ไม่พบรายการ M3U" }; break;
        case "channelSelect": if (!selectChannel(Number(payload?.index) || 0)) return { ok: false, message: "ไม่พบรายการ M3U" }; break;
        case "getState": break;
        default: return { ok: false, message: "คำสั่งไม่รองรับ" };
      }
      setTimeout(sendState, 250);
      return { ok: true, message: "ส่งคำสั่งแล้ว" };
    } catch (error) { return { ok: false, message: error.message || "เกิดข้อผิดพลาด" }; }
  }
  async function start() {
    await loadPlaylist();
    try {
      const response = await fetch(WORKER_URL + "/api/room/create", { method: "POST" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "สร้างห้องไม่สำเร็จ");
      room = data;
      showPairing(data);
      socket = new WebSocket(WORKER_URL.replace(/^http/, "ws") + "/room/" + data.roomId + "?token=" + encodeURIComponent(data.hostToken));
      socket.addEventListener("open", () => {
        const status = $("#tadio-remote-status", panel);
        if (status) status.textContent = "ออนไลน์ • พร้อมรับคำสั่ง";
        sendState();
      });
      socket.addEventListener("message", event => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "command") {
            const result = execute(msg.action, msg.payload || {});
            socket.send(JSON.stringify({ type: "ack", requestId: msg.requestId, ...result }));
          }
        } catch (error) { console.error("Remote command error", error); }
      });
      socket.addEventListener("close", () => {
        const status = $("#tadio-remote-status", panel);
        if (status) status.textContent = "การเชื่อมต่อขาดหาย";
      });
    } catch (error) {
      console.error("Tadio+ Remote setup:", error);
      const message = document.createElement("div");
      message.textContent = "Tadio+ Remote: " + error.message;
      message.style.cssText = "position:fixed;bottom:12px;right:12px;z-index:2147483000;background:#541f2a;color:white;padding:12px;border-radius:10px";
      document.body.appendChild(message);
    }
    const el = playerElement();
    if (el) ["play", "pause", "volumechange", "loadedmetadata", "ended"].forEach(event => el.addEventListener(event, sendState));
    setInterval(sendState, 5000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
