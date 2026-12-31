// Люди на экране турнира: цели, пропускающие, авторы голов, бомбардиры,
// состав на ближайший матч и герой турнира в итоге.
import {icon,pressed} from './menu-ui.js';
import {paintFlag,caption} from './telecast.js';
import {blankSticker} from './blank-sticker.js';
import {apart,chronicle,scorers,squadOf,teamSheet,hero} from './cup-memory.js';
import {targets,plural} from './cup-targets.js';

export function tag(type,cls='',text='') {
  const node=document.createElement(type);
  node.className=cls;
  node.textContent=text;
  return node;
}
export function button(title,fn,cls='') {
  const b=tag('button',cls,title);
  b.type='button';
  b.onclick=fn;
  return b;
}
export function flag(t) {
  const mark=tag('i');
  paintFlag(mark,t);
  return mark;
}

const points={GK:'ВР',FB:'КЗ',CB:'ЦЗ',DM:'ОП',CM:'ЦП',AM:'АП',ST:'НП'};
const reasons={red:'красная карточка',two:'две жёлтые',yellow:'предупреждение'};
const goals=n=>plural(n,['гол','гола','голов']);
const games=n=>plural(n,['матч','матча','матчей']);
function card(kind) {
  const mark=tag('i','card-mark '+kind);
  mark.title=reasons[kind];
  return mark;
}

// Три цели рядом с ближайшим матчем, после финала — с итогом каждой.
export function goalBoard(cup,men) {
  const list=targets(cup,men), over=!list.some(t=>t.state==='open'), box=tag('div','cup-goals');
  box.append(tag('b','',over?'Цели · '+list.filter(t=>t.state==='done').length+' из '+list.length:'Цели турнира'));
  for(const t of list){
    const row=tag('div',t.state), mark=tag('i');
    if(t.state!=='open')mark.append(icon(t.state==='done'?'check':'close'));
    row.append(mark,tag('span','',t.man?caption(t.man.name)+t.title.slice(t.man.name.length):t.title));
    const have=t.state==='done' ? Math.min(t.have,t.need) : t.have;
    if(t.need!=null && (t.state==='open' || !over))row.append(tag('strong','',have+' / '+t.need));
    row.title=t.label+': '+({done:'выполнено',lost:'не удалось',open:'в процессе'})[t.state];
    box.append(row);
  }
  return box;
}

// С чем команды подходят к матчу: силы основы и кого не будет.
// Перед первым туром все свежие и доступны, строка не нужна.
export function readiness(cup,men,ids) {
  if(!cup.round)return null;
  const box=tag('div','cup-ready'), sides=[...ids].sort((a,b)=>(b===cup.player)-(a===cup.player))
    .map(id=>({...teamSheet(cup,men,id),mine:id===cup.player}));
  const line=(mine,text)=>box.appendChild(tag('span',mine?'':'rival',text));
  for(const {mine,xi,condition} of sides){
    const field=xi.slice(1), power=Math.round(field.reduce((n,p)=>n+condition(p),0)/field.length*100);
    line(mine,mine?'Силы основы':'у соперника').append(tag('b','',power+'%'));
  }
  for(const {mine,out,record} of sides)if(out.length){
    const many=out.length>1;
    const side=line(mine,mine?(many?'Пропускают':'Пропускает'):'У соперника '+(many?'пропускают':'пропускает'));
    for(const p of out){
      const man=tag('b','',caption(p.name));
      man.prepend(card(record(p).why));
      side.append(man);
    }
  }
  return box;
}

// Авторы под счётом. Каждый одной строкой со всеми минутами.
export function authors(cup,men,game) {
  const squad=chronicle(cup,men).games.get(game);
  if(!squad || !squad.some(s=>s.goals.length || s.red.length))return [];
  return squad.map((s,side)=>{
    const list=squadOf(men,side?game.b:game.a), name=n=>caption(list.find(p=>p.number===n)?.name||'Автогол');
    const box=tag('small',side?'cup-authors away':'cup-authors'), lines=new Map();
    for(const [n,minute] of s.goals)lines.set(n,[...lines.get(n)||[],minute+'′']);
    for(const [n,minutes] of lines)box.append(tag('span','',name(n)+' '+minutes.join(', ')));
    for(const n of s.red){
      const row=tag('span','',name(n));
      row.prepend(card('red'));
      box.append(row);
    }
    return box;
  });
}

function table(title,...heads) {
  const box=tag('section','cup-table'), head=tag('div','cup-race cup-head');
  head.append(tag('b','',title),...heads.map(h=>tag('span','',h)));
  box.append(head);
  return box;
}

// Гонка бомбардиров всего турнира и своя команда рядом.
export function scorersView(root,cup,men,team) {
  const all=scorers(cup,men), grid=tag('div','cup-tables cup-scorers'), top=table('Бомбардиры','Матчи','Голы');
  const me=team(cup.player), {people}=chronicle(cup,men), own=people.get(me.id);
  let place=0;
  for(const [i,p] of all.slice(0,12).entries()){
    if(!i || p.goals<all[i-1].goals)place=i+1;
    const t=team(p.id), row=tag('div','cup-race'), name=tag('span','cup-scorer');
    row.classList.toggle('mine',p.id===cup.player);
    name.append(flag(t),tag('b','',caption(p.name)),tag('small','',t.country));
    row.append(tag('i','',place),name,tag('span','',p.games),tag('strong','',p.goals));
    top.append(row);
  }
  if(!all.length)top.append(tag('p','cup-note','Первые голы появятся после первого тура.'));
  const ours=table(me.country,'Голы','Карточки');
  const list=squadOf(men,me.id).map(p=>({...p,...own.get(p.number)}))
    .filter(p=>p.goals || p.yellow || p.red).sort((a,b)=>b.goals-a.goals || b.red-a.red || b.yellow-a.yellow);
  for(const p of list){
    const row=tag('div','cup-race'), name=tag('span','cup-scorer'), cards=tag('span','cup-cards');
    name.append(tag('b','',caption(p.name)));
    for(let i=0;i<p.yellow;i++)cards.append(card('yellow'));
    for(let i=0;i<p.red;i++)cards.append(card('red'));
    row.append(tag('i','',p.number),name,tag('strong','',p.goals||'—'),cards);
    ours.append(row);
  }
  if(!list.length)ours.append(tag('p','cup-note',cup.results.length?'Голов и карточек пока нет.':'Турнир ещё не начался.'));
  grid.append(top,ours);
  root.append(grid);
  if(cup.results.some(r=>!r.squad))root.append(tag('p','cup-note','Авторы и карточки запоминаются с этой версии игры. У сыгранных раньше матчей известен только счёт.'));
}

// Состав на ближайший матч. Сначала место в основе, затем замена.
export function squadView(root,cup,men,choose) {
  const grid=tag('div','cup-tables cup-squad'), note=tag('p','cup-note'), line=tag('div','cup-squad-bar');
  const places=squadOf(men,cup.player);
  let picked=null;
  // seat — место на поле, для запасного то, которое сейчас освобождают.
  function row(p,sheet,{slot=null,seat=null,out=false}={}) {
    const r=sheet.record(p), b=button('',()=>slot==null?swap(p):pick(slot),'squad-row');
    const far=!!seat && apart(p,seat)>0;
    const power=Math.round(sheet.condition(p)*100), marks=tag('span','squad-marks');
    if(r.goals)marks.append(tag('em','',r.goals));
    if(out)marks.append(card(r.why));
    else if(r.caution)marks.append(card('yellow'));
    b.append(tag('b','',p.number),tag('i',far?'far':'',points[p.position]),tag('span','squad-man',caption(p.name)),marks,
      tag('strong','',p.rate),tag('small','',out?'пропускает':power+'%'));
    b.style.setProperty('--legs',Math.max(6,(power-85)/15*100)+'%');
    b.classList.toggle('weary',power<94);
    b.setAttribute('aria-label',[p.number,caption(p.name),points[p.position],'рейтинг '+p.rate,
      out?'пропускает матч, '+reasons[r.why]:'силы '+power+' процентов',far&&'не на своей линии',r.goals&&goals(r.goals),!out&&r.caution&&'есть предупреждение'].filter(Boolean).join(' · '));
    if(out){b.classList.add('absent');b.disabled=true;}
    return b;
  }
  // Список перерисован, прежней кнопки нет. Фокус ведёт дальше: выбран
  // игрок основы — к первой замене на его линию, замена сделана — на его
  // место. На низком экране страница подвинется туда же.
  function focus(slot){
    const ready=[...grid.querySelectorAll('.ready')];
    (ready.find(b=>!b.querySelector('.far')) || ready[0] || grid.querySelectorAll('.squad-row')[slot]).focus();
  }
  function pick(slot){
    picked=picked===slot?null:slot;
    render();
    focus(slot);
  }
  function swap(p){
    const xi=teamSheet(cup,men,cup.player).xi.map(q=>q.number), slot=picked;
    xi[slot]=p.number;
    change(xi,slot);
  }
  function change(xi,slot){
    picked=null;
    choose(xi);
    render();
    focus(slot);
  }
  function render() {
    const sheet=teamSheet(cup,men,cup.player), first=tag('section','cup-table'), rest=tag('section','cup-table');
    first.append(tag('b','cup-head','Основа'));
    rest.append(tag('b','cup-head','Запасные'));
    sheet.xi.forEach((p,i)=>{
      const b=row(p,sheet,{slot:i,seat:places[i]});
      pressed(b,i===picked);
      first.append(b);
    });
    for(const p of sheet.bench){
      const ready=picked!=null && (picked===0)===(p.position==='GK');
      const b=row(p,sheet,{seat:ready?places[picked]:null});
      b.disabled=!ready;
      b.classList.toggle('ready',ready);
      rest.append(b);
    }
    for(const p of sheet.out)rest.append(row(p,sheet,{out:true}));
    grid.replaceChildren(first,rest);
    const man=picked==null?null:sheet.xi[picked];
    note.textContent=man?caption(man.name)+' отдохнёт. Кто выйдет вместо него?':
      sheet.own?'Состав изменён на один матч.':'Выбери игрока основы, затем замену. Состав действует на один матч.';
    reset.hidden=!sheet.own;
  }
  const reset=button('Вернуть обычный',()=>change(null,0),'cup-link');
  line.append(note,reset);
  render();
  root.append(line,grid,tag('p','cup-note','Проценты — силы на стартовом свистке. Они зависят от минут в двух последних матчах: отдых и ранняя замена возвращают их. Амплуа выделено, если футболист выйдет не на своей линии.'));
}

// Наклейка героя. Снимок есть у главных футболистов команд, остальные
// получают майку с номером, как в альбоме до печати фотографий.
export function heroCard(cup,men,team) {
  const p=hero(cup,men), [best]=scorers(cup,men);
  if(!p)return null;
  const t=team(p.id), box=tag('div','cup-star-card'), sticker=blankSticker(t,p,p.position==='GK');
  if(p.number===t.number){
    const shot=tag('img'), photo=sticker.querySelector('.photo');
    shot.alt='';
    shot.src=t.portrait+new URL(import.meta.url).search;
    photo.replaceChildren(shot);
    photo.classList.add('has-photo');
  }
  const text=tag('div'), facts=[p.goals&&goals(p.goals),p.dry&&(p.position==='GK'||!p.goals)&&games(p.dry)+' на ноль',games(p.games)];
  text.append(tag('small','','Герой турнира'),tag('b','',caption(p.name)),tag('span','',facts.filter(Boolean).join(' · ')),
    tag('span','',best.goals===p.goals?'Лучший бомбардир турнира':'Лучший бомбардир: '+caption(best.name)+', '+goals(best.goals)));
  box.append(sticker,text);
  return box;
}
