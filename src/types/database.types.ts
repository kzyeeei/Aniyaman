export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      application_documents: {
        Row: {
          application_id: string
          document_type: Database["public"]["Enums"]["document_type"]
          file_name: string
          file_size_bytes: number | null
          id: string
          mime_type: string | null
          storage_path: string
          uploaded_at: string
          uploaded_by: string | null
        }
        Insert: {
          application_id: string
          document_type: Database["public"]["Enums"]["document_type"]
          file_name: string
          file_size_bytes?: number | null
          id?: string
          mime_type?: string | null
          storage_path: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Update: {
          application_id?: string
          document_type?: Database["public"]["Enums"]["document_type"]
          file_name?: string
          file_size_bytes?: number | null
          id?: string
          mime_type?: string | null
          storage_path?: string
          uploaded_at?: string
          uploaded_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "application_documents_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "loan_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "application_documents_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "v_application_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "application_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "application_documents_uploaded_by_fkey"
            columns: ["uploaded_by"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          actor_id: string | null
          created_at: string
          id: number
          new_data: Json | null
          old_data: Json | null
          record_id: string | null
          table_name: string
        }
        Insert: {
          action: string
          actor_id?: string | null
          created_at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string | null
          table_name: string
        }
        Update: {
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: never
          new_data?: Json | null
          old_data?: Json | null
          record_id?: string | null
          table_name?: string
        }
        Relationships: []
      }
      collection_logs: {
        Row: {
          channel: Database["public"]["Enums"]["contact_channel"]
          contacted_at: string
          id: string
          loan_id: string
          next_followup_date: string | null
          notes: string
          outcome: Database["public"]["Enums"]["contact_outcome"]
          promise_to_pay_date: string | null
          schedule_id: string | null
          staff_id: string
        }
        Insert: {
          channel: Database["public"]["Enums"]["contact_channel"]
          contacted_at?: string
          id?: string
          loan_id: string
          next_followup_date?: string | null
          notes: string
          outcome: Database["public"]["Enums"]["contact_outcome"]
          promise_to_pay_date?: string | null
          schedule_id?: string | null
          staff_id?: string
        }
        Update: {
          channel?: Database["public"]["Enums"]["contact_channel"]
          contacted_at?: string
          id?: string
          loan_id?: string
          next_followup_date?: string | null
          notes?: string
          outcome?: Database["public"]["Enums"]["contact_outcome"]
          promise_to_pay_date?: string | null
          schedule_id?: string | null
          staff_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "collection_logs_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_logs_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["loan_id"]
          },
          {
            foreignKeyName: "collection_logs_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "repayment_schedule"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_logs_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["schedule_id"]
          },
          {
            foreignKeyName: "collection_logs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "collection_logs_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      credit_evaluations: {
        Row: {
          application_id: string
          approved_amount: number | null
          approved_interest_rate: number | null
          approved_term_months: number | null
          created_at: string
          debt_to_income_ratio: number | null
          decided_at: string
          decision: string
          disposable_income: number | null
          evaluator_id: string
          existing_obligations: number
          id: string
          meets_repayment_capacity: boolean | null
          monthly_expenses: number
          proposed_installment: number
          remarks: string | null
          verified_monthly_income: number
        }
        Insert: {
          application_id: string
          approved_amount?: number | null
          approved_interest_rate?: number | null
          approved_term_months?: number | null
          created_at?: string
          debt_to_income_ratio?: number | null
          decided_at?: string
          decision: string
          disposable_income?: number | null
          evaluator_id: string
          existing_obligations: number
          id?: string
          meets_repayment_capacity?: boolean | null
          monthly_expenses: number
          proposed_installment: number
          remarks?: string | null
          verified_monthly_income: number
        }
        Update: {
          application_id?: string
          approved_amount?: number | null
          approved_interest_rate?: number | null
          approved_term_months?: number | null
          created_at?: string
          debt_to_income_ratio?: number | null
          decided_at?: string
          decision?: string
          disposable_income?: number | null
          evaluator_id?: string
          existing_obligations?: number
          id?: string
          meets_repayment_capacity?: boolean | null
          monthly_expenses?: number
          proposed_installment?: number
          remarks?: string | null
          verified_monthly_income?: number
        }
        Relationships: [
          {
            foreignKeyName: "credit_evaluations_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "loan_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_evaluations_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "v_application_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_evaluations_evaluator_id_fkey"
            columns: ["evaluator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "credit_evaluations_evaluator_id_fkey"
            columns: ["evaluator_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      loan_applications: {
        Row: {
          application_no: string
          borrower_id: string
          business_or_farm_name: string | null
          created_at: string
          declared_monthly_obligations: number
          documents_complete: boolean
          employer_name: string | null
          farm_business_address: string | null
          farm_size_hectares: number | null
          id: string
          livelihood: Database["public"]["Enums"]["livelihood_type"]
          main_commodity: string | null
          monthly_income: number
          product_id: string
          purpose: string
          rejection_reason: string | null
          requested_amount: number
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["application_status"]
          submitted_at: string | null
          term_months: number
          updated_at: string
          years_in_operation: number | null
        }
        Insert: {
          application_no?: string
          borrower_id: string
          business_or_farm_name?: string | null
          created_at?: string
          declared_monthly_obligations?: number
          documents_complete?: boolean
          employer_name?: string | null
          farm_business_address?: string | null
          farm_size_hectares?: number | null
          id?: string
          livelihood: Database["public"]["Enums"]["livelihood_type"]
          main_commodity?: string | null
          monthly_income: number
          product_id: string
          purpose: string
          rejection_reason?: string | null
          requested_amount: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          submitted_at?: string | null
          term_months: number
          updated_at?: string
          years_in_operation?: number | null
        }
        Update: {
          application_no?: string
          borrower_id?: string
          business_or_farm_name?: string | null
          created_at?: string
          declared_monthly_obligations?: number
          documents_complete?: boolean
          employer_name?: string | null
          farm_business_address?: string | null
          farm_size_hectares?: number | null
          id?: string
          livelihood?: Database["public"]["Enums"]["livelihood_type"]
          main_commodity?: string | null
          monthly_income?: number
          product_id?: string
          purpose?: string
          rejection_reason?: string | null
          requested_amount?: number
          reviewed_at?: string | null
          reviewed_by?: string | null
          status?: Database["public"]["Enums"]["application_status"]
          submitted_at?: string | null
          term_months?: number
          updated_at?: string
          years_in_operation?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "loan_applications_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "loan_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      loan_products: {
        Row: {
          annual_interest_rate: number
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          loan_type: Database["public"]["Enums"]["loan_type"]
          max_amount: number
          max_term_months: number
          min_amount: number
          min_term_months: number
          name: string
          required_documents: Database["public"]["Enums"]["document_type"][]
          updated_at: string
        }
        Insert: {
          annual_interest_rate: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          loan_type: Database["public"]["Enums"]["loan_type"]
          max_amount: number
          max_term_months: number
          min_amount: number
          min_term_months: number
          name: string
          required_documents?: Database["public"]["Enums"]["document_type"][]
          updated_at?: string
        }
        Update: {
          annual_interest_rate?: number
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          loan_type?: Database["public"]["Enums"]["loan_type"]
          max_amount?: number
          max_term_months?: number
          min_amount?: number
          min_term_months?: number
          name?: string
          required_documents?: Database["public"]["Enums"]["document_type"][]
          updated_at?: string
        }
        Relationships: []
      }
      loans: {
        Row: {
          annual_interest_rate: number
          application_id: string
          borrower_id: string
          created_at: string
          disbursed_on: string
          first_due_date: string
          id: string
          installment_amount: number
          loan_no: string
          maturity_date: string
          next_due_date: string | null
          outstanding_balance: number
          outstanding_principal: number
          principal: number
          status: Database["public"]["Enums"]["loan_status"]
          term_months: number
          total_interest: number
          total_paid: number
          total_payable: number
          updated_at: string
        }
        Insert: {
          annual_interest_rate: number
          application_id: string
          borrower_id: string
          created_at?: string
          disbursed_on?: string
          first_due_date: string
          id?: string
          installment_amount: number
          loan_no?: string
          maturity_date: string
          next_due_date?: string | null
          outstanding_balance: number
          outstanding_principal: number
          principal: number
          status?: Database["public"]["Enums"]["loan_status"]
          term_months: number
          total_interest?: number
          total_paid?: number
          total_payable: number
          updated_at?: string
        }
        Update: {
          annual_interest_rate?: number
          application_id?: string
          borrower_id?: string
          created_at?: string
          disbursed_on?: string
          first_due_date?: string
          id?: string
          installment_amount?: number
          loan_no?: string
          maturity_date?: string
          next_due_date?: string | null
          outstanding_balance?: number
          outstanding_principal?: number
          principal?: number
          status?: Database["public"]["Enums"]["loan_status"]
          term_months?: number
          total_interest?: number
          total_paid?: number
          total_payable?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "loans_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "loan_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: true
            referencedRelation: "v_application_overview"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          application_id: string | null
          created_at: string
          dedupe_key: string | null
          id: string
          is_read: boolean
          loan_id: string | null
          loan_product_id: string | null
          message: string
          payment_id: string | null
          read_at: string | null
          schedule_id: string | null
          title: string
          type: Database["public"]["Enums"]["notification_type"]
          user_id: string
        }
        Insert: {
          application_id?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          is_read?: boolean
          loan_id?: string | null
          loan_product_id?: string | null
          message: string
          payment_id?: string | null
          read_at?: string | null
          schedule_id?: string | null
          title: string
          type?: Database["public"]["Enums"]["notification_type"]
          user_id: string
        }
        Update: {
          application_id?: string | null
          created_at?: string
          dedupe_key?: string | null
          id?: string
          is_read?: boolean
          loan_id?: string | null
          loan_product_id?: string | null
          message?: string
          payment_id?: string | null
          read_at?: string | null
          schedule_id?: string | null
          title?: string
          type?: Database["public"]["Enums"]["notification_type"]
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_application_id_fkey"
            columns: ["application_id"]
            isOneToOne: false
            referencedRelation: "loan_applications"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["loan_id"]
          },
          {
            foreignKeyName: "notifications_loan_product_id_fkey"
            columns: ["loan_product_id"]
            isOneToOne: false
            referencedRelation: "loan_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "repayment_schedule"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["schedule_id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_allocations: {
        Row: {
          amount_applied: number | null
          id: string
          interest_applied: number
          payment_id: string
          principal_applied: number
          schedule_id: string
        }
        Insert: {
          amount_applied?: number | null
          id?: string
          interest_applied?: number
          payment_id: string
          principal_applied?: number
          schedule_id: string
        }
        Update: {
          amount_applied?: number | null
          id?: string
          interest_applied?: number
          payment_id?: string
          principal_applied?: number
          schedule_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "payment_allocations_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "repayment_schedule"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_allocations_schedule_id_fkey"
            columns: ["schedule_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["schedule_id"]
          },
        ]
      }
      payments: {
        Row: {
          amount: number
          borrower_id: string
          channel: Database["public"]["Enums"]["payment_channel"]
          created_at: string
          id: string
          loan_id: string
          paid_on: string
          payment_no: string
          proof_path: string | null
          provider: string | null
          reference_number: string
          rejection_reason: string | null
          status: Database["public"]["Enums"]["payment_status"]
          submitted_by: string | null
          verified_at: string | null
          verified_by: string | null
        }
        Insert: {
          amount: number
          borrower_id: string
          channel: Database["public"]["Enums"]["payment_channel"]
          created_at?: string
          id?: string
          loan_id: string
          paid_on?: string
          payment_no?: string
          proof_path?: string | null
          provider?: string | null
          reference_number: string
          rejection_reason?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          submitted_by?: string | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Update: {
          amount?: number
          borrower_id?: string
          channel?: Database["public"]["Enums"]["payment_channel"]
          created_at?: string
          id?: string
          loan_id?: string
          paid_on?: string
          payment_no?: string
          proof_path?: string | null
          provider?: string | null
          reference_number?: string
          rejection_reason?: string | null
          status?: Database["public"]["Enums"]["payment_status"]
          submitted_by?: string | null
          verified_at?: string | null
          verified_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payments_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["loan_id"]
          },
          {
            foreignKeyName: "payments_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payments_verified_by_fkey"
            columns: ["verified_by"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          address_line: string | null
          barangay: string | null
          birth_date: string | null
          city_municipality: string | null
          created_at: string
          email: string
          first_name: string
          id: string
          is_active: boolean
          last_name: string
          middle_name: string | null
          mobile_number: string | null
          postal_code: string | null
          province: string | null
          role: Database["public"]["Enums"]["user_role"]
          updated_at: string
        }
        Insert: {
          address_line?: string | null
          barangay?: string | null
          birth_date?: string | null
          city_municipality?: string | null
          created_at?: string
          email: string
          first_name?: string
          id: string
          is_active?: boolean
          last_name?: string
          middle_name?: string | null
          mobile_number?: string | null
          postal_code?: string | null
          province?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Update: {
          address_line?: string | null
          barangay?: string | null
          birth_date?: string | null
          city_municipality?: string | null
          created_at?: string
          email?: string
          first_name?: string
          id?: string
          is_active?: boolean
          last_name?: string
          middle_name?: string | null
          mobile_number?: string | null
          postal_code?: string | null
          province?: string | null
          role?: Database["public"]["Enums"]["user_role"]
          updated_at?: string
        }
        Relationships: []
      }
      repayment_schedule: {
        Row: {
          amount_paid: number | null
          balance_due: number | null
          due_date: string
          id: string
          installment_no: number
          interest_due: number
          interest_paid: number
          loan_id: string
          paid_at: string | null
          principal_due: number
          principal_paid: number
          status: Database["public"]["Enums"]["schedule_status"]
          total_due: number | null
        }
        Insert: {
          amount_paid?: number | null
          balance_due?: number | null
          due_date: string
          id?: string
          installment_no: number
          interest_due: number
          interest_paid?: number
          loan_id: string
          paid_at?: string | null
          principal_due: number
          principal_paid?: number
          status?: Database["public"]["Enums"]["schedule_status"]
          total_due?: number | null
        }
        Update: {
          amount_paid?: number | null
          balance_due?: number | null
          due_date?: string
          id?: string
          installment_no?: number
          interest_due?: number
          interest_paid?: number
          loan_id?: string
          paid_at?: string | null
          principal_due?: number
          principal_paid?: number
          status?: Database["public"]["Enums"]["schedule_status"]
          total_due?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "repayment_schedule_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "loans"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "repayment_schedule_loan_id_fkey"
            columns: ["loan_id"]
            isOneToOne: false
            referencedRelation: "v_collection_queue"
            referencedColumns: ["loan_id"]
          },
        ]
      }
    }
    Views: {
      v_application_overview: {
        Row: {
          application_no: string | null
          borrower_id: string | null
          borrower_name: string | null
          business_or_farm_name: string | null
          created_at: string | null
          declared_monthly_obligations: number | null
          documents_complete: boolean | null
          employer_name: string | null
          farm_business_address: string | null
          farm_size_hectares: number | null
          id: string | null
          livelihood: Database["public"]["Enums"]["livelihood_type"] | null
          loan_type: Database["public"]["Enums"]["loan_type"] | null
          main_commodity: string | null
          missing_documents:
            | Database["public"]["Enums"]["document_type"][]
            | null
          monthly_income: number | null
          product_id: string | null
          product_name: string | null
          purpose: string | null
          rejection_reason: string | null
          requested_amount: number | null
          reviewed_at: string | null
          reviewed_by: string | null
          status: Database["public"]["Enums"]["application_status"] | null
          submitted_at: string | null
          term_months: number | null
          updated_at: string | null
          years_in_operation: number | null
        }
        Relationships: [
          {
            foreignKeyName: "loan_applications_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "loan_products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loan_applications_reviewed_by_fkey"
            columns: ["reviewed_by"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
      v_borrower_directory: {
        Row: {
          active_loans: number | null
          city_municipality: string | null
          created_at: string | null
          email: string | null
          first_name: string | null
          id: string | null
          is_active: boolean | null
          last_name: string | null
          middle_name: string | null
          mobile_number: string | null
          overdue_loans: number | null
          province: string | null
          total_outstanding: number | null
        }
        Relationships: []
      }
      v_collection_queue: {
        Row: {
          balance_due: number | null
          borrower_id: string | null
          borrower_name: string | null
          days_overdue: number | null
          due_date: string | null
          email: string | null
          installment_no: number | null
          last_contacted_at: string | null
          loan_id: string | null
          loan_no: string | null
          mobile_number: string | null
          next_followup_date: string | null
          outstanding_balance: number | null
          schedule_id: string | null
          status: Database["public"]["Enums"]["schedule_status"] | null
        }
        Relationships: [
          {
            foreignKeyName: "loans_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "loans_borrower_id_fkey"
            columns: ["borrower_id"]
            isOneToOne: false
            referencedRelation: "v_borrower_directory"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      assert_staff_or_system: { Args: never; Returns: undefined }
      build_repayment_schedule: {
        Args: { p_loan_id: string }
        Returns: undefined
      }
      calc_installment: {
        Args: { p_annual_rate: number; p_principal: number; p_term: number }
        Returns: number
      }
      current_user_role: {
        Args: never
        Returns: Database["public"]["Enums"]["user_role"]
      }
      decide_application: {
        Args: {
          p_application_id: string
          p_approved_amount?: number
          p_approved_interest_rate?: number
          p_approved_term_months?: number
          p_decision: string
          p_existing_obligations: number
          p_monthly_expenses: number
          p_remarks?: string
          p_verified_monthly_income: number
        }
        Returns: string
      }
      generate_overdue_alerts: { Args: never; Returns: number }
      generate_payment_reminders: {
        Args: { p_days_before?: number }
        Returns: number
      }
      has_role: {
        Args: { roles: Database["public"]["Enums"]["user_role"][] }
        Returns: boolean
      }
      is_email_verified: { Args: never; Returns: boolean }
      is_staff: { Args: never; Returns: boolean }
      missing_documents: {
        Args: { p_application_id: string }
        Returns: Database["public"]["Enums"]["document_type"][]
      }
      ph_today: { Args: never; Returns: string }
      refresh_loan_status: { Args: { p_loan_id: string }; Returns: undefined }
      refresh_overdue: { Args: never; Returns: undefined }
      run_daily_jobs: { Args: { p_days_before?: number }; Returns: undefined }
      verify_payment: {
        Args: { p_approve: boolean; p_payment_id: string; p_reason?: string }
        Returns: {
          amount: number
          borrower_id: string
          channel: Database["public"]["Enums"]["payment_channel"]
          created_at: string
          id: string
          loan_id: string
          paid_on: string
          payment_no: string
          proof_path: string | null
          provider: string | null
          reference_number: string
          rejection_reason: string | null
          status: Database["public"]["Enums"]["payment_status"]
          submitted_by: string | null
          verified_at: string | null
          verified_by: string | null
        }
        SetofOptions: {
          from: "*"
          to: "payments"
          isOneToOne: true
          isSetofReturn: false
        }
      }
    }
    Enums: {
      application_status:
        | "draft"
        | "submitted"
        | "under_review"
        | "approved"
        | "rejected"
        | "cancelled"
      contact_channel:
        | "phone_call"
        | "sms"
        | "email"
        | "in_person"
        | "messenger"
      contact_outcome:
        | "reached"
        | "no_answer"
        | "promised_to_pay"
        | "refused"
        | "wrong_number"
        | "paid"
      document_type:
        | "valid_id"
        | "proof_of_address"
        | "land_document"
        | "proof_of_income"
        | "farm_plan"
        | "supplier_quotation"
        | "business_permit"
        | "barangay_certification"
        | "other"
      livelihood_type:
        | "farmer"
        | "livestock_raiser"
        | "agri_business_owner"
        | "employed"
        | "other"
      loan_status: "active" | "overdue" | "fully_paid" | "closed"
      loan_type:
        | "crop_production"
        | "farm_equipment"
        | "livestock_poultry"
        | "agri_business_capital"
      notification_type:
        | "payment_reminder"
        | "overdue_alert"
        | "application_update"
        | "payment_update"
        | "loan_product_update"
        | "general"
      payment_channel: "online_banking" | "e_wallet" | "payment_center"
      payment_status: "pending" | "verified" | "rejected"
      schedule_status: "pending" | "partial" | "paid" | "overdue"
      user_role: "borrower" | "credit_officer" | "collection_staff" | "admin"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      application_status: [
        "draft",
        "submitted",
        "under_review",
        "approved",
        "rejected",
        "cancelled",
      ],
      contact_channel: ["phone_call", "sms", "email", "in_person", "messenger"],
      contact_outcome: [
        "reached",
        "no_answer",
        "promised_to_pay",
        "refused",
        "wrong_number",
        "paid",
      ],
      document_type: [
        "valid_id",
        "proof_of_address",
        "land_document",
        "proof_of_income",
        "farm_plan",
        "supplier_quotation",
        "business_permit",
        "barangay_certification",
        "other",
      ],
      livelihood_type: [
        "farmer",
        "livestock_raiser",
        "agri_business_owner",
        "employed",
        "other",
      ],
      loan_status: ["active", "overdue", "fully_paid", "closed"],
      loan_type: [
        "crop_production",
        "farm_equipment",
        "livestock_poultry",
        "agri_business_capital",
      ],
      notification_type: [
        "payment_reminder",
        "overdue_alert",
        "application_update",
        "payment_update",
        "loan_product_update",
        "general",
      ],
      payment_channel: ["online_banking", "e_wallet", "payment_center"],
      payment_status: ["pending", "verified", "rejected"],
      schedule_status: ["pending", "partial", "paid", "overdue"],
      user_role: ["borrower", "credit_officer", "collection_staff", "admin"],
    },
  },
} as const
