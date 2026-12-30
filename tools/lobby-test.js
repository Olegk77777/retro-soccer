// Запуск на обложке в отдельной вкладке. Только настоящие кнопки меню.
import {lobby} from '../src/lobby.js';
import {el,active} from '../src/menu-ui.js';
import {SLIDE} from '../src/pitch-damage.js';

export function checkHome({match:m,input}=window.DBG) {
  const results=[];
  function check(ok,note) {
    if(!ok)throw Error(note);
    results.push(note);
  }
  const pitch=m.scene, first=m.allPlayers[0];
  const click=id=>el(id).click();
  const clean=()=>lobby.open && input.suspended && !el('set-duration').disabled &&
    !m.interval && !m.shootout && m.state==='intro' && m.fixture.period===1 &&
    m.clock===0 && !m.score.some(Boolean) && m.replay.count===0 &&
    el('pause-card').hidden && el('leave-game').hidden && !m.hud.statsCard.classList.contains('show');
  const quiet=active(el('sg-sound'));
  const volume=el('set-voice').value;
  if(quiet)click('sg-sound');
  // Уровень и время переключаются на месте, три и четыре нажатия — полный круг.
  for(const [tile,field,count] of [['sg-level','set-difficulty',3],['sg-duration','set-duration',4]]){
    const start=el(field).value,seen=new Set();
    for(let i=0;i<count;i++){
      click(tile);
      seen.add(el(field).value);
      check(el(tile).querySelector('strong').textContent && el(tile).querySelectorAll('.lit').length===1,'Плитка '+tile+' показывает выбор');
    }
    check(seen.size===count && el(field).value===start,'Полный круг · '+tile);
  }
  click('sg-weather');
  check(!el('quick-menu').hidden && document.activeElement.closest('#quick-menu'),'Условия открываются поверх меню');
  lobby.navigate('Escape');
  check(el('quick-menu').hidden && document.activeElement===el('sg-weather'),'Назад возвращает на ту же плитку');
  const confirmPair=id=>{
    click(id);
    const panel=el('competitions');
    check(!panel.hidden && active(el('friendly-tab')) && panel.querySelectorAll('[data-team]').length===32,'Выбор сборных · '+id);
    const confirm=()=>panel.querySelector('.cup-scout .primary').click();
    const home=panel.querySelector('[data-team][aria-pressed=true]').dataset.team;
    confirm();
    check(panel.querySelector('[data-team]:disabled')?.dataset.team===home && panel.querySelectorAll('[data-team]:enabled').length===31,'Выбор соперника');
    confirm();
    check(panel.hidden && active(el('sg-match')) && !lobby.series,'Возврат с выбранной парой');
  };
  confirmPair('sg-match');
  click('sg-yes');
  check(!lobby.open && !input.suspended && el('set-duration').disabled,'Первый выход на поле');
  m.score[0]=2;
  m.clock=342;
  const {damage}=pitch.userData.divots;
  damage.write(m.replay.elapsed,1,2,1,0,1,SLIDE,1);
  click('touch-pause');
  click('pause-exit');
  click('leave-back');
  check(!el('pause-card').hidden && m.score[0]===2 && m.clock===342,'Отмена выхода сохраняет игру');
  check(damage.count===1,'При отмене выхода остаются следы на газоне');
  click('pause-exit');
  click('leave-confirm');
  check(clean(),'С обложки можно начинать новый матч');
  check(damage.count===0,'Новый матч начинается с чистой карты следов');
  check(el('set-voice').value===volume && !active(el('sg-sound')),'Тихий старт не стирает громкость');
  click('sg-penalties');
  el('side-modes').children[1].click();
  click('sg-yes');
  check(m.shootout && m.humanTeam===m.teams[1],'Серия за гостей');
  click('touch-pause');
  click('pause-exit');
  click('leave-confirm');
  check(clean() && el('penalty-tv').hidden && !document.body.classList.contains('shootout'),'Выход из серии');
  confirmPair('sg-pair');
  el('side-modes').children[0].click();
  click('sg-yes');
  m.fullTime();
  check(!el('report-menu').hidden && m.hud.statsCard.classList.contains('show'),'Выход доступен в протоколе');
  click('report-menu');
  check(clean() && m.allPlayers[0]===first && m.scene===pitch,'То же поле и те же модели после свистка');
  if(quiet)click('sg-sound');
  return results;
}
