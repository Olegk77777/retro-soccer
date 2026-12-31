// В памяти остаётся только одна пара из 36 футболистов. Кубок мира и
// Лига корон хранятся отдельно, даже когда открыты в разных вкладках.
import {createCup,currentGame,restoreCup,saveData,setLineup,recordGame,stagesFor,whenAndWhere} from './cup.js';
import {mountCupView} from './cup-view.js';
import {boxScore,dress,dressed,teamSheet} from './cup-memory.js';
import {el,pressed,active} from './menu-ui.js';
import {CONFIG} from './config.js';

const keys={cup:'football98.cup.1',league:'football98.league.1'};
const ticket=cup=>cup.seed+'-'+cup.round;
const kind=cup=>cup.version===3?'league':'cup';
function storage() {
  for(const id of ['localStorage','sessionStorage']){
    try {
      const db=window[id];
      db.setItem(keys.cup+'.check','1');
      db.removeItem(keys.cup+'.check');
      return {db,temporary:id==='sessionStorage'};
    } catch { /* Приватное окно может разрешать только текущую вкладку. */ }
  }
  return {};
}

export function mountCompetition(menu,pack,{side,mode}) {
  const {catalog,clubs=[],pair,venue,men}=pack, q=menu.query, {db,temporary}=storage();
  const modes={cup:catalog,league:clubs};
  const read=tab=>{
    try {return restoreCup(modes[tab],JSON.parse(db?.getItem(keys[tab])||'null'));}
    catch {return null;}
  };
  const defaultTab=pack.teams[0].club?'league':'cup';
  let tab=clubs.length && q.has('league')?'league':q.has('cup')?'cup':defaultTab;
  let cup=read(tab), live=null, warning='';
  // Заявки обеих сторон на ближайший матч: отстранённых заменяют запасные.
  const sheets=event=>men ? pair.map(id=>teamSheet(event,men,id)) : [];
  // На странице не обычный состав: кто-то отстранён или отдыхает.
  const usual=pack.teams.map(t=>t.squad);
  const altered=()=>pack.teams.some((t,i)=>t.out?.length || t.squad.some((p,k)=>p!==usual[i][k]));
  const save=next=>{
    try {
      if(!db)throw Error('storage');
      db.setItem(keys[kind(next)],JSON.stringify(saveData(next)));
      warning='';
      return true;
    } catch {
      warning='Браузер не сохранил турнир. Проверь доступ к хранилищу.';
      return false;
    }
  };
  const pick=el('sg-pair'), open=el('sg-cup'), gate=el('sound-gate'), again=el('sg-continue');
  // Строка «Продолжить» на обложке. Турнир с афиши в ней не повторяем.
  const resume=()=>{
    const list=Object.keys(modes).filter(id=>!live || id!==kind(live)).map(read).filter(c=>c && currentGame(c));
    const [c]=list;
    again.hidden=!c;
    if(!c)return;
    const name=c=>kind(c)==='league'?'Лига корон':'Кубок мира';
    // Строка узкая, полное название стадии в неё не входит.
    const stage=stagesFor(c)[c.round].split(' · ')[0];
    again.lastChild.textContent=list.length>1?list.map(name).join(' · '):
      name(c)+' · '+(currentGame(c).bronze?'3-е место':{'1/8 финала':'1/8','Четвертьфинал':'1/4','Полуфинал':'1/2'}[stage]||stage);
    again.onclick=()=>show(kind(c));
  };
  const update=(event=null)=>{
    live=event;
    const game=event && currentGame(event);
    const stage=game?.bronze?'Матч за 3-е место':game && stagesFor(event)[event.round];
    const title=game?[event.version===3?'Лига корон':'Кубок мира',stage,whenAndWhere(game)].filter(Boolean).join(' · '):venue;
    pack.venue=title;
    el('mc-venue').textContent=el('sg-venue').textContent=title;
    pick.textContent=game?'К таблице':'Сменить команды';
    gate.classList.toggle('cup-fixture',!!game);
    for(const [i,b] of [...el('side-modes').children].entries())
      b.disabled=!!game && i<2 && pair[i]!==event.player;
    resume();
    pressed(open,!!game);
    pressed(el('sg-match'),!game && !menu.series);
    if(game) {
      mode(false);
      pressed(el('sg-match'),false);
      side(pair[0]===event.player?'home':'away');
    }
  };
  function address(event=null,board=false){
    const url=new URL(location.href);
    for(const key of ['friendly','mode','cup','league'])url.searchParams.delete(key);
    if(event)url.searchParams.set(kind(event),ticket(event));
    else if(board)url.searchParams.set(tab,'1');
    return url;
  }
  const detach=(board=false)=>{
    if(live)update();
    history.replaceState(null,'',address(null,board));
  };
  const navigate=(ids,event=null)=>{
    const url=address(event);
    url.searchParams.set('pair',ids.join('-'));
    if(event)url.searchParams.delete('side');
    else url.searchParams.set('side',gate.dataset.side);
    url.searchParams.set('sound',active(el('sg-sound'))?'1':'0');
    url.searchParams.set('start','1');
    location.assign(url);
  };
  el('competitions').addEventListener('close',resume);
  const view=mountCupView([...catalog,...clubs],pair,{
    get cup(){return cup;},
    get league(){return tab==='league';},
    get side(){return gate.dataset.side;},
    choose:side,
    hasClubs:!!clubs.length, men,
    // Свой состав на ближайший матч. Обычный отдельно не запоминаем.
    lineup(xi) {
      const stored=read(tab);
      if(stored && ticket(stored)!==ticket(cup)){
        warning='Турнир уже изменён в другой вкладке. Здесь показано последнее сохранение.';
        cup=stored;
        return view.show('cup');
      }
      setLineup(cup,null);
      const plain=teamSheet(cup,men,cup.player).xi.map(p=>p.number);
      if(xi && xi.join()!==plain.join())setLineup(cup,xi);
      save(cup);
    },
    get warning(){return warning;},
    note:!db?'Для турнира нужен доступ к хранилищу браузера.':
      temporary?'Сохранение действует в этой вкладке':'Автосохранение после каждого матча',
    show,
    create(id) {
      const next=createCup(modes[tab],id,Math.floor(Math.random()*4294967296));
      if(save(next)){cup=next;detach(true);}
      view.show('cup');
    },
    friendly(ids) {
      if(ids.join()!==pair.join() || altered())return navigate(ids);
      detach();
      mode(false);
      view.close();
      el('sg-yes').click();
    },
    prepare(){
      const game=currentGame(cup);
      if(game.a!==pair[0] || game.b!==pair[1] ||
        !sheets(cup).every((sheet,i)=>dressed(pack.teams[i],sheet)))return navigate([game.a,game.b],cup);
      history.replaceState(null,'',address(cup));
      update(cup);
      view.close();
      el('sg-yes').click();
    },
  });
  function show(page=live?kind(live):tab){
    if(page==='cup' || page==='league')tab=page;
    if(page==='friendly')tab=defaultTab;
    if(page==='clubs')tab='league';
    cup=read(tab);
    // Просмотр второго турнира не должен снять первый с афиши.
    if(live && kind(live)===tab && (!cup || !currentGame(cup) || ticket(live)!==ticket(cup)))detach();
    view.show(page==='friendly'||page==='clubs'?'friendly':'cup');
  }
  // Поле собрано с прежним составом, если его сменили в таблице и вернулись
  // на афишу или остались на ней для товарищеского матча после турнирного.
  gate.addEventListener('click',e=>{
    if(!e.target.closest('#sg-yes') || menu.series)return;
    const now=live && read(kind(live));
    const old=live ? now && ticket(now)===ticket(live) && !sheets(now).every((s,i)=>dressed(pack.teams[i],s)) : altered();
    if(!old)return;
    e.stopImmediatePropagation();
    navigate(pair,now);
  },true);
  open.onclick=()=>show();
  pick.onclick=()=>show(live?kind(live):'friendly');
  el('sg-match').onclick=()=>show('friendly');
  el('sg-penalties').onclick=()=>{detach();mode(true);};
  resume();
  const game=cup && currentGame(cup);
  if(game && q.get(tab)===ticket(cup) && game.a===pair[0] && game.b===pair[1]) {
    // До альбома и стадиона: дальше заявка уже одна для всех экранов.
    for(const [i,sheet] of sheets(cup).entries())dress(pack.teams[i],sheet);
    update(cup);
  }
  else if(q.has(tab))show(tab);
  else if(q.has('friendly'))show(q.get('friendly')==='clubs' && clubs.length?'clubs':'friendly');
  return {
    view, show,
    begin(){
      if(!live)return null;
      const token=ticket(live), source=kind(live), game=currentGame(live);
      const squads=sheets(live), ready=squads.map(s=>new Map([...s.xi,...s.bench].map(p=>[p.number,s.condition(p)])));
      const last=live.round===stagesFor(live).length-1;   // после матчей за медали пропускать нечего
      let finished=false;
      return {
        league:source==='league',first:game.first,
        knockout:game.group==null && !game.opening,
        condition:(side,number)=>ready[side]?.get(number) ?? 1,
        // Лишает ли эта карточка следующего матча: предупреждения копятся по турам.
        misses:(side,number,kind)=>!last && !!squads[side] && (kind!=='yellow' ||
          squads[side].record({number})?.caution+1>=CONFIG.cup.yellows),
        absent:[],
        finish(m){
          if(finished)return;
          const stored=read(source);
          if(!stored || ticket(stored)!==token || currentGame(stored)?.a!==pair[0] || currentGame(stored)?.b!==pair[1]){
            warning='Турнир уже изменён в другой вкладке. Сохранённый результат оставлен без изменений.';
            return;
          }
          const f=m.fixture;
          recordGame(stored,{score:m.score,pens:f.series?.score,forfeit:f.abandoned,
            golden:!f.abandoned && !game.first && f.period>2 && !f.series,
            extra:!!game.first && f.period>2, squad:men && boxScore(m)});
          finished=save(stored);
          // Кого не будет в следующем матче. Выбывшей команде это уже не важно.
          if(men && currentGame(stored))this.absent=teamSheet(stored,men,stored.player).out.map(p=>p.name);
        },
        home(){tab=source;detach(true);show(source);}
      };
    }
  };
}
