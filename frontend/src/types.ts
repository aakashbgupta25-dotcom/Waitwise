export type CounterStatus = 'open' | 'paused' | 'closed';
export type TokenStatus = 'waiting' | 'called' | 'serving' | 'completed' | 'no_show' | 'cancelled';
export type CrowdLevel = 'Low' | 'Medium' | 'High';

export interface ServiceItem {
  id: number;
  code: string;
  name: string;
  default_minutes: number;
  estimated_wait_minutes: number | null;
  available: boolean;
  waiting_count: number;
  recommended_counter_name: string | null;
}

export interface CounterServiceBrief {
  id: number;
  code: string;
  name: string;
  default_minutes: number;
}

export interface TokenBrief {
  id: number;
  number: string;
  service_id: number;
  service_name: string;
  service_code: string;
  counter_id: number | null;
  counter_name: string | null;
  priority: boolean;
  priority_reason: string | null;
  status: TokenStatus;
  wait_so_far_minutes: number;
  over_30_min: boolean;
  created_at: string;
  called_at: string | null;
  started_at: string | null;
  no_show_deadline?: string | null;
  no_show_at?: string | null;
  no_show_reason?: string | null;
  remaining_seconds?: number | null;
}

export interface CounterDetail {
  id: number;
  name: string;
  status: CounterStatus;
  speed_factor: number;
  services: CounterServiceBrief[];
  current_token: TokenBrief | null;
  waiting_tokens: TokenBrief[];
  queue_length: number;
  estimated_wait_minutes: number;
  served_today: number;
}

export interface EligibleCounterOption {
  counter_id: number;
  counter_name: string;
  estimated_wait_minutes: number;
  queue_length: number;
  services_count: number;
}

export interface TokenEvent {
  id: number;
  type: string;
  reason: string | null;
  created_at: string;
}

export interface TokenDetail {
  id: number;
  number: string;
  service_id: number;
  service_name: string;
  service_code: string;
  counter_id: number | null;
  counter_name: string | null;
  priority: boolean;
  priority_reason: string | null;
  status: TokenStatus;
  position: number;
  ahead_count: number;
  estimated_wait_minutes: number;
  recommendation_reason: string | null;
  over_30_min: boolean;
  near_turn: boolean;
  eligible_counters: EligibleCounterOption[];
  customer_access_token?: string | null;
  existing_token_reused: boolean;
  created_at: string;
  called_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  no_show_deadline?: string | null;
  no_show_at?: string | null;
  no_show_reason?: string | null;
  remaining_seconds?: number | null;
  events: TokenEvent[];
}

export interface AlertItem {
  id: string;
  severity: 'warning' | 'danger' | 'info';
  title: string;
  description: string;
}

export interface TimeSeriesPoint {
  label: string;
  queue_length: number;
  served_count: number;
}

export interface DashboardData {
  branch_name: string;
  crowd_level: CrowdLevel;
  waiting_total: number;
  serving_total: number;
  called_total: number;
  avg_wait_minutes: number;
  avg_wait_delta: number;
  max_wait_minutes: number;
  served_today: number;
  served_last_hour: number;
  counters: CounterDetail[];
  alerts: AlertItem[];
  queue_series: TimeSeriesPoint[];
  recent_events: Array<{
    id: number;
    token_number: string;
    type: string;
    reason: string | null;
    created_at: string;
  }>;
  updated_at: string;
}

export interface ForecastData {
  simulated: boolean;
  disclaimer: string;
  current_crowd_level: CrowdLevel;
  today_ratio: number;
  next_4_hours: Array<{
    hour_label: string;
    expected_arrivals: number;
    historical_avg: number;
    crowd_level: CrowdLevel;
  }>;
  today_vs_average: Array<{
    hour_label: string;
    historical_avg: number;
    today_actual: number | null;
  }>;
  suggestion: string;
}

export interface PolicyMetrics {
  policy_key: string;
  policy_name: string;
  avg_wait_minutes: number;
  max_wait_minutes: number;
  pct_within_15_min: number;
  counter_utilisation_pct: number;
  incompatible_assignments: number;
}

export interface SimulationResult {
  num_customers: number;
  arrival_pattern: string;
  seed: number;
  metrics: PolicyMetrics[];
  queue_length_over_time: {
    labels: string[];
    shortest_queue: number[];
    shared_fcfs: number[];
    crowdguard: number[];
  };
  summary: string;
}

export interface DisplayData {
  branch_name: string;
  crowd_level: CrowdLevel;
  now_calling: TokenBrief | null;
  calling_list: TokenBrief[];
  counters: CounterDetail[];
  updated_at: string;
}

export type AuthRole = 'operator' | 'admin' | 'display' | 'bank_manager';

export interface AuthUser {
  username: string;
  role: AuthRole;
  display_name: string;
  allowed_roles: AuthRole[];
  bank_id?: number | null;
  bank_name?: string | null;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export type HeatmapLoadCategory =
  | 'Idle'
  | 'Low Load'
  | 'Medium Load'
  | 'High Load'
  | 'Unavailable';

export interface HeatmapThresholds {
  low_max: number;
  medium_max: number;
  wait_scale_minutes: number;
  queue_scale_tokens: number;
}

export interface HeatmapCounter {
  counter_id: number;
  counter_name: string;
  status: CounterStatus;
  is_available: boolean;
  has_active_token: boolean;
  waiting_count: number;
  estimated_wait_minutes: number;
  load_score: number;
  load_category: HeatmapLoadCategory;
  supported_services: CounterServiceBrief[];
}

export interface HeatmapData {
  counters: HeatmapCounter[];
  thresholds: HeatmapThresholds;
  updated_at: string;
}

export type PredictionConfidence = 'High' | 'Medium' | 'Low';

export interface WaitTimePrediction {
  token_id: number;
  token_number: string;
  service_name: string;
  assigned_counter: string | null;
  status: TokenStatus;
  queue_position: number;
  people_ahead: number;
  compatible_counters: string[];
  estimated_wait_minutes: number | null;
  estimated_wait_min: number | null;
  estimated_wait_max: number | null;
  confidence: PredictionConfidence;
  prediction_method: string;
  historical_sample_count: number;
  available: boolean;
  last_updated: string;
  explanation: string;
}

export interface PredictionServiceSummary {
  service_id: number;
  service_code: string;
  service_name: string;
  active_waiting_count: number;
  avg_predicted_wait_minutes: number;
  max_predicted_wait_minutes: number;
  historical_sample_count: number;
  using_historical_avg: boolean;
}

export interface PredictionCounterWorkload {
  counter_id: number;
  counter_name: string;
  status: CounterStatus;
  waiting_count: number;
  estimated_wait_minutes: number;
}

export interface PredictionComparisonItem {
  token_number: string;
  service_name: string;
  predicted_wait_minutes: number;
  actual_wait_minutes: number;
  abs_error_minutes: number;
}

export interface PredictionAccuracy {
  evaluated_count: number;
  min_samples_required: number;
  has_sufficient_data: boolean;
  mae_minutes: number | null;
  avg_predicted_minutes: number | null;
  avg_actual_minutes: number | null;
  recent_comparisons: PredictionComparisonItem[];
  method_note: string;
}

export interface PredictionOverview {
  active_tokens_count: number;
  waiting_tokens_count: number;
  avg_predicted_wait_minutes: number | null;
  longest_wait_services: PredictionServiceSummary[];
  high_workload_counters: PredictionCounterWorkload[];
  accuracy: PredictionAccuracy;
  updated_at: string;
}

export interface NoShowSettings {
  grace_period_seconds: number;
  min_seconds: number;
  max_seconds: number;
}

export interface NotificationItem {
  id: number;
  token_id: number;
  event_type: string;
  title: string;
  message: string;
  is_read: boolean;
  push_status: string;
  created_at: string;
}

export interface NotificationListResponse {
  token_id: number;
  unread_count: number;
  notifications: NotificationItem[];
}

export interface VapidPublicKeyResponse {
  configured: boolean;
  public_key: string | null;
}

export interface NotificationAnalytics {
  total_notifications: number;
  unread_notifications: number;
  push_sent_count: number;
  push_failed_count: number;
  active_subscriptions_count: number;
  by_event_type: Record<string, number>;
}

export type AdCategory = 'savings' | 'fixed_deposit' | 'credit_card' | 'loan' | 'bank_service';
export type AdStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'active'
  | 'paused'
  | 'completed'
  | 'inactive';
export type AdApprovalStatus = 'pending_approval' | 'approved' | 'rejected';
export type InvoiceStatus = 'unpaid' | 'pending' | 'paid' | 'overdue' | 'cancelled';

export interface Advertisement {
  id: number;
  bank_id?: number | null;
  bank_name?: string | null;
  campaign_name?: string | null;
  title: string;
  description: string;
  image_url: string | null;
  destination_url: string;
  category: AdCategory;
  start_date: string;
  end_date: string;
  status: AdStatus;
  approval_status: AdApprovalStatus;
  rejection_reason?: string | null;
  approved_by?: string | null;
  approved_at?: string | null;
  created_by?: string | null;
  target_branch: string | null;
  target_service: string | null;
  impressions: number;
  clicks: number;
  ctr: number;
  estimated_spend: number;
  created_at: string;
  updated_at: string;
}

export interface AdvertisementCustomer {
  id: number;
  bank_id?: number | null;
  bank_name?: string | null;
  campaign_name?: string | null;
  title: string;
  description: string;
  image_url: string | null;
  destination_url: string;
  category: AdCategory;
  target_branch: string | null;
  target_service: string | null;
}

export interface AdvertisementInput {
  campaign_name?: string | null;
  title: string;
  description: string;
  image_url: string | null;
  destination_url: string;
  category: AdCategory;
  start_date: string;
  end_date: string;
  status: AdStatus;
  target_branch: string | null;
  target_service: string | null;
}

export type AdvertisementUpdateInput = Partial<AdvertisementInput>;

export interface AdOverview {
  total_advertisements: number;
  active_advertisements: number;
  pending_approvals: number;
  total_impressions: number;
  total_clicks: number;
  overall_ctr: number;
  total_estimated_spend: number;
}

export interface AdAnalytics {
  overview: AdOverview;
  campaigns: Advertisement[];
}

export interface AdvertisingPricing {
  cpm_rate: number;
  cpc_rate: number;
  tax_percent: number;
  updated_by?: string | null;
  updated_at: string;
}

export interface InvoiceCampaignBreakdown {
  advertisement_id: number;
  title: string;
  campaign_name?: string | null;
  impressions: number;
  clicks: number;
  impression_charges: number;
  click_charges: number;
  total_charges: number;
}

export interface AdvertisingPayment {
  id: number;
  invoice_id: number;
  bank_id: number;
  amount: number;
  payment_method: string;
  transaction_id: string;
  status: string;
  paid_at: string;
  recorded_by?: string | null;
  notes?: string | null;
}

export interface AdvertisingInvoice {
  id: number;
  invoice_number: string;
  bank_id: number;
  bank_name: string;
  billing_month: string;
  total_impressions: number;
  total_clicks: number;
  cpm_rate: number;
  cpc_rate: number;
  impression_charges: number;
  click_charges: number;
  subtotal: number;
  tax_percent: number;
  tax_amount: number;
  total_amount: number;
  campaigns: InvoiceCampaignBreakdown[];
  status: InvoiceStatus;
  generated_at: string;
  due_date: string;
  paid_at?: string | null;
  payment_reference?: string | null;
  payments: AdvertisingPayment[];
}

export interface MonthlyRevenuePoint {
  billing_month: string;
  revenue: number;
  impressions: number;
  clicks: number;
}

export interface BankRevenueSummary {
  bank_id: number;
  bank_name: string;
  active_campaigns: number;
  total_impressions: number;
  total_clicks: number;
  total_billed: number;
  paid_amount: number;
  outstanding_amount: number;
}

export interface AdminBillingOverview {
  pricing: AdvertisingPricing;
  total_revenue: number;
  current_month_revenue: number;
  outstanding_amount: number;
  paid_invoices_count: number;
  pending_invoices_count: number;
  total_impressions: number;
  total_clicks: number;
  active_campaigns_count: number;
  pending_approvals_count: number;
  monthly_revenue: MonthlyRevenuePoint[];
  bank_revenue: BankRevenueSummary[];
}

export interface BankBillingSummary {
  bank_id: number;
  bank_name: string;
  pricing: AdvertisingPricing;
  active_campaigns: number;
  total_impressions: number;
  total_clicks: number;
  ctr: number;
  estimated_total_spend: number;
  current_month_spend: number;
  outstanding_amount: number;
  paid_amount: number;
}
