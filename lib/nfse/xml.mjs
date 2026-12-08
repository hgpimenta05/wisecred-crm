// Monta e assina os XMLs do padrão nacional da NFS-e (leiaute 1.01).
// O XML é gerado já na forma canônica (C14N): sem espaços entre tags, sem
// elementos vazios e com o texto escapado. Assim o digest calculado aqui é o
// mesmo que a Sefin calcula ao conferir a assinatura.
import { createHash, createSign } from 'node:crypto';

export const NS = 'http://www.sped.fazenda.gov.br/nfse';
const DSIG = 'http://www.w3.org/2000/09/xmldsig#';
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
export const VERSAO = '1.01';
// Desde 07/12/2026 (NT 009, release 3) a produção restrita só aceita versao="1.02" na raiz;
// a produção segue em 1.01 até a virada. O atributo fica fora da parte assinada,
// então dá para trocar e reenviar sem assinar de novo (ver comVersao).
export const VERSOES = { homologacao: ['1.02', '1.01'], producao: ['1.01', '1.02'] };
export const comVersao = (xml, versao) => xml.replace(/(<(?:DPS|pedRegEvento) xmlns="[^"]+" versao=")[^"]*"/, `$1${versao}"`);
/** E1235 / RNG6110 sobre o atributo versao: o ambiente quer outra versão do leiaute. */
export const erroDeVersao = erros => (erros || []).some(e => /E1235|RNG6110/.test(e.codigo || '') && /'versao'/.test((e.descricao || '') + ' ' + (e.complemento || '')));
export const VER_APLIC = 'WisecredCRM-1.0';

const escTexto = v => String(v).replace(/\r\n?/g, '\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = v => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/\t/g, '&#x9;').replace(/\n/g, '&#xA;').replace(/\r/g, '&#xD;');
const vazio = v => v === undefined || v === null || String(v).trim() === '';
// Elemento com texto (omitido se vazio)
export const t = (nome, valor) => vazio(valor) ? '' : `<${nome}>${escTexto(String(valor).trim())}</${nome}>`;
// Elemento com filhos (omitido se não sobrar nenhum filho)
export const g = (nome, ...filhos) => { const c = filhos.filter(Boolean).join(''); return c ? `<${nome}>${c}</${nome}>` : ''; };

export const so = v => String(v ?? '').replace(/\D/g, '');
const dec2 = n => (Math.round(Number(n) * 100) / 100).toFixed(2);

/** Data/hora de Brasília no formato AAAA-MM-DDThh:mm:ss-03:00 */
export function dataHoraBrasilia(d = new Date()) {
  const local = new Date(d.getTime() - 3 * 3600e3);
  return local.toISOString().slice(0, 19) + '-03:00';
}
export const hojeBrasilia = () => dataHoraBrasilia().slice(0, 10);

/** Id da DPS: "DPS" + cMun(7) + tpInsc(1=CPF, 2=CNPJ) + inscrição(14) + série(5) + nDPS(15) = 45 posições */
export function prefixoIdDps(cMun, doc) {
  const d = so(doc);
  return 'DPS' + so(cMun).padStart(7, '0') + (d.length === 11 ? '1' : '2') + d.padStart(14, '0');
}
export const idDps = (cMun, doc, serie, numero) => prefixoIdDps(cMun, doc) + String(serie).padStart(5, '0') + String(numero).padStart(15, '0');

function docXml(doc) { const d = so(doc); return d.length === 11 ? t('CPF', d) : t('CNPJ', d); }

function tomadorXml(tm) {
  if (!tm || vazio(tm.doc)) return '';
  const e = tm.end || {};
  // Tomador com CNPJ: o endereço vem do cadastro da Receita; mandar o nosso só arrisca o E0244
  // (município diferente do cadastro na data de competência). Endereço só vai para CPF.
  const temEnd = so(tm.doc).length === 11 && !vazio(e.cMun) && !vazio(e.cep) && !vazio(e.xLgr) && !vazio(e.nro) && !vazio(e.xBairro);
  return g('toma',
    docXml(tm.doc),
    t('IM', tm.im),
    t('xNome', tm.nome),
    temEnd && g('end', g('endNac', t('cMun', so(e.cMun)), t('CEP', so(e.cep))), t('xLgr', e.xLgr), t('nro', e.nro), t('xCpl', e.xCpl), t('xBairro', e.xBairro)),
    t('fone', so(tm.fone).length >= 6 ? so(tm.fone) : ''),
    t('email', tm.email));
}

/**
 * Conteúdo de <infDPS> na ordem do XSD (TCInfDPS).
 * cfg = configuração fiscal da empresa; n = nota pedida na tela.
 */
export function infDpsXml({ cfg, n, tpAmb, serie, numero, dhEmi, versao = VERSAO }) {
  const v102 = versao >= '1.02';
  const sn = String(cfg.opSimpNac || '1');
  const totTrib = sn === '3' && !vazio(cfg.pTotTribSN)
    ? g('totTrib', t('pTotTribSN', dec2(String(cfg.pTotTribSN).replace(',', '.'))))
    : g('totTrib', t('indTotTrib', '0'));
  const pAliq = !vazio(n.pAliq) ? n.pAliq : cfg.pAliq;
  return [
    t('tpAmb', tpAmb),
    t('dhEmi', dhEmi),
    t('verAplic', VER_APLIC),
    t('serie', serie),
    t('nDPS', numero),
    t('dCompet', n.competencia),
    t('tpEmit', '1'),
    v102 ? t('finNFSe', '0') : '', // 1.02 (NT 009): finalidade 0 = NFS-e regular
    t('cLocEmi', so(cfg.cMun)),
    g('prest',
      docXml(cfg.cnpj),
      t('IM', cfg.im),
      t('fone', so(cfg.fone).length >= 6 ? so(cfg.fone) : ''),
      t('email', cfg.email),
      g('regTrib', t('opSimpNac', sn), sn === '3' ? t('regApTribSN', cfg.regApTribSN || '1') : '', t('regEspTrib', cfg.regEspTrib || '0'))),
    tomadorXml(n.tomador),
    v102 ? t('indDest', '0') : '', // 1.02: indicador do destinatário saiu do IBSCBS; 0 = o próprio tomador
    g('serv',
      g('locPrest', t('cLocPrestacao', so(n.cLocPrestacao || cfg.cMun))),
      v102 // 1.02: cNBS vem antes da descrição
        ? g('cServ', t('cTribNac', so(n.cTribNac || cfg.cTribNac)), t('cTribMun', so(n.cTribMun || cfg.cTribMun)), t('cNBS', so(n.cNBS || cfg.cNBS)), t('xDescServ', n.descricao))
        : g('cServ', t('cTribNac', so(n.cTribNac || cfg.cTribNac)), t('cTribMun', so(n.cTribMun || cfg.cTribMun)), t('xDescServ', n.descricao), t('cNBS', so(n.cNBS || cfg.cNBS))),
      !vazio(n.infoCompl) && g('infoCompl', t('xInfComp', n.infoCompl))),
    g('valores',
      g('vServPrest', t('vServ', dec2(n.valor))),
      g('trib',
        g('tribMun', t('tribISSQN', '1'), t('tpRetISSQN', n.tpRetISSQN || cfg.tpRetISSQN || '1'), !vazio(pAliq) ? t('pAliq', dec2(String(pAliq).replace(',', '.'))) : ''),
        totTrib)),
  ].join('');
}

/** Pedido de cancelamento (evento e101101), conteúdo de <infPedReg> na ordem do XSD. */
export function infCancelamentoXml({ tpAmb, cnpj, chave, cMotivo, xMotivo, dhEvento }) {
  return [
    t('tpAmb', tpAmb),
    t('verAplic', VER_APLIC),
    t('dhEvento', dhEvento),
    so(cnpj).length === 11 ? t('CPFAutor', so(cnpj)) : t('CNPJAutor', so(cnpj)),
    t('chNFSe', chave),
    g('e101101', t('xDesc', 'Cancelamento de NFS-e'), t('cMotivo', cMotivo), t('xMotivo', xMotivo)),
  ].join('');
}
export const idPedidoEvento = (chave, codigo = '101101') => `PRE${chave}${codigo}`;

/**
 * Assina <inf Id="..."> e devolve o documento completo:
 * <raiz xmlns versao><inf Id>…</inf><Signature>…</Signature></raiz>
 * XMLDSig enveloped, C14N inclusiva, RSA-SHA256, digest SHA-256.
 */
export function assinarDocumento({ raiz, inf, id, conteudo, keyPem, certB64, versao = VERSAO }) {
  const infCanon = `<${inf} xmlns="${NS}" Id="${escAttr(id)}">${conteudo}</${inf}>`;
  const digest = createHash('sha256').update(infCanon, 'utf8').digest('base64');
  const corpoSignedInfo = `<CanonicalizationMethod Algorithm="${C14N}"></CanonicalizationMethod>`
    + `<SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></SignatureMethod>`
    + `<Reference URI="#${escAttr(id)}"><Transforms><Transform Algorithm="http://www.w3.org/2000/09/xmldsig#enveloped-signature"></Transform>`
    + `<Transform Algorithm="${C14N}"></Transform></Transforms>`
    + `<DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></DigestMethod><DigestValue>${digest}</DigestValue></Reference>`;
  const signedInfoCanon = `<SignedInfo xmlns="${DSIG}">${corpoSignedInfo}</SignedInfo>`;
  const valor = createSign('RSA-SHA256').update(signedInfoCanon, 'utf8').sign(keyPem, 'base64');
  const assinatura = `<Signature xmlns="${DSIG}"><SignedInfo>${corpoSignedInfo}</SignedInfo><SignatureValue>${valor}</SignatureValue>`
    + `<KeyInfo><X509Data><X509Certificate>${certB64}</X509Certificate></X509Data></KeyInfo></Signature>`;
  return `<?xml version="1.0" encoding="UTF-8"?><${raiz} xmlns="${NS}" versao="${versao}"><${inf} Id="${escAttr(id)}">${conteudo}</${inf}>${assinatura}</${raiz}>`;
}

/** Leitura simples de uma tag (primeira ocorrência) num XML de resposta. */
export function tag(xml, nome) {
  const m = new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`).exec(xml || '');
  return m ? m[1] : undefined;
}
