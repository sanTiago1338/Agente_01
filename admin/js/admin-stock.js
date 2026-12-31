// ============================================================
// TIAGO STORE · Stock de cuentas (panel)
// ============================================================
// La vista 🔑 Stock: las cuentas compradas por lote que esperan comprador.
// Es de donde confirmar_pago() saca lo que le entrega al cliente.
//
// POR QUÉ ESTE MÓDULO NO PASA POR js/panel-datos.js
//   Los otros módulos del panel importan del interruptor, porque productos
//   y juegos existen en las dos bases. Las cuentas NO: son una tabla que
//   solo existe en Supabase. Un interruptor que solo tiene un lado no es
//   un interruptor, así que este archivo le habla a Supabase de frente.
//
// SOLO PLATAFORMAS, NO JUEGOS
//   Esta vista lista productos y nunca juegos. Una plataforma se entrega
//   dando una cuenta (usuario y clave), y eso se puede tener guardado
//   esperando comprador. Una recarga de juego no: ahí se le carga saldo a
//   la cuenta del cliente con SU ID de jugador, que recién se sabe cuando
//   el cliente lo escribe. No hay stock posible de eso.
//   Las recargas siguen con su flujo de WhatsApp en recarga-juegos.html.
//
// LO MÁS IMPORTANTE DE ACÁ
//   Esta pantalla muestra contraseñas reales en la pantalla de alguien.
//   Por eso las credenciales van tapadas por defecto y hay que tocar para
//   verlas: alcanza con que alguien te mire el monitor de reojo.
// ============================================================

import { sbAdmin } from '../../js/supabase-config.js';
import { tengoPermiso, carteSinPermiso } from './admin-permiso.js';

const $ = id => document.getElementById(id);
const aviso = (t, tipo) => (window.avisoAdmin ? window.avisoAdmin(t, tipo) : console.log(t));

const escapar = s => String(s ?? '').replace(/[&<>"]/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Lo que se lee de la base en cada refresco
let PRODUCTOS = [];   // [{ id, nombre, imagen, descripcion, categoria, activo, rebaja_auto, precio, ... }]
let CUENTAS   = [];   // [{ id, producto_id, estado, costo, ... }]
let VENDIDAS  = new Map();   // producto_id -> unidades pagadas en los últimos 30 días
let REBAJAS   = new Map();   // producto_id -> Bs que baja hoy (solo los que bajan algo)
let abierto   = null; // qué producto está desplegado en la lista
let verDadas  = null; // de qué producto se están mostrando las entregadas
let quitando  = null; // de qué lote por vencer se está preguntando "¿Borrar...?"

// El panel ya no pide ni muestra lo que costó cada cuenta (ni la ganancia
// que salía de eso): se sacó a pedido, el 30/9/2026. La columna "costo"
// sigue en la base con lo que se anotó antes, y la rebaja automática lo
// sigue usando de piso en esas cuentas; las nuevas se cargan sin costo.


// ============================================================
// 1. ESTILOS
// ============================================================
const css = document.createElement('style');
css.textContent = `
  .st-wrap { max-width: 1180px; margin: 0 auto; padding: 22px 20px 60px; }

  .st-barra {
    display: flex; align-items: center; gap: 12px;
    flex-wrap: wrap; margin-bottom: 20px;
  }
  .st-barra .buscador { flex: 1; min-width: 200px; }

  /* ---------- Filas por producto ---------- */
  .st-prod {
    background: var(--panel);
    border: 1px solid var(--borde);
    border-radius: 12px;
    margin-bottom: 10px;
    overflow: hidden;
  }
  .st-cab {
    display: flex; align-items: center; gap: 14px;
    padding: 13px 16px;
    cursor: pointer;
    user-select: none;
  }
  .st-cab:hover { background: var(--panel-2); }
  .st-cab img {
    width: 38px; height: 38px; flex: none;
    border-radius: 8px; object-fit: cover;
    background: var(--panel-2);
  }
  .st-nombre { flex: 1; min-width: 0; font-weight: 600; color: var(--tinta);
               overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

  /* Las pastillas y el botón viajan juntos. En una pantalla ancha se ven
     igual que cuando eran hermanos sueltos; en uno angosto se bajan de
     renglón los tres de una vez, en vez de robarle el ancho al nombre. */
  .st-acciones { display: flex; align-items: center; gap: 10px; flex: none; }

  .st-pill {
    font-size: 12px; font-weight: 700;
    padding: 3px 9px; border-radius: 99px;
    font-variant-numeric: tabular-nums;
    flex: none;
  }
  .st-pill.libre  { background: rgba(21,128,61,.11);  color: #15803d; }
  .st-pill.cero, .st-pill.ya { background: rgba(var(--alerta-rgb),.10); color: var(--alerta); }
  .st-pill.pronto { background: rgba(var(--warn-rgb),.14);    color: var(--warn-tinta); }
  .st-pill.dadas  { background: var(--panel-2);        color: var(--gris); }

  .st-flecha { color: var(--gris-dim); font-size: 13px; flex: none; transition: transform .15s; }
  .st-prod.abierto .st-flecha { transform: rotate(90deg); }

  /* ---------- Cuentas de un producto ---------- */
  /* Renglones finos: 30 px en vez de 39, sin el estado repetido en cada
     uno (ver filaDeCuenta) */
  .st-cuentas { border-top: 1px solid var(--borde); padding: 4px 0; }
  .st-cuenta {
    display: flex; align-items: center; gap: 12px;
    padding: 5px 16px 5px 68px;
    font-size: 13px;
    border-bottom: 1px solid var(--borde);
  }
  .st-cuenta:last-child { border-bottom: none; }
  .st-cuenta .dato { color: var(--gris-dim); font-size: 12px; flex: none; }

  /* "22 entregadas · Ver": las vendidas, plegadas en un solo renglón */
  .st-ver-dadas {
    display: flex; align-items: center; gap: 8px;
    width: 100%;
    padding: 7px 16px 7px 68px;
    background: none; border: none;
    border-bottom: 1px solid var(--borde);
    font: inherit; font-size: 13px; font-weight: 600;
    color: var(--gris); text-align: left; cursor: pointer;
  }
  .st-ver-dadas:last-child { border-bottom: none; }
  .st-ver-dadas:hover { background: var(--panel-2); }
  .st-ver-dadas .flecha { font-size: 11px; transition: transform .15s; }
  .st-ver-dadas[aria-expanded="true"] .flecha { transform: rotate(90deg); }
  .st-ver-dadas .accion { margin-left: auto; font-size: 12px; color: var(--acento); }
  .st-dadas .st-cuenta .usuario { color: var(--gris); }
  .st-cuenta .usuario {
    flex: 1; min-width: 0;
    font-family: ui-monospace, Consolas, monospace;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .st-estado { font-size: 11.5px; font-weight: 700; letter-spacing: .04em;
               text-transform: uppercase; flex: none; }
  .st-estado.libre     { color: #15803d; }
  .st-estado.entregada { color: var(--gris-dim); }

  /* La contraseña tapada hasta que la pidan */
  .st-clave {
    font-family: ui-monospace, Consolas, monospace;
    background: var(--panel-2);
    padding: 1px 7px; border-radius: 6px;
    cursor: pointer; flex: none;
    border: 1px solid var(--borde);
    font-size: 12.5px; line-height: 1.35;
  }
  .st-clave.tapada { color: transparent; text-shadow: 0 0 7px rgba(20,22,26,.55); }
  .st-clave:hover  { border-color: var(--acento); }

  .st-mini {
    background: none; border: 1px solid var(--borde);
    color: var(--gris); border-radius: 7px;
    padding: 4px 9px; font-size: 12px; cursor: pointer;
    font-family: inherit; flex: none;
  }
  .st-mini:hover { border-color: var(--acento); color: var(--acento); }
  .st-mini[data-anular]:hover { border-color: var(--borrar); color: var(--borrar); }
  .st-mini.seguro, .st-mini.seguro:hover { background: var(--brillo), var(--borrar); border-color: var(--borrar); color: #fff; }

  .st-vacio { padding: 46px 20px; text-align: center; color: var(--gris-dim); }
  .st-vacio .emo { font-size: 40px; margin-bottom: 10px; }

  /* ---------- Modal de carga ---------- */
  .st-fondo {
    position: fixed; inset: 0; z-index: 60;
    background: rgba(20,22,26,.42); backdrop-filter: blur(3px);
    display: none; overflow-y: auto; padding: 24px 16px;
  }
  .st-fondo.abierto { display: block; }
  .st-modal {
    max-width: 660px; margin: 0 auto;
    background: var(--panel); border: 1px solid var(--borde);
    border-radius: 15px; box-shadow: var(--sombra-alta);
  }
  .st-modal h3 { margin: 0; font-size: 17px; color: var(--tinta); }
  .st-mcab {
    display: flex; align-items: center; gap: 12px;
    padding: 18px 22px; border-bottom: 1px solid var(--borde);
  }
  .st-mcuerpo { padding: 20px 22px; }
  .st-mpie {
    display: flex; gap: 10px; justify-content: flex-end;
    padding: 16px 22px; border-top: 1px solid var(--borde);
  }
  .st-campo { margin-bottom: 15px; }
  .st-campo label {
    display: block; font-size: 12.5px; font-weight: 600;
    color: var(--gris); margin-bottom: 6px;
  }
  .st-campo input, .st-campo select, .st-campo textarea {
    width: 100%; padding: 10px 12px;
    background: var(--panel-2); border: 1px solid var(--borde);
    border-radius: 8px; color: var(--texto);
    font-size: 14px; font-family: inherit;
  }
  .st-campo textarea {
    font-family: ui-monospace, Consolas, monospace;
    font-size: 13px; min-height: 150px; resize: vertical; line-height: 1.6;
  }
  .st-campo input:focus, .st-campo select:focus, .st-campo textarea:focus {
    outline: none; border-color: var(--acento);
  }
  .st-fila2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

  .st-ayuda { font-size: 12.5px; color: var(--gris-dim); margin-top: 5px; line-height: 1.5; }

  /* Vista previa de lo que se va a cargar */
  .st-previa {
    border: 1px solid var(--borde); border-radius: 9px;
    max-height: 210px; overflow-y: auto; margin-top: 4px;
  }
  .st-previa table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .st-previa th {
    position: sticky; top: 0; background: var(--panel-2);
    text-align: left; padding: 7px 10px; font-size: 11px;
    text-transform: uppercase; letter-spacing: .06em; color: var(--gris-dim);
  }
  .st-previa td {
    padding: 6px 10px; border-top: 1px solid var(--borde);
    font-family: ui-monospace, Consolas, monospace;
    max-width: 170px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .st-previa tr.mala td { background: rgba(var(--error-rgb),.10); color: var(--warn-tinta); }

  .st-resumen-previa { font-size: 13px; margin-top: 9px; font-weight: 600; }
  .st-resumen-previa .bien { color: #15803d; }
  .st-resumen-previa .mal  { color: var(--error); }

  /* ---------- Te conviene cargar ----------
     Lo que más se vende y no tiene cuentas: ahí es donde la entrega
     automática rinde más. */
  .st-sugerir {
    background: var(--panel); border: 1px solid var(--borde);
    border-radius: 12px; padding: 14px 16px 6px; margin-bottom: 18px;
  }
  .st-sugerir h3 { margin: 0; font-size: 15px; color: var(--tinta); }
  .st-sugerir .sub { margin: 3px 0 8px; font-size: 12.5px; color: var(--gris-dim); line-height: 1.5; }
  .st-sug {
    display: flex; align-items: center; gap: 12px;
    padding: 9px 0; border-top: 1px solid var(--borde); font-size: 13.5px;
  }
  .st-sug .nom {
    flex: 1; min-width: 0; font-weight: 600; color: var(--tinta);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .st-sug .vendidas { color: var(--gris); font-size: 12.5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .st-sugerir .bien { padding: 10px 0 12px; border-top: 1px solid var(--borde); font-size: 13px; color: #15803d; }

  /* ---------- Cuentas por vencer ----------
     Violeta las vencidas y las de 5 días o menos, ámbar hasta 10. Los
     mismos colores en el renglón de cada cuenta. */
  .st-tramo { margin: 8px 0 4px; font-size: 12.5px; font-weight: 700; color: var(--tinta); }
  .st-sug + .st-tramo { margin-top: 12px; }
  .st-dias { flex: none; font-size: 12px; color: var(--gris); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .st-dias.ya     { color: var(--alerta); font-weight: 700; }
  .st-dias.pronto { color: var(--warn-tinta); font-weight: 700; }
  .st-botones { flex: none; display: flex; gap: 12px; }
  .st-sug small, .st-tramo small { font-size: 12px; font-weight: 400; color: var(--gris); }
  .st-sug.pregunta .nom { white-space: normal; line-height: 1.4; }
  .st-sug.pregunta small { display: block; }

  /* ---------- Rebaja automática ----------
     Se prende desde acá porque depende del stock: baja el precio mientras
     queden cuentas sin vender (ver supabase/05-cobros.sql, sección 13). */
  .st-rebaja {
    display: inline-flex; align-items: center; gap: 6px; flex: none;
    background: none; border: 1px solid var(--borde); color: var(--gris);
    border-radius: 99px; padding: 3px 11px 3px 4px;
    font: inherit; font-size: 12px; font-weight: 700; cursor: pointer;
  }
  .st-rebaja:hover { border-color: rgba(21,128,61,.45); }
  .st-rebaja.on { color: #15803d; border-color: rgba(21,128,61,.35); background: var(--luz-etiqueta), rgba(21,128,61,.14); }
  .st-rebaja:disabled { opacity: .6; cursor: wait; }
  /* El interruptor, a la izquierda de la palabra: gris apagado, verde prendido */
  .st-rebaja .knob, .st-switch .knob {
    position: relative; flex: none;
    width: 24px; height: 14px; border-radius: 99px;
    background: linear-gradient(180deg, rgba(255,255,255,.1), rgba(255,255,255,.34)), var(--riel, rgba(20,22,26,.2));
    box-shadow: inset 0 1px 2px rgba(16,24,40,.2), inset 0 -1px 0 rgba(255,255,255,.45); transition: background .15s;
  }
  .st-rebaja .knob::after, .st-switch .knob::after {
    content: ''; position: absolute; top: 2px; left: 2px;
    width: 10px; height: 10px; border-radius: 50%;
    background: linear-gradient(180deg, #fff, rgba(255,255,255,.84)); box-shadow: 0 1px 2px rgba(0,0,0,.28), inset 0 1px 0 #fff;
    transition: transform .15s;
  }
  .st-rebaja.on .knob, .st-switch input:checked + .knob { --riel: #16a34a; }
  .st-rebaja.on .knob::after, .st-switch input:checked + .knob::after { transform: translateX(10px); }

  .st-rebaja-fila {
    padding: 10px 16px 10px 68px;
    background: rgba(21,128,61,.06); border-bottom: 1px solid var(--borde);
    font-size: 13px; line-height: 1.5; color: #14532d;
  }
  .st-rebaja-fila .falta { color: var(--warn); font-weight: 600; }

  /* El interruptor del modal de carga */
  .st-campo label.st-switch {
    display: flex; align-items: center; gap: 9px; margin: 0;
    font-size: 13.5px; font-weight: 700; color: var(--tinta); cursor: pointer;
  }
  .st-campo .st-switch input { position: absolute; opacity: 0; width: 1px; height: 1px; padding: 0; }
  .st-switch input:focus-visible + .knob { outline: 2px solid #16a34a; outline-offset: 2px; }

  @media (max-width: 640px) {
    .st-rebaja-fila { padding-left: 16px; }
    .st-acciones { flex-wrap: wrap; row-gap: 8px; }
    /* Tres números, uno al lado del otro (el de "Invertido" se fue con el costo) */
    #vistaStock .resumen { grid-template-columns: repeat(3, 1fr); }
    .st-sug { flex-wrap: wrap; gap: 6px 12px; }
    .st-sug .nom { flex: 1 1 100%; white-space: normal; }
    #stVencen .st-mini { min-height: 36px; padding: 6px 15px; font-size: 13px; }
    .st-botones { flex: 1 1 100%; }
    .st-sug.pregunta .st-mini { flex: 1; }
    .st-cuenta { padding-left: 16px; flex-wrap: wrap; row-gap: 4px; }
    .st-ver-dadas { padding-left: 16px; }
    .st-fila2  { grid-template-columns: 1fr; }

    /* El nombre del producto se lleva el primer renglón entero y puede
       ocupar dos líneas; las pastillas y el botón bajan al segundo.
       Antes competían por el mismo renglón y al nombre le quedaban 76 px:
       "Claude I…" — o directamente nada cuando había dos pastillas. */
    .st-cab { flex-wrap: wrap; gap: 9px 12px; padding: 12px 14px; }
    .st-nombre { white-space: normal; overflow: visible; line-height: 1.3; }
    .st-flecha { order: 2; margin-left: auto; }
    .st-acciones { order: 3; flex: 1 1 100%; padding-left: 50px; }
  }
`;
document.head.appendChild(css);


// ============================================================
// 2. LA VISTA
// ============================================================
$('vistaStock').innerHTML = `
  <div class="st-wrap">
    <section class="resumen" style="margin-bottom:22px;">
      <div class="metrica"><div class="metrica-n ok"   id="stLibres">–</div><div class="metrica-l">Cuentas libres</div></div>
      <div class="metrica"><div class="metrica-n"      id="stDadas">–</div><div class="metrica-l">Entregadas</div></div>
      <div class="metrica"><div class="metrica-n warn" id="stSinStock">–</div><div class="metrica-l">Productos sin stock</div></div>
    </section>

    <div class="st-barra">
      <div class="buscador">
        <span class="lupa"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></span>
        <input type="search" id="stBuscar" placeholder="Buscar producto…" autocomplete="off">
      </div>
      <button class="btn btn-fantasma" id="stRefrescar">↻ Actualizar</button>
      <button class="btn btn-primario" id="stCargar">+ Cargar cuentas</button>
    </div>

    <section class="st-sugerir" id="stVencen" hidden></section>
    <section class="st-sugerir" id="stSugerir" hidden></section>

    <div id="stLista"></div>
  </div>

  <!-- ===== Modal: cargar cuentas de a muchas ===== -->
  <div class="st-fondo" id="stFondo">
    <div class="st-modal">
      <div class="st-mcab">
        <h3>Cargar cuentas</h3>
      </div>
      <div class="st-mcuerpo">
        <div class="st-campo">
          <label for="stProducto">¿De qué producto son?</label>
          <select id="stProducto"></select>
        </div>

        <div class="st-fila2">
          <div class="st-campo">
            <label for="stSeparador">Separador</label>
            <select id="stSeparador">
              <option value="|">Barra vertical   a@b.com | clave</option>
              <option value=":">Dos puntos       a@b.com : clave</option>
              <option value=",">Coma             a@b.com , clave</option>
              <option value="	">Tabulación (pegado de Excel)</option>
            </select>
            <div class="st-ayuda">
              Elegí uno que tus contraseñas NO tengan adentro.
              Mirá la vista previa para confirmar que partió bien.
            </div>
          </div>
          <div class="st-campo">
            <label for="stVence">Vencen el (opcional)</label>
            <input type="date" id="stVence">
            <div class="st-ayuda">
              El panel te avisa 10 y 5 días antes, y las que vencen antes se
              entregan primero. <span id="stVenceAyuda"></span>
            </div>
          </div>
        </div>

        <!-- Arranca como está el producto: si ya la tenía prendida, sigue.
             Se guarda junto con las cuentas, al tocar "Cargar". -->
        <div class="st-campo">
          <label class="st-switch" for="stRebaja">
            <input type="checkbox" id="stRebaja">
            <span class="knob"></span>
            Rebaja automática para este producto
          </label>
          <div class="st-ayuda">
            Mientras queden cuentas sin vender, el precio baja <strong>2 Bs cada 3 días</strong>
            (contando desde la más vieja), hasta la mitad del precio como mucho. En la tienda
            se ve como oferta. Cuando se venden, vuelve a su precio.
          </div>
        </div>

        <div class="st-campo">
          <label for="stTexto">Una cuenta por línea</label>
          <textarea id="stTexto" spellcheck="false"
                    placeholder="usuario | clave | perfil | pin | nota&#10;&#10;juan@correo.com | Abc12345 | Perfil 1 | 1234&#10;maria@correo.com | Xyz98765 | Perfil 2"></textarea>
          <div class="st-ayuda">
            Solo <strong>usuario</strong> y <strong>clave</strong> son obligatorios.
            Perfil, PIN y nota son opcionales: dejá el hueco vacío si no aplican.
          </div>
        </div>

        <div class="st-campo" style="margin-bottom:0;">
          <label>Vista previa</label>
          <div class="st-previa" id="stPrevia"></div>
          <div class="st-resumen-previa" id="stResumenPrevia"></div>
        </div>
      </div>
      <div class="st-mpie">
        <button class="btn btn-fantasma" id="stCancelar">Cancelar</button>
        <button class="btn btn-primario" id="stGuardar" disabled>Cargar</button>
      </div>
    </div>
  </div>
`;


// ============================================================
// 3. LEER DE LA BASE
// ============================================================
async function cargarTodo() {
  // Igual que en ventas: RLS filtra en silencio, así que sin este chequeo
  // un usuario sin permiso vería "todavía no cargaste ninguna cuenta"
  // teniendo el stock lleno.
  const permiso = await tengoPermiso();
  if (!permiso.puede) {
    $('stLista').innerHTML = carteSinPermiso(permiso.motivo, 'st-vacio');
    ['stLibres','stDadas','stSinStock'].forEach(id => { $(id).textContent = '–'; });
    return;
  }

  $('stRefrescar').disabled = true;

  const hace30 = new Date(Date.now() - 30 * 864e5).toISOString();

  const [rProd, rCuentas, rVendidas, rRebajas] = await Promise.all([
    // La imagen vuelve a viajar acá: desde que están en Storage es una URL
    // de unos 100 bytes. Cuando eran base64 sumaban 17 MB y esta misma
    // consulta se cortaba por tiempo.
    // Alfabético, no por "orden".
    //
    // "orden" es el que manda en la TIENDA: define qué producto va primero
    // en la vidriera, y ahí tiene todo el sentido. Pero acá vos no estás
    // vendiendo, estás buscando: tenés 226 productos y querés encontrar
    // "Netflix" para cargarle cuentas. Buscar por orden comercial en una
    // lista de 226 es imposible; alfabético es donde el ojo ya sabe mirar.
    //
    // El order() de Postgres ordena por bytes, así que "Ángel" caería
    // después de "Zulu". Se reordena en JavaScript más abajo, con
    // localeCompare, que sí entiende tildes y ñ.
    //
    // suscripcion son los días del plan, para "Cuentas por vencer".
    //
    // descripcion, categoria y activo son para "Te conviene cargar": los
    // que piden el correo del cliente o son seguidores no se entregan con
    // stock, y los apagados no se venden.
    //
    // rebaja_auto y los precios son para el interruptor de la rebaja
    // automática y para mostrar a cuánto se vende hoy.
    sbAdmin.from('productos')
      .select('id, nombre, imagen, descripcion, suscripcion, categoria, activo, rebaja_auto, precio, precio_oferta, oferta')
      .order('nombre'),
    sbAdmin.from('cuentas').select('*').order('creada_en', { ascending: false }),
    // Lo que se vendió (pagado) en el último mes, una fila por cuenta. Las
    // compras de prueba no son ventas (supabase/20-modo-prueba.sql).
    sbAdmin.from('pedidos').select('producto_id').gte('pagado_en', hace30).eq('prueba', false),
    // Cuánto le toca hoy a cada producto con la rebaja prendida. La cuenta
    // la hace la base, que es la que cobra: acá solo se muestra.
    sbAdmin.rpc('rebajas_vigentes')
  ]);

  $('stRefrescar').disabled = false;

  if (rProd.error)    { fallo(rProd.error);    return; }
  if (rCuentas.error) { fallo(rCuentas.error); return; }

  // Si falla lo vendido no se corta nada: solo no hay sugerencias
  VENDIDAS = new Map();
  if (!rVendidas.error) {
    for (const p of rVendidas.data || []) {
      if (p.producto_id) VENDIDAS.set(p.producto_id, (VENDIDAS.get(p.producto_id) || 0) + 1);
    }
  }
  // Tampoco si falla la rebaja de hoy: el interruptor anda igual
  REBAJAS = new Map();
  if (!rRebajas.error) {
    for (const r of rRebajas.data || []) REBAJAS.set(r.producto_id, Number(r.rebaja) || 0);
  }

  // El orden alfabético de verdad lo hace acá localeCompare, no Postgres:
  // con 'es' entiende que la Á va con la A y que la Ñ va después de la N,
  // que es como lo busca una persona.
  PRODUCTOS = rProd.data.sort((a, b) =>
    (a.nombre || '').localeCompare(b.nombre || '', 'es', { sensitivity: 'base', numeric: true })
  );
  // Las 'anuladas' son restos de antes: desde que "Anular" borra la fila no
  // se crea ninguna nueva, pero las viejas quedaron ensuciando la lista de
  // cada producto. Se van de la vista acá y de la base en borrarAnuladas(),
  // así en el stock quedan solo las libres y las entregadas.
  const anuladas = rCuentas.data.filter(c => c.estado === 'anulada');
  CUENTAS        = rCuentas.data.filter(c => c.estado !== 'anulada');
  if (anuladas.length) borrarAnuladas(anuladas.map(c => c.id));

  llenarSelectorProductos();
  metricas();
  porVencer();
  sugerencias();
  listar();
}

// Borra de la base las anuladas que quedaron de antes. No se espera el
// resultado: la pantalla ya las sacó, y si el borrado falla (RLS, sin red)
// lo único que pasa es que siguen escondidas y se reintenta la próxima vez.
async function borrarAnuladas(ids) {
  const { error } = await sbAdmin.from('cuentas').delete().in('id', ids);
  if (error) console.error('No se pudieron borrar las cuentas anuladas:', error);
}

function fallo(error) {
  console.error(error);
  const rls = (error.message || '').toLowerCase().includes('permission')
           || error.code === '42501';
  $('stLista').innerHTML = `
    <div class="st-vacio">
      <div class="emo"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg></div>
      <h3>No se pudo leer el stock</h3>
      <p>${escapar(error.message)}</p>
      ${rls ? '<p>Tu usuario no está en la tabla <code>admins</code>. Está explicado en <code>supabase/02-seguridad.sql</code>.</p>' : ''}
    </div>`;
}


// ============================================================
// 4. MÉTRICAS
// ============================================================
function metricas() {
  const libres = CUENTAS.filter(c => c.estado === 'libre');
  const dadas  = CUENTAS.filter(c => c.estado === 'entregada');

  // Un producto "sin stock" es uno que ya vendiste alguna vez y se quedó
  // sin cuentas. Los que nunca tuvieron no cuentan: no todos los productos
  // se entregan con stock (Spotify va a correo del cliente, por ejemplo).
  const conHistoria = new Set(CUENTAS.map(c => c.producto_id));
  const conLibres   = new Set(libres.map(c => c.producto_id));
  const secos       = [...conHistoria].filter(id => !conLibres.has(id));

  $('stLibres').textContent   = libres.length;
  $('stDadas').textContent    = dadas.length;
  $('stSinStock').textContent = secos.length;

  // Para que el contador de "Stock" en el menú se ponga al día
  // (lo calcula admin-inicio.js, con la misma regla de la lista del Inicio)
  document.dispatchEvent(new CustomEvent('stock-cambiado'));
}


// ============================================================
// 5. LA LISTA
// ============================================================
function listar() {
  const filtro = ($('stBuscar').value || '').trim().toLowerCase();

  // Solo se listan los productos que tienen alguna cuenta, más los que
  // coincidan con la búsqueda. Mostrar los 226 productos con "0 libres"
  // sería una pared de ceros: la mayoría no se entrega con stock.
  const conAlgo = new Set(CUENTAS.map(c => c.producto_id));

  const lista = PRODUCTOS.filter(p => {
    if (filtro) return p.nombre.toLowerCase().includes(filtro);
    return conAlgo.has(p.id);
  });

  if (PRODUCTOS.length === 0) {
    $('stLista').innerHTML = `
      <div class="st-vacio">
        <div class="emo"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg></div>
        <h3>Todavía no hay productos en Supabase</h3>
        <p>El stock se carga contra un producto, así que primero hay que
           copiar el catálogo.<br>Es el <strong>paso 5</strong> de
           <code>MUDANZA-SUPABASE.md</code>.</p>
      </div>`;
    return;
  }

  if (lista.length === 0) {
    $('stLista').innerHTML = `
      <div class="st-vacio">
        <div class="emo">${filtro ? '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>' : '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/></svg>'}</div>
        <h3>${filtro ? 'Ningún producto con ese nombre' : 'Todavía no cargaste ninguna cuenta'}</h3>
        <p>${filtro
             ? 'Probá con otras letras.'
             : 'Tocá <strong>+ Cargar cuentas</strong> y pegá las que compraste.'}</p>
      </div>`;
    return;
  }

  $('stLista').innerHTML = lista.map(p => {
    const suyas  = CUENTAS.filter(c => c.producto_id === p.id);
    const libres = suyas.filter(c => c.estado === 'libre').length;
    const dadas  = suyas.filter(c => c.estado === 'entregada').length;
    const desplegado = abierto === p.id;

    // Si la foto no carga se muestra la inicial del nombre, igual que en la
    // tabla de productos, en vez de un cuadrito roto.
    const letra   = ([...String(p.nombre || '').trim()][0] || '?').toUpperCase();
    const inicial = 'data:image/svg+xml,' + encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="10" fill="#eceef1"/><text x="32" y="33" font-family="Arial" font-size="26" font-weight="bold" fill="#9aa0ab" text-anchor="middle" dominant-baseline="central">${letra}</text></svg>`);

    return `
      <div class="st-prod ${desplegado ? 'abierto' : ''}" data-prod="${p.id}">
        <div class="st-cab">
          <img ${fotoSrc(urlImagen(p.imagen) || inicial, 60)} alt="" loading="lazy"
               onerror="this.onerror=null;this.src='${inicial}'">
          <span class="st-nombre">${escapar(p.nombre)}</span>
          <span class="st-acciones">
            <span class="st-pill ${libres > 0 ? 'libre' : 'cero'}">${libres} libre${libres === 1 ? '' : 's'}</span>
            ${dadas ? `<span class="st-pill dadas">${dadas} entregada${dadas === 1 ? '' : 's'}</span>` : ''}
            ${botonRebaja(p)}
            <button class="st-mini" data-cargar="${p.id}">+ Cargar</button>
          </span>
          <span class="st-flecha">▸</span>
        </div>
        ${desplegado ? filaDeRebaja(p, suyas) + filasDeCuentas(suyas, p.id) : ''}
      </div>`;
  }).join('');
}

function filasDeCuentas(cuentas, productoId) {
  if (cuentas.length === 0) {
    return `<div class="st-cuentas"><div class="st-cuenta">Sin cuentas cargadas.</div></div>`;
  }

  // Arriba, lo que se puede vender: las libres (y alguna reservada). Las
  // entregadas son historia y quedan plegadas en un solo renglón, "22
  // entregadas · Ver"; se despliegan solo si las pedís, la más reciente
  // primero. Antes salían todas, una por renglón, y un producto con 22
  // vendidas ocupaba la pantalla entera sin nada para hacer.
  const aMano  = cuentas.filter(c => c.estado !== 'entregada');
  const dadas  = cuentas.filter(c => c.estado === 'entregada')
    .sort((a, b) => String(b.entregada_en || b.creada_en || '').localeCompare(String(a.entregada_en || a.creada_en || '')));
  const mostrarDadas = verDadas === productoId;

  const plegadas = dadas.length ? `
    <button type="button" class="st-ver-dadas" data-ver-dadas="${productoId}" aria-expanded="${mostrarDadas}">
      <span class="flecha">▸</span>
      ${dadas.length} entregada${dadas.length === 1 ? '' : 's'}
      <span class="accion">${mostrarDadas ? 'Ocultar' : 'Ver'}</span>
    </button>` : '';

  return `<div class="st-cuentas">`
    + aMano.map(filaDeCuenta).join('')
    + plegadas
    + (mostrarDadas ? `<div class="st-dadas">${dadas.map(filaDeCuenta).join('')}</div>` : '')
    + `</div>`;
}

// Un renglón por cuenta, sin repetir lo que ya se sabe: el estado lo dice
// la sección (libres arriba, entregadas en su grupo). Solo se escribe si
// es otro, como "reservada".
function filaDeCuenta(c) {
  const cred  = c.credenciales || {};
  const clave = cred.clave || cred.password || '';
  return `
    <div class="st-cuenta">
      <span class="usuario">${escapar(cred.usuario || cred.email || '(sin usuario)')}</span>
      ${clave ? `<span class="st-clave tapada" data-clave title="Tocar para ver / copiar">${escapar(clave)}</span>` : ''}
      ${cred.perfil ? `<span class="dato">${escapar(cred.perfil)}</span>` : ''}
      ${c.estado === 'libre' ? cuandoVenceEsta(c) : c.vence_en ? `<span class="dato">vence ${fechaEntera(venceEl(c))}</span>` : ''}
      ${c.estado !== 'libre' && c.estado !== 'entregada' ? `<span class="st-estado ${c.estado}">${c.estado}</span>` : ''}
      ${c.estado === 'libre'
        ? `<button class="st-mini" data-anular="${c.id}">Anular</button>`
        : ''}
    </div>`;
}

// ------------------------------------------------------------
// Rebaja automática
// ------------------------------------------------------------
// El interruptor vive en el stock y no en el producto porque es del
// stock: baja el precio mientras queden cuentas sin vender, contando desde
// la más vieja. Lo natural es prenderlo cuando cargás.
function botonRebaja(p) {
  const on  = p.rebaja_auto === true;
  const hoy = REBAJAS.get(p.id) || 0;
  // El interruptor y la palabra, nada más. Lo de hoy va en el título y
  // en la franja que aparece al desplegar el producto.
  const titulo = on
    ? `Rebaja automática prendida${hoy ? ` (hoy baja ${fmtBs(hoy)} Bs)` : ''}: tocá para apagarla y volver al precio normal`
    : 'Rebaja automática: mientras queden cuentas sin vender, el precio baja 2 Bs cada 3 días. Tocá para prenderla';
  return `<button class="st-rebaja ${on ? 'on' : ''}" data-rebaja="${p.id}" title="${titulo}" aria-pressed="${on}"><span class="knob"></span>Rebaja</button>`;
}

// Al desplegar un producto con la rebaja prendida: cuánto baja hoy y a
// cuánto se vende. Mismas reglas que la base.
function filaDeRebaja(p, cuentas) {
  if (p.rebaja_auto !== true) return '';

  const base   = (p.oferta && Number(p.precio_oferta) > 0) ? Number(p.precio_oferta) : Number(p.precio);
  const libres = cuentas.filter(c => c.estado === 'libre');
  const hoy    = REBAJAS.get(p.id) || 0;

  let texto = '<strong>Rebaja automática prendida.</strong> ';
  if (!libres.length) {
    texto += 'Sin cuentas libres no baja nada: se vende a su precio.';
  } else if (hoy) {
    texto += `Hoy baja ${fmtBs(hoy)} Bs y se vende a <strong>${fmtBs(base - hoy)} Bs</strong> (precio normal ${fmtBs(base)} Bs).`;
  } else {
    texto += 'Hoy todavía no baja: empieza cuando la cuenta más vieja cumple 3 días sin venderse.';
  }

  return `<div class="st-rebaja-fila">${texto}</div>`;
}

// 12 -> "12" · 12.5 -> "12.50"
const fmtBs = n => Number.isInteger(n) ? String(n) : n.toFixed(2);

// Prende o apaga la rebaja de un producto. Devuelve true si se guardó.
async function guardarRebaja(productoId, prender) {
  // El select() es para saber si tocó la fila: con RLS, un update sin
  // permiso no da error, vuelve vacío.
  const { data, error } = await sbAdmin.from('productos')
    .update({ rebaja_auto: prender })
    .eq('id', productoId)
    .select('id');

  if (error || !(data || []).length) {
    aviso(`No se pudo ${prender ? 'prender' : 'apagar'} la rebaja: ${error ? error.message : 'sin permiso'}`, 'error');
    return false;
  }
  const p = PRODUCTOS.find(x => x.id === productoId);
  if (p) p.rebaja_auto = prender;
  return true;
}

async function alternarRebaja(productoId, boton) {
  const p = PRODUCTOS.find(x => x.id === productoId);
  if (!p || boton.disabled) return;
  const prender = p.rebaja_auto !== true;

  boton.disabled = true;
  const ok = await guardarRebaja(productoId, prender);
  boton.disabled = false;
  if (!ok) return;

  aviso(prender
    ? `Rebaja automática prendida en "${p.nombre}"`
    : `Rebaja automática apagada en "${p.nombre}": vuelve a su precio`, 'ok');
  await cargarTodo();
}

// ------------------------------------------------------------
// Cuentas por vencer
// ------------------------------------------------------------
// Avisa 10 y 5 días antes cuáles de las cuentas que cargaste se vencen sin
// venderse, para sacarlas del stock.
// El vencimiento es el que anotaste al cargarlas ("Vencen el"). Si lo
// dejaste vacío, son los días del plan contando desde que las cargaste: lo
// mismo que calcula la base para la rebaja (dias_de_la_proxima_cuenta, en
// supabase/08-dias-de-la-rebaja.sql).
// Las que se activan en el correo del cliente no corren mientras están
// guardadas: esas avisan solo si les pusiste fecha.
const TRAMOS = [
  // La entrega automática no mira si venció: le toca al próximo que compre
  { hasta: -1, titulo: 'Ya vencidas',        clase: 'ya', nota: 'si alguien compra, se entregan igual' },
  { hasta:  5, titulo: 'En 5 días o menos',  clase: 'ya' },
  { hasta: 10, titulo: 'En 10 días o menos', clase: 'pronto' }
];
const tramoDe = dias => TRAMOS.find(t => dias <= t.hasta);

// Todo se cuenta por fecha, como lo diría una persona, y no por horas
const soloFecha   = f => new Date(f.getFullYear(), f.getMonth(), f.getDate());
const entreDias   = (desde, hasta) => Math.round((soloFecha(hasta) - soloFecha(desde)) / 864e5);
const dosCifras   = n => String(n).padStart(2, '0');
const fechaCorta  = f => `${dosCifras(f.getDate())}-${dosCifras(f.getMonth() + 1)}`;
const fechaEntera = f => `${fechaCorta(f)}-${f.getFullYear()}`;

// La misma regla que la tienda y la base: lo dice el nombre o la descripción
const pideCorreo = p => `${p.nombre || ''} ${p.descripcion || ''}`.toLowerCase().includes('correo de cliente');

/** Los días que dura el plan, con las reglas de dias_del_plan() en la base */
function diasDelPlan(p) {
  for (const t of [p.nombre, p.suscripcion].map(x => (x || '').toLowerCase())) {
    const n = (regla, dias) => Math.min(730, (t.match(regla)?.[1] || 0) * dias);
    const total = n(/(\d+)\s*mes/, 30) || n(/(\d+)\s*d[ií]a/, 1) || n(/(\d+)\s*semana/, 7) || n(/(\d+)\s*a[ñn]o/, 365)
      || (/\banual\b/.test(t) ? 365 : t.includes('semestral') ? 180 : t.includes('trimestral') ? 90
        : t.includes('mensual') ? 30 : t.includes('quincenal') ? 15 : t.includes('semanal') ? 7 : 0);
    if (total) return total;
  }
  return 30;   // lo más común del catálogo
}

function sumarDias(fecha, dias) {
  const f = soloFecha(fecha);
  f.setDate(f.getDate() + dias);
  return f;
}

/** El día en que vence una cuenta, o null si no se puede saber */
function venceEl(c) {
  if (c.vence_en) return new Date(`${c.vence_en}T00:00`);
  const p = PRODUCTOS.find(x => x.id === c.producto_id);
  return p && c.creada_en && !pideCorreo(p) ? sumarDias(new Date(c.creada_en), diasDelPlan(p)) : null;
}

function cuandoVence(dias, cuantas = 1) {
  const [ya, va] = cuantas === 1 ? ['venció', 'vence'] : ['vencieron', 'vencen'];
  if (dias < 0) return dias === -1 ? `${ya} ayer` : `${ya} hace ${-dias} días`;
  return dias === 0 ? `${va} hoy` : dias === 1 ? `${va} mañana` : `${va} en ${dias} días`;
}

/** En el renglón de una cuenta libre: cuándo vence o, si no se sabe, desde cuándo está */
function cuandoVenceEsta(c) {
  const f = venceEl(c);
  if (f) {
    const dias = entreDias(new Date(), f);
    return `<span class="st-dias ${tramoDe(dias)?.clase || ''}">${cuandoVence(dias)} · ${fechaEntera(f)}</span>`;
  }
  return c.creada_en ? `<span class="st-dias">cargada el ${fechaEntera(new Date(c.creada_en))}</span>` : '';
}

/** Las libres, juntas por producto y día en que vencen: la más urgente primero */
function lotesPorFecha() {
  const lotes = new Map();
  for (const c of CUENTAS) {
    const f = c.estado === 'libre' ? venceEl(c) : null;
    if (!f) continue;
    const clave = `${c.producto_id}|${fechaEntera(f)}`;
    if (!lotes.has(clave)) lotes.set(clave, { clave, id: c.producto_id, f, dias: entreDias(new Date(), f), cuentas: [] });
    lotes.get(clave).cuentas.push(c);
  }
  return [...lotes.values()].sort((a, b) => a.dias - b.dias);
}

const nombreDe = id => PRODUCTOS.find(p => p.id === id)?.nombre || 'Producto borrado';

function porVencer() {
  const caja = $('stVencen');
  if (!CUENTAS.some(c => c.estado === 'libre')) { caja.hidden = true; return; }

  const lotes = lotesPorFecha();
  const hay   = lotes.filter(l => tramoDe(l.dias));
  caja.hidden = false;
  caja.innerHTML = `
    <h3>Cuentas por vencer</h3>
    <p class="sub">Sin vender y con pocos días, para que las quites a tiempo. Si no les pusiste fecha al
       cargarlas, se cuentan los días del plan desde ese día. Las que van a correo de cliente avisan
       solo si tienen fecha.</p>
    ${hay.length ? TRAMOS.map(t => {
      const suyos = hay.filter(l => tramoDe(l.dias) === t);
      return suyos.length ? `<h4 class="st-tramo">${t.titulo}${t.nota ? ` <small>· ${t.nota}</small>` : ''}</h4>${suyos.map(l => filaPorVencer(l, t)).join('')}` : '';
    }).join('')
    : `<div class="bien">✓ Ninguna cuenta vence en los próximos 10 días.${lotes.length
        ? ` La primera es ${escapar(nombreDe(lotes[0].id))}: ${cuandoVence(lotes[0].dias)}.` : ''}</div>`}`;
}

function filaPorVencer({ clave, id, f, dias, cuentas }, tramo) {
  const nombre  = escapar(nombreDe(id));
  const apagado = PRODUCTOS.find(p => p.id === id)?.activo === false;
  const n       = cuentas.length;

  if (quitando === clave) {
    const quedan = CUENTAS.filter(c => c.producto_id === id && c.estado === 'libre').length - n;
    const vence  = cuandoVence(dias, n);
    return `
      <div class="st-sug pregunta">
        <span class="nom">¿Borrar ${n === 1 ? 'la cuenta' : `las ${n} cuentas`} de ${nombre}?
          <small>${vence[0].toUpperCase()}${vence.slice(1)}. No se puede deshacer.${
            quedan ? ` ${quedan === 1 ? 'La otra se queda' : `Las otras ${quedan} se quedan`}.` : ''}</small></span>
        <button type="button" class="st-mini seguro" data-quitar-si="${clave}">Sí, borrar${n === 1 ? '' : ` ${n}`}</button>
        <button type="button" class="st-mini" data-quitar-no>Volver</button>
      </div>`;
  }

  return `
      <div class="st-sug">
        <span class="nom" title="${nombre}">${nombre}${apagado ? ' <small>· apagado, no se vende</small>' : ''}</span>
        <span class="vendidas">${n} cuenta${n === 1 ? '' : 's'}, hasta el ${fechaCorta(f)}</span>
        <span class="st-pill ${tramo.clase}">${cuandoVence(dias, n)}</span>
        <span class="st-botones">
          <button type="button" class="st-mini" data-ver-prod="${id}">Ver</button>
          <button type="button" class="st-mini" data-quitar="${clave}">Quitar</button>
        </span>
      </div>`;
}

$('stVencen').addEventListener('click', async e => {
  // Ver: abre ese producto en la lista de abajo, con sus cuentas
  const ver = e.target.closest('[data-ver-prod]');
  if (ver) {
    abierto = ver.dataset.verProd;
    verDadas = null;
    $('stBuscar').value = '';
    listar();
    $('stLista').querySelector(`[data-prod="${abierto}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return;
  }

  const quitar = e.target.closest('[data-quitar]');
  if (quitar) {
    quitando = quitar.dataset.quitar;
    porVencer();
    $('stVencen').querySelector('[data-quitar-no]')?.focus();
    return;
  }

  if (e.target.closest('[data-quitar-no]')) { quitando = null; porVencer(); return; }

  const si = e.target.closest('[data-quitar-si]');
  if (si && !si.disabled) {
    si.disabled = true;
    si.textContent = 'Borrando…';
    await quitarLote(si.dataset.quitarSi);
  }
});

async function quitarLote(clave) {
  const ids = (lotesPorFecha().find(l => l.clave === clave)?.cuentas || []).map(c => c.id);
  // Solo las que siguen libres, igual que al anular una: entre que abriste
  // la lista y tocaste, alguna pudo venderse
  const { data, error } = await sbAdmin.from('cuentas')
    .delete().in('id', ids).eq('estado', 'libre').select('id');

  quitando = null;
  if (error) {
    aviso(`No se pudieron borrar: ${error.message}`, 'error');
    porVencer();
    return;
  }
  const n = data.length;
  if (n === ids.length) aviso(n === 1 ? 'Cuenta borrada del stock' : `${n} cuentas borradas del stock`, 'ok');
  else aviso(`Se borraron ${n} de ${ids.length}: las demás ya no estaban libres (¿se acaban de vender?)`, 'error');
  await cargarTodo();
}

// ------------------------------------------------------------
// Te conviene cargar
// ------------------------------------------------------------
// Casi todos los productos se entregan por WhatsApp porque no tienen
// cuentas cargadas: cada venta pasa por vos. Esta lista dice dónde rinde
// más cargar: lo que más se vendió en el último mes y no tiene stock, o
// le quedan menos cuentas de las que se venden en una semana.
// Quedan afuera los que no se entregan con stock: los que piden el correo
// del cliente (se activan sobre SU cuenta), los seguidores y los apagados.
const MAX_SUGERENCIAS = 8;

function sugerencias() {
  const caja = $('stSugerir');
  // Sin ventas en el mes (o si no se pudieron leer) no hay nada que sugerir
  if (!VENDIDAS.size) { caja.hidden = true; return; }

  const libresDe  = id => CUENTAS.filter(c => c.producto_id === id && c.estado === 'libre').length;
  const noSeCarga = p => pideCorreo(p) || p.categoria === 'seguidores' || p.activo === false;

  const lista = PRODUCTOS
    .filter(p => VENDIDAS.get(p.id) && !noSeCarga(p))
    .map(p => {
      const vendidas = VENDIDAS.get(p.id);
      return { p, vendidas, libres: libresDe(p.id), porSemana: Math.max(1, Math.ceil(vendidas / 4)) };
    })
    .filter(x => x.libres < x.porSemana)
    // Primero los que no tienen nada, y dentro de cada grupo los que más salen
    .sort((a, b) => (a.libres === 0) !== (b.libres === 0)
      ? (a.libres === 0 ? -1 : 1)
      : b.vendidas - a.vendidas)
    .slice(0, MAX_SUGERENCIAS);

  caja.hidden = false;
  caja.innerHTML = `
    <h3>Te conviene cargar</h3>
    <p class="sub">Lo que más vendiste en los últimos 30 días y no tiene cuentas (o le quedan
       menos de las que se venden en una semana). Con stock, esas ventas se entregan solas.</p>
    ${lista.length ? lista.map(x => `
      <div class="st-sug">
        <span class="nom">${escapar(x.p.nombre)}</span>
        <span class="vendidas">vendiste ${x.vendidas} en 30 días</span>
        <span class="st-pill ${x.libres ? 'libre' : 'cero'}">${x.libres ? `quedan ${x.libres}` : 'sin stock'}</span>
        <button class="st-mini" data-cargar="${x.p.id}">+ Cargar</button>
      </div>`).join('')
    : `<div class="bien">✓ Todo lo que más vendés tiene stock para una semana.</div>`}`;
}

// Los productos guardan rutas relativas a la raíz del sitio, y el panel
// vive en /admin/. Igual que en admin-productos.js.
//
// Y las locales apuntan a Img/, que ya no existe: los originales se
// borraron por peso y quedaron solo las livianas de Img/opt. La tienda
// redirige en imgOptimizada(); acá hacía falta lo mismo, si no el panel
// muestra la letra gris en vez del logo.
function urlImagen(img) {
  const s = String(img || '');
  if (!s) return '';
  if (s.startsWith('http') || s.startsWith('data:')) return s;
  return '../' + aOptimizada(s);
}

// "Img/Claude.jpg" -> "Img/opt/Claude.jpg" · "Img/iQIYI VIP.png" -> ".../iQIYI VIP.jpg"
// Lo que ya apunta a Img/opt, o no es png/jpg (los .svg), pasa de largo.
// Red de seguridad del WebP: si una foto de /Img/opt no tiene todavía su
// .webp (una nueva hecha con optimizar-imagenes.ps1, que solo genera
// .jpg), se pide la .jpg de al lado. El error de una imagen no sube por
// la página, por eso se escucha en la captura.
document.addEventListener('error', e => {
  const img = e.target;
  if (img && img.tagName === 'IMG' && /\/Img\/opt\/[^?#]+\.webp(?:[?#]|$)/.test(img.src) && !img.dataset.sinWebp) {
    img.dataset.sinWebp = '1';
    img.src = img.src.replace(/\.webp(?=[?#]|$)/, '.jpg');
  }
}, true);

function aOptimizada(ruta) {
  if (/^Img\/opt\//i.test(ruta)) return ruta;
  return ruta.replace(/^Img\/opt\/(.+)\.jpe?g$/i, 'Img/opt/$1.webp').replace(/^Img\/(?!opt\/)(.+)\.(png|jpe?g)$/i, 'Img/opt/$1.webp');
}


// ============================================================
// 6. INTERACCIÓN DE LA LISTA
// ============================================================
$('stLista').addEventListener('click', async e => {
  // --- Ver / copiar una contraseña ---
  const clave = e.target.closest('[data-clave]');
  if (clave) {
    if (clave.classList.contains('tapada')) {
      clave.classList.remove('tapada');
    } else {
      try {
        await navigator.clipboard.writeText(clave.textContent);
        aviso('Contraseña copiada', 'ok');
      } catch {
        // Sin permiso de portapapeles (pasa en http:// que no sea localhost).
        // No es grave: queda destapada y se copia a mano.
        clave.classList.remove('tapada');
      }
    }
    return;
  }

  // --- Cargar cuentas de este producto ---
  const cargar = e.target.closest('[data-cargar]');
  if (cargar) {
    abrirModal(cargar.dataset.cargar);
    return;
  }

  // --- Prender / apagar la rebaja automática ---
  const rebaja = e.target.closest('[data-rebaja]');
  if (rebaja) {
    await alternarRebaja(rebaja.dataset.rebaja, rebaja);
    return;
  }

  // --- Anular una cuenta ---
  const anular = e.target.closest('[data-anular]');
  if (anular) {
    if (pedirAnular(anular)) await anularCuenta(anular.dataset.anular);
    return;
  }

  // --- Ver / ocultar las entregadas de un producto ---
  const verLas = e.target.closest('[data-ver-dadas]');
  if (verLas) {
    const id = verLas.dataset.verDadas;
    verDadas = (verDadas === id) ? null : id;
    listar();
    return;
  }

  // --- Desplegar / plegar el producto ---
  const cab = e.target.closest('.st-cab');
  if (cab) {
    const id = cab.closest('[data-prod]').dataset.prod;
    abierto = (abierto === id) ? null : id;
    verDadas = null;          // al abrir otro, sus entregadas arrancan plegadas
    listar();
  }
});

$('stBuscar').addEventListener('input', listar);
$('stRefrescar').addEventListener('click', cargarTodo);
$('stCargar').addEventListener('click', () => abrirModal(null));

// "+ Cargar" en la lista de "Te conviene cargar"
$('stSugerir').addEventListener('click', e => {
  const cargar = e.target.closest('[data-cargar]');
  if (cargar) abrirModal(cargar.dataset.cargar);
});

// Anular = "esta cuenta se cayó, no la vendas", y se BORRA de la base.
// Antes quedaba marcada 'anulada' y el stock se llenaba de filas tachadas
// que no servían para nada. Lo que sí se guarda son las entregadas: esas
// tienen un pedido y un cliente apuntándoles.
//
// Borrar no tiene vuelta atrás, así que pide dos toques: el primero pone
// el botón en oscuro y el segundo borra. Si no confirmás, vuelve solo.
function pedirAnular(btn) {
  if (btn.disabled) return false;
  if (btn.classList.contains('seguro')) { btn.disabled = true; return true; }

  btn.classList.add('seguro');
  btn.textContent = '¿Borrar?';
  setTimeout(() => {
    btn.classList.remove('seguro');
    btn.textContent = 'Anular';
  }, 4000);
  return false;
}

async function anularCuenta(id) {
  // Solo si sigue libre: entre que abriste la lista y tocaste, pudo
  // venderse. Una entregada no se borra nunca.
  // El select() es para saber cuántas borró de verdad: con RLS, un delete
  // que no alcanza a nadie no da error, vuelve vacío.
  const { data, error } = await sbAdmin.from('cuentas')
    .delete().eq('id', id).eq('estado', 'libre').select('id');

  if (error) { aviso(`No se pudo anular: ${error.message}`, 'error'); return; }
  if (!data.length) {
    aviso('No se borró: la cuenta ya no estaba libre (¿se acaba de vender?)', 'error');
  } else {
    aviso('Cuenta anulada y borrada del stock', 'ok');
  }
  await cargarTodo();
}


// ============================================================
// 7. EL MODAL DE CARGA
// ============================================================
function llenarSelectorProductos() {
  // Si estás cargando cuentas mientras se actualiza, no te cambia el producto
  const elegido = $('stProducto').value;
  $('stProducto').innerHTML = PRODUCTOS
    .map(p => `<option value="${p.id}">${escapar(p.nombre)}</option>`)
    .join('');
  if (PRODUCTOS.some(p => p.id === elegido)) $('stProducto').value = elegido;
}

function abrirModal(productoId) {
  if (PRODUCTOS.length === 0) {
    aviso('Primero hay que copiar el catálogo a Supabase (paso 5)', 'error');
    return;
  }
  if (productoId) $('stProducto').value = productoId;
  $('stTexto').value = '';
  $('stVence').value = '';
  rebajaDelProducto();
  ayudaVence();
  refrescarPrevia();
  $('stFondo').classList.add('abierto');
  $('stTexto').focus();
}

// El interruptor de la rebaja arranca como está el producto elegido
function rebajaDelProducto() {
  const p = PRODUCTOS.find(x => x.id === $('stProducto').value);
  $('stRebaja').checked = p?.rebaja_auto === true;
}

// Sin fecha, el aviso sale de los días del plan: acá se ve cuál sería
function ayudaVence() {
  const p = PRODUCTOS.find(x => x.id === $('stProducto').value);
  $('stVenceAyuda').textContent = !p ? ''
    : pideCorreo(p) ? 'Si la dejás vacía no hay aviso: este plan se activa en el correo del cliente.'
    : `Si la dejás vacía, se cuentan los ${diasDelPlan(p)} días del plan desde hoy: hasta el ${fechaEntera(sumarDias(new Date(), diasDelPlan(p)))}.`;
}

$('stProducto').addEventListener('change', () => { rebajaDelProducto(); ayudaVence(); });

function cerrarModal() { $('stFondo').classList.remove('abierto'); }

$('stCancelar').addEventListener('click', cerrarModal);
$('stFondo').addEventListener('click', e => { if (e.target === $('stFondo')) cerrarModal(); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('stFondo').classList.contains('abierto')) cerrarModal();
});

$('stTexto').addEventListener('input', refrescarPrevia);
$('stSeparador').addEventListener('change', refrescarPrevia);


// ------------------------------------------------------------
// Interpretar el texto pegado
// ------------------------------------------------------------
// La vista previa es la red de seguridad de todo esto. Elegir separador
// siempre puede salir mal —una contraseña con "|" adentro, por ejemplo—
// y ningún parser lo va a adivinar. Lo que sí se puede es MOSTRAR cómo
// quedó partido antes de guardar, para que el error se vea a tiempo.
function interpretar() {
  const sep    = $('stSeparador').value;
  const lineas = $('stTexto').value.split('\n');

  return lineas
    .map((linea, i) => ({ linea: linea.trim(), n: i + 1 }))
    .filter(x => x.linea !== '')
    .map(({ linea, n }) => {
      const partes = linea.split(sep).map(p => p.trim());
      const [usuario, clave, perfil, pin, nota] = partes;

      const cred = { usuario: usuario || '' };
      if (clave)  cred.clave  = clave;
      if (perfil) cred.perfil = perfil;
      if (pin)    cred.pin    = pin;
      if (nota)   cred.notas  = nota;

      // Una línea sin usuario o sin clave no sirve para entregar nada.
      // Se marca en la previa y no se carga.
      const mala = !usuario || !clave;

      return { n, cred, mala, partes: partes.length };
    });
}

function refrescarPrevia() {
  const filas  = interpretar();
  const buenas = filas.filter(f => !f.mala);
  const malas  = filas.filter(f => f.mala);

  if (filas.length === 0) {
    $('stPrevia').innerHTML = `<div style="padding:22px;text-align:center;color:var(--gris-dim);font-size:13px;">
      Pegá las cuentas arriba y acá vas a ver cómo quedaron partidas.</div>`;
    $('stResumenPrevia').textContent = '';
    $('stGuardar').disabled = true;
    return;
  }

  $('stPrevia').innerHTML = `
    <table>
      <thead><tr><th>#</th><th>Usuario</th><th>Clave</th><th>Perfil</th><th>PIN</th></tr></thead>
      <tbody>
        ${filas.map(f => `
          <tr class="${f.mala ? 'mala' : ''}">
            <td>${f.n}</td>
            <td>${escapar(f.cred.usuario) || '<em>falta</em>'}</td>
            <td>${escapar(f.cred.clave)   || '<em>falta</em>'}</td>
            <td>${escapar(f.cred.perfil || '')}</td>
            <td>${escapar(f.cred.pin || '')}</td>
          </tr>`).join('')}
      </tbody>
    </table>`;

  $('stResumenPrevia').innerHTML =
    `<span class="bien">${buenas.length} cuenta${buenas.length === 1 ? '' : 's'} para cargar</span>` +
    (malas.length
      ? ` · <span class="mal">${malas.length} línea${malas.length === 1 ? '' : 's'} sin usuario o sin clave (no se cargan)</span>`
      : '');

  $('stGuardar').disabled = buenas.length === 0;
}


// ------------------------------------------------------------
// Guardar
// ------------------------------------------------------------
$('stGuardar').addEventListener('click', async () => {
  const buenas = interpretar().filter(f => !f.mala);
  if (buenas.length === 0) return;

  const productoId = $('stProducto').value;
  const vence      = $('stVence').value || null;

  const filas = buenas.map(f => ({
    producto_id:  productoId,
    credenciales: f.cred,
    vence_en:     vence
  }));

  $('stGuardar').disabled = true;
  $('stGuardar').textContent = 'Cargando…';

  const { error } = await sbAdmin.from('cuentas').insert(filas);

  $('stGuardar').disabled = false;
  $('stGuardar').textContent = 'Cargar';

  if (error) {
    console.error(error);
    aviso(`No se pudo cargar: ${error.message}`, 'error');
    return;
  }

  const producto = PRODUCTOS.find(p => p.id === productoId);
  let mensaje = `✓ ${filas.length} cuenta${filas.length === 1 ? '' : 's'} de "${producto?.nombre || ''}" en stock`;

  // La rebaja se guarda recién ahora, con las cuentas ya cargadas. Si
  // falla, guardarRebaja avisa aparte y las cuentas quedan igual.
  const conRebaja = $('stRebaja').checked;
  if (producto && conRebaja !== (producto.rebaja_auto === true)
      && await guardarRebaja(productoId, conRebaja)) {
    mensaje += conRebaja ? ' · rebaja automática prendida' : ' · rebaja automática apagada';
  }
  aviso(mensaje, 'ok');
  cerrarModal();
  abierto = productoId;      // dejarlo desplegado para que se vean
  await cargarTodo();
});


// ============================================================
// 8. ARRANQUE
// ============================================================
// Se carga cada vez que entrás, como Ventas y Clientes: así lo vendido y
// los días que le quedan a cada cuenta están al día. Y si dejaste el panel
// abierto acá y cambió la fecha, también al volver.
let diaCargado = '';
function cargarDeHoy() {
  diaCargado = new Date().toDateString();
  quitando = null;
  cargarTodo();
}
document.addEventListener('vista-cambiada', e => {
  if (e.detail.vista === 'stock') cargarDeHoy();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('vistaStock').hidden && diaCargado !== new Date().toDateString()) cargarDeHoy();
});

console.log('%c✓ Stock de cuentas listo', 'color:#22c55e;font-weight:bold');
