// Обложка, две эфирные таблицы и разворот наклеек используют один состав.
// Альбом открывается только из меню или с паузы. Время матча там уже стоит.
import { caption, featuredPlayer, paintFlag } from './telecast.js';
import { printPortrait } from './stickers.js';
import { PACK } from './pack.js';
import { mountDossier } from './dossier.js';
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

// В меню строка ведёт к наклейке. В передаче те же фамилии и номера
// должны читаться одновременно, без фокуса и кнопок между ними.
function teamSheet(team, openPlayer) {
  const panel = document.createElement('section');
  const title = document.createElement('h2');
  title.append(flag(team), span(caption(team.name), 'tv-caption'));
  panel.append(title);
  for (const [i, player] of team.squad.entries()) {
    const row = openPlayer
      ? button('', () => openPlayer(i), `${player.number} · ${player.name}`)
      : document.createElement('div');
    row.className = 'roster-row';
    row.append(span(player.number, 'roster-num'), span(caption(player.name), 'tv-caption'));
    panel.append(row);
  }
  return panel;
}

// Порядок Tab ограничиваем текущей страницей. Вне неё у корпуса есть
// свои кнопки, а на паузе за таблицей ещё и команда «Продолжить».
export function stepFocus(root, back) {
  const list = [...root.querySelectorAll('button:not(:disabled),select:not(:disabled),input:not(:disabled),summary,a[href],[tabindex="0"]')]
    .filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
  const index = list.indexOf(document.activeElement);
  const next = index < 0 ? (back ? list.length - 1 : 0)
    : (index + (back ? -1 : 1) + list.length) % list.length;
  list[next]?.focus();
}

export function mountAlbum(renderer, match, levels, levelSelect) {
  const teams = match.teams.map(t => t.data);
  const book = el('match-book'), sheet = el('roster'), album = el('album');
  const grid = el('album-grid'), detail = el('album-detail'), tabs = el('album-switch');
  let side = 0, chosen = -1, returnTo = null;

  function sticker(t, index) {
    const team = teams[t], player = team.squad[index];
    const card = el('sticker-template').content.firstElementChild.cloneNode(true);
    card.querySelector('.shirt-no').textContent = player.number;
    card.querySelector('.photo').dataset.number = player.number;
    card.querySelector('.sticker-label b').textContent = player.name;
    card.querySelector('.country').textContent = team.name;
    card.querySelector('.sticker-flag').append(flag(team));
    card.style.setProperty('--ink', team.colors.primary);
    // Пока загружается модель, в карточке видна майка той же команды.
    const kit = (index === 0 && team.colors.gk) || team.colors.primary;
    const rgb = parseInt(kit.slice(1), 16);
    const light = (rgb >> 16) * .299 + (rgb >> 8 & 255) * .587 + (rgb & 255) * .114;
    card.style.setProperty('--shirt', kit);
    card.style.setProperty('--number', light > 146 ? 'var(--tv-ink)' : 'var(--tv-paper)');
    card.style.setProperty('--seat', (player.number * 43 % 100) + '%');
    return card;
  }
  const print = (card, t, i) => printPortrait(card.querySelector('canvas'), renderer, match.teams[t].bench.starters[i], t);

  function choose(index) {
    chosen = index;
    const team = teams[side], player = team.squad[index];
    for (const [i, tile] of [...grid.children].entries())
      tile.setAttribute('aria-pressed', i === index);
    const card = sticker(side, index);
    // Сохраняем состояние игры и выбранного разворота. В отдельной
    // вкладке сначала показываем того же игрока и тот же комплект.
    const link=document.createElement('a');
    const url=new URL('./tools/model-preview.html',location.href);
    const shirt=match.teams[side].bench.starters[index].sleeve.value;
    url.search=new URL(import.meta.url).search;
    url.searchParams.set('pack',PACK.id);
    url.searchParams.set('team',side ? 'away':'home');
    url.searchParams.set('i',index);
    url.searchParams.set('kit',['short','long','winter'][shirt]);
    url.searchParams.set('from','album');
    link.className='studio-link';
    link.target='_blank';
    link.rel='noopener';
    link.href=url.href;
    link.title=player.name+' в полный рост · открыть в новой вкладке';
    link.setAttribute('aria-label',link.title);
    link.append(span('3D ↗','studio-label'));
    card.append(link);
    if (player.skills && player.profile) {
      const score=rate(player.skills,player.profile.position);
      const badge=button(score,()=>showDossier('skills',side,index),'Навыки · '+player.name+' · '+score+' из 100');
      badge.title='Открыть навыки';
      badge.className='album-rank';
      card.append(badge);
    }
    const role = player.role === 'playmaker10' ? 'Плеймейкер'
      : index === 0 ? 'Вратарь'
      : player.profile ? (['CB','FB'].includes(player.profile.position) ? 'Защитник'
        : player.profile.position==='ST' ? 'Нападающий' : 'Полузащитник')
      : index < 5 ? 'Защитник'
      : index < 9 ? 'Полузащитник' : 'Нападающий';
    const row = span('', 'album-data');
    row.append(span(player.name, 'selected-name'), span(role, 'role'));
    if (player.height) row.append(span(player.height + ' см', 'height'));
    detail.replaceChildren(card, row);
    print(card, side, index);
  }

  const dossier=el('dossier');
  let pageKey='skills';
  const turn=step=>(chosen+step+teams[side].squad.length) % teams[side].squad.length;
  const display=mountDossier(match.teams,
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
    const scheme=page==='scheme';
    side=t;
    chosen=i;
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
      grid.replaceChildren(...team.squad.map((player,i) => {
        const tile = button('', () => choose(i), `${player.number} · ${player.name}`);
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
  const featured = teams.map(t => t.squad.indexOf(featuredPlayer(t)));
  for (const [t, team] of teams.entries()) {
    const index = featured[t];
    const cover = button('', () => showAlbum(t,index), 'Открыть альбом · ' + team.squad[index].name);
    cover.append(sticker(t, index));
    el('cover-pair').append(cover);
    print(cover, t, index);
    const page = button(team.short, () => showAlbum(t,featured[t]), team.name);
    tabs.append(page);

    sheet.append(teamSheet(team, i => showAlbum(t,i)));
    el('lineups').querySelector('.team-sheet').append(teamSheet(team));
  }
  el('sg-roster').addEventListener('click', showRoster);
  el('sg-album').addEventListener('click', () => showAlbum(side,chosen < 0 ? featured[side] : chosen));
  el('pause-roster').addEventListener('click', e => {
    e.stopPropagation();
    showRoster();
  });
  el('book-sheets').addEventListener('click', showRoster);
  el('book-cards').addEventListener('click', () => showAlbum(side,chosen < 0 ? featured[side] : chosen));
  for(const page of ['skills','scheme','moves'])
    el('book-'+page).addEventListener('click',()=>showDossier(page));
  el('book-back').addEventListener('click', close);

  // В разных меню один источник истины. Смена уровня проходит через тот же
  // обработчик, что и в настройках, включая сохранение и пересчёт помощи.
  const modes = el('level-modes');
  function select(i) {
    levelSelect.selectedIndex = (i + levels.length) % levels.length;
    levelSelect.dispatchEvent(new Event('change'));
  }
  for (const [i,level] of levels.entries()) {
    const b = button(level.name, () => select(i));
    b.value = level.id;
    if (level.id === 'pro') b.replaceChildren(span(level.name, 'long-level'), span('ПРОФИ', 'short-level'));
    modes.append(b);
  }
  const reflect = () => {
    for (const b of modes.children) b.setAttribute('aria-pressed', b.value === levelSelect.value);
  };
  reflect();
  levelSelect.addEventListener('change', reflect);
  return {
    get open() { return !book.hidden; },
    stepLevel(step) { select(levelSelect.selectedIndex + step); },
    key(e) {
      e.stopImmediatePropagation();
      if(this.navigate(e.key,e.shiftKey,e.repeat)) e.preventDefault();
    },
    navigate(key,shiftKey=false,repeat=false) {
      if (key === 'Tab') stepFocus(book,shiftKey);
      else if (key === 'Escape') close();
      else if (key === 'Enter' || key === ' ') {
        if (!repeat && book.contains(document.activeElement)) document.activeElement.click();
      } else if (!dossier.hidden && key.startsWith('Arrow')) {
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
          choose(turn(key === 'ArrowRight' ? 1 : -1));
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
        else sheet.children[1-t].querySelectorAll('button')[Math.max(i,0)].focus();
      } else return false;
      return true;
    },
  };
}
