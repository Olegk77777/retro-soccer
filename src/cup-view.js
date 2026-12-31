// Экран турнира работает ещё до загрузки стадиона.
import {el,icon,pressed,stepFocus,spatialFocus} from './menu-ui.js';
import {caption} from './telecast.js';
import {changing} from './strips.js';
import {currentGame,standings,thirds,stagesFor,whenAndWhere,podium,winner} from './cup.js';

import {aggregate,runnersUp} from './europe.js';
import {clubGroups,dates} from '../data/europe98.js';
import {draw98,last16,july98} from '../data/france98.js';
import {tag,button,flag,goalBoard,readiness,authors,scorersView,squadView,heroCard} from './cup-people.js';

const letters='ABCDEFGH';
function action(text,fn) {
  const b=button(text,fn,'primary');
  b.append(icon('right'));
  return b;
}

export function mountCupView(teams,pair,ctrl) {
  const panel=el('competitions'), main=el('cup-content'), closeButton=el('cup-close'), {men}=ctrl;
  const team=id=>teams.find(t=>t.id===id);
  const tabs=[el('cup-tab'),el('league-tab'),el('friendly-tab')];
  let page,opener,clubs,slot=0,chosen,turn;
  tabs[0].onclick=()=>ctrl.show('cup');
  tabs[1].hidden=!ctrl.hasClubs;
  tabs[1].onclick=()=>ctrl.show('league');
  tabs[2].onclick=()=>show('friendly',clubs);
  closeButton.onclick=back;
  const focus=b=>b.focus({preventScroll:true});

  function close(){
    panel.hidden=true;
    panel.dispatchEvent(new Event('close'));
    focus(opener?.isConnected && opener.closest('#sound-gate') ? opener:el('sg-cup'));
  }
  function back(){
    if(page==='new' && ctrl.cup)return show('cup');
    if(page==='friendly' && slot)return turn(0,true);
    close();
  }
  function show(next,clubList=ctrl.league){
    if(panel.hidden)opener=document.activeElement;
    panel.hidden=false;
    page=next==='cup' && !ctrl.cup?'new':next;
    const friendly=page==='friendly';
    clubs=clubList;
    panel.classList.toggle('league',clubs);
    panel.classList.toggle('picking',page!=='cup');
    tabs.forEach((b,i)=>pressed(b,i===(friendly?2:clubs?1:0)));
    main.replaceChildren();
    if(ctrl.warning)main.append(tag('p','cup-warning',ctrl.warning));
    if(page==='cup')board(ctrl.cup);
    else picker(friendly);
    panel.scrollTop=0;
    const current=document.activeElement;
    if(current?.matches('[data-team]') && (document.body.classList.contains('menu-pad') || current.matches(':focus-visible')))
      current.scrollIntoView({block:'nearest'});
  }
  // Карточка команды. Линии сравниваем от 70: ниже в каталоге никого нет,
  // от нуля все полоски вышли бы одинаковыми.
  function card(t,side,kit) {
    const identity=tag('div','cup-id'), headshot=tag('img','cup-photo');
    headshot.alt='';
    headshot.src=(t.portrait.includes('-gk-')?t.portrait:'./textures/tv/cup-'+t.id+(kit?'-alt':'')+'-0.webp')
      .replace(/-0\.webp$/,'-'+side+'.webp')+new URL(import.meta.url).search;
    identity.append(headshot,flag(t));
    if(t.club)identity.append(tag('span','club-nation',t.nation));
    identity.append(tag('h3',t.name.length>12?'long':'',t.name),tag('div','cup-star','№'+t.number+'  '+caption(t.star)));
    const lines=tag('div','cup-lines');
    for(const [name,value] of [['Атака',t.attack],['Центр',t.middle],['Защита',t.defence]]){
      const row=tag('div','',name), bar=tag('i');
      bar.style.setProperty('--n',Math.max(4,(value-70)/30*100)+'%');
      row.append(bar,tag('b','',value));
      lines.append(row);
    }
    const shirt=icon('shirt'), wear=tag('div','cup-kit');
    shirt.style.setProperty('--kit',kit?t.change.color:t.colors.primary);
    wear.append(shirt,kit?'Запасная форма':'Основная форма');
    const info=tag('div','cup-info');
    info.append(tag('strong','',t.scheme+' · '+t.title),tag('p','',t.description));
    return [identity,lines,wear,info];
  }
  const byKeys=()=>document.body.classList.contains('menu-pad') || document.activeElement?.matches(':focus-visible');
  function picker(friendly) {
    const pools=clubs?clubGroups:draw98, ids=pools.flat();
    slot=0;
    chosen=ids.includes(pair[0])?[...pair]:[pools[0][0],pools[0][1]];
    const header=tag('div','cup-heading');
    header.append(tag('h2','',friendly?'Выбери команды':clubs?'Выбери клуб':'Выбери сборную'));
    if(friendly){
      header.classList.add('versus-head');
      if(ctrl.hasClubs){
        const types=tag('div','segments cup-types');
        for(const [i,title] of ['Сборные','Клубы'].entries()){
          const b=button(title,()=>show('friendly',!!i));
          pressed(b,!!i===clubs);
          types.append(b);
        }
        header.append(types);
      }
      const chance=button('',()=>{
        const rest=ids.filter(id=>id!==chosen[0] && id!==chosen[1]);
        chosen[1]=rest[Math.floor(Math.random()*rest.length)];
        turn(1);
        if(byKeys())focus(go);
      },'line-button cup-random');
      chance.append(icon('random'),'Случайный соперник');
      header.append(chance);
    } else {
      if(clubs)header.classList.add('league-heading');
      header.append(tag('span','cup-note',clubs?'Сезон 98/99 · 24 клуба · 6 групп · 85 матчей':'Франция 98 · 32 сборные · 8 групп · 64 матча'));
    }
    const wrap=tag('div','cup-pick'), grid=tag('div','cup-grid');
    wrap.classList.toggle('versus',friendly);
    const cards=Array.from({length:friendly?2:1},()=>tag('section','cup-side'));
    const buttons=[];
    for(const [index,ids] of pools.entries()){
      const pool=tag('section','cup-pool');
      pool.append(tag('b','','Группа '+letters[index]));
      for(const id of ids) {
        const t=team(id), b=button('',()=>pick(id));
        b.append(flag(t),tag('span','',t.country));
        b.dataset.team=id;
        pool.append(b);
        buttons.push(b);
      }
      grid.append(pool);
    }
    const start=()=>{
      if(friendly)return slot?ctrl.friendly(chosen):turn(1,true);
      if(ctrl.cup && currentGame(ctrl.cup)){
        const box=tag('div','cup-confirm');
        box.append(tag('strong','','Заменить текущий турнир?'),tag('span','','Сыгранные матчи этого турнира будут потеряны.'),
          button('Вернуться к турниру',()=>show('cup'),'cup-link'),button('Начать заново',()=>ctrl.create(chosen[0]),'primary'));
        cards[0].replaceChildren(box);
        box.querySelector('button').focus();
      } else ctrl.create(chosen[0]);
    };
    const go=action('Играть',start);
    // Во второй карточке под кнопку оставлено такое же место. Без него фото
    // и названия прыгали бы при каждой смене стороны.
    const room=action('\u00a0');
    room.disabled=true;
    room.classList.add('room');
    function render() {
      const kit=friendly?changing(chosen.map(team)):-1;
      for(const [i,box] of cards.entries()){
        const now=i===slot;
        box.classList.toggle('cup-scout',now);
        const parts=card(team(chosen[i]),i,kit===i);
        if(friendly){
          const label=button(i?'Гости':'Хозяева',()=>turn(i,true),'cup-role');
          pressed(label,now);
          if(ctrl.side===['home','away'][i])label.append(tag('span','cup-me','Вы'));
          parts.unshift(label);
        }
        box.replaceChildren(...parts);
        box.append(now?go:room);
      }
      go.firstChild.textContent=friendly?(slot?'Играть':'Выбрать гостей'):clubs?'Начать лигу':'Начать чемпионат';
      for(const b of buttons){
        const id=b.dataset.team;
        pressed(b,id===chosen[slot]);
        b.disabled=friendly && slot===1 && id===chosen[0];
        b.classList.toggle('taken',friendly && id===chosen[1-slot]);
      }
    }
    // Активная карточка. Список под ней общий, поэтому выбор хозяев
    // сразу переводит к гостям.
    turn=(i,move=false)=>{
      slot=i;
      render();
      if(move)focus(buttons.find(b=>b.dataset.team===chosen[slot]));
    };
    function pick(id) {
      const keys=byKeys(), same=id===chosen[slot];
      if(!slot && friendly && id===chosen[1])chosen[1]=chosen[0];
      chosen[slot]=id;
      if(friendly && !slot && !(keys && same))return turn(1,keys);
      render();
      if(keys)focus(go);
    }
    for(const [i,box] of cards.entries())box.onclick=e=>{
      if(friendly && i!==slot && !e.target.closest('button'))turn(i);
    };
    wrap.append(...(friendly?[cards[0],grid,cards[1]]:[grid,cards[0]]));
    main.append(header,wrap);
    if(friendly){
      const bar=tag('div','cup-bar'), who=tag('div','segments');
      who.setAttribute('role','group');
      who.setAttribute('aria-label','За кого играть');
      for(const [id,title] of [['home','Играю за хозяев'],['away','Играю за гостей'],['watch','Смотрю матч']]){
        const b=button(title,()=>{
          ctrl.choose(id);
          for(const n of who.children)pressed(n,n===b);
          render();
        });
        pressed(b,ctrl.side===id);
        who.append(b);
      }
      bar.append(who);
      main.append(bar);
    } else main.append(tag('p','cup-note',clubs?'Шесть туров дома и в гостях. В 1/4 финала выйдут победители групп и два лучших клуба со вторых мест. В четвертьфинале и полуфинале действует правило выездного гола. Финал в Барселоне.':
      'Из каждой группы в 1/8 финала выходят две сборные. При ничьей в плей-офф играем до золотого гола, максимум 2 × 15 минут. Затем пенальти.'),
      tag('small','cup-note',ctrl.note));
    render();
    focus(buttons.find(b=>b.dataset.team===chosen[0]));
  }
  function board(cup) {
    const game=currentGame(cup), medals=podium(cup), stages=stagesFor(cup);
    const hero=tag('div','cup-hero'), call=tag('div','cup-call');
    const you=team(cup.player);
    const reset=button('Новый турнир',()=>show('new'),'cup-link');
    let primary=reset;
    const group=cup.groups.findIndex(ids=>ids.includes(cup.player));
    const legacy=cup.version===1;
    if(game) {
      const stage=game.bronze?'За 3-е место':stages[cup.round];
      const [a,b]=[team(game.a),team(game.b)], line=tag('div','cup-pair'), left=tag('span','',a.country), right=tag('span','',b.country);
      left.prepend(flag(a));
      right.append(flag(b));
      line.classList.toggle('long',a.country.length+b.country.length>22);
      line.append(left,tag('i','','—'),right);
      const label=(game.group!=null?'Группа '+letters[game.group]+' · ':'')+stage;
      const place=legacy?'Кубок на 12 сборных':whenAndWhere(game);
      const first=game.first?' · Первая игра '+b.short+' '+game.first.join(':')+' '+a.short:'';
      call.append(tag('span','cup-note',label+' · '+place),line,
        tag('div','cup-you',(clubs?'Ваш клуб · ':'Ваша сборная · ')+you.country+first));
      const ready=men && readiness(cup,men,[game.a,game.b]);
      if(ready)call.append(ready);
      primary=action('К матчу',ctrl.prepare);
      hero.append(call,...(men?[goalBoard(cup,men)]:[]),primary);
    } else {
      const place=medals.indexOf(cup.player);
      const title=place===0?'Кубок ваш!':place>0?(place+1)+'-е место':
        clubs?(cup.results.length===6?'Групповой этап':cup.results.length===8?'Четвертьфинал':'Полуфинал'):
        cup.results.length===stages.length?'4-е место':cup.results.length===3?'Групповой этап':stages[cup.results.length-1];
      call.append(tag('span','cup-note','Турнир завершён · '+you.country+' · '+title),tag('h2','','Чемпион · '+team(medals[0]).country));
      const medalsLine=tag('div','cup-medals');
      medals.forEach((id,i)=>{
        const cell=tag('span');
        cell.append(flag(team(id)),(i+1)+'  '+team(id).country);
        medalsLine.append(cell);
      });
      call.append(medalsLine);
      hero.classList.add('over');
      hero.append(call,reset,...(men?[heroCard(cup,men,team),goalBoard(cup,men)].filter(Boolean):[]));
    }
    const views=tag('div','cup-toggle'), details=tag('div','cup-data');
    const pages=[['Группы',()=>groups(details,cup)],['Матчи',()=>schedule(details,cup,group)],['Плей-офф',()=>knockouts(details,cup)]];
    if(men)pages.push(['Бомбардиры',()=>scorersView(details,cup,men,team)]);
    if(men && game)pages.push(['Состав',()=>squadView(details,cup,men,ctrl.lineup)]);
    const buttons=pages.map(([label],i)=>button(label,()=>select(i)));
    function select(i){
      buttons.forEach((b,k)=>pressed(b,k===i));
      details.replaceChildren();
      pages[i][1]();
    }
    views.append(...buttons,tag('span','cup-note cup-saved',ctrl.note));
    if(game)views.append(reset);
    main.append(hero,views,details);
    select(cup.round>=(clubs?6:3)?2:0);
    focus(primary);
  }
  function groups(root,cup){
    const legacy=cup.version===1;
    const grid=tag('div','cup-tables cup-groups');
    const seconds=clubs && cup.round?runnersUp(cup):[];
    const extra=legacy?thirds(cup).slice(0,2):seconds.slice(0,2);
    cup.groups.forEach((ids,i)=>{
      const box=tag('section','cup-table');
      if(clubs && ids.includes(cup.player))box.classList.add('cup-own');
      const heading=tag('div','cup-row cup-head');
      heading.append(tag('b','','Группа '+letters[i]),...['И','Мячи','±','О'].map(x=>tag('span','',x)));
      box.append(heading);
      for(const [k,r] of standings(cup,i).entries()){
        const t=team(r.id), row=tag('div','cup-row');
        const name=tag('span','cup-country');
        name.append(flag(t),t.country);
        row.classList.toggle('mine',t.id===cup.player);
        row.classList.toggle('through',r.played===(clubs?6:3) && (k<(clubs?1:2) || extra.some(e=>e.id===t.id)));
        row.append(name,tag('span','',r.played),tag('span','',r.for+':'+r.against),
          tag('span','',(r.diff>0?'+':'')+r.diff),tag('b','',r.points));
        box.append(row);
      }
      grid.append(box);
    });
    if(clubs){
      root.append(grid);
      if(seconds.length){
        const rank=tag('section','cup-table cup-seconds');
        rank.append(tag('b','cup-head',cup.round<6?'Вторые места · текущий порядок':'Вторые места · проходят два клуба'));
        const line=tag('div','league-ranking');
        for(const [i,r] of seconds.entries()){
          const cell=tag('div',i<2?'qualified':'');
          if(r.id===cup.player)cell.classList.add('mine');
          cell.append(flag(team(r.id)),tag('b','',team(r.id).country),
            tag('small','',r.points+' оч. · '+r.for+':'+r.against+' · в гостях '+r.away));
          line.append(cell);
        }
        rank.append(line);
        root.append(rank);
      }
      root.append(tag('p','cup-note','В четвертьфинал выходят шесть победителей групп и две лучшие вторые команды. В группе при равенстве очков сравниваются очки, разница и выездные голы в личных встречах, затем общая разница, голы и рейтинг страны.'),
        tag('p','cup-note','Для вторых мест считаются очки, разница, забитые мячи, голы в гостях и рейтинги страны и клуба.'));
      return;
    }
    const rule=legacy?(cup.round>=3?'С третьих мест прошли '+extra.map(r=>team(r.id).country).join(' и ')+'.':
      'В четвертьфинал проходят две первые сборные каждой группы и две лучшие с третьих мест.'):
      'В 1/8 финала выходят две первые сборные каждой группы.';
    root.append(grid,tag('p','cup-note',rule+' При равенстве очков решают разница мячей, забитые голы, те же показатели в личных встречах и жребий.'));
  }
  function result(cup,m,box){
    const row=tag('div','cup-game');
    if(m.a===cup.player || m.b===cup.player)row.classList.add('mine');
    const a=team(m.a),b=team(m.b);
    const side=t=>tag('span',winner(m)===t.id?'won':'',t.country);
    row.append(side(a),flag(a),tag('b','',m.score?.join(':')||'—'),flag(b),side(b));
    if(men && m.score)row.append(...authors(cup,men,m));
    const total=m.first && m.score && !m.forfeit?aggregate(m.first,m.score):null;
    const summary=total?'Сумма '+total.join(':')+(total[0]===total[1] && !m.pens?' · Выездные голы':''):'';
    const detail=m.pens?'Пенальти '+m.pens.join(':'):m.golden?'Золотой гол':m.forfeit?'Технический результат':'';
    if(m.city || detail)row.append(tag('small','cup-note',[whenAndWhere(m),summary,m.extra?'Доп. время':'',detail].filter(Boolean).join(' · ')));
    box.append(row);
  }
  function schedule(root,cup,group){
    const choose=tag('div','cup-letters'), grid=tag('div','cup-tables cup-schedule');
    choose.append(tag('b','','Группа'));
    const options=cup.groups.map((_,j)=>button(letters[j],()=>render(j)));
    function render(index){
      options.forEach((b,i)=>pressed(b,i===index));
      grid.replaceChildren();
      for(let i=0;i<(clubs?6:3);i++){
        const box=tag('section','cup-table');
        box.append(tag('b','cup-head',stagesFor(cup)[i]));
        for(const m of cup.rounds[i])if(m.group===index)result(cup,m,box);
        grid.append(box);
      }
    }
    choose.append(...options);
    root.append(choose,grid);
    render(group);
  }
  function knockouts(root,cup){
    const stages=stagesFor(cup), full=cup.version===2;
    const grid=tag('div','cup-tables cup-playoffs');
    if(clubs){
      for(const i of [6,8,10]){
        const box=tag('section','cup-table');
        box.append(tag('b','cup-head',i===6?'Четвертьфинал':i===8?'Полуфинал':'Финал'));
        if(!cup.rounds[i])box.append(tag('p','cup-note',i===10?'26 мая · Барселона':dates[i]+' и '+dates[i+1]));
        for(const [j,m] of (cup.rounds[i]||[]).entries()){
          const tie=tag('div','league-tie');
          result(cup,m,tie);
          if(i!==10){
            const second=cup.rounds[i+1]?.[j];
            if(second)result(cup,second,tie);
            else tie.append(tag('small','cup-note','Ответная игра · '+dates[i+1]+' · '+team(m.b).country));
          }
          box.append(tie);
        }
        grid.append(box);
      }
      root.append(grid,tag('p','cup-note','В 1/4 и 1/2 финала решают сумма двух игр и голы в гостях. При равенстве играем оба тайма по 15 минут. Выездные голы учитываются и в них. Финал — один матч с золотым голом в дополнительное время. Если победителя нет, бьём пенальти.'));
      return;
    }
    for(let i=3;i<stages.length;i++){
      const box=tag('section','cup-table');
      const medals=i===stages.length-1;
      box.append(tag('b','cup-head',medals?'Матчи за медали':stages[i]));
      for(const m of cup.rounds[i]||[]){
        if(medals)box.append(tag('small','cup-note',m.bronze?'За 3-е место':'Финал'));
        result(cup,m,box);
      }
      if(!cup.rounds[i]){
        if(full && i===3) {
          for(const [a,b,day,city] of last16){
            const row=tag('div','cup-await',a+'1 — '+b+'2');
            row.append(tag('small','cup-note',day+' июня · '+city));
            box.append(row);
          }
        } else if(full){
          july98[i-4].forEach(([day,city],j)=>{
            const row=tag('div','cup-await',medals?(j?'Финал':'За 3-е место'):'Пара '+(j+1));
            row.append(tag('small','cup-note',day+' июля · '+city));
            box.append(row);
          });
        } else box.append(tag('p','cup-note','Пары определятся после '+['группового этапа','четвертьфиналов','полуфиналов'][i-3]+'.'));
      }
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
      // Таблицу под вкладками прокручиваем, в списке состава сразу выбираем.
      const reading=document.activeElement?.closest('.cup-toggle') && !(move>0 && main.querySelector('.cup-squad'));
      if(move && canScroll && reading)panel.scrollTop+=move*panel.clientHeight*.5;
      else spatialFocus(panel,key,closeButton);
    }
    else if(key===' ' || key==='Enter'){
      const b=document.activeElement;
      if(panel.contains(b) && b.matches('button'))b.click();
    }
  }};
}
