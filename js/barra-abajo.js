// ============================================================
// TIAGO STORE · La barra de abajo (y lo que flota encima)
// ============================================================
// Una sola barra para todas las páginas:
//
//     Plataformas · Juegos · Carro · Perfil
//
// El historial de compras ya no tiene botón propio: está adentro del
// Perfil (perfil.html), con "Ver todo" a mis-compras.html.
// Antes estaba escrita a mano en index.html y en recarga-juegos.html, y
// no era igual (en Juegos iba Contacto en lugar de Carro); Planes,
// Contacto y Mis compras no tenían. Ahora se cambia acá y vale para
// todas. El estilo está en css/barra-abajo.css.
//
// CÓMO SE PONE
//   Con un <script> común, SIN defer, en el lugar del <body> donde va
//   la barra:
//
//     <script src="js/barra-abajo.js" data-activa="perfil"></script>
//
//   data-activa: plataformas | juegos | perfil. Sin él no se marca
//   ninguna (Planes y Contacto no tienen pestaña propia). Mis compras
//   marca Perfil: es su historial.
//
//   Va sin defer a propósito: la barra tiene que estar antes de que
//   arranquen wa-bubble.js, tenido.js, usuario.js, efectos.js y
//   pedido-pendiente.js, que la buscan al empezar.
//
// EN LA TIENDA Y EN LAS DEMÁS
//   En index.html, Plataformas y Carro hacen lo de siempre: goHome() y
//   openCart() de js/tienda.js. En las otras páginas llevan a la tienda;
//   Carro con #carro, que la tienda abre sola (js/tienda.js).
//   El número del Carro sale de lo guardado en este navegador (la misma
//   'zonavip_carrito' de js/tienda.js), así se ve en todas las páginas.
//   En la tienda, js/tienda.js lo corrige apenas llega el catálogo.
//
// LO QUE FLOTA (solo en el celular)
//   La burbuja de WhatsApp y el botón de Transparente o teñido flotan
//   encima de los productos. Al bajar por la página se corren a los
//   costados y al subir vuelven: así no tapan lo que el cliente está
//   mirando. Esto pone o saca html.flotantes-fuera; lo que se mueve está
//   en css/barra-abajo.css.
// ============================================================
(function () {
  'use strict';

  var yo = document.currentScript;
  var activa = ((yo && yo.getAttribute('data-activa')) || '').toLowerCase();
  var enTienda = activa === 'plataformas';
  var LLAVE_CARRITO = 'zonavip_carrito';   // la misma de js/tienda.js

  // Íconos de línea (y no emojis): toman el color de la pestaña, rosa en
  // la activa, y se ven iguales en cualquier celular.
  var ICONOS = {
    plataformas: '<svg viewBox="0 0 24 24"><path d="M3.5 10.5 12 3.5l8.5 7"/><path d="M5.5 9v10.5a1 1 0 0 0 1 1H10v-5.5h4v5.5h3.5a1 1 0 0 0 1-1V9"/></svg>',
    juegos:      '<svg viewBox="0 0 24 24"><rect x="2.5" y="7" width="19" height="11" rx="5.5"/><path d="M7.5 10.5v4M5.5 12.5h4"/><path d="M15.5 11.2h.01M17.8 13.8h.01" stroke-width="2.6"/></svg>',
    carro:       '<svg viewBox="0 0 24 24"><circle cx="9.5" cy="19.5" r="1.4"/><circle cx="17" cy="19.5" r="1.4"/><path d="M2.5 3.5h2.6l2.2 10.8a1.6 1.6 0 0 0 1.6 1.2h7.8a1.6 1.6 0 0 0 1.6-1.2l1.7-7H5.9"/></svg>',
    usuario:     '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20.5a8 8 0 0 1 16 0"/></svg>'
  };

  function icono(clave) {
    return '<span class="nav-icon" aria-hidden="true">' + ICONOS[clave] + '</span>';
  }

  // Un enlace a otra página, o la pestaña de la página en la que ya está
  function enlace(clave, texto, destino) {
    var es = activa === clave;
    return '<a class="nav-item' + (es ? ' active' : '') + '" href="' + destino + '"' +
           (es ? ' aria-current="page"' : '') + '>' + icono(clave) + texto + '</a>';
  }

  // Cuántas cosas hay en el carrito guardado (igual que js/tienda.js:
  // cada línea cuenta su cantidad, y una cantidad rara cuenta como 1)
  function enElCarrito() {
    try {
      var datos = JSON.parse(localStorage.getItem(LLAVE_CARRITO) || '[]');
      if (!Array.isArray(datos)) return 0;
      return datos.reduce(function (suma, item) {
        return suma + Math.max(1, Number(item && item.qty) || 1);
      }, 0);
    } catch (e) {
      return 0;
    }
  }

  var plataformas = enTienda
    ? '<button class="nav-item active" type="button" onclick="goHome()" aria-current="page">' +
        icono('plataformas') + 'Plataformas</button>'
    : enlace('plataformas', 'Plataformas', 'index.html');

  // El globito del Carro lleva id="7": es el que actualiza js/tienda.js
  var globo = '<div class="nav-cart-wrap">' + icono('carro') +
              '<span class="nav-cart-badge" id="7">' + enElCarrito() + '</span></div>';
  var carro = enTienda
    ? '<button class="nav-item" type="button" onclick="openCart()">' + globo + 'Carro</button>'
    : '<a class="nav-item" href="index.html#carro">' + globo + 'Carro</a>';

  // El perfil del cliente (perfil.html y js/usuario.js). El punto verde
  // dice que ya entró.
  var esPerfil = activa === 'perfil';
  var perfil = '<a class="nav-item' + (esPerfil ? ' active' : '') + '" href="perfil.html" data-usuario' +
               (esPerfil ? ' aria-current="page"' : '') + '>' + icono('usuario') +
               '<span class="usuario-punto" hidden></span>Perfil</a>';

  var html =
    '<nav class="bottom-nav" aria-label="Secciones">' +
      plataformas +
      enlace('juegos', 'Juegos', 'recarga-juegos.html') +
      carro +
      perfil +
    '</nav>';

  if (yo && yo.parentNode) yo.insertAdjacentHTML('beforebegin', html);
  else document.body.insertAdjacentHTML('beforeend', html);
  document.documentElement.classList.add('con-barra-abajo');

  // Fuera de la tienda, si el carrito cambia en otra pestaña, el número
  // también (en la tienda de eso se encarga js/tienda.js)
  if (!enTienda) {
    window.addEventListener('storage', function (e) {
      if (e.key !== LLAVE_CARRITO) return;
      var el = document.getElementById('7');
      if (el) el.textContent = enElCarrito();
    });
  }


  // ============================================================
  // LO QUE FLOTA: se corre al bajar, vuelve al subir
  // ============================================================
  // Solo en el celular (hasta 700 px, como el resto del sitio). Un poco
  // de margen para que un temblor del dedo no lo haga aparecer y
  // desaparecer. Arriba de todo y al llegar al final siempre se ve.
  var celular = window.matchMedia ? window.matchMedia('(max-width: 700px)') : null;
  var raiz = document.documentElement;
  var antes = window.pageYOffset || 0;
  var fuera = false;
  var MARGEN = 12;      // px que hay que mover para que cuente
  var ARRIBA = 160;     // hasta acá arriba, siempre a la vista

  function poner(valor) {
    if (valor === fuera) return;
    fuera = valor;
    raiz.classList.toggle('flotantes-fuera', valor);
  }

  function alMover() {
    var y = window.pageYOffset || 0;
    if (!celular || !celular.matches) { antes = y; poner(false); return; }
    var paso = y - antes;
    if (Math.abs(paso) < MARGEN) return;
    var alFinal = window.innerHeight + y >= raiz.scrollHeight - 80;
    poner(paso > 0 && y > ARRIBA && !alFinal);
    antes = y;
  }

  window.addEventListener('scroll', alMover, { passive: true });
})();
