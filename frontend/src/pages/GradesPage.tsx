import { arabicAppreciation, classReportCardsFileName, downloadReportCardsPdf, printReportCards, rankLabel, reportCardFileName } from '../utils/reportCard';
import { schoolMarks } from '../utils/schoolMarks';
import type { ReceiptStamp } from '../services/api';
import { useFeatures } from '../auth/FeaturesContext';
import { SchoolHeader } from '../components/SchoolHeader';
import { t, locale } from "../i18n/index";
import React, { useEffect, useState } from 'react';
import { useAuth } from '../auth/AuthContext';
import {
  Printer,
  Save,
  Sparkles,
  FileText,
  Lock,
  LockOpen,
  Download
} from 'lucide-react';
import api, { gradesApi, classesApi, quranMemorizationApi } from '../services/api';
import { EXAM_KINDS, examTypeLabel } from '../utils/grading';

const fmt = (value: unknown) => Number(value ?? 0).toLocaleString(locale(), { maximumFractionDigits: 2 });

const ARABIC_EXAMS: Record<string, string> = { COMPOSITION: 'امتحان', DEVOIR: 'فرض', EXERCICE: 'تمرين', INTERROGATION: 'استجواب' };
const arabicExam = (examType: string) => { const [kind, number] = String(examType || '').split('_'); return `${ARABIC_EXAMS[kind] || kind} ${number || ''}`.trim(); };

const errorText = (err: any) => {
  const message = err?.response?.data?.message || err?.message;
  return Array.isArray(message) ? message.join(' ') : message;
};

export const GradesPage: React.FC = () => {
  const [classes, setClasses] = useState<any[]>([]);
  const [subjects, setSubjects] = useState<any[]>([]);
  const [selectedClass, setSelectedClass] = useState<string>('');
  // An Arabic class (CI arabe…) is marked exactly like a French class: same screen, its own marks and report cards.
  const [arabicClasses, setArabicClasses] = useState<{ id: string; name: string; pupils: number; teacherName?: string | null }[]>([]);
  const [arabicId, setArabicId] = useState('');
  const [arabicSubjects, setArabicSubjects] = useState<any[]>([]);
  const arabicPath = (path = '') => `/arabic-classes/${arabicId}${path}`;
  const classKey = arabicId || selectedClass;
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
    if (!classKey || !selectedTerm) { setLock(null); return; }
    let active = true;
    const request = arabicId ? api.get(arabicPath('/lock'), { params: { term: selectedTerm } }).then(r => r.data) : gradesApi.lockState({ classroomId: selectedClass, term: selectedTerm });
    request.then(value => { if (active) setLock(value); }).catch(() => { if (active) setLock(null); });
    return () => { active = false; };
  }, [selectedClass, arabicId, selectedTerm]);
  const locked = Boolean(lock?.locked);
  const toggleLock = async () => {
    if (!classKey || lockBusy) return;
    const next = !locked;
    if (!window.confirm(t(next ? 'Verrouiller les notes de cette classe pour ce trimestre ? Plus personne ne pourra les modifier avant le déverrouillage. Les bulletins restent possibles.' : 'Déverrouiller les notes de cette classe pour ce trimestre ? Les enseignants pourront de nouveau les modifier.'))) return;
    setLockBusy(true);
    try { setLock(arabicId ? (await api.post(arabicPath('/lock'), { term: selectedTerm, locked: next })).data : await gradesApi.setLock({ classroomId: selectedClass, term: selectedTerm, locked: next })); }
    catch (error: any) { alert(error.response?.data?.message || error.message); }
    finally { setLockBusy(false); }
  };

  // Arabic classes (CI arabe…) are chosen in the same list.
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

  useEffect(() => {
    if (!arabicId) { setArabicSubjects([]); return; }
    let active = true;
    api.get(`/arabic-classes/${arabicId}/subjects`).then(r => { if (active) setArabicSubjects(r.data); }).catch(() => { if (active) setArabicSubjects([]); });
    return () => { active = false; };
  }, [arabicId]);
  const currentClass = classes.find((c) => c.id === selectedClass);
  const classLevel = String(currentClass?.level || '').trim().toUpperCase();
  // Arabic subjects are marked in the Arabic classes, French subjects in the French classes.
  const levelSubjects = arabicId ? arabicSubjects : subjects.filter((s) => s.track !== 'AR' && (!s.level || String(s.level).trim().toUpperCase() === classLevel));
  const currentSubject = levelSubjects.find((s) => s.id === selectedSubject);
  const scale = Number(currentSubject?.maxScore ?? 20);

  // Only the subjects of the class level (or of every level).
  useEffect(() => {
    if (!classKey) return;
    if (!levelSubjects.some((s) => s.id === selectedSubject)) setSelectedSubject(levelSubjects[0]?.id || '');
  }, [selectedClass, arabicId, subjects, arabicSubjects, classes]);

  const loadClassData = async () => {
    if (!classKey) return;
    try {
      setLoading(true);
      // An Arabic class's pupils are shown as the enrolments of a French class (same table).
      const details = arabicId
        ? await api.get(arabicPath()).then(r => ({ ...r.data, enrollments: r.data.students.map((student: any) => ({ studentId: student.id, student })) }))
        : await classesApi.getOne(selectedClass);
      setClassDetails(details);

      // Grades already entered for this class, subject, term and evaluation
      if (selectedSubject && currentSubject) {
        const [existingGrades, entered] = arabicId
          ? await api.get(arabicPath('/marks'), { params: { subjectId: selectedSubject, term: selectedTerm, examType } }).then(r => [r.data.marks, r.data.evaluations])
          : await Promise.all([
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
        const rcs = arabicId
          ? (await api.get(arabicPath('/report-cards'), { params: { term: selectedTerm } })).data.map((card: any) => ({ ...card, track: 'AR' }))
          : await gradesApi.getClassReportCards({ classroomId: selectedClass, term: selectedTerm });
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
  }, [selectedClass, arabicId, selectedSubject, selectedTerm, examType, subjects.length, arabicSubjects]);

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
    if (!classKey || !selectedSubject) return;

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

      const body = { subjectId: selectedSubject, term: selectedTerm, examType, grades: gradesArray };
      const res = arabicId ? (await api.post(arabicPath('/marks'), body)).data : await gradesApi.recordBatch({ classroomId: selectedClass, ...body });

      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Erreur d'enregistrement: {0}", [errorText(err)]));
    }
  };

  const handleGenerateClassBulletins = async () => {
    try {
      setLoading(true);
      const res = arabicId
        ? (await api.post(arabicPath('/report-cards'), { term: selectedTerm })).data
        : await gradesApi.generateClassReportCards({ classroomId: selectedClass, term: selectedTerm });
      alert(res.message);
      loadClassData();
    } catch (err: any) {
      alert(t("Error: {0}", [errorText(err)]));
    } finally {
      setLoading(false);
    }
  };

  const { isEnabled } = useFeatures();

  // One pupil's report card (French or Arabic), with the Quran memorisation on a French one.
  const cardDetails = async (studentId: string) => {
    if (arabicId) return { ...(await api.get(arabicPath(`/report-cards/${studentId}`), { params: { term: selectedTerm } })).data, track: 'AR' };
    const card = await gradesApi.getReportCardDetails({ studentId, classroomId: selectedClass, term: selectedTerm });
    const quranSheet = isEnabled('quranMemorization') ? await quranMemorizationApi.student(studentId).catch(() => null) : null;
    return { ...card, quranSheet };
  };

  // Whole class at once: every pupil's report card, in alphabetical order, one A4 page each, with the stamp and signature.
  const [bulkBusy, setBulkBusy] = useState<'' | 'print' | 'pdf'>('');
  const [bulkProgress, setBulkProgress] = useState('');
  const classCards = async () => {
    const pupils = [...classReportCards].sort((a, b) => `${a.student?.lastName} ${a.student?.firstName}`.localeCompare(`${b.student?.lastName} ${b.student?.firstName}`, 'fr'));
    const cards: any[] = new Array(pupils.length);
    let done = 0, next = 0;
    // A few at a time: a class of 40 is ready in seconds without loading the server.
    const worker = async () => {
      while (next < pupils.length) {
        const index = next++;
        cards[index] = await cardDetails(pupils[index].studentId);
        setBulkProgress(t('{0} / {1} bulletins', [++done, pupils.length]));
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, pupils.length) }, worker));
    return cards;
  };
  const handleBulk = async (action: 'print' | 'pdf') => {
    if (bulkBusy || !classReportCards.length) return;
    setBulkBusy(action); setBulkProgress('');
    try {
      if (action === 'print') await printReportCards(classCards);
      else await downloadReportCardsPdf(await classCards(), classReportCardsFileName(classDetails?.name || '', selectedTerm));
    } catch (err: any) {
      alert(t('Téléchargement impossible : {0}', [err?.response?.data?.message || err?.message || '']));
    } finally { setBulkBusy(''); setBulkProgress(''); }
  };

  const handleViewBulletin = async (studentId: string) => {
    try {
      setLoading(true);
      setSelectedReportCard(await cardDetails(studentId));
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
            {t("Bulletins Trimestriels (")}{classReportCards.length})
          </button>
        </div>
      </div>

      {/* Selectors Bar */}
      <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-xs grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 text-xs">
        <div>
          {/* French classes or Arabic classes (CI arabe…): Arabic subjects are marked in the pupil's Arabic class. */}
          {arabicClasses.length > 0 && (
            <div className="mb-2 inline-flex rounded-lg bg-slate-100 p-0.5 font-semibold">
              {(['FR', 'AR'] as const).map((value) => (
                <button key={value} type="button" disabled={value === 'FR' && classes.length === 0}
                  onClick={() => { if (value === 'AR' && !arabicId) setArabicId(arabicClasses[0].id); if (value === 'FR') setArabicId(''); }}
                  className={`rounded-md px-3 py-1 disabled:opacity-40 ${(arabicId ? 'AR' : 'FR') === value ? 'bg-white text-amber-800 shadow-xs' : 'text-slate-600'}`}>
                  {value === 'FR' ? t('Français') : t('Arabe')}
                </button>
              ))}
            </div>
          )}
          <label className="font-semibold text-slate-600 block mb-1">{t("Class:")}</label>
          <select
            value={arabicId || selectedClass}
            onChange={(e) => (arabicId ? setArabicId(e.target.value) : setSelectedClass(e.target.value))}
            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
          >
            {(arabicId ? arabicClasses : classes).length === 0 && <option value="">{t('Aucune classe ne vous est affectée')}</option>}
            {(arabicId ? arabicClasses : classes).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>

        <div>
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
        </div>

        {activeTab === 'entry' && (
          <>
            <div>
              <label className="font-semibold text-slate-600 block mb-1">{t("Subject :")}</label>
              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
              >
                {levelSubjects.length === 0 && <option value="">{t(arabicId ? "Aucune matière d’arabe pour ce niveau" : "Aucune matière pour ce niveau")}</option>}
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
                  className="w-24 bg-slate-50 border border-slate-200 rounded-lg p-2 font-medium focus:ring-2 focus:ring-amber-500"
                >
                  {Array.from({ length: 12 }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>N° {n}</option>)}
                </select>
              </div>
              <p className="mt-1 text-[10px] text-slate-500">{examKind === 'COMPOSITION' ? t("Compte dans la moyenne du bulletin.") : t("Ne compte pas dans la moyenne (seules les compositions comptent).")}</p>
            </div>
          </>
        )}
      </div>

      {/* Marks of the class and term: locked (nobody changes them) or open; the direction locks and unlocks. */}
      {classKey && lock && (locked || direction) && (
        <div role="status" className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 text-xs ${locked ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-200 bg-white text-slate-600'}`}>
          <span className="inline-flex items-center gap-2">
            {locked ? <Lock className="h-4 w-4 shrink-0" /> : <LockOpen className="h-4 w-4 shrink-0" />}
            {locked
              ? t('Notes verrouillées pour ce trimestre par {0} le {1} : elles ne peuvent plus être modifiées.', [lock?.lockedByName || '', lock?.lockedAt ? new Date(lock.lockedAt).toLocaleDateString(locale()) : ''])
              : t('Notes ouvertes : les professeurs peuvent encore les saisir et les modifier.')}
          </span>
          {direction && <button type="button" onClick={() => void toggleLock()} disabled={lockBusy}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold disabled:opacity-50 ${locked ? 'border border-amber-400 bg-white text-amber-900' : 'bg-amber-600 text-white'}`}>
            {locked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
            {t(locked ? 'Déverrouiller les notes' : 'Verrouiller les notes du trimestre')}
          </button>}
        </div>
      )}

      {/* The teacher of a group (girls / boys…) of an Arabic class sees and marks that group only. */}
      {arabicId && classDetails?.groupOnly && <p className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2.5 text-xs font-semibold text-sky-900">
        {t('Vous voyez votre groupe :')} {(classDetails.groups || []).map((group: any) => group.name).join(', ')}
      </p>}

      {/* Tab 1: Grade Entry */}
      {activeTab === 'entry' && (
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
      {activeTab === 'report_cards' && (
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
            {direction && <button
              onClick={handleGenerateClassBulletins}
              className="inline-flex items-center space-x-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-md transition"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{t("Generate / Recalculate Report Cards")}</span>
            </button>}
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
                        {rc.exAequo && <span className="ml-1.5 text-[10px] font-semibold text-slate-500">{rc.track === 'AR' ? 'مكرر' : t('ex aequo')}</span>}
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
                        {rc.track === 'AR' ? <span dir="rtl">{arabicAppreciation(rc.appreciation)}</span> : t(rc.appreciation || '')}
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
            <ReportCardView card={selectedReportCard} marks={reportMarks} />

            {/* Modal Controls */}
            <div className="p-4 bg-slate-50 border-t border-slate-200 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowReportCardModal(false)}
                className="px-4 py-2 border border-slate-200 text-slate-600 rounded-lg text-xs hover:bg-white"
              >
                {t("Close")}</button>
              <button
                type="button"
                onClick={() => void printReportCards(async () => [selectedReportCard]).catch(() => window.alert(t('An error occurred.')))}
                className="inline-flex items-center space-x-1.5 px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold shadow-md"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{t("Imprimer")}</span>
              </button>
              <button
                type="button"
                onClick={() => void downloadReportCardsPdf([selectedReportCard], reportCardFileName(selectedReportCard)).catch(() => window.alert(t("Le PDF n’a pas pu être créé.")))}
                className="inline-flex items-center space-x-1.5 px-4 py-2 border border-amber-300 bg-white text-amber-800 rounded-lg text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t("Télécharger en PDF")}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/** The report card on screen (as in As-Sakina); an Arabic one is in Arabic, right to left, its figures 0-9. */
function ReportCardView({ card, marks }: { card: any; marks: ReceiptStamp | null }) {
  const ar = card.track === 'AR';
  const L = (french: string, arabic: string) => (ar ? arabic : french);
  const n = (value: unknown) => Number(value ?? 0).toLocaleString(ar ? 'en-US' : locale(), { maximumFractionDigits: 2 });
  const appreciation = (text: unknown) => (ar ? arabicAppreciation(text) : t(String(text ?? '')));
  const teacher = card.classroom?.teacher?.firstName ? `${card.classroom.teacher.firstName} ${card.classroom.teacher.lastName || ''}` : '—';
  const stat = (value: unknown) => (value != null ? <span dir="ltr">{n(value)}</span> : '-');
  return (
    <div id="school-report-card" className="p-4 sm:p-8 space-y-6" dir={ar ? 'rtl' : undefined} lang={ar ? 'ar' : undefined}>
      {/* The letterhead stays left to right (phone numbers, address), even on an Arabic report card. */}
      <div dir="ltr"><SchoolHeader title={ar ? 'كشف النقاط' : t('BULLETIN DE NOTES')} year={card.academicYear?.name || '2026/2027'} /></div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 text-xs">
        <div><span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Student :"), 'التلميذ :')}</span><span className="font-bold text-slate-800 uppercase">{card.student?.firstName} {card.student?.lastName}</span></div>
        <div><span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Matricule :"), 'رقم التسجيل :')}</span><span dir="ltr" className="font-mono text-amber-700 font-bold">{card.student?.matricule}</span></div>
        <div><span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Class:"), 'القسم :')}</span><span className="font-bold text-slate-800">{card.classroom?.name}</span></div>
        <div><span className="text-[10px] text-slate-400 uppercase font-semibold block">{L(t("Class teacher:"), 'المعلم :')}</span><span className="font-medium text-slate-700">{teacher}</span></div>
      </div>

      <div className="border border-slate-200 rounded-xl overflow-x-auto text-xs">
        <table className="w-full min-w-[480px] text-start">
          <thead className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold uppercase text-[11px]">
            <tr>
              <th className="px-4 py-2.5 text-start">{L(t("Subjects Taught"), 'المادة')}</th>
              <th className="px-3 py-2.5 text-center">{L(t("Note"), 'الدرجة المحصلة')}</th>
              <th className="px-3 py-2.5 text-center">{L(t("Barème"), 'الدرجة الكاملة')}</th>
              <th className="px-4 py-2.5 text-start">{L(t("Appréciation"), 'التقدير')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {(card.subjectBreakdown || []).map((sub: any, i: number, all: any[]) => (
              <React.Fragment key={i}>
                {sub.domain && sub.domain !== all[i - 1]?.domain && <tr className="bg-slate-50"><td colSpan={4} dir="auto" className="px-4 py-1.5 text-start text-[11px] font-bold uppercase text-slate-500">{sub.domain}</td></tr>}
                <tr className="hover:bg-slate-50">
                  <td dir="auto" className="px-4 py-2.5 text-start font-semibold text-slate-800">{sub.subjectName}{sub.subjectNameFr && <span dir="ltr" className="mx-2 text-xs font-normal text-slate-500">{sub.subjectNameFr}</span>}</td>
                  <td dir="ltr" className="px-3 py-2.5 text-center font-bold text-amber-700">{n(sub.score)}</td>
                  <td dir="ltr" className="px-3 py-2.5 text-center font-mono">{n(sub.maxScore)}{Number(sub.coefficient) !== 1 ? ` × ${n(sub.coefficient)}` : ''}</td>
                  <td className="px-4 py-2.5 text-start text-slate-600 italic text-[11px]">{sub.remarks || appreciation(sub.appreciation)}</td>
                </tr>
              </React.Fragment>
            ))}
          </tbody>
          <tfoot className="bg-slate-100 font-bold text-slate-800 border-t border-slate-200">
            <tr>
              <td className="px-4 py-2.5 text-start uppercase">{L(t("OVERALL TOTAL"), 'المجموع العام')}</td>
              <td dir="ltr" className="px-3 py-2.5 text-center font-mono">{n(card.totalScore)}</td>
              <td dir="ltr" className="px-3 py-2.5 text-center">{n(card.totalMaxScore)}</td>
              <td className="px-4 py-2.5 text-start text-amber-700 font-semibold">
                <span className="text-sm text-amber-800 font-black">{ar ? <>المعدل : <span dir="ltr">{n(card.overallAverage)} / 10</span></> : t("Moyenne : {0} / 10", [n(card.overallAverage)])}</span> · {appreciation(card.appreciation)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      {card.otherEvaluations?.length > 0 && (
        <div className="rounded-xl border border-slate-200 p-3 text-xs">
          <p className="mb-2 font-semibold text-slate-700">{L(t("Exercices, devoirs et interrogations du trimestre (ne comptent pas dans la moyenne)"), 'التمارين والفروض والاستجوابات (لا تحتسب في المعدل)')}</p>
          <div className="flex flex-wrap gap-1.5">
            {card.otherEvaluations.map((a: any, i: number) => (
              <span key={i} className="rounded-lg bg-slate-50 px-2 py-1 text-slate-600">{a.subjectName}{a.subjectNameFr ? ` (${a.subjectNameFr})` : ''} · {ar ? arabicExam(a.examType) : examTypeLabel(a.examType)} : <b dir="ltr">{n(a.score)}/{n(a.maxScore)}</b></span>
            ))}
          </div>
        </div>
      )}

      {!ar && card.quranSheet?.entries?.length > 0 && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
        <p className="font-bold">Mémorisation du Coran</p>
        <p className="mt-1">{card.quranSheet.summary.memorized} sourate(s) mémorisée(s) · {card.quranSheet.summary.ayahsMemorized} versets · Juz’ Amma {card.quranSheet.summary.juzAmma}/{card.quranSheet.summary.juzAmmaTotal} · {card.quranSheet.summary.learning} en cours · {card.quranSheet.summary.review} à revoir</p>
      </div>}

      {/* The rank is printed only up to the rank chosen by the direction (1st to 5th by default). */}
      <div className={`grid grid-cols-2 ${card.rankShown === false ? 'sm:grid-cols-3' : 'sm:grid-cols-4'} gap-3 bg-slate-50 p-4 rounded-xl border border-slate-200 text-xs text-center`}>
        {card.rankShown !== false && <div><span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Student Rank"), 'الرتبة')}</span><span className="text-xl font-black text-amber-700">{rankLabel(card)}</span></div>}
        <div><span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Class Average"), 'معدل القسم')}</span><span className="text-base font-bold text-slate-700">{stat(card.classAverage)}</span></div>
        <div><span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Plus Forte Moyenne"), 'أعلى معدل')}</span><span className="text-base font-bold text-amber-600">{stat(card.maxAverage)}</span></div>
        <div><span className="text-[10px] text-slate-400 uppercase font-bold block">{L(t("Plus Faible Moyenne"), 'أدنى معدل')}</span><span className="text-base font-bold text-rose-500">{stat(card.minAverage)}</span></div>
      </div>

      <div className="pt-4 grid grid-cols-3 gap-2 sm:gap-4 text-xs border-t border-slate-200">
        <div className="text-center p-3 border border-slate-200 rounded-xl">
          <p className="font-bold text-slate-700 mb-10">{L(t("Visa de l'Enseignant"), 'توقيع المعلم')}</p>
          <p className="text-[10px] text-slate-300">{L(t("Signature"), 'التوقيع')}</p>
        </div>
        <div className="text-center p-3 border border-slate-200 rounded-xl">
          <p className="font-bold text-slate-700">{L(t("Principal’s Approval"), 'تأشيرة المدير')}</p>
          {marks?.stamp || marks?.signature ? <div dir="ltr" className="relative mx-auto mt-1 h-20 w-32 sm:h-24 sm:w-40">
            {marks.stamp && <img src={marks.stamp} alt="" className="absolute left-1 top-0 h-20 w-20 sm:h-24 sm:w-24 object-contain opacity-90" />}
            {marks.signature && <img src={marks.signature} alt="" className="absolute bottom-0 right-0 h-12 w-20 sm:h-16 sm:w-24 object-contain" />}
          </div> : <p className="mt-10 text-[10px] text-slate-300">{L(t("Cachet & Signature"), 'الختم والتوقيع')}</p>}
        </div>
        <div className="text-center p-3 border border-slate-200 rounded-xl">
          <p className="font-bold text-slate-700 mb-10">{L(t("Parent’s Signature"), 'توقيع ولي الأمر')}</p>
          <p className="text-[10px] text-slate-300">{L(t("Vu et pris connaissance"), 'اطلعت عليه')}</p>
        </div>
      </div>
    </div>
  );
}
