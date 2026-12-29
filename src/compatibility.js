// Резервный запуск для WebKit без карт импорта. В современных браузерах
// этот файл и ES Module Shims не загружаются. Сеть нужна только для самой игры.
// ES Module Shims 2.8.4, MIT, https://github.com/guybedford/es-module-shims

// На старом телефоне стекло занимает видимое окно. Пороги раскладки
// берём из тех же стилей, сохраняем свои единицы ширины у наклеек.
export function fitCSS(source) {
  return source.replace(/@container\s+([^{]+)/g,(_,limits)=>'@media '+limits
      .replace(/\((aspect-ratio|width|height) ([<>]=?) ([\d/]+(?:px)?)\)/g,
        (_,what,op,n)=>'('+(op[0]==='<'?'max':'min')+'-'+what+': '+n+')')
      .replace(/\((\([^()]+\) and \([^()]+\))\)/g,'$1').replace(/ or /g,', '))
    .replace(/(-?(?:\d*\.)?\d+)cq([wh])\b/g,'calc($1 * var(--glass-$2))')
    .replaceAll('../textures/','./textures/');
}

async function oldLayout() {
  const tv=document.getElementById('tv-screen');
  if(!tv || CSS.supports('width','1cqw')) return;
  const sheets=[...document.querySelectorAll('head style,head link[rel=stylesheet]')];
  const texts=await Promise.all(sheets.map(async node=>{
    if(!node.href) return node.textContent;
    const response=await fetch(node.href);
    if(!response.ok) throw Error('Не загружено оформление '+node.href);
    return response.text();
  }));
  for(const [i,old] of sheets.entries()) {
    const style=document.createElement('style');
    style.textContent=fitCSS(texts[i]);
    old.replaceWith(style);
  }
  function measure() {
    tv.style.setProperty('--glass-w',tv.clientWidth/100+'px');
    tv.style.setProperty('--glass-h',tv.clientHeight/100+'px');
  }
  measure();
  new ResizeObserver(measure).observe(tv);
  // Альбом меняет страницу целиком. Старые карточки больше не наблюдаем.
  const observer=new ResizeObserver(entries=>{
    for(const {target,contentRect} of entries)
      target.style.setProperty('--glass-w',contentRect.width/100+'px');
  });
  const collect=()=>{
    observer.disconnect();
    for(const sticker of tv.querySelectorAll('.sticker'))observer.observe(sticker);
  };
  const pages=new MutationObserver(collect);
  for(const id of ['cover-pair','match-book'])
    pages.observe(document.getElementById(id),{childList:true,subtree:true});
  collect();
}

export async function start(entry) {
  const map=JSON.parse(document.querySelector('script[type=importmap]').textContent);
  window.esmsInitOptions={shimMode:true,noLoadEventRetriggers:true};
  await Promise.all([oldLayout(),import('../vendor/es-module-shims.js')]);
  window.importShim.addImportMap(map);
  return window.importShim(new URL(entry,document.baseURI).href);
}
