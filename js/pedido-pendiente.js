// ============================================================
// TIAGO STORE · "Tenés un pedido esperando el pago"
// ============================================================
// Si este navegador armó un pedido y no lo pagó, al volver a la tienda le
// sale abajo un aviso (en Mis compras no: ahí el pedido ya está en la
// lista, con "Pagar ahora") con ese mismo pedido y "Ver QR",
// que lo lleva al QR de ESE pedido (pagar-qr.html#t=...), sin armar otro.
//
// Antes no había forma de volver: el que salía a buscar la billetera y
// volvía a la tienda armaba un pedido nuevo, y el primero quedaba
// esperando para siempre.
//
// Solo sale si la base dice que sigue esperando el pago: uno que ya se
// pagó o que cancelaste no se muestra. El pedido se recuerda 24 horas
// (compraRecordada en js/pedido-automatico.js). Con ✕ no vuelve a salir
// para ese pedido.
//
// Y si ya lo pagó con QR o Binance, acá se entera la tienda: lo que compró
// sale del carrito (sacarDelCarrito). Quedaba ahí, y el que volvía a los días
// tocaba "Pagar" y lo pedía otra vez sin querer.
//
// Y SI NO DEBE NINGUNO: "NETFLIX VENCE MAÑANA · RENOVAR" (dic 2026)
//   En dos meses vencieron 214 suscripciones y se renovaron 36. El aviso
//   de vencimiento llega al Telegram de la tienda, pero al cliente que
//   entraba por su cuenta nadie le decía nada. Ahora, en el mismo lugar y
//   con la misma forma, le sale la que se le vence en 3 días o le venció
//   hace menos de 7 (de "Mis compras": las de este celular y las de su
//   perfil). "Renovar" lo deja directo en Pagar, igual que el enlace del
//   aviso de WhatsApp.
//   No sale si ya la volvió a comprar o si ese plan no se vende más. Con
//   ✕ no insiste: a lo sumo aparece una vez antes y otra después de vencer.
// ============================================================

// Entero y no por nombre: recién publicado, el navegador puede tener guardado
// ese archivo como era antes, sin sacarDelCarrito
import * as pa from './pedido-automatico.js';
import { misCompras, traerComprasDelPerfil, usuarioDelPerfil } from './historial.js';

const LLAVE_CERRADO = 'tiago-pendiente-cerrado';   // el último pedido que cerraron con ✕
const LLAVE_RENOVAR = 'tiago-renovar-cerrado';     // los vencimientos que cerraron con ✕
const DEMORA = 1200;                               // que primero vean la página
const DIAS_ANTES = 3;
const DIAS_DESPUES = 7;

const escapar = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function cerradoPara(token) {
  try { return localStorage.getItem(LLAVE_CERRADO) === token; } catch { return false; }
}
function anotarCerrado(token) {
  try { localStorage.setItem(LLAVE_CERRADO, token); } catch { /* vuelve a salir: no es grave */ }
}

// "42 Bs", o "3.50 USDT" si eligió pagar con Binance
function montoDe(compra) {
  if (['binance', 'bsc'].includes(compra.metodo) && Number(compra.usdt_monto) > 0) {
    return `${Number(compra.usdt_monto).toFixed(2)} USDT`;
  }
  const n = Number(compra.total) || 0;
  return `${Number.isInteger(n) ? n : n.toFixed(2)} Bs`;
}

// "Netflix", "Netflix ×2" o "Netflix y 1 más"
function queDe(compra) {
  const lineas  = compra.lineas || [];
  const nombres = [...new Set(lineas.map(l => l.producto).filter(Boolean))];
  if (nombres.length === 0) return '';
  if (nombres.length > 1)   return `${nombres[0]} y ${nombres.length - 1} más`;
  return lineas.length > 1 ? `${nombres[0]} ×${lineas.length}` : nombres[0];
}

const ICONO_RENOVAR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/></svg>`;
const ICONO_QR = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/></svg>`;

function estilos() {
  const css = document.createElement('style');
  css.textContent = `
    /* Abajo, justo arriba de la barra, igual que el aviso de instalar la
       app (que mientras tanto se esconde: este es más importante). En el
       celular la burbuja de WhatsApp y el botón del vidrio se corren
       mientras está (body.con-pendiente, css/barra-abajo.css). */
    .pendiente-aviso {
      position: fixed;
      left: 10px; right: 10px;
      bottom: calc(16px + env(safe-area-inset-bottom));
      z-index: 96;
      display: flex; align-items: center; gap: .65rem;
      padding: .6rem .5rem .6rem .65rem;
      border-radius: 20px;
      /* El vidrio de lo que flota (--vidrio-flota, css/vidrio.css): pasa por
         encima de las fotos del catálogo y se tiene que leer igual */
      background: var(--vidrio-flota, linear-gradient(180deg, rgba(255,255,255,.6), rgba(255,255,255,.42)));
      -webkit-backdrop-filter: var(--vidrio-flota-blur, blur(20px) saturate(180%));
      backdrop-filter: var(--vidrio-flota-blur, blur(20px) saturate(180%));
      border: 1px solid rgba(255,255,255,.85);
      box-shadow: var(--vidrio-flota-sombra, 0 14px 34px rgba(20,22,26,.18), 0 0 0 .5px rgba(20,22,26,.1), inset 0 1.5px 0 rgba(255,255,255,.95));
      transform: translateY(20px); opacity: 0; pointer-events: none;
      transition: transform .35s cubic-bezier(.3,.7,.4,1.2), opacity .25s ease;
    }
    .pendiente-aviso.con-barra { bottom: calc(var(--barra-h, 76px) + 6px + env(safe-area-inset-bottom)); }
    .pendiente-aviso.visible { transform: none; opacity: 1; pointer-events: auto; }
    @media (min-width: 701px) {
      .pendiente-aviso,
      .pendiente-aviso.con-barra {
        left: 50%; right: auto;
        width: min(480px, calc(100% - 20px));
        transform: translate(-50%, 20px);
      }
      .pendiente-aviso.con-barra { bottom: calc(var(--barra-h, 76px) + 14px); }
      .pendiente-aviso.visible { transform: translateX(-50%); }
    }
    .pendiente-ico {
      flex: none; width: 38px; height: 38px; border-radius: 12px;
      display: grid; place-items: center;
      background: var(--vidrio-ambar, rgba(245,158,11,.16)); color: #b45309;
      box-shadow: var(--vidrio-etiqueta-canto, none);
    }
    .pendiente-ico svg { width: 21px; height: 21px; }
    .pendiente-ico.renovar { background: var(--vidrio-rosado, rgba(var(--marca-rgb, 236,72,153),.14)); color: var(--marca-texto, #be185d); }
    .pendiente-txt { flex: 1; min-width: 0; line-height: 1.3; }
    .pendiente-txt b { display: block; font-size: .88rem; color: var(--tinta, #14161a); }
    .pendiente-txt span {
      display: block; margin-top: 1px;
      font-size: .76rem; color: var(--tinta, #14161a);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .pendiente-ver {
      flex: none;
      padding: .5rem .95rem;
      border-radius: 999px;
      background: var(--vidrio-rosa, #f472b6); color: var(--marca-tinta, #500724);
      font-size: .82rem; font-weight: 800; text-decoration: none;
      box-shadow: inset 0 1.5px 0 rgba(255,255,255,.75), 0 4px 12px rgba(var(--marca-rgb, 236,72,153),.25);
      border: 1px solid rgba(255,255,255,.7); font-family: inherit; line-height: inherit; cursor: pointer;
    }
    .pendiente-no {
      flex: none; width: 30px; height: 30px;
      border: none; border-radius: 50%;
      background: transparent; color: var(--tinta, #14161a);
      font: inherit; font-size: 1rem; cursor: pointer;
    }
    body.con-pendiente .app-aviso { display: none; }
    @media (prefers-reduced-motion: reduce) { .pendiente-aviso { transition: none; } }
  `;
  document.head.appendChild(css);
}

// La tarjeta de abajo. `boton` es el HTML del enlace o botón principal (con
// la clase pendiente-ver); `alCerrar` corre con la ✕. Devuelve cómo sacarla.
function tarjeta({ icono, claseIcono = '', titulo, detalle, boton, alCerrar }) {
  estilos();
  const a = document.createElement('div');
  a.className = 'pendiente-aviso' + (document.querySelector('.bottom-nav') ? ' con-barra' : '');
  a.setAttribute('role', 'status');
  a.innerHTML = `
    <span class="pendiente-ico ${claseIcono}">${icono}</span>
    <div class="pendiente-txt">
      <b>${escapar(titulo)}</b>
      <span>${escapar(detalle)}</span>
    </div>
    ${boton}
    <button type="button" class="pendiente-no" aria-label="No mostrar más">✕</button>`;

  const sacar = () => {
    a.classList.remove('visible');
    document.body.classList.remove('con-pendiente');
  };
  a.querySelector('.pendiente-no').addEventListener('click', () => { alCerrar(); sacar(); });

  document.body.appendChild(a);
  document.body.classList.add('con-pendiente');
  requestAnimationFrame(() => requestAnimationFrame(() => a.classList.add('visible')));
  return { caja: a, sacar };
}

// ---------- 1. Un pedido esperando el pago ----------
async function hayPedidoEsperando() {
  const recordada = pa.compraRecordada(30);
  if (!recordada) return false;
  // De hace más de un día, o cerrado con ✕: no se le muestra. Pero si todavía
  // no salió del carrito, se pregunta igual.
  const mostrar = Date.now() - recordada.cuando < 864e5 && !cerradoPara(recordada.token);
  if (!mostrar && recordada.limpio) return false;

  const compra = await pa.mirarPedido(recordada.token);
  if (!compra) return false;
  // Basta una línea esperando: es la compra entera la que falta pagar
  if (!(compra.lineas || []).some(l => l.estado === 'esperando_pago')) {
    if (pa.sacarDelCarrito && pa.sacarDelCarrito(recordada.token, compra)) carritoAlDia();   // js/tienda.js
    return false;
  }
  if (!mostrar) return false;

  tarjeta({
    icono: ICONO_QR,
    titulo: 'Tenés un pedido esperando el pago',
    detalle: `Pedido #${compra.numero} · ${montoDe(compra)} · ${queDe(compra)}`,
    boton: `<a class="pendiente-ver" href="pagar-qr.html#t=${encodeURIComponent(recordada.token)}">Ver QR</a>`,
    alCerrar: () => anotarCerrado(recordada.token)
  });
  return true;
}

// ---------- 2. Una suscripción que vence ----------
// Días de calendario hasta esa fecha ("2026-12-24"): 0 es hoy
function diasHasta(fecha) {
  const m = String(fecha || '').match(/^(\d{4})-(\d\d)-(\d\d)/);
  if (!m) return null;
  const hoy = new Date();
  return Math.round((Date.UTC(+m[1], m[2] - 1, +m[3])
                   - Date.UTC(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())) / 864e5);
}

// Una marca antes de vencer y otra después: cerrarla antes no la calla del todo
const marcaDe = (c, d) => `${c.token}:${d > 0 ? 'antes' : 'vencio'}`;
function renovarCerrados() {
  try {
    const v = JSON.parse(localStorage.getItem(LLAVE_RENOVAR) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// La más urgente de las que toca renovar, o null
function porRenovar(compras) {
  const cerrados = renovarCerrados();
  const conFecha = compras.filter(c => c.vence && Array.isArray(c.fids) && c.fids.length);
  // Volvió a comprar lo mismo desde una semana antes de vencer: ya está
  // renovada (la misma regla que el aviso de Telegram)
  const renovada = c => compras.some(o => o.token !== c.token
    && new Date(o.fecha) >= new Date(c.vence) - DIAS_DESPUES * 864e5
    && (o.fids || []).some(f => c.fids.includes(f)));

  return conFecha
    .map(c => ({ c, d: diasHasta(c.vence) }))
    .filter(({ c, d }) => d !== null && d <= DIAS_ANTES && d >= -DIAS_DESPUES
                       && !cerrados.includes(marcaDe(c, d)) && !renovada(c))
    .sort((a, b) => Math.abs(a.d) - Math.abs(b.d))[0] || null;
}

// El catálogo de la tienda (js/tienda.js), con los precios de ahora
async function catalogo() {
  for (let i = 0; i < 32; i++) {          // hasta 8 segundos
    if (typeof PRODUCTS !== 'undefined' && catalogoFresco && PRODUCTS.length) return PRODUCTS;
    await new Promise(listo => setTimeout(listo, 250));
  }
  return [];
}

const cuandoVence = d => d > 1 ? `vence en ${d} días` : d === 1 ? 'vence mañana' : d === 0 ? 'vence hoy'
  : d === -1 ? 'venció ayer' : `venció hace ${-d} días`;

async function hayQueRenovar() {
  let toca = porRenovar(misCompras());
  if (!toca) return;
  // Con perfil, se pregunta a la base: pudo renovarla desde otro celular
  if (usuarioDelPerfil()) {
    toca = porRenovar(await traerComprasDelPerfil());
    if (!toca) return;
  }

  const { c, d } = toca;
  const ids = [...new Set(c.fids)];
  const productos = await catalogo();
  const aLaVenta = ids.map(f => productos.find(p => p.fid === f)).filter(p => p && !p.soldOut && p.price > 0);
  if (!aLaVenta.length) return;

  const uno = ids.length === 1;           // una compra de varias cosas se elige en Mis compras
  const nombre = aLaVenta[0].name.replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const { caja, sacar } = tarjeta({
    icono: ICONO_RENOVAR, claseIcono: 'renovar',
    titulo: `${nombre} ${cuandoVence(d)}`,
    detalle: !uno ? 'Venía con otras: elegí cuál renovar'
           : c.fids.length === 1 ? `Renovala por ${montoDe({ total: aLaVenta[0].price })}`
           : `Renová las ${c.fids.length} en un toque`,
    boton: uno ? '<button type="button" class="pendiente-ver">Renovar</button>'
               : '<a class="pendiente-ver" href="mis-compras.html">Ver</a>',
    alCerrar: () => {
      try { localStorage.setItem(LLAVE_RENOVAR, JSON.stringify([marcaDe(c, d), ...renovarCerrados()].slice(0, 30))); }
      catch { /* vuelve a salir: no es grave */ }
    }
  });
  if (!uno) return;
  caja.querySelector('.pendiente-ver').addEventListener('click', () => {
    sacar();
    // Los mismos enlaces de siempre (js/tienda.js): renovar deja el carrito
    // con eso solo y abre Pagar. Si ya tenía cosas elegidas, se suma a ellas.
    const solo = c.fids.length === 1 && (typeof cart === 'undefined' || cart.length === 0);
    location.hash = solo ? `#renovar=${ids[0]}` : `#comprar=${c.fids.join(',')}`;
  });
}

setTimeout(async () => { if (!await hayPedidoEsperando()) await hayQueRenovar(); }, DEMORA);
