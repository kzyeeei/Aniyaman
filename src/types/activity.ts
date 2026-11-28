export type ActivityCategory = 'security' | 'profile' | 'loans_payments' | 'admin';

export type ActivityLogRow = {
  id: string;
  user_id: string;
  actor_name: string;
  actor_role: string;
  action: string;
  category: ActivityCategory;
  details: string;
  created_at: string;
};

