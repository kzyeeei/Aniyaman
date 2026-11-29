import { createClient } from '@supabase/supabase-js';
import type { Database } from '../types/database.types';
import type { AdminDashboardAnalytics, AdminPortfolioMonitoring, PaymentChannel, PromiseStatus, UnderwritingChecklist } from '../types/domain';
import type { ActivityLogRow } from '../types/activity';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Check your .env file.');
}

type Tables = Database['public']['Tables'];
type ProfilesTable = Tables['profiles'];
type CollectionLogsTable = Tables['collection_logs'];
type ExistingFunctions = Database['public']['Functions'];
type ActivityLogsTable = {
  Row: ActivityLogRow;
  Insert: Omit<ActivityLogRow, 'id' | 'created_at' | 'user_id' | 'actor_name' | 'actor_role'> & {
    id?: string;
    user_id?: string;
    actor_name?: string;
    actor_role?: string;
    created_at?: string;
  };
  Update: Partial<ActivityLogRow>;
  Relationships: [];
};
type AppFunctions = Omit<ExistingFunctions, 'decide_application'> & {
  decide_application: {
    Args: {
      p_application_id: string;
      p_decision: string;
      p_verified_monthly_income: number;
      p_monthly_expenses: number;
      p_existing_obligations: number;
      p_approved_amount?: number;
      p_approved_term_months?: number;
      p_approved_interest_rate?: number;
      p_remarks?: string;
      p_checklist: UnderwritingChecklist;
    };
    Returns: string | null;
  };
  get_admin_dashboard_analytics: {
    Args: Record<PropertyKey, never>;
    Returns: AdminDashboardAnalytics[];
  };
  get_admin_portfolio_monitoring: {
    Args: Record<PropertyKey, never>;
    Returns: AdminPortfolioMonitoring[];
  };
};

type AppDatabase = Omit<Database, 'public'> & {
  public: Omit<Database['public'], 'Tables' | 'Functions'> & {
    Tables: Omit<Tables, 'profiles' | 'collection_logs'> & {
      profiles: Omit<ProfilesTable, 'Row' | 'Insert' | 'Update'> & {
        Row: ProfilesTable['Row'] & { avatar_path: string | null };
        Insert: ProfilesTable['Insert'] & { avatar_path?: string | null };
        Update: ProfilesTable['Update'] & { avatar_path?: string | null };
      };
      collection_logs: Omit<CollectionLogsTable, 'Row' | 'Insert' | 'Update'> & {
        Row: CollectionLogsTable['Row'] & {
          promise_to_pay_amount: number | null;
          promise_status: PromiseStatus | null;
        };
        Insert: CollectionLogsTable['Insert'] & {
          promise_to_pay_amount?: number | null;
          promise_status?: PromiseStatus | null;
        };
        Update: CollectionLogsTable['Update'] & {
          promise_to_pay_amount?: number | null;
          promise_status?: PromiseStatus | null;
        };
      };
      activity_logs: ActivityLogsTable;
    };
    Functions: AppFunctions & {
      claim_active_auth_session: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_current_auth_session: { Args: Record<PropertyKey, never>; Returns: boolean };
      register_initial_auth_session: { Args: Record<PropertyKey, never>; Returns: boolean };
      get_borrower_pin_status: { Args: Record<PropertyKey, never>; Returns: boolean };
      set_borrower_pin: { Args: { p_new_pin: string; p_current_pin: string | null }; Returns: boolean };
      verify_borrower_pin: { Args: { p_pin: string }; Returns: boolean };
      get_borrower_pin_lock_status: { Args: Record<PropertyKey, never>; Returns: { has_pin: boolean; locked_seconds: number; attempts_left: number }[] };
      reset_borrower_pin_with_email_otp: { Args: { p_new_pin: string }; Returns: boolean };
      submit_payment_with_pin: {
        Args: {
          p_loan_id: string;
          p_amount: number;
          p_channel: PaymentChannel;
          p_provider: string;
          p_reference_number: string;
          p_proof_path: string;
          p_paid_on: string;
          p_pin: string;
        };
        Returns: { payment_no: string | null; failure: string | null }[];
      };
    };
  };
};

export const supabase = createClient<AppDatabase>(supabaseUrl, supabaseAnonKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

/** Private storage buckets. Create both in Supabase Storage (public = off). */
export const STORAGE_BUCKETS = {
  applicationDocuments: 'application-documents', // path: {borrower_id}/{application_id}/{file}
  paymentProofs: 'payment-proofs', // path: {borrower_id}/{loan_id}/{file}
  profileAvatars: 'profile-avatars', // path: {user_id}/{file}
} as const;
type StorageBucket = (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

/** Makes a file name safe to use inside a storage object path. */
export function sanitizeFileName(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '');
  return (cleaned || 'file').slice(-80);
}

export async function createSignedUrl(bucket: StorageBucket, path: string, expiresInSeconds = 120): Promise<string> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, expiresInSeconds);
  if (error || !data) throw new Error(error?.message ?? 'Could not open the file.');
  return data.signedUrl;
}

/** Opens a private file in a new tab. The tab is opened first so popup blockers allow it. */
export async function openStoredFile(bucket: StorageBucket, path: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const url = await createSignedUrl(bucket, path);
    if (tab) {
      tab.opener = null;
      tab.location.href = url;
    } else {
      window.location.href = url;
    }
  } catch (err) {
    tab?.close();
    throw err;
  }
}
