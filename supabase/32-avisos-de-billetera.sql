-- ============================================================
-- TIAGO STORE · 32 · Los avisos de la billetera, con su interruptor
-- ============================================================
-- Aplicado con la migración:  avisos_de_billetera
--
-- Dos avisos nuevos de Telegram, cada uno con su interruptor en el panel
-- (Ajustes → Telegram, y también en Billeteras):
--   · recargas       "Recarga de billetera #12 · 50 Bs por QR..."
--   · ventas_saldo   "Venta con saldo: pedido #340 · 35 Bs..."
-- Se guardan en ajustes como aviso_recargas / aviso_ventas_saldo = 'no'
-- cuando están apagados. Sin la fila, prendidos.
--
-- Además, estado_billeteras(): lo que muestra arriba la vista
-- Billeteras (por revisar, saldo de los clientes, perfiles) y los dos
-- interruptores.
--
-- Reemplaza enviar_recarga y pagar_con_saldo de 31-perfiles-y-billetera.sql:
-- son las mismas, con el aviso adentro de un "si está prendido".
-- ============================================================

create or replace function public.aviso_billetera_prendido(p_aviso text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select valor from public.ajustes where clave = 'aviso_' || p_aviso), 'si') <> 'no';
$$;
revoke execute on function public.aviso_billetera_prendido(text) from public, anon, authenticated;

create or replace function public.estado_billeteras()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'por_revisar',  (select count(*) from public.recargas where estado = 'revisando'),
    'saldo_total',  (select coalesce(sum(saldo), 0) from public.perfiles),
    'perfiles',     (select count(*) from public.perfiles),
    'con_saldo',    (select count(*) from public.perfiles where saldo > 0),
    'acreditado_mes', (select coalesce(sum(monto), 0) from public.recargas
                       where estado = 'acreditada' and resuelta_en >= date_trunc('month', now())),
    'avisos', jsonb_build_object(
      'recargas',     public.aviso_billetera_prendido('recargas'),
      'ventas_saldo', public.aviso_billetera_prendido('ventas_saldo')));
end;
$$;

create or replace function public.poner_aviso_billetera(p_aviso text, p_prendido boolean)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  if coalesce(p_aviso, '') not in ('recargas', 'ventas_saldo') or p_prendido is null then
    raise exception 'No conozco ese aviso: %', p_aviso using errcode = '22023';
  end if;
  insert into public.ajustes (clave, valor)
  values ('aviso_' || p_aviso, case when p_prendido then 'si' else 'no' end)
  on conflict (clave) do update set valor = excluded.valor;
  return case when p_prendido then 'Prendido' else 'Apagado' end;
end;
$$;

revoke execute on function public.estado_billeteras()                   from public, anon;
revoke execute on function public.poner_aviso_billetera(text, boolean)  from public, anon;
grant  execute on function public.estado_billeteras()                   to authenticated;
grant  execute on function public.poner_aviso_billetera(text, boolean)  to authenticated;


-- ------------------------------------------------------------
-- Las dos funciones que avisan, con el interruptor
-- ------------------------------------------------------------
create or replace function public.enviar_recarga(p_sesion text, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_rec    public.recargas%rowtype;
  v_foto   text;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;

  select * into v_rec from public.recargas
  where id = p_id and perfil_id = v_perfil.id for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'No encontramos esa recarga');
  end if;
  if v_rec.estado <> 'sin_foto' then
    return jsonb_build_object('ok', true, 'numero', v_rec.numero);   -- ya estaba enviada
  end if;

  select o.name into v_foto from storage.objects o
  where o.bucket_id = 'comprobantes' and o.name like v_rec.id::text || '/%'
  limit 1;
  if v_foto is null then
    return jsonb_build_object('ok', false, 'error', 'Falta la foto del comprobante');
  end if;

  update public.recargas set foto = v_foto, estado = 'revisando', enviada_en = now()
  where id = v_rec.id;

  -- Te avisa por Telegram (si el aviso está prendido). Si Telegram no
  -- contesta, la recarga queda igual: la ves en el panel.
  if public.aviso_billetera_prendido('recargas') then
  begin
    perform public.enviar_telegram(
      'Recarga de billetera #' || v_rec.numero || chr(10) ||
      v_rec.monto || ' Bs' ||
      case when v_rec.metodo = 'binance'
           then ' por Binance' || coalesce(' (' || v_rec.usdt || ' USDT)', '')
           else ' por QR' end || chr(10) ||
      v_perfil.usuario || ' · WhatsApp +' || v_perfil.whatsapp ||
      case when v_rec.referencia <> '' then chr(10) || 'ID: ' || v_rec.referencia else '' end ||
      chr(10) || chr(10) || 'Revisá el comprobante en el panel → Billeteras');
  exception when others then
    null;
  end;
  end if;

  return jsonb_build_object('ok', true, 'numero', v_rec.numero);
end;
$$;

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

  -- Primero el saldo y después los pedidos, siempre en ese orden: dos
  -- toques seguidos (o dos pestañas) esperan uno al otro y el segundo ya
  -- encuentra el pedido pagado.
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

  -- La entrega de siempre, presentándose como el servidor solo para esta
  -- llamada (ver el encabezado de 31-perfiles-y-billetera.sql)
  v_rol := current_setting('request.jwt.claim.role', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_res := public.confirmar_compra(v_grupo, 'saldo', 'saldo:' || v_perfil.usuario);
  perform set_config('request.jwt.claim.role', coalesce(v_rol, ''), true);

  if public.aviso_billetera_prendido('ventas_saldo') then
  begin
    perform public.enviar_telegram(
      'Venta con saldo: pedido #' || v_numero || ' · ' || v_total || ' Bs' || chr(10) ||
      v_perfil.usuario || ' · WhatsApp +' || v_perfil.whatsapp || chr(10) ||
      case when coalesce((v_res->>'sin_stock')::int, 0) > 0
           then 'Sin stock: entregala vos por WhatsApp'
           else 'Entregada sola' end);
  exception when others then
    null;
  end;
  end if;

  return jsonb_build_object('ok', true, 'total', v_total, 'saldo', v_nuevo,
                            'entregados', coalesce((v_res->>'entregados')::int, 0),
                            'sin_stock',  coalesce((v_res->>'sin_stock')::int, 0));
end;
$$;
