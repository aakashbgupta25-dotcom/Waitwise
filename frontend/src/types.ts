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
  existing_token_reused: boolean;
  created_at: string;
  called_at: string | null;
  started_at: string | null;
  completed_at: string | null;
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

export type AuthRole = 'operator' | 'admin' | 'display';

export interface AuthUser {
  username: string;
  role: AuthRole;
  display_name: string;
  allowed_roles: AuthRole[];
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
