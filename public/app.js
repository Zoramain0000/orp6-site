const $ = s => document.querySelector(s);
let me = null, socket = null, activeRoom = null;
const api = async (url, options={}) => {
  const res = await fetch(url, { credentials:"same-origin", headers: { "Content-Type":"application/json", ...(options.headers||{}) }, ...options });
  const data = await res.json().catch(()=>({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};
function toast(message){const el=$("#toast");el.textContent=message;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2800)}
function initials(name){return (name||"?").trim().slice(0,1).toUpperCase()}
function showAuthMessage(message){$("#authMessage").textContent=message||""}
function setUser(user){
  me=user;
  $("#authView").classList.add("hidden");$("#appView").classList.remove("hidden");
  $("#sideName").textContent=user.displayName;$("#sideHandle").textContent="@"+user.username;
  ["sideAvatar","composerAvatar","profileAvatar","topAvatar"].forEach(id=>$("#"+id).textContent=initials(user.displayName));
  $("#profileName").textContent=user.displayName;$("#profileHandle").textContent="@"+user.username;
  const form=$("#profileForm");form.displayName.value=user.displayName;form.bio.value=user.bio||"";
  $("#connection").textContent="CONNECTED";
  connectSocket();loadFeed();
}
function disconnect(){if(socket){socket.disconnect();socket=null}}
function connectSocket(){
  disconnect();socket=io();
  socket.on("connect",()=>{$("#connection").textContent="CONNECTED";if(activeRoom)socket.emit("room:join",activeRoom.code)});
  socket.on("disconnect",()=>$("#connection").textContent="RECONNECTING");
  socket.on("connect_error",e=>toast(e.message||"Realtime connection unavailable."));
  socket.on("feed:changed",loadFeed);
  socket.on("room:message",msg=>{if(activeRoom && msg.roomCode!==activeRoom.code){/* room event is displayed by joined socket room */} appendChat(msg)});
}
async function checkSession(){
  try{const data=await api("/api/me");setUser(data.user)}catch{$("#connection").textContent="OFFLINE"}
}
document.querySelectorAll("[data-auth]").forEach(btn=>btn.addEventListener("click",()=>{
  document.querySelectorAll("[data-auth]").forEach(b=>b.classList.toggle("active",b===btn));
  $("#loginForm").classList.toggle("hidden",btn.dataset.auth!=="login");
  $("#signupForm").classList.toggle("hidden",btn.dataset.auth!=="signup");showAuthMessage("");
}));
$("#loginForm").addEventListener("submit",async e=>{e.preventDefault();showAuthMessage("Signing in…");const f=new FormData(e.target);try{const d=await api("/api/auth/login",{method:"POST",body:JSON.stringify({identity:f.get("identity"),password:f.get("password")})});setUser(d.user)}catch(err){showAuthMessage(err.message)}});
$("#signupForm").addEventListener("submit",async e=>{e.preventDefault();showAuthMessage("Creating account…");const f=new FormData(e.target);try{const d=await api("/api/auth/signup",{method:"POST",body:JSON.stringify({username:f.get("username"),displayName:f.get("displayName"),email:f.get("email"),password:f.get("password")})});setUser(d.user)}catch(err){showAuthMessage(err.message)}});
$("#logoutBtn").addEventListener("click",async()=>{try{await api("/api/auth/logout",{method:"POST"})}catch{}disconnect();me=null;activeRoom=null;$("#appView").classList.add("hidden");$("#authView").classList.remove("hidden");toast("Signed out.")});
document.querySelectorAll(".nav-item").forEach(btn=>btn.addEventListener("click",()=>openPage(btn.dataset.page)));
function openPage(page){
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.page===page));
  document.querySelectorAll(".page").forEach(p=>p.classList.add("hidden"));
  $("#"+page+"Page").classList.remove("hidden");
  const titles={feed:["PUBLIC NETWORK","Home feed"],explore:["GLOBAL DIRECTORY","Discover people"],knowledge:["REFERENCE SYSTEM","Knowledge library"],meet:["REALTIME COMMUNICATION","Meet Chat"],profile:["YOUR IDENTITY","My profile"],settings:["CONTROL CENTER","Settings"]};
  $("#pageEyebrow").textContent=titles[page][0];$("#pageTitle").textContent=titles[page][1];
  if(page==="feed")loadFeed();
}
$("#postBody").addEventListener("input",e=>$("#charCount").textContent=`${e.target.value.length.toLocaleString()} / 100,000`);
$("#publishBtn").addEventListener("click",async()=>{
  const body=$("#postBody").value.trim();if(!body)return toast("Write something before publishing.");
  try{await api("/api/posts",{method:"POST",body:JSON.stringify({body,visibility:$("#postVisibility").value})});$("#postBody").value="";$("#charCount").textContent="0 / 100,000";toast("Post published.");loadFeed()}catch(e){toast(e.message)}
});
$("#refreshFeed").addEventListener("click",loadFeed);
async function loadFeed(){
  if(!me)return;
  try{const d=await api("/api/posts");const list=$("#feedList");list.innerHTML="";
    if(!d.posts.length){list.innerHTML='<div class="empty">No contributions yet. Publish the first idea.</div>';return}
    d.posts.forEach(p=>{
      const card=document.createElement("article");card.className="post-card";
      const meta=document.createElement("div");meta.className="post-meta";
      const av=document.createElement("div");av.className="avatar";av.textContent=initials(p.display_name);
      const who=document.createElement("div");const b=document.createElement("b");b.textContent=p.display_name;const small=document.createElement("small");small.textContent="@"+p.username+" · "+new Date(p.created_at+"Z").toLocaleString();who.append(b,small);meta.append(av,who);
      const body=document.createElement("div");body.className="post-body";body.textContent=p.body;
      const actions=document.createElement("div");actions.className="post-actions";
      const like=document.createElement("button");like.textContent=`${p.liked?"♥":"♡"} ${p.likes} likes`;like.addEventListener("click",async()=>{try{await api(`/api/posts/${p.id}/like`,{method:"POST"});loadFeed()}catch(e){toast(e.message)}});
      const vis=document.createElement("button");vis.textContent=p.visibility==="private"?"ONLY YOU":"PUBLIC POST";actions.append(like,vis);card.append(meta,body,actions);list.append(card);
    });
  }catch(e){$("#feedList").innerHTML=`<div class="empty">${escapeHtml(e.message)}</div>`}
}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
$("#searchBtn").addEventListener("click",searchUsers);
$("#userSearch").addEventListener("keydown",e=>{if(e.key==="Enter")searchUsers()});
async function searchUsers(){
  const q=$("#userSearch").value.trim();if(q.length<2)return toast("Enter at least two characters.");
  try{const d=await api("/api/users?q="+encodeURIComponent(q));const box=$("#userResults");box.innerHTML="";
    if(!d.users.length){box.innerHTML='<div class="empty">No matching public accounts. Try another username or display name.</div>';return}
    d.users.forEach(u=>{const card=document.createElement("div");card.className="result-card";const info=document.createElement("div");const b=document.createElement("b");b.textContent=u.displayName;const p=document.createElement("p");p.textContent="@"+u.username+" · "+u.bio;info.append(b,p);card.append(info);box.append(card)});
  }catch(e){toast(e.message)}
}
$("#knowledgeSearch").addEventListener("click",()=>{const q=$("#knowledgeQuery").value.trim();if(q)window.open("https://www.wikipedia.org/w/index.php?search="+encodeURIComponent(q),"_blank","noopener")});
$("#createRoom").addEventListener("click",async()=>{try{const d=await api("/api/rooms",{method:"POST",body:JSON.stringify({title:$("#roomTitle").value||"Open conversation"})});await enterRoom(d);$("#roomNotice").textContent="Invitation code: "+d.code;toast("Room created. Share the code.")}catch(e){$("#roomNotice").textContent=e.message}});
$("#joinRoom").addEventListener("click",async()=>{try{const d=await api("/api/rooms/join",{method:"POST",body:JSON.stringify({code:$("#roomCode").value})});await enterRoom(d);$("#roomNotice").textContent="Joined room "+d.code}catch(e){$("#roomNotice").textContent=e.message}});
async function enterRoom(room){
  activeRoom=room;$("#chatTitle").textContent=room.title;$("#activeCode").textContent="INVITATION CODE · "+room.code;
  $("#chatInput").disabled=false;$("#sendChat").disabled=false;
  if(socket)socket.emit("room:join",room.code);
  const d=await api(`/api/rooms/${encodeURIComponent(room.code)}/messages`);
  $("#chatMessages").innerHTML="";d.messages.forEach(appendChat);
}
function appendChat(m){
  if(!$("#chatMessages"))return;
  const box=document.createElement("div");box.className="chat-message";
  const b=document.createElement("b");b.textContent="@"+(m.username||"member");
  const p=document.createElement("p");p.textContent=m.body;box.append(b,p);$("#chatMessages").append(box);$("#chatMessages").scrollTop=$("#chatMessages").scrollHeight;
}
$("#chatForm").addEventListener("submit",e=>{e.preventDefault();const body=$("#chatInput").value.trim();if(!body||!activeRoom||!socket)return;socket.emit("room:message",{code:activeRoom.code,body});$("#chatInput").value=""});
$("#profileForm").addEventListener("submit",async e=>{e.preventDefault();const f=new FormData(e.target);try{const d=await api("/api/profile",{method:"PATCH",body:JSON.stringify({displayName:f.get("displayName"),bio:f.get("bio")})});setUser(d.user);toast("Profile updated.")}catch(err){toast(err.message)}});
$("#themeBtn").addEventListener("click",()=>document.body.classList.toggle("light"));
checkSession();
