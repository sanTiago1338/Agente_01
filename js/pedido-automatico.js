// ============================================================
// TIAGO STORE · Pedido con entrega automática
// ============================================================
// Lo que usa pagar-qr.html para que el cliente reciba su cuenta en la
// misma página, sin WhatsApp de por medio.
//
// EL FLUJO COMPLETO
//   1. El cliente toca "Pagar con QR" en la tienda
//   2. Acá se crea un pedido en Supabase y se guarda su token en la URL
//   3. El cliente paga con el QR y avisa por WhatsApp (como siempre)
//   4. Vos confirmás desde el panel  →  o el webhook, cuando lo tengas
//   5. Esta página, que estaba preguntando cada 4 segundos, muestra la
//      cuenta sola
//
// REGLA DE ORO: SI ALGO FALLA, NO SE ROMPE NADA
//   Todo lo de acá es un agregado. Si Supabase no contesta, si el
//   producto todavía no está migrado, si el cliente tiene el internet
//   cortado — la página sigue funcionando igual que siempre, con su QR y
//   su botón de WhatsApp. Por eso cada función devuelve null en vez de
//   tirar error: el que llama decide seguir sin esto.
//
// COMPRAS DE VARIOS PRODUCTOS
//   Un carrito con varios productos, o con cantidad 2, también se entrega
//   solo. La base arma un pedido por CADA cuenta a entregar, todos atados
//   a un mismo grupo (ver crear_compra en supabase/05-cobros.sql).
//
//   Si de un producto no hay stock, se entrega lo que sí hay y se avisa
//   por lo que falta. Media compra entregada es mejor que ninguna.
// ============================================================

import { sb } from './supabase-base.js';
import { clavePrueba } from './modo-prueba.js';
import { ligarCompra, usuarioDelPerfil } from './historial.js';

// Cada cuánto se le pregunta a la base si ya confirmaron el pago.
// 4 segundos es un equilibrio: más rápido no aporta nada (el pago lo
// confirma una persona, no una máquina) y más lento se siente muerto.
const CADA = 4000;

// Después de 3 horas se deja de preguntar. El pedido ya venció y seguir
// consultando desde una pestaña olvidada no le sirve a nadie.
const RENDIRSE_A_LAS = 3 * 60 * 60 * 1000;

const UN_DIA = 24 * 60 * 60 * 1000;

// Dónde se recuerda el pedido en curso, por si el cliente cierra la
// pestaña sin querer y vuelve a entrar.
const LLAVE = 'tiago-pedido-en-curso';

// El carrito de la tienda: la misma de js/tienda.js
const LLAVE_CARRITO = 'zonavip_carrito';


// ============================================================
// 1. ¿SE PUEDE ENTREGAR SOLO?
// ============================================================
// Un uuid tiene 36 caracteres con guiones. Con eso alcanza para distinguir
// un producto de la base de cualquier otra cosa que venga en el carrito,
// como los juegos, que no tienen
// entrega automática. Una recarga no se entrega dando una cuenta: se le
// carga saldo al ID de jugador del cliente.
const esIdDeProducto = fid => typeof fid === 'string' && /^[0-9a-f-]{36}$/i.test(fid);

/**
 * Las líneas del carrito que se pueden pedir a la base.
 *
 * Antes esto exigía UN producto y UNA unidad, y cualquier otro carrito se
 * iba por el flujo viejo de WhatsApp: sin número, sin seguimiento y sin
 * entrega automática, aunque hubiera stock de todo.
 *
 * Ahora se aceptan varios productos y varias unidades. La base arma un
 * pedido por cada cuenta a entregar, todos atados a un mismo grupo.
 *
 * Se exige que TODAS las líneas sirvan. Si una no —un juego mezclado, por
 * ejemplo— se devuelve null y la compra entera sigue por WhatsApp. Es a
 * propósito: media compra automática y media a mano sería peor que
 * cualquiera de las dos enteras, para el cliente y para vos.
 *
 * @param {Array} items el carrito
 * @returns {Array|null} [{producto_id, cantidad}] o null
 */
export function lineasEntregables(items) {
  if (!Array.isArray(items) || items.length === 0) return null;
  if (items.length > 20) return null;          // el mismo tope que la base

  const lineas = [];
  for (const item of items) {
    if (!item || !esIdDeProducto(item.fid)) return null;
    lineas.push({
      producto_id: item.fid,
      cantidad: Math.max(1, Math.min(10, Number(item.qty) || 1))
    });
  }
  return lineas;
}


// ============================================================
// 2. CREAR EL PEDIDO
// ============================================================
// LO QUE ESTÁ SIN PAGAR NO SE PIDE DE NUEVO
// (supabase/43-sin-pagar-no-se-repite.sql)
//   El que empezaba en el navegador de TikTok y seguía en Chrome, o volvía a
//   los días a comprar lo mismo, dejaba dos pedidos: el pagado y otro "para
//   confirmar". Con la sesión del perfil abierta se pide con
//   pedir_sin_repetir, y la base mira si ya debe algo de lo que pide:
//     · el mismo carrito: devuelve ese pedido, al día (repetida: true);
//     · con otra cantidad, o junto con otras cosas: no arma nada, y dice
//       cuál es el que falta pagar (debe).
//   Por eso esta se puede volver a pedir si no contestó, y crear_compra no.
//   En modo prueba es igual, pero entre los pedidos de prueba: así el dueño
//   lo ve funcionar sin tocar las ventas.
//
//   Sin sesión, o si la base todavía no tiene esa función, crear_compra como
//   siempre.
const sesionDelPerfil = () => {
  const tu = window.tiagoUsuario;
  return tu && tu.sesion ? tu.sesion() : null;
};

async function pedirCompra(datos) {
  const prueba = clavePrueba();
  const sesion = sesionDelPerfil();

  if (sesion) {
    const pedir = () => sb.rpc('pedir_sin_repetir', {
      p_sesion: sesion, ...datos, ...(prueba ? { p_prueba: prueba } : {})
    });
    let r = await pedir();
    let otraVez = false;
    // Sin código de error no contestó la base: fue internet. Una vez más.
    if (r.error && !r.error.code) {
      await new Promise(listo => setTimeout(listo, 1500));
      r = await pedir();
      otraVez = true;
    }
    // PGRST202: la base no tiene la función · 28000: la sesión ya venció
    if (!r.error || !['PGRST202', '28000'].includes(r.error.code)) return { ...r, otraVez };
  }

  // En modo prueba la compra sale marcada (ver js/modo-prueba.js)
  return sb.rpc('crear_compra', { ...datos, ...(prueba ? { p_prueba: prueba } : {}) });
}

/**
 * Los pedidos sin pagar de su perfil que tienen algo de este carrito, el
 * idéntico primero:
 * [{ token, numero, desde, igual, repetidos, lineas, total, correo, avisado }].
 *   repetidos  lo del carrito que ya está en ese pedido
 *   total      lo que paga hoy
 *   correo     se activa en su correo y todavía no lo escribió
 *   avisado    nos dijo que ya lo pagó: falta que se lo confirmemos
 *
 * null no es "ninguno": es que no se pudo saber (sin sesión, sin internet, o
 * tardó). Se sigue igual, y lo decide la base al armar el pedido.
 *
 * @param {Array} lineas lo que devolvió lineasEntregables()
 * @returns {Promise<Array|null>}
 */
export async function pedidosSinPagar(lineas) {
  const sesion = sesionDelPerfil();
  if (!sesion || !lineas || !lineas.length) return null;
  try {
    const r = await Promise.race([
      sb.rpc('pedidos_sin_pagar', {
        p_sesion: sesion, p_items: lineas, ...(clavePrueba() ? { p_prueba: true } : {})
      }),
      new Promise(listo => setTimeout(listo, 4000))
    ]);
    if (!r || r.error || !r.data || !r.data.ok) return null;
    return (r.data.pedidos || []).map(p => ({ ...p, avisado: avisoDePago(p.token) }));
  } catch {
    return null;
  }
}

/**
 * "Pagar ahora" de un pedido que quedó sin pagar: lo pone al día (retomar_pedido
 * en supabase/43), con el precio de hoy y, si es viejo, la fecha de ahora. Es
 * siempre ESE pedido: si mientras tanto se pagó o se canceló, no arma otro.
 * Queda como el pedido en curso de este navegador.
 *
 * @param {Object} pedido  { token, lineas }: de pedidosSinPagar() o de
 *                         sinPagarDelPerfil() (js/historial.js)
 * @returns {Promise<Object|null>} { token, numero, total }, o null si no se
 *                                 pudo: se paga como estaba
 */
export async function retomarPedido({ token, lineas = [] }) {
  const sesion = sesionDelPerfil();
  if (!sesion || !token) return null;
  anotarAvisoDePago(token, false);          // si lo va a pagar, no lo había pagado
  try {
    const r = await Promise.race([
      sb.rpc('retomar_pedido', { p_sesion: sesion, p_token: token }),
      new Promise(listo => setTimeout(listo, 5000))
    ]);
    if (!r || r.error || !r.data || !r.data.ok) return null;
    // Una recarga de juego no pasa por el carrito: nada que recordar
    if (lineas.length) anotarEnCurso(token, huellaDeCarrito(lineas));
    return { token, numero: r.data.numero, total: Number(r.data.total) || 0 };
  } catch {
    return null;
  }
}

/**
 * Lo mismo, y a dónde ir para pagarlo: con el método que ya tenía, o con el
 * que le digan.
 * @param {Object} pedido   uno de sinPagarDelPerfil() (js/historial.js)
 * @param {string} [metodo] 'saldo' para pagarlo con su billetera
 * @returns {Promise<string>} la dirección de la página de pago
 */
export async function linkParaPagar(pedido, metodo) {
  await retomarPedido(pedido);
  const q = new URLSearchParams({
    metodo: metodo || (['binance', 'bsc'].includes(pedido.metodo) ? 'binance' : 'qr')
  });
  // Se activa en su correo y todavía no lo escribió: que se lo pida ahí
  if (pedido.correo) q.set('correo', '1');
  return `pagar-qr.html?${q}#t=${encodeURIComponent(pedido.token)}`;
}

/**
 * El toque en un "Pagar ahora" (el perfil y Mis compras). El enlace del botón
 * ya lleva a ese pedido: acá, antes de salir, se lo pone al día.
 */
export async function tocoPagar(e, boton, pedido, metodo) {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;      // lo abre en otra pestaña
  e.preventDefault();
  if (boton.hasAttribute('aria-busy')) return;
  const decia = boton.innerHTML;
  boton.setAttribute('aria-busy', 'true');
  boton.textContent = 'Un momento…';
  location.href = await linkParaPagar(pedido, metodo);
  // Si no llegó a salir, que pueda tocar de nuevo
  setTimeout(() => { boton.removeAttribute('aria-busy'); boton.innerHTML = decia; }, 5000);
}

// "YA PAGUÉ"
//   Para la base un pedido espera el pago hasta que lo confirmás: no sabe si el
//   cliente ya lo mandó. Cuando él lo avisa (en la página de pago, o desde su
//   perfil) queda anotado en este navegador, y en vez de "Falta pagar" la
//   tienda le dice "Falta confirmar" y no le pide que lo pague otra vez.
//   Los últimos diez, el más nuevo primero.
const LLAVE_AVISO = 'tiago-avise-pago';
const avisados = () => {
  try { return (localStorage.getItem(LLAVE_AVISO) || '').split(' ').filter(Boolean); } catch { return []; }
};

/** ¿Avisó que ya pagó este pedido? */
export const avisoDePago = token => avisados().includes(token);

/** Lo anota (o lo borra, con si = false: al final no lo había pagado). */
export function anotarAvisoDePago(token, si = true) {
  const resto = avisados().filter(t => t !== token);
  try {
    localStorage.setItem(LLAVE_AVISO, (si ? [token, ...resto] : resto).slice(0, 10).join(' '));
  } catch { /* modo incógnito: dirá "Falta pagar" */ }
}

/**
 * @param {Array}  lineas   lo que devolvió lineasEntregables()
 * @param {Object} cliente  { nombre, whatsapp, email, renovar, conDeuda }
 *   conDeuda  true = sabe qué hacer si debe un pedido con algo de esto
 * @returns {Promise<Object|null>}
 *   { token, grupo, total, cuantos, numero, repetida }, con repetida = true si
 *   es el que ya tenía sin pagar; { debe, numero } si no se armó porque debe
 *   uno (solo con conDeuda; debe es lo de pedidosSinPagar); o null
 */
export async function crearCompra(lineas, cliente = {}) {
  try {
    const { data, error, otraVez } = await pedirCompra({
      p_items:    lineas,
      p_nombre:   (cliente.nombre   || '').slice(0, 80),
      p_whatsapp: (cliente.whatsapp || '').slice(0, 30),
      p_email:    (cliente.email    || '').slice(0, 120),
      // Pidio que le avisemos antes de que se le venza. La fecha no viaja:
      // la calcula la base, que es la que sabe cuando se le entrego.
      p_renovar:  cliente.renovar === true
    });

    if (error) {
      // Errores esperables: un producto que todavía no está en la base, o
      // marcado como agotado. No es un fallo del sitio: es que esa compra
      // va por el camino manual.
      console.warn('Compra automática no disponible:', error.message);
      return null;
    }

    const compra = Array.isArray(data) ? data[0] : data;
    if (!compra) return null;
    if (!compra.token) {
      if (!compra.repetida || !cliente.conDeuda) return null;
      return { debe: await pedidosSinPagar(lineas) || await pedidosSinPagar(lineas) || [], numero: compra.numero };
    }

    // Se cortó internet justo al contestar y se pidió otra vez: el que "ya
    // tenía" es el que acaba de armar, y no hay nada que preguntarle
    if (compra.repetida && otraVez) {
      const suyo = (await pedidosSinPagar(lineas) || []).find(p => p.token === compra.token);
      if (suyo && Math.abs(Date.now() - new Date(suyo.desde)) < 60e3) compra.repetida = false;
    }

    // Se recuerda con la huella del carrito, no con un producto: así al
    // volver se sabe si el carrito de ahora es el mismo de antes.
    recordar(compra.token, huellaDeCarrito(lineas));
    // Con la sesión del perfil abierta, la compra queda en su perfil
    // (supabase/34-compras-en-el-perfil.sql): la ve en cualquier celular
    ligarCompra(compra.token);
    return compra;

  } catch (e) {
    console.warn('No se pudo crear la compra:', e.message);
    return null;
  }
}

/**
 * Una huella corta del carrito, para poder comparar dos carritos.
 *
 * Antes se guardaba el id del único producto, y con eso alcanzaba para
 * saber si el pedido recordado era el que se está comprando ahora. Con
 * varios productos hace falta comparar el conjunto: mismos productos y
 * mismas cantidades. Se ordena para que el orden en que los agregó al
 * carrito no cambie la huella.
 */
export function huellaDeCarrito(lineas) {
  return (lineas || [])
    .map(l => `${l.producto_id}x${l.cantidad}`)
    .sort()
    .join('|')
    // Una compra de prueba no se retoma como si fuera de verdad, ni al revés
    + (clavePrueba() ? '|prueba' : '');
}


// ============================================================
// 3. PREGUNTAR SI YA LO CONFIRMARON
// ============================================================
/**
 * Pregunta cada 4 segundos hasta que el pedido se entregue.
 *
 * POR QUÉ PREGUNTAR Y NO ESCUCHAR EN VIVO
 *   Lo natural sería Realtime, pero no se puede: Realtime respeta las
 *   políticas de la base, y ahí decidimos —bien— que solo un admin puede
 *   leer la tabla de pedidos. El cliente no tiene login, así que no le
 *   llegaría ningún aviso. Aflojar esa política dejaría que cualquiera
 *   listara los pedidos de todos.
 *
 *   Preguntar con el token es una consulta minúscula, solo mientras la
 *   página está abierta, y el token no le sirve a nadie más.
 *
 * @param {string} token
 * @param {Function} onCambio recibe (pedido) cada vez que cambia el estado
 * @returns {Function} llamala para dejar de preguntar
 */
/**
 * El estado de la compra ENTERA, sacado de sus líneas.
 *
 * Una compra de varios productos puede quedar a medias: se entregan dos y
 * el tercero se quedó sin stock. Eso no es un error —la base lo hace a
 * propósito, entregar lo que se pueda es mejor que no entregar nada— pero
 * la pantalla necesita un solo estado para saber qué mostrar.
 *
 *   entregado   todas entregadas
 *   parcial     algunas sí, otras no. La pantalla muestra las que llegaron
 *               y avisa por las que faltan
 *   sin_stock   se pagó y no había ninguna
 *   esperando   todavía falta confirmar el pago (manda sobre las demás:
 *               mientras haya una esperando, la compra está en curso)
 *   vencido     nadie pagó y pasó el tiempo
 */
export function resumirCompra(compra) {
  const lineas = (compra && compra.lineas) || [];
  if (lineas.length === 0) return { estado: 'vacio', lineas: [], entregadas: [] };

  const cuenta = e => lineas.filter(l => l.estado === e).length;

  const entregadas = lineas.filter(l => l.estado === 'entregado');
  const esperando  = cuenta('esperando_pago') + cuenta('pagado');
  const sinStock   = cuenta('sin_stock');
  const vencidas   = cuenta('vencido');

  let estado;
  if (esperando > 0)                          estado = 'esperando_pago';
  else if (entregadas.length === lineas.length) estado = 'entregado';
  else if (entregadas.length > 0)               estado = 'parcial';
  else if (sinStock > 0)                        estado = 'sin_stock';
  else if (vencidas === lineas.length)          estado = 'vencido';
  else                                          estado = 'cancelado';

  return {
    estado,
    lineas,
    entregadas,
    faltan: lineas.length - entregadas.length,
    numero: compra.numero,
    total:  compra.total,
    // Recarga de juego (supabase/37-recargas-de-juegos.sql): no hay cuenta
    // que mostrar, la recarga la hace la tienda a mano
    juego:  lineas.every(l => l.juego === true),
    pideClave: lineas.some(l => l.pide_clave === true)
  };
}

export function seguirPedido(token, onCambio) {
  let cortado  = false;
  let anterior = null;
  let reloj    = null;
  const desde  = Date.now();

  async function preguntar() {
    if (cortado) return;

    // La pestaña está en segundo plano: no gastamos consultas ni batería.
    // Al volver, el listener de abajo pregunta enseguida.
    if (document.hidden) { programar(); return; }

    try {
      const { data, error } = await sb.rpc('ver_mi_compra', { p_token: token });

      if (!error && data && !data.error) {
        // El estado sale del resumen de las líneas, no del pedido: una
        // compra de varios productos no tiene un estado propio.
        const resumen = resumirCompra(data);

        // Solo se avisa cuando el estado CAMBIA. Si no, el que escucha
        // estaría redibujando la pantalla cada 4 segundos para nada.
        //
        // Se compara también cuántas van entregadas: en una compra de tres,
        // pasar de una entregada a dos no cambia el estado ("parcial" en
        // los dos casos) pero sí cambia lo que hay que mostrar.
        const firma = `${resumen.estado}:${resumen.entregadas.length}`;
        if (firma !== anterior) {
          anterior = firma;
          onCambio(data, resumen);
        }

        data.estado = resumen.estado;   // para los cortes de abajo

        // Estos son finales: no hay nada más que esperar.
        //
        // "vencido" NO está en la lista, aunque suene a final. Vencer es
        // una etiqueta interna para que el panel no se llene de pedidos
        // abandonados; la plata puede llegar igual y confirmar_pago()
        // acepta un pedido vencido sin problema. Si dejáramos de preguntar,
        // el cliente que pagó tarde no vería nunca su cuenta aparecer.
        // De todos modos se corta solo a las 3 horas (RENDIRSE_A_LAS).
        if (['entregado', 'cancelado'].includes(data.estado)) {
          // Un pedido entregado se SIGUE recordando, a propósito. Si el
          // cliente cierra la pestaña sin copiar la cuenta y vuelve a
          // entrar, este recuerdo es lo que se la devuelve. Vale por un
          // día, y no puede confundirse con otra compra porque la página
          // compara el producto antes de retomarlo.
          // Los vencidos y cancelados sí se olvidan: no hay nada que ver.
          if (data.estado !== 'entregado') olvidar();
          cortado = true;
          return;
        }
      }
    } catch {
      // Sin internet. No se avisa nada: el cliente ya ve el QR y su
      // pedido, y molestarlo con un error de red no le sirve. Se
      // reintenta solo en el próximo ciclo.
    }

    if (Date.now() - desde > RENDIRSE_A_LAS) { cortado = true; return; }
    programar();
  }

  const programar = () => { reloj = setTimeout(preguntar, CADA); };

  // Cuando el cliente vuelve a la pestaña —típico: fue a pagar al banco y
  // volvió— se pregunta al instante en vez de esperar el ciclo.
  const alVolver = () => { if (!document.hidden && !cortado) { clearTimeout(reloj); preguntar(); } };
  document.addEventListener('visibilitychange', alVolver);

  preguntar();

  return function parar() {
    cortado = true;
    clearTimeout(reloj);
    document.removeEventListener('visibilitychange', alVolver);
  };
}


/**
 * Una consulta suelta, sin quedarse preguntando.
 *
 * null puede ser "no existe" o "no se pudo preguntar". Donde confundirlos
 * hace daño (la página de pago armaría otro pedido igual), se le pide que
 * insista: si falla internet, pregunta de nuevo al segundo, a los dos…
 *
 * @param {string} token
 * @param {number} [insistir] cuántas veces más, si no contesta la base
 * @returns {Promise<Object|null>}
 */
export async function mirarPedido(token, insistir = 0) {
  for (let i = 0; ; i++) {
    try {
      const { data, error } = await sb.rpc('ver_mi_compra', { p_token: token });
      if (!error) return data && !data.error ? data : null;
    } catch { /* sin internet */ }
    if (i >= insistir) return null;
    await new Promise(listo => setTimeout(listo, 1000 * (i + 1)));
  }
}


// ============================================================
// 4. NO PERDER EL PEDIDO
// ============================================================
// El token es la única llave del cliente a su cuenta. Si lo pierde, no
// hay forma de recuperarlo desde el navegador. Por eso se guarda en tres
// lados a la vez, y con que sobreviva uno alcanza:
//
//   · en la URL (#t=...)  → si copia el link o lo comparte
//   · en localStorage     → si cierra la pestaña y vuelve
//   · en el mensaje de WhatsApp que manda con el comprobante
//
// El de WhatsApp es el más importante: queda en su chat para siempre, y
// es el único que sobrevive a que formatee el celular.

// Junto con el token se guarda la HUELLA DEL CARRITO: qué productos y en
// qué cantidades. Es lo que permite, al arrancar, decidir si la compra
// guardada es la de este carrito o la de otro, sin preguntarle nada a la
// base primero — y sigue sirviendo aunque esa consulta falle.
//
// Y DE QUIÉN ES (el usuario del perfil): en un celular con dos perfiles, el
// saldo de uno no puede pagar el pedido del otro.
function anotarEnCurso(token, huella) {
  try {
    localStorage.setItem(LLAVE, JSON.stringify({ token, huella, de: usuarioDelPerfil(), cuando: Date.now() }));
  } catch { /* modo incógnito: queda el de la URL */ }
}

function recordar(token, huella) {
  anotarEnCurso(token, huella);

  // replaceState y no push: que el botón "atrás" del navegador siga
  // llevando a la tienda y no a esta misma página otra vez.
  try {
    history.replaceState(null, '', location.pathname + location.search + '#t=' + token);
  } catch { /* da igual */ }
}

function olvidar() {
  try { localStorage.removeItem(LLAVE); } catch { /* nada */ }
}

/**
 * El token que viene en la URL (#t=...). Es una orden explícita: el
 * cliente entró por SU link, el del chat de WhatsApp. Siempre se respeta.
 * @returns {string|null}
 */
export function tokenDeLaUrl() {
  return (location.hash.match(/[#&]t=([0-9a-f]{32,})/i) || [])[1] || null;
}

/**
 * La última compra que hizo este navegador, como { token, huella, de, cuando,
 * limpio }. limpio: ya se pagó y salió del carrito (sacarDelCarrito).
 *
 * ⚠️ ESTA NO SE USA A CIEGAS, Y ES IMPORTANTE.
 *   Al principio la página retomaba la compra guardada siempre que
 *   existiera. El resultado: comprabas Netflix, volvías a la tienda,
 *   comprabas Disney… y la página de Disney te mostraba la cuenta de
 *   Netflix. Lo guardado no tiene por qué ser lo que estás comprando ahora.
 *
 *   Por eso viene con la huella del carrito: el que llama la compara con
 *   huellaDeCarrito() de lo que se está comprando, antes de retomarla.
 *   Ver el arranque en pagar-qr.html.
 *
 * @param {number} [dias] hasta de cuándo. De hace más de un día no se retoma
 *   desde acá: si lo vuelve a pedir, la base encuentra ese pedido y le pone la
 *   fecha y el precio de hoy.
 * @returns {{token: string, huella: string|null, de: string|null, cuando: number, limpio: boolean}|null}
 */
export function compraRecordada(dias = 1) {
  try {
    const guardado = JSON.parse(localStorage.getItem(LLAVE) || 'null');
    if (!guardado || !guardado.token) return null;

    const edad = Date.now() - (guardado.cuando || 0);
    if (edad > 30 * UN_DIA) { olvidar(); return null; }
    if (edad > dias * UN_DIA) return null;
    // Con la huella: sin ella, pagar-qr.html no reconocía el carrito como
    // el mismo y cada "Pagar con QR" creaba otro pedido igual (los
    // "Pedido duplicado" del panel).
    return {
      token: guardado.token, huella: guardado.huella || null,
      de: guardado.de || null, cuando: guardado.cuando || 0,
      limpio: guardado.limpio === true
    };
  } catch {
    return null;
  }
}


// ============================================================
// 5. LO QUE YA SE PAGÓ SALE DEL CARRITO
// ============================================================
// Pagando con saldo el carrito se vaciaba solo; pagando con QR o Binance
// quedaba lleno, porque el pago se confirma después y en otra página. El que
// volvía a los días tocaba "Pagar" y pedía lo mismo otra vez sin querer.

const leerCarrito = () => {
  const v = JSON.parse(localStorage.getItem(LLAVE_CARRITO) || '[]');
  return Array.isArray(v) ? v : [];
};

/**
 * Saca del carrito lo que se pagó con ese pedido. Una sola vez, y solo si es
 * el último de este navegador. Lo que tocó después de armarlo (lo agregó de
 * nuevo, le cambió la cantidad) se queda: eso lo quiere aparte.
 *
 * La llaman la página de pago cuando ve el pago, y la tienda al abrirse.
 *
 * @param {string} token
 * @param {Object} compra lo que devolvió ver_mi_compra
 * @returns {boolean} true si el carrito cambió
 */
export function sacarDelCarrito(token, compra) {
  try {
    const lineas   = (compra && compra.lineas) || [];
    const guardado = JSON.parse(localStorage.getItem(LLAVE) || 'null');
    if (!guardado || guardado.token !== token || guardado.limpio) return false;
    // Todavía falta pagarlo, o una parte: nada que sacar por ahora
    if (!lineas.length || lineas.some(l => ['esperando_pago', 'vencido'].includes(l.estado))) return false;

    const carrito = leerCarrito();
    // Guardado por la tienda de antes, sin decir qué producto es: lo completa
    // la tienda apenas se abre
    if (carrito.some(i => !i || !i.fid)) return false;

    const pagadas = {};
    lineas.filter(l => l.producto_id && l.estado !== 'cancelado')
      .forEach(l => { pagadas[l.producto_id] = (pagadas[l.producto_id] || 0) + 1; });

    localStorage.setItem(LLAVE, JSON.stringify({ ...guardado, limpio: true }));
    const queda = carrito
      .map(i => (i.cuando > guardado.cuando ? i : { ...i, qty: (Number(i.qty) || 1) - (pagadas[i.fid] || 0) }))
      .filter(i => i.qty > 0);
    if (JSON.stringify(queda) === JSON.stringify(carrito)) return false;
    localStorage.setItem(LLAVE_CARRITO, JSON.stringify(queda));
    return true;
  } catch {
    return false;                 // sin almacenamiento no hay carrito guardado
  }
}

/** Lo de ese pedido ya salió del carrito: lo pagó con su saldo, ahí mismo. */
export function anotarLimpio(token) {
  try {
    const guardado = JSON.parse(localStorage.getItem(LLAVE) || 'null');
    if (guardado && guardado.token === token) localStorage.setItem(LLAVE, JSON.stringify({ ...guardado, limpio: true }));
  } catch { /* sin almacenamiento: nada que anotar */ }
}

/** ¿Tocó el carrito después de ese momento? Entonces es otra compra. */
export function tocoElCarrito(desde) {
  try { return leerCarrito().some(i => i && i.cuando > desde); } catch { return false; }
}

/**
 * ¿Lo que está por pagar sigue en el carrito guardado? Si no, lo que ve quedó
 * viejo: el pedido se confirmó justo al tocar Pagar y lo pagado ya salió, o lo
 * sacó en otra pestaña. Cobrarlo sería cobrarle dos veces lo mismo.
 * Si no se puede saber (modo incógnito), que siga.
 *
 * @param {Array<{producto_id: string, cantidad: number}>} lineas
 */
export function sigueEnElCarrito(lineas) {
  try {
    if (localStorage.getItem(LLAVE_CARRITO) === null) return true;
    const carrito = leerCarrito();
    if (carrito.some(i => !i || !i.fid)) return true;       // de la tienda de antes: no dice qué es
    const hay = {};
    carrito.forEach(i => { hay[i.fid] = (hay[i.fid] || 0) + (Number(i.qty) || 1); });
    return lineas.every(l => (hay[l.producto_id] || 0) >= l.cantidad);
  } catch {
    return true;
  }
}


// ============================================================
// 6. ¿HAY STOCK? — para poder prometer antes de cobrar
// ============================================================
/**
 * Cuántas cuentas libres hay de un producto. Sirve para decirle al
 * cliente "entrega inmediata" solo cuando es verdad.
 *
 * Prometer entrega instantánea y después no tenerla es peor que no
 * prometer nada: el cliente ya pagó esperando algo que no llega.
 *
 * @returns {Promise<number|null>} null si no se pudo saber
 */
export async function hayStock(productoId) {
  try {
    const { data, error } = await sb.rpc('hay_stock', { p_producto_id: productoId });
    if (error) return null;
    return typeof data === 'number' ? data : null;
  } catch {
    return null;
  }
}


// ============================================================
// 7. EL TEXTO DE LA CUENTA, PARA COPIAR
// ============================================================
/**
 * Arma las credenciales en un texto que el cliente pueda guardar.
 * @param {Object} pedido lo que devolvió ver_mi_pedido
 * @returns {string}
 */
export function credencialesComoTexto(compra) {
  const entregadas = ((compra && compra.lineas) || [])
    .filter(l => l.estado === 'entregado' && l.credenciales);

  if (entregadas.length === 0) return '';

  const bloque = l => {
    const c = l.credenciales || {};
    return [
      l.producto,
      c.usuario ? `Usuario: ${c.usuario}` : '',
      c.clave   ? `Clave: ${c.clave}`     : '',
      c.perfil  ? `Perfil: ${c.perfil}`   : '',
      c.pin     ? `PIN: ${c.pin}`         : '',
      c.notas   ? c.notas                 : ''
    ].filter(Boolean).join('\n');
  };

  // Con una sola cuenta no se numera: "1)" para un solo item queda raro.
  const cuerpo = entregadas.length === 1
    ? bloque(entregadas[0])
    : entregadas.map((l, i) => `${i + 1}) ${bloque(l)}`).join('\n\n');

  return `TIAGO STORE · Pedido #${compra.numero}\n\n${cuerpo}`;
}
