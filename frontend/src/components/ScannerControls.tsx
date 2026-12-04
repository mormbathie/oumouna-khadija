import { Flashlight, FlashlightOff, ZoomIn } from 'lucide-react';

/** Torch and zoom buttons under the camera, shown only when the phone supports them. */
export function ScannerControls({ scanner }: { scanner: { torch: boolean | null; toggleTorch: () => void; zoom: { min: number; max: number; step: number; value: number } | null; setZoom: (value: number) => void } }) {
  if (scanner.torch === null && !scanner.zoom) return null;
  return <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-2">
    {scanner.torch !== null && <button type="button" onClick={() => void scanner.toggleTorch()} aria-pressed={scanner.torch} className={`inline-flex min-h-11 items-center gap-2 rounded-lg border px-3 text-sm font-semibold ${scanner.torch ? 'border-amber-500 bg-amber-50 text-amber-900' : 'text-slate-700'}`}>
      {scanner.torch ? <FlashlightOff className="h-4 w-4" /> : <Flashlight className="h-4 w-4" />}{scanner.torch ? 'Éteindre la lampe' : 'Lampe'}</button>}
    {scanner.zoom && <label className="flex min-w-40 flex-1 items-center gap-2 text-sm text-slate-700"><ZoomIn className="h-4 w-4" />Zoom
      <input type="range" min={scanner.zoom.min} max={scanner.zoom.max} step={scanner.zoom.step} value={scanner.zoom.value} onChange={e => void scanner.setZoom(Number(e.target.value))} className="flex-1 accent-amber-600" /></label>}
  </div>;
}
