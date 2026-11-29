import { useEffect, useMemo, useRef, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { Alert, Badge, Button, Card, Display, Field, Spinner, TextInput } from '../../components/ui';
import Icon from '../../components/Icon';
import ProfileAvatar from '../../components/ProfileAvatar';
import SecurityPinModal, { type SecurityCommitProof } from '../../components/SecurityPinModal';
import { PasswordChecklist } from '../../components/RecoverySteps';
import { useAuth } from '../../context/AuthContext';
import { useQuery } from '../../hooks/useQuery';
import { STORAGE_BUCKETS, sanitizeFileName, supabase } from '../../lib/supabase';
import { logActivity } from '../../lib/activity';
import { saveSecurityPin } from '../../lib/auth';
import { ROLE_LABELS } from '../../types/roles';
import type { Profile as ProfileRow } from '../../types/domain';
import { formatDate, phToday } from '../../utils/dates';
import { getErrorMessage, getPinServiceErrorMessage } from '../../utils/errors';
import {
  collectErrors,
  hasErrors,
  normalizeMobile,
  nullIfBlank,
  validateBirthDate,
  validateEmail,
  validateMobile,
  validateName,
  validatePassword,
  validatePin,
  validatePostalCode,
  validateRequiredText,
  type FieldErrors,
} from '../../utils/validators';

/* ---------- Section 1: personal details (saved directly) ---------- */
interface PersonalForm {
  firstName: string;
  middleName: string;
  lastName: string;
  mobile: string;
  birthDate: string;
  addressLine: string;
  barangay: string;
  city: string;
  province: string;
  postalCode: string;
}
type PersonalKey = keyof PersonalForm;

const EMPTY_PERSONAL: PersonalForm = {
  firstName: '',
  middleName: '',
  lastName: '',
  mobile: '',
  birthDate: '',
  addressLine: '',
  barangay: '',
  city: '',
  province: '',
  postalCode: '',
};

function personalFromProfile(profile: ProfileRow | null): PersonalForm {
  if (!profile) return EMPTY_PERSONAL;
  return {
    firstName: profile.first_name,
    middleName: profile.middle_name ?? '',
    lastName: profile.last_name,
    mobile: profile.mobile_number ?? '',
    birthDate: profile.birth_date ?? '',
    addressLine: profile.address_line ?? '',
    barangay: profile.barangay ?? '',
    city: profile.city_municipality ?? '',
    province: profile.province ?? '',
    postalCode: profile.postal_code ?? '',
  };
}

/* ---------- Section 2: account & security (PIN-gated) ---------- */
interface SecurityForm {
  email: string;
  newPassword: string;
  confirmPassword: string;
  newPin: string;
  confirmPin: string;
}
type SecurityKey = keyof SecurityForm;

type Banner = { tone: 'success' | 'error' | 'info'; text: string };

const sameValues = <T extends object>(a: T, b: T) => (Object.keys(a) as (keyof T)[]).every((key) => a[key] === b[key]);
const digitsOnly = (value: string) => value.replace(/\D/g, '').slice(0, 6);

/**
 * Form state that follows its saved baseline (profile row, auth email) until the person starts typing,
 * so background syncs never overwrite unsaved edits.
 */
function useBaselineForm<T extends object>(baseline: T): [T, Dispatch<SetStateAction<T>>] {
  const [form, setForm] = useState<T>(baseline);
  const previous = useRef(baseline);
  useEffect(() => {
    const old = previous.current;
    previous.current = baseline;
    if (old === baseline) return;
    setForm((current) => (sameValues(current, old) ? baseline : current));
  }, [baseline]);
  return [form, setForm];
}

function Toast({ toast, onDismiss }: { toast: Banner | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(onDismiss, 6000);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-[70] flex justify-center sm:inset-x-auto sm:right-4 sm:w-96">
      <div className="pointer-events-auto flex w-full min-w-0 items-start gap-2 rounded-xl bg-surface shadow-2xl">
        <Alert tone={toast.tone} className="min-w-0 flex-1 break-words">{toast.text}</Alert>
        <button type="button" aria-label="Dismiss message" onClick={onDismiss} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-muted hover:text-forest">
          <Icon name="x" className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function PasswordInput({ id, value, onChange, label }: { id: string; value: string; onChange: (value: string) => void; label: string }) {
  const [shown, setShown] = useState(false);
  return (
    <div className="relative">
      <TextInput id={id} className="pr-12" type={shown ? 'text' : 'password'} autoComplete="new-password" value={value} onChange={(event) => onChange(event.target.value)} />
      <button type="button" aria-label={shown ? `Hide ${label}` : `Show ${label}`} onClick={() => setShown((current) => !current)} className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center text-ink-muted hover:text-forest">
        <Icon name={shown ? 'eyeOff' : 'eye'} className="h-4 w-4" />
      </button>
    </div>
  );
}

export default function Profile() {
  const { user, profile, profileError, sessionStatus, sessionWarning, refreshProfile, refreshAccount, updateProfile, updatePassword } = useAuth();
  const pinStatus = useQuery(async () => {
    if (!user) return false;
    const { data, error } = await supabase.rpc('get_borrower_pin_status');
    if (error) throw error;
    return data;
  }, [user?.id]);

  const [toast, setToast] = useState<Banner | null>(null);
  const dismissToast = useMemo(() => () => setToast(null), []);

  /* Section 1 */
  const personalBaseline = useMemo(() => personalFromProfile(profile), [profile]);
  const [personal, setPersonal] = useBaselineForm(personalBaseline);
  const [personalErrors, setPersonalErrors] = useState<FieldErrors<PersonalKey>>({});
  const [personalBanner, setPersonalBanner] = useState<Banner | null>(null);
  const [personalSaving, setPersonalSaving] = useState(false);
  const personalLock = useRef(false);

  /* Section 2 */
  const currentEmail = user?.email ?? profile?.email ?? '';
  const securityBaseline = useMemo<SecurityForm>(
    () => ({ email: currentEmail, newPassword: '', confirmPassword: '', newPin: '', confirmPin: '' }),
    [currentEmail],
  );
  const [security, setSecurity] = useBaselineForm(securityBaseline);
  const [securityErrors, setSecurityErrors] = useState<FieldErrors<SecurityKey>>({});
  const [securityBanner, setSecurityBanner] = useState<Banner | null>(null);
  const [pinModalOpen, setPinModalOpen] = useState(false);

  /* Avatar */
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarSaving, setAvatarSaving] = useState(false);
  const [avatarFileKey, setAvatarFileKey] = useState(0);
  const avatarLock = useRef(false);

  useEffect(() => {
    if (!avatarPreview) return;
    return () => URL.revokeObjectURL(avatarPreview);
  }, [avatarPreview]);

  const emailChanged = security.email.trim().toLowerCase() !== currentEmail.trim().toLowerCase();
  const pendingEmail = (user as { new_email?: string } | null)?.new_email ?? null;

  function changePersonal(key: PersonalKey, value: string) {
    setPersonal((current) => ({ ...current, [key]: value }));
    setPersonalBanner(null);
    if (personalErrors[key]) setPersonalErrors((current) => ({ ...current, [key]: undefined }));
  }

  function changeSecurity(key: SecurityKey, value: string) {
    setSecurity((current) => ({ ...current, [key]: value }));
    setSecurityBanner((current) => (current?.tone === 'error' ? null : current));
    if (securityErrors[key]) setSecurityErrors((current) => ({ ...current, [key]: undefined }));
  }

  /* ---------- Section 1: Save Profile (no PIN) ---------- */
  async function handleSaveProfile(event: FormEvent) {
    event.preventDefault();
    if (personalLock.current) return;
    personalLock.current = true;
    try {
      const found = collectErrors<PersonalKey>({
        firstName: validateName(personal.firstName, 'first name'),
        middleName: validateName(personal.middleName, 'middle name', false),
        lastName: validateName(personal.lastName, 'last name'),
        mobile: validateMobile(personal.mobile),
        birthDate: validateBirthDate(personal.birthDate),
        addressLine: validateRequiredText(personal.addressLine, 'your street address', 3, 200),
        barangay: validateRequiredText(personal.barangay, 'your barangay', 2, 100),
        city: validateRequiredText(personal.city, 'your city or municipality', 2, 100),
        province: validateRequiredText(personal.province, 'your province', 2, 100),
        postalCode: validatePostalCode(personal.postalCode),
      });
      setPersonalErrors(found);
      if (hasErrors(found)) {
        setPersonalBanner({ tone: 'error', text: 'Please fix the highlighted fields and try again.' });
        document.getElementById(`profile-${(Object.keys(found) as PersonalKey[])[0]}`)?.focus();
        return;
      }

      const clean: PersonalForm = {
        firstName: personal.firstName.trim(),
        middleName: personal.middleName.trim(),
        lastName: personal.lastName.trim(),
        mobile: normalizeMobile(personal.mobile),
        birthDate: personal.birthDate,
        addressLine: personal.addressLine.trim(),
        barangay: personal.barangay.trim(),
        city: personal.city.trim(),
        province: personal.province.trim(),
        postalCode: personal.postalCode.trim(),
      };
      if (sameValues(clean, personalBaseline)) {
        setPersonal(clean);
        setPersonalBanner({ tone: 'info', text: 'No changes to save.' });
        return;
      }

      setPersonalSaving(true);
      setPersonalBanner(null);
      const result = await updateProfile({
        first_name: clean.firstName,
        middle_name: nullIfBlank(clean.middleName),
        last_name: clean.lastName,
        mobile_number: clean.mobile,
        birth_date: clean.birthDate,
        address_line: clean.addressLine,
        barangay: clean.barangay,
        city_municipality: clean.city,
        province: clean.province,
        postal_code: nullIfBlank(clean.postalCode),
      });
      if (result.error) {
        setPersonalBanner({ tone: 'error', text: `We could not save your profile. ${result.error}` });
        return;
      }
      // updateProfile already replaced the profile in AuthContext with the saved row.
      setPersonal(clean);
      setPersonalBanner({ tone: 'success', text: 'Profile saved.' });
      setToast({ tone: 'success', text: 'Profile saved successfully.' });
    } catch (error) {
      setPersonalBanner({ tone: 'error', text: `We could not save your profile. ${getErrorMessage(error)}` });
    } finally {
      personalLock.current = false;
      setPersonalSaving(false);
    }
  }

  /* ---------- Section 2: Update Security (validate → PIN modal → commit) ---------- */
  function handleUpdateSecurity(event: FormEvent) {
    event.preventDefault();
    setSecurityBanner(null);
    const wantsPassword = !!security.newPassword || !!security.confirmPassword;
    const wantsPin = !!security.newPin || !!security.confirmPin;
    const found = collectErrors<SecurityKey>({
      email: validateEmail(security.email),
      newPassword: wantsPassword ? validatePassword(security.newPassword) : null,
      confirmPassword: wantsPassword && security.newPassword !== security.confirmPassword ? 'Passwords do not match.' : null,
      newPin: wantsPin ? validatePin(security.newPin, 'new PIN') : null,
      confirmPin: wantsPin && security.newPin !== security.confirmPin ? 'PINs do not match.' : null,
    });
    setSecurityErrors(found);
    if (hasErrors(found)) {
      document.getElementById(`security-${(Object.keys(found) as SecurityKey[])[0]}`)?.focus();
      return;
    }
    if (!emailChanged && !wantsPassword && !wantsPin) {
      setSecurityBanner({ tone: 'info', text: 'Nothing to update. Change your email, password or PIN first.' });
      return;
    }
    setPinModalOpen(true);
  }

  const changeSummary = [emailChanged && 'email address', security.newPassword && 'password', security.newPin && 'Security PIN'].filter(
    (item): item is string => !!item,
  );

  /** Runs after the PIN gate. Order: password, email, then PIN (the credential used to verify goes last). */
  async function commitSecurity(proof: SecurityCommitProof): Promise<string | null> {
    const newEmail = security.email.trim().toLowerCase();
    const applied: string[] = [];
    let failure: string | null = null;
    let emailSynced = false;
    let emailRequested = false;

    try {
      if (security.newPassword) {
        const result = await updatePassword(security.newPassword);
        if (result.error) failure = `Password: ${result.error}`;
        else applied.push('password');
      }

      if (!failure && emailChanged) {
        const { data, error } = await supabase.auth.updateUser({ email: newEmail });
        if (error) {
          failure = `Email: ${getErrorMessage(error)}`;
        } else {
          emailRequested = true;
          applied.push('email request');
          logActivity('Login email change requested', 'security', 'A login email change was requested and needs confirmation.');
          if (data.user?.email?.toLowerCase() === newEmail) {
            const sync = await updateProfile({ email: newEmail });
            if (sync.error) failure = `Your login email changed, but the profile email could not be synchronized. ${sync.error}`;
            else emailSynced = true;
          }
        }
      }

      if (proof.pinApplied) {
        applied.push('PIN');
      } else if (!failure && security.newPin) {
        const ok = await saveSecurityPin(security.newPin, proof.currentPin);
        if (ok) {
          applied.push('PIN');
          logActivity('PIN changed', 'security', 'Six-digit Security PIN was changed.');
        } else {
          failure = 'PIN: the current PIN was not accepted, so the PIN was not changed.';
        }
      }
    } catch (error) {
      failure = getPinServiceErrorMessage(error);
    }

    // Sync AuthContext (auth user + profile) and the PIN badge, then clear every sensitive input that was applied.
    const synced = await refreshAccount();
    pinStatus.reload();
    setSecurity((current) => ({
      email: emailSynced ? newEmail : currentEmail,
      newPassword: applied.includes('password') ? '' : current.newPassword,
      confirmPassword: applied.includes('password') ? '' : current.confirmPassword,
      newPin: applied.includes('PIN') ? '' : current.newPin,
      confirmPin: applied.includes('PIN') ? '' : current.confirmPin,
    }));
    setSecurityErrors({});

    const notices: string[] = [];
    if (applied.includes('password')) notices.push('Password updated.');
    if (applied.includes('PIN')) notices.push('Security PIN updated.');
    if (emailRequested) {
      notices.push(
        emailSynced
          ? `Login email updated to ${newEmail}.`
          : `Check your new Gmail inbox (${newEmail}) and open the confirmation link. If Secure email change is enabled, also confirm from your old inbox. Your login email changes after you confirm.`,
      );
    }
    if (synced.error) notices.push(`Your screen could not be refreshed automatically. ${synced.error}`);

    if (failure) {
      const saved = notices.length ? `${notices.join(' ')} ` : '';
      setSecurityBanner({ tone: 'error', text: `${saved}Some changes were not saved. ${failure}` });
      setToast({ tone: 'error', text: applied.length ? 'Some security changes were not saved.' : 'Security settings were not updated.' });
    } else {
      setSecurityBanner({ tone: 'success', text: notices.join(' ') });
      setToast({ tone: 'success', text: 'Security settings updated.' });
    }
    return null;
  }

  async function handleAvatarUpload(file: File) {
    if (!user || avatarLock.current) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setPersonalBanner({ tone: 'error', text: 'Choose a JPEG, PNG or WebP image.' });
      setAvatarFileKey((key) => key + 1);
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setPersonalBanner({ tone: 'error', text: 'Choose an image smaller than 2 MB.' });
      setAvatarFileKey((key) => key + 1);
      return;
    }

    avatarLock.current = true;
    setAvatarSaving(true);
    setPersonalBanner(null);
    setAvatarPreview(URL.createObjectURL(file));
    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${user.id}/${crypto.randomUUID()}-${sanitizeFileName(`avatar.${extension}`)}`;
    try {
      const upload = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).upload(path, file, {
        contentType: file.type,
        upsert: false,
      });
      if (upload.error) throw upload.error;

      const result = await updateProfile({ avatar_path: path });
      if (result.error) {
        const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([path]);
        setPersonalBanner({
          tone: 'error',
          text: cleanup.error
            ? `${result.error} The newly uploaded picture could not be removed.`
            : result.error,
        });
        return;
      }

      const oldPath = profile?.avatar_path;
      if (oldPath) {
        const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([oldPath]);
        if (cleanup.error) {
          setPersonalBanner({ tone: 'error', text: `Profile picture updated, but the previous file could not be removed. ${cleanup.error.message}` });
          return;
        }
      }
      setPersonalBanner({ tone: 'success', text: 'Profile picture updated.' });
    } catch (error) {
      setPersonalBanner({ tone: 'error', text: getErrorMessage(error) });
    } finally {
      avatarLock.current = false;
      setAvatarSaving(false);
      setAvatarPreview(null);
      setAvatarFileKey((key) => key + 1);
    }
  }

  async function handleAvatarRemove() {
    const path = profile?.avatar_path;
    if (!path || avatarLock.current) return;
    avatarLock.current = true;
    setAvatarSaving(true);
    setPersonalBanner(null);
    try {
      const result = await updateProfile({ avatar_path: null });
      if (result.error) {
        setPersonalBanner({ tone: 'error', text: `We could not remove your profile picture. ${result.error}` });
        return;
      }
      const cleanup = await supabase.storage.from(STORAGE_BUCKETS.profileAvatars).remove([path]);
      setPersonalBanner(cleanup.error
        ? { tone: 'error', text: `Your profile picture was removed, but its file could not be deleted. ${cleanup.error.message}` }
        : { tone: 'success', text: 'Profile picture removed.' });
    } catch (error) {
      setPersonalBanner({ tone: 'error', text: `We could not remove your profile picture. ${getErrorMessage(error)}` });
    } finally {
      avatarLock.current = false;
      setAvatarSaving(false);
    }
  }

  const displayName = [profile?.first_name, profile?.middle_name, profile?.last_name].filter(Boolean).join(' ') || user?.email || 'Your account';
  const metadata = [
    currentEmail,
    profile?.mobile_number || [profile?.city_municipality, profile?.province].filter(Boolean).join(', '),
  ].filter(Boolean).join(' · ');
  const pinLabel = pinStatus.loading ? 'Checking' : pinStatus.error ? 'Unavailable' : pinStatus.data ? 'Configured' : 'Not configured';
  const sessionLabel = sessionWarning
    ? 'Needs attention'
    : sessionStatus === 'active'
      ? 'Protected'
      : sessionStatus === 'checking'
        ? 'Checking'
        : 'Signed out';

  return (
    <div className="min-w-0 max-w-full space-y-4 overflow-x-hidden">
      {profileError && (
        <Alert tone="error" title="Profile data could not be synchronized">
          <p>{profileError}</p>
          <Button type="button" variant="secondary" className="mt-3" onClick={() => void refreshProfile()}>Try again</Button>
        </Alert>
      )}

      <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:flex-row sm:items-center sm:p-5">
        <div className="relative h-20 w-20 shrink-0 self-start sm:self-center">
          <ProfileAvatar name={displayName} path={profile?.avatar_path} preview={avatarPreview} className="h-20 w-20 text-xl" />
          <label className="absolute inset-0 flex cursor-pointer items-center justify-center rounded-full bg-ink/0 text-transparent transition hover:bg-ink/45 hover:text-white focus-within:ring-2 focus-within:ring-crop" title="Change profile photo">
            {avatarSaving ? <Spinner className="h-5 w-5 text-white" /> : <Icon name="edit" className="h-5 w-5" />}
            <input
              key={avatarFileKey}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="sr-only"
              aria-label="Change profile photo"
              disabled={avatarSaving}
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void handleAvatarUpload(file);
              }}
            />
          </label>
          {profile?.avatar_path && (
            <button
              type="button"
              aria-label="Remove profile photo"
              title="Remove profile photo"
              disabled={avatarSaving}
              onClick={() => void handleAvatarRemove()}
              className="absolute -bottom-2 -right-2 inline-flex h-11 w-11 items-center justify-center rounded-full border-2 border-surface bg-white text-ink-muted shadow-sm transition hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
            >
              <Icon name="trash" className="h-4 w-4" />
            </button>
          )}
        </div>
        <div className="min-w-0 flex-1">
          <Display as="h1" className="break-words text-xl sm:text-2xl">{displayName}</Display>
          <p className="mt-1 min-w-0 break-all text-sm text-ink-muted">{metadata || 'Contact details not added'}</p>
          <div className="mt-2 flex min-w-0 flex-wrap items-center gap-2">
            {profile?.role && <Badge tone="green">{ROLE_LABELS[profile.role]}</Badge>}
            {profile && <Badge tone={profile.is_active ? 'green' : 'red'}>{profile.is_active ? 'Active' : 'Inactive'}</Badge>}
            <Badge tone={pinStatus.error ? 'red' : pinStatus.data ? 'green' : 'amber'}>PIN: {pinLabel}</Badge>
            <Badge tone={sessionWarning ? 'amber' : sessionStatus === 'active' ? 'green' : 'gray'}>Session: {sessionLabel}</Badge>
          </div>
          {profile?.created_at && <p className="mt-2 text-xs text-ink-muted">Member since {formatDate(profile.created_at)}</p>}
          {sessionWarning && <p className="mt-2 text-xs text-ink-muted">{sessionWarning}</p>}
        </div>
      </section>

      {/* Section 1 — Personal details: saved directly, no PIN. */}
      <Card className="min-w-0 !p-4 sm:!p-5">
        <form onSubmit={handleSaveProfile} noValidate className="min-w-0 space-y-4" aria-label="Personal details">
          <div>
            <Display as="h2" className="text-lg">Personal Details</Display>
            <p className="mt-1 text-sm text-ink-muted">Your name, contact and address. Changes save right away.</p>
          </div>
          {personalBanner && <Alert tone={personalBanner.tone}>{personalBanner.text}</Alert>}
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label="FIRST NAME" htmlFor="profile-firstName" error={personalErrors.firstName} required>
              <TextInput id="profile-firstName" autoComplete="given-name" invalid={!!personalErrors.firstName} value={personal.firstName} onChange={(event) => changePersonal('firstName', event.target.value)} />
            </Field>
            <Field label="LAST NAME" htmlFor="profile-lastName" error={personalErrors.lastName} required>
              <TextInput id="profile-lastName" autoComplete="family-name" invalid={!!personalErrors.lastName} value={personal.lastName} onChange={(event) => changePersonal('lastName', event.target.value)} />
            </Field>
            <Field label="MIDDLE NAME" htmlFor="profile-middleName" error={personalErrors.middleName}>
              <TextInput id="profile-middleName" autoComplete="additional-name" invalid={!!personalErrors.middleName} value={personal.middleName} onChange={(event) => changePersonal('middleName', event.target.value)} />
            </Field>
            <Field label="PHONE NUMBER" htmlFor="profile-mobile" error={personalErrors.mobile} required>
              <TextInput id="profile-mobile" className="tabular-nums" type="tel" autoComplete="tel" invalid={!!personalErrors.mobile} value={personal.mobile} onChange={(event) => changePersonal('mobile', event.target.value)} />
            </Field>
            <Field label="BIRTH DATE" htmlFor="profile-birthDate" error={personalErrors.birthDate} required>
              <TextInput id="profile-birthDate" className="h-11 w-full min-w-0 max-w-full tabular-nums" type="date" max={phToday()} invalid={!!personalErrors.birthDate} value={personal.birthDate} onChange={(event) => changePersonal('birthDate', event.target.value)} />
            </Field>
            <Field label="STREET / HOUSE / LOT" htmlFor="profile-addressLine" error={personalErrors.addressLine} required>
              <TextInput id="profile-addressLine" autoComplete="address-line1" invalid={!!personalErrors.addressLine} value={personal.addressLine} onChange={(event) => changePersonal('addressLine', event.target.value)} />
            </Field>
            <Field label="BARANGAY" htmlFor="profile-barangay" error={personalErrors.barangay} required>
              <TextInput id="profile-barangay" invalid={!!personalErrors.barangay} value={personal.barangay} onChange={(event) => changePersonal('barangay', event.target.value)} />
            </Field>
            <Field label="CITY / MUNICIPALITY" htmlFor="profile-city" error={personalErrors.city} required>
              <TextInput id="profile-city" autoComplete="address-level2" invalid={!!personalErrors.city} value={personal.city} onChange={(event) => changePersonal('city', event.target.value)} />
            </Field>
            <Field label="PROVINCE" htmlFor="profile-province" error={personalErrors.province} required>
              <TextInput id="profile-province" autoComplete="address-level1" invalid={!!personalErrors.province} value={personal.province} onChange={(event) => changePersonal('province', event.target.value)} />
            </Field>
            <Field label="POSTAL CODE" htmlFor="profile-postalCode" error={personalErrors.postalCode}>
              <TextInput id="profile-postalCode" className="tabular-nums" inputMode="numeric" autoComplete="postal-code" maxLength={4} invalid={!!personalErrors.postalCode} value={personal.postalCode} onChange={(event) => changePersonal('postalCode', event.target.value.replace(/\D/g, ''))} />
            </Field>
          </div>
          <div className="flex justify-end border-t border-line pt-4">
            <Button type="submit" className="w-full sm:w-auto" loading={personalSaving}>
              <Icon name="check" className="h-4 w-4" />
              Save Profile
            </Button>
          </div>
        </form>
      </Card>

      {/* Section 2 — Account & security: every change is confirmed with the current 6-digit PIN. */}
      <Card className="min-w-0 !p-4 sm:!p-5">
        <form onSubmit={handleUpdateSecurity} noValidate className="min-w-0 space-y-4" aria-label="Account and security settings">
          <div>
            <Display as="h2" className="text-lg">Account &amp; Security Settings</Display>
            <p className="mt-1 text-sm text-ink-muted">Login email, password and Security PIN. You&apos;ll confirm with your current 6-digit PIN before anything is saved.</p>
          </div>
          {securityBanner && <Alert tone={securityBanner.tone}>{securityBanner.text}</Alert>}
          {pendingEmail && (
            <Alert tone="info" title="Email change waiting for confirmation">
              Open the confirmation link sent to <span className="break-all font-semibold">{pendingEmail}</span> (and your old inbox if Secure email change is on).
            </Alert>
          )}
          {pinStatus.error && (
            <Alert tone="error" title="PIN settings unavailable">
              {getPinServiceErrorMessage(pinStatus.error)}{' '}
              <button type="button" disabled={pinStatus.loading} className="inline-flex min-h-11 items-center font-semibold underline disabled:opacity-60" onClick={pinStatus.reload}>
                {pinStatus.loading ? 'Checking…' : 'Try again'}
              </button>
            </Alert>
          )}
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <Field label="EMAIL (GMAIL)" htmlFor="security-email" error={securityErrors.email} required className="sm:col-span-2" hint="Changing it sends a confirmation link to the new address.">
              <TextInput id="security-email" type="email" autoComplete="email" invalid={!!securityErrors.email} value={security.email} onChange={(event) => changeSecurity('email', event.target.value)} />
            </Field>
            <Field label="NEW PASSWORD" htmlFor="security-newPassword" error={securityErrors.newPassword} hint="Optional. Leave blank to keep your current password.">
              <PasswordInput id="security-newPassword" label="new password" value={security.newPassword} onChange={(value) => changeSecurity('newPassword', value)} />
            </Field>
            <Field label="CONFIRM NEW PASSWORD" htmlFor="security-confirmPassword" error={securityErrors.confirmPassword}>
              <PasswordInput id="security-confirmPassword" label="confirm new password" value={security.confirmPassword} onChange={(value) => changeSecurity('confirmPassword', value)} />
            </Field>
            {security.newPassword && (
              <div className="sm:col-span-2">
                <PasswordChecklist password={security.newPassword} confirm={security.confirmPassword} />
              </div>
            )}
            <Field label="NEW 6-DIGIT SECURITY PIN" htmlFor="security-newPin" error={securityErrors.newPin} hint="Optional. Leave blank to keep your current PIN.">
              <TextInput id="security-newPin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} invalid={!!securityErrors.newPin} value={security.newPin} onChange={(event) => changeSecurity('newPin', digitsOnly(event.target.value))} className="tabular-nums tracking-[0.3em]" />
            </Field>
            <Field label="CONFIRM NEW 6-DIGIT PIN" htmlFor="security-confirmPin" error={securityErrors.confirmPin}>
              <TextInput id="security-confirmPin" type="password" inputMode="numeric" pattern="[0-9]*" autoComplete="new-password" maxLength={6} invalid={!!securityErrors.confirmPin} value={security.confirmPin} onChange={(event) => changeSecurity('confirmPin', digitsOnly(event.target.value))} className="tabular-nums tracking-[0.3em]" />
            </Field>
          </div>
          <div className="flex justify-end border-t border-line pt-4">
            <Button type="submit" className="w-full sm:w-auto">
              <Icon name="shield" className="h-4 w-4" />
              Update Security
            </Button>
          </div>
        </form>
      </Card>

      <SecurityPinModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        email={currentEmail}
        newPin={security.newPin}
        summary={changeSummary}
        onVerified={commitSecurity}
      />
      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}
