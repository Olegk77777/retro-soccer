// В новой вкладке до свистка. Оба альбома и карточки используют живой состав.
import { SKILLS, TRAITS, rate } from '../src/skills.js';
import { formation, boardSlots } from '../src/lineup.js';

const pick=s=>document.querySelector(s);
const list=s=>[...document.querySelectorAll(s)];
const key=k=>window.dispatchEvent(new KeyboardEvent('keydown',{key:k,code:k,bubbles:true,cancelable:true}));
const ok=(v,reason)=>{ if(!v) throw Error(reason); };

export async function checkProfiles({match}) {
  ok(match.state==='intro','Нужна свежая вкладка на обложке');
  const clock=match.clock, poses=()=>match.allPlayers.map(p=>p.group.position.toArray().join()).join('|');
  const before=poses(), bottom=()=>pick('.book-nav').getBoundingClientRect().top;
  const fit=sel=>{
    const node=pick(sel);
    const {left,bottom:b}=node.getBoundingClientRect();
    const screen=pick('#tv-screen').getBoundingClientRect();
    // Наклон плашек выступает на полбуквы за свою колонку. Нужна
    // граница видимого экрана и кнопок, а не рамка родителя.
    const right=left+node.scrollWidth;
    ok(b<bottom()+.5 && right<=screen.right+1 && left>=screen.left-1,
       'За границами страницы '+sel+' y '+Math.round(b)+'/'+Math.round(bottom())+' x '+Math.round(right)+'/'+Math.round(screen.right));
  };
  const verify=(p)=>{
    ok(!pick('#skill-page').hidden && pick('#skill-name').textContent===p.name,'Выбор '+p.name);
    const f=p.profile;
    ok(Number(pick('#skill-rank b').textContent)===rate(p.skills,f.position),'Общая оценка '+p.name);
    ok(pick('#skill-style').textContent===f.style && pick('#skill-detail').textContent===f.detail,'Роль '+p.name);
    ok(list('#skill-traits span').every((s,i)=>s.textContent===TRAITS[f.traits[i]]),'Черты '+p.name);
    const rows=list('#skill-grid [data-skill]');
    ok(rows.length===Object.keys(SKILLS).length,'Количество оценок');
    for(const row of rows) {
      const k=row.dataset.skill;
      ok(row.querySelector('span').textContent===SKILLS[k] &&
        Number(row.querySelector('b').textContent)===p.skills[k],'Навык '+k+' у '+p.name);
    }
    fit('#skill-page');
    fit('#skill-grid');
    fit('#skill-bio');
  };
  let count=0;
  try {
    await document.fonts.ready;
    pick('#sg-roster').click();
    pick('#book-scheme').click();
    for(const [side,t] of match.teams.entries()) {
      const squad=t.data.squad, slots=boardSlots(t.style.tactics,[9,28,57,89],36);
      list('#dossier-switch button')[side].click();
      ok(pick('#dossier-team b').textContent===formation(t.style.tactics),'Номер схемы');
      fit('#scheme-page');
      for(const [i,p] of squad.entries()) {
        const b=list('#scheme-board button')[i];
        ok(b.querySelector('span').textContent===p.name && Number(b.querySelector('b').textContent)===p.number &&
          Math.abs(parseFloat(b.style.top)-slots[i].y)<.01,'Позиция '+p.name);
        b.click();
        verify(p);
        count++;
        pick('#book-scheme').click();
      }
      key('ArrowRight');
      key('Enter');
      verify(squad[0]);
      key('ArrowLeft');
      verify(squad.at(-1));
      pick('#skill-next').click();
      verify(squad[0]);
      pick('#book-cards').click();
      ok(pick('#album-detail b').textContent===squad[0].name && pick('#album-team').textContent===t.data.name,
        'Из досье в правильный альбом');
      pick('.album-rank').click();
      verify(squad[0]);
      pick('#book-scheme').click();
    }
    key('ArrowDown');
    ok(pick('#dossier-team span:nth-child(2)').textContent===match.teams[0].data.name,'Команда по стрелке');
    key('Escape');
    ok(pick('#match-book').hidden,'Выход по Esc');
    ok(match.state==='intro' && match.clock===clock && poses()===before,'До игры время и позиции должны сохраниться');
    return {count,ratings:count*Object.keys(SKILLS).length,teams:match.teams.map(t=>formation(t.style.tactics))};
  } finally {
    if (!pick('#match-book').hidden) pick('#book-back').click();
  }
}
