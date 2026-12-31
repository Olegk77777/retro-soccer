// Обложка, две эфирные таблицы и разворот наклеек используют один состав.
// Альбом открывается только из меню или с паузы. Время матча там уже стоит.
import { caption, featuredPlayer, paintFlag } from './telecast.js';
import { stepFocus } from './menu-ui.js';
import { buildStyle } from './roles.js';
import { PACK } from './pack.js';
import { mountDossier } from './dossier.js';
import { blankSticker } from './blank-sticker.js';
import { formation } from './lineup.js';
import { rate } from './skills.js';

const el = id => document.getElementById(id);
function button(name, action, label = name) {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = name;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', action);
  return b;
}
function span(name, className) {
  const s = document.createElement('span');
  s.className = className;
  s.textContent = name;
  return s;
}
function flag(team) {
  const mark = span('', 'flag');
  paintFlag(mark, team);
  return mark;
}

function position(player,index) {
  return player.role === 'playmaker10' ? 'Плеймейкер'
  : index === 0 ? 'Вратарь'
  : player.profile ? (['CB','FB'].includes(player.profile.position) ? 'Защитник'
    : player.profile.position==='ST' ? 'Нападающий' : 'Полузащитник')
  : index < 5 ? 'Защитник'
  : index < 9 ? 'Полузащитник' : 'Нападающий';}

// Отстранённый остаётся на своей странице, но серым и с карточкой.
// Кто вышел на чужое место, подписан номером хозяина этого места.
function mark(player) {
  const card=span('','card-mark '+player.why);
  card.title=player.why==='red' ? 'Красная карточка' : 'Две жёлтые карточки';
  return card;
}
function seat(team,player,index) {
  const usual=team.order?.[index];
  return usual && usual!==player.number ? 'вместо №'+usual : '';
}

// В меню строка ведёт к наклейке. В передаче те же фамилии и номера
// должны читаться одновременно, без фокуса и кнопок между ними.
function teamSheet(team, openPlayer, style) {
  const panel = document.createElement('section');
  const title = document.createElement('h2');
  if (team.name.length > 12) title.className = 'long';
  title.append(flag(team), span(caption(team.name), 'tv-caption'));
  if(openPlayer)title.append(span(formation(style.tactics),'roster-formation'));
  panel.append(title);
  for (const [i, player] of team.squad.entries()) {
    const row = openPlayer
      ? button('', () => openPlayer(i), `${player.number} · ${player.name}`)
      : document.createElement('div');
    row.className = player.name.length > 9 ? 'roster-row long' : 'roster-row';
    row.append(span(player.number, 'roster-num'), span(caption(player.name), 'tv-caption'));
    if(openPlayer){
      const role=seat(team,player,i) || position(player,i);
      row.append(span(role,'roster-role'));
      if(player.skills && player.profile) {
        const score=rate(player.skills,player.profile.position);
        row.append(span(score,'roster-rate'));
        row.setAttribute('aria-label',player.number+' · '+player.name+' · '+role+' · рейтинг '+score);
      }
    }
    panel.append(row);
  }
  const {out=[]}=team;
  panel.style.setProperty('--half',Math.ceil((team.squad.length+out.length)/2));
  if(openPlayer)for(const [i,player] of out.entries()) {
    const card=mark(player);
    const row=button('',()=>openPlayer(team.squad.length+i),[player.number,player.name,card.title,'пропускает матч'].join(' · '));
    row.className=player.name.length>9 ? 'roster-row absent long' : 'roster-row absent';
    row.append(span(player.number,'roster-num'),span(caption(player.name),'tv-caption'),
      span(player.why==='red' ? 'Красная' : 'Две жёлтые','roster-role'),card);
    panel.append(row);
  }
  return panel;
}

export function mountAlbum(menu) {
  const teams=PACK.teams;
  // Листаем составы и читаем карточки, пока грузится 3D. Фотографии
  // печатаются на том же рендерере, что и матч, только для открытой страницы.
  const pages=teams.map(data=>({data,style:buildStyle(data.style)}));
  let connect;
  const mounted=new Promise(resolve=>{connect=resolve;});
  const book = el('match-book'), sheet = el('roster'), album = el('album');
  const grid = el('album-grid'), detail = el('album-detail'), tabs = el('album-switch');
  let side = 0, chosen = -1, returnTo = null;
  // На развороте стартовые, за ними отстранённые.
  const cards=t=>[...teams[t].squad,...teams[t].out||[]];

  function sticker(t, index) {
    const player = cards(t)[index];
    const card = blankSticker(teams[t], player, index === 0 || player.profile?.position === 'GK');
    if(player.why){
      card.classList.add('absent');
      card.append(mark(player));
    }
    return card;
  }
  async function print(card,t,i) {
    const canvas=card.querySelector('canvas');
    const {renderer,match,printPortrait}=await mounted;
    const team=match.teams[t], {starters}=team.bench;
    if(canvas.isConnected && !book.hidden)
      return printPortrait(canvas,renderer,starters[i] || match.changes.prepare(team,cards(t)[i]),t);
  }

  function choose(index) {
    chosen = index;
    const team = teams[side], player = cards(side)[index];
    for (const [i, tile] of [...grid.children].entries())
      tile.setAttribute('aria-pressed', i === index);
    const card = sticker(side, index);
    // Сохраняем состояние игры и выбранного разворота. В отдельной
    // вкладке сначала показываем того же игрока и тот же комплект.
    const link=document.createElement('a');
    const url=new URL('./tools/model-preview.html',location.href);
    // Просмотр знает обычный состав, поэтому место берём оттуда.
    const usual=team.order ? team.order.indexOf(player.number) : index;
    const shirt=pages[side].bench?.starters[index]?.sleeve.value;
    const kit=['short','long','winter'][shirt] || menu.prefs?.kit() || 'short';
    url.search=new URL(import.meta.url).search;
    url.searchParams.set('pack',PACK.id);
    if(PACK.pair && menu.query.has('pair'))url.searchParams.set('pair',PACK.pair.join('-'));
    url.searchParams.set('team',side ? 'away':'home');
    url.searchParams.set('i',usual);
    url.searchParams.set('kit',kit);
    url.searchParams.set('from','album');
    link.className='studio-link';
    link.target='_blank';
    link.rel='noopener';
    link.href=url.href;
    link.title=player.name+' в полный рост · открыть в новой вкладке';
    link.setAttribute('aria-label',link.title);
    link.append(span('3D ↗','studio-label'));
    if(usual>=0)card.append(link);
    if (player.skills && player.profile && !player.why) {
      const score=rate(player.skills,player.profile.position);
      const badge=button(score,()=>showDossier('skills',side,index),'Навыки · '+player.name+' · '+score+' из 100');
      badge.title='Открыть навыки';
      badge.className='album-rank';
      card.append(badge);
    }
    const role=player.why ? 'Пропускает матч' : seat(team,player,index) || position(player,index);
    const row = span('', 'album-data');
    row.append(span(player.name, 'selected-name'), span(role, 'role'));
    if (player.height) row.append(span(player.height + ' см', 'height'));
    detail.replaceChildren(card, row);
    print(card, side, index);
  }

  const dossier=el('dossier');
  let pageKey='skills';
  const turn=(step,count=teams[side].squad.length)=>(chosen+step+count) % count;
  const display=mountDossier(pages,
    t=>showDossier(pageKey,t,t===side ? chosen : featured[t],false),
    step=>showDossier(pageKey,side,turn(step),false),
    i=>showDossier('skills',side,i));

  function tab(key) {
    if (book.hidden) returnTo = document.activeElement;
    book.hidden = false;
    sheet.hidden = key!=='sheets';
    album.hidden = key!=='cards';
    dossier.hidden = !sheet.hidden || !album.hidden;
    for (const name of ['cards','sheets','skills','scheme','moves'])
      el('book-'+name).setAttribute('aria-pressed',String(key===name));
  }

  function showDossier(page,t=side,i=chosen<0 ? featured[t] : chosen,focus=true) {
    pageKey=page;
    const scheme=page==='scheme', {squad,order}=teams[t];
    side=t;
    // У отстранённого вместо навыков открываем того, кто выйдет за него.
    // За запасного не выходит никто, тогда показываем героя обложки.
    chosen=i<squad.length ? i : order.indexOf(cards(t)[i].number);
    if(chosen<0)chosen=squad.indexOf(featuredPlayer(teams[t]));
    tab(page);
    const card=scheme ? null : sticker(side,chosen);
    display(side,chosen,scheme,card,page==='moves');
    if(card) print(card,side,chosen);
    if(focus) (scheme ? el('scheme-board').querySelector('[aria-current=true]') : el('skill-next'))
      .focus({preventScroll:true});
  }
  function showRoster() {
    tab('sheets');
    el('book-back').focus({preventScroll:true});
  }
  async function showAlbum(t, index) {
    const team = teams[t];
    tab('cards');
    side = t;
    if (grid.dataset.side !== String(t)) {
      grid.dataset.side = t;
      el('album-team').replaceChildren(flag(team), span(team.name, 'album-name'));
      for (const [i,b] of [...tabs.children].entries()) b.setAttribute('aria-pressed', t === i);
      const list=cards(t);
      grid.dataset.out=list.length-team.squad.length;
      grid.classList.toggle('crowded',list.length>12);
      grid.replaceChildren(...list.map((player,i) => {
        const tile = button('', () => choose(i), `${player.number} · ${player.name}${player.why?' · пропускает матч':''}`);
        tile.append(sticker(t,i));
        return tile;
      }));
    }
    choose(index);
    grid.children[index].focus({preventScroll:true});
    // Сначала выбранная наклейка. Остальные снимаем по одной, только
    // пока разворот открыт. Повторный просмотр берёт готовые отпечатки.
    for (const [i,tile] of [...grid.children].entries()) {
      if (side !== t || album.hidden || book.hidden) break;
      if (!tile.querySelector('.printed')) await print(tile, t, i);
    }
  }

  function close() {
    book.hidden = true;
    returnTo?.focus({preventScroll:true});
  }
  // На афише снят главный футболист команды. Подпись называет его и тогда,
  // когда он наказан или отдыхает.
  const featured = teams.map((team,t) => {
    const i=cards(t).findIndex(p=>p.number===team.cover);
    return i<0 ? team.squad.indexOf(featuredPlayer(team)) : i;
  });
  sheet.style.setProperty('--rows',Math.max(...teams.map((_,t)=>cards(t).length)));
  for (const [t, team] of teams.entries()) {
    const index = featured[t];
    const rested=team.bench?.find(p=>p.number===team.cover), player=rested || cards(t)[index];
    const note=rested ? 'в запасе' : player.why ? 'пропускает матч' : '';
    const cover = button('', () => showAlbum(t,index), ['Открыть альбом',player.name,note].filter(Boolean).join(' · '));
    cover.append(span(player.number,'squad-no'),span(player.name,'squad-name'));
    if(player.why)cover.append(mark(player));
    if(note){
      cover.className='away';
      cover.append(span(note,'squad-note'));
    }
    el('cover-pair').append(cover);
    const page = button(team.short, () => showAlbum(t,featured[t]), team.name);
    tabs.append(page);

    sheet.append(teamSheet(team, i => showAlbum(t,i), pages[t].style));
    el('lineups').querySelector('.team-sheet').append(teamSheet(team));
  }
  el('pause-roster').addEventListener('click', e => {
    e.stopPropagation();
    showRoster();
  });
  el('book-sheets').addEventListener('click', showRoster);
  el('book-cards').addEventListener('click', () => showAlbum(side,chosen < 0 ? featured[side] : chosen));
  for(const page of ['skills','scheme','moves'])
    el('book-'+page).addEventListener('click',()=>showDossier(page));
  el('book-back').addEventListener('click', close);

  return {
    get open() { return !book.hidden; },
    showRoster,
    showCards() { return showAlbum(side,chosen < 0 ? featured[side] : chosen); },
    attach(game,printPortrait) {
      pages.splice(0,pages.length,...game.match.teams);
      connect({renderer:game.renderer,match:game.match,printPortrait});
      if(!book.hidden && !dossier.hidden && pageKey==='scheme')
        showDossier(pageKey,side,chosen,false);
    },
    key(e) {
      e.stopImmediatePropagation();
      if(this.navigate(e.key,e.shiftKey,e.repeat)) e.preventDefault();
    },
    navigate(key,shiftKey=false,repeat=false) {
      if (key === 'Tab') stepFocus(book,shiftKey);
      else if (key === 'Escape') close();
      else if (key === 'Enter' || key === ' ') {
        if (!repeat && book.contains(document.activeElement)) document.activeElement.click();
      } else if (!key)return false;
      else if (!dossier.hidden && key.startsWith('Arrow')) {
        if (key==='ArrowUp' || key==='ArrowDown') {
          showDossier(pageKey,1-side,featured[1-side]);
        } else {
          const i=turn(key==='ArrowRight' ? 1 : -1);
          if (pageKey!=='scheme') showDossier(pageKey,side,i);
          else {
            chosen=i;
            const list=el('scheme-board').querySelectorAll('button');
            list.forEach((b,j)=>b.setAttribute('aria-current',String(j===i)));
            list[i].focus({preventScroll:true});
          }
        }
      } else if (!album.hidden) {
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
          choose(turn(key === 'ArrowRight' ? 1 : -1,cards(side).length));
          grid.children[chosen].focus({preventScroll:true});
        }
        if (key === 'ArrowUp' || key === 'ArrowDown') showAlbum(1-side,featured[1-side]);
      } else if (key.startsWith('Arrow')) {
        const active = document.activeElement;
        const t = active.parentElement === sheet.lastElementChild ? 1 : 0;
        const rows = sheet.children[t].querySelectorAll('button');
        const i = [...rows].indexOf(active);
        if (key === 'ArrowDown' || key === 'ArrowUp')
          rows[i < 0 ? 0 : (i + (key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length].focus();
        else {
          // Отстранённых у сторон может быть разное число, и строк тоже.
          const other=sheet.children[1-t].querySelectorAll('button');
          other[Math.min(Math.max(i,0),other.length-1)].focus();
        }
      } else return false;
      return true;
    },
  };
}
