-- ============================================================
-- TIAGO STORE · 43. Lo que está sin pagar no se pide de nuevo
-- ============================================================
-- LA REGLA (31/12/2026)
--   Si un cliente tiene un pedido sin pagar de un producto, no puede hacer
--   otro pedido con ese mismo producto hasta que lo pague. Todo lo demás lo
--   puede comprar igual. Y ya pagado, puede comprar otro cuando quiera.
--
--   Con el 42 eso valía solo si el pedido era idéntico y de hace menos de 3
--   horas. De octubre a diciembre, 43 veces un cliente volvió a pedir algo
--   que no había pagado: en 38 hubo que cancelar uno a mano.
--
-- CÓMO QUEDA
--   · Pide exactamente lo mismo que ya tenía sin pagar: sigue con ESE
--     pedido, con su mismo número. No importa cuándo lo pidió.
--   · Pide ese producto con otra cantidad, o junto con otras cosas: no se
--     arma nada. La tienda le dice cuál tiene sin pagar y le da a elegir:
--     pagar ese, o comprar lo demás.
--   · Es por producto. Debe "Netflix 1 pantalla": no puede pedir otra
--     "1 pantalla"; "Netflix cuenta completa", que es otro producto, sí.
--     Si en el catálogo hay dos fichas de lo mismo (el mismo nombre y los
--     mismos días), cuentan como una: clave_del_producto.
--   · Un pedido sin pagar cuenta hasta que se pague o lo canceles en el
--     panel. Los pagados sin entregar, los entregados y los cancelados, no.
--   · Lo ve en su perfil y en Mis compras, en cualquier celular, con
--     "Pagar ahora" (mis_compras_perfil y retomar_pedido).
--   · En modo prueba es igual, aparte de los de verdad: uno de prueba no
--     frena una compra real, ni al revés.
--   Vale para quien tiene perfil (la sesión dice quién es). Sin perfil no
--   hay forma segura de saber de quién es un pedido: con su enlace se ven
--   sus cuentas, así que nunca se busca por nombre ni por WhatsApp.
--
-- UNO VIEJO QUE SE VUELVE A PEDIR
--   Queda como recién pedido (volver_a_pedir), con el mismo número:
--     · El precio de hoy si bajó. Si subió, se le respeta el de antes por 24
--       horas, y después va el de hoy.
--     · Pasadas 3 horas, con la fecha de ahora: aparece arriba en Ventas, te
--       llega el aviso ("Volvieron a pedir el #590"), y si paga con Binance
--       se confirma solo, que solo mira los de las últimas 48 horas. La
--       fecha de la primera vez queda en pedido_desde.
--
-- No toca ningún pedido al correrlo. Se puede correr más de una vez.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Cuándo lo pidió la primera vez
-- ------------------------------------------------------------
alter table public.pedidos add column if not exists pedido_desde timestamptz;
comment on column public.pedidos.pedido_desde is
  'Solo si lo volvió a pedir sin haberlo pagado: cuándo lo pidió la primera vez. creado_en es la última (volver_a_pedir).';


-- ------------------------------------------------------------
-- 2. Cuándo dos fichas son el mismo producto
-- ------------------------------------------------------------
-- "Drama Box Original 7 Dias" está dos veces en el catálogo: una a 20 Bs, del
-- stock, y otra a 22, a correo del cliente. Para el cliente es lo mismo, y en
-- Ventas los dos pedidos dicen lo mismo. Con el mismo nombre pero otra
-- duración (Claude por mes y por 1 año) son dos cosas distintas.
create or replace function public.clave_del_producto(p_nombre text, p_suscripcion text)
returns text
language sql
immutable
set search_path = public
as $$
  select lower(regexp_replace(btrim(coalesce(p_nombre, '')), '\s+', ' ', 'g'))
         || '|' || public.dias_del_plan(p_nombre, p_suscripcion)
$$;

revoke all on function public.clave_del_producto(text, text) from public, anon, authenticated;


-- ------------------------------------------------------------
-- 3. Lo que debe, de lo que está pidiendo
-- ------------------------------------------------------------
-- Los pedidos sin pagar de ese perfil que tienen alguno de esos productos.
--   igual      piden exactamente lo mismo: los mismos productos y cantidades
--   repetidos  de lo que está pidiendo, lo que ya está en ese pedido
--   lineas     todo lo que tiene ese pedido
-- Primero el idéntico; después, el más nuevo.
create or replace function public.sin_pagar_de(p_perfil uuid, p_items jsonb, p_prueba boolean)
returns table(grupo uuid, numero bigint, token text, desde timestamptz,
              igual boolean, repetidos uuid[], lineas jsonb)
language sql
stable
security definer
set search_path = public
as $$
  with pide as (
    -- Cada producto con cuántos, con los mismos topes que crear_compra
    select i.producto, i.n, public.clave_del_producto(pr.nombre, pr.suscripcion) as clave
    from (
      select lower(x->>'producto_id') as producto,
             sum(greatest(1, least(10, coalesce((x->>'cantidad')::integer, 1)))) as n
      from jsonb_array_elements(
             case when jsonb_typeof(p_items) = 'array' then p_items else '[]'::jsonb end) x
      group by 1
    ) i
    left join public.productos pr on pr.id::text = i.producto
  ),
  debe as (
    select p.grupo, p.producto_id, count(*) as n,
           min(p.numero) as numero, min(coalesce(p.pedido_desde, p.creado_en)) as desde,
           public.clave_del_producto(min(pr.nombre), min(pr.suscripcion)) as clave
    from public.pedidos p
    join public.productos pr on pr.id = p.producto_id
    where p.perfil_id = p_perfil
      and p.estado = 'esperando_pago'
      and p.grupo is not null and p.prueba = coalesce(p_prueba, false)
    group by 1, 2
  ),
  cruce as (
    select d.grupo, x.producto, min(d.numero) as lugar
    from debe d
    join pide x on x.producto = d.producto_id::text or x.clave = d.clave
    group by 1, 2
  )
  select d.grupo,
         min(d.numero),
         (select p.token from public.pedidos p where p.grupo = d.grupo order by p.numero limit 1),
         min(d.desde),
         bool_and(x.n is not null and x.n = d.n)
           and count(*) = (select count(*) from pide)
           -- entero sin pagar: con una parte entregada o cancelada ya es otra
           -- cosa. Y con todos sus productos: si borraste uno, tampoco es igual
           and not exists (select 1 from public.pedidos o
                           where o.grupo = d.grupo
                             and (o.estado <> 'esperando_pago' or o.producto_id is null)),
         (select array_agg(c.producto::uuid order by c.lugar, c.producto)
          from cruce c where c.grupo = d.grupo),
         jsonb_agg(jsonb_build_object('producto_id', d.producto_id, 'cantidad', d.n) order by d.numero)
  from debe d
  left join pide x on x.producto = d.producto_id::text
  where d.grupo in (select c.grupo from cruce c)
  group by d.grupo
  order by 5 desc, 2 desc
$$;

revoke all on function public.sin_pagar_de(uuid, jsonb, boolean) from public, anon, authenticated;


-- ------------------------------------------------------------
-- 4. El precio que le toca si lo pide hoy
-- ------------------------------------------------------------
-- Cada línea de un pedido sin pagar, con el precio, el descuento combo y los
-- días que le pondría crear_compra ahora mismo. Se usa si es más barato que
-- el que tiene, o si ya pasaron las 24 horas que se le respeta (vence_en).
-- Si no, vuelve lo que ya tiene.
create or replace function public.precios_de_hoy(p_grupo uuid)
returns table(id uuid, precio numeric, descuento numeric, dias integer)
language sql
stable
security definer
set search_path = public
as $$
  with hoy as (
    select p.id, p.numero, p.precio as tiene, p.descuento as tiene_desc, p.plan_dias as tiene_dias, p.vence_en,
           round(public.precio_de_venta(pr), 2) as cuesta,
           case when public.rebaja_de_stock(pr) > 0
                then least(d.dias, coalesce(public.dias_de_la_proxima_cuenta(pr), d.dias))
                else d.dias end as dias
    from public.pedidos p
    join public.productos pr on pr.id = p.producto_id
    cross join lateral (select public.dias_del_plan(pr.nombre, pr.suscripcion) as dias) d
    where p.grupo = p_grupo and p.estado = 'esperando_pago'
  ),
  combo as (
    -- Con 2 cuentas o más, los Bs de Mi tienda menos en la más cara
    select h.id,
           case when count(*) over () >= 2
                 and row_number() over (order by h.cuesta desc, h.numero) = 1
                then least(greatest(0, coalesce(nullif(public.config_tienda()->>'combo', '')::numeric, 4)), h.cuesta)
                else 0 end as menos
    from hoy h
  ),
  cual as (
    select bool_and(h.cuesta > 0)
           and (sum(h.cuesta - c.menos) < sum(h.tiene) - 0.009 or min(h.vence_en) <= now()) as el_de_hoy
    from hoy h join combo c on c.id = h.id
  )
  select h.id,
         case when x.el_de_hoy then h.cuesta - c.menos else h.tiene      end,
         case when x.el_de_hoy then c.menos            else h.tiene_desc end,
         case when x.el_de_hoy then h.dias             else h.tiene_dias end
  from hoy h join combo c on c.id = h.id cross join cual x
$$;

revoke all on function public.precios_de_hoy(uuid) from public, anon, authenticated;

-- Lo que falta pagar de un pedido, si lo retoma ahora: a lo que ya no está en
-- el catálogo, y a las recargas de juegos, les queda el precio que tenían.
create or replace function public.total_de_hoy(p_grupo uuid)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select sum(coalesce(h.precio, p.precio))
  from public.pedidos p
  left join public.precios_de_hoy(p_grupo) h on h.id = p.id
  where p.grupo = p_grupo and p.estado = 'esperando_pago'
$$;

revoke all on function public.total_de_hoy(uuid) from public, anon, authenticated;

-- ¿Lleva algo que se activa en el correo del cliente, y todavía no lo escribió?
-- La página de pago se lo pide.
create or replace function public.falta_su_correo(p_grupo uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(bool_or(p.pide_correo), false) and coalesce(max(p.cliente_email), '') = ''
  from public.pedidos p
  where p.grupo = p_grupo and p.estado = 'esperando_pago'
$$;

revoke all on function public.falta_su_correo(uuid) from public, anon, authenticated;


-- ------------------------------------------------------------
-- 5. Volver a pedirlo: el mismo pedido, puesto al día
-- ------------------------------------------------------------
create or replace function public.volver_a_pedir(p_grupo uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_agotado text;
  v_antes   numeric;
  v_ahora   numeric;
  v_pedido  timestamptz;
begin
  -- Que no lo confirmen ni lo paguen mientras se le cambia el precio
  perform 1 from public.pedidos p where p.grupo = p_grupo order by p.numero for update;

  select pr.nombre into v_agotado
  from public.pedidos p join public.productos pr on pr.id = p.producto_id
  where p.grupo = p_grupo and p.estado = 'esperando_pago' and pr.activo = false
  order by p.numero limit 1;
  if v_agotado is not null then
    -- Lo mismo que dice crear_compra
    raise exception 'El producto "%" esta agotado', v_agotado;
  end if;

  select sum(p.precio), min(p.creado_en) into v_antes, v_pedido
  from public.pedidos p where p.grupo = p_grupo and p.estado = 'esperando_pago';
  if v_pedido is null then
    return;       -- justo lo confirmaste: queda como está
  end if;

  update public.pedidos p
  set precio    = h.precio,
      descuento = h.descuento,
      plan_dias = h.dias,
      vence_en  = case when p.vence_en <= now() then now() + interval '24 hours' else p.vence_en end
  from public.precios_de_hoy(p_grupo) h
  where p.id = h.id;

  select sum(p.precio) into v_ahora
  from public.pedidos p where p.grupo = p_grupo and p.estado = 'esperando_pago';

  if v_pedido < now() - interval '3 hours' then
    update public.pedidos p
    set pedido_desde = coalesce(p.pedido_desde, p.creado_en),
        creado_en    = now(),
        avisado_en   = null
    where p.grupo = p_grupo and p.estado = 'esperando_pago';
  end if;

  -- El monto exacto en USDT era para el precio y el día de antes: la página
  -- de pago pide uno nuevo (elegir_metodo_pago), como con un pedido nuevo
  if v_ahora <> v_antes or v_pedido < now() - interval '3 hours' then
    update public.pedidos p
    set metodo_pago = 'qr', usdt_bs = null, usdt_monto = null
    where p.grupo = p_grupo and p.estado = 'esperando_pago';
  end if;
end;
$$;

revoke all on function public.volver_a_pedir(uuid) from public, anon, authenticated;


-- ------------------------------------------------------------
-- 6. Para la tienda: ¿debe algo de lo que tiene en el carrito?
-- ------------------------------------------------------------
-- Solo los pedidos del dueño de la sesión, y solo los que tienen alguno de
-- esos productos. p_prueba: la tienda está en modo prueba.
create or replace function public.pedidos_sin_pagar(p_sesion text, p_items jsonb, p_prueba boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;

  return jsonb_build_object('ok', true, 'pedidos', coalesce((
    select jsonb_agg(jsonb_build_object(
             'token',     s.token,
             'numero',    s.numero,
             'desde',     s.desde,
             'igual',     s.igual,
             'repetidos', to_jsonb(s.repetidos),
             'lineas',    s.lineas,
             'total',     public.total_de_hoy(s.grupo),
             'correo',    public.falta_su_correo(s.grupo))
             order by s.igual desc, s.numero desc)
    from public.sin_pagar_de(v_perfil.id, p_items, p_prueba) s), '[]'::jsonb));
end;
$$;

comment on function public.pedidos_sin_pagar(text, jsonb, boolean) is
  'Los pedidos sin pagar del dueño de la sesión que tienen alguno de esos productos: lo que está sin pagar no se pide de nuevo.';

revoke all on function public.pedidos_sin_pagar(text, jsonb, boolean) from public;
grant execute on function public.pedidos_sin_pagar(text, jsonb, boolean) to anon, authenticated, service_role;


-- ------------------------------------------------------------
-- 7. Armar el pedido, con la regla
-- ------------------------------------------------------------
-- Devuelve:
--   repetida = false             un pedido nuevo
--   repetida = true, con token   el que ya tenía, igual a este y sin pagar
--   repetida = true, SIN token   no se armó: tiene sin pagar el pedido
--                                "numero", con algo de lo que está pidiendo
-- p_prueba: la clave del modo prueba, como en crear_compra.
create or replace function public.pedir_sin_repetir(
  p_sesion   text,
  p_items    jsonb,
  p_nombre   text    default '',
  p_whatsapp text    default '',
  p_email    text    default '',
  p_renovar  boolean default false,
  p_prueba   text    default null)
returns table(token text, grupo uuid, total numeric, cuantos integer, numero bigint, repetida boolean)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_perfil  public.perfiles%rowtype;
  v_debe    record;
  v_token   text;
  v_grupo   uuid;
  v_total   numeric(10,2);
  v_cuantos integer;
  v_numero  bigint;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    -- js/pedido-automatico.js reconoce este código y sigue con crear_compra
    raise exception 'La sesión venció' using errcode = '28000';
  end if;
  if coalesce(p_prueba, '') <> '' and not public.es_clave_de_prueba(p_prueba) then
    -- Lo mismo que dice crear_compra
    raise exception 'El modo prueba ya no vale: volvé a entrar desde el panel';
  end if;

  -- De a uno por perfil: si la misma compra llega dos veces a la vez, la
  -- segunda espera acá y encuentra la primera ya armada.
  perform 1 from public.perfiles f where f.id = v_perfil.id for update;

  select s.* into v_debe
  from public.sin_pagar_de(v_perfil.id, p_items, coalesce(p_prueba, '') <> '') s limit 1;

  if v_debe.igual then
    perform public.volver_a_pedir(v_debe.grupo);
    return query
      select v_debe.token, v_debe.grupo, sum(p.precio), count(*)::integer, v_debe.numero, true
      from public.pedidos p where p.grupo = v_debe.grupo;
    return;
  elsif v_debe.grupo is not null then
    return query select null::text, null::uuid, null::numeric, 0, v_debe.numero, true;
    return;
  end if;

  select c.token, c.grupo, c.total, c.cuantos
    into v_token, v_grupo, v_total, v_cuantos
  from public.crear_compra(p_items, p_nombre, p_whatsapp, p_email, p_renovar, p_prueba) c;

  -- Queda en su perfil desde ya: es lo que permite encontrarlo la próxima vez
  update public.pedidos p set perfil_id = v_perfil.id where p.grupo = v_grupo;
  select min(p.numero) into v_numero from public.pedidos p where p.grupo = v_grupo;

  return query select v_token, v_grupo, v_total::numeric, v_cuantos, v_numero, false;
end;
$$;

comment on function public.pedir_sin_repetir(text, jsonb, text, text, text, boolean, text) is
  'crear_compra con la sesión del perfil. Lo que está sin pagar no se pide de nuevo: si pide lo mismo, devuelve ese pedido puesto al día (repetida = true); si lo mezcla con otra cosa, no arma nada (repetida = true, sin token).';

revoke all on function public.pedir_sin_repetir(text, jsonb, text, text, text, boolean, text) from public;
grant execute on function public.pedir_sin_repetir(text, jsonb, text, text, text, boolean, text)
  to anon, authenticated, service_role;


-- crear_compra_una_vez (la del 42): la siguen llamando las páginas que ya
-- estaban abiertas. Es la misma regla. p_total y p_otra ya no cuentan: el
-- precio lo pone la base, y otro igual se pide recién con el primero pagado.
create or replace function public.crear_compra_una_vez(
  p_sesion   text,
  p_items    jsonb,
  p_nombre   text    default '',
  p_whatsapp text    default '',
  p_email    text    default '',
  p_renovar  boolean default false,
  p_total    numeric default null,
  p_otra     boolean default false)
returns table(token text, grupo uuid, total numeric, cuantos integer, numero bigint, repetida boolean)
language sql
security definer
set search_path = public
as $$
  select * from public.pedir_sin_repetir(p_sesion, p_items, p_nombre, p_whatsapp, p_email, p_renovar)
$$;

comment on function public.crear_compra_una_vez(text, jsonb, text, text, text, boolean, numeric, boolean) is
  'La de las páginas del 42: llama a pedir_sin_repetir.';


-- ------------------------------------------------------------
-- 8. "Pagar ahora", desde el perfil o el carrito
-- ------------------------------------------------------------
-- Pone al día ESE pedido (volver_a_pedir) justo antes de pagarlo. Solo si es
-- suyo y sigue sin pagar: nunca arma otro, aunque la página haya quedado
-- abierta y mientras tanto lo hayas confirmado.
create or replace function public.retomar_pedido(p_sesion text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_grupo  uuid;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;

  select p.grupo into v_grupo
  from public.pedidos p
  where p.token = p_token and p.perfil_id = v_perfil.id
    and exists (select 1 from public.pedidos o
                where o.grupo = p.grupo and o.estado = 'esperando_pago');
  if v_grupo is null then
    return jsonb_build_object('ok', false, 'error', 'estado');
  end if;

  perform public.volver_a_pedir(v_grupo);
  return (select jsonb_build_object('ok', true, 'numero', min(p.numero), 'total', sum(p.precio))
          from public.pedidos p where p.grupo = v_grupo and p.estado = 'esperando_pago');
end;
$$;

comment on function public.retomar_pedido(text, text) is
  'Pagar ahora: pone al día un pedido sin pagar del dueño de la sesión (precio y fecha de hoy). Nunca arma otro.';

revoke all on function public.retomar_pedido(text, text) from public;
grant execute on function public.retomar_pedido(text, text) to anon, authenticated, service_role;


-- ------------------------------------------------------------
-- 9. En su perfil, también lo que falta pagar
-- ------------------------------------------------------------
-- mis_compras_perfil (la del 34). Las compras siguen igual; ahora trae además
-- "sin_pagar": sus pedidos que esperan el pago o que los confirmes.
--   desde    cuándo lo pidió la primera vez
--   total    lo que paga si lo paga hoy
--   correo   lleva el correo del cliente y todavía no lo escribió
--   prueba   lo hizo en modo prueba (la tienda lo muestra solo en ese modo)
create or replace function public.mis_compras_perfil(p_sesion text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;

  return jsonb_build_object('ok', true, 'compras', coalesce((
    select jsonb_agg(jsonb_build_object(
             'token', c.token, 'numero', c.numero, 'numeros', c.numeros, 'fecha', c.fecha,
             'productos', c.productos, 'fids', c.fids, 'vence', c.vence,
             'total', c.total, 'faltan', c.faltan) order by c.fecha desc)
    from (
      select (array_agg(p.token order by p.numero))[1]                       as token,
             min(p.numero)                                                    as numero,
             jsonb_agg(p.numero order by p.numero)                            as numeros,
             coalesce(min(p.entregado_en), min(p.pagado_en), min(p.creado_en)) as fecha,
             jsonb_agg(p.producto_nombre order by p.numero)
               filter (where p.estado in ('entregado', 'pagado', 'sin_stock')) as productos,
             coalesce(jsonb_agg(p.producto_id order by p.numero)
               filter (where p.estado in ('entregado', 'pagado', 'sin_stock')
                         and p.producto_id is not null), '[]'::jsonb)         as fids,
             min(p.suscripcion_vence_en) filter (where p.estado = 'entregado') as vence,
             sum(p.precio) filter (where p.estado in ('entregado', 'pagado', 'sin_stock')) as total,
             count(*) filter (where p.estado in ('pagado', 'sin_stock'))      as faltan
      from public.pedidos p
      where p.perfil_id = v_perfil.id and not p.prueba
      group by coalesce(p.grupo::text, p.id::text)
      having bool_or(p.estado in ('entregado', 'pagado', 'sin_stock'))
      order by 4 desc
      limit 100
    ) c), '[]'::jsonb), 'sin_pagar', coalesce((
    select jsonb_agg(jsonb_build_object(
             'token', (select p.token from public.pedidos p where p.grupo = d.grupo order by p.numero limit 1),
             'numero', d.numero, 'desde', d.desde, 'productos', d.productos,
             'lineas', (select coalesce(jsonb_agg(jsonb_build_object(
                                 'producto_id', l.producto_id, 'cantidad', l.n) order by l.lugar), '[]'::jsonb)
                        from (select p.producto_id, count(*) as n, min(p.numero) as lugar
                              from public.pedidos p
                              where p.grupo = d.grupo and p.estado = 'esperando_pago'
                                and p.producto_id is not null
                              group by 1) l),
             'total', public.total_de_hoy(d.grupo), 'metodo', d.metodo,
             'juego', d.juego, 'correo', public.falta_su_correo(d.grupo),
             'prueba', d.prueba) order by d.numero desc)
    from (
      select p.grupo,
             min(p.numero)                                   as numero,
             min(coalesce(p.pedido_desde, p.creado_en))      as desde,
             jsonb_agg(p.producto_nombre order by p.numero)  as productos,
             min(p.metodo_pago)                              as metodo,
             bool_and(p.juego_id is not null)                as juego,
             bool_or(p.prueba)                               as prueba
      from public.pedidos p
      where p.perfil_id = v_perfil.id and p.estado = 'esperando_pago' and p.grupo is not null
      group by p.grupo
      order by 2 desc
      limit 30
    ) d), '[]'::jsonb));
end;
$$;


-- ligar_compras (la del 34): también las de prueba. Una compra de la tienda ya
-- nace en su perfil (pedir_sin_repetir); una recarga de juego se ata recién
-- acá, y sin esto la de prueba no aparecía. En sus compras siguen sin contar.
create or replace function public.ligar_compras(p_sesion text, p_tokens text[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil  public.perfiles%rowtype;
  v_tokens  text[];
  v_cuantas integer := 0;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;

  select array_agg(t) into v_tokens
  from (select distinct t from unnest(coalesce(p_tokens, '{}')) t
        where t ~ '^[0-9a-f]{32,128}$' limit 60) x;
  if v_tokens is null then
    return jsonb_build_object('ok', true, 'ligadas', 0);
  end if;

  with compras as (
    select distinct coalesce(p.grupo::text, p.id::text) as compra
    from public.pedidos p
    where p.token = any(v_tokens)
      and p.perfil_id is null
      and (p.creado_en > now() - interval '1 day'
           or public.wa_normal(p.cliente_whatsapp) = v_perfil.whatsapp)
  )
  update public.pedidos p
  set perfil_id = v_perfil.id
  from compras c
  where coalesce(p.grupo::text, p.id::text) = c.compra
    and p.perfil_id is null;
  get diagnostics v_cuantas = row_count;

  return jsonb_build_object('ok', true, 'ligadas', v_cuantas);
end;
$$;


-- ------------------------------------------------------------
-- 10. El aviso, si es uno que ya tenías
-- ------------------------------------------------------------
-- avisar_pedidos_nuevos (la del 42). Cambia esto y nada más: si lo volvió a
-- pedir, dice "Volvieron a pedir el #590 (lo pidió el 26/12 10:15 y sigue sin
-- pagar)" en vez de "Pedido nuevo", y borra del chat el aviso anterior.
create or replace function public.avisar_pedidos_nuevos()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token   text;
  v_chat    text;
  v_panel   text;
  v_boton   boolean;
  v_compra  record;
  v_faltan  text;
  v_juegos  text;
  v_texto   text;
  v_mensaje jsonb;
  v_estado  integer;
  v_cuerpo  text;
  v_aviso   bigint;
  v_cuantos integer := 0;
begin
  select valor into v_token from public.ajustes where clave = 'telegram_token';
  select valor into v_chat  from public.ajustes where clave = 'telegram_chat';

  if v_token is null or v_chat is null then
    return 0;
  end if;

  -- Primero las que ya se pagaron con saldo. Aparte: si algo falla ahí, las
  -- de acá abajo salen igual
  begin
    perform public.avisar_ventas_con_saldo();
  exception when others then
    null;
  end;

  -- Sin el primero, http espera 1 segundo a que Telegram atienda
  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '5000');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');

  select valor into v_panel from public.ajustes where clave = 'panel_url';
  v_boton := public.telegram_confirma()
             and exists (select 1 from public.ajustes
                         where clave = 'telegram_webhook_secreto' and coalesce(valor, '') <> '');

  for v_compra in
    select
      coalesce(p.grupo::text, p.id::text)                    as compra,
      min(p.numero)                                          as numero,
      count(*)                                               as cuantos,
      sum(p.precio)                                          as total,
      max(nullif(p.cliente_nombre, ''))                      as cliente,
      max(nullif(p.cliente_whatsapp, ''))                    as whatsapp,
      string_agg(
        p.producto_nombre
        || coalesce(' · ' || p.plan_dias || ' días'
             || case when p.plan_dias < public.dias_del_plan(p.producto_nombre, pr.suscripcion)
                     then ' (de ' || public.dias_del_plan(p.producto_nombre, pr.suscripcion) || ')'
                     else '' end, ''),
        chr(10) || '· ' order by p.numero)                   as productos,
      array_agg(p.id)                                        as ids,
      min(p.pedido_desde)                                    as desde,
      max(p.aviso_mensaje)                                   as mensaje,
      max(p.metodo_pago) filter (where p.metodo_pago in ('binance', 'bsc')) as metodo_usdt,
      max(p.usdt_bs)    filter (where p.metodo_pago in ('binance', 'bsc')) as usdt_bs,
      max(p.usdt_monto) filter (where p.metodo_pago in ('binance', 'bsc')) as usdt_monto
    from public.pedidos p
    left join public.productos pr on pr.id = p.producto_id
    where p.avisado_en is null
      and not p.prueba
      and p.metodo_pago <> 'saldo'
      and p.creado_en > now() - interval '1 day'
      and p.creado_en < now() - interval '5 seconds'
      -- Tiene saldo de sobra: quizá lo termine pagando con eso. Se esperan 5
      -- minutos; si lo paga así, llega solo "entregado · pagado con saldo"
      and (p.creado_en < now() - interval '5 minutes'
           or not exists (
             select 1 from public.perfiles f
             where f.id = p.perfil_id
               and f.saldo >= (select sum(g.precio) from public.pedidos g where g.grupo = p.grupo)))
      -- Y si mientras esperaba ya se resolvió (lo confirmaste, lo
      -- cancelaste), no hace falta
      and (p.creado_en > now() - interval '2 minutes'
           or exists (
             select 1 from public.pedidos g
             where coalesce(g.grupo, g.id) = coalesce(p.grupo, p.id)
               and g.estado in ('esperando_pago', 'vencido')))
    group by 1
    order by 2
  loop
    -- Las cuentas que no hay en el stock (las recargas no cuentan: no
    -- son del stock, se hacen a mano)
    select string_agg(x.nombre, ', ' order by x.nombre)
      into v_faltan
    from (
      select max(p.producto_nombre) as nombre,
             count(*)               as pide,
             (select count(*) from public.cuentas c
              where c.producto_id = p.producto_id and c.estado = 'libre') as hay,
             p.producto_id
      from public.pedidos p
      where p.id = any(v_compra.ids) and p.juego_id is null
      group by p.producto_id
    ) x
    where x.producto_id is null or x.hay < x.pide;

    select string_agg(p.producto_nombre, ', ' order by p.numero)
      into v_juegos
    from public.pedidos p
    where p.id = any(v_compra.ids) and p.juego_id is not null;

    v_texto :=
      case when v_compra.desde is not null
        then 'Volvieron a pedir el #' || v_compra.numero ||
             ' (lo pidió el ' || to_char(v_compra.desde at time zone 'America/La_Paz', 'DD/MM HH24:MI') ||
             ' y sigue sin pagar)' || chr(10) ||
             case when v_compra.cuantos > 1 then '· ' else '' end || v_compra.productos
        when v_compra.cuantos = 1
        then (case when v_juegos is not null then 'Recarga nueva #' else 'Pedido nuevo #' end)
             || v_compra.numero || chr(10) ||
             v_compra.productos
        else 'Compra nueva #' || v_compra.numero ||
             ' (' || v_compra.cuantos || ' productos)' || chr(10) ||
             '· ' || v_compra.productos
      end
      || chr(10) || chr(10)
      || 'Total: ' || to_char(v_compra.total, 'FM999999990.00') || ' Bs'
      || case when v_compra.metodo_usdt is not null
              then chr(10) || 'Pago: ' ||
                   case when v_compra.metodo_usdt = 'bsc' then 'USDT por red BSC' else 'Binance Pay' end ||
                   ' · ' ||
                   to_char(coalesce(v_compra.usdt_monto,
                                    ceil(round(v_compra.total / nullif(v_compra.usdt_bs, 0) * 100, 6)) / 100),
                           'FM999999990.00') || ' USDT'
              else chr(10) || 'Pago: QR Bolivia' end
      || case when v_compra.cliente is not null or v_compra.whatsapp is not null
              then chr(10) || 'Cliente: ' ||
                   coalesce(v_compra.cliente, 'sin nombre') ||
                   coalesce(' · ' || v_compra.whatsapp, '')
              else '' end
      || chr(10) || chr(10)
      || case
           when v_compra.metodo_usdt is not null then
             'Se confirma solo cuando llegue el pago a tu Binance.'
           when v_faltan is not null or v_juegos is not null then
             concat_ws(' ',
               case when v_faltan is not null then 'Sin stock de ' || v_faltan || ': va por WhatsApp.' end,
               case when v_juegos is not null then 'Recarga de juego: la hacés vos.' end,
               case when v_boton then 'Cuando veas el pago en tu banco, tocá Confirmar pago.'
                    else 'Cuando veas el pago en tu banco, confirmalo desde el panel.' end)
           when v_boton then
             'Hay stock. Cuando veas el pago en tu banco, tocá Confirmar y entregar.'
           else
             'Hay stock. Cuando veas el pago en tu banco, confirmalo desde el panel ' ||
             'y la cuenta se entrega sola.'
         end
      || coalesce(chr(10) || v_panel, '');

    v_mensaje := jsonb_build_object(
      'chat_id', v_chat,
      'text',    v_texto,
      'disable_web_page_preview', true);

    if v_boton and v_compra.metodo_usdt is null then
      v_mensaje := v_mensaje || jsonb_build_object('reply_markup',
        jsonb_build_object('inline_keyboard', jsonb_build_array(jsonb_build_array(
          case when v_faltan is null and v_juegos is null
            then jsonb_build_object('text', 'Confirmar y entregar',
                                    'callback_data', 'c:' || v_compra.compra)
            else jsonb_build_object('text', 'Confirmar pago (va por WhatsApp)',
                                    'callback_data', 'p:' || v_compra.compra)
          end))));
    end if;

    begin
      select h.status, h.content into v_estado, v_cuerpo
      from extensions.http_post(
             'https://api.telegram.org/bot' || v_token || '/sendMessage',
             v_mensaje::text,
             'application/json') h;
    exception when others then
      v_estado := null;
    end;

    if v_estado between 200 and 299 then
      -- El número del mensaje, por si después hay que borrarlo. Si no se
      -- entiende la respuesta, el aviso salió igual
      begin
        v_aviso := (v_cuerpo::jsonb #>> '{result,message_id}')::bigint;
      exception when others then
        v_aviso := null;
      end;
      -- Si justo lo pagó con saldo mientras salía, queda sin avisar: en la
      -- próxima vuelta va el que corresponde y este se borra
      update public.pedidos
      set avisado_en    = case when metodo_pago = 'saldo' then avisado_en else now() end,
          aviso_mensaje = v_aviso
      where id = any(v_compra.ids);
      v_cuantos := v_cuantos + 1;

      -- Lo volvieron a pedir: el aviso de la primera vez se va del chat, así
      -- hay uno solo por pedido. Pasadas 48 horas Telegram no deja: queda
      if v_compra.desde is not null and v_compra.mensaje is not null then
        begin
          perform h.status
          from extensions.http_post(
                 'https://api.telegram.org/bot' || v_token || '/deleteMessage',
                 jsonb_build_object('chat_id', v_chat, 'message_id', v_compra.mensaje)::text,
                 'application/json') h;
        exception when others then
          null;
        end;
      end if;
    end if;
  end loop;

  return v_cuantos;
end;
$$;
