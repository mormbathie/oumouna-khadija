import { reportOfflineCopy } from '../utils/offlineData';
import axios, { AxiosError } from 'axios';
import { translateMessage } from '../i18n';
import { refreshAccessToken } from '../auth/session';

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  if (!navigator.onLine && !['get', 'head', 'options'].includes((config.method || 'get').toLowerCase())) {
    return Promise.reject(new AxiosError(translateMessage('Connexion Internet nécessaire. Aucune opération n’a été envoyée au serveur.'), 'ERR_NETWORK', config));
  }
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    const copy = response.headers?.['x-offline-copy'];
    if (copy) reportOfflineCopy(String(copy));
    return response;
  },
  async (error) => {
    if (error.response?.data?.message) {
      const message = error.response.data.message;
      error.response.data.message = Array.isArray(message) ? message.map(translateMessage) : translateMessage(message);
    }
    const original = error.config as typeof error.config & { _retried?: boolean };
    if (error.response?.status === 401 && original && !original._retried) {
      original._retried = true;
      try {
        original.headers.Authorization = `Bearer ${await refreshAccessToken()}`;
        return api(original);
      } catch {
        // Keep the original API error; refreshAccessToken clears only an expired session.
      }
    }
    return Promise.reject(error);
  },
);

// Application lock: unlock code and phone number of the signed-in account.
export type OustazAssignment = { id: string; name: string; username: string | null; circles: string[] };

export const lockApi = {
  status: () => api.get('/auth/lock').then(r => r.data as { hasPin: boolean; needsPhone: boolean }),
  setPin: (pin: string, currentPin?: string) => api.put('/auth/pin', { pin, currentPin }).then(r => r.data),
  resetPin: (password: string, pin: string, totp?: string) => api.post('/auth/pin/reset', { password, pin, totp: totp || undefined }).then(r => r.data),
  verifyPin: (pin: string) => api.post('/auth/pin/verify', { pin }).then(r => r.data as { unlocked: boolean }),
  savePhone: (phone: string) => api.put('/auth/phone', { phone }).then(r => r.data as { phone: string }),
};

// In-app notifications (bell) and the change feed that refreshes the screens every 5 seconds.
export type InboxItem = { id: string; category: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string };
export type LiveSnapshot = { version: string; areas: Record<string, number>; unread: number; messages?: number };
export const inboxApi = {
  changes: () => api.get('/changes').then(r => r.data as LiveSnapshot),
  list: (params: { before?: string; unread?: boolean } = {}) => api.get('/inbox', { params: { before: params.before, unread: params.unread ? 'true' : undefined } }).then(r => r.data as { items: InboxItem[]; unread: number; more: boolean }),
  read: (body: { ids?: string[]; all?: boolean }) => api.post('/inbox/read', body).then(r => r.data as { unread: number }),
  settings: () => api.get('/inbox/settings').then(r => r.data as { categories: { key: string; label: string; enabled: boolean }[] }),
  saveSettings: (muted: string[]) => api.put('/inbox/settings', { muted }).then(r => r.data as { categories: { key: string; label: string; enabled: boolean }[] }),
};

// Requests to the direction (discount, cancellation, expense, leave…).
export type StaffRequest = { id: string; number: string; kind: string; subject: string; message: string; amount: number | null; status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED'; authorId: string; authorName: string; authorRole: string; recipientId: string | null; recipientName: string | null; recipientRole: string | null; decidedByName: string | null; decisionNote: string | null; decidedAt: string | null; createdAt: string; mine?: boolean; toMe?: boolean; canAnswer?: boolean };
export type Contact = { id: string; name: string; roles: string[]; label: string; photo: string | null };
export const requestsApi = {
  list: (status?: string) => api.get('/requests', { params: { status: status || undefined } }).then(r => r.data as { items: StaffRequest[]; pending: number; canDecide: boolean; kinds: Record<string, string> }),
  recipients: () => api.get('/requests/recipients').then(r => r.data as { direction: boolean; accounts: Contact[] }),
  create: (body: { kind: string; subject: string; message: string; amount?: string; recipientId?: string }) => api.post('/requests', body).then(r => r.data as StaffRequest),
  decide: (id: string, decision: 'APPROVED' | 'REJECTED', note: string) => api.post(`/requests/${id}/decision`, { decision, note }).then(r => r.data as StaffRequest),
  cancel: (id: string) => api.post(`/requests/${id}/cancel`).then(r => r.data as StaffRequest),
};

// Messaging: one-to-one, groups and the support (the administrators answer).
export type ChatMember = { userId: string; name: string; roles: string[]; readAt: string | null; photo: string | null };
export type ChatConversation = { id: string; kind: 'DIRECT' | 'GROUP' | 'SUPPORT'; title: string; lastMessageAt: string; members: ChatMember[]; canManage: boolean; unread?: number; last?: { authorId: string; authorName: string; body: string; createdAt: string } | null };
export type ChatMessage = { id: string; authorId: string; authorName: string; body: string; deleted: boolean; createdAt: string; mine: boolean };
export const chatApi = {
  contacts: () => api.get('/chat/contacts').then(r => r.data as Contact[]),
  photo: (userId: string) => api.get(`/chat/photos/${encodeURIComponent(userId)}`, { responseType: 'blob' }).then(r => r.data as Blob),
  list: () => api.get('/chat/conversations').then(r => r.data as { items: ChatConversation[]; supportAgent: boolean }),
  open: (body: { kind: 'DIRECT'; userId: string } | { kind: 'GROUP'; title: string; memberIds: string[] } | { kind: 'SUPPORT' }) => api.post('/chat/conversations', body).then(r => r.data as ChatConversation),
  get: (id: string) => api.get(`/chat/conversations/${id}`).then(r => r.data as ChatConversation),
  messages: (id: string, params: { after?: string; before?: string } = {}) => api.get(`/chat/conversations/${id}/messages`, { params }).then(r => r.data as { items: ChatMessage[]; more: boolean }),
  send: (id: string, body: string) => api.post(`/chat/conversations/${id}/messages`, { body }).then(r => r.data as ChatMessage),
  addMembers: (id: string, memberIds: string[]) => api.post(`/chat/conversations/${id}/members`, { memberIds }).then(r => r.data as ChatConversation),
  leave: (id: string) => api.post(`/chat/conversations/${id}/leave`).then(r => r.data),
  remove: (messageId: string) => api.delete(`/chat/messages/${messageId}`).then(r => r.data),
};

export const usersApi = {
  twoFactorStatus: () => api.get('/users/me/two-factor').then(r => r.data),
  enableTwoFactor: () => api.post('/users/me/two-factor').then(r => r.data),
  getAll: () => api.get('/users').then((r) => r.data),
  create: (data: { username: string; email?: string; firstName: string; lastName: string; password?: string; roles: string[]; phone?: string; parentId?: string | null; quranCircles?: string[] }) =>
    api.post('/users', data).then((r) => r.data),
  setEnabled: (id: string, enabled: boolean) =>
    api.patch(`/users/${id}/status`, { enabled }).then((r) => r.data),
  delete: (id: string) => api.delete(`/users/${id}`).then((r) => r.data),
  logout: (id: string) => api.post(`/users/${id}/logout`).then((r) => r.data as { username: string; sessions: number }),
  resetPassword: (id: string, password: string) => api.post(`/users/${id}/reset-password`, { password }).then((r) => r.data),
  sendActivation: (id: string) => api.post(`/users/${id}/send-activation`).then((r) => r.data),
  resetPin: (id: string) => api.post(`/users/${id}/reset-pin`).then((r) => r.data as { reset: boolean }),
  sendPasswordReset: (id: string) => api.post(`/users/${id}/send-password-reset`).then((r) => r.data),
  usernameRecipients: () => api.get('/users/username-recipients').then(r => r.data as Array<{ id: string; username: string; name: string; email: string | null; parent: boolean }>),
  sendUsername: (id: string) => api.post(`/users/${id}/send-username`).then(r => r.data as { sent: boolean; email: string; username: string }),
  changeOwnPassword: (currentPassword: string, newPassword: string, totp?: string) => api.post('/users/me/password', { currentPassword, newPassword, totp }).then((r) => r.data),
  update: (id: string, data: { email: string; firstName: string; lastName: string; roles: string[]; phone?: string; parentId?: string | null; quranCircles?: string[] }) => api.patch(`/users/${id}`, data).then((r) => r.data),
  getDossier: () => api.get('/users/me/dossier').then(r => r.data),
  updateDossier: (data: Record<string, string>) => api.patch('/users/me/dossier', data).then(r => r.data),
  profilePhoto: () => api.get('/users/me/dossier/photo', { responseType: 'blob' }).then(r => r.data as Blob),
  uploadProfilePhoto: (file: File) => { const data = new FormData(); data.append('file', file); return api.post('/users/me/dossier/photo', data).then(r => r.data); },
  removeProfilePhoto: () => api.delete('/users/me/dossier/photo').then(r => r.data),
  getOwnProfile: () => api.get('/users/me').then((r) => r.data),
  updateOwnProfile: (data: { firstName: string; lastName: string; email: string; phone: string }) => api.patch('/users/me', data).then((r) => r.data),
  requestEmailVerification: () => api.post('/users/me/verify-email').then((r) => r.data),
};

export const staffAttendanceApi = {
  myCard: () => api.get('/staff-attendance/me/card').then((r) => r.data),
  myHistory: () => api.get('/staff-attendance/me').then((r) => r.data),
  scan: (code: string, action?: 'arrival'|'departure') => api.post('/staff-attendance/scan', { code, action }).then((r) => r.data),
  list: (date: string) => api.get('/staff-attendance', { params: { date } }).then((r) => r.data),
  finalize: (date: string) => api.post('/staff-attendance/finalize', { date }).then((r) => r.data),
  getCalendar: () => api.get('/staff-attendance/calendar').then((r) => r.data),
  updateCalendar: (data: { restDays: number[]; startTime: string; timeZone: string }) => api.patch('/staff-attendance/calendar', data).then((r) => r.data),
  addHoliday: (date: string, name: string) => api.post('/staff-attendance/calendar/holidays', { date, name }).then((r) => r.data),
  removeHoliday: (id: string) => api.delete(`/staff-attendance/calendar/holidays/${id}`).then((r) => r.data),
  updateSchedules: (data: { schedules?: unknown; reset?: boolean }) => api.patch('/staff-attendance/calendar/schedules', data).then((r) => r.data),
  setStaffSchedule: (id: string, group: string | null) => api.patch(`/staff-attendance/staff/${id}/schedule`, { group }).then((r) => r.data),
};

export type ImportKindInfo = { kind: string; label: string; description: string; fields: Array<{ key: string; label: string; required?: boolean; hint?: string }> };
export type ImportFile = { headers: string[]; rows: string[][]; firstLine: number; suggestions: Record<string, Record<string, number | null>> };
export type ImportCheck = { rows: Array<{ line: number; status: 'ok' | 'skip' | 'error'; messages: string[]; summary: string }>; counts: { total: number; ok: number; skip: number; error: number } };
export type ImportRun = { done: number; skipped: number; failed: number; results: Array<{ line: number; status: 'done' | 'skip' | 'error'; message: string }>; extra: Array<{ name: string; username: string; phone?: string; password: string }> };
type ImportBody = { rows: Record<string, string>[]; firstLine: number; options?: { createInvoices?: boolean; renewal?: boolean } };

/** Data kept elsewhere (another software, Excel lists): read, check line by line, then import. */
export const externalImportApi = {
  kinds: () => api.get('/external-import/kinds').then(r => r.data as ImportKindInfo[]),
  read: (file: File) => { const form = new FormData(); form.append('file', file); return api.post('/external-import/read', form).then(r => r.data as ImportFile); },
  check: (kind: string, body: ImportBody) => api.post(`/external-import/${kind}/check`, body).then(r => r.data as ImportCheck),
  run: (kind: string, body: ImportBody) => api.post(`/external-import/${kind}/run`, body, { timeout: 900000 }).then(r => r.data as ImportRun),
};

export type BackupCounts = { students: number; parents: number; invoices: number; payments: number; users: number; grades: number; lastActivity: string | null };
export type BackupCheck = { id: string; label: string; date: string | null; createdAt: number; backup: BackupCounts; current: BackupCounts };
export type BackupList = {
  backups: Array<{ id: string; source: 'server' | 'point'; label: string; date: string; size: number }>;
  serverAvailable: boolean;
  previous: Array<{ name: string; date: string | null; reason: string; by: string; source: string }>;
  pending: BackupCheck | null;
  busy: string | null;
};
type Confirmation = { confirmation: string; password: string; totp?: string };

/** Backups of the school data: copy, download, check, restore, undo (administrator only). */
export const backupsApi = {
  list: () => api.get('/backups').then(r => r.data as BackupList),
  createPoint: () => api.post('/backups/points', undefined, { timeout: 900000 }).then(r => r.data as { id: string }),
  download: (id: string) => api.get('/backups/download', { params: { id }, responseType: 'blob', timeout: 900000 }).then(r => r.data as Blob),
  prepare: (id: string) => api.post('/backups/prepare', { id }, { timeout: 900000 }).then(r => r.data as BackupCheck),
  prepareUpload: (file: File) => { const form = new FormData(); form.append('file', file); return api.post('/backups/prepare-upload', form, { timeout: 900000 }).then(r => r.data as BackupCheck); },
  cancel: () => api.post('/backups/cancel').then(r => r.data),
  restore: (id: string, body: Confirmation) => api.post('/backups/restore', { id, ...body }, { timeout: 900000 }).then(r => r.data as { restored: boolean }),
  undo: (body: Confirmation) => api.post('/backups/undo', body, { timeout: 900000 }).then(r => r.data as { undone: boolean }),
};

export type ReceiptStamp = { stamp: string | null; signature: string | null; signerName: string; signerTitle: string };
export type ReceiptCheck = { valid: false } | { valid: true; cancelled: boolean; receiptNumber: string; paymentDate: string; amount: number; paymentMethod: string; purpose: string; invoiceNumber: string; schoolYear: string | null; student: string };

/** Parent copy of a receipt: verification code, stamp and signature; public check of a QR code. */
export const receiptsApi = {
  seal: (paymentId: string) => api.get(`/receipts/seal/${encodeURIComponent(paymentId)}`).then(r => r.data as ReceiptStamp & { code: string; path: string }),
  verify: (code: string) => api.get(`/receipts/verify/${encodeURIComponent(code)}`).then(r => r.data as ReceiptCheck),
  stamp: () => api.get('/receipts/stamp').then(r => r.data as ReceiptStamp),
  saveStamp: (body: ReceiptStamp) => api.put('/receipts/stamp', body).then(r => r.data as ReceiptStamp),
  /** The director's stamp and signature, readable by every signed-in account. */
  marks: () => api.get('/receipts/marks').then(r => r.data as ReceiptStamp),
};

export const dataTransferApi = {
  exportModels: () => api.get<Array<{name:string;label:string;importable:boolean}>>('/data-transfer/export-models').then(r=>r.data),
  models: () => api.get<string[]>('/data-transfer/models').then((r) => r.data),
  export: (format: 'xlsx' | 'csv', model?: string) => api.get('/data-transfer/export', { params: { format, model }, responseType: 'blob' }).then((r) => r.data as Blob),
  preview: (file: File, model?: string) => {
    const form = new FormData(); form.append('file', file);
    return api.post('/data-transfer/preview', form, { params: { model } }).then((r) => r.data);
  },
  import: (file: File, model?: string) => {
    const form = new FormData(); form.append('file', file);
    return api.post('/data-transfer/import', form, { params: { model } }).then((r) => r.data);
  },
};

export const notificationsApi = {
  journal: (params?: { kind?: string; studentId?: string }) => api.get('/notifications', { params }).then((r) => r.data),
  absences: (date: string) => api.get('/notifications/absences', { params: { date } }).then((r) => r.data),
  payment: (paymentId: string) => api.get(`/notifications/payments/${paymentId}`).then((r) => r.data),
  reminder: (invoiceId: string) => api.get(`/notifications/invoices/${invoiceId}/reminder`).then((r) => r.data),
  announcement: (data: { audience: string; classroomId?: string; quranCircle?: string; message: string }) => api.post('/notifications/announcements', data).then((r) => r.data),
  logOpened: (data: { kind: string; referenceId?: string; phone: string; studentId?: string; parentId?: string; message: string }) => api.post('/notifications/opened', data).then((r) => r.data),
};

export const boardingApi = {
  overview: () => api.get('/boarding/overview').then((r) => r.data),
  boarders: (search?: string) => api.get('/boarding/boarders', { params: { search } }).then((r) => r.data),
  setBoarders: (studentIds: string[], isBoarder: boolean) => api.put('/boarding/boarders/batch', { studentIds, isBoarder }).then((r) => r.data),
  rooms: () => api.get('/boarding/rooms').then((r) => r.data),
  createRoom: (data: any) => api.post('/boarding/rooms', data).then((r) => r.data),
  updateRoom: (id: string, data: any) => api.patch(`/boarding/rooms/${id}`, data).then((r) => r.data),
  deleteRoom: (id: string) => api.delete(`/boarding/rooms/${id}`).then((r) => r.data),
  addBed: (roomId: string, label: string) => api.post(`/boarding/rooms/${roomId}/beds`, { label }).then((r) => r.data),
  deleteBed: (id: string) => api.delete(`/boarding/beds/${id}`).then((r) => r.data),
  assignBed: (bedId: string, studentId: string | null) => api.put(`/boarding/beds/${bedId}/student`, { studentId }).then((r) => r.data),
  rollCall: (date: string) => api.get('/boarding/roll-call', { params: { date } }).then((r) => r.data),
  saveRollCall: (date: string, records: { studentId: string; status: string; notes?: string }[]) => api.post('/boarding/roll-call', { date, records }).then((r) => r.data),
  leaves: (params?: { open?: string; studentId?: string }) => api.get('/boarding/leaves', { params }).then((r) => r.data),
  createLeave: (data: any) => api.post('/boarding/leaves', data).then((r) => r.data),
  returnLeave: (id: string) => api.post(`/boarding/leaves/${id}/return`, {}).then((r) => r.data),
  visits: () => api.get('/boarding/visits').then((r) => r.data),
  createVisit: (data: any) => api.post('/boarding/visits', data).then((r) => r.data),
  health: () => api.get('/boarding/health').then((r) => r.data),
  createHealth: (data: any) => api.post('/boarding/health', data).then((r) => r.data),
  pocketMoney: (studentId: string) => api.get(`/boarding/pocket-money/${studentId}`).then((r) => r.data),
  recordPocketMoney: (data: { studentId: string; kind: 'DEPOSIT' | 'WITHDRAWAL'; amount: number; label: string }) => api.post('/boarding/pocket-money', data).then((r) => r.data),
};

export type FeatureInfo = { key: string; label: string; description: string; category: string; parent?: string; defaultEnabled: boolean; enabled: boolean; effective: boolean };
export type AccessPermission = { key: string; category: string; label: string; description: string; roles: string[] };
export const permissionsApi = {
  mine: () => api.get<Record<string, boolean>>('/permissions/me').then((r) => r.data),
  list: () => api.get<{ roles: string[]; permissions: AccessPermission[] }>('/permissions').then((r) => r.data),
  set: (key: string, roles: string[]) => api.put<{ roles: string[]; permissions: AccessPermission[] }>(`/permissions/${encodeURIComponent(key)}`, { roles }).then((r) => r.data),
};

export const featuresApi = {
  states: () => api.get<Record<string, boolean>>('/features').then((r) => r.data),
  list: () => api.get<FeatureInfo[]>('/features/admin').then((r) => r.data),
  set: (key: string, enabled: boolean) => api.put<FeatureInfo[]>(`/features/${encodeURIComponent(key)}`, { enabled }).then((r) => r.data),
};

export type ClassListParams = { classId?: string; sort?: string; gender?: string; regime?: string; columns?: string };
export const classListsApi = {
  columns: () => api.get<{ columns: { key: string; label: string }[]; defaults: string[] }>('/class-lists/columns').then((r) => r.data),
  lists: (params: ClassListParams) => api.get('/class-lists', { params }).then((r) => r.data),
  export: (params: ClassListParams) => api.get('/class-lists/export', { params, responseType: 'blob' }).then((r) => r.data as Blob),
};

export type FeeLine = { id?: string; program?: string; kind: 'REGISTRATION' | 'RENEWAL' | 'MONTHLY'; label: string; amount: number; mode: 'INCLUDED' | 'OPTIONAL'; gender?: string | null; optionKey?: string | null };
export const feeGridApi = {
  list: () => api.get<{ programs: string[]; optionKeys: string[]; lines: FeeLine[] }>('/fee-grid').then((r) => r.data),
  save: (program: string, lines: FeeLine[]) => api.put<{ programs: string[]; optionKeys: string[]; lines: FeeLine[] }>(`/fee-grid/${program}`, { lines }).then((r) => r.data),
};

export type BillingRun = { id: string; billingMonth: string; trigger: 'AUTO' | 'MANUAL'; status: string; classCount: number; createdCount: number; skippedCount: number; actorName: string; createdAt: string; error?: string | null };
export type MonthlyBillingSettings = { enabled: boolean; day: number; dueDay: number; next: { date: string; billingMonth: string; label: string; dueDate: string } | null; runs: BillingRun[] };
export const monthlyBillingApi = {
  settings: () => api.get<MonthlyBillingSettings>('/finances/monthly-billing').then((r) => r.data),
  save: (data: { day: number; dueDay: number }) => api.put<MonthlyBillingSettings>('/finances/monthly-billing/settings', data).then((r) => r.data),
  generate: (data: { billingMonth: string; dueDate: string; preview?: boolean }) => api.post('/finances/monthly-billing/generate', data).then((r) => r.data),
};

export type CashField = { key: string; label: string; type: 'text' | 'number' | 'date' | 'select'; required: boolean; options: string[] };
export type CashCategory = { id: string; name: string; direction: 'IN' | 'OUT'; fields: CashField[]; archived: boolean; entryCount: number };
export type CashEntry = { id: string; number: string; categoryId: string; category: { name: string }; direction: 'IN' | 'OUT'; amount: number; date: string; label: string; paymentMethod: string; details: { key: string; label: string; value: string }[]; createdByName: string; createdAt: string; cancelledAt?: string | null; cancellationReason?: string | null; cancelledByName?: string | null; editedAt?: string | null; editedByName?: string | null; editCount?: number; fundKey?: string | null };
export type CashQuery = { from?: string; to?: string; categoryId?: string; direction?: string; search?: string; includeCancelled?: string };
export const cashbookApi = {
  meta: () => api.get<{ paymentMethods: Record<string, string> }>('/cashbook/meta').then((r) => r.data),
  categories: () => api.get<CashCategory[]>('/cashbook/categories').then((r) => r.data),
  createCategory: (data: Partial<CashCategory>) => api.post<CashCategory>('/cashbook/categories', data).then((r) => r.data),
  updateCategory: (id: string, data: Partial<CashCategory>) => api.patch<CashCategory>(`/cashbook/categories/${id}`, data).then((r) => r.data),
  entries: (params: CashQuery) => api.get<{ entries: CashEntry[]; totals: { income: number; expense: number; net: number; count: number }; byCategory: { categoryId: string; name: string; direction: string; total: number; count: number }[] }>('/cashbook/entries', { params }).then((r) => r.data),
  createEntry: (data: { categoryId: string; amount: number; date: string; label?: string; paymentMethod: string; values: Record<string, string>; fundKey?: string | null }) => api.post<CashEntry>('/cashbook/entries', data).then((r) => r.data),
  updateEntry: (id: string, data: { categoryId: string; amount: number; date: string; label?: string; paymentMethod: string; values: Record<string, string>; fundKey?: string | null }) => api.patch<CashEntry>(`/cashbook/entries/${id}`, data).then((r) => r.data),
  cancelEntry: (id: string, reason: string) => api.post<CashEntry>(`/cashbook/entries/${id}/cancel`, { reason }).then((r) => r.data),
  export: (params: CashQuery) => api.get('/cashbook/export', { params, responseType: 'blob' }).then((r) => r.data as Blob),
};

export type ApeDirectoryParent = { id: string; name: string; relation: string; phone: string; whatsappPhone: string | null; children: { id: string; name: string; classroom: string; relation: string }[] };
export type ApeDirectory = { year: { id: string; name: string }; years: { id: string; name: string; isCurrent: boolean }[]; classrooms: string[]; parents: ApeDirectoryParent[]; totals: { parents: number; pupils: number } };

export const apeApi = {
  summary: (academicYearId?: string, month?: string) => api.get('/ape', { params: { academicYearId, month } }).then((r) => r.data),
  setAmount: (academicYearId: string, amounts: { amount?: number; fundAmount?: number; startMonth?: string }) => api.put('/ape/amount', { academicYearId, ...amounts }).then((r) => r.data),
  contribute: (data: { parentId: string; studentIds: string[]; includeFund?: boolean; months: string[]; academicYearId: string; paidOn: string; paymentMethod: string; note?: string }) => api.post('/ape/contributions', data).then((r) => r.data),
  mine: () => api.get('/ape/mine').then((r) => r.data),
  batch: (data: { parentIds: string[]; months: string[]; academicYearId: string; paidOn: string; paymentMethod: string; note?: string }) => api.post('/ape/contributions/batch', data).then((r) => r.data),
  assign: (parentIds: string[], collectorId: string | null) => api.put('/ape/assignments', { parentIds, collectorId }).then((r) => r.data),
  distribute: (data: { academicYearId: string; collectorIds: string[]; onlyUnassigned: boolean; preview: boolean }) => api.post('/ape/assignments/distribute', data).then((r) => r.data),
  cancelContribution: (id: string, reason: string) => api.post(`/ape/contributions/${id}/cancel`, { reason }).then((r) => r.data),
  createEntry: (data: { direction: 'IN' | 'OUT'; label: string; amount: number; date: string; paymentMethod: string; note?: string }) => api.post('/ape/entries', data).then((r) => r.data),
  cancelEntry: (id: string, reason: string) => api.post(`/ape/entries/${id}/cancel`, { reason }).then((r) => r.data),
  export: (academicYearId?: string) => api.get('/ape/export', { params: { academicYearId }, responseType: 'blob' }).then((r) => r.data as Blob),
  parents: (academicYearId?: string) => api.get<ApeDirectory>('/ape/parents', { params: { academicYearId } }).then((r) => r.data),
  exportParents: (academicYearId?: string) => api.get('/ape/parents/export', { params: { academicYearId }, responseType: 'blob' }).then((r) => r.data as Blob),
};

export const preschoolApi = {
  pupils: (params: { classroomId?: string; section?: string } = {}) => api.get('/preschool/pupils', { params }).then((r) => r.data),
  board: (date?: string, classroomId?: string) => api.get('/preschool/pickups/board', { params: { date, classroomId } }).then((r) => r.data),
  logPickup: (data: { studentId: string; pickupPersonId?: string; parent?: boolean; personName?: string; relation?: string; note?: string }) => api.post('/preschool/pickups', data).then((r) => r.data),
  persons: (studentId: string) => api.get(`/preschool/pickup-persons/${studentId}`).then((r) => r.data),
  createPerson: (data: any) => api.post('/preschool/pickup-persons', data).then((r) => r.data),
  updatePerson: (id: string, data: any) => api.patch(`/preschool/pickup-persons/${id}`, data).then((r) => r.data),
  diary: (date: string, classroomId?: string) => api.get('/preschool/diary', { params: { date, classroomId } }).then((r) => r.data),
  saveDiary: (date: string, entries: any[]) => api.put('/preschool/diary', { date, entries }).then((r) => r.data),
  forParent: () => api.get('/preschool/parent').then((r) => r.data),
  updateHealth: (studentId: string, data: any) => api.put(`/preschool/health/${studentId}`, data).then((r) => r.data),
  healthLogs: (studentId?: string) => api.get('/preschool/health-logs', { params: { studentId } }).then((r) => r.data),
  createHealthLog: (data: any) => api.post('/preschool/health-logs', data).then((r) => r.data),
};

export const islamicApi = {
  today: () => api.get('/islamic/today').then((r) => r.data),
  prayerTimes: (month?: string) => api.get('/islamic/prayer-times', { params: { month } }).then((r) => r.data),
  events: (academicYearId?: string) => api.get('/islamic/events', { params: { academicYearId } }).then((r) => r.data),
  setAdjustment: (adjustment: number) => api.put('/islamic/hijri-adjustment', { adjustment }).then((r) => r.data),
};

export const quranApi = {
  surahs: () => api.get('/quran/surahs').then((r) => r.data),
  index: () => api.get('/quran/index').then((r) => r.data),
  page: (page: number) => api.get(`/quran/pages/${page}`).then((r) => r.data),
};

export const quranMemorizationApi = {
  overview: (params?: { classroomId?: string; quranCircle?: string }) => api.get('/quran-memorization', { params }).then((r) => r.data),
  student: (id: string) => api.get(`/quran-memorization/students/${id}`).then((r) => r.data),
  myCircles: () => api.get('/quran-memorization/my-circles').then((r) => r.data as { circles: string[] | null }),
  oustaz: () => api.get('/quran-memorization/oustaz').then((r) => r.data as OustazAssignment[]),
  assignOustaz: (userId: string, circles: string[]) => api.put(`/quran-memorization/oustaz/${userId}/circles`, { circles }).then((r) => r.data as OustazAssignment),
  setLevel: (id: string, quranLevel: string) => api.put(`/quran-memorization/students/${id}/level`, { quranLevel }).then((r) => r.data),
  setSurah: (id: string, surah: number, data: { status: string | null; appreciation?: string | null; comment?: string | null; recitedAt?: string | null }) =>
    api.put(`/quran-memorization/students/${id}/surahs/${surah}`, data).then((r) => r.data),
};

export const dashboardApi = {
  getSummary: (params?: {mode?:string;start?:string;end?:string}) => api.get('/dashboard/summary', {params}).then((r) => r.data),
  getOverview: () => api.get('/dashboard/overview').then((r) => r.data),
};

export const studentsApi = {
  quote: (data: any) => api.post('/students/fee-quote', data).then(r=>r.data),
  getAll: (params?: { classId?: string; quranCircle?: string; search?: string; status?: string; fullDay?: string }) =>
    api.get('/students', { params }).then((r) => r.data),
  getOne: (id: string) => api.get(`/students/${id}`).then((r) => r.data),
  getPhoto: (id: string) => api.get(`/students/${id}/photo`, { responseType: 'blob' }).then((r) => r.data),
  create: (data: any) => api.post('/students', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/students/${id}`, data).then((r) => r.data),
  assignQuranCircle: (data: { studentIds: string[]; quranCircle: string | null }) =>
    api.put('/students/quran-circle/batch', data).then((r) => r.data),
  setTuitionDiscount: (id: string, data: { amount: number; type: string; reason: string }) =>
    api.put(`/students/${id}/tuition-discount`, data).then((r) => r.data),
  applyRegistrationDiscount: (id: string, data: { invoiceId: string; amount: number; type: string; reason: string }) =>
    api.put(`/students/${id}/registration-discount`, data).then((r) => r.data),
  refundRegistrationDiscount: (id: string, data: { invoiceId: string; refundedOn: string; paymentMethod: string; recipient: string; requestKey: string }) =>
    api.post(`/students/${id}/registration-discount/refund`, data).then((r) => r.data),
  delete: (id: string, confirmMatricule: string, reason: string) => api.delete(`/students/${id}`, { data: { confirmMatricule, reason } }).then((r) => r.data),
  uploadDocument: (id: string, category: string, file: File) => {
    const data = new FormData();
    data.append('file', file);
    return api.post(`/students/${id}/documents`, data, { params: { category } }).then((r) => r.data);
  },
  downloadDocument: (id: string, documentId: string) =>
    api.get(`/students/${id}/documents/${documentId}/file`, { responseType: 'blob' }).then((r) => r.data),
  deleteDocument: (id: string, documentId: string) =>
    api.delete(`/students/${id}/documents/${documentId}`).then((r) => r.data),
  enroll: (data: { studentId: string; classroomId: string; academicYearId: string }) =>
    api.post('/students/enroll', data).then((r) => r.data),
};

export type SchoolSettings = { rankShownUpTo: number; arabicOrder: string[]; apeBoardersOnly: boolean; arabicShowFrench: boolean };
export const schoolSettingsApi = {
  get: () => api.get('/school-settings').then((r) => r.data as SchoolSettings & { defaults: SchoolSettings }),
  save: (data: Partial<SchoolSettings>) => api.put('/school-settings', data).then((r) => r.data as SchoolSettings & { defaults: SchoolSettings }),
};

export const parentsApi = {
  getAll: (search?: string) => api.get('/parents', { params: { search } }).then((r) => r.data),
  stats: () => api.get('/parents/stats').then((r) => r.data as { pupils: number; boarders: number; withoutParent: number; parents: number; boarderParents: number; dayParents: number; mixedParents: number }),
  getOne: (id: string) => api.get(`/parents/${id}`).then((r) => r.data),
  create: (data: any) => api.post('/parents', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/parents/${id}`, data).then((r) => r.data),
  delete: (id: string) => api.delete(`/parents/${id}`).then((r) => r.data),
  account: (id: string) => api.get(`/parents/${id}/account`).then((r) => r.data),
  createAccount: (id: string) => api.post(`/parents/${id}/account`).then((r) => r.data as { username: string; temporaryPassword: string }),
  resetAccountPassword: (id: string) => api.post(`/parents/${id}/account/reset-password`).then((r) => r.data as { username: string; temporaryPassword: string }),
  setAccountEnabled: (id: string, enabled: boolean) => api.patch(`/parents/${id}/account/status`, { enabled }).then((r) => r.data),
  setApeMember: (id: string, member: boolean) => api.patch(`/parents/${id}/account/ape`, { member }).then((r) => r.data as { exists: boolean; username: string; apeMember: boolean; enabled: boolean | null }),
  uploadDocument: (id: string, category: string, file: File) => {
    const data = new FormData();
    data.append('file', file);
    return api.post(`/parents/${id}/documents`, data, { params: { category } }).then((r) => r.data);
  },
  downloadDocument: (id: string, documentId: string) =>
    api.get(`/parents/${id}/documents/${documentId}/file`, { responseType: 'blob' }).then((r) => r.data),
  deleteDocument: (id: string, documentId: string) =>
    api.delete(`/parents/${id}/documents/${documentId}`).then((r) => r.data),
};

export const classesApi = {
  getAll: () => api.get('/classes').then((r) => r.data),
  getOne: (id: string) => api.get(`/classes/${id}`).then((r) => r.data),
  groups: (id: string) => api.get(`/classes/${id}/groups`).then((r) => r.data),
  saveGroups: (id: string, groups: { id?: string; name: string; gender: string | null; teacherId: string | null }[]) => api.put(`/classes/${id}/groups`, { groups }).then((r) => r.data),
  splitGroupsByGender: (id: string) => api.post(`/classes/${id}/groups/split-by-gender`).then((r) => r.data),
  assignGroup: (id: string, enrollmentIds: string[], groupId: string | null) => api.put(`/classes/${id}/groups/assign`, { enrollmentIds, groupId }).then((r) => r.data),
  create: (data: any) => api.post('/classes', data).then((r) => r.data),
  update: (id: string, data: any) => api.put(`/classes/${id}`, data).then((r) => r.data),
  getAcademicYears: () => api.get('/classes/academic-years').then((r) => r.data),
  getSubjects: () => api.get('/classes/subjects').then((r) => r.data),
  getTeachers: () => api.get('/classes/teachers').then((r) => r.data),
  createSubject: (data: any) => api.post('/classes/subjects', data).then((r) => r.data),
  updateSubject: (id: string, data: any) => api.put(`/classes/subjects/${id}`, data).then((r) => r.data),
  deleteSubject: (id: string, withGrades = false) => api.delete(`/classes/subjects/${id}`, { params: withGrades ? { withGrades: 'true' } : {} }).then((r) => r.data),
};

// Groups inside an Arabic class (girls / boys…): same calls as the French classes' groups.
export const arabicGroupsApi = {
  groups: (id: string) => api.get(`/arabic-classes/${id}/groups`).then((r) => r.data),
  saveGroups: (id: string, groups: { id?: string; name: string; gender: string | null; teacherId: string | null }[]) => api.put(`/arabic-classes/${id}/groups`, { groups }).then((r) => r.data),
  splitGroupsByGender: (id: string) => api.post(`/arabic-classes/${id}/groups/split-by-gender`).then((r) => r.data),
  assignGroup: (id: string, enrollmentIds: string[], groupId: string | null) => api.put(`/arabic-classes/${id}/groups/assign`, { enrollmentIds, groupId }).then((r) => r.data),
};

export const financesApi = {
  classChange: (studentId: string, data: { classroomId: string; fromMonth: string; adjustRegistration: boolean; preview?: boolean; version?: string }) =>
    api.post(`/finances/students/${studentId}/class-change`, data).then((r) => r.data),
  missingMonths: (studentId: string) => api.get(`/finances/students/${studentId}/missing-months`).then((r) => r.data),
  generateMissing: (studentId: string, months: string[]) => api.post(`/finances/students/${studentId}/missing-months`, { months }).then((r) => r.data),
  setEntryDate: (studentId: string, data: { date: string; reason: string }) => api.patch(`/finances/students/${studentId}/entry-date`, data).then((r) => r.data),
  lateEntries: (since?: string) => api.get('/finances/late-entries', { params: since ? { since } : {} }).then((r) => r.data),
  fixLateEntries: (data: { since: string; reason: string; studentIds: string[]; preview?: boolean }) => api.post('/finances/late-entries', data).then((r) => r.data),
  activityInvoice: (data: any) => api.post('/finances/activities/invoices', data).then(r=>r.data),
  getStats: (academicYearId?: string) =>
    api.get('/finances/stats', { params: { academicYearId } }).then((r) => r.data),
  paymentHistory: (skip = 0, take = 30) => api.get('/finances/payments', { params: { skip, take } }).then((r) => r.data as { items: any[]; nextSkip: number | null }),
  getInvoices: (params?: any) => api.get('/finances/invoices', { params }).then((r) => r.data),
  getInvoice: (id: string) => api.get(`/finances/invoices/${id}`).then((r) => r.data),
  createInvoice: (data: any) => api.post('/finances/invoices', data).then((r) => r.data),
  generateBatch: (data: any) => api.post('/finances/invoices/generate-batch', data).then((r) => r.data),
  analyzeLegacyTuition: (academicYearId?: string) => api.get('/finances/invoices-legacy/tuition', { params: { academicYearId } }).then(r=>r.data),
  confirmLegacyTuition: (data:any) => api.post('/finances/invoices-legacy/tuition/confirm', data).then(r=>r.data),
  correctPayment: (id: string, data: any) => api.post(`/finance-control/payments/${id}/correct`, data).then(r => r.data),
  correctionHistory: (id: string) => api.get(`/finance-control/invoices/${id}/corrections`).then(r => r.data),
  settleBatch: (data: any) => api.post('/finances/payments/settle-batch', data).then((r) => r.data),
  family: (parentId: string) => api.get(`/finances/families/${parentId}`).then((r) => r.data),
  payFamily: (parentId: string, data: { invoices: { id: string; balance: number }[]; paymentMethod: string; reference?: string; notes?: string }) =>
    api.post(`/finances/families/${parentId}/pay`, data).then((r) => r.data),
  payYear: (studentId: string, data: { paymentMethod?: string; reference?: string; notes?: string; preview?: boolean; months?: number }) =>
    api.post(`/finances/students/${studentId}/pay-year`, data).then((r) => r.data),
  batchReceipt: (batchId: string) => api.get(`/finances/receipts/batch/${batchId}`).then((r) => r.data),
  recordPayment: (data: any) => api.post('/finances/payments', data).then((r) => r.data),
  emailInvoice: (id: string) => api.post(`/finances/invoices/${id}/email`).then((r) => r.data),
  emailReceipt: (id: string) => api.post(`/finances/payments/${id}/email-receipt`).then((r) => r.data),
};

export const gradesApi = {
  getGrades: (params?: any) => api.get('/grades', { params }).then((r) => r.data),
  recordGrade: (data: any) => api.post('/grades', data).then((r) => r.data),
  recordBatch: (data: any) => api.post('/grades/batch', data).then((r) => r.data),
  evaluations: (params: { classroomId: string; subjectId: string; term: string }) => api.get('/grades/evaluations', { params }).then((r) => r.data),
  generateReportCard: (data: any) =>
    api.post('/grades/report-cards/generate', data).then((r) => r.data),
  generateClassReportCards: (data: any) =>
    api.post('/grades/report-cards/generate-class', data).then((r) => r.data),
  getReportCardDetails: (params: { studentId: string; classroomId: string; term: string }) =>
    api.get('/grades/report-cards/details', { params }).then((r) => r.data),
  getClassReportCards: (params: { classroomId: string; term: string }) =>
    api.get('/grades/report-cards/class', { params }).then((r) => r.data),
  lockState: (params: { classroomId: string; term: string }) => api.get('/grades/lock', { params }).then((r) => r.data),
  setLock: (data: { classroomId: string; term: string; locked: boolean }) => api.post('/grades/lock', data).then((r) => r.data),
};

export const attendanceApi = {
  getSheet: (classroomId: string, date?: string) =>
    api.get(`/attendance/sheet/${classroomId}`, { params: { date } }).then((r) => r.data),
  saveSheet: (data: any) => api.post('/attendance/sheet', data).then((r) => r.data),
  getStats: (params?: any) => api.get('/attendance/stats', { params }).then((r) => r.data),
  getScanRoster: (classroomId: string, date?: string) =>
    api.get(`/attendance/scan/roster/${classroomId}`, { params: { date } }).then((r) => r.data),
  scanStudent: (data: { qrCode: string }) =>
    api.post('/attendance/scan', data).then((r) => r.data),
  finalizeScan: (data: { classroomId: string; date?: string }) =>
    api.post('/attendance/scan/finalize', data).then((r) => r.data),
  finalizeAllScans: (date?: string) => api.post('/attendance/scan/finalize-all', { date }).then((r) => r.data),
};

export default api;

export const refundsApi = {
  list: () => api.get('/refunds').then(r => r.data),
  payments: (id: string) => api.get(`/refunds/payments/${id}`).then(r => r.data),
  create: (data: any) => api.post('/refunds', data).then(r => r.data),
  departures: () => api.get('/refunds/departures').then(r => r.data),
  depart: (id: string, data: any) => api.post(`/refunds/departures/${id}`, data).then(r => r.data),
};

export type DirectorReportSettings = { daily: boolean; monthly: boolean; time: string; roles: string[]; extraEmails: string[] };
export type DirectorReportRecipient = { name: string; email: string | null; emailStatus?: 'SENT' | 'FAILED' | 'NO_EMAIL'; error?: string };
export type DirectorReport = { id: string; kind: 'DAILY' | 'MONTHLY'; periodKey: string; title: string; trigger: 'AUTO' | 'MANUAL'; recipients: DirectorReportRecipient[]; emailStatus: string; actorName: string; createdAt: string };
export type DirectorReportSettingsView = { settings: DirectorReportSettings; roles: string[]; recipients: { name: string; email: string | null }[]; mailConfigured: boolean; next: { daily: string | null; monthly: string | null } };

export const directorReportsApi = {
  list: (params: { kind?: string; before?: string } = {}) => api.get<{ items: DirectorReport[]; more: boolean }>('/director-reports', { params }).then((r) => r.data),
  pdf: (id: string) => api.get(`/director-reports/${encodeURIComponent(id)}/pdf`, { responseType: 'blob', timeout: 120000 }).then((r) => r.data as Blob),
  settings: () => api.get<DirectorReportSettingsView>('/director-reports/settings').then((r) => r.data),
  saveSettings: (settings: DirectorReportSettings) => api.put<DirectorReportSettingsView>('/director-reports/settings', settings).then((r) => r.data),
  send: (kind: 'DAILY' | 'MONTHLY', period?: string) => api.post<DirectorReport>('/director-reports/send', { kind, period }, { timeout: 180000 }).then((r) => r.data),
};

export type CertificateContent = { title: string; intro: string; identity: [string, string][]; paragraphs: string[]; situation: 'ENROLLED' | 'DEPARTED' | 'PAST'; issued: string; studentName: string };
export type CertificateStudent = { id: string; firstName: string; lastName: string; matricule: string; gender: string; dateOfBirth: string; placeOfBirth: string | null; status: string; departure: { departedOn: string } | null; years: { id: string; name: string; isCurrent: boolean; classroom: string }[] };
export type CertificateRecord = { id: string; number: string; studentId: string; studentName: string; matricule: string; academicYearName: string; classroomName: string | null; purpose: string | null; issuedOn: string; createdByName: string; createdAt: string; cancelledAt: string | null; cancellationReason: string | null; cancelledByName: string | null };
export type CertificateDocument = { certificate: CertificateRecord & { content: CertificateContent; place: string; signerName: string; signerTitle: string }; seal: { code: string; path: string; stamp: string | null; signature: string | null } };
export type CertificateInput = { studentId: string; academicYearId?: string; purpose?: string; note?: string; place?: string; issuedOn?: string };
export type CertificateCheck = { valid: false } | { valid: true; cancelled: boolean; number: string; studentName: string; academicYear: string; classroom: string | null; issuedOn: string; situation: string | null };

/** Certificats de scolarité: register, creation, reprint, cancellation and public check. */
export const certificatesApi = {
  list: (params: { search?: string; before?: string } = {}) => api.get<{ items: CertificateRecord[]; more: boolean }>('/certificates', { params }).then((r) => r.data),
  students: (search: string) => api.get<CertificateStudent[]>('/certificates/students', { params: { search } }).then((r) => r.data),
  preview: (input: CertificateInput) => api.post<CertificateContent & { signerName: string; signerTitle: string }>('/certificates/preview', input).then((r) => r.data),
  create: (input: CertificateInput) => api.post<CertificateDocument>('/certificates', input).then((r) => r.data),
  document: (id: string) => api.get<CertificateDocument>(`/certificates/${encodeURIComponent(id)}/document`).then((r) => r.data),
  cancel: (id: string, reason: string) => api.post<CertificateRecord>(`/certificates/${encodeURIComponent(id)}/cancel`, { reason }).then((r) => r.data),
  verify: (code: string) => api.get<CertificateCheck>(`/certificates/verify/${encodeURIComponent(code)}`).then((r) => r.data),
};
