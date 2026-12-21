import { useState } from 'react';
import { Download, Printer } from 'lucide-react';
import { financesApi } from '../services/api';
import { t, translateMessage } from '../i18n';
import { downloadGroupedDocument, printGroupedDocument, receiptDocument } from '../utils/groupedPrint';

/**
 * The grouped receipt (RG-…) of a settlement of several invoices (selection, family invoice, several
 * months, whole year), downloadable or printable again at any time. It is reloaded from the server at
 * each click, so a payment cancelled since then no longer appears on it.
 */
export function GroupedReceiptButtons({ batchId, className = '' }: { batchId?: string | null; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!batchId) return null;

  const run = async (print: boolean) => {
    if (busy) return;
    // The print window opens during the click: once the receipt is loaded, the browser would block it.
    const opened = print ? window.open('', '_blank', 'width=900,height=850') : null;
    if (opened) opened.document.write(`<p style="font:14px Arial;padding:2em">${t('Préparation du document…')}</p>`);
    setBusy(true); setError('');
    try {
      const doc = receiptDocument(await financesApi.batchReceipt(batchId));
      if (print) printGroupedDocument(doc, opened);
      else await downloadGroupedDocument(doc);
    } catch (e: any) {
      opened?.close();
      const message = e?.response?.data?.message;
      setError(message ? translateMessage(Array.isArray(message) ? message.join(', ') : String(message)) : t('Le PDF n’a pas pu être créé.'));
    } finally { setBusy(false); }
  };

  const button = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50';
  return <div className={className}>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy} onClick={() => void run(false)} className={`${button} border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50`}>
        <Download className="h-3.5 w-3.5" />{t('Reçu groupé (PDF)')}
      </button>
      <button type="button" disabled={busy} onClick={() => void run(true)} className={`${button} bg-emerald-700 text-white hover:bg-emerald-800`}>
        <Printer className="h-3.5 w-3.5" />{t('Imprimer le reçu groupé')}
      </button>
    </div>
    {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
  </div>;
}
