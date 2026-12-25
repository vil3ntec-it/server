import { Resvg } from '@resvg/resvg-js';

const fa = n => n == null ? '—' : n.toLocaleString('fa-IR');
export function reportPng({ only, pending, ending, recent, active, codes, sites, now }) {
  const title = only === 'pump' ? 'پمپ' : only === 'shop' ? 'فروشگاه' : 'مرکز فرمان';
  const data = [
    ['پیام منتظر', pending, '#1658bc'], ['اشتراک فعال', active, '#007858'],
    ['پایان تا هفت روز', ending, '#af4513'], ['حساب تازه در یک روز', recent, '#7345ba'],
    ['کد اشتراک آماده', codes, '#155c70'], ['سایت خاموش', sites, '#ab2645'],
  ];
  const labels = (x,y,size,label,color='#14283d') =>
    `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="middle">${label}</text>`;
  const cards = data.map(([key,value,color],i) => {
    const x = i % 2 ? 26 : 491, y = 122 + Math.floor(i/2)*167;
    return `<g transform="translate(${x} ${y})"><rect width="443" height="150" rx="22" fill="white"/>
      <rect x="409" y="44" width="7" height="62" rx="3" fill="${color}"/>
      ${labels(220,49,26,key)}${labels(220,116,55,fa(value),color)}</g>`;
  }).join('');
  const when = new Date(now).toLocaleString('fa-IR',{timeZone:'Asia/Kabul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="676" font-family="Tahoma, DejaVu Sans, sans-serif">
    <rect width="960" height="676" fill="#edf2f7"/><rect width="960" height="99" fill="#122b46"/>
    ${labels(735,63,36,title,'#ffffff')}${labels(245,60,25,when,'#d8ebff')}${cards}
    ${labels(480,652,20,'KARMOD3   /   ' + (data.some(([,v])=>v==null) ? 'خط تیره یعنی داده در دسترس نبود' : 'گزارش امروز'),'#41556e')}</svg>`;
  return new Resvg(svg).render().asPng();
}
