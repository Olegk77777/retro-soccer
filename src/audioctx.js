// Общий звуковой контекст на всю игру.
//
// Зал (src/crowd.js) и свисток (src/sfx.js) обязаны жить в ОДНОМ
// AudioContext. Два контекста на iOS — это два аппаратных потока: они не
// синхронизированы между собой, второй часто остаётся спящим после жеста
// пользователя, а на старых устройствах просто не создаётся (лимит).
//
// Политика автоплея (iOS/Chrome): до первого касания или клавиши контекст
// «спит», и всё, что мы в него отправим, не прозвучит. Поэтому здесь же
// живёт разблокировка первым жестом и очередь тех, кто хочет завестись
// сразу после неё (зал подхватывает петли, интро добирает свисток).
//
// ЖЕСТ НУЖЕН КАЖДЫЙ ЗАПУСК, И ЗАПОМНИТЬ ЕГО НЕЛЬЗЯ (правило с 30.07.2026).
// Разрешение на звук не хранится ни в localStorage, ни в профиле сайта: оно
// живёт ровно один документ, и после F5 всё начинается заново. Поэтому игра
// получает жест при нажатии «Начать матч» (lobby.js) — это не украшение, а
// единственный способ получить жест ДО первого кадра. Раньше первым жестом
// оказывалось нажатие ПАС на розыгрыше, и стадион молчал всю заставку.

let ctx = null;
let unlocked = false;
// Просмотр освещения стрелками ещё не означает согласие включить звук.
let denied = !!document.getElementById('sound-gate');
let output = null;
const waiting = [];

export function audioCtx() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ctx = new AC();
    // iOS 16.4+: без этой строки WebAudio живёт в категории «ambient», а её
    // глушит боковой переключатель звонка и режим «Не беспокоить». Звук при
    // этом честно играет — просто не идёт в динамик, и снаружи это выглядит
    // ровно как «браузер заблокировал звук». playback — категория плеера,
    // ей переключатель не указ. Свойства нет в старых Safari — молча мимо.
    try {
      if (ctx && navigator.audioSession) navigator.audioSession.type = 'playback';
    } catch (e) { /* браузер без audioSession */ }
  }
  return ctx;
}

// Контекст, готовый звучать прямо сейчас. null — значит жеста ещё не было
// и посылать в него что-либо бессмысленно.
export function audioLive() {
  if (denied) return null;
  const c = audioCtx();
  return c && c.state === 'running' ? c : null;
}

// Свисток, удар и трибуны на голе складываются уже после своих регуляторов.
// Мягко сжимаем только пики общей суммы. Подводим сигнал с запасом 9.5 дБ,
// иначе сам вход WaveShaper обрезал бы всё выше единицы ещё до кривой.
export function tvOutput(c) {
  if (output) return output;
  output=c.createGain();
  output.gain.value=1/3;
  const guard=c.createWaveShaper(), curve=new Float32Array(4097);
  for(let i=0;i<curve.length;i++) {
    const x=6*i/(curve.length-1)-3, mag=Math.abs(x);
    curve[i]=mag<.62 ? x : Math.sign(x)*(.62+.30*Math.tanh((mag-.62)/.30));
  }
  guard.curve=curve;
  output.connect(guard);
  guard.connect(c.destination);
  return output;
}

// Звук уже разрешён и хотя бы раз реально играл.
export function audioUnlocked() {
  return unlocked && !!audioLive();
}

// Позвать fn, когда звук разрешат. Если он уже разрешён — сразу.
export function onAudioUnlock(fn) {
  if (unlocked && audioLive()) fn();
  else waiting.push(fn);
}

// ТОЛЧОК ТИШИНОЙ. Safari считает контекст по-настоящему запущенным только
// после того, как в него что-то реально сыграли: `resume()` возвращает
// «running», а первый настоящий звук всё равно теряется. Буфер в один сэмпл
// стоит ноль и снимает этот класс проблем целиком.
function kick(c) {
  try {
    const src = c.createBufferSource();
    src.buffer = c.createBuffer(1, 1, c.sampleRate);
    src.connect(c.destination);
    src.start(0);
  } catch (e) { /* контекст не в том состоянии — разберётся следующий жест */ }
}

// Общий финал разблокировки: очередь зовём РОВНО ОДИН раз и только когда
// контекст действительно ожил, иначе подписчики (петли зала) сработают
// вхолостую и второго шанса у них не будет.
function finishUnlock(c) {
  // Пользователь мог вернуться в меню, пока браузер выполнял resume().
  // Проверяем запрет ещё раз в самом конце цепочки.
  if (denied) {
    if (c && c.state === 'running') c.suspend().catch(() => {});
    return false;
  }
  if (!c || c.state !== 'running') return false;
  if (!unlocked) {
    unlocked = true;
    kick(c);
  }
  // На повторном старте контекст уже создан. В очереди только новые
  // подписчики — старые звуки по второму кругу не запускаются.
  for (const fn of waiting.splice(0)) {
    try { fn(); } catch (e) { console.warn('[audio] подписчик разблокировки упал:', e); }
  }
  return true;
}

function unlock() {
  if (denied) return;
  const c = audioCtx();
  if (!c) return;
  // resume асинхронный: проверяем состояние уже после его обещания, иначе
  // очередь сработает вхолостую на первом же касании
  Promise.resolve(c.state === 'running' ? null : c.resume())
    .then(() => finishUnlock(c))
    .catch(() => { /* браузер ещё не считает жест достаточным — ждём следующего */ });
}

// Первый тап принимаем и во время сборки стадиона. Запускаем только
// тишину. Очередь ждёт реального начала матча, а «Назад» ничего не озвучит.
export function primeAudio() {
  const c=audioCtx();
  if(c) c.resume().then(()=>kick(c)).catch(()=>{});
}

// Вызываем прямо из нажатия. Для отложенного старта контекст уже разбудил
// primeAudio. Если жеста не хватило, на поле останется кнопка звука.
export function forceAudio() {
  denied = false;
  const c = audioCtx();
  if (!c) return Promise.resolve(false);
  return Promise.resolve(c.state === 'running' ? null : c.resume())
    .then(() => finishUnlock(c))
    .catch(() => false);
}

// Выключенный динамик на обложке. Одной громкости зала тут
// не хватило бы: свисток арбитра и шипение файеров ползунку НЕ подчиняются
// намеренно (это поле, а не трибуна), и в тихой комнате первый же свисток
// выдал бы игру. Поэтому глушим контекст целиком и запрещаем разблокировку
// по жестам — иначе первое же нажатие в игре завело бы звук обратно.
export function denyAudio() {
  denied = true;
  const c = ctx;
  if (c && c.state === 'running') c.suspend().catch(() => {});
}

for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
  window.addEventListener(ev, unlock, { passive: true });
}

// iOS уводит контекст в 'interrupted' на звонке, будильнике и переключении
// приложения — и обратно сам не возвращает. Слушатели жестов выше это
// вылечат при первом касании, но зал не должен молчать до него: вкладка
// снова видна — пробуем вернуться сами. Без прежнего разрешения это не
// сработает и ничего не сломает, потому что resume просто отклонится.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !unlocked || denied) return;
  const c = ctx;
  if (c && c.state !== 'running') c.resume().catch(() => {});
});
