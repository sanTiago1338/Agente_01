// ============================================================
// TIAGO STORE · Mi tienda (panel)
// ============================================================
// Lo que antes había que cambiar en el código, ahora desde acá:
//   · Contacto: el WhatsApp de la tienda, el grupo, la comunidad, el
//     correo (todos los botones de la tienda usan estos) y tus redes.
//   · Cobro: la foto del QR del banco.
//   · Avisos: la barra de arriba y el cartel de "Se buscan agentes".
//   · Banners del inicio: cuáles salen, en qué orden y con qué textos.
//   · Tema de temporada: por fechas, siempre Navidad o apagado.
//   · Descuento combo: cuántos Bs se descuentan con 2 productos o más.
//   · Billetera: los montos sugeridos y la recarga mínima y máxima.
//
// Todo se guarda junto (guardar_config_tienda, supabase/38-mi-tienda.sql),
// que revisa cada dato. La tienda lo toma sola (js/config-tienda.js): en
// la próxima página que abra cada cliente ya sale lo nuevo.
// ============================================================

import { sbAdmin } from '../../js/supabase-config.js';
import { prepararImagen } from '../../js/subir-imagen.js';
import { tengoPermiso, carteSinPermiso } from './admin-permiso.js';

const $ = id => document.getElementById(id);
const aviso = (t, tipo) => (window.avisoAdmin ? window.avisoAdmin(t, tipo) : console.log(t));
const escapar = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const QR_DE_SIEMPRE = '../Img/QR%20Bolivianos.jpg';

const ICO = {
  arriba: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg>',
  abajo:  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  borrar: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>',
  mas:    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>'
};


// ============================================================
// 1. ESTILOS (los de la sección; el vidrio es el de siempre)
// ============================================================
const css = document.createElement('style');
css.textContent = `
  .mt-wrap { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; }
  .mt-caja {
    background: var(--capa-tarjeta); -webkit-backdrop-filter: var(--capa-blur); backdrop-filter: var(--capa-blur);
    border: 1px solid var(--capa-canto); border-radius: var(--radio); box-shadow: var(--sombra);
    padding: 16px;
  }
  .mt-caja > h3 { font-size: 15px; font-weight: 700; color: var(--tinta); margin: 0; }
  .mt-caja > p.mt-sub { font-size: 12.5px; color: var(--tinta-suave); margin: 3px 0 14px; }
  .mt-campos { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 14px; }
  .mt-campos .ancho { grid-column: 1 / -1; }
  .mt-campo label { display: block; font-size: 12px; font-weight: 600; color: var(--tinta-suave); margin-bottom: 4px; }
  .mt-campo small { display: block; font-size: 11.5px; color: var(--tinta-tenue); margin-top: 3px; }
  .mt-campo input[type=text], .mt-campo input[type=tel], .mt-campo input[type=email],
  .mt-campo input[type=url], .mt-campo input[type=number], .mt-campo select, .mt-campo textarea {
    width: 100%; min-height: 40px; padding: 8px 10px; border-radius: 10px; box-sizing: border-box;
    border: 1px solid var(--separador-2); background: var(--capa-campo, #fff);
    font: inherit; font-size: 14.5px; color: var(--tinta);
  }
  .mt-campo textarea { resize: vertical; min-height: 60px; }
  .mt-campo input:focus, .mt-campo select:focus, .mt-campo textarea:focus {
    outline: none; border-color: var(--tinta); box-shadow: 0 0 0 3px rgba(20,22,26,.08);
  }
  .mt-tel { display: flex; align-items: stretch; border-radius: 10px; overflow: hidden;
            border: 1px solid var(--separador-2); background: var(--capa-campo, #fff); }
  .mt-tel span { display: grid; place-items: center; padding: 0 10px; font-weight: 700; font-size: 14px;
                 color: var(--tinta-media); border-right: 1px solid var(--separador); background: var(--superficie-2); }
  .mt-tel input { border: none !important; border-radius: 0 !important; box-shadow: none !important; }
  .mt-fila { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .mt-fila .sw { font-size: 13.5px; }

  .mt-qr { display: flex; gap: 16px; align-items: center; flex-wrap: wrap; }
  .mt-qr img { width: 150px; height: 150px; object-fit: contain; border-radius: 12px; background: #fff;
               border: 1px solid var(--separador); }
  .mt-qr .mt-botones { display: grid; gap: 8px; }

  .mt-opciones { display: grid; gap: 8px; }
  .mt-opcion { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 12px;
               border: 1px solid var(--separador); background: var(--capa-caja); box-shadow: var(--canto-campo); cursor: pointer; }
  .mt-opcion input { margin-top: 2px !important; }
  .mt-opcion b { display: block; font-size: 14px; color: var(--tinta); }
  .mt-opcion small { display: block; font-size: 12.5px; color: var(--tinta-suave); }

  .mt-banners { display: grid; gap: 12px; }
  .mt-banner { border: 1px solid var(--separador); border-radius: 14px; padding: 12px; background: var(--capa-caja); box-shadow: var(--canto-campo); }
  .mt-banner.apagado { opacity: .6; }
  .mt-ban-cab { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; }
  .mt-ban-muestra { flex: none; width: 46px; height: 30px; border-radius: 8px; }
  .mt-ban-cab b { flex: 1; min-width: 0; font-size: 14px; color: var(--tinta); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mt-ban-cab .mt-mini { flex: none; display: inline-grid; place-items: center; width: 32px; height: 32px; border-radius: 9px;
                         border: 1px solid var(--separador-2); background: var(--capa-boton); box-shadow: var(--canto-boton); color: var(--tinta-media); cursor: pointer; }
  .mt-ban-cab .mt-mini:disabled { opacity: .35; cursor: default; }
  .mt-ban-cab .mt-mini.peligro { color: var(--borrar); }
  .mt-banner .mt-campos { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .mt-color { display: flex; gap: 8px; align-items: center; }
  .mt-color input[type=color] { width: 44px; height: 40px; padding: 2px; border-radius: 10px; border: 1px solid var(--separador-2); background: var(--capa-campo); }
  .mt-nota { font-size: 12.5px; color: var(--tinta-suave); background: var(--superficie-2); border-radius: 10px; padding: 8px 10px; margin-bottom: 12px; }

  .mt-guardar {
    position: sticky; bottom: calc(10px + env(safe-area-inset-bottom)); z-index: 5;
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 12px 14px; border-radius: 14px;
    background: var(--capa-tarjeta); -webkit-backdrop-filter: var(--capa-blur); backdrop-filter: var(--capa-blur);
    border: 1px solid var(--capa-canto); box-shadow: var(--sombra);
  }
  /* La barra es de vidrio transparente: el halo es para que se lea también
     cuando pasa por encima del QR o de una foto */
  .mt-guardar .mt-estado { flex: 1; min-width: 160px; font-size: 12.5px; font-weight: 600; color: var(--tinta-media);
    text-shadow: 0 0 2px #fff, 0 0 4px #fff, 0 0 9px rgba(255,255,255,.95), 0 0 14px rgba(255,255,255,.9); }
  .mt-guardar .mt-estado.cambios { color: var(--warn); font-weight: 700; }

  @media (max-width: 820px) {
    .mt-guardar { bottom: calc(var(--barra-movil, 68px) + 10px + env(safe-area-inset-bottom)); }
  }
  @media (max-width: 700px) {
    .mt-campos, .mt-banner .mt-campos { grid-template-columns: minmax(0, 1fr); }
    /* El nombre del banner arriba y sus botones en el renglón de abajo:
       en una sola fila no entraban y la pantalla se corría de costado */
    .mt-ban-cab { flex-wrap: wrap; }
    .mt-ban-cab b { flex: 1 1 calc(100% - 60px); }
    .mt-ban-cab .sw { margin-left: auto; }
    .mt-guardar .btn { flex: 1; justify-content: center; }
  }
`;
document.head.appendChild(css);


// ============================================================
// 2. LA VISTA
// ============================================================
$('vistaTienda').innerHTML = `
  <div class="mt-wrap">
    <section class="mt-caja" aria-labelledby="mtConTit">
      <h3 id="mtConTit">Contacto</h3>
      <p class="mt-sub">Todos los botones de WhatsApp de la tienda, el grupo, la comunidad y el correo del pie de página.</p>
      <div class="mt-campos">
        <div class="mt-campo"><label for="mtWa">WhatsApp de la tienda</label>
          <div class="mt-tel"><span>+591</span><input id="mtWa" type="tel" inputmode="numeric" maxlength="16" placeholder="7 123 4567"></div>
          <small>Al que te escriben los clientes. Otro país: escribilo con su código.</small></div>
        <div class="mt-campo"><label for="mtCorreo">Correo de contacto</label>
          <input id="mtCorreo" type="email" maxlength="120" placeholder="tucorreo@gmail.com">
          <small>El del pie de página. Vacío: no se muestra.</small></div>
        <div class="mt-campo"><label for="mtGrupo">Grupo de WhatsApp</label>
          <input id="mtGrupo" type="url" maxlength="120" placeholder="https://chat.whatsapp.com/…">
          <small>La burbuja verde y "Unirme al grupo". Vacío: no se muestran.</small></div>
        <div class="mt-campo"><label for="mtComunidad">Comunidad o canal de WhatsApp</label>
          <input id="mtComunidad" type="url" maxlength="120" placeholder="https://chat.whatsapp.com/…">
          <small>"Unirme a la comunidad". Vacío: no se muestra.</small></div>
        <div class="mt-campo"><label for="mtFacebook">Facebook</label>
          <input id="mtFacebook" type="text" maxlength="200" placeholder="facebook.com/tutienda" autocomplete="off">
          <small>Tu página. Sale en Contacto; vacío: no se muestra.</small></div>
        <div class="mt-campo"><label for="mtInstagram">Instagram</label>
          <input id="mtInstagram" type="text" maxlength="200" placeholder="@tutienda" autocomplete="off">
          <small>Tu usuario o el enlace. Vacío: no se muestra.</small></div>
        <div class="mt-campo"><label for="mtTiktok">TikTok</label>
          <input id="mtTiktok" type="text" maxlength="200" placeholder="@tutienda" autocomplete="off">
          <small>Tu usuario o el enlace. Vacío: no se muestra.</small></div>
      </div>
    </section>

    <section class="mt-caja" aria-labelledby="mtQrTit">
      <h3 id="mtQrTit">QR del banco</h3>
      <p class="mt-sub">El que ven los clientes para pagar en bolivianos (página de pago y "Recargar mi billetera"). El de Binance se cambia en Ventas → Cobros.</p>
      <div class="mt-qr">
        <img id="mtQrImg" src="${QR_DE_SIEMPRE}" alt="QR del banco">
        <div class="mt-botones">
          <label class="btn btn-fantasma" style="cursor:pointer">Cambiar la foto del QR
            <input id="mtQrArchivo" type="file" accept="image/*" hidden></label>
          <button type="button" class="btn btn-fantasma" id="mtQrSiempre">Volver al de siempre</button>
          <small id="mtQrNota" style="font-size:12px;color:var(--tinta-suave)"></small>
        </div>
      </div>
    </section>

    <section class="mt-caja" aria-labelledby="mtAvTit">
      <h3 id="mtAvTit">Avisos de la tienda</h3>
      <p class="mt-sub">La barra de arriba de todas las páginas y el cartel del inicio.</p>
      <div class="mt-campos">
        <div class="mt-campo ancho"><label for="mtBarra">Barra de arriba</label>
          <input id="mtBarra" type="text" maxlength="160">
          <small>Vacía: no se muestra.</small></div>
        <div class="mt-campo ancho mt-fila">
          <button type="button" class="sw" role="switch" id="mtPromoSw" aria-checked="false">
            <span class="sw-riel"><span class="sw-bola"></span></span>Mostrar el cartel del inicio</button></div>
        <div class="mt-campo"><label for="mtPromoTit">Título del cartel</label>
          <input id="mtPromoTit" type="text" maxlength="60"></div>
        <div class="mt-campo"><label for="mtPromoTxt">Texto del cartel</label>
          <input id="mtPromoTxt" type="text" maxlength="140"></div>
        <div class="mt-campo"><label for="mtPromoBtn">Botón</label>
          <input id="mtPromoBtn" type="text" maxlength="20"></div>
        <div class="mt-campo"><label for="mtPromoMsj">Mensaje que te llega por WhatsApp</label>
          <input id="mtPromoMsj" type="text" maxlength="200"></div>
      </div>
    </section>

    <section class="mt-caja" aria-labelledby="mtBanTit">
      <h3 id="mtBanTit">Banners del inicio</h3>
      <p class="mt-sub">Los carteles grandes que pasan solos. La foto sale de la plataforma o del juego que nombra cada uno (la misma de su tarjeta).</p>
      <div class="mt-nota" id="mtBanNota" hidden></div>
      <div class="mt-banners" id="mtBanners"></div>
      <div class="mt-fila" style="margin-top:12px">
        <button type="button" class="btn btn-fantasma" id="mtBanAgregar">${ICO.mas}Agregar banner</button>
        <button type="button" class="btn btn-fantasma" id="mtBanSiempre">Volver a los de siempre</button>
      </div>
    </section>

    <section class="mt-caja" aria-labelledby="mtTemTit">
      <h3 id="mtTemTit">Tema de temporada</h3>
      <p class="mt-sub">La nieve, las luces y los colores de Navidad.</p>
      <div class="mt-opciones" role="radiogroup" aria-labelledby="mtTemTit">
        <label class="mt-opcion"><input type="radio" name="mtTema" value="auto">
          <span><b>Por fechas</b><small>Navidad del 4 de noviembre al 6 de enero, solo.</small></span></label>
        <label class="mt-opcion"><input type="radio" name="mtTema" value="navidad">
          <span><b>Siempre Navidad</b><small>Aunque no sea la fecha.</small></span></label>
        <label class="mt-opcion"><input type="radio" name="mtTema" value="normal">
          <span><b>Apagado</b><small>La tienda de siempre, sin adornos.</small></span></label>
      </div>
    </section>

    <section class="mt-caja" aria-labelledby="mtVenTit">
      <h3 id="mtVenTit">Ventas y billetera</h3>
      <p class="mt-sub">El descuento por llevar 2 productos o más, y cómo recargan su billetera los clientes.</p>
      <div class="mt-campos">
        <div class="mt-campo"><label for="mtCombo">Descuento combo (Bs)</label>
          <input id="mtCombo" type="number" inputmode="decimal" min="0" max="50" step="0.5">
          <small>Con 2 productos o más. 0: sin descuento.</small></div>
        <div class="mt-campo"><label for="mtMontos">Montos sugeridos para recargar (Bs)</label>
          <input id="mtMontos" type="text" inputmode="numeric" maxlength="60" placeholder="10, 20, 50, 100, 200">
          <small>Separados por coma, hasta 8.</small></div>
        <div class="mt-campo"><label for="mtMin">Recarga mínima (Bs)</label>
          <input id="mtMin" type="number" inputmode="decimal" min="1" max="1000" step="1"></div>
        <div class="mt-campo"><label for="mtMax">Recarga máxima (Bs)</label>
          <input id="mtMax" type="number" inputmode="decimal" min="1" max="20000" step="1"></div>
      </div>
    </section>

    <div class="mt-guardar">
      <span class="mt-estado" id="mtEstado">Cargando…</span>
      <a class="btn btn-fantasma" href="../index.html" target="_blank" rel="noopener">Ver tienda</a>
      <button type="button" class="btn btn-primario" id="mtGuardar" disabled>Guardar cambios</button>
    </div>
  </div>`;


// ============================================================
// 3. LOS DATOS
// ============================================================
let CONF = null;          // lo guardado
let BANNERS = [];         // los que se están editando
let USA_LOS_DE_SIEMPRE = true;
let QR = null;            // URL del QR subido (null = el de siempre)
let cambios = false;
let cargando = false;

function marcarCambios(si = true) {
  cambios = si;
  const e = $('mtEstado');
  if (si) { e.textContent = 'Tenés cambios sin guardar'; e.classList.add('cambios'); }
  else {
    e.classList.remove('cambios');
    e.textContent = CONF && CONF.actualizado_en
      ? 'Guardado el ' + new Date(CONF.actualizado_en).toLocaleString('es-BO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      : 'Todo como venía de fábrica';
  }
  $('mtGuardar').disabled = !si;
}

// Los banners que vienen escritos en index.html, para editarlos
async function bannersDeLaPagina() {
  try {
    const r = await fetch('../index.html', { cache: 'no-store' });
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
    return [...doc.querySelectorAll('#heroTrack .hero-slide')].map(s => {
      const titulo = s.querySelector('.hero-title');
      const span = titulo && titulo.querySelector('span');
      const tag = s.querySelector('.hero-tag');
      const cta = s.querySelector('.hero-cta');
      const busca = (cta && cta.getAttribute('onclick') || '').match(/value='([^']*)'/);
      const color = (s.getAttribute('style') || '').match(/#[0-9a-fA-F]{6}/);
      return {
        activo: true,
        tipo: s.dataset.juego ? 'juego' : 'plataforma',
        nombre: s.dataset.juego || s.dataset.plataforma || '',
        etiqueta: tag ? tag.textContent.trim() : '',
        destacada: !!(tag && tag.classList.contains('hero-tag--new')),
        titulo: titulo ? [...titulo.childNodes].filter(n => n.nodeType === 3).map(n => n.nodeValue).join('').trim() : '',
        titulo2: span ? span.textContent.trim() : '',
        texto: (s.querySelector('.hero-sub') || {}).textContent?.trim() || '',
        boton: cta ? cta.textContent.replace(/→/g, '').trim() : 'Ver más',
        buscar: busca ? busca[1] : '',
        color: color ? color[0].toLowerCase() : '#4a0080'
      };
    }).filter(b => b.nombre);
  } catch (e) {
    console.warn('No se pudieron leer los banners de la página:', e);
    return [];
  }
}

async function cargar() {
  if (cargando) return;
  cargando = true;
  const permiso = await tengoPermiso();
  if (!permiso.puede) {
    cargando = false;
    $('vistaTienda').querySelector('.mt-wrap').innerHTML = carteSinPermiso(permiso.motivo, 'mt-caja');
    return;
  }
  const { data, error } = await sbAdmin.rpc('config_tienda');
  cargando = false;
  if (error) {
    const falta = error.code === 'PGRST202' || /could not find the function/i.test(error.message || '');
    $('mtEstado').textContent = falta ? 'Falta preparar la base: corré supabase/38-mi-tienda.sql' : 'No se pudo leer: ' + error.message;
    return;
  }
  CONF = data || {};
  await pintar();
  marcarCambios(false);
}

async function pintar() {
  const c = CONF;
  // Bolivia: se muestra sin el 591 (va escrito al lado del campo)
  $('mtWa').value = String(c.whatsapp || '').replace(/^591(?=\d{8}$)/, '');
  $('mtCorreo').value = c.correo || '';
  $('mtGrupo').value = c.grupo || '';
  $('mtComunidad').value = c.comunidad || '';
  $('mtFacebook').value = c.facebook || '';
  $('mtInstagram').value = c.instagram || '';
  $('mtTiktok').value = c.tiktok || '';

  QR = c.qr_bs || null;
  pintarQr();

  $('mtBarra').value = c.barra || '';
  const p = c.promo || {};
  $('mtPromoSw').setAttribute('aria-checked', String(!!p.activo));
  $('mtPromoTit').value = p.titulo || '';
  $('mtPromoTxt').value = p.texto || '';
  $('mtPromoBtn').value = p.boton || '';
  $('mtPromoMsj').value = p.mensaje || '';

  USA_LOS_DE_SIEMPRE = !Array.isArray(c.banners);
  BANNERS = USA_LOS_DE_SIEMPRE ? await bannersDeLaPagina() : c.banners.map(b => ({ ...b }));
  pintarBanners();

  const tema = ['auto', 'navidad', 'normal'].includes(c.tema) ? c.tema : 'auto';
  document.querySelectorAll('input[name="mtTema"]').forEach(r => { r.checked = r.value === tema; });

  $('mtCombo').value = c.combo ?? 4;
  const b = c.billetera || {};
  $('mtMontos').value = (b.montos || [10, 20, 50, 100, 200]).join(', ');
  $('mtMin').value = b.minimo ?? 10;
  $('mtMax').value = b.maximo ?? 2000;
}

function pintarQr() {
  $('mtQrImg').src = QR || QR_DE_SIEMPRE;
  $('mtQrSiempre').style.display = QR ? '' : 'none';   // el CSS del botón le gana a hidden
  $('mtQrNota').textContent = QR ? 'Usando el QR que subiste.' : 'Usando el QR de siempre.';
}

function pintarBanners() {
  $('mtBanNota').hidden = !USA_LOS_DE_SIEMPRE;
  $('mtBanNota').textContent = 'Estos son los banners que trae la página. Cambiá lo que quieras y guardá: desde ahí salen los tuyos.';
  $('mtBanners').innerHTML = BANNERS.length ? BANNERS.map((b, i) => `
    <article class="mt-banner${b.activo === false ? ' apagado' : ''}" data-i="${i}">
      <div class="mt-ban-cab">
        <span class="mt-ban-muestra" style="background:linear-gradient(135deg, ${escapar(b.color || '#4a0080')}, #0d0d0d)"></span>
        <b>${i + 1}. ${escapar(b.titulo || b.nombre || 'Banner nuevo')}${b.titulo2 ? ' ' + escapar(b.titulo2) : ''}</b>
        <button type="button" class="sw" role="switch" data-b="activo" aria-checked="${b.activo !== false}" title="Mostrarlo en la tienda">
          <span class="sw-riel"><span class="sw-bola"></span></span></button>
        <button type="button" class="mt-mini" data-mover="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">${ICO.arriba}</button>
        <button type="button" class="mt-mini" data-mover="1" ${i === BANNERS.length - 1 ? 'disabled' : ''} aria-label="Bajar">${ICO.abajo}</button>
        <button type="button" class="mt-mini peligro" data-quitar aria-label="Quitar este banner">${ICO.borrar}</button>
      </div>
      <div class="mt-campos">
        <div class="mt-campo"><label>Es de</label>
          <select data-b="tipo">
            <option value="plataforma"${b.tipo !== 'juego' ? ' selected' : ''}>Una plataforma</option>
            <option value="juego"${b.tipo === 'juego' ? ' selected' : ''}>Un juego (recargas)</option>
          </select></div>
        <div class="mt-campo"><label>Nombre ${b.tipo === 'juego' ? 'del juego' : 'de la plataforma'}</label>
          <input type="text" data-b="nombre" maxlength="60" value="${escapar(b.nombre)}" placeholder="${b.tipo === 'juego' ? 'Free Fire' : 'Netflix'}">
          <small>De acá sale la foto.</small></div>
        <div class="mt-campo"><label>Color de fondo</label>
          <div class="mt-color"><input type="color" data-b="color" value="${escapar(b.color || '#4a0080')}"></div></div>
        <div class="mt-campo"><label>Etiqueta</label>
          <input type="text" data-b="etiqueta" maxlength="24" value="${escapar(b.etiqueta)}" placeholder="NUEVO">
          <label class="mt-fila" style="margin-top:6px;font-weight:500"><input type="checkbox" data-b="destacada"${b.destacada ? ' checked' : ''}> Resaltada</label></div>
        <div class="mt-campo"><label>Título</label>
          <input type="text" data-b="titulo" maxlength="30" value="${escapar(b.titulo)}" placeholder="NETFLIX"></div>
        <div class="mt-campo"><label>Título resaltado</label>
          <input type="text" data-b="titulo2" maxlength="30" value="${escapar(b.titulo2)}" placeholder="PREMIUM"></div>
        <div class="mt-campo ancho"><label>Texto</label>
          <input type="text" data-b="texto" maxlength="120" value="${escapar(b.texto)}"></div>
        <div class="mt-campo"><label>Botón</label>
          <input type="text" data-b="boton" maxlength="24" value="${escapar(b.boton)}" placeholder="Ver más"></div>
        ${b.tipo === 'juego' ? `<div class="mt-campo"><label>Al tocarlo</label><small style="margin-top:10px">Abre Recargas de juegos.</small></div>` : `
        <div class="mt-campo"><label>Al tocarlo busca</label>
          <input type="text" data-b="buscar" maxlength="60" value="${escapar(b.buscar)}" placeholder="${escapar(b.nombre || 'Netflix')}">
          <small>Vacío: busca el nombre.</small></div>`}
      </div>
    </article>`).join('')
    : '<p class="mt-nota">Sin banners: el inicio no muestra el carrusel. Agregá uno.</p>';
}


// ============================================================
// 4. LO QUE SE TOCA
// ============================================================
// Cualquier cambio en un campo
$('vistaTienda').addEventListener('input', e => {
  const art = e.target.closest('.mt-banner');
  if (art && e.target.dataset.b) {
    const b = BANNERS[Number(art.dataset.i)];
    const k = e.target.dataset.b;
    b[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    USA_LOS_DE_SIEMPRE = false;
    if (k === 'tipo') pintarBanners();
    if (k === 'color') art.querySelector('.mt-ban-muestra').style.background = `linear-gradient(135deg, ${b.color}, #0d0d0d)`;
    if (k === 'titulo' || k === 'titulo2' || k === 'nombre') {
      art.querySelector('.mt-ban-cab b').textContent =
        `${Number(art.dataset.i) + 1}. ${b.titulo || b.nombre || 'Banner nuevo'}${b.titulo2 ? ' ' + b.titulo2 : ''}`;
    }
  }
  marcarCambios();
});
$('vistaTienda').addEventListener('change', e => {
  if (e.target.matches('select[data-b], input[type=checkbox][data-b], input[type=radio]')) {
    $('vistaTienda').dispatchEvent(new Event('input', { bubbles: true }));
  }
});

$('vistaTienda').addEventListener('click', e => {
  const sw = e.target.closest('.sw');
  if (sw) {
    const prendido = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', String(prendido));
    const art = sw.closest('.mt-banner');
    if (art) {
      BANNERS[Number(art.dataset.i)].activo = prendido;
      art.classList.toggle('apagado', !prendido);
      USA_LOS_DE_SIEMPRE = false;
    }
    marcarCambios();
    return;
  }
  const art = e.target.closest('.mt-banner');
  const mover = e.target.closest('[data-mover]');
  if (art && mover) {
    const i = Number(art.dataset.i), j = i + Number(mover.dataset.mover);
    if (j < 0 || j >= BANNERS.length) return;
    [BANNERS[i], BANNERS[j]] = [BANNERS[j], BANNERS[i]];
    USA_LOS_DE_SIEMPRE = false;
    pintarBanners(); marcarCambios();
    return;
  }
  if (art && e.target.closest('[data-quitar]')) {
    const b = BANNERS[Number(art.dataset.i)];
    if (!confirm(`¿Quitar el banner "${b.titulo || b.nombre || 'nuevo'}"?`)) return;
    BANNERS.splice(Number(art.dataset.i), 1);
    USA_LOS_DE_SIEMPRE = false;
    pintarBanners(); marcarCambios();
    return;
  }
  if (e.target.closest('#mtBanAgregar')) {
    if (BANNERS.length >= 12) { aviso('Hasta 12 banners', 'error'); return; }
    BANNERS.push({ activo: true, tipo: 'plataforma', nombre: '', etiqueta: '', destacada: false,
                   titulo: '', titulo2: '', texto: '', boton: 'Ver más', buscar: '', color: '#4a0080' });
    USA_LOS_DE_SIEMPRE = false;
    pintarBanners(); marcarCambios();
    const ultimo = $('mtBanners').lastElementChild;
    if (ultimo) { ultimo.scrollIntoView({ behavior: 'smooth', block: 'center' }); ultimo.querySelector('[data-b="nombre"]')?.focus({ preventScroll: true }); }
    return;
  }
  if (e.target.closest('#mtBanSiempre')) {
    if (!confirm('¿Volver a los banners que trae la página? Los tuyos se borran al guardar.')) return;
    bannersDeLaPagina().then(l => { BANNERS = l; USA_LOS_DE_SIEMPRE = true; pintarBanners(); marcarCambios(); });
    return;
  }
  if (e.target.closest('#mtQrSiempre')) {
    QR = null; pintarQr(); marcarCambios();
    return;
  }
  if (e.target.closest('#mtGuardar')) guardar();
});

// La foto del QR: se achica a 1200 px (sigue nítida) y se sube al depósito
$('mtQrArchivo').addEventListener('change', async e => {
  const archivo = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!archivo) return;
  if (!/^image\//.test(archivo.type)) { aviso('Elegí una foto', 'error'); return; }
  $('mtQrNota').textContent = 'Subiendo…';
  try {
    const dataUri = await achicar(archivo, 1200);
    QR = await prepararImagen(dataUri, 'qr-banco');
    pintarQr();
    $('mtQrNota').textContent = 'Subido: tocá Guardar cambios para que lo vean los clientes.';
    marcarCambios();
  } catch (err) {
    $('mtQrNota').textContent = '';
    aviso(err.message || 'No se pudo subir la foto', 'error');
  }
});

function achicar(archivo, lado) {
  return new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onerror = () => mal(new Error('No se pudo leer la foto'));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => mal(new Error('Esa foto no se puede abrir'));
      img.onload = () => {
        const k = Math.min(1, lado / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);   // sin fondo transparente
        g.drawImage(img, 0, 0, c.width, c.height);
        ok(c.toDataURL('image/jpeg', 0.92));
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(archivo);
  });
}


// ============================================================
// 5. GUARDAR
// ============================================================
// Lo que se escribe como sale de la app ("@tutienda", "instagram.com/x")
// pasa a ser el enlace completo, que es lo que acepta la base
function enlaceDeRed(red, valor) {
  let v = String(valor || '').trim();
  if (!v) return '';
  const dominio = { facebook: 'www.facebook.com', instagram: 'www.instagram.com', tiktok: 'www.tiktok.com' }[red];
  if (/^@?[\w.]+$/.test(v) && !/\.(com|me)$/i.test(v)) {        // solo el usuario
    v = v.replace(/^@/, '');
    return `https://${dominio}/${red === 'tiktok' ? '@' : ''}${v}`;
  }
  if (!/^https?:\/\//i.test(v)) v = 'https://' + v;
  return v.replace(/^http:\/\//i, 'https://');
}

function lo_que_se_guarda() {
  const wa = $('mtWa').value.replace(/\D/g, '');
  return {
    whatsapp: /^\d{8}$/.test(wa) ? '591' + wa : wa,
    correo: $('mtCorreo').value.trim(),
    grupo: $('mtGrupo').value.trim(),
    comunidad: $('mtComunidad').value.trim(),
    facebook: enlaceDeRed('facebook', $('mtFacebook').value),
    instagram: enlaceDeRed('instagram', $('mtInstagram').value),
    tiktok: enlaceDeRed('tiktok', $('mtTiktok').value),
    qr_bs: QR,
    barra: $('mtBarra').value.trim(),
    promo: {
      activo: $('mtPromoSw').getAttribute('aria-checked') === 'true',
      titulo: $('mtPromoTit').value.trim(),
      texto: $('mtPromoTxt').value.trim(),
      boton: $('mtPromoBtn').value.trim(),
      mensaje: $('mtPromoMsj').value.trim()
    },
    tema: (document.querySelector('input[name="mtTema"]:checked') || {}).value || 'auto',
    combo: Number($('mtCombo').value || 0),
    billetera: {
      montos: $('mtMontos').value.split(/[^\d.]+/).filter(Boolean).map(Number),
      minimo: Number($('mtMin').value || 0),
      maximo: Number($('mtMax').value || 0)
    },
    banners: USA_LOS_DE_SIEMPRE ? null : BANNERS.map(b => ({ ...b, nombre: (b.nombre || '').trim() }))
  };
}

async function guardar() {
  const datos = lo_que_se_guarda();
  if (datos.banners && datos.banners.some(b => !b.nombre)) {
    aviso('Cada banner necesita el nombre de su plataforma o juego', 'error');
    return;
  }
  const btn = $('mtGuardar');
  btn.disabled = true;
  btn.textContent = 'Guardando…';
  const { data, error } = await sbAdmin.rpc('guardar_config_tienda', { p: datos });
  btn.textContent = 'Guardar cambios';
  if (error) {
    btn.disabled = false;
    aviso(error.message || 'No se pudo guardar', 'error');
    return;
  }
  CONF = data;
  await pintar();
  marcarCambios(false);
  aviso('✓ Guardado: la tienda ya lo muestra', 'ok');
}

// Con cambios sin guardar, el panel no se recarga solo (js/al-dia.js)
(window.tiagoOcupado = window.tiagoOcupado || []).push(() => cambios);

// Si salís con cambios sin guardar, te avisa
window.addEventListener('beforeunload', e => {
  if (cambios) { e.preventDefault(); e.returnValue = ''; }
});


// ============================================================
// 6. CUÁNDO SE CARGA
// ============================================================
document.addEventListener('vista-cambiada', e => {
  if (e.detail.vista === 'tienda' && !cambios) cargar();
});
if (location.hash === '#tienda') cargar();
