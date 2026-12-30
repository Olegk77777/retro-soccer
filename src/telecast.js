// Подписи для титров и альбома. Получают данные матча, не меняют состав.
export function caption(text) {
  if (text === 'США' || text === 'ЮАР') return text;
  return text.toLowerCase().replace(/(^|[\s.-])\p{L}/gu, s => s.toUpperCase());
}

export function featuredPlayer(team) {
  return team.squad.find(p => p.number === team.cover) || team.squad[team.squad.length-1];
}

export function goalMinute(seconds, period = 2) {
  const n = Math.max(1, Math.ceil(seconds / 60));
  if (period>2) {
    const end=period===3?105:120;
    return n>end ? `${end}+${n-end}′` : `${n}′`;
  }
  if (period === 1 && n > 45 && n < 90) return `45+${n - 45}′`;
  return n > 90 ? `90+${n - 90}′` : `${n}′`;
}

export function clockText(seconds, period = 2) {
  if (seconds > [0,2700,5400,6300,7200][period]) return goalMinute(seconds,period);
  const t = Math.floor(seconds);
  const two = v => String(v).padStart(2, '0');
  return two(Math.floor(t / 60)) + ':' + two(t % 60);
}

// Если у нового пака ещё нет флага, видна метка цвета формы.
export function paintFlag(element, team) {
  if (!element) return;
  element.classList.add('flag');
  element.classList.toggle('crest',!!team.club);
  element.style.backgroundColor = team.colors.primary;
  element.style.backgroundImage = team.flag ? `url("${team.flag}")` : 'none';
}
