const $ = (id) => document.getElementById(id);
const views = ["home","auth","chat","settings","support"];
let token = sessionStorage.getItem("chattie_token");
let me = null;
let socket = null;
let lastRoom = null;
let cooldownUntil = 0;

function show(id){ views.forEach(v => $(v).classList.toggle("hidden",v!==id)); document.body.classList.toggle("chatting",id==="chat"); }
async function api(path, options={}) {
  const headers = {"Content-Type":"application/json", ...(options.headers||{})};
  if(token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(path,{...options,headers});
  const data = await response.json().catch(()=>({}));
  if(!response.ok) throw Object.assign(new Error(data.error || `Request failed (${response.status})`),{status:response.status});
  return data;
}
function addMessage(text,mine=false){
  const item=document.createElement("div"); item.className=`message${mine?" mine":""}`;
  const body=document.createElement("span"),time=document.createElement("small");
  body.textContent=text;time.textContent=new Date().toLocaleTimeString([], {hour:"numeric",minute:"2-digit"});item.append(body,time);
  if(!mine)item.onclick=()=>item.classList.toggle("selected"); $("messages").append(item); $("messages").scrollTop=$("messages").scrollHeight;
}
function signedIn(user){
  me=user;$("welcome-name").textContent=user?`Signed in as ${user.username}`:"";
  for(const id of ["logout","settings-button"])$(id).classList.toggle("hidden",!user);
}
function endSession(){token=null;sessionStorage.removeItem("chattie_token");signedIn(null);}
function tab(name){
  for(const t of ["login","register"]){$(`${t}-form`).classList.toggle("hidden",t!==name);$(`tab-${t}`).setAttribute("aria-pressed",t===name);}
  $("auth-status").textContent="";
}
function askAuth(message=""){
  let known=false;try{known=!!localStorage.getItem("chattie_known");}catch{}
  tab(known||message?"login":"register");$("auth-status").textContent=message;show("auth");
}
async function loadMe(){
  if(!token)return;
  try{signedIn(await api("/api/me"));}
  catch(err){if(err.status===401)endSession();else $("match-status").textContent=err.message;}
}
async function enter(result){
  token=result.token;sessionStorage.setItem("chattie_token",token);
  try{localStorage.setItem("chattie_known","1");}catch{}
  await loadMe();
}
$("tab-login").onclick=()=>tab("login");$("tab-register").onclick=()=>tab("register");
$("show-support").onclick=()=>{stopSearch();show("support");};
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
  try{const r=await api("/api/support/request",{method:"POST",body:JSON.stringify({username:$("support-username").value.trim(),category:$("support-category").value})});$("support-status").textContent=`Request received: ${r.requestId}`;}
  catch(err){$("support-status").textContent=err.message;}
};
let searching=false;
const status=t=>$("match-status").textContent=t;
function stopSearch(){ if(searching){searching=false;$("find-chat").textContent="Start matching";status("");api("/api/match/queue",{method:"DELETE",body:"{}"}).catch(()=>{});} }
function connect(roomId){
  lastRoom=roomId;$("report-panel")?.remove();$("messages").replaceChildren();show("chat");$("cooldown").textContent="";$("chat-partner").textContent="Connected";
  const ws=socket=new WebSocket(`${location.protocol==="https:"?"wss":"ws"}://${location.host}/api/chat/${roomId}`,["chattie",token]);
  ws.onmessage=e=>{const m=JSON.parse(e.data);
    if(m.type==="message")addMessage(m.text,m.mine);
    else if(m.type==="slowmode"){$("message-input").value=m.text;$("cooldown").textContent=`Slowmode: wait ${Math.ceil(m.remainingMs/1000)}s, then send again.`;}
    else $("cooldown").textContent=m.reason||m.message;};
  ws.onclose=()=>{if(socket===ws){socket=null;$("chat-partner").textContent="Conversation ended";}};
}
async function startSearch(){
  searching=true;$("find-chat").textContent="Cancel search";status("Looking for someone…");
  try{while(searching){
    const r=await api("/api/match/queue",{method:"POST",body:"{}"});
    if(!searching)break;
    if(r.status==="matched"){searching=false;$("find-chat").textContent="Start matching";status("");connect(r.roomId);break;}
    await new Promise(done=>setTimeout(done,2000));
  }}catch(err){stopSearch();if(err.status===401){endSession();askAuth("Session expired. Sign in again.");}else status(err.message);}
}
$("find-chat").onclick=async()=>{
  if(searching)return stopSearch();
  await restored;
  if(me)startSearch();else if(token)loadMe();else askAuth();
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
$("leave-chat").onclick=()=>{if(socket)socket.close();socket=null;show("home");};
$("message-form").onsubmit=e=>{
  e.preventDefault();const text=$("message-input").value.trim();if(!text||!socket||socket.readyState!==WebSocket.OPEN)return;
  socket.send(JSON.stringify({id:crypto.randomUUID(),text}));$("message-input").value="";
};
$("report-chat").onclick=()=>{
  if($("report-panel"))return $("report-panel").remove();
  const panel=document.createElement("form");panel.id="report-panel";
  panel.innerHTML=`<p>Tap up to 10 of their messages to include them, then describe what happened.</p>
    <select required><option value="">Category</option><option value="harassment">Harassment and bullying</option><option value="threats">Threats and intimidation</option><option value="hate_speech">Hate speech</option><option value="sexual_exploitation">Sexual exploitation and grooming</option><option value="scams">Scams and fraud</option><option value="doxxing">Doxxing and privacy violations</option><option value="spam">Spam</option><option value="evasion">Ban or restriction evasion</option><option value="other">Other serious misconduct</option></select>
    <textarea required minlength="10" maxlength="1000" placeholder="What happened?"></textarea><button class="primary full">Send report</button><p role="status"></p>`;
  panel.onsubmit=async e=>{
    e.preventDefault();const note=panel.querySelector("[role=status]");
    const messages=[...$("messages").querySelectorAll(".selected")].map(m=>m.firstChild.textContent);
    try{await api(`/api/report/${lastRoom}`,{method:"POST",body:JSON.stringify({category:panel.querySelector("select").value,description:panel.querySelector("textarea").value,messages})});note.textContent="Report received. Thank you.";panel.querySelector("button").disabled=true;}
    catch(err){note.textContent=err.message;}
  };
  $("cooldown").before(panel);
};
const restored=loadMe();
