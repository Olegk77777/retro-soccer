// В памяти остаётся только одна пара из 36 футболистов. При смене пары
// загружаем новую афишу, сохраняя настройки и ход розыгрыша независимо.
import {createCup,currentGame,restoreCup,saveData,recordGame,stagesFor,whenAndWhere} from './cup.js';
import {mountCupView} from './cup-view.js';
import {el,pressed,active} from './menu-ui.js';

const key='football98.cup.1';
const ticket=cup=>cup.seed+'-'+cup.round;
function storage() {
  for(const id of ['localStorage','sessionStorage']){
    try {
      const db=window[id];
      db.setItem(key+'.check','1');
      db.removeItem(key+'.check');
      return {db,temporary:id==='sessionStorage'};
    } catch { /* Приватное окно может разрешать только текущую вкладку. */ }
  }
  return {};
}

export function mountCompetition(menu,pack,{side,mode}) {
  const teams=pack.catalog, q=menu.query, {db,temporary}=storage();
  const read=()=>{
    try {return restoreCup(teams,JSON.parse(db?.getItem(key)||'null'));}
    catch {return null;}
  };
  let cup=read(), live=null, warning='';
  const save=next=>{
    try {
      if(!db)throw Error('storage');
      db.setItem(key,JSON.stringify(saveData(next)));
      cup=next;
      return true;
    } catch {
      warning='Браузер не сохранил турнир. Проверь доступ к хранилищу.';
      return false;
    }
  };
  const pair=pack.pair;
  const pick=el('sg-pair'), open=el('sg-cup'), gate=el('sound-gate');
  const venue=pack.venue;
  const update=(game=null)=>{
    live=game;
    const stage=game?.bronze?'Матч за 3-е место':game && stagesFor(cup)[cup.round];
    const title=game?['Кубок мира',stage,whenAndWhere(game)].filter(Boolean).join(' · '):venue;
    pack.venue=title;
    el('mc-venue').textContent=el('sg-venue').textContent=title;
    pick.textContent=game?'К таблице':'Выбрать сборные';
    gate.classList.toggle('cup-fixture',!!game);
    for(const [i,b] of [...el('side-modes').children].entries())
      b.disabled=!!game && i<2 && pair[i]!==cup.player;
    pressed(open,!!game);
    pressed(el('sg-match'),!game && !menu.series);
    if(game) {
      mode(false);
      pressed(el('sg-match'),false);
      side(pair[0]===cup.player?'home':'away');
    }
  };
  const detach=(board=false)=>{
    if(live)update();
    const url=new URL(location.href);
    url.searchParams.delete('friendly');
    url.searchParams.delete('mode');
    if(board)url.searchParams.set('cup','1');else url.searchParams.delete('cup');
    history.replaceState(null,'',url);
  };
  const navigate=(ids,token)=>{
    const url=new URL(location.href);
    url.searchParams.set('pair',ids.join('-'));
    url.searchParams.delete('friendly');
    url.searchParams.delete('side');
    url.searchParams.delete('mode');
    url.searchParams.set('sound',active(el('sg-sound'))?'1':'0');
    if(token)url.searchParams.set('cup',token);else url.searchParams.delete('cup');
    location.assign(url);
  };
  const view=mountCupView(teams,pair,{
    get cup(){return cup;},
    get warning(){return warning;},
    note:!db?'Для турнира нужен доступ к хранилищу браузера.':
      temporary?'Сохранение действует в этой вкладке':'Автосохранение после каждого матча',
    create(id) {
      const next=createCup(teams,id,Math.floor(Math.random()*4294967296));
      if(save(next)){warning='';detach(true);}
      view.show('cup');
    },
    friendly(ids) {
      if(ids.join()!==pair.join())return navigate(ids);
      detach();
      mode(false);
      view.close();
      el('sg-yes').focus({preventScroll:true});
    },
    prepare(){
      const game=currentGame(cup);
      if(game.a!==pair[0] || game.b!==pair[1])return navigate([game.a,game.b],ticket(cup));
      const url=new URL(location.href);
      url.searchParams.delete('friendly');
      url.searchParams.set('cup',ticket(cup));
      history.replaceState(null,'',url);
      update(game);
      view.close();
      el('sg-yes').focus({preventScroll:true});
    },
  });
  function show(page='cup'){
    cup=read();
    if(live && (!cup || !currentGame(cup) || new URL(location.href).searchParams.get('cup')!==ticket(cup)))detach();
    view.show(page);
  }
  open.onclick=()=>show();
  pick.onclick=()=>show(live?'cup':'friendly');
  el('sg-match').onclick=()=>show('friendly');
  el('sg-penalties').onclick=()=>{detach();mode(true);};
  const game=cup && currentGame(cup);
  if(game && q.get('cup')===ticket(cup) && game.a===pair[0] && game.b===pair[1])update(game);
  else if(q.has('cup'))show();
  else if(q.has('friendly'))show('friendly');
  return {
    view, show,
    begin(){
      if(!live)return null;
      const token=ticket(cup);
      let finished=false;
      return {
        knockout:live.group==null,
        finish(m){
          if(finished)return;
          const stored=read();
          if(!stored || ticket(stored)!==token || currentGame(stored)?.a!==pair[0] || currentGame(stored)?.b!==pair[1]){
            warning='Турнир уже изменён в другой вкладке. Сохранённый результат оставлен без изменений.';
            return;
          }
          const f=m.fixture;
          recordGame(stored,{score:m.score,pens:f.series?.score,forfeit:f.abandoned,
            golden:!f.abandoned && f.period>2 && !f.series});
          finished=save(stored);
        },
        home(){detach();show();}
      };
    }
  };
}
