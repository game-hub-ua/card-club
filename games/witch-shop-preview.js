import {SOUND_EVENTS as eventKeys,DEFAULT_SOUNDS as defaults,normalizeSoundSettings,sameSoundSettings,withSoundSettings,profileSoundSettings,playbackSound} from '../witch-spark/sound-settings.mjs';
import {restoreFocus,keepUpdatedFocus} from '../witch-spark/focus-policy.mjs';
import {effectTitle,effectCards} from './witch-effects.js?v=016E';
import {professional} from './witch-professional.js?v=018B-fullshop1';
import {locales} from './witch-locales.js';
import {catalog,groups,quote} from './witch-shop-catalog.js';
import {fullQuote} from './witch-full-shop.js';
const langs=['uk','en','de','ru'];
const words={uk:['Магазин відьми','Закрити','Теми','Звуки','Набори','Придбане','Безкоштовна','Карткова','Магічна','Гумористична','Елітна','Прослухати','Зупинити','Гучність','Придбати','Тестовий режим: покупки вимкнені','Прозорість фону','Прозорість панелей','Прозорість столу','Загальна гучність','Попередній перегляд','Скинути','Помилка відтворення','Безкоштовно','Економія','Звук','Пастка відьми','Алмази'],en:['Witch shop','Close','Themes','Sounds','Bundles','Owned','Free','Cards','Magic','Humor','Elite','Preview','Stop','Volume','Buy','Test mode: purchases disabled','Background transparency','Panel transparency','Table transparency','Master volume','Preview','Reset','Playback failed','Free','Savings','Sound','Witch trap','Gems'],de:['Hexenladen','Schließen','Designs','Klänge','Pakete','Besitz','Kostenlos','Karten','Magie','Humor','Elite','Anhören','Stopp','Lautstärke','Kaufen','Testmodus: Käufe deaktiviert','Hintergrundtransparenz','Paneltransparenz','Tischtransparenz','Gesamtlautstärke','Vorschau','Zurücksetzen','Wiedergabefehler','Kostenlos','Ersparnis','Klang','Hexenfalle','Edelsteine'],ru:['Магазин ведьмы','Закрыть','Темы','Звуки','Наборы','Купленное','Бесплатная','Карточная','Магическая','Юмористическая','Элитная','Прослушать','Остановить','Громкость','Купить','Тестовый режим: покупки отключены','Прозрачность фона','Прозрачность панелей','Прозрачность стола','Общая громкость','Предпросмотр','Сбросить','Ошибка воспроизведения','Бесплатно','Экономия','Звук','Ловушка ведьмы','Алмазы']};
const keys=['Free',...groups], icons=['✧','♠','✦','☻','☾'];
const d=document.createElement('dialog');d.id='witch-shop-015c';document.body.append(d);const css=document.createElement('style');css.textContent=`#witch-shop-015c{box-sizing:border-box;width:min(96vw,1050px);max-width:96vw;height:min(92dvh,850px);max-height:94dvh;padding:0;color:var(--txt,#fff);background:radial-gradient(ellipse at top right,var(--bg,#34204b),var(--bg-d,#100d20) 70%);border:2px solid #c7a35e;border-radius:18px;box-shadow:0 0 35px #000a;overflow:auto}#witch-shop-015c::backdrop{background:#000b}#witch-shop-015c *{box-sizing:border-box}#witch-shop-015c header{position:sticky;top:0;z-index:2;background:var(--bg-d,#171127);padding:12px;border-bottom:1px solid #c7a35e}#witch-shop-015c h2{margin:0;color:#f6d58c;font-family:Georgia,serif;font-size:clamp(20px,4vw,32px)}#witch-shop-015c .ws-head,#witch-shop-015c nav{display:flex;flex-wrap:wrap;gap:8px;align-items:center}#witch-shop-015c .ws-head h2{flex:1}#witch-shop-015c button{min-height:44px;border:1px solid #b99a61;border-radius:9px;padding:8px 12px;background:var(--sec,#34234d);color:var(--txt,#fff);font-weight:600}#witch-shop-015c button[aria-pressed=true]{background:#e8c578;color:#20152b}#witch-shop-015c button:disabled{opacity:.55}#witch-shop-015c button:focus-visible,#witch-shop-015c input:focus-visible{outline:3px solid #fff;outline-offset:2px}#witch-shop-015c .ws-body{padding:14px}#witch-shop-015c .ws-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px}#witch-shop-015c article{border:1px solid #b99a61;border-radius:14px;padding:14px;background:linear-gradient(145deg,var(--panel,#30243f),var(--box,#171322));box-shadow:0 4px 12px #0005}#witch-shop-015c article h3{margin:4px 0 10px;color:#f6d58c}#witch-shop-015c .ws-icon{font-size:32px;color:#e8c578}#witch-shop-015c label{display:block;margin:10px 0}#witch-shop-015c input[type=range]{width:100%;accent-color:#e8c578}#witch-shop-015c .ws-assignment{display:flex;gap:10px;align-items:center;min-height:44px;cursor:pointer}#witch-shop-015c .ws-assignment input{width:24px;height:24px;flex:none;accent-color:#e8c578}#witch-shop-015c .ws-price{font-size:20px;color:#f6d58c}#witch-shop-015c .ws-note{font-size:13px;opacity:.9}#witch-shop-015c .ws-preview{padding:18px;border:1px solid #c7a35e;border-radius:12px;background:#59416b}#witch-shop-015c .ws-preview div{padding:20px;border:1px solid #c7a35e;border-radius:12px}`;document.head.append(css);
let shopTrigger=null;
let collectionOnly=false,ownedPage='',settingsPage='',audio,activeClip,tab=3,group='Free',status,body,nav;let prefs={master:75,vol:{},theme:[0,20,20]};try{prefs={...prefs,...JSON.parse(localStorage.getItem('witch-shop-preview-015c')||'{}')}}catch{};const save=()=>{try{localStorage.setItem('witch-shop-preview-015c',JSON.stringify(prefs))}catch{}};
const locale=()=>locales[document.getElementById('o-lng')?.value]||locales.uk;
const lang=()=>words[document.getElementById('o-lng')?.value]||words.uk;
const shopKeys={0:'title',1:'close',3:'sounds',4:'bundles',5:'owned',11:'play',12:'stop',13:'volume',14:'buy',23:'free',27:'balance'};
const t=i=>locale().shop[shopKeys[i]]||({16:locale().appearance.backgroundTransparency,18:locale().appearance.tableTransparency,19:locale().sounds.systemVolume,20:locale().appearance.preview,26:locale().products['sound-trap'].name}[i])||lang()[i];
const name=g=>locale().collections['sounds-'+g.toLowerCase()]||t(6+keys.indexOf(g));const el=(tag,txt,p,cls)=>{let e=document.createElement(tag);e.textContent=txt;if(cls)e.className=cls;p.append(e);return e};const btn=(txt,p,fn)=>{let b=el('button',txt,p);b.type='button';b.onclick=fn;return b};function stop(){if(audio){audio.pause();audio=null;}activeClip=null;}function volume(){if(audio)audio.volume=prefs.master/100*(prefs.vol[activeClip]??100)/100;}function slider(p,label,value,fn){let l=el('label','',p),s=el('span',label+': '+value+'%',l),i=el('input','',l);i.type='range';i.min=0;i.max=100;i.value=value;i.setAttribute('aria-label',label);i.oninput=()=>{s.textContent=label+': '+i.value+'%';fn(+i.value)};return i;}
// Restore the original sound catalog even when the optional artwork archive is absent.
const soundProducts=catalog.map(p=>({id:'sound-'+p.id,assetId:p.id,free:p.price===0,collection:p.group.toLowerCase(),price:p.price,audioIds:p.clips.map(c=>c.id)}));
window.witchShopData={backgrounds:[],tables:[],sounds:soundProducts,collections:[],bundles:[]};
const shopText=()=>({
 uk:['','Увійдіть до клубу для покупки.','Придбано','Недостатньо алмазів.','Ціна змінилася. Перевірте нову суму.','Не вдалося підтвердити операцію. Оновіть магазин.','Підтвердити покупку за','Оновити магазин','Зображення і ціни оформлення відсутні у вихідному архіві.','Усі звукові колекції'],
 en:['','Sign in to buy.','Owned','Not enough gems.','Price changed. Check the new total.','Could not confirm the operation. Refresh the shop.','Confirm purchase for','Refresh shop','Theme artwork and prices are missing from the source archive.','All sound collections'],
 de:['','Zum Kaufen anmelden.','Im Besitz','Nicht genügend Edelsteine.','Preis geändert. Bitte prüfen.','Vorgang nicht bestätigt. Laden aktualisieren.','Kauf bestätigen für','Laden aktualisieren','Designdateien und Preise fehlen im Quellarchiv.','Alle Klangsammlungen'],
 ru:['','Войдите в клуб для покупки.','Куплено','Недостаточно алмазов.','Цена изменилась. Проверьте сумму.','Не удалось подтвердить операцию. Обновите магазин.','Подтвердить покупку за','Обновить магазин','Изображения и цены оформления отсутствуют в архиве.','Все звуковые коллекции']
}[document.getElementById('o-lng')?.value]||[]) ;
let inventory=[],inventoryUid=null,shopReady=false,busy=false,balanceText,ownerUid=null,ownerEpoch=0,profileRevision=0,saving=false;
const uid=()=>window.ClubCore?.user?.uid||null;
const own=()=>uid()&&inventoryUid===uid()?inventory:[];
const available=x=>x.free||own().includes(x.id.startsWith('sound-')?x.assetId:x.id);
const canBuy=()=>!!(uid()&&shopReady&&inventoryUid===uid()&&!busy);
const setState=(u,r)=>{if(uid()!==u)return false;syncOwner();const before=JSON.stringify(inventory);
 inventoryUid=u;inventory=Array.isArray(r.owned)?r.owned:[];shopReady=true;
 const changed=r.soundSettings?applyProfileSound(r.soundSettings):false;
 if(balanceText)balanceText.textContent=t(27)+': '+r.balance;applyAppearance();
 if(d.open&&settingsPage==='sounds'&&!saving&&(before!==JSON.stringify(inventory)||changed))render();
 return true;};
async function refreshShop(){
 if(busy)return;syncOwner();const u=uid(),epoch=ownerEpoch,revision=profileRevision;
 if(!u){if(status)status.textContent=shopText()[1];return;}
 busy=true;
 try{const r=await window.ClubCore.witchShopCall('witchSoundShop',{});if(epoch===ownerEpoch&&revision===profileRevision&&setState(u,r)&&status)status.textContent='';}
 catch(e){if(uid()===u&&status&&!saving&&!shopReady)status.textContent=shopText()[5];}
 finally{busy=false;if(d.open&&!settingsPage)render();}
}
async function buy(sku,cost){
 if(!canBuy())return;const u=uid();
 if(!confirm(shopText()[6]+' '+cost+' '+t(27)+'?'))return;
 busy=true;render();
 let message=shopText()[5];
 try{const r=await window.ClubCore.witchShopCall('witchSoundBuy',{sku,cost});
  if(setState(u,r))message=({bought:shopText()[2],owned:shopText()[2],insufficient:shopText()[3],changed:shopText()[4]})[r.result]||message;
 }catch(e){shopReady=false;}
 finally{busy=false;if(d.open){render();status.textContent=message;status.tabIndex=-1;status.focus();}}
}
function bundleRows(){
 const data=window.witchShopData;
 if(data.collections.length)return [...data.collections.map((c,i)=>({sku:'catalog:'+(1<<i),title:locale().collections[c.id]||c.id,...fullQuote(data,'catalog:'+(1<<i),own())})),{sku:'absolute',title:locale().bundles.absolute,...fullQuote(data,'absolute',own())}];
 return Array.from({length:15},(_,i)=>{const mask=i+1,gs=groups.filter((_,j)=>mask&(1<<j));return {sku:'bundle:'+mask,title:mask===15?shopText()[9]:gs.map(name).join(' + '),...quote(gs,own())};});
}
const customQuote=mask=>fullQuote(window.witchShopData,'catalog:'+mask,own());
function title(p){return locale().products['sound-'+p.id]?.name||p.title;}
function render(){const previous=document.activeElement,inside=body?.contains(previous);try{return renderContent();}finally{if(inside)keepUpdatedFocus(document,previous,body,document.getElementById('witch-shop-heading'),true);}}
function renderContent(){stop();if(settingsPage){renderSettings();return;}body.replaceChildren();for(const b of nav.children)b.setAttribute('aria-pressed',String(+b.dataset.tab===tab));if(tab===7){effectCards(body,{el,btn,locale});return;}const result=professional({d,body,nav,tab,locale,el,btn,slider,stop,status,render,play:id=>{const c=catalog.flatMap(p=>p.clips).find(c=>c.id===id);if(!c)return;stop();activeClip=id;audio=new Audio(c.url);volume();audio.play().catch(()=>status.textContent=t(22));},available,canBuy,buy,bundleRows,customQuote,shopText,volumeValue:id=>prefs.vol[id]??100,setVolume:(id,v)=>{prefs.vol[id]=v;volume();save()}});if(collectionOnly){const l=locale(),lang=document.getElementById('o-lng').value;const row=el('section','',body);const names=({uk:['Колекційні карти','Елітна дама пік','Налаштувати оформлення','Налаштувати звуки'],en:['Collectible cards','Elite queen of spades','Appearance settings','Sound settings'],ru:['Коллекционные карты','Элитная дама пик','Настройки оформления','Настройки звуков'],de:['Sammelkarten','Elite-Pik-Dame','Design einstellen','Klänge einstellen']})[lang];el('h3',names[0],row);const card=window.ClubCore?.profile?.clubCollectibles?.['witch-queen-spades-elite'];if(card?.game==='witch'&&Number.isSafeInteger(card.count)&&card.count>0)el('p','♠ '+names[1]+' × '+card.count,row);else el('p',L(3),row);btn(names[2],row,()=>{collectionOnly=false;settingsPage='appearance';beginDraft();render();});btn(names[3],row,()=>{collectionOnly=false;settingsPage='sounds';beginDraft();render();});}return result;}
/* OLD SHOP */ function oldRender(){if(tab===2){const preview=el('div',t(20),body,'ws-preview');const panel=el('div','♠  ♥  ♣  ♦',preview);const table=el('div','🂠  🂠  🂠',panel);const apply=()=>{preview.style.background=`rgba(89,65,107,${1-prefs.theme[0]/100})`;panel.style.background=`rgba(25,20,40,${1-prefs.theme[1]/100})`;table.style.background=`rgba(24,90,65,${1-prefs.theme[2]/100})`};apply();prefs.theme.forEach((v,i)=>slider(body,t(16+i),v,n=>{prefs.theme[i]=n;apply()}));btn(t(21),body,()=>{prefs.theme=[0,20,20];render()});return;}
slider(body,t(19),prefs.master,n=>{prefs.master=n;volume()});btn(t(12),body,stop);if(tab===4){const grid=el('div','',body,'ws-grid');for(let m=1;m<16;m++){const gs=groups.filter((_,i)=>m&(1<<i)),q=quote(gs),a=el('article','',grid);el('div','✦',a,'ws-icon');el('h3',gs.map(name).join(' + '),a);el('del',q.original+' 💎',a);el('p',q.price+' 💎',a,'ws-price');el('p',locale().bundles.savings.replace('{amount}',String(q.original-q.price)+' 💎'),a);btn(t(14),a,()=>{}).disabled=true;}return;}
if(tab===5&&ownedPage!=='Free'){if(ownedPage===''){btn(L(0),body,()=>{ownedPage='themes';render()});btn(L(1),body,()=>{ownedPage='sounds';render()});}else{btn(L(2),body,()=>{ownedPage='';render()});if(ownedPage==='sounds'){for(const g of keys)btn(name(g)+' '+(g==='Free'?11:0)+'/'+catalog.filter(p=>p.group===g).length,body,()=>{if(g==='Free'){ownedPage=g;render()}else status.textContent=L(3)});}else el('p',L(3),body);}return;}if(tab===5)btn(L(2),body,()=>{ownedPage='sounds';render()});if(tab===3){const n=el('nav','',body);for(const g of keys){let b=btn(name(g),n,()=>{group=g;render()});b.setAttribute('aria-pressed',String(g===group));}}const grid=el('div','',body,'ws-grid');for(const p of catalog.filter(x=>x.group===(tab===5?'Free':group))){const a=el('article','',grid);el('div',icons[keys.indexOf(p.group)],a,'ws-icon');el('h3',title(p),a);el('p',locale().products['sound-'+p.id]?.description||'',a);el('p',p.price?p.price+' 💎':t(23),a,'ws-price');for(const [i,c] of p.clips.entries()){const label=title(p)+(p.clips.length>1?' '+(i+1):'');btn(t(11)+' — '+label,a,()=>{stop();activeClip=c.id;audio=new Audio(c.url);volume();audio.play().catch(()=>status.textContent=t(22));});slider(a,t(13)+' — '+label,prefs.vol[c.id]??100,n=>{prefs.vol[c.id]=n;volume()});}if(p.price)btn(t(14),a,()=>{}).disabled=true;}}
function open(mode='',collection=false){if(!d.open)shopTrigger=document.activeElement;const panel=document.getElementById('narration-panel');if(panel&&d.contains(panel)){panel.hidden=true;document.getElementById('extra-config').append(panel);}collectionOnly=collection;if(collection)tab=5;else if(!mode)tab=3;settingsPage=mode;ownedPage='';syncOwner();if(mode)beginDraft();d.replaceChildren();const h=el('header','',d),r=el('div','',h,'ws-head');const heading=el('h2','☾ '+(settingsPage?L(4):collectionOnly?document.getElementById('extra-collection').textContent:t(0)),r);heading.id='witch-shop-heading';heading.tabIndex=-1;balanceText=el('span',t(27)+': '+(document.getElementById('gem')?.textContent||'—'),r);const close=btn(t(1),r,()=>d.close());nav=el('nav','',h);for(const i of (settingsPage||collectionOnly?[]:[2,6,3,7,4,5])){const b=btn(i===7?effectTitle():i===2?locale().shop.backgrounds:i===6?locale().shop.tables:t(i),nav,()=>{tab=i;ownedPage='';render()});b.dataset.tab=i;}if(!settingsPage)btn(shopText()[7],h,refreshShop);status=el('p',settingsPage?'':shopText()[0],h,'ws-note');status.setAttribute('role','status');body=el('div','',d,'ws-body');d.setAttribute('aria-labelledby','witch-shop-heading');render();if(!d.open)d.showModal();heading.focus();refreshShop();}d.addEventListener('close',()=>{stop();if(!restoreFocus(document,shopTrigger,document.getElementById(settingsPage?'extra-settings':collectionOnly?'extra-collection':'extra-shop')))restoreFocus(document,null,document.getElementById('btn-tbl'));shopTrigger=null;settingsPage='';collectionOnly=false});document.getElementById('extra-shop')?.addEventListener('click',()=>open());
const titles={"328243": ["Сповіщення", "Notification", "Benachrichtigung", "Уведомление"], "335906": ["Невдача", "Failure", "Fehlschlag", "Неудача"], "45816": ["Викладання карт", "Place cards", "Karten ablegen", "Выкладывание карт"], "521639": ["Мідні фанфари", "Brass fanfare", "Blechfanfare", "Медные фанфары"], "521641": ["Бандонеон", "Bandoneon", "Bandoneon", "Бандонеон"], "521642": ["Клавесин", "Harpsichord", "Cembalo", "Клавесин"], "585797": ["Кінець гри", "Game over", "Spielende", "Конец игры"], "611107": ["Перетасування карт", "Card shuffle", "Karten mischen", "Тасовка карт"], "638697": ["Карта", "Card", "Karte", "Карта"], "656643": ["Ігрова нагорода", "Game reward", "Spielbelohnung", "Игровая награда"], "833599": ["Синтезований дзвін", "Synth bell", "Synth-Glocke", "Синтезированный звон"], "242502": ["Спливне сповіщення", "Pop notification", "Popup-Ton", "Всплывающее уведомление"], "243020": ["Початок гри", "Game start", "Spielstart", "Начало игры"], "249614": ["Сигнал", "Alert", "Signal", "Сигнал"], "270334": ["Мелодія поразки", "Defeat jingle", "Niederlagenmelodie", "Мелодия поражения"], "521646": ["Гітара", "Muted guitar", "Gedämpfte Gitarre", "Гитара"], "592346": ["Кристал", "Crystal", "Kristall", "Кристалл"], "706753": ["Переможний сигнал", "Victory sting", "Siegesklang", "Сигнал победы"], "774754": ["Хлопок карти", "Card slap", "Kartenschlag", "Хлопок карты"], "777551": ["Ретро фінал", "Retro game over", "Retro-Spielende", "Ретро финал"], "843344": ["Ковзання карти", "Card slide", "Kartengleiten", "Скольжение карты"], "freesound_community-riffle-card-shuffle-104313.mp3": ["Шурхіт колоди", "Riffle shuffle", "Riffle-Mischen", "Шорох колоды"], "211624": ["Магічна паличка", "Magic wand", "Zauberstab", "Волшебная палочка"], "237984": ["Сміх відьми", "Witch laugh", "Hexenlachen", "Смех ведьмы"], "401324": ["Магічний портал", "Magic portal", "Magisches Portal", "Магический портал"], "441225": ["Телепортація", "Teleport", "Teleportation", "Телепортация"], "500911": ["Удар заклинання", "Spell impact", "Zaubertreffer", "Удар заклинания"], "584244": ["Магічні зірки", "Magic stars", "Zaubersterne", "Магические звёзды"], "735171": ["Зникнення", "Vanish spell", "Verschwindezauber", "Исчезновение"], "739444": ["Зачарування", "Enchantment", "Verzauberung", "Зачарование"], "812468": ["Ангельські фанфари", "Angelic fanfare", "Engelsfanfare", "Ангельские фанфары"], "817466": ["Класичне заклинання", "Classic spell", "Klassischer Zauber", "Классическое заклинание"], "877981": ["Магічний спалах", "Magic sparkle", "Zauberfunkeln", "Магическая вспышка"], "194628": ["Шепіт привидів", "Ghostly whisper", "Geisterflüstern", "Шёпот призраков"], "218193": ["Загибель відьми", "Witch death", "Hexentod", "Гибель ведьмы"], "238501": ["Плач привида", "Ghost crying", "Geisterweinen", "Плач призрака"], "499652": ["Таємниче заклинання", "Mysterious spell", "Geheimnisvoller Zauber", "Таинственное заклинание"], "689096": ["Кипіння казана", "Bubbling cauldron", "Brodelnder Kessel", "Кипение котла"], "701358": ["Регіт відьми", "Witch cackle", "Hexengekicher", "Хохот ведьмы"], "707058": ["Гучний сміх відьми", "Loud witch laugh", "Lautes Hexenlachen", "Громкий смех ведьмы"], "715784": ["Магічний свист", "Magic whoosh", "Magisches Rauschen", "Магический свист"], "741698": ["Заклинання відьми", "Witch spell", "Hexenzauber", "Заклинание ведьмы"], "743129": ["Моторошний спів", "Eerie chanting", "Unheimlicher Gesang", "Жуткое пение"], "867756": ["Соборний дзвін", "Cathedral bell", "Domglocke", "Соборный колокол"], "156644": ["Низхідний свист", "Descending whistle", "Fallender Pfiff", "Нисходящий свист"], "175409": ["Сумний тромбон", "Sad trombone", "Traurige Posaune", "Грустный тромбон"], "351304": ["Дзвін монет", "Cash register", "Kassenklingeln", "Звон монет"], "353923": ["Радісний вигук", "Cheer", "Jubel", "Радостный возглас"], "413209": ["Перший раз", "First timer", "Erstes Mal", "Первый раз"], "445117": ["Мультяшний ляск", "Cartoon splat", "Comic-Klatschen", "Мультяшный шлепок"], "447910": ["Плюх", "Plop", "Plopp", "Плюх"], "463813": ["Кумедні фанфари", "Funny fanfare", "Lustige Fanfare", "Забавные фанфары"], "517633": ["Свисток", "Slide whistle", "Kolbenflöte", "Свисток"], "573583": ["Хлюпання", "Cartoon slurp", "Comic-Schlürfen", "Хлюпанье"], "719876": ["Кумедний гудок", "Funny horn", "Lustige Hupe", "Забавный гудок"]};
const labels={uk:['Мої теми','Мої звуки','Назад','Поки немає придбаних товарів','Налаштування','Стандартний','Без звуку','Зберегти','Звуковий супровід','Карти','Оформлення','Потрібен елітний звук'],en:['My themes','My sounds','Back','No owned items yet','Settings','Default','Mute','Save','Sound effects','Cards','Appearance','Elite sound required'],de:['Meine Designs','Meine Klänge','Zurück','Noch keine Käufe','Einstellungen','Standard','Stumm','Speichern','Klangeffekte','Karten','Aussehen','Elite-Klang erforderlich'],ru:['Мои темы','Мои звуки','Назад','Пока нет покупок','Настройки','Стандартный','Без звука','Сохранить','Звуковые эффекты','Карты','Оформление','Нужен элитный звук']};
const L=i=>(labels[document.getElementById('o-lng')?.value]||labels.uk)[i];
let config={master:75,vol:{},theme:[0,0,0],assign:defaults.slice(),enabled:true};try{config={...config,...JSON.parse(localStorage.getItem('witch.settings.015d')||'{}')}}catch{};
let draft,draftBase,sub='events',eventIndex=0;
const fresh=()=>({master:75,collection:65,vol:{},theme:[0,0,0],assign:defaults.slice(),enabled:true,size:'2',background:'background-001-classic',table:'table-001-classic',mode:'system',voiceEnabled:true,voiceVolume:80,voiceSpeed:100,voicePitch:100,nvda:true,talkBack:true,voiceName:'',commPhrase:true,commEmoji:true,commSender:true,commLang:'',animations:true,effect:'slide'});
config={...fresh(),...config,size:localStorage.getItem('witch.cardSize')||'2'};
const readCache=k=>{try{return JSON.parse(localStorage.getItem(k)||'null')}catch{return null}};
const writeCache=(k,x)=>{try{localStorage.setItem(k,JSON.stringify(x))}catch{}};
const cacheKey=u=>'witch.sound-settings.'+(u||'guest');
let guestSound=normalizeSoundSettings(readCache(cacheKey(null))||config);
config=withSoundSettings(config,guestSound);
const soundOf=c=>normalizeSoundSettings(c,own());
const soundChanged=()=>draft&&draftBase&&!sameSoundSettings(soundOf(draft),draftBase);
function beginDraft(){draft=structuredClone(config);draftBase=soundOf(config);}
function applyProfileSound(raw){
 const next=normalizeSoundSettings(raw,own()),changed=!sameSoundSettings(next,soundOf(config));
 const dirty=soundChanged();
 config=withSoundSettings(config,next);
 if(ownerUid)writeCache(cacheKey(ownerUid),next);
 if(d.open&&settingsPage&&!dirty){draft=withSoundSettings(draft||config,next);draftBase=next;}
 return changed&&!dirty;
}
function syncOwner(){
 const u=uid();if(ownerUid===u)return;
 if(ownerUid===null)guestSound=normalizeSoundSettings(config);
 ownerUid=u;ownerEpoch++;profileRevision++;inventory=[];inventoryUid=null;shopReady=false;saving=false;if(body)body.inert=false;
 config=withSoundSettings(config,u?normalizeSoundSettings(readCache(cacheKey(u))):guestSound);
 if(d.open&&settingsPage){beginDraft();d.close();}
}
const saveWords=()=>({
 uk:['Призначений звук','Збереження…','Налаштування звуків збережено.','Не вдалося підтвердити збереження. Перевірте з’єднання і повторіть.','Налаштування збережено на цьому пристрої.'],
 en:['Assigned sound','Saving…','Sound settings saved.','Save could not be confirmed. Check the connection and retry.','Settings saved on this device.'],
 de:['Zugewiesener Klang','Speichern…','Klangeinstellungen gespeichert.','Speichern nicht bestätigt. Verbindung prüfen und erneut versuchen.','Einstellungen auf diesem Gerät gespeichert.'],
 ru:['Назначенный звук','Сохранение…','Настройки звуков сохранены.','Не удалось подтвердить сохранение. Проверьте соединение и повторите.','Настройки сохранены на этом устройстве.']
}[document.getElementById('o-lng')?.value]||[]);
const savedLive=el('div','',document.body);savedLive.setAttribute('role','status');savedLive.style.cssText='position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)';
async function commit(){
 if(saving)return;syncOwner();if(!d.open||!draft)return;
 const u=uid(),epoch=ownerEpoch,editing=draft,requested=soundOf(editing),needsSync=soundChanged();
 let next=structuredClone(editing),message=saveWords()[4];
 if(u&&needsSync){
  if(!shopReady||inventoryUid!==u){status.textContent=saveWords()[3];return;}
  saving=true;body.inert=true;status.tabIndex=-1;status.textContent=saveWords()[1];status.focus();
  try{
   const r=await window.ClubCore.witchShopCall('witchSoundSettingsSave',{settings:requested});
   if(uid()!==u||ownerEpoch!==epoch)return;
   setState(u,r);next=withSoundSettings(next,soundOf(config));message=saveWords()[2];
  }catch(e){if(uid()===u&&ownerEpoch===epoch&&d.open)status.textContent=saveWords()[3];return;}
  finally{if(ownerEpoch===epoch){saving=false;if(body)body.inert=false;if(d.open&&settingsPage)document.getElementById('witch-save-settings')?.focus();}}
  if(!d.open||draft!==editing)return;
 }else if(u){next=withSoundSettings(next,soundOf(config));}
 else {guestSound=requested;writeCache(cacheKey(null),requested);}
 config=next;
 // Shared local preferences remain per device; account sound choices are never written into this unscoped record.
 const {master,collection,enabled,vol,assign,...local}=config;writeCache('witch.settings.015d',local);
 const original=document.getElementById('card-size');original.value=config.size;original.dispatchEvent(new Event('change'));applyAppearance();
 d.close();savedLive.textContent='';setTimeout(()=>{savedLive.textContent=message;},50);
}
function renderSettings(){const panel=document.getElementById('narration-panel');if(panel&&d.contains(panel)){panel.hidden=true;document.getElementById('extra-config').append(panel);}body.replaceChildren();const l=locale(),n=el('nav','',body);for(const k of ['cards','sounds','appearance','accessibility','narration']){const b=btn(k==='narration'?document.getElementById('narration-open').textContent:l.settings[k],n,()=>{settingsPage=k;render()});b.setAttribute('aria-pressed',String(k===settingsPage));}
const check=(label,key)=>{const row=el('label','',body),i=el('input','',row);i.type='checkbox';i.checked=draft[key];el('span',label,row);i.onchange=()=>draft[key]=i.checked;};
const quick=(r,values)=>{const row=el('div','',r.parentNode.parentNode,'wp-presets');const buttons=values.map(v=>{const b=btn(v+'%',row,()=>{r.value=v;r.dispatchEvent(new Event('input'));});b.setAttribute('aria-label',r.getAttribute('aria-label')+': '+v+'%');return [v,b]});const sync=()=>buttons.forEach(([v,b])=>b.setAttribute('aria-pressed',String(+r.value===v)));r.addEventListener('input',sync);sync();};
const range=(label,key,min=0,max=100)=>{const r=slider(body,label,draft[key],v=>draft[key]=v);r.min=min;r.max=max;r.value=draft[key];quick(r,key==='voiceSpeed'?[50,75,100,150,200,250,300,350,400,450,500]:key==='voicePitch'?[50,75,100,125,150,175,200]:[0,25,50,75,100]);};
const volumes=()=>{check(l.sounds.enabled,'enabled');range(l.sounds.systemVolume,'master');range(l.sounds.collectionVolume,'collection');};
const grid=()=>el('div','',body,'wp-grid');const product=(g,x)=>{const a=el('article','',g),im=el('img','',a);if(x.image)im.src='./witch-assets/'+x.image;else im.hidden=true;im.alt='';el('h3',l.products[x.id]?.name||x.id,a);return a;};
if(settingsPage==='cards'){const sel=document.getElementById('card-size').cloneNode(true);sel.removeAttribute('id');sel.value=draft.size;sel.setAttribute('aria-label',l.cards.size);body.append(sel);sel.onchange=()=>draft.size=sel.value;el('h3',effectTitle(),body);check(effectTitle(),'animations');effectCards(body,{el,btn,locale,draft});}
if(settingsPage==='sounds'){
 const labels=({uk:['Налаштування звукових подій','Налаштування гучності'],en:['Sound events','Volume settings'],de:['Klangereignisse','Lautstärke'],ru:['Звуковые события','Настройки громкости']}[document.getElementById('o-lng')?.value]||['Sound events','Volume']);
 const bar=el('nav','',body);['events','volume'].forEach((k,i)=>{const b=btn(labels[i],bar,()=>{sub=k;render()});b.setAttribute('aria-pressed',String(sub===k));});
 if(sub==='volume'){volumes();eventKeys.forEach(k=>{const r=slider(body,l.sounds[k],draft.vol[k]??100,v=>draft.vol[k]=v);quick(r,[0,25,50,75,100]);});}
 else{
  const sel=el('select','',body);sel.setAttribute('aria-label',labels[0]);eventKeys.forEach((k,i)=>sel.add(new Option(l.sounds[k],i)));sel.value=eventIndex;sel.onchange=()=>{eventIndex=+sel.value;render()};
  const rows=[],current=eventIndex;
  const sync=()=>rows.forEach(({id,box,b})=>{const selected=draft.assign[current]===id;box.checked=selected;box.nextElementSibling.textContent=selected?saveWords()[0]:l.sounds.assign;b.setAttribute('aria-pressed',String(selected));b.textContent=selected?saveWords()[0]:l.sounds.assign;});
  const choose=id=>{draft.assign[current]=id;sync();};
  btn(l.sounds.unassign,body,()=>choose('mute'));
  if(current>=11&&!window.witchShopData.sounds.some(x=>x.collection==='elite'&&available(x)))el('p',l.sounds.eliteLocked,body);
  const g=grid();
  for(const x of window.witchShopData.sounds.filter(x=>available(x)&&(current<11||x.collection==='elite'))){
   const clips=catalog.find(p=>p.id===x.assetId)?.clips||[];
   for(const [index,c] of clips.entries()){
   const a=product(g,x),id=index===0?x.assetId:c.id,title=(l.products[x.id]?.name||x.id)+(clips.length>1?' '+(index+1):'');
   a.querySelector('h3').textContent=title;
   if(c)btn(l.shop.play,a,()=>{stop();audio=new Audio(c.url);audio.volume=draft.master*draft.collection*(draft.vol[eventKeys[current]]??100)/1000000;audio.play().catch(()=>status.textContent=t(22))});
   btn(l.shop.stop,a,stop);
   const row=el('label','',a,'ws-assignment'),box=el('input','',row);box.type='checkbox';box.setAttribute('aria-label',l.sounds.assign+' — '+title+' — '+l.sounds[eventKeys[current]]);
   el('span',l.sounds.assign,row);box.onchange=()=>choose(box.checked?id:'mute');
   const b=btn(l.sounds.assign,a,()=>choose(id));b.setAttribute('aria-label',l.sounds.assign+' — '+title);rows.push({id,box,b});
   }
  }
  sync();
 }
}
if(settingsPage==='appearance'){const sel=el('select','',body);sel.setAttribute('aria-label',l.appearance.title);for(const k of ['system','light','dark','game'])sel.add(new Option(l.appearance[k],k));sel.value=draft.mode;sel.onchange=()=>draft.mode=sel.value;for(const [key,type,i] of [['background','backgrounds',0],['table','tables',2]]){el('h3',l.appearance[key],body);const g=grid();for(const x of window.witchShopData?.[type].filter(available)||[]){const a=product(g,x);const b=btn(l.appearance[key==='background'?'selectBackground':'selectTable'],a,()=>{draft[key]=x.id;render()});b.setAttribute('aria-pressed',String(draft[key]===x.id));a.querySelector('img').style.opacity=String(1-draft.theme[i]/100);}const r=slider(body,l.appearance[key+'Transparency'],draft.theme[i],v=>{draft.theme[i]=v;g.querySelectorAll('img').forEach(im=>im.style.opacity=String(1-v/100))});r.max=90;quick(r,i===0?[0,10,25,50,75,90]:[0,25,50,75,90]);}}
if(settingsPage==='accessibility'){const lang=W17.lang(),u=W17.ui[lang];el('h3',u[0],body);check(u[3],'commPhrase');check(u[4],'commEmoji');check(u[5],'commSender');const cl=el('select','',body);cl.setAttribute('aria-label',u[6]);for(const [v,n] of [['',u[7]],['uk','Українська'],['en','English'],['de','Deutsch'],['ru','Русский']])cl.add(new Option(n,v));cl.value=draft.commLang;cl.onchange=()=>draft.commLang=cl.value;const testStatus=el('p','',body);testStatus.setAttribute('role','status');for(const [i,emoji] of [[8,false],[9,true]])btn(u[i],body,()=>{const ln=draft.commLang||lang;testStatus.textContent=W17.speak(emoji?W17.names[ln][0]:W17.phr[ln][0],draft,ln)?'':u[10]});check(l.accessibility.nvda,'nvda');check(l.accessibility.talkBack,'talkBack');check(l.voice.enabled,'voiceEnabled');for(const [label,value] of [[l.accessibility.enableAll,true],[l.accessibility.disableAll,false]])btn(label,body,()=>{draft.nvda=draft.talkBack=draft.voiceEnabled=draft.commPhrase=draft.commEmoji=draft.commSender=value;render()});range(l.voice.volume,'voiceVolume',0,100);range(l.voice.speed,'voiceSpeed',50,500);range(l.voice.pitch,'voicePitch',50,200);if('speechSynthesis'in window){const sel=el('select','',body);sel.setAttribute('aria-label',l.voice.selectVoice);sel.add(new Option(l.voice.followLanguage,''));for(const v of speechSynthesis.getVoices())sel.add(new Option(v.name,v.name));sel.value=draft.voiceName;sel.onchange=()=>draft.voiceName=sel.value;btn(l.voice.preview,body,()=>{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(l.accessibility.welcome);u.lang=document.getElementById('o-lng')?.value||'uk';u.volume=draft.voiceVolume/100;u.rate=draft.voiceSpeed/100;u.pitch=draft.voicePitch/100;u.voice=speechSynthesis.getVoices().find(v=>v.name===draft.voiceName)||null;speechSynthesis.speak(u)});btn(l.voice.stop,body,()=>speechSynthesis.cancel());}volumes();}
if(settingsPage==='narration'){const panel=document.getElementById('narration-panel');body.append(panel);panel.hidden=true;document.getElementById('narration-open').click();return;}const foot=el('nav','',body);btn(l.settings.restoreDefaults,foot,()=>{if(confirm(l.settings.restoreConfirm)){draft=fresh();render()}});btn(l.settings.cancel,foot,()=>d.close());btn(l.settings.save,foot,commit).id='witch-save-settings';}
document.getElementById('extra-settings').onclick=()=>open('sounds');
document.getElementById('extra-collection').onclick=()=>open('',true);
d.addEventListener('close',()=>{const p=document.getElementById('narration-panel');if(p&&d.contains(p)){p.hidden=true;document.getElementById('extra-config').append(p);}});
document.getElementById('narration-save').addEventListener('click',()=>{if(d.open&&settingsPage==='narration'&&document.getElementById('narration-panel').hidden)d.close();});
Object.assign(titles,{'328243':['Срібний дзвін','Silver bell','Silberglocke','Серебряный звон'],'335906':['Остання нота','Last note','Letzte Note','Последняя нота'],'585797':['Згасла зірка','Fading star','Verblassender Stern','Угасшая звезда'],'656643':['Золотий акорд','Golden chord','Goldener Akkord','Золотой аккорд'],'243020':['Перший акорд','First chord','Erster Akkord','Первый аккорд'],'270334':['Згасла надія','Fading hope','Schwindende Hoffnung','Угасшая надежда'],'706753':['Сяйво','Radiance','Glanz','Сияние'],'777551':['Ретро нота','Retro note','Retro-Note','Ретро нота'],'242502':['Бульбашка','Bubble','Blase','Пузырёк']});

const proStyle=document.createElement("link");proStyle.rel="stylesheet";proStyle.href="./witch-professional.css?v=016E";document.head.append(proStyle);

// Independent decorative layers; never alter opacity of interactive content.
function applyAppearance(c=config){
 const data=window.witchShopData;if(!data)return;
 for(const [key,type,index,target] of [['background','backgrounds',0,document.body],['table','tables',2,document.getElementById('table-board')]]){
  if(!target)continue;const item=data[type].find(x=>x.id===c[key]&&available(x))||data[type].find(x=>x.free);if(!item)continue;
  target.classList.add('witch-custom-'+key);target.style.setProperty('--witch-'+key+'-image',`url("./witch-assets/${item.original}")`);target.style.setProperty('--witch-'+key+'-opacity',String(1-Math.max(0,Math.min(90,Number(c.theme?.[index])||0))/100));
 }
}
window.witchPlayEvent=key=>{
 syncOwner();
 const play=playbackSound(config,key,own());if(!play)return false;
 if(play.muted||window.ClubCore?.settings?.()?.sfx===false)return true;
 if(play.fallback)return false;
 try{const a=new Audio(play.url);a.volume=play.gain;a.play().catch(()=>{});return true;}catch{return false;}
};
window.witchSoundEnabled=()=>{syncOwner();return config.enabled;};
window.witchSoundGain=key=>{syncOwner();return playbackSound(config,key,own())?.gain??0;};
fetch('./witch-assets/catalog.json').then(r=>{if(!r.ok)throw Error();return r.json()}).then(v=>{window.witchShopData={...window.witchShopData,...v,sounds:soundProducts.map(x=>({...v.sounds?.find(y=>y.id===x.id),...x}))};applyAppearance();if(d.open)render();}).catch(()=>{});
const club=window.ClubCore;
if(club){
 const readProfile=p=>{
  syncOwner();const u=uid();if(!u||!p)return;profileRevision++;
  setState(u,{balance:p.gems,owned:[...catalog.filter(x=>p.witchSounds?.owned?.[x.id]===true).map(x=>x.id),...Object.keys(p.witchThemes?.owned||{}).filter(id=>p.witchThemes.owned[id]===true)],soundSettings:profileSoundSettings(p)});
  if(d.open&&collectionOnly&&!settingsPage)render();
 };
 club.on('auth',()=>{syncOwner();if(club.profile&&uid())readProfile(club.profile);else if(d.open)refreshShop();});
 club.on('profile',readProfile);
 syncOwner();if(club.profile&&uid())readProfile(club.profile);
}
