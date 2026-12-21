-- ============================================================
-- TIAGO STORE · 36. Clientes del panel, con los perfiles
-- ============================================================
-- La sección Clientes marcaba "Registrado" con el registro viejo (la
-- tabla clientes, de 26-registro-de-clientes.sql: usuario y WhatsApp, sin
-- contraseña). Desde que hay perfiles (31-perfiles-y-billetera.sql) lo
-- que importa es quién tiene perfil y cuánto saldo.
--
-- clientes_panel() ahora:
--   · suma a la lista a los que crearon su perfil aunque no compraron;
--   · "usuario" y "registrado_en" son los del PERFIL (antes, del registro
--     viejo), y trae su saldo, su último ingreso y el id del perfil;
--   · los que solo están en el registro viejo siguen en la lista (son
--     contactos), marcados con registro_viejo, y su nombre de entonces
--     sirve de nombre si nunca compraron.
-- Cambian las columnas que devuelve: por eso se borra y se vuelve a crear.
-- ============================================================

drop function if exists public.clientes_panel();

create function public.clientes_panel()
returns table(
  whatsapp        text,
  usuario         text,          -- el del perfil (null: no tiene)
  registrado_en   timestamptz,   -- cuándo creó el perfil
  actualizado_en  timestamptz,
  nombre          text,          -- el de sus pedidos (o el del registro viejo)
  compras         integer,
  gastado         numeric,
  primera_compra  timestamptz,
  ultima_compra   timestamptz,
  suscripciones   jsonb,
  pedidos         jsonb,
  perfil_id       uuid,
  saldo           numeric,
  ultimo_ingreso  timestamptz,
  registro_viejo  boolean        -- está en el registro de antes y no tiene perfil
)
language plpgsql
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_hoy date := (now() at time zone 'America/La_Paz')::date;
begin
  if not public.es_admin() then
    raise exception 'Solo para el panel' using errcode = '42501';
  end if;

  return query
  with ped as (
    select p.id, p.numero, p.grupo, p.producto_id, p.producto_nombre, p.precio,
           p.estado, p.metodo_pago, p.cliente_nombre, p.creado_en,
           p.suscripcion_vence_en,
           coalesce(p.pagado_en, p.creado_en)   as fecha,
           public.wa_normal(p.cliente_whatsapp) as wa
    from public.pedidos p
    where not p.prueba
      and public.wa_normal(p.cliente_whatsapp) is not null
  ),
  pagados as (
    select * from ped where ped.estado in ('entregado', 'sin_stock', 'pagado')
  ),
  quienes as (
    select f.whatsapp as wa from public.perfiles f
    union
    select c.whatsapp from public.clientes c
    union
    select pagados.wa from pagados
  ),
  totales as (
    select pagados.wa,
           count(distinct coalesce(pagados.grupo, pagados.id))::integer as n,
           sum(pagados.precio)  as bs,
           min(pagados.fecha)   as primera,
           max(pagados.fecha)   as ultima
    from pagados
    group by pagados.wa
  ),
  subs as (
    select s.wa,
           jsonb_agg(jsonb_build_object(
             'producto', s.producto_nombre,
             'numero',   s.numero,
             'vence',    s.suscripcion_vence_en,
             'dias',     s.suscripcion_vence_en - v_hoy)
             order by s.suscripcion_vence_en) as lista
    from (
      select distinct on (pagados.wa, coalesce(pagados.producto_id::text, pagados.producto_nombre))
             pagados.wa, pagados.producto_nombre, pagados.numero, pagados.suscripcion_vence_en
      from pagados
      where pagados.suscripcion_vence_en is not null
      order by pagados.wa, coalesce(pagados.producto_id::text, pagados.producto_nombre),
               pagados.suscripcion_vence_en desc
    ) s
    group by s.wa
  ),
  historial as (
    select ped.wa,
           jsonb_agg(jsonb_build_object(
             'numero',   ped.numero,
             'compra',   coalesce(ped.grupo, ped.id),
             'producto', ped.producto_nombre,
             'precio',   ped.precio,
             'estado',   ped.estado,
             'metodo',   ped.metodo_pago,
             'fecha',    ped.fecha,
             'vence',    ped.suscripcion_vence_en)
             order by ped.numero desc) as lista
    from ped
    group by ped.wa
  ),
  nombres as (
    select distinct on (ped.wa) ped.wa, btrim(ped.cliente_nombre) as n
    from ped
    where btrim(ped.cliente_nombre) <> ''
    order by ped.wa, ped.creado_en desc
  )
  select q.wa,
         f.usuario,
         f.creado_en,
         c.actualizado_en,
         coalesce(n.n, nullif(btrim(c.usuario), '')),
         coalesce(t.n, 0),
         coalesce(t.bs, 0),
         t.primera,
         t.ultima,
         coalesce(s.lista, '[]'::jsonb),
         coalesce(h.lista, '[]'::jsonb),
         f.id,
         f.saldo,
         f.ultimo_ingreso,
         (f.id is null and c.whatsapp is not null)
  from quienes q
  left join public.perfiles f on f.whatsapp = q.wa
  left join public.clientes c on c.whatsapp = q.wa
  left join totales   t on t.wa = q.wa
  left join subs      s on s.wa = q.wa
  left join historial h on h.wa = q.wa
  left join nombres   n on n.wa = q.wa
  order by coalesce(t.ultima, f.creado_en, c.registrado_en) desc nulls last;
end;
$$;

revoke execute on function public.clientes_panel() from public, anon;
grant  execute on function public.clientes_panel() to authenticated;
