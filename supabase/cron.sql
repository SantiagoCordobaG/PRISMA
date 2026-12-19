-- OPT-IN · Tarea de Supabase Cron que despierta al worker del historial.
-- No forma parte de la migración: requiere un despliegue real y secretos propios.
-- Requisitos: extensiones `pg_cron`, `pg_net` y `vault` habilitadas en el proyecto.
--
-- 1) Guardar una vez la URL de producción y el secreto del worker en Vault
--    (el valor nunca se escribe en este archivo ni en Git):
--    select vault.create_secret('https://TU-DOMINIO/api/history/sync', 'prisma_history_url');
--    select vault.create_secret('EL_MISMO_VALOR_QUE_CRON_SECRET', 'prisma_history_secret');
--
-- 2) Programar cada minuto. La condición EXISTS evita invocaciones vacías: solo
--    llama si hay una fila elegible (pendiente con lease libre/vencido y espera
--    cumplida, o reserva huérfana sin rid más antigua que el margen de 5 min).
--    El timeout de pg_net (155 s) queda por debajo de maxDuration (160 s) del route.
select cron.schedule(
  'prisma-history-sync',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'prisma_history_url'),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'prisma_history_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 155000
  )
  where exists (
    select 1 from public.prisma_generations
    where storage_path is null
      and (
        (
          provider_request_id is not null
          and status in ('queued', 'in_progress')
          and (locked_until is null or locked_until < now())
          and next_check_at <= now()
        )
        or (
          status = 'submitting'
          and provider_request_id is null
          and created_at < now() - interval '5 minutes'
          and (locked_until is null or locked_until < now())
        )
      )
  );
  $$
);
--
-- Operación: `select jobid, jobname, schedule, active from cron.job;`
--   y `select status_code, content from net._http_response order by created desc limit 5;`
-- Reversión sin borrar datos: `select cron.unschedule('prisma-history-sync');`
-- Rotar secretos: `select vault.update_secret((select id from vault.secrets where name='prisma_history_secret'), 'nuevo');`
-- La tabla y los archivos guardados no se tocan al desactivar la tarea.
