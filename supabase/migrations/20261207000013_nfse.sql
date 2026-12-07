-- =====================================================================
-- Wisecred CRM — Nota Fiscal de Serviço eletrônica (NFS-e, padrão nacional)
-- Rodar uma vez no SQL Editor do Supabase (depois das migrações anteriores).
--
-- Como funciona:
--  * A emissão roda no servidor (função /api/nfse do Vercel, em Node.js),
--    que fala direto com o Emissor Nacional (Sefin Nacional) usando o
--    certificado A1 da empresa (mTLS) e assina a DPS.
--  * O certificado (.pfx) e a senha ficam no cofre do Supabase (Vault).
--    Só o servidor consegue lê-los, e só com a chave do servidor
--    (NFSE_SERVIDOR_CHAVE, guardada no Vercel). O navegador nunca recebe.
--  * Tudo respeita a empresa do usuário logado e o grupo de acesso
--    (módulo Financeiro): ver = consultar, criar = emitir, excluir = cancelar.
--    Configurar e trocar certificado: só o master.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Configuração fiscal por empresa
-- ---------------------------------------------------------------------
create table if not exists public.nfse_config (
  empresa_id     uuid primary key references public.empresas(id) on delete cascade default public.minha_empresa(),
  dados          jsonb not null default '{}'::jsonb,   -- CNPJ, IM, município, regime, serviço padrão, alíquotas...
  serie          int not null default 1,               -- série da DPS (1 a 49999 = aplicativo próprio)
  prox_homolog   bigint not null default 1,            -- próximo número de DPS em homologação
  prox_producao  bigint not null default 1,            -- próximo número de DPS em produção
  producao_liberada boolean not null default false,    -- o master libera a emissão real
  cert_info      jsonb,                                -- titular, CNPJ e validade (sem a chave)
  cert_secret    uuid,                                 -- referência ao .pfx no Vault (não é o arquivo)
  senha_secret   uuid,                                 -- referência à senha no Vault
  atualizado_em  timestamptz not null default now(),
  atualizado_por uuid
);
alter table public.nfse_config enable row level security;

-- ---------------------------------------------------------------------
-- 2. Notas emitidas (e tentativas rejeitadas)
-- ---------------------------------------------------------------------
create table if not exists public.nfse_notas (
  id            uuid primary key default gen_random_uuid(),
  empresa_id    uuid not null references public.empresas(id) on delete cascade,
  ambiente      text not null check (ambiente in ('homologacao','producao')),
  serie         int not null,
  numero_dps    bigint not null,
  id_dps        text not null,
  situacao      text not null default 'processando'
                check (situacao in ('processando','emitida','rejeitada','cancelada','erro')),
  chave         text,                 -- chave de acesso (50 dígitos)
  numero_nfse   text,
  tomador_nome  text,
  tomador_doc   text,
  valor         numeric(15,2) not null,
  competencia   date,
  descricao     text,
  pedido        jsonb not null default '{}'::jsonb,  -- o que foi pedido na tela
  erros         jsonb,
  alertas       jsonb,
  xml_dps       text,
  xml_nfse      text,
  xml_cancel    text,
  cancel_motivo jsonb,
  criado_por    uuid default auth.uid(),
  criado_email  text default (auth.jwt()->>'email'),
  criado_em     timestamptz not null default now(),
  emitida_em    timestamptz,
  cancelada_em  timestamptz,
  atualizado_em timestamptz not null default now(),
  unique (empresa_id, ambiente, id_dps)
);
alter table public.nfse_notas enable row level security;
create index if not exists nfse_notas_emp_idx on public.nfse_notas (empresa_id, criado_em desc);
create unique index if not exists nfse_notas_chave_idx on public.nfse_notas (chave) where chave is not null;

-- Leitura pela tela; gravação só pelas funções abaixo (o servidor chama com a chave dele)
drop policy if exists ver on public.nfse_config;
create policy ver on public.nfse_config for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('financeiro','ver'));
drop policy if exists ver on public.nfse_notas;
create policy ver on public.nfse_notas for select to authenticated
  using (empresa_id = public.minha_empresa() and public.pode('financeiro','ver'));

-- Colunas de referência ao cofre não precisam ir para a tela
revoke select on public.nfse_config from anon, authenticated;
grant select (empresa_id, dados, serie, prox_homolog, prox_producao, producao_liberada, cert_info, atualizado_em)
  on public.nfse_config to authenticated;
revoke insert, update, delete on public.nfse_notas from anon, authenticated;
revoke insert, update, delete on public.nfse_config from anon, authenticated;

-- ---------------------------------------------------------------------
-- 3. Chave do servidor. Aqui fica só o hash SHA-256; a chave mesmo está
--    na variável NFSE_SERVIDOR_CHAVE do Vercel (gerada por seed/nfse-chave-servidor.sql).
-- ---------------------------------------------------------------------
create table if not exists public.nfse_servidor (
  id   int primary key default 1 check (id = 1),
  hash text not null,
  criado_em timestamptz not null default now()
);
alter table public.nfse_servidor enable row level security;  -- sem políticas: ninguém lê pela API
revoke all on public.nfse_servidor from anon, authenticated;

create or replace function public.nfse_servidor_ok(p_chave text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select coalesce((select hash from public.nfse_servidor where id = 1) = encode(digest(coalesce(p_chave,''), 'sha256'), 'hex'), false)
$$;
revoke execute on function public.nfse_servidor_ok(text) from public, anon;

-- ---------------------------------------------------------------------
-- 4. Funções chamadas pela tela
-- ---------------------------------------------------------------------
-- Salvar a configuração fiscal (só o master)
create or replace function public.nfse_salvar_config(p_dados jsonb, p_serie int, p_prox_homolog bigint, p_prox_producao bigint, p_producao_liberada boolean)
returns void language plpgsql security definer set search_path = public as $$
declare emp uuid := public.minha_empresa();
begin
  if emp is null or not public.sou_master() then raise exception 'Somente o master pode alterar a configuração da nota fiscal.'; end if;
  if p_serie is null or p_serie < 1 or p_serie > 49999 then raise exception 'A série precisa estar entre 1 e 49999.'; end if;
  if coalesce(p_prox_homolog,0) < 1 or coalesce(p_prox_producao,0) < 1 then raise exception 'O próximo número da DPS precisa ser 1 ou mais.'; end if;
  insert into public.nfse_config (empresa_id, dados, serie, prox_homolog, prox_producao, producao_liberada, atualizado_por)
  values (emp, coalesce(p_dados,'{}'::jsonb), p_serie, p_prox_homolog, p_prox_producao, coalesce(p_producao_liberada,false), auth.uid())
  on conflict (empresa_id) do update set dados = excluded.dados, serie = excluded.serie, prox_homolog = excluded.prox_homolog,
    prox_producao = excluded.prox_producao, producao_liberada = excluded.producao_liberada, atualizado_em = now(), atualizado_por = auth.uid();
  insert into public.auditoria (empresa_id, usuario, email, tabela, registro, acao, depois)
  values (emp, auth.uid(), auth.jwt()->>'email', 'nfse_config', emp::text, 'UPDATE',
          jsonb_build_object('dados', p_dados, 'serie', p_serie, 'prox_homolog', p_prox_homolog, 'prox_producao', p_prox_producao, 'producao_liberada', p_producao_liberada));
end $$;

-- ---------------------------------------------------------------------
-- 5. Funções chamadas só pelo servidor (exigem a chave do servidor)
-- ---------------------------------------------------------------------
-- Guardar o certificado A1 no cofre (o servidor já abriu o .pfx e conferiu a senha)
create or replace function public.nfse_salvar_certificado(p_chave text, p_pfx_b64 text, p_senha text, p_info jsonb)
returns void language plpgsql security definer set search_path = public, vault as $$
declare emp uuid := public.minha_empresa(); cfg public.nfse_config%rowtype;
begin
  if not public.nfse_servidor_ok(p_chave) then raise exception 'Acesso negado.'; end if;
  if emp is null or not public.sou_master() then raise exception 'Somente o master pode cadastrar o certificado.'; end if;
  insert into public.nfse_config (empresa_id) values (emp) on conflict (empresa_id) do nothing;
  select * into cfg from public.nfse_config where empresa_id = emp for update;
  if cfg.cert_secret is not null then perform vault.update_secret(cfg.cert_secret, p_pfx_b64);
  else cfg.cert_secret := vault.create_secret(p_pfx_b64, 'nfse_pfx_' || emp::text, 'Certificado A1 (NFS-e)'); end if;
  if cfg.senha_secret is not null then perform vault.update_secret(cfg.senha_secret, p_senha);
  else cfg.senha_secret := vault.create_secret(p_senha, 'nfse_senha_' || emp::text, 'Senha do certificado A1 (NFS-e)'); end if;
  update public.nfse_config set cert_secret = cfg.cert_secret, senha_secret = cfg.senha_secret, cert_info = p_info,
    atualizado_em = now(), atualizado_por = auth.uid() where empresa_id = emp;
  insert into public.auditoria (empresa_id, usuario, email, tabela, registro, acao, depois)
  values (emp, auth.uid(), auth.jwt()->>'email', 'nfse_certificado', emp::text, 'UPDATE', p_info);
end $$;

-- Configuração + certificado para o servidor emitir/consultar/cancelar.
-- p_acao: 'ver' (consultar), 'criar' (emitir), 'excluir' (cancelar)
create or replace function public.nfse_credencial(p_chave text, p_acao text) returns jsonb
language plpgsql stable security definer set search_path = public, vault as $$
declare emp uuid := public.minha_empresa(); cfg public.nfse_config%rowtype;
begin
  if not public.nfse_servidor_ok(p_chave) then raise exception 'Acesso negado.'; end if;
  if emp is null then raise exception 'Usuário sem empresa.'; end if;
  if p_acao not in ('ver','criar','excluir') or not public.pode('financeiro', p_acao) then
    raise exception 'Seu grupo de acesso não permite esta ação no Financeiro.'; end if;
  select * into cfg from public.nfse_config where empresa_id = emp;
  if cfg.empresa_id is null or cfg.cert_secret is null then raise exception 'Cadastre o certificado A1 em Financeiro › Notas fiscais › Configuração.'; end if;
  return jsonb_build_object(
    'empresa_id', emp, 'dados', cfg.dados, 'serie', cfg.serie, 'producao_liberada', cfg.producao_liberada, 'cert_info', cfg.cert_info,
    'pfx', (select decrypted_secret from vault.decrypted_secrets where id = cfg.cert_secret),
    'senha', (select decrypted_secret from vault.decrypted_secrets where id = cfg.senha_secret));
end $$;

-- Reservar o próximo número de DPS e abrir o registro da nota
create or replace function public.nfse_iniciar(p_chave text, p_ambiente text, p_nota jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare emp uuid := public.minha_empresa(); cfg public.nfse_config%rowtype; num bigint; nid uuid;
begin
  if not public.nfse_servidor_ok(p_chave) then raise exception 'Acesso negado.'; end if;
  if emp is null or not public.pode('financeiro','criar') then raise exception 'Seu grupo de acesso não permite emitir nota fiscal.'; end if;
  if p_ambiente not in ('homologacao','producao') then raise exception 'Ambiente inválido.'; end if;
  select * into cfg from public.nfse_config where empresa_id = emp for update;
  if cfg.empresa_id is null then raise exception 'Configure a nota fiscal antes de emitir.'; end if;
  if p_ambiente = 'producao' and not cfg.producao_liberada then raise exception 'A emissão em produção ainda não foi liberada pelo master.'; end if;
  if p_ambiente = 'producao' then num := cfg.prox_producao; update public.nfse_config set prox_producao = num + 1 where empresa_id = emp;
  else num := cfg.prox_homolog; update public.nfse_config set prox_homolog = num + 1 where empresa_id = emp; end if;
  insert into public.nfse_notas (empresa_id, ambiente, serie, numero_dps, id_dps, tomador_nome, tomador_doc, valor, competencia, descricao, pedido)
  values (emp, p_ambiente, cfg.serie, num, p_nota->>'id_dps_prefixo' || lpad(cfg.serie::text, 5, '0') || lpad(num::text, 15, '0'),
          p_nota->>'tomador_nome', p_nota->>'tomador_doc', (p_nota->>'valor')::numeric, nullif(p_nota->>'competencia','')::date,
          p_nota->>'descricao', coalesce(p_nota->'pedido','{}'::jsonb))
  returning id into nid;
  return jsonb_build_object('id', nid, 'numero', num, 'serie', cfg.serie);
end $$;

-- Gravar o resultado (emitida, rejeitada, cancelada, erro...)
create or replace function public.nfse_atualizar(p_chave text, p_id uuid, p_campos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare emp uuid := public.minha_empresa(); n public.nfse_notas%rowtype;
begin
  if not public.nfse_servidor_ok(p_chave) then raise exception 'Acesso negado.'; end if;
  select * into n from public.nfse_notas where id = p_id;
  if n.id is null or n.empresa_id is distinct from emp or not public.pode('financeiro','ver') then raise exception 'Nota não encontrada.'; end if;
  update public.nfse_notas set
    situacao     = coalesce(p_campos->>'situacao', situacao),
    chave        = coalesce(p_campos->>'chave', chave),
    numero_nfse  = coalesce(p_campos->>'numero_nfse', numero_nfse),
    erros        = case when p_campos ? 'erros' then p_campos->'erros' else erros end,
    alertas      = case when p_campos ? 'alertas' then p_campos->'alertas' else alertas end,
    xml_dps      = coalesce(p_campos->>'xml_dps', xml_dps),
    xml_nfse     = coalesce(p_campos->>'xml_nfse', xml_nfse),
    xml_cancel   = coalesce(p_campos->>'xml_cancel', xml_cancel),
    cancel_motivo= coalesce(p_campos->'cancel_motivo', cancel_motivo),
    emitida_em   = coalesce((p_campos->>'emitida_em')::timestamptz, emitida_em),
    cancelada_em = coalesce((p_campos->>'cancelada_em')::timestamptz, cancelada_em),
    atualizado_em = now()
  where id = p_id;
  if p_campos ? 'situacao' then
    insert into public.auditoria (empresa_id, usuario, email, tabela, registro, acao, antes, depois)
    values (emp, auth.uid(), auth.jwt()->>'email', 'nfse_notas', p_id::text, 'UPDATE',
            jsonb_build_object('situacao', n.situacao), jsonb_build_object('situacao', p_campos->>'situacao', 'ambiente', n.ambiente, 'chave', coalesce(p_campos->>'chave', n.chave)));
  end if;
end $$;

revoke execute on function public.nfse_salvar_certificado(text,text,text,jsonb) from public, anon;
revoke execute on function public.nfse_credencial(text,text) from public, anon;
revoke execute on function public.nfse_iniciar(text,text,jsonb) from public, anon;
revoke execute on function public.nfse_atualizar(text,uuid,jsonb) from public, anon;
revoke execute on function public.nfse_salvar_config(jsonb,int,bigint,bigint,boolean) from public, anon;
grant execute on function public.nfse_salvar_certificado(text,text,text,jsonb) to authenticated;
grant execute on function public.nfse_credencial(text,text) to authenticated;
grant execute on function public.nfse_iniciar(text,text,jsonb) to authenticated;
grant execute on function public.nfse_atualizar(text,uuid,jsonb) to authenticated;
grant execute on function public.nfse_salvar_config(jsonb,int,bigint,bigint,boolean) to authenticated;

-- Atualização em tempo real da lista de notas
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.nfse_notas; exception when duplicate_object then null; end;
  end if;
end $$;
