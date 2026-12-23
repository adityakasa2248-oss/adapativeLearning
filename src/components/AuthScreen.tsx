import { useEffect, useState, type FormEvent } from 'react';
import { BookOpenCheck, ShieldCheck, GraduationCap } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type { SafeUser } from '../shared/types';

const HERO_IMAGE_PATH = '/src/assets/images/academic_study_hero_1797984769309.jpg';

interface AuthScreenProps {
  onAuthenticated: (user: SafeUser, token: string) => void;
}

type AuthMode = 'student_login' | 'student_register' | 'teacher_login' | 'teacher_setup';

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('student_login');
  const [needsTeacherSetup, setNeedsTeacherSetup] = useState(false);
  const [passcodeMode, setPasscodeMode] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    api
      .authStatus()
      .then((status) => {
        if (!active) return;
        setNeedsTeacherSetup(status.needsTeacherSetup);
        setPasscodeMode(status.teacherPasscodeConfigured);
      })
      .catch(() => {
        // leave defaults on initial load
      });
    return () => {
      active = false;
    };
  }, []);

  function switchMode(next: AuthMode) {
    setError(null);
    setPassword('');
    setPasscode('');
    setMode(next);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (mode === 'student_register') {
        const res = await api.registerStudent({ fullName, email, password });
        onAuthenticated(res.user, res.token);
      } else if (mode === 'teacher_setup') {
        const res = await api.setupTeacher({ fullName, email, password });
        onAuthenticated(res.user, res.token);
      } else if (mode === 'teacher_login' && passcodeMode) {
        const res = await api.login({ passcode });
        onAuthenticated(res.user, res.token);
      } else {
        const res = await api.login({ email, password });
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError('Unable to reach the learning server. Please try again.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F6F8FB] flex flex-col">
      <header className="w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between gap-8">
        <span className="font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Scholara
        </span>
        <nav className="hidden sm:flex items-center gap-6 text-sm text-slate-600">
          <button
            type="button"
            onClick={() => switchMode('student_login')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Student Access
          </button>
          <button
            type="button"
            onClick={() => switchMode(needsTeacherSetup ? 'teacher_setup' : 'teacher_login')}
            className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
          >
            Teacher Portal
          </button>
        </nav>
        <button
          type="button"
          onClick={() => switchMode('student_register')}
          className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
        >
          Create Account
        </button>
      </header>

      <main className="flex-1 w-full max-w-6xl mx-auto px-6 pb-12 pt-2 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-2xl overflow-hidden items-stretch">
          {/* Left architectural visual column */}
          <div className="lg:col-span-5 relative min-h-[280px] lg:min-h-[600px] bg-slate-900 overflow-hidden">
            {!imgFailed ? (
              <img
                src={HERO_IMAGE_PATH}
                alt="Bright modern university library study table with mathematics and physics notebooks"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover lg:h-full"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-slate-800 via-slate-900 to-blue-950 flex items-center justify-center p-10">
                <BookOpenCheck className="w-16 h-16 text-slate-400" strokeWidth={1.25} />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/40 to-transparent flex flex-col justify-end p-8">
              <p className="text-xs font-medium text-slate-200 tracking-wide">
                Five Core Subjects · Adaptive Mastery · Strict Cycle Control
              </p>
              <h1 className="mt-2 font-display text-3xl font-semibold text-white leading-tight [text-wrap:balance]">
                Master every concept without repeating a question.
              </h1>
              <p className="mt-3 text-sm text-slate-200 leading-relaxed max-w-sm">
                Bayesian Knowledge Tracing and Expected Information Gain choose the most informative unattempted question from teacher-approved reference banks.
              </p>
            </div>
          </div>

          {/* Right auth form column */}
          <div className="lg:col-span-7 p-8 sm:p-12 flex flex-col justify-center">
            <div className="max-w-md w-full mx-auto">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg mb-8">
                <button
                  type="button"
                  onClick={() => switchMode('student_login')}
                  className={`flex-1 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-2 ${
                    mode === 'student_login' || mode === 'student_register'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <GraduationCap className="w-4 h-4" />
                  Student
                </button>
                <button
                  type="button"
                  onClick={() => switchMode(needsTeacherSetup ? 'teacher_setup' : 'teacher_login')}
                  className={`flex-1 py-2 px-3 text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-2 ${
                    mode === 'teacher_login' || mode === 'teacher_setup'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  Teacher
                </button>
              </div>

              {mode === 'student_login' && (
                <>
                  <h2 className="font-display text-2xl font-semibold text-slate-900">
                    Sign in as a student
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    Resume your independent question cycle across all five subjects.
                  </p>
                </>
              )}
              {mode === 'student_register' && (
                <>
                  <h2 className="font-display text-2xl font-semibold text-slate-900">
                    Register a student account
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    Start Cycle 1 with personalized mastery tracking and misconception feedback.
                  </p>
                </>
              )}
              {mode === 'teacher_login' && (
                <>
                  <h2 className="font-display text-2xl font-semibold text-slate-900">
                    Teacher portal sign in
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    Upload reference materials, approve generated questions, and monitor student cycles.
                  </p>
                </>
              )}
              {mode === 'teacher_setup' && (
                <>
                  <h2 className="font-display text-2xl font-semibold text-slate-900">
                    First-run teacher setup
                  </h2>
                  <p className="mt-1.5 text-sm text-slate-600">
                    No instructor account exists yet. Create the primary teacher account to manage approvals and reference materials.
                  </p>
                </>
              )}

              {error && (
                <div
                  role="alert"
                  className="mt-5 px-4 py-3 text-sm text-rose-800 bg-rose-50 border border-rose-200 rounded-lg"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                {(mode === 'student_register' || mode === 'teacher_setup') && (
                  <div>
                    <label htmlFor="full-name" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Full name
                    </label>
                    <input
                      id="full-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={mode === 'teacher_setup' ? 'Dr. Elena Rivera' : 'Aarav Patel'}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                )}

                {mode === 'teacher_login' && passcodeMode ? (
                  <div>
                    <label htmlFor="teacher-passcode" className="block text-sm font-medium text-slate-700 mb-1.5">
                      Teacher passcode
                    </label>
                    <input
                      id="teacher-passcode"
                      type="password"
                      required
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      placeholder="Enter faculty passcode"
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                  </div>
                ) : (
                  <>
                    <div>
                      <label htmlFor="email" className="block text-sm font-medium text-slate-700 mb-1.5">
                        Email address
                      </label>
                      <input
                        id="email"
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={
                          mode === 'teacher_setup' || mode === 'teacher_login'
                            ? 'instructor@university.edu'
                            : 'student@university.edu'
                        }
                        className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                    <div>
                      <label htmlFor="password" className="block text-sm font-medium text-slate-700 mb-1.5">
                        Password
                      </label>
                      <input
                        id="password"
                        type="password"
                        required
                        minLength={mode === 'teacher_setup' ? 8 : 6}
                        autoComplete={
                          mode === 'student_register' || mode === 'teacher_setup'
                            ? 'new-password'
                            : 'current-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'teacher_setup' ? 'At least 8 characters' : 'At least 6 characters'
                        }
                        className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full mt-2 py-2.5 px-4 text-sm font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors"
                >
                  {submitting
                    ? 'Please wait...'
                    : mode === 'student_register'
                      ? 'Create Student Account'
                      : mode === 'teacher_setup'
                        ? 'Complete Teacher Setup'
                        : 'Sign In'}
                </button>
              </form>

              <div className="mt-6 pt-5 border-t border-slate-200 flex items-center justify-between gap-4 text-sm text-slate-600">
                {mode === 'student_login' && (
                  <>
                    <span>New student?</span>
                    <button
                      type="button"
                      onClick={() => switchMode('student_register')}
                      className="font-medium text-blue-700 hover:text-blue-800"
                    >
                      Register an account
                    </button>
                  </>
                )}
                {mode === 'student_register' && (
                  <>
                    <span>Already registered?</span>
                    <button
                      type="button"
                      onClick={() => switchMode('student_login')}
                      className="font-medium text-blue-700 hover:text-blue-800"
                    >
                      Sign in instead
                    </button>
                  </>
                )}
                {(mode === 'teacher_login' || mode === 'teacher_setup') && (
                  <span>
                    {needsTeacherSetup
                      ? 'This one-time setup locks automatically once the first teacher account is created.'
                      : 'Only teacher accounts can approve questions or upload reference materials.'}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
