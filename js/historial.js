// ============================================================
// TIAGO STORE · Historial de compras del cliente
// ============================================================
// La lista de lo que compró, guardada SOLO en su navegador.
//
// POR QUÉ EN EL NAVEGADOR Y NO EN LA BASE
//   Se decidió no hacer login para comprar: pedir usuario y contraseña
//   antes de dejar pagar espanta ventas, y el soporte —"no me llega el
//   correo", "olvidé mi clave"— cae sobre el dueño.
//
//   Sin login no hay a quién atarle un historial del lado del servidor.
//   Pero el navegador ya es una identidad: el que compró desde este
//   teléfono es el que vuelve a abrirlo. Alcanza, y no cuesta nada.
//
//   Lo que se pierde: si cambia de celular o borra los datos del
//   navegador, pierde la lista. Se avisa en la propia página para que no
//   sea una sorpresa.
//
// LO QUE SE GUARDA, Y LO QUE NO
//   Se guarda el TOKEN del pedido, no las credenciales. "Abrir mi cuenta"
//   las vuelve a pedir a la base con ese token.
//
//   Es a propósito: así no quedan contraseñas de Netflix escritas en el
//   navegador, y si alguna vez tenés que cambiar una cuenta entregada, el
//   cliente ve la nueva y no una copia vieja.
//
// SOLO LO ENTREGADO
//   Un pedido que todavía no se pagó no es una compra: es un intento. Si
//   entrara al historial, el cliente vería una lista llena de cosas que
//   nunca compró. Solo entran los que ya tienen cuenta entregada.
//
// Y CON PERFIL, TAMBIÉN EN LA BASE (supabase/34-compras-en-el-perfil.sql)
//   Desde que hay perfiles con usuario y contraseña, cada compra se anota
//   además en el perfil del que la hizo. Al entrar con su usuario, en
//   cualquier celular, la lista se trae de la base y se junta con la de
//   este navegador:
//     · al comprar con la sesión abierta se ata sola (ligarCompra);
//     · al entrar, las que ya estaban en este celular se suben al perfil
//       si llevan su mismo WhatsApp (traerComprasDelPerfil).
//   Lo traído se guarda aparte, con el usuario, y se borra al cerrar
//   sesión: así el que entra después en el mismo celular no ve las
//   compras de otro.
//
// LO QUE LE FALTA PAGAR (supabase/43-sin-pagar-no-se-repite.sql)
//   Junto con sus compras vienen sus pedidos sin pagar (sinPagarDelPerfil),
//   para que los vea y los pague desde el perfil o Mis compras. Esos no se
//   guardan en el navegador: uno viejo diría "falta pagar" de algo que ya
//   pagó. Si en esta visita no se pudo preguntar, no se muestra ninguno.
// ============================================================

import { sb } from './supabase-base.js';

const LLAVE = 'tiago-mis-compras';
const LLAVE_PERFIL = 'tiago-mis-compras-perfil';   // las del perfil, traídas de la base
const LLAVE_SESION = 'tiago-perfil';               // la sesión del perfil (js/usuario.js)

// Tope de compras guardadas. Es una tienda de cuentas, no un supermercado:
// con 50 sobra, y evita que el localStorage crezca sin fin.
const TOPE = 50;


function leerCrudo() {
  try {
    const v = JSON.parse(localStorage.getItem(LLAVE) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    // Modo incógnito, almacenamiento bloqueado, o basura guardada por una
    // versión vieja. Se devuelve vacío: mejor sin historial que roto.
    return [];
  }
}

function escribir(lista) {
  try {
    localStorage.setItem(LLAVE, JSON.stringify(lista.slice(0, TOPE)));
  } catch { /* no se pudo: el historial no es imprescindible */ }
}


/**
 * Guarda una compra entregada.
 *
 * Es idempotente: si ya estaba, se actualiza en su lugar en vez de
 * duplicarse. Hace falta porque la página de pago llama a esto cada vez
 * que repinta, y una compra a medias puede pasar de 1 cuenta entregada a
 * 2 sin dejar de ser la misma compra.
 *
 * @param {string} token  el del pedido, la llave para volver a abrirla
 * @param {Object} compra lo que devolvió ver_mi_compra
 */
export function guardarCompra(token, compra) {
  if (!token || !compra) return;

  const entregadas = (compra.lineas || []).filter(l => l.estado === 'entregado');
  if (entregadas.length === 0) return;   // todavía no es una compra

  const entrada = {
    token,
    numero: compra.numero,
    // Cuándo se entregó la primera. Si no viene, ahora.
    fecha: entregadas[0].entregado_en || new Date().toISOString(),
    // Solo los nombres, para poder listar sin consultar la base. Se
    // repiten si compró dos del mismo: es lo que efectivamente compró.
    productos: entregadas.map(l => l.producto),
    // Para "Comprar de nuevo": qué productos eran (uno por cuenta) y
    // cuándo se le vence el primero, para avisarle a tiempo
    fids: entregadas.map(l => l.producto_id).filter(Boolean),
    vence: entregadas.map(l => l.vence).filter(Boolean).sort()[0] || null,
    total: Number(compra.total) || null,
    // Cuántas de las que pagó siguen sin entregarse, para poder avisarlo
    // en la lista sin tener que abrir cada una.
    faltan: (compra.lineas || []).length - entregadas.length
  };

  const lista = leerCrudo().filter(c => c.token !== token);
  lista.unshift(entrada);              // la más nueva primero
  escribir(lista);

  // Con la sesión abierta, queda también en su perfil
  ligarCompra(token);
}


/**
 * Las compras guardadas, de la más nueva a la más vieja.
 * @returns {Array}
 */
export function misCompras() {
  // Las del perfil primero: vienen de la base y están al día. Una de este
  // celular que ya está en el perfil (por su token o por cualquiera de
  // sus números) no se repite.
  const delPerfil = leerDelPerfil().filter(c => c && c.token && c.numero);
  const vistos = new Set();
  for (const c of delPerfil) {
    vistos.add(c.token);
    (Array.isArray(c.numeros) ? c.numeros : [c.numero]).forEach(n => vistos.add('#' + n));
  }
  const locales = leerCrudo()
    .filter(c => c && c.token && c.numero && !vistos.has(c.token) && !vistos.has('#' + c.numero));
  return [...delPerfil, ...locales]
    .sort((a, b) => new Date(b.fecha || 0) - new Date(a.fecha || 0));
}


// ------------------------------------------------------------
// El perfil
// ------------------------------------------------------------
// El que tiene la sesión abierta en este navegador, o null
function perfilActual() {
  try {
    const d = JSON.parse(localStorage.getItem(LLAVE_SESION) || 'null');
    if (d && /^[0-9a-f]{64}$/.test(d.sesion) && typeof d.usuario === 'string') return d;
  } catch { /* sin almacenamiento o algo roto: sin perfil */ }
  return null;
}

/** El usuario con la sesión abierta, o null. */
export function usuarioDelPerfil() {
  const p = perfilActual();
  return p ? p.usuario : null;
}

// Las compras del perfil que se trajeron la última vez. Solo si son del
// que tiene la sesión abierta ahora.
function leerDelPerfil() {
  const p = perfilActual();
  if (!p) return [];
  try {
    const v = JSON.parse(localStorage.getItem(LLAVE_PERFIL) || 'null');
    if (v && v.usuario === p.usuario && Array.isArray(v.compras)) return v.compras;
  } catch { /* nada */ }
  return [];
}

// Lo que le falta pagar, como lo contestó la base en esta visita: { usuario, pedidos }
let sinPagar = null;

function borrarDelPerfil() {
  sinPagar = null;
  try { localStorage.removeItem(LLAVE_PERFIL); } catch { /* nada */ }
}

/**
 * Los pedidos del perfil que esperan el pago (o que se los confirmen), del más
 * nuevo al más viejo: [{ token, numero, desde, productos, lineas, total,
 * metodo, juego, correo, prueba }]. Los de prueba, solo en modo prueba.
 * Hay que traerlos antes, con traerComprasDelPerfil().
 * @returns {Array}
 */
export function sinPagarDelPerfil() {
  const p = perfilActual();
  if (!p || !sinPagar || sinPagar.usuario !== p.usuario) return [];
  let probando = false;
  try { probando = !!localStorage.getItem('tiago-modo-prueba'); } catch { /* no */ }   // js/modo-prueba.js
  return sinPagar.pedidos.filter(x => x && x.token && (probando || !x.prueba));
}

// Cada token se ata una vez por página: la de pago repinta seguido
const yaLigados = new Set();

/**
 * Ata la compra de ese token al perfil con la sesión abierta. Sin sesión
 * no hace nada. No espera ni avisa: si falla, se ata la próxima vez que
 * entre (traerComprasDelPerfil sube las de este celular).
 */
export function ligarCompra(token) {
  const p = perfilActual();
  if (!p || !token || yaLigados.has(token)) return;
  yaLigados.add(token);
  try {
    sb.rpc('ligar_compras', { p_sesion: p.sesion, p_tokens: [token] }).then(() => {}, () => {});
  } catch { /* nada */ }
}

let trayendo = null;

/**
 * Trae de la base las compras del perfil (y antes sube las de este
 * celular). Devuelve la lista junta, como misCompras(). Sin sesión, o sin
 * conexión, devuelve lo que haya.
 * @returns {Promise<Array>}
 */
export function traerComprasDelPerfil() {
  const p = perfilActual();
  if (!p) { borrarDelPerfil(); return Promise.resolve(misCompras()); }
  if (trayendo) return trayendo;

  trayendo = (async () => {
    try {
      const tokens = leerCrudo().map(c => c && c.token).filter(Boolean).slice(0, 60);
      if (tokens.length) {
        await sb.rpc('ligar_compras', { p_sesion: p.sesion, p_tokens: tokens });
      }
      const { data, error } = await sb.rpc('mis_compras_perfil', { p_sesion: p.sesion });
      if (!error && data && data.ok) {
        sinPagar = { usuario: p.usuario, pedidos: data.sin_pagar || [] };
        localStorage.setItem(LLAVE_PERFIL, JSON.stringify({ usuario: p.usuario, compras: data.compras || [] }));
      } else if (data && data.error === 'sesion') {
        borrarDelPerfil();
      }
    } catch { /* sin conexión: queda lo que se trajo la última vez */ }
    return misCompras();
  })().finally(() => { trayendo = null; });
  return trayendo;
}


/**
 * Saca una compra de la lista.
 *
 * Solo borra el recuerdo local: la compra sigue existiendo en la base y el
 * dueño la sigue viendo en su panel. Es para que el cliente pueda limpiar
 * su propia pantalla, no para deshacer nada.
 */
export function olvidarCompra(token) {
  escribir(leerCrudo().filter(c => c.token !== token));
}


/** Vacía el historial de este navegador (las del perfil siguen en la base). */
export function olvidarTodo() {
  try { localStorage.removeItem(LLAVE); } catch { /* nada */ }
  borrarDelPerfil();
}


/** El link para volver a ver una compra. */
export function linkDeCompra(token) {
  return `pagar-qr.html#t=${token}`;
}
