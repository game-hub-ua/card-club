// Keep the keyboard on a visible control when asynchronous UI changes hide it.
// No focus stealing when another control already received focus.
export function focusAvailable(doc,element){
 return !!element&&element!==doc.body&&element!==doc.documentElement&&
  doc.contains(element)&&typeof element.focus==='function'&&!element.disabled&&
  !element.closest('[hidden],[inert],[aria-hidden="true"]')&&element.getClientRects().length>0;
}
export function restoreFocus(doc,preferred,fallback){
 const target=focusAvailable(doc,preferred)?preferred:focusAvailable(doc,fallback)?fallback:null;
 if(target)target.focus();
 return target;
}
export function keepUpdatedFocus(doc,previous,container,fallback,wasInside=container.contains(previous)){
 if(!previous||!wasInside||focusAvailable(doc,previous))return;
 const active=doc.activeElement;
 if(active!==previous&&focusAvailable(doc,active))return;
 restoreFocus(doc,null,fallback);
}

// Native-disabled controls cannot receive keyboard focus. ARIA-disabled card
// buttons remain readable so players can inspect their hand while waiting.
export function toolbarButtons(doc,zone){
 return Array.from(zone.querySelectorAll('button')).filter(b=>focusAvailable(doc,b));
}
export function rovingIndex(length,current,direction){
 if(!Number.isInteger(length)||length<=0)return -1;
 if(current<0||current>=length)return direction<0?length-1:0;
 return (current+(direction<0?-1:1)+length)%length;
}
export function cardFocusIndex(cards,cardId,previousIndex){
 const same=cards.findIndex(card=>card.id===cardId);
 return same>=0?same:cards.length?Math.min(Math.max(previousIndex,0),cards.length-1):-1;
}
export function setRovingFocus(doc,zone,preferred=null,move=false){
 const items=toolbarButtons(doc,zone);
 const target=items.includes(preferred)?preferred:items.find(b=>b.tabIndex===0)||items[0]||null;
 for(const button of zone.querySelectorAll('button'))button.tabIndex=button===target?0:-1;
 if(target&&move)target.focus();
 return target;
}
