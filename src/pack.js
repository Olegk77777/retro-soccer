// Пак атрибутики: слой, который решает, ЧЕЙ это матч.
//
// Всё, что делает игру «Бразилия — Франция, Стад де Франс, 1998», собрано в
// один манифест данных: названия команд, фамилии, формы, рекламные щиты, мяч,
// подпись стадиона. Код об этом не знает — он спрашивает у пака.
// Смена релизного билда = одна строка в data/packs.json, логика не трогается
// (правило «данные ≠ код»; зачем это нужно — База-знаний/Исследования/17).
//
// Модуль грузит пак на верхнем уровне (top-level await): все, кто его
// импортирует, получают уже готовые данные и не городят промисы у себя.

import {dressTeams} from './strips.js';

const REVISION = '?v=whistle160';
const REGISTRY = './data/packs.json' + REVISION;

// Если паки не прочитались, игра обязана открыться: стадион, мяч и управление
// не зависят от атрибутики. Матча не будет — ровно как раньше при битом JSON.
const FALLBACK = Object.freeze({
  id: 'fallback',
  title: 'МАТЧ',
  venue: 'ТОВАРИЩЕСКИЙ МАТЧ',
  textures: { boards: null, ball: null, channelLogo: null },
  teams: null,
});

const fetchJSON = (url) => fetch(url).then((r) => {
  if (!r.ok) throw new Error(`${url} → HTTP ${r.status}`);
  return r.json();
});

async function loadPack() {
  const registry = await fetchJSON(REGISTRY);

  // ?pack=retro-legends — посмотреть публичный билд, не трогая файл.
  // Удобно для записи роликов: ссылка сразу открывает чистую версию.
  const asked = new URLSearchParams(location.search).get('pack');
  const id = asked && registry.packs?.includes(asked) ? asked : registry.active;

  const base = `./data/packs/${id}/`;
  const pack = await fetchJSON(base + 'pack.json' + REVISION);
  // Пути к составам — относительно папки пака (это его данные),
  // пути к текстурам — от корня сайта (они общие для всех паков).
  const ids=new URLSearchParams(location.search).get('pair')?.split('-') || [];
  const pair=ids.map(id=>pack.cup?.teams.find(t=>t.id===id) || pack.clubs?.find(t=>t.id===id));
  const chosen=pair.length===2 && pair.every(Boolean) && pair[0]!==pair[1] && !!pair[0].club===!!pair[1].club;
  const files=chosen ? pair.map(t=>t.file) : ['home','away'];
  const [home,away,bench,men] = await Promise.all([
    ...files.map(key=>fetchJSON(base+(pack.teams[key] || (pair[0]?.club?'':'teams/')+key+'.json')+REVISION)),
    pack.reserves && files.some(key=>pack.teams[key]) ? fetchJSON(base + pack.reserves + REVISION).catch(e=>{
      console.warn('Заявка запасных недоступна. Играем стартовым составом.',e);
      return null;
    }) : null,
    // Все участники турниров одной строкой каждый. Без списка турнир
    // идёт как раньше, только без бомбардиров и дисквалификаций.
    pack.cup ? fetchJSON(base+'men.json'+REVISION).catch(e=>{
      console.warn('Список участников турнира недоступен.',e);
      return null;
    }) : null,
  ]);
  const teams=[home,away];
  for(const [i,t] of teams.entries())if(Array.isArray(bench?.[files[i]]))t.bench=bench[files[i]];
  const selected=chosen ? pair : pack.cup && files.map(file=>pack.cup.teams.find(t=>t.file===file));
  if(chosen) dressTeams(teams,pair,pack.cup.keepers);

  return {
    id,
    title: pack.title || FALLBACK.title,
    venue: chosen ? FALLBACK.venue : pack.venue || FALLBACK.venue,
    catalog:pack.cup?.teams, clubs:pack.clubs, men, pair:selected?.map(t=>t.id),
    textures: { boards: null, ball: null, channelLogo: null, ...(pack.textures || {}) },
    teams,
  };
}

export const PACK = await loadPack().catch((e) => {
  console.error('Не удалось загрузить пак атрибутики:', e);
  return FALLBACK;
});
