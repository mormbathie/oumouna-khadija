import { useEffect, useMemo, useState } from 'react';
import { useLiveReload } from '../live/LiveContext';
import type { ReactNode } from 'react';
import { AlertTriangle, Baby, BookHeart, DoorOpen, HeartPulse, Phone, Plus, Save, Search, ShieldCheck, UserRound, X } from 'lucide-react';
import { preschoolApi } from '../services/api';
import { useAuth } from '../auth/AuthContext';
import { useFeatures } from '../auth/FeaturesContext';

type Tab = 'pupils' | 'pickups' | 'diary' | 'health';
const input = 'w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-sm';
const button = 'inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold disabled:opacity-50';
const primary = `${button} bg-pink-700 text-white hover:bg-pink-800`;
const ghost = `${button} border border-stone-200 bg-white text-stone-700 hover:bg-stone-50`;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const time = (value: string) => new Date(value).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const money = (value: number) => `${Number(value || 0).toLocaleString('fr-FR')} F`;
const errorText = (e: any, fallback: string) => e?.response?.data?.message || fallback;
export const MEALS: Record<string, string> = { ALL: 'A tout mangé', MOST: 'A bien mangé', LITTLE: 'A peu mangé', NOTHING: 'N’a pas mangé' };
export const NAPS: Record<string, string> = { YES: 'A dormi', SHORT: 'Courte sieste', NO: 'Pas de sieste' };
export const MOODS: Record<string, string> = { HAPPY: 'Joyeux', CALM: 'Calme', TIRED: 'Fatigué', UPSET: 'Contrarié' };

function Card({ title, actions, children }: { title?: string; actions?: ReactNode; children: ReactNode }) {
  return <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-sm sm:p-5">
    {(title || actions) && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">{title && <h3 className="font-bold text-stone-900">{title}</h3>}{actions}</div>}
    {children}
  </section>;
}

/** Preschool (petite, moyenne et grande section), laid out like the boarding page. */
export function PreschoolPage() {
  const { hasRole } = useAuth();
  const { isEnabled } = useFeatures();
  const gateOnly = hasRole(['CONTROLEUR_PRESENCE']) && !hasRole(['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']);
  const tabs = ([
    { id: 'pupils', label: 'Élèves par section', icon: Baby, show: !gateOnly },
    { id: 'pickups', label: 'Sorties et personnes autorisées', icon: DoorOpen, show: isEnabled('preschool.pickups') },
    { id: 'diary', label: 'Cahier de liaison', icon: BookHeart, show: !gateOnly && isEnabled('preschool.diary') },
    { id: 'health', label: 'Santé et allergies', icon: HeartPulse, show: !gateOnly && isEnabled('preschool.health') },
  ] as const).filter(tab => tab.show);
  const [tab, setTab] = useState<Tab>(tabs[0]?.id || 'pickups');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const reload = () => gateOnly ? Promise.resolve() : preschoolApi.pupils().then(setData).catch(e => setError(errorText(e, 'Chargement impossible.')));
  useEffect(() => { void reload(); }, []);
  const classrooms = useMemo(() => (data?.sections || []).flatMap((section: any) => section.classrooms.map((c: any) => ({ ...c, section: section.label }))), [data]);

  return <div className="mx-auto max-w-6xl space-y-5">
    <section className="rounded-2xl bg-gradient-to-br from-[#5b2245] via-[#7a2f5c] to-[#6b5b26] p-5 text-white shadow-lg sm:p-6">
      <p className="text-xs font-semibold uppercase tracking-wider text-pink-200">Préscolaire</p>
      <h2 className="mt-1 flex items-center gap-2 text-xl font-bold sm:text-2xl"><Baby className="h-6 w-6"/>Petite, moyenne et grande section</h2>
      {data && <div className="mt-4 grid gap-2 sm:grid-cols-3">{data.sections.map((section: any) => <div key={section.key} className="rounded-xl bg-white/10 p-3">
        <p className="text-sm font-semibold">{section.label}</p><p className="text-2xl font-bold">{section.count}</p>
        <p className="text-xs text-white/75">{section.boys} garçon(s) · {section.girls} fille(s){section.allergies ? ` · ${section.allergies} allergie(s)` : ''}</p>
      </div>)}</div>}
    </section>
    {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</p>}
    <nav className="flex gap-1 overflow-x-auto rounded-xl border border-stone-200 bg-white p-1 shadow-sm">{tabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => setTab(id)}
      className={`flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-[#5b2245] text-white' : 'text-stone-600 hover:bg-stone-100'}`}><Icon className="h-4 w-4"/>{label}</button>)}</nav>
    {tab === 'pupils' && data && <PupilsTab data={data} onChanged={reload}/>}
    {tab === 'pickups' && <PickupsTab classrooms={classrooms}/>}
    {tab === 'diary' && <DiaryTab classrooms={classrooms}/>}
    {tab === 'health' && data && <HealthTab pupils={data.pupils} onChanged={reload}/>}
  </div>;
}

function PupilsTab({ data, onChanged }: { data: any; onChanged: () => void }) {
  const { isEnabled } = useFeatures();
  const [section, setSection] = useState('');
  const [classroomId, setClassroomId] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<any>(null);
  const pupils = data.pupils.filter((p: any) => (!section || p.section === section) && (!classroomId || p.classroom?.id === classroomId)
    && (!search.trim() || `${p.firstName} ${p.lastName} ${p.matricule} ${p.parent?.name || ''}`.toLowerCase().includes(search.trim().toLowerCase())));
  const classes = data.sections.filter((s: any) => !section || s.key === section).flatMap((s: any) => s.classrooms);
  const badge = 'rounded-md px-1.5 py-0.5 text-[11px] font-semibold';
  return <Card>
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <select aria-label="Section" value={section} onChange={e => { setSection(e.target.value); setClassroomId(''); }} className={input}><option value="">Toutes les sections</option>{data.sections.map((s: any) => <option key={s.key} value={s.key}>{s.label} ({s.count})</option>)}</select>
      <select aria-label="Classe" value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}><option value="">Toutes les classes</option>{classes.map((c: any) => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}</select>
      <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Enfant, parent, matricule…" className={`${input} pl-8`}/></label>
    </div>
    {!pupils.length ? <p className="p-6 text-center text-sm text-stone-500">Aucun enfant.</p> : <ul className="divide-y divide-stone-100">{pupils.map((p: any) => <li key={p.id}>
      <button type="button" onClick={() => setOpen(p)} className="flex w-full flex-wrap items-center gap-3 py-3 text-left hover:bg-stone-50">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-bold ${p.gender === 'FEMALE' ? 'bg-pink-50 text-pink-700' : 'bg-sky-50 text-sky-700'}`}>{p.firstName[0]}{p.lastName[0]}</span>
        <span className="min-w-0 flex-1"><b className="block text-stone-900">{p.lastName} {p.firstName}</b>
          <span className="block text-xs text-stone-500">{p.classroom?.name} · {p.age}{p.parent ? ` · ${p.parent.name} (${p.parent.phone})` : ''}</span>
          <span className="mt-1 flex flex-wrap gap-1">
            {p.health.allergies && <span className={`${badge} bg-rose-100 text-rose-800`}>⚠ Allergie : {p.health.allergies}</span>}
            {p.options.transport && <span className={`${badge} bg-stone-100 text-stone-700`}>Transport {p.options.transport}</span>}
            {p.options.snack && <span className={`${badge} bg-stone-100 text-stone-700`}>Goûter</span>}
            {p.options.canteen && <span className={`${badge} bg-stone-100 text-stone-700`}>Cantine</span>}
            {isEnabled('preschool.pickups') && <span className={`${badge} ${p.pickupPersons ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}`}>{p.pickupPersons ? `${p.pickupPersons} personne(s) autorisée(s)` : 'Aucune personne autorisée'}</span>}
            {p.unpaidTuition > 0 && <span className={`${badge} bg-amber-50 text-amber-800`}>Mensualités : reste {money(p.unpaidTuition)}</span>}
          </span></span>
      </button>
    </li>)}</ul>}
    {open && <PupilDrawer pupil={open} onClose={() => { setOpen(null); onChanged(); }}/>}
  </Card>;
}

function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return <div className="fixed inset-0 z-50 flex justify-end bg-stone-900/40" role="dialog" aria-modal="true" onClick={onClose}>
    <div className="h-full w-full max-w-lg overflow-y-auto bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-stone-100 bg-white px-5 py-4"><h3 className="font-bold text-stone-900">{title}</h3><button type="button" onClick={onClose} aria-label="Fermer" className="rounded-lg p-1 text-stone-400 hover:bg-stone-100"><X className="h-5 w-5"/></button></div>
      <div className="space-y-5 p-5">{children}</div>
    </div>
  </div>;
}

function PupilDrawer({ pupil, onClose }: { pupil: any; onClose: () => void }) {
  const { isEnabled } = useFeatures();
  return <Drawer title={`${pupil.firstName} ${pupil.lastName}`} onClose={onClose}>
    <div className="rounded-xl bg-stone-50 p-3 text-sm text-stone-700">
      <p>{pupil.sectionLabel} · {pupil.classroom?.name}{pupil.classroom?.teacher ? ` · ${pupil.classroom.teacher}` : ''}</p>
      <p>Né(e) le {new Date(pupil.dateOfBirth).toLocaleDateString('fr-FR', { timeZone: 'UTC' })} ({pupil.age}) · {pupil.matricule}</p>
      {pupil.parent && <p className="mt-1 flex items-center gap-1"><Phone className="h-3.5 w-3.5"/>{pupil.parent.name} — <a href={`tel:${pupil.parent.phone}`} className="font-semibold text-pink-800 underline">{pupil.parent.phone}</a></p>}
    </div>
    {isEnabled('preschool.health') && <HealthProfile pupil={pupil}/>}
    {isEnabled('preschool.pickups') && <PersonsEditor studentId={pupil.id}/>}
  </Drawer>;
}

function HealthProfile({ pupil }: { pupil: any }) {
  const [form, setForm] = useState({ allergies: pupil.health.allergies || '', medicalTreatment: pupil.health.medicalTreatment || '', healthNotes: pupil.health.healthNotes || '', bloodGroup: pupil.health.bloodGroup || '', emergencyContactName: pupil.health.emergencyContactName || '', emergencyContactPhone: pupil.health.emergencyContactPhone || '' });
  const [message, setMessage] = useState('');
  const save = async () => {
    try { await preschoolApi.updateHealth(pupil.id, form); pupil.health = { ...pupil.health, ...form }; setMessage('Fiche santé enregistrée.'); }
    catch (e: any) { setMessage(errorText(e, 'Enregistrement impossible.')); }
  };
  const field = (key: keyof typeof form, label: string, placeholder = '') => <label className="block text-sm font-medium text-stone-700">{label}<input value={form[key]} onChange={e => setForm({ ...form, [key]: e.target.value })} placeholder={placeholder} className={`${input} mt-1`}/></label>;
  return <div className="space-y-2">
    <h4 className="flex items-center gap-1.5 font-bold text-stone-900"><HeartPulse className="h-4 w-4 text-rose-600"/>Santé</h4>
    {field('allergies', 'Allergies', 'Ex. arachide, lait…')}
    {field('medicalTreatment', 'Traitement en cours')}
    {field('healthNotes', 'Remarques')}
    <div className="grid gap-2 sm:grid-cols-3">{field('bloodGroup', 'Groupe sanguin')}<div className="sm:col-span-2">{field('emergencyContactName', 'Contact d’urgence')}</div></div>
    {field('emergencyContactPhone', 'Téléphone d’urgence')}
    <div className="flex items-center gap-3"><button type="button" onClick={() => void save()} className={primary}><Save className="h-4 w-4"/>Enregistrer</button>{message && <span className="text-xs text-stone-600">{message}</span>}</div>
  </div>;
}

function PersonsEditor({ studentId }: { studentId: string }) {
  const [persons, setPersons] = useState<any[]>([]);
  const [form, setForm] = useState({ fullName: '', relation: '', phone: '', idNumber: '' });
  const [error, setError] = useState('');
  const load = () => preschoolApi.persons(studentId).then(setPersons).catch(e => setError(errorText(e, 'Chargement impossible.')));
  useEffect(() => { void load(); }, [studentId]);
  const add = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    try { await preschoolApi.createPerson({ studentId, ...form }); setForm({ fullName: '', relation: '', phone: '', idNumber: '' }); await load(); }
    catch (e: any) { setError(errorText(e, 'Ajout impossible.')); }
  };
  const toggle = async (person: any) => { try { await preschoolApi.updatePerson(person.id, { active: !person.active }); await load(); } catch (e: any) { setError(errorText(e, 'Modification impossible.')); } };
  return <div className="space-y-2">
    <h4 className="flex items-center gap-1.5 font-bold text-stone-900"><ShieldCheck className="h-4 w-4 text-emerald-700"/>Personnes autorisées à récupérer l’enfant</h4>
    <p className="text-xs text-stone-500">Le parent de la fiche est toujours autorisé. Ajoutez ici les autres personnes (tante, grand frère, chauffeur…).</p>
    <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200">{persons.map(person => <li key={person.id} className={`flex items-center gap-2 px-3 py-2 text-sm ${person.active ? '' : 'text-stone-400 line-through'}`}>
      <UserRound className="h-4 w-4 shrink-0"/><span className="min-w-0 flex-1"><b>{person.fullName}</b> · {person.relation}{person.phone ? ` · ${person.phone}` : ''}{person.idNumber ? ` · pièce ${person.idNumber}` : ''}</span>
      <button type="button" onClick={() => void toggle(person)} className="text-xs font-semibold text-stone-600 underline">{person.active ? 'Retirer' : 'Rétablir'}</button>
    </li>)}{!persons.length && <li className="px-3 py-2 text-sm text-stone-500">Aucune autre personne.</li>}</ul>
    <form onSubmit={add} className="grid gap-2 rounded-xl bg-stone-50 p-3 sm:grid-cols-2">
      <input required value={form.fullName} onChange={e => setForm({ ...form, fullName: e.target.value })} placeholder="Prénom et nom *" className={input}/>
      <input required value={form.relation} onChange={e => setForm({ ...form, relation: e.target.value })} placeholder="Lien (tante, chauffeur…) *" className={input}/>
      <input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="Téléphone" className={input}/>
      <input value={form.idNumber} onChange={e => setForm({ ...form, idNumber: e.target.value })} placeholder="N° de pièce d’identité" className={input}/>
      <button type="submit" className={`${primary} sm:col-span-2`}><Plus className="h-4 w-4"/>Ajouter</button>
    </form>
    {error && <p className="text-sm text-rose-700">{error}</p>}
  </div>;
}

function PickupsTab({ classrooms }: { classrooms: any[] }) {
  const [date, setDate] = useState(today());
  const [classroomId, setClassroomId] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [other, setOther] = useState<any>(null);
  const load = () => preschoolApi.board(date, classroomId || undefined).then(setRows).catch(e => setError(errorText(e, 'Chargement impossible.')));
  useEffect(() => { void load(); }, [date, classroomId]);
  useLiveReload(() => load());
  const record = async (body: any) => { setError(''); try { await preschoolApi.logPickup(body); await load(); } catch (e: any) { setError(errorText(e, 'Enregistrement impossible.')); } };
  const visible = rows.filter(row => !search.trim() || row.name.toLowerCase().includes(search.trim().toLowerCase()));
  const gone = rows.filter(row => row.logs.length).length;
  const isToday = date === today();
  const classOptions = classrooms.length ? classrooms : [...new Map(rows.filter(r => r.classroom).map(r => [r.classroom.id, r.classroom])).values()];
  return <Card title={`Sorties du ${new Date(`${date}T00:00:00Z`).toLocaleDateString('fr-FR', { timeZone: 'UTC' })} — ${gone}/${rows.length} enfant(s) récupéré(s)`}>
    <div className="mb-3 grid gap-2 sm:grid-cols-3">
      <input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} className={input}/>
      <select aria-label="Classe" value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}><option value="">Toutes les classes</option>{classOptions.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <label className="relative"><Search className="absolute left-2.5 top-2.5 h-4 w-4 text-stone-400"/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Chercher un enfant…" className={`${input} pl-8`}/></label>
    </div>
    {error && <p role="alert" className="mb-2 rounded-lg bg-rose-50 p-2 text-sm text-rose-800">{error}</p>}
    <ul className="divide-y divide-stone-100">{visible.map(row => <li key={row.id} className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><b className="text-stone-900">{row.name}</b> <span className="text-xs text-stone-500">{row.classroom?.name}</span>
          {row.logs.map((log: any) => <p key={log.id} className={`text-xs ${log.authorized ? 'text-emerald-700' : 'font-semibold text-amber-800'}`}>{log.authorized ? '✓' : '⚠'} Récupéré(e) à {time(log.pickedUpAt)} par {log.personName}{log.relation ? ` (${log.relation})` : ''}{log.note ? ` — ${log.note}` : ''}</p>)}</div>
        {isToday && <div className="flex flex-wrap gap-1.5">
          {row.parent && <button type="button" onClick={() => void record({ studentId: row.id, parent: true })} className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">{row.parent.name} ({row.parent.relation})</button>}
          {row.persons.map((person: any) => <button key={person.id} type="button" onClick={() => void record({ studentId: row.id, pickupPersonId: person.id })} className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100">{person.fullName} ({person.relation})</button>)}
          <button type="button" onClick={() => setOther(row)} className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">Autre personne…</button>
        </div>}
      </div>
    </li>)}{!visible.length && <li className="py-6 text-center text-sm text-stone-500">Aucun enfant.</li>}</ul>
    {other && <OtherPersonDialog row={other} onClose={() => setOther(null)} onSave={async body => { await record({ studentId: other.id, ...body }); setOther(null); }}/>}
  </Card>;
}

function OtherPersonDialog({ row, onClose, onSave }: { row: any; onClose: () => void; onSave: (body: any) => Promise<void> }) {
  const [form, setForm] = useState({ personName: '', relation: '', note: '' });
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/50 p-4" role="dialog" aria-modal="true">
    <form onSubmit={e => { e.preventDefault(); void onSave(form); }} className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 text-sm shadow-2xl">
      <h3 className="flex items-center gap-2 font-bold text-amber-900"><AlertTriangle className="h-5 w-5"/>Personne non inscrite — {row.name}</h3>
      <p className="text-xs text-stone-600">Vérifiez avec le parent avant de laisser partir l’enfant. Cette sortie sera signalée à la direction.</p>
      <input required value={form.personName} onChange={e => setForm({ ...form, personName: e.target.value })} placeholder="Nom de la personne *" className={input}/>
      <input value={form.relation} onChange={e => setForm({ ...form, relation: e.target.value })} placeholder="Lien avec l’enfant" className={input}/>
      <input required value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="Qui a donné l’accord ? (ex. appel de la maman à 16h) *" className={input}/>
      <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={ghost}>Annuler</button><button type="submit" className={`${button} bg-amber-600 text-white`}>Enregistrer la sortie</button></div>
    </form>
  </div>;
}

function DiaryTab({ classrooms }: { classrooms: any[] }) {
  const [date, setDate] = useState(today());
  const [classroomId, setClassroomId] = useState(classrooms[0]?.id || '');
  const [rows, setRows] = useState<any[]>([]);
  const [pages, setPages] = useState<Record<string, any>>({});
  const [saved, setSaved] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!classroomId && classrooms[0]) setClassroomId(classrooms[0].id); }, [classrooms]);
  useEffect(() => {
    if (!classroomId) return;
    preschoolApi.diary(date, classroomId).then(result => {
      setRows(result);
      const initial = Object.fromEntries(result.map((row: any) => [row.id, { meal: row.entry?.meal || '', nap: row.entry?.nap || '', mood: row.entry?.mood || '', activities: row.entry?.activities || '', health: row.entry?.health || '', message: row.entry?.message || '' }]));
      setPages(initial); setSaved(JSON.stringify(initial)); setMessage('');
    }).catch(e => setMessage(errorText(e, 'Chargement impossible.')));
  }, [date, classroomId]);
  const dirty = JSON.stringify(pages) !== saved;
  const set = (id: string, patch: any) => setPages(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  const applyAll = (patch: any) => setPages(current => Object.fromEntries(Object.entries(current).map(([id, page]) => [id, { ...page, ...patch }])));
  const save = async () => {
    setBusy(true); setMessage('');
    try {
      const changed = Object.entries(pages).filter(([id, page]) => JSON.stringify(page) !== JSON.stringify(JSON.parse(saved)[id])).map(([studentId, page]) => ({ studentId, ...page }));
      if (changed.length) await preschoolApi.saveDiary(date, changed);
      setSaved(JSON.stringify(pages)); setMessage(`Cahier enregistré (${changed.length} enfant(s)). Les parents le voient dans leur espace.`);
    } catch (e: any) { setMessage(errorText(e, 'Enregistrement impossible.')); }
    finally { setBusy(false); }
  };
  const select = (value: string, options: Record<string, string>, onChange: (value: string) => void, label: string) =>
    <select aria-label={label} value={value} onChange={e => onChange(e.target.value)} className="rounded-lg border border-stone-200 bg-white px-2 py-1.5 text-xs"><option value="">{label}…</option>{Object.entries(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>;
  return <Card title="Cahier de liaison" actions={<button type="button" disabled={!dirty || busy} onClick={() => void save()} className={primary}><Save className="h-4 w-4"/>{busy ? 'Enregistrement…' : 'Enregistrer la journée'}</button>}>
    <div className="mb-3 grid gap-2 sm:grid-cols-2">
      <select aria-label="Classe" value={classroomId} onChange={e => setClassroomId(e.target.value)} className={input}>{classrooms.map((c: any) => <option key={c.id} value={c.id}>{c.name} — {c.section}</option>)}</select>
      <input type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} className={input}/>
    </div>
    {rows.length > 0 && <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-stone-50 p-2 text-xs text-stone-600">Pour toute la classe :
      {select('', MEALS, value => applyAll({ meal: value }), 'Repas')}{select('', NAPS, value => applyAll({ nap: value }), 'Sieste')}
      <input placeholder="Activité du jour pour tous" onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); applyAll({ activities: (e.target as HTMLInputElement).value }); } }} className="min-w-48 flex-1 rounded-lg border border-stone-200 px-2 py-1.5"/>
    </div>}
    {message && <p className="mb-2 rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{message}</p>}
    <ul className="space-y-2">{rows.map(row => { const page = pages[row.id] || {}; return <li key={row.id} className="rounded-xl border border-stone-200 p-3">
      <p className="mb-2 font-semibold text-stone-900">{row.name}{row.allergies && <span className="ml-2 rounded-md bg-rose-100 px-1.5 py-0.5 text-[11px] font-semibold text-rose-800">⚠ {row.allergies}</span>}</p>
      <div className="flex flex-wrap gap-2">{select(page.meal, MEALS, value => set(row.id, { meal: value }), 'Repas')}{select(page.nap, NAPS, value => set(row.id, { nap: value }), 'Sieste')}{select(page.mood, MOODS, value => set(row.id, { mood: value }), 'Humeur')}</div>
      <div className="mt-2 grid gap-2 sm:grid-cols-3">
        <input value={page.activities} onChange={e => set(row.id, { activities: e.target.value })} maxLength={500} placeholder="Activités" className="rounded-lg border border-stone-200 px-2 py-1.5 text-xs"/>
        <input value={page.health} onChange={e => set(row.id, { health: e.target.value })} maxLength={300} placeholder="Santé (ex. un peu de fièvre)" className="rounded-lg border border-stone-200 px-2 py-1.5 text-xs"/>
        <input value={page.message} onChange={e => set(row.id, { message: e.target.value })} maxLength={500} placeholder="Message aux parents" className="rounded-lg border border-stone-200 px-2 py-1.5 text-xs"/>
      </div>
    </li>; })}{!rows.length && <li className="py-6 text-center text-sm text-stone-500">Aucun enfant dans cette classe.</li>}</ul>
  </Card>;
}

function HealthTab({ pupils, onChanged }: { pupils: any[]; onChanged: () => void }) {
  const [logs, setLogs] = useState<any[]>([]);
  const [form, setForm] = useState({ studentId: '', reason: '', care: '', medication: '', parentNotified: false });
  const [error, setError] = useState('');
  const load = () => preschoolApi.healthLogs().then(setLogs).catch(e => setError(errorText(e, 'Chargement impossible.')));
  useEffect(() => { void load(); }, []);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); setError('');
    try { await preschoolApi.createHealthLog(form); setForm({ studentId: '', reason: '', care: '', medication: '', parentNotified: false }); await load(); onChanged(); }
    catch (e: any) { setError(errorText(e, 'Enregistrement impossible.')); }
  };
  const allergic = pupils.filter(p => p.health.allergies || p.health.medicalTreatment);
  return <div className="grid gap-5 lg:grid-cols-2">
    <Card title={`Allergies et traitements (${allergic.length})`}>
      {!allergic.length ? <p className="text-sm text-stone-500">Aucune allergie ni traitement enregistré. Complétez la fiche santé depuis l’onglet « Élèves par section ».</p>
        : <ul className="divide-y divide-stone-100">{allergic.map(p => <li key={p.id} className="py-2 text-sm"><b>{p.lastName} {p.firstName}</b> <span className="text-xs text-stone-500">{p.classroom?.name}</span>
          {p.health.allergies && <p className="text-rose-700">⚠ Allergie : {p.health.allergies}</p>}{p.health.medicalTreatment && <p className="text-stone-700">Traitement : {p.health.medicalTreatment}</p>}
          {p.health.emergencyContactPhone && <p className="text-xs text-stone-500">Urgence : {p.health.emergencyContactName || ''} {p.health.emergencyContactPhone}</p>}</li>)}</ul>}
    </Card>
    <Card title="Passage à l’infirmerie">
      <form onSubmit={submit} className="space-y-2 text-sm">
        <select required value={form.studentId} onChange={e => setForm({ ...form, studentId: e.target.value })} className={input}><option value="">Choisir un enfant…</option>{pupils.map(p => <option key={p.id} value={p.id}>{p.lastName} {p.firstName} · {p.classroom?.name}</option>)}</select>
        <input required value={form.reason} onChange={e => setForm({ ...form, reason: e.target.value })} placeholder="Motif (fièvre, chute…) *" className={input}/>
        <input value={form.care} onChange={e => setForm({ ...form, care: e.target.value })} placeholder="Soins donnés" className={input}/>
        <input value={form.medication} onChange={e => setForm({ ...form, medication: e.target.value })} placeholder="Médicament (avec accord du parent)" className={input}/>
        <label className="flex items-center gap-2 text-stone-700"><input type="checkbox" checked={form.parentNotified} onChange={e => setForm({ ...form, parentNotified: e.target.checked })}/>Parent prévenu</label>
        <button type="submit" className={primary}><Plus className="h-4 w-4"/>Enregistrer</button>
        {error && <p className="text-rose-700">{error}</p>}
      </form>
      <ul className="mt-4 divide-y divide-stone-100">{logs.map(log => <li key={log.id} className="py-2 text-sm"><b>{log.student.firstName} {log.student.lastName}</b> · {new Date(log.occurredAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
        <p className="text-stone-700">{log.reason}{log.care ? ` — ${log.care}` : ''}{log.medication ? ` — ${log.medication}` : ''}</p>
        <p className="text-xs text-stone-500">{log.parentNotified ? 'Parent prévenu' : 'Parent non prévenu'} · {log.actorName}</p></li>)}</ul>
    </Card>
  </div>;
}
