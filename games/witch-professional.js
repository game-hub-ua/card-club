export function professional({d,body,nav,tab,locale,el,btn,slider,stop,play,volumeValue,setVolume,status,render,available,canBuy,buy,bundleRows,customQuote,shopText}) {
 const l=locale(), s=l.shop, b=l.bundles;
 const lang=document.getElementById('o-lng')?.value||'uk';
 const text=({uk:['Усі','Пошук','Сортування','За назвою','За ціною','Список','Плитки','Доступні товари'],en:['All','Search','Sort','Name','Price','List','Grid','Available items'],de:['Alle','Suche','Sortierung','Name','Preis','Liste','Raster','Verfügbare Artikel'],ru:['Все','Поиск','Сортировка','По названию','По цене','Список','Плитки','Доступные товары']}[lang]||[]);
 body.replaceChildren();
 const root=el('div','',body,'wp-layout'), side=el('aside','',root), main=el('section','',root); let group='all',query='',sort='name',list=false;
 const type=({2:'backgrounds',3:'sounds',6:'tables'})[tab];
 const data=window.witchShopData;
 if(!data){el('p',l.shopMessages.error,main);return;}
 const items=type?data[type]:[...data.backgrounds,...data.tables,...data.sounds].filter(available);
 if(tab===4){
  if(data.collections.length){
   const title=({uk:'Власний набір',en:'Custom bundle',de:'Eigenes Paket',ru:'Свой набор'})[lang];
   const section=el('fieldset','',main);el('legend',title,section);let mask=0;
   const result=el('p','',section);result.setAttribute('role','status');
   const buyCustom=btn(s.buy+' — '+title,section,()=>{if(mask){const q=customQuote(mask);buy('catalog:'+mask,q.price);}});buyCustom.disabled=true;
   for(const [i,c] of data.collections.entries()){
    const label=el('label','',section),box=el('input','',label);box.type='checkbox';el('span',l.collections[c.id]||c.id,label);
    box.onchange=()=>{mask=box.checked?mask|(1<<i):mask&~(1<<i);const q=mask?customQuote(mask):null;result.textContent=q?q.original+' → '+q.price+' 💎':'';buyCustom.disabled=!q||!q.missing.length||!canBuy();};
   }
  }
  const grid=el('div','',main,'wp-grid');
  for(const x of bundleRows()){
   const a=el('article','',grid);el('h3',x.title,a);
   if(!x.missing.length){el('p',shopText()[2],a);continue;}
   el('del',x.original+' 💎',a);el('p',x.price+' 💎',a,'ws-price');
   const b=btn(s.buy+' — '+x.title,a,()=>buy(x.sku,x.price));b.disabled=!canBuy();
  }
  return;
 }
 if((type==='backgrounds'||type==='tables')&&!items.length){el('p',shopText()[8],main);return;}
 const groups=(type==='sounds'?['free','cards','magic','humor','elite']:['free','standard','advanced','premium','elite']).filter(g=>items.some(x=>x.collection===g)); const controls=el('div','',main,'wp-controls');
 const search=el('input','',controls);search.type='search';search.placeholder=text[1];search.setAttribute('aria-label',text[1]);
 const sel=el('select','',controls);sel.setAttribute('aria-label',text[2]);sel.add(new Option(text[3],'name'));sel.add(new Option(text[4],'price'));
 const grid=el('div','',main,'wp-grid'); const toggle=btn(text[5],controls,()=>{list=!list;grid.classList.toggle('wp-list',list);toggle.textContent=list?text[6]:text[5]});
 function draw(){stop();grid.replaceChildren();const name=x=>l.products[x.id]?.name||x.id;const rows=items.filter(x=>(group==='all'||x.collection===group)&&name(x).toLocaleLowerCase().includes(query)).sort((a,b)=>sort==='price'?a.price-b.price:name(a).localeCompare(name(b),lang));
 for(const x of rows){const a=el('article','',grid);if(x.image){const img=el('img','',a);img.src='./witch-assets/'+x.image;img.alt='';img.loading='eager';}const info=el('div','',a);el('h3',name(x),info);el('p',l.products[x.id]?.description||'',info);const actions=el('div','',a,'wp-actions');el('p',x.free?s.free:x.price+' 💎',actions,'ws-price');
 if(x.id.startsWith('sound-')){for(const [i,id] of x.audioIds.entries()){const label=name(x)+(x.audioIds.length>1?' '+(i+1):'');btn(s.play+' — '+label,actions,()=>play(id));slider(actions,s.volume+' — '+label,volumeValue(id),v=>setVolume(id,v));}btn(s.stop,actions,stop);}else{btn(s.preview,actions,()=>{const p=el('dialog','',document.body,'wp-image-dialog');const im=el('img','',p);im.src='./witch-assets/'+x.original;im.alt=name(x);btn(s.close,p,()=>p.close());p.addEventListener('close',()=>p.remove(),{once:true});p.showModal();});}
 if(!x.free){
  if(available(x))el('p',shopText()[2],actions);
  else {const button=btn(s.buy+' — '+name(x),actions,()=>buy(x.id.startsWith('sound-')?'sound:'+x.assetId:'product:'+x.id,x.price));button.disabled=!x.assetId||!canBuy();}
 }
 }}
 const buttons=[];for(const g of ['all',...groups]){const label=g==='all'?text[0]:g==='free'?s.free:l.collections[(type||'sounds')+'-'+g]||g;const button=btn(label+' ('+items.filter(x=>g==='all'||x.collection===g).length+')',side,()=>{group=g;buttons.forEach(([k,v])=>v.setAttribute('aria-pressed',String(k===g)));draw()});buttons.push([g,button]);button.setAttribute('aria-pressed',String(g==='all'));}search.oninput=()=>{query=search.value.toLocaleLowerCase();draw()};sel.onchange=()=>{sort=sel.value;draw()};draw();
}
