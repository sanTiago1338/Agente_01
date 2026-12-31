-- ============================================================
-- TIAGO STORE · 42. Un solo pedido por compra
-- ============================================================
-- EL PROBLEMA (30/12/2026)
--   Un cliente entró al QR, volvió y pagó con su saldo. Quedaron dos pedidos
--   iguales: el pagado (#611) y el del QR (#610), "para confirmar".
--   Confirmar el que sobra regala una cuenta.
--
--   Eso lo arregla la tienda (js/tienda.js): el carrito paga el pedido que
--   ese navegador ya tenía sin pagar. Pero de octubre a diciembre hubo 6
--   duplicados más, por QR, que el navegador no puede evitar solo:
--     · 3 con unos 3 segundos entre uno y otro: se armó dos veces porque la
--       página se cargó de nuevo, o se cortó internet, antes de que llegara
--       la respuesta con el número.
--     · 3 a los minutos: empezó en un navegador (el de TikTok o Facebook) y
--       siguió en otro, que no sabe lo que hizo el primero.
--
-- LO QUE HACE
--   1. crear_compra_una_vez: arma el pedido con la sesión del perfil. Si ese
--      perfil ya tiene uno IGUAL (los mismos productos y cantidades), entero
--      sin pagar y de hace menos de 3 horas, devuelve ese. crear_compra
--      queda como está: esta la llama.
--   2. El aviso de una venta con saldo dice lo que pasó: "Pedido #611
--      entregado · pagado con saldo", qué compró, y que no hay que confirmar.
--   3. Es el único que llega. El "Pedido nuevo" de alguien con saldo de sobra
--      espera 5 minutos: si en ese rato lo paga con su saldo, no sale. Y si
--      ya había salido, se borra del chat.
--   4. Y llega siempre. Telegram a veces tarda más de 1 segundo en atender,
--      que es lo que esperaba la base: desde septiembre falló así el primer
--      intento de 1 de cada 12 avisos. "Pedido nuevo" insiste al minuto; el
--      de saldo se mandaba una sola vez, mientras el cliente esperaba. Ahora
--      sale con el mismo reloj, y se le da más tiempo para atender.
--
-- No toca los pedidos ni los saldos que ya hay. Se puede correr más de una
-- vez.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Armar el pedido, una sola vez
-- ------------------------------------------------------------
-- p_total  lo que está viendo el cliente. Uno de antes que cuesta más no se
--          retoma: bajó el precio y va uno nuevo, con el de ahora.
-- p_otra   quiere otro igual, a propósito.
-- Solo mira los pedidos del dueño de la sesión: con el token de un pedido se
-- ven sus cuentas, así que nunca se busca por nombre ni por WhatsApp.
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
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_perfil  public.perfiles%rowtype;
  v_pide    text;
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

  -- De a uno por perfil: si la misma compra llega dos veces a la vez, la
  -- segunda espera acá y encuentra la primera ya armada.
  perform 1 from public.perfiles f where f.id = v_perfil.id for update;

  if not coalesce(p_otra, false) and jsonb_typeof(p_items) = 'array' then
    -- Lo que pide: cada producto con cuántos, sin importar el orden (con los
    -- mismos topes que crear_compra)
    select string_agg(x.producto || 'x' || x.n, '|' order by x.producto)
      into v_pide
    from (
      select lower(i->>'producto_id') as producto,
             sum(greatest(1, least(10, coalesce((i->>'cantidad')::integer, 1)))) as n
      from jsonb_array_elements(p_items) i
      group by 1
    ) x;

    select g.grupo, g.total, g.cuantos, g.numero
      into v_grupo, v_total, v_cuantos, v_numero
    from (
      select l.grupo, sum(l.total) as total, sum(l.n)::integer as cuantos, min(l.numero) as numero,
             string_agg(l.producto || 'x' || l.n, '|' order by l.producto) as tiene
      from (
        select p.grupo, p.producto_id::text as producto, count(*) as n,
               sum(p.precio) as total, min(p.numero) as numero
        from public.pedidos p
        where p.perfil_id = v_perfil.id
          and p.estado = 'esperando_pago'
          and p.creado_en > now() - interval '3 hours'
          and p.grupo is not null and p.producto_id is not null and not p.prueba
        group by 1, 2
      ) l
      group by 1
    ) g
    where g.tiene = v_pide
      and (p_total is null or g.total <= p_total + 0.009)
      -- entero sin pagar: con una parte entregada o cancelada ya es otra cosa
      and not exists (select 1 from public.pedidos o
                      where o.grupo = g.grupo and o.estado <> 'esperando_pago')
    order by g.numero desc
    limit 1;

    if v_grupo is not null then
      select p.token into v_token from public.pedidos p
      where p.grupo = v_grupo order by p.numero limit 1;
      return query select v_token, v_grupo, v_total::numeric, v_cuantos, v_numero, true;
      return;
    end if;
  end if;

  select c.token, c.grupo, c.total, c.cuantos
    into v_token, v_grupo, v_total, v_cuantos
  from public.crear_compra(p_items, p_nombre, p_whatsapp, p_email, p_renovar, null) c;

  -- Queda en su perfil desde ya: es lo que permite encontrarlo la próxima vez
  update public.pedidos p set perfil_id = v_perfil.id where p.grupo = v_grupo;
  select min(p.numero) into v_numero from public.pedidos p where p.grupo = v_grupo;

  return query select v_token, v_grupo, v_total::numeric, v_cuantos, v_numero, false;
end;
$$;

comment on function public.crear_compra_una_vez(text, jsonb, text, text, text, boolean, numeric, boolean) is
  'crear_compra con la sesión del perfil: si ya tiene un pedido igual sin pagar de hace menos de 3 horas, devuelve ese (repetida = true) en vez de armar otro.';

revoke all on function public.crear_compra_una_vez(text, jsonb, text, text, text, boolean, numeric, boolean) from public;
grant execute on function public.crear_compra_una_vez(text, jsonb, text, text, text, boolean, numeric, boolean)
  to anon, authenticated, service_role;


-- ------------------------------------------------------------
-- 2. Qué dice el aviso de una venta con saldo
-- ------------------------------------------------------------
-- Cuánto se cobró, cuánto le quedó y quién fue salen del movimiento de su
-- billetera.
create or replace function public.aviso_de_venta_con_saldo(p_grupo uuid)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_cobro     public.movimientos%rowtype;
  v_quien     public.perfiles%rowtype;
  v_numero    bigint;
  v_productos text;
  v_faltan    text;      -- pagado y sin stock: va por WhatsApp
  v_juego     boolean;   -- recarga de juego: la hacés vos
  v_activar   boolean;   -- "a correo de cliente": se activa en su cuenta
  v_correo    text;
begin
  select * into v_cobro from public.movimientos m
  where m.grupo = p_grupo and m.tipo = 'compra'
  order by m.id desc limit 1;

  select * into v_quien from public.perfiles where id = v_cobro.perfil_id;

  select min(p.numero),
         string_agg(p.producto_nombre, ', ' order by p.numero)
           filter (where p.estado = 'sin_stock' and p.juego_id is null and not p.pide_correo),
         coalesce(bool_or(p.estado = 'sin_stock' and p.juego_id is not null), false),
         coalesce(bool_or(p.estado = 'sin_stock' and p.juego_id is null and p.pide_correo), false),
         max(nullif(p.cliente_email, ''))
    into v_numero, v_faltan, v_juego, v_activar, v_correo
  from public.pedidos p where p.grupo = p_grupo;

  select string_agg(case when x.renglones > 1 then '· ' else '' end || x.linea, chr(10) order by x.numero)
    into v_productos
  from (
    select p.producto_nombre
             || coalesce(' · ' || p.plan_dias || case when p.plan_dias = 1 then ' día' else ' días' end, '')
             || case when count(*) > 1 then ' × ' || count(*) else '' end as linea,
           min(p.numero)   as numero,
           count(*) over () as renglones
    from public.pedidos p
    where p.grupo = p_grupo and p.metodo_pago = 'saldo'
    group by p.producto_nombre, p.plan_dias
  ) x;

  return
    case when v_faltan is not null or v_activar then 'Pedido #' || v_numero || ' pagado con saldo · falta entregar'
         when v_juego                           then 'Recarga #' || v_numero || ' pagada con saldo · falta hacerla'
         else                                        'Pedido #' || v_numero || ' entregado · pagado con saldo'
    end || chr(10) || v_productos || chr(10) || chr(10)
    || 'Total: ' || to_char(-v_cobro.monto, 'FM999999990.00') || ' Bs' || chr(10)
    || 'Pago: con su saldo (le quedan ' || to_char(v_cobro.saldo, 'FM999999990.00') || ' Bs)' || chr(10)
    || 'Cliente: ' || v_quien.usuario || ' · +' || v_quien.whatsapp
    || case when v_activar then chr(10) || 'Correo: ' || coalesce(v_correo, 'todavía no lo escribió, fijate en Ventas') else '' end
    || chr(10) || chr(10)
    || case when v_faltan is null and not v_juego and not v_activar
            then 'Ya está cobrado y entregado: no hay que confirmar nada.'
            else concat_ws(' ',
                   'Ya está cobrado.',
                   case when v_faltan is not null then 'Sin stock de ' || v_faltan || ': va por WhatsApp.' end,
                   case when v_activar then 'Se activa en el correo del cliente.' end,
                   case when v_juego then 'Recarga de juego: la hacés vos.' end,
                   case when not v_juego then 'Después tocá Listo en Ventas.'
                        when v_faltan is null and not v_activar then 'Después tocá Recarga hecha en Ventas.'
                        else 'Después cerralas en Ventas.' end)
       end;
end;
$$;

revoke all on function public.aviso_de_venta_con_saldo(uuid) from public, anon, authenticated;


-- pagar_con_saldo: la misma de siempre (31, 34, 35, 37 y 41), menos el aviso.
-- Ya no habla con Telegram mientras el cliente espera: deja la venta sin
-- avisar y la manda avisar_ventas_con_saldo. El pago termina antes, y una
-- demora de Telegram no lo puede cortar.
create or replace function public.pagar_con_saldo(p_sesion text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil     public.perfiles%rowtype;
  v_grupo      uuid;
  v_pendientes integer;
  v_total      numeric(10,2);
  v_prueba     boolean;
  v_numero     bigint;
  v_rol        text;
  v_res        jsonb;
  v_nuevo      numeric(10,2);
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;
  if coalesce(p_token, '') !~ '^[0-9a-f]{32,128}$' then
    return jsonb_build_object('ok', false, 'error', 'No encontramos ese pedido');
  end if;

  select p.grupo into v_grupo from public.pedidos p where p.token = p_token;
  if v_grupo is null then
    return jsonb_build_object('ok', false, 'error', 'No encontramos ese pedido');
  end if;

  -- El perfil y el pedido, bloqueados hasta terminar: dos toques a la vez
  -- cobran una sola vez
  select * into v_perfil from public.perfiles where id = v_perfil.id for update;
  perform 1 from public.pedidos where grupo = v_grupo for update;

  select count(*) filter (where estado = 'esperando_pago'),
         coalesce(sum(precio) filter (where estado = 'esperando_pago'), 0),
         bool_or(prueba),
         min(numero)
    into v_pendientes, v_total, v_prueba, v_numero
  from public.pedidos where grupo = v_grupo;

  if v_prueba then
    return jsonb_build_object('ok', false, 'error', 'En modo prueba no se paga con saldo');
  end if;
  if v_pendientes = 0 then
    return jsonb_build_object('ok', false, 'error', 'Este pedido ya no está esperando el pago');
  end if;
  if v_perfil.saldo < v_total then
    return jsonb_build_object('ok', false, 'error', 'saldo',
                              'falta', v_total - v_perfil.saldo, 'saldo', v_perfil.saldo);
  end if;

  v_nuevo := v_perfil.saldo - v_total;
  update public.perfiles set saldo = v_nuevo where id = v_perfil.id;
  insert into public.movimientos (perfil_id, tipo, monto, saldo, detalle, grupo, por)
  values (v_perfil.id, 'compra', -v_total, v_nuevo, 'Pedido #' || v_numero, v_grupo, 'cliente');

  update public.pedidos
  set metodo_pago      = 'saldo',
      cliente_nombre   = coalesce(nullif(cliente_nombre, ''), v_perfil.usuario),
      cliente_whatsapp = coalesce(nullif(cliente_whatsapp, ''), v_perfil.whatsapp)
  where grupo = v_grupo and estado = 'esperando_pago';

  -- Queda en su perfil. Y sin avisar, aunque ya hubiera salido el "Pedido
  -- nuevo": lo que vale ahora es que está pagado con saldo. Con ese aviso
  -- apagado (Billeteras) no se avisa nada: es lo que se eligió
  update public.pedidos
  set perfil_id  = coalesce(perfil_id, v_perfil.id),
      avisado_en = case when metodo_pago = 'saldo' and public.aviso_billetera_prendido('ventas_saldo')
                        then null
                        else coalesce(avisado_en, now()) end
  where grupo = v_grupo;

  -- Entrega con la misma función de siempre (marca quién confirmó)
  v_rol := current_setting('request.jwt.claim.role', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_res := public.confirmar_compra(v_grupo, 'saldo', 'saldo:' || v_perfil.usuario);
  perform set_config('request.jwt.claim.role', coalesce(v_rol, ''), true);

  return jsonb_build_object('ok', true, 'total', v_total, 'saldo', v_nuevo,
                            'entregados', coalesce((v_res->>'entregados')::int, 0),
                            'sin_stock',  coalesce((v_res->>'sin_stock')::int, 0));
end;
$$;


-- ------------------------------------------------------------
-- 3. Que llegue ese solo, y que llegue siempre
-- ------------------------------------------------------------
-- El número del mensaje de "Pedido nuevo" en Telegram: hace falta para
-- poder borrarlo.
alter table public.pedidos add column if not exists aviso_mensaje bigint;
comment on column public.pedidos.aviso_mensaje is
  'Número del mensaje "Pedido nuevo" en Telegram. Si el pedido se paga con saldo, se borra del chat (avisar_ventas_con_saldo).';


-- La llama avisar_pedidos_nuevos, cada minuto: primero avisa las ventas con
-- saldo que faltan, y después borra del chat el "Pedido nuevo" que ya había
-- salido por la misma compra. En ese orden: nunca queda sin ninguno. Lo que
-- Telegram no contesta se vuelve a probar al minuto siguiente.
create or replace function public.avisar_ventas_con_saldo()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token   text;
  v_chat    text;
  v_venta   record;
  v_viejo   record;
  v_estado  integer;
  v_cuantos integer := 0;
begin
  select valor into v_token from public.ajustes where clave = 'telegram_token';
  select valor into v_chat  from public.ajustes where clave = 'telegram_chat';
  if v_token is null or v_chat is null then
    return 0;
  end if;

  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '5000');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '8000');

  for v_venta in
    select p.grupo, min(p.numero) as numero
    from public.pedidos p
    where p.metodo_pago = 'saldo'
      and p.avisado_en is null
      and p.pagado_en > now() - interval '1 day'
      and exists (select 1 from public.movimientos m where m.grupo = p.grupo and m.tipo = 'compra')
    group by p.grupo
    order by 2
  loop
    v_estado := null;
    begin
      select h.status into v_estado
      from extensions.http_post(
             'https://api.telegram.org/bot' || v_token || '/sendMessage',
             jsonb_build_object(
               'chat_id', v_chat,
               'text',    public.aviso_de_venta_con_saldo(v_venta.grupo),
               'disable_web_page_preview', true)::text,
             'application/json') h;
    exception when others then
      v_estado := null;
    end;

    if v_estado between 200 and 299 then
      update public.pedidos set avisado_en = now()
      where grupo = v_venta.grupo and metodo_pago = 'saldo' and avisado_en is null;
      v_cuantos := v_cuantos + 1;
    end if;
  end loop;

  for v_viejo in
    select p.aviso_mensaje as mensaje, array_agg(p.id) as ids
    from public.pedidos p
    where p.aviso_mensaje is not null
      and p.metodo_pago = 'saldo'
      and p.avisado_en is not null
      and p.pagado_en > now() - interval '2 days'
    group by 1
  loop
    v_estado := null;
    begin
      select h.status into v_estado
      from extensions.http_post(
             'https://api.telegram.org/bot' || v_token || '/deleteMessage',
             jsonb_build_object('chat_id', v_chat, 'message_id', v_viejo.mensaje)::text,
             'application/json') h;
    exception when others then
      v_estado := null;
    end;

    -- 400: ya no estaba (lo borraste vos), o pasaron más de 48 horas y
    -- Telegram no deja. No se insiste
    if v_estado between 200 and 299 or v_estado = 400 then
      update public.pedidos set aviso_mensaje = null where id = any(v_viejo.ids);
    end if;
  end loop;

  return v_cuantos;
end;
$$;

revoke all on function public.avisar_ventas_con_saldo() from public, anon, authenticated;


-- avisar_pedidos_nuevos (la del 37). Cambia esto y nada más:
--   · manda también las ventas con saldo (la función de arriba);
--   · un pedido que todavía se puede pagar con saldo espera 5 minutos;
--   · guarda el número del mensaje, y le da más tiempo a Telegram.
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
      case when v_compra.cuantos = 1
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
    end if;
  end loop;

  return v_cuantos;
end;
$$;


-- Los demás avisos (recargas de billetera, pagos de Binance) usan esta. Es la
-- del 17 con más tiempo para que Telegram atienda. El total queda en 2,5
-- segundos: la tienda corta cualquier pedido a los 3, y no puede ser que por
-- avisarte se le pierda la recarga al cliente.
create or replace function public.enviar_telegram(p_texto text)
returns boolean
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_token  text;
  v_chat   text;
  v_estado integer;
begin
  select valor into v_token from public.ajustes where clave = 'telegram_token';
  select valor into v_chat  from public.ajustes where clave = 'telegram_chat';
  if v_token is null or v_chat is null then
    return false;
  end if;

  perform extensions.http_set_curlopt('CURLOPT_CONNECTTIMEOUT_MS', '2000');
  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '2500');
  begin
    select (extensions.http_post(
              'https://api.telegram.org/bot' || v_token || '/sendMessage',
              jsonb_build_object('chat_id', v_chat, 'text', p_texto,
                                 'disable_web_page_preview', true)::text,
              'application/json')).status
      into v_estado;
  exception when others then
    return false;
  end;
  return v_estado between 200 and 299;
end;
$$;
