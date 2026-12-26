import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { t } from '../i18n';
import { useAuth } from '../auth/AuthContext';

const messageFrom = (error: any) => error.response?.data?.message || error.message || t('An error occurred.');
const money = (value: number) => `${Math.round(value || 0).toLocaleString('fr-FR')} F`;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const today = () => new Date().toISOString().slice(0, 10);
const input = 'rounded-lg border border-slate-300 px-3 py-2';
const emptyEmployee = { firstName: '', lastName: '', job: '', phone: '', fundKey: 'MENSUALITES', startMonth: thisMonth(), amount: '' };

/**
 * Staff and salaries: everyone the school pays, with the pot of the monthly report that pays them; the month's
 * payroll (due, paid, remaining) and the payments, each written in the cash book as "Salaires et primes".
 */
export function SalariesPage() {
  const { hasRole } = useAuth();
  const canManage = hasRole(['ADMIN', 'DIRECTEUR']);
  const [month, setMonth] = useState(thisMonth());
  const [funds, setFunds] = useState<{ key: string; label: string }[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [payroll, setPayroll] = useState<any>(null);
  const [form, setForm] = useState<any>(null);
  const [payment, setPayment] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const [fundList, staff, sheet] = await Promise.all([api.get('/salaries/funds'), api.get('/salaries/employees'), api.get('/salaries/payroll', { params: { month } })]);
      setFunds(fundList.data); setEmployees(staff.data); setPayroll(sheet.data);
    } catch (err) { setError(messageFrom(err)); }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>, done?: string) => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); if (done) setMessage(done); await load(); } catch (err) { setError(messageFrom(err)); } finally { setBusy(false); }
  };
  const saveEmployee = () => run(async () => {
    if (form.id) await api.patch(`/salaries/employees/${form.id}`, { firstName: form.firstName, lastName: form.lastName, job: form.job, phone: form.phone, fundKey: form.fundKey, endMonth: form.endMonth || null, notes: form.notes });
    else await api.post('/salaries/employees', { ...form, amount: form.amount === '' ? null : Number(form.amount) });
    setForm(null);
  }, t('Personnel enregistré.'));
  const raise = (employee: any) => {
    const amount = window.prompt(t('Nouveau salaire mensuel (F CFA) :'), String(employee.currentSalary || ''));
    if (!amount) return;
    const fromMonth = window.prompt(t('À partir du mois (AAAA-MM) :'), thisMonth());
    if (!fromMonth) return;
    const reason = window.prompt(t('Motif (augmentation, ancienneté…) :'), '');
    if (!reason) return;
    void run(async () => { await api.post(`/salaries/employees/${employee.id}/rates`, { amount: Number(amount), fromMonth, reason }); }, t('Salaire modifié.'));
  };
  const pay = () => run(async () => {
    await api.post('/salaries/payments', { ...payment, amount: Number(payment.amount), month });
    setPayment(null);
  }, t('Salaire versé et inscrit dans les dépenses.'));
  const cancel = (id: string) => {
    const reason = window.prompt(t('Motif de l’annulation (la ligne des dépenses sera annulée aussi) :'), '');
    if (!reason) return;
    void run(async () => { await api.post(`/salaries/payments/${id}/cancel`, { reason }); }, t('Paiement annulé.'));
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Salaires')}</h1>
          <p className="text-sm text-slate-500">{t('Le personnel payé par l’école et les salaires du mois. Chaque paiement est inscrit dans les dépenses.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} className={input} aria-label={t('Mois')} />
          <Link to="/monthly-report" className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700">{t('Bilan du mois')}</Link>
        </div>
      </header>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
      {message && <p className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{message}</p>}

      {payroll && (
        <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 p-4">
            <h2 className="font-semibold text-slate-800">{t('Salaires de')} <span className="capitalize">{payroll.monthLabel}</span></h2>
            <p className="text-sm text-slate-600">{t('Dû')} {money(payroll.totals.due)} · {t('Versé')} {money(payroll.totals.paid)} · <strong className="text-amber-700">{t('Reste')} {money(payroll.totals.remaining)}</strong></p>
          </div>
          {!payroll.rows.length ? <p className="px-4 pb-4 text-sm text-slate-500">{t('Personne n’est payé ce mois. Ajoutez le personnel ci-dessous.')}</p> : (
            <table className="w-full min-w-[720px] text-sm">
              <thead><tr className="bg-emerald-900 text-left text-xs uppercase text-white">{[t('Employé'), t('Caisse'), t('Dû'), t('Versé'), t('Reste'), ''].map((label, index) => <th key={index} className="px-3 py-2">{label}</th>)}</tr></thead>
              <tbody>
                {payroll.rows.map((row: any) => (
                  <tr key={row.employeeId} className="align-top">
                    <td className="border-b border-slate-100 px-3 py-2"><strong>{row.name}</strong><div className="text-xs text-slate-500">{row.job}</div>
                      {row.payments.map((p: any) => (
                        <div key={p.id} className={`text-xs ${p.cancelledAt ? 'text-slate-400 line-through' : 'text-slate-600'}`}>
                          {p.number} · {new Date(p.paidOn).toLocaleDateString('fr-FR')} · {money(p.amount)}{p.note ? ` · ${p.note}` : ''}
                          {!p.cancelledAt && canManage && <button onClick={() => cancel(p.id)} className="ms-2 text-rose-600 underline">{t('Annuler')}</button>}
                        </div>
                      ))}
                    </td>
                    <td className="border-b border-slate-100 px-3 py-2">{t(row.fundLabel)}</td>
                    <td className="border-b border-slate-100 px-3 py-2 tabular-nums">{money(row.due)}</td>
                    <td className="border-b border-slate-100 px-3 py-2 tabular-nums">{money(row.paid)}</td>
                    <td className="border-b border-slate-100 px-3 py-2 tabular-nums text-amber-700">{money(row.remaining)}</td>
                    <td className="border-b border-slate-100 px-3 py-2 text-right">
                      {row.due > 0 && <button onClick={() => setPayment({ employeeId: row.employeeId, name: row.name, amount: String(row.remaining || ''), paidOn: today(), paymentMethod: 'CASH', note: '' })} className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white">{t('Payer')}</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {payment && payroll && (
        <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
          <h2 className="mb-3 font-semibold text-emerald-900">{t('Verser le salaire de')} {payment.name} — <span className="capitalize">{payroll.monthLabel}</span></h2>
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="text-sm">{t('Montant (F CFA)')}<input type="number" min={1} value={payment.amount} onChange={e => setPayment({ ...payment, amount: e.target.value })} className={`${input} mt-1 w-full`} /></label>
            <label className="text-sm">{t('Date du paiement')}<input type="date" max={today()} value={payment.paidOn} onChange={e => setPayment({ ...payment, paidOn: e.target.value })} className={`${input} mt-1 w-full`} /></label>
            <label className="text-sm">{t('Mode de paiement')}<select value={payment.paymentMethod} onChange={e => setPayment({ ...payment, paymentMethod: e.target.value })} className={`${input} mt-1 w-full`}>
              {Object.entries(payroll.paymentMethods || {}).map(([key, label]) => <option key={key} value={key}>{t(label as string)}</option>)}
            </select></label>
            <label className="text-sm">{t('Note (obligatoire pour une prime)')}<input value={payment.note} onChange={e => setPayment({ ...payment, note: e.target.value })} className={`${input} mt-1 w-full`} /></label>
          </div>
          <div className="mt-3 flex gap-2">
            <button onClick={pay} disabled={busy || !payment.amount} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{t('Enregistrer le paiement')}</button>
            <button onClick={() => setPayment(null)} className="rounded-lg border border-slate-300 px-4 py-2">{t('Annuler')}</button>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold text-slate-800">{t('Personnel')}</h2>
          {canManage && !form && <button onClick={() => setForm({ ...emptyEmployee })} className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white">{t('Ajouter une personne')}</button>}
        </div>
        {form && (
          <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="text-sm">{t('Prénom')}<input value={form.firstName} onChange={e => setForm({ ...form, firstName: e.target.value })} className={`${input} mt-1 w-full`} /></label>
              <label className="text-sm">{t('Nom')}<input value={form.lastName} onChange={e => setForm({ ...form, lastName: e.target.value })} className={`${input} mt-1 w-full`} /></label>
              <label className="text-sm">{t('Fonction')}<input value={form.job} onChange={e => setForm({ ...form, job: e.target.value })} placeholder={t('Enseignant, chauffeur, cuisinière…')} className={`${input} mt-1 w-full`} /></label>
              <label className="text-sm">{t('Téléphone')}<input value={form.phone || ''} onChange={e => setForm({ ...form, phone: e.target.value })} className={`${input} mt-1 w-full`} /></label>
              <label className="text-sm">{t('Payé par la caisse')}<select value={form.fundKey} onChange={e => setForm({ ...form, fundKey: e.target.value })} className={`${input} mt-1 w-full`}>
                {funds.map(fund => <option key={fund.key} value={fund.key}>{t(fund.label)}</option>)}
              </select></label>
              {form.id ? (
                <label className="text-sm">{t('Dernier mois payé (départ)')}<input type="month" value={form.endMonth || ''} onChange={e => setForm({ ...form, endMonth: e.target.value })} className={`${input} mt-1 w-full`} /></label>
              ) : (
                <>
                  <label className="text-sm">{t('Premier mois payé')}<input type="month" value={form.startMonth} onChange={e => setForm({ ...form, startMonth: e.target.value })} className={`${input} mt-1 w-full`} /></label>
                  <label className="text-sm">{t('Salaire mensuel (F CFA)')}<input type="number" min={1} value={form.amount} onChange={e => setForm({ ...form, amount: e.target.value })} className={`${input} mt-1 w-full`} /></label>
                </>
              )}
            </div>
            <div className="mt-3 flex gap-2">
              <button onClick={saveEmployee} disabled={busy} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{t('Enregistrer')}</button>
              <button onClick={() => setForm(null)} className="rounded-lg border border-slate-300 px-4 py-2">{t('Annuler')}</button>
            </div>
          </div>
        )}
        {!employees.length ? <p className="text-sm text-slate-500">{t('Aucune personne enregistrée.')}</p> : (
          <ul className="divide-y divide-slate-100">
            {employees.map(employee => (
              <li key={employee.id} className={`flex flex-wrap items-center justify-between gap-2 py-2 ${employee.active ? '' : 'opacity-60'}`}>
                <div>
                  <strong>{employee.name}</strong> <span className="text-sm text-slate-500">· {employee.job} · {t(employee.fundLabel)}{employee.phone ? ` · ${employee.phone}` : ''}</span>
                  <div className="text-xs text-slate-500">
                    {money(employee.currentSalary)} / {t('mois')} · {t('depuis')} {employee.startMonth}{employee.endMonth ? ` · ${t('parti après')} ${employee.endMonth}` : ''}
                    {employee.rates.length > 1 && ` · ${employee.rates.map((r: any) => `${r.fromMonth} : ${money(r.amount)}`).join(', ')}`}
                  </div>
                </div>
                {canManage && (
                  <div className="flex gap-2">
                    <button onClick={() => raise(employee)} className="rounded-lg border border-slate-300 px-3 py-1 text-sm">{t('Changer le salaire')}</button>
                    <button onClick={() => setForm({ ...employee })} className="rounded-lg border border-slate-300 px-3 py-1 text-sm">{t('Modifier')}</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
