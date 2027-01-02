(() => {
  "use strict";
  const script=document.currentScript;
  const WORKER_URL=(script?.dataset.worker||"https://tadioplus-remote.txdxxplus2.workers.dev").replace(/\/$/,"");
  const kind=script?.dataset.kind==="radio"?"radio":"tv";
  const $=s=>document.querySelector(s);
  let room=null,socket=null,panel=null,deviceList=[];
  const player=()=>window.TadioRemote||null;
  const getState=()=>{
    const bridge=player();
    const state=bridge?.getState?.()||{};
    const catalog=bridge?.getCatalog?.()||[];
    return {...state,kind:state.kind||kind,catalog};
  };
  function hostRequest(path,body){
    return fetch(WORKER_URL+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({roomId:room.roomId,hostToken:room.hostToken,...body})}).then(async r=>{const d=await r.json();if(!r.ok)throw new Error(d.error||"ดำเนินการไม่สำเร็จ");return d;});
  }
  function sendState(){
    if(socket?.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:"state",state:getState()}));
  }
  function renderDevices(items){
    deviceList=items||[];
    const list=$("#tadio-device-list",panel);if(!list)return;
    list.replaceChildren();
    if(!deviceList.length){const p=document.createElement("p");p.textContent="ยังไม่มีอุปกรณ์ที่จับคู่";list.append(p);return;}
    for(const d of deviceList){
      const row=document.createElement("div");row.className="tadio-device";
      const info=document.createElement("div");
      const name=document.createElement("strong");name.textContent=d.deviceName||"มือถือ";
      const status=document.createElement("small");status.textContent=d.online?"● ออนไลน์":"○ ออฟไลน์";
      status.style.color=d.online?"#69d391":"#aaa";
      info.append(name,status);
      const revoke=document.createElement("button");revoke.type="button";revoke.textContent="ยกเลิก";revoke.onclick=async()=>{
        if(!confirm("ยกเลิกการจับคู่อุปกรณ์นี้ใช่หรือไม่?"))return;
        try{const result=await hostRequest("/api/room/revoke",{deviceId:d.deviceId});renderDevices(result.devices);}
        catch(e){alert(e.message);}
      };
      row.append(info,revoke);list.append(row);
    }
  }
  function showPairing(data){
    panel=document.createElement("aside");panel.id="tadioplus-remote-pair";
    panel.style.cssText="position:fixed;z-index:2147483000;right:12px;bottom:12px;width:min(330px,calc(100vw - 24px));max-height:85vh;overflow:auto;background:#111;color:#fff;border:1px solid #ff7900;border-radius:16px;padding:15px;font:14px Kanit,system-ui;box-shadow:0 12px 38px #000b";
    panel.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:18px">Tadio<span style="color:#ff7900">+</span> Remote</b><button id="tadio-remote-hide" style="background:#292929;color:white;border:1px solid #444;border-radius:8px;padding:5px 10px">ซ่อน</button></div><div id="tadio-remote-qr" style="width:164px;height:164px;background:#fff;padding:8px;border-radius:10px;margin:12px auto;display:grid;place-items:center"></div><div style="text-align:center;color:#aaa;font-size:12px">สแกน QR ด้วยมือถือ หรือกรอกข้อมูลเอง</div><div style="text-align:center;margin-top:8px;color:#aaa;font-size:12px">ROOM ID</div><code id="tadio-room-id" style="display:block;text-align:center;overflow-wrap:anywhere;color:#ffb36d"></code><div style="text-align:center;color:#aaa;font-size:12px;margin-top:8px">PIN 6 หลัก</div><strong id="tadio-room-pin" style="display:block;font-size:32px;letter-spacing:7px;text-align:center;color:#ff7900"></strong><div id="tadio-remote-status" style="font-size:12px;color:#9fe4b6;margin:8px 0">กำลังเปิดห้อง…</div><button id="tadio-rotate-pin" style="width:100%;background:#ff7900;color:#170b00;font-weight:700;padding:10px;border:0;border-radius:9px">สร้าง PIN ใหม่</button><div style="margin-top:13px;font-weight:700">อุปกรณ์ที่จับคู่</div><div id="tadio-device-list" style="display:grid;gap:7px;margin-top:7px"></div>';
    document.body.appendChild(panel);
    $("#tadio-room-id",panel).textContent=data.roomId;
    $("#tadio-room-pin",panel).textContent=data.code;
    $("#tadio-remote-hide",panel).onclick=()=>panel.remove();
    $("#tadio-rotate-pin",panel).onclick=async()=>{
      try{const result=await hostRequest("/api/room/rotate",{});$("#tadio-room-pin",panel).textContent=result.code;drawQR(result.code);}
      catch(e){alert(e.message);}
    };
    const drawQR=(pin)=>{
      const target=$("#tadio-remote-qr",panel);target.replaceChildren();
      const remoteUrl=new URL("remote.html",document.baseURI);
      remoteUrl.searchParams.set("room",data.roomId);remoteUrl.searchParams.set("pin",pin);
      if(window.QRCode)new QRCode(target,{text:remoteUrl.toString(),width:148,height:148,correctLevel:QRCode.CorrectLevel.M});
      else target.textContent="QR Code โหลดไม่สำเร็จ";
    };
    const loadQR=()=>{
      if(window.QRCode){drawQR(data.code);return;}
      const s=document.createElement("script");s.src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js";s.onload=()=>drawQR(data.code);document.head.append(s);
    };
    loadQR();
  }
  function execute(msg){
    const bridge=player();if(!bridge)return {ok:false,message:"ไม่พบตัวควบคุมเครื่องเล่น"};
    const p=msg.payload||{};
    try{
      switch(msg.action){
        case "play":bridge.play?.();break;
        case "pause":bridge.pause?.();break;
        case "toggle":bridge.toggle?.();break;
        case "mute":bridge.setMuted?.(true);break;
        case "unmute":bridge.setMuted?.(false);break;
        case "setVolume":bridge.setVolume?.(p.volume);break;
        case "channelNext":if(bridge.next?.()===false)return {ok:false,message:"ไม่มีช่องถัดไป"};break;
        case "channelPrev":if(bridge.prev?.()===false)return {ok:false,message:"ไม่มีช่องก่อนหน้า"};break;
        case "channelSelect":if(bridge.select?.(p.index)===false)return {ok:false,message:"เลือกช่องไม่สำเร็จ"};break;
        default:return {ok:false,message:"คำสั่งไม่รองรับ"};
      }
      setTimeout(sendState,250);return {ok:true};
    }catch(e){return {ok:false,message:e.message||"สั่งงานไม่สำเร็จ"};}
  }
  async function start(){
    try{
      const response=await fetch(WORKER_URL+"/api/room/create",{method:"POST"});
      const data=await response.json();if(!response.ok)throw new Error(data.error||"สร้างห้องไม่สำเร็จ");
      room=data;showPairing(data);
      socket=new WebSocket(WORKER_URL.replace(/^http/,"ws")+"/room/"+data.roomId+"?token="+encodeURIComponent(data.hostToken));
      socket.addEventListener("open",()=>{const s=$("#tadio-remote-status",panel);if(s)s.textContent="ออนไลน์ • พร้อมรับคำสั่ง";sendState();});
      socket.addEventListener("message",e=>{
        try{const msg=JSON.parse(e.data);
          if(msg.type==="command"){const result=execute(msg);socket.send(JSON.stringify({type:"ack",requestId:msg.requestId,...result}));}
          if(msg.type==="devices")renderDevices(msg.devices);
        }catch(err){console.warn("Remote:",err);}
      });
      socket.addEventListener("close",()=>{const s=$("#tadio-remote-status",panel);if(s)s.textContent="การเชื่อมต่อขาดหาย";});
      setInterval(sendState,2500);
      const media=document.querySelector(kind==="radio"?"#core-audio-player":"#tv-player");
      if(media)["play","pause","volumechange","loadedmetadata","ended"].forEach(ev=>media?.addEventListener(ev,sendState));
    }catch(e){console.error("Tadio+ Remote:",e);const n=document.createElement("div");n.textContent="เชื่อมต่อรีโมตไม่ได้ ยังดูและฟังต่อได้ตามปกติ โหลดหน้าใหม่เพื่อลองอีกครั้ง";n.style.cssText="position:fixed;bottom:12px;right:12px;background:#401d16;color:white;padding:12px;border-radius:10px;z-index:2147483000";document.body.append(n);}
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",start,{once:true});else start();
})();
