-- Configuração inicial da NFS-e da Wisecred (GHP Assessoria e Consultoria LTDA),
-- tirada das notas já emitidas no Emissor Nacional (nov/2026).
-- Série 1: as séries 70000+ são do emissor web do governo; aplicativo próprio usa 1 a 49999.
insert into public.nfse_config (empresa_id, dados, serie, prox_homolog, prox_producao, producao_liberada)
select e.id, jsonb_build_object(
  'cnpj','28154259000106', 'razao','GHP ASSESSORIA E CONSULTORIA LTDA', 'im','', 'cep','37150000', 'cMun','3114402', 'municipio','Carmo do Rio Claro/MG',
  'fone','3598934615', 'email','GHPASSESSORIA@YAHOO.COM',
  'opSimpNac','3', 'regApTribSN','1', 'regEspTrib','0', 'pTotTribSN','',
  'cTribNac','170601', 'cTribMun','', 'cNBS','118061000', 'pAliq','', 'tpRetISSQN','1',
  'descricaoPadrao','Prestação de serviço de correspondente bancário.',
  'tomadores', jsonb_build_array(
    jsonb_build_object('doc','41890497000148','nome','PROMOTORA AKI LTDA','end',jsonb_build_object('cep','06454000','cMun','3505708','municipio','Barueri/SP','xLgr','RIO NEGRO','nro','503','xCpl','SALA 110','xBairro','ALPHAVILLE CENTRO INDUSTRIAL E EMPRESARIAL')),
    jsonb_build_object('doc','53795773000178','nome','BEVI SPCAPITAL INFORMACOES CADASTRAIS LTDA','end',jsonb_build_object('cep','19210005','cMun','3553906','municipio','Tarabai/SP','xLgr','AV 7 DE SETEMBRO','nro','2293','xCpl','SALA A','xBairro','CENTRO')),
    jsonb_build_object('doc','11136177000136','nome','MASS SERVICOS DE INFORMACOES CADASTRAIS LTDA','end',jsonb_build_object('cep','19580061','cMun','3502408','municipio','Anhumas/SP','xLgr','R VICENTE JOSE','nro','511','xBairro','JARDIM PAULISTA')),
    jsonb_build_object('doc','68336801000166','nome','STAYSAFE GESTAO, TECNOLOGIA E SERVICOS LTDA.','fone','48999654714','email','viniciuse.melo@gmail.com','end',jsonb_build_object('cep','88085180','cMun','4205407','municipio','Florianópolis/SC','xLgr','VIDEIRA','nro','85','xCpl','SALA VIRTUAL 01','xBairro','ABRAAO')),
    jsonb_build_object('doc','13029909000114','nome','IT''S SOLUCOES LTDA','end',jsonb_build_object('cep','39900000','cMun','3101706','municipio','Almenara/MG','xLgr','ARGEMIRO AGUILAR','nro','498','xCpl','SALA 03','xBairro','CENTRO')))
), 1, 1, 1, false
from (select id from public.empresas order by criado_em limit 1) e
on conflict (empresa_id) do update set dados = excluded.dados || jsonb_build_object('tomadores', excluded.dados->'tomadores');
