const $=s=>document.querySelector(s);
const state={items:[],settings:{tmdbKey:"",geminiKey:"",mdblistKey:"",mdblistCache:{},ghToken:"",gistId:""},syncTimer:null,syncPromise:null,syncAgain:false,searchResults:[],recommendations:[],hiddenRecommendations:[],recView:"recommendations",recFilter:"all",hiddenRecFilter:"all",activeCollection:"",selectedCalendarDate:"",newEpisodes:[],notificationBaseline:{},genres:{movie:{},tv:{}},genreList:[]};

const SUPABASE_URL="https://wobbmuvkvqxvcxkkxgpj.supabase.co";
const SUPABASE_PUBLISHABLE_KEY="sb_publishable_LVEoiB3lHR-q5uDY474Qew_KnGX2AwE";
let supabaseClient=null,supabaseSession=null,supabaseSyncPromise=null;
function updateAuthButton(){
 const b=$("#authBtn");if(!b)return;
 if(supabaseSession?.user){b.textContent="✓ "+(supabaseSession.user.email||"Google");b.title="Натисни, щоб вийти";b.classList.add("authenticated")}
 else{b.textContent="Увійти через Google";b.title="Синхронізувати CineMate через Google";b.classList.remove("authenticated")}
}
async function loadSupabaseData(){
 if(!supabaseClient||!supabaseSession?.user)return;
 const userId=supabaseSession.user.id;
 try{
  const {data,error}=await supabaseClient.from("cinemate_data").select("data,updated_at").eq("user_id",userId).maybeSingle();
  if(error)throw error;
  if(data?.data){
   if(localStorage.getItem("cinemate-local-dirty")){
    await syncSupabaseData();
   }else{
    const remote=data.data;
    if(Array.isArray(remote.items)){
     state.items=remote.items.map(i=>({...i,status:i.status||"watchlist",lastSeason:Number(i.lastSeason||0),lastEpisode:Number(i.lastEpisode||0),seasonStats:Array.isArray(i.seasonStats)?i.seasonStats:[],collections:Array.isArray(i.collections)?i.collections:[],priority:Number(i.priority||3)}));
     localStorage.setItem("cinemate-data",JSON.stringify(state.items));
    }
    if(remote.settings&&typeof remote.settings==="object"){
     state.settings={...state.settings,...remote.settings};
     localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));
    }
    if(remote.moodAnalyses)window.CineMateMood?.importCache?.(remote.moodAnalyses);
    localStorage.removeItem("cinemate-local-dirty");
    localStorage.setItem("cinemate-last-sync",data.updated_at||new Date().toISOString());
    render();renderCollections();renderCalendar();
    toast("Особисті дані завантажено з хмари");
   }
  }else{
   // First Google sign-in: preserve the existing Gist as the migration source when configured.
   if(state.settings.ghToken&&state.settings.gistId)await pullCloud();
   if(await syncSupabaseData())toast("Початкові дані перенесено до особистої хмари");
  }
 }catch(e){toast("Помилка Supabase: "+(e.message||"не вдалося завантажити дані"))}
}
async function syncSupabaseData(){
 if(!supabaseClient||!supabaseSession?.user)return;
 if(supabaseSyncPromise)return supabaseSyncPromise;
 supabaseSyncPromise=(async()=>{
  const dirtyAtStart=localStorage.getItem("cinemate-local-dirty");
  const payload={version:1,updatedAt:new Date().toISOString(),items:state.items,settings:state.settings,moodAnalyses:window.CineMateMood?.exportCache?.()||{}};
  const {error}=await supabaseClient.from("cinemate_data").upsert({user_id:supabaseSession.user.id,data:payload,updated_at:new Date().toISOString()},{onConflict:"user_id"});
  if(error)throw error;
  if(dirtyAtStart&&localStorage.getItem("cinemate-local-dirty")===dirtyAtStart)localStorage.removeItem("cinemate-local-dirty");
  localStorage.setItem("cinemate-last-sync",new Date().toISOString());
  toast("Синхронізовано з особистою хмарою");
 })();
 try{await supabaseSyncPromise;return true}catch(e){toast("Помилка хмарної синхронізації: "+(e.message||"невідома помилка"));return false}
 finally{supabaseSyncPromise=null}
}
async function initSupabase(){
 if(!window.supabase?.createClient){toast("Не завантажилась бібліотека авторизації Supabase");return}
 supabaseClient=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
 const {data,error}=await supabaseClient.auth.getSession();
 if(error)throw error;
 supabaseSession=data.session;
 updateAuthButton();
 supabaseClient.auth.onAuthStateChange((event,session)=>{
  supabaseSession=session;updateAuthButton();
  if(event==="SIGNED_IN")setTimeout(()=>loadSupabaseData(),0);
 });
 if(supabaseSession)await loadSupabaseData();
}
$("#authBtn")?.addEventListener("click",async()=>{
 if(!supabaseClient){toast("Supabase ще не ініціалізовано");return}
 if(supabaseSession){
  if(!confirm("Вийти з Google-акаунта?"))return;
  const {error}=await supabaseClient.auth.signOut();
  if(error)toast("Не вдалося вийти: "+error.message);
  else{supabaseSession=null;updateAuthButton();toast("Вихід виконано")}
 }else{
  const {error}=await supabaseClient.auth.signInWithOAuth({provider:"google",options:{redirectTo:window.location.origin+window.location.pathname}});
  if(error)toast("Не вдалося увійти: "+error.message);
 }
});

const API="https://api.themoviedb.org/3",IMG="https://image.tmdb.org/t/p/w500",BACK="https://image.tmdb.org/t/p/w780";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const titleOf=x=>x.title||x.name||"Без назви",yearOf=x=>(x.release_date||x.first_air_date||"").slice(0,4),typeOf=x=>x.media_type||x.type||"movie",typeName=t=>t==="tv"?"Серіал":"Фільм";
const personalStatus={watched:"Переглянуто",watching:"Дивлюсь зараз",dropped:"Перестав дивитись",watchlist:"У планах"};
const tvStatus=s=>({"Ended":"Завершений","Returning Series":"Триває","In Production":"Триває","Canceled":"Скасований","Cancelled":"Скасований","Planned":"Ще не вийшов"}[s]||s||"Невідомо");
const tvStatusBadge=s=>({"Ended":"Завершений","Returning Series":"Триває","In Production":"Триває","Canceled":"Скасований","Cancelled":"Скасований"}[s]||"");
const tvStatusClass=s=>s==="Ended"?"ended":s==="Canceled"||s==="Cancelled"?"canceled":"ongoing";
const toast=m=>{const t=$("#toast");t.textContent=m;t.classList.add("show");clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.remove("show"),2800)};
async function tmdb(path){if(!state.settings.tmdbKey)throw Error("Додай TMDB API Key у налаштуваннях");const sep=path.includes("?")?"&":"?";const r=await fetch(API+path+sep+"api_key="+encodeURIComponent(state.settings.tmdbKey)+"&language=uk-UA");if(!r.ok)throw Error("TMDB: "+r.status);return r.json()}
async function loadLocal(){try{state.items=JSON.parse(localStorage.getItem("cinemate-data")||"[]")}catch{state.items=[]}state.items=state.items.map(i=>({...i,status:i.status||"watchlist",lastSeason:Number(i.lastSeason||0),lastEpisode:Number(i.lastEpisode||0),seasonStats:Array.isArray(i.seasonStats)?i.seasonStats:[],collections:Array.isArray(i.collections)?i.collections:[],priority:Number(i.priority||3)}));try{state.settings=Object.assign(state.settings,JSON.parse(localStorage.getItem("cinemate-settings")||"{}"))}catch{}migrateRecommendationPreferences()}
function migrateRecommendationPreferences(){const legacy=state.settings.recommendationFeedback||{},dismissed=new Set(state.settings.dismissedRecommendations||[]);for(const [key,value] of Object.entries(legacy))if(value==="disliked")dismissed.add(key);const next=[...dismissed];const changed=Object.keys(legacy).length>0||JSON.stringify(next)!==JSON.stringify(state.settings.dismissedRecommendations||[]);state.settings.dismissedRecommendations=next;delete state.settings.recommendationFeedback;if(changed){localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync()}}
function saveLocal(){const snapshot=JSON.stringify(state.items);try{localStorage.setItem("cinemate-data",snapshot);if(localStorage.getItem("cinemate-data")!==snapshot)throw Error("Перевірка локального запису не пройдена");localStorage.setItem("cinemate-local-dirty",`${Date.now()}-${Math.random().toString(36).slice(2)}`)}catch(e){toast("Не вдалося зберегти локально: "+e.message);return false}render();renderCollections();renderCalendar();scheduleSync();return true}
function tvProgress(it){const stats=(it.seasonStats||[]).filter(s=>Number(s.season)>0).sort((a,b)=>a.season-b.season);let watched=0,completed=0;for(const s of stats){const season=Number(s.season),total=Number(s.total||0),releasedInSeason=Number(s.released??total);if(season<Number(it.lastSeason||0)){watched+=releasedInSeason;if(total>0&&releasedInSeason===total)completed++;}else if(season===Number(it.lastSeason||0)){const current=Math.min(releasedInSeason,Math.max(0,Number(it.lastEpisode||0)));watched+=current;if(total>0&&releasedInSeason===total&&current>=total)completed++;break;}else break;}const released=stats.reduce((n,s)=>n+Number(s.released||0),0);if(!Number(it.lastSeason||0)&&Number(it.watchedEpisodes||0)>0){watched=Number(it.watchedEpisodes);completed=Number(it.watchedSeasons||it.completedSeasons||0)}return {watched,completed,released,unwatched:Math.max(0,released-watched),hasData:stats.length>0}}
function getNewEpisodeCount(it){return tvProgress(it).unwatched}
function episodeCountLabel(n){const v=Math.abs(Number(n)||0),m10=v%10,m100=v%100;const word=m10===1&&m100!==11?"серія":m10>=2&&m10<=4&&!(m100>=12&&m100<=14)?"серії":"серій";return `${v} ${word} до перегляду`}
function formatDate(s){return s?new Date(s+"T00:00:00").toLocaleDateString("uk-UA",{day:"numeric",month:"short",year:"numeric"}):"Дата невідома"}
async function refreshTvMeta(it){const d=await tmdb(`/tv/${it.id}`);Object.assign(it,{number_of_seasons:d.number_of_seasons||0,number_of_episodes:d.number_of_episodes||0,showStatus:d.status||"",genre_ids:(d.genres||[]).map(g=>g.id)});const today=new Date().toISOString().slice(0,10),stats=[];for(let season=1;season<=Number(d.number_of_seasons||0);season++){try{const sd=await tmdb(`/tv/${it.id}/season/${season}`),eps=sd.episodes||[];stats.push({season,total:eps.length,released:eps.filter(e=>e.air_date&&e.air_date<=today).length,episodes:eps.map(e=>({episode_number:e.episode_number,air_date:e.air_date||"",name:e.name||""}))});}catch{}}it.seasonStats=stats;const fromDetails=d.next_episode_to_air?.air_date?{season:d.next_episode_to_air.season_number,episode:d.next_episode_to_air.episode_number,air_date:d.next_episode_to_air.air_date,name:d.next_episode_to_air.name||""}:null;const fromSeason=stats.flatMap(s=>(s.episodes||[]).filter(e=>e.air_date&&e.air_date>=today).map(e=>({season:s.season,episode:e.episode_number,air_date:e.air_date,name:e.name||""}))).sort((a,b)=>a.air_date.localeCompare(b.air_date)||a.season-b.season||a.episode-b.episode)[0]||null;it.nextEpisode=fromDetails||fromSeason;it.progressCheckedAt=today;return it}
async function loadMissingTvStatuses(){if(!state.settings.tmdbKey)return;const today=new Date().toISOString().slice(0,10);const missing=state.items.filter(i=>i.type==="tv"&&(!i.showStatus||!Array.isArray(i.seasonStats)||!i.seasonStats.length||!i.seasonStats.some(s=>Array.isArray(s.episodes))||i.progressCheckedAt!==today));for(let i=0;i<missing.length;i+=2){await Promise.all(missing.slice(i,i+2).map(async it=>{try{await refreshTvMeta(it)}catch{}}));}localStorage.setItem("cinemate-data",JSON.stringify(state.items));render()}
async function checkNewEpisodes(showToast=true){if(!state.settings.tmdbKey)return;const tv=state.items.filter(i=>i.type==="tv");for(let i=0;i<tv.length;i+=2)await Promise.all(tv.slice(i,i+2).map(async it=>{try{await refreshTvMeta(it)}catch{}}));const current=tv.map(it=>({...it,newCount:getNewEpisodeCount(it)})).filter(it=>it.newCount>0).sort((a,b)=>b.newCount-a.newCount);state.newEpisodes=current;localStorage.setItem("cinemate-data",JSON.stringify(state.items));renderNewEpisodes();render();const hadBaseline=localStorage.getItem("cinemate-episode-counts")!==null,old=JSON.parse(localStorage.getItem("cinemate-episode-counts")||"{}");let fresh=0;if(hadBaseline)for(const it of current){if(it.newCount>(Number(old[it.id])||0))fresh+=it.newCount-(Number(old[it.id])||0)}const next=Object.fromEntries(tv.map(it=>[it.id,getNewEpisodeCount(it)]));localStorage.setItem("cinemate-episode-counts",JSON.stringify(next));if(fresh>0){toast(`Є ${fresh} нових серій у твоїй бібліотеці`);if("Notification" in window&&Notification.permission==="granted")new Notification("CineMate · Нові серії",{body:`Доступно ${fresh} нових серій у твоїх серіалах.`})}else if(showToast)toast("Перевірку нових серій завершено")}
function renderNewEpisodes(){const box=$("#newEpisodesGrid");if(!box)return;const items=state.newEpisodes||[];box.innerHTML=items.length?items.map(it=>{const p=tvProgress(it),n=it.nextEpisode;return `<article class="new-episode-row"><img src="${it.poster_path?IMG+it.poster_path:""}" alt=""><div class="new-episode-info"><b>${esc(it.title)}</b><span class="new-count">${p.unwatched} непроглянутих серій, що вже вийшли</span><small>${n?`Наступна: сезон ${n.season}, серія ${n.episode} · ${formatDate(n.air_date)}`:"Немає даних про наступну серію"}</small><button class="small-btn" data-edit="${it.id}" data-type="tv">Оновити прогрес</button></div></article>`}).join(""):'<div class="empty"><b>Немає нових серій</b>Коли вийдуть нові епізоди твоїх серіалів, вони з’являться тут.</div>'}
function itemFor(id,type){return state.items.find(i=>i.id===Number(id)&&i.type===type)}
function card(x,owned=false,reason="",addLabel="＋ Додати"){const type=typeOf(x),it=itemFor(x.id,type),poster=x.poster_path?IMG+x.poster_path:"",tmdbRating=Number(x.vote_average||it?.vote_average||0),showState=type==="tv"?(it?.showStatus||x.showStatus||x.status):"",showBadge=tvStatusBadge(showState),progress=type==="tv"&&it?tvProgress(it):null,next=type==="tv"?(it?.nextEpisode||x.next_episode_to_air):null;return `<article class="movie-card"><button class="poster-button" data-detail="${x.id}" data-type="${type}" aria-label="Деталі ${esc(titleOf(x))}">${poster?`<img class="poster" src="${poster}" alt="Постер ${esc(titleOf(x))}" loading="lazy">`:`<div class="poster-placeholder">✦</div>`}<span class="poster-ratings">${tmdbRating?`<span class="rating-chip tmdb-chip">TMDB ★ ${tmdbRating.toFixed(1)}</span>`:""}${it?.rating?`<span class="rating-chip mine-chip">Моя ★ ${it.rating}/10</span>`:""}</span>${it||type==="tv"&&showBadge||next?.air_date?`<span class="poster-badges">${next?.air_date?`<span class="poster-next-episode">▶ ${formatDate(next.air_date)}</span>`:""}${it?`<span class="poster-personal-status">${personalStatus[it.status]||"У планах"}</span>`:""}${type==="tv"&&showBadge?`<span class="poster-show-status status-${tvStatusClass(showState)}">${esc(showBadge)}</span>`:""}${progress?.unwatched>0?`<span class="poster-unwatched">${episodeCountLabel(progress.unwatched)}</span>`:""}</span>`:""}</button><div class="movie-title" title="${esc(titleOf(x))}">${esc(titleOf(x))}</div><div class="movie-meta">${yearOf(x)||"Рік невідомий"} · ${typeName(type)}</div>${type==="tv"&&(it?.number_of_seasons||it?.number_of_episodes)?`<div class="movie-meta">${it.number_of_seasons||"?"} сезонів · ${it.number_of_episodes||"?"} серій</div>${it?`<div class="movie-meta progress-meta">${progress?.completed||0} сезонів повністю · ${progress?.watched||0} із ${progress?.released||0} серій, що вже вийшли</div>`:""}`:""}${it?.status==="watchlist"?`<div class="movie-meta">Пріоритет ${it.priority||3}/5</div>`:""}${it?.collections?.length?`<div class="collection-tags">${it.collections.map(c=>`<span>${esc(c)}</span>`).join("")}</div>`:""}${reason?`<div class="reason">${esc(reason)}</div>`:""}<div class="card-actions">${owned?`<button class="small-btn" data-edit="${x.id}" data-type="${type}">Мій запис</button><button class="small-btn" data-detail="${x.id}" data-type="${type}">Деталі</button>`:`<button class="small-btn" data-add="${x.id}" data-type="${type}">${it?"У бібліотеці":esc(addLabel)}</button>`}</div></article>`}
function render(){const type=$("#typeFilter")?.value||"all",status=$("#statusFilter")?.value||"all",sort=$("#sortFilter")?.value||"recent";let arr=state.items.filter(i=>(type==="all"||i.type===type)&&(status==="all"||i.status===status));const yf=$("#yearFilter")?.value||"all",gf=$("#genreFilter")?.value||"all";if(yf!=="all")arr=arr.filter(i=>(i.release_date||"").startsWith(yf));if(gf!=="all")arr=arr.filter(i=>(i.genre_ids||[]).includes(Number(gf)));const rf=$("#ratingFilter")?.value||"all";if(rf!=="all")arr=arr.filter(i=>Number(i.rating||0)>=Number(rf));if(sort==="rating")arr.sort((a,b)=>(b.rating||0)-(a.rating||0));else if(sort==="priority")arr.sort((a,b)=>(b.priority||3)-(a.priority||3));else if(sort==="title")arr.sort((a,b)=>(a.title||"").localeCompare(b.title||"","uk"));else arr.sort((a,b)=>new Date(b.addedAt||0)-new Date(a.addedAt||0));$("#libraryGrid").innerHTML=arr.length?arr.map(i=>card(i,true)).join(""):`<div class="empty"><b>Тут поки порожньо</b>Знайди фільм або серіал у розділі «Знайти» та додай до колекції.</div>`;renderTopStats()}
function renderTopStats(){const watched=state.items.filter(i=>i.status==="watched"),rated=state.items.filter(i=>Number(i.rating)>0),avg=rated.length?(rated.reduce((s,i)=>s+Number(i.rating),0)/rated.length).toFixed(1):"—";$("#stats").innerHTML=[[state.items.length,"Усього в колекції"],[watched.length,"Переглянуто"],[avg,"Середня оцінка"]].map(a=>`<div class="stat"><strong>${a[0]}</strong><span>${a[1]}</span></div>`).join("")}
function addItem(x,type){if(itemFor(x.id,type)){toast("Уже є у твоїй бібліотеці");return}state.items.unshift({id:x.id,type,title:titleOf(x),poster_path:x.poster_path||null,backdrop_path:x.backdrop_path||null,release_date:x.release_date||x.first_air_date||"",overview:x.overview||"",genre_ids:x.genre_ids||[],vote_average:x.vote_average||0,rating:null,status:"watchlist",priority:3,watchedDate:"",lastSeason:0,lastEpisode:0,seasonStats:[],collections:[],number_of_seasons:x.number_of_seasons||0,number_of_episodes:x.number_of_episodes||0,showStatus:x.status||"",notes:"",addedAt:new Date().toISOString()});saveLocal();toast("Додано до бібліотеки");if(type==="tv"){const it=itemFor(x.id,type);refreshTvMeta(it).then(()=>saveLocal()).catch(()=>{})}}
async function search(){const q=$("#searchInput").value.trim();if(!q)return;$("#searchMeta").textContent="Шукаємо…";$("#searchGrid").innerHTML="";try{const d=await tmdb("/search/multi?query="+encodeURIComponent(q)+"&include_adult=false");state.searchResults=(d.results||[]).filter(x=>["movie","tv"].includes(x.media_type));$("#searchMeta").textContent=`Знайдено: ${state.searchResults.length}`;$("#searchGrid").innerHTML=state.searchResults.length?state.searchResults.map(x=>card(x)).join(""):`<div class="empty">Нічого не знайдено.</div>`}catch(e){$("#searchMeta").textContent=e.message}}
async function loadGenres(){for(const t of ["movie","tv"]){try{const d=await tmdb(`/genre/${t}/list`);state.genres[t]=Object.fromEntries((d.genres||[]).map(g=>[g.id,g.name]));}catch{}}const merged=new Map();["movie","tv"].forEach(t=>Object.entries(state.genres[t]).forEach(([id,name])=>merged.set(Number(id),name)));state.genreList=[...merged].map(([id,name])=>({id,name})).sort((a,b)=>a.name.localeCompare(b.name,"uk"));populateLibraryFilters();} 
function populateLibraryFilters(){const years=[...new Set(state.items.map(i=>(i.release_date||"").slice(0,4)).filter(y=>/^\d{4}$/.test(y)))].sort().reverse();const yf=$("#yearFilter"),gf=$("#genreFilter");if(yf){const v=yf.value;yf.innerHTML='<option value="all">Усі роки</option>'+years.map(y=>`<option value="${y}">${y}</option>`).join("");yf.value=years.includes(v)?v:"all"}if(gf){const v=gf.value;gf.innerHTML='<option value="all">Усі жанри</option>'+state.genreList.map(g=>`<option value="${g.id}">${esc(g.name)}</option>`).join("");gf.value=state.genreList.some(g=>String(g.id)===v)?v:"all"}}
function renderGenrePreferences(){const box=$("#genrePreferenceList");if(!box)return;const excluded=new Set((state.settings.excludedGenres||[]).map(Number));box.innerHTML=state.genreList.map(g=>`<label class="genre-check"><input type="checkbox" value="${g.id}" ${excluded.has(g.id)?"checked":""}><span>${esc(g.name)}</span></label>`).join("");const names=state.genreList.filter(g=>excluded.has(g.id)).map(g=>g.name);$("#excludedGenresSummary").textContent=names.length?`Виключено: ${names.join(", ")}`:"Жоден жанр не виключено"}
function genrePreferences(){
 const scores={},counts={};
 state.items.filter(i=>i.status==="watched"&&Number(i.rating)>=1).forEach(i=>(i.genre_ids||[]).forEach(g=>{scores[g]=(scores[g]||0)+(Number(i.rating)-5)/5;counts[g]=(counts[g]||0)+1}));
 return Object.entries(scores).map(([id,total])=>({id:Number(id),score:total/Math.max(1,counts[id]),count:counts[id]})).sort((a,b)=>Math.abs(b.score)-Math.abs(a.score));
}
function scoreCandidate(x,prefs){
 const ids=x.genre_ids||[],matched=ids.map(id=>prefs.find(p=>p.id===id)?.score).filter(v=>v!==undefined);
 const affinity=matched.length?Math.max(0,Math.min(1,.5+matched.reduce((a,b)=>a+b,0)/matched.length*.5)):.45;
 const seeds=state.items.filter(i=>i.status==="watched"&&Number(i.rating)>=7&&i.type===x.media_type);
 const similarity=seeds.length?Math.max(...seeds.map(i=>{const a=new Set(i.genre_ids||[]),b=new Set(ids),intersection=[...a].filter(v=>b.has(v)).length;return a.size||b.size?intersection/(a.size+b.size-intersection):0})):0;
 const votes=Math.max(0,Number(x.vote_count||0)),rating=Number(x.vote_average||0),m=500,quality=((votes/(votes+m))*rating+(m/(votes+m))*6.2)/10;
 const confidence=Math.min(1,Math.log10(votes+1)/4);
 return Math.round(Math.max(0,Math.min(100,affinity*35+similarity*25+quality*25+confidence*15)));
}
function reasonFor(x){
 const names=(x.genre_ids||[]).map(id=>state.genres[x.media_type]?.[id]||state.genres.movie[id]||state.genres.tv[id]).filter(Boolean);
 const prefs=genrePreferences(),matched=names.filter(n=>prefs.some(p=>p.score>.15&&(state.genres.movie[p.id]||state.genres.tv[p.id])===n));
 const seed=state.items.filter(i=>i.status==="watched"&&Number(i.rating)>=8&&i.type===x.media_type).sort((a,b)=>{const overlap=i=>(i.genre_ids||[]).filter(g=>(x.genre_ids||[]).includes(g)).length;return overlap(b)-overlap(a)})[0];
 if(seed&&(seed.genre_ids||[]).some(g=>(x.genre_ids||[]).includes(g)))return "Схожий на «"+seed.title+"»";
 return matched.length?"Збіг за жанрами: "+matched.slice(0,2).join(", "):"Підібрано за оцінками та рейтингом TMDB";
}
function recommendationCard(x){
 const html=card(x,false,reasonFor(x)+" · "+scoreCandidate(x,genrePreferences())+"% відповідності","＋ У плани");
 return html.replace(`data-add="${x.id}" data-type="${x.media_type}"`,`data-rec-action="watchlist" data-rec-id="${x.id}" data-rec-type="${x.media_type}"`).replace("</article>",`<div class="rec-feedback"><button class="small-btn" data-rec-action="watched" data-rec-id="${x.id}" data-rec-type="${x.media_type}">✓ Переглянуто</button><button class="small-btn" data-rec-action="dismiss" data-rec-id="${x.id}" data-rec-type="${x.media_type}">Не цікаво</button></div></article>`);
}
function dismissRecommendation(id,type){const key=type+":"+id,list=new Set(state.settings.dismissedRecommendations||[]);list.add(key);state.settings.dismissedRecommendations=[...list];localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();state.recommendations=state.recommendations.filter(x=>x.media_type+":"+x.id!==key);renderRecommendations();toast("Прибрано з рекомендацій")}
function addRecommendationToWatchlist(id,type){const x=state.recommendations.find(v=>v.id===id&&v.media_type===type);if(!x)return;if(itemFor(id,type)){toast("Уже є у твоїй бібліотеці");return}addItem(x,type);state.recommendations=state.recommendations.filter(v=>!(v.id===id&&v.media_type===type));renderRecommendations();toast("Додано до «У планах»")}
function restoreRecommendation(key){const dismissed=new Set(state.settings.dismissedRecommendations||[]);if(!dismissed.has(key))return;dismissed.delete(key);state.settings.dismissedRecommendations=[...dismissed];localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();state.hiddenRecommendations=state.hiddenRecommendations.filter(x=>x.key!==key);renderHiddenRecommendations();toast("Повернуто до рекомендацій");if(state.recView==="recommendations")recommendations();}
function renderRecommendationTabs(){const count=(state.settings.dismissedRecommendations||[]).length;document.querySelectorAll("[data-rec-view]").forEach(b=>b.classList.toggle("active",b.dataset.recView===state.recView));$("#recPane").classList.toggle("hidden",state.recView!=="recommendations");$("#hiddenRecPane").classList.toggle("hidden",state.recView!=="hidden");$("#hiddenRecTabCount").textContent=count?String(count):"";}
async function renderHiddenRecommendations(){
 renderRecommendationTabs();const box=$("#hiddenRecSections");if(!box)return;
 const keys=state.settings.dismissedRecommendations||[];if(!keys.length){state.hiddenRecommendations=[];box.innerHTML='<div class="empty"><b>Прихованих рекомендацій немає</b>Якщо якась рекомендація не підійде, її можна буде приховати тут.</div>';return;}
 const filter=state.hiddenRecFilter||"all";document.querySelectorAll("#hiddenRecPane .rec-tab").forEach(b=>b.classList.toggle("active",b.dataset.rec===filter));const wanted=keys.map(key=>{const m=/^(movie|tv):(\d+)$/.exec(key);return m?{key,type:m[1],id:Number(m[2])}:null}).filter(x=>x&&(filter==="all"||x.type===filter));
 if(!wanted.length){box.innerHTML='<div class="empty"><b>У цій категорії нічого немає</b>Спробуй інший фільтр.</div>';return;}
 box.innerHTML='<div class="empty">Завантажую приховані фільми й серіали…</div>';
 const cached=new Map(state.hiddenRecommendations.map(x=>[x.key,x]));
 for(let i=0;i<wanted.length;i+=4){await Promise.all(wanted.slice(i,i+4).map(async item=>{if(cached.has(item.key))return;try{const d=await tmdb('/'+item.type+'/'+item.id);cached.set(item.key,{...d,media_type:item.type,key:item.key})}catch{cached.set(item.key,{id:item.id,media_type:item.type,key:item.key,title:'Не вдалося завантажити назву',name:'Не вдалося завантажити назву'})}}));}
 state.hiddenRecommendations=wanted.map(x=>cached.get(x.key)).filter(Boolean);
 const cards=state.hiddenRecommendations.map(x=>{const html=card(x,false,"Раніше приховано","↩ Повернути");return html.replace('data-add="'+x.id+'" data-type="'+x.media_type+'"','data-rec-action="restore" data-rec-key="'+x.key+'"')}).join("");
 box.innerHTML='<div class="hidden-rec-toolbar"><p class="muted">Можеш повернути будь-який твір окремо — решта залишиться прихованою.</p><button class="secondary" id="clearHiddenRecs">Очистити всі</button></div><div class="movie-grid">'+cards+'</div>';
 $("#clearHiddenRecs")?.addEventListener("click",()=>{if(!confirm("Повернути всі приховані твори до рекомендацій?"))return;state.settings.dismissedRecommendations=[];state.hiddenRecommendations=[];localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();renderHiddenRecommendations();toast("Список прихованих очищено");});
}
function setRecommendationView(view){state.recView=view;renderRecommendationTabs();if(view==="hidden")renderHiddenRecommendations();else recommendations();}
function addRecommendationToWatched(id,type){const x=state.recommendations.find(v=>v.id===id&&v.media_type===type);if(!x)return;let it=itemFor(id,type);if(!it){addItem(x,type);it=itemFor(id,type)}if(!it)return;it.status="watched";it.watchedDate=new Date().toISOString().slice(0,10);saveLocal();state.recommendations=state.recommendations.filter(v=>!(v.id===id&&v.media_type===type));renderRecommendations();openEdit(id,type);toast("Додай оцінку та деталі перегляду")}

async function recommendations(){
 const selected=state.recFilter||"all";if($("#recSections"))$("#recSections").innerHTML='<div class="empty">Формую персональні добірки…</div>';
 try{
  await loadGenres();
  const prefs=genrePreferences(),excluded=new Set((state.settings.excludedGenres||[]).map(Number));
  const own=new Set(state.items.map(i=>i.type+":"+i.id));
  const seeds=state.items.filter(i=>i.status==="watched"&&Number(i.rating)>=7).sort((a,b)=>b.rating-a.rating).slice(0,10);
  const related=await Promise.all(seeds.filter(i=>selected==="all"||i.type===selected).map(async i=>{try{const d=await tmdb(`/${i.type}/${i.id}/recommendations?page=1`);return(d.results||[]).map(x=>({...x,media_type:i.type}))}catch{return[]}}));
  const types=selected==="all"?["movie","tv"]:[selected];
  const discovered=await Promise.all(types.map(async t=>{
   const positive=prefs.filter(p=>p.score>.12&&!excluded.has(p.id)).sort((a,b)=>b.score-a.score).slice(0,4).map(p=>p.id);
   const fav=(state.settings.favoritePeople||[]).map(p=>p.id);
   const requests=[];
   let path=`/discover/${t}?sort_by=popularity.desc&vote_count.gte=25&page=1`;
   if(positive.length)path+=`&with_genres=${positive.join("|")}`;
   if(fav.length)path+=`&with_people=${fav.join("|")}`;
   if(excluded.size)path+=`&without_genres=${[...excluded].join(",")}`;
   requests.push(tmdb(path).catch(()=>({results:[]})));
   requests.push(tmdb(`/discover/${t}?sort_by=vote_average.desc&vote_count.gte=30&vote_count.lte=800&page=1`).catch(()=>({results:[]})));
   const since=new Date();since.setFullYear(since.getFullYear()-2);
   const dateField=t==="movie"?"primary_release_date":"first_air_date";requests.push(tmdb(`/discover/${t}?sort_by=${dateField}.desc&${dateField}.gte=${since.toISOString().slice(0,10)}&vote_count.gte=15&page=1`).catch(()=>({results:[]})));
   const results=await Promise.all(requests);return results.flatMap(d=>(d.results||[]).map(x=>({...x,media_type:t})));
  }));
  const dismissed=new Set(state.settings.dismissedRecommendations||[]);
  const all=[...related.flat(),...discovered.flat()];
  const valid=all.filter(x=>!own.has(x.media_type+":"+x.id)&&!(x.genre_ids||[]).some(id=>excluded.has(id))&&!dismissed.has(x.media_type+":"+x.id));
  const unique=new Map();valid.forEach(x=>{const k=x.media_type+":"+x.id;if(!unique.has(k)||scoreCandidate(x,prefs)>scoreCandidate(unique.get(k),prefs))unique.set(k,x)});
  state.recommendations=[...unique.values()].sort((a,b)=>scoreCandidate(b,prefs)-scoreCandidate(a,prefs));
  renderRecommendations(selected);
 }catch(e){$("#recSections").innerHTML=`<div class="empty">${esc(e.message)}</div>`}
}
async function loadRecommendationTvStatuses(items){
 const unique=[...new Map(items.filter(x=>x.media_type==="tv").map(x=>[x.id,x])).values()];
 const pending=unique.filter(x=>!x.showStatus&&!x.status&&!state.tvStatusCache?.[x.id]);
 for(let i=0;i<pending.length;i+=5){
  await Promise.all(pending.slice(i,i+5).map(async x=>{try{const d=await tmdb(`/tv/${x.id}`);const status=d.status||"";if(!state.tvStatusCache)state.tvStatusCache={};state.tvStatusCache[x.id]=status;x.showStatus=status;}catch{}}));
 }
 unique.forEach(x=>{if(!x.showStatus&&!x.status&&state.tvStatusCache?.[x.id])x.showStatus=state.tvStatusCache[x.id]});
}
async function renderRecommendations(filter=state.recFilter||"all"){
 state.recFilter=filter;document.querySelectorAll(".rec-tab").forEach(b=>b.classList.toggle("active",b.dataset.rec===filter));
 const excluded=new Set((state.settings.excludedGenres||[]).map(Number));
 const arr=state.recommendations.filter(x=>(filter==="all"||x.media_type===filter)&&!(x.genre_ids||[]).some(id=>excluded.has(id)));
 const score=x=>scoreCandidate(x,genrePreferences());
 const newest=x=>{const y=Number(yearOf(x));return y>=new Date().getFullYear()-1};
 const top=arr.slice().sort((a,b)=>score(b)-score(a)).slice(0,12);
 const gems=arr.filter(x=>Number(x.vote_count||0)>=25&&Number(x.vote_count||0)<=800).sort((a,b)=>score(b)-score(a)).slice(0,12);
 const fresh=arr.filter(newest).sort((a,b)=>score(b)-score(a)).slice(0,12);
 const explored=arr.filter(x=>!(x.genre_ids||[]).some(id=>genrePreferences().filter(p=>p.score>.15).slice(0,3).some(p=>p.id===id))).sort((a,b)=>score(b)-score(a)).slice(0,12);
 const sections=[["Тобі точно сподобається","Найвищий збіг із твоїми оцінками",top],["Недооцінені перлини","Менш популярні твори, які можуть тобі підійти",gems],["Свіже для тебе","Новіші фільми й серіали за твоїми вподобаннями",fresh],["За межами звичного","Інші жанри, які можуть приємно здивувати",explored]];
 const used=new Set();
 const visible=[...new Map(sections.flatMap(section=>section[2]).map(x=>[x.media_type+":"+x.id,x])).values()];
 await loadRecommendationTvStatuses(visible);
 if(filter!==state.recFilter)return;
 $("#recSections").innerHTML=sections.map(([title,sub,list])=>{const items=list.filter(x=>{const k=x.media_type+":"+x.id;if(used.has(k))return false;used.add(k);return true});return items.length?`<section class="rec-shelf"><div class="rec-shelf-head"><h3>${title}</h3><p>${sub}</p></div><div class="movie-grid">${items.map(recommendationCard).join("")}</div></section>`:""}).join("")||'<div class="empty"><b>Поки немає рекомендацій</b>Додай оцінки переглянутим фільмам і серіалам або спробуй інший фільтр.</div>';
 renderRecommendationTabs();renderGenrePreferences();
}
async function loadCharts(){const targets=[["trendingMovies","/trending/movie/day","movie"],["trendingTv","/trending/tv/day","tv"],["topMovies","/movie/top_rated","movie"],["topTv","/tv/top_rated","tv"]];for(const [id] of targets)$("#"+id).innerHTML='<div class="empty">Завантажую…</div>';try{await Promise.all(targets.map(async([id,path,type])=>{const d=await tmdb(path+"?page=1");const list=(d.results||[]).map(x=>({...x,media_type:type}));$("#"+id).innerHTML=list.length?list.slice(0,12).map(x=>card(x)).join(""):'<div class="empty">Немає даних.</div>'}))}catch(e){for(const [id] of targets)$("#"+id).innerHTML=`<div class="empty">${esc(e.message)}</div>`}}
function chooseTrailer(videos){
 const list=(videos||[]).filter(v=>v&&v.key&&v.site==="YouTube");
 const langScore=v=>v.iso_639_1==="uk"?0:v.iso_639_1==="en"?1:v.iso_639_1===null?2:3;
 const typeScore=v=>v.type==="Trailer"?0:v.type==="Teaser"?1:v.type==="Clip"?2:3;
 return list.sort((a,b)=>langScore(a)-langScore(b)||typeScore(a)-typeScore(b)||Number(Boolean(b.official))-Number(Boolean(a.official)))[0]||null;
}
function youtubeSearch(title,season){
 const query=season?title+" сезон "+season+" короткий огляд українською recap":title+" офіційний трейлер українською";
 return "https://www.youtube.com/results?search_query="+encodeURIComponent(query);
}
function playTrailer(key,title){
 const box=$("#detailTrailer");if(!box)return;
 box.innerHTML='<iframe src="https://www.youtube-nocookie.com/embed/'+encodeURIComponent(key)+'?autoplay=1" title="'+esc(title||"Трейлер")+'" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>';
 box.hidden=false;
}
async function loadSeasonPreview(button){
 const id=Number(button.dataset.seriesId),season=Number(button.dataset.seasonPreview),title=button.dataset.seriesTitle||"Серіал",slot=$("#seasonVideo"+season);
 if(!slot||button.dataset.loaded==="1")return;
 button.disabled=true;button.textContent="Шукаю відео…";
 let video=null;
 try{const data=await tmdb("/tv/"+id+"/season/"+season+"/videos?include_video_language=uk,en,null");video=chooseTrailer(data.results)}catch{}
 if(video){
  slot.innerHTML='<div class="season-video-player"><p>'+(video.iso_639_1==="uk"?"Відео українською":"Відео сезону")+'</p><iframe src="https://www.youtube-nocookie.com/embed/'+encodeURIComponent(video.key)+'" title="'+esc(title)+" — сезон "+season+'" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>';
  button.textContent="▶ Відео знайдено";
 }else{
  slot.innerHTML='<a class="small-btn season-search-link" href="'+youtubeSearch(title,season)+'" target="_blank" rel="noopener noreferrer">Відкрити пошук огляду сезону на YouTube ↗</a>';
  button.textContent="▶ Знайти огляд";
 }
 button.disabled=false;button.dataset.loaded="1";
}
const MDBLIST_API="https://api.mdblist.com";
const MDBLIST_CACHE_TTL=7*24*60*60*1000;
const MDBLIST_SOURCES={
 imdb:{label:"IMDb",scale:"/10",url:"https://www.imdb.com/"},
 trakt:{label:"Trakt",scale:"/10",url:"https://trakt.tv/"},
 letterboxd:{label:"Letterboxd",scale:"/5",url:"https://letterboxd.com/"},
 tomatometerallcritics:{label:"Rotten Tomatoes · критики",scale:"%",url:"https://www.rottentomatoes.com/"},
 rt_critic:{label:"Rotten Tomatoes · критики",scale:"%",url:"https://www.rottentomatoes.com/"},
 tomatometerallaudience:{label:"Rotten Tomatoes · глядачі",scale:"%",url:"https://www.rottentomatoes.com/"},
 rt_audience:{label:"Rotten Tomatoes · глядачі",scale:"%",url:"https://www.rottentomatoes.com/"},
 metacritic:{label:"Metacritic",scale:"/100",url:"https://www.metacritic.com/"},
 metascore:{label:"Metacritic",scale:"/100",url:"https://www.metacritic.com/"},
 metacriticuser:{label:"Metacritic · користувачі",scale:"/10",url:"https://www.metacritic.com/"},
 metacritic_user:{label:"Metacritic · користувачі",scale:"/10",url:"https://www.metacritic.com/"},
 rogerebert:{label:"RogerEbert",scale:"/4",url:"https://www.rogerebert.com/"},
 myanimelist:{label:"MyAnimeList",scale:"/10",url:"https://myanimelist.net/"}
};
function mdblistRatingRows(payload){
 const raw=payload?.ratings;
 const entries=Array.isArray(raw)?raw:Object.entries(raw||{}).map(([source,value])=>({source,...(typeof value==="object"?value:{value})}));
 const seen=new Set(),rows=[];
 for(const r of entries){
  const source=String(r?.source||r?.name||r?.provider||"").toLowerCase().replace(/[ .-]/g,"");
  const cfg=MDBLIST_SOURCES[source];if(!cfg||seen.has(source))continue;
  const rawValue=r.value??r.rating??r.score;if(rawValue==null||rawValue==="")continue;
  const match=String(rawValue).replace(",",".").match(/[0-9]+(?:\.[0-9]+)?/);
  let value=Number(match?.[0]);if(!Number.isFinite(value))continue;
  if(["imdb","trakt","myanimelist","metacriticuser","metacritic_user"].includes(source)&&value>10)value=Number(r.score??value)/10;
  if(source==="letterboxd"&&value>5)value=Number(r.score??value)/20;
  if(["metacritic","metascore","tomatometerallcritics","rt_critic","tomatometerallaudience","rt_audience"].includes(source)&&value<=10&&Number(r.score)>10)value=Number(r.score);
  if(value<0)continue;
  seen.add(source);
  const votes=Number(r.votes??r.vote_count??0);
  rows.push({source,label:cfg.label,value,scale:cfg.scale,url:cfg.url,votes:Number.isFinite(votes)&&votes>0?votes:0});
 }
 return rows;
}
function renderMdbListRatings(payload){
 const host=$("#externalRatings");if(!host)return;
 const rows=mdblistRatingRows(payload);
 if(!rows.length){host.innerHTML='<p class="external-ratings-empty">Для цього твору MDBList поки не має додаткових оцінок.</p>';return}
 host.innerHTML='<div class="external-ratings-heading">Інші рейтинги</div><div class="external-ratings-grid">'+rows.map(r=>'<a class="external-rating" href="'+r.url+'" target="_blank" rel="noopener noreferrer"><span>'+esc(r.label)+'</span><strong>'+r.value.toFixed(1)+r.scale+'</strong>'+(r.votes?'<small>'+r.votes.toLocaleString("uk-UA")+' голосів</small>':'')+'</a>').join("")+'</div><a class="external-ratings-credit" href="https://mdblist.com/" target="_blank" rel="noopener noreferrer">Дані через MDBList ↗</a>';
}
async function loadMdbListRatings(id,type){
 const host=$("#externalRatings");if(!host)return;
 const key=String(state.settings.mdblistKey||"").trim();
 if(!key){host.innerHTML='<p class="external-ratings-empty">Додай MDBList API key у налаштуваннях, щоб бачити рейтинги інших сервісів.</p>';return}
 const cache=state.settings.mdblistCache||{},cacheKey=(type==="tv"?"show":"movie")+":"+id,cached=cache[cacheKey];
 if(cached&&Date.now()-Number(cached.savedAt||0)<MDBLIST_CACHE_TTL){renderMdbListRatings(cached.data||{});return}
 host.innerHTML='<p class="external-ratings-loading">Завантажую оцінки з IMDb, Rotten Tomatoes та інших сервісів…</p>';
 try{
  const media=type==="tv"?"show":"movie";
  const response=await fetch(MDBLIST_API+"/tmdb/"+media+"/"+encodeURIComponent(id)+"?apikey="+encodeURIComponent(key));
  if(!response.ok){if(response.status===401||response.status===403)throw Error("MDBList відхилив API key. Перевір його в налаштуваннях.");if(response.status===429)throw Error("Досягнуто ліміт MDBList API. Спробуй пізніше.");throw Error("MDBList API: "+response.status)}
  const data=await response.json();
  state.settings.mdblistCache={...cache,[cacheKey]:{savedAt:Date.now(),data}};
  localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));
  scheduleSync();
  renderMdbListRatings(data);
 }catch(e){host.innerHTML='<p class="external-ratings-empty">'+esc(e.message||"Не вдалося завантажити зовнішні оцінки.")+'</p>'}
}
async function testMdbListKey(key){
 const response=await fetch(MDBLIST_API+"/user?apikey="+encodeURIComponent(key));
 if(!response.ok){if(response.status===401||response.status===403)throw Error("Ключ не прийнято. Перевір його та спробуй ще раз.");throw Error("MDBList API: "+response.status)}
 return response.json();
}
async function showDetails(id,type){$("#detailContent").innerHTML='<div class="empty">Завантажую інформацію…</div>';$("#detailModal").classList.remove("hidden");try{const [d,credits,videos]=await Promise.all([tmdb(`/${type}/${id}`),tmdb(`/${type}/${id}/credits`),tmdb(`/${type}/${id}/videos?include_video_language=uk,en,null`).catch(()=>({results:[]}))]);let it=itemFor(id,type);if(it){Object.assign(it,{title:titleOf(d),poster_path:d.poster_path,backdrop_path:d.backdrop_path,release_date:d.release_date||d.first_air_date,genre_ids:(d.genres||[]).map(g=>g.id),vote_average:d.vote_average||0});if(type==="tv")Object.assign(it,{number_of_seasons:d.number_of_seasons||0,number_of_episodes:d.number_of_episodes||0,showStatus:d.status||"",nextEpisode:d.next_episode_to_air?{season:d.next_episode_to_air.season_number,episode:d.next_episode_to_air.episode_number,air_date:d.next_episode_to_air.air_date,name:d.next_episode_to_air.name||""}:null});localStorage.setItem("cinemate-data",JSON.stringify(state.items))}const nextAir=d.next_episode_to_air,genres=(d.genres||[]).map(g=>g.name).join(" · "),cast=(credits.cast||[]).slice(0,6).map(p=>p.name).join(", "),creator=(credits.crew||[]).filter(p=>p.job==="Director"||p.job==="Creator").slice(0,2).map(p=>p.name).join(", ");const people=(credits.cast||[]).slice(0,8).map(p=>`<button class="small-btn person-toggle" data-person="${p.id}" data-person-name="${esc(p.name)}" data-person-role="actor">${(state.settings.favoritePeople||[]).some(v=>v.id===p.id)?"★":"☆"} ${esc(p.name)}</button>`).join(" ");const directors=(credits.crew||[]).filter(p=>["Director","Creator"].includes(p.job)).slice(0,4).map(p=>`<button class="small-btn person-toggle" data-person="${p.id}" data-person-name="${esc(p.name)}" data-person-role="director">${(state.settings.favoritePeople||[]).some(v=>v.id===p.id)?"★":"☆"} ${esc(p.name)}</button>`).join(" ");const backdrop=d.backdrop_path?BACK+d.backdrop_path:"",tvInfo=type==="tv"?`<p><b>Стан серіалу:</b> ${esc(tvStatus(d.status))}</p><div class="season-counts"><p class="season-counts-summary"><b>Сезонів:</b> ${d.number_of_seasons||"—"} · <b>Серій:</b> ${d.number_of_episodes||"—"} <span>· натисни на сезон, щоб переглянути серії</span></p><div class="episode-seasons">${(d.seasons||[]).map(season=>{const n=Number(season.season_number),label=n===0?"Спецвипуски":`Сезон ${n}`,count=Number(season.episode_count||0);return `<details class="episode-season" data-series-id="${id}" data-series-title="${esc(titleOf(d))}" data-season-number="${n}"><summary><span>${label}</span><b>${count} ${count===1?"серія":count>=2&&count<=4?"серії":"серій"}</b></summary><div class="episode-season-content"><p class="episode-loading">Завантажую список серій…</p></div></details>`}).join("")||"<p class=\"episode-empty\">Немає даних про сезони</p>"}</div></div>`:"";$("#detailContent").innerHTML=`<div class="detail-hero" style="${backdrop?`background-image:linear-gradient(90deg,#15151bf2,#15151b99),url('${backdrop}')`:""}"><div class="detail-poster">${d.poster_path?`<img src="${IMG+d.poster_path}" alt="">`:"✦"}</div><div class="detail-info"><p class="eyebrow">${typeName(type).toUpperCase()}</p><h2>${esc(titleOf(d))}</h2><p class="detail-meta">${yearOf(d)||"—"} · TMDB ★ ${Number(d.vote_average||0).toFixed(1)} ${d.vote_count?`(${Number(d.vote_count).toLocaleString("uk-UA")} голосів)`:""}</p><div id="externalRatings" class="external-ratings"><p class="external-ratings-loading">Підготувати зовнішні рейтинги…</p></div>${tvInfo}${type==="tv"&&nextAir?.air_date?`<p class="next-episode-detail"><b>Наступна серія:</b> ${formatDate(nextAir.air_date)} · сезон ${nextAir.season_number}, серія ${nextAir.episode_number}${nextAir.name?` — ${esc(nextAir.name)}`:""}</p>`:""}<p>${esc(genres)}</p><p class="muted">${esc(d.overview||"Опис поки відсутній українською.")}</p><div class="detail-actions"><button class="primary" data-add="${id}" data-type="${type}">${it?"У твоїй бібліотеці":"＋ Додати до бібліотеки"}</button>${it?`<button class="secondary" data-edit="${id}" data-type="${type}">Мій запис</button>`:""}</div></div></div><details class="detail-more"><summary><span>Додаткова інформація</span><small>Актори, творці та твій запис</small></summary><div class="detail-extra"><p><b>${type==="tv"?"Створення":"Режисер"}:</b> ${esc(creator||"Немає даних")}</p><p><b>У ролях:</b> ${esc(cast||"Немає даних")}</p><p><b>Улюблені актори:</b> ${people||"Немає даних"}</p><p><b>Улюблені режисери / творці:</b> ${directors||"Немає даних"}</p>${it?`<p><b>Мій статус:</b> ${personalStatus[it.status]||"У планах"} · <b>Моя оцінка:</b> ${it.rating?it.rating+"/10":"Ще не оцінено"}</p>${type==="tv"?`<p><b>Мій прогрес:</b> ${tvProgress(it).watched} переглянуто із ${tvProgress(it).released} серій, що вийшли · ${tvProgress(it).completed} повністю переглянутих сезонів</p><p><b>Остання позиція:</b> ${it.lastSeason||"—"} сезон, ${it.lastEpisode||"—"} серія</p>`:""}${it.rewatches?.length?`<p><b>Повторні перегляди:</b> ${it.rewatches.map(r=>`${formatDate(r.date)}${r.rating?` · ${r.rating}/10`:""}`).join("; ")}</p>`:""}${it.notes?`<p><b>Нотатки:</b> ${esc(it.notes)}</p>`:""}`:""}</div></details>`;loadMdbListRatings(Number(id),type);
  const title=titleOf(d),trailer=chooseTrailer(videos.results);
  const actions=$("#detailContent .detail-actions");
  if(actions){
   if(trailer)actions.insertAdjacentHTML("afterbegin",'<button class="secondary" data-play-trailer="'+esc(trailer.key)+'" data-trailer-title="'+esc(title)+'">▶ '+(trailer.iso_639_1==="uk"?"Трейлер українською":trailer.iso_639_1==="en"?"Трейлер англійською":"Трейлер (інша мова)")+'</button>');
   else actions.insertAdjacentHTML("afterbegin",'<a class="small-btn trailer-search" href="'+youtubeSearch(title)+'" target="_blank" rel="noopener noreferrer">▶ Знайти трейлер</a>');
  }
  const more=$("#detailContent .detail-more");
  if(more)more.insertAdjacentHTML("beforebegin",'<div id="detailTrailer" class="detail-video" hidden></div>');
}catch(e){$("#detailContent").innerHTML=`<div class="empty">${esc(e.message)}</div>`}}
async function loadSeasonEpisodes(panel){
 if(!panel||panel.dataset.loaded==="1"||panel.dataset.loading==="1")return;
 const id=Number(panel.dataset.seriesId),season=Number(panel.dataset.seasonNumber),seriesTitle=panel.dataset.seriesTitle||"Серіал",content=panel.querySelector(".episode-season-content");
 if(!content)return;
 panel.dataset.loading="1";
 content.innerHTML='<p class="episode-loading">Завантажую список серій…</p>';
 try{
  const data=await tmdb("/tv/"+id+"/season/"+season),episodes=data.episodes||[];
  if(!episodes.length){content.innerHTML='<p class="episode-empty">Інформація про серії поки недоступна.</p>';panel.dataset.loaded="1";return}
  const today=new Date().toISOString().slice(0,10);
  content.innerHTML='<div class="episode-season-tools"><button type="button" class="small-btn season-preview-btn" data-season-preview="'+season+'" data-series-id="'+id+'" data-series-title="'+esc(seriesTitle)+'">▶ Огляд сезону</button><div class="season-video-slot" id="seasonVideo'+season+'"></div></div><ol class="episode-list">'+episodes.map(ep=>{
   const number=Number(ep.episode_number)||0,date=ep.air_date||"",future=!!date&&date>today;
   const dateText=date?(future?"Заплановано: ":"Дата виходу: ")+formatDate(date):"Дата не оголошена";
   const name=ep.name?'<span class="episode-name">'+esc(ep.name)+'</span>':"";
   return '<li class="episode-item"><div class="episode-title"><b>'+number+'.</b>'+name+'</div><span class="episode-date'+(future?' upcoming':'')+'">'+esc(dateText)+'</span></li>';
  }).join("")+'</ol>';
  panel.dataset.loaded="1";
 }catch(e){
  content.innerHTML='<p class="episode-empty">Не вдалося завантажити серії. Перевір TMDB API key та спробуй знову.</p>';
 }finally{panel.dataset.loading="0"}
}
document.addEventListener("toggle",e=>{const panel=e.target;if(panel instanceof HTMLDetailsElement&&panel.classList.contains("episode-season")&&panel.open)loadSeasonEpisodes(panel)},true);
function deleteLibraryItem(id,type){const it=itemFor(id,type);if(!it)return;if(!confirm(`Видалити «${it.title}» з бібліотеки? Цю дію не можна скасувати.`))return;state.items=state.items.filter(x=>!(x.id===Number(id)&&x.type===type));saveLocal();$("#editModal").classList.add("hidden");$("#detailModal").classList.add("hidden");toast("Запис видалено з бібліотеки")}
function openEdit(id,type){const it=itemFor(id,type);if(!it)return;$("#editTitle").textContent=it.title;$("#editStatus").value=it.status||"watchlist";$("#editRating").value=it.rating||"";$("#editDate").value=it.watchedDate||"";$("#editNotes").value=it.notes||"";$("#editSeason").value=it.lastSeason||0;$("#editEpisode").value=it.lastEpisode||0;$("#editCollections").value=(it.collections||[]).join(", ");$("#editPriority").value=it.priority||3;$("#rewatchList").innerHTML=(it.rewatches||[]).length?it.rewatches.map(r=>`<div class="rewatch-entry">${formatDate(r.date)}${r.rating?` · ${r.rating}/10`:""}</div>`).join(""):`<span class="muted">Ще немає повторних переглядів.</span>`;const prog=type==="tv"?tvProgress(it):null,canRewatch=it.status==="watched"&&(type==="movie"||(prog&&prog.released>0&&prog.unwatched===0&&["Ended","Canceled","Cancelled"].includes(it.showStatus)));$("#addRewatch").style.display=canRewatch?"inline-block":"none";$("#episodePosition").style.display=type==="tv"?"grid":"none";$("#priorityWrap").style.display=it.status==="watchlist"?"block":"none";$("#editForm").dataset.id=id;$("#editForm").dataset.type=type;$("#editModal").classList.remove("hidden")}
function renderYearGoals(){const year=Number($("#goalYear")?.value||new Date().getFullYear()),goal=state.settings.yearlyGoal||{movie:30,tv:10};const watched=state.items.filter(i=>i.status==="watched"&&(i.watchedDate||"").slice(0,4)===String(year));const movies=watched.filter(i=>i.type==="movie").length,tv=watched.filter(i=>i.type==="tv").length;$("#movieGoal").value=goal.movie||30;$("#tvGoal").value=goal.tv||10;const render=(n,target,label)=>`<div class="goal-line"><div><b>${n} / ${target}</b><span>${label}</span></div><div class="goal-track"><i style="width:${Math.min(100,target?100*n/target:0)}%"></i></div></div>`;$("#yearGoalProgress").innerHTML=render(movies,goal.movie||30,"Фільми")+render(tv,goal.tv||10,"Серіали")}
function renderInsights(){renderYearGoals();const watched=state.items.filter(i=>i.status==="watched"),rated=state.items.filter(i=>i.rating),avg=rated.length?(rated.reduce((s,i)=>s+i.rating,0)/rated.length).toFixed(1):"—",types=[state.items.filter(i=>i.type==="movie").length,state.items.filter(i=>i.type==="tv").length];$("#insightSummary").innerHTML=[[watched.length,"Переглянуто"],[types[0],"Фільмів"],[types[1],"Серіалів"],[avg,"Середня оцінка"],[state.items.filter(i=>i.type==="tv").reduce((n,i)=>n+tvProgress(i).watched,0),"Переглянуто серій"],[state.items.filter(i=>i.type==="tv").reduce((n,i)=>n+tvProgress(i).completed,0),"Завершено сезонів"]].map(x=>`<div class="stat"><strong>${x[0]}</strong><span>${x[1]}</span></div>`).join("");const genre={};state.items.forEach(i=>(i.genre_ids||[]).forEach(id=>{const n=state.genres[i.type]?.[id]||state.genres.movie[id]||state.genres.tv[id]||`Жанр ${id}`;genre[n]=(genre[n]||0)+1}));const gs=Object.entries(genre).sort((a,b)=>b[1]-a[1]).slice(0,8),max=Math.max(1,...gs.map(x=>x[1]));$("#genreStats").innerHTML=gs.length?gs.map(([n,v])=>`<div class="bar-row"><span>${esc(n)}</span><div class="bar"><i style="width:${v/max*100}%"></i></div><b>${v}</b></div>`).join(""):'<p class="muted">Додай більше фільмів, щоб побачити жанрову статистику.</p>';const years={};watched.forEach(i=>{const y=(i.watchedDate||i.release_date||"").slice(0,4);if(y)years[y]=(years[y]||0)+1});const ys=Object.entries(years).sort((a,b)=>a[0].localeCompare(b[0])).slice(-8),ym=Math.max(1,...ys.map(x=>x[1]));$("#yearStats").innerHTML=ys.length?ys.map(([y,v])=>`<div class="bar-row"><span>${y}</span><div class="bar"><i style="width:${v/ym*100}%"></i></div><b>${v}</b></div>`).join(""):'<p class="muted">Вкажи дату перегляду у власних записах.</p>';const dist=Array.from({length:10},(_,i)=>({n:i+1,v:rated.filter(x=>x.rating===i+1).length})),rm=Math.max(1,...dist.map(x=>x.v));$("#ratingStats").innerHTML=`<div class="rating-bars">${dist.map(x=>`<div class="rating-col"><b>${x.v||""}</b><i style="height:${Math.max(3,x.v/rm*100)}%"></i><span>${x.n}</span></div>`).join("")}</div>`}
function renderCollections(){const names=[...new Set(state.items.flatMap(i=>i.collections||[]))].sort((a,b)=>a.localeCompare(b,"uk"));const box=$("#collectionList"),grid=$("#collectionGrid");if(!box||!grid)return;box.innerHTML=names.length?`<button class="collection-filter ${state.activeCollection===""?"active":""}" data-collection="">Усі добірки</button>`+names.map(n=>`<button class="collection-filter ${state.activeCollection===n?"active":""}" data-collection="${esc(n)}">${esc(n)} <small>${state.items.filter(i=>(i.collections||[]).includes(n)).length}</small></button>`).join(""):'<p class="muted">Створи добірку в полі «Мої добірки» під час редагування запису.</p>';const arr=state.items.filter(i=>!state.activeCollection||(i.collections||[]).includes(state.activeCollection));grid.innerHTML=arr.length?arr.map(i=>card(i,true)).join(""):'<div class="empty"><b>У цій добірці поки немає фільмів</b>Додай назву добірки у власному записі.</div>'}
function episodePosition(season,episode){return {season:Math.max(0,Number(season)||0),episode:Math.max(0,Number(episode)||0)}}
function episodePositionCompare(a,b){return a.season-b.season||a.episode-b.episode}
function episodesBetween(it,from,to){
 const out=[],stats=(it.seasonStats||[]).filter(x=>Number(x.season)>0).sort((a,b)=>a.season-b.season);
 for(const st of stats){const season=Number(st.season),total=Number(st.total||0),start=season===from.season?from.episode+1:season>from.season?1:total+1,end=season===to.season?to.episode:season<to.season?total:0;
  for(let episode=start;episode<=Math.min(end,total||end);episode++)out.push({season,episode});
 }
 if(!stats.length&&from.season===to.season)for(let episode=from.episode+1;episode<=to.episode;episode++)out.push({season:to.season,episode});
 return out;
}
function recordEpisodeProgress(it,from,to,date){
 it.watchedEpisodeHistory=Array.isArray(it.watchedEpisodeHistory)?it.watchedEpisodeHistory:[];
 // Progress is the authoritative watched boundary: remove episodes beyond it when the user rewinds.
 it.watchedEpisodeHistory=it.watchedEpisodeHistory.filter(e=>episodePositionCompare(episodePosition(e.season,e.episode),to)<=0);
 if(!to.season||!to.episode||episodePositionCompare(to,from)<=0)return 0;
 const seen=new Set(it.watchedEpisodeHistory.map(e=>String(e.season)+':'+String(e.episode)+':'+String(e.date)));
 const additions=episodesBetween(it,from,to);let added=0;
 additions.forEach(e=>{const key=String(e.season)+':'+String(e.episode)+':'+date;if(seen.has(key))return;it.watchedEpisodeHistory.push({...e,date});seen.add(key);added++});
 it.watchedEpisodeHistory.sort((a,b)=>String(a.date).localeCompare(String(b.date))||a.season-b.season||a.episode-b.episode);
 return added;
}
let calendarCursor=new Date();
function calendarEvents(){
 const byDate={};
 const push=(date,event)=>{if(date)(byDate[date]||(byDate[date]=[])).push(event)};
 state.items.forEach(it=>{
  if(it.status==="watched"&&it.watchedDate&&!(it.type==="tv"&&(it.watchedEpisodeHistory||[]).length))push(it.watchedDate,{kind:"watched",item:it});
  if(it.type==="tv"){
   (it.watchedEpisodeHistory||[]).forEach(e=>push(e.date,{kind:"watchedEpisode",item:it,episode:e}));
   if(it.nextEpisode?.air_date)push(it.nextEpisode.air_date,{kind:"episode",item:it,episode:it.nextEpisode});
  }
 });
 return byDate;
}
function renderCalendar(){
 const y=calendarCursor.getFullYear(),m=calendarCursor.getMonth(),first=new Date(y,m,1),offset=(first.getDay()+6)%7,days=new Date(y,m+1,0).getDate(),byDate=calendarEvents();
 $("#calendarMonth").textContent=first.toLocaleDateString("uk-UA",{month:"long",year:"numeric"});
 let html=["Пн","Вт","Ср","Чт","Пт","Сб","Нд"].map(d=>`<div class="calendar-weekday">${d}</div>`).join("");
 for(let i=0;i<offset;i++)html+='<div class="calendar-day empty-day"></div>';
 for(let d=1;d<=days;d++){
  const key=`${y}-${String(m+1).padStart(2,"0")}-${String(d).padStart(2,"0")}`,events=byDate[key]||[],watched=events.filter(e=>e.kind==="watched"||e.kind==="watchedEpisode").length,episodes=events.filter(e=>e.kind==="episode").length;
  html+=`<button type="button" class="calendar-day ${watched?"has-watch":""} ${episodes?"has-premiere":""} ${state.selectedCalendarDate===key?"selected":""}" data-calendar-date="${key}" aria-label="${formatDate(key)}, подій: ${events.length}"><b>${d}</b>${watched?'<i class="calendar-dot watch-dot"></i>':""}${episodes?'<i class="calendar-dot episode-dot"></i>':""}${events.slice(0,2).map(e=>`<span class="${e.kind==="episode"?"episode-event":""}" title="${esc(e.item.title)}">${e.kind==="episode"?"▶ ":e.kind==="watchedEpisode"?"✓ ":""}${esc(e.item.title)}</span>`).join("")}${events.length>2?`<small>+${events.length-2}</small>`:""}</button>`;
 }
 $("#calendarGrid").innerHTML=html;
 const selected=state.selectedCalendarDate,box=$("#calendarDayDetails");
 if(!selected){box.innerHTML='<div class="calendar-empty">Натисни на дату, щоб переглянути події цього дня.</div>';return}
 const events=byDate[selected]||[];
 box.innerHTML=`<div class="calendar-day-heading"><div><p class="eyebrow">ПОДІЇ ОБРАНОГО ДНЯ</p><h3>${formatDate(selected)}</h3></div><span>${events.length} ${events.length===1?"подія":events.length>=2&&events.length<=4?"події":"подій"}</span></div>`+(events.length?'<div class="calendar-event-list">'+events.map(e=>`<article class="calendar-event"><img src="${e.item.poster_path?IMG+e.item.poster_path:""}" alt=""><div><b>${esc(e.item.title)}</b><span class="calendar-event-type ${e.kind==="episode"?"premiere-type":"watch-type"}">${e.kind==="episode"?"Прем'єра серії":e.kind==="watchedEpisode"?"Перегляд серії":"Перегляд"}</span><small>${(e.kind==="episode"||e.kind==="watchedEpisode")?`Сезон ${e.episode.season}, серія ${e.episode.episode}${e.episode.name?" · "+esc(e.episode.name):""}`:"Позначено як переглянуте"}</small><button type="button" class="small-btn" data-detail="${e.item.id}" data-type="${e.item.type}">Відкрити деталі</button></div></article>`).join("")+'</div>':'<div class="calendar-empty">На цю дату подій немає.</div>');
}
$("#prevMonth").onclick=()=>{calendarCursor.setMonth(calendarCursor.getMonth()-1);renderCalendar()};
$("#nextMonth").onclick=()=>{calendarCursor.setMonth(calendarCursor.getMonth()+1);renderCalendar()};
async function gistRequest(method,url,body){const headers={Authorization:"Bearer "+state.settings.ghToken,Accept:"application/vnd.github+json","X-GitHub-Api-Version":"2022-11-28"};if(body)headers["Content-Type"]="application/json";const r=await fetch(url,{method,cache:"no-store",headers,body:body?JSON.stringify(body):undefined});if(!r.ok){let msg="GitHub API: "+r.status;try{msg=(await r.json()).message||msg}catch{}throw Error(msg)}return r.json()}
async function syncCloud(){if(!state.settings.ghToken){toast("Додай GitHub token у налаштуваннях");return}if(state.syncPromise){state.syncAgain=true;return state.syncPromise}state.syncPromise=(async()=>{let keepGoing=true;while(keepGoing){state.syncAgain=false;const dirtyAtStart=localStorage.getItem("cinemate-local-dirty"),itemsSnapshot=JSON.stringify(state.items),preferencesSnapshot={excludedGenres:state.settings.excludedGenres||[],favoritePeople:state.settings.favoritePeople||[],dismissedRecommendations:state.settings.dismissedRecommendations||[],yearlyGoal:state.settings.yearlyGoal||{movie:30,tv:10}};try{toast("Синхронізація…");const content=JSON.stringify({version:7,updatedAt:new Date().toISOString(),items:JSON.parse(itemsSnapshot),preferences:preferencesSnapshot,moodAnalyses:window.CineMateMood?.exportCache?.()||{}},null,2);let gist;if(state.settings.gistId)gist=await gistRequest("PATCH","https://api.github.com/gists/"+state.settings.gistId,{files:{"cinemate-data.json":{content}}});else{gist=await gistRequest("POST","https://api.github.com/gists",{description:"CineMate personal movie journal",public:false,files:{"cinemate-data.json":{content}}});state.settings.gistId=gist.id;localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));$("#gistId").value=gist.id}localStorage.setItem("cinemate-last-sync",gist.updated_at||new Date().toISOString());const dirtyNow=localStorage.getItem("cinemate-local-dirty");if(dirtyAtStart&&dirtyNow===dirtyAtStart)localStorage.removeItem("cinemate-local-dirty");else if(dirtyNow&&dirtyNow!==dirtyAtStart)state.syncAgain=true;toast("Синхронізовано з GitHub Gist");keepGoing=state.syncAgain}catch(e){toast("Помилка синхронізації: "+e.message);keepGoing=false}}})();try{await state.syncPromise}finally{state.syncPromise=null}}
async function pullCloud(){if(!state.settings.ghToken||!state.settings.gistId)return;try{if(localStorage.getItem("cinemate-local-dirty")){toast("Знайдено локальні зміни — зберігаю їх у Gist замість перезапису");await syncCloud();return}const gist=await gistRequest("GET","https://api.github.com/gists/"+state.settings.gistId),f=gist.files?.["cinemate-data.json"];if(!f?.content)return;const lastSync=Date.parse(localStorage.getItem("cinemate-last-sync")||""),remoteUpdated=Date.parse(gist.updated_at||"");if(localStorage.getItem("cinemate-data")!==null&&Number.isFinite(lastSync)&&Number.isFinite(remoteUpdated)&&remoteUpdated<lastSync){toast("Gist повернув застарілу копію — залишив актуальні локальні дані");return}if(localStorage.getItem("cinemate-local-dirty")){toast("Під час завантаження з'явилися локальні зміни — зберігаю їх у Gist");await syncCloud();return}const data=JSON.parse(f.content);if(data.moodAnalyses)window.CineMateMood?.importCache?.(data.moodAnalyses);if(Array.isArray(data.items)){if(data.preferences){state.settings.excludedGenres=data.preferences.excludedGenres||state.settings.excludedGenres||[];state.settings.favoritePeople=data.preferences.favoritePeople||state.settings.favoritePeople||[];state.settings.dismissedRecommendations=data.preferences.dismissedRecommendations||state.settings.dismissedRecommendations||[];state.settings.recommendationFeedback=data.preferences.recommendationFeedback||state.settings.recommendationFeedback||{};state.settings.yearlyGoal=data.preferences.yearlyGoal||state.settings.yearlyGoal||{movie:30,tv:10};migrateRecommendationPreferences();localStorage.setItem("cinemate-settings",JSON.stringify(state.settings))}state.items=data.items.map(i=>({...i,status:i.status||"watchlist",lastSeason:Number(i.lastSeason||0),lastEpisode:Number(i.lastEpisode||0),seasonStats:Array.isArray(i.seasonStats)?i.seasonStats:[],collections:Array.isArray(i.collections)?i.collections:[],priority:Number(i.priority||3)}));localStorage.setItem("cinemate-data",JSON.stringify(state.items));render();renderCollections();renderCalendar();toast("Дані завантажено з Gist")}}catch(e){toast("Не вдалося завантажити Gist: "+e.message)}}
function scheduleSync(){clearTimeout(state.syncTimer);state.syncTimer=setTimeout(()=>{if(supabaseSession)syncSupabaseData();else if(state.settings.ghToken)syncCloud()},1800)}
function showView(name){document.querySelectorAll(".nav").forEach(n=>n.classList.toggle("active",n.dataset.view===name));document.querySelectorAll(".view").forEach(v=>v.classList.add("hidden"));$("#"+name+"View").classList.remove("hidden");if(name==="recommendations"){state.recView="recommendations";renderRecommendationTabs();recommendations();}if(name==="insights"){loadGenres().then(renderInsights)}if(name==="charts")loadCharts();if(name==="calendar")renderCalendar();if(name==="collections")renderCollections();if(name==="newEpisodes"){renderNewEpisodes();checkNewEpisodes(false)}}
$("#calendarGrid").addEventListener("click",e=>{const day=e.target.closest("[data-calendar-date]");if(!day)return;state.selectedCalendarDate=day.dataset.calendarDate;renderCalendar();});
document.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;if(b.dataset.add){const t=b.dataset.type,id=Number(b.dataset.add),x=state.searchResults.find(v=>v.id===id&&v.media_type===t)||state.recommendations.find(v=>v.id===id&&v.media_type===t);if(x)addItem(x,t);else tmdb(`/${t}/${id}`).then(x=>addItem(x,t)).catch(err=>toast(err.message))}if(b.dataset.detail)showDetails(Number(b.dataset.detail),b.dataset.type);if(b.dataset.playTrailer)playTrailer(b.dataset.playTrailer,b.dataset.trailerTitle||"Трейлер");if(b.dataset.seasonPreview!==undefined)loadSeasonPreview(b);if(b.dataset.edit)openEdit(Number(b.dataset.edit),b.dataset.type);if(b.dataset.close)$("#"+b.dataset.close).classList.add("hidden");if(b.dataset.person){const people=state.settings.favoritePeople||(state.settings.favoritePeople=[]),id=Number(b.dataset.person),idx=people.findIndex(v=>v.id===id);if(idx>=0)people.splice(idx,1);else people.push({id,name:b.dataset.personName,role:b.dataset.personRole});localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();showDetails(Number(document.querySelector("#detailContent [data-add]")?.dataset.add||0),document.querySelector("#detailContent [data-add]")?.dataset.type||"movie");toast(idx>=0?"Прибрано з улюблених":"Додано до улюблених")}if(b.dataset.recAction){const id=Number(b.dataset.recId),type=b.dataset.recType;if(b.dataset.recAction==="watchlist")addRecommendationToWatchlist(id,type);if(b.dataset.recAction==="watched")addRecommendationToWatched(id,type);if(b.dataset.recAction==="dismiss")dismissRecommendation(id,type);if(b.dataset.recAction==="restore")restoreRecommendation(b.dataset.recKey)}if(b.dataset.recView){setRecommendationView(b.dataset.recView)}if(b.dataset.collection!==undefined){state.activeCollection=b.dataset.collection;renderCollections()}if(b.dataset.rec){document.querySelectorAll("#"+(state.recView==="hidden"?"hiddenRecPane":"recPane")+" .rec-tab").forEach(x=>x.classList.toggle("active",x===b));if(state.recView==="hidden"){state.hiddenRecFilter=b.dataset.rec;renderHiddenRecommendations()}else{state.recFilter=b.dataset.rec;renderRecommendations(b.dataset.rec)}}});
$("#searchForm").addEventListener("submit",e=>{e.preventDefault();search()});document.querySelectorAll(".nav[data-view]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.view)));["#typeFilter","#statusFilter","#sortFilter","#yearFilter","#genreFilter","#ratingFilter"].forEach(s=>$(s).addEventListener("change",render));$("#refreshRecs").onclick=()=>recommendations();$("#refreshCharts").onclick=loadCharts;
$("#editStatus").addEventListener("change",()=>{$("#priorityWrap").style.display=$("#editStatus").value==="watchlist"?"block":"none"});$("#deleteLibraryItem").addEventListener("click",()=>{const form=$("#editForm");deleteLibraryItem(Number(form.dataset.id),form.dataset.type)});
$("#editForm").addEventListener("submit",e=>{e.preventDefault();const id=Number(e.currentTarget.dataset.id),type=e.currentTarget.dataset.type,it=itemFor(id,type);if(!it)return;const raw=$("#editRating").value,n=raw?Number(raw):null;if(n!==null&&(!Number.isInteger(n)||n<1||n>10)){toast("Оцінка має бути цілим числом від 1 до 10");return}it.status=$("#editStatus").value;it.priority=Number($("#editPriority").value||3);it.rating=n;const previousWatchedDate=it.watchedDate;it.watchedDate=$("#editDate").value;it.notes=$("#editNotes").value.trim();it.collections=[...new Set($("#editCollections").value.split(",").map(v=>v.trim()).filter(Boolean))];if(type==="tv"){const previous=episodePosition(it.lastSeason,it.lastEpisode),next=episodePosition($("#editSeason").value,$("#editEpisode").value);const ss=(it.seasonStats||[]).find(s=>Number(s.season)===next.season);if(next.season>0&&(!ss||next.episode>Number(ss.released??ss.total??0))){toast("Перевір номер сезону та серії за даними TMDB");return;}const viewingDate=$("#editDate").value||new Date().toISOString().slice(0,10);if(!Array.isArray(it.watchedEpisodeHistory))it.watchedEpisodeHistory=[];if(it.watchedEpisodeHistory.length===0&&previous.season>0&&previous.episode>0&&previousWatchedDate)it.watchedEpisodeHistory.push({season:previous.season,episode:previous.episode,date:previousWatchedDate});recordEpisodeProgress(it,previous,next,viewingDate);it.lastSeason=next.season;it.lastEpisode=next.episode;}if(it.status==="watched"&&!it.watchedDate)it.watchedDate=new Date().toISOString().slice(0,10);saveLocal();$("#editModal").classList.add("hidden");if(!$("#detailModal").classList.contains("hidden"))showDetails(id,type);toast("Твій запис оновлено")});
["#yearFilter","#genreFilter"].forEach(sel=>$(sel).addEventListener("change",render));
$("#genrePrefsBtn").onclick=async()=>{await loadGenres();renderGenrePreferences();$("#genreModal").classList.remove("hidden")};$("#saveGenrePrefs").onclick=()=>{state.settings.excludedGenres=[...document.querySelectorAll("#genrePreferenceList input:checked")].map(x=>Number(x.value));localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();$("#genreModal").classList.add("hidden");renderRecommendations();toast("Виключення жанрів збережено")};
$("#settingsBtn").onclick=()=>{window.CineMateMood?.status?.();$("#tmdbKey").value=state.settings.tmdbKey;$("#geminiKey").value=state.settings.geminiKey||"";$("#mdblistKey").value=state.settings.mdblistKey||"";$("#ghToken").value=state.settings.ghToken;$("#gistId").value=state.settings.gistId;$("#modal").classList.remove("hidden")};$("#closeModal").onclick=()=>$("#modal").classList.add("hidden");$("#saveSettings").onclick=()=>{state.settings={...state.settings,tmdbKey:$("#tmdbKey").value.trim(),geminiKey:$("#geminiKey").value.trim(),mdblistKey:$("#mdblistKey").value.trim(),ghToken:$("#ghToken").value.trim(),gistId:$("#gistId").value.trim()};localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));$("#modal").classList.add("hidden");toast("Налаштування збережено");if(supabaseSession)syncSupabaseData();else if(state.settings.ghToken&&state.settings.gistId)pullCloud()};$("#syncNow").onclick=()=>{if(supabaseSession)syncSupabaseData();else if(state.settings.ghToken)syncCloud();else toast("Увійди через Google для хмарної синхронізації")};$("#testMdbList").onclick=async()=>{const key=$("#mdblistKey").value.trim();if(!key){$("#mdblistStatus").textContent="Спочатку встав MDBList API key.";return}$("#mdblistStatus").textContent="Перевіряю ключ…";$("#testMdbList").disabled=true;try{const result=await testMdbListKey(key);const limit=result?.limits?.daily??result?.limit??null;$("#mdblistStatus").textContent="Підключення працює"+(limit?" · денний ліміт: "+limit:"");toast("MDBList API працює")}catch(e){$("#mdblistStatus").textContent=e.message;toast("MDBList: "+e.message)}finally{$("#testMdbList").disabled=false}};
$("#testGemini").onclick=async()=>{const key=$("#geminiKey").value.trim();if(!key){$("#geminiStatus").textContent="Спочатку встав Gemini API Key.";return}$("#geminiStatus").textContent="Перевіряю доступні моделі…";$("#testGemini").disabled=true;try{const result=await window.CineMateGemini.test(key);$("#geminiStatus").textContent="Підключення працює · модель "+result.model;toast("Gemini API працює")}catch(e){$("#geminiStatus").textContent="Помилка: "+e.message;toast("Gemini: "+e.message)}finally{$("#testGemini").disabled=false}};
$("#goalYear")?.addEventListener("change",renderYearGoals);
$("#saveGoals")?.addEventListener("click",()=>{state.settings.yearlyGoal={movie:Math.max(1,Number($("#movieGoal").value||30)),tv:Math.max(1,Number($("#tvGoal").value||10))};localStorage.setItem("cinemate-settings",JSON.stringify(state.settings));scheduleSync();renderYearGoals();toast("Кіноцілі збережено")});
$("#enableNotifications")?.addEventListener("click",async()=>{if(!("Notification" in window)){toast("Цей браузер не підтримує сповіщення");return}const permission=await Notification.requestPermission();toast(permission==="granted"?"Сповіщення увімкнено":"Дозвіл на сповіщення не надано")});
$("#addRewatch")?.addEventListener("click",()=>{const form=$("#editForm"),it=itemFor(Number(form.dataset.id),form.dataset.type);if(!it)return;const date=prompt("Дата повторного перегляду (РРРР-ММ-ДД)",new Date().toISOString().slice(0,10));if(!date)return;if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){toast("Вкажи дату у форматі РРРР-ММ-ДД");return}const raw=prompt("Оцінка за повторний перегляд (1–10), необов’язково","");let rating=null;if(raw!==null&&raw.trim()){rating=Number(raw);if(!Number.isInteger(rating)||rating<1||rating>10){toast("Оцінка має бути від 1 до 10");return}}it.rewatches=Array.isArray(it.rewatches)?it.rewatches:[];it.rewatches.push({date,rating});it.rewatches.sort((a,b)=>a.date.localeCompare(b.date));$("#rewatchList").innerHTML=it.rewatches.map(r=>`<div class="rewatch-entry">${formatDate(r.date)}${r.rating?` · ${r.rating}/10`:""}</div>`).join("");saveLocal();toast("Повторний перегляд додано")});
(async()=>{await loadLocal();const statusFilter=$("#statusFilter");if(statusFilter)statusFilter.value="watching";try{await initSupabase()}catch(e){toast("Supabase тимчасово недоступний: "+(e.message||"помилка авторизації"))}render();renderCollections();renderCalendar();await loadGenres();if(!supabaseSession&&state.settings.ghToken&&state.settings.gistId)await pullCloud();await loadMissingTvStatuses();render();renderCollections();if(state.settings.tmdbKey){await checkNewEpisodes(false);setInterval(()=>{if(document.visibilityState==="visible")checkNewEpisodes(false)},6*60*60*1000)}if("serviceWorker"in navigator)navigator.serviceWorker.register("./sw.js").catch(()=>{})})();
