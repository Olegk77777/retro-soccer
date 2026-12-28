// Подписи для титров и альбома. Получают данные матча, не меняют состав.
export function caption(text) {
  return text.toLowerCase().replace(/(^|[\s.-])\p{L}/gu, s => s.toUpperCase());
}

export function featuredPlayer(team) {
  return team.squad.find(p => p.number === team.cover) || team.squad.at(-1);
}

export function goalMinute(seconds) {
  const n = Math.max(1, Math.ceil(seconds / 60));
  return n > 90 ? `90+${n - 90}′` : `${n}′`;
}

export function clockText(seconds) {
  if (seconds > 5400) return goalMinute(seconds);
  const t = Math.floor(seconds);
  const two = v => String(v).padStart(2, '0');
  return two(Math.floor(t / 60)) + ':' + two(t % 60);
}

// Если у нового пака ещё нет флага, видна метка цвета формы.
export function paintFlag(element, team) {
  if (!element) return;
  element.classList.add('flag');
  element.style.backgroundColor = team.colors.primary;
  element.style.backgroundImage = team.flag ? `url("${team.flag}")` : 'none';
}
