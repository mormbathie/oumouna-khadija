import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../services/api';
import { t } from '../i18n';
import { useAuth } from '../auth/AuthContext';

const messageFrom = async (error: any) => {
  const data = error.response?.data;
  if (data instanceof Blob) { try { return JSON.parse(await data.text()).message; } catch { /* not JSON */ } }
  return data?.message || error.message || t('An error occurred.');
};
const money = (value: number) => `${Math.round(value || 0).toLocaleString('fr-FR')} F`;
const thisMonth = () => new Date().toISOString().slice(0, 7);
const cell = 'border-b border-slate-100 px-3 py-2 text-right tabular-nums';
const head = 'bg-emerald-900 px-3 py-2 text-right text-xs font-semibold uppercase tracking-wide text-white first:text-left';
const tone = (value: number) => (value < 0 ? 'text-rose-700' : 'text-emerald-800');

/**
 * The director's monthly report, laid out like the Excel sheet kept by hand: money received per class and per
 * pot, other income, salaries and expenses, the remainder of each pot and of the school year so far.
 */
export function MonthlyReportPage() {
  const { hasRole } = useAuth();
  const canClose = hasRole(['ADMIN', 'DIRECTEUR']);
  const isAdmin = hasRole('ADMIN');
  const [month, setMonth] = useState(thisMonth());
  const [data, setData] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setError('');
    try { setData((await api.get('/monthly-report', { params: { month } })).data); } catch (err) { setData(null); setError(await messageFrom(err)); }
  }, [month]);
  useEffect(() => { void load(); }, [load]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await action(); } catch (err) { setError(await messageFrom(err)); } finally { setBusy(false); }
  };
  const download = () => run(async () => {
    const response = await api.get('/monthly-report/export', { params: { month }, responseType: 'blob' });
    const url = URL.createObjectURL(response.data), anchor = document.createElement('a');
    anchor.href = url; anchor.download = `bilan-${month}.xlsx`; document.body.appendChild(anchor); anchor.click(); anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const close = () => {
    const note = window.prompt(t('Clôturer ce mois ? Ses chiffres seront conservés tels quels. Note (facultative) :'), '');
    if (note === null) return;
    void run(async () => { await api.post(`/monthly-report/${month}/close`, { note }); await load(); });
  };
  const reopen = () => {
    const reason = window.prompt(t('Motif de la réouverture :'), '');
    if (!reason) return;
    void run(async () => { await api.post(`/monthly-report/${month}/reopen`, { reason }); await load(); });
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">{t('Bilan du mois')}</h1>
          <p className="text-sm text-slate-500">{t('Encaissements par classe, caisses, salaires et dépenses, restant du mois et de l’année.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2" aria-label={t('Mois')} />
          <button onClick={download} disabled={busy || !data} className="rounded-lg bg-emerald-700 px-4 py-2 font-semibold text-white disabled:opacity-50">{t('Télécharger en Excel')}</button>
          <Link to="/salaries" className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700">{t('Salaires')}</Link>
        </div>
      </header>
      {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-700">{error}</p>}
      {!data ? (!error && <p>{t('Chargement…')}</p>) : (
        <>
          <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[[t('Recettes du mois'), data.totals.income], [t('Charges du mois'), data.totals.charges], [t('Restant du mois'), data.totals.net], [t('Restant cumulé de l’année'), data.cumulative.balance]].map(([label, value]) => (
              <div key={label as string} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs font-semibold uppercase text-slate-500">{label}</p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${tone(value as number)}`}>{money(value as number)}</p>
              </div>
            ))}
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
            {data.closing ? (
              <p className="text-sm text-slate-700">
                {t('Mois clôturé par')} <strong>{data.closing.actorName}</strong> {t('le')} {new Date(data.closing.closedAt).toLocaleDateString('fr-FR')}
                {data.closing.note && <> — {data.closing.note}</>}
                {data.closing.changed && <span className="ms-2 rounded bg-amber-100 px-2 py-0.5 text-amber-800">{t('Des opérations ont changé depuis la clôture')} ({t('restant clôturé')} {money(data.closing.totals?.net)})</span>}
              </p>
            ) : <p className="text-sm text-slate-600">{t('Mois ouvert : les chiffres suivent les opérations enregistrées.')}</p>}
            <div className="flex gap-2">
              {!data.closing && canClose && <button onClick={close} disabled={busy} className="rounded-lg border border-emerald-700 px-3 py-1.5 font-semibold text-emerald-800">{t('Clôturer le mois')}</button>}
              {data.closing && isAdmin && <button onClick={reopen} disabled={busy} className="rounded-lg border border-rose-600 px-3 py-1.5 font-semibold text-rose-700">{t('Rouvrir le mois')}</button>}
            </div>
          </section>

          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <h2 className="px-4 pt-4 font-semibold text-slate-800">{t('Encaissements par classe')}</h2>
            <p className="px-4 pb-2 text-xs text-slate-500">{t('Argent reçu ce mois (remboursements déduits). Les retards paient un mois passé, les avances un mois à venir.')}</p>
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr>{[t('Classe'), t('Mensualités'), t('dont retards'), t('dont avances'), t('Autres'), t('Total encaissé'), t('Mensualités du mois'), t('Élèves à jour'), t('Reste à encaisser')].map(label => <th key={label} className={head}>{label}</th>)}</tr></thead>
              <tbody>
                {data.classes.map((row: any) => (
                  <tr key={row.classroomId || 'none'}>
                    <td className="border-b border-slate-100 px-3 py-2 font-medium">{row.name}</td>
                    <td className={cell}>{money(row.tuition)}</td><td className={cell}>{money(row.late)}</td><td className={cell}>{money(row.advance)}</td>
                    <td className={cell}>{money(row.other)}</td><td className={`${cell} font-semibold`}>{money(row.total)}</td>
                    <td className={cell}>{money(row.expected.amount)}</td><td className={cell}>{row.expected.paidCount} / {row.expected.count}</td>
                    <td className={`${cell} text-amber-700`}>{money(row.expected.balance)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td className="px-3 py-2">{t('Total')}</td>
                  {[data.classTotals.tuition, data.classTotals.late, data.classTotals.advance, data.classTotals.other, data.classTotals.total, data.classTotals.expected].map((value: number, index: number) => <td key={index} className={cell}>{money(value)}</td>)}
                  <td className={cell} /><td className={cell}>{money(data.classTotals.balance)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <h2 className="px-4 pt-4 font-semibold text-slate-800">{t('Caisses')}</h2>
            <p className="px-4 pb-2 text-xs text-slate-500">{t('Un salaire dû compte même s’il n’est pas encore versé.')}</p>
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr>{[t('Caisse'), t('Familles'), t('Autres entrées'), t('Recettes'), t('Salaires dus'), t('Salaires versés'), t('Autres dépenses'), t('Charges'), t('Restant')].map(label => <th key={label} className={head}>{label}</th>)}</tr></thead>
              <tbody>
                {data.funds.map((fund: any) => (
                  <tr key={fund.key}>
                    <td className="border-b border-slate-100 px-3 py-2 font-medium">{t(fund.label)}</td>
                    {[fund.families, fund.cashbookIncome, fund.income, fund.salariesDue, fund.salariesPaid, fund.expenses, fund.charges].map((value: number, index: number) => <td key={index} className={cell}>{money(value)}</td>)}
                    <td className={`${cell} font-semibold ${tone(fund.net)}`}>{money(fund.net)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-bold">
                  <td className="px-3 py-2">{t('Total')}</td>
                  {[data.totals.families, data.totals.cashbookIncome, data.totals.income, data.totals.salariesDue, data.totals.salariesPaid, data.totals.expenses, data.totals.charges].map((value: number, index: number) => <td key={index} className={cell}>{money(value)}</td>)}
                  <td className={`${cell} ${tone(data.totals.net)}`}>{money(data.totals.net)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-2 font-semibold text-slate-800">{t('Salaires du mois')}</h2>
              {!data.salaries.length ? <p className="text-sm text-slate-500">{t('Aucun salaire ce mois. Ajoutez le personnel dans la page Salaires.')}</p> : (
                <table className="w-full text-sm"><tbody>
                  {data.salaries.map((row: any) => (
                    <tr key={row.employeeId}>
                      <td className="border-b border-slate-100 py-1.5">{row.name} <span className="text-slate-400">· {row.job} · {t(row.fundLabel)}</span></td>
                      <td className="border-b border-slate-100 py-1.5 text-right tabular-nums">{money(row.paid)} / {money(row.due)}</td>
                    </tr>
                  ))}
                </tbody></table>
              )}
            </section>
            <section className="rounded-xl border border-slate-200 bg-white p-4">
              <h2 className="mb-2 font-semibold text-slate-800">{t('Recettes et dépenses')}</h2>
              <table className="w-full text-sm"><tbody>
                {data.sources.map((row: any) => (
                  <tr key={`in-${row.fundKey}-${row.label}`}><td className="border-b border-slate-100 py-1.5">{t(row.label)} <span className="text-slate-400">· {t(data.funds.find((f: any) => f.key === row.fundKey)?.label || row.fundKey)}</span></td><td className="border-b border-slate-100 py-1.5 text-right tabular-nums text-emerald-800">+ {money(row.amount)}</td></tr>
                ))}
                {data.expenses.map((row: any) => (
                  <tr key={`out-${row.fundKey}-${row.category}`}><td className="border-b border-slate-100 py-1.5">{row.category} ({row.count}) <span className="text-slate-400">· {t(row.fundLabel)}</span></td><td className="border-b border-slate-100 py-1.5 text-right tabular-nums text-rose-700">− {money(row.amount)}</td></tr>
                ))}
              </tbody></table>
            </section>
          </div>

          <section className="rounded-xl border border-slate-200 bg-white p-4">
            <h2 className="mb-2 font-semibold text-slate-800">{t('Cumul de l’année')} {data.academicYear?.name && <span className="text-sm font-normal text-slate-500">· {data.academicYear.name}</span>}</h2>
            <table className="w-full text-sm">
              <thead><tr className="text-xs uppercase text-slate-500"><th className="py-1 text-left">{t('Mois')}</th><th className="py-1 text-right">{t('Recettes')}</th><th className="py-1 text-right">{t('Charges')}</th><th className="py-1 text-right">{t('Restant')}</th></tr></thead>
              <tbody>
                {[...data.history, { month: data.month, label: data.monthLabel, income: data.totals.income, charges: data.totals.charges, net: data.totals.net }].map((row: any) => (
                  <tr key={row.month} className={row.month === data.month ? 'font-semibold' : ''}>
                    <td className="border-b border-slate-100 py-1.5 capitalize">{row.label}</td>
                    <td className="border-b border-slate-100 py-1.5 text-right tabular-nums">{money(row.income)}</td>
                    <td className="border-b border-slate-100 py-1.5 text-right tabular-nums">{money(row.charges)}</td>
                    <td className={`border-b border-slate-100 py-1.5 text-right tabular-nums ${tone(row.net)}`}>{money(row.net)}</td>
                  </tr>
                ))}
                <tr className="font-bold"><td className="py-2">{t('Restant cumulé')}</td><td /><td /><td className={`py-2 text-right tabular-nums ${tone(data.cumulative.balance)}`}>{money(data.cumulative.balance)}</td></tr>
              </tbody>
            </table>
          </section>
        </>
      )}
    </div>
  );
}
