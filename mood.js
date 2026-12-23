(()=>{
 const cache=new Map();
 const traits=[
  ["tension","Напруженість","◈"],["fear","Страх","☾"],["comedy","Комедійність","✳"],["emotion","Емоційність","♡"],["dynamics","Динамічність","➤"],["romance","Романтика","♥"],["gloom","Похмурість","◐"]
 ];
 const genres={
  28:{dynamics:34,tension:8},12:{dynamics:20,emotion:8},16:{comedy:12,emotion:12},35:{comedy:48},80:{tension:18,emotion:22,gloom:18},99:{emotion:14},18:{emotion:38,gloom:10},10751:{emotion:16,romance:12},14:{dynamics:14,tension:12},36:{emotion:18,tension:8},27:{fear:62,tension:34,gloom:22},10402:{emotion:18},9648:{tension:42,gloom:8},10749:{romance:62,emotion:18},878:{dynamics:14,tension:12},10770:{emotion:10},53:{tension:58,gloom:16},10752:{tension:24,dynamics:22,emotion:18,gloom:12},37:{dynamics:18,tension:8},10759:{dynamics:38,tension:14},10762:{comedy:10,emotion:8},10765:{tension:10,dynamics:16},10766:{emotion:34,romance:14},10767:{comedy:20},10768:{tension:18,emotion:18,gloom:8}
 };
 const words={
  tension:{thriller:30,suspense:38,mystery:15,investigation:18,detective:14,conspiracy:24,survival:28,hostage:30,revenge:16,crime:12,psychological:20},
  fear:{horror:38,haunted:35,ghost:34,demon:38,zombie:34,slasher:40,supernatural:18,monster:22,witch:16,paranormal:26,"serial killer":30},
  comedy:{comedy:42,humor:38,satire:30,parody:38,slapstick:40,absurd:24,spoof:34,funny:30},
  emotion:{family:18,friendship:16,grief:32,loss:26,"coming of age":22,redemption:18,trauma:26,emotional:28,biography:12},
  dynamics:{action:28,chase:24,war:18,adventure:18,heist:20,"martial arts":26,superhero:20,disaster:22,racing:24,explosion:16},
  romance:{romance:40,love:32,relationship:22,"romantic comedy":30,wedding:22,dating:20,marriage:16},
  gloom:{dark:28,dystopia:30,"post apocalyptic":28,bleak:34,revenge:12,death:20,tragedy:32,psychological:12,war:12,corruption:16}
 };
 const norm=s=>String(s||"").toLowerCase().replace(/[-_]/g," ").trim();
 const level=v=>v<18?"Низький":v<42?"Помірний":v<68?"Виражений":"Високий";
 function calculate(genreIds,keywords,overview){
  const scores={tension:5,fear:5,comedy:5,emotion:5,dynamics:5,romance:5,gloom:5};
  (genreIds||[]).forEach(id=>Object.entries(genres[id]||{}).forEach(([k,v])=>scores[k]+=v));
  const text=(keywords||[]).map(x=>norm(x.name)).join(" ")+" "+norm(overview);
  Object.entries(words).forEach(([trait,terms])=>Object.entries(terms).forEach(([term,weight])=>{if(text.includes(term))scores[trait]+=weight}));
  Object.keys(scores).forEach(k=>scores[k]=Math.max(0,Math.min(100,Math.round(scores[k]))));
  return scores;
 }
 function render(scores,source){
  let rows="";
  traits.forEach(([key,name,icon])=>{const v=scores[key];rows+='<div class="mood-row mood-'+key+'"><div class="mood-label"><span class="mood-icon">'+icon+'</span><span>'+name+'</span></div><span class="mood-level">'+level(v)+'</span><div class="mood-track"><i style="width:'+v+'%"></i></div></div>'});
  return '<section class="mood-panel"><div class="mood-heading"><div><p class="mood-eyebrow">CINEMATE · MOOD PROFILE</p><h3>Атмосфера та настрій</h3></div><span class="mood-source">ⓘ '+source+'</span></div><div class="mood-grid">'+rows+'</div><p class="mood-note">Автоматична орієнтовна оцінка за жанрами, ключовими словами й описом TMDB. Це не експертні чи користувацькі рейтинги.</p></section>';
 }
 const original=showDetails;
 showDetails=async function(id,type){
  await original(id,type);
  const root=document.querySelector("#detailContent"),more=root&&root.querySelector(".detail-more");
  if(!root||!more)return;
  more.insertAdjacentHTML("beforebegin",'<section class="mood-panel mood-loading"><div class="mood-heading"><div><p class="mood-eyebrow">CINEMATE · MOOD PROFILE</p><h3>Атмосфера та настрій</h3></div></div><p>Аналізуємо жанри та ключові слова…</p></section>');
  try{
   let result=cache.get(type+":"+id);
   if(!result){
    const response=await tmdb(type==="tv"?"/tv/"+id+"/keywords":"/movie/"+id+"/keywords");
    const meta=await tmdb("/"+type+"/"+id);
    result=calculate((meta.genres||[]).map(g=>g.id),response.keywords||response.results||[],meta.overview||"");
    cache.set(type+":"+id,result);
   }
   const panel=root.querySelector(".mood-panel");
   if(panel)panel.outerHTML=render(result,"Оцінка TMDB");
  }catch(e){
   const panel=root.querySelector(".mood-panel");
   if(panel)panel.outerHTML='<section class="mood-panel"><h3>Атмосфера та настрій</h3><p class="mood-note">Не вдалося отримати ключові слова TMDB. Спробуй відкрити картку ще раз.</p></section>';
  }
 };
 const css='.mood-panel{margin:18px 0 20px;padding:20px 22px;border:1px solid rgba(255,255,255,.09);border-radius:18px;background:linear-gradient(145deg,rgba(27,35,52,.92),rgba(17,23,36,.88));box-shadow:0 12px 32px rgba(0,0,0,.16)}.mood-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;margin-bottom:18px}.mood-eyebrow{margin:0 0 5px;color:#8da9d1;font-size:9px;font-weight:800;letter-spacing:.16em}.mood-heading h3{margin:0;font-size:18px;color:#f3f5fa}.mood-source{font-size:10px;color:#aebbd0;white-space:nowrap}.mood-grid{display:grid;grid-template-columns:1fr 1fr;gap:15px 24px}.mood-row{min-width:0;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:7px 10px;align-items:center}.mood-label{display:flex;align-items:center;gap:8px;color:#e4e9f2;font-size:12px;font-weight:650;min-width:0}.mood-icon{width:22px;height:22px;display:grid;place-items:center;border-radius:7px;background:rgba(255,255,255,.07);color:#b8c9e5;font-size:14px}.mood-level{font-size:10px;color:#aebbd0;text-align:right;white-space:nowrap}.mood-track{grid-column:1/-1;height:7px;border-radius:20px;background:rgba(255,255,255,.09);overflow:hidden}.mood-track i{display:block;height:100%;border-radius:20px;background:linear-gradient(90deg,#5678a8,#a7c5ef);box-shadow:0 0 12px rgba(115,160,220,.24)}.mood-fear .mood-track i,.mood-gloom .mood-track i{background:linear-gradient(90deg,#655c91,#b2a2dc)}.mood-comedy .mood-track i,.mood-romance .mood-track i{background:linear-gradient(90deg,#9b7590,#e4b3cf)}.mood-emotion .mood-track i{background:linear-gradient(90deg,#9b6e80,#e5a7b7)}.mood-dynamics .mood-track i{background:linear-gradient(90deg,#8c7653,#e4c38a)}.mood-note{margin:17px 0 0;color:#8e9bb0;font-size:10px;line-height:1.5}.mood-loading{color:#aebbd0;font-size:12px}@media(max-width:600px){.mood-panel{padding:16px 14px;margin:14px 0 18px}.mood-grid{grid-template-columns:1fr;gap:12px}.mood-heading h3{font-size:16px}}';
 const style=document.createElement("style");style.textContent=css;document.head.appendChild(style);
})();