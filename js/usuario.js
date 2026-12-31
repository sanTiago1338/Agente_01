// ============================================================
// TIAGO STORE · El perfil del cliente (crear perfil e iniciar sesión)
// ============================================================
// Cada cliente tiene un PERFIL con contraseña (supabase/31-perfiles-y-
// billetera.sql):
//   · Crear perfil:   usuario + contraseña + WhatsApp
//   · Iniciar sesión: usuario + contraseña
// y en el perfil, su SALDO (la billetera): ver perfil.html.
//
// Reemplaza al registro de antes (usuario y WhatsApp, sin contraseña):
// todos se registran de nuevo. Lo de antes de este navegador se borra.
//
// CUÁNDO SE PIDE
//   · Al agregar algo al carrito, si no entró (js/tienda.js avisa con el
//     evento 'carrito-agregado'). "Ahora no" no vuelve a preguntar en la
//     visita.
//   · Al tocar "Pagar" es obligatorio (js/tienda.js, payWithQR): se abre
//     "Antes de pagar" y al entrar sigue solo al pago.
//   · Los botones "Perfil" (data-usuario) llevan a perfil.html.
//
// LA SESIÓN
//   Al entrar, la base da una llave al azar que queda en este navegador
//   ('tiago-perfil'). Con ella se lee el perfil, se recarga y se paga con
//   saldo. Dura 90 días desde el último uso. Si la base dice que ya no
//   vale, se borra y se vuelve a pedir.
//
// En pagar-qr.html se carga con data-ventana="no": ahí no se interrumpe a
// nadie que está pagando con una ventana que salta sola.
//
// Lo usan las demás páginas por window.tiagoUsuario:
//   datos()      { usuario, whatsapp (8 números), whatsappCompleto, saldo } o null
//   sesion()     la llave de sesión, o null
//   pedir(cual)  promesa: los datos al entrar, o null si cerró la ventana
//   abrir(cual)  la ventana: 'crear' o 'entrar'
//   refrescar()  pregunta a la base (saldo, movimientos, recargas)
//   salir()      cierra la sesión
//   rpc(n, a)    llama a una función de la base (la conexión de la tienda)
//
// Script común (no módulo): la ventana anda aunque falle la conexión con
// Supabase. La base se trae recién para llamarla.
// ============================================================
(function () {
  'use strict';

  var LLAVE      = 'tiago-perfil';
  var LLAVE_VIEJA = 'tiago-usuario';           // el registro sin contraseña de antes
  var LLAVE_WA   = 'tiago-whatsapp';           // la misma de js/tienda.js
  var LLAVE_ULT  = 'tiago-perfil-ultimo';      // el último usuario que entró acá
  var LLAVE_NO   = 'tiago-usuario-ahora-no';   // en sessionStorage: esta visita
  var ESPERA_MS  = 600;    // después de agregar: primero se ve el carrito
  // El WhatsApp de la tienda: el de Mi tienda (js/config-tienda.js)
  function waTienda() { return (window.tiagoConfig && window.tiagoConfig.whatsapp) || '59157707335'; }

  var yo = document.currentScript;
  var conVentana = !(yo && yo.getAttribute('data-ventana') === 'no');
  // Al lado de este archivo, sin el ?v=: es la misma dirección con la que
  // la importan los demás módulos, así no se crea un segundo cliente
  var URL_BASE = new URL('supabase-base.js', (yo && yo.src) || location.href).href;
  // Las compras del perfil (js/historial.js): la misma dirección que usan
  // las páginas, así es el mismo módulo y no se pide dos veces
  var URL_HIST = new URL('historial.js', (yo && yo.src) || location.href).href;
  var LLAVE_COMPRAS = 'tiago-mis-compras-perfil';
  var PAGINA_PERFIL = new URL('../perfil.html', (yo && yo.src) || location.href).href;


  // ============================================================
  // 1. LO GUARDADO EN ESTE NAVEGADOR
  // ============================================================
  function leerLocal(llave) {
    try { return localStorage.getItem(llave); } catch (e) { return null; }
  }
  function ponerLocal(llave, valor) {
    try { localStorage.setItem(llave, valor); } catch (e) { /* sin almacenamiento: queda para esta página */ }
  }
  function borrarLocal(llave) {
    try { localStorage.removeItem(llave); } catch (e) { /* nada */ }
  }

  // Todos se registran de nuevo: lo del registro de antes no sirve más
  borrarLocal(LLAVE_VIEJA);

  // Los 8 números del celular. Si lo pega con el 591 adelante, se saca.
  function soloCelular(v) {
    var d = String(v || '').replace(/\D/g, '');
    if (d.length === 11 && d.indexOf('591') === 0) d = d.slice(3);
    return d;
  }
  function celularValido(v) { return /^[67]\d{7}$/.test(soloCelular(v)); }
  function usuarioValido(v) { return /^[A-Za-z0-9ÑñÁÉÍÓÚáéíóúÜü._]{3,20}$/.test(String(v || '').trim()); }

  // { sesion, usuario, whatsapp ('591...'), saldo, creado_en }
  function leer() {
    try {
      var d = JSON.parse(leerLocal(LLAVE) || 'null');
      if (d && /^[0-9a-f]{64}$/.test(d.sesion) && typeof d.usuario === 'string') return d;
    } catch (e) { /* algo roto: como si no hubiera nada */ }
    return null;
  }
  function guardar(d) { ponerLocal(LLAVE, JSON.stringify(d)); }

  function datos() {
    var d = leer();
    if (!d) return null;
    var wa = soloCelular(d.whatsapp);
    return { usuario: d.usuario, whatsapp: wa, whatsappCompleto: '591' + wa,
             saldo: Number(d.saldo) || 0, creado_en: d.creado_en || null };
  }
  function sesion() { var d = leer(); return d ? d.sesion : null; }

  function avisarCambio() {
    pintarBotones();
    try { document.dispatchEvent(new CustomEvent('perfil-cambiado', { detail: datos() })); } catch (e) { /* nada */ }
  }

  function entrarCon(r) {
    var p = r.perfil || {};
    guardar({ sesion: r.sesion, usuario: p.usuario, whatsapp: p.whatsapp,
              saldo: Number(p.saldo) || 0, creado_en: p.creado_en });
    ponerLocal(LLAVE_ULT, p.usuario);
    // El último WhatsApp de este navegador (lo usa js/tienda.js)
    ponerLocal(LLAVE_WA, soloCelular(p.whatsapp));
    avisarCambio();
    // Las compras que ya estaban en este celular pasan a su perfil (las
    // de su mismo WhatsApp), y se traen las que hizo en otros lados
    // (las páginas que las muestran esperan esta misma búsqueda)
    import(URL_HIST).then(function (m) { return m.traerComprasDelPerfil(); })
      .catch(function () { /* sin conexión: la próxima vez */ });
  }

  function olvidar() {
    borrarLocal(LLAVE);
    // Lo que se trajo de su perfil no queda para el que entre después
    borrarLocal(LLAVE_COMPRAS);
    avisarCambio();
  }


  // ============================================================
  // 2. LA BASE
  // ============================================================
  function rpc(nombre, args) {
    return import(URL_BASE).then(function (m) { return m.sb.rpc(nombre, args || {}); })
      .then(function (r) {
        if (r.error) throw new Error(r.error.message || 'Error de la base');
        return r.data;
      });
  }

  // El perfil al día: saldo, movimientos y recargas. Si la sesión ya no
  // vale, se olvida y devuelve null.
  function refrescar() {
    var d = leer();
    if (!d) return Promise.resolve(null);
    return rpc('mi_perfil', { p_sesion: d.sesion }).then(function (r) {
      if (!r || !r.ok) {
        if (r && r.error === 'sesion') olvidar();
        return null;
      }
      var ahora = leer();
      if (ahora && ahora.sesion === d.sesion) {
        ahora.usuario = r.perfil.usuario;
        ahora.whatsapp = r.perfil.whatsapp;
        ahora.saldo = Number(r.perfil.saldo) || 0;
        ahora.creado_en = r.perfil.creado_en;
        guardar(ahora);
        avisarCambio();
      }
      return r;
    });
  }

  function salir() {
    var d = leer();
    olvidar();
    if (d) rpc('cerrar_sesion', { p_sesion: d.sesion }).catch(function () { /* da igual */ });
  }


  // ============================================================
  // 3. LA VENTANA
  // ============================================================
  // La misma ventana que el carrito vacío de la tienda (css/tienda.css,
  // .modal-overlay y .modal-sheet en LIQUID GLASS): hoja de vidrio de hasta
  // 600 px, que en el celular sube desde abajo y en la compu queda al
  // medio; la rayita arriba, el título con la ✕, el ícono al centro y el
  // botón de vidrio claro con el borde tornasolado. Los tonos salen de
  // css/vidrio.css (todas las páginas lo cargan), así sigue el control
  // "Transparente o teñido". Va escrita acá porque Planes, Contacto,
  // Recargas y Mis compras no cargan css/tienda.css.
  var css = [
    '.tu-fondo{position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-end;justify-content:center;',
    '  background:rgba(20,22,26,.2);-webkit-backdrop-filter:blur(16px) saturate(140%);backdrop-filter:blur(16px) saturate(140%);',
    '  animation:tu-aparecer .2s ease-out}',
    '.tu-fondo[hidden]{display:none}',
    '.tu-caja{position:relative;box-sizing:border-box;width:100%;max-width:600px;max-height:85vh;overflow-y:auto;',
    '  padding:1.5rem 1rem calc(1.5rem + env(safe-area-inset-bottom));border-radius:20px 20px 0 0;--tinta-media:#14161a;--tinta-suave:#262a33;color:var(--tinta,#14161a);',
    '  background:linear-gradient(180deg,rgba(255,255,255,.37),rgba(255,255,255,.3));',
    '  -webkit-backdrop-filter:blur(28px) saturate(170%) brightness(1.15);backdrop-filter:blur(28px) saturate(170%) brightness(1.15);',
    '  border:1px solid rgba(255,255,255,.9);box-shadow:0 -12px 40px rgba(20,22,26,.18),inset 0 1px 0 #fff;',
    '  animation:tu-subir .3s ease}',
    'html.tenido .tu-caja{background-color:var(--vidrio-tinte)}',
    '@media (min-width:600px){',
    '  .tu-fondo{align-items:center}',
    '  .tu-caja{border-radius:20px;margin-bottom:5rem;max-height:80vh;padding-left:1.5rem;padding-right:1.5rem}',
    '}',
    /* Celular acostado: centrada y casi a todo el alto (se salía por arriba) */
    '@media (min-width:600px) and (max-height:560px){.tu-caja{margin-bottom:0;max-height:calc(100vh - 1rem);max-height:calc(100dvh - 1rem)}}',
    '.tu-asa{width:40px;height:4px;border-radius:2px;margin:0 auto 1.25rem;background:var(--gris2,#dfe0e5)}',
    '.tu-cab{display:flex;align-items:center;gap:.75rem;padding-bottom:1rem;margin-bottom:1.1rem;',
    '  border-bottom:1px solid var(--borde,rgba(20,22,26,.09))}',
    '.tu-cab h3{margin:0;flex:1;font-size:1.05rem;font-weight:900;line-height:1.3;color:var(--tinta,#14161a)}',
    '.tu-x{position:relative;flex-shrink:0;padding:.25rem .45rem;border:none;border-radius:8px;background:none;',
    '  color:var(--tinta-suave,#4b515c);font-size:1.3rem;line-height:1;cursor:pointer}',
    '.tu-x:hover{color:var(--tinta,#14161a);background:rgba(255,255,255,.55)}',
    // se ve igual: la zona que se toca es más grande que la ✕
    '.tu-x::after{content:"";position:absolute;inset:-8px}',
    '.tu-cuerpo{padding:0 .5rem .25rem}',
    /* El ícono, en la lente de vidrio de la tienda (lo activo de las
       pestañas): más clara arriba, con brillo y el borde tornasolado */
    '.tu-ico{position:relative;isolation:isolate;width:56px;height:56px;margin:0 auto .75rem;border-radius:50%;',
    '  display:grid;place-items:center;color:var(--marca-texto,#db2777);',
    '  background:var(--vidrio-lente,radial-gradient(120% 90% at 50% 0%,#fff 0%,rgba(255,255,255,.14) 55%,rgba(255,255,255,.02) 100%));',
    '  box-shadow:inset 0 1.5px 0 #fff,inset 0 -1.5px 2px rgba(20,22,26,.07),inset 0 0 0 1px rgba(255,255,255,.55),',
    '             0 6px 16px rgba(20,22,26,.13),0 1px 3px rgba(20,22,26,.08)}',
    '.tu-ico::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;opacity:.55;',
    '  background:var(--vidrio-tornasol,conic-gradient(from 210deg,rgba(255,90,170,.75),rgba(255,205,90,.75),rgba(110,230,255,.8),rgba(150,120,255,.75),rgba(255,90,170,.75)));',
    '  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}',
    '.tu-ico svg{width:26px;height:26px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.tu-caja h2{margin:0 0 .35rem;text-align:center;font-size:1.25rem;font-weight:900;letter-spacing:-.01em;color:var(--tinta,#14161a)}',
    '.tu-sub{margin:0 auto 1rem;max-width:27rem;text-align:center;font-size:.88rem;line-height:1.5;color:var(--tinta-media,#3d424b)}',
    '.tu-caja form{margin:0 auto}',
    /* En la compu los dos campos van uno al lado del otro: así la ventana
       queda del tamaño del carrito vacío */
    '.tu-campos{display:grid;gap:0 .8rem}',
    '@media (min-width:600px){.tu-campos{grid-template-columns:1fr 1fr}}',
    '.tu-campo{min-width:0}',
    '.tu-caja label{display:block;margin:.8rem 0 .4rem .2rem;font-size:.72rem;font-weight:800;letter-spacing:.06em;',
    '  text-transform:uppercase;color:var(--tinta-media,#3d424b)}',
    /* Los campos: vidrio claro, como el buscador de la tienda. El de
       WhatsApp es una sola cápsula con el +591 adentro. */
    '.tu-caja input,.tu-tel{width:100%;box-sizing:border-box;height:50px;border-radius:14px;',
    '  border:1px solid rgba(255,255,255,.85);background:var(--vidrio-campo,rgba(255,255,255,.55));color:var(--tinta,#14161a);',
    '  box-shadow:var(--vidrio-campo-canto,inset 0 1px 2px rgba(20,22,26,.06),0 0 0 .5px rgba(20,22,26,.12));',
    '  transition:border-color .2s,box-shadow .2s,background .2s}',
    '.tu-caja input{padding:0 .95rem;font:inherit;font-size:1rem}',
    '.tu-caja input::placeholder{color:var(--tinta-tenue,#656b77)}',
    '.tu-caja input:focus,.tu-tel:focus-within{outline:none;border-color:rgba(var(--marca-rgb,236,72,153),.4);background:rgba(255,255,255,.72);',
    '  box-shadow:0 0 0 4px rgba(var(--marca-rgb,236,72,153),.10),inset 0 1px 2px rgba(20,22,26,.06)}',
    /* Separadas: un navegador que no entiende :has() descartaría la regla
       entera, también el rojo del campo Usuario */
    '.tu-caja input.mal{border-color:#dc2626;box-shadow:0 0 0 4px rgba(220,38,38,.12)}',
    '.tu-tel:has(input.mal){border-color:#dc2626;box-shadow:0 0 0 4px rgba(220,38,38,.12)}',
    '.tu-tel{display:flex;align-items:center;overflow:hidden}',
    '.tu-tel span{flex:none;align-self:stretch;display:grid;place-items:center;padding:0 .8rem;',
    '  border-right:1px solid rgba(20,22,26,.1);background:rgba(255,255,255,.3);',
    '  font-weight:800;color:var(--tinta-media,#3d424b);font-size:.95rem}',
    '.tu-tel input,.tu-tel input:focus,.tu-tel input.mal{flex:1;min-width:0;height:100%;border:none;border-radius:0;',
    '  background:none;box-shadow:none;letter-spacing:.04em}',
    /* Lo que tranquiliza: tres tildes chicas abajo de todo */
    '.tu-confianza{display:flex;flex-wrap:wrap;justify-content:center;gap:.3rem 1rem;margin:.6rem 0 0;padding:0;list-style:none;',
    '  font-size:.74rem;font-weight:700;color:var(--tinta-media,#3d424b)}',
    '.tu-confianza li{display:inline-flex;align-items:center;gap:.3rem}',
    '.tu-confianza svg{width:13px;height:13px;fill:none;stroke:#15803d;stroke-width:3;stroke-linecap:round;stroke-linejoin:round}',
    '.tu-error{margin:.6rem 0 0;font-size:.8rem;font-weight:600;color:#dc2626;text-align:center}',
    '.tu-botones{display:grid;gap:.4rem;margin-top:1.1rem}',
    /* El botón principal: vidrio claro, letras negras y borde tornasolado,
       como "Ver productos" del carrito */
    '.tu-ok{position:relative;isolation:isolate;width:100%;padding:1rem;border-radius:999px;cursor:pointer;',
    '  font:inherit;font-size:.95rem;font-weight:900;letter-spacing:.06em;text-transform:uppercase;',
    '  color:var(--tinta,#14161a);border:1px solid rgba(255,255,255,.85);',
    '  background:var(--vidrio-reflejo,linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0) 55%)),',
    '             linear-gradient(180deg,rgba(255,255,255,.47),rgba(255,255,255,.15));',
    '  -webkit-backdrop-filter:blur(16px) saturate(180%) brightness(1.1);backdrop-filter:blur(16px) saturate(180%) brightness(1.1);',
    '  box-shadow:0 8px 24px rgba(20,22,26,.14),0 1px 3px rgba(20,22,26,.08),0 0 0 .5px rgba(20,22,26,.08),',
    '             inset 0 1.5px 0 #fff,inset 0 -2px 5px rgba(20,22,26,.06);',
    '  transition:transform .15s}',
    '.tu-ok::after{content:"";position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;opacity:.5;',
    '  background:var(--vidrio-tornasol,conic-gradient(from 210deg,rgba(255,90,170,.75),rgba(255,205,90,.75),rgba(110,230,255,.8),rgba(150,120,255,.75),rgba(255,90,170,.75)));',
    '  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude}',
    '.tu-ok:hover{transform:translateY(-1px);',
    '  background:var(--vidrio-reflejo,linear-gradient(180deg,rgba(255,255,255,.4),rgba(255,255,255,0) 55%)),',
    '             linear-gradient(180deg,rgba(255,255,255,.67),rgba(255,255,255,.35))}',
    '.tu-no{padding:.55rem;border:none;border-radius:999px;background:none;cursor:pointer;',
    '  font:inherit;font-size:.9rem;font-weight:700;color:var(--tinta-media,#3d424b)}',
    '.tu-no:hover{color:var(--marca-texto,#db2777)}',
    /* El cartelito de "Listo": una píldora de vidrio, como la barra de abajo */
    '.tu-aviso{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));z-index:1001;',
    '  transform:translateX(-50%);max-width:min(92vw,380px);padding:.75rem 1.1rem;border-radius:999px;',
    '  color:var(--tinta,#14161a);font-size:.88rem;font-weight:700;line-height:1.4;text-align:center;',
    '  background:linear-gradient(180deg,rgba(255,255,255,.72),rgba(255,255,255,.55));',
    '  -webkit-backdrop-filter:blur(20px) saturate(180%);backdrop-filter:blur(20px) saturate(180%);',
    '  border:1px solid rgba(255,255,255,.9);',
    '  box-shadow:0 10px 30px rgba(20,22,26,.14),0 0 0 .5px rgba(20,22,26,.08),inset 0 1px 0 #fff;',
    '  animation:tu-aviso .25s ease-out;pointer-events:none}',
    /* Con la ventana de pagar abierta va arriba: abajo tapaba el total y el botón */
    '.tu-aviso.arriba{bottom:auto;top:calc(12px + env(safe-area-inset-top))}',
    /* El puntito verde del botón Usuario: ya se registró */
    '.usuario-punto{display:inline-block;width:8px;height:8px;border-radius:50%;background:#16a34a;',
    '  box-shadow:0 0 0 2px #fff;vertical-align:middle;margin-left:5px}',
    '.usuario-punto[hidden]{display:none}',
    '.nav-item .usuario-punto{position:absolute;top:7px;left:calc(50% + 6px);margin:0}',
    '@keyframes tu-aparecer{from{opacity:0}}',
    '@keyframes tu-subir{from{transform:translateY(100%)}to{transform:translateY(0)}}',
    '@keyframes tu-aviso{from{opacity:0;transform:translate(-50%,12px)}}',
    '@media (prefers-reduced-motion:reduce){.tu-fondo,.tu-caja,.tu-aviso{animation:none}}',
    /* Las dos pestañas: Crear perfil / Iniciar sesión. La elegida lleva la
       lente de vidrio de la tienda (la de la pestaña activa de abajo) */
    '.tu-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;max-width:22rem;margin:0 auto 1.1rem;padding:4px;',
    '  border-radius:999px;background:rgba(255,255,255,.3);',
    '  box-shadow:inset 0 1px 2px rgba(20,22,26,.08),0 0 0 .5px rgba(20,22,26,.1)}',
    '.tu-tab{padding:.6rem .5rem;border:none;border-radius:999px;background:none;cursor:pointer;',
    '  font:inherit;font-size:.86rem;font-weight:800;color:var(--tinta-media,#3d424b);transition:color .2s,box-shadow .2s}',
    '.tu-tab[aria-selected="true"]{color:var(--tinta,#14161a);',
    '  background:var(--vidrio-lente,radial-gradient(120% 90% at 50% 0%,#fff 0%,rgba(255,255,255,.14) 55%,rgba(255,255,255,.02) 100%));',
    '  box-shadow:inset 0 1.5px 0 #fff,0 4px 12px rgba(20,22,26,.12),0 0 0 .5px rgba(20,22,26,.1)}',
    '.tu-campo.ancho{grid-column:1/-1}',
    '.tu-campo[hidden]{display:none}',
    /* La contraseña con el ojito para verla */
    '.tu-clave{position:relative}',
    '.tu-clave input{padding-right:3rem}',
    '.tu-ojo{position:absolute;right:.35rem;top:50%;transform:translateY(-50%);width:40px;height:40px;',
    '  display:grid;place-items:center;border:none;border-radius:50%;background:none;cursor:pointer;color:var(--tinta-media,#3d424b)}',
    '.tu-ojo svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}',
    '.tu-ayuda{margin:.35rem 0 0 .2rem;font-size:.74rem;color:var(--tinta-media,#3d424b)}',
    '.tu-ok[disabled]{opacity:.6;cursor:progress}',
    '.tu-olvido{display:block;margin:.2rem auto 0;text-align:center;font-size:.82rem;font-weight:700;',
    '  color:#9d174d;text-decoration:none}',
    '.tu-olvido[hidden]{display:none}'
  ].join('\n');

  var ICONO = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/>' +
              '<path d="M4 20.5a8 8 0 0 1 16 0"/></svg>';
  var TILDE = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  var OJO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
  var OJO_NO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.9 4.24A9 9 0 0 1 12 4c6.5 0 10 8 10 8a17 17 0 0 1-2.16 3.19M6.61 6.61A13.5 13.5 0 0 0 2 12s3.5 8 10 8a9.7 9.7 0 0 0 5.39-1.61"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><path d="m2 2 20 20"/></svg>';

  var fondo = null;
  var pestana = 'crear';        // 'crear' o 'entrar'
  var motivo = 'crear';         // por qué se abrió: 'crear', 'entrar', 'pagar', 'agregado'
  var antesDeAbrir = null;      // a dónde vuelve el foco al cerrar
  var enviando = false;

  function $(id) { return document.getElementById(id); }

  // Van desde el arranque: el puntito verde de los botones los necesita
  var conEstilos = false;
  function ponerEstilos() {
    if (conEstilos) return;
    conEstilos = true;
    var estilo = document.createElement('style');
    estilo.textContent = css;
    document.head.appendChild(estilo);
  }

  function armar() {
    if (fondo) return;
    ponerEstilos();

    fondo = document.createElement('div');
    fondo.className = 'tu-fondo';
    fondo.hidden = true;
    fondo.innerHTML =
      '<div class="tu-caja" role="dialog" aria-modal="true" aria-labelledby="tuTitulo" aria-describedby="tuSub">' +
        '<div class="tu-asa" aria-hidden="true"></div>' +
        '<div class="tu-cab">' +
          '<h3>Tu perfil</h3>' +
          '<button type="button" class="tu-x" id="tuX" aria-label="Cerrar">✕</button>' +
        '</div>' +
        '<div class="tu-cuerpo">' +
        '<div class="tu-tabs" role="tablist" aria-label="Crear perfil o iniciar sesión">' +
          '<button type="button" class="tu-tab" role="tab" id="tuTabCrear" data-pestana="crear">Crear perfil</button>' +
          '<button type="button" class="tu-tab" role="tab" id="tuTabEntrar" data-pestana="entrar">Iniciar sesión</button>' +
        '</div>' +
        '<div class="tu-ico">' + ICONO + '</div>' +
        '<h2 id="tuTitulo"></h2>' +
        '<p class="tu-sub" id="tuSub"></p>' +
        '<form id="tuForm" novalidate>' +
          '<div class="tu-campos">' +
            '<div class="tu-campo">' +
              '<label for="tuUsuario">Usuario</label>' +
              '<input id="tuUsuario" type="text" maxlength="20" autocomplete="username" ' +
                     'autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Ej: tiago_bo">' +
            '</div>' +
            '<div class="tu-campo">' +
              '<label for="tuClave">Contraseña</label>' +
              '<div class="tu-clave">' +
                '<input id="tuClave" type="password" maxlength="72" autocomplete="new-password" placeholder="6 o más letras o números">' +
                '<button type="button" class="tu-ojo" id="tuOjo" aria-label="Ver la contraseña" aria-pressed="false">' + OJO + '</button>' +
              '</div>' +
            '</div>' +
            '<div class="tu-campo ancho" id="tuCampoWa">' +
              '<label for="tuWa">WhatsApp</label>' +
              '<div class="tu-tel"><span>+591</span>' +
                '<input id="tuWa" type="tel" inputmode="numeric" maxlength="12" ' +
                       'autocomplete="tel-national" placeholder="7 123 4567"></div>' +
              '<p class="tu-ayuda">Por acá te avisamos de tus pedidos y antes de que venza tu cuenta.</p>' +
            '</div>' +
          '</div>' +
          '<p class="tu-error" id="tuError" role="alert" hidden></p>' +
          '<div class="tu-botones">' +
            '<button type="submit" class="tu-ok" id="tuOk"></button>' +
            '<a class="tu-olvido" id="tuOlvido" target="_blank" rel="noopener" hidden>¿Olvidaste tu contraseña?</a>' +
            '<button type="button" class="tu-no" id="tuNo"></button>' +
          '</div>' +
        '</form>' +
        '<ul class="tu-confianza">' +
          '<li>' + TILDE + 'Contraseña cifrada</li>' +
          '<li>' + TILDE + 'Sin correo</li>' +
          '<li>' + TILDE + 'Gratis</li>' +
        '</ul>' +
        '</div>' +
      '</div>';
    document.body.appendChild(fondo);

    $('tuOlvido').href = 'https://wa.me/' + waTienda() + '?text=' +
      encodeURIComponent('Hola Tiago Store, olvidé la contraseña de mi perfil. Mi usuario es: ');

    $('tuForm').addEventListener('submit', function (e) { e.preventDefault(); enviar(); });
    $('tuNo').addEventListener('click', ahoraNo);
    $('tuX').addEventListener('click', ahoraNo);
    $('tuTabCrear').addEventListener('click', function () { ponerPestana('crear', true); });
    $('tuTabEntrar').addEventListener('click', function () { ponerPestana('entrar', true); });
    fondo.addEventListener('mousedown', function (e) { if (e.target === fondo) ahoraNo(); });
    $('tuOjo').addEventListener('click', function () {
      var ver = $('tuClave').type === 'password';
      $('tuClave').type = ver ? 'text' : 'password';
      this.innerHTML = ver ? OJO_NO : OJO;
      this.setAttribute('aria-pressed', String(ver));
      this.setAttribute('aria-label', ver ? 'Esconder la contraseña' : 'Ver la contraseña');
    });
    // Solo los números. Si lo escribe con el 591 adelante, se lo deja
    // terminar y al completarlo se saca el 591.
    $('tuWa').addEventListener('input', function () {
      var d = this.value.replace(/\D/g, '');
      d = d.indexOf('591') === 0
        ? (d.length >= 11 ? d.slice(3, 11) : d)
        : d.slice(0, 8);
      if (this.value !== d) this.value = d;
      limpiarError();
    });
    ['tuUsuario', 'tuClave'].forEach(function (id) { $(id).addEventListener('input', limpiarError); });
  }

  // Los textos según por qué se abrió y qué pestaña está elegida
  var TEXTOS = {
    crear: {
      titulo: 'Creá tu perfil',
      sub: 'Tus compras salen a tu nombre, te avisamos antes de que venza tu cuenta y podés cargar saldo para comprar al instante.',
      ok: 'Crear perfil'
    },
    entrar: {
      titulo: 'Iniciá sesión',
      sub: 'Entrá con tu usuario y tu contraseña.',
      ok: 'Entrar'
    },
    pagar: {
      titulo: 'Antes de pagar',
      sub: 'Entrá a tu perfil o creá uno: tu pedido sale a tu nombre y por WhatsApp te avisamos si hay algo con tu compra.'
    }
  };

  function ponerPestana(cual, aMano) {
    pestana = cual === 'entrar' ? 'entrar' : 'crear';
    var crear = pestana === 'crear';
    $('tuTabCrear').setAttribute('aria-selected', String(crear));
    $('tuTabEntrar').setAttribute('aria-selected', String(!crear));
    $('tuCampoWa').hidden = !crear;
    $('tuOlvido').hidden = crear;
    $('tuClave').setAttribute('autocomplete', crear ? 'new-password' : 'current-password');
    $('tuClave').placeholder = crear ? '6 o más letras o números' : 'Tu contraseña';

    var t = TEXTOS[pestana];
    var p = motivo === 'pagar' ? TEXTOS.pagar : t;
    $('tuTitulo').textContent = p.titulo;
    $('tuSub').textContent = p.sub;
    $('tuOk').textContent = motivo === 'pagar' ? (crear ? 'Crear perfil y pagar' : 'Entrar y pagar') : t.ok;
    limpiarError();
    if (aMano && window.matchMedia && matchMedia('(pointer: fine)').matches) $('tuUsuario').focus();
  }

  // Quien pidió el perfil para pagar, esperando la respuesta
  var alTerminar = null;
  function responder(valor) {
    var f = alTerminar;
    alTerminar = null;
    if (f) f(valor);
  }

  function abrir(cual) {
    armar();
    motivo = cual || 'crear';
    // Pedida a propósito, la pestaña que pidió. Si salta sola (Pagar, el
    // carrito): Iniciar sesión si ya entró alguna vez en este navegador
    var ultimo = leerLocal(LLAVE_ULT);
    var inicial = motivo === 'entrar' || motivo === 'crear' ? motivo : (ultimo ? 'entrar' : 'crear');

    $('tuUsuario').value = inicial === 'entrar' && ultimo ? ultimo : '';
    $('tuClave').value = '';
    $('tuClave').type = 'password';
    $('tuOjo').innerHTML = OJO;
    $('tuWa').value = soloCelular(leerLocal(LLAVE_WA) || '').slice(0, 8);
    $('tuNo').textContent = motivo === 'pagar' ? 'Cancelar' : 'Ahora no';
    ponerPestana(inicial);

    antesDeAbrir = document.activeElement;
    fondo.hidden = false;
    document.addEventListener('keydown', teclas);
    // En el celular el teclado tapa media pantalla: el foco solo en la compu
    if (window.matchMedia && matchMedia('(pointer: fine)').matches) {
      setTimeout(function () { ($('tuUsuario').value ? $('tuClave') : $('tuUsuario')).focus(); }, 30);
    }
  }

  function cerrar() {
    if (!fondo || fondo.hidden) return;
    fondo.hidden = true;
    document.removeEventListener('keydown', teclas);
    if (antesDeAbrir && antesDeAbrir.focus) { try { antesDeAbrir.focus(); } catch (e) { /* nada */ } }
  }

  // "Ahora no", la X, tocar afuera o Escape. Si se abrió sola (al agregar
  // al carrito), no se vuelve a abrir sola en esta visita. Si la abrió
  // "Pagar", no paga.
  function ahoraNo() {
    if (motivo === 'agregado' || motivo === 'crear') {
      try { sessionStorage.setItem(LLAVE_NO, '1'); } catch (e) { /* nada */ }
    }
    cerrar();
    responder(null);
  }

  function teclas(e) {
    if (e.key === 'Escape') { e.preventDefault(); ahoraNo(); return; }
    // El foco no se escapa de la ventana con Tab
    if (e.key === 'Tab') {
      var focos = Array.prototype.filter.call(fondo.querySelectorAll('button, input, a[href]'),
        function (el) { return el.offsetParent !== null; });
      var primero = focos[0], ultimo = focos[focos.length - 1];
      if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
      else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
    }
  }

  function limpiarError() {
    if (!fondo) return;
    $('tuError').hidden = true;
    ['tuUsuario', 'tuClave', 'tuWa'].forEach(function (id) { $(id).classList.remove('mal'); });
  }

  function error(campo, texto) {
    var el = $('tuError');
    el.textContent = texto;
    el.hidden = false;
    if (campo) { campo.classList.add('mal'); campo.focus(); }
  }

  var CAMPO = { usuario: 'tuUsuario', clave: 'tuClave', whatsapp: 'tuWa' };

  function enviar() {
    if (enviando) return;
    var usuario = $('tuUsuario').value.trim();
    var clave   = $('tuClave').value;
    var cel     = soloCelular($('tuWa').value);
    var crear   = pestana === 'crear';

    if (!usuario) return error($('tuUsuario'), 'Escribí tu usuario.');
    if (crear && !usuarioValido(usuario)) {
      return error($('tuUsuario'), 'El usuario va de 3 a 20 letras o números, sin espacios (puede llevar . o _).');
    }
    if (!clave) return error($('tuClave'), 'Escribí tu contraseña.');
    if (crear && clave.length < 6) return error($('tuClave'), 'La contraseña tiene que tener 6 letras o números como mínimo.');
    if (crear && !celularValido(cel)) {
      return error($('tuWa'), cel
        ? 'Escribí tu celular completo: 8 números que empiezan con 6 o 7.'
        : 'Escribí tu WhatsApp: es por donde te avisamos y te damos soporte.');
    }

    enviando = true;
    var boton = $('tuOk');
    var antes = boton.textContent;
    boton.disabled = true;
    boton.textContent = crear ? 'Creando…' : 'Entrando…';

    var llamada = crear
      ? rpc('crear_perfil', { p_usuario: usuario, p_clave: clave, p_whatsapp: '591' + cel })
      : rpc('iniciar_sesion', { p_usuario: usuario, p_clave: clave });

    llamada.then(function (r) {
      if (!r || !r.ok) {
        var campo = r && r.campo ? $(CAMPO[r.campo]) : null;
        if (!crear && !campo) campo = $('tuClave');
        error(campo, (r && r.error) || 'No se pudo. Probá de nuevo.');
        return;
      }
      entrarCon(r);
      cerrar();
      var nombre = r.perfil.usuario;
      if (motivo !== 'pagar') avisar(crear ? '¡Listo, ' + nombre + '! Ya tenés tu perfil.' : '¡Hola, ' + nombre + '!');
      responder(datos());
    }).catch(function () {
      error(null, 'No pudimos conectar. Revisá tu internet y probá de nuevo.');
    }).then(function () {
      enviando = false;
      boton.disabled = false;
      boton.textContent = antes;
    });
  }

  /**
   * Para "Pagar" (js/tienda.js): si ya entró, sus datos en el acto; si no,
   * abre la ventana y espera. Devuelve una promesa con los datos, o null
   * si la cerró sin entrar.
   */
  function pedir(cual) {
    var d = datos();
    if (d) return Promise.resolve(d);
    responder(null);      // si había otro esperando, ese ya no paga
    return new Promise(function (listo) {
      alTerminar = listo;
      abrir(cual || 'pagar');
    });
  }

  function avisar(texto) {
    ponerEstilos();
    var el = document.createElement('div');
    el.className = 'tu-aviso' + (document.querySelector('.modal-overlay.open,.modal-overlay.show') ? ' arriba' : '');
    el.setAttribute('role', 'status');
    el.textContent = texto;
    document.body.appendChild(el);
    setTimeout(function () { el.remove(); }, 3200);
  }


  // ============================================================
  // 4. LOS BOTONES "PERFIL"
  // ============================================================
  // Llevan a perfil.html. El punto verde dice que ya entró.
  function pintarBotones() {
    var d = datos();
    var botones = document.querySelectorAll('[data-usuario]');
    for (var i = 0; i < botones.length; i++) {
      var b = botones[i];
      var punto = b.querySelector('.usuario-punto');
      if (punto) punto.hidden = !d;
      b.classList.toggle('usuario-registrado', !!d);
      var texto = d ? 'Perfil: ' + d.usuario : 'Perfil: entrá o creá el tuyo';
      b.setAttribute('title', texto);
      b.setAttribute('aria-label', texto);
    }
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-usuario]');
    if (!b) return;
    if (b.tagName === 'A' && b.getAttribute('href')) return;    // el enlace ya va a perfil.html
    e.preventDefault();
    location.href = PAGINA_PERFIL;
  });


  // ============================================================
  // 5. CUÁNDO SE LE PREGUNTA SOLO
  // ============================================================
  // Al agregar algo al carrito (js/tienda.js manda 'carrito-agregado'),
  // si no entró y en esta visita no dijo "Ahora no". Sale encima del
  // carrito, que queda atrás: al entrar vuelve a él, y "Pagar" ya sigue
  // derecho.
  function quizasPedir() {
    if (!conVentana || leer()) return;
    try { if (sessionStorage.getItem(LLAVE_NO)) return; } catch (e) { /* sigue */ }

    setTimeout(function () {
      if (leer()) return;
      try { if (sessionStorage.getItem(LLAVE_NO)) return; } catch (e) { /* sigue */ }
      if (fondo && !fondo.hidden) return;   // ya está abierta (por Pagar)
      abrir('agregado');
    }, ESPERA_MS);
  }

  document.addEventListener('carrito-agregado', quizasPedir);

  // Si entra o sale en otra pestaña, esta se entera
  window.addEventListener('storage', function (e) {
    if (e.key === LLAVE) avisarCambio();
  });

  function empezar() {
    ponerEstilos();
    pintarBotones();
  }

  window.tiagoUsuario = {
    datos: datos,
    sesion: sesion,
    pedir: pedir,
    abrir: function (cual) { abrir(cual === 'entrar' ? 'entrar' : 'crear'); },
    refrescar: refrescar,
    salir: salir,
    rpc: rpc,
    avisar: avisar
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', empezar);
  else empezar();
})();
