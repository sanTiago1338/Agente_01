-- ============================================================
-- TIAGO STORE · 40. Lo más vendido, primero
-- ============================================================
-- La tienda mostraba las plataformas en el orden en que se cargaron: Claude,
-- lo que más se vende, estaba en la página 5 de 13. Ahora "Recomendado"
-- empieza por lo que más se vendió en los últimos 60 días (js/tienda.js,
-- agruparEnPlataformas), sigue con lo que marques "Destacado" en el panel
-- (ese interruptor no hacía nada en la tienda) y después el orden de siempre.
--
-- Cada producto guarda su PUESTO (1 = el que más), no cuántos se vendieron:
-- la tienda es pública y cuánto vendés no le importa a nadie más.
--
-- Se recalcula solo todas las noches. Se puede correr más de una vez.
-- ============================================================

alter table public.productos add column if not exists puesto_ventas smallint;
comment on column public.productos.puesto_ventas is
  'Puesto entre los 12 más vendidos de los últimos 60 días (1 = el que más); null = no está. Lo escribe actualizar_mas_vendidos() cada noche.';

-- Los 12 productos a la venta que más se pagaron en 60 días (2 ventas o
-- más). A igual cantidad, el que se vendió hace menos. Devuelve cuántos
-- productos cambiaron de puesto.
create or replace function public.actualizar_mas_vendidos()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cuantos integer;
begin
  with top as (
    select v.producto_id as id,
           (row_number() over (order by v.vendidos desc, v.ultima desc))::smallint as puesto
    from (
      select p.producto_id, count(*) as vendidos, max(p.pagado_en) as ultima
      from public.pedidos p
      join public.productos x on x.id = p.producto_id and x.activo
      where p.pagado_en > now() - interval '60 days' and not p.prueba
      group by p.producto_id
      having count(*) >= 2
    ) v
    order by puesto
    limit 12
  ),
  cambio as (
    -- Solo los que cambian: cada fila tocada viaja en vivo a las tiendas abiertas
    update public.productos x
    set puesto_ventas = t.puesto
    from (select y.id, top.puesto from public.productos y left join top on top.id = y.id) t
    where x.id = t.id and x.puesto_ventas is distinct from t.puesto
    returning 1
  )
  select count(*) into v_cuantos from cambio;
  return v_cuantos;
end;
$$;
revoke execute on function public.actualizar_mas_vendidos() from public, anon, authenticated;

-- Todas las noches a las 4:10 (hora de Bolivia)
select cron.unschedule(jobid) from cron.job where jobname = 'mas-vendidos';
select cron.schedule('mas-vendidos', '10 8 * * *', 'select public.actualizar_mas_vendidos()');

select public.actualizar_mas_vendidos();
