import React, { useEffect, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  type Timestamp,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  LogOut,
  Mail,
  Phone,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  ADMIN_EMAIL,
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../firebaseConfig';

type InquiryStatus = 'new' | 'read' | 'replied';
type EmailDeliveryStatus = 'sent' | 'failed' | 'pending';

interface ContactInquiry {
  id: string;
  name: string;
  company: string;
  phone: string;
  email: string;
  consultingAreas: string[];
  message: string;
  status: InquiryStatus;
  emailDeliveryStatus: EmailDeliveryStatus;
  emailError?: string;
  createdAt?: Timestamp;
}

const STATUS_LABELS: Record<InquiryStatus, string> = {
  new: '신규',
  read: '확인됨',
  replied: '답변 완료',
};

const STATUS_STYLES: Record<InquiryStatus, string> = {
  new: 'bg-blue-50 text-blue-700 border border-blue-200',
  read: 'bg-slate-100 text-slate-700 border border-slate-200',
  replied: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
};

const formatTimestamp = (ts?: Timestamp) => {
  if (!ts || typeof ts.toDate !== 'function') return '방금 전';
  return new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(ts.toDate());
};

const AdminInquiries: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [inquiries, setInquiries] = useState<ContactInquiry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const isAuthorizedAdmin =
    Boolean(user) &&
    user?.email === ADMIN_EMAIL &&
    user?.emailVerified === true;

  const loadInquiries = async () => {
    if (!isAuthorizedAdmin) return;
    setLoading(true);
    setError(null);
    const path = 'contactInquiries';
    try {
      const q = query(
        collection(db, path),
        orderBy('createdAt', 'desc'),
        limit(50)
      );
      const snap = await getDocs(q);
      const rows: ContactInquiry[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          name: String(data.name ?? ''),
          company: String(data.company ?? ''),
          phone: String(data.phone ?? ''),
          email: String(data.email ?? ''),
          consultingAreas: Array.isArray(data.consultingAreas)
            ? data.consultingAreas.map((v) => String(v))
            : [],
          message: String(data.message ?? ''),
          status:
            data.status === 'read' || data.status === 'replied'
              ? data.status
              : 'new',
          emailDeliveryStatus:
            data.emailDeliveryStatus === 'sent' ||
            data.emailDeliveryStatus === 'failed'
              ? data.emailDeliveryStatus
              : 'pending',
          emailError:
            typeof data.emailError === 'string' ? data.emailError : undefined,
          createdAt: data.createdAt,
        };
      });
      setInquiries(rows);
    } catch (err) {
      setError('문의 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.');
      try {
        handleFirestoreError(err, OperationType.LIST, path);
      } catch {
        // Logged via handleFirestoreError
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (authReady && isAuthorizedAdmin) {
      loadInquiries();
    }
  }, [authReady, isAuthorizedAdmin]);

  const handleLogin = async () => {
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      await signInWithPopup(auth, provider);
    } catch (err) {
      console.error('Login failed:', err);
      setError('Google 로그인에 실패했습니다. 팝업 차단을 해제하고 다시 시도해 주세요.');
    }
  };

  const handleLogout = async () => {
    await signOut(auth);
    setInquiries([]);
  };

  const updateStatus = async (id: string, nextStatus: InquiryStatus) => {
    setBusyId(id);
    setError(null);
    const path = `contactInquiries/${id}`;
    try {
      await updateDoc(doc(db, 'contactInquiries', id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setInquiries((prev) =>
        prev.map((item) => (item.id === id ? { ...item, status: nextStatus } : item))
      );
    } catch (err) {
      setError('상태 변경에 실패했습니다.');
      try {
        handleFirestoreError(err, OperationType.UPDATE, path);
      } catch {
        // Logged
      }
    } finally {
      setBusyId(null);
    }
  };

  const deleteInquiry = async (id: string) => {
    setBusyId(id);
    setError(null);
    const path = `contactInquiries/${id}`;
    try {
      await deleteDoc(doc(db, 'contactInquiries', id));
      setInquiries((prev) => prev.filter((item) => item.id !== id));
      setConfirmDeleteId(null);
    } catch (err) {
      setError('문의 삭제에 실패했습니다.');
      try {
        handleFirestoreError(err, OperationType.DELETE, path);
      } catch {
        // Logged
      }
    } finally {
      setBusyId(null);
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center bg-slate-50">
        <Loader2 className="animate-spin text-slate-500" size={28} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-[75vh] bg-slate-50 flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full bg-white p-10 document-shadow border border-slate-100 text-center">
          <div className="w-14 h-14 bg-slate-900 text-white rounded-full flex items-center justify-center mx-auto mb-6">
            <Inbox size={26} />
          </div>
          <h1 className="serif text-2xl font-bold text-slate-900 mb-3">관리자 문의함</h1>
          <p className="text-sm text-slate-600 mb-8 leading-relaxed">
            Contact 페이지로 접수된 모든 문의를 안전하게 확인할 수 있습니다.<br />
            관리자 계정({ADMIN_EMAIL})으로 로그인해 주세요.
          </p>
          {error && (
            <div className="mb-5 p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-sm">
              {error}
            </div>
          )}
          <button
            onClick={handleLogin}
            className="w-full bg-slate-900 text-white py-3.5 px-5 rounded-sm font-semibold hover:bg-slate-800 transition-colors"
          >
            Google 계정으로 로그인
          </button>
        </div>
      </div>
    );
  }

  if (!isAuthorizedAdmin) {
    return (
      <div className="min-h-[75vh] bg-slate-50 flex items-center justify-center px-4 py-16">
        <div className="max-w-md w-full bg-white p-10 document-shadow border border-slate-100 text-center">
          <div className="w-14 h-14 bg-amber-50 text-amber-700 border border-amber-200 rounded-full flex items-center justify-center mx-auto mb-6">
            <ShieldAlert size={26} />
          </div>
          <h1 className="serif text-2xl font-bold text-slate-900 mb-3">접근 권한이 없습니다</h1>
          <p className="text-sm text-slate-600 mb-6 leading-relaxed">
            현재 로그인된 계정({user.email})은 관리자 계정이 아닙니다.<br />
            {ADMIN_EMAIL} 계정으로 다시 로그인해 주세요.
          </p>
          <button
            onClick={handleLogout}
            className="inline-flex items-center gap-2 bg-slate-900 text-white py-3 px-6 rounded-sm text-sm font-semibold hover:bg-slate-800 transition-colors"
          >
            <LogOut size={16} />
            <span>로그아웃</span>
          </button>
        </div>
      </div>
    );
  }

  const failedCount = inquiries.filter((i) => i.emailDeliveryStatus === 'failed').length;
  const newCount = inquiries.filter((i) => i.status === 'new').length;

  return (
    <div className="min-h-screen bg-slate-50 py-16 px-4">
      <div className="max-w-5xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 mb-8">
          <div>
            <h1 className="serif text-3xl font-bold text-slate-900">접수된 문의함</h1>
            <p className="text-sm text-slate-500 mt-1">
              전체 {inquiries.length}건 · 신규 {newCount}건
              {failedCount > 0 && (
                <span className="text-amber-700 font-medium"> · 이메일 발송 실패 백업 {failedCount}건</span>
              )}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={loadInquiries}
              disabled={loading}
              className="inline-flex items-center gap-2 px-4 py-2 bg-white border border-slate-200 text-slate-700 text-sm rounded-sm hover:border-slate-900 transition-colors disabled:opacity-60"
            >
              <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
              <span>새로고침</span>
            </button>
            <button
              onClick={handleLogout}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 text-white text-sm rounded-sm hover:bg-slate-800 transition-colors"
            >
              <LogOut size={15} />
              <span>로그아웃</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 text-red-700 text-sm rounded-sm flex items-center gap-2">
            <AlertTriangle size={18} />
            <span>{error}</span>
          </div>
        )}

        {failedCount > 0 && (
          <div className="mb-6 p-4 bg-amber-50 border border-amber-200 text-amber-900 text-sm rounded-sm leading-relaxed">
            <strong>이메일 발송 지연 안내:</strong> 일부 문의의 Web3Forms 이메일 알림이 실패했으나, 내용은 이곳 문의함에 모두 안전하게 보관되었습니다. Web3Forms 접속 키가 등록된 메일함의 스팸함 또는 수신 메일 주소를 확인해 주세요.
          </div>
        )}

        {loading && inquiries.length === 0 ? (
          <div className="bg-white p-16 text-center border border-slate-200">
            <Loader2 className="animate-spin text-slate-400 mx-auto mb-3" size={28} />
            <p className="text-sm text-slate-500">문의 내역을 불러오는 중입니다...</p>
          </div>
        ) : inquiries.length === 0 ? (
          <div className="bg-white p-16 text-center border border-slate-200">
            <Inbox className="text-slate-300 mx-auto mb-3" size={36} />
            <p className="text-slate-600 font-medium">아직 접수된 문의가 없습니다.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {inquiries.map((item) => {
              const replyUrl = `mailto:${encodeURIComponent(item.email)}?subject=${encodeURIComponent(`[답변] ${item.name}님 문의드립니다 (백승룡)`)}`;
              return (
                <div
                  key={item.id}
                  className="bg-white border border-slate-200 p-6 document-shadow"
                >
                  <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4 pb-4 border-b border-slate-100">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 mb-2">
                        <h2 className="text-lg font-bold text-slate-900">{item.name}</h2>
                        <span className={`text-xs px-2 py-0.5 rounded-sm font-semibold ${STATUS_STYLES[item.status]}`}>
                          {STATUS_LABELS[item.status]}
                        </span>
                        {item.emailDeliveryStatus === 'sent' ? (
                          <span className="text-xs px-2 py-0.5 rounded-sm bg-emerald-50 text-emerald-700 border border-emerald-200 inline-flex items-center gap-1">
                            <CheckCircle2 size={12} />
                            이메일 발송 완료
                          </span>
                        ) : (
                          <span
                            className="text-xs px-2 py-0.5 rounded-sm bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center gap-1"
                            title={item.emailError || '이메일 발송 실패'}
                          >
                            <AlertTriangle size={12} />
                            백업 저장됨 (메일 미발송)
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <Building2 size={14} className="text-slate-400" />
                          {item.company}
                        </span>
                        <a href={`tel:${item.phone}`} className="inline-flex items-center gap-1.5 hover:text-slate-900">
                          <Phone size={14} className="text-slate-400" />
                          {item.phone}
                        </a>
                        <a href={replyUrl} className="inline-flex items-center gap-1.5 hover:text-blue-600">
                          <Mail size={14} className="text-slate-400" />
                          {item.email}
                        </a>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-400 shrink-0">
                      <Clock size={13} />
                      <span>{formatTimestamp(item.createdAt)}</span>
                    </div>
                  </div>

                  {item.consultingAreas.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-4">
                      {item.consultingAreas.map((area, idx) => (
                        <span
                          key={idx}
                          className="text-xs bg-slate-100 text-slate-700 px-2.5 py-1 rounded-sm"
                        >
                          {area}
                        </span>
                      ))}
                    </div>
                  )}

                  <p className="mt-4 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50 p-4 border border-slate-100 rounded-sm">
                    {item.message}
                  </p>

                  {item.emailError && item.emailDeliveryStatus === 'failed' && (
                    <p className="mt-2 text-xs text-amber-700">
                      메일 발송 오류 기록: {item.emailError}
                    </p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={replyUrl}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-900 text-white text-xs font-medium rounded-sm hover:bg-slate-800 transition-colors"
                      >
                        <Mail size={13} />
                        <span>이메일 답장</span>
                      </a>
                      {item.status !== 'read' && (
                        <button
                          disabled={busyId === item.id}
                          onClick={() => updateStatus(item.id, 'read')}
                          className="px-3 py-1.5 border border-slate-200 text-slate-700 text-xs font-medium rounded-sm hover:border-slate-900 transition-colors disabled:opacity-50"
                        >
                          확인 처리
                        </button>
                      )}
                      {item.status !== 'replied' && (
                        <button
                          disabled={busyId === item.id}
                          onClick={() => updateStatus(item.id, 'replied')}
                          className="px-3 py-1.5 border border-emerald-200 bg-emerald-50 text-emerald-700 text-xs font-medium rounded-sm hover:bg-emerald-100 transition-colors disabled:opacity-50"
                        >
                          답변 완료
                        </button>
                      )}
                    </div>

                    <div>
                      {confirmDeleteId === item.id ? (
                        <div className="flex items-center gap-2">
                          <button
                            disabled={busyId === item.id}
                            onClick={() => deleteInquiry(item.id)}
                            className="px-3 py-1.5 bg-red-600 text-white text-xs font-medium rounded-sm hover:bg-red-700 disabled:opacity-50"
                          >
                            삭제 확인
                          </button>
                          <button
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 text-slate-500 text-xs hover:text-slate-800"
                          >
                            취소
                          </button>
                        </div>
                      ) : (
                        <button
                          disabled={busyId === item.id}
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-red-600 transition-colors disabled:opacity-50"
                        >
                          <Trash2 size={13} />
                          <span>삭제</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminInquiries;
