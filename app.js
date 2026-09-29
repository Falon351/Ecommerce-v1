(() => {
  const s = window.STORE;
  if (!s) return;
  const $ = (id) => document.getElementById(id);
  const safe = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const money = n => new Intl.NumberFormat(s.locale || 'es-AR',{style:'currency',currency:s.currency || 'ARS',maximumFractionDigits:0}).format(Number(n)||0);
  const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
  const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

  const keys = { users:'pa-users-v2', session:'pa-session-v2', cart:'pa-cart-v2', orders:'pa-orders-v2', products:'pa-products-v2', recovery:'pa-recovery-v1' };
  const seedUsers = () => {
    let users = read(keys.users, null);
    if (!users) {
      users = [
        { id:'superadmin', role:'superadmin', name:'Dueño Pañales Ayacucho', email:'admin@panalesayacucho.com', dni:'00000000', password:'admin123', active:true },
        { id:'may-demo', role:'wholesale', name:'Mayorista Demo', dni:'30111222', email:'mayorista@panalesayacucho.com', password:'mayor123', phone:'3624000000', active:true }
      ];
      write(keys.users, users);
    }
    return users;
  };
  let users = seedUsers();
  // Migración suave para versiones anteriores de la maqueta.
  let usersChanged = false;
  users = users.map(u => {
    if (u.id === 'may-demo' && !u.email) { usersChanged = true; return {...u, email:'mayorista@panalesayacucho.com'}; }
    return u;
  });
  if (usersChanged) write(keys.users, users);
  let products = read(keys.products, null) || s.products.map(p => ({...p}));
  write(keys.products, products);
  let orders = read(keys.orders, []);
  let session = read(keys.session, null);
  let cart = read(keys.cart, {});
  let category = 'Todos', search = '';

  const isWholesale = () => session?.role === 'wholesale';
  const isAdmin = () => session?.role === 'superadmin';
  const priceFor = p => isWholesale() ? (p.wholesalePrice ?? p.price) : p.price;
  const minFor = p => isWholesale() ? Math.max(1, Number(p.wholesaleMin)||1) : 1;
  const count = () => Object.values(cart).reduce((a,b)=>a+b,0);
  const total = () => products.reduce((sum,p)=>sum + (cart[p.id]||0)*priceFor(p),0);
  const saveCart = () => write(keys.cart, cart);

  document.documentElement.style.setProperty('--blue', s.colors?.primary || '#184f82');
  document.documentElement.style.setProperty('--pale', s.colors?.accent || '#d9efff');
  document.documentElement.style.setProperty('--bg', s.colors?.background || '#f7fafc');
  $('announcement').textContent = s.announcement || '';
  $('brandName').textContent = s.name;
  $('brandDescriptor').textContent = s.descriptor;
  $('heroEyebrow').textContent = s.heroEyebrow;
  $('heroTitle').textContent = s.heroTitle;
  $('heroText').textContent = s.heroText;
  document.querySelector('.hero-image').style.backgroundImage = `url("${s.heroImage}")`;
  $('deliveryText').textContent = s.deliveryText;
  $('footerBrand').textContent = s.name;
  $('footerCopyright').textContent = `© ${new Date().getFullYear()} ${s.name}`;
  [['footerWhatsapp','whatsapp','https://wa.me/'],['footerInstagram','instagram','https://instagram.com/'],['footerEmail','email','mailto:']].forEach(([id,k,prefix])=>{ const a=$(id),v=s.contact?.[k]; if(!v){a.hidden=true; return;} a.href=prefix+(k==='whatsapp'?String(v).replace(/\D/g,''):v); });

  const overlay = $('overlay');
  const panels = ['drawer','authModal','registerModal','wholesaleModal','recoveryModal','checkoutModal','successModal','orderDetailModal','adminModal'];
  function openPanel(id){ panels.forEach(x => { if($(x)) $(x).hidden = x !== id; }); overlay.hidden=false; document.body.classList.add('drawer-open'); }
  function closePanels(){ panels.forEach(x=>{ if($(x)) $(x).hidden=true; }); overlay.hidden=true; document.body.classList.remove('drawer-open'); }
  document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',closePanels));
  overlay.addEventListener('click', closePanels);
  document.addEventListener('keydown', e=>{ if(e.key==='Escape') closePanels(); });

  function renderSession(){
    $('sessionStrip').hidden = !session;
    $('accountLabel').textContent = session ? session.name.split(' ')[0] : 'Ingresar';
    if (!session) { $('catalogIntro').textContent='Encontrá lo que necesitás para cuidar a tu bebé.'; return; }
    const label = session.role==='wholesale'?'MAYORISTA':session.role==='superadmin'?'SUPERADMIN':'PARTICULAR';
    $('sessionBadge').textContent=label;
    $('sessionText').textContent=`Hola, ${session.name}`;
    $('sessionHint').textContent=isWholesale()?'Estás viendo precios mayoristas y mínimos por producto.':isAdmin()?'Tenés acceso al panel de gestión.':'Tu cuenta particular está activa.';
    $('adminPanelButton').hidden=!isAdmin();
    $('catalogIntro').textContent=isWholesale()?'Precios exclusivos para tu cuenta mayorista. Respetá el mínimo indicado en cada producto.':'Encontrá lo que necesitás para cuidar a tu bebé.';
  }

  function renderFilters(){ $('filters').innerHTML=(s.categories||['Todos']).map(c=>`<button class="${c===category?'active':''}" data-category="${safe(c)}">${safe(c)}</button>`).join(''); }
  function renderProducts(){
    const q=search.trim().toLowerCase();
    const visible=products.filter(p=>(category==='Todos'||p.category===category)&&(!q||`${p.name} ${p.detail} ${p.category}`.toLowerCase().includes(q)));
    $('emptyResults').hidden=visible.length>0;
    $('productGrid').innerHTML=visible.map(p=>{
      const price=priceFor(p), min=minFor(p), stock=Math.max(0,Number(p.stock)||0);
      return `<article class="product-card">
        <div class="product-art" style="background:${safe(p.color||'#eef5fa')}">
          ${p.badge?`<span class="badge">${safe(p.badge)}</span>`:''}
          <img src="${safe(p.image||'./img/logo.png')}" alt="${safe(p.name)}" loading="lazy" onerror="this.src='./img/logo.png'">
        </div>
        <div class="product-info"><span class="product-category">${safe(p.category)}</span><h3>${safe(p.name)}</h3><p>${safe(p.detail)}</p>
          <div class="stock-line"><span class="${stock<=5?'low-stock':''}">${stock>0?`Stock: ${stock}`:'Sin stock'}</span>${isWholesale()?`<span>Mínimo mayorista: ${min}</span>`:''}</div>
          <div class="price-stack">${isWholesale()?`<small>Precio minorista ${money(p.price)}</small><strong>${money(price)} <em>mayorista</em></strong>`:`<strong>${money(price)}</strong>`}</div>
          <div class="product-bottom"><span>${isWholesale()?'Precio por unidad':'Precio unitario'}</span><button class="add-button" data-add="${safe(p.id)}" ${stock<=0?'disabled':''}>+</button></div>
        </div></article>`;
    }).join('');
  }

  function updateCart(){
    Object.keys(cart).forEach(id=>{ const p=products.find(x=>x.id===id); if(!p) delete cart[id]; else cart[id]=Math.min(cart[id], Number(p.stock)||0); if(cart[id]<=0) delete cart[id]; });
    saveCart();
    $('cartCount').textContent=count(); $('drawerCount').textContent=count()?`(${count()})`:''; $('subtotal').textContent=money(total());
    if(!count()) $('cartItems').innerHTML='<div class="cart-empty"><span>♡</span><strong>Tu carrito está vacío</strong><p>Agregá productos para comenzar.</p></div>';
    else $('cartItems').innerHTML=products.filter(p=>cart[p.id]).map(p=>`<div class="cart-row"><div class="cart-thumb"><img src="${safe(p.image)}" alt=""></div><div class="cart-detail"><strong>${safe(p.name)}</strong><small>${isWholesale()?'Precio mayorista':'Precio unitario'} · ${money(priceFor(p))}</small><span>${money(priceFor(p)*cart[p.id])}</span><div class="qty"><button data-qty="-1" data-id="${p.id}">−</button><span>${cart[p.id]}</span><button data-qty="1" data-id="${p.id}">+</button></div>${isWholesale()&&cart[p.id]<minFor(p)?`<small class="warning">Mínimo mayorista: ${minFor(p)} unidades</small>`:''}</div></div>`).join('');
    $('startCheckout').disabled=!count(); $('copyOrder').disabled=!count();
  }

  $('filters').addEventListener('click',e=>{ const b=e.target.closest('[data-category]'); if(!b)return; category=b.dataset.category; renderFilters(); renderProducts(); });
  $('searchInput').addEventListener('input',e=>{ search=e.target.value; renderProducts(); });
  $('searchToggle').addEventListener('click',()=>{ $('searchBox').scrollIntoView({behavior:'smooth',block:'center'}); $('searchInput').focus(); });
  $('productGrid').addEventListener('click',e=>{ const b=e.target.closest('[data-add]'); if(!b)return; const p=products.find(x=>x.id===b.dataset.add); if(!p)return; const current=cart[p.id]||0, min=minFor(p); const addQty=isWholesale()&&current===0?min:1; if(current+addQty>p.stock){alert('No hay stock suficiente.');return;} cart[p.id]=current+addQty; updateCart(); });
  $('cartButton').addEventListener('click',()=>openPanel('drawer'));
  $('cartItems').addEventListener('click',e=>{ const b=e.target.closest('[data-qty]'); if(!b)return; const p=products.find(x=>x.id===b.dataset.id); if(!p)return; const next=(cart[p.id]||0)+Number(b.dataset.qty); if(next>p.stock)return; if(next<=0) delete cart[p.id]; else cart[p.id]=next; updateCart(); });

  function orderText(){ return `Pedido ${s.name}\n${products.filter(p=>cart[p.id]).map(p=>`• ${p.name} x${cart[p.id]} — ${money(priceFor(p)*cart[p.id])}`).join('\n')}\nTotal: ${money(total())}`; }
  $('copyOrder').addEventListener('click',async()=>{ if(!count())return; try{await navigator.clipboard.writeText(orderText());$('checkoutNote').textContent='Pedido copiado.';}catch{$('checkoutNote').textContent='No se pudo copiar automáticamente.';} });

  $('accountButton').addEventListener('click',()=>{ if(session){ $('sessionStrip').scrollIntoView({behavior:'smooth',block:'center'}); } else { openPanel('authModal'); } });
  $('openRegister').addEventListener('click',()=>openPanel('registerModal'));
  $('backToLoginFromRegister').addEventListener('click',()=>openPanel('authModal'));
  $('wholesaleSwitch').addEventListener('click',()=>openPanel('wholesaleModal'));
  $('backRegular').addEventListener('click',()=>openPanel('authModal'));

  let recoveryMode = 'regular';
  let recoveryEmail = '';
  const recoveryState = () => { try { return JSON.parse(sessionStorage.getItem(keys.recovery) || 'null'); } catch { return null; } };
  const setRecoveryState = value => value ? sessionStorage.setItem(keys.recovery, JSON.stringify(value)) : sessionStorage.removeItem(keys.recovery);
  const makeCode = () => {
    if (window.crypto?.getRandomValues) { const a = new Uint32Array(1); crypto.getRandomValues(a); return String(100000 + (a[0] % 900000)); }
    return String(Math.floor(100000 + Math.random() * 900000));
  };
  function resetRecoveryForms(){
    $('recoveryRequestForm').hidden=false; $('recoveryVerifyForm').hidden=true; $('recoverySuccess').hidden=true;
    $('recoveryRequestMessage').textContent=''; $('recoveryVerifyMessage').textContent=''; $('recoveryDemoCode').hidden=true; $('recoveryDemoCode').textContent='';
  }
  function openRecovery(mode='regular'){
    recoveryMode=mode; recoveryEmail=''; setRecoveryState(null); resetRecoveryForms();
    $('recoveryRequestForm').reset(); $('recoveryVerifyForm').reset();
    $('recoveryIntro').textContent = mode==='wholesale'
      ? 'Ingresá el correo de recuperación asociado a tu cuenta mayorista. Te enviaremos un código de verificación.'
      : 'Ingresá el correo asociado a tu cuenta particular o de superadmin. Te enviaremos un código de verificación.';
    openPanel('recoveryModal');
  }
  document.querySelectorAll('[data-forgot]').forEach(b=>b.addEventListener('click',()=>openRecovery(b.dataset.forgot)));
  function matchingRecoveryUser(email){
    users=read(keys.users,[]);
    return users.find(u=>u.active!==false && String(u.email||'').toLowerCase()===email && (recoveryMode==='wholesale'?u.role==='wholesale':(u.role==='retail'||u.role==='superadmin')));
  }
  async function deliverRecoveryCode(user, code){
    const endpoint=String(s.passwordRecoveryEndpoint||'').trim();
    if(!endpoint) return {demo:true};
    try{
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({to:user.email,name:user.name,code,store:s.name,expiresMinutes:15})});
      if(!r.ok) throw new Error('email');
      return {demo:false};
    }catch{ return {demo:true,error:true}; }
  }
  async function sendRecovery(email){
    const user=matchingRecoveryUser(email);
    if(!user) return {ok:false,message:'No encontramos una cuenta activa con ese correo en este acceso.'};
    const code=makeCode(); const expires=Date.now()+15*60*1000;
    setRecoveryState({userId:user.id,code,expires,mode:recoveryMode,email:user.email});
    const delivery=await deliverRecoveryCode(user,code);
    recoveryEmail=user.email;
    return {ok:true,user,code,delivery};
  }
  $('recoveryRequestForm').addEventListener('submit',async e=>{
    e.preventDefault(); const email=String(new FormData(e.currentTarget).get('email')).trim().toLowerCase();
    $('recoveryRequestMessage').textContent='Procesando…';
    const result=await sendRecovery(email);
    if(!result.ok){ $('recoveryRequestMessage').textContent=result.message; return; }
    $('recoveryRequestForm').hidden=true; $('recoveryVerifyForm').hidden=false;
    $('recoveryVerifyMessage').textContent=result.delivery.demo?'Código generado para la maqueta.':'Te enviamos un código a tu correo. Revisá también spam.';
    if(result.delivery.demo){ $('recoveryDemoCode').hidden=false; $('recoveryDemoCode').innerHTML=`<strong>Modo maqueta</strong><span>Código: <b>${safe(result.code)}</b></span><small>${result.delivery.error?'No se pudo contactar el servicio de correo configurado. ':''}Para envío real configurá passwordRecoveryEndpoint en config.js.</small>`; $('recoveryVerifyForm').prepend($('recoveryDemoCode')); }
  });
  $('recoveryVerifyForm').addEventListener('submit',e=>{
    e.preventDefault(); const f=new FormData(e.currentTarget), code=String(f.get('code')).trim(), password=String(f.get('password')), confirm=String(f.get('confirmPassword'));
    const state=recoveryState();
    if(!state || state.mode!==recoveryMode){ $('recoveryVerifyMessage').textContent='La solicitud de recuperación ya no es válida. Pedí un código nuevo.'; return; }
    if(Date.now()>state.expires){ $('recoveryVerifyMessage').textContent='El código venció. Pedí uno nuevo.'; return; }
    if(code!==state.code){ $('recoveryVerifyMessage').textContent='El código ingresado no es correcto.'; return; }
    if(password.length<6){ $('recoveryVerifyMessage').textContent='La contraseña debe tener al menos 6 caracteres.'; return; }
    if(password!==confirm){ $('recoveryVerifyMessage').textContent='Las contraseñas no coinciden.'; return; }
    users=read(keys.users,[]).map(u=>u.id===state.userId?{...u,password}:u); write(keys.users,users); setRecoveryState(null);
    $('recoveryVerifyForm').hidden=true; $('recoverySuccess').hidden=false;
  });
  $('resendRecovery').addEventListener('click',async()=>{
    const state=recoveryState(); const email=state?.email||recoveryEmail;
    if(!email){ resetRecoveryForms(); return; }
    $('recoveryVerifyMessage').textContent='Generando un código nuevo…';
    const result=await sendRecovery(email);
    if(!result.ok){ $('recoveryVerifyMessage').textContent=result.message; return; }
    $('recoveryVerifyMessage').textContent=result.delivery.demo?'Código nuevo generado para la maqueta.':'Te enviamos un código nuevo.';
    if(result.delivery.demo){ $('recoveryDemoCode').hidden=false; $('recoveryDemoCode').innerHTML=`<strong>Modo maqueta</strong><span>Código: <b>${safe(result.code)}</b></span><small>Para envío real configurá passwordRecoveryEndpoint en config.js.</small>`; }
  });
  function returnToLoginFromRecovery(){ openPanel(recoveryMode==='wholesale'?'wholesaleModal':'authModal'); }
  $('recoveryBackLogin').addEventListener('click',returnToLoginFromRecovery);
  $('recoveryGoLogin').addEventListener('click',returnToLoginFromRecovery);

  $('registerForm').addEventListener('submit',e=>{ e.preventDefault(); const f=new FormData(e.currentTarget), email=String(f.get('email')).trim().toLowerCase(), dni=String(f.get('dni')).replace(/\D/g,''); users=read(keys.users,[]); if(users.some(u=>u.email===email||u.dni===dni)){ $('registerMessage').textContent='Ya existe una cuenta con ese correo o DNI.'; return; } const u={id:'u'+Date.now(),role:'retail',name:String(f.get('name')).trim(),email,dni,phone:String(f.get('phone')).trim(),password:String(f.get('password')),active:true}; users.push(u);write(keys.users,users);session={id:u.id,role:u.role,name:u.name,email:u.email,dni:u.dni,phone:u.phone};write(keys.session,session);renderSession();renderProducts();closePanels();e.currentTarget.reset(); });
  $('loginForm').addEventListener('submit',e=>{ e.preventDefault(); const f=new FormData(e.currentTarget), email=String(f.get('email')).trim().toLowerCase(), pass=String(f.get('password')); users=read(keys.users,[]); const u=users.find(x=>(x.role==='retail'||x.role==='superadmin')&&x.email===email&&x.password===pass&&x.active!==false); if(!u){$('loginMessage').textContent='Correo o contraseña incorrectos.';return;} session={id:u.id,role:u.role,name:u.name,email:u.email,dni:u.dni,phone:u.phone};write(keys.session,session);renderSession();renderProducts();updateCart();closePanels(); });
  $('wholesaleLoginForm').addEventListener('submit',e=>{ e.preventDefault(); const f=new FormData(e.currentTarget), dni=String(f.get('dni')).replace(/\D/g,''), pass=String(f.get('password')); users=read(keys.users,[]); const u=users.find(x=>x.role==='wholesale'&&x.dni===dni&&x.password===pass&&x.active!==false); if(!u){$('wholesaleMessage').textContent='DNI o contraseña incorrectos, o cuenta deshabilitada.';return;} session={id:u.id,role:u.role,name:u.name,email:u.email,dni:u.dni,phone:u.phone};write(keys.session,session);renderSession();renderProducts();updateCart();closePanels(); });
  $('logoutButton').addEventListener('click',()=>{ session=null;localStorage.removeItem(keys.session);renderSession();renderProducts();updateCart(); });

  function orderDetailUrl(order){
    const base=String(s.orderNotifications?.publicBaseUrl||'').trim();
    if(base) return `${base.replace(/\/$/,'')}?pedido=${encodeURIComponent(order.id)}`;
    const url=new URL(window.location.href); url.search=''; url.hash=''; url.searchParams.set('pedido',order.id); return url.toString();
  }
  function orderWhatsappText(order){
    const type=order.role==='wholesale'?'Mayorista':order.role==='superadmin'?'Superadmin':'Particular';
    const lines=[
      `🛒 Nuevo pedido ${order.id}`,
      `Cliente: ${order.customer.name}`,
      `Tipo: ${type}`,
      order.customer.phone?`Tel: ${order.customer.phone}`:'',
      `Entrega: ${order.delivery}${order.address?` - ${order.address}`:''}`,
      `Pago: ${order.payment}`,
      '', 'Productos:',
      ...order.items.map(i=>`• ${i.name} x${i.qty} — ${money(i.unitPrice*i.qty)}`),
      '', `Total: ${money(order.total)}`,
      `Detalle: ${orderDetailUrl(order)}`
    ].filter(Boolean);
    return lines.join('\n');
  }
  async function notifyStoreWhatsapp(order){
    const phone=String(s.orderNotifications?.whatsapp||s.contact?.whatsapp||'').replace(/\D/g,'');
    const endpoint=String(s.orderNotifications?.whatsappEndpoint||'').trim();
    const message=orderWhatsappText(order), detailUrl=orderDetailUrl(order);
    if(endpoint){
      try{
        const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({to:phone,order,detailUrl,message})});
        if(!r.ok) throw new Error('notification');
        return {sent:true,automatic:true};
      }catch(error){
        return {sent:false,reason:'endpoint',automatic:true};
      }
    }
    if(!phone) return {sent:false,reason:'missing',automatic:false};
    const url=`https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
    const popup=window.open(url,'_blank','noopener,noreferrer');
    return {sent:Boolean(popup),url,automatic:false};
  }
  function renderOrderDetail(order){
    if(!order) return false;
    $('orderDetailTitle').textContent=`Pedido ${order.id}`;
    $('orderDetailMeta').textContent=`${new Date(order.date).toLocaleString('es-AR')} · ${order.status}`;
    $('orderDetailBody').innerHTML=`<div class="order-detail-card"><h3>Cliente</h3><p><span>Nombre</span><strong>${safe(order.customer.name)}</strong></p><p><span>Teléfono</span><strong>${safe(order.customer.phone||'-')}</strong></p><p><span>Correo</span><strong>${safe(order.customer.email||'-')}</strong></p></div><div class="order-detail-card"><h3>Entrega y pago</h3><p><span>Entrega</span><strong>${safe(order.delivery)}</strong></p>${order.address?`<p><span>Dirección</span><strong>${safe(order.address)}</strong></p>`:''}<p><span>Pago</span><strong>${safe(order.payment)}</strong></p></div><div class="order-detail-card"><h3>Productos</h3><ul>${order.items.map(i=>`<li><span>${safe(i.name)} × ${i.qty}</span><strong>${money(i.unitPrice*i.qty)}</strong></li>`).join('')}</ul><p><span>Total</span><strong>${money(order.total)}</strong></p></div>`;
    return true;
  }
  function validateWholesaleCart(){ if(!isWholesale())return true; const bad=products.filter(p=>cart[p.id]&&cart[p.id]<minFor(p)); if(bad.length){ alert(`Para precio mayorista debés respetar los mínimos:\n${bad.map(p=>`${p.name}: mínimo ${minFor(p)}`).join('\n')}`); return false; } return true; }
  $('startCheckout').addEventListener('click',()=>{ if(!count()||!validateWholesaleCart())return; const form=$('checkoutForm'); if(session){ form.elements.name.value=session.name||''; form.elements.phone.value=session.phone||''; form.elements.email.value=session.email||''; } $('checkoutItems').innerHTML=products.filter(p=>cart[p.id]).map(p=>`<div><span>${safe(p.name)} × ${cart[p.id]}</span><strong>${money(priceFor(p)*cart[p.id])}</strong></div>`).join(''); $('checkoutTotal').textContent=money(total()); openPanel('checkoutModal'); });
  $('checkoutForm').addEventListener('change',e=>{ if(e.target.name==='delivery'){ const ship=e.target.value==='Envío a domicilio'; $('addressField').hidden=!ship; $('checkoutForm').elements.address.required=ship; } });
  $('checkoutForm').addEventListener('submit',async e=>{ e.preventDefault(); if(!validateWholesaleCart())return; const f=new FormData(e.currentTarget), order={id:`PA-${Date.now().toString().slice(-6)}`,date:new Date().toISOString(),userId:session?.id||null,role:session?.role||'guest',customer:{name:f.get('name'),phone:f.get('phone'),email:f.get('email')},delivery:f.get('delivery'),address:f.get('address')||'',payment:f.get('payment'),items:products.filter(p=>cart[p.id]).map(p=>({id:p.id,name:p.name,qty:cart[p.id],unitPrice:priceFor(p)})),total:total(),status:'Pendiente'}; orders=read(keys.orders,[]);orders.unshift(order);write(keys.orders,orders); products=products.map(p=>({...p,stock:Math.max(0,p.stock-(cart[p.id]||0))}));write(keys.products,products); const wa=await notifyStoreWhatsapp(order); $('successTitle').textContent=`Pedido ${order.id} confirmado`;$('successText').textContent=`${order.customer.name}, registramos tu pedido por ${money(order.total)}. Entrega: ${order.delivery}. Pago: ${order.payment}.`; $('paymentInfo').innerHTML=(order.payment==='Transferencia'?`<strong>Datos para transferencia</strong><span>Titular: ${safe(s.bank.holder)}</span><span>Alias: ${safe(s.bank.alias)}</span><span>CBU: ${safe(s.bank.cbu)}</span>`:`<strong>Pago en efectivo</strong><span>Coordinaremos el pago junto con la entrega o retiro.</span>`)+`<small class="whatsapp-notice">${wa.sent?(wa.automatic?'Aviso enviado automáticamente al WhatsApp del local.':'Se abrió WhatsApp con el aviso listo para enviar al local.'):(wa.reason==='missing'?'Para los avisos, cargá orderNotifications.whatsapp en config.js.':wa.reason==='endpoint'?'El pedido se guardó, pero falló el endpoint de notificación por WhatsApp.':'El pedido se guardó, pero el navegador bloqueó la apertura de WhatsApp.')}</small>`; cart={};saveCart();renderProducts();updateCart();openPanel('successModal'); });
  $('finishOrder').addEventListener('click',closePanels);

  $('adminPanelButton').addEventListener('click',()=>{ renderAdmin();openPanel('adminModal'); });
  document.querySelectorAll('[data-admin-tab]').forEach(b=>b.addEventListener('click',()=>{ document.querySelectorAll('[data-admin-tab]').forEach(x=>x.classList.toggle('active',x===b)); ['wholesalers','products','orders'].forEach(n=>$('admin'+n[0].toUpperCase()+n.slice(1)).hidden=b.dataset.adminTab!==n); if(b.dataset.adminTab==='orders') renderAdminOrders(); }));
  $('createWholesaleForm').addEventListener('submit',e=>{ e.preventDefault();const f=new FormData(e.currentTarget),dni=String(f.get('dni')).replace(/\D/g,''),email=String(f.get('email')).trim().toLowerCase();users=read(keys.users,[]);if(users.some(u=>u.dni===dni)){alert('Ese DNI ya está registrado.');return;}if(users.some(u=>String(u.email||'').toLowerCase()===email)){alert('Ese correo ya está registrado.');return;}users.push({id:'w'+Date.now(),role:'wholesale',name:String(f.get('name')).trim(),dni,email,password:String(f.get('password')),phone:String(f.get('phone')||''),active:true});write(keys.users,users);e.currentTarget.reset();renderAdmin(); });
  $('wholesaleList').addEventListener('click',e=>{ const b=e.target.closest('[data-toggle-user]');if(!b)return;users=read(keys.users,[]).map(u=>u.id===b.dataset.toggleUser?{...u,active:!u.active}:u);write(keys.users,users);renderAdmin(); });
  $('wholesaleList').addEventListener('change',e=>{ const input=e.target.closest('[data-user-email]'); if(!input)return; const email=String(input.value).trim().toLowerCase(); if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){ alert('Ingresá un correo válido.'); renderAdmin(); return; } users=read(keys.users,[]); if(email && users.some(u=>u.id!==input.dataset.userEmail&&String(u.email||'').toLowerCase()===email)){ alert('Ese correo ya está usado por otra cuenta.'); renderAdmin(); return; } users=users.map(u=>u.id===input.dataset.userEmail?{...u,email}:u); write(keys.users,users); renderAdmin(); });
  $('adminProductList').addEventListener('change',e=>{ const input=e.target.closest('[data-product-field]');if(!input)return;products=products.map(p=>p.id===input.dataset.id?{...p,[input.dataset.productField]:Number(input.value)}:p);write(keys.products,products);renderProducts();updateCart(); });
  function renderAdmin(){ users=read(keys.users,[]); $('wholesaleList').innerHTML=users.filter(u=>u.role==='wholesale').map(u=>`<div class="admin-row wholesale-user-row"><div><strong>${safe(u.name)}</strong><small>DNI ${safe(u.dni)} · ${safe(u.phone||'Sin teléfono')}</small></div><label class="admin-email">Correo de recuperación<input type="email" value="${safe(u.email||'')}" placeholder="correo@ejemplo.com" data-user-email="${u.id}"></label><span class="status ${u.active===false?'off':''}">${u.active===false?'Inactivo':'Activo'}</span><button class="secondary-button compact" data-toggle-user="${u.id}">${u.active===false?'Activar':'Desactivar'}</button></div>`).join('')||'<p>No hay mayoristas cargados.</p>'; $('adminProductList').innerHTML=products.map(p=>`<div class="admin-product"><div><strong>${safe(p.name)}</strong><small>${safe(p.category)}</small></div><label>Stock<input type="number" min="0" value="${p.stock}" data-product-field="stock" data-id="${p.id}"></label><label>Minorista<input type="number" min="0" value="${p.price}" data-product-field="price" data-id="${p.id}"></label><label>Mayorista<input type="number" min="0" value="${p.wholesalePrice}" data-product-field="wholesalePrice" data-id="${p.id}"></label><label>Mínimo<input type="number" min="1" value="${p.wholesaleMin}" data-product-field="wholesaleMin" data-id="${p.id}"></label></div>`).join('');renderAdminOrders(); }
  function renderAdminOrders(){ orders=read(keys.orders,[]);$('orderList').innerHTML=orders.map(o=>`<div class="order-row"><div><strong>${safe(o.id)}</strong><small>${new Date(o.date).toLocaleString('es-AR')} · ${safe(o.customer.name)}</small></div><div><span>${safe(o.role==='wholesale'?'Mayorista':'Particular')}</span><strong>${money(o.total)}</strong><button class="secondary-button compact" data-order-detail="${safe(o.id)}">Ver detalle</button></div></div>`).join('')||'<p>Todavía no hay pedidos registrados.</p>'; }

  renderFilters();renderSession();renderProducts();updateCart();

  $('orderList').addEventListener('click',e=>{ const b=e.target.closest('[data-order-detail]'); if(!b)return; const order=read(keys.orders,[]).find(o=>o.id===b.dataset.orderDetail); if(order&&renderOrderDetail(order)) openPanel('orderDetailModal'); });
  const requestedOrder=new URL(window.location.href).searchParams.get('pedido');
  if(requestedOrder){ const order=read(keys.orders,[]).find(o=>o.id===requestedOrder); if(order&&renderOrderDetail(order)) setTimeout(()=>openPanel('orderDetailModal'),0); }
})();
