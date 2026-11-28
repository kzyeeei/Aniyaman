import { supabase } from './supabase';
import type { ActivityCategory } from '../types/activity';
import type { ProfileUpdate } from '../types/domain';

const PROFILE_FIELDS = new Set([
  'first_name',
  'middle_name',
  'last_name',
  'mobile_number',
  'birth_date',
  'address_line',
  'barangay',
  'city_municipality',
  'province',
  'postal_code',
]);

export function logActivity(action: string, category: ActivityCategory, details = ''): void {
  void supabase.from('activity_logs').insert({
    action,
    category,
    details,
  }).then(({ error }) => {
    if (error) console.error('AniYaman activity could not be recorded.', error);
  }, (error: unknown) => {
    console.error('AniYaman activity could not be recorded.', error);
  });
}

const FIELD_LABELS: Record<string, string> = {
  first_name: 'first name',
  middle_name: 'middle name',
  last_name: 'last name',
  mobile_number: 'mobile number',
  birth_date: 'birth date',
  address_line: 'street address',
  barangay: 'barangay',
  city_municipality: 'city or municipality',
  province: 'province',
  postal_code: 'postal code',
};

export function logProfileChanges(changes: ProfileUpdate): void {
  const keys = Object.keys(changes);
  const changedFields = keys.filter((key) => PROFILE_FIELDS.has(key)).map((key) => FIELD_LABELS[key] ?? key);
  if (changedFields.length > 0) {
    logActivity('Personal details updated', 'profile', `Profile fields updated: ${changedFields.join(', ')}. Values are not stored in the audit log.`);
  }
  if (keys.includes('avatar_path')) {
    logActivity(changes.avatar_path ? 'Profile photo updated' : 'Profile photo removed', 'profile');
  }
  if (keys.includes('email')) {
    logActivity('Login email updated', 'profile', 'Login email was updated.');
  }
}
