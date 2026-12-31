// ============================================================
// TIAGO STORE · Billeteras (panel)
// ============================================================
// Todo lo del saldo de los clientes (supabase/31-perfiles-y-billetera.sql
// y 32-avisos-de-billetera.sql), en un solo lugar:
//
//   · Arriba: recargas por revisar, el saldo que tienen tus clientes (lo
//     que todavía pueden gastar), los perfiles y lo acreditado en el mes.
//   · Los avisos de Telegram de la billetera, con su interruptor:
//     recargas nuevas y ventas con saldo. Los demás avisos, en Ajustes.
//   · Las RECARGAS: la foto del comprobante (privada: se abre con un
//     enlace firmado que vence en una hora), el monto, cómo pagó, el ID
//     y quién es. "Acreditar" suma el saldo; "Rechazar" pide el motivo,
//     que el cliente ve en su perfil.
//   · CARGAR O DESCONTAR SALDO: buscás al cliente por su WhatsApp, ves
//     su saldo y le sumás o le restás. Sumar porque te pagó (por
//     WhatsApp, en efectivo) cuenta como Recarga; si no tildás eso (un
//     regalo, una devolución) o si restás, queda como Ajuste. El motivo
//     lo ve el cliente en sus movimientos (33-cargar-saldo-a-mano.sql).
//   · Los PERFILES: saldo, cuánto recargó y gastó, cuándo entró. Desde
//     cada uno: sus movimientos, cargar o descontar saldo y darle una
//     contraseña nueva si se la olvidó (se la mandás por WhatsApp).
//
// El contador del menú son las recargas por revisar. Se pregunta
// cada minuto, aunque estés en otra vista.
// ============================================================

import { sbAdmin } from '../../js/supabase-config.js';
import { tengoPermiso, carteSinPermiso } from './admin-permiso.js';

const $ = id => document.getElementById(id);
const aviso = (t, tipo) => (window.avisoAdmin ? window.avisoAdmin(t, tipo) : console.log(t));
const escapar = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bs = n => `${(Number(n) || 0).toFixed(2)} Bs`;
const telLindo = wa => {
  const d = String(wa || '').replace(/\D/g, '').replace(/^591/, '');
  return d.length === 8 ? `${d.slice(0, 4)} ${d.slice(4)}` : String(wa || '');
};
const cuando = iso => {
  if (!iso) return '—';
  const f = new Date(iso);
  return f.toLocaleDateString('es-BO', { day: 'numeric', month: 'short' }) + ' ' +
         f.toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit' });
};

const ICO = {
  ok:     '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
  no:     '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
  wa:     '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5a8.5 8.5 0 0 1-12.3 7.6L3.5 20.5l1.3-4.3a8.5 8.5 0 1 1 15.7-4.7z"/></svg>',
  act:    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  foto:   '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3.2"/></svg>'
};

const ESTADOS = {
  revisando:  { txt: 'Por revisar', color: 'var(--warn-tinta)', bg: 'var(--warn-suave)' },
  acreditada: { txt: 'Acreditada',  color: '#15803d', bg: '#ecfdf3' },
  rechazada:  { txt: 'Rechazada',   color: 'var(--borrar)', bg: 'var(--borrar-suave)' }
};

let RESUMEN = null;
let RECARGAS = [];
let PERFILES = [];
let filtro = 'revisando';
let busqueda = '';
let abierto = null;        // el perfil con el detalle abierto
let cargado = false;
let cargando = false;


// ============================================================
// 1. ESTILOS
// ============================================================
const css = document.createElement('style');
css.textContent = `
  /* minmax(0, 1fr): sin esto la columna se estiraba al ancho de la tabla
     de perfiles y en el celular toda la sección quedaba más ancha que la
     pantalla. Así la tabla se desplaza dentro de su caja. */
  .bi-wrap { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .bi-wrap .resumen { margin-bottom: 0; }
  .bi-caja {
    background: var(--capa-tarjeta); -webkit-backdrop-filter: var(--capa-blur); backdrop-filter: var(--capa-blur);
    border: 1px solid var(--capa-canto); border-radius: var(--radio); box-shadow: var(--sombra);
    padding: 16px;
  }
  .bi-cab { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
  .bi-cab h3 { font-size: 15px; font-weight: 700; color: var(--tinta); }
  .bi-cab p { font-size: 12.5px; color: var(--tinta-suave); margin-top: 2px; }
  .bi-cab p a { color: var(--acento-oscuro); font-weight: 600; }
  /* Los filtros y el botón de actualizar: en el celular bajan a su
     propio renglón y, si no entran, los filtros se deslizan de costado */
  .bi-filtros { display: flex; gap: 8px; align-items: center; max-width: 100%; }
  .bi-seg { display: inline-flex; gap: 4px; padding: 3px; border-radius: 10px; background: var(--superficie-2);
            max-width: 100%; overflow-x: auto; scrollbar-width: none; }
  .bi-seg::-webkit-scrollbar { display: none; }
  .bi-seg button { flex: none; white-space: nowrap; border: none; background: none; padding: 6px 11px; border-radius: 8px;
                   font: inherit; font-size: 13px; font-weight: 600; color: var(--tinta-suave); cursor: pointer; }
  .bi-filtros .btn { flex: none; }
  .bi-seg button.on { background: linear-gradient(180deg, rgba(255,255,255,.92), rgba(255,255,255,.58)); color: var(--tinta);
                      box-shadow: inset 0 1px 0 #fff, 0 1px 3px rgba(20,22,26,.14); }

  .bi-avisos { list-style: none; display: grid; gap: 10px; margin: 0; padding: 0; }
  .bi-avisos li { display: flex; align-items: center; gap: 12px; }
  .bi-avisos li > div { flex: 1; min-width: 0; }
  .bi-avisos b { display: block; font-size: 14px; color: var(--tinta); }
  .bi-avisos small { display: block; font-size: 12.5px; color: var(--tinta-suave); }

  .bi-recargas { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 12px; }
  .bi-rec { display: flex; gap: 12px; padding: 12px; border-radius: 12px; background: var(--capa-caja); box-shadow: var(--canto-campo);
            border: 1px solid var(--separador); }
  .bi-foto { flex: none; width: 92px; height: 120px; border-radius: 10px; overflow: hidden; display: grid; place-items: center;
             background: var(--superficie-2); color: var(--tinta-tenue); border: 1px solid var(--separador); cursor: zoom-in; }
  .bi-foto img { width: 100%; height: 100%; object-fit: cover; }
  .bi-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .bi-monto { font-size: 20px; font-weight: 800; color: var(--tinta); font-variant-numeric: tabular-nums; }
  .bi-linea { font-size: 12.5px; color: var(--tinta-media); overflow-wrap: anywhere; }
  .bi-linea a { color: var(--info, #2563eb); text-decoration: none; }
  .bi-chip { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 700; }
  .bi-acciones { display: flex; gap: 6px; margin-top: auto; padding-top: 8px; flex-wrap: wrap; }
  .bi-acciones .btn { padding: 7px 11px; font-size: 13px; }
  /* La pregunta antes de acreditar o rechazar: en la misma tarjeta, en el
     lugar de los botones */
  .bi-pregunta { margin-top: 8px; padding: 10px 11px; border-radius: 10px; background: rgba(var(--acento-rgb),.09); }
  .bi-pregunta p { margin: 0 0 8px; font-size: 13px; line-height: 1.45; color: var(--tinta); }
  .bi-pregunta .bi-acciones { margin: 0; padding: 0; }
  .bi-pregunta .bi-acciones .btn { min-height: 38px; }
  .bi-pregunta .bi-motivos { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
  .bi-pregunta .bi-motivos button { padding: 6px 10px; border-radius: 99px; border: 1px solid var(--separador-2); background: var(--capa-campo);
                                    font: 500 12.5px var(--letra); color: var(--tinta-media); cursor: pointer; }
  .bi-pregunta .bi-motivos button.on { background: var(--oscuro-vidrio); border-color: transparent; color: #fff; }
  .bi-pregunta input { width: 100%; height: 38px; margin-bottom: 8px; padding: 0 10px; border-radius: 9px; border: 1px solid var(--separador-2);
                       background: var(--capa-campo); font: 400 14px var(--letra); color: var(--tinta); }
  .bi-pregunta.no { background: var(--borrar-suave); }

  .bi-vacio { padding: 26px 10px; text-align: center; color: var(--tinta-suave); font-size: 13.5px; }

  .bi-tabla td { vertical-align: middle; }
  .bi-der { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bi-saldo { font-weight: 800; color: var(--tinta); }
  .bi-fila { cursor: pointer; }
  .bi-fila.abierta > td { background: var(--superficie-2); }
  .bi-detalle td { background: var(--superficie-2); padding: 12px 16px 16px; }
  .bi-movs { list-style: none; display: grid; gap: 6px; max-height: 320px; overflow: auto; margin-top: 10px; }
  .bi-movs li { display: flex; gap: 10px; font-size: 13px; padding: 6px 0; border-top: 1px solid var(--separador); }
  .bi-movs li:first-child { border-top: none; }
  .bi-movs span:first-child { flex: 1; min-width: 0; }
  .bi-mas { color: #15803d; font-weight: 700; }
  .bi-menos { color: var(--borrar); font-weight: 700; }
  .bi-clave { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; padding: 10px 12px;
              border-radius: 10px; background: var(--capa-campo); border: 1px solid var(--separador); box-shadow: var(--canto-campo); font-size: 13px; }
  .bi-clave code { font-size: 16px; font-weight: 800; letter-spacing: .08em; color: var(--tinta); }
  @media (max-width: 700px) { .bi-oculto-movil { display: none; } }

  /* Cargar o descontar saldo */
  .bi-tel { display: flex; align-items: stretch; max-width: 340px; height: 44px; border-radius: 10px; overflow: hidden;
            border: 1px solid var(--separador-2); background: var(--capa-campo, #fff); }
  .bi-tel:focus-within { border-color: var(--tinta); box-shadow: 0 0 0 3px rgba(20,22,26,.08); }
  .bi-tel span { display: grid; place-items: center; padding: 0 12px; font-weight: 700; color: var(--tinta-media);
                 border-right: 1px solid var(--separador); background: var(--superficie-2); }
  .bi-tel input { flex: 1; min-width: 0; border: none; outline: none; background: none; padding: 0 12px;
                  font: inherit; font-size: 16px; letter-spacing: .04em; color: var(--tinta); }
  /* Al saltar acá desde una fila, que no quede tapado por la barra de arriba */
  #biCargar { scroll-margin-top: 76px; }
  /* El número y el botón Buscar, en el mismo renglón */
  .bi-buscar-fila { display: flex; gap: 8px; align-items: stretch; flex-wrap: wrap; max-width: 460px; }
  .bi-buscar-fila .bi-tel { flex: 1 1 220px; max-width: none; }
  .bi-buscar-fila .btn { height: 44px; padding: 0 20px; }
  .bi-sugeridos > small { display: block; font-size: 12.5px; color: var(--tinta-suave); margin-bottom: 6px; }
  /* + Sumar / − Restar en cada fila de la tabla de perfiles */
  .bi-acc { white-space: nowrap; text-align: right; }
  .bi-mini { display: inline-flex; align-items: center; justify-content: center; gap: 3px; height: 30px; padding: 0 10px;
             border-radius: 8px; border: 1px solid var(--separador-2); background: var(--capa-campo); box-shadow: var(--canto-campo); font: inherit; font-size: 12.5px;
             font-weight: 700; cursor: pointer; white-space: nowrap; }
  .bi-mini + .bi-mini { margin-left: 6px; }
  .bi-mini.sumar { color: #15803d; }
  .bi-mini.restar { color: var(--borrar); }
  .bi-mini:hover { border-color: currentColor; }
  /* Pantallas que no son anchas: solo + y −, y sin la última columna,
     así la tabla entra sin desplazarse de costado */
  @media (max-width: 1199px) {
    .bi-mini { width: 34px; padding: 0; font-size: 17px; }
    .bi-mini .bi-txt { display: none; }
    .bi-oculto-medio { display: none; }
  }
  .bi-wa { white-space: nowrap; }
  /* Celular angosto: el número va debajo del nombre, así entran el saldo y + − */
  .bi-wa-chico { display: none; font-size: 12px; color: var(--tinta-suave); white-space: nowrap; }
  @media (max-width: 420px) {
    .bi-tabla .bi-wa { display: none; }
    .bi-wa-chico { display: block; }
  }
  .bi-res { margin-top: 12px; }
  .bi-res .bi-vacio { padding: 10px 0; text-align: left; }
  .bi-elegir { display: flex; flex-wrap: wrap; gap: 6px; }
  .bi-elegir button { padding: 7px 11px; border-radius: 999px; border: 1px solid var(--separador-2); background: var(--capa-campo);
                      font: inherit; font-size: 13px; cursor: pointer; color: var(--tinta); }
  .bi-elegir button b { font-weight: 700; }
  .bi-quien { display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: 12px;
              background: rgba(255,255,255,.6); border: 1px solid var(--separador); }
  .bi-ini { flex: none; width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center;
            font-weight: 800; font-size: 18px; text-transform: uppercase; color: var(--acento-oscuro); background: var(--acento-pastilla); }
  .bi-quien > div { flex: 1; min-width: 0; }
  .bi-quien b { display: block; font-size: 15px; color: var(--tinta); }
  .bi-quien small { display: block; font-size: 12.5px; color: var(--tinta-suave); }
  .bi-quien .bi-ahora { text-align: right; }
  .bi-quien .bi-ahora b { font-size: 20px; font-variant-numeric: tabular-nums; }
  .bi-form { display: grid; grid-template-columns: auto 140px 1fr; gap: 10px; align-items: end; margin-top: 12px; }
  .bi-form label { display: block; font-size: 12px; font-weight: 600; color: var(--tinta-suave); margin-bottom: 4px; }
  .bi-form input[type=number], .bi-form input[type=text] { width: 100%; height: 40px; padding: 0 10px; border-radius: 10px;
            border: 1px solid var(--separador-2); background: var(--capa-campo, #fff); font: inherit; font-size: 15px; color: var(--tinta); }
  .bi-form .bi-seg { height: 40px; align-items: center; }
  .bi-form .bi-seg button.sumar.on { color: #15803d; }
  .bi-form .bi-seg button.restar.on { color: var(--borrar); }
  .bi-pie { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-top: 12px; }
  .bi-pie label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--tinta-media); cursor: pointer; }
  .bi-pie .bi-despues { font-size: 13px; color: var(--tinta-suave); }
  .bi-pie .bi-despues b { color: var(--tinta); }
  .bi-pie .btn { margin-left: auto; }
  .bi-hecho { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 12px; padding: 10px 12px;
              border-radius: 10px; background: rgba(34,197,94,.13); color: #15803d; font-size: 13.5px; font-weight: 600; }
  .bi-hecho .btn { margin-left: auto; }
  @media (max-width: 700px) {
    .bi-form { grid-template-columns: 1fr 1fr; }
    .bi-form > :first-child { grid-column: 1 / -1; }
    .bi-pie .btn { margin-left: 0; width: 100%; justify-content: center; }
  }
`;
document.head.appendChild(css);


// ============================================================
// 2. EL ESQUELETO
// ============================================================
$('vistaBilleteras').innerHTML = `
  <div class="bi-wrap">
    <section class="resumen" aria-label="Resumen de billeteras">
      <button type="button" class="metrica" data-ir-filtro="revisando" style="text-align:left;font:inherit;color:inherit;cursor:pointer">
        <div class="metrica-n warn" id="biMRev">–</div><div class="metrica-l">Recargas por revisar</div></button>
      <div class="metrica"><div class="metrica-n info" id="biMSaldo">–</div><div class="metrica-l">Saldo de tus clientes</div></div>
      <div class="metrica"><div class="metrica-n" id="biMPerf">–</div><div class="metrica-l" id="biMPerfL">Perfiles</div></div>
      <div class="metrica"><div class="metrica-n ok" id="biMMes">–</div><div class="metrica-l">Acreditado este mes</div></div>
    </section>

    <section class="bi-caja" aria-labelledby="biCarTit" id="biCargar">
      <div class="bi-cab"><div><h3 id="biCarTit">Cargar o descontar saldo</h3>
        <p>Escribí el WhatsApp del cliente y tocá Buscar: te aparece con su saldo para sumarle o restarle.
           Tiene que haber creado su perfil en la tienda.</p></div></div>
      <div class="bi-buscar-fila">
        <div class="bi-tel"><span>+591</span>
          <input id="biTel" type="tel" inputmode="numeric" maxlength="16" placeholder="7 123 4567" autocomplete="off"
                 aria-label="WhatsApp del cliente"></div>
        <button type="button" class="btn btn-primario" id="biBuscarTel">Buscar</button>
      </div>
      <div class="bi-res" id="biEncontrado"></div>
    </section>

    <section class="bi-caja" aria-labelledby="biAvTit">
      <div class="bi-cab"><div><h3 id="biAvTit">Avisos de Telegram de la billetera</h3>
        <p>Los demás avisos (pedidos nuevos, vencimientos, sin pagar) están en <a href="#ajustes" data-ir-vista="ajustes">Ajustes</a>.</p></div></div>
      <ul class="bi-avisos" id="biAvisos"><li><small>Cargando…</small></li></ul>
    </section>

    <section class="bi-caja" aria-labelledby="biRecTit">
      <div class="bi-cab">
        <div><h3 id="biRecTit">Recargas</h3><p>Mirá el comprobante y acreditá: el saldo le aparece al cliente en su perfil.</p></div>
        <div class="bi-filtros">
          <div class="bi-seg" role="tablist" aria-label="Filtrar recargas">
            <button type="button" data-filtro="revisando" class="on">Por revisar</button>
            <button type="button" data-filtro="acreditada">Acreditadas</button>
            <button type="button" data-filtro="rechazada">Rechazadas</button>
            <button type="button" data-filtro="todas">Todas</button>
          </div>
          <button class="btn btn-fantasma" id="biActualizar" type="button" title="Actualizar" aria-label="Actualizar">${ICO.act}</button>
        </div>
      </div>
      <div id="biRecargas" class="bi-recargas"><div class="bi-vacio">Cargando…</div></div>
    </section>

    <section class="bi-caja" aria-labelledby="biPerTit" style="padding-bottom:0">
      <div class="bi-cab">
        <div><h3 id="biPerTit">Perfiles y saldos</h3><p>Con + o − le sumás o restás saldo. Tocá el perfil para ver sus movimientos o darle una contraseña nueva.</p></div>
        <div class="buscador" id="biCajaBuscar" style="flex-basis:240px">
          <span class="lupa"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></span>
          <input type="search" id="biBuscar" placeholder="Buscar usuario o WhatsApp…" autocomplete="off">
        </div>
      </div>
      <div class="tabla-scroll" style="margin:0 -16px">
        <table class="bi-tabla">
          <thead><tr>
            <th>Usuario</th><th class="bi-wa">WhatsApp</th><th class="bi-der">Saldo</th>
            <th class="bi-der bi-oculto-movil">Recargado</th><th class="bi-der bi-oculto-movil">Gastado</th>
            <th class="bi-oculto-movil bi-oculto-medio">Último ingreso</th><th class="bi-acc">Cargar</th>
          </tr></thead>
          <tbody id="biPerfiles"><tr><td colspan="7"><div class="bi-vacio">Cargando…</div></td></tr></tbody>
        </table>
      </div>
    </section>
  </div>`;


// ============================================================
// 3. CARGAR
// ============================================================
async function cargarResumen() {
  const { data, error } = await sbAdmin.rpc('estado_billeteras');
  if (error) throw error;
  RESUMEN = data || {};
  const n = Number(RESUMEN.por_revisar) || 0;
  if (window.ponerContador) {
    window.ponerContador('billeteras', n, `${n} recarga${n === 1 ? '' : 's'} por revisar`);
  }
  return RESUMEN;
}

async function cargar() {
  if (cargando) return;
  cargando = true;
  const permiso = await tengoPermiso();
  if (!permiso.puede) {
    cargando = false;
    $('biRecargas').innerHTML = carteSinPermiso(permiso.motivo, 'bi-vacio');
    return;
  }
  try {
    const [, rec, per] = await Promise.all([
      cargarResumen(),
      sbAdmin.rpc('recargas_panel', { p_estado: filtro }),
      sbAdmin.rpc('perfiles_panel')
    ]);
    if (rec.error) throw rec.error;
    if (per.error) throw per.error;
    RECARGAS = rec.data || [];
    PERFILES = per.data || [];
    cargado = true;
    pintarResumen();
    pintarAvisos();
    await pintarRecargas();
    pintarPerfiles();
    if (!CAR.id) pintarCarga();
    // Llegó desde Clientes ("Saldo"): ese cliente, ya elegido
    if (pendienteWa) {
      const wa = pendienteWa;
      pendienteWa = null;
      const p = PERFILES.find(x => String(x.whatsapp) === String(wa));
      if (p) cargarA(p.id);
      else { $('biTel').value = String(wa).replace(/^591/, ''); CAR = { id: null, modo: 'sumar', hecho: null }; pintarCarga(); }
    }
  } catch (e) {
    const falta = e.code === 'PGRST202' || /could not find the function|does not exist/i.test(e.message || '');
    $('biRecargas').innerHTML = `<div class="bi-vacio">${falta
      ? 'Falta preparar la base: corré <code>supabase/31-perfiles-y-billetera.sql</code> y <code>32-avisos-de-billetera.sql</code>.'
      : 'No se pudo leer: ' + escapar(e.message)}</div>`;
    console.error('Billeteras:', e);
  } finally {
    cargando = false;
  }
}


// ============================================================
// 4. DIBUJAR
// ============================================================
function pintarResumen() {
  const r = RESUMEN || {};
  $('biMRev').textContent = r.por_revisar ?? '–';
  $('biMSaldo').textContent = bs(r.saldo_total);
  $('biMPerf').textContent = r.perfiles ?? '–';
  $('biMPerfL').textContent = `Perfiles · ${r.con_saldo || 0} con saldo`;
  $('biMMes').textContent = bs(r.acreditado_mes);
}

function interruptor(cual, prendido) {
  return `<button type="button" class="sw" role="switch" data-aviso-billetera="${cual}"
            aria-checked="${prendido ? 'true' : 'false'}" aria-labelledby="biAv-${cual}">
            <span class="sw-riel"><span class="sw-bola"></span></span></button>`;
}

function pintarAvisos() {
  const a = (RESUMEN && RESUMEN.avisos) || {};
  $('biAvisos').innerHTML = `
    <li><div><b id="biAv-recargas">Recargas nuevas</b>
      <small>${a.recargas ? 'Te llega el monto, cómo pagó y quién es, apenas sube el comprobante' : 'Apagado: las ves solo acá'}</small></div>
      ${interruptor('recargas', !!a.recargas)}</li>
    <li><div><b id="biAv-ventas_saldo">Ventas con saldo</b>
      <small>${a.ventas_saldo ? 'Cada compra pagada con saldo, y si quedó sin stock' : 'Apagado: no te avisa de lo que se paga con saldo'}</small></div>
      ${interruptor('ventas_saldo', !!a.ventas_saldo)}</li>`;
}

const botonesDeRecarga = r => `
  <div class="bi-acciones">
    <button type="button" class="btn btn-primario" data-acreditar>${ICO.ok}Acreditar ${bs(r.monto)}</button>
    <button type="button" class="btn btn-peligro" data-rechazar>${ICO.no}Rechazar</button>
  </div>`;

async function pintarRecargas() {
  const lista = RECARGAS;
  if (!lista.length) {
    $('biRecargas').innerHTML = `<div class="bi-vacio">${filtro === 'revisando'
      ? '✅ No hay recargas por revisar.' : 'No hay recargas acá.'}</div>`;
    return;
  }
  // Las fotos son privadas: enlaces firmados, de una hora
  const rutas = lista.map(r => r.foto).filter(Boolean);
  let firmadas = {};
  if (rutas.length) {
    const { data } = await sbAdmin.storage.from('comprobantes').createSignedUrls(rutas, 3600);
    (data || []).forEach(d => { if (d.signedUrl) firmadas[d.path] = d.signedUrl; });
  }

  $('biRecargas').innerHTML = lista.map(r => {
    const e = ESTADOS[r.estado] || { txt: r.estado, color: '#6b7280', bg: '#f3f4f6' };
    const url = r.foto ? firmadas[r.foto] : null;
    const wa = String(r.whatsapp || '').replace(/\D/g, '');
    const hola = encodeURIComponent(`Hola ${r.usuario}, te escribimos de Tiago Store por tu recarga #${r.numero} de ${bs(r.monto)}.`);
    return `<article class="bi-rec" data-recarga="${escapar(r.id)}">
      ${url ? `<a class="bi-foto" href="${escapar(url)}" target="_blank" rel="noopener" title="Ver el comprobante entero">
                 <img src="${escapar(url)}" alt="Comprobante de la recarga #${escapar(r.numero)}" loading="lazy"></a>`
            : `<div class="bi-foto">${ICO.foto}</div>`}
      <div class="bi-info">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="bi-monto">${bs(r.monto)}</span>
          <span class="bi-chip" style="color:${e.color};background:${e.bg}">${escapar(e.txt)}</span>
        </div>
        <div class="bi-linea"><b>#${escapar(r.numero)}</b> · ${r.metodo === 'binance' ? `Binance${r.usdt ? ` (${Number(r.usdt).toFixed(2)} USDT)` : ''}` : 'QR Bolivianos'}</div>
        ${r.referencia ? `<div class="bi-linea">ID: <b>${escapar(r.referencia)}</b></div>` : ''}
        <div class="bi-linea"><b>${escapar(r.usuario)}</b> · <a href="https://wa.me/${wa}?text=${hola}" target="_blank" rel="noopener">${escapar(telLindo(r.whatsapp))}</a></div>
        <div class="bi-linea">${cuando(r.enviada_en || r.creada_en)} · saldo ahora ${bs(r.saldo)}</div>
        ${r.estado === 'rechazada' && r.motivo ? `<div class="bi-linea">Motivo: ${escapar(r.motivo)}</div>` : ''}
        ${r.estado !== 'revisando' && r.resuelta_por ? `<div class="bi-linea">${escapar(r.resuelta_por.replace(/^panel:/, ''))} · ${cuando(r.resuelta_en)}</div>` : ''}
        ${r.estado === 'revisando' ? `<div data-botones>${botonesDeRecarga(r)}</div>` : ''}
      </div>
    </article>`;
  }).join('');
}

function pintarPerfiles() {
  const q = busqueda.trim().toLowerCase();
  const lista = PERFILES.filter(p => !q ||
    String(p.usuario).toLowerCase().includes(q) || String(p.whatsapp).includes(q.replace(/\D/g, '') || '~'));
  if (!lista.length) {
    $('biPerfiles').innerHTML = `<tr><td colspan="7"><div class="bi-vacio">${PERFILES.length
      ? 'Ningún perfil con esa búsqueda.' : 'Todavía nadie creó su perfil.'}</div></td></tr>`;
    return;
  }
  $('biPerfiles').innerHTML = lista.map(p => {
    const abiertaAca = abierto === p.id;
    return `<tr class="bi-fila${abiertaAca ? ' abierta' : ''}" data-perfil="${escapar(p.id)}" tabindex="0" aria-expanded="${abiertaAca}">
        <td><b>${escapar(p.usuario)}</b>${p.bloqueado ? ' <span class="bi-chip" style="color:var(--warn-tinta);background:var(--warn-suave)">Bloqueado 15 min</span>' : ''}
          <small class="bi-wa-chico">${escapar(telLindo(p.whatsapp))}</small></td>
        <td class="bi-wa">${escapar(telLindo(p.whatsapp))}</td>
        <td class="bi-der bi-saldo">${bs(p.saldo)}</td>
        <td class="bi-der bi-oculto-movil">${bs(p.recargado)}</td>
        <td class="bi-der bi-oculto-movil">${bs(p.gastado)}</td>
        <td class="bi-oculto-movil bi-oculto-medio">${cuando(p.ultimo_ingreso)}</td>
        <td class="bi-acc">
          <button type="button" class="bi-mini sumar" data-cargar="sumar" title="Sumarle saldo a ${escapar(p.usuario)}"
                  aria-label="Sumarle saldo a ${escapar(p.usuario)}">+<span class="bi-txt">Sumar</span></button><button
                  type="button" class="bi-mini restar" data-cargar="restar" title="Restarle saldo a ${escapar(p.usuario)}"
                  aria-label="Restarle saldo a ${escapar(p.usuario)}">−<span class="bi-txt">Restar</span></button></td>
      </tr>${abiertaAca ? `<tr class="bi-detalle"><td colspan="7" id="biDetalle">Cargando…</td></tr>` : ''}`;
  }).join('');
  if (abierto && lista.some(p => p.id === abierto)) pintarDetalle(abierto);
}

async function pintarDetalle(id) {
  const p = PERFILES.find(x => x.id === id);
  const caja = $('biDetalle');
  if (!p || !caja) return;
  const { data, error } = await sbAdmin.rpc('movimientos_panel', { p_perfil: id });
  if (!$('biDetalle') || abierto !== id) return;
  const movs = error ? [] : (data || []);
  const wa = String(p.whatsapp || '').replace(/\D/g, '');
  caja.innerHTML = `
    <div style="display:flex;gap:8px;flex-wrap:wrap">
      <button type="button" class="btn btn-fantasma" data-ajustar>Cargar o descontar saldo</button>
      <button type="button" class="btn btn-fantasma" data-clave>Nueva contraseña</button>
      <a class="btn btn-fantasma" href="https://wa.me/${wa}" target="_blank" rel="noopener">${ICO.wa}WhatsApp</a>
    </div>
    <div id="biClave"></div>
    ${error ? `<p class="bi-vacio">No se pudieron leer los movimientos: ${escapar(error.message)}</p>`
      : movs.length ? `<ul class="bi-movs">${movs.map(m => `<li>
            <span><b>${m.tipo === 'recarga' ? 'Recarga' : m.tipo === 'compra' ? 'Compra' : 'Ajuste'}</b> · ${escapar(m.detalle)}
              <small style="color:var(--tinta-suave)"> · ${cuando(m.creado_en)}${m.por && m.por !== 'cliente' ? ' · ' + escapar(m.por.replace(/^panel:/, '')) : ''}</small></span>
            <span class="${Number(m.monto) > 0 ? 'bi-mas' : 'bi-menos'}">${Number(m.monto) > 0 ? '+' : '−'}${bs(Math.abs(m.monto))}</span>
            <span class="bi-der" style="color:var(--tinta-suave)">${bs(m.saldo)}</span></li>`).join('')}</ul>`
      : '<p class="bi-vacio" style="padding:14px 0 0;text-align:left">Sin movimientos todavía.</p>'}`;
}


// ============================================================
// 5. ACCIONES
// ============================================================
// Antes de acreditar o rechazar se pregunta en la misma tarjeta, donde
// estaban los botones (hasta dic 2026 salían los cuadros grises del
// navegador). Es plata: por eso acá sí van dos toques.
const MOTIVOS_NO = ['No encontramos el pago', 'El monto no coincide', 'Comprobante repetido'];

function preguntar(id, que) {
  const r = RECARGAS.find(x => x.id === id);
  const caja = document.querySelector(`[data-recarga="${CSS.escape(id)}"] [data-botones]`);
  if (!r || !caja) return;
  const volver = '<button type="button" class="btn btn-fantasma" data-volver>Volver</button>';

  caja.innerHTML = que === 'acreditar' ? `
    <div class="bi-pregunta">
      <p>¿Te llegaron los <b>${bs(r.monto)}</b>${r.metodo === 'binance' && r.usdt ? ` (${Number(r.usdt).toFixed(2)} USDT)` : ''} a tu cuenta?
         ${escapar(r.usuario)} queda con <b>${bs(Number(r.saldo) + Number(r.monto))}</b>.</p>
      <div class="bi-acciones">
        <button type="button" class="btn btn-primario" data-acreditar-si>Sí, acreditar</button>${volver}
      </div>
    </div>` : `
    <div class="bi-pregunta no">
      <p>¿Por qué la rechazás? Lo ve ${escapar(r.usuario)} en su perfil.</p>
      <div class="bi-motivos">${MOTIVOS_NO.map((m, i) =>
        `<button type="button" data-motivo${i ? '' : ' class="on"'}>${m}</button>`).join('')}</div>
      <input type="text" maxlength="120" placeholder="O escribilo con tus palabras" aria-label="Otro motivo">
      <div class="bi-acciones">
        <button type="button" class="btn btn-primario btn-peligro" data-rechazar-si>Rechazar</button>${volver}
      </div>
    </div>`;
  caja.querySelector('.btn').focus({ preventScroll: true });
}

async function acreditar(id, btn) {
  const r = RECARGAS.find(x => x.id === id);
  if (!r) return;
  btn.disabled = true;
  const { data, error } = await sbAdmin.rpc('acreditar_recarga', { p_id: id });
  if (error) { btn.disabled = false; aviso(`No se pudo acreditar: ${error.message}`, 'error'); return; }
  aviso(data && data.ya ? 'Ya estaba acreditada' : `✓ ${bs(r.monto)} acreditados a ${r.usuario}: ahora tiene ${bs(data.saldo)}`, 'ok');
  await cargar();
}

async function rechazar(id, btn) {
  const r = RECARGAS.find(x => x.id === id);
  if (!r) return;
  // Lo escrito a mano gana sobre lo elegido de la lista
  const caja = btn.closest('.bi-pregunta');
  const motivo = caja.querySelector('input').value.trim()
              || caja.querySelector('[data-motivo].on')?.textContent || MOTIVOS_NO[0];
  btn.disabled = true;
  const { error } = await sbAdmin.rpc('rechazar_recarga', { p_id: id, p_motivo: motivo });
  if (error) { btn.disabled = false; aviso(`No se pudo rechazar: ${error.message}`, 'error'); return; }
  aviso(`Recarga #${r.numero} rechazada`, 'ok');
  await cargar();
}

// ------------------------------------------------------------
// Cargar o descontar saldo: buscar por WhatsApp
// ------------------------------------------------------------
let CAR = { id: null, modo: 'sumar', hecho: null };

// Los números que escribió, sin el 591 de adelante
function soloDigitos(v) {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length > 8 && d.startsWith('591')) d = d.slice(3);
  return d;
}

function pintarCarga() {
  const caja = $('biEncontrado');
  const d = soloDigitos($('biTel').value);
  const elegido = CAR.id ? PERFILES.find(p => p.id === CAR.id) : null;

  if (!elegido) {
    if (d.length < 3) {
      if (!cargado) { caja.innerHTML = ''; return; }
      if (!PERFILES.length) {
        caja.innerHTML = '<div class="bi-vacio">Todavía nadie creó su perfil. Cuando lo creen, los buscás acá por su número.</div>';
        return;
      }
      // Los que entraron hace poco primero: suelen ser los que te escriben
      const recientes = [...PERFILES]
        .sort((a, b) => String(b.ultimo_ingreso || '').localeCompare(String(a.ultimo_ingreso || '')))
        .slice(0, 6);
      caja.innerHTML = `<div class="bi-sugeridos"><small>O tocá uno de tus clientes:</small>
        <div class="bi-elegir" role="list">${recientes.map(p =>
          `<button type="button" role="listitem" data-elegir="${escapar(p.id)}"><b>${escapar(p.usuario)}</b> · ${escapar(telLindo(p.whatsapp))} · ${bs(p.saldo)}</button>`).join('')}
        </div></div>`;
      return;
    }
    if (!cargado) { caja.innerHTML = '<div class="bi-vacio">Cargando los perfiles…</div>'; return; }
    const hay = PERFILES.filter(p => String(p.whatsapp).slice(3).includes(d));
    if (hay.length === 1 && (d.length >= 8 || hay[0].whatsapp.endsWith(d))) {
      CAR.id = hay[0].id;
      return pintarCarga();
    }
    if (!hay.length) {
      const link = 'https://santiago1338.github.io/Agente_01/perfil.html';
      caja.innerHTML = d.length >= 8
        ? `<div class="bi-vacio">Ningún perfil con el <b>+591 ${escapar(telLindo('591' + d))}</b>. El cliente tiene que crear su perfil en la tienda (Perfil → Crear mi perfil).
             <div style="margin-top:8px"><a class="btn btn-fantasma" target="_blank" rel="noopener"
               href="https://wa.me/591${escapar(d)}?text=${encodeURIComponent('¡Hola! Para cargarte saldo, primero creá tu perfil en Tiago Store (es gratis, con usuario y contraseña): ' + link)}">${ICO.wa}Mandarle el enlace para crear su perfil</a></div></div>`
        : '<div class="bi-vacio">Ningún perfil con esos números todavía…</div>';
      return;
    }
    caja.innerHTML = `<div class="bi-elegir" role="list">${hay.slice(0, 8).map(p =>
      `<button type="button" role="listitem" data-elegir="${escapar(p.id)}"><b>${escapar(p.usuario)}</b> · ${escapar(telLindo(p.whatsapp))} · ${bs(p.saldo)}</button>`).join('')}
      ${hay.length > 8 ? `<span class="bi-vacio" style="padding:6px">y ${hay.length - 8} más: seguí escribiendo</span>` : ''}</div>`;
    return;
  }

  const sumar = CAR.modo === 'sumar';
  caja.innerHTML = `
    <div class="bi-quien">
      <span class="bi-ini" aria-hidden="true">${escapar(Array.from(elegido.usuario)[0] || '?')}</span>
      <div><b>${escapar(elegido.usuario)}</b><small>+591 ${escapar(telLindo(elegido.whatsapp))}</small></div>
      <div class="bi-ahora"><small>Saldo ahora</small><b>${bs(elegido.saldo)}</b></div>
      <button type="button" class="btn btn-fantasma" data-otro title="Buscar otro cliente">Otro</button>
    </div>
    <div class="bi-form">
      <div><label>Qué hacés</label>
        <div class="bi-seg" role="tablist" aria-label="Sumar o restar">
          <button type="button" class="sumar${sumar ? ' on' : ''}" data-modo="sumar">+ Sumar</button>
          <button type="button" class="restar${sumar ? '' : ' on'}" data-modo="restar">− Restar</button>
        </div></div>
      <div><label for="biMonto">Monto (Bs)</label>
        <input id="biMonto" type="number" inputmode="decimal" min="0.01" max="5000" step="0.01" placeholder="50"></div>
      <div><label for="biNota">Motivo (lo ve el cliente)</label>
        <input id="biNota" type="text" maxlength="200" value="${sumar ? 'Recarga por WhatsApp' : 'Corrección'}"></div>
    </div>
    <div class="bi-pie">
      ${sumar ? `<label title="Si te pagó: cuenta como Recarga. Si es un regalo o una devolución, sacale el tilde.">
          <input type="checkbox" id="biEsRecarga" checked> Me pagó (cuenta como recarga)</label>` : ''}
      <span class="bi-despues" id="biDespues"></span>
      <button type="button" class="btn ${sumar ? 'btn-primario' : 'btn-peligro'}" id="biAplicar" disabled>${sumar ? 'Sumar saldo' : 'Restar saldo'}</button>
    </div>
    ${CAR.hecho ? `<div class="bi-hecho" role="status">${CAR.hecho.texto}
        <a class="btn btn-fantasma" href="${CAR.hecho.wa}" target="_blank" rel="noopener">${ICO.wa}Avisarle por WhatsApp</a></div>` : ''}`;
  $('biMonto').addEventListener('input', pintarDespues);
  pintarDespues();
}

function pintarDespues() {
  const p = PERFILES.find(x => x.id === CAR.id);
  const monto = Math.round(Number($('biMonto')?.value || 0) * 100) / 100;
  const btn = $('biAplicar');
  if (!p || !btn) return;
  const sumar = CAR.modo === 'sumar';
  const despues = Number(p.saldo) + (sumar ? monto : -monto);
  const valido = monto > 0 && monto <= 5000 && despues >= 0;
  btn.disabled = !valido;
  btn.textContent = monto > 0 ? `${sumar ? 'Sumar' : 'Restar'} ${bs(monto)}` : (sumar ? 'Sumar saldo' : 'Restar saldo');
  $('biDespues').innerHTML = monto > 0
    ? (despues < 0 ? `<span style="color:var(--error)">No le alcanza: tiene ${bs(p.saldo)}</span>`
                   : `Queda con <b>${bs(despues)}</b>`)
    : '';
}

async function aplicarCarga() {
  const p = PERFILES.find(x => x.id === CAR.id);
  if (!p) return;
  const sumar = CAR.modo === 'sumar';
  const monto = Math.round(Number($('biMonto').value || 0) * 100) / 100;
  const nota = $('biNota').value.trim() || (sumar ? 'Recarga por WhatsApp' : 'Corrección');
  const esRecarga = sumar && !!$('biEsRecarga')?.checked;
  if (!(monto > 0)) return;
  if (!confirm(`¿${sumar ? 'Sumar' : 'Restar'} ${bs(monto)} ${sumar ? 'a' : 'de'} ${p.usuario}?\n\n` +
               `Saldo: ${bs(p.saldo)} → ${bs(Number(p.saldo) + (sumar ? monto : -monto))}\n` +
               `Motivo: ${nota}${sumar ? (esRecarga ? ' (recarga)' : ' (ajuste)') : ''}`)) return;

  const btn = $('biAplicar');
  btn.disabled = true;
  const { data, error } = await sbAdmin.rpc('ajustar_saldo', {
    p_perfil: p.id, p_monto: sumar ? monto : -monto, p_nota: nota, p_tipo: esRecarga ? 'recarga' : 'ajuste'
  });
  if (error) { btn.disabled = false; aviso(`No se pudo: ${error.message}`, 'error'); return; }

  const wa = String(p.whatsapp || '').replace(/\D/g, '');
  const msj = sumar
    ? `Hola ${p.usuario}, te cargamos ${bs(monto)} en tu billetera de Tiago Store. Tu saldo ahora es ${bs(data.saldo)}. ¡Ya podés comprar con un toque!`
    : `Hola ${p.usuario}, te descontamos ${bs(monto)} de tu billetera de Tiago Store (${nota}). Tu saldo ahora es ${bs(data.saldo)}.`;
  CAR.hecho = {
    texto: `✓ ${sumar ? 'Sumaste' : 'Restaste'} ${bs(monto)}: ${escapar(p.usuario)} tiene ${bs(data.saldo)}`,
    wa: `https://wa.me/${wa}?text=${encodeURIComponent(msj)}`
  };
  aviso(`✓ Saldo de ${p.usuario}: ${bs(data.saldo)}`, 'ok');
  await cargar();          // las cifras, la tabla y este recuadro, con el saldo nuevo
  pintarCarga();
}

// El botón Buscar (y Enter en el número)
function buscarTel() {
  if (CAR.id) { $('biMonto')?.focus(); return; }
  const d = soloDigitos($('biTel').value);
  if (d.length < 3) {
    aviso('Escribí el WhatsApp del cliente', 'error');
    $('biTel').focus();
    return;
  }
  // Tocó Buscar: si un solo cliente tiene esos números, es ese
  const hay = PERFILES.filter(p => String(p.whatsapp).slice(3).includes(d));
  if (hay.length === 1) CAR = { id: hay[0].id, modo: 'sumar', hecho: null };
  pintarCarga();
  if (CAR.id) setTimeout(() => $('biMonto')?.focus(), 50);
}

// Desde la fila de un perfil: lo pone en el recuadro de arriba
function cargarA(id, modo = 'sumar') {
  const p = PERFILES.find(x => x.id === id);
  if (!p) return;
  CAR = { id, modo: modo === 'restar' ? 'restar' : 'sumar', hecho: null };
  $('biTel').value = telLindo(p.whatsapp);
  pintarCarga();
  $('biCargar').scrollIntoView({ behavior: 'smooth', block: 'start' });
  setTimeout(() => $('biMonto')?.focus({ preventScroll: true }), 350);
}

async function nuevaClave(id) {
  const p = PERFILES.find(x => x.id === id);
  if (!p || !confirm(`¿Darle una contraseña nueva a ${p.usuario}?\n\nLa de ahora deja de servir y se le cierran las sesiones abiertas.`)) return;
  const { data, error } = await sbAdmin.rpc('nueva_clave_perfil', { p_perfil: id });
  if (error) { aviso(`No se pudo: ${error.message}`, 'error'); return; }
  const wa = String(p.whatsapp || '').replace(/\D/g, '');
  const msj = encodeURIComponent(`Hola ${p.usuario}, tu nueva contraseña de Tiago Store es: ${data}\n` +
                                 'Entrá a tu perfil y cambiala por una tuya desde "Cambiar contraseña".');
  $('biClave').innerHTML = `<div class="bi-clave">Nueva contraseña: <code>${escapar(data)}</code>
      <button type="button" class="btn btn-fantasma" data-copiar="${escapar(data)}">Copiar</button>
      <a class="btn btn-primario" href="https://wa.me/${wa}?text=${msj}" target="_blank" rel="noopener">${ICO.wa}Mandársela por WhatsApp</a></div>`;
  aviso('Contraseña nueva lista: mandásela', 'ok');
}

async function cambiarAviso(btn) {
  const cual = btn.dataset.avisoBilletera;
  const prender = btn.getAttribute('aria-checked') !== 'true';
  btn.disabled = true;
  btn.setAttribute('aria-checked', String(prender));
  const { data, error } = await sbAdmin.rpc('poner_aviso_billetera', { p_aviso: cual, p_prendido: prender });
  btn.disabled = false;
  if (error) {
    btn.setAttribute('aria-checked', String(!prender));
    aviso(`No se pudo cambiar: ${error.message}`, 'error');
    return;
  }
  aviso(data || (prender ? 'Prendido' : 'Apagado'), 'ok');
  await cargarResumen();
  pintarAvisos();
  // Si Ajustes está abierto, que se entere
  document.dispatchEvent(new CustomEvent('avisos-billetera-cambiados'));
}

$('vistaBilleteras').addEventListener('click', e => {
  const t = e.target;
  const seg = t.closest('[data-filtro]');
  if (seg && seg.closest('.bi-seg')) {
    filtro = seg.dataset.filtro;
    document.querySelectorAll('#vistaBilleteras .bi-seg button').forEach(b => b.classList.toggle('on', b === seg));
    cargar();
    return;
  }
  if (t.closest('[data-ir-filtro]')) {
    filtro = 'revisando';
    document.querySelectorAll('#vistaBilleteras .bi-seg button').forEach(b => b.classList.toggle('on', b.dataset.filtro === 'revisando'));
    cargar();
    return;
  }
  const sw = t.closest('[data-aviso-billetera]');
  if (sw) { cambiarAviso(sw); return; }
  const rapido = t.closest('[data-cargar]');
  if (rapido) { const f = rapido.closest('.bi-fila'); if (f) cargarA(f.dataset.perfil, rapido.dataset.cargar); return; }
  if (t.closest('#biBuscarTel')) { buscarTel(); return; }
  const rec = t.closest('[data-recarga]');
  if (rec && t.closest('[data-acreditar]'))    { preguntar(rec.dataset.recarga, 'acreditar'); return; }
  if (rec && t.closest('[data-rechazar]'))     { preguntar(rec.dataset.recarga, 'rechazar'); return; }
  if (rec && t.closest('[data-acreditar-si]')) { acreditar(rec.dataset.recarga, t.closest('button')); return; }
  if (rec && t.closest('[data-rechazar-si]'))  { rechazar(rec.dataset.recarga, t.closest('button')); return; }
  if (rec && t.closest('[data-motivo]')) {
    rec.querySelectorAll('[data-motivo]').forEach(b => b.classList.toggle('on', b === t.closest('[data-motivo]')));
    rec.querySelector('.bi-pregunta input').value = '';     // elegir de la lista pisa lo escrito
    return;
  }
  if (rec && t.closest('[data-volver]')) {
    const r = RECARGAS.find(x => x.id === rec.dataset.recarga);
    if (r) rec.querySelector('[data-botones]').innerHTML = botonesDeRecarga(r);
    return;
  }
  if (t.closest('[data-ajustar]')) { cargarA(abierto); return; }
  const elegir = t.closest('[data-elegir]');
  if (elegir) { CAR = { id: elegir.dataset.elegir, modo: 'sumar', hecho: null }; pintarCarga(); return; }
  const modo = t.closest('[data-modo]');
  if (modo) { CAR.modo = modo.dataset.modo; CAR.hecho = null; pintarCarga(); return; }
  if (t.closest('[data-otro]')) { CAR = { id: null, modo: 'sumar', hecho: null }; $('biTel').value = ''; pintarCarga(); $('biTel').focus(); return; }
  if (t.closest('#biAplicar')) { aplicarCarga(); return; }
  if (t.closest('[data-clave]')) { nuevaClave(abierto); return; }
  const copiar = t.closest('[data-copiar]');
  if (copiar) { navigator.clipboard?.writeText(copiar.dataset.copiar).then(() => aviso('Copiada', 'ok')); return; }
  if (t.closest('#biActualizar')) { cargar(); return; }
  const fila = t.closest('.bi-fila');
  if (fila) {
    abierto = abierto === fila.dataset.perfil ? null : fila.dataset.perfil;
    pintarPerfiles();
  }
});
$('vistaBilleteras').addEventListener('keydown', e => {
  const fila = e.target.closest && e.target.closest('.bi-fila');
  if (fila && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); fila.click(); }
});
$('biBuscar').addEventListener('input', e => { busqueda = e.target.value; pintarPerfiles(); });
// Escribir el motivo a mano suelta el de la lista; si lo borrás, vuelve el primero
$('biRecargas').addEventListener('input', e => {
  const caja = e.target.closest('.bi-pregunta');
  if (!caja) return;
  const escrito = !!e.target.value.trim();
  const hay = caja.querySelector('[data-motivo].on');
  if (escrito) hay?.classList.remove('on');
  else if (!hay) caja.querySelector('[data-motivo]').classList.add('on');
});
$('biTel').addEventListener('input', () => { CAR = { id: null, modo: 'sumar', hecho: null }; pintarCarga(); });
$('biTel').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); buscarTel(); }
});


// ============================================================
// 6. CUÁNDO SE CARGA
// ============================================================
document.addEventListener('vista-cambiada', e => {
  if (e.detail.vista === 'billeteras') cargar();
});

// Desde otra sección (Clientes → "Saldo"): abre Billeteras con ese
// WhatsApp ya elegido en "Cargar o descontar saldo"
let pendienteWa = null;
window.billeteraCargarA = wa => {
  pendienteWa = String(wa || '').replace(/\D/g, '');
  if (window.abrirVistaAdmin) window.abrirVistaAdmin('billeteras');
  else location.hash = '#billeteras';
};
// Si entraste directo a #billeteras
if (location.hash === '#billeteras') cargar();

// El contador del menú: cada minuto, aunque estés en otra vista
async function mirarContador() {
  if (document.hidden) return;
  const permiso = await tengoPermiso();
  if (!permiso.puede) return;
  try {
    await cargarResumen();
    // Si la vista está abierta y apareció una recarga nueva, se redibuja
    // (salvo que estés contestando una: al terminar se actualiza sola)
    if (!$('vistaBilleteras').hidden && cargado && filtro === 'revisando' &&
        !document.querySelector('#biRecargas .bi-pregunta') &&
        (Number(RESUMEN.por_revisar) || 0) !== RECARGAS.length) cargar();
  } catch { /* sin la base nueva todavía: nada */ }
}
mirarContador();
setInterval(mirarContador, 60000);
