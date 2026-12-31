// Одна строка на приём: название, сенсор, клавиатура, геймпад. Новый удар
// или финт добавляется строкой в свою тему. Подсказки на поле берут подписи
// клавиш отсюда же, поэтому справка и поле не расходятся.
import {el,pressed} from './menu-ui.js';

export const moves={
  attack:[
    ['Движение','Стик слева','Стрелки','Левый стик'],
    ['Рывок','Рывок','E','RT / R2'],
    ['Пас в ноги и первый розыгрыш','Пас','S','A'],
    ['Пас на ход','На ход','W','Y'],
    ['Удар по воротам','Удар','D','B'],
    ['Пас верхом или навес','Смахни с Паса','A','X'],
    ['Заброс за спины защитников','На ход ↑','Q + W','LB + Y'],
    ['Перебросить вратаря','Удар ↑ коротко','Q + D','LB + B'],
    ['Отправить партнёра вперёд','На ход ←','R','RB / R1'],
    ['Подозвать партнёра','На ход ↓','Держи R','Держи RB / R1'],
    ['Стенка с партнёром','На ход →, затем На ход','Q + S, затем W','LB + A, затем Y'],
    ['Закрученный удар','Дуга от кнопки Удар','Держи D и нажми Shift','Держи B и нажми LT'],
    ['Низкий пушечный удар','Удар дважды','D дважды','B дважды'],
  ],
  defend:[
    ['Сменить игрока','Смена','Q','LB / L1'],
    ['Выбрать защитника','Смахни со Смены','Q, затем стрелка','Правый стик'],
    ['Отобрать мяч ногой','Отбор','D','B'],
    ['Сопровождать','Держи Отбор','Держи S','Держи A'],
    ['Побороться плечом','Отпусти Отбор','Отпусти S','Отпусти A'],
    ['Вынос головой на фланг','Стик + Отбор','Стрелка + S','Стик + A'],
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
    ['Скидка себе в борьбе за навес','Только стик','Только стрелки','Только стик'],
    ['Подкрутить мяч в полёте','Снова наклони стик','Снова нажми стрелку','Снова наклони стик'],
    ['Положить пойманный мяч под ноги','Рывок ↑','Shift','LT / L2'],
    ['Длинный проброс на свободное поле','Рывок дважды','E дважды','RT дважды'],
    ['Остановиться с мячом','Отпусти стик','Отпусти стрелки','Отпусти стик'],
  ],
  set:[
    ['Аут и короткий розыгрыш','Пас','S','A'],
    ['Подача с углового','Смахни с Паса','A','X'],
    ['Штрафной или пенальти в матче','Стик ↑ ↓ + Удар','↑ ↓ + D','Стик ↑ ↓ + B'],
    ['Бросок вратаря в матче','Стик ↑ ↓','↑ ↓','Стик ↑ ↓'],
    ['Серия пенальти','Держи в воротах','← → и D','Стик ← → и B'],
    ['Бросок вратаря в серии','Коснись угла','Держи ← →','Стик ← →'],
    ['Бросок рукой','Пас','S или W','A или Y'],
    ['Вынос ногой','Удар','D','B'],
  ],
  other:[
    ['Пропустить заставку','Пропустить','Пробел','A'],
    ['Выбор в меню','Касание','Стрелки или Tab','Стик или крестовина'],
    ['Подтвердить','Касание','Enter или Пробел','A'],
    ['Назад','Кнопка назад','Esc','B'],
    ['Пауза','Табло или значок паузы','P или Esc','Start'],
    ['Сменить раздел настроек','Коснись раздела','PgUp / PgDn','LB / RB'],
    ['Сменить игрока в альбоме','Портрет','← →','← →'],
    ['Разделы альбома','Вкладки сверху','Tab, затем Enter','LB / RB'],
    ['Фаза на доске, финты запасных','Кнопка на странице','Tab, затем Enter','X'],
    ['Повтор, пауза и ход записи','Кнопка плеера','Пробел','A'],
    ['Повтор, камера','Проведи пальцем','↑ ↓ или 1–6','LB / RB'],
    ['Повтор, касание и моменты','Кнопки плеера','C и [ ]','X и LT / RT'],
    ['Начать упражнение заново','Значок рядом с паузой','T','Select'],
  ],
};
const tips={
  attack:'Укажи партнёра и держи дольше для дальнего паса. Отпусти направление, чтобы принять под ноги. С фланга у ворот без прицела подашь в штрафную. Перед точным ударом отпусти рывок и подготовь мяч: на бегу и с соперником на плече мажут чаще.',
  defend:'На подаче займи место перед соперником и зажми кнопку до прыжка. Подкат сзади и толчок в спину могут закончиться карточкой.',
  moves:'При финте оставь стик в центре для переступа, направь вперёд для проброса, вбок для крокеты или назад для рулетки. Личные приёмы смотри в «Составах».',
  set:'В матче выбирай угол по вертикали. В серии камера смотрит из-за спины, поэтому направление выбирается по горизонтали.',
  other:'Для замены открой тактику на паузе или в перерыве. Выбери игрока и запасного, затем подтверди. Разрешены три замены, вратарь меняется на вратаря. Стрелка у фамилии показывает форму дня, полоски под ней — силы: уставший хуже бьёт и пасует. В турнире две жёлтые в разных матчах или красная стоят следующей игры.',
};

// Главные кнопки на рисунке. Место подписи повторяет место клавиши под
// пальцами, поэтому нужную находишь глазами. Остальное ниже списком.
const board={
  keys:{
    attack:{Q:'Верхом',W:'На ход',E:'Рывок',R:'Партнёр',A:'Навес',S:'Пас',D:'Удар'},
    defend:{Q:'Смена',W:'Вратарь',E:'Рывок',A:'Подкат',S:'Опека',D:'Отбор'},
  },
  pad:{
    attack:{X:'Навес',Y:'На ход',B:'Удар',A:'Пас',LT:'Финт',LB:'Верхом',RB:'Партнёр',RT:'Рывок'},
    defend:{X:'Подкат',Y:'Вратарь',B:'Отбор',A:'Опека',LB:'Смена',RT:'Рывок'},
  },
};
const first=new Set(['Пас','Смена']);

// Названия клавиш внутри фразы превращаем в колпачки. «Держи», «затем» и
// прочие слова остаются текстом.
const cap=/^(?:[A-Z]|[LR][TB12]|Shift|Enter|Esc|Start|Select|Tab|PgUp|PgDn|Пробел|[←→↑↓[\]]|1–6|Пас|На ход|Удар|Рывок|Смена|Отбор|Подкат|Пресс)$/;
export function keycaps(text,device) {
  const line=document.createDocumentFragment();
  for(const part of text.split(/(На ход|[\s,]+)/)){
    // Запятая между колпачками лишняя, их и так видно по отдельности.
    if(!cap.test(part)){line.append(part.replace(',',''));continue;}
    const key=document.createElement('kbd');
    key.textContent=part;
    if(device==='pad' && /^[ABXY]$/.test(part))key.className='face '+part.toLowerCase();
    if(device==='touch' && part.length>1)key.className='thumb';
    line.append(key);
  }
  return line;
}

function drawn(className,label,...content) {
  const node=document.createElement('div');
  node.className=className;
  if(label)node.setAttribute('aria-label',label);
  node.append(...content);
  return node;
}
function key(name,text,device) {
  const node=document.createElement('span');
  node.className='key'+(first.has(text)?' highlight':'');
  if(name)node.append(keycaps(name,device).firstChild);
  node.append(text);
  return node;
}
// Направление жеста видно прямо на раскладке. Перетаскивание панели
// на паузе меняет положение всей группы, а порядок четырёх кнопок сохраняется.
function thumbKeys(attack) {
  const ipad=/\biPad\b/i.test(navigator.userAgent) || navigator.platform==='iPad' ||
    navigator.platform==='MacIntel' && navigator.maxTouchPoints>1;
  return attack ? (ipad?['Рывок','На ход','Удар','Пас']:['На ход','Удар','Рывок','Пас'])
    : ['Подкат','Отбор','Пресс','Смена'];
}
function keyMap(device,topic) {
  const figure=document.createElement('figure');
  figure.className='key-map '+device;
  figure.setAttribute('role','img');
  if(device==='touch') {
    const names=thumbKeys(topic==='attack'),note=document.createElement('figcaption');
    note.textContent=topic==='attack' ? 'Нажми или зажми «Пас» для передачи низом. Для навеса проведи от «Паса» в нужную сторону и отпусти. Левый стик отвечает за движение.'
      : 'Нажми «Смена», чтобы взять ближайшего защитника. Для выбора другого смахни с кнопки в его сторону.';
    figure.append(drawn('diamond','',...names.map(n=>key('',n,device))),note);
    figure.setAttribute('aria-label','Слева '+names[0]+', сверху '+names[1]+', справа '+names[2]+', снизу '+names[3]);
    return figure;
  }
  const names=board[device][topic],put=list=>list.filter(k=>names[k]).map(k=>key(k,names[k],device));
  figure.setAttribute('aria-label',Object.entries(names).map(row=>row.join(' ')).join(', '));
  if(device==='keys')figure.append(
    drawn('letters','',drawn('','',...put(['Q','W','E','R'])),drawn('','',...put(['A','S','D']))),
    drawn('arrows','',...['↑','←','↓','→'].map(k=>keycaps(k).firstChild),drawn('','','Движение')));
  else figure.append(
    drawn('side','',drawn('shoulder','',...put(['LT','LB'])),drawn('stick','','Движение')),
    drawn('side','',drawn('shoulder','',...put(['RB','RT'])),drawn('diamond','',...put(['X','Y','B','A']))));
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
    const shown=topic==='attack' || topic==='defend',thumb=device==='touch';
    if(shown)list.append(keyMap(device,topic));
    // Что уже подписано на рисунке, в списке не повторяем.
    const rest=!shown ? moves[topic] : moves[topic].slice(topic==='attack'?5:thumb?2:1);
    for(const row of rest) {
      if(!row[index])continue;
      const item=document.createElement('div'), keys=document.createElement('span');
      keys.className='caps';
      keys.append(keycaps(row[index],device));
      item.append(row[0],keys);
      list.append(item);
    }
    if(!shown || !thumb)note(tips[topic]);
    if(thumb && topic==='attack')note('Чем дольше держишь, тем дальше пас. С «Рывка» можно перейти на «Пас» или «На ход» и продолжить жест тем же пальцем.');
    if(topic==='attack')note('Укажи на партнёра и отправь вперёд или подзови. Белая метка покажет игрока, стрелка на радаре — его путь. Метка порыжела — пас может сорваться: соперник рядом или ты к нему боком. Отпусти направление для паса ему или выбери другого.');
    if(thumb && topic==='attack')note('Для стенки смахни с «На ход» вправо. Отдавший мяч рванёт вперёд. Верни ему на ход или сыграй на третьего.');
    if(topic==='other' && device==='touch')note('На паузе открой «Настроить кнопки». Двигай стик и кнопки под большие пальцы. Их положение в двух ориентациях сохраняется отдельно.');
    if(topic==='other' && device==='keys')note('В повторе клавиша V меняет скорость. Стрелки ← и → перематывают на полсекунды, с Shift — по одному кадру.');
    if(topic==='moves' && device==='touch')note('Длинным движением от кнопки удара или по правой части поля можно нарисовать траекторию мяча.');
  }
  for(const b of el('guide-device').children)b.onclick=()=>show(b.value);
  for(const b of el('guide-topic').children)b.onclick=()=>show(device,b.value);
  return show;
}
