-- ============================================================
-- TIAGO STORE · 34. Las compras quedan en el perfil
-- ============================================================
-- Hasta acá el historial vivía solo en el navegador (js/historial.js):
-- si el cliente entraba a su perfil desde otro celular, no veía nada.
-- Ahora cada compra se anota en el perfil del que la hizo, y la lista
-- sale de la base: entra con su usuario en cualquier lado y están ahí
-- sus cuentas compradas.
--
-- CÓMO SE ATA UNA COMPRA A UN PERFIL
--   · Pagada con saldo: pagar_con_saldo la anota sola (sabe quién paga).
--   · Comprada con la sesión abierta: la tienda llama a ligar_compras
--     con el token del pedido apenas lo crea.
--   · Comprada antes de tener perfil (o sin entrar): al entrar desde ESE
--     celular, la tienda manda los tokens que guardó y se atan las que
--     llevan su mismo WhatsApp.
--
-- POR QUÉ NO SE JUNTAN SOLO POR EL NÚMERO
--   El WhatsApp del perfil no está verificado: cualquiera puede crear un
--   perfil con el número de otro. Si las compras se ataran por número,
--   ese alguien vería las contraseñas de las cuentas del otro. Por eso
--   hace falta el token (solo lo tiene el que compró) y, para compras
--   viejas, además el mismo WhatsApp.
--
-- Una compra atada a un perfil no se mueve a otro.
-- ============================================================

alter table public.pedidos
  add column if not exists perfil_id uuid references public.perfiles(id) on delete set null;

create index if not exists pedidos_perfil_idx
  on public.pedidos (perfil_id, creado_en desc) where perfil_id is not null;


-- ------------------------------------------------------------
-- ligar_compras: ata al perfil las compras de esos tokens
-- ------------------------------------------------------------
-- Se ata la compra entera (todo el grupo del token) si:
--   · todavía no es de nadie, y
--   · se hizo hace menos de un día (la acaba de comprar, con la sesión
--     abierta) o lleva el mismo WhatsApp del perfil.
-- Las de prueba no se atan. Hasta 60 tokens por llamada.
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
      and not p.prueba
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
-- mis_compras_perfil: las compras del perfil, de la más nueva
-- ------------------------------------------------------------
-- Con la misma forma que guarda js/historial.js, así la tienda las
-- muestra igual que las de este celular: el token (con él se piden las
-- cuentas, que no viajan acá), el número, la fecha, los productos, cuándo
-- vence el primero, el total y cuántas siguen sin entregarse. Y todos
-- los números de la compra: el celular puede tener guardado cualquiera de
-- ellos, y así no la muestra dos veces.
-- Solo las pagadas: un pedido sin pagar no es una compra.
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
    ) c), '[]'::jsonb));
end;
$$;


-- ------------------------------------------------------------
-- pagar_con_saldo: igual que en 31, y además anota el perfil
-- ------------------------------------------------------------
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

  -- La compra es de quien la paga: queda en su perfil (si no era de otro)
  update public.pedidos set perfil_id = v_perfil.id
  where grupo = v_grupo and perfil_id is null;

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


revoke execute on function public.ligar_compras(text, text[])   from public;
revoke execute on function public.mis_compras_perfil(text)       from public;
grant  execute on function public.ligar_compras(text, text[])   to anon, authenticated;
grant  execute on function public.mis_compras_perfil(text)       to anon, authenticated;
