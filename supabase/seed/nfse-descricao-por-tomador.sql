-- Descrição do serviço padrão de cada tomador, tirada das notas de exemplo (out/nov 2026).
-- {MES_ANTERIOR} vira o mês anterior à competência (ex.: competência 06/10/2026 -> SETEMBRO/2026).
-- Pode rodar mais de uma vez; não mexe em outros campos dos tomadores.
with d(doc, descricao) as (values
  ('41890497000148', 'Prestação Serviço Correspondente Bancário ref. A PROMOTORA AKI Dados Bancários Conta PJ Nome: GHP ASSESSORIA CNPJ: 28.154.259/0001-06 Banco: 336 - Banco C6 S.A. Agência: 0001 Conta: 13424014-6 Chave PIX: 43a15903-29b3-44b1-a820-38d9f0485fe6'),
  ('53795773000178', 'Atividades de cobranças e informações cadastrais.'),
  ('11136177000136', 'Atividades de cobranças e informações cadastrais.'),
  ('68336801000166', 'Atividades de cobranças e informações cadastrais.'),
  ('13029909000114', 'Nota fiscal referente a serviços prestados no mês {MES_ANTERIOR}.')
)
update public.nfse_config c
set dados = jsonb_set(c.dados, '{tomadores}', (
  select coalesce(jsonb_agg(case when d.descricao is not null then t || jsonb_build_object('descricao', d.descricao) else t end order by n), '[]'::jsonb)
  from jsonb_array_elements(coalesce(c.dados->'tomadores', '[]'::jsonb)) with ordinality as x(t, n)
  left join d on d.doc = regexp_replace(t->>'doc', '\D', '', 'g')))
where c.dados ? 'tomadores';

select jsonb_path_query(dados, '$.tomadores[*] ? (@.descricao != null)') ->> 'nome' as tomador_com_descricao from public.nfse_config;
