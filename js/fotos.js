// ============================================================
// TIAGO STORE · Fotos livianas
// ============================================================
// Cada foto de producto existe en dos tamaños:
//   · la grande (1024 px, unos 190 KB), para la ficha y el cartel;
//   · la chica  (560 px, unos 50 KB), para las tarjetas, las ofertas, el
//     carrito y todo lo que se ve en un cuadrito.
//
// POR QUÉ (dic 2026)
//   Las tarjetas bajaban la grande: abrir la tienda en un celular eran
//   3,4 MB, casi todo fotos de 1024 px que se veían a 360. Con las chicas
//   son unos 0,9 MB. También cuida el cupo de descarga de Supabase, que en
//   el plan gratis tiene tope por mes: si se pasa, la tienda se frena.
//
// DÓNDE ESTÁ LA CHICA DE CADA UNA (sale del nombre de la grande, no hay
// que anotarla en ningún lado)
//   · Las que se suben ahora desde el panel terminan en "-m" y su chica
//     está al lado, en la carpeta mini/ del mismo depósito
//     (js/subir-imagen.js sube las dos).
//   · Las de antes tienen la suya en Img/mini/, con el mismo nombre.
//   · Las de Img/opt/, también en Img/mini/.
//
// SI LA CHICA NO ESTÁ se pide la grande, sola (ver el final). Nunca queda
// un cuadro roto por esto.
//
// Va antes de js/tienda.js, sin defer ni module: la usan las plantillas.
// ============================================================
(function () {
  'use strict';

  var DEPOSITO = 'https://doydkjztynjqecwdvoto.supabase.co/storage/v1/object/public/imagenes/';
  var MINI = new URL('../Img/mini/', document.currentScript.src).href;
  var LADO = 560;                     // lo que mide el lado corto de la chica
  var FOTO = /\.(webp|jpe?g|png)$/i;

  /** La dirección de la chica, o '' si esa foto no tiene. */
  function chica(url) {
    if (typeof url !== 'string') return '';
    if (url.indexOf(DEPOSITO) === 0) {
      var nombre = url.slice(DEPOSITO.length);
      if (nombre.indexOf('/') > -1 || !FOTO.test(nombre)) return '';
      return /-m\.[a-z]+$/i.test(nombre)
        ? DEPOSITO + 'mini/' + nombre
        : MINI + nombre.replace(FOTO, '.webp');
    }
    var m = url.match(/^(?:\.\.\/)?Img\/opt\/(.+)\.(?:webp|jpe?g)$/i);
    return m ? MINI + m[1] + '.webp' : '';
  }

  /**
   * ¿Alcanza con la chica para verse nítida a ese ancho? Cuenta los
   * píxeles de verdad de la pantalla (un celular 3x necesita el triple).
   * El 25% de margen no se nota ni de cerca.
   */
  function alcanza(anchoCss) {
    return anchoCss * (window.devicePixelRatio || 1) <= LADO * 1.25;
  }

  var escapar = function (s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;'); };

  /**
   * Los atributos de un <img> para una foto que se ve a ese ancho:
   *   `<img ${fotoSrc(url, 180)} alt="">`
   */
  window.fotoSrc = function (url, anchoCss) {
    var c = alcanza(anchoCss) ? chica(url) : '';
    return c ? 'src="' + escapar(c) + '" data-grande="' + escapar(url) + '"'
             : 'src="' + escapar(url) + '"';
  };

  /** La chica si alcanza a ese ancho; si no, la misma. Sin ancho, la chica. */
  window.fotoChica = function (url, anchoCss) {
    return (anchoCss === undefined || alcanza(anchoCss)) && chica(url) || url;
  };

  // ---------- Si la chica no está, la grande ----------
  // El error de una imagen no sube por la página: se escucha en la captura,
  // que además corre antes que el onerror de la propia imagen (ese pone el
  // logo de reserva, y acá todavía hay una foto para probar).
  document.addEventListener('error', function (e) {
    var img = e.target;
    if (!img || img.tagName !== 'IMG' || !img.dataset.grande) return;
    var grande = img.dataset.grande;
    delete img.dataset.grande;        // una sola vez
    e.stopImmediatePropagation();
    img.src = grande;
  }, true);
})();
