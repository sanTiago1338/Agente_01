// ============================================================
// TIAGO STORE · "Pagar con mi saldo" (pagar-qr.html)
// ============================================================
// Una tarjeta de la billetera. SOLO cuando el cliente eligió pagar con
// saldo: en esta página se ve únicamente el método que eligió en el
// carrito (paso "Pagar"). Si eligió QR o Binance, no aparece.
//
//   · Eligió "Mi saldo" en el carrito (?metodo=saldo): en lugar del QR, y
//     se paga solo. Ver abajo.
//   · Recarga de juego (recarga-juegos.html no tiene paso para elegir cómo
//     pagar): arriba del QR, "Pagar 35.00 Bs con mi saldo", solo si el saldo
//     le alcanza. Si no le alcanza no se muestra nada: paga con el QR.
//
// Se entera del pedido por el evento 'compra-pintada' que manda la
// página cada vez que lo dibuja; cuando deja de esperar el pago (lo pagó
// por QR, se canceló, ya se entregó), la tarjeta se va sola.
//
// ELIGIÓ "MI SALDO" EN EL CARRITO (pagar-qr.html?...&metodo=saldo)
//   Casi siempre el carrito paga con saldo ahí mismo, sin venir acá
//   (pagarConSaldoEnElCarrito en js/tienda.js). Llega acá solo cuando
//   algún producto necesita el correo del cliente, que se pide en esta
//   página. Ya dijo cómo paga: apenas el pedido existe se paga solo, sin
//   otro toque. Una sola vez por pedido (si recarga la página no se vuelve a
//   intentar). El casillero del correo se queda a la vista después de pagar,
//   hasta que lo escriba (pagar-qr.html).
//
//   SOLO SI VIENE DEL CARRITO (31/12/2026)
//     El carrito lo anota al salir (irAPagar en js/tienda.js). Con la dirección
//     sola no alcanza: un enlace con "metodo=saldo" lo puede armar cualquiera,
//     y al cliente que lo abría le pagaba un pedido ajeno sin tocar nada. Y si
//     es un pedido que ya tenía sin pagar, tampoco: quizá lo pagó con el QR. En
//     los dos casos se ve lo mismo, con el botón para pagarlo.
//
//   SI NO SE PUEDE (no le alcanza, se cortó internet, venció la sesión, no
//   se armó el pedido), la tarjeta dice qué pasó y cómo seguir. El QR del
//   banco no aparece solo: aparece si toca "Pagar con QR Bolivia"
//   (pagarConQr en pagar-qr.html), y desde ahí el saldo no se toca más.
//
// Una compra pagada con saldo dice "Mi saldo" en el detalle del pago.
// ============================================================

const css = document.createElement('style');
css.textContent = `
  .pp-saldo { padding: 1rem 1.1rem; text-align: center; }
  .pp-saldo[hidden] { display: none; }
  .pp-saldo-cab { display: inline-flex; align-items: center; gap: .4rem; font-size: .76rem; font-weight: 800;
                  letter-spacing: .08em; text-transform: uppercase; color: var(--tinta-media, #3d424b); }
  .pp-saldo-cab svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 2;
                      stroke-linecap: round; stroke-linejoin: round; }
  .pp-saldo p { margin: .35rem 0 .8rem; font-size: .88rem; line-height: 1.5; color: var(--tinta-media, #3d424b); }
  .pp-saldo p b { color: var(--tinta, #14161a); }
  .pp-saldo-btn {
    display: flex; align-items: center; justify-content: center; gap: .45rem; width: 100%;
    padding: .9rem 1rem; border: 1px solid rgba(255,255,255,.6); border-radius: 999px; cursor: pointer;
    font: 900 .95rem 'Outfit', sans-serif; text-decoration: none;
    background: var(--vidrio-rosa, var(--marca, #f472b6)); color: var(--marca-tinta, #500724);
    box-shadow: 0 6px 18px rgba(var(--marca-rgb, 236,72,153), .3), inset 0 1.5px 0 rgba(255,255,255,.75), inset 0 -2px 5px rgba(157,23,77,.12);
  }
  .pp-saldo-btn[disabled] { opacity: .6; cursor: progress; }
  .pp-saldo-btn.claro { background: rgba(255,255,255,.65); color: var(--tinta, #14161a); border-color: rgba(255,255,255,.9);
                        box-shadow: inset 0 1px 0 #fff, 0 4px 12px rgba(20,22,26,.08), 0 0 0 .5px rgba(20,22,26,.1); }
  .pp-saldo-btn + .pp-saldo-btn { margin-top: .5rem; }
  .pp-saldo-error + .pp-saldo-btn { margin-top: .7rem; }
  .pp-saldo-error { margin-top: .5rem; font-size: .82rem; font-weight: 700; color: #dc2626; }
  .pp-saldo-o { margin-top: .7rem; font-size: .78rem; color: var(--tinta-media, #3d424b); }
`;
document.head.appendChild(css);

const ICONO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 12h-4a2 2 0 0 0 0 4h4z"/></svg>';
const bs = n => `${(Number(n) || 0).toFixed(2)} Bs`;

let tarjeta = null;
let token = null;
let total = 0;
let pagando = false;
let saldoLeido = null;      // el saldo de la base en esta visita
let fallo = '';             // por qué no salió el último intento
let enDuda = false;         // se cortó justo al cobrar: no se sabe si salió

// ¿Eligió "Mi saldo" en el carrito? Entonces se paga solo. Deja de valer si
// después elige el QR.
let eligioSaldo = new URLSearchParams(location.search).get('metodo') === 'saldo';
let vieneDelCarrito = false;
try {
  vieneDelCarrito = Date.now() - Number(sessionStorage.getItem('tiago-saldo-elegido')) < 10 * 60e3;
  sessionStorage.removeItem('tiago-saldo-elegido');
} catch { /* sin almacenamiento: lo toca él */ }
const LLAVE_AUTO = 'tiago-saldo-intentado';
let intentado = null;
function yaIntentado(t) {
  if (intentado === t || window.__preguntarAntes === t) return true;
  try { return sessionStorage.getItem(LLAVE_AUTO) === t; } catch { return false; }
}
function anotarIntento(t) {
  intentado = t;
  try { sessionStorage.setItem(LLAVE_AUTO, t); } catch { /* vale mientras no recargue */ }
}

function usuario() { return window.tiagoUsuario || null; }

function crearTarjeta() {
  if (tarjeta) return tarjeta;
  const qr = document.getElementById('qrCard');
  if (!qr) return null;
  tarjeta = document.createElement('section');
  tarjeta.className = 'pay-card pp-saldo';
  tarjeta.setAttribute('aria-label', 'Pagar con mi saldo');
  tarjeta.hidden = true;
  qr.parentNode.insertBefore(tarjeta, qr);
  return tarjeta;
}

// Con "Volver a la tienda" a mano mientras no pueda pagar con su saldo
const trabado = si => {
  const caja = document.getElementById('payContent');
  if (caja) caja.classList.toggle('saldo-trabado', si);
};

function esconder() { if (tarjeta) tarjeta.hidden = true; trabado(false); }

function poner(html) {
  const t = crearTarjeta();
  if (!t) return;
  t.innerHTML = `<span class="pp-saldo-cab">${ICONO}Mi billetera</span>${html}`;
  t.hidden = false;
}

// Eligió saldo y ahora no se puede: qué pasó, qué puede hacer, y el QR solo
// si lo pide él
const BOTON_QR = '<button type="button" class="pp-saldo-btn claro" id="ppSaldoQr">Pagar con QR Bolivia</button>';
function avisar(html, boton, alTocar) {
  poner(`<p role="alert">${html}</p>
      ${boton ? `<button type="button" class="pp-saldo-btn" id="ppSaldoSeguir">${boton}</button>` : ''}${BOTON_QR}`);
  const seguir = document.getElementById('ppSaldoSeguir');
  if (seguir) seguir.addEventListener('click', alTocar);
  atarQr();
}
function atarQr() {
  const b = document.getElementById('ppSaldoQr');
  if (b) b.addEventListener('click', () => {
    if (pagando) return;
    // Recién publicado puede tocarle la página anterior, que no la tiene:
    // esa ya muestra el QR abajo, así que alcanza con sacar esta tarjeta.
    if (window.pagarConQr) window.pagarConQr(); else esconder();
  });
  trabado(true);
}
const deNuevo = () => location.reload();

function dibujar(saldo) {
  const alcanza = saldo + 0.001 >= total;
  const boton = `<button type="button" class="pp-saldo-btn" id="ppSaldoPagar">Pagar ${bs(total)} con mi saldo</button>`;
  const error = `<div class="pp-saldo-error" id="ppSaldoError" role="alert"${fallo ? '' : ' hidden'}></div>`;
  if (!eligioSaldo) {
    // Recarga de juego: el QR está abajo
    poner(`<p>Tenés <b>${bs(saldo)}</b>: te alcanza para pagar esta recarga.</p>
      ${boton}${error}<div class="pp-saldo-o">o pagá con el QR de abajo</div>`);
  } else if (alcanza) {
    // Sin saber si ya se cobró no se le ofrece pagar de otra forma
    poner(enDuda ? error + boton
      : `<p>Tenés <b>${bs(saldo)}</b>${window.__preguntarAntes === token ? ': te alcanza para pagarlo.' : '. Este pedido todavía no está pagado.'}</p>${error}${boton}${BOTON_QR}`);
    atarQr();
  } else {
    avisar(`Tenés <b>${bs(saldo)}</b>: te faltan <b>${bs(total - saldo)}</b> para pagar con saldo.`,
      'Recargar mi billetera', () => { location.href = 'perfil.html#recargar'; });
  }
  const err = document.getElementById('ppSaldoError');
  if (err) err.textContent = fallo;
  const btn = document.getElementById('ppSaldoPagar');
  if (btn) btn.addEventListener('click', () => pagar());
}

// La compra es una recarga de juego (supabase/37): se hace a mano
let esJuego = false;

async function pagar() {
  const tu = usuario();
  if (pagando || !tu || !token) return;
  const btn = document.getElementById('ppSaldoPagar');
  if (!btn) return;
  // Si lo eligió en el carrito ya lo confirmó ahí
  if (!eligioSaldo && !confirm(`¿Pagar ${bs(total)} con tu saldo?`)) return;

  pagando = true;
  fallo = '';
  enDuda = false;
  trabado(false);
  poner(`<p>Pagando ${bs(total)} con tu saldo…</p>
      <button type="button" class="pp-saldo-btn" disabled>Un momento</button>`);
  try {
    const r = await tu.rpc('pagar_con_saldo', { p_sesion: tu.sesion(), p_token: token });
    if (r && r.ok) {
      // Listo: el saldo nuevo y, enseguida, la entrega en pantalla
      tu.refrescar().catch(() => {});
      poner(`<p><b>¡Pagado con tu saldo!</b> Te quedan ${bs(r.saldo)}.${!r.sin_stock ? ''
          : esJuego ? ' Estamos haciendo tu recarga: en 5 a 30 minutos la tenés en tu juego.'
          : (window._payState || {}).needsEmail ? ' Solo falta tu correo: escribilo acá.'
          : ' Uno de los productos se agotó: te lo mandamos por WhatsApp.'}</p>`);
    } else if (r && r.error === 'sesion') {
      pagando = false;
      tu.salir();
      sinSesion();
      return;
    } else if (r && r.error === 'saldo') {
      saldoLeido = Number(r.saldo) || 0;
      dibujar(saldoLeido);
      return;
    } else {
      fallo = (r && r.error) || 'No se pudo pagar. Probá de nuevo.';
      dibujar(saldoLeido);
    }
  } catch (e) {
    // No contestó: no se sabe si llegó a cobrarse. Tocar de nuevo no cobra
    // otra vez (pagar_con_saldo solo toma lo que espera el pago).
    enDuda = true;
    fallo = 'Se cortó la conexión. Tocá de nuevo: si ya se cobró, no se cobra otra vez.';
    dibujar(saldoLeido);
  } finally {
    pagando = false;
  }
  // Que la página pregunte ya por el pedido, sin esperar su vuelta: muestra
  // la entrega, también si se había cobrado y se perdió la respuesta
  const estado = window.__consultarEstado ? await window.__consultarEstado().catch(() => null) : null;
  if (enDuda && !pagando && estado === 'esperando_pago') {
    enDuda = false;
    fallo = 'Se cortó la conexión y no se llegó a cobrar. Probá de nuevo.';
    dibujar(saldoLeido);
  }
}

// Salió de su perfil, o la sesión venció
function sinSesion() {
  saldoLeido = null;
  if (!eligioSaldo || pagado) { esconder(); return; }
  const tu = usuario();
  if (tu) avisar('Tu sesión venció. Entrá de nuevo a tu perfil para pagar con tu saldo.', 'Iniciar sesión', () => tu.abrir('entrar'));
  else avisar('No pudimos abrir tu billetera. Revisá tu internet y probá de nuevo.', 'Probar de nuevo', deNuevo);
}

let ultima = null;          // lo último que dibujó la página
let pagado = false;         // el pedido ya no espera el pago
async function alPintar(e) {
  ultima = e.detail || {};
  const { token: t, compra } = ultima;
  const tu = usuario();
  const lineas = (compra && compra.lineas) || [];
  esJuego = lineas.length > 0 && lineas.every(l => l.juego === true);
  const espera = lineas.filter(l => l.estado === 'esperando_pago');
  if (pagando) return;
  if (!t || !espera.length) {
    // Pagado o cancelado, la página ya lo dice. Vencido: con saldo ya no
    pagado = !lineas.some(l => l.estado === 'vencido');
    if (eligioSaldo && !pagado) avisar('Pasó bastante tiempo y este pedido ya no se puede pagar con saldo.');
    else esconder();
    return;
  }
  pagado = false;
  // Solo el método que eligió: si en el carrito eligió QR o Binance, acá
  // no se ofrece la billetera
  if (!eligioSaldo && (!esJuego || !tu || !tu.sesion() || compra.prueba)) { esconder(); return; }
  token = t;
  total = espera.reduce((s, l) => s + (Number(l.precio) || 0), 0);
  if (compra.prueba) { avisar('Las compras de prueba no se pagan con saldo.'); return; }
  if (!tu || !tu.sesion()) { sinSesion(); return; }

  // El saldo de la base, una vez por visita (después, el guardado)
  if (saldoLeido === null) {
    let leido;
    try {
      const r = await tu.refrescar();
      if (!r) { sinSesion(); return; }         // la sesión venció
      leido = Number(r.perfil.saldo) || 0;
    } catch {
      leido = (tu.datos() || {}).saldo || 0;
    }
    // Mientras preguntaba, eligió el QR o ya se empezó a cobrar
    if (pagando || (!eligioSaldo && !esJuego)) return;
    saldoLeido = leido;
  }
  // Recarga de juego: la billetera solo si le alcanza para pagarla entera
  if (!eligioSaldo && saldoLeido + 0.001 < total) { esconder(); return; }
  dibujar(saldoLeido);

  // Eligió "Mi saldo" en el carrito: se paga solo, una vez por pedido
  if (eligioSaldo && vieneDelCarrito && !yaIntentado(t) && saldoLeido + 0.001 >= total) {
    anotarIntento(t);
    pagar();
  }
}

// Eligió saldo: desde el primer momento, en vez del QR, "Preparando tu
// pago". Si el pedido no llega a armarse, se lo dice.
function noSeArmo() {
  if (eligioSaldo && !token && !pagando) {
    avisar('No pudimos armar tu pedido. Revisá tu internet y probá de nuevo.', 'Probar de nuevo', deNuevo);
  }
}
window.__billeteraLista = true;
if (eligioSaldo && window.aplicarMetodo) window.aplicarMetodo();   // si la página ya avisaba que no abría
if (eligioSaldo && !window.__compraPintada) {
  poner('<p>Preparando tu pago con saldo…</p>');
  if (window.__sinCompra) noSeArmo();
  setTimeout(noSeArmo, 15000);
}
document.addEventListener('compra-fallida', noSeArmo);

document.addEventListener('compra-pintada', alPintar);
// Si la página ya dibujó el pedido antes de que llegara este archivo
if (window.__compraPintada) alPintar({ detail: window.__compraPintada });
// Eligió el QR: la billetera se retira
document.addEventListener('metodo-cambiado', () => {
  eligioSaldo = false;
  fallo = '';
  if (esJuego && ultima) alPintar({ detail: ultima }); else esconder();
});
// Si entra o sale de su perfil con la página abierta. Al entrar ve su saldo
// y el botón: no se le cobra sin que lo toque. (El evento también llega cada
// vez que se actualiza el saldo: ahí no hay nada que hacer.)
let conSesion = !!(usuario() && usuario().sesion());
document.addEventListener('perfil-cambiado', () => {
  const tu = usuario();
  const ahora = !!(tu && tu.sesion());
  const entro = ahora && !conSesion;
  conSesion = ahora;
  if (pagando) return;
  if (!ahora) { sinSesion(); return; }
  if (!entro || !ultima) return;
  saldoLeido = null;
  fallo = '';
  if (token) anotarIntento(token);
  alPintar({ detail: ultima });
});
