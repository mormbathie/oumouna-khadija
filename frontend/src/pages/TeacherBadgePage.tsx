import { useEffect, useRef, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import { useLocation } from 'react-router-dom';
import { useQrScanner } from '../utils/useQrScanner';
import { ScannerControls } from '../components/ScannerControls';
import api from '../services/api';
import { t, locale, statusLabel } from '../i18n';
import { AdhanToggle, PrayerBand, useIslamicToday } from '../components/islamic/IslamicWidgets';
import { useFeatures } from '../auth/FeaturesContext';
import { WeekSchedule, clockingParts } from '../components/WorkSchedules';
function doorCode(value: string) {
  if (/^ASDOOR1:[0-9a-f]{48}$/.test(value)) return value;
  try { const url=new URL(value);if(url.origin===location.origin&&url.pathname==='/teacher-badge'&&/^ASDOOR1:[0-9a-f]{48}$/.test(url.hash.slice(1)))return url.hash.slice(1); } catch { /* invalid QR */ }
  throw new Error(t('Scannez le QR code affiché à la porte de l’école.'));
}
export function TeacherBadgePage() {
  const {isEnabled}=useFeatures();const islamic=isEnabled('islamicLife');const {data:today}=useIslamicToday(islamic);
  const {hash}=useLocation();const [code,setCode]=useState(''),[action,setAction]=useState<'arrival'|'departure'>('arrival'),[camera,setCamera]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[history,setHistory]=useState<any>(null);
  const video=useRef<HTMLVideoElement>(null),pending=useRef(false);
  const load=()=>api.get('/staff-attendance/me').then(r=>setHistory(r.data)).catch(()=>{});
  useEffect(()=>{void load();},[]);
  useLiveReload(() => load(), ['staff-attendance']);
  useEffect(()=>{if(hash){try{setCode(doorCode(hash.slice(1)));}catch{setError(t('QR code de porte invalide.'));}}},[hash]);
  const scanner=useQrScanner(video,camera,text=>{try{setCode(doorCode(text));setCamera(false);setError('');}catch(e:any){setError(e.message);}},()=>{setError(t('Caméra indisponible. Ouvrez le QR code avec la caméra du téléphone.'));setCamera(false);});
  const punch=async()=>{
    if(pending.current)return;pending.current=true;setBusy(true);setError('');setMessage('');
    try {
      if(!navigator.onLine)throw new Error(t('Connexion Internet nécessaire.'));
      const validated=doorCode(code);
      // The position is only recorded, never required: refused, unavailable or too slow (8 s), the clocking goes without it.
      const position=await new Promise<GeolocationPosition|null>(resolve=>{
        if(!navigator.geolocation){resolve(null);return;}
        const fallback=window.setTimeout(()=>resolve(null),8500);
        navigator.geolocation.getCurrentPosition(value=>{window.clearTimeout(fallback);resolve(value);},()=>{window.clearTimeout(fallback);resolve(null);},{enableHighAccuracy:true,maximumAge:30000,timeout:8000});
      });
      const where=position?{latitude:position.coords.latitude,longitude:position.coords.longitude,accuracy:position.coords.accuracy}:{};
      const result=(await api.post('/staff-attendance/door/punch',{code:validated,action,...where})).data;
      const second=result.session?.index===1,out=['departure','already-complete'].includes(result.event);
      const recorded=second?(out?result.attendance.secondOutAt:result.attendance.secondInAt):(out?result.attendance.checkOutAt:result.attendance.checkInAt);
      const late=result.event==='arrival'?(second?result.attendance.secondMinutesLate:(result.attendance.minutesLate||0)-(result.attendance.secondMinutesLate||0)):0;
      setMessage(`${t(result.event==='arrival'?'Arrivée enregistrée':result.event==='departure'?'Départ enregistré':result.event==='already-arrived'?'Arrivée déjà enregistrée':'Pointage déjà terminé')}${result.session?` (${result.session.label.toLowerCase()}, ${result.session.start.replace(':','h')} – ${result.session.end.replace(':','h')})`:''}${recorded?` · ${new Date(recorded).toLocaleTimeString(locale(),{timeZone:'Africa/Dakar'})}`:''}${late>0?` · ${late} min de retard`:''}`);await load();
    }catch(e:any){setError(e.response?.data?.message||e.message);}finally{pending.current=false;setBusy(false);}
  };
  return <div className="mx-auto max-w-2xl space-y-5">{islamic&&today&&<><PrayerBand data={today} compact/><AdhanToggle/></>}<h1 className="text-xl font-bold">{t('Mon pointage')}</h1><p className="text-sm text-slate-600">{t('À la porte de l’école, scannez le QR code puis confirmez votre arrivée ou votre départ. L’heure du serveur est enregistrée.')}</p>
    {message&&<p role="status" className="rounded-xl bg-amber-50 p-4 text-amber-900">{message}</p>}{error&&<p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-800">{error}</p>}
    <section className="space-y-4 rounded-2xl border bg-white p-4"><div className="grid grid-cols-2 gap-3">{(['arrival','departure'] as const).map(value=><button key={value} disabled={busy} aria-pressed={action===value} onClick={()=>setAction(value)} className={`rounded-xl border p-4 font-semibold ${action===value?'border-amber-600 bg-amber-50 text-amber-900':''}`}>{t(value==='arrival'?'Mon arrivée':'Mon départ')}</button>)}</div>
      <button disabled={busy} onClick={()=>setCamera(v=>!v)} className="w-full rounded-xl border px-4 py-3">{t(camera?'Arrêter la caméra':'Scanner le QR de la porte')}</button>
      {camera&&<video ref={video} autoPlay muted playsInline className="h-72 w-full rounded-xl bg-slate-950 object-cover"/>}{camera&&<ScannerControls scanner={scanner}/>}
      <p className="text-sm text-slate-500">{t(code?'QR code de la porte prêt.':'Aucun QR code scanné.')}</p><button disabled={busy||!code} onClick={()=>void punch()} className="w-full rounded-xl bg-amber-600 p-4 font-semibold text-white disabled:opacity-50">{t(busy?'Enregistrement…':action==='arrival'?'Confirmer mon arrivée':'Confirmer mon départ')}</button><p className="text-xs text-slate-500">{t('En cas de difficulté, le contrôleur peut toujours vous pointer avec votre carte personnelle.')}</p>
    </section>
    {history?.schedule&&<WeekSchedule schedule={history.schedule}/>}
    <section className="rounded-2xl border bg-white p-4"><h2 className="font-bold">{t('Mes pointages')}</h2><p className="my-2 text-sm">{t('Retards')}: {history?.summary?.minutesLate||0} min · {t('Absences')}: {history?.summary?.absent||0}</p><div className="space-y-3">{history?.records?.slice(0,60).map((r:any)=><div key={r.id} className="border-t pt-3 text-sm"><p className="font-medium">{new Date(r.date).toLocaleDateString(locale())} · {statusLabel(r.status)}</p><p>{clockingParts(r)||'—'}{r.minutesLate>0?` · ${r.minutesLate} min de retard`:''}</p></div>)}</div></section>
  </div>;
}
