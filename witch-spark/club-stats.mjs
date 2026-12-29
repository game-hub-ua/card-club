// Club totals are shared by all card games. Old profiles may store a save object in games.
export function countValue(v){
 if(typeof v==='string'&&/^\d+$/.test(v))v=Number(v);
 return Number.isSafeInteger(v)&&v>=0?v:0;
}
export function clubTotalGames(p){
 const sum=['wins','losses','draws'].reduce((n,k)=>n+countValue(p?.[k]),0);
 return Math.max(countValue(p?.games),Number.isSafeInteger(sum)?sum:0);
}
export function normalizeClubGames(p){
 const old=p.games;
 if(old&&typeof old==='object'){
  const {magnate,...other}=old;
  if(magnate!=null){
   if(p.magnateSave==null)p.magnateSave=magnate;
   else if(JSON.stringify(p.magnateSave)!==JSON.stringify(magnate))other.magnate=magnate;
  }
  if(Object.keys(other).length){
   // Keep existing legacy keys as well as the original save if there is a collision.
   const legacy={...other,...p.legacyGames};
   for(const [k,v] of Object.entries(other))if(Object.hasOwn(p.legacyGames||{},k)&&JSON.stringify(p.legacyGames[k])!==JSON.stringify(v)){
    let key='previous_'+k;while(Object.hasOwn(legacy,key))key='previous_'+key;legacy[key]=v;
   }
   p.legacyGames=legacy;
  }
 }
 p.games=clubTotalGames(p);
 return p;
}
export function recordClubOutcome(p,result){
 normalizeClubGames(p);
 p.games++;
 const field={win:'wins',lose:'losses',draw:'draws'}[result];
 if(!field)throw Error('Invalid result');
 p[field]=countValue(p[field])+1;
 p.streak=result==='win'?countValue(p.streak)+1:0;
 return p;
}
