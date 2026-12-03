-- Rodar UMA vez no SQL Editor do Supabase, depois das migrações.
-- Troque os valores entre <> antes de rodar.
insert into public.plataforma_admins (email) values (lower('<email-do-administrador>'))
on conflict do nothing;

-- O SQL Editor roda como dono do banco, então cria a empresa direto (sem passar por criar_empresa()).
with nova as (
  insert into public.empresas (nome, cnpj, plano, limite_usuarios)
  values ('Wisecred Soluções Financeiras', '<cnpj>', 'por_usuario', null)
  returning id
)
insert into public.usuarios (empresa_id, id, data)
select id, 'master', jsonb_build_object('login', lower('<email-do-administrador>'), 'nome', '<nome>', 'master', true)
from nova;
