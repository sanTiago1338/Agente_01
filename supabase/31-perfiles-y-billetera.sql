-- ============================================================
-- TIAGO STORE · 31 · Perfiles con contraseña y billetera (saldo)
-- ============================================================
-- Aplicado con las migraciones:  perfiles_y_billetera, perfiles_tablas_cerradas
--
-- QUÉ CAMBIA
--   Hasta ahora el cliente se "registraba" con usuario y WhatsApp, sin
--   contraseña (26-registro-de-clientes.sql). Alcanzaba para saber a
--   quién escribirle, pero no para guardarle plata: cualquiera que
--   supiera un número podría gastar el saldo ajeno.
--
--   Ahora cada cliente tiene un PERFIL de verdad:
--     · Crear perfil:   usuario + contraseña + WhatsApp
--     · Iniciar sesión: usuario + contraseña
--   y el perfil tiene SALDO (la billetera):
--     · Recarga: elige el monto, paga con tu QR (Bolivianos o Binance),
--       sube la foto del comprobante y vos la aprobás desde el panel.
--     · Con saldo, cada compra se paga y se entrega sola, al instante,
--       sin esperar a que confirmes el pago.
--
-- CÓMO SE PROTEGE
--   · La contraseña se guarda cifrada con bcrypt (pgcrypto): ni vos ni
--     nadie con acceso a la base puede leerla.
--   · Al entrar, el navegador recibe una llave de sesión al azar (64
--     letras). En la base se guarda solo su huella (sha256): con una
--     copia de la base no se puede entrar a ningún perfil.
--   · 5 contraseñas mal seguidas bloquean el perfil 15 minutos.
--   · Las tablas no tienen políticas: desde la API no se leen ni se
--     escriben. Todo pasa por las funciones de abajo, que piden la llave
--     de sesión (las del cliente) o ser admin (las del panel).
--   · Los comprobantes van a un bucket PRIVADO ("comprobantes"): solo el
--     admin los ve. Para subir uno hay que haber creado la recarga
--     (su id es al azar y lo conoce solo quien la creó), una sola foto
--     por recarga, de hasta 4 MB.
--
-- PAGAR CON SALDO Y LA ENTREGA
--   pagar_con_saldo() descuenta el saldo y llama a la misma entrega de
--   siempre, confirmar_compra(). Esa función solo deja pasar al admin o
--   al servidor; para usarla desde acá se presenta como el servidor
--   (request.jwt.claim.role = service_role) solo durante esa llamada, y
--   después lo devuelve como estaba. Así no hubo que tocar la entrega.
--   Todo pasa en una sola transacción: si la entrega falla, el saldo no
--   se descuenta.
--
-- Se puede correr de nuevo sin romper nada.
-- ============================================================


-- ============================================================
-- 1. LAS TABLAS
-- ============================================================

-- El perfil del cliente
create table if not exists public.perfiles (
  id              uuid primary key default gen_random_uuid(),
  usuario         text not null,                 -- como lo escribió (para mostrar)
  usuario_llave   text not null unique,          -- en minúsculas: para entrar y para que no se repita
  whatsapp        text not null unique check (whatsapp ~ '^591[67][0-9]{7}$'),
  clave_hash      text not null,                 -- bcrypt
  saldo           numeric(10,2) not null default 0 check (saldo >= 0),
  intentos        integer not null default 0,    -- contraseñas mal seguidas
  bloqueado_hasta timestamptz,
  creado_en       timestamptz not null default now(),
  ultimo_ingreso  timestamptz
);
alter table public.perfiles enable row level security;

-- Las sesiones abiertas: solo la huella de la llave, nunca la llave
create table if not exists public.sesiones (
  llave_hash  text primary key,
  perfil_id   uuid not null references public.perfiles (id) on delete cascade,
  creada_en   timestamptz not null default now(),
  usada_en    timestamptz not null default now(),
  vence_en    timestamptz not null default now() + interval '90 days'
);
create index if not exists sesiones_perfil on public.sesiones (perfil_id);
alter table public.sesiones enable row level security;

-- Todo lo que entra y sale del saldo, con cómo quedó
create table if not exists public.movimientos (
  id          bigint generated always as identity primary key,
  perfil_id   uuid not null references public.perfiles (id) on delete cascade,
  tipo        text not null check (tipo in ('recarga', 'compra', 'ajuste')),
  monto       numeric(10,2) not null,            -- + entra, - sale
  saldo       numeric(10,2) not null,            -- cómo quedó después
  detalle     text not null default '',
  recarga_id  uuid,
  grupo       uuid,                              -- la compra (pedidos.grupo)
  por         text,                              -- 'cliente' o 'panel:<correo>'
  creado_en   timestamptz not null default now()
);
create index if not exists movimientos_perfil on public.movimientos (perfil_id, creado_en desc);
alter table public.movimientos enable row level security;

-- Las recargas de la billetera
--   sin_foto    la creó, todavía no subió el comprobante
--   revisando   subió la foto: la revisás en el panel
--   acreditada  la aprobaste: el saldo ya se sumó
--   rechazada   no corresponde (con el motivo)
create table if not exists public.recargas (
  id           uuid primary key default gen_random_uuid(),
  numero       bigint generated always as identity,
  perfil_id    uuid not null references public.perfiles (id) on delete cascade,
  monto        numeric(10,2) not null check (monto between 10 and 2000),
  metodo       text not null check (metodo in ('qr', 'binance')),
  usdt         numeric(10,2),                    -- lo que paga en USDT, si es Binance
  referencia   text not null default '',         -- el ID de transacción, si lo escribió
  foto         text,                             -- la ruta en el bucket comprobantes
  estado       text not null default 'sin_foto'
               check (estado in ('sin_foto', 'revisando', 'acreditada', 'rechazada')),
  motivo       text,
  creada_en    timestamptz not null default now(),
  enviada_en   timestamptz,
  resuelta_en  timestamptz,
  resuelta_por text
);
create index if not exists recargas_perfil on public.recargas (perfil_id, creada_en desc);
create index if not exists recargas_estado on public.recargas (estado, creada_en desc);
alter table public.recargas enable row level security;


-- ============================================================
-- 2. AYUDANTES (uso interno)
-- ============================================================

-- La huella de una llave de sesión
create or replace function public.huella_sesion(p text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(extensions.digest(p, 'sha256'), 'hex');
$$;

-- Abre una sesión nueva y devuelve la llave (la única vez que se ve)
create or replace function public.nueva_sesion(p_perfil uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_llave text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.sesiones (llave_hash, perfil_id)
  values (public.huella_sesion(v_llave), p_perfil);
  -- Las vencidas de este perfil se limpian de paso
  delete from public.sesiones where perfil_id = p_perfil and vence_en < now();
  return v_llave;
end;
$$;

-- El perfil de una llave de sesión, o null si no vale (vencida o falsa)
create or replace function public.perfil_de_sesion(p_sesion text)
returns public.perfiles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ses    public.sesiones%rowtype;
  v_perfil public.perfiles%rowtype;
begin
  if coalesce(p_sesion, '') !~ '^[0-9a-f]{64}$' then
    return null;
  end if;
  select * into v_ses from public.sesiones
  where llave_hash = public.huella_sesion(p_sesion) and vence_en > now();
  if not found then
    return null;
  end if;
  -- Una sesión que se usa sigue viva otros 90 días (una vez por hora alcanza)
  if v_ses.usada_en < now() - interval '1 hour' then
    update public.sesiones set usada_en = now(), vence_en = now() + interval '90 days'
    where llave_hash = v_ses.llave_hash;
  end if;
  select * into v_perfil from public.perfiles where id = v_ses.perfil_id;
  return v_perfil;
end;
$$;

-- Lo que el navegador sabe del perfil
create or replace function public.datos_del_perfil(p public.perfiles)
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'usuario',   p.usuario,
    'whatsapp',  p.whatsapp,
    'saldo',     p.saldo,
    'creado_en', p.creado_en);
$$;

-- ¿La contraseña sirve? (largo y que no sea de las que se adivinan)
create or replace function public.clave_invalida(p_clave text, p_usuario text, p_whatsapp text)
returns text
language plpgsql
immutable
set search_path = public
as $$
begin
  if char_length(coalesce(p_clave, '')) < 6 then
    return 'La contraseña tiene que tener 6 letras o números como mínimo';
  end if;
  if octet_length(p_clave) > 72 then
    return 'La contraseña es demasiado larga';
  end if;
  if lower(p_clave) in ('123456', '1234567', '12345678', '123456789', '1234567890', '111111',
                        '000000', '654321', '123123', 'qwerty', 'password', 'contraseña',
                        'contrasena', 'abc123', 'tiago123', 'tiagostore')
     or lower(p_clave) = lower(coalesce(p_usuario, ''))
     or p_clave = coalesce(p_whatsapp, '')
     or p_clave = right(coalesce(p_whatsapp, ''), 8) then
    return 'Esa contraseña es muy fácil de adivinar: elegí otra';
  end if;
  return null;
end;
$$;

revoke execute on function public.huella_sesion(text)                 from public, anon, authenticated;
revoke execute on function public.nueva_sesion(uuid)                  from public, anon, authenticated;
revoke execute on function public.perfil_de_sesion(text)              from public, anon, authenticated;
revoke execute on function public.datos_del_perfil(public.perfiles)   from public, anon, authenticated;
revoke execute on function public.clave_invalida(text, text, text)    from public, anon, authenticated;


-- ============================================================
-- 3. CREAR PERFIL, ENTRAR Y SALIR (la tienda, sin login de Supabase)
-- ============================================================
-- Los errores que el cliente tiene que ver vuelven como
-- { ok: false, error: '...' } y no como excepción: así el contador de
-- contraseñas mal puestas se guarda (una excepción desharía todo).

create or replace function public.crear_perfil(p_usuario text, p_clave text, p_whatsapp text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_usuario text := btrim(coalesce(p_usuario, ''));
  v_llave   text := lower(btrim(coalesce(p_usuario, '')));
  v_wa      text := public.wa_normal(p_whatsapp);
  v_error   text;
  v_perfil  public.perfiles%rowtype;
begin
  if v_usuario !~ '^[A-Za-z0-9ÑñÁÉÍÓÚáéíóúÜü._]{3,20}$' then
    return jsonb_build_object('ok', false, 'campo', 'usuario',
      'error', 'El usuario va de 3 a 20 letras o números, sin espacios (puede llevar . o _)');
  end if;
  if v_wa is null or v_wa !~ '^591[67][0-9]{7}$' then
    return jsonb_build_object('ok', false, 'campo', 'whatsapp',
      'error', 'El WhatsApp tiene que ser un celular de Bolivia: 8 números que empiezan con 6 o 7');
  end if;
  v_error := public.clave_invalida(p_clave, v_usuario, right(v_wa, 8));
  if v_error is not null then
    return jsonb_build_object('ok', false, 'campo', 'clave', 'error', v_error);
  end if;

  -- Tope entre todos: un cliente de verdad no lo nota, un programa sí
  if (select count(*) from public.perfiles where creado_en > now() - interval '1 minute') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'Hay muchos registros en este momento: probá en un minuto');
  end if;

  if exists (select 1 from public.perfiles where usuario_llave = v_llave) then
    return jsonb_build_object('ok', false, 'campo', 'usuario', 'error', 'Ese usuario ya existe: elegí otro');
  end if;
  if exists (select 1 from public.perfiles where whatsapp = v_wa) then
    return jsonb_build_object('ok', false, 'campo', 'whatsapp',
      'error', 'Ese WhatsApp ya tiene un perfil: iniciá sesión con tu usuario');
  end if;

  insert into public.perfiles (usuario, usuario_llave, whatsapp, clave_hash, ultimo_ingreso)
  values (v_usuario, v_llave, v_wa, extensions.crypt(p_clave, extensions.gen_salt('bf', 10)), now())
  returning * into v_perfil;

  -- También en Clientes del panel (la lista de siempre, por WhatsApp)
  insert into public.clientes (whatsapp, usuario, registrado_en, actualizado_en)
  values (v_wa, v_usuario, now(), now())
  on conflict (whatsapp) do update set usuario = excluded.usuario, actualizado_en = now();

  return jsonb_build_object('ok', true,
    'sesion', public.nueva_sesion(v_perfil.id),
    'perfil', public.datos_del_perfil(v_perfil));
end;
$$;

create or replace function public.iniciar_sesion(p_usuario text, p_clave text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_mal    constant text := 'Usuario o contraseña incorrectos';
begin
  select * into v_perfil from public.perfiles
  where usuario_llave = lower(btrim(coalesce(p_usuario, '')))
  for update;

  if not found then
    -- Se tarda lo mismo que con un usuario que existe: así no se puede
    -- averiguar qué usuarios hay midiendo cuánto contesta
    perform extensions.crypt(coalesce(p_clave, ''), extensions.gen_salt('bf', 10));
    return jsonb_build_object('ok', false, 'error', v_mal);
  end if;

  if v_perfil.bloqueado_hasta > now() then
    return jsonb_build_object('ok', false, 'error',
      'Pusiste mal la contraseña muchas veces. Probá de nuevo en ' ||
      greatest(1, ceil(extract(epoch from v_perfil.bloqueado_hasta - now()) / 60))::int || ' minutos');
  end if;

  if v_perfil.clave_hash <> extensions.crypt(coalesce(p_clave, ''), v_perfil.clave_hash) then
    if v_perfil.intentos + 1 >= 5 then
      update public.perfiles set intentos = 0, bloqueado_hasta = now() + interval '15 minutes'
      where id = v_perfil.id;
    else
      update public.perfiles set intentos = intentos + 1 where id = v_perfil.id;
    end if;
    return jsonb_build_object('ok', false, 'error', v_mal);
  end if;

  update public.perfiles set intentos = 0, bloqueado_hasta = null, ultimo_ingreso = now()
  where id = v_perfil.id;

  return jsonb_build_object('ok', true,
    'sesion', public.nueva_sesion(v_perfil.id),
    'perfil', public.datos_del_perfil(v_perfil));
end;
$$;

create or replace function public.cerrar_sesion(p_sesion text)
returns boolean
language sql
security definer
set search_path = public
as $$
  delete from public.sesiones where llave_hash = public.huella_sesion(coalesce(p_sesion, ''));
  select true;
$$;

-- Todo lo del perfil: datos, saldo, movimientos y recargas
create or replace function public.mi_perfil(p_sesion text)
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

  return jsonb_build_object('ok', true,
    'perfil', public.datos_del_perfil(v_perfil),
    'movimientos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'tipo', m.tipo, 'monto', m.monto, 'saldo', m.saldo,
               'detalle', m.detalle, 'creado_en', m.creado_en) order by m.creado_en desc)
      from (select * from public.movimientos where perfil_id = v_perfil.id
            order by creado_en desc limit 30) m), '[]'::jsonb),
    'recargas', coalesce((
      select jsonb_agg(jsonb_build_object(
               'numero', r.numero, 'monto', r.monto, 'metodo', r.metodo, 'estado', r.estado,
               'motivo', r.motivo, 'creada_en', r.creada_en, 'resuelta_en', r.resuelta_en)
             order by r.creada_en desc)
      from (select * from public.recargas where perfil_id = v_perfil.id and estado <> 'sin_foto'
            order by creada_en desc limit 20) r), '[]'::jsonb));
end;
$$;

create or replace function public.cambiar_clave(p_sesion text, p_actual text, p_nueva text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_error  text;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;
  if v_perfil.clave_hash <> extensions.crypt(coalesce(p_actual, ''), v_perfil.clave_hash) then
    return jsonb_build_object('ok', false, 'campo', 'actual', 'error', 'La contraseña actual no es esa');
  end if;
  v_error := public.clave_invalida(p_nueva, v_perfil.usuario, right(v_perfil.whatsapp, 8));
  if v_error is not null then
    return jsonb_build_object('ok', false, 'campo', 'nueva', 'error', v_error);
  end if;

  update public.perfiles set clave_hash = extensions.crypt(p_nueva, extensions.gen_salt('bf', 10))
  where id = v_perfil.id;
  -- Las otras sesiones se cierran: si alguien más había entrado, sale
  delete from public.sesiones
  where perfil_id = v_perfil.id and llave_hash <> public.huella_sesion(p_sesion);
  return jsonb_build_object('ok', true);
end;
$$;


-- ============================================================
-- 4. RECARGAR LA BILLETERA
-- ============================================================
-- 1) crear_recarga: el monto y cómo paga  -> el id de la recarga
-- 2) el navegador sube la foto a comprobantes/<id>/comprobante.jpg
-- 3) enviar_recarga: queda "revisando" y te avisa por Telegram
-- 4) en el panel: acreditar_recarga o rechazar_recarga

create or replace function public.crear_recarga(p_sesion text, p_monto numeric, p_metodo text, p_referencia text default '')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_perfil public.perfiles%rowtype;
  v_monto  numeric(10,2) := round(coalesce(p_monto, 0), 2);
  v_tasa   numeric;
  v_usdt   numeric(10,2);
  v_rec    public.recargas%rowtype;
begin
  v_perfil := public.perfil_de_sesion(p_sesion);
  if v_perfil.id is null then
    return jsonb_build_object('ok', false, 'error', 'sesion');
  end if;
  if v_monto < 10 or v_monto > 2000 then
    return jsonb_build_object('ok', false, 'error', 'La recarga va de 10 a 2000 Bs');
  end if;
  if coalesce(p_metodo, '') not in ('qr', 'binance') then
    return jsonb_build_object('ok', false, 'error', 'Elegí cómo vas a pagar');
  end if;
  if (select count(*) from public.recargas
      where perfil_id = v_perfil.id and estado = 'revisando') >= 3 then
    return jsonb_build_object('ok', false, 'error',
      'Ya tenés 3 recargas esperando revisión: esperá a que se aprueben');
  end if;
  if (select count(*) from public.recargas where creada_en > now() - interval '1 minute') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'Hay muchas recargas en este momento: probá en un minuto');
  end if;

  if p_metodo = 'binance' then
    select nullif(valor, '')::numeric into v_tasa from public.ajustes where clave = 'usdt_bs';
    if coalesce(v_tasa, 0) > 0 then
      v_usdt := ceil(v_monto / v_tasa * 100) / 100;
    end if;
  end if;

  insert into public.recargas (perfil_id, monto, metodo, usdt, referencia)
  values (v_perfil.id, v_monto, p_metodo, v_usdt, left(btrim(coalesce(p_referencia, '')), 80))
  returning * into v_rec;

  return jsonb_build_object('ok', true, 'id', v_rec.id, 'numero', v_rec.numero,
                            'monto', v_rec.monto, 'usdt', v_rec.usdt);
end;
$$;

-- ¿Se puede subir esta foto? Lo pregunta la política del bucket
-- comprobantes: solo a la carpeta de una recarga recién creada que
-- todavía no tiene foto, y con el nombre de siempre.
create or replace function public.puede_subir_comprobante(p_nombre text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if coalesce(p_nombre, '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/comprobante\.(jpg|png|webp)$' then
    return false;
  end if;
  v_id := split_part(p_nombre, '/', 1)::uuid;
  return exists (
    select 1 from public.recargas r
    where r.id = v_id
      and r.estado = 'sin_foto'
      and r.creada_en > now() - interval '2 hours')
    and not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'comprobantes' and o.name like v_id::text || '/%');
end;
$$;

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

  -- Te avisa por Telegram. Si Telegram no contesta, la recarga queda
  -- igual: la ves en el panel.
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

  return jsonb_build_object('ok', true, 'numero', v_rec.numero);
end;
$$;


-- ============================================================
-- 5. PAGAR CON SALDO
-- ============================================================
-- El cliente arma su compra como siempre (crear_compra: queda esperando
-- el pago) y en la página del QR toca "Pagar con mi saldo". Acá se
-- descuenta y se entrega en el acto.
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
  -- llamada (ver el encabezado del archivo)
  v_rol := current_setting('request.jwt.claim.role', true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  v_res := public.confirmar_compra(v_grupo, 'saldo', 'saldo:' || v_perfil.usuario);
  perform set_config('request.jwt.claim.role', coalesce(v_rol, ''), true);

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

  return jsonb_build_object('ok', true, 'total', v_total, 'saldo', v_nuevo,
                            'entregados', coalesce((v_res->>'entregados')::int, 0),
                            'sin_stock',  coalesce((v_res->>'sin_stock')::int, 0));
end;
$$;


-- ============================================================
-- 6. EL PANEL (solo el admin)
-- ============================================================

-- Las recargas: por defecto las que esperan revisión
create or replace function public.recargas_panel(p_estado text default 'revisando')
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', r.id, 'numero', r.numero, 'monto', r.monto, 'metodo', r.metodo,
             'usdt', r.usdt, 'referencia', r.referencia, 'foto', r.foto, 'estado', r.estado,
             'motivo', r.motivo, 'creada_en', r.creada_en, 'enviada_en', r.enviada_en,
             'resuelta_en', r.resuelta_en, 'resuelta_por', r.resuelta_por,
             'perfil_id', p.id, 'usuario', p.usuario, 'whatsapp', p.whatsapp, 'saldo', p.saldo)
           order by coalesce(r.enviada_en, r.creada_en) desc)
    from public.recargas r join public.perfiles p on p.id = r.perfil_id
    where r.estado <> 'sin_foto'
      and (p_estado is null or p_estado = 'todas' or r.estado = p_estado)
      and r.creada_en > now() - interval '120 days'), '[]'::jsonb);
end;
$$;

create or replace function public.acreditar_recarga(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec   public.recargas%rowtype;
  v_nuevo numeric(10,2);
  v_quien text := 'panel:' || coalesce(auth.jwt() ->> 'email', '?');
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  select * into v_rec from public.recargas where id = p_id for update;
  if not found then
    raise exception 'Esa recarga no existe';
  end if;
  if v_rec.estado = 'acreditada' then
    return jsonb_build_object('ok', true, 'ya', true);       -- dos toques: una sola vez
  end if;
  if v_rec.estado <> 'revisando' then
    raise exception 'Esta recarga no está esperando revisión';
  end if;

  update public.perfiles set saldo = saldo + v_rec.monto
  where id = v_rec.perfil_id
  returning saldo into v_nuevo;

  insert into public.movimientos (perfil_id, tipo, monto, saldo, detalle, recarga_id, por)
  values (v_rec.perfil_id, 'recarga', v_rec.monto, v_nuevo,
          'Recarga #' || v_rec.numero || case when v_rec.metodo = 'binance' then ' (Binance)' else ' (QR)' end,
          v_rec.id, v_quien);

  update public.recargas set estado = 'acreditada', resuelta_en = now(), resuelta_por = v_quien
  where id = v_rec.id;

  return jsonb_build_object('ok', true, 'saldo', v_nuevo);
end;
$$;

create or replace function public.rechazar_recarga(p_id uuid, p_motivo text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.recargas%rowtype;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  select * into v_rec from public.recargas where id = p_id for update;
  if not found then
    raise exception 'Esa recarga no existe';
  end if;
  if v_rec.estado <> 'revisando' then
    raise exception 'Esta recarga no está esperando revisión';
  end if;
  update public.recargas
  set estado = 'rechazada', motivo = left(nullif(btrim(coalesce(p_motivo, '')), ''), 200),
      resuelta_en = now(), resuelta_por = 'panel:' || coalesce(auth.jwt() ->> 'email', '?')
  where id = v_rec.id;
  return jsonb_build_object('ok', true);
end;
$$;

-- Los perfiles con su saldo
create or replace function public.perfiles_panel()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'id', p.id, 'usuario', p.usuario, 'whatsapp', p.whatsapp, 'saldo', p.saldo,
             'creado_en', p.creado_en, 'ultimo_ingreso', p.ultimo_ingreso,
             'bloqueado', p.bloqueado_hasta > now(),
             'recargado', (select coalesce(sum(m.monto), 0) from public.movimientos m
                           where m.perfil_id = p.id and m.tipo = 'recarga'),
             'gastado',   (select coalesce(-sum(m.monto), 0) from public.movimientos m
                           where m.perfil_id = p.id and m.tipo = 'compra'))
           order by p.saldo desc, p.creado_en desc)
    from public.perfiles p), '[]'::jsonb);
end;
$$;

-- Los movimientos de un perfil
create or replace function public.movimientos_panel(p_perfil uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'tipo', m.tipo, 'monto', m.monto, 'saldo', m.saldo, 'detalle', m.detalle,
             'por', m.por, 'creado_en', m.creado_en) order by m.creado_en desc)
    from (select * from public.movimientos where perfil_id = p_perfil
          order by creado_en desc limit 100) m), '[]'::jsonb);
end;
$$;

-- Sumar o restar saldo a mano (un error, una devolución, un regalo)
create or replace function public.ajustar_saldo(p_perfil uuid, p_monto numeric, p_nota text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_saldo numeric(10,2);
  v_monto numeric(10,2) := round(coalesce(p_monto, 0), 2);
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  if v_monto = 0 or abs(v_monto) > 5000 then
    raise exception 'El ajuste va de -5000 a 5000 Bs, y no puede ser 0';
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
  values (p_perfil, 'ajuste', v_monto, v_saldo, left(btrim(p_nota), 200),
          'panel:' || coalesce(auth.jwt() ->> 'email', '?'));
  return jsonb_build_object('ok', true, 'saldo', v_saldo);
end;
$$;

-- Si se olvidó la contraseña: una nueva al azar, que le mandás por
-- WhatsApp. Cierra todas sus sesiones y le saca el bloqueo.
create or replace function public.nueva_clave_perfil(p_perfil uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  -- Sin letras que se confunden (0/O, 1/l/I)
  c_letras constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_clave  text := '';
  v_bytes  bytea := extensions.gen_random_bytes(8);
  i        integer;
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador' using errcode = '42501';
  end if;
  for i in 0..7 loop
    v_clave := v_clave || substr(c_letras, 1 + (get_byte(v_bytes, i) % length(c_letras)), 1);
  end loop;
  update public.perfiles
  set clave_hash = extensions.crypt(v_clave, extensions.gen_salt('bf', 10)),
      intentos = 0, bloqueado_hasta = null
  where id = p_perfil;
  if not found then
    raise exception 'Ese perfil no existe';
  end if;
  delete from public.sesiones where perfil_id = p_perfil;
  return v_clave;
end;
$$;


-- ============================================================
-- 7. LOS COMPROBANTES (Storage)
-- ============================================================
-- Privado: nadie de afuera los ve, ni con el enlace. El panel los abre
-- con un enlace firmado que vence solo.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('comprobantes', 'comprobantes', false, 4194304,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "subir comprobante de su recarga" on storage.objects;
create policy "subir comprobante de su recarga"
  on storage.objects for insert
  to anon, authenticated
  with check (bucket_id = 'comprobantes' and public.puede_subir_comprobante(name));

drop policy if exists "solo admin ve comprobantes" on storage.objects;
create policy "solo admin ve comprobantes"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'comprobantes' and public.es_admin());

drop policy if exists "solo admin borra comprobantes" on storage.objects;
create policy "solo admin borra comprobantes"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'comprobantes' and public.es_admin());


-- ============================================================
-- 8. PERMISOS
-- ============================================================
-- Las tablas no se tocan desde la API, ni con RLS de por medio
-- (migración perfiles_tablas_cerradas)
revoke all on table public.perfiles, public.sesiones, public.movimientos, public.recargas
  from anon, authenticated;

-- La tienda (sin login de Supabase): con la llave de sesión del perfil
revoke execute on function public.crear_perfil(text, text, text)                 from public;
revoke execute on function public.iniciar_sesion(text, text)                     from public;
revoke execute on function public.cerrar_sesion(text)                            from public;
revoke execute on function public.mi_perfil(text)                                from public;
revoke execute on function public.cambiar_clave(text, text, text)                from public;
revoke execute on function public.crear_recarga(text, numeric, text, text)       from public;
revoke execute on function public.enviar_recarga(text, uuid)                     from public;
revoke execute on function public.pagar_con_saldo(text, text)                    from public;
revoke execute on function public.puede_subir_comprobante(text)                  from public;

grant execute on function public.crear_perfil(text, text, text)                  to anon, authenticated;
grant execute on function public.iniciar_sesion(text, text)                      to anon, authenticated;
grant execute on function public.cerrar_sesion(text)                             to anon, authenticated;
grant execute on function public.mi_perfil(text)                                 to anon, authenticated;
grant execute on function public.cambiar_clave(text, text, text)                 to anon, authenticated;
grant execute on function public.crear_recarga(text, numeric, text, text)        to anon, authenticated;
grant execute on function public.enviar_recarga(text, uuid)                      to anon, authenticated;
grant execute on function public.pagar_con_saldo(text, text)                     to anon, authenticated;
-- La usa la política del bucket, que corre con el rol del que sube
grant execute on function public.puede_subir_comprobante(text)                   to anon, authenticated;

-- El panel (con sesión de admin; adentro se pregunta es_admin)
revoke execute on function public.recargas_panel(text)                  from public, anon;
revoke execute on function public.acreditar_recarga(uuid)               from public, anon;
revoke execute on function public.rechazar_recarga(uuid, text)          from public, anon;
revoke execute on function public.perfiles_panel()                      from public, anon;
revoke execute on function public.movimientos_panel(uuid)               from public, anon;
revoke execute on function public.ajustar_saldo(uuid, numeric, text)    from public, anon;
revoke execute on function public.nueva_clave_perfil(uuid)              from public, anon;

grant execute on function public.recargas_panel(text)                   to authenticated;
grant execute on function public.acreditar_recarga(uuid)                to authenticated;
grant execute on function public.rechazar_recarga(uuid, text)           to authenticated;
grant execute on function public.perfiles_panel()                       to authenticated;
grant execute on function public.movimientos_panel(uuid)                to authenticated;
grant execute on function public.ajustar_saldo(uuid, numeric, text)     to authenticated;
grant execute on function public.nueva_clave_perfil(uuid)               to authenticated;


-- ============================================================
-- LISTO
-- ============================================================
-- Para ver cómo va:
--   select usuario, whatsapp, saldo from public.perfiles order by saldo desc;
--   select numero, monto, metodo, estado from public.recargas order by creada_en desc limit 20;
