import QRCode from 'qrcode';
import { school } from '../config/school';
import { receiptsApi } from '../services/api';
import { financialPdfName, financialPrintHtml, htmlToPdf, type ParentSeal } from './financialPrint';

const escapeXml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!));

/** The school's round stamp, drawn by the application when no scanned stamp was given. */
export function defaultStamp(date?: string | Date, label = 'PAYÉ') {
  const shown = date ? new Date(date).toLocaleDateString('fr-FR') : '';
  const ink = '#1e3a8a';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300" width="300" height="300">
  <defs><path id="top" d="M 38 150 A 112 112 0 0 1 262 150"/><path id="bottom" d="M 28 150 A 122 122 0 0 0 272 150"/></defs>
  <g fill="none" stroke="${ink}"><circle cx="150" cy="150" r="142" stroke-width="6"/><circle cx="150" cy="150" r="96" stroke-width="3"/></g>
  <g fill="${ink}" font-family="Arial, Helvetica, sans-serif" font-weight="700">
    <text font-size="19" letter-spacing="1"><textPath href="#top" startOffset="50%" text-anchor="middle">${escapeXml(school.name.toUpperCase())}</textPath></text>
    <text font-size="17" letter-spacing="3"><textPath href="#bottom" startOffset="50%" text-anchor="middle">DAKAR · SÉNÉGAL</textPath></text>
    <text x="150" y="146" font-size="${label.length > 5 ? 34 : 46}" text-anchor="middle" letter-spacing="2">${escapeXml(label)}</text>
    <text x="150" y="176" font-size="19" text-anchor="middle">${escapeXml(shown)}</text>
    <text x="150" y="200" font-size="12" text-anchor="middle" letter-spacing="1">LA DIRECTION</text>
  </g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

async function sealFor(payment: any): Promise<ParentSeal> {
  const seal = await receiptsApi.seal(payment.id);
  const url = `${window.location.origin}${seal.path}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M', color: { dark: '#14532d', light: '#ffffff' } });
  return { qr, url, stamp: seal.stamp || defaultStamp(payment.paymentDate), signature: seal.signature, signerName: seal.signerName, signerTitle: seal.signerTitle || 'La Direction' };
}

const refuse = (payment: any, invoice: any) => {
  if (payment.cancelledAt || invoice.cancelledAt) { window.alert('Ce paiement est annulé. Il ne peut plus servir de justificatif.'); return true; }
  return false;
};
const failure = (error: any) => error?.response?.data?.message || 'Le reçu n’a pas pu être préparé. Réessayez dans un instant.';

/** The parent's receipt as a PDF: one copy, QR code, stamp and signature. */
export async function downloadParentReceipt({ payment, invoice }: { payment: any; invoice: any }) {
  if (refuse(payment, invoice)) return;
  try { await htmlToPdf(financialPrintHtml(invoice, payment, undefined, false, await sealFor(payment)), financialPdfName({ ...invoice, invoiceNumber: payment.paymentNumber || invoice.invoiceNumber })); }
  catch (error) { window.alert(failure(error)); }
}

/** Same receipt, printed. The window opens at once (browsers block windows opened later). */
export async function printParentReceipt({ payment, invoice }: { payment: any; invoice: any }) {
  if (refuse(payment, invoice)) return;
  const w = window.open('', '_blank', 'width=900,height=850');
  if (!w) { window.alert('Autorisez les fenêtres pour imprimer le reçu.'); return; }
  w.opener = null;
  w.document.write('<p style="font:14px Arial;padding:2em">Préparation du reçu…</p>');
  try {
    const html = financialPrintHtml(invoice, payment, undefined, true, await sealFor(payment));
    w.document.open(); w.document.write(html); w.document.close();
  } catch (error) { w.close(); window.alert(failure(error)); }
}
