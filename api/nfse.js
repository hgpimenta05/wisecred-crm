// Wisecred CRM — emissão de NFS-e (padrão nacional) no servidor.
// POST /api/nfse  { acao: 'certificado' | 'emitir' | 'consultar' | 'cancelar' | 'convenio', ... }
// Precisa do login do usuário (Authorization: Bearer <token do Supabase>).
// O certificado A1 só é lido aqui, no servidor; nunca volta para o navegador.
import { abrirPfx, infoPublica } from '../lib/nfse/certificado.mjs';
import { infDpsXml, infCancelamentoXml, assinarDocumento, idDps, idPedidoEvento, prefixoIdDps, dataHoraBrasilia, hojeBrasilia, tag, so, VERSOES, comVersao, erroDeVersao } from '../lib/nfse/xml.mjs';
import { clienteSefin, deGzipB64, errosDe, AMBIENTES } from '../lib/nfse/sefin.mjs';

const SB_URL = process.env.SUPABASE_URL;
const SB_ANON = process.env.SUPABASE_ANON_KEY;
const CHAVE = process.env.NFSE_SERVIDOR_CHAVE;

class ErroUsuario extends Error { constructor(msg, extra) { super(msg); this.extra = extra; } }

async function sb(token, caminho, opcoes = {}) {
  const r = await fetch(SB_URL + caminho, { ...opcoes, headers: { apikey: SB_ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', ...(opcoes.headers || {}) } });
  const texto = await r.text(); let dados = null; try { dados = texto ? JSON.parse(texto) : null; } catch {}
  if (!r.ok) throw new ErroUsuario((dados && (dados.message || dados.msg)) || 'Falha ao acessar o banco de dados.');
  return dados;
}
const rpc = (token, nome, args) => sb(token, '/rest/v1/rpc/' + nome, { method: 'POST', body: JSON.stringify(args) });

async function lerNota(token, id) {
  const l = await sb(token, `/rest/v1/nfse_notas?id=eq.${encodeURIComponent(id)}&select=id,ambiente,serie,numero_dps,id_dps,situacao,chave,numero_nfse`);
  if (!l || !l[0]) throw new ErroUsuario('Nota não encontrada.');
  return l[0];
}

function cpfValido(c) { if (!/^\d{11}$/.test(c) || /^(\d)\1+$/.test(c)) return false; for (const n of [9, 10]) { let s = 0; for (let i = 0; i < n; i++) s += +c[i] * (n + 1 - i); if (((s * 10) % 11) % 10 !== +c[n]) return false; } return true; }
function cnpjValido(c) { if (!/^\d{14}$/.test(c) || /^(\d)\1+$/.test(c)) return false; const calc = n => { const p = n === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2]; const s = p.reduce((a, w, i) => a + +c[i] * w, 0); const r = s % 11; return r < 2 ? 0 : 11 - r; }; return calc(12) === +c[12] && calc(13) === +c[13]; }
const docValido = d => d.length === 11 ? cpfValido(d) : cnpjValido(d);

function conferirConfig(cfg) {
  const falta = [];
  if (!cnpjValido(so(cfg.cnpj)) && !cpfValido(so(cfg.cnpj))) falta.push('CNPJ da empresa');
  if (!/^\d{7}$/.test(so(cfg.cMun))) falta.push('município (código IBGE)');
  if (!/^\d{6}$/.test(so(cfg.cTribNac))) falta.push('código de tributação nacional do serviço');
  if (String(cfg.opSimpNac || '') === '3' && !(Number(String(cfg.pTotTribSN || '').replace(',', '.')) > 0)) falta.push('% tributos (Simples), obrigatório para ME/EPP');
  if (falta.length) throw new ErroUsuario('Complete a configuração da nota fiscal: ' + falta.join(', ') + '.');
}

function conferirNota(n) {
  const tm = n.tomador || {};
  const d = so(tm.doc);
  if (d && !docValido(d)) throw new ErroUsuario('CPF/CNPJ do tomador inválido.');
  if (d && !String(tm.nome || '').trim()) throw new ErroUsuario('Informe o nome do tomador.');
  const v = Number(n.valor);
  if (!(v > 0) || v > 1e12) throw new ErroUsuario('Informe o valor do serviço.');
  const desc = String(n.descricao || '').trim();
  if (!desc) throw new ErroUsuario('Informe a descrição do serviço.');
  if (desc.length > 2000) throw new ErroUsuario('A descrição pode ter no máximo 2000 caracteres.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(n.competencia || '')) throw new ErroUsuario('Informe a data de competência.');
  if (n.competencia > hojeBrasilia()) throw new ErroUsuario('A competência não pode ser depois de hoje.');
}

const certDe = ctx => { const c = abrirPfx(ctx.pfx, ctx.senha); if (new Date(c.validoAte) < new Date()) throw new ErroUsuario('O certificado A1 está vencido. Cadastre um novo em Configuração.'); return c; };

function resumoNfse(xml) {
  return { numero_nfse: tag(xml, 'nNFSe') || null, chave: (/Id="NFS([0-9A-Za-z]{50})"/.exec(xml) || [])[1] || null };
}

// ---------- ações ----------
async function certificado(token, body) {
  const pfx = String(body.pfx || '').replace(/^data:[^,]*,/, '');
  if (!pfx || pfx.length > 200000) throw new ErroUsuario('Envie o arquivo .pfx do certificado A1.');
  const c = abrirPfx(pfx, body.senha);
  if (new Date(c.validoAte) < new Date()) throw new ErroUsuario('Este certificado está vencido (válido até ' + c.validoAte.slice(0, 10).split('-').reverse().join('/') + ').');
  const info = infoPublica(c);
  await rpc(token, 'nfse_salvar_certificado', { p_chave: CHAVE, p_pfx_b64: pfx, p_senha: String(body.senha ?? ''), p_info: info });
  return { ok: true, cert: info };
}

async function emitir(token, body) {
  const ambiente = body.ambiente === 'producao' ? 'producao' : 'homologacao';
  if (ambiente === 'producao' && body.confirmarProducao !== true) throw new ErroUsuario('Confirme que deseja emitir uma nota REAL em produção.');
  const n = body.nota || {};
  conferirNota(n);
  const ctx = await rpc(token, 'nfse_credencial', { p_chave: CHAVE, p_acao: 'criar' });
  const cfg = ctx.dados || {};
  conferirConfig(cfg);
  if (ambiente === 'producao' && !ctx.producao_liberada) throw new ErroUsuario('A emissão em produção ainda não foi liberada pelo master.');
  const cert = certDe(ctx);
  if (cert.cnpj && so(cfg.cnpj).length === 14 && cert.cnpj.slice(0, 8) !== so(cfg.cnpj).slice(0, 8)) throw new ErroUsuario('O certificado cadastrado é de outro CNPJ (' + cert.cnpj + ').');

  const tm = n.tomador || {};
  const ini = await rpc(token, 'nfse_iniciar', { p_chave: CHAVE, p_ambiente: ambiente, p_nota: {
    id_dps_prefixo: prefixoIdDps(cfg.cMun, cfg.cnpj), tomador_nome: tm.nome || null, tomador_doc: so(tm.doc) || null,
    valor: Number(n.valor).toFixed(2), competencia: n.competencia, descricao: String(n.descricao).trim(), pedido: n } });
  const id = idDps(cfg.cMun, cfg.cnpj, ini.serie, ini.numero);
  const sef = clienteSefin(cert, ambiente);
  let xml;
  try {
    const versoes = VERSOES[ambiente];
    const dhEmi = dataHoraBrasilia(new Date(Date.now() - 60000));
    // O conteúdo muda conforme a versão do leiaute (1.02 tem finNFSe e outra ordem no cServ), então assina de novo
    const montar = versao => assinarDocumento({ raiz: 'DPS', inf: 'infDPS', id, versao, keyPem: cert.keyPem, certB64: cert.certB64,
      conteudo: infDpsXml({ cfg, n, tpAmb: AMBIENTES[ambiente].tpAmb, serie: ini.serie, numero: ini.numero, dhEmi, versao }) });
    xml = montar(versoes[0]);
    let r;
    try {
      r = await sef.emitir(xml);
      // Ambiente quer a outra versão do leiaute: reenvia a mesma DPS (foi recusada, o número não foi usado)
      if (!(r.dados && r.dados.nfseXmlGZipB64) && erroDeVersao(errosDe(r))) { xml = montar(versoes[1]); r = await sef.emitir(xml); }
    }
    catch (e) {
      await rpc(token, 'nfse_atualizar', { p_chave: CHAVE, p_id: ini.id, p_campos: { situacao: 'erro', xml_dps: xml, erros: [{ codigo: 'REDE', descricao: 'Sem resposta do Emissor Nacional: ' + e.message + ' Use "Consultar" para saber se a nota saiu.' }] } });
      throw new ErroUsuario('O Emissor Nacional não respondeu. Use "Consultar" na nota para saber se ela foi gerada.', { id: ini.id });
    }
    const d = r.dados || {};
    if ((r.status === 200 || r.status === 201) && d.nfseXmlGZipB64) {
      const xmlNfse = deGzipB64(d.nfseXmlGZipB64); const res = resumoNfse(xmlNfse);
      const campos = { situacao: 'emitida', chave: d.chaveAcesso || res.chave, numero_nfse: res.numero_nfse, xml_dps: xml, xml_nfse: xmlNfse, alertas: d.alertas || null, erros: null, emitida_em: new Date().toISOString() };
      await rpc(token, 'nfse_atualizar', { p_chave: CHAVE, p_id: ini.id, p_campos: campos });
      return { ok: true, id: ini.id, situacao: 'emitida', chave: campos.chave, numero_nfse: campos.numero_nfse, alertas: d.alertas || [] };
    }
    const erros = errosDe(r);
    // DPS já processada antes (ex.: resposta perdida): busca a nota gerada
    if (erros.some(e => /E0014/.test(e.codigo))) { await recuperar(token, sef, { id: ini.id, id_dps: id }); return { ok: true, id: ini.id, situacao: 'emitida' }; }
    await rpc(token, 'nfse_atualizar', { p_chave: CHAVE, p_id: ini.id, p_campos: { situacao: 'rejeitada', xml_dps: xml, erros } });
    throw new ErroUsuario('O Emissor Nacional recusou a nota.', { id: ini.id, erros });
  } finally { sef.fechar(); }
}

// Busca a NFS-e pela DPS (quando não temos a chave) ou pela chave; confere cancelamento.
async function recuperar(token, sef, nota) {
  let chave = nota.chave;
  if (!chave) {
    const r = await sef.consultarDps(nota.id_dps);
    if (r.status === 404) return { situacao: null, mensagem: 'O Emissor Nacional não tem nota gerada para esta DPS.' };
    chave = r.dados && r.dados.chaveAcesso;
    if (!chave) throw new ErroUsuario('Não consegui consultar a DPS.', { erros: errosDe(r) });
  }
  const r = await sef.consultarNfse(chave);
  if (r.status !== 200 || !r.dados || !r.dados.nfseXmlGZipB64) throw new ErroUsuario('Não consegui consultar a nota.', { erros: errosDe(r) });
  const xmlNfse = deGzipB64(r.dados.nfseXmlGZipB64); const res = resumoNfse(xmlNfse);
  const ev = await sef.consultarEvento(chave).catch(() => null);
  let xmlCancel = null;
  if (ev && ev.status === 200 && ev.dados) { const c = ev.dados.eventoXmlGZipB64 || (ev.dados.eventos && ev.dados.eventos[0] && ev.dados.eventos[0].arquivoXml); if (c) xmlCancel = deGzipB64(c); }
  const campos = { situacao: xmlCancel ? 'cancelada' : 'emitida', chave, numero_nfse: res.numero_nfse, xml_nfse: xmlNfse, erros: null };
  if (xmlCancel) { campos.xml_cancel = xmlCancel; campos.cancelada_em = new Date().toISOString(); }
  if (!nota.situacao || nota.situacao !== 'emitida') campos.emitida_em = new Date().toISOString();
  await rpc(token, 'nfse_atualizar', { p_chave: CHAVE, p_id: nota.id, p_campos: campos });
  return { situacao: campos.situacao, chave, numero_nfse: res.numero_nfse };
}

async function consultar(token, body) {
  const nota = await lerNota(token, body.id);
  const ctx = await rpc(token, 'nfse_credencial', { p_chave: CHAVE, p_acao: 'ver' });
  const sef = clienteSefin(certDe(ctx), nota.ambiente);
  try { return { ok: true, ...(await recuperar(token, sef, nota)) }; } finally { sef.fechar(); }
}

async function cancelar(token, body) {
  const nota = await lerNota(token, body.id);
  if (nota.situacao !== 'emitida' || !nota.chave) throw new ErroUsuario('Só é possível cancelar uma nota emitida.');
  if (nota.ambiente === 'producao' && body.confirmarProducao !== true) throw new ErroUsuario('Confirme o cancelamento da nota REAL em produção.');
  const cMotivo = ['1', '2', '9'].includes(String(body.cMotivo)) ? String(body.cMotivo) : '';
  const xMotivo = String(body.xMotivo || '').trim();
  if (!cMotivo) throw new ErroUsuario('Escolha o motivo do cancelamento.');
  if (xMotivo.length < 15 || xMotivo.length > 255) throw new ErroUsuario('A justificativa precisa ter de 15 a 255 caracteres.');
  const ctx = await rpc(token, 'nfse_credencial', { p_chave: CHAVE, p_acao: 'excluir' });
  const cert = certDe(ctx);
  const cfg = ctx.dados || {};
  const id = idPedidoEvento(nota.chave);
  const conteudo = infCancelamentoXml({ tpAmb: AMBIENTES[nota.ambiente].tpAmb, cnpj: cfg.cnpj, chave: nota.chave, cMotivo, xMotivo, dhEvento: dataHoraBrasilia(new Date(Date.now() - 60000)) });
  const versoes = VERSOES[nota.ambiente];
  let xml = assinarDocumento({ raiz: 'pedRegEvento', inf: 'infPedReg', id, conteudo, keyPem: cert.keyPem, certB64: cert.certB64, versao: versoes[0] });
  const sef = clienteSefin(cert, nota.ambiente);
  try {
    let r = await sef.evento(nota.chave, xml);
    if (!(r.dados && (r.dados.eventoXmlGZipB64 || r.dados.eventos)) && erroDeVersao(errosDe(r))) { xml = comVersao(xml, versoes[1]); r = await sef.evento(nota.chave, xml); }
    const d = r.dados || {};
    const ret = d.eventoXmlGZipB64 || (d.eventos && d.eventos[0] && d.eventos[0].arquivoXml);
    if ((r.status === 200 || r.status === 201) && ret) {
      await rpc(token, 'nfse_atualizar', { p_chave: CHAVE, p_id: nota.id, p_campos: { situacao: 'cancelada', xml_cancel: deGzipB64(ret), cancel_motivo: { cMotivo, xMotivo }, cancelada_em: new Date().toISOString() } });
      return { ok: true, situacao: 'cancelada' };
    }
    throw new ErroUsuario('O Emissor Nacional não aceitou o cancelamento.', { erros: errosDe(r) });
  } finally { sef.fechar(); }
}

async function convenio(token, body) {
  const ctx = await rpc(token, 'nfse_credencial', { p_chave: CHAVE, p_acao: 'ver' });
  const cMun = so(body.cMun || (ctx.dados || {}).cMun);
  if (!/^\d{7}$/.test(cMun)) throw new ErroUsuario('Informe o código IBGE do município.');
  const ambiente = body.ambiente === 'producao' ? 'producao' : 'homologacao';
  const sef = clienteSefin(certDe(ctx), ambiente);
  try {
    const r = await sef.convenio(cMun);
    const p = r.dados && (r.dados.parametrosConvenio || r.dados);
    return { ok: true, status: r.status, aderente: p && p.aderenteAmbienteNacional !== undefined ? +p.aderenteAmbienteNacional === 1 : null, emissorNacional: p ? p.aderenteEmissorNacional ?? null : null, dados: r.dados };
  } finally { sef.fechar(); }
}

const ACOES = { certificado, emitir, consultar, cancelar, convenio };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.status(405).json({ erro: 'Use POST.' }); return; }
  if (!SB_URL || !SB_ANON || !CHAVE) { res.status(500).json({ erro: 'Emissor de NFS-e não configurado no servidor (variáveis do Vercel).' }); return; }
  const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) { res.status(401).json({ erro: 'Faça login novamente.' }); return; }
  const body = typeof req.body === 'string' ? (() => { try { return JSON.parse(req.body); } catch { return {}; } })() : (req.body || {});
  const fn = ACOES[body.acao];
  if (!fn) { res.status(400).json({ erro: 'Ação inválida.' }); return; }
  try { res.status(200).json(await fn(token, body)); }
  catch (e) {
    if (e instanceof ErroUsuario || /certificado|senha/i.test(e.message)) res.status(400).json({ erro: e.message, ...(e.extra || {}) });
    else { console.error('nfse', body.acao, e); res.status(502).json({ erro: 'Falha ao falar com o Emissor Nacional: ' + e.message }); }
  }
}
