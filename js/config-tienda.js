// ============================================================
// TIAGO STORE · Mi tienda: lo que se cambia desde el panel
// ============================================================
// El WhatsApp de la tienda, el grupo, la comunidad, el correo, el QR del
// banco, la barra de arriba, el cartel de agentes, los banners, el tema
// de temporada, el descuento combo y los montos de la billetera (panel →
// Mi tienda, supabase/38-mi-tienda.sql).
//
// CÓMO LLEGA
//   Va en el <head> de cada página, sin defer y antes que temporada.js:
//   lee la última configuración guardada en este navegador y la deja en
//   window.tiagoConfig al instante (así el tema y los textos salen bien
//   desde el primer cuadro). Después la pide a la base: si cambió, la
//   guarda, la vuelve a aplicar y avisa con el evento "config-tienda".
//
// LO QUE HACE EN LA PÁGINA
//   · Los enlaces de WhatsApp de la tienda (wa.me/59157707335…) pasan al
//     número que pusiste; los del grupo y la comunidad, a tus enlaces (sin
//     enlace, se esconden); el correo, al tuyo.
//   · La foto del QR del banco (Img/QR Bolivianos.jpg), a la que subiste.
//   · La barra de arriba (.banner-top) y el cartel de agentes
//     (.promo-banner), con tus textos.
//   El resto (banners, combo, billetera) lo leen las páginas que lo usan
//   desde window.tiagoConfig.
// ============================================================
(function () {
  'use strict';

  var LLAVE = 'tiago-config';
  // Lo que estaba escrito en las páginas (lo mismo que config_tienda_defecto)
  var VIEJO = {
    wa: '59157707335',
    grupo: 'https://chat.whatsapp.com/IeIoTUORughHVdRPwDahYl',
    comunidad: 'https://chat.whatsapp.com/CMFw2QKU8Pn4Tl2LFnG0uk',
    correo: 'alfredomendita1011@gmail.com',
    qr: 'Img/QR%20Bolivianos.jpg'
  };
  var REDES = ['facebook', 'instagram', 'tiktok'];
  var DEFECTO = {
    whatsapp: VIEJO.wa, grupo: VIEJO.grupo, comunidad: VIEJO.comunidad, correo: VIEJO.correo,
    facebook: '', instagram: '', tiktok: '',
    qr_bs: null,
    barra: 'TIAGO STORE · Entrega de 5 a 30 min · Precios en Bolivianos · Soporte 24/7',
    promo: { activo: true, titulo: 'SE BUSCAN AGENTES DISTRIBUIDORES',
             texto: 'Gana dinero revendiendo nuestros servicios. ¡Contáctanos!',
             boton: 'Más info', mensaje: 'Hola! Me interesa ser agente distribuidor' },
    tema: 'auto',
    combo: 4,
    billetera: { montos: [10, 20, 50, 100, 200], minimo: 10, maximo: 2000 },
    banners: null
  };

  function leerGuardada() {
    try {
      var c = JSON.parse(localStorage.getItem(LLAVE) || 'null');
      return c && typeof c === 'object' ? c : null;
    } catch (e) { return null; }
  }
  function mezclar(guardada) {
    var c = {}, k;
    for (k in DEFECTO) c[k] = DEFECTO[k];
    if (guardada) for (k in guardada) if (guardada[k] !== undefined) c[k] = guardada[k];
    if (!/^\d{10,15}$/.test(String(c.whatsapp || ''))) c.whatsapp = VIEJO.wa;
    return c;
  }

  var conf = mezclar(leerGuardada());
  window.tiagoConfig = conf;

  // Para el código de las páginas: el enlace de WhatsApp de la tienda y el QR
  window.waTienda = function (texto) {
    return 'https://wa.me/' + conf.whatsapp + (texto ? '?text=' + encodeURIComponent(texto) : '');
  };
  window.qrTienda = function () { return conf.qr_bs || VIEJO.qr; };

  // Un enlace que todavía tiene el número de antes, con el de ahora
  function conNumero(url) {
    return typeof url === 'string' && conf.whatsapp !== VIEJO.wa
      ? url.replace('wa.me/' + VIEJO.wa, 'wa.me/' + conf.whatsapp)
      : url;
  }
  window.conNumeroTienda = conNumero;

  // ---------- Lo que cambia en la página ----------
  // Mostrar o esconder: con style y no con hidden, porque el CSS de cada
  // botón (display: flex…) le gana al atributo hidden
  function mostrar(el, si) {
    if (!el) return;
    if (si) el.style.removeProperty('display'); else el.style.display = 'none';
  }
  function cadaUno(sel, fn) {
    var l = document.querySelectorAll(sel);
    for (var i = 0; i < l.length; i++) fn(l[i]);
  }

  // El número escrito como texto (Contacto, Planes, el pie del Inicio) y el
  // año del pie: se buscan una vez y se reescriben con lo de ahora
  var textos = null;
  function numeroLindo(wa) {
    var d = String(wa || '');
    return /^591\d{8}$/.test(d) ? '+591 ' + d.slice(3) : '+' + d;
  }
  function textosConNumero() {
    if (!document.body) return;
    if (!textos) {
      textos = [];
      var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null);
      var n;
      while ((n = w.nextNode())) {
        var padre = n.parentNode && n.parentNode.nodeName;
        if (padre === 'SCRIPT' || padre === 'STYLE' || padre === 'NOSCRIPT' || padre === 'TEXTAREA') continue;
        if (/57707335|©\s?20\d\d/.test(n.nodeValue)) textos.push({ nodo: n, texto: n.nodeValue });
      }
    }
    var lindo = numeroLindo(conf.whatsapp);
    var anio = String(new Date().getFullYear());
    textos.forEach(function (t) {
      t.nodo.nodeValue = t.texto
        .replace(/\+591\s?57707335/g, lindo)
        .replace(/57707335/g, lindo.replace(/^\+591 /, ''))
        .replace(/©\s?20\d\d/g, '© ' + anio);
    });
  }

  function aplicar() {
    textosConNumero();
    // WhatsApp de la tienda: se guarda el enlace original la primera vez
    cadaUno('a[href*="wa.me/' + VIEJO.wa + '"], a[data-wa-orig]', function (a) {
      if (!a.dataset.waOrig) a.dataset.waOrig = a.getAttribute('href');
      a.setAttribute('href', a.dataset.waOrig.replace('wa.me/' + VIEJO.wa, 'wa.me/' + conf.whatsapp));
    });
    // Grupo y comunidad (sin enlace: se esconde)
    [['grupo', VIEJO.grupo], ['comunidad', VIEJO.comunidad]].forEach(function (par) {
      cadaUno('a[href="' + par[1] + '"], a[data-enlace-tienda="' + par[0] + '"]', function (a) {
        a.dataset.enlaceTienda = par[0];
        var url = conf[par[0]];
        if (url) a.setAttribute('href', url);
        mostrar(a.closest('li') || a, !!url);
      });
    });
    // Correo
    cadaUno('a[href="mailto:' + VIEJO.correo + '"], a[data-correo-tienda]', function (a) {
      a.dataset.correoTienda = '1';
      mostrar(a.closest('li') || a, !!conf.correo);
      if (!conf.correo) return;
      a.setAttribute('href', 'mailto:' + conf.correo);
      // El texto del correo, si se muestra
      var nodos = a.childNodes;
      for (var i = 0; i < nodos.length; i++) {
        if (nodos[i].nodeType === 3 && nodos[i].nodeValue.indexOf('@') > -1) {
          nodos[i].nodeValue = nodos[i].nodeValue.replace(/[^\s@]+@[^\s@]+/, conf.correo);
        }
      }
    });
    // Tus redes (Contacto): cada tarjeta, solo si pusiste su enlace; sin
    // ninguna, la parte "Seguinos" entera se esconde
    var hayRed = false;
    REDES.forEach(function (red) {
      var url = /^https:\/\/[^\s"<>]+$/.test(conf[red] || '') ? conf[red] : '';
      if (url) hayRed = true;
      cadaUno('[data-red="' + red + '"]', function (caja) {
        mostrar(caja, !!url);
        var a = caja.querySelector('a');
        if (a && url) a.setAttribute('href', url);
      });
    });
    cadaUno('[data-redes]', function (caja) { mostrar(caja, hayRed); });
    // QR del banco
    var qr = window.qrTienda();
    cadaUno('img[src*="QR%20Bolivianos"], img[data-qr-tienda]', function (img) {
      img.dataset.qrTienda = '1';
      if (img.getAttribute('src') !== qr) img.setAttribute('src', qr);
    });
    cadaUno('a[href*="QR%20Bolivianos"], a[data-qr-tienda]', function (a) {
      a.dataset.qrTienda = '1';
      a.setAttribute('href', qr);
    });
    // Barra de arriba
    cadaUno('.banner-top', function (b) {
      if (conf.barra) b.textContent = conf.barra;
      mostrar(b, !!conf.barra);
    });
    // Cartel de agentes
    var p = conf.promo || {};
    cadaUno('.promo-banner', function (caja) {
      mostrar(caja, !!(p.activo && p.titulo));
      var t = caja.querySelector('.promo-text strong');
      var s = caja.querySelector('.promo-text span');
      var a = caja.querySelector('.promo-wa');
      if (t) t.textContent = p.titulo || '';
      if (s) { s.textContent = p.texto || ''; mostrar(s, !!p.texto); }
      if (a) {
        a.textContent = p.boton || 'Más info';
        a.dataset.waOrig = 'https://wa.me/' + VIEJO.wa + (p.mensaje ? '?text=' + encodeURIComponent(p.mensaje) : '');
        a.setAttribute('href', conNumero(a.dataset.waOrig));
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', aplicar);
  else aplicar();

  // Por si algún enlace aparece después (los arma el código de la página):
  // al tocarlo, sale con el número de ahora
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href*="wa.me/' + VIEJO.wa + '"]');
    if (a) a.setAttribute('href', conNumero(a.getAttribute('href')));
  }, true);
  var abrirOriginal = window.open;
  window.open = function (url) {
    var args = Array.prototype.slice.call(arguments);
    args[0] = conNumero(url);
    return abrirOriginal.apply(window, args);
  };

  // ---------- La de la base ----------
  var yo = document.currentScript;
  var base = new URL('supabase-base.js', (yo && yo.src) || location.href).href;
  function traer() {
    import(base).then(function (m) { return m.sb.rpc('config_tienda'); }).then(function (r) {
      if (!r || r.error || !r.data || typeof r.data !== 'object') return;
      var nueva = r.data;
      var antes = localStorage.getItem(LLAVE);
      var ahora = JSON.stringify(nueva);
      if (antes === ahora) return;
      try { localStorage.setItem(LLAVE, ahora); } catch (e) { /* sin almacenamiento */ }
      var c = mezclar(nueva);
      for (var k in c) conf[k] = c[k];
      aplicar();
      try { document.dispatchEvent(new CustomEvent('config-tienda', { detail: conf })); } catch (e) { /* nada */ }
    }).catch(function () { /* sin conexión: queda la guardada */ });
  }
  // Sin apurar lo importante de la página: cuando termina de cargar
  if (document.readyState === 'complete') setTimeout(traer, 300);
  else window.addEventListener('load', function () { setTimeout(traer, 300); }, { once: true });
})();
