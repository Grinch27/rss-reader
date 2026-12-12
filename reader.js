// R3.2 functional integration: reuse old Reader state, filtering, sorting and preferences semantics.
// Unknown: native IndexedDB, exact legacy visual parity and real remote sync; connect requires explicit user action.
// Follow-up: authorize the new repository and verify actual two-device sync before formal use.
// Risks: invalid cache must not overwrite personal state; selection must not mark unread on render failure.
import {loadIndex,loadFeed,articleFragment,safeUrl} from './reader-data.js';
import {cached,emptyState,setValue,valueOf,mergeState,migrateCachedPersonal,RepositoryState} from './reader-store.js';
const $=id=>document.getElementById(id);
const defaults={theme:'system',fontSize:18,autoRead:true};
let items=new Map(), state=emptyState(), selected, scope='all', feedId='', loading=false, stateReady=true, index={feeds:[]}, limit=200;
let repository=null, syncing=false, dirty=false, revision=0, syncTimer;
const newClient=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
let client;try {client=sessionStorage.getItem('rss-reader-client')||newClient();sessionStorage.setItem('rss-reader-client',client);}catch {client=newClient();}
try {const old=await migrateCachedPersonal(cached);if(old){state=mergeState(emptyState(),old.state);dirty=!!old.dirty;}}
catch {stateReady=false;}
const setting=name=>valueOf(state.settings[name],defaults[name]);
const articleValue=(key,name,fallback=false)=>valueOf(state.articles[key]?.[name],fallback);
const feedValue=(id,name,fallback)=>valueOf(state.feeds[id]?.[name],fallback);
const isUnread=key=>articleValue(key,'unread',true);
function element(tag,content){const node=document.createElement(tag);if(content!==undefined)node.textContent=content;return node;}
// The old allItems(), visibleItems() and articleOrder() semantics, without metadata/body loading.
function allItems(){const all=new Map(items);for(const [key,record] of Object.entries(state.articles))if(valueOf(record.marked,false)&&record.snapshot?.value&&!all.has(key))all.set(key,record.snapshot.value);return [...all.values()];}
function visibleItems(){const query=$('search').value.toLocaleLowerCase();return allItems().filter(item=>{
  if(scope!=='starred'&&feedValue(item.feedId,'hidden',false))return false;
  if(feedId&&item.feedId!==feedId)return false;
  if(scope==='starred'&&!articleValue(item.key,'marked'))return false;
  if(scope==='unread'&&!isUnread(item.key))return false;
  return !query||`${item.title} ${item.feedTitle} ${item.author} ${item.excerpt}`.toLocaleLowerCase().includes(query);
}).sort((a,b)=>(b.published||b.published_raw||'').localeCompare(a.published||a.published_raw||'')||a.title.localeCompare(b.title)||a.key.localeCompare(b.key));}
function controls(){const enabled=stateReady&&!!selected;$('star').disabled=!enabled;$('read').disabled=!enabled;$('mark-all').disabled=!stateReady||!visibleItems().length;
  $('star').textContent=selected&&articleValue(selected.key,'marked')?'取消收藏':'收藏全文';$('read').textContent=selected&&!isUnread(selected.key)?'标为未读':'标为已读';}
async function cachePersonal(){try{await cached('personal',{state,dirty});return true;}catch{stateReady=false;$('notice').textContent='个人状态保存失败，已暂停修改；未保存更改仅在当前页面。';controls();return false;}}
function syncControls(message){$('sync-status').textContent=message;$('connect').disabled=syncing||!stateReady||!!repository;$('sync-now').disabled=syncing||!stateReady||!repository;$('disconnect').disabled=syncing||!repository;}
function scheduleSync(){clearTimeout(syncTimer);if(repository&&dirty&&stateReady)syncTimer=setTimeout(()=>syncPersonal(),10000);}
async function persist(){dirty=true;revision+=1;const saved=await cachePersonal();if(saved)scheduleSync();return saved;}
// Reuse the old revision-aware merge: edits made during an asynchronous save survive.
async function syncPersonal(){if(!stateReady||!repository||syncing)return;clearTimeout(syncTimer);syncing=true;const savedRevision=revision;syncControls('正在同步');try{const merged=await repository.save(structuredClone(state));state=mergeState(merged,state);dirty=savedRevision!==revision;const cachedOK=await cachePersonal();applyPreferences();draw();syncing=false;syncControls(!cachedOK?'远程保存完成，本地缓存失败':dirty?'有更改待同步':'已同步');if(dirty)scheduleSync();}catch(error){syncing=false;syncControls('同步需重试');$('notice').textContent=error.message||'同步失败；保留本地更改';}}
$('sync-open').onclick=()=>{syncControls(repository?'已连接（手动同步可用）':'未连接');$('sync-dialog').showModal();};
$('connect-form').onsubmit=event=>{event.preventDefault();if(!stateReady||repository||syncing)return;const token=$('token').value.trim();$('token').value='';if(!token)return;repository=new RepositoryState(token,globalThis.fetch.bind(globalThis));void syncPersonal();};
$('sync-now').onclick=()=>syncPersonal();
$('disconnect').onclick=()=>{if(syncing)return;clearTimeout(syncTimer);repository=null;$('token').value='';syncControls('已断开');};
function change(section,key,field,value){if(!stateReady)return false;setValue(state,section,key,field,value,client);return true;}
function applyPreferences(){const chosen=setting('theme');document.documentElement.dataset.theme=chosen==='system'?(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):chosen;document.documentElement.style.setProperty('--font-size',`${Math.max(15,Math.min(25,Number(setting('fontSize'))||18))}px`);$('theme').value=chosen;$('font-size').value=setting('fontSize');$('auto-read').checked=setting('autoRead');}
function selectScope(view,id=''){scope=view;feedId=id;limit=200;draw();}
function navigation(){const out=$('feeds');out.replaceChildren();const groups=new Map();for(const f of index.feeds){if(feedValue(f.id,'hidden',false))continue;const group=feedValue(f.id,'group','');if(!groups.has(group))groups.set(group,[]);groups.get(group).push(f);}
  for(const [group,feeds] of groups){if(group)out.append(element('h3',group));for(const f of feeds){const count=allItems().filter(i=>i.feedId===f.id&&isUnread(i.key)).length;const b=element('button',`${f.title} · ${f.path===null?'待生成':count}`);b.dataset.feed=f.id;b.setAttribute('aria-pressed',String(feedId===f.id));b.onclick=()=>selectScope('all',f.id);out.append(b);}}
  for(const [id,view] of [['all','all'],['unread','unread'],['favorites','starred']])$(id).setAttribute('aria-pressed',String(!feedId&&scope===view));}
async function selectArticle(item){selected=item;$('title').textContent=item.title;$('meta').textContent=[item.feedTitle,item.author,item.published].filter(Boolean).join(' · ');const href=safeUrl(item.url);$('original').hidden=!href;if(href)$('original').href=href;else $('original').removeAttribute('href');
  try{$('body').replaceChildren(articleFragment(item));}catch{$('body').textContent='正文暂时无法读取';controls();return;}
  if(stateReady&&setting('autoRead')&&isUnread(item.key)){change('articles',item.key,'unread',false);await persist();}draw();}
function draw(){navigation();const visible=visibleItems();$('count').textContent=`${visible.length} 篇`;const list=$('list');list.replaceChildren();for(const item of visible.slice(0,limit)){const li=element('li'),b=element('button',item.title);li.dataset.unread=String(isUnread(item.key));b.onclick=()=>selectArticle(item);li.append(b,element('small',`${item.feedTitle} · ${item.excerpt}`));list.append(li);}$('more').hidden=visible.length<=limit;controls();}
async function refresh(){if(loading)return;loading=true;$('refresh').disabled=true;try{index=await loadIndex(cached);const active=new Set(index.feeds.map(f=>f.id));for(const [key,item] of items)if(!active.has(item.feedId))items.delete(key);if(feedId&&!active.has(feedId))feedId='';const statuses=[];for(const f of index.feeds){try{const result=await loadFeed(f,cached);statuses.push(result.freshness);for(const [key,item] of items)if(item.feedId===f.id)items.delete(key);for(const item of result.items)items.set(item.key,item);}catch{statuses.push('failed');}}$('status').textContent=`${index.freshness}: ${statuses.join(', ')} · ${items.size}`;draw();}catch(e){$('status').textContent='failed: '+e.message;}finally{loading=false;$('refresh').disabled=false;}}
$('refresh').onclick=refresh;$('all').onclick=()=>selectScope('all');$('unread').onclick=()=>selectScope('unread');$('favorites').onclick=()=>selectScope('starred');$('search').oninput=()=>{limit=200;draw();};$('more').onclick=()=>{limit+=200;draw();};
$('star').onclick=async()=>{if(!selected||!stateReady)return;const key=selected.key,marked=articleValue(key,'marked');change('articles',key,'marked',!marked);change('articles',key,'snapshot',marked?null:selected);await persist();draw();};
$('read').onclick=async()=>{if(!selected||!stateReady)return;change('articles',selected.key,'unread',!isUnread(selected.key));await persist();draw();};
$('mark-all').onclick=async()=>{if(!stateReady)return;for(const item of visibleItems())change('articles',item.key,'unread',false);await persist();draw();};
$('settings').onclick=()=>{applyPreferences();const out=$('feed-settings');out.replaceChildren();for(const f of index.feeds){const row=element('div'),hidden=element('input'),group=element('input'),label=element('label',f.title);hidden.type='checkbox';hidden.checked=!!feedValue(f.id,'hidden',false);hidden.disabled=!stateReady;label.prepend(hidden);label.append('（隐藏）');group.value=feedValue(f.id,'group','');group.placeholder='分组';group.maxLength=80;group.disabled=!stateReady;hidden.onchange=async()=>{change('feeds',f.id,'hidden',hidden.checked);if(hidden.checked&&feedId===f.id)feedId='';await persist();draw();};group.onchange=async()=>{change('feeds',f.id,'group',group.value.trim());await persist();draw();};row.append(label,group);out.append(row);}for(const id of ['theme','font-size','auto-read'])$(id).disabled=!stateReady;$('preferences').showModal();};
for(const [id,name,get] of [['theme','theme',e=>e.value],['font-size','fontSize',e=>Number(e.value)],['auto-read','autoRead',e=>e.checked]])$(id).onchange=async()=>{if(change('settings',name,null,get($(id)))){applyPreferences();await persist();}};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',applyPreferences);
applyPreferences();if(!stateReady)$('notice').textContent='无法安全读取本地状态；阅读可用，状态修改已暂停。';await refresh();
