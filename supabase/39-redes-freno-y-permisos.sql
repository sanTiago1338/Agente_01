-- ============================================================
-- TIAGO STORE · 39. Tus redes, el freno a los pedidos y permisos justos
-- ============================================================
-- 1. MI TIENDA: Facebook, Instagram y TikTok. En Contacto había botones de
--    Facebook e Instagram que llevaban a facebook.com e instagram.com a
--    secas. Ahora salen solo las redes que pongas en el panel, con tu enlace.
-- 2. crear_compra: un freno contra pedidos falsos en masa, y lo que escribe
--    el cliente (nombre, WhatsApp, correo) recortado y limpio.
-- 3. Permisos: los visitantes (anon) tenían permiso de más sobre las tablas.
--    Lo frenaba el candado de cada tabla (RLS), que sigue igual; ahora,
--    además, directamente no tienen la llave. La tienda solo lee productos y
--    juegos; todo lo demás pasa por funciones.
-- Se puede correr más de una vez.
-- ============================================================


-- ------------------------------------------------------------
-- 1. Las redes, en Mi tienda
-- ------------------------------------------------------------
create or replace function public.config_tienda_defecto()
returns jsonb
language sql
immutable
set search_path = public
as $$
  select jsonb_build_object(
    'whatsapp',  '59157707335',
    'grupo',     'https://chat.whatsapp.com/IeIoTUORughHVdRPwDahYl',
    'comunidad', 'https://chat.whatsapp.com/CMFw2QKU8Pn4Tl2LFnG0uk',
    'correo',    'alfredomendita1011@gmail.com',
    'facebook',  '',
    'instagram', '',
    'tiktok',    '',
    'qr_bs',     null,
    'barra',     'TIAGO STORE · Entrega de 5 a 30 min · Precios en Bolivianos · Soporte 24/7',
    'promo',     jsonb_build_object(
                   'activo',  true,
                   'titulo',  'SE BUSCAN AGENTES DISTRIBUIDORES',
                   'texto',   'Gana dinero revendiendo nuestros servicios. ¡Contáctanos!',
                   'boton',   'Más info',
                   'mensaje', 'Hola! Me interesa ser agente distribuidor'),
    'tema',      'auto',
    'combo',     4,
    'billetera', jsonb_build_object('montos', jsonb_build_array(10, 20, 50, 100, 200),
                                    'minimo', 10, 'maximo', 2000),
    'banners',   null);
$$;
revoke execute on function public.config_tienda_defecto() from public, anon, authenticated;

-- La misma de 38, con las redes
create or replace function public.guardar_config_tienda(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_antes  jsonb := public.config_tienda();
  v        jsonb := '{}'::jsonb;
  v_wa     text;
  v_url    text;
  v_txt    text;
  v_num    numeric;
  v_min    numeric;
  v_max    numeric;
  v_montos jsonb := '[]'::jsonb;
  v_ban    jsonb := '[]'::jsonb;
  b        jsonb;
  x        jsonb;
  c_prefijo_qr constant text := 'https://doydkjztynjqecwdvoto.supabase.co/storage/v1/object/public/imagenes/';
begin
  if not public.es_admin() then
    raise exception 'Solo para el panel' using errcode = '42501';
  end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'No llegó nada para guardar' using errcode = '22023';
  end if;

  -- Contacto
  v_wa := public.wa_normal(p->>'whatsapp');
  if v_wa is null or v_wa !~ '^[0-9]{10,15}$' then
    raise exception 'El WhatsApp de la tienda no es un número válido' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('whatsapp', v_wa);

  foreach v_txt in array array['grupo', 'comunidad'] loop
    v_url := btrim(coalesce(p->>v_txt, ''));
    if v_url <> '' and v_url !~ '^https://(chat\.whatsapp\.com|whatsapp\.com/channel)/[A-Za-z0-9]{6,60}$' then
      raise exception 'El enlace del % tiene que ser de WhatsApp (https://chat.whatsapp.com/…)',
        case when v_txt = 'grupo' then 'grupo' else 'canal o comunidad' end using errcode = '22023';
    end if;
    v := v || jsonb_build_object(v_txt, v_url);
  end loop;

  -- Redes (vacío: no se muestran). El panel de antes no las manda: en ese
  -- caso quedan como estaban, no se borran.
  foreach v_txt in array array['facebook', 'instagram', 'tiktok'] loop
    v_url := btrim(coalesce(p->>v_txt, v_antes->>v_txt, ''));
    if v_url <> '' and (length(v_url) > 200 or v_url !~ (case v_txt
         when 'facebook'  then '^https://([a-z-]+\.)?(facebook\.com|fb\.com|fb\.me)/[^[:space:]<>"'']+$'
         when 'instagram' then '^https://(www\.)?instagram\.com/[^[:space:]<>"'']+$'
         else                  '^https://([a-z]+\.)?tiktok\.com/[^[:space:]<>"'']+$' end)) then
      raise exception 'El enlace de % tiene que ser el de tu página (https://www.%.com/…)',
        case v_txt when 'tiktok' then 'TikTok' else initcap(v_txt) end, v_txt using errcode = '22023';
    end if;
    v := v || jsonb_build_object(v_txt, v_url);
  end loop;

  v_txt := lower(btrim(coalesce(p->>'correo', '')));
  if v_txt <> '' and (length(v_txt) > 120 or v_txt !~ '^[^[:space:]@<>]+@[^[:space:]@<>]+\.[^[:space:]@<>]+$') then
    raise exception 'El correo de contacto no está bien escrito' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('correo', v_txt);

  -- El QR del banco: una foto subida desde el panel, o el de siempre
  v_url := nullif(btrim(coalesce(p->>'qr_bs', '')), '');
  if v_url is not null and (left(v_url, length(c_prefijo_qr)) <> c_prefijo_qr or v_url ~ '[[:space:]<>"]') then
    raise exception 'El QR tiene que ser una foto subida desde el panel' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('qr_bs', v_url);

  -- Avisos
  v := v || jsonb_build_object('barra', public.texto_limpio(p->>'barra', 160));
  x := coalesce(p->'promo', '{}'::jsonb);
  v := v || jsonb_build_object('promo', jsonb_build_object(
    'activo',  coalesce((x->>'activo')::boolean, false),
    'titulo',  public.texto_limpio(x->>'titulo', 60),
    'texto',   public.texto_limpio(x->>'texto', 140),
    'boton',   coalesce(nullif(public.texto_limpio(x->>'boton', 20), ''), 'Más info'),
    'mensaje', public.texto_limpio(x->>'mensaje', 200)));

  -- Tema
  v_txt := coalesce(p->>'tema', 'auto');
  if v_txt not in ('auto', 'navidad', 'normal') then v_txt := 'auto'; end if;
  v := v || jsonb_build_object('tema', v_txt);

  -- Descuento combo (0 = sin descuento)
  v_num := round(coalesce(nullif(p->>'combo', '')::numeric, 0), 2);
  if v_num < 0 or v_num > 50 then
    raise exception 'El descuento combo va de 0 a 50 Bs' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('combo', v_num);

  -- Billetera
  x := coalesce(p->'billetera', '{}'::jsonb);
  v_min := round(coalesce(nullif(x->>'minimo', '')::numeric, 10), 2);
  v_max := round(coalesce(nullif(x->>'maximo', '')::numeric, 2000), 2);
  if v_min < 1 or v_min > 1000 then
    raise exception 'La recarga mínima va de 1 a 1000 Bs' using errcode = '22023';
  end if;
  if v_max < v_min or v_max > 20000 then
    raise exception 'La recarga máxima tiene que ser mayor que la mínima y de hasta 20000 Bs' using errcode = '22023';
  end if;
  if jsonb_typeof(x->'montos') = 'array' then
    select coalesce(jsonb_agg(m order by m), '[]'::jsonb) into v_montos
    from (select distinct round(e::numeric, 0) as m
          from jsonb_array_elements_text(x->'montos') e
          where e ~ '^[0-9]+(\.[0-9]+)?$') t
    where m between v_min and v_max;
  end if;
  if jsonb_array_length(v_montos) = 0 or jsonb_array_length(v_montos) > 8 then
    raise exception 'Poné de 1 a 8 montos sugeridos, entre la mínima y la máxima' using errcode = '22023';
  end if;
  v := v || jsonb_build_object('billetera',
         jsonb_build_object('montos', v_montos, 'minimo', v_min, 'maximo', v_max));

  -- Banners del inicio (null = los que vienen escritos en la página)
  if p->'banners' is null or jsonb_typeof(p->'banners') = 'null' then
    v := v || jsonb_build_object('banners', null);
  elsif jsonb_typeof(p->'banners') <> 'array' or jsonb_array_length(p->'banners') > 12 then
    raise exception 'Los banners van en una lista de hasta 12' using errcode = '22023';
  else
    for b in select * from jsonb_array_elements(p->'banners') loop
      if public.texto_limpio(b->>'nombre', 60) = '' then
        raise exception 'Cada banner necesita el nombre de su plataforma o juego' using errcode = '22023';
      end if;
      v_txt := coalesce(b->>'color', '');
      if v_txt !~ '^#[0-9a-fA-F]{6}$' then v_txt := '#4a0080'; end if;
      v_ban := v_ban || jsonb_build_array(jsonb_build_object(
        'activo',    coalesce((b->>'activo')::boolean, true),
        'tipo',      case when b->>'tipo' = 'juego' then 'juego' else 'plataforma' end,
        'nombre',    public.texto_limpio(b->>'nombre', 60),
        'etiqueta',  public.texto_limpio(b->>'etiqueta', 24),
        'destacada', coalesce((b->>'destacada')::boolean, false),
        'titulo',    public.texto_limpio(b->>'titulo', 30),
        'titulo2',   public.texto_limpio(b->>'titulo2', 30),
        'texto',     public.texto_limpio(b->>'texto', 120),
        'boton',     coalesce(nullif(public.texto_limpio(b->>'boton', 24), ''), 'Ver más'),
        'buscar',    public.texto_limpio(b->>'buscar', 60),
        'color',     lower(v_txt)));
    end loop;
    v := v || jsonb_build_object('banners', v_ban);
  end if;

  update public.config_tienda
  set datos = v, actualizado_en = now(),
      actualizado_por = coalesce((select a.email from public.admins a where a.id = auth.uid()), 'panel')
  where id = 1;

  return public.config_tienda();
end;
$$;
revoke execute on function public.guardar_config_tienda(jsonb) from public, anon;
grant  execute on function public.guardar_config_tienda(jsonb) to authenticated;


-- ------------------------------------------------------------
-- 2. El freno en la compra (la misma de 38, con las dos cosas nuevas)
-- ------------------------------------------------------------
create or replace function public.crear_compra(
  p_items jsonb, p_nombre text default '', p_whatsapp text default '', p_email text default '',
  p_renovar boolean default false, p_prueba text default null)
returns table(token text, grupo uuid, total numeric, cuantos integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item     jsonb;
  v_producto public.productos%rowtype;
  v_precio   numeric(10,2);
  v_cant     integer;
  v_dias     integer;
  v_grupo    uuid := gen_random_uuid();
  v_token    text;
  v_primero  text := null;
  v_total    numeric(10,2) := 0;
  v_cuantos  integer := 0;
  i          integer;
  -- Descuento combo: los Bs fijos que pusiste en Mi tienda, con 2
  -- productos o más. js/tienda.js lee el mismo número (config_tienda) para
  -- mostrar el total del carrito.
  c_descuento_combo numeric(10,2) := greatest(0, coalesce(nullif(public.config_tienda()->>'combo', '')::numeric, 4));
  v_mas_caro uuid;
  v_desc     numeric(10,2);
  v_prueba   boolean := false;
  -- Lo que escribe el cliente, recortado y sin < > ni saltos raros
  v_nombre   text := public.texto_limpio(p_nombre, 80);
  v_whatsapp text := public.texto_limpio(p_whatsapp, 30);
  v_email    text := public.texto_limpio(p_email, 120);
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'No hay nada que comprar';
  end if;

  if jsonb_array_length(p_items) > 20 then
    raise exception 'Demasiados productos en un solo pedido';
  end if;

  -- EL FRENO: lo más que hubo de verdad en una hora fueron 5 pedidos. Sin
  -- esto, un programa podía llenar Ventas (y tu Telegram, que avisa de cada
  -- uno) con miles de pedidos falsos. Si salta, el carrito sigue por
  -- WhatsApp, como cuando la base no responde.
  if (select count(*) from public.pedidos p where p.creado_en > now() - interval '1 minute') >= 60
     or (select count(*) from public.pedidos p where p.creado_en > now() - interval '1 hour') >= 300 then
    raise exception 'Hay muchos pedidos en este momento: probá en unos minutos' using errcode = '54000';
  end if;

  if coalesce(p_prueba, '') <> '' then
    if not public.es_clave_de_prueba(p_prueba) then
      raise exception 'El modo prueba ya no vale: volvé a entrar desde el panel';
    end if;
    v_prueba := true;
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    select * into v_producto
    from public.productos
    where id = (v_item->>'producto_id')::uuid;

    if not found then
      raise exception 'Uno de los productos no existe';
    end if;

    if v_producto.activo = false then
      raise exception 'El producto "%" esta agotado', v_producto.nombre;
    end if;

    v_cant := greatest(1, least(10, coalesce((v_item->>'cantidad')::integer, 1)));
    v_precio := public.precio_de_venta(v_producto);
    v_dias := public.dias_del_plan(v_producto.nombre, v_producto.suscripcion);

    if public.rebaja_de_stock(v_producto) > 0 then
      v_dias := least(v_dias, coalesce(public.dias_de_la_proxima_cuenta(v_producto), v_dias));
    end if;

    for i in 1..v_cant loop
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      if v_primero is null then v_primero := v_token; end if;

      insert into public.pedidos (
        producto_id, producto_nombre, precio,
        cliente_nombre, cliente_whatsapp, cliente_email, token, grupo,
        renovar, plan_dias, prueba
      ) values (
        v_producto.id, v_producto.nombre, v_precio,
        v_nombre, v_whatsapp, v_email,
        v_token, v_grupo,
        coalesce(p_renovar, false) and v_whatsapp <> '',
        v_dias,
        v_prueba
      );

      v_total   := v_total + v_precio;
      v_cuantos := v_cuantos + 1;
    end loop;
  end loop;

  if v_cuantos >= 2 and c_descuento_combo > 0 then
    select p.id, least(c_descuento_combo, p.precio)
      into v_mas_caro, v_desc
    from public.pedidos p
    where p.grupo = v_grupo
    order by p.precio desc, p.numero
    limit 1;

    update public.pedidos
    set precio = precio - v_desc, descuento = v_desc
    where id = v_mas_caro;

    v_total := v_total - v_desc;
  end if;

  return query select v_primero, v_grupo, v_total, v_cuantos;
end;
$$;


-- ------------------------------------------------------------
-- 3. Permisos: lo justo
-- ------------------------------------------------------------
revoke all on public.admins, public.cuentas, public.pagos_binance, public.pedidos from anon;
revoke insert, update, delete, truncate, references, trigger on public.productos, public.juegos from anon;
-- El panel entra con cuenta y lo que puede hacer lo decide es_admin(). Vaciar
-- una tabla entera (truncate) no mira ese candado: no lo necesita nadie.
revoke truncate, references, trigger on
  public.admins, public.cuentas, public.pagos_binance, public.pedidos, public.productos, public.juegos
from authenticated;
