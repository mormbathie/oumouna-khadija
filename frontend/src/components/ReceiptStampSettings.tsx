import { useEffect, useState } from 'react';
import { CheckCircle2, ImageUp, Loader2, Stamp, Trash2 } from 'lucide-react';
import { receiptsApi, type ReceiptStamp } from '../services/api';
import { defaultStamp } from '../utils/parentReceipt';

/** Photo or scan → PNG with a transparent background (the white paper disappears), at most 600 px. */
async function cleanImage(file: File) {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Image illisible.')); img.src = url; });
    for (const max of [600, 450, 320]) {
      const scale = Math.min(1, max / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < pixels.data.length; index += 4) {
        const light = (pixels.data[index] + pixels.data[index + 1] + pixels.data[index + 2]) / 3;
        if (light > 215) pixels.data[index + 3] = 0;
        else if (light > 170) pixels.data[index + 3] = Math.round(pixels.data[index + 3] * (215 - light) / 45);
      }
      context.putImageData(pixels, 0, 0);
      const data = canvas.toDataURL('image/png');
      if (data.length < 650_000) return data;
    }
    throw new Error('Image trop lourde : recadrez-la au plus près du cachet.');
  } finally { URL.revokeObjectURL(url); }
}

/** Stamp and signature placed automatically on the receipts parents download from the application. */
export function ReceiptStampSettings() {
  const [value, setValue] = useState<ReceiptStamp | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { receiptsApi.stamp().then(setValue).catch(() => setError('Chargement impossible.')); }, []);

  const pick = async (key: 'stamp' | 'signature', file?: File) => {
    if (!file || !value) return;
    setError(''); setMessage('');
    try { setValue({ ...value, [key]: await cleanImage(file) }); }
    catch (e: any) { setError(e?.message || 'Image illisible.'); }
  };
  const save = async () => {
    if (!value) return;
    setSaving(true); setError(''); setMessage('');
    try { setValue(await receiptsApi.saveStamp(value)); setMessage('Enregistré : les prochains reçus téléchargés par les parents porteront ce cachet et cette signature.'); }
    catch (e: any) { setError(e?.response?.data?.message || 'Enregistrement impossible.'); }
    finally { setSaving(false); }
  };

  return <section className="rounded-2xl border border-stone-200 bg-white p-5" data-live-pause="">
    <h3 className="flex items-center gap-2 font-bold text-stone-900"><Stamp className="h-5 w-5 text-blue-800" />Cachet et signature des reçus parents</h3>
    <p className="mt-1 text-sm text-stone-600">Les reçus que les parents téléchargent depuis l’application portent un QR code de vérification, le cachet et la signature de l’école. Sans image enregistrée, un cachet rond est dessiné automatiquement.</p>
    {!value ? <p className="mt-4 text-sm text-stone-500">{error || 'Chargement…'}</p> : <>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {(['stamp', 'signature'] as const).map(key => <div key={key} className="rounded-xl border border-stone-200 p-4">
          <p className="text-sm font-semibold text-stone-800">{key === 'stamp' ? 'Cachet de l’école' : 'Signature'}</p>
          <div className="mt-2 grid h-36 place-items-center rounded-lg bg-[repeating-conic-gradient(#f5f5f4_0_25%,#fff_0_50%)] bg-[length:16px_16px]">
            {value[key] ? <img src={value[key]!} alt="" className="max-h-32 max-w-full object-contain" /> : key === 'stamp' ? <img src={defaultStamp(new Date())} alt="Cachet automatique" className="h-32 w-32 opacity-90" /> : <span className="px-4 text-center text-xs text-stone-500">Pas de signature : seul le titre ci-dessous est écrit.</span>}
          </div>
          {!value[key] && key === 'stamp' && <p className="mt-1 text-xs text-stone-500">Cachet automatique (en attendant le vrai).</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-stone-300 px-3 py-2 text-sm font-semibold text-stone-700 hover:bg-stone-50"><ImageUp className="h-4 w-4" />{value[key] ? 'Changer' : 'Ajouter une photo'}
              <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={e => { void pick(key, e.target.files?.[0]); e.target.value = ''; }} /></label>
            {value[key] && <button type="button" onClick={() => setValue({ ...value, [key]: null })} className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-rose-700 hover:bg-rose-50"><Trash2 className="h-4 w-4" />Retirer</button>}
          </div>
        </div>)}
      </div>
      <p className="mt-3 text-xs text-stone-500">Conseil : apposez le cachet (et signez) sur une feuille blanche, prenez une photo bien nette au-dessus, puis recadrez au plus près. Le fond blanc est retiré automatiquement.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-sm font-medium">Titre sous la signature<input value={value.signerTitle} maxLength={80} onChange={e => setValue({ ...value, signerTitle: e.target.value })} placeholder="La Direction" className="mt-1 w-full rounded-lg border border-stone-300 p-2.5" /></label>
        <label className="text-sm font-medium">Nom du signataire (facultatif)<input value={value.signerName} maxLength={80} onChange={e => setValue({ ...value, signerName: e.target.value })} placeholder="Ex. Mamadou Diallo, Directeur" className="mt-1 w-full rounded-lg border border-stone-300 p-2.5" /></label>
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700">{error}</p>}
      {message && <p role="status" className="mt-3 flex gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800"><CheckCircle2 className="h-5 w-5 shrink-0" />{message}</p>}
      <button type="button" onClick={save} disabled={saving} className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-xl bg-blue-800 px-5 text-sm font-semibold text-white disabled:opacity-50">{saving && <Loader2 className="h-4 w-4 animate-spin" />}Enregistrer</button>
    </>}
  </section>;
}
