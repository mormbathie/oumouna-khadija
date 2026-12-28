import { RefundsPage } from './pages/RefundsPage';
import { RegistrationReportPage } from './pages/RegistrationReportPage';
import { DirectorReportsPage } from './pages/DirectorReportsPage';
import { CertificatesPage } from './pages/CertificatesPage';
import { ApeParentsPage } from './pages/ApeParentsPage';
import { CertificateVerificationPage } from './pages/CertificateVerificationPage';
import { TeacherBadgePage } from './pages/TeacherBadgePage';
import { ParentPortalPage } from './pages/ParentPortalPage';
import { AcademicTransitionPage } from './pages/AcademicTransitionPage';
import { FinanceControlPage } from './pages/FinanceControlPage';
import { ActivityPaymentsPage } from './pages/ActivityPaymentsPage';
import { SchoolInformationPage } from './pages/SchoolInformationPage';
import { t } from "./i18n/index";
import React, { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { AppLock } from './auth/AppLock';
import { FeaturesProvider, useFeatures } from './auth/FeaturesContext';
import { FeaturesPage } from './pages/FeaturesPage';
import { ClassListsPage } from './pages/ClassListsPage';
import { TimetablePage } from './pages/TimetablePage';
import { ArabicClassesPage } from './pages/ArabicClassesPage';
import { PlanetePage } from './pages/PlanetePage';
import { MonthlyReportPage } from './pages/MonthlyReportPage';
import { SalariesPage } from './pages/SalariesPage';
import { CashbookPage } from './pages/CashbookPage';
import { ApePage } from './pages/ApePage';
import { RequestsPage } from './pages/RequestsPage';
import { MessagesPage } from './pages/MessagesPage';
import { PreschoolPage } from './pages/PreschoolPage';
import { Layout } from './components/Layout';
import { HomeRoute } from './pages/HomePage';
import { ApeHistoryPage, PaymentHistoryPage } from './pages/PaymentHistoryPage';
import { StudentsPage } from './pages/StudentsPage';
import { ParentsPage } from './pages/ParentsPage';
import { FinancesPage } from './pages/FinancesPage';
import { GradesPage } from './pages/GradesPage';
import { AttendancePage } from './pages/AttendancePage';
import { ClassesPage } from './pages/ClassesPage';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';
import { PasswordPage } from './pages/PasswordPage';
import { ProfilePage } from './pages/ProfilePage';
import { StaffAttendancePage } from './pages/StaffAttendancePage';
import { DataTransferPage } from './pages/DataTransferPage';
import { BackupsPage } from './pages/BackupsPage';
import { ReceiptVerificationPage } from './pages/ReceiptVerificationPage';
import { FeeSettingsPage } from './pages/FeeSettingsPage';
import { QuranCirclesPage } from './pages/QuranCirclesPage';
import { QuranMemorizationPage } from './pages/QuranMemorizationPage';
import { IslamicLifePage } from './pages/IslamicLifePage';
import { NotificationsPage } from './pages/NotificationsPage';
import { BoardingPage } from './pages/BoardingPage';

const QuranPage = lazy(() => import('./pages/QuranPage').then((module) => ({ default: module.QuranPage })));
const AttendanceScanPage = lazy(() => import('./pages/AttendanceScanPage').then((module) => ({ default: module.AttendanceScanPage })));

const RequireAuth: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authenticated, initializing, user } = useAuth();
  const location = useLocation();
  if (initializing) return <div className="grid min-h-screen place-items-center text-slate-500">{t("Checking your session…")}</div>;
  // A temporary password (parent access, administrator reset) must be replaced before anything else.
  if (authenticated && user?.mustChangePassword && location.pathname !== '/password') return <Navigate to="/password" replace />;
  // Phone number, unlock code and lock screen come right after the temporary password.
  if (authenticated && location.pathname !== '/password') return <AppLock>{children}</AppLock>;
  return authenticated ? <>{children}</> : <Navigate to="/login" replace state={location.pathname === '/teacher-badge' ? { returnTo: location.pathname + location.hash } : undefined} />;
};

const RequireRoles: React.FC<{ roles: string[]; children: React.ReactNode }> = ({ roles, children }) => {
  const { hasRole } = useAuth();
  if (hasRole(roles)) return <>{children}</>;
  // Not allowed here: back to the home page ("/" sends a computer to the role's former landing page).
  return <Navigate to="/" replace />;
};

// Shown when the administrator switched the module off (direct link, bookmark).
const RequireFeature: React.FC<{ feature: string; children: React.ReactNode }> = ({ feature, children }) => {
  const { isEnabled } = useFeatures();
  if (isEnabled(feature)) return <>{children}</>;
  return <div className="mx-auto mt-16 max-w-md rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-sm"><h2 className="text-lg font-bold text-stone-900">Module désactivé</h2><p className="mt-2 text-sm text-stone-500">Cette fonctionnalité a été désactivée par l’administrateur. Les données sont conservées et réapparaîtront dès sa réactivation.</p></div>;
};

// Unknown address: back to "/", which sends each role to its home (phone) or former landing page (computer).
const HomeByRole: React.FC = () => <Navigate to="/" replace />;

export const App: React.FC = () => (
  <AuthProvider>
    <FeaturesProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/verifier/:code" element={<ReceiptVerificationPage />} />
        <Route path="/verifier-certificat/:code" element={<CertificateVerificationPage />} />
        <Route path="/" element={<RequireAuth><Layout /></RequireAuth>}>
          <Route index element={<HomeRoute />} />
          <Route path="students" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'PARENT']}><StudentsPage /></RequireRoles>} />
          <Route path="planete" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR']}><PlanetePage /></RequireRoles>} />
          <Route path="monthly-report" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><MonthlyReportPage /></RequireRoles>} />
          <Route path="salaries" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><SalariesPage /></RequireRoles>} />
          <Route path="arabic-classes" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ']}><ArabicClassesPage /></RequireRoles>} />
          <Route path="timetable" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE', 'ENSEIGNANT', 'OUSTAZ']}><TimetablePage /></RequireRoles>} />
          <Route path="class-lists" element={<RequireFeature feature="classLists"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT']}><ClassListsPage /></RequireRoles></RequireFeature>} />
          <Route path="quran-memorization" element={<RequireFeature feature="quranMemorization"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ']}><QuranMemorizationPage /></RequireRoles></RequireFeature>} />
          <Route path="quran" element={<RequireFeature feature="quranReader"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT']}><Suspense fallback={<div className="p-8 text-sm text-slate-500">Chargement du Coran…</div>}><QuranPage /></Suspense></RequireRoles></RequireFeature>} />
          <Route path="islamic-life" element={<RequireFeature feature="islamicLife"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT']}><IslamicLifePage /></RequireRoles></RequireFeature>} />
          <Route path="quran-circles" element={<RequireFeature feature="quranCircles"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'OUSTAZ']}><QuranCirclesPage /></RequireRoles></RequireFeature>} />
          <Route path="notifications" element={<RequireFeature feature="whatsapp"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><NotificationsPage /></RequireRoles></RequireFeature>} />
          <Route path="boarding" element={<RequireFeature feature="boarding"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'SURVEILLANT_INTERNAT']}><BoardingPage /></RequireRoles></RequireFeature>} />
          <Route path="parent-portal" element={<RequireFeature feature="parentPortal"><RequireRoles roles={['PARENT']}><ParentPortalPage /></RequireRoles></RequireFeature>} />
          <Route path="academic-transition" element={<RequireRoles roles={['ADMIN','DIRECTEUR']}><AcademicTransitionPage /></RequireRoles>} />
          <Route path="parents" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><ParentsPage /></RequireRoles>} />
          <Route path="kimono" element={<RequireFeature feature="activities"><RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="KIMONO" /></RequireRoles></RequireFeature>} />
          <Route path="karate" element={<RequireFeature feature="activities"><RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><ActivityPaymentsPage category="KARATE" /></RequireRoles></RequireFeature>} />
          <Route path="preschool" element={<RequireFeature feature="preschool"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE']}><PreschoolPage /></RequireRoles></RequireFeature>} />
          <Route path="messages" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT']}><MessagesPage /></RequireRoles>} />
          <Route path="requests" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT', 'CONTROLEUR_PRESENCE', 'SURVEILLANT_INTERNAT', 'OUSTAZ', 'ASSOCIATION_PARENTS', 'PARENT']}><RequestsPage /></RequireRoles>} />
          <Route path="ape" element={<RequireFeature feature="ape"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ASSOCIATION_PARENTS']}><ApePage /></RequireRoles></RequireFeature>} />
          <Route path="ape/history" element={<RequireFeature feature="ape"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ASSOCIATION_PARENTS']}><ApeHistoryPage /></RequireRoles></RequireFeature>} />
          <Route path="ape/parents" element={<RequireFeature feature="ape"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ASSOCIATION_PARENTS']}><ApeParentsPage /></RequireRoles></RequireFeature>} />
          <Route path="cashbook" element={<RequireFeature feature="cashbook"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><CashbookPage /></RequireRoles></RequireFeature>} />
          <Route path="refunds" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><RefundsPage /></RequireRoles>} />
          <Route path="finance-control" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><FinanceControlPage /></RequireRoles>} />
          <Route path="certificates" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><CertificatesPage /></RequireRoles>} />
          <Route path="reports" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><DirectorReportsPage /></RequireRoles>} />
          <Route path="registration-report" element={<RequireRoles roles={['ADMIN','DIRECTEUR','COMPTABLE']}><RegistrationReportPage /></RequireRoles>} />
          <Route path="teacher-badge" element={<RequireFeature feature="staffAttendance"><RequireRoles roles={['ENSEIGNANT', 'OUSTAZ']}><TeacherBadgePage /></RequireRoles></RequireFeature>} />
          <Route path="payments-history" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><PaymentHistoryPage /></RequireRoles>} />
          <Route path="finances" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE']}><FinancesPage /></RequireRoles>} />
          <Route path="grades" element={<RequireFeature feature="grades"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT', 'OUSTAZ']}><GradesPage /></RequireRoles></RequireFeature>} />
          <Route path="attendance" element={<RequireFeature feature="attendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'ENSEIGNANT']}><AttendancePage /></RequireRoles></RequireFeature>} />
          <Route path="attendance/scan" element={<RequireFeature feature="attendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE']}><Suspense fallback={<div className="p-8 text-sm text-slate-500">{t("Chargement du scanner…")}</div>}><AttendanceScanPage /></Suspense></RequireRoles></RequireFeature>} />
          <Route path="classes" element={<RequireRoles roles={['ADMIN', 'DIRECTEUR', 'COMPTABLE', 'ENSEIGNANT']}><ClassesPage /></RequireRoles>} />
          <Route path="users" element={<RequireRoles roles={['ADMIN']}><UsersPage /></RequireRoles>} />
          <Route path="features" element={<RequireRoles roles={['ADMIN']}><FeaturesPage /></RequireRoles>} />
          <Route path="fee-settings" element={<RequireRoles roles={['ADMIN']}><FeeSettingsPage /></RequireRoles>} />
          <Route path="school-information" element={<SchoolInformationPage />} />
          <Route path="password" element={<PasswordPage />} />
          <Route path="profile" element={<ProfilePage />} />
          <Route path="staff-attendance" element={<RequireFeature feature="staffAttendance"><RequireRoles roles={['ADMIN', 'DIRECTEUR', 'CONTROLEUR_PRESENCE']}><StaffAttendancePage /></RequireRoles></RequireFeature>} />
          <Route path="data-transfer" element={<RequireFeature feature="dataTransfer"><RequireRoles roles={['ADMIN']}><DataTransferPage /></RequireRoles></RequireFeature>} />
          <Route path="backups" element={<RequireRoles roles={['ADMIN']}><BackupsPage /></RequireRoles>} />
        </Route>
        <Route path="*" element={<HomeByRole />} />
      </Routes>
    </BrowserRouter>
    </FeaturesProvider>
  </AuthProvider>
);

export default App;
