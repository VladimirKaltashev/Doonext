import { actionable, suggest, type Item } from "./next-task";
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
    : actionable(items, today);
  // Show today's actions before the overdue backlog. Keep the original deadline visible.
  if (!minutes)
    choices.sort(
      (a, b) =>
        Number((a.due || "9999") < today) - Number((b.due || "9999") < today),
    );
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
      Array.from((t.project ? t.project + " › " : "") + t.title)
        .slice(0, 48)
        .join(""),
      detail,
      minutes ? t.context?.slice(0, 72) : undefined,
    ];
  });
  const payload = { rows, minutes, notice, en };
  while (rows.length && bytes.encode(JSON.stringify(payload)).length > 1024)
    rows.pop();
  return JSON.stringify(payload);
}

// The HTML never contains task content. User strings only reach textContent.
export const widgetHtml = `<style>
body{padding-bottom:12px}
#items{margin:4px 0 8px}
.row{display:block;text-align:left;background:transparent;color:var(--tg-theme-text-color);padding:7px 0;width:100%;border-bottom:1px solid var(--tg-theme-secondary-bg-color)}
.row:active{opacity:.5}
small{display:block;color:var(--tg-theme-hint-color);margin-top:2px}
button{padding:8px;margin-right:3px}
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
function ask(action,silent){
 if(busy)return;busy=true;last=Date.now();
 if(!silent)el('title').textContent=tx('Секунду…','One moment…');
 api.request(action).then(function(a){busy=false;draw(a.result)},function(){
 busy=false;el('title').textContent=tx('Нет связи. Обнови список','Offline. Tap refresh')
 })
}
draw(api.chatData);api.ready();ask('refresh',true);
api.onEvent('activated',function(){if(Date.now()-last>6000)ask(page?'pick:'+page:'refresh',true)});
</script>`;
