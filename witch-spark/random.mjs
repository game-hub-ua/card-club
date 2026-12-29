// Client-side randomness for temporary Spark mode; NOT trusted server entropy.
export function randomInt(max){
 if(!Number.isSafeInteger(max)||max<1||max>0x100000000)throw Error('invalid max');
 const a=new Uint32Array(1),limit=Math.floor(0x100000000/max)*max;
 do{globalThis.crypto.getRandomValues(a);}while(a[0]>=limit);
 return a[0]%max;
}
