const $ = (id) => document.getElementById(id);
const views = ["home","auth","chat","settings","support"];
let token = sessionStorage.getItem("chattie_token");
let me = null;
let socket = null;
let lastRoom = null;
let cooldownUntil = 0;

function show(id){ views.forEach(v => $(v).classList.toggle("hidden",v!==id)); document.body.classList.toggle("chatting",id==="chat");
  for(const [button,view] of [["settings-button","settings"],["show-support","support"]])$(button).toggleAttribute("aria-current",view===id);
  scrollTo(0,0); }
async function api(path, options={}) {
  const headers = {"Content-Type":"application/json", ...(options.headers||{})};
  if(token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path,{...options,headers});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error(data.error || `Request failed (${response.status})`),{status:response.status});
  return data;
}
function addMessage(text,mine,at){
  const list=$("messages"),near=list.scrollHeight-list.scrollTop-list.clientHeight<80,last=list.lastElementChild,item=document.createElement("div"); item.className=`message${mine?" mine":""}`;
  const body=document.createElement("span"),time=document.createElement("small");
  body.textContent=text;time.textContent=new Date(at||Date.now()).toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});item.append(body,time);
  if(!mine){
    const more=document.createElement("button");more.type="button";more.className="more";more.textContent="⋯";more.setAttribute("aria-label","Report this message");
    more.onclick=()=>openMenu(item);item.append(more);
    let hold;const stop=()=>clearTimeout(hold);
    item.onpointerdown=e=>{if(!e.target.closest("button"))hold=setTimeout(()=>openMenu(item),500);};
    item.onpointerup=item.onpointerleave=item.onpointercancel=stop;
    item.oncontextmenu=e=>{e.preventDefault();stop();openMenu(item);};
  }
  if(last&&last.classList.contains("mine")===!!mine&&last.querySelector("small").textContent===time.textContent)last.classList.add("grouped");
  list.append(item);
  if(mine||near)list.scrollTop=list.scrollHeight;
  else{unseen++;$("jump").textContent=`↓ ${unseen} new`;$("jump").classList.remove("hidden");}
}
let unseen=0;
const seen=()=>{unseen=0;$("jump").classList.add("hidden");};
$("jump").onclick=()=>{$("messages").scrollTop=$("messages").scrollHeight;seen();};
$("messages").onscroll=()=>{const l=$("messages");if(l.scrollHeight-l.scrollTop-l.clientHeight<80)seen();};
function closeMenu(){$("menu")?.parentElement.classList.remove("menu-open");$("menu")?.remove();}
function openMenu(item){
  closeMenu();const menu=document.createElement("div");menu.id="menu";
  for(const [label,run] of [["Copy",()=>navigator.clipboard?.writeText(item.firstChild.textContent)],["Report",()=>openReport(item)]]){
    const b=document.createElement("button");b.type="button";b.textContent=label;b.onclick=()=>{closeMenu();run();};menu.append(b);
  }
  item.classList.add("menu-open");item.append(menu);menu.scrollIntoView({block:"nearest"});menu.firstChild.focus({preventScroll:true});
}
document.addEventListener("pointerdown",e=>{if(!e.target.closest("#menu"))closeMenu();});
document.addEventListener("keydown",e=>{if(e.key==="Escape")closeMenu();});
const reported=new Set();let target=null;
function openReport(item){
  if($("report-dialog").open)return;
  target=item;const text=item.firstChild.textContent,done=reported.has(text);
  $("report-form").reset();$("report-quote").textContent=text;$("report-status").textContent=done?"You already reported this message.":"";$("report-send").disabled=done;
  $("report-dialog").showModal();
}
$("report-close").onclick=()=>$("report-dialog").close();
$("report-form").onsubmit=async e=>{
  e.preventDefault();const all=[...$("messages").children],i=all.indexOf(target),text=target.firstChild.textContent;
  const context=all.slice(Math.max(0,i-2),i+3).filter(m=>m!==target).map(m=>m.firstChild.textContent);
  $("report-send").disabled=true;
  try{await api(`/api/report/${lastRoom}`,{method:"POST",body:JSON.stringify({category:$("report-category").value,description:$("report-details").value,message:text,context})});reported.add(text);$("report-status").textContent="Report sent.";}
  catch(err){$("report-status").textContent=err.message;$("report-send").disabled=false;}
};
function signedIn(user){
  me=user;$("account-name").textContent=user?.username||"";$("account-avatar").textContent=user?.username[0].toUpperCase()||"";$("welcome-name").textContent=user?`Signed in as ${user.username}`:"";
  for(const id of ["logout","settings-button"])$(id).classList.toggle("hidden",!user);
}
function endSession(){token=null;sessionStorage.removeItem("chattie_token");signedIn(null);}
function tab(name){
  for(const t of ["login","register"]){$(`${t}-form`).classList.toggle("hidden",t!==name);$(`tab-${t}`).setAttribute("aria-pressed",t===name);}
  $("auth-status").textContent="";
}
function askAuth(message=""){
  let known=false;try{known=!!localStorage.getItem("chattie_known");$("login-username").value=localStorage.getItem("chattie_name")||"";}catch{}
  tab(known||message?"login":"register");$("auth-status").textContent=message;show("auth");
}
async function loadMe(){
  if(!token)return;
  try{signedIn(await api("/api/me"));$("match-status").textContent="";}
  catch(err){if(err.status===401)endSession();else $("match-status").textContent=err.message;}
}
async function enter(result){
  token=result.token;sessionStorage.setItem("chattie_token",token);
  await loadMe();
  try{localStorage.setItem("chattie_known","1");if(me)localStorage.setItem("chattie_name",me.username);}catch{}
}
$("tab-login").onclick=()=>tab("login");$("tab-register").onclick=()=>tab("register");
$("show-support").onclick=()=>{stopSearch();$("support-username").value||=me?.username||"";show("support");};
document.querySelectorAll("[data-back]").forEach(b=>b.onclick=()=>show("home"));
$("register-form").onsubmit=async e=>{
  e.preventDefault();
  try{
    await enter(await api("/api/register",{method:"POST",body:JSON.stringify({username:$("username").value.trim()})}));
    $("settings-status").textContent="Identity created. Without a code, you lose it when this tab closes.";show("settings");
  }catch(err){$("auth-status").textContent=err.message;}
};
async function loadAppeals(){
  let box=$("appeals");
  if(!box){box=document.createElement("div");box.id="appeals";$("settings").append(box);}
  const {actions}=await api("/api/appeals");box.replaceChildren();
  const add=(tag,text,parent=box)=>{const n=document.createElement(tag);n.textContent=text;parent.append(n);return n;};
  add("h2","Restrictions and appeals");
  if(!actions.length)add("p","Nothing to appeal.");
  const field=(hint,label,run)=>{const i=add("textarea","");i.placeholder=hint;add("button",label).onclick=async()=>{try{await run(i.value);await loadAppeals();}catch(err){alert(err.message);}};return i;};
  const post=(url,body)=>api(url,{method:"POST",body:JSON.stringify(body)});
  for(const a of actions){
    add("p",`${a.createdAt} UTC: ${a.reason}${a.status?` (appeal: ${a.status.replace("_"," ")})`:""}`);
    if(a.decision)add("p",`Decision: ${a.decision}`);
    if(!a.appealId){const proof=add("textarea","");proof.placeholder="Supporting evidence (optional)";field("Why is this decision wrong?","Appeal",v=>post("/api/appeals",{actionId:a.actionId,explanation:v,evidence:proof.value}));}
    if(a.status==="awaiting_info"){add("p",a.infoRequest);field("Your answer","Send",v=>post(`/api/appeals/${a.appealId}`,{text:v}));}
  }
}
$("settings-button").onclick=()=>{stopSearch();show("settings");loadAppeals().catch(()=>{});};
$("login-code-form").onsubmit=async e=>{
  e.preventDefault();
  try{await api("/api/login-code",{method:"POST",body:JSON.stringify({code:$("login-code").value})});$("login-code").value="";$("settings-status").textContent="Login Code saved. Chattie staff cannot retrieve it.";}
  catch(err){$("settings-status").textContent=err.message;}
};
$("support-form").onsubmit=async e=>{
  e.preventDefault();
  try{const r=await api("/api/support/request",{method:"POST",body:JSON.stringify({username:$("support-username").value.trim(),category:document.querySelector("[name=support-category]:checked").value})});$("support-status").textContent=`Request received: ${r.requestId}`;$("copy-id").onclick=()=>navigator.clipboard?.writeText(r.requestId);$("copy-id").classList.remove("hidden");$("support-result").classList.remove("hidden");}
  catch(err){$("support-status").textContent=err.message;$("copy-id").classList.add("hidden");$("support-result").classList.remove("hidden");}
};
let searching=false,run=0,pending=null;
const status=t=>$("match-status").textContent=t;
const dequeue=()=>api("/api/match/queue",{method:"DELETE",body:"{}"}).catch(()=>{});
function matchState(state,text=""){
  $("home").dataset.state=state;document.body.dataset.match=state;status(text);
  $("find-chat").textContent=state==="failed"?"Try again":"Start matching";
  $("find-chat").classList.toggle("hidden",state==="searching"||state==="connecting");
  $("cancel-match").classList.toggle("hidden",state==="idle");
}
function stopSearch(){
  run++;if(searching){searching=false;dequeue();}
  if(pending){const ws=pending;pending=null;socket=null;ws.close();}
  matchState("idle");
}
const composer=on=>{for(const el of $("message-form").elements)el.disabled=!on;$("message-form").classList.remove("sending");};
function connect(roomId){
  matchState("connecting","Connecting…");
  lastRoom=roomId;reported.clear();$("report-dialog").close();$("messages").replaceChildren();seen();$("cooldown").textContent="";$("message-input").value="";
  const ws=socket=pending=new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/api/chat/${roomId}`,["chattie",token]);
  const timer=setTimeout(()=>{if(pending===ws)ws.close();},10000);
  ws.onopen=()=>{if(pending!==ws)return;clearTimeout(timer);pending=null;matchState("idle");composer(true);$("chat-partner").textContent="Connected";$("chat").classList.remove("ended");show("chat");};
  ws.onmessage=e=>{if(socket!==ws)return;const m=JSON.parse(e.data);
    if(m.type!=="message"||m.mine)$("message-form").classList.remove("sending");
    if(m.type==="message"){addMessage(m.text,m.mine,m.createdAt);if(m.mine)$("cooldown").textContent="";}
    else if(m.type==="slowmode"){$("message-input").value=m.text;$("cooldown").textContent=`Slowmode: wait ${Math.ceil(m.remainingMs/1000)}s, then send again.`;}
    else $("cooldown").textContent=m.reason||m.message;};
  ws.onclose=()=>{clearTimeout(timer);if(socket!==ws)return;socket=null;
    if(pending===ws){pending=null;matchState("failed","Couldn’t connect.");return;}
    $("chat-partner").textContent="Conversation ended";$("chat").classList.add("ended");
    if($("message-form").classList.contains("sending"))$("cooldown").textContent="Your last message may not have been delivered.";
    composer(false);};
}
async function startSearch(){
  stopSearch();const id=run;searching=true;show("home");matchState("searching","Looking for someone…");
  try{while(id===run){
    const r=await api("/api/match/queue",{method:"POST",body:"{}"});
    if(id!==run){if(!searching)dequeue();break;}
    if(r.status==="matched"){searching=false;connect(r.roomId);break;}
    await new Promise(done=>setTimeout(done,2000));
  }}catch(err){if(id!==run)return;stopSearch();if(err.status===401){endSession();askAuth("Session expired. Sign in again.");}else matchState("failed",err.message);}
}
$("cancel-match").onclick=stopSearch;
$("find-chat").onclick=async()=>{
  if(searching||pending)return;
  await restored;
  if(me)startSearch();else if(token){await loadMe();if(me)startSearch();else if(!token)askAuth();}else askAuth();
};
$("login-form").onsubmit=async e=>{
  e.preventDefault();
  try{const r=await api("/api/login",{method:"POST",body:JSON.stringify({username:$("login-username").value.trim(),code:$("login-input").value})});
    await enter(r);$("login-input").value="";show("home");startSearch();}
  catch(err){$("auth-status").textContent=err.message;}
};
$("logout").onclick=async()=>{
  stopSearch();
  try{await api("/api/logout",{method:"POST",body:"{}"});}catch{}
  endSession();show("home");
};
$("leave-chat").onclick=()=>{const ws=socket;socket=null;ws?.close();show("home");};
$("message-form").onsubmit=e=>{
  e.preventDefault();const text=$("message-input").value.trim();if(!text||!socket||socket.readyState!==WebSocket.OPEN)return;
  socket.send(JSON.stringify({id:crypto.randomUUID(),text}));$("message-form").classList.add("sending");$("message-input").value="";
};
window.visualViewport?.addEventListener("resize",()=>document.documentElement.style.setProperty("--vh",`${visualViewport.height}px`));
for(let i=0;i<14;i++){const p=document.createElement("b");p.style.cssText=`left:${Math.random()*100}%;top:${Math.random()*100}%;animation-duration:${12+Math.random()*18}s;animation-delay:-${Math.random()*20}s`;$("sky").append(p);}
$("peek").onclick=()=>{const showing=$("login-code").type==="password";$("login-code").type=showing?"text":"password";$("peek").textContent=showing?"Hide":"Show";$("peek").setAttribute("aria-pressed",showing);};
// Retry restoring this tab's session after a network failure. No change to where the token is kept.
addEventListener("online",()=>{if(token&&!me)loadMe();});
const restored=loadMe();
