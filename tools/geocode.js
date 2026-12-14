// 補座標：替 data.json 裡還沒有 geo_level 的項目查經緯度，寫回 data.json
// 來源：OpenStreetMap Nominatim（https://operations.osmfoundation.org/policies/nominatim/）
//   規定：單執行緒、每秒最多 1 次、要自訂 User-Agent、結果要自己存起來（不重查）
// 用法：node tools/geocode.js            → 補全部缺座標的項目
//       node tools/geocode.js 景點       → 只補某一類（美食／景點）
// 欄位：lat、lng（查不到為 null）、geo_level
//   door=準到門牌、street=準到路名、name=用店名查到、coarse=只到鄉鎮／村、miss=查不到、manual=人工填
// 手動修正：把 lat、lng 改成正確值、geo_level 改成 manual，之後重跑不會覆蓋
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data.json');
const ONLY = process.argv[2] || '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const CITY = { '高雄': '高雄市', '屏東': '屏東縣', '花蓮': '花蓮縣', '台東': '臺東縣', '宜蘭': '宜蘭縣' };
const cityFull = c => CITY[c] || c;
// 回傳這些 addresstype 代表只定位到行政區中心，距離只能當參考
const COARSE = new Set(['town', 'village', 'city', 'county', 'suburb', 'city_district', 'district', 'hamlet',
  'municipality', 'state', 'quarter', 'neighbourhood', 'isolated_dwelling']);

// area 格式「行政區（說明，地址）」：取括號內最後一段像地址的文字
function addrOf(d) {
  const m = String(d.area || '').match(/^(.*?)（(.*)）$/);
  const dist = m ? m[1] : String(d.area || '');
  const parts = (m ? m[2] : '').split(/[，,、]/).filter(p => /[路街道巷號段]/.test(p));
  return cityFull(d.city) + dist + (parts.pop() || '');
}

async function lookup(text) {
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&countrycodes=tw&limit=1&q=' + encodeURIComponent(text);
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': 'taiwan-food-spots-geocode/1.0', 'Accept-Language': 'zh-TW' } });
      await sleep(1100);
      if (r.status === 429 || r.status >= 500) { await sleep(30000); continue; }
      const j = await r.json();
      return j[0] ? { lat: +j[0].lat, lng: +j[0].lon, kind: j[0].addresstype || j[0].type } : null;
    } catch (e) {
      await sleep(10000);
    }
  }
  return null;
}

async function geocode(d) {
  const addr = addrOf(d);
  let r = await lookup(addr), via = 'door';
  if (!r) {
    const street = addr.replace(/[0-9-]+號.*$/, '');
    if (street !== addr) { r = await lookup(street); via = 'street'; }
  }
  if (!r) { r = await lookup(d.name + ' ' + cityFull(d.city)); via = 'name'; }
  if (!r) return { lat: null, lng: null, geo_level: 'miss' };
  if (via === 'door' && !/號/.test(addr)) via = 'street';
  if (COARSE.has(r.kind)) via = 'coarse';
  return { lat: +r.lat.toFixed(6), lng: +r.lng.toFixed(6), geo_level: via };
}

const save = data => fs.writeFileSync(FILE, JSON.stringify(data, null, 1).replace(/\n/g, '\r\n'));

(async () => {
  const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  const todo = data.filter(d => !d.geo_level && (!ONLY || d.type === ONLY));
  console.log(`待補 ${todo.length} 筆`);
  let n = 0;
  for (const d of todo) {
    Object.assign(d, await geocode(d));
    if (++n % 20 === 0) { save(data); console.log(`已完成 ${n}/${todo.length}`); }
  }
  save(data);
  const count = {};
  data.forEach(d => { count[d.geo_level || '未查'] = (count[d.geo_level || '未查'] || 0) + 1; });
  console.log('完成', JSON.stringify(count));
})();
