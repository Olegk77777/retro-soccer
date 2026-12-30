// Экран турнира работает ещё до загрузки стадиона.
import {el,icon,pressed,stepFocus,spatialFocus} from './menu-ui.js';
import {paintFlag,caption} from './telecast.js';
import {currentGame,standings,thirds,stages,podium,winner} from './cup.js';

const letters='ABC';
function tag(type,cls='',text='') {
  const node=document.createElement(type);
  node.className=cls;
  node.textContent=text;
  return node;
}
function button(title,fn,cls='') {
  const b=tag('button',cls,title);
  b.type='button';
  b.onclick=fn;
  return b;
}
function flag(t) {
  const mark=tag('i');
  paintFlag(mark,t);
  return mark;
}
function action(text,fn) {
  const b=button(text,fn,'primary');
  b.append(icon('right'));
  return b;
}

export function mountCupView(teams,pair,ctrl) {
  const panel=el('competitions'), main=el('cup-content'), closeButton=el('cup-close');
  const team=id=>teams.find(t=>t.id===id);
  const tabs=[el('cup-tab'),el('friendly-tab')];
  let page,selected,first,opener;
  tabs[0].onclick=()=>show('cup');
  tabs[1].onclick=()=>show('friendly');
  closeButton.onclick=back;
  const focus=b=>b.focus({preventScroll:true});

  function close(){
    panel.hidden=true;
    focus(opener?.isConnected && opener.closest('#sound-gate') ? opener:el('sg-cup'));
  }
  function back(){
    if(page==='new' && ctrl.cup)return show('cup');
    if(page==='opponent')return show('friendly');
    close();
  }
  function show(next){
    if(panel.hidden)opener=document.activeElement;
    panel.hidden=false;
    page=next==='cup' && !ctrl.cup?'new':next;
    const friendly=page==='friendly'||page==='opponent';
    tabs.forEach((b,i)=>pressed(b,!!i===friendly));
    main.replaceChildren();
    if(ctrl.warning)main.append(tag('p','cup-warning',ctrl.warning));
    if(page==='cup')board(ctrl.cup);
    else picker(friendly);
    panel.scrollTop=0;
  }
  function picker(friendly) {
    const away=page==='opponent';
    selected=away?(pair[1]===first?pair[0]:pair[1]):pair[0];
    const header=tag('div','cup-heading');
    header.append(tag('h2','',away?'Соперник для сборной «'+team(first).country+'»':friendly?'Выбери хозяев':'Выбери сборную'),
      tag('span','cup-note',friendly?'Один матч · любая пара':'12 сборных · 3 группы · 26 матчей'));
    const wrap=tag('div','cup-pick'), grid=tag('div','cup-grid'), scout=tag('div','cup-scout');
    const buttons=teams.map(t=>{
      const b=button('',()=>pick(t));
      const name=tag('span','',t.country);
      name.append(tag('small','',t.scheme));
      b.append(flag(t),name);
      b.disabled=away && t.id===first;
      b.dataset.team=t.id;
      grid.append(b);
      return b;
    });
    const draw=()=>{
      if(away)return ctrl.friendly([first,selected]);
      if(friendly){first=selected;show('opponent');return;}
      if(ctrl.cup && currentGame(ctrl.cup)){
        const box=tag('div','cup-confirm');
        box.append(tag('strong','','Заменить текущий турнир?'),tag('span','','Сыгранные матчи этой сборной будут потеряны.'),
          button('Вернуться к турниру',()=>show('cup'),'cup-link'),button('Начать заново',()=>ctrl.create(selected),'primary'));
        scout.replaceChildren(box);
        box.querySelector('button').focus();
      } else ctrl.create(selected);
    };
    const go=action(away?'На афишу':friendly?'К сопернику':'Жеребьёвка',draw);
    function pick(t){
      selected=t.id;
      buttons.forEach(b=>pressed(b,b.dataset.team===selected));
      const title=tag('h3','',t.name);
      const leader=tag('div','cup-star','№'+t.number+'  '+caption(t.star));
      const ratings=tag('div','cup-ratings');
      for(const [name,value] of [['Атака',t.attack],['Центр',t.middle],['Защита',t.defence]]){
        const mark=tag('span','',name);
        mark.append(tag('b','',value));
        ratings.append(mark);
      }
      const info=tag('div','cup-info');
      info.append(tag('strong','',t.scheme+' · '+t.title),tag('p','',t.description));
      const identity=tag('div','cup-id');
      identity.append(flag(t),title,leader);
      scout.replaceChildren(identity,ratings,info,go);
      if(document.activeElement?.matches('[data-team]') && matchMedia('(max-width: 700px)').matches)
        go.focus();
    }
    wrap.append(grid,scout);
    main.append(header,wrap);
    const note=tag('p','cup-note',friendly?'После выбора пары на афише можно сменить сторону или включить режим зрителя.':
      'В четвертьфинал пройдут по две сборные из каждой группы и две лучшие с третьих мест. В плей-офф при ничьей играем до золотого гола, максимум 2 × 15 минут. Затем пенальти.');
    main.append(note);
    if(!friendly)main.append(tag('small','cup-note',ctrl.note));
    pick(team(selected));
    focus(buttons.find(b=>b.dataset.team===selected));
  }
  function board(cup) {
    const game=currentGame(cup), medals=podium(cup);
    const hero=tag('div','cup-hero'), call=tag('div','cup-call');
    const you=team(cup.player);
    const reset=button('Новый турнир',()=>show('new'),'cup-link');
    let primary=reset;
    if(game) {
      const stage=game.bronze?'За 3-е место':stages[cup.round];
      const line=tag('div','cup-pair');
      line.append(flag(team(game.a)),team(game.a).country,tag('i','','—'),team(game.b).country,flag(team(game.b)));
      call.append(tag('span','cup-note',(game.group!=null?'Группа '+letters[game.group]+'  ·  ':'')+stage+'  ·  Вы играете за сборную «'+you.country+'»'),line);
      primary=action('К матчу',ctrl.prepare);
      hero.append(call,primary);
    } else {
      const place=medals.indexOf(cup.player);
      const title=place===0?'Кубок ваш!':place>0?(place+1)+'-е место':
        cup.results.length===6?'4-е место':cup.results.length===3?'Групповой этап':'Четвертьфинал';
      call.append(tag('span','cup-note','Турнир завершён · '+you.country+' · '+title),tag('h2','','Чемпион · '+team(medals[0]).country));
      const medalsLine=tag('div','cup-medals');
      medals.forEach((id,i)=>medalsLine.append(flag(team(id)),(i+1)+'  '+team(id).country));
      call.append(medalsLine);
      hero.append(call,reset);
    }
    const views=tag('div','cup-toggle'), details=tag('div','cup-data');
    const labels=['Группы','Матчи','Плей-офф'];
    const buttons=labels.map((label,i)=>button(label,()=>select(i)));
    function select(i){
      buttons.forEach((b,k)=>pressed(b,k===i));
      details.replaceChildren();
      if(i===0)groups(details,cup);
      else if(i===1)fixtures(details,cup,0,3);
      else fixtures(details,cup,3,6);
    }
    views.append(...buttons);
    if(game)views.append(reset);
    main.append(hero,views,details,tag('p','cup-note',ctrl.note));
    select(cup.round>=3?2:0);
    focus(primary);
  }
  function groups(root,cup){
    const grid=tag('div','cup-tables');
    const extra=thirds(cup);
    cup.groups.forEach((ids,i)=>{
      const box=tag('section','cup-table');
      const heading=tag('div','cup-row cup-head');
      heading.append(tag('b','','Группа '+letters[i]),...['И','Мячи','±','О'].map(x=>tag('span','',x)));
      box.append(heading);
      for(const [k,r] of standings(cup,i).entries()){
        const t=team(r.id), row=tag('div','cup-row');
        const name=tag('span','cup-country');
        name.append(flag(t),t.country);
        row.classList.toggle('mine',t.id===cup.player);
        row.classList.toggle('through',k<2 || k===2 && extra[2].id!==t.id && cup.round>=3);
        row.append(name,tag('span','',r.played),tag('span','',r.for+':'+r.against),
          tag('span','',(r.diff>0?'+':'')+r.diff),tag('b','',r.points));
        box.append(row);
      }
      grid.append(box);
    });
    root.append(grid,tag('p','cup-note',cup.round>=3?'С третьих мест прошли '+extra.slice(0,2).map(r=>team(r.id).country).join(' и ')+'.':
      'В четвертьфинале сыграют по две сборные из каждой группы и две лучшие с третьих мест.'),
      tag('p','cup-note','При равенстве очков учитываются разница мячей, забитые голы, те же показатели в личных встречах и жребий.'));
  }
  function fixtures(root,cup,from,end){
    const grid=tag('div','cup-tables');
    for(let i=from;i<end;i++){
      const box=tag('section','cup-table');
      box.append(tag('b','cup-head',i===5?'Матчи за медали':stages[i]));
      for(const game of cup.rounds[i]||[]){
        const row=tag('div','cup-game');
        const score=game.score?.join(':')||'—';
        if(game.a===cup.player || game.b===cup.player)row.classList.add('mine');
        if(i===5)box.append(tag('small','cup-note',game.bronze?'За 3-е место':'Финал'));
        const a=team(game.a),b=team(game.b);
        const side=t=>tag('span',winner(game)===t.id?'won':'',t.country);
        row.append(side(a),flag(a),tag('b','',score),flag(b),side(b));
        if(game.pens || game.golden || game.forfeit)row.append(tag('small','cup-note',game.pens?'Пенальти '+game.pens.join(':'):game.golden?'Золотой гол':'Технический результат'));
        box.append(row);
      }
      if(!cup.rounds[i])box.append(tag('p','cup-note','Пары определятся после '+['группового этапа','четвертьфиналов','полуфиналов'][i-3]));
      grid.append(box);
    }
    root.append(grid);
  }
  return {show,close,navigate(key,backwards){
    if(key==='Escape')back();
    else if(key==='Tab')stepFocus(panel,backwards);
    else if(key==='PageDown' || key==='PageUp')panel.scrollTop+=panel.clientHeight*(key==='PageDown'?.72:-.72);
    else if(key.startsWith('Arrow')){
      const move=key==='ArrowDown'?1:key==='ArrowUp'?-1:0;
      const canScroll=move>0 ? panel.scrollTop+panel.clientHeight<panel.scrollHeight-1 : panel.scrollTop>0;
      if(move && canScroll && document.activeElement?.closest('.cup-toggle'))panel.scrollTop+=move*panel.clientHeight*.5;
      else spatialFocus(panel,key,closeButton);
    }
    else if(key===' ' || key==='Enter'){
      const b=document.activeElement;
      if(panel.contains(b) && b.matches('button'))b.click();
    }
  }};
}
