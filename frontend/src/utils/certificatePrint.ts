import QRCode from 'qrcode';
import { school } from '../config/school';
import { htmlToPdf } from './financialPrint';
import { defaultStamp } from './parentReceipt';
import type { CertificateContent, CertificateDocument } from '../services/api';

const escape = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

export type CertificateSeal = { qr: string; url: string; stamp: string; signature: string | null };

/** The certificate as an A4 page. Without a seal it is a preview (no number, no QR code). */
export function certificateHtml(content: CertificateContent, options: { number?: string; signerName: string; signerTitle: string; seal?: CertificateSeal; cancelled?: boolean; autoPrint?: boolean }) {
  const logo = new URL(school.logo, window.location.origin).href;
  const identity = content.identity.map(([label, value]) => `<tr><th>${escape(label)}</th><td>${escape(value)}</td></tr>`).join('');
  const seal = options.seal;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${escape(options.number ? `Certificat ${options.number}` : 'Aperçu du certificat')}</title><style>
  @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;background:#e7e5e4;font:13px/1.6 Georgia,'Times New Roman',serif;color:#1c2a22}
  .sheet{position:relative;width:210mm;min-height:297mm;margin:0 auto;background:#fff;padding:14mm 18mm 12mm;display:flex;flex-direction:column;box-shadow:0 2px 12px rgba(0,0,0,.15)}
  .frame{position:absolute;inset:7mm;border:2px solid #14532d;outline:1px solid #14532d;outline-offset:-4px;pointer-events:none}
  header{display:flex;align-items:center;gap:16px;border-bottom:2px solid #167341;padding-bottom:10px;font-family:Arial,sans-serif}
  header img{width:92px;height:88px;object-fit:contain}header h1{margin:0;font-size:19px;text-transform:uppercase;color:#14532d;letter-spacing:.5px}header p{margin:2px 0;font-size:10.5px;color:#334155}
  .tagline{font-style:italic;color:#167341}
  .title{text-align:center;margin:14mm 0 3mm}.title h2{display:inline-block;margin:0;font-size:24px;letter-spacing:3px;color:#14532d;border-bottom:3px double #14532d;padding:0 6mm 2mm}
  .number{text-align:center;font-family:Arial,sans-serif;font-size:11px;color:#475569;margin-bottom:9mm}
  .intro{margin:0 0 5mm}
  table{width:100%;border-collapse:collapse;margin:0 0 6mm;font-size:13px}th,td{padding:2.2mm 3mm;border:1px solid #cfe0d5;text-align:left;vertical-align:top}th{width:38%;background:#f0fdf4;font-weight:normal;color:#334155}td{font-weight:bold}
  .text p{margin:0 0 4mm;text-align:justify}
  .issued{margin-top:6mm;text-align:right}
  .bottom{margin-top:auto;display:flex;justify-content:space-between;align-items:flex-end;gap:8mm;padding-top:6mm}
  .qr{display:flex;align-items:center;gap:3mm;font:9.5px/1.35 Arial,sans-serif;color:#52685d;max-width:88mm}.qr img{width:27mm;height:27mm;flex-shrink:0}.qr strong{display:block;color:#14532d;font-size:10.5px}.qr small{display:block;word-break:break-all;margin-top:1mm}
  .sign{text-align:center;font-family:Arial,sans-serif;font-size:11px;min-width:64mm}.sign .role{font-weight:bold;color:#14532d}
  .marks{position:relative;width:64mm;height:34mm}.marks .stamp{position:absolute;left:4mm;top:0;width:34mm;height:34mm;object-fit:contain;opacity:.92}.marks .signature{position:absolute;right:0;top:6mm;width:40mm;height:24mm;object-fit:contain}
  .blank{height:30mm}
  footer{margin-top:5mm;border-top:1px solid #cbd5e1;padding-top:2mm;text-align:center;font:9px Arial,sans-serif;color:#64748b}
  .watermark{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}.watermark span{transform:rotate(-30deg);font:bold 64px Arial,sans-serif;color:rgba(190,18,60,.18);border:6px solid rgba(190,18,60,.18);padding:4mm 10mm}
  .preview .watermark span{color:rgba(100,116,139,.13);border-color:rgba(100,116,139,.13)}
  @media print{body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}.sheet{box-shadow:none;margin:0}}
  </style></head><body class="${seal ? '' : 'preview'}"><main class="sheet"><div class="frame"></div>
  <header><img src="${escape(logo)}" alt=""><div><h1>${escape(school.name)}</h1><p class="tagline">${escape(school.tagline)}</p><p>${escape(school.address)}</p><p>Tél. ${escape(school.phones.join(' / '))} · ${escape(school.email)}</p></div></header>
  <div class="title"><h2>${escape(content.title)}</h2></div>
  <div class="number">${options.number ? `N° ${escape(options.number)}` : 'Aperçu — le numéro sera attribué à la création'}</div>
  <p class="intro">${escape(content.intro)}</p>
  <table>${identity}</table>
  <div class="text">${content.paragraphs.map(text => `<p>${escape(text)}</p>`).join('')}</div>
  <p class="issued">${escape(content.issued)}</p>
  <div class="bottom">
    ${seal ? `<div class="qr"><img src="${escape(seal.qr)}" alt="QR code"><span><strong>Vérifier ce certificat</strong>Scannez le QR code : la page de l’école confirme qu’il a bien été délivré.<small>${escape(seal.url.replace(/^https?:\/\//, ''))}</small></span></div>` : '<div></div>'}
    <div class="sign"><div class="role">${escape(options.signerTitle || 'La Direction')}</div>
      ${seal ? `<div class="marks"><img class="stamp" src="${escape(seal.stamp)}" alt="Cachet">${seal.signature ? `<img class="signature" src="${escape(seal.signature)}" alt="Signature">` : ''}</div>` : '<div class="blank"></div>'}
      <div>${escape(options.signerName)}</div></div>
  </div>
  <footer>${escape(school.name)} · ${escape(school.address)} · ${escape(school.website)}</footer>
  ${options.cancelled ? '<div class="watermark"><span>ANNULÉ</span></div>' : seal ? '' : '<div class="watermark"><span>APERÇU</span></div>'}
  </main>${options.autoPrint ? "<script>window.addEventListener('load',()=>{window.focus();window.print()})</script>" : ''}</body></html>`;
}

async function sealOf(document: CertificateDocument): Promise<CertificateSeal> {
  const url = `${window.location.origin}${document.seal.path}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M', color: { dark: '#14532d', light: '#ffffff' } });
  return { qr, url, stamp: document.seal.stamp || defaultStamp(document.certificate.issuedOn, 'CERTIFIÉ'), signature: document.seal.signature };
}

const fileName = (document: CertificateDocument) => {
  const clean = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return `certificat-scolarite-${clean(document.certificate.studentName)}-${clean(document.certificate.number)}.pdf`;
};

const optionsOf = (document: CertificateDocument) => ({ number: document.certificate.number, signerName: document.certificate.signerName, signerTitle: document.certificate.signerTitle, cancelled: Boolean(document.certificate.cancelledAt) });

export async function downloadCertificate(document: CertificateDocument) {
  await htmlToPdf(certificateHtml(document.certificate.content, { ...optionsOf(document), seal: await sealOf(document) }), fileName(document));
}

/** Printed in a new window, opened before any network wait (browsers block it otherwise). */
export async function printCertificate(load: () => Promise<CertificateDocument>) {
  const w = window.open('', '_blank', 'width=900,height=900');
  if (!w) { window.alert('Autorisez les fenêtres pour imprimer le certificat.'); return; }
  w.opener = null;
  w.document.write('<p style="font:14px Arial;padding:2em">Préparation du certificat…</p>');
  try {
    const document = await load();
    const html = certificateHtml(document.certificate.content, { ...optionsOf(document), seal: await sealOf(document), autoPrint: true });
    w.document.open(); w.document.write(html); w.document.close();
  } catch (error: any) { w.close(); throw error; }
}
