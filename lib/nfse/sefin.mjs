// Cliente da API do Emissor Nacional (Sefin Nacional) com certificado A1 (mTLS).
// Node.js (OpenSSL) aceita a renegociação TLS que o servidor do governo usa para
// pedir o certificado do cliente.
import https from 'node:https';
import { gzipSync, gunzipSync } from 'node:zlib';

export const AMBIENTES = {
  homologacao: { tpAmb: '2', sefin: 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional', consulta: 'https://www.producaorestrita.nfse.gov.br/ConsultaPublica/?tpc=1&chave=' },
  producao:    { tpAmb: '1', sefin: 'https://sefin.nfse.gov.br/SefinNacional', consulta: 'https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=' },
};

export const paraGzipB64 = xml => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

/** Desembrulha Base64/GZip (às vezes em mais de uma camada) até chegar ao XML. */
export function deGzipB64(conteudo) {
  let atual = String(conteudo || '').trim();
  for (let i = 0; i < 4; i++) {
    if (atual.startsWith('<')) return atual;
    const b = Buffer.from(atual, 'base64');
    atual = (b[0] === 0x1f && b[1] === 0x8b ? gunzipSync(b) : b).toString('utf8').trim();
  }
  if (atual.startsWith('<')) return atual;
  throw new Error('Não consegui ler o XML devolvido pelo Emissor Nacional.');
}

export function clienteSefin(cert, ambiente, tempoMs = 45000) {
  const amb = AMBIENTES[ambiente];
  if (!amb) throw new Error('Ambiente inválido.');
  const agent = new https.Agent({ key: cert.keyPem, cert: cert.cadeiaPem, keepAlive: false, maxCachedSessions: 0 });
  function req(metodo, caminho, corpo) {
    const json = corpo === undefined ? undefined : JSON.stringify(corpo);
    return new Promise((ok, falha) => {
      const r = https.request(amb.sefin + caminho, {
        method: metodo, agent, timeout: tempoMs,
        headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(json) } : {}) },
      }, res => {
        const partes = []; res.on('data', p => partes.push(p));
        res.on('end', () => { const texto = Buffer.concat(partes).toString('utf8'); let dados = null; try { dados = texto ? JSON.parse(texto) : null; } catch {} ok({ status: res.statusCode || 0, texto, dados }); });
      });
      r.on('timeout', () => r.destroy(new Error('O Emissor Nacional demorou demais para responder.')));
      r.on('error', falha);
      if (json) r.write(json);
      r.end();
    });
  }
  return {
    amb,
    emitir: xmlAssinado => req('POST', '/nfse', { dpsXmlGZipB64: paraGzipB64(xmlAssinado) }),
    consultarNfse: chave => req('GET', `/nfse/${encodeURIComponent(chave)}`),
    consultarDps: id => req('GET', `/dps/${encodeURIComponent(id)}`),
    evento: (chave, xmlAssinado) => req('POST', `/nfse/${encodeURIComponent(chave)}/eventos`, { pedidoRegistroEventoXmlGZipB64: paraGzipB64(xmlAssinado) }),
    consultarEvento: (chave, tipo = '101101', seq = 1) => req('GET', `/nfse/${encodeURIComponent(chave)}/eventos/${tipo}/${seq}`),
    convenio: cMun => req('GET', `/parametros_municipais/${encodeURIComponent(cMun)}/convenio`),
    fechar: () => agent.destroy(),
  };
}

/** A API devolve erro como "erro" (objeto) ou "erros" (lista), com chaves em maiúscula ou minúscula. */
export function errosDe(r) {
  const d = r && r.dados;
  const lista = (d && (d.erros || d.Erros || (d.erro ? [d.erro] : d.Erro ? [d.Erro] : null))) || [];
  const norm = lista.map(e => ({ codigo: e.codigo || e.Codigo || '', descricao: e.descricao || e.Descricao || e.mensagem || '', complemento: e.complemento || e.Complemento || '' }));
  if (!norm.length && r && r.status >= 400) norm.push({ codigo: 'HTTP ' + r.status, descricao: (d && (d.message || d.title)) || String(r.texto || '').slice(0, 300) || 'Falha no Emissor Nacional.', complemento: '' });
  return norm;
}
