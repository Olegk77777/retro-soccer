// Одна строка на приём. Пользователь видит лишь свою колонку и выбранную тему.
import {el,pressed} from './menu-ui.js';

const moves={
  attack:[
    ['Движение','Стик слева','Стрелки','Левый стик'],
    ['Рывок','Рывок','E','RT / R2'],
    ['Пас в ноги и первый розыгрыш','Пас','S','A'],
    ['Пас на ход','На ход','W','Y'],
    ['Удар по воротам','Удар','D','B'],
    ['Навес','Пас ↑','A','X'],
    ['Заброс за спины защитников','На ход ↑','Q + W','LB + Y'],
    ['Перебросить вратаря','Удар ↑ коротко','Q + D','LB + B'],
    ['Стенка с партнёром',null,'Q + S, затем W','LB + A, затем Y'],
  ],
  defend:[
    ['Сменить игрока','Смена','Q','LB / L1'],
    ['Выбрать защитника','Смахни со Смены','Q, затем стрелка','Правый стик'],
    ['Отобрать мяч ногой','Отбор','D','B'],
    ['Сопровождать','Держи Отбор','Держи S','Держи A'],
    ['Побороться плечом','Отпусти Отбор','Отпусти S','Отпусти A'],
    ['Подкат','Подкат','A','X'],
    ['Прессинг','Держи Пресс',null,null],
    ['Выход вратаря','Отбор ↑ и держи','Держи W','Держи Y'],
  ],
  moves:[
    ['Финт на бегу','Резко смени курс','Резко смени стрелку','Резко смени курс'],
    ['Переступ, проброс, крокета или рулетка','Рывок ↑','Shift','LT / L2'],
    ['Ложный удар','Удар ↓','Shift + D','LT + B'],
    ['Близкий контроль и мягкий приём','Рывок ↑ и держи','Держи Shift','Держи LT'],
    ['Пас в касание','Пас в полёте','S или W в полёте','A или Y в полёте'],
    ['Удар с лёта или головой','Держи Удар','Держи D','Держи B'],
    ['Подкрутка после удара','Стик вбок','Стрелка вбок','Стик вбок'],
    ['Положить пойманный мяч под ноги','Рывок ↑','Shift','LT / L2'],
  ],
  set:[
    ['Аут и короткий розыгрыш','Пас','S','A'],
    ['Подача с углового','Пас ↑','A','X'],
    ['Штрафной или пенальти в матче','Стик ↑ ↓ + Удар','↑ ↓ + D','Стик ↑ ↓ + B'],
    ['Бросок вратаря в матче','Стик ↑ ↓','↑ ↓','Стик ↑ ↓'],
    ['Серия пенальти','Держи в воротах','← → и D','Стик ← → и B'],
    ['Бросок вратаря в серии','Коснись угла','Держи ← →','Стик ← →'],
    ['Бросок рукой','Пас','S или W','A или Y'],
    ['Вынос ногой','Удар','D','B'],
  ],
  other:[
    ['Выбор в меню','Касание','Стрелки или Tab','Стик или крестовина'],
    ['Подтвердить','Касание','Enter или пробел','A'],
    ['Назад','Кнопка назад','Esc','B'],
    ['Пауза','Табло или пауза','P или Esc','Start'],
    ['Сменить раздел настроек','Коснись раздела','Tab, затем Enter','LB / RB'],
    ['Сменить игрока в альбоме','Портрет','← →','← →'],
    ['Разделы альбома','Вкладки внизу','Tab, затем Enter','LB / RB'],
    ['Фаза на доске, финты запасных','Кнопка на странице','Tab, затем Enter','X'],
    ['Повтор, пауза и ход записи','Кнопка плеера','Пробел','A'],
    ['Повтор, камера','Проведи пальцем','↑ ↓ или 1–6','LB / RB'],
    ['Повтор, касание и моменты','Кнопки плеера','C и [ ]','X и LT / RT'],
  ],
};
const tips={
  attack:'Держи кнопку для силы и отпускай для удара. Белая стрелка показывает адресата паса, золотое кольцо — цель заброса.',
  defend:'Подходи спереди или сбоку. Подкат сзади и толчок в спину могут закончиться карточкой.',
  moves:'При финте оставь стик в центре для переступа, направь вперёд для проброса, вбок для крокеты или назад для рулетки. Личные приёмы смотри в «Составах».',
  set:'В матче выбирай угол по вертикали. В серии камера смотрит из-за спины, поэтому направление выбирается по горизонтали.',
  other:'Для замены открой тактику на паузе или в перерыве. Выбери игрока и запасного, затем подтверди. Разрешены три замены, вратарь меняется на вратаря.',
};

// Направление жеста видно прямо на раскладке. Перетаскивание панели
// на паузе меняет положение всей группы, а порядок четырёх кнопок сохраняется.
function thumbGuide(attack) {
  const ipad=/\biPad\b/i.test(navigator.userAgent) || navigator.platform==='iPad' ||
    navigator.platform==='MacIntel' && navigator.maxTouchPoints>1;
  const keys=attack ? (ipad?['Рывок','На ход','Удар','Пас']:['На ход','Удар','Рывок','Пас'])
    : ['Подкат','Отбор','Пресс','Смена'];
  const figure=document.createElement('figure');
  figure.className='thumb-guide';
  const note=document.createElement('figcaption');
  note.textContent=attack ? 'Слева стик, справа кнопки. Начни с паса. С «Рывка» можно скользнуть на «Пас» или «Удар» и отпустить.'
    : 'Нажми «Смена», чтобы взять ближайшего защитника. Для выбора другого смахни с кнопки в его сторону.';
  const pad=document.createElement('div');
  pad.setAttribute('aria-label','Слева '+keys[0]+', сверху '+keys[1]+', справа '+keys[2]+', снизу '+keys[3]);
  pad.setAttribute('role','img');
  for(const name of keys){
    const key=document.createElement('span');
    key.textContent=name;
    if(name==='Рывок'||name==='Смена')key.className='highlight';
    pad.append(key);
  }
  figure.append(pad,note);
  return figure;
}

export function mountGuide() {
  let device,topic;
  function show(nextDevice=device,nextTopic=topic) {
    device=nextDevice;
    topic=nextTopic;
    const index={touch:1,keys:2,pad:3}[device];
    for(const id of ['device','topic'])for(const b of el('guide-'+id).children)
      pressed(b,b.value===(id==='device'?device:topic));
    const list=el('guide-list');
    list.replaceChildren();
    const note=text=>{
      const p=document.createElement('p');
      p.textContent=text;
      list.append(p);
    };
    const thumb=device==='touch' && ['attack','defend'].includes(topic);
    if(thumb)list.append(thumbGuide(topic==='attack'));
    const listOfMoves=thumb ? moves[topic].slice(topic==='attack'?5:2) : moves[topic];
    for(const row of listOfMoves) {
      if(!row[index])continue;
      const item=document.createElement('div'), key=document.createElement('kbd');
      key.textContent=row[index];
      item.append(row[0],key);
      list.append(item);
    }
    if(!thumb)note(tips[topic]);
    if(thumb && topic==='attack')note('↑ означает смахивание вверх. Удерживай кнопку для силы.');
    if(topic==='other' && device==='touch')note('На паузе открой «Настроить кнопки». Двигай стик и кнопки под большие пальцы. Их положение в двух ориентациях сохраняется отдельно.');
    if(topic==='other' && device==='keys')note('В повторе клавиша V меняет скорость. Стрелки ← и → перематывают на полсекунды, с Shift — по одному кадру.');
    if(topic==='moves' && device==='touch')note('Длинным движением от кнопки удара или по правой части поля можно нарисовать траекторию мяча.');
  }
  for(const b of el('guide-device').children)b.onclick=()=>show(b.value);
  for(const b of el('guide-topic').children)b.onclick=()=>show(device,b.value);
  return show;
}
