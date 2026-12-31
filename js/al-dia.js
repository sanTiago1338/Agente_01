// ============================================================
// TIAGO STORE · Las pestañas abiertas se ponen al día solas
// ============================================================
// Una pestaña que queda abierta sigue mostrando la versión con la que se
// abrió: un cliente podía estar días con la de antes, y el panel también.
//
// CUÁNDO MIRA
//   · Al volver a la pestaña, o a la app del celular.
//   · Si quedó a la vista, cada 10 minutos.
//   Nunca más de una vez por minuto, y si no hay nada nuevo no pesa nada:
//   el servidor contesta "sigue igual".
//
// CÓMO SABE QUE HAY ALGO NUEVO
//   Pide la misma página y mira el número de este archivo
//   (js/al-dia.js?v=...), que cambia con cada publicación. No hay nada que
//   anotar a mano: lo pone el paso de siempre (nueva-version.ps1).
//
// QUÉ HACE
//   1. Baja todo lo nuevo sin que se note. Si algo no baja, sigue la que
//      está y prueba otra vez más tarde.
//   2. Si no interrumpe, recarga sola y vuelve a la misma pantalla: la
//      ventana abierta (un plan, el carrito), la página, la categoría y la
//      búsqueda (js/tienda.js); en el panel, la misma sección.
//   3. Si la persona está en medio de algo (pagando, escribiendo, con una
//      ventana abierta, o ya tocó la pantalla), NO recarga: sale un aviso
//      chico arriba, con el botón "Actualizar", y decide ella.
//
// NO PUEDE QUEDAR RECARGANDO SIN PARAR
//   Por cada versión nueva recarga sola una vez por pestaña, y lo anota
//   antes. Si con esa no alcanzó, o no lo puede anotar, queda el aviso.
//
// La página de pago (pagar-qr.html) no lo carga, a propósito: al que está
// pagando y vuelve de la app del banco no se lo toca.
//
// PARA LAS PÁGINAS
//   window.tiagoOcupado.push(fn)  fn() dice true si ahora no conviene
//   'al-dia-antes' (document)     sale justo antes de recargar, para
//                                 guardar lo que después se repone
//   data-se-repone (un campo)     la página lo repone: lo escrito ahí no
//                                 cuenta como "está en medio de algo"
// ============================================================
(function () {
  'use strict';

  var yo  = document.currentScript;
  var MIA = yo && (yo.src.match(/[?&]v=(\d{14})/) || [])[1];
  // Sin número no hay con qué comparar; y un navegador muy viejo, como siempre
  if (!MIA || !window.fetch || !window.Promise || !window.URL) return;

  var PANEL  = yo.hasAttribute('data-panel');
  var MINUTO = 60000;
  var CADA   = 10 * MINUTO;    // con la pestaña a la vista
  var QUIETO = 3 * MINUTO;     // sin tocar nada: no hay nadie en medio de algo
  var RATO   = 30 * MINUTO;    // desde acá, un filtro o una búsqueda ya no cuentan
  var LLAVE  = 'tiago-al-dia'; // en sessionStorage: por cuál versión ya recargó
  var ALTURA = 'tiago-altura'; // en sessionStorage: por dónde iba la página

  var nueva   = null;          // la versión nueva, bajada y lista
  var mirando = false;
  var ultima  = Date.now();    // cuándo miró; recién abierta cuenta como mirada
  var vuelta  = 0;             // cuándo volvió a la pestaña
  var abrio   = Date.now();
  var toco    = abrio;         // el último toque, tecla o rueda
  var movio   = 0;             // el último movimiento del puntero
  var tocados = [];            // los campos donde escribió o eligió algo


  // ============================================================
  // 1. LO QUE GUARDA LA PESTAÑA
  // ============================================================
  function marca() { try { return sessionStorage.getItem(LLAVE); } catch (e) { return null; } }
  function marcar(v) {
    try { sessionStorage.setItem(LLAVE, v); return sessionStorage.getItem(LLAVE) === v; }
    catch (e) { return false; }
  }

  // Recién recargó y quedó al día: borrón, y en el panel lo dice
  var antes = marca();
  if (antes && antes <= MIA) {
    try { sessionStorage.removeItem(LLAVE); } catch (e) { /* nada */ }
    if (PANEL) {
      addEventListener('load', function () {
        setTimeout(function () { if (window.avisoAdmin) window.avisoAdmin('Panel actualizado a la versión nueva', 'ok'); }, 900);
      });
    }
  }

  // Y a la misma altura. Lo de la página (los planes, los pedidos, las
  // ventas) llega un momento después de abrir: se espera a que entre, salvo
  // que la persona ya la haya movido.
  function guardarAltura() {
    try { sessionStorage.setItem(ALTURA, JSON.stringify({ y: Math.round(scrollY), t: Date.now() })); } catch (e) { /* nada */ }
  }
  (function () {
    var a = null;
    try { a = JSON.parse(sessionStorage.getItem(ALTURA)); sessionStorage.removeItem(ALTURA); } catch (e) { /* nada */ }
    if (!a || !(a.y > 10) || !(abrio - a.t < MINUTO)) return;
    (function probar() {
      if (scrollY > 10 || toco > abrio) return;
      if (document.documentElement.scrollHeight - innerHeight >= a.y) scrollTo(0, a.y);
      else if (Date.now() - abrio < 6000) setTimeout(probar, 60);
    })();
  })();


  // ============================================================
  // 2. ¿ESTÁ EN MEDIO DE ALGO?
  // ============================================================
  ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(function (e) {
    addEventListener(e, function () { toco = Date.now(); }, { capture: true, passive: true });
  });
  addEventListener('pointermove', function () { movio = Date.now(); }, { capture: true, passive: true });

  ['input', 'change'].forEach(function (e) {
    document.addEventListener(e, function (ev) {
      var el = ev.target;
      if (el && el.matches && el.matches('input, textarea, select') && tocados.indexOf(el) < 0) tocados.push(el);
    }, true);
  });

  function seVe(el) { return el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'; }
  function alguno(cual, si) {
    var l = document.querySelectorAll(cual);
    for (var i = 0; i < l.length; i++) if (seVe(l[i]) && (!si || si(l[i]))) return true;
    return false;
  }

  // Un campo con algo suyo adentro. Escondido no cuenta (el formulario de
  // una ventana ya cerrada), salvo en la compra: el carrito y el pago son
  // dos pasos de la misma ventana, y el otro paso espera escondido.
  function conAlgo(el) {
    if (el.closest('[data-se-repone]') || !(seVe(el) || el.closest('.modal-overlay.open'))) return false;
    // Un filtro, un tilde o un buscador de hace rato: ya no está en eso.
    // Lo escrito, en cambio, se cuida siempre.
    if (Date.now() - toco > RATO && (el.tagName === 'SELECT' || /^(search|date|checkbox|radio)$/.test(el.type))) return false;
    if (el.type === 'checkbox' || el.type === 'radio') return el.checked !== el.defaultChecked;
    if (el.type === 'file') return !!(el.files && el.files.length);
    if (el.tagName === 'SELECT') {
      var suya = 0;
      for (var i = 0; i < el.options.length; i++) if (el.options[i].defaultSelected) suya = i;
      return el.selectedIndex !== suya;
    }
    return String(el.value).trim() !== '';
  }

  // Las ventanas de todas las páginas. Va aria-modal y no role="dialog":
  // ese también lo lleva el cartelito de "Instalar la app", que no es una.
  var VENTANAS = '.modal-overlay.open, .modal-overlay.show, .tu-fondo, [aria-modal="true"], dialog[open], ' +
                 '.zv-fondo.abierto, .jg-fondo.abierto, .st-fondo.abierto, .vt-fondo.abierto';

  function ocupado() {
    // Con una ventana abierta, no se toca. Salvo la grande de la tienda, que
    // vuelve sola a la misma pantalla (los planes, un plan, el carrito); la
    // de pagar, tampoco.
    var donde = (history.state && history.state.tienda) || '';
    if (alguno(VENTANAS, function (v) { return !(v.id === '8' && /^(planes|ficha|carrito)$/.test(donde)); })) return true;
    // Algo guardándose o subiendo: esos botones dicen "Guardando…"
    if (alguno('button:disabled', function (b) { return /…\s*$/.test(b.textContent); })) return true;
    tocados = tocados.filter(function (el) { return document.documentElement.contains(el); });
    if (tocados.some(conAlgo)) return true;
    return (window.tiagoOcupado || []).some(function (f) { try { return !!f(); } catch (e) { return false; } });
  }

  // Nadie está usando la página: recién volvió y no tocó nada (el puntero
  // que entra desde la barra de pestañas no cuenta), o hace rato que no
  function quieto() {
    var ya = Date.now();
    if (toco < vuelta && ya - vuelta < 10000) return true;
    return ya - Math.max(toco, movio, vuelta) >= QUIETO;
  }


  // ============================================================
  // 3. MIRAR Y BAJAR LO NUEVO
  // ============================================================
  // 'no-cache': pregunta si cambió, y si sigue igual usa la que ya tiene
  function bajar(url, cache) {
    var corte = window.AbortController ? new AbortController() : null;
    var reloj = setTimeout(function () { if (corte) corte.abort(); }, 20000);
    var listo = function () { clearTimeout(reloj); };
    var p = fetch(url, { cache: cache, credentials: 'same-origin', signal: corte ? corte.signal : undefined })
      .then(function (r) {
        if (!r.ok) throw new Error(r.status + ' ' + url);
        return r.text();
      });
    p.then(listo, listo);
    return p;
  }

  // Todo lo que carga la página nueva. Queda guardado en el navegador: al
  // recargar ya está, y casi no se ve el cambio.
  function bajarTodo(html) {
    var van = [], m, re = /(?:src|href)="([^"]+\.(?:js|css)\?v=\d{14})"/g;
    while ((m = re.exec(html))) van.push(bajar(new URL(m[1], location.href).href, 'default'));
    // Los módulos van sin número, y el navegador los reusa 10 minutos: se
    // piden de nuevo, así no se mezclan los de antes con la página nueva.
    // Si alguno ya no existe, no importa.
    var vistos = {};
    (performance.getEntriesByType ? performance.getEntriesByType('resource') : []).forEach(function (r) {
      var u = r.name.split('#')[0];
      if (!/\.js$/.test(u) || u.indexOf(location.origin + '/') !== 0 || vistos[u]) return;
      vistos[u] = true;
      van.push(bajar(u, 'no-cache').catch(function () { /* nada */ }));
    });
    return Promise.all(van);
  }

  function mirar() {
    if (mirando || document.hidden) return;
    if (nueva) { aplicar(); return; }
    if (Date.now() - ultima < MINUTO) return;
    mirando = true;
    ultima = Date.now();
    bajar(location.href.split('#')[0], 'no-cache').then(function (html) {
      var v = (html.match(/al-dia\.js\?v=(\d{14})/) || [])[1];
      if (!v || v <= MIA) return null;
      return bajarTodo(html).then(function () { nueva = v; aplicar(); });
    }).catch(function () { /* sin internet, o algo no bajó: la próxima */ })
      .then(function () { mirando = false; });
  }


  // ============================================================
  // 4. RECARGAR, O AVISAR
  // ============================================================
  function puedeSola() { return marca() !== nueva && quieto() && !ocupado(); }

  function aplicar() {
    if (document.hidden) return;            // se fue otra vez: cuando vuelva
    if (puedeSola()) recargar(false);
    else avisar();
  }

  function recargar(laPidio) {
    if (!marcar(nueva) && !laPidio) { avisar(); return; }
    guardarAltura();
    try { document.dispatchEvent(new CustomEvent('al-dia-antes')); } catch (e) { /* nada */ }
    location.reload();
  }

  // El aviso: css/vidrio.css (.al-dia). Con una ventana abierta no sale: al
  // que está comprando no se lo distrae, y se prueba de nuevo al minuto.
  var aviso = null, avisado = null, cerrado = null, reloj = null;
  var ICONO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
    'stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/>' +
    '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg>';

  function avisar() {
    if (aviso || cerrado === nueva || alguno(VENTANAS)) return;
    avisado = nueva;
    aviso = document.createElement('div');
    aviso.className = 'al-dia';
    aviso.setAttribute('role', 'status');
    aviso.innerHTML = '<span class="al-dia-ico">' + ICONO + '</span>' +
      '<span class="al-dia-txt"><b>Hay una versión nueva</b><small>Se actualiza en un segundo</small></span>' +
      '<button type="button" class="al-dia-si">Actualizar</button>' +
      '<button type="button" class="al-dia-no" aria-label="Ahora no">✕</button>';
    aviso.querySelector('.al-dia-si').addEventListener('click', function () { recargar(true); });
    aviso.querySelector('.al-dia-no').addEventListener('click', function () { cerrado = nueva; sacar(); });
    acomodar();
    document.body.appendChild(aviso);
    addEventListener('scroll', acomodar, { passive: true });
    addEventListener('resize', acomodar);
    aviso.getBoundingClientRect();          // que arranque de afuera y entre
    aviso.classList.add('visible');
    // En la tienda se va solo: no le tapa nada a nadie. En el panel queda.
    if (!PANEL) reloj = setTimeout(sacar, 20000);
  }

  // Justo debajo del menú de arriba, esté donde esté (y del cartel de
  // "Modo prueba", si lo hay)
  function acomodar() {
    if (!aviso) return;
    var abajo = 0;
    [document.querySelector(PANEL ? '.barra' : 'nav, header'), document.getElementById('modoPrueba')].forEach(function (x) {
      if (x) abajo = Math.max(abajo, x.getBoundingClientRect().bottom);
    });
    aviso.style.top = Math.round(Math.min(abajo + 8, 200)) + 'px';
  }

  function sacar() {
    if (!aviso) return;
    var a = aviso;
    aviso = null;
    clearTimeout(reloj);
    removeEventListener('scroll', acomodar);
    removeEventListener('resize', acomodar);
    a.classList.remove('visible');
    setTimeout(function () { a.remove(); }, 400);
  }


  // ============================================================
  // 5. CUÁNDO
  // ============================================================
  function volvio() { vuelta = Date.now(); mirar(); }

  document.addEventListener('visibilitychange', function () { if (!document.hidden) volvio(); });
  addEventListener('pageshow', function (e) { if (e.persisted) volvio(); });

  setInterval(function () {
    if (document.hidden) return;
    if (nueva) {
      if (puedeSola()) recargar(false);
      else if (avisado !== nueva) avisar();
    } else if (Date.now() - ultima >= CADA) mirar();
  }, MINUTO);

  // El navegador que se abre de nuevo trae sus pestañas de la memoria, sin
  // preguntar si cambiaron: puede ser la de hace días
  addEventListener('load', function () {
    var n = performance.getEntriesByType && performance.getEntriesByType('navigation')[0];
    if (!n || n.type === 'navigate' || n.transferSize !== 0) return;
    ultima = 0;
    setTimeout(volvio, 1200);
  });
})();
