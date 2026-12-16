-- ============================================================
-- TIAGO STORE · 33 · Cargar o descontar saldo a mano, desde el panel
-- ============================================================
-- Aplicado con la migración:  cargar_saldo_a_mano
--
-- En Billeteras → "Cargar o descontar saldo" buscás al cliente por su
-- WhatsApp y le sumás o le restás saldo. Sirve, por ejemplo, para el que
-- te paga por WhatsApp y querés cargarle vos la billetera.
--
-- ajustar_saldo() ahora dice QUÉ es el movimiento:
--   · 'recarga'  sumar porque te pagó: en su perfil dice "Recarga" y
--                cuenta en "Recargado" y en "Acreditado este mes"
--   · 'ajuste'   cualquier otra cosa: un regalo, una devolución, corregir
--                un error, o restar
-- Restar siempre es 'ajuste' y nunca lo deja en negativo.
--
-- "Acreditado este mes" (estado_billeteras) ahora suma todas las
-- recargas del mes, las de foto aprobadas y las cargadas a mano.
-- ============================================================

-- La de tres datos se reemplaza: con dos versiones la API no sabría
-- cuál llamar
drop function if exists public.ajustar_saldo(uuid, numeric, text);

create or replace function public.ajustar_saldo(p_perfil uuid, p_monto numeric, p_nota text, p_tipo text default 'ajuste')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_saldo numeric(10,2);
  v_monto numeric(10,2) := round(coalesce(p_monto, 0), 2);
  v_tipo  text := case when coalesce(p_tipo, '') = 'recarga' and round(coalesce(p_monto, 0), 2) > 0
                       then 'recarga' else 'ajuste' end;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  if v_monto = 0 or abs(v_monto) > 5000 then
    raise exception 'El monto va de -5000 a 5000 Bs, y no puede ser 0';
  end if;
  if coalesce(btrim(p_nota), '') = '' then
    raise exception 'Escribí por qué (queda en sus movimientos)';
  end if;

  select saldo into v_saldo from public.perfiles where id = p_perfil for update;
  if not found then
    raise exception 'Ese perfil no existe';
  end if;
  if v_saldo + v_monto < 0 then
    raise exception 'No le alcanza: tiene % Bs', v_saldo;
  end if;

  update public.perfiles set saldo = saldo + v_monto where id = p_perfil returning saldo into v_saldo;
  insert into public.movimientos (perfil_id, tipo, monto, saldo, detalle, por)
  values (p_perfil, v_tipo, v_monto, v_saldo, left(btrim(p_nota), 200),
          'panel:' || coalesce(auth.jwt() ->> 'email', '?'));
  return jsonb_build_object('ok', true, 'saldo', v_saldo, 'tipo', v_tipo);
end;
$$;

revoke execute on function public.ajustar_saldo(uuid, numeric, text, text) from public, anon;
grant  execute on function public.ajustar_saldo(uuid, numeric, text, text) to authenticated;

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
    -- Las de foto aprobadas y las cargadas a mano
    'acreditado_mes', (select coalesce(sum(monto), 0) from public.movimientos
                       where tipo = 'recarga' and creado_en >= date_trunc('month', now())),
    'avisos', jsonb_build_object(
      'recargas',     public.aviso_billetera_prendido('recargas'),
      'ventas_saldo', public.aviso_billetera_prendido('ventas_saldo')));
end;
$$;
