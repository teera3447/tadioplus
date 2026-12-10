(() => {
  "use strict";
  const WORKER_URL="https://tadioplus-remote.txdxxplus2.workers.dev";
  const STORAGE_KEY="tadioplus.remote.device.v2";
  const $=id=>document.getElementById(id);
  const pairPanel=$("pairPanel"),remotePanel=$("remotePanel");
  let socket=null,credentials=null,currentState=null,reconnectTimer=null,userDisconnected=false;
  let catalog=[],favorites=new Set(JSON.parse(localStorage.getItem("tadioplus.remote.favorites")||"[]"));
  let showFavorites=false;
  function setConnection(online,label){
    const el=$("connection");el.textContent=label||(online?"เชื่อมต่อแล้ว":"ยังไม่เชื่อมต่อ");
    el.className="pill "+(online?"online":"offline");
  }
  function post(path,body){
    return fetch(WORKER_URL+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      .then(async r=>{const data=await r.json();if(!r.ok)throw new Error(data.error||"เชื่อมต่อไม่สำเร็จ");return data;});
  }
  function saveCredentials(data){
    credentials={roomId:data.roomId,deviceId:data.deviceId,deviceToken:data.deviceToken,deviceName:data.deviceName};
    if($("rememberDevice").checked)localStorage.setItem(STORAGE_KEY,JSON.stringify(credentials));else localStorage.removeItem(STORAGE_KEY);
  }
  function forgetCredentials(){
    localStorage.removeItem(STORAGE_KEY);credentials=null;
  }
  function send(action,payload={}){
    if(!socket||socket.readyState!==WebSocket.OPEN){setConnection(false,"ไม่ได้เชื่อมต่อ");return;}
    socket.send(JSON.stringify({type:"command",action,payload,requestId:crypto.randomUUID()}));
  }
  function renderCatalog(){
    const root=$("channelCatalog");if(!root)return;
    const keyword=($("channelSearch")?.value||"").trim().toLocaleLowerCase("th");
    const list=catalog.filter((item,i)=>{
      const text=(item.name+" "+(item.group||"")).toLocaleLowerCase("th");
      return (!keyword||text.includes(keyword))&&(!showFavorites||favorites.has(item.id||String(i)));
    });
    $("catalogCount").textContent=catalog.length?list.length+" / "+catalog.length+" รายการ":"รอรับรายการจากเครื่องเล่น";
    root.replaceChildren();
    if(!list.length){const empty=document.createElement("div");empty.className="catalogEmpty";empty.textContent=catalog.length?"ไม่พบรายการที่ค้นหา":"ยังไม่ได้รับรายการช่อง";root.append(empty);return;}
    list.forEach(item=>{
      const index=catalog.indexOf(item),id=item.id||String(index);
      const row=document.createElement("div");row.className="catalogItem";
      const select=document.createElement("button");select.type="button";select.className="catalogItem";select.style.flex="1";
      const name=document.createElement("span");name.className="catalogName";name.textContent=item.name||"รายการ "+(index+1);
      const meta=document.createElement("small");meta.className="catalogMeta";meta.textContent=item.group||"";
      select.append(name,meta);select.addEventListener("click",()=>send("channelSelect",{index}));
      const fav=document.createElement("button");fav.type="button";fav.className="catalogFav";fav.textContent=favorites.has(id)?"★":"☆";fav.setAttribute("aria-label","เพิ่มหรือลบรายการโปรด");
      fav.addEventListener("click",()=>{if(favorites.has(id))favorites.delete(id);else favorites.add(id);localStorage.setItem("tadioplus.remote.favorites",JSON.stringify([...favorites]));renderCatalog();});
      row.append(select,fav);root.append(row);
    });
  }
  function showState(state){
    currentState=state;
    $("deviceKind").textContent=state.kind==="radio"?"KTS RADIO PLAYER":"TADIO+ TV PLAYER";
    $("nowTitle").textContent=state.title||"Tadio+";
    $("playStatus").textContent=state.playing?"กำลังเล่น": "หยุดชั่วคราว";
    $("volume").value=Math.round((state.volume??1)*100);
    $("volumeText").textContent=$("volume").value+"%";
    $("channelPosition").textContent=state.channelCount?((state.channelIndex||0)+1)+" / "+state.channelCount:"- / -";
    document.querySelector(".mainPlay").textContent=state.playing?"Ⅱ":"▶";
    if(Array.isArray(state.catalog)){catalog=state.catalog;renderCatalog();}
    setConnection(true);
  }
  function connectSocket(){
    if(!credentials)return;
    clearTimeout(reconnectTimer);userDisconnected=false;
    setConnection(false,"กำลังเชื่อมต่อ…");
    const wsUrl=WORKER_URL.replace(/^http/,"ws")+"/room/"+credentials.roomId+"?token="+encodeURIComponent(credentials.deviceToken);
    socket=new WebSocket(wsUrl);
    socket.addEventListener("open",()=>{
      pairPanel.classList.add("hidden");remotePanel.classList.remove("hidden");setConnection(true);
    });
    socket.addEventListener("message",event=>{
      try{
        const msg=JSON.parse(event.data);
        if(msg.type==="state")showState(msg.state);
        if(msg.type==="ack"&&!msg.ok)$("playStatus").textContent=msg.message||"สั่งงานไม่สำเร็จ";
        if(msg.type==="revoked"){forgetCredentials();socket.close();socket=null;remotePanel.classList.add("hidden");pairPanel.classList.remove("hidden");$("pairError").textContent=msg.message||"อุปกรณ์ถูกยกเลิก";setConnection(false); }
      }catch{}
    });
    socket.addEventListener("close",()=>{
      if(userDisconnected)return;
      setConnection(false,"หลุด • กำลังเชื่อมต่อใหม่");
      reconnectTimer=setTimeout(connectSocket,2500);
    });
    socket.addEventListener("error",()=>setConnection(false,"เชื่อมต่อผิดพลาด"));
  }
  async function connect(){
    $("pairError").textContent="";
    const roomId=$("roomId").value.trim(),code=$("pairCode").value.trim();
    if(!roomId||!/^[0-9]{6}$/.test(code)){$("pairError").textContent="กรุณากรอก Room ID และ PIN 6 หลัก";return;}
    $("connectBtn").disabled=true;$("connectBtn").textContent="กำลังเชื่อมต่อ…";
    try{
      const deviceName=(/Android|iPhone|iPad/i.test(navigator.userAgent)?"มือถือ":"อุปกรณ์")+" "+(navigator.platform||"");
      const data=await post("/api/room/join",{roomId,code,deviceName:deviceName.slice(0,40)});
      saveCredentials(data);connectSocket();
    }catch(e){$("pairError").textContent=e.message;}
    finally{$("connectBtn").disabled=false;$("connectBtn").textContent="เชื่อมต่อรีโมท";}
  }
  async function resumeSaved(){
    let saved;try{saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||"null");}catch{}
    if(!saved?.roomId||!saved?.deviceId||!saved?.deviceToken)return;
    credentials=saved;setConnection(false,"กำลังตรวจสอบอุปกรณ์ที่จำไว้…");
    try{
      const data=await post("/api/room/resume",saved);credentials=data;connectSocket();
    }catch(e){forgetCredentials();setConnection(false);$("pairError").textContent="การจับคู่เดิมใช้ไม่ได้แล้ว กรุณาสแกน QR หรือกรอก PIN ใหม่";}
  }
  $("connectBtn").addEventListener("click",connect);
  $("pairCode").addEventListener("input",e=>e.target.value=e.target.value.replace(/\D/g,"").slice(0,6));
  const params=new URLSearchParams(location.search),qrRoom=params.get("room"),qrPin=params.get("pin");
  if(qrRoom&&qrPin){$("roomId").value=qrRoom;$("pairCode").value=qrPin.replace(/\D/g,"").slice(0,6);$("pairError").textContent="อ่านข้อมูลจาก QR Code แล้ว";setTimeout(connect,200);}
  document.querySelectorAll("[data-action]").forEach(button=>button.addEventListener("click",()=>send(button.dataset.action)));
  $("volume").addEventListener("input",e=>{const v=Number(e.target.value)/100;$("volumeText").textContent=e.target.value+"%";send("setVolume",{volume:v});});
  $("channelSearch").addEventListener("input",renderCatalog);
  $("favoritesOnly").addEventListener("click",()=>{showFavorites=!showFavorites;$("favoritesOnly").setAttribute("aria-pressed",String(showFavorites));$("favoritesOnly").style.borderColor=showFavorites?"#ff7900":"";renderCatalog();});
  $("disconnectBtn").addEventListener("click",()=>{
    userDisconnected=true;clearTimeout(reconnectTimer);if(socket)socket.close(1000,"Disconnected by user");socket=null;
    remotePanel.classList.add("hidden");pairPanel.classList.remove("hidden");setConnection(false);
  });
  $("forgetBtn").addEventListener("click",()=>{
    forgetCredentials();userDisconnected=true;clearTimeout(reconnectTimer);if(socket)socket.close(1000,"Device forgotten");socket=null;
    remotePanel.classList.add("hidden");pairPanel.classList.remove("hidden");setConnection(false);$("pairError").textContent="ลบข้อมูลการจดจำในอุปกรณ์นี้แล้ว";
  });
  if(!(qrRoom&&qrPin))resumeSaved();
})();
