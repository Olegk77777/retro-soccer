// Наклейка до печати снимка: майка в цвет команды и номер. Альбом меняет её
// на портрет, а герою турнира из чужой команды она остаётся насовсем.
import {el} from './menu-ui.js';
import {paintFlag} from './telecast.js';

export function blankSticker(team,player,keeper) {
  const card=el('sticker-template').content.firstElementChild.cloneNode(true), mark=document.createElement('span');
  card.querySelector('.shirt-no').textContent=card.querySelector('.photo').dataset.number=player.number;
  card.querySelector('.sticker-label b').textContent=player.name;
  card.querySelector('.country').textContent=team.name;
  mark.className='flag';
  paintFlag(mark,team);
  card.querySelector('.sticker-flag').append(mark);
  const kit=keeper && team.colors.gk || team.colors.primary, rgb=parseInt(kit.slice(1),16);
  const light=(rgb>>16)*.299+(rgb>>8&255)*.587+(rgb&255)*.114;
  for(const [name,value] of Object.entries({
    ink:team.colors.primary, shirt:kit, number:light>146?'var(--tv-ink)':'var(--tv-paper)', seat:player.number*43%100+'%',
  }))card.style.setProperty('--'+name,value);
  return card;
}
