-- ============================================================
-- TIAGO STORE · 37. Las recargas de juegos, como pedidos
-- ============================================================
-- Antes, "Comprar ahora" en recarga-juegos.html mandaba a pagar-qr.html
-- con el paquete y el PRECIO en el link: no quedaba ningún pedido, no
-- aparecía en Ventas, y el precio se podía cambiar a mano en la barra de
-- direcciones. Ahora:
--   · crear_pedido_juego() arma un pedido de verdad, con el precio de la
--     base (el de juegos.paquetes), y el ID del jugador escrito en el
--     nombre del pedido: lo ves en Ventas, en Telegram y en el chat;
--   · se paga con el QR o con el saldo del perfil (pagar_con_saldo, que
--     ya existía), y entra a Ventas como cualquier pedido.
--
-- LA ENTREGA ES A MANO
--   Una recarga no es una cuenta del stock: la hacés vos. Al confirmar el
--   pago (o al pagar con saldo) el pedido queda "sin_stock", que en todo
--   el sistema ya quiere decir "pagado, falta entregarlo a mano": sale
--   urgente en Ventas con "Listo", y en Telegram con "Ya lo entregué". Lo
--   que cambia son las palabras: donde el pedido es de un juego se dice
--   "recarga" y no "sin stock".
-- ============================================================

alter table public.pedidos
  add column if not exists juego_id    uuid references public.juegos(id) on delete set null,
  add column if not exists datos_juego jsonb;

create index if not exists pedidos_juego_idx
  on public.pedidos (creado_en) where juego_id is not null;


-- ------------------------------------------------------------
-- crear_pedido_juego: el pedido de una recarga
-- ------------------------------------------------------------
-- El paquete se busca por su grupo y su nombre (el orden de la lista lo
-- cambia el panel). El precio sale de la base, nunca del navegador.
-- Lo que pide el juego:
--   · necesita_cuenta    → el correo de la cuenta (la contraseña se pide
--                          por WhatsApp, no se guarda acá)
--   · necesita_server_id → ID y servidor (solo números)
--   · paquete necesitaEmail → un correo
--   · si no               → el ID del jugador
create or replace function public.crear_pedido_juego(
  p_juego    uuid,
  p_grupo    text,
  p_paquete  text,
  p_id       text default null,
  p_servidor text default null,
  p_correo   text default null,
  p_nombre   text default null,
  p_whatsapp text default null,
  p_prueba   text default null)
returns table(token text, grupo uuid, total numeric, numero bigint)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_juego    public.juegos%rowtype;
  v_paq      jsonb;
  v_precio   numeric(10,2);
  v_id       text := btrim(coalesce(p_id, ''));
  v_servidor text := btrim(coalesce(p_servidor, ''));
  v_correo   text := lower(btrim(coalesce(p_correo, '')));
  v_detalle  text;
  v_pide_clave boolean := false;
  v_token    text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_grupo    uuid := gen_random_uuid();
  v_numero   bigint;
  v_prueba   boolean := false;
  c_correo   constant text := '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$';
begin
  select * into v_juego from public.juegos j where j.id = p_juego and j.activo;
  if not found then
    raise exception 'Ese juego no está disponible' using errcode = '22023';
  end if;

  select x into v_paq
  from jsonb_array_elements(v_juego.paquetes) x
  where x->>'nombre' = p_paquete and coalesce(x->>'grupo', '') = coalesce(p_grupo, '')
  limit 1;
  if v_paq is null then
    select x into v_paq from jsonb_array_elements(v_juego.paquetes) x
    where x->>'nombre' = p_paquete limit 1;
  end if;
  if v_paq is null then
    raise exception 'Ese paquete ya no está: elegí otro' using errcode = '22023';
  end if;
  if coalesce((v_paq->>'consultar')::boolean, false) then
    raise exception 'Ese paquete se consulta por WhatsApp' using errcode = '22023';
  end if;

  v_precio := round(nullif(v_paq->>'precio', '')::numeric, 2);
  if v_precio is null or v_precio <= 0 then
    raise exception 'Ese paquete no tiene precio: consultalo por WhatsApp' using errcode = '22023';
  end if;

  if v_juego.necesita_cuenta then
    if length(v_correo) > 120 or v_correo !~ c_correo then
      raise exception 'Escribí el correo de tu cuenta del juego' using errcode = '22023';
    end if;
    v_detalle := '[Correo: ' || v_correo || ' · contraseña por WhatsApp]';
    v_pide_clave := true;
  elsif v_juego.necesita_server_id then
    if v_id !~ '^[0-9]{4,20}$' or v_servidor !~ '^[0-9]{3,10}$' then
      raise exception 'Revisá tu ID y tu servidor: solo números' using errcode = '22023';
    end if;
    v_detalle := '[ID: ' || v_id || ' | Servidor: ' || v_servidor || ']';
  elsif coalesce((v_paq->>'necesitaEmail')::boolean, false) then
    if length(v_correo) > 120 or v_correo !~ c_correo then
      raise exception 'Escribí tu correo' using errcode = '22023';
    end if;
    v_detalle := '[Correo: ' || v_correo || ']';
  else
    if char_length(v_id) not between 4 and 40 or v_id ~ '[[:cntrl:]<>]' then
      raise exception 'Revisá tu ID del juego' using errcode = '22023';
    end if;
    v_detalle := '[ID: ' || v_id || ']';
  end if;

  -- Modo prueba: igual que crear_compra, solo con la clave del panel
  if coalesce(p_prueba, '') <> '' then
    if not public.es_clave_de_prueba(p_prueba) then
      raise exception 'El modo prueba ya no vale: volvé a entrar desde el panel';
    end if;
    v_prueba := true;
  end if;

  -- Un freno contra el que aprieta mil veces: una tienda de verdad no
  -- recibe 30 recargas por minuto
  if (select count(*) from public.pedidos p
      where p.juego_id is not null and p.creado_en > now() - interval '1 minute') >= 30 then
    raise exception 'Demasiados pedidos en este momento, probá en un rato' using errcode = '54000';
  end if;

  insert into public.pedidos (
    producto_id, producto_nombre, precio,
    cliente_nombre, cliente_whatsapp, cliente_email, token, grupo,
    renovar, plan_dias, prueba, juego_id, datos_juego
  ) values (
    null,
    left(v_juego.nombre || ' — ' || (v_paq->>'nombre') || ' ' || v_detalle, 200),
    v_precio,
    left(btrim(coalesce(p_nombre, '')), 80), left(btrim(coalesce(p_whatsapp, '')), 30), '',
    v_token, v_grupo,
    false, null, v_prueba, v_juego.id,
    jsonb_build_object(
      'juego', v_juego.nombre, 'paquete', v_paq->>'nombre',
      'id', nullif(v_id, ''), 'servidor', nullif(v_servidor, ''),
      'correo', nullif(v_correo, ''), 'pide_clave', v_pide_clave)
  )
  returning pedidos.numero into v_numero;

  return query select v_token, v_grupo, v_precio::numeric, v_numero;
end;
$$;

revoke execute on function public.crear_pedido_juego(uuid, text, text, text, text, text, text, text, text) from public;
grant  execute on function public.crear_pedido_juego(uuid, text, text, text, text, text, text, text, text) to anon, authenticated;


-- ------------------------------------------------------------
-- ver_mi_compra: igual que antes, y cada línea dice si es un juego
-- ------------------------------------------------------------
-- "juego": la página de pago y Mis compras hablan de "tu recarga" y no
-- de "tu cuenta". "pide_clave": el mensaje de WhatsApp le recuerda que
-- mande la contraseña de su cuenta del juego por el chat.
create or replace function public.ver_mi_compra(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_pedido    public.pedidos%rowtype;
  v_lineas    jsonb;
  v_total     numeric(10,2);
  v_descuento numeric(10,2);
begin
  if p_token is null or length(p_token) < 32 then
    return jsonb_build_object('error', 'token invalido');
  end if;

  select * into v_pedido from public.pedidos where token = p_token;
  if not found then
    return jsonb_build_object('error', 'no existe');
  end if;

  select
    jsonb_agg(jsonb_build_object(
      'numero',       p.numero,
      'producto',     p.producto_nombre,
      'producto_id',  p.producto_id,
      'precio',       p.precio,
      'descuento',    p.descuento,
      'estado',       p.estado,
      'entregado_en', p.entregado_en,
      'dias',         p.plan_dias,
      'dias_plan',    (select public.dias_del_plan(pr.nombre, pr.suscripcion)
                       from public.productos pr where pr.id = p.producto_id),
      'vence',        p.suscripcion_vence_en,
      'juego',        p.juego_id is not null,
      'pide_clave',   coalesce((p.datos_juego->>'pide_clave')::boolean, false),
      'credenciales', case when p.estado = 'entregado' then (
        select c.credenciales from public.cuentas c
        where c.pedido_id = p.id and c.estado = 'entregada' limit 1
      ) else null end
    ) order by p.numero),
    sum(p.precio),
    sum(p.descuento)
  into v_lineas, v_total, v_descuento
  from public.pedidos p
  where (v_pedido.grupo is not null and p.grupo = v_pedido.grupo)
     or (v_pedido.grupo is null     and p.id    = v_pedido.id);

  return jsonb_build_object(
    'numero',     v_pedido.numero,
    'grupo',      v_pedido.grupo,
    'total',      v_total,
    'descuento',  coalesce(v_descuento, 0),
    'moneda',     v_pedido.moneda,
    'metodo',     coalesce(v_pedido.metodo_pago, 'qr'),
    'usdt_bs',    v_pedido.usdt_bs,
    'usdt_monto', v_pedido.usdt_monto,
    'vence_en',   v_pedido.vence_en,
    'creado_en',  v_pedido.creado_en,
    'prueba',     v_pedido.prueba,
    'lineas',     coalesce(v_lineas, '[]'::jsonb)
  );
end;
$$;


-- ------------------------------------------------------------
-- avisar_pedidos_nuevos: una recarga no es "sin stock"
-- ------------------------------------------------------------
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
  v_cuantos integer := 0;
begin
  select valor into v_token from public.ajustes where clave = 'telegram_token';
  select valor into v_chat  from public.ajustes where clave = 'telegram_chat';

  if v_token is null or v_chat is null then
    return 0;
  end if;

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
      and p.creado_en > now() - interval '1 day'
      and p.creado_en < now() - interval '5 seconds'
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
      select (extensions.http_post(
                'https://api.telegram.org/bot' || v_token || '/sendMessage',
                v_mensaje::text,
                'application/json')).status
        into v_estado;
    exception when others then
      v_estado := null;
    end;

    if v_estado between 200 and 299 then
      update public.pedidos set avisado_en = now() where id = any(v_compra.ids);
      v_cuantos := v_cuantos + 1;
    end if;
  end loop;

  return v_cuantos;
end;
$$;


-- ------------------------------------------------------------
-- confirmar_desde_telegram: con recargas, se dice "hacé la recarga"
-- ------------------------------------------------------------
create or replace function public.confirmar_desde_telegram(p_compra uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_es_grupo   boolean;
  v_antes      integer;
  v_total      integer;
  v_entregados integer;
  v_sin_stock  integer;
  v_cancelados integer;
  v_faltan     text;
  v_juegos     text;
  v_nuevas     integer;
  v_numero     integer;
  v_nombre     text;
  v_wa         text;
  v_hora       text := to_char(now() at time zone 'America/La_Paz', 'HH24:MI');
begin
  if not public.telegram_confirma() then
    return jsonb_build_object(
      'texto', 'Confirmar desde Telegram está apagado: no se tocó nada. ' ||
               'Confirmalo desde el panel (Ventas).',
      'corto', 'Apagado: confirmalo desde el panel.');
  end if;

  v_es_grupo := exists (select 1 from public.pedidos where grupo = p_compra);

  if not v_es_grupo and not exists (select 1 from public.pedidos where id = p_compra) then
    return jsonb_build_object(
      'texto', 'No encontré ese pedido: revisalo en el panel.',
      'corto', 'No encontré ese pedido.');
  end if;

  if exists (select 1 from public.pedidos
             where (grupo = p_compra or id = p_compra)
               and metodo_pago in ('binance', 'bsc')) then
    return jsonb_build_object(
      'texto', 'Este pedido se paga con Binance: se confirma solo cuando llega el pago. No se tocó nada.',
      'corto', 'Es de Binance: se confirma solo.');
  end if;

  select count(*) filter (where estado = 'entregado') into v_antes
  from public.pedidos where grupo = p_compra or id = p_compra;

  if v_es_grupo then
    perform public.confirmar_compra(p_compra, null, 'telegram');
  else
    perform public.confirmar_pago(p_compra, null, 'telegram');
  end if;

  select count(*),
         count(*) filter (where estado = 'entregado'),
         count(*) filter (where estado = 'sin_stock'),
         count(*) filter (where estado = 'cancelado'),
         string_agg(distinct producto_nombre, ', ') filter (where estado = 'sin_stock' and juego_id is null),
         string_agg(distinct producto_nombre, ', ') filter (where estado = 'sin_stock' and juego_id is not null),
         min(numero),
         max(nullif(cliente_nombre, '')),
         max(nullif(cliente_whatsapp, ''))
    into v_total, v_entregados, v_sin_stock, v_cancelados, v_faltan, v_juegos,
         v_numero, v_nombre, v_wa
  from public.pedidos where grupo = p_compra or id = p_compra;

  v_nuevas := v_entregados - v_antes;

  if v_cancelados = v_total then
    return jsonb_build_object(
      'texto', 'Este pedido está cancelado: no se entregó nada.',
      'corto', 'Está cancelado: no se entregó nada.');
  end if;

  if v_sin_stock > 0 then
    v_wa := regexp_replace(coalesce(v_wa, ''), '\D', '', 'g');
    if length(v_wa) = 8 then v_wa := '591' || v_wa; end if;

    return jsonb_build_object(
      'texto', 'Pago confirmado a las ' || v_hora || '. '
               || case when v_nuevas > 0 then v_nuevas || ' entregada(s) del stock. ' else '' end
               || case when v_faltan is not null
                       then 'No hay cuentas libres de ' || v_faltan || ': mandásela por WhatsApp. ' else '' end
               || case when v_juegos is not null
                       then 'Hacé la recarga: ' || v_juegos || '. ' else '' end
               || 'Después tocá Ya lo entregué por WhatsApp.',
      'corto', case when v_faltan is null then 'Pago confirmado. Hacé la recarga.'
                    else 'Pago confirmado. Sin stock: va por WhatsApp.' end,
      'sin_stock', true,
      'whatsapp', nullif(v_wa, ''),
      'mensaje_wa', 'Hola' || coalesce(' ' || v_nombre, '') ||
                    ', te escribimos de Tiago Store por tu pedido #' || v_numero || ': ' ||
                    coalesce(v_faltan, v_juegos) ||
                    case when v_faltan is null
                         then '. Ya confirmamos tu pago y estamos haciendo tu recarga.'
                         else '. Ya confirmamos tu pago y te pasamos tu cuenta por acá.' end);
  end if;

  if v_nuevas > 0 then
    return jsonb_build_object(
      'texto', 'Entregado a las ' || v_hora || ' (' || v_nuevas ||
               case when v_nuevas = 1 then ' cuenta' else ' cuentas' end ||
               '). El cliente ya lo ve en su página.',
      'corto', 'Entregado.');
  end if;

  if v_entregados = v_total - v_cancelados then
    return jsonb_build_object(
      'texto', 'Ya estaba entregado: no se tocó nada.',
      'corto', 'Ya estaba entregado.');
  end if;

  return jsonb_build_object(
    'texto', 'No se pudo entregar: revisalo en el panel.',
    'corto', 'No se pudo entregar: revisalo en el panel.');
end;
$$;


-- ------------------------------------------------------------
-- pagar_con_saldo: el aviso de Telegram dice "hacé la recarga"
-- ------------------------------------------------------------
-- Igual que en 35; cambia solo el texto del aviso cuando la compra tiene
-- una recarga de juego (o una cuenta sin stock): qué hay que hacer a mano.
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
  v_faltan     text;
  v_juegos     text;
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

  -- La compra es de quien la paga: queda en su perfil (si no era de otro).
  -- Y ya está avisada: el aviso de esta venta es el de "Venta con saldo"
  -- de abajo, no el de "pedido nuevo" de avisar_pedidos_nuevos() (que la
  -- mostraba como si faltara cobrar).
  update public.pedidos
  set perfil_id  = coalesce(perfil_id, v_perfil.id),
      avisado_en = coalesce(avisado_en, now())
  where grupo = v_grupo;

  v_rol := current_setting('request.jwt.claim.role', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_res := public.confirmar_compra(v_grupo, 'saldo', 'saldo:' || v_perfil.usuario);
  perform set_config('request.jwt.claim.role', coalesce(v_rol, ''), true);

  -- Lo que queda para hacer a mano: cuentas sin stock y recargas de juegos
  select string_agg(producto_nombre, ', ' order by numero) filter (where juego_id is null),
         string_agg(producto_nombre, ', ' order by numero) filter (where juego_id is not null)
    into v_faltan, v_juegos
  from public.pedidos where grupo = v_grupo and estado = 'sin_stock';

  if public.aviso_billetera_prendido('ventas_saldo') then
  begin
    perform public.enviar_telegram(
      'Venta con saldo: pedido #' || v_numero || ' · ' || v_total || ' Bs' || chr(10) ||
      v_perfil.usuario || ' · WhatsApp +' || v_perfil.whatsapp || chr(10) ||
      case when v_faltan is null and v_juegos is null then 'Entregada sola'
           else concat_ws(chr(10),
                  case when v_faltan is not null then 'Sin stock: entregala vos por WhatsApp (' || v_faltan || ')' end,
                  case when v_juegos is not null then 'Recarga de juego: hacela vos → ' || v_juegos end,
                  'Después tocá Listo en Ventas.')
      end);
  exception when others then
    null;
  end;
  end if;

  return jsonb_build_object('ok', true, 'total', v_total, 'saldo', v_nuevo,
                            'entregados', coalesce((v_res->>'entregados')::int, 0),
                            'sin_stock',  coalesce((v_res->>'sin_stock')::int, 0));
end;
$$;
