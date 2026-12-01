import { drawGlobe } from "./globe.js";
import { languageCatalog } from "./language-catalog.js?v=200";
import { analyticsPanel, progressPanel } from "./anki.js?v=atlas";
let anki, ankiDays=7, analyticsDays=180;
import { bindVideoLookup, youtubeVideoId } from "./youtube.js";
import { initializeAccount, sessionChanged, showAnkiSettings } from "./account.js?v=atlas";
import { renderCalendar } from "./calendar.js";
const $ = s => document.querySelector(s);
const main = $("#main"), dialog = $("#dialog"), selector = $("#languages");
const esc = v => String(v ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const icons = {
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  history:'<path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-5v6l4 2"/>',
  cards:'<path d="M4 16l-2-10 14-3 1 3"/><rect x="6" y="8" width="15" height="12" rx="2"/>',
  globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  trend:'<path d="m2 17 7-7 4 4 8-9m-6 0h6v6"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  video:'<rect x="2" y="5" width="20" height="14" rx="4"/><path d="m10 9 5 3-5 3z"/>',
  article:'<path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14"/>'
};
function icon(name){return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">'+icons[name]+'</svg>'}
document.querySelectorAll("[data-icon]").forEach(el=>el.insertAdjacentHTML("afterbegin",icon(el.dataset.icon)));
let languagePreference;
let languages=[], lang=null, activities=[], cards=[], stats, days=7, filter="all", version=0;
let statsLanguage, midnightTimer, dashboardRefreshPending=false;
const titles={dashboard:"Today",history:"History",flashcards:"Flashcards",anki:"Anki"};
const page=()=>Object.hasOwn(titles,location.hash.slice(1))?location.hash.slice(1):"dashboard";
function iso(d){return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-")}
function ankiPath(){
  const start = new Date();
  start.setHours(0,0,0,0);
  const end = new Date(start);
  end.setDate(end.getDate()+1);
  return "/anki?days=180&day_start="+start.getTime()/1000+"&day_end="+end.getTime()/1000;
}
function local(day){return new Date(day+"T12:00:00")}
function duration(m){return ((m>=60?Math.floor(m/60)+"h ":"")+(m%60||m<60?m%60+"m":"")).trimEnd()}
async function api(path,method="GET",body){
  const r=await fetch("/api/languages"+path,{method,cache:method==="GET"?"no-store":"default",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(r.status===401) sessionChanged();
  if(!r.ok){const data=await r.json();throw Error(typeof data.detail==="string"?data.detail:data.detail.map(e=>e.loc.at(-1)+" — "+e.msg).join(". "))}
  return r.status===204?null:r.json();
}
function notify(message){const n=$("#notice");n.textContent=message;n.hidden=false;clearTimeout(notify.timer);notify.timer=setTimeout(()=>n.hidden=true,4500)}
const languageName=()=>languages.find(item=>item.id===lang)?.name || "";
const atlasObserver=new ResizeObserver(entries=>{
  for(const {target, contentRect} of entries) if(contentRect.width)drawGlobe(target);
});
atlasObserver.observe(document.querySelector("#auth canvas"));
function choose(id){lang=id;localStorage.setItem(languagePreference,id);filter="all";return refresh()}
async function refresh({background=false}={}){
  const v=++version,now=new Date(),id=lang;
  dashboardRefreshPending=false;
  if(!background){
    selector.innerHTML=languages.map(l=>'<option value="'+l.id+'">'+esc(l.name)+'</option>').join("")+'<option value="add">＋ Add language</option><option value="demo">Explore demo</option>';
    if (!id) selector.insertAdjacentHTML("afterbegin", '<option disabled value="">Choose a language</option>');
    selector.value=id??"";
  }
  if(id){
    if(statsLanguage!==id)render();
    let result;
    try{
      result=await Promise.all(["/activities","/cards",ankiPath(),"/statistics?days="+days+"&today="+iso(now)].map(p=>api("/"+id+p)));
    }catch(error){
      if(v!==version)return;
      if(statsLanguage!==id)render(true);
      throw error;
    }
    if(v!==version || lang!==id)return;
    if(background && statsLanguage===id && JSON.stringify(result)===JSON.stringify([activities,cards,anki,stats]))return;
    [activities,cards,anki,stats]=result;
  }else{
    activities=[];cards=[];anki=null;stats={daily_goal_minutes:null,total:0,weekly:0,by_type:{video:0,article:0},days:Array.from({length:days},(_,i)=>{const d=new Date(now);d.setDate(d.getDate()-days+i+1);return {day:iso(d),video:0,article:0}})};
  }
  statsLanguage=id;
  const focused=document.activeElement;
  const restoreFocus=main.contains(focused);
  render();
  if(restoreFocus){
    const replacement=focused.dataset.action
      ? main.querySelector(`[data-action="${CSS.escape(focused.dataset.action)}"][data-id="${CSS.escape(focused.dataset.id ?? "")}"]`)
      : [...main.querySelectorAll(".calendar-day")].find(button=>button.title===focused.title);
    if(replacement && !dialog.open)replacement.focus({preventScroll:true});
  }
}
function refreshVisibleDashboard(){
  if(!lang || page()!=="dashboard" || document.hidden)return;
  if(dialog.open){dashboardRefreshPending=true;return}
  return refresh({background:true}).catch(error=>notify(error.message));
}
function scheduleMidnight(){
  clearTimeout(midnightTimer);
  const now=new Date(), midnight=new Date(now);
  midnight.setHours(24,0,0,0);
  midnightTimer=setTimeout(()=>{
    scheduleMidnight();
    refreshVisibleDashboard();
  },midnight-now);
}
function action(name,label,id="",cls=""){return '<button class="'+cls+'" data-action="'+name+'" data-id="'+id+'">'+label+'</button>'}
function empty(type){
  const info=!lang?["globe","Add your first language","Choose a language to start your immersion journal.","language","Add language"]:
    type==="cards"?["cards","Your deck is ready","Save a word or phrase from your immersion sessions.","card","Create flashcard"]:
    ["history","No activities yet","Log a video or article to start tracking your time.","activity","Log activity"];
  return '<div class="empty">'+icon(info[0])+'<h3>'+info[1]+'</h3><p>'+info[2]+'</p>'+action(info[3],info[4]+" →","","textbtn")+'</div>';
}
function chart(){
  const range=stats.days.length;
  const max=Math.max(30,...stats.days.map(immersionMinutes)), cap=Math.ceil(max/3)*3;
  const bars=stats.days.map((d,i)=>{
    const label=range===7?local(d.day).toLocaleDateString(undefined,{weekday:"short"}):i%5===0?local(d.day).getDate():"";
    return '<div class="column" title="'+d.day+': '+d.video+'m watching, '+d.article+'m reading"><div class="stack"><b class="video" style="height:'+100*d.video/cap+'%"></b><b class="article" style="height:'+100*d.article/cap+'%"></b></div><small>'+label+'</small></div>';
  }).join("");
  const controls=[7,30].map(value=>
    `<button data-action="range" data-id="${value}" class="${value===range ? "active" : ""}" aria-pressed="${value===range}" aria-label="${value} days">${value}D</button>`
  ).join("");
  return '<section class="panel"><div class="panelhead"><h2>Immersion trend</h2><div class="seg">'+controls+'</div></div><div class="plot"><div class="axes">'+[3,2,1,0].map(n=>'<div class="axis"><span>'+n*cap/3+'m</span></div>').join("")+'</div><div class="bars">'+bars+'</div></div><div class="legend">'+dot("video")+'Watching '+dot("article")+'Reading</div></section>';
}
const dot=kind=>'<span class="dot '+kind+'"></span>';
function mix(){
  const share=stats.total?100*stats.by_type.video/stats.total:0;
  const bg=stats.total?'conic-gradient(var(--watch) 0 '+share+'%,var(--gold) '+share+'% 100%)':'#e8ede4';
  return '<section class="panel"><h2>Activity mix</h2><div class="sub">Lifetime immersion by type</div><div class="mix"><div class="ring" style="background:'+bg+'"><div><strong>'+activities.length+'</strong><small>sessions</small></div></div><div class="mixlist">'+["video","article"].map(k=>'<div>'+dot(k)+(k==="video"?"Watching":"Reading")+'<b>'+duration(stats.by_type[k])+'</b></div>').join("")+'</div></div></section>';
}
const immersionMinutes=day=>day.video+day.article;

function todayPanel(){
  const target=stats.daily_goal_minutes;
  const minutes=immersionMinutes(stats.days.at(-1));
  const reached=target && minutes>=target;
  const percent=target ? Math.floor(100*Math.min(minutes,target)/target) : 0;
  const status=target
    ? reached ? `${icon("check")} Goal reached` : `${duration(target-minutes)} remaining`
    : "Time logged today";
  const ring=target
    ? `<div class="goal-ring" style="--goal-progress:${percent}%" role="progressbar"
            aria-label="Daily immersion goal" aria-valuemin="0" aria-valuemax="${target}"
            aria-valuenow="${Math.min(minutes,target)}" aria-valuetext="${minutes} of ${target} minutes logged">
         <span aria-hidden="true">${percent}<small>%</small></span>
       </div>`
    : "";
  return `<section class="today-panel${reached ? " goal-reached" : ""}" aria-labelledby="today-title">
    <div class="today-details">
      <p class="hero-label">Daily immersion</p><h2 id="today-title">${esc(languageName())}</h2>
      <p class="today-value"><strong>${duration(minutes)}</strong>${target ? `<span> / ${duration(target)} goal</span>` : ""}</p>
      <p class="today-status">${status} ${action("daily-goal",target ? "Edit goal" : "Set goal",lang,"edit-target")}</p>
      <div class="hero-actions">${action(reached && cards.length ? "practice" : "activity",reached && cards.length ? "Practice flashcards" : "Log activity","","goal-action")}${reached && cards.length ? action("activity","Log activity","","hero-link") : ""}</div>
    </div>
    <canvas class="atlas-globe" aria-hidden="true"></canvas>${ring}
  </section>`;
}

function goalWeek(){
  const target=stats.daily_goal_minutes;
  const week=stats.days.slice(-7);
  const scale=Math.max(1,target ?? 0,...week.map(immersionMinutes));
  const met=target ? week.filter(day=>immersionMinutes(day)>=target).length : 0;
  const entries=week.map((day,index)=>{
    const minutes=immersionMinutes(day);
    const isToday=index===week.length-1;
    const reached=target && minutes>=target;
    const date=local(day.day);
    return `<li class="goal-day${reached ? " goal-day-met" : ""}"${isToday ? ' aria-current="date"' : ""}>
      <span class="goal-day-total"><span aria-hidden="true">${duration(minutes)}</span><span class="sr-only">${minutes} minutes</span></span>
      <div class="goal-day-track" aria-hidden="true"><div class="goal-day-fill" style="--day-height:${100*minutes/scale}%"></div></div>
      <time datetime="${day.day}"><span aria-hidden="true">${date.toLocaleDateString(undefined,{weekday:"short"})}</span><span class="sr-only">${date.toLocaleDateString(undefined,{dateStyle:"full"})}</span></time>
      ${target ? `<span class="goal-day-status" aria-hidden="true">${reached ? icon("check") : ""}</span><span class="sr-only">${reached ? "Goal met" : "Below goal"}</span>` : ""}
    </li>`;
  }).join("");
  return `<section class="panel goal-week" aria-labelledby="goal-week-title">
    <div class="panelhead"><div><h2 id="goal-week-title">Last 7 days</h2><p class="sub">${target ? "Against your current goal" : "Daily immersion time"}</p></div>
    ${target ? `<p class="week-result"><strong>${met}/7</strong> days met</p>` : ""}</div>
    <ol class="goal-days">${entries}</ol>
  </section>`;
}

function summaryCards(){
  return `<dl class="immersion-summary" aria-label="Immersion totals">
    <div class="panel">${icon("history")}<dt>Lifetime immersion</dt><dd>${duration(stats.total)}</dd></div>
    <div class="panel">${icon("trend")}<dt>Immersion this past week</dt><dd>${duration(stats.weekly)}</dd></div>
  </dl>`;
}
function link(url,label){return url?'<a href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+label+'</a>':label}
function activityThumbnail(activity){
  const videoId = activity.kind === "video" && youtubeVideoId(activity.url);
  if (!videoId) {
    const style = activity.kind === "article" ? "badge read" : "badge";
    return '<span class="'+style+'">'+icon(activity.kind)+'</span>';
  }
  return `<button class="video-thumb" type="button" data-action="preview" data-id="${activity.id}"
            aria-label="Preview video: ${esc(activity.title)}">
            <img src="https://i.ytimg.com/vi/${videoId}/mqdefault.jpg" loading="lazy" alt="">
            <span aria-hidden="true">▶</span>
          </button>`;
}

function previewVideo(activity){
  const videoId = activity && youtubeVideoId(activity.url);
  if (!videoId) return;
  openDialog(esc(activity.title), `
    <iframe class="video-player" title="${esc(activity.title)}"
            src="https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1"
            allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen
            referrerpolicy="strict-origin-when-cross-origin"></iframe>
    <div class="foot">${link(activity.url, "Watch on YouTube ↗")}<button data-close autofocus>Close</button></div>`);
  // Removing the iframe also stops playback when the dialog closes via Escape.
  const player = dialog.querySelector(".video-player");
  dialog.addEventListener("close", () => player.remove(), {once:true});
}
function rows(items,full){
  if(!activities.length)return empty("activities");
  if(!items.length)return '<p class="empty">No sessions match this filter.</p>';
  const row=a=>'<div class="entry">'+activityThumbnail(a)+'<div class="entry-text"><b>'+link(a.url,esc(a.title))+'</b><div class="sub">'+(a.kind==="article"?"Article":"YouTube video")+' · '+esc(local(a.day).toLocaleDateString())+'</div></div><b>'+duration(a.minutes)+'</b>'+(full?'<div class="row-actions">'+action("from","Create card",a.id)+action("activity","Edit",a.id)+action("del-activities","Delete",a.id)+'</div>':'')+'</div>';
  if(!full)return items.map(row).join("");
  const groups=new Map();
  for(const item of items){
    if(!groups.has(item.day))groups.set(item.day,[]);
    groups.get(item.day).push(item);
  }
  return [...groups].map(([day,entries])=>'<section class="history-day"><h3>'+local(day).toLocaleDateString(undefined,{dateStyle:"full"})+'</h3>'+entries.map(row).join("")+'</section>').join("");
}
function render(loadFailed=false){
  const p=page();$("#crumb").textContent=titles[p];document.title=titles[p]+" · Polyglotta";
  document.querySelectorAll("nav a").forEach(a=>{if(a.hash==="#"+p)a.setAttribute("aria-current","page");else a.removeAttribute("aria-current")});
  const h='<div class="heading"><h1>'+titles[p]+'</h1>';
  const accents=["#2746c7","#a84229","#7350ad","#09715d","#ac345f"];
  document.documentElement.style.setProperty("--language",accents[(lang || 1)%accents.length]);
  atlasObserver.disconnect();
  if(lang && statsLanguage!==lang){
    main.innerHTML=h+'</div><section class="panel">'+(loadFailed
      ? '<p>Could not load this language.</p>'+action("retry","Retry","","textbtn")
      : '<p role="status">Loading language…</p>')+'</section>';
    return;
  }
  if(p==="dashboard"){
    if(!lang){
      main.innerHTML='<section class="welcome"><canvas class="atlas-globe" aria-hidden="true"></canvas><div><h1>Add your first language</h1><p>Start a journal for the language you’re learning.</p><div class="inline">'+action("language","Add language","","goal-action")+action("demo","Explore demo","","hero-link")+'</div></div></section>';
      atlasObserver.observe(main.querySelector("canvas"));
      return;
    }
    const day=stats.days.at(-1).day;
    const headingAction=`<time class="date" datetime="${day}">${local(day).toLocaleDateString(undefined,{dateStyle:"medium"})}</time>`;
    main.innerHTML=`${h}${headingAction}</div><div class="dashboard">
      <div class="goal-overview">${todayPanel()}${goalWeek()}</div>
      <section class="panel recent-activity"><div class="panelhead"><h2>Recent activity</h2><a href="#history" class="textbtn">View history</a></div>${rows(activities.slice(0,4),false)}</section>
      ${summaryCards()}
      <div class="panels dashboard-analytics">${chart()}${mix()}</div>
      <section class="panel calendar-panel"></section>
      ${lang ? progressPanel(anki,esc,action,ankiDays) : ""}
    </div>`;
    atlasObserver.observe(main.querySelector("canvas"));
    renderCalendar($(".calendar-panel"),activities,day);
  }else if(p==="anki"){
    main.innerHTML=h+(anki?.linked?action("anki-decks","Manage mapped decks","","primary"):"")+'</div>'+(lang ? analyticsPanel(anki,esc,action,analyticsDays) : empty("language"));
  }else if(p==="history"){
    main.innerHTML=h+action("activity","Log activity","","primary")+'</div><section class="panel"><div class="filters"><label>Show <select id="filter"><option value="all">All activities</option><option value="video">YouTube videos</option><option value="article">Articles</option></select></label></div>'+rows(activities.filter(a=>filter==="all"||a.kind===filter),true)+'</section>';
    $("#filter").value=filter;
  }else{
    const count=Math.min(5,cards.length);
    const practiceBanner=cards.length ? `<section class="practice-banner"><div><h2>Quick practice</h2><p>Recall a few phrases from your ${esc(languageName())} journal.</p></div><div class="inline">${action("practice","Practice "+count+(count===1?" card":" cards"),"","primary")}${action("practice-all","Full deck")}</div></section>` : "";
    main.innerHTML=h+action("card","Add card")+'</div>'+practiceBanner+'<section class="panel"><h2>Your phrases</h2>'+(cards.length?cards.map(c=>'<div class="entry"><div class="entry-text"><b>'+esc(c.front)+'</b><div>'+esc(c.back)+'</div>'+link(c.url,"Source ↗")+'</div><div class="row-actions">'+(action("send-anki",anki?.exports?.[c.id] || "Send to Anki",c.id))+action("card","Edit",c.id)+action("del-cards","Delete",c.id)+'</div></div>').join(""):empty("cards"))+'</section>';
  }
}
function openDialog(title,content){
  $("#dialogBody").innerHTML='<h2 id="modalTitle">'+title+'</h2>'+content;
  dialog.setAttribute("aria-labelledby","modalTitle");
  if(!dialog.open)dialog.showModal();
}
function form(title,fields,submitLabel,save,secondaryAction=""){
  openDialog(title,'<form>'+fields+'<p class="error" role="alert"></p><div class="foot"><button type="button" data-close>Cancel</button><button type="submit" class="primary">'+submitLabel+'</button></div>'+secondaryAction+'</form>');
  const f=dialog.querySelector("form");
  f.onsubmit=async e=>{
    e.preventDefault();
    if(f.dataset.busy)return;
    f.dataset.busy="1";
    const submitButtons=f.querySelectorAll('[type="submit"]');
    submitButtons.forEach(button=>button.disabled=true);
    f.querySelector(".error").textContent="";
    try{
      const after=await save(Object.fromEntries(new FormData(f)),e.submitter);
      if(f.isConnected)dialog.close();
      await refresh();
      if(typeof after==="function")await after();
    }catch(err){if(dialog.open && f.isConnected)f.querySelector(".error").textContent=err.message;else notify(err.message)}
    finally{delete f.dataset.busy;submitButtons.forEach(button=>button.disabled=false)}
  };
}
function field(label,name,value="",type="text",attrs="required maxlength=300"){
  return '<label>'+label+'<input name="'+name+'" type="'+type+'" value="'+esc(value)+'" '+attrs+'></label>';
}
function languageForm(after, manual=false, query=""){
  selector.value=lang??"";
  const fields = manual
    ? field("Language name", "name", query, "text", 'required maxlength="80"') +
      '<button type="button" data-mode>Back to search</button>'
    : '<label>Search languages<input type="search" autocomplete="off" maxlength="80"></label>' +
      '<label>Languages<select name="name" required size="6"></select></label>' +
      '<small role="status"></small><button type="button" data-mode>Add manually</button>';
  form("Add a language",fields,"Add language",async data=>{
    const l=await api("","POST",data);languages.push(l);lang=l.id;localStorage.setItem(languagePreference,lang);filter="all";return after;
  });
  const input = dialog.querySelector("input");
  input.value = query;
  input.focus();
  dialog.querySelector("[data-mode]").onclick = () => languageForm(after, !manual, input.value);
  if (manual) return;

  const list = dialog.querySelector('select[name="name"]');
  const status = dialog.querySelector('[role="status"]');
  const normalize = value => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  function filterLanguages() {
    const term = normalize(input.value);
    const matches = languageCatalog.filter(name => normalize(name).includes(term));
    list.replaceChildren(...matches.map(name => new Option(name, name)));
    list.selectedIndex = matches.length === 1 ? 0 : -1;
    status.textContent = matches.length ? "" : "No matching languages.";
  }
  input.oninput = filterLanguages;
  input.onkeydown = event => {
    if (event.key === "ArrowDown" && list.length) {
      event.preventDefault();
      list.selectedIndex = 0;
      list.focus();
    }
  };
  filterLanguages();
}
function activityForm(a={}){
  const path="/"+lang+"/activities"+(a.id?"/"+a.id:"");
  form(a.id?"Edit activity":"Log activity",
    '<label>Activity type<select name="kind"><option value="video">YouTube video</option><option value="article" '+(a.kind==="article"?"selected":"")+'>Article</option></select></label>'+
    field("Source URL (optional)","url",a.url,"url",'placeholder="https://"')+
    '<small data-video-status role="status"></small>'+
    field("Title","title",a.title)+field("Session date","day",a.day??iso(new Date()),"date","required")+
    field("Time spent (minutes)","minutes",a.minutes,"number","required min=1 max=1440 step=1"),
    "Save activity",data=>api(path,a.id?"PUT":"POST",{...data,url:data.url||null,minutes:Number(data.minutes)}));
  bindVideoLookup(dialog.querySelector("form"));
}
function dailyGoalForm(id){
  const goal=stats.daily_goal_minutes;
  const presets=[15,30,60].map(minutes=>
    `<button type="button" data-goal-preset="${minutes}" aria-pressed="false">${minutes} min</button>`
  ).join("");
  const fields=`<fieldset class="goal-presets"><legend>Quick picks</legend>${presets}</fieldset>`+
    field("Daily target (minutes)","minutes",goal ?? "","number",'required min="1" max="1440" step="1" autofocus');
  const remove=goal
    ? '<div class="goal-remove"><button type="submit" name="remove" class="textbtn" formnovalidate>Remove goal</button></div>'
    : "";
  form(goal ? "Edit daily goal" : "Set daily goal",fields,"Save goal",async (data,submitter)=>{
    await api("/"+id+"/goal","PUT",{daily_goal_minutes:submitter?.name==="remove" ? null : Number(data.minutes)});
    return ()=>{
      if(lang===id && !dialog.open)main.querySelector('[data-action="daily-goal"]')?.focus({preventScroll:true});
    };
  },remove);
  const input=dialog.querySelector('[name="minutes"]');
  const buttons=dialog.querySelectorAll("[data-goal-preset]");
  function updatePresets(){
    buttons.forEach(button=>button.setAttribute("aria-pressed",input.valueAsNumber===Number(button.dataset.goalPreset)));
  }
  buttons.forEach(button=>button.onclick=()=>{
    input.value=button.dataset.goalPreset;
    updatePresets();
  });
  input.oninput=updatePresets;
  updatePresets();
}
function cardForm(c={}){
  const path="/"+lang+"/cards"+(c.id?"/"+c.id:"");
  form(c.id?"Edit flashcard":"Create flashcard",["front","back"].map(k=>'<label>'+k[0].toUpperCase()+k.slice(1)+'<textarea required maxlength="4000" rows="2" name="'+k+'">'+esc(c[k])+'</textarea></label>').join("")+field("Source URL (optional)","url",c.url,"url",'placeholder="https://"'),"Save card",data=>api(path,c.id?"PUT":"POST",{...data,url:data.url||null}));
}
function practice(deck, limit, index=0, revealed=false){
  const end=Math.min(deck.length,limit);
  const card=deck[index];
  openDialog("Practice",`<p class="sub">${esc(languageName())} · Card ${index+1} of ${end}</p>
    <progress value="${index}" max="${end}" aria-label="Practice progress"></progress>
    <div class="practice"><small>${revealed?"Answer":"Prompt"}</small>${esc(revealed?card.back:card.front)}</div>
    ${revealed?link(card.url,"Open source"):""}
    <div class="foot"><button data-close>Close</button><button id="advance" class="primary">${!revealed?"Reveal answer":index+1===end?"Finish":"Next card"}</button></div>`);
  $("#advance").focus();
  $("#advance").onclick=()=>{
    if(!revealed)return practice(deck,end,index,true);
    if(index+1<end)return practice(deck,end,index+1);
    openDialog("Practice complete",`<p class="practice-result">You practiced ${end} ${end===1?"card":"cards"} in ${esc(languageName())}.</p>
      <div class="foot">${end<deck.length?'<button id="continue-practice">Practice more</button>':""}<button class="primary" data-close>Done</button></div>`);
    dialog.querySelector("[data-close]").focus();
    if(end<deck.length)$("#continue-practice").onclick=()=>practice(deck.slice(end),5);
  };
}
async function loadDemo(){
  const demo = await api("/demo?today="+iso(new Date()), "POST");
  languages = await api("");
  await choose(demo.language_id);
}
function deckMapping(resume){
  const language=lang;
  const decks=[...anki.decks].sort((a,b)=>a.name.localeCompare(b.name));
  const selected=new Set(decks.filter(deck=>anki.roots[deck.id]===language).map(deck=>deck.id));
  const elsewhere=decks.filter(deck=>anki.roots[deck.id] && anki.roots[deck.id]!==language);
  const descends=(child,parent)=>child.name.startsWith(parent.name+"::");
  const fields=`<p class="sub">${esc(languageName())} · Selecting a deck includes its subdecks.</p>
    <label>Find a deck<input type="search" name="search" placeholder="Search deck names"></label>
    <p class="mapping-count" role="status"></p><div class="deck-tree"></div>`;
  form("Manage mapped decks",fields,"Save mapping",async()=>{
    if(resume && !selected.size)throw Error("Select a deck to send this phrase.");
    await api("/"+language+"/anki/decks","PUT",{decks:[...selected]});
    return resume;
  });
  const search=dialog.querySelector('[name="search"]');
  const tree=dialog.querySelector(".deck-tree");
  function update(){
    const term=search.value.trim().toLocaleLowerCase();
    const roots=decks.filter(deck=>selected.has(deck.id));
    let included=0;
    tree.innerHTML=decks.map(deck=>{
      const inherited=roots.find(parent=>descends(deck,parent));
      const conflict=elsewhere.find(other=>other.id===deck.id || descends(deck,other) || descends(other,deck));
      if(inherited || selected.has(deck.id))included++;
      if(!deck.name.toLocaleLowerCase().includes(term))return "";
      const parts=deck.name.split("::");
      const note=conflict?"Mapped to "+(languages.find(item=>item.id===anki.roots[conflict.id])?.name || "another language")
        : inherited?"Included by "+inherited.name : parts.slice(0,-1).join(" / ");
      return `<label class="deck-choice" style="--depth:${Math.min(3,parts.length-1)}">
        <input type="checkbox" value="${deck.id}" ${selected.has(deck.id)||inherited?"checked":""} ${conflict||inherited?"disabled":""}>
        <span>${esc(parts.at(-1))}${note?`<small>${esc(note)}</small>`:""}</span></label>`;
    }).join("") || `<p class="sub">${decks.length?"No matching decks.":"Sync your Anki collection, then reopen mapping to see its decks."}</p>`;
    dialog.querySelector(".mapping-count").textContent=included+" of "+decks.length+" decks included";
  }
  tree.onchange=event=>{
    const input=event.target;
    const id=Number(input.value);
    if(input.checked)selected.add(id);else selected.delete(id);
    update();
    tree.querySelector(`[value="${id}"]`)?.focus();
  };
  search.oninput=update;
  update();
}
async function handle(actionName,id){
  if(actionName==="anki-connect")return showAnkiSettings();
  if(actionName==="anki-decks")return deckMapping();
  if(actionName==="send-anki"){
    const language=lang;
    const resume=()=>{if(language===lang && cards.some(card=>card.id===id))return handle("send-anki",id)};
    if(!anki?.linked)return showAnkiSettings(async()=>{
      await refresh();
      if(!anki?.linked)throw Error("Anki is still connecting. Try again after sync.");
      dialog.close();
      await resume();
    });
    if(anki.exports[id]==="Sent")return notify("Already sent. Sync Anki to receive this card.");
    if(anki.exports[id]==="Queued"){await refresh();return notify(anki.exports[id] || "Refresh the deck to see its status.")}
    if(!anki.mapped.length)return deckMapping(resume);
    const send=deck=>api("/"+lang+"/cards/"+id+"/anki","POST",{deck});
    if(anki.mapped.length===1){await send(anki.mapped[0]);return refresh()}
    const options=anki.decks.filter(d=>anki.mapped.includes(d.id)).map(d=>'<option value="'+d.id+'">'+esc(d.name)+'</option>').join("");
    return form("Send to Anki",'<label>Destination deck<select name="deck">'+options+'</select></label>',"Send",data=>send(Number(data.deck)));
  }
  if(actionName==="demo")return loadDemo();
  if(actionName==="language")return languageForm();
  if(actionName==="retry")return refresh();
  if(actionName==="daily-goal"){
    if(id===lang && id===statsLanguage)return dailyGoalForm(id);
    return;
  }
  if(actionName==="range"){
    days=id;
    await refresh();
    main.querySelector('[data-action="range"].active')?.focus({preventScroll:true});
    return;
  }
  if(actionName==="anki-range"){
    if(page()==="anki") analyticsDays=id;
    else ankiDays=id;
    render();
    main.querySelector('[data-action="anki-range"].active')?.focus({preventScroll:true});
    return;
  }
  if(!lang)return languageForm(()=>handle(actionName,id));
  const a=activities.find(v=>v.id===id),c=cards.find(v=>v.id===id);
  if(actionName==="preview")return previewVideo(a);
  if(actionName==="activity")return activityForm(a);
  if(actionName==="card")return cardForm(c);
  if(actionName==="from")return cardForm({url:a.url});
  if(actionName==="practice-all")return practice([...cards],cards.length);
  if(actionName==="practice"){
    const shuffled=[...cards];
    for(let i=shuffled.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [shuffled[i],shuffled[j]]=[shuffled[j],shuffled[i]];
    }
    return practice(shuffled,5);
  }
  if(actionName.startsWith("del-")){
    const collection=actionName.slice(4);
    const item=collection==="cards"?c.front:a.title;
    form("Delete "+(collection==="cards"?"card":"activity")+"?",'<p>'+esc(item)+'</p>',"Delete",()=>api("/"+lang+"/"+collection+"/"+id,"DELETE"));
  }
}
main.onclick=e=>{const b=e.target.closest("[data-action]");if(b)Promise.resolve(handle(b.dataset.action,Number(b.dataset.id))).catch(err=>notify(err.message))};
main.onchange=e=>{if(e.target.id==="filter"){filter=e.target.value;render()}};
dialog.addEventListener("anki-connected", async () => {
  const fromDashboard = document.activeElement?.dataset.action === "anki-connect";
  try {
    await refresh();
    if (fromDashboard) $("#account").focus();
  } catch (error) { notify(error.message); }
});
dialog.onclick=e=>{if(e.target.closest("[data-close]"))dialog.close()};
dialog.addEventListener("close",()=>{
  if(dashboardRefreshPending)refreshVisibleDashboard();
});
selector.onchange=()=>{
  if(selector.value==="add")return languageForm();
  if(selector.value==="demo"){
    selector.value=lang??"";
    return loadDemo().catch(err=>notify(err.message));
  }
  choose(Number(selector.value)).catch(err=>notify(err.message));
};
dialog.addEventListener("goal-settings",()=>{if(lang && statsLanguage===lang)dailyGoalForm(lang)});
window.addEventListener("hashchange",()=>{
  if(!stats)return;
  render();
  refreshVisibleDashboard();
});
document.addEventListener("visibilitychange",()=>{
  if(!document.hidden && stats){
    scheduleMidnight();
    refreshVisibleDashboard();
  }
});
async function init(){
  const account = await initializeAccount();
  if (!account) return;
  languagePreference = "polyglotta.language." + account.id;
  languages=await api("");
  const previous=Number(localStorage.getItem(languagePreference));
  lang=languages.find(l=>l.id===previous)?.id??languages[0]?.id??null;
  await refresh().catch(error=>notify(error.message));
  scheduleMidnight();
}
init().catch(err=>{main.textContent="Could not load the workspace. "+err.message});


// Refresh visible Anki data while the learner is studying on another device.
let updatingAnki = false;
async function refreshAnki() {
  if (document.hidden || dialog.open || !lang || statsLanguage!==lang || !anki?.linked || updatingAnki) return;
  const current = version;
  updatingAnki = true;
  try {
    const updated = await api("/"+lang+ankiPath());
    if (version !== current || dialog.open) return;
    if (JSON.stringify(anki) === JSON.stringify(updated)) return;
    anki = updated;
    if (page()==="anki") { render(); return; }
    const panel = $(".anki");
    if (panel) panel.outerHTML = progressPanel(anki,esc,action,ankiDays);
    main.querySelectorAll('[data-action="send-anki"]').forEach(button => {
      button.textContent = anki.exports?.[button.dataset.id] || "Send to Anki";
    });
  } catch (error) {
    notify(error.message);
  } finally {
    updatingAnki = false;
  }
}
setInterval(refreshAnki, 10000);
document.addEventListener("visibilitychange", refreshAnki);
