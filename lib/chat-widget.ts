import { upcoming, suggest, type Item } from "./next-task";
const bytes = new TextEncoder();

export function widgetData(
  items: Item[],
  today: string,
  minutes: number,
  en = false,
  notice = "",
) {
  const choices = minutes
    ? suggest(items, today, minutes)
    : upcoming(items, today);
  const short = (value: string, max: number) => {
    const letters = Array.from(value);
    return letters.length <= max
      ? value
      : letters.slice(0, max - 1).join("") + "…";
  };
  const rows = choices.slice(0, minutes ? 1 : 4).map((t) => {
    const [day, hour] = t.due?.split("T") || [];
    const date =
      day === today
        ? en
          ? "Today"
          : "Сегодня"
        : day?.slice(5).split("-").reverse().join(".");
    const detail = [
      date,
      hour && (hour !== "23:59" || t.dueTime) ? hour : "",
      t.estimateMinutes ? t.estimateMinutes + (en ? " min" : " мин") : "",
      t.unitsTotal ? t.unitsDone + "/" + t.unitsTotal : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return [
      t.id,
      t.project
        ? short(t.project, 18) + " › " + short(t.title, 27)
        : short(t.title, 48),
      detail,
      minutes && t.context ? short(t.context, 72) : undefined,
    ];
  });
  const payload = { rows, minutes, notice, en, at: Date.now() };
  while (rows.length && bytes.encode(JSON.stringify(payload)).length > 1024)
    rows.pop();
  return JSON.stringify(payload);
}

// The HTML never contains task content. User strings only reach textContent.
export const widgetHtml = `<style>
body{padding-bottom:12px;overflow-wrap:anywhere}
h3{margin:2px 0;font-size:16px}
#controls{display:flex;gap:4px}
#controls button{flex:1;min-height:40px;padding:6px 2px}
.row{box-sizing:border-box;min-height:40px;white-space:normal}
#items{margin:4px 0 8px}
.row{display:block;text-align:left;background:transparent;color:var(--tg-theme-text-color);padding:7px 0;width:100%;border-bottom:1px solid var(--tg-theme-secondary-bg-color)}
.row:active{opacity:.5}
small{display:block;color:var(--tg-theme-hint-color);margin-top:2px}
button{padding:8px}
#again{color:var(--tg-theme-link-color);background:transparent;padding-left:0}
</style>
<h3 id="title">Doonext</h3><div id="items"></div>
<div id="controls"></div><button id="again" onclick="ask('refresh')">↻</button>
<script>
var api=TelegramWidget,busy=false,en=false,page=0,last=0;
function el(id){return document.getElementById(id)}
function tx(ru,eng){return en?eng:ru}
function button(parent,label,action){
 var b=document.createElement('button');b.textContent=label;
 b.onclick=function(){ask(action)};parent.appendChild(b);return b
}
function draw(raw){
 var data=JSON.parse(raw);en=data.en;page=data.minutes;
 el('title').textContent=data.notice||(page?tx('Есть ','You have ')+page+tx(' мин',' min'):tx('Ближайшие дела','Up next'));
 var list=el('items'),nav=el('controls');
 list.textContent=data.rows.length?'':tx('Подходящих дел пока нет','Nothing fits right now');
 nav.textContent='';
 data.rows.forEach(function(row){
   var b=button(list,row[1],'open:'+row[0]);b.className='row';
   if(row[2]){var info=document.createElement('small');info.textContent=row[2];b.appendChild(info)}
   if(row[3]){var note=document.createElement('p');note.textContent=row[3];list.appendChild(note)}
 });
 if(page&&data.rows.length){
   var id=data.rows[0][0];
   button(nav,tx('Готово','Done'),'done:'+id);
   button(nav,tx('На паузу','Pause'),'pause:'+id);
 }else [10,30,60].forEach(function(m){button(nav,m+tx(' мин',' min'),'pick:'+m)});
 el('again').textContent=page?tx('Все дела','Overview'):tx('Обновить','Refresh')
}
function fail(err){
 busy=false;
 var reason=err&&err.code;
 el('title').textContent=reason==='RATE_LIMITED'||reason==='BUSY'?tx('Повтори через пару секунд','Try again in a moment'):
 reason==='NOT_ALLOWED'?tx('Открой /all в чате','Open /all in chat'):
 tx('Нет ответа. Обнови список','No reply. Tap refresh')
}
function ask(action,silent){
 if(busy){if(!silent)el('title').textContent=tx('Обновляю. Повтори через секунду','Updating. Try again shortly');return}
 busy=true;last=Date.now();
 if(!silent)el('title').textContent=tx('Секунду…','One moment…');
 try{
 api.request(action).then(function(a){
   busy=false;try{draw(a.result)}catch(e){fail(e)}
 },fail)
 }catch(e){fail(e)}
}
try{draw(api.chatData);last=JSON.parse(api.chatData).at||0}catch(e){fail(e)}
api.ready();
function refresh(){if(Date.now()-last>6000)ask(page?'pick:'+page:'refresh',true)}
refresh();api.onEvent('activated',refresh);
</script>`;
