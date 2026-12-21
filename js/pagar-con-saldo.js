// ============================================================
// TIAGO STORE · "Pagar con mi saldo" (pagar-qr.html)
// ============================================================
// Arriba del QR, una tarjeta de la billetera. SOLO cuando el cliente
// eligió pagar con saldo: en esta página se ve únicamente el método que
// eligió en el carrito (paso "Pagar"). Si eligió QR o Binance, no aparece.
//
//   · Eligió "Mi saldo" en el carrito (?metodo=saldo): se paga solo, ver
//     abajo. Si no le alcanzara: cuánto le falta y "Recargar mi billetera".
//   · Recarga de juego (recarga-juegos.html no tiene paso para elegir cómo
//     pagar): "Pagar 35.00 Bs con mi saldo", solo si el saldo le alcanza.
//     Si no le alcanza no se muestra nada: paga con el QR.
//
// Se entera del pedido por el evento 'compra-pintada' que manda la
// página cada vez que lo dibuja; cuando deja de esperar el pago (lo pagó
// por QR, se canceló, ya se entregó), la tarjeta se va sola.
// Sin perfil o en modo prueba no aparece nada.
//
// ELIGIÓ "MI SALDO" EN EL CARRITO (pagar-qr.html?...&metodo=saldo)
//   Casi siempre el carrito paga con saldo ahí mismo, sin venir acá
//   (pagarConSaldoEnElCarrito en js/tienda.js). Llega acá solo cuando
//   algún producto necesita el correo del cliente, que se pide en esta
//   página. Ya dijo cómo paga: apenas el pedido existe se paga solo, sin otro
//   toque, y mientras tanto el QR se esconde. Una sola vez por pedido (si
//   recarga la página no se vuelve a intentar). Si algo falla, vuelve el
//   QR para pagar como siempre.
//
// Una compra ya pagada con saldo dice "Mi saldo" en el detalle del pago.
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
    background: var(--marca, #f472b6); color: var(--marca-tinta, #500724);
    box-shadow: 0 6px 18px rgba(var(--marca-rgb, 236,72,153), .3), inset 0 1px 0 rgba(255,255,255,.5);
  }
  .pp-saldo-btn[disabled] { opacity: .6; cursor: progress; }
  .pp-saldo-btn.claro { background: rgba(255,255,255,.65); color: var(--tinta, #14161a); border-color: rgba(255,255,255,.9);
                        box-shadow: inset 0 1px 0 #fff, 0 4px 12px rgba(20,22,26,.08), 0 0 0 .5px rgba(20,22,26,.1); }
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

// ¿Eligió "Mi saldo" en el carrito? Entonces se paga solo
const ELIGIO_SALDO = new URLSearchParams(location.search).get('metodo') === 'saldo';
const LLAVE_AUTO = 'tiago-saldo-intentado';
function yaIntentado(t) {
  try { return sessionStorage.getItem(LLAVE_AUTO) === t; } catch { return false; }
}
function anotarIntento(t) {
  try { sessionStorage.setItem(LLAVE_AUTO, t); } catch { /* da igual */ }
}
// Mientras se paga solo, el QR no se muestra (y vuelve si falla)
function esconderQr(si) {
  const qr = document.getElementById('qrCard');
  if (qr) qr.style.display = si ? 'none' : '';
}

// En el detalle del pago, "Mi saldo" en vez de "QR Bolivia"
function marcarPagadoConSaldo() {
  const det = document.getElementById('detMetodo');
  if (det) det.textContent = 'Mi saldo';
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

function esconder() { if (tarjeta) tarjeta.hidden = true; }

function dibujar(saldo) {
  const t = crearTarjeta();
  if (!t) return;
  const alcanza = saldo + 0.001 >= total;
  t.innerHTML = alcanza ? `
      <span class="pp-saldo-cab">${ICONO}Mi billetera</span>
      <p>Tenés <b>${bs(saldo)}</b>. Pagá con tu saldo y tu cuenta se entrega al instante.</p>
      <button type="button" class="pp-saldo-btn" id="ppSaldoPagar">Pagar ${bs(total)} con mi saldo</button>
      <div class="pp-saldo-error" id="ppSaldoError" role="alert" hidden></div>
      <div class="pp-saldo-o">o pagá con el QR de abajo</div>`
    : `
      <span class="pp-saldo-cab">${ICONO}Mi billetera</span>
      <p>Tenés <b>${bs(saldo)}</b>: te faltan <b>${bs(total - saldo)}</b> para pagar con saldo.</p>
      <a class="pp-saldo-btn claro" href="perfil.html#recargar">Recargar mi billetera</a>
      <div class="pp-saldo-o">o pagá ahora con el QR de abajo</div>`;
  t.hidden = false;
  const btn = document.getElementById('ppSaldoPagar');
  if (btn) btn.addEventListener('click', pagar);
}

// La compra es una recarga de juego (supabase/37): se hace a mano
let esJuego = false;

async function pagar({ sinPreguntar = false } = {}) {
  const tu = usuario();
  if (pagando || !tu || !token) return;
  const btn = document.getElementById('ppSaldoPagar');
  const err = document.getElementById('ppSaldoError');
  if (!btn) return;
  // Si lo eligió en el carrito ya lo confirmó ahí
  if (!sinPreguntar && !confirm(`¿Pagar ${bs(total)} con tu saldo?`)) return;

  pagando = true;
  btn.disabled = true;
  btn.textContent = 'Pagando con tu saldo…';
  err.hidden = true;
  try {
    const r = await tu.rpc('pagar_con_saldo', { p_sesion: tu.sesion(), p_token: token });
    if (!r || !r.ok) {
      if (r && r.error === 'sesion') { tu.salir(); esconder(); esconderQr(false); return; }
      if (r && r.error === 'saldo') { saldoLeido = Number(r.saldo) || 0; dibujar(saldoLeido); esconderQr(false); return; }
      throw new Error((r && r.error) || 'No se pudo pagar.');
    }
    // Listo: el saldo nuevo y, enseguida, la entrega en pantalla
    tu.refrescar().catch(() => {});
    marcarPagadoConSaldo();
    tarjeta.innerHTML = `<span class="pp-saldo-cab">${ICONO}Mi billetera</span>
      <p><b>¡Pagado con tu saldo!</b> Te quedan ${bs(r.saldo)}.${!r.sin_stock ? ''
        : esJuego ? ' Estamos haciendo tu recarga: en 5 a 30 minutos la tenés en tu juego.'
        : ' Uno de los productos se agotó: te lo mandamos por WhatsApp.'}</p>`;
    // Que la página pregunte ya por el pedido, sin esperar su vuelta
    const consultar = document.getElementById('btnConsultar');
    if (consultar && typeof window.consultarEstado === 'function') window.consultarEstado(consultar);
  } catch (e) {
    err.textContent = e.message || 'No pudimos conectar. Probá de nuevo.';
    err.hidden = false;
    esconderQr(false);          // que pueda pagar con el QR
  } finally {
    pagando = false;
    if (btn.isConnected) { btn.disabled = false; btn.textContent = `Pagar ${bs(total)} con mi saldo`; }
  }
}

async function alPintar(e) {
  const { token: t, compra } = e.detail || {};
  if (compra && compra.metodo === 'saldo') marcarPagadoConSaldo();
  const tu = usuario();
  const lineas = (compra && compra.lineas) || [];
  esJuego = lineas.length > 0 && lineas.every(l => l.juego === true);
  const espera = lineas.filter(l => l.estado === 'esperando_pago');
  if (!t || !tu || !tu.sesion() || compra.prueba || !espera.length) {
    if (!pagando) esconder();
    return;
  }
  // Solo el método que eligió: si en el carrito eligió QR o Binance, acá
  // no se ofrece la billetera
  if (!ELIGIO_SALDO && !esJuego) {
    if (!pagando) esconder();
    return;
  }
  token = t;
  total = espera.reduce((s, l) => s + (Number(l.precio) || 0), 0);
  if (pagando) return;

  // El saldo de la base, una vez por visita (después, el guardado)
  if (saldoLeido === null) {
    try {
      const r = await tu.refrescar();
      if (!r) { esconder(); return; }          // la sesión venció
      saldoLeido = Number(r.perfil.saldo) || 0;
    } catch {
      saldoLeido = (tu.datos() || {}).saldo || 0;
    }
  }
  // Recarga de juego: la billetera solo si le alcanza para pagarla entera
  if (!ELIGIO_SALDO && saldoLeido + 0.001 < total) { esconder(); return; }
  dibujar(saldoLeido);

  // Eligió "Mi saldo" en el carrito: se paga solo, una vez por pedido
  if (ELIGIO_SALDO && !yaIntentado(t) && saldoLeido + 0.001 >= total) {
    anotarIntento(t);
    esconderQr(true);
    pagar({ sinPreguntar: true });
  }
}

// Eligió saldo y tiene sesión: desde el primer momento, en vez del QR,
// "Preparando tu pago". Si el pedido no llega a armarse, vuelve el QR.
if (ELIGIO_SALDO && usuario() && usuario().sesion() && !window.__compraPintada) {
  const t = crearTarjeta();
  if (t) {
    t.innerHTML = `<span class="pp-saldo-cab">${ICONO}Mi billetera</span><p>Preparando tu pago con saldo…</p>`;
    t.hidden = false;
    esconderQr(true);
    setTimeout(() => { if (!token && !pagando) { esconderQr(false); esconder(); } }, 12000);
  }
}

document.addEventListener('compra-pintada', alPintar);
// Si la página ya dibujó el pedido antes de que llegara este archivo
if (window.__compraPintada) alPintar({ detail: window.__compraPintada });
// Si entra o sale de su perfil con la página abierta
document.addEventListener('perfil-cambiado', () => {
  saldoLeido = null;
  if (!usuario() || !usuario().sesion()) esconder();
});
