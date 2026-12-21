import QRCode from 'qrcode';
import { receiptsApi } from '../services/api';
import { financialPdfName, financialPrintHtml, htmlToPdf, type ParentSeal } from './financialPrint';

async function sealFor(payment: any): Promise<ParentSeal> {
  const seal = await receiptsApi.seal(payment.id);
  const url = `${window.location.origin}${seal.path}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: 'M', color: { dark: '#14532d', light: '#ffffff' } });
  return { qr, url, stamp: seal.stamp, signature: seal.signature, signerName: seal.signerName, signerTitle: seal.signerTitle || 'La Direction' };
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
