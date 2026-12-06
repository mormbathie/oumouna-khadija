import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2, ShieldX, TriangleAlert } from 'lucide-react';
import { school } from '../config/school';
import { receiptsApi, type ReceiptCheck } from '../services/api';

const METHODS: Record<string, string> = { CASH: 'Espèces', WAVE: 'Wave', ORANGE_MONEY: 'Orange Money', BANK_TRANSFER: 'Virement', CHECK: 'Chèque' };
const money = (value: number) => `${new Intl.NumberFormat('fr-FR').format(value)} FCFA`;

/** Opened by scanning the QR code of a parent's receipt: says whether the school really recorded this payment. */
export function ReceiptVerificationPage() {
  const { code = '' } = useParams();
  const [result, setResult] = useState<ReceiptCheck | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { receiptsApi.verify(code).then(setResult).catch(() => setFailed(true)); }, [code]);

  return <main className="min-h-screen bg-stone-100 px-4 py-8">
    <div className="mx-auto max-w-md overflow-hidden rounded-3xl bg-white shadow-xl">
      <header className="flex items-center gap-3 border-b border-emerald-100 bg-emerald-50 p-5">
        <img src={school.logo} alt="" className="h-14 w-14 rounded-xl bg-white object-contain p-1" />
        <div><p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">Vérification d’un reçu</p><h1 className="text-lg font-black text-emerald-950">{school.name}</h1></div>
      </header>
      <div className="p-6">
        {!result && !failed && <p className="flex items-center justify-center gap-2 py-10 text-stone-500"><Loader2 className="h-5 w-5 animate-spin" />Vérification…</p>}
        {failed && <p className="flex gap-2 rounded-xl bg-amber-50 p-4 text-amber-900"><TriangleAlert className="h-6 w-6 shrink-0" />Vérification impossible pour le moment. Réessayez dans un instant.</p>}
        {result && !result.valid && <div className="text-center">
          <ShieldX className="mx-auto h-16 w-16 text-rose-600" />
          <h2 className="mt-3 text-xl font-black text-rose-700">Reçu non reconnu</h2>
          <p className="mt-2 text-sm text-stone-600">Ce code ne correspond à aucun reçu délivré par l’école. Le document a peut-être été modifié. Contactez l’école : {school.phones.join(' / ')}.</p>
        </div>}
        {result?.valid && <div>
          <div className="text-center">
            {result.cancelled ? <TriangleAlert className="mx-auto h-16 w-16 text-amber-600" /> : <CheckCircle2 className="mx-auto h-16 w-16 text-emerald-600" />}
            <h2 className={`mt-3 text-xl font-black ${result.cancelled ? 'text-amber-700' : 'text-emerald-700'}`}>{result.cancelled ? 'Reçu annulé' : 'Reçu authentique'}</h2>
            <p className="mt-1 text-sm text-stone-600">{result.cancelled ? 'Ce paiement a été annulé par l’école : ce reçu ne vaut plus justificatif.' : 'Ce paiement est bien enregistré par l’école.'}</p>
          </div>
          <dl className="mt-6 divide-y divide-stone-100 rounded-2xl border border-stone-200 text-sm">
            {([['Reçu n°', result.receiptNumber], ['Élève', result.student], ['Montant', money(result.amount)], ['Date', new Date(result.paymentDate).toLocaleDateString('fr-FR', { dateStyle: 'long' })], ['Objet', result.purpose], ['Mode de paiement', METHODS[result.paymentMethod] || result.paymentMethod], ['Facture', result.invoiceNumber], ['Année scolaire', result.schoolYear || '—']] as const).map(([label, value]) =>
              <div key={label} className="flex justify-between gap-4 px-4 py-2.5"><dt className="text-stone-500">{label}</dt><dd className="text-right font-semibold text-stone-900">{value}</dd></div>)}
          </dl>
          <p className="mt-4 text-center text-xs text-stone-500">Comparez ces informations avec le reçu présenté. En cas de différence, contactez l’école.</p>
        </div>}
      </div>
    </div>
  </main>;
}
