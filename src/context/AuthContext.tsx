import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AuthChangeEvent, Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { logActivity, logProfileChanges } from '../lib/activity';
import { isRecoveryInProgress, markRecoveryPending } from '../lib/auth';
import type { Profile, ProfileUpdate, UserRole } from '../types/domain';
import { getErrorMessage } from '../utils/errors';

interface SignUpInput {
  email: string;
  password: string;
  firstName: string;
  middleName?: string;
  lastName: string;
  mobileNumber?: string;
}

interface AuthResult {
  error: string | null;
}
interface SignInResult extends AuthResult {
  /** True when the email address has not been verified yet. */
  unverified?: boolean;
}
interface SignUpResult extends AuthResult {
  /** True when Supabase sent a confirmation email (no session yet). */
  needsEmailVerification?: boolean;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: Profile | null;
  role: UserRole | null;
  /** True until the session and (if signed in) the profile have been loaded. */
  loading: boolean;
  profileError: string | null;
  sessionMessage: string | null;
  sessionWarning: string | null;
  sessionStatus: 'checking' | 'active' | 'signed_out';
  isVerified: boolean;
  pinVerified: boolean;
  isSigningOut: boolean;
  markPinVerified: () => void;
  signUp: (input: SignUpInput) => Promise<SignUpResult>;
  signIn: (email: string, password: string) => Promise<SignInResult>;
  signOut: () => Promise<void>;
  resendVerification: (email: string) => Promise<AuthResult>;
  refreshSession: () => Promise<AuthResult>;
  refreshProfile: () => Promise<void>;
  /** Re-reads the auth user (email, pending email change) and the profile row so the UI reflects saved changes. */
  refreshAccount: () => Promise<AuthResult>;
  updateProfile: (changes: ProfileUpdate) => Promise<AuthResult>;
  updatePassword: (newPassword: string) => Promise<AuthResult>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const redirectUrl = () => `${window.location.origin}/auth/callback`;
const PIN_VERIFIED_USER_STORAGE_KEY = 'aniyaman_pin_verified_user_id';
const pinVerifiedStorageKey = (userId: string) => `aniyaman_pin_verified:${userId}`;
const SESSION_MIGRATION_WARNING =
  'Single-device protection is not available yet. Run supabase/migrations/20261126000000_single_active_session.sql in the Supabase SQL Editor.';

function getVerifiedPinUserId(): string | null {
  const userId = window.sessionStorage.getItem(PIN_VERIFIED_USER_STORAGE_KEY);
  return userId && window.sessionStorage.getItem(pinVerifiedStorageKey(userId)) === 'true' ? userId : null;
}

function clearPinVerification(userId: string | null): void {
  if (!userId) return;
  window.sessionStorage.removeItem(pinVerifiedStorageKey(userId));
  if (window.sessionStorage.getItem(PIN_VERIFIED_USER_STORAGE_KEY) === userId) {
    window.sessionStorage.removeItem(PIN_VERIFIED_USER_STORAGE_KEY);
  }
}

function isSessionMigrationMissing(error: unknown): boolean {
  const code = typeof error === 'object' && error && 'code' in error ? String((error as { code: unknown }).code) : '';
  const message = getErrorMessage(error);
  return ['PGRST202', 'PGRST204', '42P01', '42703', '42883'].includes(code) ||
    /schema cache|could not find the function|function .* does not exist|relation .* does not exist|column .* does not exist/i.test(message);
}

function sessionVerificationWarning(error: unknown): string {
  return isSessionMigrationMissing(error)
    ? SESSION_MIGRATION_WARNING
    : 'We could not verify this session right now. You remain signed in, and AniYaman will retry automatically.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [initializing, setInitializing] = useState(true);
  const [sessionStatus, setSessionStatus] = useState<'checking' | 'active' | 'signed_out'>('checking');
  const [sessionMessage, setSessionMessage] = useState<string | null>(null);
  const [sessionWarning, setSessionWarning] = useState<string | null>(null);
  const [authChange, setAuthChange] = useState<{ event: AuthChangeEvent; session: Session | null } | null>(null);
  const authChangeRevision = useRef(0);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoadedForUserId, setProfileLoadedForUserId] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [pinVerifiedUserId, setPinVerifiedUserId] = useState<string | null>(() => getVerifiedPinUserId());
  const [isSigningOut, setIsSigningOut] = useState(false);
  const activePinUserId = useRef<string | null>(null);
  const sessionUserIdRef = useRef<string | null>(null);
  const signingOutRef = useRef(false);
  const sessionOperation = useRef<Promise<void>>(Promise.resolve());

  // Session bootstrap + subscription. (Never call supabase from inside the callback itself.)
  useEffect(() => {
    let mounted = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      sessionUserIdRef.current = data.session?.user.id ?? null;
      setSession(data.session);
      setSessionStatus(data.session ? 'checking' : 'signed_out');
      if (authChangeRevision.current === 0) {
        authChangeRevision.current += 1;
        setAuthChange({ event: 'INITIAL_SESSION', session: data.session });
      }
      setInitializing(false);
    });
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, next) => {
      // Tapped the reset link in the email: remember it so /reset-password opens on the new-password step.
      if (event === 'PASSWORD_RECOVERY' && next) markRecoveryPending(next.user.email);
      setSession(next);
      const nextUserId = next?.user.id ?? null;
      const storedVerifiedUserId = window.sessionStorage.getItem(PIN_VERIFIED_USER_STORAGE_KEY);
      if (event === 'SIGNED_OUT') {
        clearPinVerification(activePinUserId.current);
        if (storedVerifiedUserId !== activePinUserId.current) clearPinVerification(storedVerifiedUserId);
        activePinUserId.current = null;
        setPinVerifiedUserId(null);
        setProfile(null);
        setProfileLoadedForUserId(null);
        setProfileError(null);
      } else if (nextUserId) {
        const previousUserId = activePinUserId.current ?? storedVerifiedUserId;
        if (previousUserId && previousUserId !== nextUserId) clearPinVerification(previousUserId);
        activePinUserId.current = nextUserId;
        const verified = window.sessionStorage.getItem(pinVerifiedStorageKey(nextUserId)) === 'true';
        if (verified) {
          window.sessionStorage.setItem(PIN_VERIFIED_USER_STORAGE_KEY, nextUserId);
        }
        setPinVerifiedUserId(verified ? nextUserId : null);
      } else {
        setPinVerifiedUserId(null);
      }
      // Token refreshes, profile/credential updates and a same-user email-OTP sign-in must not flip the
      // session back to 'checking': that swaps the page for a loader and wipes open forms and modals.
      const sameUser = !!nextUserId && sessionUserIdRef.current === nextUserId;
      sessionUserIdRef.current = nextUserId;
      const keepActive = sameUser && event !== 'INITIAL_SESSION';
      setSessionStatus((current) => (next ? (keepActive && current === 'active' ? 'active' : 'checking') : 'signed_out'));
      if (event === 'SIGNED_IN' && !keepActive) {
        setSessionMessage(null);
        setSessionWarning(null);
      }
      authChangeRevision.current += 1;
      setAuthChange({ event, session: next });
      setInitializing(false);
    });
    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  const expireSession = useCallback(async (message: string) => {
    clearPinVerification(activePinUserId.current);
    activePinUserId.current = null;
    setPinVerifiedUserId(null);
    setSessionMessage(message);
    setSessionWarning(null);
    setSession(null);
    setSessionStatus('signed_out');
    setProfile(null);
    setProfileLoadedForUserId(null);
    await supabase.auth.signOut({ scope: 'local' });
  }, []);

  useEffect(() => {
    if (!authChange?.session) return;

    let cancelled = false;
    const shouldClaim = authChange.event === 'SIGNED_IN';
    const registerInitial = authChange.event === 'INITIAL_SESSION';
    // A password-recovery session (verifyOtp type 'recovery' or the email link) is not a normal sign-in.
    // It gets a brand-new session id, so the single-device check would call it "another device",
    // sign it out and leave Step 3 with no session. Let it live until the reset finishes or is cancelled.
    const isRecoverySession =
      authChange.event === 'PASSWORD_RECOVERY' ||
      (isRecoveryInProgress() && window.location.pathname.startsWith('/reset-password'));
    if (isRecoverySession) {
      setSessionStatus('active');
      setSessionMessage(null);
      setSessionWarning(null);
      return;
    }
    const validate = async () => {
      const result = shouldClaim
        ? await supabase.rpc('claim_active_auth_session')
        : registerInitial
          ? await supabase.rpc('register_initial_auth_session')
          : await supabase.rpc('is_current_auth_session');
      if (cancelled) return;
      if (result.error) {
        setSessionStatus('active');
        setSessionWarning(sessionVerificationWarning(result.error));
        return;
      }
      if (result.data === false) {
        await expireSession(
          'Your account was signed in on another device. Please sign in again to continue on this device.',
        );
        return;
      }
      if (result.data === null && !shouldClaim) {
        const registration = await supabase.rpc('register_initial_auth_session');
        if (cancelled) return;
        if (registration.error) {
          setSessionStatus('active');
          setSessionWarning(sessionVerificationWarning(registration.error));
          return;
        }
        if (registration.data === false) {
          await expireSession(
            'Your account was signed in on another device. Please sign in again to continue on this device.',
          );
          return;
        }
        if (registration.data === null) {
          setSessionStatus('active');
          setSessionWarning('Your session could not be confirmed yet. AniYaman will retry automatically.');
          return;
        }
      } else if (result.data === null) {
        setSessionStatus('active');
        setSessionWarning('Your session could not be confirmed yet. AniYaman will retry automatically.');
        return;
      }
      setSessionStatus('active');
      setSessionMessage(null);
      setSessionWarning(null);
    };

    const queued = sessionOperation.current.then(validate, validate);
    sessionOperation.current = queued.then(() => undefined, () => undefined);
    void queued.catch((error: unknown) => {
      if (!cancelled) {
        setSessionStatus('active');
        setSessionWarning(sessionVerificationWarning(error));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [authChange, expireSession]);

  useEffect(() => {
    if (!session || sessionStatus !== 'active') return;
    let checking = false;
    let cancelled = false;
    const check = async () => {
      if (checking || cancelled) return;
      if (isRecoveryInProgress() && window.location.pathname.startsWith('/reset-password')) return;
      checking = true;
      try {
        const { data, error } = await supabase.rpc('is_current_auth_session');
        if (cancelled) return;
        if (error) {
          setSessionWarning(sessionVerificationWarning(error));
          return;
        }
        if (data === false) {
          await expireSession(
            'Your account was signed in on another device. Please sign in again to continue on this device.',
          );
          return;
        }
        if (data === null) {
          const registration = await supabase.rpc('register_initial_auth_session');
          if (cancelled) return;
          if (registration.error) {
            setSessionWarning(sessionVerificationWarning(registration.error));
          } else if (registration.data === false) {
            await expireSession(
              'Your account was signed in on another device. Please sign in again to continue on this device.',
            );
          } else if (registration.data === true) {
            setSessionWarning(null);
          } else {
            setSessionWarning('Your session could not be confirmed yet. AniYaman will retry automatically.');
          }
          return;
        }
        setSessionWarning(null);
      } catch (error) {
        if (!cancelled) {
          setSessionWarning(sessionVerificationWarning(error));
        }
      } finally {
        checking = false;
      }
    };
    const interval = window.setInterval(() => void check(), 15_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', onVisibilityChange);
    };
  }, [session, sessionStatus, expireSession]);

  const userId = session?.user.id ?? null;
  const profileEmail = profile?.email.toLowerCase();

  const loadProfile = useCallback(async (id: string) => {
    const { data, error } = await supabase.from('profiles').select('*').eq('id', id).maybeSingle();
    if (error) throw error;
    return data;
  }, []);

  // Load the profile whenever the signed-in user changes.
  useEffect(() => {
    if (!userId) return;
    if (sessionStatus !== 'active') return;
    let cancelled = false;
    loadProfile(userId)
      .then((data) => {
        if (cancelled) return;
        setProfile(data);
        setProfileLoadedForUserId(userId);
        setProfileError(data ? null : 'We could not find your profile.');
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setProfileError(getErrorMessage(err));
          setProfileLoadedForUserId(userId);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, sessionStatus, loadProfile]);
  const profileLoading = !!userId && profileLoadedForUserId !== userId;

  const signUp = useCallback<AuthContextValue['signUp']>(async (input) => {
    const { data, error } = await supabase.auth.signUp({
      email: input.email.trim().toLowerCase(),
      password: input.password,
      options: {
        emailRedirectTo: redirectUrl(),
        // Read by the handle_new_user() trigger. Role is always 'borrower'.
        data: {
          first_name: input.firstName.trim(),
          middle_name: input.middleName?.trim() ?? '',
          last_name: input.lastName.trim(),
          mobile_number: input.mobileNumber ?? '',
        },
      },
    });
    if (error) return { error: getErrorMessage(error) };
    // Supabase hides duplicate confirmed emails by returning a user with no identities.
    if (data.user && data.user.identities?.length === 0) {
      return { error: 'An account with this email already exists. Try signing in instead.' };
    }
    return { error: null, needsEmailVerification: !data.session };
  }, []);

  const signIn = useCallback<AuthContextValue['signIn']>(async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
    if (!error) {
      logActivity('Signed in', 'security', 'Password sign-in completed successfully.');
      return { error: null };
    }
    const unverified = error.code === 'email_not_confirmed' || /not confirmed/i.test(error.message);
    return { error: getErrorMessage(error), unverified };
  }, []);

  const signOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setIsSigningOut(true);
    const signingOutUserId = userId ?? activePinUserId.current;
    clearPinVerification(signingOutUserId);
    activePinUserId.current = null;
    setPinVerifiedUserId(null);
    setSessionMessage(null);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setSession(null);
      setProfile(null);
      setProfileLoadedForUserId(null);
      setProfileError(null);
      setSessionStatus('signed_out');
      setSessionWarning(null);
    } catch (error) {
      if (signingOutUserId && session?.user.id === signingOutUserId) {
        activePinUserId.current = signingOutUserId;
      }
      throw error;
    } finally {
      signingOutRef.current = false;
      setIsSigningOut(false);
    }
  }, [session, userId]);

  const resendVerification = useCallback<AuthContextValue['resendVerification']>(async (email) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email: email.trim().toLowerCase(),
      options: { emailRedirectTo: redirectUrl() },
    });
    return { error: error ? getErrorMessage(error) : null };
  }, []);

  const refreshSession = useCallback<AuthContextValue['refreshSession']>(async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) return { error: getErrorMessage(error) };
      if (data.session) setSession(data.session);
      return { error: null };
    } catch (error) {
      return { error: getErrorMessage(error) };
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!userId) return;
    try {
      setProfile(await loadProfile(userId));
    } catch (err) {
      setProfileError(getErrorMessage(err));
    }
  }, [userId, loadProfile]);

  const refreshAccount = useCallback<AuthContextValue['refreshAccount']>(async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error) return { error: getErrorMessage(error) };
      if (data.session) setSession(data.session);
      if (userId) {
        setProfile(await loadProfile(userId));
        setProfileError(null);
      }
      return { error: null };
    } catch (error) {
      return { error: getErrorMessage(error) };
    }
  }, [userId, loadProfile]);

  const updateProfile = useCallback<AuthContextValue['updateProfile']>(
    async (changes) => {
      if (!userId) return { error: 'You are not signed in.' };
      const { data, error } = await supabase.from('profiles').update(changes).eq('id', userId).select('*').single();
      if (error) return { error: getErrorMessage(error) };
      setProfile(data);
      setProfileError(null);
      logProfileChanges(changes);
      return { error: null };
    },
    [userId],
  );

  useEffect(() => {
    const email = session?.user.email?.trim().toLowerCase();
    if (!userId || !profileEmail || !email || profileEmail === email) return;

    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await supabase.from('profiles').update({ email }).eq('id', userId).select('*').single();
        if (cancelled) return;
        if (error) {
          setProfileError(getErrorMessage(error));
          return;
        }
        setProfile(data);
        setProfileError(null);
        logActivity('Login email updated', 'profile', 'Login email was synchronized after confirmation.');
      } catch (error) {
        if (!cancelled) setProfileError(getErrorMessage(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, session?.user.email, profileEmail]);

  const updatePassword = useCallback<AuthContextValue['updatePassword']>(async (newPassword) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (!error) logActivity('Password changed', 'security', 'Account password was changed.');
    if (!error) return { error: null };
    const raw = `${(error as { code?: string }).code ?? ''} ${error.message}`;
    if (/same_password|different from the old password/i.test(raw)) return { error: 'Choose a password you have not used before.' };
    if (/session.*(missing|not found)|not authenticated|jwt/i.test(raw)) return { error: 'Your reset session expired. Request a new code and try again.' };
    return { error: getErrorMessage(error) };
  }, []);

  const markPinVerified = useCallback(() => {
    if (!userId || signingOutRef.current || activePinUserId.current !== userId) {
      throw new Error('You must be signed in to verify your PIN.');
    }
    window.sessionStorage.setItem(pinVerifiedStorageKey(userId), 'true');
    window.sessionStorage.setItem(PIN_VERIFIED_USER_STORAGE_KEY, userId);
    activePinUserId.current = userId;
    setPinVerifiedUserId(userId);
  }, [userId]);

  const pinVerified = !!userId && pinVerifiedUserId === userId;
  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      profile,
      role: profile?.role ?? null,
      loading: initializing || (!!userId && (profileLoading || sessionStatus !== 'active')),
      profileError,
      sessionMessage,
      sessionWarning,
      sessionStatus,
      isVerified: !!session?.user.email_confirmed_at,
      pinVerified,
      isSigningOut,
      markPinVerified,
      signUp,
      signIn,
      signOut,
      resendVerification,
      refreshSession,
      refreshProfile,
      refreshAccount,
      updateProfile,
      updatePassword,
    }),
    [session, profile, initializing, userId, profileLoading, sessionStatus, profileError, sessionMessage, sessionWarning, pinVerified, isSigningOut, signUp, signIn, signOut, resendVerification, refreshSession, refreshProfile, refreshAccount, updateProfile, updatePassword, markPinVerified],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>.');
  return ctx;
}
