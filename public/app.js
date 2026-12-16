(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const buttonIcons = {
    plus: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg>',
    minus: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12h14"/></svg>',
    check: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m5 12 4 4L19 6"/></svg>',
    close: '<svg class="button-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m6 6 12 12M18 6 6 18"/></svg>'
  };
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
  const api = async (url, options = {}) => {
    const opts = { credentials: 'same-origin', ...options, headers: { ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) } };
    const response = await fetch(url, opts);
    const type = response.headers.get('content-type') || '';
    const data = type.includes('application/json') ? await response.json() : await response.text();
    if (!response.ok) throw new Error(data?.error || data?.message || `Error ${response.status}`);
    return data;
  };

  let meta = null;
  let session = null;
  let checkoutUserId = null;
  let checkoutPending = false;
  let storeRequestId = 0;
  let categories = ['Todos'];
  let products = [];
  let productsById = new Map();
  let productSearchIndex = new Map();
  let renderedProductQuery = '';
  let renderedProductCategory = '';
  let visibleProductLimit = 24;
  let adminProducts = [];
  let adminCategories = [];
  let adminWholesalers = [];
  let adminOrders = [];
  let activeOrderId = null;
  const pendingOrderUpdates = new Set();
  const orderStatuses = ['Pendiente','Contactado','Confirmado','Pagado','Cancelado'];
  let activeCategory = 'Todos';
  let productSearch = '';
  let adminProductSearch = '';
  let adminStockFilter = 'all';
  let orderStatusFilter = 'all';
  let orderSearch = '';
  let cart = loadCart();
  let cartNeedsRender = true;
  let lastFocusedElement = null;
  let returnPanelAfterClose = null;
  let pendingConfirmation = null;
  let recoveryEmail = '';
  let recoveryMode = 'regular';
  let selectedProductImage = null;
  let productPreviewUrl = null;
  let activeAdminTab = 'dashboard';
  let adminRequestId = 0;
  const adminLimits = { products: 30, wholesalers: 30, orders: 30 };

  function onSubmit(id, handler) {
    const form = $(id);
    let busy = false;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      busy = true;
      const buttons = [...form.querySelectorAll('button[type="submit"]')];
      const disabled = buttons.map(button => button.disabled);
      buttons.forEach(button => { button.disabled = true; });
      form.setAttribute('aria-busy', 'true');
      try { await handler(event); }
      finally {
        busy = false;
        buttons.forEach((button, index) => { button.disabled = disabled[index]; });
        form.removeAttribute('aria-busy');
      }
    });
  }

  let moneyFormatter = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
  const orderDateFormatter = new Intl.DateTimeFormat('es-AR', { dateStyle:'medium', timeStyle:'short' });
  const money = (value) => moneyFormatter.format(Number(value) || 0);
  function debounce(callback, delay = 150) {
    let timer;
    return (...args) => { clearTimeout(timer); timer = setTimeout(() => callback(...args), delay); };
  }
  const isWholesale = () => session?.role === 'wholesale';
  const isAdmin = () => session?.role === 'superadmin';
  const minFor = (product) => Math.max(1, Number(product.minQty) || 1);
  const priceFor = (product) => Number(product.price) || 0;

  function loadCart() {
    try {
      const saved = JSON.parse(localStorage.getItem('pa-cart-v3') || '{}');
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    } catch { return {}; }
  }
  function saveCart() {
    try { localStorage.setItem('pa-cart-v3', JSON.stringify(cart)); } catch {}
  }
  const messageTimers = new WeakMap();
  function setMessage(id, message, timeout = 2800) {
    const el = $(id); if (!el) return;
    clearTimeout(messageTimers.get(el));
    messageTimers.delete(el);
    el.textContent = message;
    if (timeout) messageTimers.set(el, setTimeout(() => {
      if (el.textContent === message) el.textContent = '';
      messageTimers.delete(el);
    }, timeout));
  }

  const overlay = $('overlay');
  let cartNoticeTimer;
  const addFeedbackTimers = new WeakMap();
  function hideCartNotice() {
    clearTimeout(cartNoticeTimer);
    $('cartNotice').classList.remove('is-visible');
    $('cartNoticeText').textContent = '';
  }
  function showCartNotice(message, detail, warning = false) {
    clearTimeout(cartNoticeTimer);
    $('cartNotice').classList.toggle('is-warning', warning);
    $('cartNoticeIcon').innerHTML = warning ? '!' : buttonIcons.check;
    $('cartNoticeText').replaceChildren();
    const title = document.createElement('strong');
    title.textContent = message;
    const description = document.createElement('span');
    description.textContent = detail;
    $('cartNoticeText').append(title, description);
    $('cartNotice').classList.add('is-visible');
    cartNoticeTimer = setTimeout(hideCartNotice, 4000);
  }
  const panels = ['drawer','authModal','registerModal','wholesaleModal','recoveryModal','orderDetailModal','adminModal'];
  function openPanel(id, returnTo = null) {
    hideCartNotice();
    lastFocusedElement = document.activeElement;
    returnPanelAfterClose = returnTo;
    panels.forEach((panelId) => { const el = $(panelId); if (el) el.hidden = panelId !== id; });
    if (id === 'drawer' && cartNeedsRender) renderCartItems();
    overlay.hidden = false;
    document.body.classList.add('drawer-open');
    const target = $(id)?.querySelector('input:not([type="hidden"]),button:not([data-close]),select');
    setTimeout(() => target?.focus(), 0);
  }
  function closePanels() {
    if (returnPanelAfterClose) {
      const next = returnPanelAfterClose;
      returnPanelAfterClose = null;
      openPanel(next);
      return;
    }
    panels.forEach((id) => { if ($(id)) $(id).hidden = true; });
    overlay.hidden = true;
    document.body.classList.remove('drawer-open');
    if (lastFocusedElement instanceof HTMLElement) lastFocusedElement.focus();
  }
  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', closePanels));
  overlay.addEventListener('click', closePanels);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && !$('photoDialog').open && $('confirmBackdrop').hidden) closePanels(); });

  function closeConfirmation(result = false) {
    if ($('confirmBackdrop').hidden) return;
    $('confirmBackdrop').hidden = true;
    document.body.classList.remove('confirm-open');
    const resolve = pendingConfirmation;
    pendingConfirmation = null;
    resolve?.(Boolean(result));
  }
  function askConfirmation({ title='¿Estás seguro?', text='Esta acción necesita tu confirmación.', eyebrow='CONFIRMAR ACCIÓN', confirmLabel='Confirmar', icon='!', tone='danger' } = {}) {
    if (pendingConfirmation) closeConfirmation(false);
    $('confirmEyebrow').textContent = eyebrow;
    $('confirmTitle').textContent = title;
    $('confirmText').textContent = text;
    $('confirmAccept').textContent = confirmLabel;
    $('confirmIcon').textContent = icon;
    $('confirmDialog').dataset.tone = tone;
    $('confirmBackdrop').hidden = false;
    document.body.classList.add('confirm-open');
    setTimeout(() => $('confirmCancel').focus(), 0);
    return new Promise((resolve) => { pendingConfirmation = resolve; });
  }
  $('confirmCancel').addEventListener('click', () => closeConfirmation(false));
  $('confirmAccept').addEventListener('click', () => closeConfirmation(true));
  $('confirmBackdrop').addEventListener('click', (event) => { if (event.target === $('confirmBackdrop')) closeConfirmation(false); });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !$('confirmBackdrop').hidden) { event.stopPropagation(); closeConfirmation(false); }
  }, true);

  async function refreshStore() {
    const requestId = ++storeRequestId;
    let data;
    try { data = await api('/api/store'); }
    catch (error) { if (requestId === storeRequestId) throw error; return; }
    // A delayed anonymous response must not replace a newer signed-in catalog.
    if (requestId !== storeRequestId) return;
    meta = data.store;
    session = data.session;
    categories = data.categories || ['Todos'];
    products = data.products || [];
    productsById = new Map(products.map(product => [product.id, product]));
    productSearchIndex = new Map(products.map(product => [product.id, `${product.name} ${product.detail} ${product.category}`.toLowerCase()]));
    moneyFormatter = new Intl.NumberFormat(meta?.locale || 'es-AR', { style: 'currency', currency: meta?.currency || 'ARS', maximumFractionDigits: 0 });
    configureBrand();
    renderSession();
    renderFilters();
    renderProducts();
    updateCart();
  }

  function configureBrand() {
    document.documentElement.style.setProperty('--blue', meta.colors?.primary || '#184f82');
    document.documentElement.style.setProperty('--pale', meta.colors?.accent || '#d9efff');
    document.documentElement.style.setProperty('--bg', meta.colors?.background || '#f7fafc');
    $('announcement').textContent = meta.announcement || '';
    $('brandName').textContent = meta.name || 'Tienda';
    $('brandDescriptor').textContent = meta.descriptor || '';
    $('heroEyebrow').textContent = meta.heroEyebrow || '';
    $('heroTitle').textContent = meta.heroTitle || '';
    $('heroText').textContent = meta.heroText || '';
    document.querySelector('.hero-image').style.backgroundImage = `url("${meta.heroImage || '/img/adultos-mayores.jpg'}")`;
    $('deliveryText').textContent = meta.deliveryText || '';
    $('footerBrand').textContent = meta.name || 'Tienda';
    $('footerCopyright').textContent = `© ${new Date().getFullYear()} ${meta.name || 'Tienda'}`;
    const contact = meta.contact || {};
    configureWhatsapp(contact.whatsapp);
    setFooterLink('footerInstagram', contact.instagram ? `https://instagram.com/${String(contact.instagram).replace(/^@/,'')}` : '');
    setFooterLink('footerEmail', contact.email ? `mailto:${contact.email}` : '');
  }
  function configureWhatsapp(number) {
    const digits = String(number || '').replace(/\D/g, '');
    const link = digits ? `https://wa.me/${digits}` : '';
    setFooterLink('footerWhatsapp', link);
    setFooterLink('floatingWhatsapp', link);
  }
  function setFooterLink(id, href) {
    const el = $(id); if (!el) return;
    el.hidden = !href;
    if (href) el.href = href; else el.removeAttribute('href');
  }

  function renderSession() {
    const userId = session?.id || null;
    if (checkoutUserId !== userId) {
      $('checkoutName').value = session?.name || '';
      $('checkoutName').setCustomValidity('');
      checkoutUserId = userId;
    }
    $('accountMenu').hidden = true;
    $('accountButton').setAttribute('aria-expanded', 'false');
    $('accountLabel').textContent = session ? (isAdmin() ? 'Dueño' : String(session.name || 'Cuenta').split(' ')[0]) : 'Ingresar';
    $('accountChevron').hidden = !session;
    if (!session) {
      $('adminPanelButton').hidden = true;
      $('catalogIntro').textContent = 'Encontrá pañales y productos de higiene para tu cuidado y el de quienes querés.';
      return;
    }
    $('accountRoleBadge').textContent = isWholesale() ? 'MAYORISTA' : isAdmin() ? 'DUEÑO' : 'PARTICULAR';
    $('accountMenuName').textContent = session.name || 'Mi cuenta';
    $('accountMenuHint').textContent = isWholesale() ? 'Precios mayoristas activos' : isAdmin() ? 'Administración del negocio' : 'Cuenta particular';
    $('adminPanelButton').hidden = !isAdmin();
    $('catalogIntro').textContent = isWholesale() ? 'Precios exclusivos para tu cuenta mayorista. Respetá el mínimo indicado en cada producto.' : 'Encontrá pañales y productos de higiene para tu cuidado y el de quienes querés.';
  }

  function renderFilters() {
    if (!categories.includes(activeCategory)) activeCategory = 'Todos';
    $('filters').innerHTML = categories.map((name) => `<button class="${name === activeCategory ? 'active' : ''}" data-category="${safe(name)}" type="button">${safe(name)}</button>`).join('');
  }
  function renderProducts(append = false) {
    const query = productSearch.trim().toLowerCase();
    const visible = products.filter((product) => {
      const byCategory = activeCategory === 'Todos' || product.category === activeCategory;
      return byCategory && (!query || productSearchIndex.get(product.id).includes(query));
    });
    $('emptyResults').hidden = visible.length > 0;
    $('loadMoreProducts').hidden = visible.length <= visibleProductLimit;
    const start = append && renderedProductQuery === query && renderedProductCategory === activeCategory ? $('productGrid').children.length : 0;
    const html = visible.slice(start, visibleProductLimit).map((product, index) => {
      const stock = Number(product.stock) || 0;
      const min = minFor(product);
      const wholesaleUnavailable = isWholesale() && stock > 0 && stock < min;
      const disabled = stock <= 0 || wholesaleUnavailable;
      const stockText = stock <= 0 ? 'Sin stock' : wholesaleUnavailable ? `Stock ${stock} · mínimo ${min}` : `Stock: ${stock}`;
      return `<article class="product-card">
        <div class="product-art" style="background:${safe(product.color || '#eef5fa')}">
          ${product.badge ? `<span class="badge">${safe(product.badge)}</span>` : ''}
          <img src="${safe(product.image || '/img/logo-ayacucho.png')}" alt="${safe(product.name)}" loading="${start + index < 3 ? 'eager' : 'lazy'}" decoding="async" width="640" height="640" data-fallback-image>
        </div>
        <div class="product-info">
          <span class="product-category">${safe(product.category || 'General')}</span>
          <h3>${safe(product.name)}</h3><p>${safe(product.detail || '')}</p>
          <div class="stock-line"><span class="${stock <= 5 ? 'low-stock' : ''}">${safe(stockText)}</span>${isWholesale() ? `<span>Mínimo mayorista: ${min}</span>` : ''}</div>
          <div class="price-stack">${isWholesale() ? `<small>Precio minorista ${money(product.retailPrice)}</small><strong>${money(product.price)} <em>mayorista</em></strong>` : `<strong>${money(product.price)}</strong>`}</div>
          <div class="product-bottom"><span>${isWholesale() ? 'Precio por unidad' : 'Precio unitario'}</span><button class="add-button" data-add="${safe(product.id)}" type="button" aria-label="Agregar ${safe(product.name)} al carrito" ${disabled ? 'disabled' : ''}>${buttonIcons.plus}</button></div>
        </div></article>`;
    }).join('');
    if (start) $('productGrid').insertAdjacentHTML('beforeend', html);
    else $('productGrid').innerHTML = html;
    renderedProductQuery = query;
    renderedProductCategory = activeCategory;
  }
  $('productGrid').addEventListener('error', (event) => {
    const image = event.target.closest?.('[data-fallback-image]');
    if (image && !image.dataset.fallbackDone) { image.dataset.fallbackDone = '1'; image.src = '/img/logo-ayacucho.png'; }
  }, true);

  function sanitizeCart() {
    Object.keys(cart).forEach((id) => {
      const product = productsById.get(id);
      if (!product) return delete cart[id];
      const qty = Math.max(0, Math.floor(Number(cart[id]) || 0));
      cart[id] = Math.min(qty, Number(product.stock) || 0);
      if (cart[id] <= 0) delete cart[id];
    });
  }
  const cartCount = () => Object.values(cart).reduce((sum, qty) => sum + (Number(qty) || 0), 0);
  const cartProducts = () => Object.keys(cart).map(id => productsById.get(id)).filter(Boolean);
  const cartTotal = () => cartProducts().reduce((sum, product) => sum + (Number(cart[product.id]) || 0) * priceFor(product), 0);
  function updateCart() {
    sanitizeCart(); saveCart();
    const count = cartCount();
    $('cartCount').textContent = count;
    $('drawerCount').textContent = count ? `(${count})` : '';
    $('subtotal').textContent = money(cartTotal());
    $('startCheckout').disabled = checkoutPending || !count;
    $('copyOrder').disabled = !count;
    $('clearCart').disabled = !count;
    cartNeedsRender = true;
    if (!$('drawer').hidden) renderCartItems();
  }
  function renderCartItems() {
    if (!cartCount()) {
      $('cartItems').innerHTML = '<div class="cart-empty"><span>♡</span><strong>Tu carrito está vacío</strong><p>Agregá productos para comenzar.</p></div>';
    } else {
      $('cartItems').innerHTML = cartProducts().map((product) => {
        const qty = Number(cart[product.id]);
        return `<div class="cart-row"><div class="cart-thumb"><img src="${safe(product.image || '/img/logo-ayacucho.png')}" alt="${safe(product.name)}"></div><div class="cart-detail">
          <div class="cart-title-row"><strong>${safe(product.name)}</strong><button class="cart-remove" data-remove="${safe(product.id)}" type="button">Quitar</button></div>
          <small>${isWholesale() ? 'Precio mayorista' : 'Precio unitario'} · ${money(priceFor(product))}</small><span>${money(priceFor(product) * qty)}</span>
          <div class="qty"><button data-qty="-1" data-id="${safe(product.id)}" type="button" aria-label="Reducir cantidad de ${safe(product.name)}">${buttonIcons.minus}</button><span>${qty}</span><button data-qty="1" data-id="${safe(product.id)}" type="button" aria-label="Aumentar cantidad de ${safe(product.name)}" ${qty >= Number(product.stock) ? 'disabled' : ''}>${buttonIcons.plus}</button></div>
          ${isWholesale() && qty < minFor(product) ? `<small class="warning">Mínimo mayorista: ${minFor(product)} unidades</small>` : ''}
        </div></div>`;
      }).join('');
    }
    cartNeedsRender = false;
  }
  function plainOrderText() {
    const lines = cartProducts().flatMap((p) => [
      `• *${p.name}*`,
      `  ${cart[p.id]} × ${money(priceFor(p))} = ${money(priceFor(p) * cart[p.id])}`,
      ''
    ]);
    return [
      '¡Hola! 👋 Me gustaría hacer este pedido:',
      '',
      `🛍️ *${meta?.name || 'Tienda'}*`,
      `*Cliente:* ${$('checkoutName').value.trim()}`,
      `*Tipo de compra:* ${isWholesale() ? 'Mayorista' : 'Particular'}`,
      '',
      '📦 *Productos*',
      '',
      ...lines,
      '──────────────',
      `*Total estimado: ${money(cartTotal())}*`,
      '──────────────',
      '',
      '💳 *Medio de pago*',
      'Por favor, confirmá si vas a pagar en *efectivo* o por *transferencia*.',
      '',
      '🏦 *Datos para transferencia*',
      '*Alias:* decora.rulo.once.mp',
      '*CVU:* 0000003100075510901262',
      '*Nombre:* Nestor Enrique Gonzalez',
      '',
      '📲 Si pagás por transferencia, enviá el comprobante a este número.',
      '🛍️ Si pasás a retirar y pagás en efectivo, presentá el código de compra generado al enviar el pedido por WhatsApp.',
      '',
      '¿Me confirman disponibilidad y cómo coordinar la entrega?',
      '¡Muchas gracias! 💙'
    ].join('\n');
  }
  function validateWholesaleCart() {
    if (!isWholesale()) return true;
    const invalid = cartProducts().filter((p) => cart[p.id] < minFor(p));
    if (!invalid.length) return true;
    setMessage('checkoutNote', `Revisá mínimos mayoristas: ${invalid.map((p) => `${p.name} (${minFor(p)})`).join(', ')}`, 5000);
    return false;
  }

  $('filters').addEventListener('click', (event) => { const button = event.target.closest('[data-category]'); if (!button) return; activeCategory = button.dataset.category; visibleProductLimit = 24; renderFilters(); renderProducts(); });
  const renderSearchResults = debounce(() => { visibleProductLimit = 24; renderProducts(); });
  $('searchInput').addEventListener('input', (event) => { productSearch = event.target.value; renderSearchResults(); });
  $('loadMoreProducts').addEventListener('click', () => { visibleProductLimit += 24; renderProducts(true); });
  $('searchToggle').addEventListener('click', () => { $('searchBox').scrollIntoView({ behavior:'smooth', block:'center' }); $('searchInput').focus(); });
  $('productGrid').addEventListener('click', (event) => {
    const button = event.target.closest('[data-add]'); if (!button) return;
    const product = productsById.get(button.dataset.add); if (!product) return;
    const current = Number(cart[product.id]) || 0;
    const addQty = isWholesale() && current === 0 ? minFor(product) : 1;
    if (current + addQty > Number(product.stock)) {
      showCartNotice('Alcanzaste el stock disponible', `${product.name} · Ya tenés ${current} en el carrito.`, true);
      return;
    }
    cart[product.id] = current + addQty; updateCart();
    showCartNotice('¡Agregado al carrito!', `${product.name} · ${cart[product.id]} en tu carrito`);
    clearTimeout(addFeedbackTimers.get(button));
    button.classList.add('is-added');
    button.innerHTML = buttonIcons.check;
    addFeedbackTimers.set(button, setTimeout(() => {
      button.classList.remove('is-added');
      button.innerHTML = buttonIcons.plus;
      addFeedbackTimers.delete(button);
    }, 1400));
  });
  $('cartButton').addEventListener('click', () => openPanel('drawer'));
  $('cartItems').addEventListener('click', (event) => {
    const remove = event.target.closest('[data-remove]');
    if (remove) { delete cart[remove.dataset.remove]; return updateCart(); }
    const button = event.target.closest('[data-qty]'); if (!button) return;
    const product = productsById.get(button.dataset.id); if (!product) return;
    const next = (Number(cart[product.id]) || 0) + Number(button.dataset.qty);
    if (next > Number(product.stock)) return;
    if (next <= 0) delete cart[product.id]; else cart[product.id] = next;
    updateCart();
  });
  $('clearCart').addEventListener('click', async () => {
    if (!cartCount()) return;
    if (!(await askConfirmation({ eyebrow:'VACIAR CARRITO', title:'¿Querés vaciar todo el carrito?', text:`Se quitarán ${cartCount()} productos de tu selección.`, confirmLabel:'Sí, vaciar carrito', icon:'🛒', tone:'warning' }))) return;
    cart = {}; updateCart(); setMessage('checkoutNote','Carrito vaciado.');
  });
  $('checkoutName').addEventListener('input', () => {
    $('checkoutName').setCustomValidity('');
    if ($('checkoutNote').textContent === 'Completá tu nombre antes de enviar el pedido.') setMessage('checkoutNote', '');
  });
  function validateCheckoutName() {
    const input = $('checkoutName');
    input.value = input.value.replace(/\s+/g, ' ').trim();
    const valid = input.value.length >= 2 && input.value.length <= 100;
    input.setCustomValidity(valid ? '' : 'Ingresá un nombre para el pedido, de entre 2 y 100 caracteres.');
    if (!input.reportValidity()) {
      setMessage('checkoutNote', 'Completá tu nombre antes de enviar el pedido.', 5000);
      return null;
    }
    return input.value;
  }
  $('copyOrder').addEventListener('click', async () => {
    if (!validateCheckoutName()) return;
    try { await navigator.clipboard.writeText(plainOrderText()); setMessage('checkoutNote','Pedido copiado.'); }
    catch { setMessage('checkoutNote','No se pudo copiar automáticamente.'); }
  });
  $('startCheckout').addEventListener('click', async () => {
    if (checkoutPending || !cartCount() || !validateWholesaleCart()) return;
    const customerName = validateCheckoutName();
    if (!customerName) return;
    checkoutPending = true;
    $('startCheckout').disabled = true;
    setMessage('checkoutNote','Preparando el pedido…',0);
    let whatsappWindow = null;
    // Window restrictions must not prevent creating the order or its manual link.
    try {
      whatsappWindow = window.open('about:blank', '_blank');
      if (whatsappWindow) whatsappWindow.opener = null;
    } catch { /* The order can still be opened from the confirmation link. */ }
    try {
      const result = await api('/api/orders/whatsapp', { method:'POST', body:JSON.stringify({ customerName, items:Object.entries(cart).map(([id,qty]) => ({ id, qty })) }) });
      setMessage('checkoutNote',`Solicitud ${result.order.code} creada. `,0);
      const link = document.createElement('a');
      link.href = result.whatsappUrl;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'Abrir WhatsApp en otra pestaña ↗';
      $('checkoutNote').append(link);
      // Keep a manual link if the browser blocks the tab or the customer closes it.
      try {
        if (whatsappWindow && !whatsappWindow.closed) whatsappWindow.location.replace(result.whatsappUrl);
      } catch { /* Keep the saved order and manual link if navigation is blocked. */ }
    } catch (error) {
      try { if (whatsappWindow && !whatsappWindow.closed) whatsappWindow.close(); } catch {}
      setMessage('checkoutNote', error.message, 5000);
    }
    finally { checkoutPending = false; $('startCheckout').disabled = !cartCount(); }
  });

  // Cuenta y navegación
  $('accountButton').addEventListener('click', (event) => {
    event.stopPropagation();
    if (!session) return openPanel('authModal');
    $('accountMenu').hidden = !$('accountMenu').hidden;
    $('accountButton').setAttribute('aria-expanded', String(!$('accountMenu').hidden));
  });
  $('accountMenu').addEventListener('click', (event) => event.stopPropagation());
  $('logoutButton').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method:'POST', body:'{}' });
      session = null; cart = {}; saveCart(); renderSession(); closePanels(); await refreshStore();
    } catch (error) { window.alert(error.message); }
  });
  $('adminPanelButton').addEventListener('click', async () => {
    $('accountMenu').hidden = true;
    try { await openAdmin(); } catch (error) { window.alert(error.message); }
  });

  function closeMobileMenu() { $('mobileMenu').hidden = true; $('menuToggle').setAttribute('aria-expanded','false'); $('menuToggle').classList.remove('open'); }
  $('menuToggle').addEventListener('click', (event) => { event.stopPropagation(); const menu=$('mobileMenu'); menu.hidden=!menu.hidden; $('menuToggle').setAttribute('aria-expanded',String(!menu.hidden)); $('menuToggle').classList.toggle('open',!menu.hidden); });
  $('mobileMenu').addEventListener('click', (event) => { event.stopPropagation(); if (event.target.closest('a')) closeMobileMenu(); });
  $('mobileWholesaleButton').addEventListener('click', () => { closeMobileMenu(); openPanel('wholesaleModal'); });
  document.addEventListener('click', () => { closeMobileMenu(); if (session) { $('accountMenu').hidden = true; $('accountButton').setAttribute('aria-expanded','false'); } });

  $('openRegister').addEventListener('click', () => openPanel('registerModal'));
  $('backToLoginFromRegister').addEventListener('click', () => openPanel('authModal'));
  $('wholesaleSwitch').addEventListener('click', () => openPanel('wholesaleModal'));
  $('backRegular').addEventListener('click', () => openPanel('authModal'));

  onSubmit('loginForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form);
    try {
      const data=await api('/api/auth/login',{method:'POST',body:JSON.stringify({email:fd.get('email'),password:fd.get('password')})});
      session=data.user; form.reset(); closePanels(); await refreshStore();
    } catch(error){ setMessage('loginMessage',error.message,5000); }
  });
  onSubmit('registerForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form);
    try {
      const data=await api('/api/auth/register',{method:'POST',body:JSON.stringify(Object.fromEntries(fd.entries()))});
      session=data.user; form.reset(); closePanels(); await refreshStore();
    } catch(error){ setMessage('registerMessage',error.message,5000); }
  });
  onSubmit('wholesaleLoginForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form);
    try {
      const data=await api('/api/auth/wholesale-login',{method:'POST',body:JSON.stringify({dni:fd.get('dni'),password:fd.get('password')})});
      session=data.user; form.reset(); closePanels(); cart={}; saveCart(); await refreshStore();
    } catch(error){ setMessage('wholesaleMessage',error.message,5000); }
  });

  // Recuperación
  document.querySelectorAll('[data-forgot]').forEach((button) => button.addEventListener('click', () => openRecovery(button.dataset.forgot)));
  function openRecovery(mode='regular') {
    recoveryMode=mode;
    $('recoveryRequestForm').reset(); $('recoveryVerifyForm').reset();
    setMessage('recoveryRequestMessage',''); setMessage('recoveryVerifyMessage','');
    recoveryEmail=''; $('recoveryRequestForm').hidden=false; $('recoveryVerifyForm').hidden=true; $('recoverySuccess').hidden=true; $('recoveryDemoCode').hidden=true;
    $('recoveryTitle').textContent = mode==='wholesale' ? 'Recuperá tu acceso mayorista' : 'Restablecé tu contraseña';
    $('recoveryIntro').textContent = mode==='wholesale' ? 'Usá el correo asociado a tu cuenta mayorista. El acceso seguirá siendo con DNI y contraseña.' : 'Ingresá el correo asociado a tu cuenta. Te enviaremos un código de verificación.';
    openPanel('recoveryModal');
  }
  $('recoveryBackLogin').addEventListener('click', () => openPanel(recoveryMode==='wholesale' ? 'wholesaleModal' : 'authModal'));
  $('recoveryGoLogin').addEventListener('click', () => openPanel(recoveryMode==='wholesale' ? 'wholesaleModal' : 'authModal'));
  onSubmit('recoveryRequestForm', async (event) => {
    event.preventDefault(); recoveryEmail=String(new FormData(event.currentTarget).get('email')||'').trim();
    try {
      const data=await api('/api/auth/recovery/request',{method:'POST',body:JSON.stringify({email:recoveryEmail})});
      setMessage('recoveryRequestMessage',data.message||'Código enviado.',4000); $('recoveryRequestForm').hidden=true; $('recoveryVerifyForm').hidden=false;
    } catch(error){ setMessage('recoveryRequestMessage',error.message,5000); }
  });
  $('resendRecovery').addEventListener('click', async () => {
    if (!recoveryEmail) return;
    try { await api('/api/auth/recovery/request',{method:'POST',body:JSON.stringify({email:recoveryEmail})}); setMessage('recoveryVerifyMessage','Código reenviado.',3000); }
    catch(error){ setMessage('recoveryVerifyMessage',error.message,5000); }
  });
  onSubmit('recoveryVerifyForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form); const password=String(fd.get('password')||''); const confirmPassword=String(fd.get('confirmPassword')||'');
    if (password!==confirmPassword) return setMessage('recoveryVerifyMessage','Las contraseñas no coinciden.',4000);
    try { await api('/api/auth/recovery/verify',{method:'POST',body:JSON.stringify({email:recoveryEmail,code:fd.get('code'),password})}); form.hidden=true; $('recoverySuccess').hidden=false; }
    catch(error){ setMessage('recoveryVerifyMessage',error.message,5000); }
  });

  // Admin
  const adminSections = {
    dashboard:['Resumen del negocio','Accesos rápidos y estado general de la tienda.'],
    products:['Productos','Cargá, buscá y actualizá productos.'],
    categories:['Categorías','Organizá el catálogo por rubros.'],
    wholesalers:['Mayoristas','Creá y administrá accesos mayoristas.'],
    orders:['Solicitudes','Revisá y seguí los pedidos preparados para WhatsApp.']
  };
  async function openAdmin() {
    if (!isAdmin()) return;
    openPanel('adminModal');
    await showAdminTab('dashboard');
  }
  function showAdminTab(name) {
    activeAdminTab = name;
    if (name in adminLimits) adminLimits[name] = 30;
    document.querySelectorAll('[data-admin-tab]').forEach((b)=>b.classList.toggle('active',b.dataset.adminTab===name));
    ['Dashboard','Products','Categories','Wholesalers','Orders'].forEach((suffix)=>{ $('admin'+suffix).hidden = suffix.toLowerCase()!==name; });
    $('adminSectionTitle').textContent=adminSections[name][0]; $('adminSectionText').textContent=adminSections[name][1];
    return refreshAdmin(name).catch(error => setMessage('adminLoadMessage', error.message, 0));
  }
  document.querySelectorAll('[data-admin-tab]').forEach((button)=>button.addEventListener('click',()=>showAdminTab(button.dataset.adminTab)));
  document.querySelectorAll('[data-admin-go]').forEach((button)=>button.addEventListener('click',()=>showAdminTab(button.dataset.adminGo)));
  $('openCategoryCreator')?.addEventListener('click', () => {
    showAdminTab('categories');
    setTimeout(() => $('newCategoryName')?.focus(), 0);
  });

  async function refreshAdmin(section = activeAdminTab) {
    if (!isAdmin()) return;
    const requestId = ++adminRequestId;
    setMessage('adminLoadMessage', 'Actualizando…', 0);
    const endpoints = {
      dashboard: ['dashboard', 'settings'], products: ['products', 'categories'],
      categories: ['categories'], wholesalers: ['wholesalers'], orders: ['orders']
    };
    const orderParams = new URLSearchParams();
    if (orderSearch) orderParams.set('q', orderSearch);
    if (orderStatusFilter !== 'all') orderParams.set('status', orderStatusFilter);
    const suffix = section === 'orders' && orderParams.size ? `?${orderParams}` : '';
    const data = await Promise.all(endpoints[section].map(endpoint => api(`/api/admin/${endpoint}${suffix}`)));
    if (requestId !== adminRequestId || !isAdmin()) return;
    if (section === 'dashboard') {
      const [dash, settings] = data;
      $('statProducts').textContent=dash.products; $('statCategories').textContent=dash.categories; $('statWholesalers').textContent=dash.wholesalers; $('statStock').textContent=dash.stock; $('statLowStock').textContent=dash.lowStock; $('statOrders').textContent=dash.pending;
      $('ownerWhatsappInput').value=settings.whatsapp||'';
    } else if (section === 'products') {
      [adminProducts, adminCategories] = data;
      renderAdminProductList(); fillCategorySelect();
    } else if (section === 'categories') {
      [adminCategories] = data; renderAdminCategories();
    } else if (section === 'wholesalers') {
      [adminWholesalers] = data; renderAdminWholesalers();
    } else if (section === 'orders') {
      [adminOrders] = data; renderAdminOrders();
    }
    setMessage('adminLoadMessage', '');
  }
  function fillCategorySelect() {
    const selected = $('productCategorySelect').value;
    $('productCategorySelect').innerHTML=adminCategories.map((c)=>`<option value="${safe(c.id)}">${safe(c.name)}</option>`).join('');
    $('productCategorySelect').disabled=!adminCategories.length;
    if (adminCategories.some(category => category.id === selected)) $('productCategorySelect').value = selected;
  }

  onSubmit('whatsappSettingsForm', async (event) => {
    event.preventDefault();
    try { await api('/api/admin/settings',{method:'PATCH',body:JSON.stringify({whatsapp:$('ownerWhatsappInput').value})}); setMessage('whatsappSettingsMessage','Guardado.'); await refreshStore(); }
    catch(error){ setMessage('whatsappSettingsMessage',error.message,5000); }
  });
  $('backupExport').addEventListener('click', () => { window.location.href='/api/admin/backup'; setMessage('backupMessage','Generando respaldo…'); });

  $('pickProductImage').addEventListener('click', ()=>$('productImageInput').click());
  let editingPhoto = false;
  async function selectPhoto(input) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || editingPhoto) return;
    editingPhoto = true;
    try {
      const { editPhoto } = await import('/cutout/editor.js');
      return await editPhoto(file);
    } catch (error) {
      console.warn(error);
      window.alert('No se pudo abrir el editor de fotos. Recargá la página y volvé a intentarlo.');
    } finally { editingPhoto = false; }
  }
  $('productImageInput').addEventListener('change',async (event)=>{
    const file = await selectPhoto(event.target);
    if (!file) return;
    if (productPreviewUrl) URL.revokeObjectURL(productPreviewUrl);
    selectedProductImage = file;
    productPreviewUrl=URL.createObjectURL(file); $('productImagePreview').innerHTML=`<img src="${productPreviewUrl}" alt="Vista previa"><small>${safe(file.name)}</small>`;
  });
  onSubmit('createProductForm', async (event) => {
    if (editingPhoto) return;
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form);
    fd.set('categoryId',fd.get('category')); fd.delete('category'); if (selectedProductImage) fd.set('image',selectedProductImage);
    $('pickProductImage').disabled = true;
    try {
      await api('/api/admin/products',{method:'POST',body:fd});
      if (productPreviewUrl) URL.revokeObjectURL(productPreviewUrl);
      productPreviewUrl = null;
      form.reset(); selectedProductImage=null; $('productImagePreview').innerHTML='<b>＋</b><small>Agregar imagen</small>'; setMessage('productCreateMessage','Producto guardado.'); await Promise.all([refreshAdmin(),refreshStore()]);
    } catch(error){ setMessage('productCreateMessage',error.message,5000); }
    finally { $('pickProductImage').disabled = false; }
  });

  const renderAdminSearch = debounce(() => { adminLimits.products = 30; renderAdminProductList(); });
  $('adminProductSearch').addEventListener('input',(event)=>{adminProductSearch=event.target.value;renderAdminSearch();});
  $('adminStockFilter').addEventListener('change',(event)=>{adminStockFilter=event.target.value;adminLimits.products=30;renderAdminProductList();});
  function renderAdminProductList() {
    const q=adminProductSearch.trim().toLowerCase();
    const filtered=adminProducts.filter((p)=>{
      const matches=!q||`${p.name} ${p.detail} ${p.category}`.toLowerCase().includes(q);
      const stock=Number(p.stock)||0;
      return matches && (adminStockFilter==='all'||(adminStockFilter==='low'&&stock<=5&&stock>0)||(adminStockFilter==='out'&&stock===0));
    });
    $('loadMoreAdminProducts').hidden = filtered.length <= adminLimits.products;
    $('adminProductList').innerHTML=filtered.slice(0,adminLimits.products).map((p)=>`<div class="admin-product-card" data-admin-product="${safe(p.id)}">
      <div class="admin-product-photo"><img src="${safe(p.image||'/img/logo-ayacucho.png')}" alt="${safe(p.name)}" loading="lazy" decoding="async"><label class="mini-image-upload" title="JPG, PNG o WebP de hasta 5 MB. Quitamos el fondo automáticamente.">Cambiar foto<input type="file" accept="image/jpeg,image/png,image/webp" data-product-image="${safe(p.id)}" hidden></label></div>
      <div class="admin-product-main"><div class="admin-product-title"><div><strong>${safe(p.name)}</strong><small>${safe(p.detail||'')}</small></div><button class="icon-danger" data-delete-product="${safe(p.id)}" type="button" aria-label="Eliminar producto" title="Eliminar">${buttonIcons.close}</button></div>
        <div class="admin-product-fields admin-product-fields-5">
          <label>Categoría<select data-product-field="categoryId" data-id="${safe(p.id)}">${adminCategories.map((c)=>`<option value="${safe(c.id)}" ${String(c.id)===String(p.categoryId)?'selected':''}>${safe(c.name)}</option>`).join('')}</select></label>
          <label>Minorista<input type="number" min="0" value="${p.price}" data-product-field="price" data-id="${safe(p.id)}"></label>
          <label>Mayorista<input type="number" min="0" value="${p.wholesalePrice}" data-product-field="wholesalePrice" data-id="${safe(p.id)}"></label>
          <label>Mínimo<input type="number" min="1" value="${p.wholesaleMin}" data-product-field="wholesaleMin" data-id="${safe(p.id)}"></label>
          <label>Stock<input type="number" min="0" value="${p.stock}" data-product-field="stock" data-id="${safe(p.id)}"></label>
          <label>Nombre<input value="${safe(p.name)}" data-product-field="name" data-id="${safe(p.id)}"></label>
          <label>Descripción<input value="${safe(p.detail||'')}" data-product-field="detail" data-id="${safe(p.id)}"></label>
          <label>Etiqueta<input value="${safe(p.badge||'')}" data-product-field="badge" data-id="${safe(p.id)}"></label>
        </div></div></div>`).join('') || '<div class="admin-empty"><strong>No encontramos productos</strong><span>Probá con otro filtro.</span></div>';
  }
  $('adminProductList').addEventListener('change', async (event) => {
    const imageInput=event.target.closest('[data-product-image]');
    if (imageInput?.files?.[0]) {
      const file = await selectPhoto(imageInput);
      if (!file) return;
      const fd=new FormData(); fd.set('image',file);
      imageInput.disabled = true;
      try { await api(`/api/admin/products/${imageInput.dataset.productImage}`,{method:'PATCH',body:fd}); await Promise.all([refreshAdmin(),refreshStore()]); }
      catch(error){ window.alert(error.message); }
      finally { imageInput.disabled = false; }
      return;
    }
    const input=event.target.closest('[data-product-field]'); if (!input) return;
    const field=input.dataset.productField; let value=input.value;
    if (['price','wholesalePrice','wholesaleMin','stock','categoryId'].includes(field)) value=Number(value);
    try { await api(`/api/admin/products/${input.dataset.id}`,{method:'PATCH',body:JSON.stringify({[field]:value})}); await Promise.all([refreshAdmin(),refreshStore()]); }
    catch(error){ window.alert(error.message); await refreshAdmin(); }
  });
  $('adminProductList').addEventListener('click', async (event) => {
    const button=event.target.closest('[data-delete-product]'); if (!button) return;
    const p=adminProducts.find((x)=>x.id===button.dataset.deleteProduct);
    if (!(await askConfirmation({eyebrow:'ELIMINAR PRODUCTO',title:`¿Eliminar ${p?.name||'este producto'}?`,text:'Dejará de mostrarse en el catálogo. Las solicitudes anteriores se conservan.',confirmLabel:'Sí, eliminar',icon:'✕',tone:'danger'}))) return;
    try { await api(`/api/admin/products/${button.dataset.deleteProduct}`,{method:'DELETE'}); delete cart[button.dataset.deleteProduct]; saveCart(); await Promise.all([refreshAdmin(),refreshStore()]); }
    catch(error){ window.alert(error.message); }
  });

  onSubmit('createCategoryForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget;
    try {
      const createdName = $('newCategoryName').value.trim();
      await api('/api/admin/categories',{method:'POST',body:JSON.stringify({name:createdName})});
      form.reset();
      setMessage('categoryCreateMessage',`Categoría “${createdName}” creada correctamente.`);
      await Promise.all([refreshAdmin(),refreshStore()]);
    }
    catch(error){ setMessage('categoryCreateMessage',error.message,5000); }
  });
  function renderAdminCategories() {
    $('categoryList').innerHTML=adminCategories.map((c)=>`<div class="category-admin-row"><div class="category-admin-main"><span class="category-icon">◫</span><div><strong>${safe(c.name)}</strong><small>${c.productCount} ${c.productCount===1?'producto':'productos'}</small></div></div><label class="category-rename">Nombre<input value="${safe(c.name)}" data-category-name="${safe(c.id)}"></label><button class="secondary-button compact" data-save-category="${safe(c.id)}" type="button">Guardar</button><button class="icon-danger category-delete" data-delete-category="${safe(c.id)}" type="button" aria-label="Eliminar categoría">${buttonIcons.close}</button></div>`).join('')||'<div class="admin-empty"><strong>No hay categorías</strong><span>Creá una para cargar productos.</span></div>';
  }
  $('categoryList').addEventListener('click', async (event) => {
    const save=event.target.closest('[data-save-category]');
    if (save) {
      const input=$('categoryList').querySelector(`[data-category-name="${CSS.escape(save.dataset.saveCategory)}"]`);
      try { await api(`/api/admin/categories/${save.dataset.saveCategory}`,{method:'PATCH',body:JSON.stringify({name:input.value})}); await Promise.all([refreshAdmin(),refreshStore()]); }
      catch(error){ window.alert(error.message); }
      return;
    }
    const del=event.target.closest('[data-delete-category]'); if (!del) return;
    const c=adminCategories.find((x)=>x.id===del.dataset.deleteCategory);
    if (!(await askConfirmation({eyebrow:'ELIMINAR CATEGORÍA',title:`¿Eliminar ${c?.name||'esta categoría'}?`,text:'Solo se puede borrar si no tiene productos asignados.',confirmLabel:'Sí, eliminar',icon:'◫',tone:'danger'}))) return;
    try { await api(`/api/admin/categories/${del.dataset.deleteCategory}`,{method:'DELETE'}); await Promise.all([refreshAdmin(),refreshStore()]); }
    catch(error){ window.alert(error.message); }
  });

  onSubmit('createWholesaleForm', async (event) => {
    event.preventDefault(); const form=event.currentTarget; const fd=new FormData(form);
    try { await api('/api/admin/wholesalers',{method:'POST',body:JSON.stringify(Object.fromEntries(fd.entries()))}); form.reset(); await refreshAdmin(); }
    catch(error){ window.alert(error.message); }
  });
  function renderAdminWholesalers() {
    $('loadMoreWholesalers').hidden = adminWholesalers.length <= adminLimits.wholesalers;
    $('wholesaleList').innerHTML=adminWholesalers.slice(0,adminLimits.wholesalers).map((u)=>`<div class="admin-row wholesale-user-row"><div class="admin-user-main"><span class="admin-avatar">${safe((u.name||'M').charAt(0).toUpperCase())}</span><div><strong>${safe(u.name)}</strong><small>DNI ${safe(u.dni)} · ${safe(u.phone||'Sin teléfono')}</small></div></div><label class="admin-email">Correo de recuperación<input type="email" value="${safe(u.email||'')}" data-user-email="${safe(u.id)}"></label><span class="status ${u.active?'':'off'}">${u.active?'Activo':'Inactivo'}</span><button class="secondary-button compact" data-toggle-user="${safe(u.id)}" type="button">${u.active?'Desactivar':'Activar'}</button></div>`).join('')||'<div class="admin-empty"><strong>No hay mayoristas</strong><span>Usá el formulario para crear la primera cuenta.</span></div>';
  }
  $('wholesaleList').addEventListener('change', async (event) => {
    const input=event.target.closest('[data-user-email]'); if (!input) return;
    try { await api(`/api/admin/wholesalers/${input.dataset.userEmail}`,{method:'PATCH',body:JSON.stringify({email:input.value})}); }
    catch(error){ window.alert(error.message); await refreshAdmin(); }
  });
  $('wholesaleList').addEventListener('click', async (event) => {
    const button=event.target.closest('[data-toggle-user]'); if (!button) return;
    const user=adminWholesalers.find((u)=>u.id===button.dataset.toggleUser); if (!user) return;
    try { await api(`/api/admin/wholesalers/${user.id}`,{method:'PATCH',body:JSON.stringify({active:!user.active})}); await refreshAdmin(); }
    catch(error){ window.alert(error.message); }
  });

  function reloadOrders() {
    if (activeAdminTab !== 'orders') return;
    adminLimits.orders = 30;
    refreshAdmin('orders').catch(error => setMessage('adminLoadMessage', error.message, 5000));
  }
  const searchOrders = debounce(reloadOrders, 200);
  $('orderSearch').addEventListener('input', event => { orderSearch = event.target.value.trim(); searchOrders(); });
  $('orderStatusFilter').addEventListener('change',(event)=>{orderStatusFilter=event.target.value;adminLimits.orders=30;renderAdminOrders();reloadOrders();});
  function visibleOrders(){return orderStatusFilter==='all'?adminOrders:adminOrders.filter((o)=>o.status===orderStatusFilter);}
  function renderAdminOrders() {
    const orders = visibleOrders();
    $('loadMoreOrders').hidden = orders.length <= adminLimits.orders;
    $('orderList').innerHTML=orders.slice(0,adminLimits.orders).map((o)=>{
      const busy = pendingOrderUpdates.has(o.id);
      return `<div class="order-row" data-order-id="${safe(o.id)}" data-status="${safe(o.status)}">
        <div class="order-summary"><strong>${safe(o.code)}</strong><small>${orderDateFormatter.format(new Date(o.date))} · ${safe(o.customer?.name||'Cliente')}</small><span class="order-role">${safe(o.role==='wholesale'?'Mayorista':o.role==='superadmin'?'Dueño':o.role==='retail'?'Particular':'Sin cuenta')}</span></div>
        <div class="order-row-actions"><strong class="order-row-total">${money(o.total)}</strong>
          <label class="order-status-label"><span>Estado</span><select data-order-status="${safe(o.id)}" ${busy?'disabled':''}>${orderStatuses.map((s)=>`<option ${o.status===s?'selected':''}>${s}</option>`).join('')}</select></label>
          ${o.status==='Cancelado'?'':`<button class="order-paid-button" data-mark-paid="${safe(o.id)}" type="button" ${busy||o.status==='Pagado'?'disabled':''}>${busy?'Guardando…':o.status==='Pagado'?'✓ Pagado':'Marcar como pagado'}</button>`}
          <button class="secondary-button compact" data-order-detail="${safe(o.id)}" type="button">Ver detalle</button><button class="icon-danger" data-delete-order="${safe(o.id)}" type="button" aria-label="Eliminar solicitud" ${busy?'disabled':''}>${buttonIcons.close}</button>
        </div></div>`;
    }).join('')||'<div class="admin-empty"><strong>No encontramos pedidos</strong><span>Probá con otro nombre, código o estado.</span></div>';
  }
  $('loadMoreAdminProducts').addEventListener('click', () => { adminLimits.products += 30; renderAdminProductList(); });
  $('loadMoreWholesalers').addEventListener('click', () => { adminLimits.wholesalers += 30; renderAdminWholesalers(); });
  $('loadMoreOrders').addEventListener('click', () => { adminLimits.orders += 30; renderAdminOrders(); });
  async function changeOrderStatus(id, status) {
    const order = adminOrders.find(o => o.id === id);
    if (!isAdmin() || !order || pendingOrderUpdates.has(id) || order.status === status) return;
    pendingOrderUpdates.add(id);
    renderAdminOrders();
    if (activeOrderId === id) $('markOrderPaid').disabled = true;
    try {
      await api(`/api/admin/orders/${id}/status`, {method:'PATCH',body:JSON.stringify({status})});
      order.status = status;
      adminOrders.forEach(current => { if (current.id === id) current.status = status; });
      const message = status === 'Pagado' ? `Pedido ${order.code} marcado como pagado.` : 'Estado del pedido actualizado.';
      setMessage('adminLoadMessage', message, 4000);
      if (activeOrderId === id) setMessage('orderDetailMessage', message, 4000);
    } catch (error) {
      setMessage('adminLoadMessage', error.message, 5000);
      if (activeOrderId === id) setMessage('orderDetailMessage', error.message, 5000);
    } finally {
      pendingOrderUpdates.delete(id);
      renderAdminOrders();
      if (activeOrderId === id && !$('orderDetailModal').hidden) renderOrderDetail(order);
    }
  }
  $('markOrderPaid').addEventListener('click', () => changeOrderStatus(activeOrderId, 'Pagado'));
  $('orderList').addEventListener('change', (event) => {
    const select=event.target.closest('[data-order-status]'); if (!select) return;
    changeOrderStatus(select.dataset.orderStatus, select.value);
  });
  $('orderList').addEventListener('click', async (event) => {
    const paid = event.target.closest('[data-mark-paid]');
    if (paid) return changeOrderStatus(paid.dataset.markPaid, 'Pagado');
    const detail=event.target.closest('[data-order-detail]');
    if (detail) { const order=adminOrders.find((o)=>o.id===detail.dataset.orderDetail); if (order) { setMessage('orderDetailMessage',''); renderOrderDetail(order); openPanel('orderDetailModal','adminModal'); } return; }
    const del=event.target.closest('[data-delete-order]'); if (!del) return;
    const order=adminOrders.find((o)=>o.id===del.dataset.deleteOrder);
    if (!(await askConfirmation({eyebrow:'QUITAR SOLICITUD',title:'¿Eliminar esta solicitud?',text:`La solicitud ${order?.code||''} se quitará del historial. Esta acción no se puede deshacer.`,confirmLabel:'Sí, eliminar solicitud',icon:'✕',tone:'danger'}))) return;
    try { await api(`/api/admin/orders/${del.dataset.deleteOrder}`,{method:'DELETE'}); await refreshAdmin(); }
    catch(error){ window.alert(error.message); }
  });
  $('clearClosedOrders').addEventListener('click', async () => {
    const closed=adminOrders.filter((o)=>['Confirmado','Cancelado'].includes(o.status));
    if (!closed.length) return window.alert('No hay solicitudes confirmadas o canceladas para limpiar.');
    if (!(await askConfirmation({eyebrow:'LIMPIAR HISTORIAL',title:'¿Eliminar solicitudes cerradas?',text:`Se eliminarán ${closed.length} solicitudes confirmadas o canceladas.`,confirmLabel:'Sí, limpiar',icon:'✕',tone:'danger'}))) return;
    try { await api('/api/admin/orders/closed/all',{method:'DELETE'}); await refreshAdmin(); }
    catch(error){ window.alert(error.message); }
  });
  function renderOrderDetail(order) {
    activeOrderId = order.id;
    $('orderDetailTitle').textContent=order.code;
    $('orderDetailMeta').innerHTML=`<span>${orderDateFormatter.format(new Date(order.date))}</span><span class="order-status-badge" data-status="${safe(order.status)}">${safe(order.status)}</span>`;
    $('orderDetailBody').innerHTML=`
      <section class="order-detail-card" aria-labelledby="orderCustomerTitle">
        <h3 id="orderCustomerTitle">Datos del cliente</h3>
        <dl class="order-detail-customer">
          <div class="order-customer-name"><dt>Nombre</dt><dd>${safe(order.customer?.name||'Cliente')}</dd></div>
          <div><dt>Correo electrónico</dt><dd>${safe(order.customer?.email||'No informado')}</dd></div>
          <div><dt>Teléfono</dt><dd>${safe(order.customer?.phone||'No informado')}</dd></div>
        </dl>
      </section>
      <section class="order-detail-card" aria-labelledby="orderProductsTitle">
        <h3 id="orderProductsTitle">Productos del pedido</h3>
        <ul class="order-detail-items">${(order.items||[]).map((i)=>`<li><div><strong>${safe(i.name)}</strong><span>${safe(i.qty)} ${Number(i.qty)===1?'unidad':'unidades'} × ${money(i.unitPrice ?? Number(i.subtotal)/Math.max(1,Number(i.qty)||1))}</span></div><strong>${money(i.subtotal)}</strong></li>`).join('')}</ul>
      </section>
      <div class="order-detail-total"><span>Total del pedido</span><strong>${money(order.total)}</strong></div>`;
    $('markOrderPaid').hidden = ['Pagado','Cancelado'].includes(order.status);
    $('markOrderPaid').disabled = pendingOrderUpdates.has(order.id);
  }

  refreshStore().catch((error) => {
    // A healthy catalog already includes contact details. Fetch separately only
    // when it fails, so the floating button still works during a DB outage.
    api('/api/contact').then(contact => { if (!meta) configureWhatsapp(contact.whatsapp); }).catch(() => {});
    console.error(error);
    $('productGrid').innerHTML='<div class="admin-empty"><strong>No pudimos cargar la tienda</strong><span>Revisá la conexión con el servidor y la base de datos.</span></div>';
  });
})();
