-- ============================================================
-- TIAGO STORE · 35. Un solo aviso por venta con saldo, y limpieza
-- ============================================================

-- ------------------------------------------------------------
-- 1. Un solo aviso de Telegram por venta con saldo
-- ------------------------------------------------------------
-- Antes llegaban dos: "Venta con saldo" (de pagar_con_saldo) y, al minuto,
-- "Pedido nuevo" (de avisar_pedidos_nuevos, el de pg_cron), que la mostraba
-- como si faltara cobrar. Ahora pagar_con_saldo la marca como avisada.
-- Si el aviso "Ventas con saldo" está apagado (Billeteras), no llega
-- ninguno: es lo que se eligió. Si quedó sin stock, igual sale en Ventas
-- como urgente.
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


-- ------------------------------------------------------------
-- 2. El registro viejo de clientes, cerrado
-- ------------------------------------------------------------
-- registrar_cliente era el registro sin contraseña de antes de los
-- perfiles (26-registro-de-clientes.sql). La tienda ya no lo usa, pero
-- seguía abierto para cualquiera. La tabla clientes queda como estaba
-- (el panel la sigue leyendo); solo se cierra la puerta.
revoke execute on function public.registrar_cliente(text, text, text, text) from public, anon, authenticated;


-- ------------------------------------------------------------
-- 3. Una cuenta del panel que nunca se usó
-- ------------------------------------------------------------
-- Se borró a mano el 20/12/2026 (no va en este archivo porque depende de
-- su id): un usuario de Supabase Auth creado el 05/10/2026, sin confirmar
-- el correo, que nunca entró y no era administrador. El único usuario que
-- queda es el administrador.
