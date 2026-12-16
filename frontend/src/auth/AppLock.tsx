import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { KeyRound, Lock, Phone } from 'lucide-react';
import { useAuth } from './AuthContext';
import { lockApi } from '../services/api';
import {
  LOCK_DELAYS, clearPinReset, idleTooLong, isLocked, lockDelayMinutes, markActive, pinResetRequested,
  requestPinReset, setLockDelayMinutes, setLocked,
} from './appLock';

const KNOWN_PIN = 'oumouna.lock.hasPin';
// A scanning station runs unattended for hours: it is never locked.
const NEVER_LOCKED = ['/attendance/scan'];

const errorMessage = (error: any, fallback: string) => {
  if (!error?.response) return 'Pas de connexion Internet. Réessayez dès que le réseau revient.';
  const message = error.response.data?.message;
  return (Array.isArray(message) ? message.join(', ') : message) || fallback;
};
const errorCode = (error: any) => error?.response?.data?.code as string | undefined;
const mediaPlaying = () => Array.from(document.querySelectorAll('audio, video')).some(media => !(media as HTMLMediaElement).paused);

const Screen: React.FC<{ icon: React.ReactNode; title: string; text: string; children: React.ReactNode }> = ({ icon, title, text, children }) => (
  <div data-back-ignore="" className="fixed inset-0 z-[100] grid place-items-center overflow-y-auto bg-stone-100 p-4">
    <div className="w-full max-w-sm rounded-3xl border border-stone-200 bg-white p-6 text-center shadow-xl">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-700">{icon}</div>
      <h1 className="mt-4 text-xl font-bold text-stone-900">{title}</h1>
      <p className="mt-2 text-sm text-stone-600">{text}</p>
      <div className="mt-5 text-left">{children}</div>
    </div>
  </div>
);

const PinInput: React.FC<{ value: string; onChange: (value: string) => void; label: string; autoFocus?: boolean }> = ({ value, onChange, label, autoFocus }) => (
  <label className="block text-sm font-medium text-stone-700">{label}
    <input type="password" inputMode="numeric" autoComplete="off" pattern="\d*" maxLength={6} autoFocus={autoFocus} value={value}
      onChange={event => onChange(event.target.value.replace(/\D/g, '').slice(0, 6))}
      className="mt-1 w-full rounded-xl border border-stone-300 p-3 text-center text-2xl tracking-[0.5em] focus:border-emerald-600 focus:outline-none" />
  </label>
);

const SignOutLink: React.FC<{ label?: string; onClick: () => void }> = ({ label = 'Se déconnecter', onClick }) => (
  <button type="button" onClick={onClick} className="mt-4 w-full text-center text-sm text-stone-500 underline">{label}</button>
);

const PhoneStep: React.FC<{ onDone: () => void; onLogout: () => void }> = ({ onDone, onLogout }) => {
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true); setError('');
    try { await lockApi.savePhone(phone); onDone(); }
    catch (err) { setError(errorMessage(err, 'Numéro non enregistré.')); }
    finally { setSaving(false); }
  };
  return (
    <Screen icon={<Phone className="h-7 w-7" />} title="Votre numéro de téléphone" text="Indiquez votre numéro de téléphone. Vous pourrez ensuite vous connecter avec ce numéro et votre mot de passe.">
      <form onSubmit={submit}>
        <label className="block text-sm font-medium text-stone-700">Numéro de téléphone
          <input type="tel" inputMode="tel" autoComplete="tel" required autoFocus placeholder="77 123 45 67" value={phone} onChange={event => setPhone(event.target.value)}
            className="mt-1 w-full rounded-xl border border-stone-300 p-3 text-lg focus:border-emerald-600 focus:outline-none" />
        </label>
        {error && <p className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={saving || !phone.trim()} className="mt-4 w-full rounded-xl bg-emerald-700 p-3 font-semibold text-white disabled:opacity-50">{saving ? 'Enregistrement…' : 'Enregistrer'}</button>
      </form>
      <SignOutLink onClick={onLogout} />
    </Screen>
  );
};

const PinSetupStep: React.FC<{ renewing: boolean; onDone: () => void; onLogout: () => void }> = ({ renewing, onDone, onLogout }) => {
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pin !== confirm) { setError('Les deux codes ne sont pas identiques.'); return; }
    setSaving(true); setError('');
    try { await lockApi.setPin(pin); onDone(); }
    catch (err) { setError(errorMessage(err, 'Code non enregistré.')); }
    finally { setSaving(false); }
  };
  return (
    <Screen icon={<KeyRound className="h-7 w-7" />} title={renewing ? 'Choisissez un nouveau code' : 'Créez votre code de déverrouillage'}
      text={`Quand l'application n'est pas utilisée pendant quelques minutes, elle se verrouille. Ce code de 4 à 6 chiffres la rouvre sans retaper votre mot de passe.`}>
      <form onSubmit={submit} className="space-y-3">
        <PinInput label="Nouveau code" value={pin} onChange={setPin} autoFocus />
        <PinInput label="Confirmez le code" value={confirm} onChange={setConfirm} />
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={saving || pin.length < 4 || confirm.length < 4} className="w-full rounded-xl bg-emerald-700 p-3 font-semibold text-white disabled:opacity-50">{saving ? 'Enregistrement…' : 'Enregistrer le code'}</button>
      </form>
      <SignOutLink onClick={onLogout} />
    </Screen>
  );
};

/** Forgotten code: the account password (and the authenticator code when the account has one) allows a new code. */
const ForgotPinForm: React.FC<{ onDone: () => void; onCancel?: () => void; compact?: boolean }> = ({ onDone, onCancel, compact }) => {
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [askTotp, setAskTotp] = useState(false);
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (pin !== confirm) { setError('Les deux codes ne sont pas identiques.'); return; }
    setSaving(true); setError('');
    try { await lockApi.resetPin(password, pin, askTotp ? totp : undefined); onDone(); }
    catch (err) {
      if (errorCode(err) === 'TOTP_REQUIRED') setAskTotp(true);
      setError(errorMessage(err, 'Code non enregistré.'));
    } finally { setSaving(false); }
  };
  return (
    <form onSubmit={submit} className={compact ? 'grid gap-3 sm:grid-cols-2' : 'space-y-3'}>
      <label className={`block text-sm font-medium text-stone-700 ${compact ? 'sm:col-span-2' : ''}`}>Mot de passe de votre compte
        <input type="password" autoComplete="current-password" required autoFocus={!compact} value={password} onChange={event => setPassword(event.target.value)}
          className="mt-1 w-full rounded-xl border border-stone-300 p-3 text-base focus:border-emerald-600 focus:outline-none" />
      </label>
      {askTotp && <label className={`block text-sm font-medium text-stone-700 ${compact ? 'sm:col-span-2' : ''}`}>Code de l’application d’authentification
        <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={event => setTotp(event.target.value.replace(/\D/g, '').slice(0, 6))}
          className="mt-1 w-full rounded-xl border border-stone-300 p-3 text-center text-lg tracking-[0.3em] focus:border-emerald-600 focus:outline-none" />
      </label>}
      <PinInput label="Nouveau code" value={pin} onChange={setPin} />
      <PinInput label="Confirmez le code" value={confirm} onChange={setConfirm} />
      <div className={compact ? 'sm:col-span-2' : ''}>
        {error && <p className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={saving || !password || pin.length < 4 || confirm.length < 4} className={`${compact ? 'rounded-lg px-4 py-2' : 'w-full rounded-xl p-3'} bg-emerald-700 font-semibold text-white disabled:opacity-50`}>{saving ? 'Enregistrement…' : 'Enregistrer le nouveau code'}</button>
        {onCancel && <button type="button" onClick={onCancel} className={`${compact ? 'ml-3' : 'mt-3 w-full'} text-sm text-stone-500 underline`}>Annuler</button>}
      </div>
    </form>
  );
};

const LockScreen: React.FC<{ name: string; onUnlock: () => void; onForgot: () => void; onLogout: () => void }> = ({ name, onUnlock, onForgot, onLogout }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [forgotten, setForgotten] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setChecking(true); setError('');
    try { await lockApi.verifyPin(pin); onUnlock(); }
    catch (err) {
      setPin('');
      if (errorCode(err) === 'PIN_LOCKED') { onLogout(); return; }
      setError(errorMessage(err, 'Code incorrect.'));
    } finally { setChecking(false); }
  };
  if (forgotten) return (
    <Screen icon={<KeyRound className="h-7 w-7" />} title="Code oublié" text="Saisissez le mot de passe de votre compte, puis choisissez un nouveau code de déverrouillage.">
      <ForgotPinForm onDone={onUnlock} onCancel={() => setForgotten(false)} />
      <SignOutLink label="Mot de passe oublié aussi ? Se déconnecter" onClick={onForgot} />
    </Screen>
  );
  return (
    <Screen icon={<Lock className="h-7 w-7" />} title="Application verrouillée" text={`${name ? `${name}, saisissez` : 'Saisissez'} votre code pour continuer.`}>
      <form onSubmit={submit} className="space-y-3">
        <PinInput label="Code de déverrouillage" value={pin} onChange={setPin} autoFocus />
        {error && <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <button disabled={checking || pin.length < 4} className="w-full rounded-xl bg-emerald-700 p-3 font-semibold text-white disabled:opacity-50">{checking ? 'Vérification…' : 'Déverrouiller'}</button>
      </form>
      <SignOutLink label="Code oublié ? Choisir un nouveau code" onClick={() => { setError(''); setForgotten(true); }} />
      <SignOutLink onClick={onLogout} />
    </Screen>
  );
};

/**
 * Wraps the signed-in application: asks once for the phone number and for an unlock code, then locks the
 * app after the chosen delay without use (the session itself lasts 30 days without use).
 */
export const AppLock: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const [status, setStatus] = useState<{ hasPin: boolean; needsPhone: boolean } | null>(null);
  const [renewing, setRenewing] = useState(pinResetRequested);
  const [locked, setLockedState] = useState(() => localStorage.getItem(KNOWN_PIN) === '1' && (isLocked() || idleTooLong()));
  const exempt = NEVER_LOCKED.some(path => location.pathname.startsWith(path));
  const exemptRef = useRef(exempt);
  exemptRef.current = exempt;

  const load = useCallback(() => lockApi.status().then(value => {
    localStorage.setItem(KNOWN_PIN, value.hasPin ? '1' : '0');
    setStatus(value);
  }).catch(() => setStatus({ hasPin: localStorage.getItem(KNOWN_PIN) === '1', needsPhone: false })), []);
  useEffect(() => { void load(); }, [load, user?.userId]);

  const lock = useCallback(() => { setLocked(true); setLockedState(true); }, []);
  const active = Boolean(status?.hasPin && !status.needsPhone && !renewing && !locked);

  useEffect(() => {
    if (!active) return;
    if (!exemptRef.current && idleTooLong()) { lock(); return; }
    markActive();
    let last = 0;
    const touch = () => { const now = Date.now(); if (now - last > 10_000) { last = now; markActive(now); } };
    const check = () => {
      if (exemptRef.current || mediaPlaying()) { markActive(); return; }
      if (isLocked() || idleTooLong()) lock();
    };
    const onVisible = () => { if (document.visibilityState === 'visible') check(); };
    const onStorage = (event: StorageEvent) => { if (event.key === 'oumouna.lock.locked' && event.newValue === '1') setLockedState(true); };
    const events = ['pointerdown', 'keydown', 'touchstart', 'wheel', 'scroll'] as const;
    events.forEach(name => window.addEventListener(name, touch, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('storage', onStorage);
    const interval = window.setInterval(() => { if (document.visibilityState === 'visible') check(); }, 15_000);
    return () => {
      events.forEach(name => window.removeEventListener(name, touch, { capture: true }));
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('storage', onStorage);
      window.clearInterval(interval);
    };
  }, [active, lock]);

  // Unlocked in another tab: follow it.
  useEffect(() => {
    if (!locked) return;
    const onStorage = (event: StorageEvent) => { if (event.key === 'oumouna.lock.locked' && !event.newValue) setLockedState(false); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [locked]);

  const unlock = () => { setLocked(false); markActive(); setLockedState(false); };
  const forgot = () => { requestPinReset(); logout(); };

  if (!status) return <div className="grid min-h-screen place-items-center text-sm text-stone-500">Chargement…</div>;
  if (status.needsPhone) return <PhoneStep onLogout={logout} onDone={() => void load()} />;
  if (!status.hasPin || renewing) {
    return <PinSetupStep renewing={renewing && status.hasPin} onLogout={logout}
      onDone={() => { clearPinReset(); setRenewing(false); unlock(); void load(); }} />;
  }
  if (locked && !exempt) return <LockScreen name={user?.firstName || ''} onUnlock={unlock} onForgot={forgot} onLogout={logout} />;
  return <>{children}</>;
};

/** Profile section: change the unlock code and the delay before the app locks itself. */
export const LockSettings: React.FC = () => {
  const [currentPin, setCurrentPin] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [delay, setDelay] = useState(lockDelayMinutes);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [forgotten, setForgotten] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setMessage(''); setError('');
    if (pin !== confirm) { setError('Les deux nouveaux codes ne sont pas identiques.'); return; }
    try {
      await lockApi.setPin(pin, currentPin);
      setCurrentPin(''); setPin(''); setConfirm('');
      setMessage('Nouveau code enregistré.');
    } catch (err) { setError(errorMessage(err, 'Code non modifié.')); }
  };
  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="flex items-center gap-2 text-lg font-semibold"><Lock className="h-5 w-5 text-emerald-700" /> Verrouillage de l'application</h2>
      <label className="mt-3 block text-sm font-medium">Verrouiller après
        <select value={delay} onChange={event => { const minutes = Number(event.target.value); setLockDelayMinutes(minutes); setDelay(minutes); }}
          className="mt-1 w-full rounded-lg border p-3 sm:w-64">
          {LOCK_DELAYS.map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? `${minutes} minute${minutes > 1 ? 's' : ''}` : '1 heure'} sans utilisation</option>)}
        </select>
      </label>
      <p className="mt-1 text-xs text-stone-500">Réglage propre à cet appareil. Sans utilisation pendant 30 jours, la session se ferme et le mot de passe est redemandé.</p>
      {forgotten ? <div className="mt-4">
        <p className="mb-3 text-sm text-stone-600">Code actuel oublié : confirmez avec le mot de passe de votre compte.</p>
        <ForgotPinForm compact onDone={() => { setForgotten(false); setMessage('Nouveau code enregistré.'); }} onCancel={() => setForgotten(false)} />
      </div> : <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-3">
        <PinInput label="Code actuel" value={currentPin} onChange={setCurrentPin} />
        <PinInput label="Nouveau code" value={pin} onChange={setPin} />
        <PinInput label="Confirmation" value={confirm} onChange={setConfirm} />
        <div className="sm:col-span-3">
          {error && <p className="mb-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          {message && <p className="mb-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
          <button disabled={pin.length < 4 || confirm.length < 4} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">Changer le code</button>
          <button type="button" onClick={() => { setError(''); setMessage(''); setForgotten(true); }} className="ml-3 text-sm text-stone-500 underline">Code actuel oublié ?</button>
        </div>
      </form>}
    </section>
  );
};
