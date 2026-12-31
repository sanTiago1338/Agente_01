// ============================================================
// TIAGO STORE · La tienda
// ============================================================
// Estaba dentro de index.html, en un <script> de 1.890 lineas.
//
// Es un script CLASICO, no un modulo, y tiene que seguir siendolo:
// las funciones que define (abrirPlataforma, filterProducts, openCart...)
// las llaman los onclick escritos en el HTML, y para eso tienen que
// vivir en el scope global. Un modulo las encerraria y los botones
// dejarian de responder.
//
// Por lo mismo va SIN defer y en el mismo lugar del body donde
// estaba: mas abajo hay codigo que cuenta con que esto ya corrio.
// ============================================================

    // Las fotos en dos tamaños vienen de js/fotos.js. Si ese archivo no
    // llegó (un corte justo ahí), van las grandes de siempre: la tienda no
    // se queda sin dibujar por una foto.
    if (!window.fotoSrc) window.fotoSrc = url => `src="${String(url).replace(/"/g, '&quot;')}"`;
    if (!window.fotoChica) window.fotoChica = url => url;

    // ===== PRODUCT DATA =====
    // ==========================================================
    // CATÁLOGO DE PRODUCTOS
    // ==========================================================
    // Los productos YA NO se escriben acá.
    // Viven en Supabase y se cargan solos — ver el <script type="module">
    // al final de este archivo.
    //
    // Para agregar, editar o borrar productos, cambiar precios,
    // nombres o imágenes:  abrí  /admin
    // Nunca más hay que tocar este HTML.
    // ==========================================================
    let PRODUCTS = [];
    let catalogoCargado = false;
    // El que llegó de Supabase en esta visita (no el guardado de la anterior)
    let catalogoFresco = false;

    // Supabase llama a esto en cada cambio (tiempo real).
    // Con { guardado: true } lo llama el final de este archivo con el
    // catálogo de la visita anterior: se dibuja la tienda al instante, pero
    // los links de "Comprar de nuevo" y "Renovar" esperan al de verdad.
    window.__aplicarCatalogo = function (productos, opciones) {
      const guardado = !!(opciones && opciones.guardado);
      if (guardado && catalogoFresco) return;   // ya llegó el de verdad: el viejo no lo pisa
      PRODUCTS = productos;
      catalogoCargado = true;
      if (!guardado) catalogoFresco = true;
      renderCategorias();   // pestañas según lo que haya en Supabase
      renderSubfiltros();
      renderProducts();
      actualizarFotosDePlataforma();   // banners con la foto de su plataforma, y las Ofertas
      volverALaAltura();
      if (guardado) return;
      // El carrito se rearma con los precios frescos que acaban de llegar.
      reconstruirCarrito();
      // Si volvió con "atrás" a una pantalla de la ventana, se la abre
      restaurarPantalla();
      // "Comprar de nuevo" desde Mis compras
      recomprarDesdeElLink();
      // "Renovala con un toque", desde el aviso de vencimiento
      renovarDesdeElLink();
      // "Carro" en la barra de abajo de otra página
      carritoDesdeElLink();
      // Un precio tocado en Planes
      verDesdeElLink();
    };

    // La barra de abajo de las otras páginas (js/barra-abajo.js) lleva a
    // index.html#carro: se abre el carrito, ya con los precios de ahora.
    function carritoDesdeElLink() {
      if (!/^#carro$/i.test(location.hash)) return;
      // Que recargar la página no lo vuelva a abrir
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* da igual */ }
      openCart();
    }

    // Desde Planes (planes.html): #ver=<id> abre la ficha de ese plan, y
    // #formato=completa deja la tienda filtrada. El primero sirve también
    // para mandarle a un cliente el enlace directo a un producto.
    function verDesdeElLink() {
      const m = location.hash.match(/^#(?:ver=([0-9a-f-]{36})|formato=(1-pantalla|1-dispositivo|completa))$/i);
      if (!m) return;
      // Que recargar la página no lo vuelva a abrir
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* da igual */ }
      if (m[2]) {
        elegirFormato(m[2].toLowerCase());
        document.querySelector('.cat-tabs-wrap').scrollIntoView({ block: 'center' });
        return;
      }
      const p = PRODUCTS.find(x => x.fid === m[1].toLowerCase());
      if (!p) return;                               // ya no existe: queda la tienda
      if (!grupoDe(p.id)) soltarFiltros();          // con un filtro puesto podía no estar a la vista
      abrirFicha(p.id);
    }

    // "Comprar de nuevo" (mis-compras.html) llega con #comprar=<id>,<id>:
    // se ponen esos productos en el carrito (uno por vez que aparezca el
    // id) y se abre. Los que ya no se venden se saltean. Una sola vez por
    // visita: el catálogo vuelve a llegar con cada cambio en vivo.
    let recompraHecha = false;
    function recomprarDesdeElLink() {
      if (recompraHecha) return;
      const m = location.hash.match(/^#comprar=([0-9a-f,-]+)$/i);
      if (!m) return;
      recompraHecha = true;
      // Que el link no vuelva a armar el carrito si recarga la página
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* da igual */ }

      const cuantas = new Map();
      m[1].split(',').filter(Boolean).forEach(fid => cuantas.set(fid, (cuantas.get(fid) || 0) + 1));

      let agregado = null;
      for (const [fid, n] of cuantas) {
        const p = PRODUCTS.find(x => x.fid === fid);
        if (!p || p.soldOut || sinPrecio(p)) continue;
        const item = cart.find(i => i.id === p.id);
        if (item) { item.qty = Math.max(item.qty, Math.min(n, topeDe(p))); item.cuando = Date.now(); }
        else cart.push({ ...p, qty: Math.min(n, topeDe(p)), cuando: Date.now() });
        agregado = p.id;
      }
      if (agregado === null) return;      // nada de eso se vende ya: queda la tienda

      updateCartCount();
      guardarCarrito();
      openCart({ agregado });
    }

    // El aviso de vencimiento que le mandás por WhatsApp (ver
    // supabase/21-renovar-directo-al-pago.sql) trae #renovar=<id>&wa=<celular>:
    // el carrito queda con ese producto solo y se abre directo en "Pagar",
    // con el recordatorio prendido y su número puesto si la otra vez lo
    // había pedido. Toca, paga y listo.
    //
    // Lo que hubiera en el carrito se saca: casi siempre es lo de la compra
    // anterior, y pagarlo de nuevo sin darse cuenta sería peor que tener que
    // volver a elegirlo. Si ese plan ya no se vende, se le muestran los otros
    // planes de la misma plataforma.
    function renovarDesdeElLink() {
      if (recompraHecha) return;
      const m = location.hash.match(/^#renovar=([0-9a-f-]{36})(?:&wa=([67]\d{7}))?$/i);
      if (!m) return;
      recompraHecha = true;
      try { history.replaceState(history.state, '', location.pathname + location.search); } catch (e) { /* da igual */ }

      const p = PRODUCTS.find(x => x.fid === m[1].toLowerCase());
      if (!p) return;                               // ya no existe: queda la tienda
      if (p.soldOut || sinPrecio(p)) {
        const g = grupoDe(p.id);
        if (g) abrirPlataforma(g.clave);
        return;
      }

      cart = [{ ...p, qty: 1, cuando: Date.now() }];
      updateCartCount();
      guardarCarrito();
      openCart({ agregado: p.id, renovando: true });
      irAPaso(3);

      // El mismo número de la otra vez: si todavía no se registró en este
      // navegador, la ventana de registro (al tocar Pagar) ya lo trae escrito
      if (m[2]) recordarWa(m[2]);
    }

    // Los dos links también pueden llegar con la tienda ya abierta en esta
    // pestaña: ahí no se recarga la página, solo cambia lo de después del #.
    window.addEventListener('hashchange', () => {
      if (!catalogoFresco) return;
      if (/^#carro$/i.test(location.hash)) { carritoDesdeElLink(); return; }
      if (/^#(ver|formato)=/i.test(location.hash)) { verDesdeElLink(); return; }
      if (!/^#(comprar|renovar)=/i.test(location.hash)) return;
      recompraHecha = false;
      recomprarDesdeElLink();
      renovarDesdeElLink();
    });

    // Si Supabase falla, lo mostramos en la grilla en vez de dejarla vacía.
    window.__errorCatalogo = function (mensaje) {
      // Ya se ve el catálogo guardado: mejor dejarlo que tapar la tienda
      // con el error (se actualiza solo cuando Supabase vuelva a responder)
      if (catalogoCargado && !catalogoFresco) {
        console.warn('Catálogo: se muestra el guardado.', mensaje);
        return;
      }
      catalogoCargado = true;
      const grid = document.getElementById('5');
      if (!grid) return;
      grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:3.5rem 1rem;">
        <div style="font-size:2.2rem; margin-bottom:.75rem; color:var(--error, #dc2626);">${icono('alerta')}</div>
        <div style="font-weight:900; color:var(--tinta); margin-bottom:.4rem;">No se pudo cargar el catálogo</div>
        <div style="font-size:.9rem; color:var(--tinta-media);">Revisá tu internet y probá de nuevo.</div>
        <button type="button" onclick="location.reload()" style="margin-top:1.1rem; padding:.7rem 1.4rem; border:1px solid rgba(255,255,255,.9); border-radius:999px; background:rgba(255,255,255,.65); color:var(--tinta); font:800 .9rem 'Outfit',sans-serif; cursor:pointer; box-shadow:0 4px 12px rgba(20,22,26,.08), 0 0 0 .5px rgba(20,22,26,.1);">Probar de nuevo</button>
      </div>`;
      // Volvió internet: se carga solo (el error, en inglés, queda en la consola)
      window.addEventListener('online', () => { if (!PRODUCTS.length) location.reload(); }, { once: true });
    };

    let currentCat = 'all';
    let currentSub = 'all';
    let currentFormato = 'all';   // "Filtrar": '1-pantalla' | '1-dispositivo' | 'completa'
    let currentSearch = '';
    let currentPage = 1;
    // Cuántas plataformas trae cada página: al menos 12, y siempre filas
    // completas según las columnas que muestra la grilla (2 en el celular,
    // hasta 6 en la compu; ver css/tienda.css). Con 5 columnas son 15 y
    // no 12: si no, la última fila quedaba con dos tarjetas sueltas.
    const MINIMO_POR_PAGINA = 12;
    function itemsPorPagina() {
      const grid = document.getElementById('5');
      const cols = grid
        ? getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length
        : 0;
      return cols > 0 ? cols * Math.ceil(MINIMO_POR_PAGINA / cols) : MINIMO_POR_PAGINA;
    }

    // Si al girar la tablet o achicar la ventana cambian las columnas,
    // se rearma la página para que siga saliendo con filas completas.
    let porPaginaActual = 0;
    window.addEventListener('resize', () => {
      const n = itemsPorPagina();
      if (n === porPaginaActual) return;
      // En la página donde quedan las plataformas que estaba mirando
      currentPage = Math.floor((currentPage - 1) * porPaginaActual / n) + 1;
      porPaginaActual = n;
      if (catalogoCargado) renderProducts();
    });
    let cartCount = 0;
    let cart = [];

    // ==========================================================
    // CARRITO PERSISTENTE
    // ==========================================================
    // Guardamos SOLO id + cantidad, no una copia del producto.
    // Los datos (precio, nombre, imagen) se releen del catálogo cada vez,
    // así el carrito siempre muestra el precio actual aunque lo cambies
    // desde el panel mientras el cliente lo tiene abierto.
    //
    // Y dos datos más para que lo pagado salga del carrito: fid, el id de la
    // base, y cuando, la última vez que tocó esa línea (sacarDelCarrito en
    // js/pedido-automatico.js).
    // ==========================================================
    const CART_KEY = 'zonavip_carrito';

    function guardarCarrito() {
      try {
        localStorage.setItem(CART_KEY,
          JSON.stringify(cart.map(i => ({ id: i.id, fid: i.fid, qty: i.qty, cuando: i.cuando }))));
      } catch (e) {
        // Modo incógnito o almacenamiento lleno: el carrito sigue
        // funcionando en memoria, solo no sobrevive a la recarga.
      }
    }

    function leerCarritoGuardado() {
      try {
        const datos = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
        return Array.isArray(datos) ? datos : [];
      } catch (e) {
        return [];
      }
    }

    // Rearma el carrito con los datos frescos del catálogo.
    // Descarta lo que ya no existe o quedó agotado.
    function reconstruirCarrito() {
      const guardado = leerCarritoGuardado();
      const antes = guardado.length;

      cart = guardado
        .map(({ id, qty, cuando }) => {
          const p = PRODUCTS.find(x => x.id === id);
          return (p && !p.soldOut) ? { ...p, qty: Math.max(1, Number(qty) || 1), cuando } : null;
        })
        .filter(Boolean);

      // Si algo se cayó del carrito, actualizamos lo guardado (y si es de
      // antes y no dice qué producto es, también)
      if (cart.length !== antes || guardado.some(i => !i.fid)) guardarCarrito();
      updateCartCount();
    }

    // El carrito cambió por fuera de esta pantalla: se pagó en la página de
    // pago, o lo tocó en otra pestaña. Si está abierto, se dibuja de nuevo.
    // (La usa también js/pedido-pendiente.js.)
    function carritoAlDia() {
      if (!catalogoCargado || pagandoConSaldo) return;
      const como = () => cart.map(i => `${i.id}x${i.qty}`).join('|');
      const antes = como();
      reconstruirCarrito();
      if (como() === antes || !ventanaAbierta() || !document.getElementById('crPaso2')) return;
      const estabaPagando = pasoActual === 3;
      openCart({ redibujar: true });
      // Iba a pagar y se encuentra con el carrito distinto: se le dice
      const lista = estabaPagando && document.querySelector('#crPaso2 .cr-scroll');
      if (lista) lista.insertAdjacentHTML('afterbegin', '<div class="cr-agregado" role="status">Tu carrito cambió recién: fijate cómo quedó y seguí.</div>');
    }

    // Si el cliente tiene la tienda abierta en dos pestañas,
    // el carrito se mantiene igual en las dos.
    window.addEventListener('storage', e => { if (e.key === CART_KEY) carritoAlDia(); });

    // Volvió con "atrás" desde la página de pago: el navegador la muestra como
    // la dejó, con el botón en "Un momento…" y el carrito de antes de pagar
    window.addEventListener('pageshow', e => {
      if (!e.persisted) return;
      soltarPago();
      carritoAlDia();
    });

    function updateCartCount() {
      cartCount = cart.reduce((sum, item) => sum + item.qty, 0);
      // El contador del "Carro" de la barra de abajo (el de arriba ya no está)
      document.getElementById('7').textContent = cartCount;
    }


    function generateLogoSvg(name, imgColor) {
      // Extraer nombre corto del servicio (máx 2 palabras)
      let short = name.replace(/\(.*?\)/g, '').replace(/\s*—.*$/, '').trim();
      short = short.replace(/\b(PRO|PLUS|Premium|Estándar|Standard|Business|Ultra|Basic|Lite|Essential)\b.*/i, '').trim();
      const words = short.split(/\s+/).filter(w => w.length > 0);

      const line1 = (words[0] || '').toUpperCase();
      const line2 = (words[1] || '').toUpperCase();
      const hasTwo = line2.length > 0;

      const colors = (imgColor || '#1e1e1e,#333').split(',');
      const c1 = colors[0].trim();
      const c2 = (colors[1] || colors[0]).trim();

      // viewBox cuadrado 160x160. Ancho útil = 144px.
      const maxLen = Math.max(line1.length || 1, line2.length || 1);
      const fsByWidth = Math.floor(144 / (maxLen * 0.62));
      const fsByHeight = hasTwo ? 44 : 64;
      const fs = Math.round(Math.min(fsByWidth, fsByHeight, 64) * 0.9);

      // Centrado vertical en viewBox 160x160 (centro = 80).
      let textBlock;
      if (hasTwo) {
        const gap = 10;
        const y1 = Math.round(80 - (fs + gap) / 2 + 0.36 * fs);
        const y2 = y1 + fs + gap;
        textBlock =
          `<text x="80" y="${y1}" font-family="Arial Black,Impact,sans-serif" font-size="${fs}" font-weight="900" fill="white" fill-opacity="0.95" text-anchor="middle">${line1}</text>` +
          `<text x="80" y="${y2}" font-family="Arial Black,Impact,sans-serif" font-size="${fs}" font-weight="900" fill="white" fill-opacity="0.72" text-anchor="middle">${line2}</text>`;
      } else {
        const y = Math.round(80 + 0.36 * fs);
        textBlock =
          `<text x="80" y="${y}" font-family="Arial Black,Impact,sans-serif" font-size="${fs}" font-weight="900" fill="white" fill-opacity="0.95" text-anchor="middle">${line1}</text>`;
      }

      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160" overflow="hidden"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient><linearGradient id="sh" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="rgba(255,255,255,0.12)"/><stop offset="100%" stop-color="rgba(0,0,0,0)"/></linearGradient></defs><rect width="160" height="160" fill="url(#bg)"/><rect width="160" height="160" fill="url(#sh)"/><rect x="5" y="5" width="150" height="150" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1" rx="7"/>${textBlock}</svg>`;
      return `data:image/svg+xml,${encodeURIComponent(svg)}`;
    }

    // Logos personalizados locales (carpeta /Img/). Se busca por keyword.
    // Para usar tu propio logo: coloca el archivo en /Img/ (ej. /Img/netflix.png)
    // y añade aquí la entrada: 'netflix': 'Img/netflix.png'
    // Formatos soportados: .png .jpg .jpeg .webp .svg
    const LOCAL_LOGOS = {
      // Más específicas primero (para evitar matches genéricos)
      // Sin Netflix, IPTV, Flujo, Hallow, Pixlr, Linear, Apple Music, Drama
      // Box, Tele Latino, Zona IPTV, ChatGPT, Canva ni las "completas" de Disney y Claude:
      // esas fotos se borraron de Img/opt y los productos ya tienen la suya
      // en Storage. Si alguno se queda sin imagen, cae al logo de Google de
      // más abajo en vez de a un cuadro roto.
      'disney plus + espn':     'Img/Disney%20%2B%20ESPN.jpg',
      'youtube premium':        'Img/You%20Tube.jpg',
      'hbo max (3 meses':       'Img/Hho%20Max%203%20meses.jpg',
      'notion business':        'Img/NOTION%20BUSINESS%20AI.png',
      'rixx':                   'Img/RIXX%20PRO%20AI.png',
      'wink studio':            'Img/WINK%20STUDIO%20VIDEO%20EDITOR.png',
      'ibispaint':              'Img/IBISPAINT%20PREMIUM.png',
      'moclow':                 'Img/MOCLOW%20AI.png',
      'pelidom':                'Img/PELIDOM.png',
      'beautiful ai':           'Img/BEAUTIFUL%20AI.png',
      'iqiyi':                  'Img/iQIYI%20VIP.png',
      'qobuz':                  'Img/QOBUZ%20STUDIO.png',
      'openart':                'Img/OPENART%20AI.png',
      'hma':                    'Img/VPN%20HMA%207DIAS.jpg',
      'brawl stars':            'Img/Brawl%20Stars.png',
      'clash of clans':         'Img/Clash%20of%20Clans.png',
      'clash royale':           'Img/Clash%20Royale.png',
      'roblox':                 'Img/Roblox.png',
      'mobile legends':         'Img/Mobile%20Legends.png',
      'pug mobile':             'Img/Pug%20Mobile.png',
      // Generales
      'amazon music':  'Img/Amazon%20Music.jpg',
      'capcut':        'Img/Cap%20cut.jpg',
      'claude':        'Img/Claude.jpg',
      'deezer':        'Img/Deezer.jpg',
      'free fire':     'Img/Free%20fire.jpg',
      'gamma':         'Img/Gamma.jpg',
      'gemini':        'Img/Gemini.jpg',
      'grok':          'Img/Grok.jpg',
      'hbo':           'Img/Hbo.jpeg',
      'leonardo':      'Img/Leonardo%20IA.jpg',
      'magis':         'Img/Magis%20TV.jpg',
      'paramount':     'Img/Paramount%2B.png',
      'perplexity':    'Img/Perplexity.jpg',
      'prime video':   'Img/Prime%20Video.jpg',
      'spotify':       'Img/Spotyfi.jpg',
      'tidal':         'Img/Tidal.jpeg',
      'ufc':           'Img/UFC.jpg',
      'viki':          'Img/Viki%20Rakuten%20.jpeg',
      'vix':           'Img/Vix.jpg',
      'youtube':       'Img/You%20Tube.jpg',
    };

    // Todas las imágenes llenan la tarjeta: las fotos y los pósters son
    // cuadrados o casi, y los logos que generamos son vectores que
    // agrandan sin perder filo.
    //
    // El caso aparte es el favicon de Google, que se pide con su tamaño
    // en la URL (sz=128). A 128px no alcanza para llenar la tarjeta sin
    // verse borroso, así que pedimos el mismo ícono al doble. Vale
    // también para las imágenes viejas guardadas en Supabase, que
    // quedaron apuntando a sz=128.
    function enAlta(url) {
      return url.includes('/s2/favicons') ? url.replace(/([?&]sz=)\d+/, '$1256') : url;
    }

    // Redirige cualquier imagen de /Img a su versión liviana de /Img/opt.
    // Los originales pesaban hasta 3,7 MB (PNG de 1152x2048) para mostrarse
    // en un cuadrito de 265 px. Las de /Img/opt son JPEG de 720 px a q80: hasta 96%
    // más livianas y sin diferencia visible ni en un celular a 3x.
    // Se hace acá, en el código, y no renombrando los archivos, porque las
    // rutas viven en Supabase (campo "imagen" de cada producto): así no hay
    // que migrar la base y los originales siguen sirviendo de respaldo.
    // Las genera optimizar-imagenes.ps1.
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

    function imgOptimizada(url) {
      if (typeof url !== 'string') return url;
      // Si ya apunta a la carpeta optimizada, no la volvemos a mapear
      // (si no, una ruta cargada a mano desde el panel daría Img/opt/opt/…).
      // Las de /Img/opt van en WebP (un 27% menos que el JPEG, oct 2026);
      // el .jpg sigue al lado como respaldo
      const o = url.match(/^Img\/opt\/(.+)\.jpe?g$/i);
      if (o) return `Img/opt/${o[1]}.webp`;
      if (/^Img\/opt\//i.test(url)) return url;
      const m = url.match(/^Img\/(.+)\.(png|jpe?g)$/i);
      return m ? `Img/opt/${m[1]}.webp` : url;
    }

    // Envoltura: todo lo que devuelva getImageUrlBase pasa por el redirector,
    // sin importar por cuál de sus muchos `return` haya salido.
    function getImageUrl(productName, category, imgColor, urlGuardada) {
      return imgOptimizada(getImageUrlBase(productName, category, imgColor, urlGuardada));
    }

    function getImageUrlBase(productName, category, imgColor, urlGuardada) {
      // 0) Si el producto tiene imagen guardada en Supabase (subida desde el
      //    panel de admin, o migrada del catálogo viejo), esa manda y corta acá.
      //    Esto es lo que permite cambiar la imagen de un producto sin tocar código.
      if (typeof urlGuardada === 'string' && urlGuardada.trim() !== '') return enAlta(urlGuardada);

      const gf  = 'https://www.google.com/s2/favicons?sz=256&domain=';
      const nameLC = productName.toLowerCase();

      // ChatGPT GO y Business mantienen su imagen original (favicon), no el logo local
      if (nameLC.includes('chatgpt go') || nameLC.includes('chatgpt business')) {
        return `${gf}chatgpt.com`;
      }

      // Logo dedicado para IPTV Smarter PRO Z TV (evita el genérico de IPTV)
      if (nameLC.includes('pro z tv')) {
        return `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="ztv" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#2a0a52"/><stop offset="100%" stop-color="#7b1fa2"/></linearGradient></defs><rect width="160" height="160" rx="20" fill="url(#ztv)"/><rect x="12" y="12" width="136" height="136" rx="14" fill="none" stroke="rgba(255,255,255,0.25)" stroke-width="1.5"/><text x="80" y="58" font-family="Arial,sans-serif" font-size="15" font-weight="800" fill="#fff" text-anchor="middle" letter-spacing="1">IPTV SMARTER</text><text x="80" y="98" font-family="Arial Black,Impact,sans-serif" font-size="44" font-weight="900" fill="#fff" text-anchor="middle" letter-spacing="2">Z TV</text><text x="80" y="128" font-family="Arial,sans-serif" font-size="11" font-weight="800" fill="#ffd700" text-anchor="middle" letter-spacing="1">LIGA BOLIVIANA</text></svg>')}`;
      }

      // 1) Primero busca un logo local en /Img/
      for (let [key, url] of Object.entries(LOCAL_LOGOS)) {
        if (nameLC.includes(key)) return url;
      }

      const mapping = {
        // ── STREAMING ────────────────────────────────────────────────
        'netflix':         `${gf}netflix.com`,
        'disney':          `${gf}disneyplus.com`,
        'paramount':       `${gf}paramountplus.com`,
        'prime video':     `${gf}primevideo.com`,
        'magis':           `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="mg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff8800"/><stop offset="100%" stop-color="#ff4400"/></linearGradient></defs><rect width="128" height="128" rx="28" fill="url(#mg)"/><text x="64" y="62" font-family="Arial Black,Impact,sans-serif" font-size="30" font-weight="900" fill="#fff" text-anchor="middle" letter-spacing="1">MAGIS</text><text x="64" y="100" font-family="Arial Black,Impact,sans-serif" font-size="36" font-weight="900" fill="#fff" fill-opacity="0.9" text-anchor="middle" letter-spacing="3">TV</text></svg>')}`,
        'flujo':           `${gf}flujotv.com`,
        'tele latino':     `${gf}telelatino.net`,
        'iptv':            `${gf}iptvsmarters.com`,
        'veltix':          `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="vx" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3a0000"/><stop offset="100%" stop-color="#a30000"/></linearGradient></defs><rect width="160" height="160" rx="20" fill="url(#vx)"/><text x="80" y="80" font-family="Arial Black,Impact,sans-serif" font-size="34" font-weight="900" fill="#fff" text-anchor="middle" dominant-baseline="central" letter-spacing="2">VELTIX</text><text x="80" y="118" font-family="Arial,sans-serif" font-size="11" font-weight="700" fill="#ffd700" text-anchor="middle" letter-spacing="1">LIGA BOLIVIANA</text></svg>')}`,
        'plex':            `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="px" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1a1a1a"/><stop offset="100%" stop-color="#3a3a3a"/></linearGradient></defs><rect width="160" height="160" rx="20" fill="url(#px)"/><text x="80" y="78" font-family="Arial Black,Impact,sans-serif" font-size="38" font-weight="900" fill="#e5a00d" text-anchor="middle" dominant-baseline="central" letter-spacing="2">PLEX</text><text x="80" y="116" font-family="Arial,sans-serif" font-size="14" font-weight="800" fill="#fff" text-anchor="middle" letter-spacing="3">TV</text></svg>')}`,
        'hbo':             `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><linearGradient id="hb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#7b2ff7"/><stop offset="100%" stop-color="#4a00b0"/></linearGradient></defs><rect width="128" height="128" rx="28" fill="url(#hb)"/><text x="64" y="84" font-family="Arial Black,Impact,sans-serif" font-size="48" font-weight="900" fill="#fff" text-anchor="middle" letter-spacing="3">HBO</text></svg>')}`,
        'crunchyroll':     `${gf}crunchyroll.com`,
        'capcut':          `${gf}capcut.com`,
        'vix':             `${gf}vix.com`,
        'viki':            `${gf}viki.com`,
        'drama box':       `${gf}dramaboxapp.com`,
        'peacock':         `${gf}peacocktv.com`,
        'shadowz':         `${gf}shadowz.fr`,
        'retrocrush':      `${gf}retrocrush.tv`,
        'mubi':            `${gf}mubi.com`,
        'ufc':             `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="ufcg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0a0a0a"/><stop offset="100%" stop-color="#2a2a2a"/></linearGradient></defs><rect width="160" height="160" rx="20" fill="url(#ufcg)"/><rect x="14" y="14" width="132" height="132" rx="14" fill="none" stroke="#ffd700" stroke-width="1.5" stroke-opacity="0.55"/><text x="80" y="78" font-family="Arial Black,Impact,sans-serif" font-size="58" font-weight="900" fill="#fff" text-anchor="middle" dominant-baseline="central" letter-spacing="3">UFC</text><text x="80" y="124" font-family="Arial,sans-serif" font-size="11" font-weight="800" fill="#ffd700" text-anchor="middle" letter-spacing="2">ULTIMATE FIGHTING</text></svg>')}`,

        // ── MÚSICA ───────────────────────────────────────────────────
        'youtube premium': `${gf}youtube.com`,
        'youtube':         `${gf}youtube.com`,
        'spotify':         `${gf}spotify.com`,
        'tidal':           `${gf}tidal.com`,
        'deezer':          `${gf}deezer.com`,
        'apple tv':        `${gf}tv.apple.com`,
        'apple music':     `${gf}music.apple.com`,
        'donna ai':        `${gf}donna.ai`,
        'epidemic':        `${gf}epidemicsound.com`,
        'podimo':          `${gf}podimo.com`,
        'brain.fm':        `${gf}brain.fm`,
        'audio beta':      `${gf}audiobeta.com`,
        'soundcloud':      `${gf}soundcloud.com`,
        'audiomack':       `${gf}audiomack.com`,
        'napster':         `${gf}napster.com`,

        // ── IA & TOOLS ───────────────────────────────────────────────
        'chatgpt':         `${gf}chatgpt.com`,
        'grok':            `${gf}x.ai`,
        'leonardo':        `${gf}leonardo.ai`,
        'jarvis':          `${gf}jarvis.cx`,
        'google ai':       `${gf}google.com`,
        'gemini':          `${gf}gemini.google.com`,
        'perplexity':      `${gf}perplexity.ai`,
        'claude':          `${gf}claude.ai`,
        'canva':           `${gf}canva.com`,
        'adobe photoshop': `${gf}adobe.com`,
        'adobe express':   `${gf}express.adobe.com`,
        'adobe':           `${gf}adobe.com`,
        'beautiful ai':    `${gf}beautiful.ai`,
        'prezi':           `${gf}prezi.com`,
        'gamma':           `${gf}gamma.app`,
        'trading':         `${gf}tradingview.com`,
        'videoideas':      `${gf}videoideas.ai`,
        'freepik':         `${gf}freepik.com`,
        'lovable':         `${gf}lovable.dev`,
        'kapwing':         `${gf}kapwing.com`,
        'meitu':           `${gf}meitu.com`,
        'discord':         `${gf}discord.com`,
        'dinolingo':       `${gf}dinolingo.com`,
        'duolingo':        `${gf}duolingo.com`,
        'notion':          `${gf}notion.so`,
        'figma':           `${gf}figma.com`,
        'talkpal':         `${gf}talkpal.ai`,
        'uizard':          `${gf}uizard.io`,
        'wispr':           `${gf}wispr.ai`,
        'creative fabrica':`${gf}creativefabrica.com`,
        'talkio':          `${gf}talkio.ai`,
        'mindstudio':      `${gf}mindstudio.ai`,
        'idagio':          `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160"><defs><linearGradient id="idg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#1a1207"/><stop offset="100%" stop-color="#3d2a0f"/></linearGradient><linearGradient id="idgold" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ffd700"/><stop offset="100%" stop-color="#b8860b"/></linearGradient></defs><rect width="160" height="160" rx="20" fill="url(#idg)"/><rect x="14" y="14" width="132" height="132" rx="14" fill="none" stroke="url(#idgold)" stroke-width="1.5" stroke-opacity="0.7"/><text x="80" y="78" font-family="Georgia,serif" font-size="30" font-weight="900" fill="url(#idgold)" text-anchor="middle" dominant-baseline="central" letter-spacing="3" font-style="italic">IDAGIO</text><text x="80" y="118" font-family="Arial,sans-serif" font-size="9" font-weight="700" fill="#ffd700" fill-opacity="0.85" text-anchor="middle" letter-spacing="3">CLASSICAL MUSIC</text></svg>')}`,
        'nextory':         `${gf}nextory.com`,

        // ── JUEGOS ───────────────────────────────────────────────────
        'brawl stars':     `${gf}brawlstars.com`,
        'free fire':       `${gf}ff.garena.com`,
        'clash of clans':  `${gf}clashofclans.com`,
        'clash royale':    `${gf}clashroyale.com`,
        'roblox':          `${gf}roblox.com`,
        'mobile legends':  `${gf}mobilelegends.com`,
        'pug mobile':      `${gf}pubg.com`,

        // ── SEGUIDORES ───────────────────────────────────────────────
        'instagram':       `${gf}instagram.com`,
        'tiktok':          `${gf}tiktok.com`,
        'facebook':        `${gf}facebook.com`,

        // ── VPN ──────────────────────────────────────────────────────
        'potato':          `${gf}potatovpn.com`,
        'hma':             `${gf}hidemyass.com`,
        'vpn express':     `${gf}expressvpn.com`,
        'expressvpn':      `${gf}expressvpn.com`,
        'nordvpn':         `${gf}nordvpn.com`,
        'norvpn':          `${gf}nordvpn.com`,
        'surfshark':       `${gf}surfshark.com`,
      };

      for(let [key, url] of Object.entries(mapping)) {
        if(nameLC.includes(key)) return url;
      }

      return generateLogoSvg(productName, imgColor);
    }

    // Esqueletos animados mientras Supabase responde (~300ms).
    function renderSkeletons() {
      const grid = document.getElementById('5');
      if (!grid) return;
      grid.innerHTML = Array.from({ length: itemsPorPagina() }, () => `
        <div class="product-card skeleton-card">
          <div class="skeleton-box" style="aspect-ratio:1/1; border-radius:12px;"></div>
          <div class="product-body">
            <div class="skeleton-box" style="height:22px; width:45%; margin-bottom:.6rem;"></div>
            <div class="skeleton-box" style="height:13px; width:65%; margin-bottom:.6rem;"></div>
            <div class="skeleton-box" style="height:15px; width:90%;"></div>
          </div>
          <div class="skeleton-box" style="height:42px; border-radius:10px;"></div>
        </div>`).join('');
      const pag = document.getElementById('6');
      if (pag) pag.innerHTML = '';
    }

    // ==========================================================
    // AGRUPACIÓN POR PLATAFORMA
    // ==========================================================
    // La grilla ya no muestra una tarjeta por variante, sino una por
    // servicio. "Netflix Premium 4K (1 pantalla)" y "(Cuenta Completa)"
    // se juntan en una tarjeta que dice "DESDE 29.90Bs", y al tocarla
    // se abre un panel con los dos planes.
    // ==========================================================

    // "Netflix Premium 4K (1 pantalla)" -> "Netflix Premium 4K"
    //
    // Saca dos cosas que hablan del plan y no de la plataforma:
    // los paréntesis, estén donde estén, y las palabras de variante
    // del final. Así "Claude IA Pro Renovable" y "Claude IA Pro
    // (cuenta asignada) Privada" caen en la misma tarjeta.
    const VARIANTE_FINAL = /\s+(renovable|privad[oa]|personal|compartid[oa]|complet[ao]|individual)$/i;

    // Marcas que van sí o sí en una sola tarjeta, aunque sus planes se
    // llamen distinto entre sí ("Deezer PRO Familiar" y "Deezer Premium").
    // Si el nombre del producto menciona la marca, cae acá.
    //
    // Para unir otra plataforma, agregá su nombre a esta lista: el texto
    // que escribas es el que se muestra en la tarjeta.
    const MARCAS_UNIFICADAS = ['Tidal', 'Deezer', 'Gemini', 'Nextory', 'Duolingo']
      .map(marca => [marca, new RegExp(`\\b${marca}\\b`, 'i')]);

    function plataformaDe(nombre, categoria) {
      // En COMBOS el nombre completo es el producto. "PRIME VIDEO + TIDAL"
      // no es un plan de Tidal: unificarlo por marca hacía que la tarjeta
      // dijera solo "Tidal" y le escondiera al cliente la mitad de lo que
      // estaba comprando. Lo mismo con "DUOLINGO SUPER + Audiomack".
      if (categoria !== 'combos') {
        const marca = MARCAS_UNIFICADAS.find(([, busca]) => busca.test(String(nombre || '')));
        if (marca) return marca[0];
      }

      let n = String(nombre || '')
        .replace(/\([^)]*\)/g, ' ')   // "(cuenta asignada)", "(1 pantalla)"
        .replace(/\s+/g, ' ')         // los dobles espacios que quedan
        .trim();

      // En bucle por si arrastra más de una: "... Renovable Privada"
      let previo;
      do {
        previo = n;
        n = n.replace(VARIANTE_FINAL, '').trim();
      } while (n !== previo && n !== '');

      return n || String(nombre || '').trim();
    }

    // ---------- Bolivianos o USDT ----------
    // Los precios se guardan siempre en Bs. Si el cliente elige ver en
    // USDT (el selector de arriba, o "Binance Pay" al pagar), se muestran
    // divididos por el tipo de cambio que cargás en el panel (Ventas →
    // Cobros), redondeados para arriba al centavo: nunca se pide de menos.
    // Binance aparece recién cuando cargaste tu QR (lo manda
    // js/tienda-catalogo.js a __aplicarCobro, desde datos_de_cobro()).
    // USDT se paga con Binance: Binance Pay con tu QR, o (desde otra
    // billetera) depósito por la red BSC a tu dirección, que la página de
    // pago muestra dentro de la misma opción. No es otra forma de pago.
    const COBRO = { usdtBs: 10, binanceQr: null, binancePayId: null };
    let MONEDA = (() => {
      try { return localStorage.getItem('tiago-moneda') === 'USDT' ? 'USDT' : 'Bs'; }
      catch (e) { return 'Bs'; }
    })();
    const hayBinance = () => !!COBRO.binanceQr;
    const enUsdt     = () => MONEDA === 'USDT' && hayBinance();
    // "Mi saldo" en el paso Pagar: se paga con la billetera del perfil
    // (supabase/31-perfiles-y-billetera.sql), siempre en Bs
    let usarSaldo = false;
    // Había elegido su saldo y dejó de alcanzarle: se pasó al QR solo, y se
    // le dice hasta que elija de nuevo (pintarTotales)
    let quedoSinSaldo = false;
    // 'saldo', 'qr' o 'binance': lo que se paga con lo elegido
    const metodoActual = () => (usarSaldo ? 'saldo' : enUsdt() ? 'binance' : 'qr');
    const aUsdt      = nBs => Math.ceil(Number(((Number(nBs) || 0) / COBRO.usdtBs * 100).toFixed(6))) / 100;
    const moneda     = () => (enUsdt() ? 'USDT' : 'Bs');

    const diasTxt = n => (Number(n) === 1 ? '1 día' : `${n} días`);

    // El número sin la moneda: "15", "15.50" o "1.55" (en USDT, siempre 2 decimales)
    function montoNumero(nBs) {
      if (enUsdt()) return aUsdt(nBs).toFixed(2);
      const n = Number(nBs) || 0;
      return Number.isInteger(n) ? String(n) : n.toFixed(2);
    }
    // Las dos monedas por separado, para las tarjetas de "Elegí cómo pagar"
    const textoBs   = nBs => { const n = Number(nBs) || 0; return (Number.isInteger(n) ? String(n) : n.toFixed(2)) + ' Bs'; };
    const textoUsdt = nBs => aUsdt(nBs).toFixed(2) + ' USDT';

    // Precio con el mismo formato que usa el resto de la tienda, en la
    // moneda elegida: "15Bs" o "1.50USDT"
    function formatoBs(n) {
      return montoNumero(n) + moneda();
    }

    // El precio de antes (tachado) viene del catálogo como texto en Bs
    // ("24.50Bs"): se vuelve a escribir en la moneda elegida
    const antesTxt = p => (p && p.precioAntes ? formatoBs(parseFloat(p.precioAntes)) : '');

    // ---------- Íconos ----------
    // Dibujos de línea en vez de emojis: se ven iguales en todos los
    // celulares, miden lo que la letra de al lado y toman su color.
    const ICONOS = {
      rayo:     '<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
      escudo:   '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
      pantalla: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
      renovar:  '<path d="M21 12a9 9 0 0 1-15.5 6.2L3 16"/><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8"/><path d="M21 3v5h-5M3 21v-5h5"/>',
      lupa:     '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
      alerta:   '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
      globo:    '<circle cx="12" cy="12" r="10"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/>',
      carrito:  '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.7 12.4a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 2-1.5L22 7H6"/>',
      reloj:    '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      correo:   '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-10 6L2 7"/>',
      qr:       '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3"/>',
      moneda:   '<circle cx="12" cy="12" r="9"/><path d="M8 8h8M12 8v9"/><path d="M8.5 11.5c0 1 1.6 1.7 3.5 1.7s3.5-.7 3.5-1.7"/>',
      check:    '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
      billetera:'<path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v3"/><path d="M3 5v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 12h-4a2 2 0 0 0 0 4h4z"/>',
      info:     '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
      texto:    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>'
    };
    function icono(nombre) {
      return `<svg class="ico" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
                   stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONOS[nombre] || ''}</svg>`;
    }

    // ---------- Color de cada plataforma ----------
    // Sale de imagenColor, que ya viene en cada producto ("#8b0000,#e50914").
    // El segundo tono es el vivo de la marca; si falta, se usa el primero.
    function acentoDe(p) {
      const partes = String(p.imgColor || '').split(',').map(s => s.trim());
      const hex = partes.find(c => /^#[0-9a-f]{6}$/i.test(c) && c !== partes[0])
               || partes.find(c => /^#[0-9a-f]{6}$/i.test(c));
      return hex || '#767c88';
    }

    function luminancia(r, g, b) {
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    }

    // Oscurece el color hasta que se lea sobre blanco (4.5:1).
    // El naranja de Crunchyroll o el verde de Spotify quedan
    // preciosos en un logo pero ilegibles como texto en fondo claro.
    function acentoLegible(hex) {
      let r = parseInt(hex.slice(1, 3), 16);
      let g = parseInt(hex.slice(3, 5), 16);
      let b = parseInt(hex.slice(5, 7), 16);
      let vueltas = 0;
      while (1.05 / (luminancia(r, g, b) + 0.05) < 4.5 && vueltas++ < 40) {
        r = Math.round(r * 0.92); g = Math.round(g * 0.92); b = Math.round(b * 0.92);
      }
      return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    }

    // El color de marca rebajado con blanco: 0.08 da el fondo pastel del
    // botón "Ver catálogo" y 0.25 su borde. Se calcula acá y no con
    // color-mix() en el CSS porque hay celulares con navegadores viejos.
    function pastel(hex, cuanto) {
      const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      return '#' + c.map(v => Math.round(v * cuanto + 255 * (1 - cuanto))
                               .toString(16).padStart(2, '0')).join('');
    }

    // Lista de características de cada plan. Todo sale de datos que ya
    // existen, salvo entrega y soporte, que son la promesa fija del
    // negocio (la misma que anuncia la franja superior).
    // Las cuatro filas se pueden escribir a mano desde el panel
    // (campos entrega, soporte, acceso y suscripción). Si el campo
    // quedó vacío se deduce del tipo y del nombre, como siempre.
    // Un guión suelto ("-") esconde esa fila.
    function textoFicha(escrito, deducido) {
      const v = String(escrito || '').trim();
      if (v === '-') return null;
      return v || deducido;
    }

    function caracteristicasDe(p) {
      const t = tiposDe(p);

      const acceso = t.includes('completa')      ? 'Cuenta completa'
                   : t.includes('1-pantalla')    ? '1 pantalla'
                   : t.includes('1-dispositivo') ? '1 dispositivo'
                   : null;

      const plazo = t.includes('mensual')  ? 'Mensual'
                  : t.includes('semanal')  ? 'Semanal'
                  : t.includes('anual')    ? 'Anual'
                  : t.includes('multimes') ? 'Multi-mes'
                  : null;
      const renovable = /renovable/i.test(p.name) || /renovable/i.test(p.tag || '');
      const suscripcion = (plazo || renovable)
        ? (renovable ? (plazo ? plazo + ' · Renovable' : 'Renovable') : plazo)
        : null;

      // Con cuentas cargadas se entrega en el momento de pagar, diga lo que
      // diga la ficha. Cuando se acaban vuelve a lo escrito (o 5 a 30 min).
      const entrega = (p.entregaInmediata && !p.soldOut)
        ? 'Inmediata'
        : textoFicha(p.entrega, 'De 5 a 30 minutos');

      // Rebajado porque la cuenta ya pasó días en el stock: en vez de
      // "Mensual" se dice cuánto le queda de verdad.
      const duracion = p.diasQuedan
        ? `${diasTxt(p.diasQuedan)} (de ${p.diasPlan})`
        : textoFicha(p.suscripcion, suscripcion);

      return [
        [icono('rayo'),     'Entrega',     entrega],
        [icono('escudo'),   'Soporte',     textoFicha(p.soporte,     'Incluido')],
        [icono('pantalla'), 'Acceso',      textoFicha(p.acceso,      acceso)],
        [icono('renovar'),  'Suscripción', duracion]
      ].filter(fila => fila[2]);
    }

    // Junta dos grupos cuando el nombre de uno es el comienzo del otro.
    //
    // "Netflix Premium 4K" y "Netflix Premium 4K Renovable" son el mismo
    // servicio con distinto plan, pero como los nombres difieren quedaban
    // en tarjetas separadas. Acá se unen bajo el nombre más corto.
    //
    // Solo compara dentro de la misma categoría y exige que la diferencia
    // arranque con un espacio, para no juntar "Plex" con "Plexus".
    function fusionarPorPrefijo(mapa) {
      const porCategoria = {};
      [...mapa.keys()].forEach(clave => {
        const corte = clave.indexOf('||');
        const cat = clave.slice(0, corte);
        (porCategoria[cat] = porCategoria[cat] || []).push({ clave, nombre: clave.slice(corte + 2) });
      });

      // clave larga -> clave corta que la absorbe
      const absorbidoPor = new Map();

      Object.values(porCategoria).forEach(grupos => {
        grupos.sort((a, b) => a.nombre.length - b.nombre.length);
        grupos.forEach((corto, i) => {
          const prefijo = corto.nombre.toLowerCase() + ' ';
          for (let j = i + 1; j < grupos.length; j++) {
            const largo = grupos[j];
            if (absorbidoPor.has(largo.clave)) continue;
            if (largo.nombre.toLowerCase().startsWith(prefijo)) {
              absorbidoPor.set(largo.clave, corto.clave);
            }
          }
        });
      });

      if (absorbidoPor.size === 0) return mapa;

      // Sigue la cadena por si A absorbió a B y B a C.
      // Nunca hay ciclos: solo se apunta de un nombre largo a uno más corto.
      const raizDe = clave => {
        let r = clave;
        while (absorbidoPor.has(r)) r = absorbidoPor.get(r);
        return r;
      };

      const fusionado = new Map();
      mapa.forEach((planes, clave) => {
        const raiz = raizDe(clave);
        if (!fusionado.has(raiz)) fusionado.set(raiz, []);
        fusionado.get(raiz).push(...planes);
      });
      return fusionado;
    }

    // Junta los productos ya filtrados en plataformas
    function agruparEnPlataformas(lista) {
      let mapa = new Map();
      lista.forEach(p => {
        const clave = p.cat + '||' + plataformaDe(p.name, p.cat);
        if (!mapa.has(clave)) mapa.set(clave, []);
        mapa.get(clave).push(p);
      });

      mapa = fusionarPorPrefijo(mapa);

      return [...mapa.entries()].map(([clave, planes]) => {
        const disponibles = planes.filter(p => !p.soldOut);
        const base = disponibles[0] || planes[0];
        const precios = (disponibles.length ? disponibles : planes).map(p => p.price).filter(n => n > 0);
        const puestos = disponibles.map(p => p.puesto).filter(n => n > 0);
        const conOferta = planes.filter(p => p.descuento > 0);
        return {
          clave,
          // El nombre sale de la clave, que ya es el más corto del grupo
          nombre: clave.slice(clave.indexOf('||') + 2),
          planes: planes.slice().sort((a, b) => a.price - b.price),
          base,
          desde: precios.length ? Math.min(...precios) : 0,
          // Su lugar en "Recomendado": primero lo que más se vende, después
          // lo que marcaste "Destacado" en el panel, después el orden de
          // siempre. Claude, lo más vendido, estaba en la página 5.
          lugar: puestos.length ? Math.min(...puestos) : disponibles.some(p => p.destacado) ? 100 : 1000,
          // El plan más recientemente creado manda para "El más nuevo"
          nuevo: Math.max(...planes.map(p => p.nuevo || 0)),
          agotada: disponibles.length === 0,
          descuento: conOferta.length ? Math.max(...conOferta.map(p => p.descuento)) : 0
        };
      });
    }

    // Plataformas de la vista actual, para que el panel las encuentre
    let PLATAFORMAS_VISIBLES = [];

    // ---------- BÚSQUEDA POR INICIAL ----------
    // Se escriben las primeras letras y salen solo las plataformas que
    // empiezan así. Antes buscaba el texto en cualquier parte del nombre
    // del plan, y "disney" traía también "DISNEY+ 7ESPN PREMIUM".

    // Compara sin tildes ni mayúsculas, así "musica" encuentra "Música"
    // y "pro z" encuentra "PRO Z TV". normalize('NFD') separa la letra de
    // su tilde, y acá tiramos las tildes sueltas (bloque Unicode 0300-036F).
    function sinTildes(txt) {
      let limpio = '';
      for (const c of String(txt || '').normalize('NFD')) {
        const cod = c.codePointAt(0);
        if (cod < 0x0300 || cod > 0x036F) limpio += c;
      }
      return limpio.toLowerCase().trim();
    }

    // Parte el nombre en palabras sueltas, ignorando "+", guiones y demás
    // signos: "DISNEY+ / STAR" queda como ["disney", "star"].
    function palabrasDe(txt) {
      return sinTildes(txt).split(/[^a-z0-9]+/).filter(Boolean);
    }

    // Antes esto exigía que la plataforma EMPEZARA con lo escrito, así que
    // "max" no encontraba "HBO Max" ni "prime" a "Amazon Prime Video": solo
    // servía si el cliente adivinaba la primera palabra. Ahora cada palabra
    // de la búsqueda tiene que ser el comienzo de alguna palabra del nombre,
    // que sigue dejando fuera coincidencias sueltas en medio de una palabra.
    function empiezaCon(nombre, busqueda) {
      const buscadas = palabrasDe(busqueda);
      if (buscadas.length === 0) return true;
      const enNombre = palabrasDe(nombre);
      return buscadas.every(q => enNombre.some(p => p.startsWith(q)));
    }

    function renderProducts() {
      // Todavía no llegó el catálogo desde Supabase.
      if (!catalogoCargado) { renderSkeletons(); return; }

      // Buscar es buscar en toda la tienda: si el cliente escribió algo,
      // la categoría se ignora. Antes solo miraba dentro de la pestaña
      // abierta, así que estando en "Streaming" buscar un VPN no daba nada.
      const buscando = palabrasDe(currentSearch).length > 0;

      const filtrados = PRODUCTS.filter(p => {
        const catOk = buscando || currentCat === 'all' || p.cat === currentCat;
        // tiposDe() unifica las variantes ("1-device" = "1-dispositivo")
        const subOk = currentSub === 'all' || tiposDe(p).includes(currentSub);
        const formatoOk = currentFormato === 'all' || formatoDe(p) === currentFormato;
        return catOk && subOk && formatoOk;
      });

      // La búsqueda se aplica a la plataforma ya armada, no a cada plan:
      // el cliente escribe las primeras letras y salen solo las plataformas
      // que empiezan así. Los planes de adentro no se tocan.
      const grupos = agruparEnPlataformas(filtrados)
        .filter(g => empiezaCon(g.nombre, currentSearch));

      const sort = document.getElementById('4').value;
      // "El más nuevo" venía sin implementar: era la opción por defecto
      // y no hacía nada, así que lo recién publicado caía al final del
      // catálogo. Los productos viejos no traen fecha y quedan en 0, o
      // sea que conservan el orden de siempre detrás de los nuevos.
      if (sort === 'orden')      grupos.sort((a, b) => a.lugar - b.lugar);   // a igual lugar, el orden de siempre
      if (sort === 'new')        grupos.sort((a, b) => b.nuevo - a.nuevo);
      if (sort === 'price-asc')  grupos.sort((a, b) => a.desde - b.desde);
      if (sort === 'price-desc') grupos.sort((a, b) => b.desde - a.desde);
      if (sort === 'name')       grupos.sort((a, b) => a.nombre.localeCompare(b.nombre));

      PLATAFORMAS_VISIBLES = grupos;

      const total = grupos.length;
      const porPagina = itemsPorPagina();
      porPaginaActual = porPagina;
      const paginas = Math.ceil(total / porPagina);
      currentPage = Math.max(1, Math.min(currentPage, paginas));
      const aLaVista = grupos.slice((currentPage - 1) * porPagina, currentPage * porPagina);

      const grid = document.getElementById('5');

      if (total === 0) {
        grid.innerHTML = `<div style="grid-column:1/-1; text-align:center; padding:3.5rem 1rem;">
          <div style="font-size:2.2rem; margin-bottom:.75rem; color:var(--tinta-tenue);">${icono('lupa')}</div>
          <div style="font-weight:900; color:var(--tinta); margin-bottom:.4rem;">Sin resultados</div>
          <div style="font-size:.9rem; color:var(--tinta-suave);">
            ${currentSearch ? `No encontramos nada para «${escaparHtml(currentSearch.trim())}»`
              : currentFormato !== 'all' ? `No hay planes de «${ETIQUETAS_FORMATO[currentFormato]}» acá`
              : 'No hay productos en esta categoría'}
          </div>
        </div>`;
        renderPagination(0, 0);
        return;
      }

      grid.innerHTML = aLaVista.map(tarjetaPlataforma).join('');
      renderPagination(paginas, total);
    }

    function tarjetaPlataforma(g) {
      // Cuánto mide una tarjeta: de ahí sale si alcanza la foto chica (fotos.js)
      const anchoTarjeta = parseFloat(getComputedStyle(document.getElementById('5')).gridTemplateColumns) || 200;
      const p = g.base;
      const url = getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
      const nombreSeguro = p.name.replace(/'/g, "\\'");

      // Logo, nombre y botón de catálogo, cada uno con el color
      // de su plataforma. El vivo va al borde; el oscurecido, al texto.
      const vivo   = acentoDe(p);
      const legible = acentoLegible(vivo);

      return `
      <button type="button" class="plat-card${g.agotada ? ' plat-card--agotada' : ''}"
              style="--acento:${vivo}; --acento-txt:${legible}; --acento-suave:${pastel(vivo, .08)}; --acento-borde:${pastel(vivo, .25)}"
              onclick="abrirPlataforma('${g.clave.replace(/'/g, "\\'")}')">
        <div class="plat-img">
          <img ${fotoSrc(url, anchoTarjeta)} alt="" loading="lazy" decoding="async"
               onerror="this.onerror=null;this.src=generateLogoSvg('${nombreSeguro}','${p.imgColor}');">
        </div>
        <div class="plat-nombre">${g.nombre}</div>
        <div class="plat-cta">Ver catálogo →</div>
      </button>`;
    }

    // ==========================================================
    // "QUÉ INCLUYE": EL CARTEL QUE SE DA VUELTA
    // ==========================================================
    // La descripción para el cliente (columna detalle): un solo texto que
    // se escribe en el panel. Alcanza con ponerlo en un plan: vale para
    // toda la plataforma.
    //
    // El cartel de la foto queda igual. Si hay texto, suma un botón de
    // vidrio "Qué incluye"; al tocarlo el cartel gira entero y atrás está
    // la misma foto, con el nombre de siempre como título y el texto en un
    // vidrio a la izquierda, así la foto se sigue viendo. El alto lo pone
    // el frente: si el texto es largo, se desliza dentro del vidrio.
    const textoIncluye = planes => planes.map(pl => String(pl.detalle || '').trim()).find(Boolean) || '';

    // El texto tal como lo escribieron: cada renglón es un párrafo, los
    // que empiezan con "-" o "•" son puntos de una lista, y **así** va en
    // negrita. Todo escapado: sale del panel, no es HTML.
    function textoAHtml(texto) {
      const conNegrita = t => escaparHtml(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      let html = '', lista = [];
      const cerrarLista = () => {
        if (lista.length) html += `<ul>${lista.map(b => `<li>${icono('check')}<span>${conNegrita(b)}</span></li>`).join('')}</ul>`;
        lista = [];
      };
      texto.split('\n').map(l => l.trim()).filter(Boolean).forEach(l => {
        const punto = l.match(/^(?:[-•✓]|\*(?!\*))\s*(.+)$/);   // "**negrita**" no es un punto
        if (punto) { lista.push(punto[1]); return; }
        cerrarLista();
        html += `<p>${conNegrita(l)}</p>`;
      });
      cerrarLista();
      return html;
    }

    function cartelQueGira(g, url, frente) {
      const texto = textoIncluye(g.planes);
      // Va detrás de un velo casi negro: con la chica alcanza (fotos.js)
      const foto = `style="background-image:url('${fotoChica(url)}')"`;
      if (!texto) return `<div class="pl-hero" ${foto}>${frente}</div>`;
      return `
          <div class="pl-gira" id="plGira">
            <div class="pl-gira-in">
              <div class="pl-hero pl-cara" ${foto}>
                ${frente.replace('<!--incluye-->', `
                <button type="button" class="pl-incluye" onclick="girarCartel(true)"
                        aria-expanded="false" aria-controls="plDorso">¿Qué incluye? ${icono('info')}</button>`)}
              </div>
              <div class="pl-hero pl-cara pl-dorso" id="plDorso" ${foto} aria-hidden="true">
                <div class="pl-dorso-vidrio">
                  <div class="pl-dorso-cab">
                    <h3>${g.nombre}</h3>
                    <button type="button" class="pl-incluye pl-volver" onclick="girarCartel(false)" tabindex="-1">
                      ${icono('renovar')} Volver</button>
                  </div>
                  <div class="pl-dorso-texto">${textoAHtml(texto)}</div>
                </div>
              </div>
            </div>
          </div>`;
    }

    // La foto de la ficha, con el mismo "¿Qué incluye?" que el cartel de
    // la lista de planes: un botón de vidrio arriba a la derecha, en la
    // esquina; al tocarlo la foto se da vuelta y atrás está el texto en un
    // vidrio, sobre la misma foto, con "Volver" en la misma esquina. El tamaño lo pone la caja de siempre: nada se
    // corre. Sin texto, la foto queda como estaba.
    function fotoQueGira(url, p, plataforma, texto) {
      // La grande, para leer el cartel. Mientras baja se ve la chica, que ya
      // vino con la tarjeta; y lo borroso de atrás y el dorso usan esa.
      const chica = fotoChica(url);
      const espera = chica === url ? ''
        : ` style="background:url('${chica}') center/contain no-repeat" onload="this.style.background='none'"`;
      const fondo = `<span class="fi-foto-fondo" style="background-image:url('${chica}')"></span>`;
      const img = `<img src="${url}" alt="${escaparHtml(p.name)}"${espera}
                   onerror="this.onerror=null;this.src=generateLogoSvg('${p.name.replace(/'/g, "\\'")}','${p.imgColor}');">`;
      if (!texto) return `<div class="fi-foto">${fondo}${img}</div>`;
      return `
            <div class="fi-foto fi-gira" id="fiGira">
              <div class="fi-cara">
                ${fondo}${img}
                <button type="button" class="pl-incluye fi-incluye-btn" onclick="girarFoto(true)"
                        aria-expanded="false" aria-controls="fiDorso">¿Qué incluye? ${icono('info')}</button>
              </div>
              <div class="fi-cara fi-dorso" id="fiDorso" aria-hidden="true">
                <span class="fi-dorso-foto" style="background-image:url('${chica}')"></span>
                <button type="button" class="pl-incluye pl-volver fi-volver-btn" onclick="girarFoto(false)" tabindex="-1">
                  ${icono('renovar')} Volver</button>
                <div class="pl-dorso-vidrio fi-dorso-vidrio">
                  <div class="pl-dorso-cab"><h3>${escaparHtml(plataforma)}</h3></div>
                  <div class="pl-dorso-texto">${textoAHtml(texto)}</div>
                </div>
              </div>
            </div>`;
    }

    function girarFoto(si) {
      const gira = document.getElementById('fiGira');
      if (!gira) return;
      gira.classList.toggle('vuelta', si);
      gira.querySelector('.fi-incluye-btn').setAttribute('aria-expanded', String(si));
      document.getElementById('fiDorso').setAttribute('aria-hidden', String(!si));
      gira.querySelector('.pl-volver').tabIndex = si ? 0 : -1;
      gira.querySelector('.fi-incluye-btn').tabIndex = si ? -1 : 0;
      setTimeout(() => gira.querySelector(si ? '.pl-volver' : '.fi-incluye-btn').focus({ preventScroll: true }), 50);
    }

    function girarCartel(si) {
      const gira = document.getElementById('plGira');
      if (!gira) return;
      gira.classList.toggle('vuelta', si);
      gira.querySelector('.pl-cara:not(.pl-dorso) .pl-incluye').setAttribute('aria-expanded', String(si));
      document.getElementById('plDorso').setAttribute('aria-hidden', String(!si));
      gira.querySelector('.pl-volver').tabIndex = si ? 0 : -1;
      // El foco va al botón de la cara que quedó adelante
      setTimeout(() => gira.querySelector(si ? '.pl-volver' : '.pl-cara:not(.pl-dorso) .pl-incluye').focus({ preventScroll: true }), 50);
    }

    // ==========================================================
    // PANEL DE PLANES DE UNA PLATAFORMA
    // ==========================================================
    // Tocar una plataforma (su tarjeta, una sugerencia del buscador) abre
    // directo la ficha de su plan más barato que se puede comprar: los
    // demás planes se eligen ahí mismo ("Elegí tu plan"). Este panel, con
    // todos los planes juntos, queda en las migas de la ficha (el nombre
    // de la plataforma).
    function abrirPlataforma(clave) {
      const g = PLATAFORMAS_VISIBLES.find(x => x.clave === clave);
      if (!g) return;
      abrirFicha((g.planes.find(pl => !pl.soldOut) || g.planes[0]).id);
    }

    // Usa el mismo modal que el carrito (#8, #9 y #10), así el
    // cierre, el fondo y el scroll se comportan igual que siempre.
    function abrirPlanes(clave) {
      const g = PLATAFORMAS_VISIBLES.find(x => x.clave === clave);
      if (!g) return;

      const p = g.base;
      const url = getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
      const nombreSeguro = p.name.replace(/'/g, "\\'");
      const vivo = acentoDe(p);
      // Arriba dice "entrega inmediata" solo si TODOS los planes que se
      // pueden comprar tienen cuentas cargadas; si alguno no, 5 a 30 min.
      const aLaVenta = g.planes.filter(pl => !pl.soldOut);
      const todosConStock = aLaVenta.length > 0 && aLaVenta.every(pl => pl.entregaInmediata);

      const tarjetas = g.planes.map(pl => {
        const agotado = pl.soldOut === true;
        const urlPlan = getImageUrl(pl.name, pl.cat, pl.imgColor, pl.imagenUrl);
        // Cada característica es un bloquecito: rótulo arriba, dato abajo
        const filas = caracteristicasDe(pl).map(([ic, et, val]) =>
          `<li><span class="ic">${ic}</span><div><small>${et}</small><b>${val}</b></div></li>`).join('');

        // "15 Bs" grande, y abajo lo que costaba tachado con el descuento
        const precioHtml = sinPrecio(pl)
          ? '<div class="plan-precio consultar">A consultar</div>'
          : `<div class="plan-precio">${montoNumero(pl.price)}<small>${moneda()}</small></div>
             ${pl.precioAntes ? `<div class="plan-ahorro"><s>${antesTxt(pl)}</s>${pl.descuento ? `<span class="plan-desc">-${pl.descuento}%</span>` : ''}</div>` : ''}`;

        return `
        <div class="plan-item${agotado ? ' plan-item--agotado' : ''}">
          <div class="plan-in">
            <div class="plan-cab">
              <img class="plan-logo" ${fotoSrc(urlPlan, 52)} alt="" loading="lazy"
                   onerror="this.onerror=null;this.src=generateLogoSvg('${pl.name.replace(/'/g, "\\'")}','${pl.imgColor}');">
              <div class="plan-cab-txt">
                <div class="plan-item-nombre">${pl.name}</div>
                <div class="plan-chips">
                  <span class="plan-chip ${agotado ? 'off' : 'ok'}">${agotado ? '● Agotado' : '● Disponible'}</span>
                  ${!agotado && pl.entregaInmediata ? '<span class="plan-chip ya">' + icono('rayo') + 'Entrega inmediata</span>' : ''}
                  <span class="plan-chip zona">${icono('globo')}Global</span>
                  ${chipDatos(pl)}
                </div>
              </div>
            </div>

            <ul class="plan-features">${filas}</ul>

            <div class="plan-item-pie">
              <div>
                <div class="plan-precio-lbl">Precio final</div>
                ${precioHtml}
              </div>
              ${sinPrecio(pl) && !agotado
                ? `<a class="plan-comprar" href="${waConsulta(pl.name)}" target="_blank" rel="noopener">Consultar</a>`
                : `<button class="plan-comprar" ${agotado ? 'disabled' : ''}
                           onclick="${agotado ? '' : `abrirFicha(${pl.id})`}">
                     ${agotado ? 'Agotado' : icono('carrito') + 'Comprar'}
                   </button>`}
            </div>
          </div>
        </div>`;
      }).join('');

      // La guía sale de la descripción que ya tiene el producto.
      // Si ningún plan tiene descripción, la sección no se muestra.
      const guia = g.planes.map(pl => (pl.desc || '').trim()).filter(Boolean);
      const guiaHtml = guia.length ? `
        <div class="pl-guia">
          <div class="pl-guia-cab">
            <span class="pl-guia-ico">${icono('rayo')}</span>
            <div>
              <b>Guía de activación</b>
              <small>Reglas del servicio</small>
            </div>
          </div>
          <div class="pl-guia-txt">${[...new Set(guia)].join('\n')}</div>
        </div>` : '';

      document.getElementById('10').innerHTML = `
        <div style="--acento:${vivo}">
          <div class="pl-cab">
            <span>Servicios de ${g.nombre}</span>
            <button class="ck-cerrar" onclick="closeModal()" aria-label="Cerrar">✕</button>
          </div>

          ${cartelQueGira(g, url, `
            <div class="pl-hero-txt">
              <div class="pl-hero-fila"><span class="pl-badge">Suscripciones premium</span><!--incluye--></div>
              <h3>${g.nombre}</h3>
              <p>Elegí el plan que mejor se adapte a lo que necesitás.<br>
                 <b>${todosConStock ? 'Entrega inmediata' : 'Entrega de 5 a 30 minutos'}</b> y soporte incluido.</p>
            </div>`)}

          <div class="pl-grid">${tarjetas}</div>
          ${guiaHtml}
        </div>`;

      // Misma ventana que la de compra (.ancho y .compra miden igual en el
      // CSS): al tocar "Comprar" cambia lo de adentro, no el tamaño.
      document.getElementById('9').classList.remove('compra');
      document.getElementById('9').classList.add('ancho');
      document.getElementById('8').classList.add('open');
      document.body.style.overflow = 'hidden';
      document.getElementById('9').scrollTop = 0;
      anotarPantalla('planes', clave);
    }


    // ==========================================================
    // FICHA DEL PLAN
    // ==========================================================
    // "Comprar" en un plan abre primero su ficha, en la misma ventana:
    // la foto, si está disponible (y cuántas quedan cuando hay pocas
    // cuentas cargadas), el precio, entrega, duración, acceso y pago, y
    // la cantidad con "Añadir al carrito", que lleva al carrito de
    // siempre. Abajo: qué incluye, cómo se usa, a quién pedir ayuda y
    // otros planes que le pueden interesar.
    //
    // Todo sale de datos que ya existen: no hay nada nuevo que cargar en
    // el panel. Los links de renovar y de volver a comprar siguen yendo
    // directo al carrito, como siempre.
    // ==========================================================

    // "¡Quedan 3!" solo cuando quedan pocas: con 40 cargadas el apuro
    // no sería cierto.
    const POCAS_QUEDAN = 5;

    let fichaId       = null;   // el plan que muestra la ficha
    let fichaCantidad = 1;      // cuántos quiere llevar
    let fichaDesde    = null;   // la plataforma de la que vino (clave de sus planes)

    // El color de marca con transparencia, para el resplandor de la foto
    function rgbaDe(hex, a) {
      const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
      return `rgba(${c.join(',')},${a})`;
    }

    // Los pasos de "Cómo usar". Salen del tipo de producto: si cambia
    // cómo entregás algo, se cambia acá.
    function pasosDeUso(p, plataforma) {
      const t = tiposDe(p);
      const nombre = escaparHtml(plataforma);
      if (t.includes('seguidores')) return [
        'Pagá con el QR por el monto exacto, desde la app de tu banco.',
        'Al mandarnos el comprobante por WhatsApp, sumá el usuario o el link de tu perfil.',
        'Dejá el perfil en público mientras cargamos los seguidores.',
        'Llegan en el plazo de tu paquete. Si algo se demora, te avisamos.'
      ];
      if (productFlags(p).needsEmail) return [
        'Al pagar te pedimos el correo de tu cuenta: revisalo bien antes de enviarlo.',
        `Activamos ${nombre} sobre tu propia cuenta, sin tocar tu contraseña.`,
        'Te avisamos por WhatsApp apenas esté listo.',
        'Entrá con tu cuenta de siempre y fijate que el plan ya figure activo.'
      ];
      const uso = t.includes('1-pantalla')    ? 'Usá solo el perfil que te asignamos: los demás son de otros clientes.'
                : t.includes('1-dispositivo') ? 'Usala en un solo dispositivo: si la abrís en otro, se puede cerrar la sesión.'
                : 'Usala con normalidad durante todo el plan.';
      return [
        p.entregaInmediata && !p.soldOut
          ? 'Pagá con el QR: apenas se confirma, tus accesos aparecen en esa misma pantalla y quedan guardados en <b>Mis compras</b>.'
          : 'Pagá con el QR y mandanos el comprobante por WhatsApp: ahí te pasamos tus accesos, en el plazo de entrega.',
        `Abrí la app o la web de ${nombre} y entrá con el correo y la contraseña que te entregamos.`,
        uso,
        'No cambies la contraseña, el correo ni los datos de la cuenta: así no se cae, y si algo falla te la reponemos.'
      ];
    }

    function waAyuda(nombre) {
      const texto = `*TIAGO STORE BOLIVIA*\n\nHola, necesito ayuda con:\n\n*${nombre}*\n\nGracias.`;
      return `https://wa.me/${(window.tiagoConfig && window.tiagoConfig.whatsapp) || '59157707335'}?text=${encodeURIComponent(texto)}`;
    }

    // "También te puede interesar": el plan más barato de otras plataformas
    // de la misma categoría (los de la misma plataforma ya están en "Elegí
    // tu plan"), primero las que tienen descuento. Si son pocas, se
    // completa con los otros planes de esta. Hasta cuatro.
    function otrosPlanes(p, g) {
      const vecinos = PLATAFORMAS_VISIBLES
        .filter(x => x !== g && x.base.cat === p.cat && !x.agotada)
        .sort((a, b) => (b.descuento > 0) - (a.descuento > 0))
        .map(x => ({ pl: x.planes.find(pl => !pl.soldOut) || x.base, nombre: x.nombre }));
      const mismos = (g ? g.planes : [])
        .filter(x => x.id !== p.id && !x.soldOut)
        .map(pl => ({ pl, nombre: g.nombre }));
      return [...vecinos, ...mismos].slice(0, 4);
    }

    // El plan dentro de su plataforma, para "Elegí tu plan": "Netflix
    // Premium 4K Renovable (1 pantalla)" dentro de Netflix Premium 4K es
    // "Renovable · 1 pantalla". Sin el nombre de la plataforma, que ya
    // está arriba, y sin paréntesis.
    function nombreCorto(pl, g) {
      let n = pl.name.trim();
      const base = sinTildes(g.nombre);
      if (sinTildes(n).startsWith(base)) n = n.slice(g.nombre.trim().length);
      n = n.replace(/\s*\(\s*/g, ' · ').replace(/\s*\)\s*/g, ' ')
           .replace(/^[\s·-]+/, '').replace(/\s+/g, ' ').trim();
      return n || pl.name;
    }

    // Dos planes que se llaman igual ("1 Dispositivo" a 45 y a 455 Bs) se
    // distinguen por lo primero que cambie entre ellos: cuánto dura o cómo
    // se entra. "1 Dispositivo · 1 año".
    function nombreDelPlan(pl, g) {
      const nombre = nombreCorto(pl, g);
      const tocayos = g.planes.filter(x => nombreCorto(x, g) === nombre);
      if (tocayos.length < 2) return nombre;
      const dato = (x, et) => (caracteristicasDe(x).find(f => f[1] === et) || [])[2] || '';
      const cambia = ['Suscripción', 'Acceso'].find(et =>
        new Set(tocayos.map(x => sinTildes(dato(x, et)))).size > 1);
      const extra = cambia ? dato(pl, cambia) : '';
      return extra ? `${nombre} · ${extra}` : nombre;
    }

    function tarjetaOtro({ pl, nombre }) {
      const agotado = pl.soldOut === true;
      const url = getImageUrl(pl.name, pl.cat, pl.imgColor, pl.imagenUrl);
      const datos = caracteristicasDe(pl);
      const dato = et => (datos.find(f => f[1] === et) || [])[2];
      const chips = [[icono('reloj'), dato('Suscripción')], [icono('rayo'), dato('Entrega')]]
        .filter(c => c[1]).map(([ic, v]) => `<span>${ic}${v}</span>`).join('');
      return `
        <button type="button" class="fi-otro${agotado ? ' fi-otro--agotado' : ''}"
                style="--acento:${acentoDe(pl)}" onclick="abrirFicha(${pl.id})">
          <span class="fi-otro-foto">
            <img ${fotoSrc(url, 230)} alt="" loading="lazy"
                 onerror="this.onerror=null;this.src=generateLogoSvg('${pl.name.replace(/'/g, "\\'")}','${pl.imgColor}');">
            <span class="fi-otro-estado${agotado ? ' off' : ''}">${agotado ? 'Agotado' : 'Disponible'}</span>
            ${pl.descuento ? `<span class="plan-desc fi-otro-desc">-${pl.descuento}%</span>` : ''}
          </span>
          <span class="fi-otro-txt">
            <small class="fi-plataforma">${escaparHtml(nombre)}</small>
            <b>${escaparHtml(pl.name)}</b>
            ${chips ? `<span class="fi-otro-chips">${chips}</span>` : ''}
          </span>
          <span class="fi-otro-pie">
            <span class="fi-otro-precio">${pl.precioAntes ? `<s>${conEspacio(antesTxt(pl))}</s>` : ''}${sinPrecio(pl) ? 'A consultar' : `${montoNumero(pl.price)} <small>${moneda()}</small>`}</span>
            <span class="fi-otro-ver">${agotado ? 'Agotado' : icono('carrito') + 'Comprar'}</span>
          </span>
        </button>`;
    }

    // quieto: se cambió de plan desde "Elegí tu plan" y la ficha se
    // redibuja sin volver arriba (en el celular, el selector queda abajo
    // de la foto).
    function abrirFicha(id, quieto = false) {
      const p = PRODUCTS.find(x => x.id === id);
      if (!p) return;
      const g = grupoDe(id);
      const plataforma = g ? g.nombre : plataformaDe(p.name, p.cat);
      const agotado = p.soldOut === true;
      const url = getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
      const vivo = acentoDe(p);
      const f = productFlags(p);
      const enCarrito = cart.find(i => i.id === id);

      // Si ya está en el carrito, manda lo del carrito (pudo cambiar la
      // cantidad ahí y volver con "atrás"). Si no, se respeta lo que había
      // elegido en esta misma ficha, o arranca en 1.
      fichaCantidad = enCarrito ? enCarrito.qty : (fichaId === id ? fichaCantidad : 1);
      fichaId = id;
      fichaCantidad = Math.max(1, Math.min(fichaCantidad, topeDe(p)));
      // De dónde vino: se anota al abrir una ficha nueva, no al cambiar de
      // plan ni al volver a ella con "atrás"
      const s = history.state;
      if (!restaurando && !(s && s.tienda === 'ficha')) {
        fichaDesde = s && s.tienda === 'planes' ? s.clave : null;
      }

      const chips = [
        `<span class="plan-chip ${agotado ? 'off' : 'ok'}">${agotado ? '● Agotado' : '● Disponible'}</span>`,
        !agotado && p.entregaInmediata ? `<span class="plan-chip ya">${icono('rayo')}Entrega inmediata</span>` : '',
        chipDatos(p),
        !agotado && p.stock > 0 && p.stock <= POCAS_QUEDAN
          ? `<span class="fi-quedan">${p.stock === 1 ? '¡Queda 1!' : `¡Quedan ${p.stock}!`}</span>` : ''
      ].join('');

      const precioHtml = sinPrecio(p)
        ? '<div class="plan-precio consultar">A consultar</div>'
        : `<div class="plan-precio">${montoNumero(p.price)}<small>${moneda()}</small></div>
           ${p.precioAntes ? `<div class="plan-ahorro">${p.descuento ? `<span class="plan-desc">-${p.descuento}%</span>` : ''}<s>Antes ${conEspacio(antesTxt(p))}</s></div>` : ''}`;

      // Los planes de la misma plataforma, para cambiar sin salir de la ficha
      const planesHtml = g && g.planes.length > 1 ? `
        <div class="fi-planes">
          <small class="fi-planes-tit">Elegí tu plan</small>
          <div class="fi-planes-op" role="radiogroup" aria-label="Planes de ${escaparHtml(plataforma)}">
            ${g.planes.map(pl => `
            <button type="button" role="radio" aria-checked="${pl.id === id}"
                    class="fi-plan${pl.id === id ? ' activo' : ''}${pl.soldOut ? ' agotado' : ''}"
                    onclick="abrirFicha(${pl.id}, true)">
              <span>${escaparHtml(nombreDelPlan(pl, g))}</span>
              <b>${pl.soldOut ? 'Agotado' : sinPrecio(pl) ? 'Consultar' : `${montoNumero(pl.price)} ${moneda()}`}</b>
            </button>`).join('')}
          </div>
        </div>` : '';

      const lead = tiposDe(p).includes('seguidores')
        ? 'Servicio digital: los seguidores llegan a tu perfil en el plazo del paquete, sin pedirte la contraseña.'
        : f.needsEmail
        ? 'Servicio digital: lo activamos sobre tu propia cuenta, con el correo que nos dejás al pagar.'
        : p.entregaInmediata && !agotado
        ? 'Servicio digital: tus accesos aparecen apenas se confirma el pago, y quedan guardados en «Mis compras».'
        : 'Servicio digital: te pasamos tus accesos por WhatsApp apenas se confirma el pago.';

      const datos = caracteristicasDe(p).concat([[icono('qr'), 'Pago',
        hayBinance() ? 'QR Bolivia por el monto exacto, o Binance (USDT)' : 'QR Bolivia por el monto exacto']]);
      const datosHtml = datos.map(([ic, et, val]) =>
        `<li><span class="ic">${ic}</span><span><b>${et}:</b> ${val}</span></li>`).join('');

      const comprarHtml = agotado
        ? `<button class="plan-comprar" disabled>Agotado</button>
           <a class="fi-avisame" href="${waConsulta(p.name)}" target="_blank" rel="noopener">Preguntar cuándo vuelve →</a>`
        : sinPrecio(p)
        ? `<a class="plan-comprar" href="${waConsulta(p.name)}" target="_blank" rel="noopener">Consultar por WhatsApp</a>`
        : `<div class="fi-comprar">
             <div class="cr-cant" role="group" aria-label="Cantidad">
               <button type="button" onclick="cantidadFicha(-1)" aria-label="Uno menos">−</button>
               <span class="cr-qty" id="fiCant" aria-live="polite">${fichaCantidad}</span>
               <button type="button" onclick="cantidadFicha(1)" aria-label="Uno más">+</button>
             </div>
             <button type="button" class="plan-comprar" onclick="anadirDesdeFicha(${id})">
               ${icono('carrito')}${enCarrito ? 'Ir al carrito' : 'Añadir al carrito'}</button>
           </div>
           <p class="fi-tope" id="fiTope" hidden></p>`;

      // En el celular ese botón queda más abajo que la pantalla: esta barra
      // lo repite al pie, con el precio, y se va cuando el de verdad se ve
      // (vigilarBarraFicha)
      const barraHtml = agotado || sinPrecio(p) ? '' : `
          <div class="fi-barra" id="fiBarra" popover="manual">
            <div class="fi-barra-txt">
              <b>${montoNumero(p.price)} <small>${moneda()}</small></b>
              <span>${escaparHtml(g ? nombreDelPlan(p, g) : p.name)}</span>
            </div>
            <button type="button" class="plan-comprar" onclick="anadirDesdeFicha(${id})">
              ${icono('carrito')}${enCarrito ? 'Ir al carrito' : 'Añadir al carrito'}</button>
          </div>
          <div class="fi-barra-lugar" aria-hidden="true"></div>`;

      // "¿Qué incluye?" va en la foto, como el cartel que se da vuelta de
      // la lista de planes: el del plan, o si no tiene, el de la
      // plataforma (alcanza con escribirlo en un plan).
      const incluye = String(p.detalle || '').trim() || (g ? textoIncluye(g.planes) : '');
      const fotoHtml = fotoQueGira(url, p, plataforma, incluye);

      // Abajo, donde estaba "Qué incluye", la Descripción del producto
      // (el campo "Descripción" del panel). Sin descripción, no se muestra.
      const descripcion = String(p.desc || '').trim();
      const descripcionHtml = descripcion ? `
        <section class="fi-seccion">
          <div class="fi-titulo">
            <span class="fi-titulo-ico">${icono('texto')}</span>
            <div><small>Descripción</small><b>${escaparHtml(p.name)}</b></div>
          </div>
          <div class="fi-caja fi-incluye fi-descripcion">${textoAHtml(descripcion)}</div>
        </section>` : '';

      const esCuenta = !tiposDe(p).includes('seguidores') && !f.needsEmail;
      const otros = otrosPlanes(p, g);

      document.getElementById('10').innerHTML = `
        <div class="fi" style="--acento:${vivo}; --fi-brillo:${rgbaDe(vivo, .28)}">
          <div class="pl-cab">
            <span class="fi-migas">
              <button type="button" onclick="closeModal()">Tienda</button><i>/</i>
              <button type="button" onclick="volverDeFicha(${id})">${escaparHtml(plataforma)}</button><i>/</i>
              <b>${escaparHtml(p.name)}</b>
            </span>
            <button class="ck-cerrar" onclick="closeModal()" aria-label="Cerrar">✕</button>
          </div>
          ${pasosHtml(1)}

          <div class="fi-main">
            ${fotoHtml}

            <div class="fi-info">
              <small class="fi-plataforma">${escaparHtml(plataforma)}</small>
              <h3 class="fi-nombre" id="fiTitulo" tabindex="-1">${escaparHtml(p.name)}</h3>
              <div class="plan-chips fi-chips">${chips}</div>
              ${planesHtml}
              ${precioHtml}
              <p class="fi-lead">${lead}</p>
              <ul class="fi-datos">${datosHtml}</ul>
              ${comprarHtml}
            </div>
          </div>

          ${descripcionHtml}

          <section class="fi-seccion">
            <div class="fi-titulo">
              <span class="fi-titulo-ico">${icono('info')}</span>
              <div><small>Instrucciones de uso</small><b>Cómo usar tu ${escaparHtml(plataforma)}</b></div>
            </div>
            <ol class="fi-pasos">${pasosDeUso(p, plataforma).map(t => `<li><span>${t}</span></li>`).join('')}</ol>
          </section>

          <div class="fi-ayuda">
            <span class="fi-ayuda-ico">${icono('escudo')}</span>
            <div>
              <b>${esCuenta ? '¿Te pide un código o algo no funciona?' : '¿Tenés alguna duda?'}</b>
              <p>${esCuenta
                ? `Si ${escaparHtml(plataforma)} te pide un código de verificación, <b>pedínoslo por WhatsApp</b> con tu número de pedido. No lo pidas a la plataforma ni cambies los datos de la cuenta.`
                : 'Escribinos por WhatsApp con tu número de pedido y te ayudamos al toque.'}</p>
              <a class="btn-wa fi-wa" href="${waAyuda(p.name)}" target="_blank" rel="noopener">Escribir a soporte</a>
            </div>
          </div>

          ${otros.length ? `
          <section class="fi-seccion">
            <h4 class="fi-otros-tit">También te puede interesar</h4>
            <div class="fi-otros">${otros.map(tarjetaOtro).join('')}</div>
          </section>` : ''}
          ${barraHtml}
        </div>`;

      const hoja = document.getElementById('9');
      const arriba = quieto ? hoja.scrollTop : 0;
      hoja.classList.remove('compra');
      hoja.classList.add('ancho');
      document.getElementById('8').classList.add('open');
      document.body.style.overflow = 'hidden';
      hoja.scrollTop = arriba;
      pintarTopeFicha();
      vigilarBarraFicha(hoja);

      // Una ficha nunca se apila sobre otra: cambiar de plan o abrir uno
      // de "También te puede interesar" reemplaza la ficha anterior. Así
      // el "atrás" vuelve a donde estaba antes de la ficha (la tienda, o
      // la lista de planes), no ficha por ficha.
      if (!restaurando) {
        if (s && s.tienda === 'ficha') history.replaceState({ ...s, clave: id }, '');
        else anotarPantalla('ficha', id);
      }
    }

    // La barra del pie se ve solo mientras el botón de comprar de verdad
    // queda fuera de la ventana, arriba o abajo
    let barraVigilada = null;
    function vigilarBarraFicha(hoja) {
      if (barraVigilada) barraVigilada.disconnect();
      const barra = document.getElementById('fiBarra');
      const boton = hoja.querySelector('.fi-comprar');
      if (!barra || !boton || !('IntersectionObserver' in window)) return;
      // Flota por encima de toda la pantalla (popover), no adentro de la
      // ventana: un vidrio dentro de otro no esmerila bien lo de atrás, y las
      // letras se colaban. Se va sola al cerrar o cambiar lo de la ventana.
      // Los navegadores que no lo tienen la dejan pegada al pie de la ficha.
      if (barra.showPopover) { try { barra.showPopover(); } catch (e) { /* ya estaba */ } }
      barraVigilada = new IntersectionObserver(([e]) =>
        barra.classList.toggle('visible', !e.isIntersecting), { root: hoja, threshold: .9 });
      barraVigilada.observe(boton);
    }

    function cantidadFicha(cambio) {
      const p = PRODUCTS.find(x => x.id === fichaId);
      if (!p) return;
      fichaCantidad = Math.max(1, Math.min(topeDe(p), fichaCantidad + cambio));
      const n = document.getElementById('fiCant');
      if (n) n.textContent = fichaCantidad;
      pintarTopeFicha(cambio > 0);
    }

    // Cuando llega al máximo, dice por qué no sube más
    function pintarTopeFicha(intento = false) {
      const p = PRODUCTS.find(x => x.id === fichaId);
      const aviso = document.getElementById('fiTope');
      if (!p || !aviso) return;
      const lleno = fichaCantidad >= topeDe(p);
      aviso.hidden = !(lleno && intento);
      if (!aviso.hidden) aviso.textContent = mensajeTope(p);
    }

    // "Añadir al carrito": lleva la cantidad elegida (si ya estaba, la
    // cambia por esa) y abre el carrito de siempre.
    function anadirDesdeFicha(id) {
      const p = PRODUCTS.find(x => x.id === id);
      if (!p || p.soldOut) return;
      if (sinPrecio(p)) { window.open(waConsulta(p.name), '_blank', 'noopener'); return; }
      const qty = Math.max(1, Math.min(fichaCantidad, topeDe(p)));
      const enCarrito = cart.find(i => i.id === id);
      if (enCarrito) { enCarrito.qty = qty; enCarrito.cuando = Date.now(); }
      else cart.push({ ...p, qty, cuando: Date.now() });
      updateCartCount();
      guardarCarrito();
      openCart({ agregado: id });
      // Si todavía no se registró, js/usuario.js le pregunta cómo se llama
      try { document.dispatchEvent(new CustomEvent('carrito-agregado', { detail: { id } })); } catch (e) { /* da igual */ }
    }

    // La plataforma de las migas: la lista con todos sus planes. Si la
    // ficha se abrió desde esa lista, se vuelve por el historial (como el
    // "atrás" del celular); si no, la lista se abre encima, y "atrás" trae
    // de nuevo la ficha.
    function volverDeFicha(id) {
      const g = grupoDe(id);
      if (!g) { closeModal(); return; }
      if (g.clave === fichaDesde) atras(1, () => abrirPlanes(g.clave));
      else abrirPlanes(g.clave);
    }


    // ==========================================================
    // AYUDAS DE LA COMPRA
    // ==========================================================
    // El número de WhatsApp, los productos sin precio, los términos...
    // Las usan el panel de planes y el carrito.
    // ==========================================================

    // Los celulares de Bolivia son 8 números que empiezan con 6 o con 7.
    // No se acepta menos: un número mal escrito es un aviso que nunca
    // llega, y el cliente se entera cuando ya perdió el servicio.
    function telValido(v) {
      return /^[67]\d{7}$/.test(String(v || '').replace(/\D/g, ''));
    }

    // Como lo necesita wa.me: código de país pegado, sin nada más.
    function normalizarTel(v) {
      return '591' + String(v || '').replace(/\D/g, '');
    }

    // Grupo (plataforma) al que pertenece un plan dentro de la vista actual.
    const grupoDe = idPlan => PLATAFORMAS_VISIBLES.find(g => g.planes.some(p => p.id === idPlan));

    // Producto al que todavía no le cargaron precio en el admin.
    // No se puede cobrar, así que en vez de un botón de pago que no
    // hace nada, se ofrece consultar por WhatsApp.
    const sinPrecio = p => !(p.price > 0);

    function waConsulta(nombre) {
      const texto = `*TIAGO STORE BOLIVIA*\n\nHola, quiero consultar el precio y la disponibilidad de:\n\n*${nombre}*\n\nGracias.`;
      return `https://wa.me/${(window.tiagoConfig && window.tiagoConfig.whatsapp) || '59157707335'}?text=${encodeURIComponent(texto)}`;
    }

    // ---------- Términos del servicio ----------
    // Van en el paso 3 del carrito: el cliente confirma que sabe qué
    // compra antes de habilitar el pago. Cada punto lleva su marca: 'si'
    // (lo que puede hacer, lo que cubrimos), 'no' (lo que no) o ninguna.
    // Valen para toda la tienda, no solo para las cuentas compartidas: por
    // eso dicen "los planes de 1 pantalla o 1 dispositivo" y "si tu plan
    // es por perfil". Si se agrega una regla nueva, va acá.
    const TERMINOS = [
      { titulo: 'Tu compra', puntos: [
        ['', 'Revisaste el plan, el precio y la duración, y es el servicio que querés.'],
        ['', 'Es un producto digital: recibís los datos de acceso en esta página o por WhatsApp, entre 5 y 30 minutos después de que se confirme tu pago.'],
        ['no', 'Una vez que recibís los datos de acceso, <b>no hay devolución del dinero</b>.']
      ] },
      { titulo: 'Uso de la cuenta', puntos: [
        ['no', '<b>No cambies ni intentes cambiar el correo, la contraseña</b> ni ningún otro dato de la cuenta que te entregamos, o de otros perfiles, sin autorización.'],
        ['no', '<b>Prohibido compartir la cuenta.</b> Los planes de 1 pantalla o 1 dispositivo se usan en uno solo a la vez: si usás más, la sesión se cierra sola y podés perder el acceso, sin derecho a reembolso.'],
        ['si', 'Podés cambiar el nombre y la foto de tu perfil.']
      ] },
      { titulo: 'Garantía', puntos: [
        ['si', 'Si el servicio deja de funcionar durante tu plan, avisanos por WhatsApp y lo reponemos o lo solucionamos.'],
        ['no', '<b>No cubre</b> los cambios en las políticas internas de la plataforma (Disney, Netflix u otras), ni la suspensión del ingreso o las caídas masivas del servicio por incumplirlas.']
      ] }
    ];
    const TERMINOS_RECORDA = 'Si tu plan es por perfil, usá solo el perfil que compraste: el resto de la cuenta es de otros clientes.';

    function bloqueTerminos(id) {
      return `
        <div class="ck-caja ck-terminos-caja">
          <label class="ck-terminos" for="${id}">
            <input type="checkbox" id="${id}">
            <span>Acepto los términos y condiciones.</span>
          </label>
          <button type="button" class="ck-ver-terminos" aria-expanded="false" onclick="verTerminos(this)">Ver términos y condiciones</button>
          <div class="ck-lista-terminos" hidden>
            ${TERMINOS.map(t => `
            <h4>${t.titulo}</h4>
            <ul>${t.puntos.map(([marca, texto]) => `<li${marca ? ` class="${marca}"` : ''}>${texto}</li>`).join('')}</ul>`).join('')}
            <p class="ck-recorda"><b>Recordá:</b> ${TERMINOS_RECORDA}</p>
          </div>
        </div>`;
    }

    // Pliega y despliega el detalle que está justo debajo del botón. Es lo
    // último de la ventana y se abre hacia abajo: al abrirlo, la lista sube
    // para que se lea desde el principio.
    function verTerminos(boton) {
      const lista = boton.nextElementSibling;
      lista.hidden = !lista.hidden;
      boton.classList.toggle('abierto', !lista.hidden);
      boton.setAttribute('aria-expanded', String(!lista.hidden));
      const rollo = boton.closest('.cr-scroll');
      if (lista.hidden || !rollo) return;
      const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const falta  = boton.closest('.ck-terminos-caja').getBoundingClientRect().top - rollo.getBoundingClientRect().top;
      rollo.scrollBy({ top: falta - 8, behavior: quieto ? 'auto' : 'smooth' });
    }

    // ==========================================================
    // COMPRAR EN TRES PASOS
    // ==========================================================
    //   1. Elegir    — la ficha del plan: "Añadir al carrito" lo suma
    //                  con la cantidad elegida (ver FICHA DEL PLAN)
    //   2. Carrito   — se abre solo: cantidades, aviso de renovación,
    //                  términos y el total
    //   3. Pagar con QR — lleva a pagar-qr.html con todo el carrito
    //
    // Antes "Comprar" abría una ventana de pago de ESE producto solo, y el
    // carrito era un camino aparte. Ahora hay uno solo: el cliente puede
    // sumar más cosas y pagar todo junto.
    // ==========================================================

    // Hasta cuántas unidades de un producto se pueden pedir.
    // Con cuentas cargadas en Stock: las que hay (no se vende lo que no se
    // puede entregar al toque). Sin stock cargado —se entrega a mano—: el
    // tope de la página de pago, 10 por producto (lineasEntregables en
    // js/pedido-automatico.js).
    const MAX_POR_PRODUCTO = 10;

    // Descuento combo: con 2 productos o más en el carrito (cualquiera,
    // aunque sea el mismo repetido) se descuentan los Bs fijos que pusiste
    // en el panel (Mi tienda → Descuento combo; 0 = sin descuento), lleve 2
    // o 10. El que cobra es la base (crear_compra, supabase/38-mi-tienda.sql,
    // que lee el mismo número); acá solo se muestra, con la MISMA cuenta.
    const descuentoCombo = () => {
      const n = Number(window.tiagoConfig && window.tiagoConfig.combo);
      return Number.isFinite(n) && n >= 0 ? n : 4;
    };

    function cuentasDelCarrito(cosas = cart) {
      const subtotal = cosas.reduce((s, i) => s + i.price * i.qty, 0);
      const unidades = cosas.reduce((s, i) => s + i.qty, 0);
      const descuento = unidades >= 2 && descuentoCombo() > 0
        ? Math.min(descuentoCombo(), Math.max(...cosas.map(i => i.price)))
        : 0;
      return { subtotal, unidades, descuento, total: subtotal - descuento };
    }
    const topeDe = p => (p.stock > 0 ? Math.min(p.stock, MAX_POR_PRODUCTO) : MAX_POR_PRODUCTO);

    // Vuelve del carrito a la ficha del plan, cuando el historial no la
    // tiene (se recargó la página en el medio).
    function volverAFicha(idPlan) {
      if (PRODUCTS.some(p => p.id === idPlan)) abrirFicha(idPlan);
      else closeModal();
    }


    // Los números de página. Se ven la primera, la última y la que se está
    // mirando con sus vecinas: entran en un renglón hasta en el celular más
    // angosto (antes ahí se partían en dos).
    function renderPagination(paginas, total) {
      const pag = document.getElementById('6');
      if (paginas <= 1) { pag.innerHTML = ''; return; }
      const boton = (n, texto, nombre) =>
        `<button type="button" class="page-btn${texto === currentPage ? ' active" aria-current="page' : ''}"
                 aria-label="${nombre}" onclick="goPage(${n}, event)">${texto}</button>`;

      const desde = Math.max(1, Math.min(currentPage - 1, paginas - 2));
      const van = [...new Set([1, desde, desde + 1, desde + 2, paginas])].filter(n => n <= paginas);
      let html = currentPage > 1 ? boton(currentPage - 1, '‹', 'Página anterior') : '';
      van.forEach((n, i) => {
        const salto = i ? n - van[i - 1] : 1;
        if (salto === 2) html += boton(n - 1, n - 1, `Página ${n - 1}`);   // "…" por un solo número, no
        if (salto > 2)   html += '<span class="page-mas" aria-hidden="true">…</span>';
        html += boton(n, n, `Página ${n}`);
      });
      if (currentPage < paginas) html += boton(currentPage + 1, '›', 'Página siguiente');

      pag.innerHTML = `${html}<small>Página ${currentPage} de ${paginas} · ${total} plataformas</small>`;
    }

    // Lleva al comienzo de las plataformas, no arriba de todo: ahí había que
    // volver a pasar los banners y las ofertas para seguir mirando.
    function goPage(n, e) {
      currentPage = n;
      renderProducts();
      const menu = document.querySelector('.nav-principal');
      const lista = document.querySelector('.page-header');
      const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({
        top: lista.getBoundingClientRect().top + window.scrollY - (menu ? menu.offsetHeight : 0) - 20,
        behavior: quieto ? 'auto' : 'smooth'
      });
      // Con el teclado (un clic sin puntero: detail 0) se sigue desde la
      // primera tarjeta. Con el dedo no: en iPhone quedaba un aro marcado.
      const primera = document.querySelector('.plat-card');
      if (primera && e && e.detail === 0) primera.focus({ preventScroll: true });
    }

    // ==========================================================
    // FILTROS DINÁMICOS
    // ==========================================================
    // Las pestañas de categoría y las pastillas de subcategoría se arman
    // solas leyendo lo que hay en Supabase. Si creás una categoría nueva
    // desde el panel, aparece acá sin republicar la web.
    // ==========================================================

    // Nombre bonito para las categorías conocidas.
    // Una categoría nueva sale en mayúsculas.
    const ETIQUETAS_CAT = {
      streaming:  'STREAMING',
      musica:     'MÚSICA',
      ia:         'IA & TOOLS',
      combos:     'COMBOS',
      vpn:        'VPN',
      seguidores: 'SEGUIDORES',
      juegos:     'JUEGOS',
      recargas:   'RECARGAS',
      apps:       'APPS',
      cursos:     'CURSOS'
    };
    function etiquetaCat(c) {
      return ETIQUETAS_CAT[c] || String(c).toUpperCase();
    }

    // Orden en que se muestran las pestañas.
    // Una categoría que exista en Supabase y no esté en esta lista se
    // agrega al final, así crear una nueva desde el panel sigue funcionando
    // sin tocar este archivo.
    const ORDEN_CATEGORIAS = ['streaming', 'musica', 'ia', 'combos', 'vpn', 'seguidores'];

    // Categorías que se muestran siempre, aunque todavía no tengan productos.
    const CATEGORIAS_FIJAS = ['combos'];


    // Nombre de la categoría para las sugerencias del buscador
    function nombreCat(c) {
      if (c === 'all') return 'Todas las plataformas';
      return etiquetaCat(c);
    }

    // Los "tipo" del catálogo vienen con variantes escritas distinto:
    // "1-dispositivo", "1- Dispositivo", "1-device"... Las unificamos
    // para que no salgan tres pastillas que significan lo mismo.
    const SINONIMOS_TIPO = {
      '1-device':       '1-dispositivo',
      '1- dispositivo': '1-dispositivo',
      '1 dispositivo':  '1-dispositivo',
      '1 pantalla':     '1-pantalla',
      '2-meses':        'multimes'
    };
    function tiposDe(p) {
      return String(p.type || '')
        .split(',')
        // El .replace junta los espacios repetidos: "1  Dispositivo"
        // venía del panel y no coincidía con ningún sinónimo.
        .map(t => t.trim().toLowerCase().replace(/\s+/g, ' '))
        .filter(Boolean)
        .map(t => t.startsWith('completa') ? 'completa' : (SINONIMOS_TIPO[t] || t));
    }

    const ETIQUETAS_SUB = {
      '1-pantalla':    '1 Pantalla',
      '1-dispositivo': '1 Dispositivo',
      'completa':      'Cuenta Completa',
      'mensual':       'Mensual',
      'semanal':       'Semanal',
      'anual':         'Anual',
      'multimes':      'Multi-mes',
      'premium':       'Premium',
      'social':        'Redes Sociales',
      'seguidores':    'Seguidores',
      'pedido':        'A Pedido'
    };
    function etiquetaSub(t) {
      return ETIQUETAS_SUB[t] ||
        (t.charAt(0).toUpperCase() + t.slice(1).replace(/-/g, ' '));
    }

    // Pestañas de categoría
    function renderCategorias() {
      const wrap = document.querySelector('.cat-tabs');
      if (!wrap) return;

      // Las que hay en Supabase + las fijas, ordenadas según ORDEN_CATEGORIAS.
      // Lo que no esté en esa lista va al final, alfabético.
      const enSupabase = PRODUCTS.map(p => p.cat).filter(Boolean);
      const cats = [...new Set([...enSupabase, ...CATEGORIAS_FIJAS])].sort((a, b) => {
        const ia = ORDEN_CATEGORIAS.indexOf(a);
        const ib = ORDEN_CATEGORIAS.indexOf(b);
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib) || a.localeCompare(b);
      });

      // Si borraste la categoría que estaba filtrando, volvemos a TODOS
      if (currentCat !== 'all' && !cats.includes(currentCat)) currentCat = 'all';

      wrap.innerHTML =
        `<button class="cat-tab${currentCat === 'all' ? ' active' : ''}" onclick="filterCat('all', this)">TODOS</button>` +
        cats.map(c =>
          `<button class="cat-tab${currentCat === c ? ' active' : ''}" onclick="filterCat('${c}', this)">${etiquetaCat(c)}</button>`
        ).join('');
    }

    // Pastillas de subcategoría — solo las que existen dentro de la
    // categoría elegida, y solo si tienen al menos 2 productos.
    function renderSubfiltros() {
      const wrap = document.querySelector('.sub-pills');
      if (!wrap) return;

      const enCategoria = PRODUCTS.filter(p => currentCat === 'all' || p.cat === currentCat);
      const cuenta = {};
      enCategoria.forEach(p => tiposDe(p).forEach(t => { cuenta[t] = (cuenta[t] || 0) + 1; }));

      const tipos = Object.entries(cuenta)
        .filter(([, n]) => n >= 2)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([t]) => t);

      if (currentSub !== 'all' && !tipos.includes(currentSub)) currentSub = 'all';

      // Con una sola opción el filtro no aporta nada: lo escondemos
      wrap.style.display = tipos.length === 0 ? 'none' : '';

      wrap.innerHTML =
        `<button class="sub-pill${currentSub === 'all' ? ' active' : ''}" onclick="filterSub('all', this)">Todos</button>` +
        tipos.map(t =>
          `<button class="sub-pill${currentSub === t ? ' active' : ''}" onclick="filterSub('${t}', this)">${etiquetaSub(t)}</button>`
        ).join('');
    }

    function filterCat(cat, el) {
      currentCat = cat;
      currentSub = 'all';   // el subfiltro anterior puede no existir acá
      currentPage = 1;

      // La búsqueda manda sobre la categoría, así que elegir una pestaña
      // limpia lo escrito: si no, la pestaña quedaría marcada sin efecto.
      const input = document.getElementById('2');
      if (input) input.value = '';
      currentSearch = '';
      cerrarSugerencias();

      document.querySelectorAll('.cat-tab').forEach(t => t.classList.remove('active'));
      el.classList.add('active');

      renderSubfiltros();
      renderProducts();
    }

    function filterSub(sub, el) {
      currentSub = sub;
      currentPage = 1;
      document.querySelectorAll('.sub-pill').forEach(p => p.classList.remove('active'));
      el.classList.add('active');
      renderProducts();
    }

    // Suelta la categoría y vuelve a "TODOS", dejando las pestañas y los
    // subfiltros coherentes con lo que se está mostrando.
    function volverATodo() {
      currentCat = 'all';
      currentSub = 'all';
      document.querySelectorAll('.cat-tab').forEach((t, i) => t.classList.toggle('active', i === 0));

      renderSubfiltros();
    }

    function filterProducts() {
      currentSearch = document.getElementById('2').value;
      currentPage = 1;

      // Con algo escrito la búsqueda es de toda la tienda, así que la
      // pestaña de categoría se suelta para que no diga una cosa y se vea otra.
      if (palabrasDe(currentSearch).length) volverATodo();

      renderProducts();
      renderSugerencias();
    }

    // La ✕ del buscador. Vuelve a enfocar el campo porque quien borra casi
    // siempre es para escribir otra cosa, y así le salen sus recientes.
    function limpiarBusqueda() {
      const input = document.getElementById('2');
      if (!input) return;
      input.value = '';
      filterProducts();
      input.focus();
    }

    // Deja la tienda filtrada por un texto, como si el cliente lo hubiera
    // escrito. Lo usan las búsquedas recientes y el Enter.
    function usarBusqueda(texto) {
      const input = document.getElementById('2');
      if (input) input.value = texto;
      currentSearch = texto;
      currentPage = 1;
      volverATodo();
      guardarReciente(texto);
      cerrarSugerencias();
      renderProducts();
      const grid = document.getElementById('5');
      if (grid) grid.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }


    // ==========================================================
    //  BUSCADOR PREDICTIVO + BÚSQUEDAS RECIENTES
    // ==========================================================
    // Mientras el cliente escribe salen debajo del campo las plataformas
    // que coinciden (de todo el catálogo, sin importar la pestaña) y las
    // búsquedas que ya hizo antes que empiecen con esas mismas letras.

    const LLAVE_RECIENTES = 'tiago-busquedas';
    const TOPE_RECIENTES  = 8;    // lo que se guarda
    const MAX_RECIENTES   = 4;    // lo que se muestra de una vez
    const MAX_SUGERENCIAS = 7;

    function leerRecientes() {
      try {
        const v = JSON.parse(localStorage.getItem(LLAVE_RECIENTES) || '[]');
        return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : [];
      } catch {
        // Incógnito o almacenamiento bloqueado: sin recientes, y ya.
        return [];
      }
    }

    function escribirRecientes(lista) {
      try {
        localStorage.setItem(LLAVE_RECIENTES, JSON.stringify(lista.slice(0, TOPE_RECIENTES)));
      } catch { /* no es imprescindible */ }
    }

    function guardarReciente(texto) {
      const txt = String(texto || '').trim();
      if (txt.length < 2) return;
      // Si ya la había buscado, sube al principio en vez de repetirse.
      const lista = leerRecientes().filter(x => sinTildes(x) !== sinTildes(txt));
      lista.unshift(txt);
      escribirRecientes(lista);
    }

    function borrarRecientes() {
      escribirRecientes([]);
      renderSugerencias();
    }

    // Escapa el texto que va dentro del desplegable: los nombres salen del
    // panel y no tienen por qué ser HTML válido.
    function escaparHtml(txt) {
      return String(txt == null ? '' : txt)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    // Pone en negrita el pedazo que el cliente ya escribió, palabra por
    // palabra: buscando "max" en "HBO Max" se resalta solo "Max".
    function resaltar(nombre, busqueda) {
      const buscadas = palabrasDe(busqueda);
      if (!buscadas.length) return escaparHtml(nombre);

      return String(nombre || '').split(/(\s+)/).map(tramo => {
        const q = buscadas.find(x => sinTildes(tramo).startsWith(x));
        if (!q) return escaparHtml(tramo);
        return '<b>' + escaparHtml(tramo.slice(0, q.length)) + '</b>' +
               escaparHtml(tramo.slice(q.length));
      }).join('');
    }

    let SUG_FILAS = [];    // qué hace cada fila dibujada, en orden
    let sugMarcada = -1;   // fila resaltada con las flechas del teclado

    function cerrarSugerencias() {
      const caja = document.getElementById('sugerencias');
      if (caja) caja.hidden = true;
      sugMarcada = -1;
    }

    function renderSugerencias() {
      const caja  = document.getElementById('sugerencias');
      const input = document.getElementById('2');
      if (!caja || !input) return;

      const texto = input.value;
      const hayTexto = palabrasDe(texto).length > 0;

      // Las recientes se filtran con la misma regla que el catálogo, así
      // el cliente escribe una letra y le salen las suyas que empiezan así.
      const recientes = leerRecientes()
        .filter(r => empiezaCon(r, texto))
        .slice(0, MAX_RECIENTES);

      // Las plataformas salen de TODO el catálogo, no de la pestaña abierta.
      const plataformas = hayTexto && catalogoCargado
        ? agruparEnPlataformas(PRODUCTS)
            .filter(g => empiezaCon(g.nombre, texto))
            .sort((a, b) => a.nombre.localeCompare(b.nombre))
            .slice(0, MAX_SUGERENCIAS)
        : [];

      SUG_FILAS = [];
      sugMarcada = -1;
      let html = '';

      if (recientes.length) {
        html += `<div class="sug-titulo">Búsquedas recientes
                   <button type="button" class="sug-limpiar" data-limpiar="1">Borrar</button>
                 </div>`;
        recientes.forEach(r => {
          const i = SUG_FILAS.length;
          SUG_FILAS.push({ texto: r });
          html += `<button type="button" class="sug-item" data-fila="${i}">
                     <span class="sug-ico">${icono('reloj')}</span>
                     <span class="sug-txt"><span class="sug-nombre">${resaltar(r, texto)}</span></span>
                   </button>`;
        });
      }

      if (plataformas.length) {
        html += `<div class="sug-titulo">Plataformas</div>`;
        plataformas.forEach(g => {
          const i = SUG_FILAS.length;
          SUG_FILAS.push({ texto: g.nombre, clave: g.clave });
          const p = g.base;
          const url = getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
          const logoAlt = escaparHtml(p.name).replace(/'/g, '&#39;');
          html += `<button type="button" class="sug-item" data-fila="${i}">
                     <img class="sug-logo" ${fotoSrc(url, 30)} alt="" loading="lazy"
                          onerror="this.onerror=null;this.src=generateLogoSvg('${logoAlt}','${p.imgColor}');">
                     <span class="sug-txt">
                       <span class="sug-nombre">${resaltar(g.nombre, texto)}</span>
                       <span class="sug-meta">${escaparHtml(nombreCat(p.cat))} · ${g.planes.length} ${g.planes.length === 1 ? 'plan' : 'planes'}</span>
                     </span>
                     <span class="sug-precio">${g.agotada ? 'Agotado'
                       : g.desde > 0 ? 'desde ' + formatoBs(g.desde)
                       // Sin precio cargado no se puede decir "desde 0Bs":
                       // el panel de la plataforma ya dice "A consultar".
                       : 'A consultar'}</span>
                   </button>`;
        });
      }

      if (hayTexto && !plataformas.length) {
        html += `<div class="sug-vacio">
                   ${catalogoCargado ? `Ninguna plataforma con «${escaparHtml(texto.trim())}»` : 'Cargando catálogo…'}
                 </div>`;
      }

      caja.innerHTML = html;
      caja.hidden = html === '';
    }

    // Un solo listener para todo el desplegable: las filas se redibujan
    // en cada tecla y no conviene colgarles handlers uno por uno.
    document.addEventListener('click', function (e) {
      const caja = document.getElementById('sugerencias');
      if (!caja || caja.hidden) return;

      if (e.target.closest('[data-limpiar]')) { borrarRecientes(); return; }

      const fila = e.target.closest('.sug-item');
      if (!fila || !caja.contains(fila)) return;

      elegirSugerencia(Number(fila.getAttribute('data-fila')));
    });

    function elegirSugerencia(i) {
      const dato = SUG_FILAS[i];
      if (!dato) return;

      usarBusqueda(dato.texto);
      // Si es una plataforma concreta, se abre directo su panel de planes:
      // ya quedó filtrada arriba, o sea que abrirPlataforma la encuentra.
      if (dato.clave) abrirPlataforma(dato.clave);
    }

    // Flechas para recorrer, Enter para elegir, Escape para cerrar.
    function teclaSugerencias(e) {
      const caja = document.getElementById('sugerencias');

      if (e.key === 'Escape') { cerrarSugerencias(); return; }

      if (e.key === 'Enter') {
        e.preventDefault();
        if (sugMarcada >= 0 && SUG_FILAS[sugMarcada]) elegirSugerencia(sugMarcada);
        else usarBusqueda(e.target.value);
        e.target.blur();
        return;
      }

      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      if (!caja || caja.hidden || !SUG_FILAS.length) return;

      e.preventDefault();
      const paso = e.key === 'ArrowDown' ? 1 : -1;
      sugMarcada = (sugMarcada + paso + SUG_FILAS.length + 1) % (SUG_FILAS.length + 1);
      if (sugMarcada === SUG_FILAS.length) sugMarcada = -1;   // vuelta al campo

      caja.querySelectorAll('.sug-item').forEach((el, i) => {
        el.classList.toggle('marcada', i === sugMarcada);
        if (i === sugMarcada) el.scrollIntoView({ block: 'nearest' });
      });
    }

    // Tocar fuera del buscador cierra el desplegable.
    document.addEventListener('pointerdown', function (e) {
      if (!e.target.closest('.search-box')) cerrarSugerencias();
    });

    function sortProducts() {
      currentPage = 1;
      renderProducts();
    }

    // ==========================================================
    //  FILTRAR: 1 PANTALLA, 1 DISPOSITIVO O CUENTA COMPLETA
    // ==========================================================
    // Lo que dice el nombre manda, porque es lo que lee el cliente: el
    // "tipo" a veces quedó mal cargado ("Prezi … 1 dispositivo" dice
    // completa). Si el nombre no dice nada, se usa el tipo.
    // "GARANTIA completa" es de la garantía, no de la cuenta.
    const ETIQUETAS_FORMATO = {
      '1-pantalla':    '1 pantalla',
      '1-dispositivo': '1 dispositivo',
      'completa':      'Cuenta completa'
    };
    function formatoDe(p) {
      const nombre = sinTildes(p.name).replace(/garantia\s+completa/g, '');
      if (/\b1\s*pantalla/.test(nombre))    return '1-pantalla';
      if (/\b1\s*dispositivo/.test(nombre)) return '1-dispositivo';
      if (/\bcompleta\b/.test(nombre))      return 'completa';
      const tipos = tiposDe(p);
      if (tipos.includes('1-pantalla'))     return '1-pantalla';
      if (tipos.includes('1-dispositivo'))  return '1-dispositivo';
      if (tipos.includes('completa'))       return 'completa';
      return null;
    }

    function toggleFilter(abrir) {
      const menu = document.getElementById('filtroMenu');
      const btn  = document.getElementById('filtroBtn');
      if (!menu || !btn) return;
      const abierto = typeof abrir === 'boolean' ? abrir : menu.hidden;
      menu.hidden = !abierto;
      btn.setAttribute('aria-expanded', String(abierto));
    }

    function elegirFormato(formato) {
      currentFormato = formato;
      currentPage = 1;
      toggleFilter(false);
      pintarFormato();
      renderProducts();
    }

    // El botón dice lo que está filtrando, así no se olvida que hay un filtro
    function pintarFormato() {
      const btn = document.getElementById('filtroBtn');
      if (btn) {
        btn.textContent = '▼ ' + (ETIQUETAS_FORMATO[currentFormato] || 'Filtrar');
        btn.classList.toggle('activo', currentFormato !== 'all');
      }
      document.querySelectorAll('.filtro-op').forEach(op =>
        op.classList.toggle('activo', op.dataset.formato === currentFormato));
    }

    // Tocar fuera del menú o Esc lo cierran
    document.addEventListener('pointerdown', function (e) {
      if (!e.target.closest('.filtro-wrap')) toggleFilter(false);
    });
    document.addEventListener('keydown', function (e) {
      const menu = document.getElementById('filtroMenu');
      if (e.key === 'Escape' && menu && !menu.hidden) {
        toggleFilter(false);
        document.getElementById('filtroBtn').focus();
      }
    });

    // ==========================================================
    // EL "ATRÁS" DEL CELULAR DENTRO DE LA VENTANA
    // ==========================================================
    // Cada pantalla de la ventana (planes, carrito, pago) es una entrada
    // del historial del navegador. Así el "atrás" del celular vuelve a la
    // pantalla anterior, en vez de sacar al cliente de la tienda en medio
    // de una compra. Cerrar la ventana (✕, tocar afuera, Esc) es volver
    // hasta antes de abrirla.
    //
    // history.state = { tienda: 'planes' | 'ficha' | 'carrito' | 'pago', clave, nivel }
    //   clave: de qué plataforma son los planes (en la ficha, el id del plan)
    //   nivel: cuántas pantallas de la ventana hay hasta esta (1 = la primera)
    //
    // Hacia atrás nunca se dibuja a mano: los botones de volver llaman a
    // atras(), que va por el historial, y la pantalla la dibuja el popstate.
    // Si no, lo que se ve y el historial se desfasan, y el "atrás" del
    // celular lleva a cualquier lado.
    // ==========================================================
    let restaurando = false;       // el popstate está redibujando: no anotar
    let yendo = false;             // hay un history.go pedido que no llegó
    let despuesDeCerrar = null;    // qué hacer cuando termine de cerrarse
    let pantallaRestaurada = false;

    const nivelActual = () => (history.state && history.state.tienda) ? history.state.nivel : 0;
    const ventanaAbierta = () => document.getElementById('8').classList.contains('open');

    // Anota la pantalla que se acaba de abrir. Si es la misma que ya está
    // (dos toques seguidos a "Comprar"), no la apila dos veces.
    function anotarPantalla(pantalla, clave = null) {
      if (restaurando) return;
      const s = history.state;
      if (s && s.tienda === pantalla && s.clave === clave) return;
      history.pushState({ tienda: pantalla, clave, nivel: nivelActual() + 1 }, '');
    }

    // Vuelve n pantallas por el historial. Si el historial no las tiene
    // (se recargó la página en el medio), hace "alternativa" a mano.
    function atras(n, alternativa) {
      if (yendo) return;                       // dos toques rápidos: uno solo
      if (nivelActual() < n) { alternativa(); return; }
      yendo = true;
      setTimeout(() => { yendo = false; }, 1000);   // por si el popstate no llega
      history.go(-n);
    }

    // despues: qué hacer una vez cerrada (el "Ver productos" del carrito
    // vacío lleva al inicio, y eso tiene que pasar DESPUÉS de volver).
    function closeModal(e, despues = null) {
      if (e && e.target !== document.getElementById('8')) return;
      if (nivelActual() === 0) {
        cerrarVentana();
        if (despues) despues();
        return;
      }
      if (yendo) return;
      despuesDeCerrar = despues;
      atras(nivelActual(), cerrarVentana);
    }

    function cerrarVentana() {
      document.getElementById('8').classList.remove('open');
      // El panel de planes ensancha el modal y la compra lo agranda:
      // lo devolvemos a su tamaño
      document.getElementById('9').classList.remove('ancho', 'compra');
      document.body.style.overflow = '';
    }

    // Dibuja la pantalla que dice el historial (null = ventana cerrada).
    function mostrarPantalla(s) {
      if (!s) { if (ventanaAbierta()) cerrarVentana(); return; }

      if (s.tienda === 'planes') {
        if (PLATAFORMAS_VISIBLES.some(g => g.clave === s.clave)) abrirPlanes(s.clave);
        else cerrarVentana();
        return;
      }

      if (s.tienda === 'ficha') {
        if (PRODUCTS.some(p => p.id === s.clave)) abrirFicha(s.clave);
        else cerrarVentana();
        return;
      }

      // Carrito o pago. Si la compra ya está dibujada solo se cambia de
      // paso: así no se pierden los términos tildados ni el número.
      if (!ventanaAbierta() || !document.getElementById('crPaso2')) openCart();
      irAPaso(s.tienda === 'pago' ? 3 : 2);
    }

    window.addEventListener('popstate', e => {
      yendo = false;
      const s = e.state && e.state.tienda ? e.state : null;
      restaurando = true;
      try { mostrarPantalla(s); } finally { restaurando = false; }
      if (!s && despuesDeCerrar) {
        const f = despuesDeCerrar;
        despuesDeCerrar = null;
        f();
      }
    });

    // Esc cierra la ventana, en la compu
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && ventanaAbierta()) closeModal();
    });

    // Volvió con "atrás" desde la página del QR (o recargó con la ventana
    // abierta) y el navegador dibujó la tienda de cero: se le abre la
    // pantalla donde estaba. Lo llama __aplicarCatalogo la primera vez,
    // porque sin catálogo no hay planes ni carrito que mostrar.
    function restaurarPantalla() {
      if (pantallaRestaurada) return;
      pantallaRestaurada = true;
      if (!history.state || !history.state.tienda) return;
      restaurando = true;
      try { mostrarPantalla(history.state); } finally { restaurando = false; }
    }

    // ==========================================================
    // PASOS 2 Y 3: CARRITO Y PAGO, CADA UNO EN SU PANTALLA
    // ==========================================================
    // Paso 2 (Tu carrito): los productos con − cantidad +, subtotal y
    // quitar. Abajo, fijo: el total, "Seguir comprando" y "Continuar".
    // Paso 3 (Pagar con QR): el resumen de solo lectura, el aviso de
    // correo, el de renovación y los términos. Abajo, fijo: el total,
    // "Volver al carrito" y "Pagar con QR".
    //
    // Antes estaba todo en una sola ventana larga. Ahora openCart() dibuja
    // los DOS pasos de una vez y irAPaso() muestra uno y esconde el otro:
    // así ir y volver no borra los términos tildados ni el número de
    // WhatsApp. Por lo mismo, cambiar una cantidad redibuja solo su fila.
    // ==========================================================
    // En la moneda elegida: "15 Bs" o "1.50 USDT"
    const fmtBsCarrito = n => montoNumero(n) + ' ' + moneda();

    // La guía de los tres pasos. Los ya hechos son botones para volver a
    // ellos; hacia adelante no se salta desde acá (hay que pasar por el
    // botón de cada pantalla, que es el que controla lo que falta).
    const PASOS = ['Elegir', 'Carrito', 'Pagar'];
    const VOLVER_A_PASO = ['seguirComprando()', 'volverAlCarrito()'];

    function pasosHtml(actual) {
      return `
      <ol class="cr-pasos" aria-label="Pasos de la compra">
        ${PASOS.map((nombre, i) => {
          const n = i + 1;
          if (n === actual) return `<li class="actual" aria-current="step"><span>${n}</span>${nombre}</li>`;
          if (n < actual)   return `<li class="hecho"><button type="button" onclick="${VOLVER_A_PASO[i]}"><span>✓</span>${nombre}</button></li>`;
          return `<li><span>${n}</span>${nombre}</li>`;
        }).join('')}
      </ol>`;
    }

    let pasoActual   = 0;      // 2 o 3 mientras el carrito está abierto
    let planDeVuelta = null;   // el plan que se acaba de agregar, para "Seguir comprando"

    // redibujar: se llama para rearmar el carrito que ya está a la vista
    // (se quitó el último producto, se perdió una fila); no es una
    // pantalla nueva y no va al historial.
    // renovando: vino del aviso de vencimiento (renovarDesdeElLink), y el
    // paso 3 lo dice arriba.
    function openCart({ agregado = null, redibujar = false, renovando = false } = {}) {
      if (!redibujar) anotarPantalla('carrito');

      // Si bajó el stock desde que lo agregó, se ajusta la cantidad
      const ajustados = [];
      cart.forEach(item => {
        const tope = topeDe(item);
        if (item.qty > tope) { item.qty = tope; ajustados.push(item.id); }
      });
      if (ajustados.length) { updateCartCount(); guardarCarrito(); }

      // Sin plan de donde vino (se abrió desde el ícono del carrito),
      // "Seguir comprando" cierra la ventana
      planDeVuelta = agregado;
      pasoActual = 0;

      const cuerpo = document.getElementById('10');

      if (cart.length === 0) {
        cuerpo.innerHTML = `
          <div class="ck-cab">
            <h3>Tu carrito</h3>
            <button class="ck-cerrar" onclick="closeModal()" aria-label="Cerrar">✕</button>
          </div>
          <div class="cr-vacio">
            <div class="cr-vacio-ico">${icono('carrito')}</div>
            <b>Tu carrito está vacío</b>
            <p>Elegí un plan y tocá <b>Comprar</b>: aparece acá para pagarlo con QR.</p>
            <button class="ck-pagar" onclick="closeModal(null, goHome)">Ver productos</button>
          </div>`;
        abrirModalCarrito(false);
        return;
      }

      const recien = agregado ? cart.find(i => i.id === agregado) : null;
      const pideDatos = cart.some(i => { const f = productFlags(i); return f.needsEmail || f.needsUsername; });

      // El total va en el pie de los dos pasos: por eso son clases y no ids
      const totalHtml = `
        <div class="cr-total">
          <div>
            <span class="cr-total-lbl">Total a pagar</span>
            <small class="cr-cuantos"></small>
          </div>
          <b class="cr-total-num"></b>
        </div>`;

      cuerpo.innerHTML = `
        <div class="ck-cab">
          <h3 id="crTitulo" tabindex="-1">Tu carrito</h3>
          <button class="ck-cerrar" onclick="closeModal()" aria-label="Cerrar">✕</button>
        </div>

        <div id="crPasos"></div>

        <!-- ===== PASO 2: TU CARRITO ===== -->
        <section class="cr-paso" id="crPaso2">
          <div class="cr-scroll">
            ${recien ? `<div class="cr-agregado" role="status">✓ Agregaste <b>${escaparHtml(recien.name)}</b></div>` : ''}
            <ul class="cr-items">${cart.map((item, idx) => filaCarrito(item, idx, ajustados.includes(item.id))).join('')}</ul>
            <!-- Descuento combo: aplicado, o la invitación a sumar otro.
                 Lo llena pintarTotales() cada vez que cambia el carrito. -->
            <div class="cr-combo" id="crCombo"></div>
          </div>
          <div class="cr-pie">
            ${totalHtml}
            <div class="cr-acciones">
              <button type="button" class="cr-atras" onclick="seguirComprando()">← Seguir comprando</button>
              <button type="button" class="ck-pagar" onclick="irAPaso(3)">Continuar →</button>
            </div>
          </div>
        </section>

        <!-- ===== PASO 3: PAGAR ===== -->
        <section class="cr-paso" id="crPaso3" hidden>
          <div class="cr-scroll">
            ${renovando && recien ? `<div class="cr-agregado" role="status">${icono('renovar')} Renovás <b>${escaparHtml(recien.name)}</b>: elegí cómo pagar y listo.</div>` : ''}
            <!-- Cómo paga: con su saldo (la billetera de su perfil), QR del
                 banco en Bs, o Binance Pay en USDT (esa tarjeta aparece
                 cuando cargaste tu QR en el panel, también si sus datos
                 llegan con el carrito abierto). Tarjetas cuadradas, una
                 al lado de la otra. Elegir una cambia los montos a esa
                 moneda y el botón de abajo; la página de pago muestra solo
                 la elegida. La de saldo dice cuánto tiene (pintarTotales). -->
            <div class="ck-caja cr-metodos">
              <b class="cr-metodos-tit">Seleccioná una opción de pago</b>
              <div class="cr-metodos-op" role="radiogroup" aria-label="Método de pago">
                <button type="button" class="cr-metodo" data-metodo="saldo" role="radio"
                        onclick="elegirMetodo('saldo')">
                  <span class="cr-metodo-check" aria-hidden="true">${icono('check')}</span>
                  <span class="cr-metodo-img saldo">${icono('billetera')}<small>Saldo</small></span>
                  <span class="cr-metodo-nombre">Mi saldo</span>
                  <span class="cr-metodo-sub" data-saldo-sub>Se entrega al instante</span>
                  <span class="cr-metodo-monto" data-monto="saldo"></span>
                </button>
                <button type="button" class="cr-metodo" data-metodo="qr" role="radio"
                        onclick="elegirMetodo('qr')">
                  <span class="cr-metodo-check" aria-hidden="true">${icono('check')}</span>
                  <span class="cr-metodo-img qr">${icono('qr')}<small>Pago QR</small></span>
                  <span class="cr-metodo-nombre">QR Bolivia</span>
                  <span class="cr-metodo-sub">En bolivianos, desde cualquier banco</span>
                  <span class="cr-metodo-monto" data-monto="qr"></span>
                </button>
                <button type="button" class="cr-metodo" data-metodo="binance" role="radio"
                        onclick="elegirMetodo('binance')" ${hayBinance() ? '' : 'hidden'}>
                  <span class="cr-metodo-check" aria-hidden="true">${icono('check')}</span>
                  <span class="cr-metodo-img binance">${icono('moneda')}<small>USDT</small></span>
                  <span class="cr-metodo-nombre">Binance Pay</span>
                  <span class="cr-metodo-sub">En USDT, desde tu cuenta de Binance</span>
                  <span class="cr-metodo-monto" data-monto="binance"></span>
                </button>
              </div>
            </div>

            <div class="ck-caja cr-pedido">
              <div class="cr-pedido-cab">
                <b>Tu pedido</b>
                <button type="button" class="cr-editar" onclick="volverAlCarrito()">Editar</button>
              </div>
              <ul class="cr-resumen" id="crResumen"></ul>
            </div>

            ${pideDatos ? `
            <div class="ck-caja ck-correo">
              <span class="ck-correo-ico">${icono('correo')}</span>
              <div>
                <b>Te pediremos tu correo al pagar</b>
                <p>Alguno de estos servicios se activa sobre tu propia cuenta.
                   En la pantalla del QR vas a ver el campo para escribirlo.</p>
              </div>
            </div>` : ''}

            <!-- Sin la caja "Tu WhatsApp": el número sale del registro del
                 cliente (js/usuario.js). Si no se registró, "Pagar" le abre
                 esa ventana y sigue solo al pago cuando la completa. -->
            ${bloqueTerminos('cartTerminos')}
          </div>
          <div class="cr-pie">
            ${totalHtml}
            <div class="cr-acciones">
              <button type="button" class="cr-atras" onclick="volverAlCarrito()">← Volver al carrito</button>
              <button type="button" class="ck-pagar" id="cartPagarQR" disabled onclick="payWithQR()">
<span id="crPagarTexto">Pagar con QR Bolivia</span> <span class="cr-pagar-monto" id="crPagarMonto"></span>
              </button>
            </div>
            <p class="ck-aviso" id="crAvisoPagar" aria-live="polite">Te llevamos al QR para completar el pago.</p>
          </div>
        </section>`;

      pintarTotales();
      atarCarrito();
      abrirModalCarrito(true);
      irAPaso(2);
      anotarPaso('carrito');
    }

    // Anota un paso de la compra para el embudo del panel (ver
    // __anotarPaso en js/tienda-catalogo.js). Si ese módulo no cargó,
    // la compra sigue igual: es solo estadística.
    const anotarPaso = paso => { if (window.__anotarPaso) window.__anotarPaso(paso); };

    // Muestra el paso 2 o el 3. Los dos ya están dibujados: solo se
    // esconde uno y se muestra el otro.
    function irAPaso(n) {
      const s2 = document.getElementById('crPaso2');
      const s3 = document.getElementById('crPaso3');
      if (!s2 || !s3) return;
      if (n === 3 && cart.length === 0) return;

      const antes = pasoActual;
      const entra = n === 3 ? s3 : s2;
      s2.hidden = n !== 2;
      s3.hidden = n !== 3;
      entra.querySelector('.cr-scroll').scrollTop = 0;

      document.getElementById('crPasos').innerHTML = pasosHtml(n);
      const titulo = document.getElementById('crTitulo');
      titulo.textContent = n === 3 ? 'Pagar' : 'Tu carrito';
      if (n === 3) {
        pintarResumen();
        anotarPaso('pago');
        // El aviso de abajo del botón, de cero: el que haya quedado era de
        // otro intento (o de otro carrito)
        const aviso = document.getElementById('crAvisoPagar');
        if (aviso && !pagandoConSaldo) { delete aviso.dataset.base; pintarTotales(); }
        const tu = window.tiagoUsuario;
        const yo = tu && tu.datos();
        if (yo) {
          // El saldo de la base, por si recargó o gastó desde otro lado
          tu.refrescar().catch(() => {});
          // Si un cobro con saldo quedó sin respuesta, acá se entera
          resolverCobro(tu, yo, { callado: true }).catch(() => {});
        }
      }

      pasoActual = n;
      if (antes && antes !== n) {
        // Entra desde la derecha al avanzar y desde la izquierda al volver
        entra.style.setProperty('--desde', n > antes ? '28px' : '-28px');
        entra.classList.remove('entra');
        void entra.offsetWidth;            // reinicia la animación
        entra.classList.add('entra');
        // El botón que se tocó quedó escondido: el foco pasa al título
        titulo.focus({ preventScroll: true });
        if (n === 3) { anotarPantalla('pago'); bajarATerminos(); }
      }
    }

    // Al llegar a "Pagar" la lista baja sola hasta los términos, que es lo
    // único que falta para habilitar el pago. Espera a que el paso termine
    // de entrar, así se alcanzan a ver las formas de pago al pasar.
    function bajarATerminos() {
      const lista = document.querySelector('#crPaso3 .cr-scroll');
      const caja  = document.querySelector('#crPaso3 .ck-terminos-caja');
      if (!lista || !caja || caja.querySelector('input').checked) return;
      setTimeout(() => {
        if (pasoActual !== 3) return;
        const quieto = matchMedia('(prefers-reduced-motion: reduce)').matches;
        // Los términos son lo último de la lista: basta con ir al fondo
        lista.scrollTo({ top: lista.scrollHeight, behavior: quieto ? 'auto' : 'smooth' });
      }, 350);
    }

    // "Seguir comprando" y "✓ Elegir": a la ficha (o los planes) del
    // producto recién agregado, o se cierra si el carrito se abrió desde
    // el ícono. Por el historial, igual que el "atrás" del celular: una
    // pantalla desde el carrito, dos desde el pago.
    function seguirComprando() {
      atras(pasoActual === 3 ? 2 : 1, () => {
        if (planDeVuelta !== null && PRODUCTS.some(p => p.id === planDeVuelta)) volverAFicha(planDeVuelta);
        else closeModal();
      });
    }

    // Del paso 3 al 2
    function volverAlCarrito() {
      atras(1, () => irAPaso(2));
    }

    // "Tu pedido" del paso 3: lo que se va a pagar, de solo lectura
    function pintarResumen() {
      const lista = document.getElementById('crResumen');
      if (!lista) return;
      const { descuento } = cuentasDelCarrito();
      lista.innerHTML = cart.map(i => `
        <li>
          <span class="cr-res-nombre">${i.qty}× ${escaparHtml(i.name)}${i.diasQuedan ? ` <small class="cr-res-dias">· ${diasTxt(i.diasQuedan)}</small>` : ''}</span>
          <b>${fmtBsCarrito(i.price * i.qty)}</b>
        </li>`).join('') +
        (descuento > 0 ? `
        <li class="cr-res-desc">
          <span class="cr-res-nombre">Descuento combo</span>
          <b>−${fmtBsCarrito(descuento)}</b>
        </li>` : '');
    }

    function filaCarrito(item, idx, ajustado) {
      const url = getImageUrl(item.name, item.cat, item.imgColor, item.imagenUrl);
      const nombreSeguro = item.name.replace(/'/g, "\\'");
      const f = productFlags(item);
      // Sin stock dice lo mismo que la ficha del plan: si en el panel se
      // escribió "Por Cupos", acá también. Vacío: 5 a 30 min. "-": nada.
      const escrita = String(item.entrega || '').trim();
      const entrega = item.stock > 0
        ? `<span class="cr-ya">Entrega inmediata</span> · ${item.stock === 1 ? 'queda 1' : `quedan ${item.stock}`}`
        : escrita === '-' ? ''
        : escrita ? `Entrega: ${escaparHtml(escrita)}`
        : 'Entrega de 5 a 30 min';
      const meta = [entrega, f.needsEmail || f.needsUsername ? 'pide tu correo' : '']
        .filter(Boolean).join(' · ');
      return `
        <li class="cr-item" data-idx="${idx}">
          <img class="cr-img" ${fotoSrc(url, 72)} alt="" loading="lazy"
               onerror="this.onerror=null;this.src=generateLogoSvg('${nombreSeguro}','${item.imgColor}');">
          <div class="cr-info">
            <div class="cr-nombre">${escaparHtml(item.name)}</div>
            ${meta ? `<div class="cr-meta">${meta}</div>` : ''}
            <div class="cr-unit">${fmtBsCarrito(item.price)} c/u${item.precioAntes ? ` <s>${antesTxt(item)}</s>` : ''}</div>
            ${item.diasQuedan ? `<div class="cr-dias">Suscripción: ${diasTxt(item.diasQuedan)} (de ${item.diasPlan})</div>` : ''}
            <div class="cr-aviso" ${ajustado ? '' : 'hidden'}>${ajustado ? mensajeTope(item) : ''}</div>
          </div>
          <div class="cr-der">
            <div class="cr-cant" role="group" aria-label="Cantidad">
              <button type="button" onclick="updateQty(${idx}, -1)" aria-label="Uno menos">−</button>
              <span class="cr-qty" aria-live="polite">${item.qty}</span>
              <button type="button" onclick="updateQty(${idx}, 1)" aria-label="Uno más">+</button>
            </div>
            <div class="cr-sub">${fmtBsCarrito(item.price * item.qty)}</div>
            <button type="button" class="cr-quitar" onclick="removeFromCart(${idx})" aria-label="Quitar del carrito" title="Quitar">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
            </button>
          </div>
        </li>`;
    }

    // Lo que ve el cliente cuando quiere más de lo que hay
    function mensajeTope(item) {
      return item.stock > 0 && item.stock <= MAX_POR_PRODUCTO
        ? `Solo hay ${item.stock} en stock`
        : `Máximo ${MAX_POR_PRODUCTO} por compra`;
    }

    function pintarTotales() {
      if (pagandoConSaldo || yendoAPagar) return;          // al terminar se repinta solo
      const { unidades, descuento, total } = cuentasDelCarrito();
      const el = id => document.getElementById(id);
      if (!el('crPagarMonto')) return;

      // El total está en el pie del paso 2 y en el del 3, ya con el
      // descuento combo si corresponde
      document.querySelectorAll('.cr-total-num').forEach(e => { e.textContent = fmtBsCarrito(total); });
      document.querySelectorAll('.cr-cuantos').forEach(e => {
        e.textContent = (unidades === 1 ? '1 producto' : `${unidades} productos`) +
                        (descuento > 0 ? ` · ahorrás ${fmtBsCarrito(descuento)}` : '');
      });
      el('crPagarMonto').textContent = '· ' + fmtBsCarrito(total);

      // Las tarjetas de "Elegí cómo pagar": cada una con el total en su
      // moneda, la elegida marcada, y el botón dice con cuál se paga.
      // Primero la de saldo: si ya no le alcanza, deja de estar elegida.
      pintarSaldo(total);
      const metodo = metodoActual();
      document.querySelectorAll('.cr-metodo').forEach(b => {
        const elegido = b.dataset.metodo === metodo;
        b.classList.toggle('elegido', elegido);
        b.setAttribute('aria-checked', String(elegido));
        if (b.dataset.metodo === 'binance') b.hidden = !hayBinance();
      });
      document.querySelectorAll('[data-monto="qr"]').forEach(e => { e.textContent = textoBs(total); });
      document.querySelectorAll('[data-monto="binance"]').forEach(e => { e.textContent = textoUsdt(total); });
      if (el('crPagarTexto')) {
        el('crPagarTexto').textContent = metodo === 'saldo' ? 'Pagar con mi saldo'
          : metodo === 'binance' ? 'Pagar con Binance Pay' : 'Pagar con QR Bolivia';
      }
      // Solo si cambió la forma de pagar: esto se repinta también cuando
      // llega el saldo de la base, y borraba el error que se estaba leyendo
      const aviso = el('crAvisoPagar');
      const yo = window.tiagoUsuario && window.tiagoUsuario.datos();
      const dice = !quedoSinSaldo
        ? (metodo === 'saldo' ? 'Se descuenta de tu saldo y la cuenta se entrega al instante.'
          : 'Te llevamos al QR para completar el pago.')
        : !yo ? 'Para usar tu saldo entrá a tu perfil. Quedó elegido QR Bolivia.'
        : `Tu saldo no alcanza (te faltan ${textoBs(total - yo.saldo)}). Quedó elegido QR Bolivia.`;
      if (aviso && aviso.dataset.base !== metodo + dice) {
        aviso.dataset.base = metodo + dice;
        aviso.classList.toggle('error', quedoSinSaldo);
        aviso.textContent = dice;
      }

      // Con 2 o más: el descuento aplicado. Con 1: la invitación a sumar otro.
      const combo = el('crCombo');
      if (combo) {
        combo.classList.toggle('aplicado', descuento > 0);
        // Sin descuento combo (0 en el panel), no se invita a nada
        combo.style.display = descuentoCombo() > 0 ? '' : 'none';
        combo.innerHTML = descuento > 0
          ? `<span><b>Descuento combo</b> por llevar ${unidades} productos</span><b class="cr-combo-monto">−${fmtBsCarrito(descuento)}</b>`
          : `<span>Sumá otro producto y ahorrá <b>${fmtBsCarrito(descuentoCombo())}</b> con el descuento combo</span>`;
      }
    }

    // Elegir cómo pagar en el paso 3: QR Bolivia y Binance Pay son lo
    // mismo que el selector de moneda de arriba (Bs o USDT). Mi saldo paga
    // en Bs con la billetera: sin perfil abre "Iniciar sesión", y si no
    // le alcanza lo lleva a recargar (el carrito queda guardado).
    function elegirMetodo(metodo) {
      if (metodo === 'saldo') {
        const tu = window.tiagoUsuario;
        const yo = tu && tu.datos();
        if (!yo) { if (tu) tu.abrir('entrar'); return; }
        if (yo.saldo + 0.001 < cuentasDelCarrito().total) {
          window.location.href = 'perfil.html#recargar';
          return;
        }
        usarSaldo = true;
        cambiarMoneda('Bs');
        pintarTotales();
        return;
      }
      usarSaldo = false;
      quedoSinSaldo = false;
      cambiarMoneda(metodo === 'binance' ? 'USDT' : 'Bs');
      pintarTotales();
    }

    // La tarjeta "Mi saldo": cuánto tiene, o qué le falta para usarla
    function pintarSaldo(total) {
      const tu = window.tiagoUsuario;
      const yo = tu && tu.datos();
      const alcanza = !!yo && yo.saldo + 0.001 >= total;
      // Si ya no le alcanza (cambió el carrito o gastó en otra pestaña), se
      // vuelve al QR, y se le avisa
      if (usarSaldo && !alcanza) { usarSaldo = false; quedoSinSaldo = true; }
      if (alcanza) quedoSinSaldo = false;
      document.querySelectorAll('.cr-metodo[data-metodo="saldo"]').forEach(b => {
        const sub = b.querySelector('[data-saldo-sub]');
        const monto = b.querySelector('[data-monto="saldo"]');
        b.classList.toggle('sin-saldo', !alcanza);
        if (!yo) {
          sub.textContent = 'Entrá a tu perfil para usar tu saldo';
          monto.textContent = 'Iniciar sesión';
        } else if (!alcanza) {
          sub.textContent = `Tenés ${textoBs(yo.saldo)} · te faltan ${textoBs(total - yo.saldo)}`;
          monto.textContent = 'Recargar →';
        } else {
          sub.textContent = `Tenés ${textoBs(yo.saldo)} · se entrega al instante`;
          monto.textContent = textoBs(total);
        }
      });
    }

    // El saldo al día al entrar a "Pagar", y si entra o sale de su perfil
    // con el carrito abierto
    document.addEventListener('perfil-cambiado', () => pintarTotales());

    // Los montos de la ventana del carrito, en la moneda nueva, sin
    // redibujarla (así no se pierden los términos tildados ni el número)
    function repintarMontosDelCarrito() {
      document.querySelectorAll('.cr-item').forEach(fila => {
        const item = cart[Number(fila.dataset.idx)];
        if (!item) return;
        const unit = fila.querySelector('.cr-unit');
        if (unit) unit.innerHTML = `${fmtBsCarrito(item.price)} c/u${item.precioAntes ? ` <s>${antesTxt(item)}</s>` : ''}`;
        const sub = fila.querySelector('.cr-sub');
        if (sub) sub.textContent = fmtBsCarrito(item.price * item.qty);
      });
      pintarResumen();
      pintarTotales();
    }

    // Cambia la moneda de toda la tienda: el selector de arriba, las
    // ofertas, las sugerencias, la ventana de planes y el carrito
    function cambiarMoneda(nueva) {
      MONEDA = nueva === 'USDT' ? 'USDT' : 'Bs';
      if (MONEDA === 'USDT') usarSaldo = false;
      try { localStorage.setItem('tiago-moneda', MONEDA); } catch (e) { /* da igual */ }
      cerrarMenuMoneda();
      repintarMoneda();
    }

    // El desplegable de arriba del buscador: abre y cierra la lista
    function alternarMenuMoneda() {
      const menu = document.getElementById('monedaMenu');
      if (!menu) return;
      if (menu.hidden) {
        menu.hidden = false;
        document.getElementById('monedaBtn').setAttribute('aria-expanded', 'true');
      } else {
        cerrarMenuMoneda();
      }
    }

    function cerrarMenuMoneda() {
      const menu = document.getElementById('monedaMenu');
      if (!menu || menu.hidden) return;
      menu.hidden = true;
      document.getElementById('monedaBtn').setAttribute('aria-expanded', 'false');
    }

    // Se cierra al tocar afuera o con Escape
    document.addEventListener('click', e => {
      if (!e.target.closest('#monedaSel')) cerrarMenuMoneda();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') cerrarMenuMoneda();
    });

    function repintarMoneda() {
      document.querySelectorAll('.moneda-op').forEach(b => {
        const activo = b.dataset.moneda === moneda();
        b.classList.toggle('activo', activo);
        b.setAttribute('aria-selected', String(activo));
      });
      const txt = document.getElementById('monedaTxt');
      if (txt) txt.textContent = enUsdt() ? 'Binance USDT' : 'Bolivianos Bs';
      const sel = document.getElementById('monedaSel');
      if (sel) sel.hidden = !hayBinance();

      firmaOfertas = null;                 // las ofertas se vuelven a dibujar con la moneda nueva
      if (catalogoCargado) actualizarFotosDePlataforma();

      if (!ventanaAbierta()) return;
      if (document.getElementById('crPaso2')) { repintarMontosDelCarrito(); return; }
      const s = history.state;
      const enPlanes = s && s.tienda === 'planes' && PLATAFORMAS_VISIBLES.some(g => g.clave === s.clave);
      const enFicha  = s && s.tienda === 'ficha'  && PRODUCTS.some(p => p.id === s.clave);
      if (enPlanes || enFicha) {
        const sheet = document.getElementById('9');
        const arriba = sheet ? sheet.scrollTop : 0;
        restaurando = true;                // que no sume otra pantalla al historial
        try { enFicha ? abrirFicha(s.clave) : abrirPlanes(s.clave); } finally { restaurando = false; }
        if (sheet) sheet.scrollTop = arriba;
      }
    }

    // Llega desde js/tienda-catalogo.js (datos_de_cobro() en la base)
    window.__aplicarCobro = function (datos) {
      if (!datos) return;
      const tasa = Number(datos.usdt_bs);
      COBRO.usdtBs       = tasa > 0 ? tasa : 10;
      COBRO.binanceQr    = datos.binance_qr || null;
      COBRO.binancePayId = datos.binance_pay_id || null;
      repintarMoneda();
    };

    // Su WhatsApp queda en este navegador: la próxima compra ya viene escrito
    const LLAVE_WA = 'tiago-whatsapp';
    function waRecordado() {
      try { return localStorage.getItem(LLAVE_WA) || ''; } catch { return ''; }
    }
    function recordarWa(tel) {
      try { localStorage.setItem(LLAVE_WA, tel); } catch { /* sin almacenamiento: lo escribe de nuevo */ }
    }

    // Los términos: el candado del botón Pagar. El registro (usuario y
    // WhatsApp) se pide al tocarlo, ver payWithQR().
    function atarCarrito() {
      const terminos = document.getElementById('cartTerminos');
      const boton    = document.getElementById('cartPagarQR');

      // El botón lo traban solo los términos (la caja se marca en rojo)
      const refrescar = () => {
        boton.disabled = !terminos.checked;
      };

      terminos.addEventListener('change', refrescar);
    }

    // grande = la ventana de compra (.compra), del mismo tamaño que el
    // panel de planes: al tocar "Comprar" cambia lo de adentro, no la
    // ventana. El carrito vacío usa la ventana chica de siempre.
    function abrirModalCarrito(grande) {
      const hoja = document.getElementById('9');
      hoja.classList.remove('ancho');
      hoja.classList.toggle('compra', grande === true);
      document.getElementById('8').classList.add('open');
      document.body.style.overflow = 'hidden';
      hoja.scrollTop = 0;
    }

    // − y +. Con stock cargado no se pasa de lo que hay: al intentarlo,
    // la fila avisa "Solo hay N en stock" en vez de sumar en silencio algo
    // que no se va a poder entregar.
    function updateQty(idx, change) {
      const item = cart[idx];
      if (!item) return;

      const fila  = document.querySelector(`.cr-item[data-idx="${idx}"]`);
      const aviso = fila?.querySelector('.cr-aviso');

      if (change > 0 && item.qty >= topeDe(item)) {
        if (aviso) {
          aviso.textContent = mensajeTope(item);
          aviso.hidden = false;
          fila.classList.remove('cr-tope');
          void fila.offsetWidth;            // reinicia la animación
          fila.classList.add('cr-tope');
        }
        return;
      }

      if (item.qty + change <= 0) { removeFromCart(idx); return; }

      item.qty += change;
      item.cuando = Date.now();
      updateCartCount();
      guardarCarrito();

      if (!fila) { openCart({ redibujar: true }); return; }
      fila.querySelector('.cr-qty').textContent = item.qty;
      fila.querySelector('.cr-sub').textContent = fmtBsCarrito(item.price * item.qty);
      if (aviso && item.qty < topeDe(item)) aviso.hidden = true;
      pintarTotales();
    }

    function removeFromCart(idx) {
      if (idx < 0 || idx >= cart.length) return;
      cart.splice(idx, 1);
      updateCartCount();
      guardarCarrito();

      // Sin redibujar todo (los términos y el número quedan como estaban):
      // se saca la fila y se renumeran las que siguen.
      const fila = document.querySelector(`.cr-item[data-idx="${idx}"]`);
      if (!fila || cart.length === 0) { openCart({ redibujar: true }); return; }
      fila.remove();
      document.querySelectorAll('.cr-item').forEach((f, i) => {
        f.dataset.idx = i;
        f.querySelectorAll('.cr-cant button')[0].setAttribute('onclick', `updateQty(${i}, -1)`);
        f.querySelectorAll('.cr-cant button')[1].setAttribute('onclick', `updateQty(${i}, 1)`);
        f.querySelector('.cr-quitar').setAttribute('onclick', `removeFromCart(${i})`);
      });
      pintarTotales();
    }

    function goHome() {
      soltarFiltros();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // La tienda como recién entrada: todas las categorías, sin búsqueda
    // ni filtro. La usan el logo (goHome) y las tarjetas de Ofertas.
    function soltarFiltros() {
      currentCat = 'all'; currentSub = 'all'; currentSearch = ''; currentFormato = 'all';
      pintarFormato();
      document.getElementById('2').value = '';
      cerrarSugerencias();
      document.querySelectorAll('.cat-tab').forEach((t,i) => t.classList.toggle('active', i===0));
      document.querySelectorAll('.sub-pill').forEach((p,i) => p.classList.toggle('active', i===0));
      currentPage = 1;
      renderProducts();
    }

    function showAllCats() {
      document.querySelector('.cat-tabs-wrap').scrollIntoView({ behavior: 'smooth' });
    }

    // Cartelito del plan para que el cliente sepa ANTES de pagar que le
    // vamos a pedir el correo, y no se sorprenda recién en la pantalla del
    // QR. Sale de productFlags(), así que cualquier producto que pida datos
    // lo muestra solo, sin tener que escribirlo a mano en la descripción.
    // (En el carrito, el aviso completo está en el paso 3.)
    function chipDatos(producto) {
      const f = productFlags(producto);
      return f.needsEmail || f.needsUsername
        ? '<span class="plan-chip correo">' + icono('correo') + 'Pide tu correo</span>'
        : '';
    }

    // Qué datos extra hay que pedirle al cliente en la pantalla de pago.
    // Miramos nombre Y descripción, porque muchas veces la frase que decide
    // ("a correo de cliente") solo está escrita en la descripción.
    // Es la única regla: si no dice eso, la tienda no pide correo.
    function productFlags(producto) {
      const p = typeof producto === 'string' ? { name: producto } : (producto || {});
      const texto = ((p.name || '') + ' ' + (p.desc || '')).toLowerCase();
      const flags = {};
      if (texto.includes('correo de cliente')) {
        flags.needsEmail = true;
      }
      return flags;
    }

    // Paso 3: del carrito a la página de pago, con todo lo que tiene.
    async function payWithQR() {
      // Sin términos aceptados no se genera el QR
      const terminos = document.getElementById('cartTerminos');
      if (terminos && !terminos.checked) return;

      if (cart.length === 0 || yendoAPagar || pagandoConSaldo) return;

      // Sin registro no se paga: usuario y WhatsApp (js/usuario.js). Es por
      // donde le avisamos si hay algo con el pedido y antes de que venza, y
      // el pedido sale a su nombre. Si no se registró, se le abre la
      // ventana; al completarla, sigue solo al pago.
      const registro = window.tiagoUsuario;
      let wa = '';
      if (registro && registro.pedir) {
        const yo = registro.datos();
        if (!yo) {
          registro.pedir('pagar').then(d => { if (d) payWithQR(); });
          return;
        }
        wa = yo.whatsappCompleto;
      } else if (telValido(waRecordado())) {
        // js/usuario.js no cargó: con el último número que dejó en este
        // navegador, para no trabar la venta
        wa = normalizarTel(waRecordado());
      }

      // Con 'saldo' se paga ACÁ, en el carrito, sin ir al QR. Solo si
      // algún producto necesita el correo del cliente va a la página de
      // pago (que es donde se pide), y ahí se paga sola con el saldo.
      const metodo = metodoActual();
      if (metodo === 'saldo') {
        const yo = registro && registro.datos();
        // Ya no le alcanza: pasa a QR y se lo dice, sin mandarlo a pagar
        if (!yo || yo.saldo + 0.001 < cuentasDelCarrito().total) { pintarTotales(); return; }
        if (!cart.some(i => productFlags(i).needsEmail)) {
          pagarConSaldoEnElCarrito(wa);
          return;
        }
      }

      // Lo que está sin pagar no se pide de nuevo: si debe algo de esto, se
      // lo dice acá, antes de mandarlo a pagar
      ocuparPago('Un momento…');
      const debe = await loQueDebe();
      if (debe || pasoActual !== 3 || !ventanaAbierta()) {
        soltarPago();
        if (debe) avisarDeuda({ debe }, wa);
        return;
      }
      // El total ya con el descuento combo: es el que se ve mientras la
      // base arma la compra (después manda el que calculó ella, que es el mismo)
      irAPagar(cart, cuentasDelCarrito().total, wa, { metodo });
    }

    // El botón mientras se prepara la salida, y de nuevo como estaba
    let yendoAPagar = false;
    function ocuparPago(dice) {
      yendoAPagar = true;
      const btn = document.getElementById('cartPagarQR');
      const texto = document.getElementById('crPagarTexto');
      if (btn) btn.disabled = true;
      if (texto) texto.textContent = dice;
    }
    function soltarPago() {
      yendoAPagar = false;
      if (pagandoConSaldo) return;
      const btn = document.getElementById('cartPagarQR');
      const terminos = document.getElementById('cartTerminos');
      if (btn) btn.disabled = !!terminos && !terminos.checked;
      pintarTotales();
    }

    // A la página de pago. El total viaja siempre en Bs, que es lo que cobra
    // la base, y también cómo eligió pagar: esa página muestra solo ese.
    // token: un pedido que ya tenía (sin él, el pedido lo arma esa página).
    function irAPagar(items, total, wa, { metodo, token = '' }) {
      const params = new URLSearchParams();
      if (items) {
        params.set('cart', encodeURIComponent(JSON.stringify(items.map(item => ({
          fid: item.fid,
          name: item.name.substring(0, 80),
          price: item.price,
          qty: item.qty,
          // Plan rebajado: la página del QR vuelve a decir cuántos días le quedan
          ...(item.diasQuedan ? { dias: item.diasQuedan, diasPlan: item.diasPlan } : {}),
          ...productFlags(item),
        })))));
        params.set('total', Number(total).toFixed(2));
      }
      params.set('metodo', metodo);
      // El número del registro viaja siempre (lo lee pagar-qr.html), y con
      // él el aviso de vencimiento: a todos les avisamos
      if (wa) {
        params.set('recordar', '1');
        params.set('wa', wa);
      }
      // Con "Mi saldo" esa página cobra sola, y solo si viene de acá: con un
      // enlace que le mandó otro, no (js/pagar-con-saldo.js)
      if (metodo === 'saldo') {
        try { sessionStorage.setItem('tiago-saldo-elegido', String(Date.now())); } catch (e) { /* lo toca allá */ }
      }
      anotarPaso('qr');
      ocuparPago('Un momento…');
      window.location.href = `pagar-qr.html?${params.toString()}${token ? '#t=' + encodeURIComponent(token) : ''}`;
      // Si no llegó a salir (se cortó internet justo ahí), que pueda tocar de nuevo
      setTimeout(soltarPago, 5000);
    }

    // ===== LO QUE ESTÁ SIN PAGAR NO SE PIDE DE NUEVO =====
    // (supabase/43-sin-pagar-no-se-repite.sql, 31/12/2026)
    //   Con un pedido sin pagar de un producto, ese producto no se vuelve a
    //   pedir hasta que lo pague y se lo confirmemos. Lo demás, sí.
    //     · Al tocar Pagar se le dice cuál debe. Paga ese, o lo saca del
    //       carrito y sigue con lo demás.
    //     · Con "Mi saldo", si el carrito es justo ese pedido, se paga ese:
    //       queda pagado en el momento y no hay nada que decirle.
    //   Pasa por la base: vale en cualquier celular donde entre con su perfil.
    //   Los ve, y los paga, también en su perfil.

    // Los pedidos sin pagar que tienen algo de este carrito, o null: no debe
    // ninguno, o no se pudo saber (entonces lo decide la base al armarlo, y se
    // lo dice la página de pago).
    async function loQueDebe() {
      const tu = window.tiagoUsuario;
      if (!tu || !tu.sesion || !tu.sesion()) return null;
      const revisar = async () => {
        const { pa } = await modulosDeEntrega();
        const lineas = pa.lineasEntregables(cart.map(i => ({ fid: i.fid, qty: i.qty })));
        return lineas && pa.pedidosSinPagar ? pa.pedidosSinPagar(lineas) : null;
      };
      try {
        const debe = await Promise.race([revisar(), new Promise(listo => setTimeout(listo, 5000))]);
        return debe && debe.length ? debe : null;
      } catch (e) {
        return null;
      }
    }

    // "a", "a y b", "a, b y c"
    const enLista = v => (v.length < 2 ? v.join('') : v.slice(0, -1).join(', ') + ' y ' + v[v.length - 1]);

    // Escribe en el aviso de abajo del botón Pagar
    function decirEnPagar(html, { error = false } = {}) {
      const aviso = document.getElementById('crAvisoPagar');
      if (!aviso) return null;
      aviso.classList.toggle('error', error);
      aviso.innerHTML = html;
      return aviso;
    }

    // debe: lo de pedidosSinPagar(). numero: si no llegó a traerlos, al menos cuál
    function avisarDeuda({ debe, numero }, wa) {
      if (!debe.length) {
        decirEnPagar(`Todavía falta pagar tu pedido #${escaparHtml(numero)}, que tiene algo de este carrito. Tocá Pagar de nuevo para verlo.`, { error: true });
        return;
      }
      // En el orden de los pedidos: "Netflix y Max en los pedidos #610 y #608"
      const repetidos = new Set(debe.flatMap(d => d.repetidos || []));
      const suyos = [...repetidos].map(fid => cart.find(i => i.fid === fid)).filter(Boolean);
      const nombres = [...new Set(suyos.map(i => i.name))];
      const uno = nombres.length < 2;
      const cuales = !uno && nombres.length > 2 ? `<b>${nombres.length} cosas de este carrito</b>`
        : enLista(nombres.map(n => `<b>${escaparHtml(n)}</b>`)) || 'algo de este carrito';
      const numeros = enLista(debe.map(d => `<b>#${escaparHtml(d.numero)}</b>`));
      const varios = debe.length > 1;
      // Nos dijo que ya lo pagó: no se le pide que lo pague, sino que espere
      const avisado = debe.every(d => d.avisado);
      // Se frena solo lo que ya pidió: lo demás lo compra igual
      const loDemas = suyos.length ? cart.filter(i => !repetidos.has(i.fid)) : [];
      const conMiSaldo = metodoActual() === 'saldo' ? ' con mi saldo' : '';
      const texto = encodeURIComponent(`Hola, te escribo por mi pedido #${debe.map(d => d.numero).join(' y #')}, que ${avisado ? 'ya pagué y falta confirmar' : 'figura sin pagar'}.`);
      const wsp = `https://wa.me/${(window.tiagoConfig && window.tiagoConfig.whatsapp) || '59157707335'}?text=${texto}`;

      const aviso = decirEnPagar(`Ya pediste ${cuales} en ${varios ? 'los pedidos' : 'el pedido'} ${numeros} y ${avisado
          ? `falta que te ${varios ? 'los' : 'lo'} confirmemos. Apenas ${varios ? 'estén' : 'esté'}, podés pedir ${uno ? 'otro' : 'otros'}.`
          : `falta ${uno ? 'pagarlo' : 'pagarlos'}. Para pedir ${uno ? 'otro' : 'otros'}, primero pagá ${varios ? 'esos' : 'ese'}.`}
        <span class="cr-opciones">
          ${debe.map((d, n) => d.avisado
            ? `<a href="mis-compras.html#pedido=${encodeURIComponent(d.token)}">Ver el pedido #${escaparHtml(d.numero)}</a>`
            : `<button type="button" data-paga="${n}">Pagar el pedido #${escaparHtml(d.numero)}${conMiSaldo} · ${fmtBsCarrito(d.total)}</button>`).join('')}
          ${loDemas.length ? `<button type="button" data-demas>Comprar lo demás${conMiSaldo} · ${fmtBsCarrito(cuentasDelCarrito(loDemas).total)}</button>` : ''}
          <a class="cr-opcion-link" href="${wsp}" target="_blank" rel="noopener">${avisado ? '¿Tarda mucho?' : '¿Ya lo pagaste o no lo querés más?'} Escribinos</a>
        </span>`);
      if (!aviso) return;
      aviso.querySelectorAll('[data-paga]').forEach(b =>
        b.addEventListener('click', () => pagarPendiente(debe[Number(b.dataset.paga)], wa)));
      const demas = aviso.querySelector('[data-demas]');
      if (demas) demas.addEventListener('click', () => comprarLoDemas(repetidos));
    }

    // "Comprar lo demás": saca del carrito lo que debe y paga el resto, como
    // si tocara Pagar (cuánto sale ya se lo decía el botón)
    function comprarLoDemas(repetidos) {
      if (yendoAPagar || pagandoConSaldo) return;
      for (let i = cart.length - 1; i >= 0; i--) if (repetidos.has(cart[i].fid)) removeFromCart(i);
      pintarResumen();
      const correo = document.querySelector('#crPaso3 .ck-correo');
      if (correo && !cart.some(i => productFlags(i).needsEmail)) correo.remove();
      decirEnPagar('En el carrito quedó solo lo demás.');
      payWithQR();
    }

    // Paga ESE pedido. Con "Mi saldo", acá mismo. Con QR o Binance, o si lleva
    // correo (se escribe en la página de pago), allá, como si el carrito fuera
    // ese pedido.
    async function pagarPendiente(d, wa) {
      if (yendoAPagar || pagandoConSaldo) return;
      const metodo = metodoActual();
      const items = (d.lineas || []).map(l => {
        const p = PRODUCTS.find(x => x.fid === l.producto_id);
        return p ? { ...p, qty: l.cantidad } : null;
      });
      if (metodo === 'saldo' && !items.some(i => i && productFlags(i).needsEmail)) {
        pagarConSaldoEnElCarrito(wa, { pedido: d });
        return;
      }
      ocuparPago('Un momento…');
      try {
        const { pa } = await modulosDeEntrega();
        const compra = await mirarCompra(window.tiagoUsuario, d.token);
        if (!faltaPagar(compra)) {
          soltarPago();
          decirEnPagar(yaNoEspera(d), { error: true });
          return;
        }
        // Con la fecha y el precio de hoy, y recordado en este navegador. Si no
        // se pudo (algo de ese pedido se agotó), se paga como estaba.
        const alDia = await ponerAlDia(pa, d, wa);
        irAPagar(items.length && items.every(Boolean) ? items : null,
          alDia && alDia.token === d.token ? alDia.total : compra.total, wa, { metodo, token: d.token });
      } catch (e) {
        console.error('Pagar el pedido que debe:', e);
        soltarPago();
        decirEnPagar('No pudimos conectar. Revisá tu internet y probá de nuevo.', { error: true });
      }
    }
    const yaNoEspera = d => `Tu pedido #${escaparHtml(d.numero)} ya no está esperando el pago.
      <a href="pagar-qr.html#t=${encodeURIComponent(d.token)}">Ver ese pedido</a>`;

    // Pone al día un pedido que ya tenía: nunca arma otro. Con el archivo de
    // antes, que no tiene retomarPedido, pidiéndolo de nuevo
    const ponerAlDia = (pa, d, wa) => (pa.retomarPedido ? pa.retomarPedido(d) : armarPedido(pa, d.lineas, wa));

    // Arma el pedido (o trae el que ya tenía, al día). crearCompra lo deja en
    // la dirección (#t=…), que sirve en la página de pago: acá no hace falta.
    async function armarPedido(pa, lineas, wa) {
      const yo = window.tiagoUsuario.datos();
      const pantalla = history.state;
      const numero = wa || yo.whatsappCompleto;
      const compra = await pa.crearCompra(lineas, {
        nombre: yo.usuario, whatsapp: numero, renovar: !!numero, conDeuda: true
      });
      try { history.replaceState(pantalla, '', location.pathname + location.search); } catch (e) { /* da igual */ }
      return compra;
    }

    // ===== PAGAR CON SALDO, EN EL CARRITO =====
    // Paga con la billetera (pagar_con_saldo: descuenta y entrega al
    // instante) y muestra los accesos acá mismo. Si algo falla, el carrito
    // queda como estaba y lo dice.
    //
    // UN SOLO PEDIDO Y UN SOLO COBRO (30/12/2026)
    //   Antes armaba siempre un pedido nuevo. El que entraba al QR, volvía y
    //   pagaba con su saldo dejaba dos: el pagado, y el del QR esperando que
    //   lo confirmen. Y si se cortaba internet justo al cobrar, tocar de
    //   nuevo cobraba otra vez. Ahora, en orden:
    //     1. Si un cobro quedó sin respuesta, se mira cómo terminó.
    //     2. Si este mismo carrito ya tiene un pedido sin pagar, se paga ese.
    //     3. Si no, se arma uno nuevo. Y si debe otro pedido con algo de esto,
    //        no se arma: se le dice cuál (avisarDeuda).
    //   Y si el pedido de antes se confirma JUSTO mientras toca Pagar, lo que
    //   ve quedó viejo: no se le cobra otra vez lo mismo (31/12/2026).
    //   Lo que no se pudo averiguar (sin internet) no se da por hecho: se
    //   avisa, y no se arma ni se cobra nada.

    // Los módulos de la entrega, con la misma dirección con la que los
    // cargan las páginas. Se traen recién al pagar.
    async function modulosDeEntrega() {
      const base = document.baseURI;
      const [pa, hi, ac] = await Promise.all([
        import(new URL('js/pedido-automatico.js', base).href),
        import(new URL('js/historial.js', base).href),
        import(new URL('js/accesos.js', base).href)
      ]);
      return { pa, hi, ac };
    }

    // El cobro que salió y todavía no contestó: { token, de, cuando }. Queda
    // guardado por si se corta internet, o cierra la página, justo ahí.
    const LLAVE_COBRO = 'tiago-saldo-en-camino';
    let cobroSinRespuesta = null;
    function anotarCobro(cobro) {
      cobroSinRespuesta = cobro;
      try {
        if (cobro) localStorage.setItem(LLAVE_COBRO, JSON.stringify(cobro));
        else localStorage.removeItem(LLAVE_COBRO);
      } catch (e) { /* sin almacenamiento: vale mientras siga en esta página */ }
    }
    function cobroPendiente(usuario) {
      let c = cobroSinRespuesta;
      if (!c) { try { c = JSON.parse(localStorage.getItem(LLAVE_COBRO) || 'null'); } catch (e) { /* nada */ } }
      return c && c.token && c.de === usuario && Date.now() - c.cuando < 864e5 ? c : null;
    }

    // Lo que contesta ver_mi_compra. Con tu.rpc y no con mirarPedido():
    // si no hay internet tira error, y no se confunde con "no existe".
    // Antes pregunta una vez más: un corte de un segundo no se le muestra.
    const mirarCompra    = (tu, token) => {
      const mirar = () => tu.rpc('ver_mi_compra', { p_token: token });
      return mirar().catch(() => new Promise(listo => setTimeout(listo, 1000)).then(mirar));
    };
    const lineasDe       = c => (c && c.lineas) || [];
    const sinPagar       = c => lineasDe(c).length > 0 && lineasDe(c).every(l => l.estado === 'esperando_pago');
    const faltaPagar     = c => lineasDe(c).some(l => l.estado === 'esperando_pago');
    const pagada         = c => lineasDe(c).length > 0 && lineasDe(c).every(l => ['entregado', 'sin_stock', 'pagado'].includes(l.estado));
    const pagadaConSaldo = c => pagada(c) && c.metodo === 'saldo';

    // ¿Un cobro anterior quedó sin respuesta? Si al final se cobró, muestra
    // "¡Pagado!" y devuelve true. callado: es de fondo, al llegar a "Pagar";
    // si mientras tanto tocó otra cosa, no se le cambia la pantalla.
    async function resolverCobro(tu, yo, { callado = false } = {}) {
      const cobro = cobroPendiente(yo.usuario);
      if (!cobro) return false;
      const { pa, hi, ac } = await modulosDeEntrega();
      const compra = await mirarCompra(tu, cobro.token);
      const cobrada = pagadaConSaldo(compra);
      if (cobrada) {
        await tu.refrescar().catch(() => {});
        if (callado && (pagandoConSaldo || pasoActual !== 3 || !ventanaAbierta() || !document.getElementById('crPaso3'))) return true;
        listoConSaldo({ token: cobro.token, compra, saldo: (tu.datos() || {}).saldo, pa, hi, ac, yaEstaba: true });
      }
      // Recién ahora, con la respuesta en la mano. Si mientras tanto salió
      // otro cobro, la anotación es de ese: no se toca.
      const ahora = cobroPendiente(yo.usuario);
      if (ahora && ahora.cuando === cobro.cuando) anotarCobro(null);
      return cobrada;
    }

    // El pedido que quizá ya pagó con el QR: tocó "Ya pagué" en esa página,
    // o quedó cinco minutos y pasó al chat (lo anota pagar-qr.html). Cuando
    // hay stock esa página no tiene "Ya pagué" (espera ahí su cuenta): por
    // eso, a los cinco minutos de armado, también se le pregunta.
    const LLAVE_YA_PAGUE = 'tiago-ya-pague';
    function quizaPagado({ token, cuando }) {
      if (cuando && Date.now() - cuando > 5 * 60e3) return true;
      try { return localStorage.getItem(LLAVE_YA_PAGUE) === token; } catch (e) { return false; }
    }

    // ese:    pagar ESE pedido (lo eligió en la pregunta de abajo)
    // otro:   ya pagó uno igual, y quiere otro
    // pedido: pagar uno que debía (avisarDeuda), no lo que hay en el carrito
    let pagandoConSaldo = false;
    async function pagarConSaldoEnElCarrito(wa, { ese = null, otro = false, pedido = null } = {}) {
      if (pagandoConSaldo || yendoAPagar) return;
      const tu = window.tiagoUsuario;
      const yo = tu && tu.datos();
      if (!yo) return;
      const btn = document.getElementById('cartPagarQR');
      const aviso = document.getElementById('crAvisoPagar');
      const texto = document.getElementById('crPagarTexto');
      const soltar = () => { pagandoConSaldo = false; soltarPago(); };
      const linkAl = (t, dice) => ` <a href="pagar-qr.html#t=${encodeURIComponent(t)}">${dice}</a>`;
      const pagarloConQr = t => ` <a href="pagar-qr.html?metodo=qr#t=${encodeURIComponent(t)}">Pagar ese pedido con QR</a>`;
      const fallo = (msj, link = '') => {
        soltar();
        if (aviso) {
          aviso.classList.add('error');
          aviso.innerHTML = escaparHtml(msj) + link;
        }
      };
      const preguntar = (html, t) => {
        soltar();
        if (!aviso) return;
        aviso.classList.remove('error');
        aviso.innerHTML = html;
        aviso.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
          pagarConSaldoEnElCarrito(wa, b.dataset.que === 'ese' ? { ese: t, pedido } : { otro: true });
        }));
      };
      // Tiene un pedido igual y quizá ya lo pagó con el QR: no se le cobra
      // con su saldo sin preguntarle. cuesta: si no es lo que está viendo.
      const hayUnoIgual = (numero, t, cuesta = 0) => {
        try { localStorage.setItem(LLAVE_YA_PAGUE, t); } catch (e) { /* da igual */ }
        preguntar(`Ya tenés el pedido #${escaparHtml(numero)}, igual a este. Si ya lo pagaste, en un rato te lo confirmamos, y después podés pedir otro.
          <span class="cr-opciones">${linkAl(t, 'Ver ese pedido')}
            <button type="button" data-que="ese">No lo pagué: ${cuesta ? `pagar ${textoBs(cuesta)} con` : 'usar'} mi saldo</button></span>`, t);
      };
      // Lo que hay en el carrito quedó de una compra que ya pagó con el QR
      const yaEstaPagado = (numero, t) => preguntar(`Este carrito ya está pagado: es tu pedido #${escaparHtml(numero)}.
          <span class="cr-opciones">${linkAl(t, 'Ver ese pedido')}
            <button type="button" data-que="otro">Quiero otro igual</button></span>`, t);
      // Subió el precio con la página abierta: no se le cobra más de lo que
      // está viendo sin decírselo
      const subioElPrecio = (cuesta, t) => {
        preguntar(`El precio cambió: ahora son <b>${textoBs(cuesta)}</b>.
          <span class="cr-opciones"><button type="button" data-que="ese">Pagar ${textoBs(cuesta)} con mi saldo</button></span>`, t);
      };

      pagandoConSaldo = true;
      if (btn) btn.disabled = true;
      if (texto) texto.textContent = 'Pagando con tu saldo…';
      if (aviso) {
        aviso.classList.remove('error');
        aviso.textContent = pedido ? `Un momento: estamos pagando tu pedido #${pedido.numero}.`
          : 'Un momento: estamos armando y pagando tu pedido.';
      }

      try {
        const { pa, hi, ac } = await modulosDeEntrega();

        const lineas = pa.lineasEntregables(cart.map(i => ({ fid: i.fid, qty: i.qty })));
        if (!lineas) return fallo('Uno de los productos no se puede pagar con saldo: pagalo con QR.');

        // 1. Un cobro anterior que no llegó a contestar
        if (await resolverCobro(tu, yo)) return;

        // Lo que está por pagar ya no está en el carrito: con esta pantalla
        // abierta se confirmó el pedido de antes y lo pagado salió solo
        // (js/pedido-pendiente.js), o lo sacó en otra pestaña
        const yaSalio = () => !!pa.sigueEnElCarrito && !pa.sigueEnElCarrito(lineas);

        // 2. Este mismo carrito, ya armado y sin pagar. Se paga ese si
        // cuesta lo mismo que está viendo, o menos.
        const total = pedido ? pedido.total : cuentasDelCarrito().total;
        const alcanza = cuesta => Number(cuesta) <= Number(total) + 0.009;
        let token = ese;
        const antes = pa.compraRecordada();
        if (!token && !otro && !pedido
            && antes && antes.huella === pa.huellaDeCarrito(lineas) && (!antes.de || antes.de === yo.usuario)) {
          const c = await mirarCompra(tu, antes.token);
          if (sinPagar(c) && alcanza(c.total)) {
            if (quizaPagado(antes)) return hayUnoIgual(c.numero, antes.token);
            token = antes.token;
          } else if (pagada(c) && (antes.limpio ? yaSalio() : !(pa.tocoElCarrito && pa.tocoElCarrito(antes.cuando)))) {
            // Es el carrito que quedó de esa compra: no lo volvió a agregar, o
            // lo pagado ya salió de lo guardado y acá se sigue viendo
            return yaEstaPagado(c.numero, antes.token);
          }
        }

        // 3. Uno nuevo, o el que la base dice que ya tenía
        if (!token && pedido) {
          const c = await mirarCompra(tu, pedido.token);
          if (!faltaPagar(c)) return fallo('', yaNoEspera(pedido));
          const alDia = await ponerAlDia(pa, pedido, wa);
          const cuesta = alDia && alDia.token === pedido.token ? alDia.total
            : lineasDe(c).reduce((s, l) => s + (l.estado === 'esperando_pago' ? Number(l.precio) || 0 : 0), 0);
          if (!alcanza(cuesta)) return subioElPrecio(cuesta, pedido.token);
          token = pedido.token;
        }
        // Había otra cosa además de lo que ya pagó: se le muestra cómo quedó
        const quedoViejo = () => {
          if (ese || otro || pedido || !yaSalio()) return false;
          soltar();
          carritoAlDia();
          return true;
        };
        if (!token) {
          if (quedoViejo()) return;
          const compra = await armarPedido(pa, lineas, wa);
          if (!compra) return fallo('No pudimos armar el pedido. Probá de nuevo en un momento.');
          if (compra.debe) { soltar(); return avisarDeuda(compra, wa); }
          // Ya tenía uno igual, y no es el que acaba de armar acá: lo hizo en
          // otro celular, o hace días, y pudo haberlo pagado con el QR
          const recien = antes && antes.token === compra.token && !quizaPagado(antes);
          if (compra.repetida && !recien) {
            return hayUnoIgual(compra.numero, compra.token, alcanza(compra.total) ? 0 : compra.total);
          }
          if (!alcanza(compra.total)) return subioElPrecio(compra.total, compra.token);
          token = compra.token;
        }

        // 4. Cobrarlo
        if (quedoViejo()) return;
        anotarPaso('qr');
        anotarCobro({ token, de: yo.usuario, cuando: Date.now() });
        const r = await tu.rpc('pagar_con_saldo', { p_sesion: tu.sesion(), p_token: token });
        if (r && r.ok) {
          listoConSaldo({ token, compra: await pa.mirarPedido(token, 2), saldo: r.saldo, sinStock: r.sin_stock, pa, hi, ac, deAntes: !!pedido });
          anotarCobro(null);                 // recién con el carrito ya vacío
          return;
        }

        anotarCobro(null);                   // contestó que no: no se cobró nada
        if (r && r.error === 'sesion') {
          tu.salir();
          return fallo('Tu sesión venció: entrá de nuevo a tu perfil.', pagarloConQr(token));
        }
        if (r && r.error === 'saldo') {
          await tu.refrescar().catch(() => {});
          return fallo(`Te faltan ${textoBs(r.falta)} de saldo.`, pagarloConQr(token));
        }
        // "Ya no está esperando el pago": se pagó recién, en otra pestaña
        const c = await mirarCompra(tu, token);
        if (!pagadaConSaldo(c)) {
          return fallo((r && r.error) || 'No se pudo pagar con tu saldo.', linkAl(token, 'Ver ese pedido'));
        }
        await tu.refrescar().catch(() => {});
        listoConSaldo({ token, compra: c, saldo: (tu.datos() || {}).saldo, pa, hi, ac, yaEstaba: true });
      } catch (e) {
        console.error('Pagar con saldo:', e);
        fallo(cobroPendiente(yo.usuario)
          ? 'Se cortó la conexión justo al pagar. Tocá de nuevo: si ya se cobró, no se cobra otra vez.'
          : 'No pudimos conectar. Revisá tu internet y probá de nuevo.');
      }
    }

    // Pagado: se vacía el carrito, queda en su historial y se muestran los
    // accesos. yaEstaba: se había cobrado en un intento de antes; si después
    // sumó otra cosa al carrito, eso se queda. deAntes: pagó un pedido que
    // debía, y lo demás del carrito también se queda.
    function listoConSaldo({ token, compra, saldo, sinStock, pa, hi, ac, yaEstaba = false, deAntes = false }) {
      if (compra) hi.guardarCompra(token, compra);
      if (pa.anotarLimpio) pa.anotarLimpio(token);      // lo pagado sale del carrito acá abajo
      const pagadas = {};
      lineasDe(compra).forEach(l => { pagadas[l.producto_id] = (pagadas[l.producto_id] || 0) + 1; });
      cart = yaEstaba || deAntes ? cart.map(i => ({ ...i, qty: i.qty - (pagadas[i.fid] || 0) })).filter(i => i.qty > 0) : [];
      guardarCarrito();
      updateCartCount();
      usarSaldo = false;
      pagandoConSaldo = false;
      // "Tenés un pedido esperando el pago" (js/pedido-pendiente.js), si era este
      const cartel = document.querySelector(`.pendiente-aviso a[href$="#t=${token}"]`);
      if (cartel) {
        cartel.closest('.pendiente-aviso').remove();
        document.body.classList.remove('con-pendiente');
      }
      if (!yaEstaba) window.tiagoUsuario.refrescar().catch(() => {});
      mostrarPagadoConSaldo({ token, compra, saldo, sinStock, ac, yaEstaba });
    }

    // La pantalla de "¡Pagado!", en la misma ventana del carrito
    function mostrarPagadoConSaldo({ token, compra, saldo, sinStock, ac, yaEstaba }) {
      // Los estilos de "Tus accesos" (los mismos de la página de pago)
      if (!document.querySelector('link[href*="css/accesos.css"]')) {
        const l = document.createElement('link');
        l.rel = 'stylesheet';
        const v = (document.querySelector('link[href*="css/tienda.css"]')?.getAttribute('href') || '').split('?')[1];
        l.href = 'css/accesos.css' + (v ? '?' + v : '');
        document.head.appendChild(l);
      }
      const lineas = (compra && compra.lineas) || [];
      const entregadas = lineas.filter(l => l.estado === 'entregado').length;
      const faltan = Number(sinStock) || Math.max(0, lineas.length - entregadas);
      const accesos = ac && compra ? ac.htmlDeAccesos(lineas) : '';
      const cuerpo = document.getElementById('10');
      cuerpo.innerHTML = `
        <div class="ck-cab">
          <h3>Pago listo</h3>
          <button class="ck-cerrar" onclick="closeModal()" aria-label="Cerrar">✕</button>
        </div>
        <div class="cr-listo">
          <div class="cr-listo-sello" aria-hidden="true">${icono('check')}</div>
          <b class="cr-listo-tit">¡Pagado con tu saldo!</b>
          <p class="cr-listo-txt">${[compra ? `Pedido #${escaparHtml(compra.numero)}` : '', saldo === undefined ? '' : `te quedan <b>${textoBs(saldo)}</b> de saldo`].filter(Boolean).join(' · ')}.</p>
          ${yaEstaba || cart.length ? `<p class="cr-listo-txt">${[yaEstaba ? 'El pago anterior sí había salido: no te cobramos de nuevo.' : '', cart.length ? 'Lo demás sigue en tu carrito.' : ''].filter(Boolean).join(' ')}</p>` : ''}
          ${faltan ? `<p class="cr-listo-aviso">${faltan === 1 ? 'Uno de los productos se agotó justo ahora' : `${faltan} productos se agotaron justo ahora`}: te ${faltan === 1 ? 'lo' : 'los'} mandamos por WhatsApp en un rato.</p>` : ''}
          ${accesos ? `<div class="cr-listo-accesos" id="crAccesos">${accesos}</div>` : ''}
          <div class="cr-listo-botones">
            <a class="ck-pagar" href="mis-compras.html#pedido=${encodeURIComponent(token)}">Ver en Mis compras</a>
            ${cart.length ? '<button type="button" class="cr-atras" onclick="openCart()">Seguir con lo demás</button>'
              : '<button type="button" class="cr-atras" onclick="closeModal(null, goHome)">Seguir comprando</button>'}
          </div>
        </div>`;
      if (accesos && ac) ac.activarAccesos(document.getElementById('crAccesos'));
      const hoja = document.getElementById('9');
      if (hoja) hoja.scrollTop = 0;
    }

    // Init
    renderProducts();

    // ===== FOTOS DEL CARRUSEL =====
    // Cada banner muestra la misma imagen que la tarjeta de su plataforma
    // (data-plataforma) o de su juego (data-juego). Corre cada vez que
    // llega el catálogo, así que cambiar la foto desde /admin cambia
    // también el banner, sin tocar este archivo.
    function ponerFotoBanner(slide, url) {
      const img = slide.querySelector('.hero-slide-img');
      if (!img || !url) return;
      // Un cuadrado de unos 190 px: casi siempre alcanza la chica (fotos.js)
      const grande = url;
      url = fotoChica(url, img.clientWidth || 190);
      if (url !== grande) img.dataset.grande = grande; else delete img.dataset.grande;
      // La que vino escrita en el HTML queda de reserva: si la foto de la
      // plataforma no carga, el banner no se queda con un cuadro roto.
      if (!img.dataset.reserva) img.dataset.reserva = img.getAttribute('src') || img.dataset.src;
      img.onerror = () => { img.onerror = null; img.src = img.dataset.reserva; };
      // Todavía no le tocó salir: se cambia la que va a pedir, sin bajarla.
      if ('src' in img.dataset) { img.dataset.src = url; return; }
      if (img.src !== new URL(url, location.href).href) img.src = url;
    }

    // "Spotify" tiene que dar la tarjeta Spotify Premium y no un combo que
    // lo nombra de pasada: gana el nombre igual, después el que empieza
    // así, y recién después cualquiera que lo contenga. A igual puntaje,
    // la que tiene planes disponibles.
    function plataformaPorNombre(grupos, buscada) {
      const b = sinTildes(buscada);
      let mejor = null, mejorPts = 0;
      for (const g of grupos) {
        const n = sinTildes(g.nombre);
        const pts = n === b ? 3 : n.startsWith(b) ? 2 : empiezaCon(g.nombre, buscada) ? 1 : 0;
        if (pts === 0) continue;
        const total = pts + (g.agotada ? 0 : 0.5);
        if (total > mejorPts) { mejor = g; mejorPts = total; }
      }
      return mejor;
    }

    // La foto de una plataforma: la misma que muestra su tarjeta.
    function fotoDePlataforma(grupos, buscada) {
      const g = plataformaPorNombre(grupos, buscada);
      if (!g) return null;
      const p = g.base;
      return getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
    }

    function actualizarCarrusel(grupos) {
      document.querySelectorAll('#heroTrack .hero-slide[data-plataforma]').forEach(slide => {
        ponerFotoBanner(slide, fotoDePlataforma(grupos, slide.dataset.plataforma));
      });
    }

    // ===== OFERTAS =====
    // La fila de arriba muestra las plataformas que tienen algún plan con
    // descuento: una oferta puesta a mano en el panel o la rebaja
    // automática del stock (las dos llegan como `descuento` desde
    // js/tienda-catalogo.js). De cada plataforma sale su plan más
    // rebajado, y van primero las que más descuento tienen. Tocar una
    // abre sus planes, con el precio de antes tachado.
    let OFERTAS = [];
    let firmaOfertas = null;

    function ofertasDe(grupos) {
      return grupos.map(g => {
        const rebajados = g.planes.filter(p => !p.soldOut && p.price > 0 && p.descuento > 0);
        if (!rebajados.length) return null;
        // El más rebajado; si empatan, el más barato
        const plan = rebajados.reduce((a, b) =>
          b.descuento > a.descuento || (b.descuento === a.descuento && b.price < a.price) ? b : a);
        return { g, plan };
      }).filter(Boolean)
        .sort((a, b) => b.plan.descuento - a.plan.descuento);
    }

    const conEspacio = precio => String(precio).replace(/(Bs|USDT)$/, ' $1');

    function tarjetaOferta({ g, plan }) {
      const [c1, c2] = String(g.base.imgColor || '').split(',').map(s => s.trim());
      const p = g.base;
      // Absoluta: una ruta relativa dentro de una variable CSS se
      // resolvería contra css/tienda.css y no contra la página.
      const entera = u => new URL(u, location.href).href.replace(/"/g, '%22');
      const grande = getImageUrl(p.name, p.cat, p.imgColor, p.imagenUrl);
      const foto = entera(fotoChica(grande, 200));
      const precio = conEspacio(formatoBs(plan.price));
      const antes  = plan.precioAntes ? conEspacio(antesTxt(plan)) : '';
      return `
        <button type="button" class="oferta-card" data-clave="${escaparHtml(g.clave)}" data-plan="${plan.id}"
                data-foto="${escaparHtml(foto)}" data-grande="${escaparHtml(entera(grande))}"
                style="--c1:${escaparHtml(c1 || '#333')}; --c2:${escaparHtml(c2 || c1 || '#666')}"
                aria-label="${escaparHtml(`${g.nombre}: ${precio}${antes ? `, antes ${antes}` : ''}`)}">
          <span class="oferta-nombre">${escaparHtml(g.nombre)}</span>
          <span class="oferta-desc">-${plan.descuento}%</span>
          <span class="oferta-precio"><b>${precio}</b>${antes ? `<s>${antes}</s>` : ''}</span>
        </button>`;
    }

    function pintarOfertas(grupos) {
      const seccion = document.getElementById('ofertas');
      const fila = document.getElementById('ofertasFila');
      if (!seccion || !fila) return;

      OFERTAS = ofertasDe(grupos);
      seccion.hidden = OFERTAS.length === 0;
      const enMenu = document.getElementById('navOfertas');
      if (enMenu) enMenu.hidden = OFERTAS.length === 0;

      // El catálogo llega varias veces (el stock y las rebajas vienen
      // aparte, y cada cambio en vivo lo vuelve a mandar). Si las ofertas
      // son las mismas no se redibuja, así la fila no vuelve al principio.
      const firma = OFERTAS.map(({ g, plan }) =>
        [g.clave, g.base.imagenUrl, plan.id, plan.price, plan.descuento].join('|')).join('\n');
      if (firma === firmaOfertas) return;
      firmaOfertas = firma;

      fila.innerHTML = OFERTAS.map(tarjetaOferta).join('');
      vigilarFilaOfertas(fila);
      prepararGiro(fila);
    }

    // Tocar una oferta abre la ficha del plan en oferta. Si la tienda está
    // filtrada y esa plataforma no se ve, se sueltan los filtros primero:
    // la ficha y el carrito la buscan entre las que se ven.
    document.addEventListener('click', function (e) {
      const card = e.target.closest('.oferta-card[data-clave]');
      if (!card) return;
      const clave = card.dataset.clave;
      if (!PLATAFORMAS_VISIBLES.some(g => g.clave === clave)) soltarFiltros();
      const plan = Number(card.dataset.plan);
      if (PRODUCTS.some(p => p.id === plan)) abrirFicha(plan);
      else abrirPlataforma(clave);
    });

    // ---------- La fila gira sola, sin parar ----------
    // Cada 3,5 segundos avanza una tarjeta, siempre, y da la vuelta sin
    // fin: las tarjetas van dos veces seguidas y, al llegar a la copia de
    // la primera, se salta sin animación a la original, que se ve igual.
    // No se frena con el mouse encima ni después de tocarla: solo espera
    // mientras el cliente la tiene apretada (arrastrándola con el dedo o
    // el mouse) y sigue enseguida al soltarla. Tampoco gira donde no se
    // ve: con la pestaña oculta, fuera de la pantalla o detrás de la
    // ventana de planes, ni para quien pidió menos movimiento en su
    // sistema. Si todas entran a lo ancho, no hace falta que gire.
    const GIRO_MS = 3500;
    const SOLTAR_MS = 1500;      // lo que espera después de soltarla
    let giroReloj = 0;
    let giroQuietoHasta = 0;
    let giroApretada = false;
    let anchoJuego = 0;          // lo que miden las originales, hasta la primera copia

    const menosMovimiento = () =>
      !!window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

    function prepararGiro(fila) {
      clearInterval(giroReloj);
      giroReloj = 0;
      anchoJuego = 0;
      fila.querySelectorAll('.oferta-card--copia').forEach(c => c.remove());
      fila.scrollLeft = 0;

      const originales = [...fila.children];
      const sobra = fila.scrollWidth > fila.clientWidth + 1;
      if (originales.length > 1 && sobra && !menosMovimiento()) {
        originales.forEach(t => {
          const copia = t.cloneNode(true);
          copia.classList.add('oferta-card--copia');
          copia.setAttribute('aria-hidden', 'true');
          copia.tabIndex = -1;
          fila.appendChild(copia);
        });
        anchoJuego = fila.children[originales.length].offsetLeft - originales[0].offsetLeft;
        giroReloj = setInterval(() => girarOfertas(fila), GIRO_MS);
      }
      fotosDeOfertas(fila);
    }

    function girarOfertas(fila) {
      if (document.hidden || giroApretada || Date.now() < giroQuietoHasta || ventanaAbierta()) return;
      const r = fila.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight) return;

      const paso = fila.children[1].offsetLeft - fila.children[0].offsetLeft;
      // js/barra-vidrio.js no muestra la barra por esto: nadie la está usando
      fila.classList.add('girando');
      if (fila.scrollLeft >= anchoJuego - 1) fila.scrollLeft -= anchoJuego;
      fila.scrollBy({ left: paso, behavior: 'smooth' });
      clearTimeout(fila._finGiro);
      fila._finGiro = setTimeout(() => fila.classList.remove('girando'), 1000);
    }

    // Una sola vez: la fila es siempre la misma, solo cambia lo de adentro
    function vigilarFilaOfertas(fila) {
      if (fila.dataset.vigilada) return;
      fila.dataset.vigilada = '1';
      // Con el dedo el navegador corta el pointer apenas empieza a
      // deslizar (pointercancel), así que el "soltó" del dedo es touchend
      const apretar = () => { giroApretada = true; };
      const soltar = () => {
        if (!giroApretada) return;
        giroApretada = false;
        giroQuietoHasta = Date.now() + SOLTAR_MS;
      };
      fila.addEventListener('pointerdown', apretar, { passive: true });
      fila.addEventListener('touchstart', apretar, { passive: true });
      ['pointerup', 'touchend', 'touchcancel'].forEach(ev =>
        window.addEventListener(ev, soltar, { passive: true }));
      // Soltó el mouse fuera de la ventana: que no quede trabada
      window.addEventListener('pointercancel', e => { if (e.pointerType === 'mouse') soltar(); });
      window.addEventListener('blur', soltar);

      // Al girar el celular o cambiar el ancho de la ventana puede que
      // ahora entren todas, o que ya no: se vuelve a armar.
      let reloj = 0, ancho = window.innerWidth;
      window.addEventListener('resize', () => {
        if (window.innerWidth === ancho) return;   // el celular escondiendo su barra
        ancho = window.innerWidth;
        clearTimeout(reloj);
        reloj = setTimeout(() => prepararGiro(fila), 250);
      });
    }

    // Las fotos se piden recién cuando la tarjeta está por verse, y no
    // todas juntas al abrir la tienda. Hasta entonces se ve el color.
    let fotosObservador = null;
    function fotosDeOfertas(fila) {
      const tarjetas = fila.querySelectorAll('.oferta-card[data-foto]');
      const poner = card => {
        const { foto, grande } = card.dataset;
        const mostrar = u => card.style.setProperty('--foto', `url("${u}")`);
        mostrar(foto);
        // Un fondo no avisa si no carga: se prueba aparte (el navegador la
        // baja una sola vez) y, si la chica no está, va la grande
        if (grande && grande !== foto) {
          const prueba = new Image();
          prueba.onerror = () => mostrar(grande);
          prueba.src = foto;
        }
        card.removeAttribute('data-foto');
      };
      if (!('IntersectionObserver' in window)) { tarjetas.forEach(poner); return; }
      if (fotosObservador) fotosObservador.disconnect();
      fotosObservador = new IntersectionObserver(entradas => {
        entradas.forEach(en => {
          if (!en.isIntersecting) return;
          poner(en.target);
          fotosObservador.unobserve(en.target);
        });
      }, { root: fila, rootMargin: '0px 420px' });
      tarjetas.forEach(t => fotosObservador.observe(t));
    }

    // Corre cada vez que llega el catálogo (también en tiempo real).
    function actualizarFotosDePlataforma() {
      const grupos = agruparEnPlataformas(PRODUCTS);
      actualizarCarrusel(grupos);
      pintarOfertas(grupos);
    }

    // Los juegos no son parte del catálogo: los manda aparte
    // js/tienda-catalogo.js, solo para los banners de recargas.
    let juegosCarrusel = [];
    window.__aplicarJuegosCarrusel = function (juegos) {
      juegosCarrusel = juegos || [];
      document.querySelectorAll('#heroTrack .hero-slide[data-juego]').forEach(slide => {
        const buscado = sinTildes(slide.dataset.juego);
        const j = juegos.find(x => sinTildes(x.nombre) === buscado);
        if (j && j.logo) ponerFotoBanner(slide, imgOptimizada(j.logo));
      });
    };

    // ===== BANNERS DESDE EL PANEL (Mi tienda → Banners del inicio) =====
    // Sin banners guardados quedan los escritos en index.html. Con banners,
    // se arman acá con los datos del panel: la foto sale igual que siempre
    // de la plataforma o del juego que nombra cada uno.
    const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
    function oscuro(hex, f) {
      const n = parseInt(String(hex).slice(1), 16);
      if (!Number.isFinite(n)) return '#1a0033';
      const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map(v => Math.round(v * f));
      return `rgb(${c.join(',')})`;
    }
    const escB = t => String(t ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    function htmlDeBanners(lista) {
      return lista.map((b, i) => {
        const color = /^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#4a0080';
        const dato = b.tipo === 'juego' ? `data-juego="${escB(b.nombre)}"` : `data-plataforma="${escB(b.nombre)}"`;
        const img = i === 0
          ? `<img src="${PIXEL}" alt="${escB(b.nombre)}" class="hero-slide-img" fetchpriority="high">`
          : `<img data-src="${PIXEL}" alt="${escB(b.nombre)}" class="hero-slide-img" decoding="async">`;
        const boton = b.tipo === 'juego'
          ? `<a href="recarga-juegos.html" class="hero-cta">${escB(b.boton || 'Recargar ahora')} →</a>`
          : `<a href="#" class="hero-cta" data-buscar="${escB(b.buscar || b.nombre)}">${escB(b.boton || 'Ver más')} →</a>`;
        return `
      <div class="hero-slide" ${dato} style="--bg: linear-gradient(135deg, ${color} 0%, ${oscuro(color, .35)} 60%, #0d0d0d 100%);">
        ${img}
        <div class="hero-slide-info">
          ${b.etiqueta ? `<span class="hero-tag${b.destacada ? ' hero-tag--new' : ''}">${escB(b.etiqueta)}</span>` : ''}
          <div class="hero-title">${escB(b.titulo || b.nombre)}${b.titulo2 ? ` <span>${escB(b.titulo2)}</span>` : ''}</div>
          ${b.texto ? `<div class="hero-sub">${escB(b.texto)}</div>` : ''}
          ${boton}
        </div>
      </div>`;
      }).join('');
    }
    // Los banners del panel, si hay; null = los de index.html
    function bannersDelPanel() {
      const l = window.tiagoConfig && window.tiagoConfig.banners;
      return Array.isArray(l) ? l.filter(b => b && b.activo !== false && b.nombre) : null;
    }

    // ===== HERO CAROUSEL =====
    (function() {
      const track = document.getElementById('heroTrack');
      const dotsWrap = document.getElementById('heroDots');
      const carousel = document.getElementById('heroCarousel');
      if (!track || !dotsWrap || !carousel) return;
      const slides = track.children;
      let total = slides.length;
      let current = 0;
      let timer = null;
      const INTERVAL = 5000;

      // "Ver más" de los banners del panel: busca esa plataforma
      track.addEventListener('click', e => {
        const a = e.target.closest('[data-buscar]');
        if (!a) return;
        e.preventDefault();
        const buscador = document.getElementById('2');
        if (buscador) { buscador.value = a.dataset.buscar; filterProducts(); }
      });

      // Los puntitos de abajo, uno por banner
      function armarPuntos() {
        dotsWrap.innerHTML = '';
        total = slides.length;
        for (let i = 0; i < total; i++) {
          const dot = document.createElement('button');
          dot.className = 'hero-dot' + (i === current ? ' active' : '');
          dot.setAttribute('aria-label', 'Ir al slide ' + (i + 1));
          dot.addEventListener('click', () => goTo(i));
          dotsWrap.appendChild(dot);
        }
        // Sin banners no hay carrusel; con uno solo, sin puntitos
        carousel.style.display = total ? '' : 'none';
        dotsWrap.style.display = total > 1 ? '' : 'none';
      }

      // Pone los banners del panel (si hay) y deja todo listo de nuevo
      function ponerBannersDelPanel() {
        const lista = bannersDelPanel();
        if (!lista) return false;
        track.innerHTML = htmlDeBanners(lista);
        current = 0;
        track.style.transform = '';
        armarPuntos();
        // Las fotos: las de su plataforma o su juego
        try { actualizarCarrusel(agruparEnPlataformas(PRODUCTS)); } catch (e) { /* llega con el catálogo */ }
        if (juegosCarrusel.length) window.__aplicarJuegosCarrusel(juegosCarrusel);
        return true;
      }
      ponerBannersDelPanel();
      armarPuntos();
      // Cambiaste los banners en el panel mientras la página estaba abierta
      document.addEventListener('config-tienda', () => {
        if (ponerBannersDelPanel()) { precargar(0); restart(); }
      });

      // Carga diferida de las diapositivas.
      // Solo la primera trae src en el HTML; las demás traen data-src y se
      // piden recién cuando les toca salir. Antes el navegador bajaba las 6
      // imágenes de una (1,6 MB) aunque el cliente solo viera la primera.
      // No sirve loading="lazy": las diapositivas están una al lado de la
      // otra dentro del overflow:hidden, así que Chrome las considera "casi
      // visibles" y las baja igual.
      function cargarSlide(i) {
        const img = slides[i] && slides[i].querySelector('img[data-src]');
        if (!img) return;
        img.src = img.dataset.src;
        img.removeAttribute('data-src');
      }
      // La actual y la siguiente: siempre hay 5 segundos de ventaja antes
      // de que la diapositiva entre en pantalla, así nunca se ve vacía.
      function precargar(i) { cargarSlide(i); cargarSlide((i + 1) % total); }

      function goTo(idx) {
        if (!total) return;
        current = (idx + total) % total;
        precargar(current);
        track.style.transform = `translateX(-${current * 100}%)`;
        Array.from(dotsWrap.children).forEach((d, i) => {
          d.classList.toggle('active', i === current);
        });
        restart();
      }

      window.heroMove = function(dir) { goTo(current + dir); };

      function start() { timer = setInterval(() => goTo(current + 1), INTERVAL); }
      function stop() { if (timer) { clearInterval(timer); timer = null; } }
      function restart() { stop(); start(); }

      // Pause on hover (desktop)
      carousel.addEventListener('mouseenter', stop);
      carousel.addEventListener('mouseleave', start);

      // Touch swipe
      let startX = 0, deltaX = 0, dragging = false;
      carousel.addEventListener('touchstart', e => {
        startX = e.touches[0].clientX; deltaX = 0; dragging = true; stop();
      }, { passive: true });
      carousel.addEventListener('touchmove', e => {
        if (!dragging) return;
        deltaX = e.touches[0].clientX - startX;
      }, { passive: true });
      carousel.addEventListener('touchend', () => {
        if (!dragging) return;
        dragging = false;
        if (Math.abs(deltaX) > 40) goTo(current + (deltaX < 0 ? 1 : -1));
        else start();
      });

      // La segunda diapositiva espera a que la página termine de cargar:
      // así no le compite el ancho de banda ni al catálogo ni a la imagen
      // que el cliente sí está mirando.
      if (document.readyState === 'complete') precargar(0);
      else window.addEventListener('load', () => precargar(0), { once: true });

      start();
    })();

    // ==========================================================
    // CUANDO SE ACTUALIZA SOLA, QUE NO SE NOTE (js/al-dia.js)
    // ==========================================================
    // La pestaña que quedó abierta se recarga para traer lo nuevo y vuelve
    // a donde estaba: la misma página, categoría, búsqueda, filtro y orden,
    // y a la misma altura. La ventana abierta (un plan, el carrito) la
    // repone restaurarPantalla, que sigue al historial; de acá sale cuántos
    // quería llevar. Va antes de dibujar el catálogo. Si el cliente recarga
    // a mano, empieza de cero como siempre.
    const LLAVE_VISTA = 'tiago-vista';
    document.addEventListener('al-dia-antes', () => {
      try {
        sessionStorage.setItem(LLAVE_VISTA, JSON.stringify({
          t: Date.now(), cat: currentCat, sub: currentSub, formato: currentFormato, busca: currentSearch,
          orden: document.getElementById('4').value, pagina: currentPage, y: Math.round(window.scrollY),
          ficha: fichaId, cantidad: fichaCantidad, vino: fichaDesde
        }));
      } catch (e) { /* sin almacenamiento: arranca desde el principio */ }
    });

    let alturaDeAntes = 0;
    (function volverDondeEstaba() {
      try {
        const v = JSON.parse(sessionStorage.getItem(LLAVE_VISTA) || 'null');
        sessionStorage.removeItem(LLAVE_VISTA);
        if (!v || !(Date.now() - v.t < 60000)) return;
        currentCat     = String(v.cat || 'all');
        currentSub     = String(v.sub || 'all');
        currentFormato = ETIQUETAS_FORMATO[v.formato] ? v.formato : 'all';
        currentSearch  = String(v.busca || '');
        currentPage    = Math.max(1, Number(v.pagina) || 1);
        alturaDeAntes  = Math.max(0, Number(v.y) || 0);
        fichaId        = v.ficha ?? null;
        fichaCantidad  = Math.max(1, Number(v.cantidad) || 1);
        fichaDesde     = v.vino ?? null;
        document.getElementById('2').value = currentSearch;
        const orden = document.getElementById('4');
        if ([...orden.options].some(o => o.value === v.orden)) orden.value = v.orden;
        pintarFormato();
      } catch (e) { /* nada guardado: desde el principio */ }
    })();
    // Con las tarjetas ya dibujadas. El que ya deslizó se queda donde está.
    function volverALaAltura() {
      const y = alturaDeAntes;
      alturaDeAntes = 0;
      if (y && window.scrollY < 10) window.scrollTo(0, y);
    }

    // ==========================================================
    // EL ÚLTIMO CATÁLOGO, AL INSTANTE
    // ==========================================================
    // js/tienda-catalogo.js guarda en este navegador cada catálogo que
    // llega de Supabase. Al volver a la tienda se dibuja ese enseguida, sin
    // los cuadros grises de "cargando", y cuando llega el de ahora (uno o
    // dos segundos después) se repinta solo. Si tiene más de 3 días no se
    // usa: espera al nuevo, como antes. Va al final del archivo porque usa
    // todo lo de arriba.
    (function catalogoGuardado() {
      if (catalogoCargado) return;
      try {
        const g = JSON.parse(localStorage.getItem('tiago-catalogo') || 'null');
        if (!g || !Array.isArray(g.productos) || !g.productos.length) return;
        if (!(Date.now() - g.t < 3 * 24 * 60 * 60 * 1000)) return;
        window.__aplicarCatalogo(g.productos, { guardado: true });
      } catch (e) { /* nada guardado o dañado: espera al de Supabase */ }
    })();
