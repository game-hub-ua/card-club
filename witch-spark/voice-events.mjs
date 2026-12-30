// WITCH 019I — per-viewer narration, no card identity in public events.
export const CATEGORIES=Object.freeze(['greeting','ownTurn','towardMe','ownDraw','fromMe','otherTurn','otherDraw','otherPair','ownPair','counts','finish','result','reward','error','system']);
const UI={
 uk:['Озвучування гри','Виберіть, що озвучувати','Привітання','Ваш хід','Хід до вас','Ваша витягнута карта','У вас витягнули карту','Ходи інших учасників','Інші витягнули карту','Інші скинули пару','Ваші скинуті пари','Кількість карт','Вихід учасника та місце','Результат партії','Алмази та нагороди','Помилки й попередження','Системні повідомлення','Спосіб озвучування','Диктор','Екранний читач (TalkBack / NVDA)','Голос','Автоматичний голос','Швидкість','Гучність','Вибрати все','Вимкнути все','Перевірити голос','Зберегти та закрити','Історія ходів','Поки немає подій','Диктор сайту вимкнений або недоступний. Увімкніть його в налаштуваннях клубу або виберіть екранний читач.','Налаштування збережені','Голосовий супровід гри «Відьма». Бажаємо перемоги!','Налаштування збережено лише на цьому пристрої.'],
 en:['Game narration','Choose what to announce','Greeting','Your turn','Turn toward you','Your drawn card','Card drawn from you','Other players’ turns','Other players drew a card','Other players discarded pairs','Your discarded pairs','Card counts','Player finish and place','Match result','Diamonds and rewards','Errors and warnings','System messages','Narration method','Narrator','Screen reader (TalkBack / NVDA)','Voice','Automatic voice','Speed','Volume','Select all','Disable all','Test voice','Save and close','Move history','No events yet','The club narrator is disabled or unavailable. Enable it in club settings or choose screen reader.','Settings saved','Witch game narration. Good luck!','Settings are saved on this device only.'],
 ru:['Озвучивание игры','Выберите, что озвучивать','Приветствие','Ваш ход','Ход к вам','Ваша вытянутая карта','У вас вытянули карту','Ходы других участников','Другие вытянули карту','Другие сбросили пару','Ваши сброшенные пары','Количество карт','Выход участника и место','Результат партии','Алмазы и награды','Ошибки и предупреждения','Системные сообщения','Способ озвучивания','Диктор','Экранный диктор (TalkBack / NVDA)','Голос','Автоматический голос','Скорость','Громкость','Выбрать всё','Выключить всё','Проверить голос','Сохранить и закрыть','История ходов','Пока нет событий','Диктор клуба выключен или недоступен. Включите его в настройках клуба или выберите экранный диктор.','Настройки сохранены','Озвучивание игры «Ведьма». Желаем победы!','Настройки сохранены только на этом устройстве.'],
 de:['Spielansagen','Was soll vorgelesen werden?','Begrüßung','Ihr Zug','Zug zu Ihnen','Ihre gezogene Karte','Von Ihnen gezogene Karte','Züge anderer Spieler','Andere ziehen eine Karte','Andere legen Paare ab','Ihre abgelegten Paare','Kartenanzahl','Spieler fertig und Platz','Spielergebnis','Diamanten und Belohnungen','Fehler und Warnungen','Systemmeldungen','Ansagemethode','Sprecher','Screenreader (TalkBack / NVDA)','Stimme','Automatische Stimme','Geschwindigkeit','Lautstärke','Alles auswählen','Alles ausschalten','Stimme testen','Speichern und schließen','Zugverlauf','Noch keine Ereignisse','Der Club-Sprecher ist deaktiviert oder nicht verfügbar. Aktivieren Sie ihn in den Clubeinstellungen oder wählen Sie den Screenreader.','Einstellungen gespeichert','Spielansage für Hexe. Viel Erfolg!','Einstellungen werden nur auf diesem Gerät gespeichert.']
};
export const words=l=>UI[l]||UI.uk;
export function preferences(raw={}){
 const cats=Object.fromEntries(CATEGORIES.map(k=>[k,raw?.cats?.[k]!==false]));
 return {cats,mode:['reader','speech'].includes(raw?.mode)?raw.mode:'auto',voice:typeof raw?.voice==='string'?raw.voice.slice(0,300):'',rate:Number.isFinite(raw?.rate)?Math.max(.5,Math.min(2,raw.rate)):1.05,volume:Number.isFinite(raw?.volume)?Math.max(0,Math.min(100,raw.volume)):80};
}
const P={
 uk:{hi:'Раді вітати вас у грі «Відьма»! Бажаємо перемоги!',toward:a=>a+' ходить до вас.',from:a=>a+' витягнув карту у вас.',draw:'Ви витягнули карту.',pair:(a,n)=>n>1?a+' скинув пар: '+n+'.':a+' скинув пару.',place:(p,n)=>'Місце: '+p+' із '+n+'.',move:'Отримано хід.'},
 en:{hi:'Welcome to Witch! We wish you victory!',toward:a=>a+' is drawing from you.',from:a=>a+' drew a card from you.',draw:'You drew a card.',pair:(a,n)=>n>1?a+' discarded '+n+' pairs.':a+' discarded a pair.',place:(p,n)=>'Place: '+p+' of '+n+'.',move:'Move received.'},
 ru:{hi:'Рады приветствовать вас в игре «Ведьма»! Желаем победы!',toward:a=>a+' ходит к вам.',from:a=>a+' вытянул карту у вас.',draw:'Вы вытянули карту.',pair:(a,n)=>n>1?a+' сбросил пар: '+n+'.':a+' сбросил пару.',place:(p,n)=>'Место: '+p+' из '+n+'.',move:'Получен ход.'},
 de:{hi:'Willkommen bei Hexe! Viel Erfolg!',toward:a=>a+' zieht bei Ihnen.',from:a=>a+' hat eine Karte von Ihnen gezogen.',draw:'Sie haben eine Karte gezogen.',pair:(a,n)=>n>1?a+' hat '+n+' Paare abgelegt.':a+' hat ein Paar abgelegt.',place:(p,n)=>'Platz: '+p+' von '+n+'.',move:'Zug empfangen.'}
};
export function publicEvent(e){
 if(!e)return null;
 // Explicit allow-list: never pass card/rank or arbitrary nested fields.
 switch(e.type){
 case 'draw':case 'turn':return {type:e.type,actor:e.actor,target:e.target};
 case 'pair':return {type:e.type,actor:e.actor,count:e.count||1,named:e.rank!=null};
 case 'out':return {type:e.type,actor:e.actor,place:e.place,total:e.total};
 case 'counts':return {type:e.type,counts:e.counts.map(x=>[x[0],x[1]])};
 case 'result':return {type:e.type,loser:e.loser,finish:e.finish.slice(),total:e.total};
 case 'shuffle':return {type:e.type,actor:e.actor};
 case 'greeting':return {type:e.type};
 case 'system':return {type:e.type,key:e.key,...(Number.isInteger(e.actor)?{actor:e.actor}:{})};
 default:return null;
 }
}
export function privateEvents(notes,players,ver,gid){
 const records={};
 notes.forEach((n,i)=>{
 const e=n.e,uid=players[e?.actor]?.uid;
 if(!e||!['draw','pair'].includes(e.type))return;
 const target=e.type==='draw'&&players[e.target]?.uid;
 if(target&&typeof e.card==='string')
  (records[target]??={ver,gid,items:{}}).items[i]={witchTaken:e.card==='s12'};
 if(!uid)return;
 const value=e.type==='draw'?e.card:e.rank;
 if(value==null)return;
 (records[uid]??={ver,gid,items:{}}).items[i]=e.type==='draw'?{card:value}:{rank:value};
 });
 return records;
}
export function formatNote(note,ctx){
 const {viewer,lang,t,name,cardName,rankName,countName}=ctx,p=P[lang]||P.uk,e=note.e, own=i=>viewer!=null&&viewer===i, a=i=>name(i);
 const r=(category,text)=>({category,text});
 if(!e){
 // Unstructured legacy draw/pair/witch strings may contain hidden cards.
 if(['draw','pair','witch'].includes(note.k))return r('system',p.move);
 return r('system',note.t||'');
 }
 switch(e.type){
 case 'greeting':return r('greeting',p.hi);
 case 'turn':return own(e.actor)?r('ownTurn',t('turnMe',a(e.target))):own(e.target)?r('towardMe',p.toward(a(e.actor))):r('otherTurn',t('turn',a(e.actor),a(e.target)));
 case 'draw':return own(e.actor)?r('ownDraw',e.card&&cardName(e.card)?t('drawMe',cardName(e.card)):p.draw):own(e.target)?r('fromMe',p.from(a(e.actor))):r('otherDraw',t('drawOt',a(e.actor),a(e.target)));
 case 'pair':return own(e.actor)?r('ownPair',e.rank&&e.count===1?t('pairMe',rankName(e.rank)):t('pairsNMe',e.count)):r('otherPair',p.pair(a(e.actor),e.count));
 case 'counts':return r('counts',e.counts.map(([i,n])=>own(i)?t('scMe',countName(n)):t('scOt',a(i),countName(n))).join(', ')+'.');
 case 'out':return r('finish',(own(e.actor)?t('outMe'):t('outM',a(e.actor)))+' '+p.place(e.place,e.total));
 case 'result':return r('result',viewer==null?t('endR',a(e.loser)):(own(e.loser)?t('endLose'):t('endWin',a(e.loser)))+(viewer==null?'':' '+p.place(own(e.loser)?e.total:e.finish.indexOf(viewer)+1,e.total)));
 case 'shuffle':return r('system',own(e.actor)?t('shufMe'):t('shuf',a(e.actor)));
 case 'system':return r('system',Number.isInteger(e.actor)&&!own(e.actor)?'':e.key?t(e.key):note.t||'');
 default:return r('system',p.move);
 }
}
export function selectedText(events,prefs){return events.filter(x=>x.text&&prefs.cats[x.category]).map(x=>x.text).join(' ');}
