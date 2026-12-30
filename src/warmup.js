// Выбор другой пары ведёт на новую страницу. Только при возврате на эту
// афишу (та же пара или отмена) понадобится стадион текущей страницы.
export function afterPicker(panel) {
  if(!panel.hidden)return new Promise(resolve=>panel.addEventListener('close',resolve,{once:true}));
}

// Каждая часть сборки идёт отдельным заданием браузера. Между ними проходят
// нажатия, поворот и отрисовка. В WebKit таймер на фоне может добавлять
// целую секунду к каждой части модели, поэтому используем очередь сообщений.
const channel=typeof window!=='undefined' && typeof MessageChannel!=='undefined' && new MessageChannel();
const waiting=[];
if(channel)channel.port1.onmessage=()=>waiting.shift()();

export function yieldUI() {
  return new Promise(resolve=>{
    if(!channel)return setTimeout(resolve,0);
    waiting.push(resolve);
    channel.port2.postMessage(null);
  });
}

let queue=Promise.resolve();
export function prepare(task) {
  const ready=queue.then(yieldUI).then(task);
  queue=ready.catch(()=>{});
  return ready;
}
