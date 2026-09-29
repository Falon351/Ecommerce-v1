/* CONFIGURACIÓN GENERAL DE PAÑALES AYACUCHO.
   Editá este archivo para cambiar textos, contacto, categorías, productos y precios.
   wholesalePrice = precio para mayoristas.
   wholesaleMin = cantidad mínima del producto para aplicar compra mayorista. */
window.STORE = {
  name: 'Pañales Ayacucho',
  descriptor: 'pañales & cuidado',
  announcement: 'Todo para su cuidado, en un solo lugar',
  heroEyebrow: 'PAÑALES Y CUIDADO DEL BEBÉ',
  heroTitle: 'Suave para ellos.\nSimple para vos.',
  heroText: 'Pañales, toallitas y esenciales para acompañar cada etapa.',
  heroImage: './img/bebe.jpeg',
  currency: 'ARS',
  locale: 'es-AR',
  contact: { whatsapp: '', instagram: '', email: '' },
  // WhatsApp que recibirá los avisos de cada compra. Usá formato internacional, sin + ni espacios.
  // Ejemplo Argentina: 3493624XXXXXX
  orderNotifications: {
    whatsapp: '',
    publicBaseUrl: '',
    // Para aviso automático REAL por WhatsApp, configurá un backend propio aquí.
    // Debe aceptar POST JSON con { order, detailUrl, message }. No pongas tokens de Meta en el frontend.
    whatsappEndpoint: ''
  },
  deliveryText: 'Coordinamos envío o retiro al finalizar tu compra.',
  // Para envío REAL de códigos, apuntá esto a tu backend/API de correo.
  // Debe aceptar POST JSON: { to, name, code, store, expiresMinutes }.
  passwordRecoveryEndpoint: '',
  bank: {
    holder: 'Pañales Ayacucho',
    alias: 'PANALES.AYACUCHO',
    cbu: '0000000000000000000000'
  },
  colors: { primary: '#184f82', accent: '#d9efff', background: '#184f82' },
  categories: ['Todos', 'Pañales', 'Toallitas'],
  products: [
    { id:'p1', name:'Pañales suaves RN', detail:'Paquete x 36 · Recién nacido', category:'Pañales', price:12900, wholesalePrice:11200, wholesaleMin:4, stock:25, badge:'Más elegido', image:'./img/images.jpg', color:'#e7f3ff' },
    { id:'p2', name:'Pañales confort M', detail:'Paquete x 48 · Talle M', category:'Pañales', price:16900, wholesalePrice:14500, wholesaleMin:4, stock:20, badge:'', image:'./img/images (1).jpg', color:'#f6ecdf' },
    { id:'p3', name:'Pañales confort G', detail:'Paquete x 44 · Talle G', category:'Pañales', price:17900, wholesalePrice:15400, wholesaleMin:4, stock:18, badge:'', image:'./img/images (2).jpg', color:'#f9efcf' },
    { id:'p4', name:'Toallitas delicadas', detail:'Pack x 80 · Sin alcohol', category:'Toallitas', price:4900, wholesalePrice:3900, wholesaleMin:6, stock:40, badge:'', image:'./img/images2.jpg', color:'#e2f4f3' },
  ]
};
