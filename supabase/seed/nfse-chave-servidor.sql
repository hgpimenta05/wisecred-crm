-- Gera a chave do servidor do emissor de NFS-e.
-- O banco guarda só o hash; a chave aparece UMA vez no resultado abaixo.
-- Copie o valor para o Vercel: Settings › Environment Variables › NFSE_SERVIDOR_CHAVE
-- (Production e Preview, tipo Sensitive) e faça um novo deploy.
-- Rodar de novo gera outra chave e invalida a anterior.
with nova as (select encode(gen_random_bytes(32), 'hex') as k),
     gravada as (
       insert into public.nfse_servidor (id, hash)
       select 1, encode(digest(k, 'sha256'), 'hex') from nova
       on conflict (id) do update set hash = excluded.hash, criado_em = now()
       returning 1)
select k as "NFSE_SERVIDOR_CHAVE (copie para o Vercel)" from nova, gravada;
