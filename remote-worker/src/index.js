const ROOM_TTL = 12 * 60 * 60;
const MAX_DEVICES = 5;
const MAX_PIN_ATTEMPTS = 5;
const PIN_WINDOW = 10 * 60;
const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,OPTIONS",
  "access-control-allow-headers": "content-type",
  "cache-control": "no-store"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {
  status, headers: { ...corsHeaders, "content-type": "application/json; charset=utf-8" }
});
const randomToken = (bytes=32) => {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(data, b => b.toString(16).padStart(2,"0")).join("");
};
const makePin = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6,"0");

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin") || "";
    const allowed = String(env.ALLOWED_ORIGINS || "").split(",").map(x => x.trim()).filter(Boolean);
    if (origin && allowed.length && !allowed.includes(origin)) return new Response("Origin not allowed", { status: 403 });
    if (request.method === "OPTIONS") return new Response(null,{headers:corsHeaders});
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ok:true,service:"Tadio+ Remote",version:"2.0"});
    if (url.pathname === "/api/room/create" && request.method === "POST") {
      const roomId = crypto.randomUUID();
      const id = env.REMOTE_ROOMS.idFromName(roomId);
      return env.REMOTE_ROOMS.get(id).fetch("https://room/create",{method:"POST",headers:{"x-room-id":roomId}});
    }
    const match = url.pathname.match(/^\/api\/room\/(join|resume|revoke|rotate)$/);
    if (match && request.method === "POST") {
      let body;
      try { body = await request.json(); } catch { return json({error:"ข้อมูลไม่ถูกต้อง"},400); }
      const roomId = String(body.roomId || "");
      if (!/^[0-9a-f-]{36}$/i.test(roomId)) return json({error:"Room ID ไม่ถูกต้อง"},400);
      const id = env.REMOTE_ROOMS.idFromName(roomId);
      return env.REMOTE_ROOMS.get(id).fetch("https://room/"+match[1],{
        method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)
      });
    }
    const socket = url.pathname.match(/^\/room\/([0-9a-f-]{36})$/i);
    if (socket && request.headers.get("Upgrade") === "websocket") {
      const id = env.REMOTE_ROOMS.idFromName(socket[1]);
      return env.REMOTE_ROOMS.get(id).fetch("https://room/socket"+url.search,{headers:request.headers});
    }
    return json({error:"Not found"},404);
  }
};

export class RemoteRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.state.blockConcurrencyWhile(async () => {
      const room = await this.state.storage.get("room");
      if (room) this.room = room;
    });
  }
  async save() { await this.state.storage.put("room",this.room); }
  async load() {
    if (!this.room) this.room = await this.state.storage.get("room");
    if (!this.room || this.room.expiresAt < Date.now()) {
      this.room = null;
      return false;
    }
    return true;
  }
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/create" && request.method === "POST") {
      this.room = {
        roomId:request.headers.get("x-room-id") || crypto.randomUUID(),
        hostToken:randomToken(), code:makePin(), createdAt:Date.now(),
        expiresAt:Date.now()+ROOM_TTL*1000, devices:{}, attempts:[], revoked:false
      };
      await this.save();
      return json({roomId:this.room.roomId,code:this.room.code,hostToken:this.room.hostToken,expiresAt:this.room.expiresAt});
    }
    if (!await this.load()) return json({error:"ห้องหมดอายุหรือไม่พบห้อง"},404);
    if (url.pathname === "/join" && request.method === "POST") return this.join(request);
    if (url.pathname === "/resume" && request.method === "POST") return this.resume(request);
    if (url.pathname === "/revoke" && request.method === "POST") return this.revoke(request);
    if (url.pathname === "/rotate" && request.method === "POST") return this.rotate(request);
    if (url.pathname === "/socket" && request.headers.get("Upgrade") === "websocket") return this.connectSocket(url);
    return json({error:"Not found"},404);
  }
  async join(request) {
    const body=await request.json();
    const now=Date.now();
    this.room.attempts=(this.room.attempts||[]).filter(t=>now-t<PIN_WINDOW*1000);
    if (this.room.attempts.length>=MAX_PIN_ATTEMPTS) return json({error:"ลอง PIN มากเกินไป กรุณารอ 10 นาที"},429);
    if (String(body.code||"")!==this.room.code) {
      this.room.attempts.push(now); await this.save();
      return json({error:"PIN ไม่ถูกต้อง"},401);
    }
    const devices=Object.values(this.room.devices||{});
    if (devices.length>=MAX_DEVICES) return json({error:"ห้องนี้จับคู่อุปกรณ์ครบ 5 เครื่องแล้ว"},409);
    const deviceId=crypto.randomUUID();
    const deviceToken=randomToken();
    const deviceName=String(body.deviceName||"มือถือ").slice(0,40);
    this.room.devices ||= {};
    this.room.devices[deviceId]={deviceId,deviceToken,deviceName,createdAt:now,lastSeen:now};
    this.room.attempts=[];
    await this.save();
    await this.broadcastDevices();
    return json({roomId:this.room.roomId,deviceId,deviceToken,deviceName,expiresAt:this.room.expiresAt});
  }
  async resume(request) {
    const body=await request.json();
    const item=this.room.devices?.[String(body.deviceId||"")];
    if (!item || item.deviceToken!==body.deviceToken) return json({error:"อุปกรณ์นี้ถูกยกเลิกหรือไม่มีสิทธิ์แล้ว"},401);
    item.lastSeen=Date.now(); await this.save();
    return json({roomId:this.room.roomId,deviceId:item.deviceId,deviceToken:item.deviceToken,deviceName:item.deviceName,expiresAt:this.room.expiresAt});
  }
  async hostAuth(body) {
    return !!body && typeof body.hostToken==="string" && body.hostToken===this.room.hostToken;
  }
  async revoke(request) {
    const body=await request.json();
    if (!await this.hostAuth(body)) return json({error:"ไม่มีสิทธิ์จัดการห้อง"},403);
    const deviceId=String(body.deviceId||"");
    if (!this.room.devices?.[deviceId]) return json({error:"ไม่พบอุปกรณ์"},404);
    delete this.room.devices[deviceId];
    for (const ws of this.state.getWebSockets()) {
      const a=ws.deserializeAttachment();
      if (a?.role==="controller" && a.deviceId===deviceId) {
        try { ws.send(JSON.stringify({type:"revoked",message:"เจ้าของห้องยกเลิกการจับคู่อุปกรณ์นี้"})); ws.close(4001,"Device revoked"); } catch {}
      }
    }
    await this.save(); await this.broadcastDevices();
    return json({ok:true,devices:this.deviceList()});
  }
  async rotate(request) {
    const body=await request.json();
    if (!await this.hostAuth(body)) return json({error:"ไม่มีสิทธิ์จัดการห้อง"},403);
    this.room.code=makePin(); this.room.attempts=[];
    await this.save();
    return json({ok:true,code:this.room.code,expiresAt:this.room.expiresAt});
  }
  deviceList() {
    return Object.values(this.room.devices||{}).map(d=>({
      deviceId:d.deviceId,deviceName:d.deviceName,createdAt:d.createdAt,lastSeen:d.lastSeen,
      online:this.state.getWebSockets().some(ws=>{const a=ws.deserializeAttachment();return a?.role==="controller"&&a.deviceId===d.deviceId&&ws.readyState===1;})
    }));
  }
  async broadcastDevices() {
    const message=JSON.stringify({type:"devices",devices:this.deviceList()});
    for (const ws of this.state.getWebSockets()) {
      try { if (ws.deserializeAttachment()?.role==="host") ws.send(message); } catch {}
    }
  }
  async connectSocket(url) {
    const token=url.searchParams.get("token")||"";
    let attachment;
    if (token===this.room.hostToken) attachment={role:"host"};
    else {
      const item=Object.values(this.room.devices||{}).find(d=>d.deviceToken===token);
      if (!item) return json({error:"Token ไม่ถูกต้อง"},401);
      attachment={role:"controller",deviceId:item.deviceId};
      item.lastSeen=Date.now(); await this.save();
    }
    const pair=new WebSocketPair();
    const client=pair[0],server=pair[1];
    this.state.acceptWebSocket(server);
    server.serializeAttachment(attachment);
    if (attachment.role==="host") {
      server.send(JSON.stringify({type:"devices",devices:this.deviceList()}));
    }
    await this.broadcastDevices();
    return new Response(null,{status:101,webSocket:client});
  }
  async webSocketMessage(ws,message) {
    const sender=ws.deserializeAttachment();
    let parsed;
    try { parsed=JSON.parse(message); } catch { return; }
    for (const target of this.state.getWebSockets()) {
      const receiver=target.deserializeAttachment();
      if (!receiver || target===ws) continue;
      if (sender.role==="controller" && receiver.role!=="host") continue;
      if (sender.role==="host" && receiver.role!=="controller") continue;
      try { target.send(typeof message==="string"?message:message.toString()); } catch {}
    }
  }
  async webSocketClose(ws) { await this.broadcastDevices(); }
  async webSocketError(ws) { await this.broadcastDevices(); }
}
