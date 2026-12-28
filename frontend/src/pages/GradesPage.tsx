import { downloadSchoolDocument, downloadSchoolDocuments, escapeHtml, printSchoolDocumentLater, printSchoolDocumentsLater } from '../utils/schoolDocuments';
import { marksHtml, schoolMarks } from '../utils/schoolMarks';
import type { ReceiptStamp } from '../services/api';
import { quranBulletinSection } from '../utils/quranBulletin';
import { useFeatures } from '../auth/FeaturesContext';
import { SchoolHeader } from '../components/SchoolHeader';
import { t, locale } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import {
  FileSpreadsheet,
  Award,
  Printer,
  Save,
  CheckCircle2,
  Sparkles,
  School,
  X,
  FileText,
  Lock,
  LockOpen
} from 'lucide-react';
import api, { gradesApi, classesApi, quranMemorizationApi } from '../services/api';
import { ArabicGradesPanel } from './ArabicClassesPage';
import { EXAM_KINDS, examTypeLabel } from '../utils/grading';

const fmt = (value: unknown) => Number(value ?? 0).toLocaleString(locale(), { maximumFractionDigits: 2 });
/** Printable report card: Subject | Scale | Mark | Appreciation, total, average on 10, other evaluations apart. */
export function reportCardHtml(card: any, quranSheet: any, marks?: ReceiptStamp | null) {
  const e = (value: unknown) => escapeHtml(value as any);
  let previousDomain = '';
  const rows = (card.subjectBreakdown || []).map((sub: any) => {
    const domainRow = sub.domain && sub.domain !== previousDomain ? `<tr><td colspan="4"><b>${e(sub.domain)}</b></td></tr>` : '';
    previousDomain = sub.domain || '';
    return `${domainRow}<tr><td>${e(sub.subjectName)}${Number(sub.coefficient) !== 1 ? ` (${e(t("Coeff"))} ${e(fmt(sub.coefficient))})` : ''}</td><td><b>${e(fmt(sub.score))}</b></td><td>${e(fmt(sub.maxScore))}</td><td>${e(t(sub.appreciation))}</td></tr>`;
  }).join('');
  const others = (card.otherEvaluations || []).length
    ? `<h4>${e(t("Exercices, devoirs et interrogations"))} — <i>${e(t("ne comptent pas dans la moyenne"))}</i></h4><table><thead><tr><th>${e(t("Subject"))}</th><th>${e(t("Évaluation"))}</th><th>${e(t("Note"))}</th></tr></thead><tbody>${card.otherEvaluations.map((item: any) => `<tr><td>${e(item.subjectName)}</td><td>${e(examTypeLabel(item.examType))}</td><td>${e(fmt(item.score))} / ${e(fmt(item.maxScore))}</td></tr>`).join('')}</tbody></table>`
    : '';
  const stat = (value: unknown) => value != null ? `${e(fmt(value))} / 10` : '—';
  return `<h3>${e(card.student?.firstName)} ${e(card.student?.lastName)}</h3>`
    + `<p>${e(t("Matricule"))}: ${e(card.student?.matricule)} · ${e(t("Class"))}: ${e(card.classroom?.name)}</p>`
    + `<table><thead><tr><th>${e(t("Subject"))}</th><th>${e(t("Note"))}</th><th>${e(t("Barème"))}</th><th>${e(t("Appreciation"))}</th></tr></thead><tbody>${rows}</tbody>`
    + `<tfoot><tr><th>${e(t("Total"))}</th><th>${e(fmt(card.totalScore))}</th><th>${e(fmt(card.totalMaxScore))}</th><th>${e(fmt(card.totalScore))} / ${e(fmt(card.totalMaxScore))}</th></tr></tfoot></table>`
    + `<p style="font-size:15px"><b>${e(t("Moyenne : {0} / 10", [fmt(card.overallAverage)]))}</b> — ${e(t(card.appreciation || ''))}</p>`
    + `<p>${e(t("Student Rank"))}: ${e(card.rank ?? '-')} · ${e(t("Class Average"))}: ${stat(card.classAverage)} · ${e(t("Plus Forte Moyenne"))}: ${stat(card.maxAverage)} · ${e(t("Plus Faible Moyenne"))}: ${stat(card.minAverage)}</p>`
    + others + quranBulletinSection(quranSheet)
    + `<div class="report-signatures"><div><b>${e(t("Visa de l'Enseignant"))}</b></div><div><b>${e(t("Principal’s Approval"))}</b>${marksHtml(marks)}</div><div><b>${e(t("Parent’s Signature"))}</b></div></div>`;
}

/** Report card boxes: teacher, director (stamp and signature placed automatically), parent. */
export { REPORT_CSS } from '../utils/reportCss';
import { REPORT_CSS } from '../utils/reportCss';
const reportFileName = (card: any) => `bulletin-${String(`${card.student?.firstName || ''}-${card.student?.lastName || ''}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-')}-${card.term || ''}.pdf`;

const errorText = (err: any) => {
  const message = err?.response?.data?.message || err?.message;
  return Array.isArray(message) ? message.join(' ') : message;
};

export const GradesPage: React.FC = () => {
  const [classes, setClasses] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedClass, setSelectedClass] = useState<string>('');
  const [selectedSubject, setSelectedSubject] = useState<string>('');
  const [selectedTerm, setSelectedTerm] = useState<string>('TRIMESTRE_1');
  const [examKind, setExamKind] = useState<string>('COMPOSITION');
  const [examNumber, setExamNumber] = useState<string>('1');
  const examType = `${examKind}_${examNumber}`;
  const [evaluations, setEvaluations] = useState<{ examType: string; label: string; count: number; counts: boolean }[]>([]);
  const [existingCount, setExistingCount] = useState(0);

  // Mode
  const [activeTab, setActiveTab] = useState<'entry' | 'report_cards'>('entry');

  // Data
  const [classDetails, setClassDetails] = useState<any>(null);
  const [gradesInput, setGradesInput] = useState<Record<string, { score: string; remarks: string }>>({});
  const [classReportCards, setClassReportCards] = useState<any[]>([]);
  const [selectedReportCard, setSelectedReportCard] = useState<any>(null);
  const [showReportCardModal, setShowReportCardModal] = useState(false);
  // The director's stamp and signature, shown in the "Visa du Directeur" box (read once, kept in memory).
  const [reportMarks, setReportMarks] = useState<ReceiptStamp | null>(null);
  useEffect(() => { if (showReportCardModal) void schoolMarks().then(setReportMarks); }, [showReportCardModal]);
  const [loading, setLoading] = useState(false);
  // Marks of the class and term locked by the direction: nobody changes them until unlocked.
  const { user } = useAuth();
  const direction = (user?.roles || []).some(role => ['ADMIN', 'DIRECTEUR'].includes(role.toUpperCase()));
  const [lock, setLock] = useState<{ locked: boolean; lockedByName?: string; lockedAt?: string } | null>(null);
  const [lockBusy, setLockBusy] = useState(false);
  useEffect(() => {
    if (!selectedClass || !selectedTerm) { setLock(null); return; }
    let active = true;
    gradesApi.lockState({ classroomId: selectedClass, term: selectedTerm }).then(value => { if (active) setLock(value); }).catch(() => { if (active) setLock(null); });
    return () => { active = false; };
  }, [selectedClass, selectedTerm]);
  const locked = Boolean(lock?.locked);
  const toggleLock = async () => {
    if (!selectedClass || lockBusy) return;
    const next = !locked;
    if (!window.confirm(t(next ? 'Verrouiller les notes de cette classe pour ce trimestre ? Plus personne ne pourra les modifier avant le déverrouillage. Les bulletins restent possibles.' : 'Déverrouiller les notes de cette classe pour ce trimestre ? Les enseignants pourront de nouveau les modifier.'))) return;
    setLockBusy(true);
    try { setLock(await gradesApi.setLock({ classroomId: selectedClass, term: selectedTerm, locked: next })); }
    catch (error: any) { alert(error.response?.data?.message || error.message); }
    finally { setLockBusy(false); }
  };

  // Arabic classes (CI arabe…) are chosen in the same list: their marks and report cards open below.
  const [arabicClasses, setArabicClasses] = useState<{ id: string; name: string; pupils: number; teacherName?: string | null }[]>([]);
  const [arabicId, setArabicId] = useState('');
  useEffect(() => {
    Promise.all([
      classesApi.getAll().catch(() => []),
      api.get('/arabic-classes').then(r => r.data).catch(() => []),
    ]).then(([cls, ar]) => {
      setClasses(cls);
      setArabicClasses(ar);
      if (cls.length > 0) setSelectedClass(cls[0].id);
      // A teacher who only teaches Arabic starts on their Arabic class.
      else if (ar.length > 0) setArabicId(ar[0].id);
    });
    classesApi.getSubjects().then(setSubjects).catch(() => setSubjects([]));
  }, []);

  const currentClass = classes.find((c) => c.id === selectedClass);
  const classLevel = String(currentClass?.level || '').trim().toUpperCase();
  // Arabic subjects are marked in the Arabic classes, never here.
  const levelSubjects = subjects.filter((s) => s.track !== 'AR' && (!s.level || String(s.level).trim().toUpperCase() === classLevel));
  const currentSubject = levelSubjects.find((s) => s.id === selectedSubject);
  const scale = Number(currentSubject?.maxScore ?? 20);

  // Only the subjects of the class level (or of every level).
  useEffect(() => {
    if (!subjects.length || !selectedClass) return;
    if (!levelSubjects.some((s) => s.id === selectedSubject)) setSelectedSubject(levelSubjects[0]?.id || '');
  }, [selectedClass, subjects, classes]);

  const loadClassData = async () => {
    if (!selectedClass) return;
    try {
      setLoading(true);
      const details = await classesApi.getOne(selectedClass);
      setClassDetails(details);

      // Grades already entered for this class, subject, term and evaluation
      if (selectedSubject && currentSubject) {
        const [existingGrades, entered] = await Promise.all([
          gradesApi.getGrades({ classroomId: selectedClass, subjectId: selectedSubject, term: selectedTerm, examType }),
          gradesApi.evaluations({ classroomId: selectedClass, subjectId: selectedSubject, term: selectedTerm }),
        ]);
        setEvaluations(entered);
        setExistingCount(existingGrades.length);

        const initialInputs: Record<string, { score: string; remarks: string }> = {};
        for (const enr of details.enrollments || []) {
          const g = existingGrades.find((item: any) => item.studentId === enr.studentId);
          initialInputs[enr.studentId] = {
            score: g ? String(g.score) : '',
            remarks: g?.remarks || '',
          };
        }
        setGradesInput(initialInputs);
      } else {
        setGradesInput({});
        setEvaluations([]);
        setExistingCount(0);
      }

      // Load report cards for this class
      try {
        const rcs = await gradesApi.getClassReportCards({
          classroomId: selectedClass,
          term: selectedTerm,
        });
        setClassReportCards(rcs);
      } catch (e) {
        setClassReportCards([]);
      }
    } catch (err) {
      console.error('Error loading class data:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadClassData();
  }, [selectedClass, selectedSubject, selectedTerm, examType, subjects.length]);

  const openEvaluation = (value: string) => {
    const match = /^([A-Z]+)_(\d+)$/.exec(value);
    if (!match || !EXAM_KINDS.some((kind) => kind.value === match[1])) return;
    setExamKind(match[1]);
    setExamNumber(match[2]);
  };

  const handleScoreChange = (studentId: string, value: string) => {
    setGradesInput((prev) => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        score: value,
      },
    }));
  };

  const handleRemarksChange = (studentId: string, value: string) => {
    setGradesInput((prev) => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        remarks: value,
      },
    }));
  };

  const handleSaveGrades = async () => {
    if (!selectedClass || !selectedSubject) return;

    try {
      // Every pupil is sent: a filled box saves or corrects, an emptied box deletes the grade.
      const gradesArray = Object.entries(gradesInput).map(([studentId, val]) => ({
        studentId,
        score: String(val.score ?? '').trim() === '' ? null : Number(String(val.score).replace(',', '.')),
        remarks: val.remarks,
      }));
      const filled = gradesArray.filter((row) => row.score !== null);
      if (filled.length === 0 && existingCount === 0) {
        alert(t("Enter at least one grade"));
        return;
      }
      const outside = filled.find((row) => !Number.isFinite(row.score) || (row.score as number) < 0 || (row.score as number) > scale);
      if (outside) {
        alert(t("Note {0} hors du barème : {1} est notée sur {2}", [outside.score, currentSubject?.name, scale]));
        return;
      }

      const res = await gradesApi.recordBatch({
        classroomId: selectedClass,
        subjectId: selectedSubject,
        term: selectedTerm,
        examType,
        grades: gradesArray,
      });

      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Erreur d'enregistrement: {0}", [errorText(err)]));
    }
  };

  const handleGenerateClassBulletins = async () => {
    try {
      setLoading(true);
      const res = await gradesApi.generateClassReportCards({
        classroomId: selectedClass,
        term: selectedTerm,
      });
      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Error: {0}", [errorText(err)]));
    } finally {
      setLoading(false);
    }
  };

  const { isEnabled } = useFeatures();
  const [quranSheet, setQuranSheet] = useState<any>(null);

  // Whole class at once: every pupil's report card, in alphabetical order, one A4 page each, with the stamp and signature.
  const [bulkBusy, setBulkBusy] = useState<'' | 'print' | 'pdf'>('');
  const [bulkProgress, setBulkProgress] = useState('');
  const classCardPages = async () => {
    const pupils = [...classReportCards].sort((a, b) => `${a.student?.lastName} ${a.student?.firstName}`.localeCompare(`${b.student?.lastName} ${b.student?.firstName}`, 'fr'));
    const marks = await schoolMarks();
    const pages: string[] = new Array(pupils.length);
    let done = 0, next = 0;
    // A few at a time: a class of 40 is ready in seconds without loading the server.
    const worker = async () => {
      while (next < pupils.length) {
        const index = next++;
        const card = await gradesApi.getReportCardDetails({ studentId: pupils[index].studentId, classroomId: selectedClass, term: selectedTerm });
        const sheet = isEnabled('quranMemorization') ? await quranMemorizationApi.student(pupils[index].studentId).catch(() => null) : null;
        pages[index] = reportCardHtml(card, sheet, marks);
        setBulkProgress(t('{0} / {1} bulletins', [++done, pupils.length]));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pupils.length) }, worker));
    return pages;
  };
  const handleBulk = async (action: 'print' | 'pdf') => {
    if (bulkBusy || !classReportCards.length) return;
    setBulkBusy(action); setBulkProgress('');
    const year = classReportCards[0]?.academicYear?.name || '2026/2027';
    try {
      if (action === 'print') await printSchoolDocumentsLater(t('BULLETIN DE NOTES'), classCardPages, year, REPORT_CSS);
      else await downloadSchoolDocuments(t('BULLETIN DE NOTES'), await classCardPages(), `bulletins-${String(classDetails?.name || 'classe').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9-]+/g, '-')}-${selectedTerm}.pdf`, year, REPORT_CSS);
    } catch (err: any) {
      alert(t('Téléchargement impossible : {0}', [err?.response?.data?.message || err?.message || '']));
    } finally { setBulkBusy(''); setBulkProgress(''); }
  };

  const handleViewBulletin = async (studentId: string) => {
    try {
      setLoading(true);
      const details = await gradesApi.getReportCardDetails({
        studentId,
        classroomId: selectedClass,
        term: selectedTerm,
      });
      setSelectedReportCard(details);
      setQuranSheet(null);
      if (isEnabled('quranMemorization')) quranMemorizationApi.student(studentId).then(setQuranSheet).catch(() => setQuranSheet(null));
      setShowReportCardModal(true);
    } catch (err: any) {
      alert(t("No report card has been calculated for this student yet. Generate report cards first."));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Title & Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-800">{t("Cahier de Grades & Report Cards Scolaires")}</h2>
          <p className="text-xs text-slate-500">
            {t("Enter grades, calculate averages automatically, and generate report cards")}</p>
        </div>
        <div className="flex items-center space-x-2 bg-slate-200/80 p-1 rounded-xl text-xs font-semibold">
          <button
            onClick={() => setActiveTab('entry')}
            className={`px-3 py-1.5 rounded-lg transition ${
              activeTab === 'entry' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {t("Enter Grades")}</button>
          <button
            onClick={() => setActiveTab('report_cards')}
            className={`px-3 py-1.5 rounded-lg transition ${
              activeTab === 'report_cards' ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {arabicId ? t('Bulletins trimestriels') : <>{t("Bulletins Trimestriels (")}{classReportCards.length})</>}
          </button>
        </div>
      </div>

      {/* Selectors Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
        <div>
          <label className="font-semibold text-slate-600 block mb-1">{t("Class:")}</label>
          <select
            value={arabicId ? `ar:${arabicId}` : selectedClass}
            onChange={(e) => {
              const value = e.target.value;
              if (value.startsWith('ar:')) setArabicId(value.slice(3));
              else { setArabicId(''); setSelectedClass(value); }
            }}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
          >
            {classes.length === 0 && arabicClasses.length === 0 && <option value="">{t('Aucune classe ne vous est affectée')}</option>}
            {classes.length > 0 && <optgroup label={t('Classes de français')}>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </optgroup>}
            {arabicClasses.length > 0 && <optgroup label={t('Classes d’arabe')}>
              {arabicClasses.map((c) => <option key={c.id} value={`ar:${c.id}`}>{c.name}</option>)}
            </optgroup>}
          </select>
        </div>

        {!arabicId && <div>
          <label className="font-semibold text-slate-600 block mb-1">{t("Trimestre :")}</label>
          <select
            value={selectedTerm}
            onChange={(e) => setSelectedTerm(e.target.value)}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
          >
            <option value="TRIMESTRE_1">{t("1er Trimestre")}</option>
            <option value="TRIMESTRE_2">{t("Second term")}</option>
            <option value="TRIMESTRE_3">{t("Third term")}</option>
          </select>
        </div>}

        {!arabicId && activeTab === 'entry' && (
          <>
            <div>
              <label className="font-semibold text-slate-600 block mb-1">{t("Subject :")}</label>
              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
              >
                {levelSubjects.length === 0 && <option value="">{t("Aucune matière pour ce niveau")}</option>}
                {levelSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — {t("sur {0}", [s.maxScore ?? 20])}{Number(s.coefficient) !== 1 ? ` · ${t("(Coeff")}${s.coefficient})` : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="font-semibold text-slate-600 block mb-1">{t("Assessment type:")}</label>
              <div className="flex gap-2">
                <select
                  value={examKind}
                  onChange={(e) => setExamKind(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
                >
                  {EXAM_KINDS.map((kind) => <option key={kind.value} value={kind.value}>{t(kind.label)}</option>)}
                </select>
                <select
                  value={examNumber}
                  onChange={(e) => setExamNumber(e.target.value)}
                  aria-label={t("Numéro de l’évaluation")}
                  className="w-20 bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
                >
                  {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">{examKind === 'COMPOSITION' ? t("Compte dans la moyenne du bulletin.") : t("Ne compte pas dans la moyenne (seules les compositions comptent).")}</p>
            </div>
          </>
        )}
      </div>

      {/* Arabic class: its own marks and report cards (written in Arabic) */}
      {arabicId && <ArabicGradesPanel key={arabicId} classId={arabicId} tab={activeTab} />}

      {/* Tab 1: Grade Entry */}
      {!arabicId && activeTab === 'entry' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 bg-slate-50 border-b border-slate-200 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-slate-800">
                {t("Entering grades for:")}{classDetails?.name || t("Class")} • {currentSubject?.name || t("Subject")} • {examTypeLabel(examType)}
              </h3>
              <p className="text-[11px] text-slate-500">
                {t("Notes sur {0} (barème de la matière). Une case vidée supprime la note.", [fmt(scale)])}</p>
              {evaluations.length > 0 && <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-slate-500">{t("Déjà saisies ce trimestre :")}</span>
                {evaluations.map((item) => <button key={item.examType} type="button" onClick={() => openEvaluation(item.examType)}
                  title={t("Rouvrir pour corriger")}
                  className={`rounded-full border px-2 py-0.5 font-semibold ${item.examType === examType ? 'border-amber-500 bg-amber-100 text-amber-900' : item.counts ? 'border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'}`}>
                  {examTypeLabel(item.examType)} ({item.count})
                </button>)}
              </div>}
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {direction && selectedClass && <button type="button" onClick={() => void toggleLock()} disabled={lockBusy}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold disabled:opacity-50 ${locked ? 'border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-50' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'}`}>
              {locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{t(locked ? 'Déverrouiller les notes' : 'Verrouiller les notes')}
            </button>}
            <button
              onClick={handleSaveGrades}
              disabled={!currentSubject || locked}
              className="disabled:opacity-50 inline-flex items-center space-x-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-md transition"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{t("Save Grades")}</span>
            </button>
            </div>
          </div>
          {locked && <div role="status" className="flex items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
            <Lock className="h-4 w-4 shrink-0" />{t('Notes du trimestre verrouillées par {0} le {1} : plus aucune modification possible avant le déverrouillage par la direction.', [lock?.lockedByName || '', lock?.lockedAt ? new Date(lock.lockedAt).toLocaleDateString(locale()) : ''])}
          </div>}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/60 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-2 py-3 sm:px-5">{t("N°")}</th>
                  <th className="px-2 py-3 sm:px-4">{t("Student ID & name")}</th>
                  <th className="px-2 py-3 whitespace-nowrap sm:px-4 sm:w-40">{t("Note sur {0}", [fmt(scale)])}</th>
                  <th className="hidden px-4 py-3 sm:table-cell">{t("Teacher comments")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classDetails?.enrollments?.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center py-8 text-slate-400">
                      {t("No students enrolled in this class")}</td>
                  </tr>
                ) : (
                  classDetails?.enrollments?.map((enr: any, idx: number) => {
                    const student = enr.student;
                    const gradeVal = gradesInput[student.id]?.score ?? '';
                    const remarksVal = gradesInput[student.id]?.remarks ?? '';

                    return (
                      <tr key={student.id} className="hover:bg-slate-50/80 transition">
                        <td className="px-2 py-3 text-slate-400 font-mono sm:px-5">{idx + 1}</td>
                        <td className="px-2 py-3 font-semibold text-slate-800 sm:px-4">
                          <div>
                            {student.firstName} {student.lastName}
                          </div>
                          <span className="text-[10px] text-slate-400 font-mono">{student.matricule}</span>
                        </td>
                        <td className="px-2 py-3 sm:px-4">
                          <div className="flex items-center gap-1 whitespace-nowrap">
                            <input
                              type="number"
                              inputMode="decimal"
                              min="0"
                              max={scale}
                              step="any"
                              placeholder={`-- / ${fmt(scale)}`}
                              value={gradeVal}
                              disabled={locked}
                              onChange={(e) => handleScoreChange(student.id, e.target.value)}
                              className="w-16 p-2 font-bold text-center border border-slate-200 rounded-lg focus:ring-2 focus:ring-amber-500 bg-white sm:w-24"
                            />
                            <span className="text-slate-400 font-bold">/ {fmt(scale)}</span>
                          </div>
                          {/* On a phone the comment goes under the mark (no fourth column). */}
                          <input
                            type="text"
                            placeholder={t("Teacher comments")}
                            value={remarksVal}
                            disabled={locked}
                            onChange={(e) => handleRemarksChange(student.id, e.target.value)}
                            className="mt-1.5 w-full min-w-28 p-1.5 border border-slate-200 rounded-lg bg-white text-[11px] sm:hidden"
                          />
                        </td>
                        <td className="hidden px-4 py-3 sm:table-cell">
                          <input
                            type="text"
                            placeholder={t("Example: Careful work, good reasoning…")}
                            value={remarksVal}
                            disabled={locked}
                            onChange={(e) => handleRemarksChange(student.id, e.target.value)}
                            className="w-full p-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-amber-500 bg-white text-xs"
                          />
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {/* Second save button at the foot of the list: no need to scroll back up on a phone. */}
          {(classDetails?.enrollments?.length || 0) > 0 && <div className="flex justify-end border-t border-slate-200 bg-slate-50 p-3">
            <button onClick={handleSaveGrades} disabled={!currentSubject || locked}
              className="disabled:opacity-50 inline-flex items-center gap-1.5 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-sm font-bold shadow-md transition">
              <Save className="w-4 h-4" /><span>{t("Save Grades")}</span>
            </button>
          </div>}
        </div>
      )}

      {/* Tab 2: Bulletins Trimestriels */}
      {!arabicId && activeTab === 'report_cards' && (
        <div className="space-y-4">
          <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <h3 className="font-bold text-sm text-slate-800">
                {t("Class report cards:")}{classDetails?.name} ({selectedTerm})
              </h3>
              <p className="text-[11px] text-slate-500">
                {t("Automatically calculate ranks, class averages, and official comments")}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {bulkProgress && <span className="text-[11px] text-slate-500">{bulkProgress}</span>}
            <button onClick={() => void handleBulk('print')} disabled={!!bulkBusy || !classReportCards.length}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-md transition disabled:opacity-50">
              <Printer className="w-3.5 h-3.5" /><span>{bulkBusy === 'print' ? t('Préparation…') : t('Imprimer tous les bulletins')}</span>
            </button>
            <button onClick={() => void handleBulk('pdf')} disabled={!!bulkBusy || !classReportCards.length}
              className="inline-flex items-center gap-1.5 px-4 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold transition disabled:opacity-50">
              <FileText className="w-3.5 h-3.5" /><span>{bulkBusy === 'pdf' ? t('Préparation…') : t('Tous les bulletins en PDF')}</span>
            </button>
            <button
              onClick={handleGenerateClassBulletins}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t("Generate / Recalculate Report Cards")}</span>
            </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold uppercase tracking-wider">
                <tr>
                  <th className="px-5 py-3">{t("Rang")}</th>
                  <th className="px-4 py-3">{t("Student")}</th>
                  <th className="px-4 py-3">{t("Overall Average")}</th>
                  <th className="px-4 py-3">{t("Class Average")}</th>
                  <th className="px-4 py-3">{t("Official Comment")}</th>
                  <th className="px-5 py-3 text-right">{t("Actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {classReportCards.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="text-center py-8 text-slate-400">
                      {t("No report cards for this class and term. Select Generate / Recalculate.")}</td>
                  </tr>
                ) : (
                  classReportCards.map((rc) => (
                    <tr key={rc.id} className="hover:bg-slate-50/80 transition">
                      <td className="px-5 py-3">
                        <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full font-bold text-xs ${
                          rc.rank === 1 ? 'bg-amber-100 text-amber-800 ring-2 ring-amber-400' :
                          rc.rank === 2 ? 'bg-slate-200 text-slate-800' :
                          rc.rank === 3 ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-600'
                        }`}>
                          {rc.rank || '-'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-800">
                        {rc.student?.firstName} {rc.student?.lastName}
                      </td>
                      <td className="px-4 py-3 font-bold text-sm text-amber-700">
                        {fmt(rc.overallAverage)} / 10
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {rc.classAverage ? `${fmt(rc.classAverage)} / 10` : '-'}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-700">
                        {rc.appreciation}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <button
                          onClick={() => handleViewBulletin(rc.studentId)}
                          className="inline-flex items-center space-x-1 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-semibold transition"
                        >
                          <FileText className="w-3.5 h-3.5 text-amber-400" />
                          <span>{t("View Report Card")}</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Bulletin Scolaire Imprimable */}
      {showReportCardModal && selectedReportCard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[92vh] overflow-y-auto">
            {/* Header / Printable Document */}
            <div id="school-report-card" className="p-8 space-y-6">
              {/* Republic & School Header */}
              <SchoolHeader title={t('BULLETIN DE NOTES')} year={selectedReportCard.academicYear?.name || '2026/2027'} />

              {/* Student Details Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{t("Student :")}</span>
                  <span className="font-bold text-slate-800">
                    {selectedReportCard.student?.firstName} {selectedReportCard.student?.lastName}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{t("Matricule :")}</span>
                  <span className="font-mono text-amber-700 font-bold">{selectedReportCard.student?.matricule}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{t("Class:")}</span>
                  <span className="font-bold text-slate-800">{selectedReportCard.classroom?.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block">{t("Class teacher:")}</span>
                  <span className="font-medium text-slate-700">
                    {selectedReportCard.classroom?.teacher?.firstName ? `${selectedReportCard.classroom.teacher.firstName} ${selectedReportCard.classroom.teacher.lastName}` : '—'}
                  </span>
                </div>
              </div>

              {/* Grades Table: compositions only */}
              <div className="border border-slate-200 rounded-xl overflow-x-auto text-xs">
                <table className="w-full min-w-[480px] text-left">
                  <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold uppercase text-[11px]">
                    <tr>
                      <th className="px-4 py-2.5">{t("Subject")}</th>
                      <th className="px-3 py-2.5 text-center">{t("Note")}</th>
                      <th className="px-3 py-2.5 text-center">{t("Barème")}</th>
                      <th className="px-4 py-2.5">{t("Appreciation")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(selectedReportCard.subjectBreakdown || []).map((sub: any, i: number, all: any[]) => (
                      <React.Fragment key={i}>
                        {sub.domain && sub.domain !== all[i - 1]?.domain && <tr className="bg-slate-50"><td colSpan={4} className="px-4 py-1.5 text-[11px] font-bold uppercase text-slate-500">{sub.domain}</td></tr>}
                        <tr className="hover:bg-slate-50">
                          <td className={`px-4 py-2.5 font-semibold text-slate-800 ${sub.domain ? 'pl-7' : ''}`}>{sub.subjectName}{Number(sub.coefficient) !== 1 && <span className="ml-1 text-[10px] font-normal text-slate-500">({t("Coeff")} {fmt(sub.coefficient)})</span>}</td>
                          <td className="px-3 py-2.5 text-center font-bold text-amber-700">{fmt(sub.score)}</td>
                          <td className="px-3 py-2.5 text-center font-mono">{fmt(sub.maxScore)}</td>
                          <td className="px-4 py-2.5 text-slate-600 italic text-[11px]">{t(sub.appreciation)}</td>
                        </tr>
                      </React.Fragment>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-100 font-bold text-slate-800 border-t border-slate-200">
                    <tr>
                      <td className="px-4 py-2.5 uppercase">{t("Total")}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{fmt(selectedReportCard.totalScore)}</td>
                      <td className="px-3 py-2.5 text-center font-mono">{fmt(selectedReportCard.totalMaxScore)}</td>
                      <td className="px-4 py-2.5">{fmt(selectedReportCard.totalScore)} / {fmt(selectedReportCard.totalMaxScore)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                <p className="text-base font-black text-amber-900">{t("Moyenne : {0} / 10", [fmt(selectedReportCard.overallAverage)])}</p>
                <p className="text-sm font-semibold text-amber-800">{t(selectedReportCard.appreciation || '')}</p>
              </div>

              {selectedReportCard.otherEvaluations?.length > 0 && <div className="rounded-xl border border-slate-200 p-3 text-xs">
                <p className="font-bold text-slate-700">{t("Exercices, devoirs et interrogations")} <span className="font-normal italic text-slate-500">— {t("ne comptent pas dans la moyenne")}</span></p>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2">
                  {selectedReportCard.otherEvaluations.map((item: any, i: number) => <li key={i} className="flex justify-between gap-2 rounded bg-slate-50 px-2 py-1"><span>{item.subjectName} · {examTypeLabel(item.examType)}</span><b>{fmt(item.score)} / {fmt(item.maxScore)}</b></li>)}
                </ul>
              </div>}

              {quranSheet?.entries?.length > 0 && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                <p className="font-bold">Mémorisation du Coran</p>
                <p className="mt-1">{quranSheet.summary.memorized} sourate(s) mémorisée(s) · {quranSheet.summary.ayahsMemorized} versets · Juz’ Amma {quranSheet.summary.juzAmma}/{quranSheet.summary.juzAmmaTotal} · {quranSheet.summary.learning} en cours · {quranSheet.summary.review} à revoir</p>
              </div>}

              {/* Statistics & Ranking */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs text-center">
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{t("Student Rank")}</span>
                  <span className="text-xl font-black text-amber-700">
                    {selectedReportCard.rank ? `${selectedReportCard.rank}e` : '-'}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{t("Class Average")}</span>
                  <span className="text-base font-bold text-slate-700">{selectedReportCard.classAverage != null ? `${fmt(selectedReportCard.classAverage)} / 10` : '-'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{t("Plus Forte Moyenne")}</span>
                  <span className="text-base font-bold text-amber-600">{selectedReportCard.maxAverage != null ? `${fmt(selectedReportCard.maxAverage)} / 10` : '-'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-bold block">{t("Plus Faible Moyenne")}</span>
                  <span className="text-base font-bold text-rose-500">{selectedReportCard.minAverage != null ? `${fmt(selectedReportCard.minAverage)} / 10` : '-'}</span>
                </div>
              </div>

              {/* Remarks and Signatures */}
              <div className="pt-4 grid grid-cols-3 gap-4 text-xs border-t border-slate-200">
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700 mb-10">{t("Visa de l'Enseignant")}</p>
                  <p className="text-[10px] text-slate-300">{t("Signature")}</p>
                </div>
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700">{t("Principal’s Approval")}</p>
                  {reportMarks?.stamp || reportMarks?.signature ? <div className="relative mx-auto mt-1 h-24 w-40">
                    {reportMarks.stamp && <img src={reportMarks.stamp} alt="" className="absolute left-1 top-0 h-24 w-24 object-contain opacity-90" />}
                    {reportMarks.signature && <img src={reportMarks.signature} alt="" className="absolute bottom-0 right-0 h-16 w-24 object-contain" />}
                  </div> : <p className="mt-10 text-[10px] text-slate-300">{t("Cachet & Signature")}</p>}
                </div>
                <div className="text-center p-3 border border-slate-200 rounded-xl">
                  <p className="font-bold text-slate-700 mb-10">{t("Parent’s Signature")}</p>
                  <p className="text-[10px] text-slate-300">{t("Vu et pris connaissance")}</p>
                </div>
              </div>
            </div>

            {/* Modal Controls */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex justify-end space-x-3">
              <button
                type="button"
                onClick={() => setShowReportCardModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs hover:bg-white"
              >
                {t("Close")}</button>
              <button
                type="button"
                onClick={() => void printSchoolDocumentLater(t("Print Report Card"), async () => reportCardHtml(selectedReportCard, quranSheet, await schoolMarks()), selectedReportCard.academicYear?.name || '2026/2027', REPORT_CSS)}
                className="inline-flex items-center space-x-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t("Print Report Card")}</span>
              </button>
              <button
                type="button"
                onClick={() => void schoolMarks().then(marks => downloadSchoolDocument(t("BULLETIN DE NOTES"), reportCardHtml(selectedReportCard, quranSheet, marks), reportFileName(selectedReportCard), selectedReportCard.academicYear?.name || '2026/2027', REPORT_CSS)).catch(() => window.alert(t("Le PDF n’a pas pu être créé.")))}
                className="inline-flex items-center space-x-1.5 px-4 py-2 border border-amber-300 bg-white text-amber-800 rounded-lg text-xs font-semibold"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t("Télécharger le PDF")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
