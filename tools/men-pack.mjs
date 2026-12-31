// Краткий список всех участников для памяти турнира. Полные карточки 56 команд
// весят около мегабайта, а таблице бомбардиров и дисквалификациям хватает
// строки: номер, имя, амплуа, рейтинг, голевая угроза, хладнокровие.
// Первые 11 строк идут по местам в расстановке, дальше запасные.
import {rate} from '../src/skills.js';

export function menPack(catalog,teams) {
  return Object.fromEntries(catalog.map(({id})=>[id,
    [...teams[id].squad,...teams[id].bench].map(({number,name,skills:s,profile:{position}})=>
      [number,name,position,rate(s,position),
        Math.round(.52*s.finishing+.36*s.instinct+.12*s.heading),s.composure])]));
}

// По строке на команду: правка одной заявки не переписывает весь файл.
export const menText=men=>'{\n'+Object.entries(men).map(([id,rows])=>
  JSON.stringify(id)+':'+JSON.stringify(rows)).join(',\n')+'\n}\n';
