import {JSDOM} from "jsdom";import assert from "node:assert/strict";import {execSync} from "node:child_process";
import {readFileSync} from 'node:fs';
const html=process.argv.includes('--source')?readFileSync('assets/index.html','utf8'):execSync('unzip -p build/Doonext-0.4.apk assets/index.html').toString();
let alarms,saved={},w,d;
function open(){
 w=new JSDOM(html,{url:'https://appassets.androidplatform.net/index.html',runScripts:'dangerously',beforeParse(win){
  win.Device={theme(){},enabled:()=>true,alarms:x=>alarms=JSON.parse(x)};
  win.HTMLElement.prototype.scrollIntoView=()=>{};
  Object.assign(win.localStorage,saved);
 }}).window;
 d=q=>w.document.querySelector('.active '+q);
}
const click=a=>d('[data-a="'+a+'"]').click();
open();
assert(!d('.row'));
for(const m of ['dark','light','glass']){click('menu');click(m);assert(w.document.querySelector('.active').id===m)}
click('menu');click('settings');click('alerts');click('close');click('add');d('.new').value='завтра в 17 созвон';d('.save').click();
assert.equal(d('.title').textContent,'Созвон');assert.equal(alarms.length,1);
click('details');d('[name=sub]').value='Согласовать время';click('stepAdd');click('step0');d('.save').click();
click('date');click('move2');assert.equal(alarms.length,1);
click('done');assert(d('.done'));assert.equal(alarms.length,0);
saved={...w.localStorage};w.close();open();assert(!d('.row'));assert.equal(w.document.querySelector('.active').id,'glass');
click('archive');click('restore');assert(d('.row'));click('details');assert(d('.step.on'));click('delete');assert(!d('.row'));click('undo');assert(d('.row'));w.close();
console.log('OK');
