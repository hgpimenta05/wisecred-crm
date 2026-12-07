// Abre o certificado A1 (.pfx/.p12) com node-forge, que também aceita arquivos
// "legados" (RC2/3DES) recusados pelo OpenSSL 3 do Node.
import forge from 'node-forge';

export function abrirPfx(pfxBase64, senha) {
  let p12;
  try {
    const der = forge.util.decode64(String(pfxBase64 || ''));
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, String(senha ?? ''));
  } catch {
    throw new Error('Não consegui abrir o certificado: senha incorreta ou arquivo .pfx inválido.');
  }
  const bolsas = tipo => (p12.getBags({ bagType: tipo })[tipo] || []);
  const { pkcs8ShroudedKeyBag, keyBag, certBag } = forge.pki.oids;
  const chave = [...bolsas(pkcs8ShroudedKeyBag), ...bolsas(keyBag)].map(b => b.key).find(Boolean);
  if (!chave) throw new Error('O arquivo .pfx não tem a chave privada.');
  const certs = bolsas(certBag).map(b => b.cert).filter(Boolean);
  const titular = certs.find(c => c.publicKey && c.publicKey.n && c.publicKey.n.equals(chave.n) && c.publicKey.e.equals(chave.e));
  if (!titular) throw new Error('Não encontrei no .pfx o certificado da chave privada.');
  const certPem = forge.pki.certificateToPem(titular);
  const cn = String((titular.subject.getField('CN') || {}).value || '');
  return {
    keyPem: forge.pki.privateKeyToPem(chave),
    certPem,
    cadeiaPem: [certPem, ...certs.filter(c => c !== titular).map(c => forge.pki.certificateToPem(c))].join(''),
    certB64: forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(titular)).getBytes()),
    titular: cn,
    // ICP-Brasil e-CNPJ: CN = "RAZAO SOCIAL:CNPJ"
    cnpj: (/:(\d{14})$/.exec(cn) || [])[1] || cnpjDaExtensao(titular),
    validoDe: titular.validity.notBefore.toISOString(),
    validoAte: titular.validity.notAfter.toISOString(),
    emissor: String((titular.issuer.getField('CN') || {}).value || ''),
  };
}

// Alguns certificados trazem o CNPJ só no otherName 2.16.76.1.3.3 (subjectAltName)
function cnpjDaExtensao(cert) {
  try {
    const ext = cert.getExtension('subjectAltName');
    const bin = ext && ext.value ? String(ext.value) : '';
    const i = bin.indexOf(forge.asn1.oidToDer('2.16.76.1.3.3').getBytes());
    if (i < 0) return undefined;
    const m = /\d{14}/.exec(bin.slice(i, i + 60));
    return m ? m[0] : undefined;
  } catch { return undefined; }
}

export const infoPublica = c => ({ titular: c.titular, cnpj: c.cnpj || null, emissor: c.emissor, validoDe: c.validoDe, validoAte: c.validoAte });
