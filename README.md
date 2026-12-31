# Tiago Store

Tienda de cuentas de streaming, apps premium, herramientas de IA y recargas
de juegos, en Bolivia. Precios en bolivianos, pago por QR y entrega
automática de la cuenta en la misma página.

**En vivo:** <https://santiago1338.github.io/Agente_01/>

---

## Cómo está hecha

Páginas HTML sueltas, sin framework ni compilación: lo que está en el
repositorio es exactamente lo que sirve el navegador. Los datos salen de
**Supabase** (Postgres + Auth + Storage), y GitHub Pages sirve los archivos.

No hay servidor propio. Todo lo que necesita privilegios —cobrar, entregar
una cuenta, avisar por Telegram— vive adentro de la base como funciones, y
las políticas de la base son las que deciden quién puede qué.

---

## Levantarla en tu máquina

```bash
powershell -File servidor.ps1
```

Y abrí <http://localhost:8099/>. Hace falta un servidor de verdad: abriendo
el HTML con doble clic el navegador bloquea los módulos y no carga ni el
catálogo ni el panel.

`servidor.ps1` usa HttpListener, que ya viene con Windows. No hay nada que
instalar.

> Manda `Cache-Control: max-age=60`. Si tocás algo y "no toma", agregá
> `?v=1` a la URL antes de sospechar del código.

## Antes de publicar

```bash
powershell -ExecutionPolicy Bypass -File nueva-version.ps1
```

Le pone `?v=<fecha y hora>` a cada `.js` y `.css` que cargan las páginas.
GitHub Pages deja que el navegador reuse un archivo hasta 10 minutos, y sin
esto un cliente podía recibir la página nueva con el script viejo (y
romperse). Con la versión nueva, el navegador baja los archivos en el
momento.

Con ese mismo número se ponen al día las pestañas que ya estaban abiertas
(`js/al-dia.js`): al volver a la pestaña mira si cambió, baja lo nuevo y se
recarga sola en la misma pantalla. Si la persona está en medio de algo
(pagando, escribiendo, con cambios sin guardar en el panel) no la toca. Por
eso hay que correrlo siempre, aunque el cambio sea chico.

---

## Qué hay en cada lado

### Lo que ve el cliente

| Archivo | Qué es |
|---|---|
| `index.html` | La tienda: catálogo, buscador, categorías, carrito |
| `planes.html` | Tablas de precios por modalidad |
| `recarga-juegos.html` | Recargas de juegos, con sus paquetes |
| `pagar-qr.html` | El QR, y donde le aparece la cuenta al confirmarse el pago |
| `mis-compras.html` | Su historial, guardado en su propio navegador (se entra desde Perfil) |
| `perfil.html` | Su perfil: saldo, **Recargar mi billetera** (QR o Binance + foto del comprobante), historial, movimientos, cambiar contraseña |
| `contacto.html` | Contacto |

### El panel

En `admin/`, con login propio. Ocho vistas, en el menú de la izquierda:
**Inicio** · Negocio (**Ventas**, **Clientes**, **Billeteras**, **Stock**) · Catálogo
(**Productos**, **Juegos**) · Sistema (**Ajustes**: Telegram y la cuenta).
Cada una vive en su archivo de `admin/js/`, salvo Productos, que está en
`admin/index.html`. El estilo (menú, barra con migas, tarjetas y tablas,
letra Inter) está en `admin/css/panel.css`, que usan también el login y
cambiar contraseña. El fondo es el de la tienda (`css/vidrio.css` y las
burbujas de `bg-burbujas.js`): menú, barra y tarjetas son translúcidos para
que se vea por detrás.

En el celular: arriba ☰ y el nombre de la sección; abajo Inicio, Ventas,
Productos, Stock y "Más", que abre el menú entero.

Para entrar hace falta dos cosas: una cuenta en Supabase Auth **y** estar en
la tabla `admins`. Lo primero solo te deja mirar; lo segundo es lo que te
deja guardar.

### El puente con la base

| Archivo | Para qué |
|---|---|
| `js/supabase-base.js` | La conexión de la tienda pública. Sin sesión |
| `js/supabase-config.js` | La del panel. Esta sí guarda sesión |
| `js/productos-service.js`, `js/juegos-service.js` | De dónde salen productos y juegos |
| `js/panel-datos.js`, `js/panel-auth.js` | De dónde salen los datos y el login del panel |
| `js/mapeo.js` | Traduce `precio_oferta` (base) ↔ `precioOferta` (front) |
| `js/pedido-automatico.js` | El pedido y la espera de la confirmación |
| `js/historial.js`, `js/stock-tienda.js` | Historial del cliente (el de este celular y el de su perfil) y stock visible en la tienda |
| `js/config-tienda.js` | Mi tienda en las páginas: aplica lo que se cambia desde el panel (WhatsApp, textos, QR, tema) |
| `js/pedido-pendiente.js` | "Tenés un pedido esperando el pago → Ver QR" y, si no, "Tu Netflix vence mañana → Renovar", abajo en la tienda |
| `js/fotos.js` | Fotos en dos tamaños: la chica (560 px, `Img/mini/` y `imagenes/mini/`) para tarjetas y listas, la grande para la ficha |
| `js/modo-prueba.js` | El modo prueba de la tienda (lo abre "Probar la tienda" del panel, `admin/js/admin-prueba.js`) |
| `js/usuario.js` | El perfil del cliente: la ventana de **Crear perfil** (usuario, contraseña y WhatsApp) e **Iniciar sesión** (usuario y contraseña), la sesión guardada en el navegador y los botones "Perfil" (punto verde si entró). Sale al agregar algo al carrito y es obligatoria al tocar Pagar |
| `js/pagar-con-saldo.js` | "Pagar con mi saldo" arriba del QR: con saldo, la compra se paga con un toque y se entrega al instante |
| `js/al-dia.js` | Las pestañas abiertas (la tienda y el panel) se ponen al día solas cuando se publica algo, sin molestar al que está en medio de una compra o escribiendo |
| `js/barra-abajo.js`, `css/barra-abajo.css` | La barra de abajo, igual en todas las páginas (Plataformas · Juegos · Historial · Carro · Usuario). En el celular, la burbuja de WhatsApp y el botón del vidrio se corren al bajar y vuelven al subir |

### La base

Los `.sql` de `supabase/` son el esquema completo, en orden. Se pueden
correr de nuevo sin romper nada.

| Archivo | Qué crea |
|---|---|
| `01-esquema.sql` | Tablas `productos` y `juegos` |
| `02-seguridad.sql` | Quién puede leer y escribir cada cosa |
| `03-realtime.sql` | Que la tienda se actualice sola al editar |
| `04-storage.sql` | El bucket `imagenes` y sus permisos |
| `05-cobros.sql` | `pedidos`, `cuentas`, la entrega automática y la rebaja del stock viejo |
| `06-avisos.sql` | Los avisos de pedido nuevo por Telegram |
| `07-embudo.sql` | Cuántos llegan a cada paso de la compra (lo muestra Inicio) |
| `08-dias-de-la-rebaja.sql` | Los días que le quedan a una cuenta rebajada |
| `09-recordar-por-whatsapp.sql` | "Recordar por WhatsApp" a los que no pagaron |
| `10-sin-vencimiento.sql` | Los pedidos ya no se vencen solos: esperan a la X del panel |
| `11-avisos-de-vencimiento.sql` | Telegram avisa 1 día antes y el día que vence cada suscripción, con el mensaje listo para el cliente |
| `12-dias-en-los-avisos.sql` | Los avisos dicen cuántos días compró: "18 días (de 30)" en una cuenta rebajada |
| `13-telegram-sin-emojis.sql` | El mensaje de prueba de Telegram, sin emojis |
| `14-renovar-con-un-toque.sql` | El mensaje de vencimiento trae "Renová acá": abre la tienda con el producto en el carrito |
| `15-pago-binance.sql` | Pagar con Binance Pay en USDT: el QR, el Pay ID y el tipo de cambio se cargan en Ventas → Cobros |
| `16-api-binance.sql` | La API de Binance (solo lectura) en Ventas → Cobros: se guarda protegida y se prueba la conexión |
| `17-binance-automatico.sql` | Los pagos de Binance se confirman solos: monto único por pedido y revisión cada minuto (pg_cron) |
| `18-qr-bs-automatico.sql` | QR en Bs automático, listo para la pasarela: datos y clave del webhook en Ventas → Cobros; el webhook confirma la compra entera |
| `19-usdt-red-bsc.sql` | "Configurar Binance": dirección BSC + API. Dentro de la misma opción Binance, el cliente también puede pagar por la red BSC desde otra billetera, y se confirma solo |
| `20-modo-prueba.sql` | "Probar la tienda": las compras de prueba no avisan por Telegram, no cuentan en ventas ni en el embudo y se cancelan solas |
| `21-renovar-directo-al-pago.sql` | El aviso de vencimiento lleva el enlace arriba, con el precio, y abre la tienda directo en "Pagar" con ese producto solo |
| `22-cerrar-funciones-viejas.sql` | Sin acceso público para crear_pedido() y ver_mi_pedido(), que ya no usa nadie |
| `23-confirmar-desde-telegram.sql` | Los avisos de pedidos por QR Bolivia traen un botón para confirmar desde Telegram; sin stock, va por WhatsApp. Lo de Binance sigue confirmándose solo |
| `24-sin-pagar-desde-ayer.sql` | Todos los días a las 9:05, por Telegram, cada compra que sigue sin pagar desde ayer, con "Cancelar: nunca pagó / duplicado" o "Dejarlo". Nada se cancela solo |
| `25-telegram-sin-confirmar.sql` | El aviso de pedido nuevo llega sin "Confirmar y entregar": se confirma desde el panel, y los botones de avisos viejos no confirman nada (lo frena la base). Se prende o apaga en Panel → Ajustes, que además muestra cómo está Telegram y manda un mensaje de prueba |
| `26-registro-de-clientes.sql` | La tabla `clientes` (una fila por WhatsApp) y `registrar_cliente()` para la ventana de la tienda; el pedido que llega sin nombre toma el del registro; `clientes_panel()` para la vista Clientes |
| `27-aviso-vencida-con-boton.sql` | El aviso de vencimiento trae el botón "Enviar por WhatsApp a <cliente>" (si Telegram no lo acepta, va el enlace en el texto) y no avisa a los que ya renovaron |
| `28-correo-del-cliente.sql` | Los productos "a correo de cliente" quedan marcados en el pedido (`pide_correo`), y la página de pago guarda el correo con `guardar_correo_del_cliente()`: en Ventas → Para atender se ve a qué correo activar |
| `29-que-incluye.sql` | Columna `productos.detalle`: el texto de "Qué incluye" que se carga en el panel (Productos → editar). En la tienda, el cartel de la plataforma suma un botón de vidrio y al tocarlo se da vuelta y muestra ese texto |
| `30-prender-apagar-avisos.sql` | Interruptores de cada aviso de Telegram en Ajustes |
| `31-perfiles-y-billetera.sql` | Perfiles con contraseña (bcrypt) y sesiones, el **saldo**, las recargas con foto del comprobante (bucket privado `comprobantes`), pagar con saldo y las funciones del panel (Billeteras) |
| `32-avisos-de-billetera.sql` | Los avisos de Telegram de recargas y ventas con saldo, con su interruptor |
| `33-cargar-saldo-a-mano.sql` | Billeteras → "Cargar o descontar saldo": buscar al cliente por WhatsApp y sumarle (como recarga o ajuste) o restarle saldo |
| `34-compras-en-el-perfil.sql` | Las compras quedan en el perfil del cliente: entra con su usuario en cualquier celular y ve sus cuentas compradas (`ligar_compras`, `mis_compras_perfil`) |
| `35-un-aviso-y-limpieza.sql` | Un solo aviso de Telegram por venta con saldo; cierra el registro viejo de clientes (`registrar_cliente`) |
| `36-clientes-con-perfil.sql` | Clientes del panel con los perfiles: quién tiene perfil y cuánto saldo; el registro viejo queda como contactos |
| `37-recargas-de-juegos.sql` | Las recargas de juegos son pedidos (`crear_pedido_juego`): precio de la base, entran a Ventas, se pagan con QR o saldo, y la entrega es a mano |
| `38-mi-tienda.sql` | Panel → Mi tienda: WhatsApp, grupo, correo, QR del banco, avisos, banners del inicio, tema, combo y billetera (`config_tienda`, `guardar_config_tienda`) |
| `39-redes-freno-y-permisos.sql` | Facebook, Instagram y TikTok en Mi tienda; freno contra pedidos falsos en `crear_compra`; los visitantes sin permisos de más sobre las tablas |
| `40-lo-mas-vendido.sql` | El puesto de cada producto entre los más vendidos de 60 días (`puesto_ventas`), recalculado cada noche: con eso arranca "Recomendado" en la tienda |
| `41-aviso-recarga-hecha.sql` | El aviso de Telegram de una recarga pagada con saldo dice "Recarga hecha", que es el botón del panel (antes decía "Listo") |
| `42-un-solo-pedido.sql` | Un solo pedido por compra (`crear_compra_una_vez`: si el perfil ya tiene uno igual sin pagar, sigue con ese) y un solo aviso de Telegram por venta con saldo, "entregado · pagado con saldo" |
| `43-sin-pagar-no-se-repite.sql` | Lo que está sin pagar no se pide de nuevo (`pedir_sin_repetir`): el mismo carrito sigue con el pedido que ya tenía, y mezclado con otra cosa la tienda le dice cuál debe y le deja comprar lo demás (`pedidos_sin_pagar`). Dos productos del catálogo con el mismo nombre y los mismos días cuentan como el mismo. Lo que debe se ve y se paga desde su perfil y Mis compras (`mis_compras_perfil` trae `sin_pagar`, y `retomar_pedido` le pone la fecha y el precio de hoy). Uno viejo que se vuelve a pedir te avisa "Volvieron a pedir el #…". Con "Probar la tienda" funciona igual, solo entre los pedidos de prueba |
| `functions/webhook-pago/` | La puerta para que la pasarela confirme sola |
| `functions/telegram-boton/` | Recibe los toques de los botones de Telegram (solo con la clave y desde tu chat) |

---

## Dos decisiones que conviene conocer

### Los nombres de los campos

Postgres usa `precio_oferta`, el front usa `precioOferta`. La traducción
vive **entera en `js/mapeo.js`**, en una sola lista. Para agregar un campo:
una línea ahí y una columna en `01-esquema.sql`. No hay un segundo lugar.

### El panel habla en otro idioma

El CRUD del panel le pide cosas a la base con nombres tipo
`updateDoc(doc(db, 'productos', id), {...})`, que vienen de la biblioteca
con la que se escribió originalmente. `js/supabase-compat.js` los traduce.

Se hizo así porque de esas 1.600 líneas, 13 hablan con la base: el resto es
interfaz ya probada. Es un puente, no un destino — las llamadas se pueden ir
pasando a Supabase nativo de a una, y las dos formas conviven.

---

## Las imágenes

Las fotos de los productos viven en el bucket `imagenes` de Supabase, con
caché de un año. Los logos genéricos son archivos en `Img/opt/`.

`Img/opt/` es la versión liviana de cada logo, y es la **única** que se
sirve: tanto la tienda como el panel reescriben cualquier ruta `Img/algo.jpg`
a `Img/opt/algo.jpg`. Los originales se borraron por peso; si hace falta
volver a generarlos, están en el historial:

```bash
git checkout 4d67da4 -- Img/
powershell -File optimizar-imagenes.ps1
```

**Dos tamaños (dic 2026).** Cada foto tiene además una versión chica de
560 px (unos 50 KB en vez de 190), que es la que bajan las tarjetas, las
ofertas, el carrito y las listas del panel; la grande queda para la ficha.
Las de antes están en `Img/mini/` (mismo nombre, en WebP). Las que se suben
desde ahora llevan `-m` al final y su chica va al bucket, en `mini/`.
`js/fotos.js` elige cuál pedir y, si la chica no está, usa la grande.

Cuando subís una foto desde el panel, el navegador la comprime y al guardar
se va sola al bucket: en la fila del producto queda solo la URL. Si
reemplazás una foto y la anterior no la usa nadie más, se borra del bucket.

`backup/migrar-imagenes-supabase.html` sigue estando por si alguna vez
aparecen fotos pegadas —de una importación, o de una URL pegada a mano— y
hay que moverlas en lote.

---

## El cobro

Está explicado aparte, con detalle, en **[COBROS.md](COBROS.md)**: cómo
cargar stock, qué protege tu plata, y qué falta para que el pago se detecte
solo sin que confirmes a mano.

En resumen: el cliente paga por QR y avisa por WhatsApp, vos tocás
**Confirmar pago** en 💳 Ventas, y la cuenta le aparece sola en su pantalla.
Si no había stock, el pedido queda marcado para atenderlo a mano.

---

## Si algo sale mal

**"No se pudo guardar: tu usuario no tiene permiso"** — tu usuario no está en
la tabla `admins`.

**La tienda carga pero no se actualiza sola** — Realtime no quedó encendido.
Corré `supabase/03-realtime.sql` y comprobá:

```sql
select tablename from pg_publication_tables where pubname = 'supabase_realtime';
```

Tienen que salir `productos`, `juegos` y `pedidos`.

**El correo de "recuperar contraseña" no llega** — con el plan gratis
Supabase manda pocos por hora y suelen caer en spam. Para producción:
Authentication → Emails → SMTP, con tu propio proveedor.

**El catálogo tarda mucho** — mirá si volvieron a guardarse fotos pegadas:

```sql
select count(*) filter (where imagen like 'data:image/p%'
                           or imagen like 'data:image/w%') as pegadas,
       pg_size_pretty(sum(length(imagen))::bigint) as peso
from public.productos;
```

---

## Contacto

WhatsApp **+591 57707335**, todos los días.

---

Proyecto privado · Tiago Store Bolivia
