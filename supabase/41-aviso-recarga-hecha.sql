-- ============================================================
-- TIAGO STORE · 41. El aviso de Telegram dice el botón nuevo
-- ============================================================
-- En el panel, una recarga de juego ya no se cierra con "Listo": se toca
-- "Recargar" y después "Recarga hecha" (admin/js/admin-ventas.js). El
-- aviso de "Venta con saldo" seguía diciendo "Después tocá Listo".
--
-- Cambia esa frase y nada más: toma la función como está hoy en la base,
-- le reemplaza la línea y la vuelve a guardar. Así no se pisa ningún
-- arreglo posterior al 37, y quedan los mismos permisos.
--
-- Se puede correr más de una vez: si la frase ya no está, no hace nada.
-- ============================================================

do $$
declare
  v_def   text := pg_get_functiondef('public.pagar_con_saldo(text, text)'::regprocedure);
  v_vieja text := $txt$'Después tocá Listo en Ventas.')$txt$;
  v_nueva text := $txt$case when v_juegos is null then 'Después tocá Listo en Ventas.'
                       when v_faltan is null then 'Después tocá Recarga hecha en Ventas.'
                       else 'Después cerralas en Ventas.' end)$txt$;
begin
  if position(v_vieja in v_def) = 0 then
    raise notice 'La frase ya estaba cambiada: no se tocó nada.';
    return;
  end if;
  execute replace(v_def, v_vieja, v_nueva);
end;
$$;
