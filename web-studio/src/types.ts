export type Edition = 'mother' | 'pro' | 'community';

export interface ConsoleFeatures {
  fleet: boolean;
  materials: boolean;
  recycle?: boolean;
  mailhub_3100: boolean;
  easy_proxies: boolean;
  magpie: boolean;
  editions_sync: boolean;
  har_studio: boolean;
  compound: boolean;
  keys_vault: boolean;
  resource_vault?: boolean;
  notify: boolean;
  pro_sites?: boolean;
  pro_adapters?: boolean;
  adapter_editor?: boolean;
  scheduler?: boolean;
  proxy_import?: boolean;
  accounts?: boolean;
  accounts_delete?: boolean;
  tools?: boolean;
  tools_extras?: boolean;
  password_change?: boolean;
  ai_agent?: boolean;
  builtin_mail?: boolean;
  builtin_proxies?: boolean;
  single_thread_only?: boolean;
  demo_mode?: boolean;
  github_url?: string;
}

export interface ProScheduleTask {
  id: string;
  site: string;
  mode: 'interval' | 'watermark';
  interval_minutes: number;
  target_keys: number;
  count: number;
  concurrency: number;
  enabled: boolean;
  current_keys?: number;
  last_run_at?: string;
  last_status?: string;
  runs_total?: number;
}

export interface ConsoleMeta {
  edition: Edition;
  brand: string;
  subtitle: string;
  version: string;
  features: ConsoleFeatures;
}

export interface AuthStatus {
  auth_required?: boolean;
  initialized: boolean;
  env_managed: boolean;
  must_change_password?: boolean;
}

export interface AuthSessionDevice {
  id: string;
  device_label: string;
  ip_hint: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  remember_days: number;
  is_current: boolean;
}

export interface QuickLoginCodeResponse {
  ok: boolean;
  code: string;
  expires_in: number;
  expires_at: number;
  server_now?: number;
}

export interface ServiceItem {
  id: string;
  name: string;
  category: string;
  endpoint: string;
  status: 'online' | 'degraded' | 'offline' | 'standby';
  latency_ms: number;
  recoverable: boolean;
  metrics: Record<string, unknown>;
  detail: string;
}

export interface ServicesHealthResponse {
  checked_at: string;
  summary: {
    total: number;
    online: number;
    offline: number;
    all_core_ready: boolean;
  };
  services: ServiceItem[];
}

export interface ManagedJobInfo {
  id: string;
  project: string;
  status: 'running' | 'done' | 'failed' | 'stopped';
  pid: number | null;
  concurrency: number;
  count: number;
  returncode: number | null;
  started_at: string;
  duration_s: number;
  log_lines: number;
  persisted?: boolean;
}

export interface RecentAccountFeedItem {
  project: string;
  email: string;
  has_key: boolean;
  kind: string;
  masked_key: string;
  credential: string;
  created_at: string;
}

export interface ExternalRunningWatchItem {
  project: string;
  pids: number[];
  ok_total: number;
  valid_keys: number;
  failed_lines: number;
  retriable?: number;
  queue_count: number;
  uptime_s?: number;
  started_at?: string;
  concurrency?: number;
  cmdline?: string;
}

export interface AgentAutofixPayload {
  project: string;
  targetUrl?: string;
  errorDir: string;
  reason: string;
  screenshotUrl?: string;
  detailJson?: Record<string, unknown>;
}

export interface MailhubChannelsOverview {
  online: boolean;
  base_url: string;
  checked_at: string;
  cached?: boolean;
  outlook: {
    online: boolean;
    total: number;
    available: number;
    assigned: number;
    valid_token: number;
  };
  icloud: {
    online: boolean;
    total: number;
    active: number;
    fresh: number;
    used: number;
    sample_emails: string[];
  };
  custom_domain: {
    online: boolean;
    ready: boolean;
    provider: string;
    wildcard_domain: string;
    domains: string[];
  };
}

export interface DashboardData {
  kpi: {
    projects_total: number;
    active_jobs: number;
    total_ok: number;
    valid_keys: number;
    retriable_count: number;
    dead_count: number;
    avg_duration_s: number;
    today_ok?: number;
    today_failed?: number;
    llm_tokens_7d?: number;
    llm_tokens_today?: number;
    llm_cache_hit_pct?: number | null;
    llm_calls_7d?: number;
    llm_cost_7d_usd?: number;
    llm_saved_7d_usd?: number;
  };
  daily_trend: Array<{
    date: string;
    full_date: string;
    success: number;
    failed: number;
  }>;
  key_distribution: Record<string, number>;
  top_projects: Array<{
    project: string;
    ok_total: number;
    valid_keys: number;
    retriable: number;
    dead: number;
  }>;
  all_projects?: string[];
  recent_jobs: ManagedJobInfo[];
  recent_accounts?: RecentAccountFeedItem[];
  external_running?: ExternalRunningWatchItem[];
  active_schedules?: ProScheduleTask[];
}

export interface SubprojectActivity {
  project: string;
  ok_total: number;
  valid_keys: number;
  recent_accounts: Array<{
    email: string;
    password: string;
    has_key: boolean;
    kind: string;
    masked_key: string;
    credential: string;
    ip: string;
    created_at: string;
  }>;
  recent_failures: Array<{
    line: string;
    category: 'soft' | 'dead' | 'unknown';
  }>;
  has_layout: boolean;
  notify_enabled: boolean;
  notify_platform: string;
}

export interface FleetErrorSnap {
  dir: string;
  reason: string;
  has_screenshot: boolean;
  screenshot_url: string;
}

export interface FleetProjectFile {
  rel: string;
  path: string;
  name: string;
  label: string;
  kind: 'accounts' | 'keys' | 'failed' | 'queue' | 'export' | 'config' | 'extra';
  size_bytes: number;
}

export interface FleetPrimaryFile {
  rel: string;
  path: string;
  name: string;
  label: string;
  exists: boolean;
  is_dir: boolean;
  size_bytes: number;
}

export interface FleetProject {
  project: string;
  target_url?: string;
  project_dir?: string;
  primary_file?: FleetPrimaryFile;
  output_files?: FleetProjectFile[];
  queue_count: number;
  ok_total: number;
  valid_keys: number;
  failed_lines: number;
  retriable_count: number;
  dead_count: number;
  unknown_count: number;
  retriable_samples?: string[];
  top_reasons: Array<{ reason: string; count: number }>;
  metrics: {
    count: number;
    success_rate: number | null;
    avg_duration_s: number | null;
  };
  recent_errors: FleetErrorSnap[];
}

export interface KeyVaultItem {
  project: string;
  email: string;
  password: string;
  key: string;
  masked_key: string;
  kind: string;
  created_at: string;
  status: 'unchecked' | 'valid' | 'invalid';
  detail: string;
}

export interface KeysVaultResponse {
  total: number;
  by_project: Record<string, number>;
  by_kind: Record<string, number>;
  items: KeyVaultItem[];
}

export interface CaseStudyItem {
  id: string;
  name: string;
  arch: string;
  challenge: string;
  solution: string;
  artifact: string;
  tags: string[];
  summary: string;
}

export interface CompoundOverview {
  health_score: number;
  agents_kb: number;
  agents_limit_kb: number;
  skills: Array<{
    name: string;
    size_kb: number;
    limit_kb: number;
    ok: boolean;
  }>;
  cases_count: number;
  cases: CaseStudyItem[];
  sites?: string[];
  orphan_stats: {
    total: number;
    by_category: Record<string, number>;
  };
  escalation_candidates: Array<{
    reason: string;
    count: number;
    projects: string[];
    project_count: number;
    ladder: string;
  }>;
}

export interface MaterialItem {
  id: string;
  type: string;
  content: string;
  value?: string;
  email?: string;
  parsed?: Record<string, string>;
  status: string;
  allocated_to?: string | null;
  allocated_at?: string | null;
  dispatched_to?: string;
  created_at?: string;
}

export interface HarResult {
  har_file: string;
  site: string;
  origin: string;
  total_entries: number;
  api_steps: Array<{
    method: string;
    url: string;
    path: string;
    status: number;
    req_keys: string[];
    resp_keys: string[];
    signals: string[];
  }>;
  signals: string[];
  skeleton: string;
  written_path: string;
}

export interface NotifyConfig {
  enabled: boolean;
  platform: string;
  webhook_url: string;
  telegram_bot_token: string;
  telegram_chat_id: string;
  fail_streak_alert: number;
  notify_on_batch_done: boolean;
}

export interface EditionsStatus {
  shared_drift: Array<{
    label: string;
    mother: { path: string; sha: string };
    pro: { path: string; sha: string };
    community: { path: string; sha: string };
    status: string;
  }>;
  leaks: {
    pro: Array<{ file: string; rule: string }>;
    community: Array<{ file: string; rule: string }>;
  };
  clean: boolean;
}

export interface RuntimeSettings {
  edition: Edition;
  proxy_mode: string;
  proxy_pool_urls?: string[];
  proxy_residential_url?: string;
  proxy_cdp_endpoint?: string;
  proxy_prefer_residential?: boolean;
  proxy_max_uses_per_ip?: number;
  proxy_cooldown_hours?: number;
  mail_provider: string;
  mail_hub_api: string;
  mail_hub_token?: string;
  mail_cf_worker_url?: string;
  mail_cf_wildcard_domain: string;
  mail_imap_server?: string;
  mail_imap_port?: number;
  mail_imap_user?: string;
  mail_imap_password?: string;
  mail_poll_interval_ms?: number;
  mail_max_wait?: number;
  captcha_enable_cv_slider?: boolean;
  captcha_solver_provider?: string;
  captcha_solver_api_key?: string;
  run_headless?: boolean;
  run_delay_between_s: number;
  run_chrome_channel?: string;
  run_no_mail_threshold?: number;
  run_max_ip_rounds?: number;
}

export interface AccountLedgerItem {
  id: string;
  project: string;
  email: string;
  password: string;
  credential: string;
  has_key: boolean;
  kind: string;
  ip: string;
  created_at: string;
}

export interface AccountsLedgerResponse {
  total: number;
  with_key: number;
  without_key: number;
  by_project: Record<string, number>;
  items: AccountLedgerItem[];
}

export interface ProxyHistorySiteStat {
  site: string;
  score: number;
  success_count: number;
  fail_count: number;
  in_cooldown?: boolean;
  last_success_at?: string;
}

export interface ProxyNodeItem {
  port: number;
  name: string;
  available: boolean;
  blacklisted: boolean;
  exit_ip: string;
  residential: boolean;
  clean: boolean;
  latency_ms: number | null;
  hist_score?: number;
  hist_success?: number;
  hist_fail?: number;
  hist_attempts?: number;
  hist_success_rate?: number | null;
  hist_in_cooldown?: boolean;
  hist_last_used_at?: string;
  hist_last_success_at?: string;
  hist_sites?: ProxyHistorySiteStat[];
}

export interface ProxyHistoryRecord {
  key: string;
  port: number | null;
  node_name: string;
  exit_ip: string;
  residential: boolean;
  available: boolean;
  live: boolean;
  score: number;
  success_count: number;
  fail_count: number;
  attempts: number;
  success_rate: number | null;
  in_cooldown: boolean;
  last_used_at: string;
  last_success_at: string;
  sites: ProxyHistorySiteStat[];
}

export interface ProxyHistorySummary {
  total_keys: number;
  with_success: number;
  total_success: number;
  total_fail: number;
  in_cooldown: number;
  sites_count: number;
  sites: string[];
}

export interface ProxyNodesResponse {
  source: string;
  online: boolean;
  latency_ms: number;
  total: number;
  available: number;
  clean_count: number;
  nodes: ProxyNodeItem[];
  history_summary?: ProxyHistorySummary;
  history_records?: ProxyHistoryRecord[];
}

export interface ProAdapterItem {
  name: string;
  class_name: string;
  target_url: string;
  file: string;
  lines: number;
  tier?: 'verified' | 'partial' | 'template';
}

export interface GeneratedProfile {
  first_name: string;
  last_name: string;
  full_name: string;
  country: string;
  country_code: string;
  state: string;
  state_code: string;
  city: string;
  address: string;
  address_line2?: string;
  zip_code: string;
  phone: string;
  area_code?: string;
  email: string;
  birthday: string;
  organization: string;
  job_title: string;
  ein?: string;
  credit_card_type?: string;
  credit_card_number?: string;
  credit_card_exp?: string;
  credit_card_cvv?: string;
  address_source?: string;
  address_verified?: boolean;
  latitude?: number;
  longitude?: number;
}

export interface GeneratedCard {
  brand: string;
  card_number: string;
  card_number_formatted: string;
  bin_prefix: string;
  exp_month: string;
  exp_year: string;
  exp_formatted: string;
  cvv: string;
  cardholder_name: string;
}

export interface TotpResult {
  code: string;
  period: number;
  remaining: number;
}

/* ---------- AI Engine & Autonomous Agent Types ---------- */

export type LlmFormat = 'openai' | 'openai-responses' | 'anthropic' | 'gemini';
export type MaxTokensField = 'max_tokens' | 'max_completion_tokens';
export type ThinkingMode = 'none' | 'enabled' | 'disabled';
export type ReasoningEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface LlmKeyPoolItem {
  id: string;
  hint: string;
  state: 'ok' | 'resting';
  cooldown_secs?: number;
  why?: string;
  fails?: number;
  last_error?: string;
}

export interface LlmRetryPolicy {
  connect?: {
    max_retries?: number;
    backoff_ms?: number;
    max_backoff_ms?: number;
  };
  empty?: {
    max_retries?: number;
    backoff_ms?: number;
  };
  stream?: {
    pre_token_retries?: number;
    backoff_ms?: number;
    retry_single_only?: boolean;
  };
  breaker?: {
    hard_cooldown_s?: number;
    soft_threshold?: number;
    soft_ladder_s?: number[];
    key_rest_429_s?: number;
    key_rest_hard_s?: number;
  };
}

export interface LlmProfileHealth {
  id?: string;
  name?: string;
  model?: string;
  active?: boolean;
  excluded?: boolean;
  state?: 'ok' | 'degraded' | 'tripped' | string;
  fails?: number;
  cooldown_secs?: number;
  status?: 'healthy' | 'ok' | 'degraded' | 'error' | 'circuit_open' | 'unconfigured' | string;
  ok?: boolean;
  healthy?: boolean;
  circuit_open?: boolean;
  cooldown_remaining_s?: number;
  cooldown_s?: number;
  consecutive_failures?: number;
  last_error?: string;
  last_latency_ms?: number;
}

export interface LlmProfile {
  id: string;
  name: string;
  format: LlmFormat;
  model: string;
  base_url: string;
  proxy_url?: string;
  proxy?: string;
  api_key?: string;
  api_key_hint?: string;
  api_key_masked?: string;
  masked_key?: string;
  has_key?: boolean;
  has_api_key?: boolean;
  max_tokens: number;
  max_tokens_field: MaxTokensField;
  temperature: number;
  priority: number;
  context_window_k?: number;
  model_context_windows?: Record<string, number>;
  model_reasoning_caps?: Record<string, import('./lib/modelContext').ModelReasoningCap>;
  thinking_mode?: ThinkingMode;
  thinking?: ThinkingMode;
  reasoning_effort: ReasoningEffort;
  streaming?: boolean;
  excluded?: boolean;
  pool_enabled?: boolean;
  in_pool?: boolean;
  active?: boolean;
  is_active?: boolean;
  health?: LlmProfileHealth;
  circuit_open?: boolean;
  cooldown_remaining_s?: number;
  consecutive_failures?: number;
  last_error?: string;
  last_latency_ms?: number;
  icon?: string;
  icon_url?: string;
  enabled?: boolean;
  pinned_models?: string[];
  catalog_models?: string[];
  key_count?: number;
  healthy_key_count?: number;
  key_pool?: LlmKeyPoolItem[];
  rate_per_second?: number;
  rate_per_minute?: number;
  session_header_key?: string;
  bind_fallback?: boolean | null;
  retry_policy?: LlmRetryPolicy | null;
  source_magpie_id?: string;
}

export interface LlmPoolConfig {
  enabled: boolean;
  failover?: boolean;
  cooldown_s?: number;
  max_failures?: number;
  strategy?: string;
  record_bodies?: boolean;
}

export interface LlmCallLog {
  id?: string;
  ts: string;
  created_at?: string;
  session_id?: string;
  profile_id?: string;
  profile_name: string;
  model: string;
  ok?: boolean;
  status?: string | number;
  status_code?: number;
  latency_ms: number;
  input_tokens?: number;
  output_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  cache_hit_pct?: number;
  context_tokens?: number;
  tok_s?: number;
  ttft_ms?: number;
  last_tok_s?: number;
  last_ttft_ms?: number;
  error?: string;
  has_bodies?: boolean;
  request_body?: unknown;
  response_body?: unknown;
}

export interface LlmProfilesResponse {
  active_id?: string;
  active_profile_id?: string;
  profiles: LlmProfile[];
  pool?: LlmPoolConfig;
  pool_enabled?: boolean;
  record_bodies?: boolean;
  pool_status?: LlmProfileHealth[];
  health?: Record<string, LlmProfileHealth>;
  recent_calls?: LlmCallLog[];
  retry_policy?: LlmRetryPolicy;
  bind_fallback?: boolean;
}

export interface MagpieProviderPreview {
  id: string;
  name: string;
  format: LlmFormat;
  base_url: string;
  enabled: boolean;
  delisted?: boolean;
  icon?: string;
  icon_url?: string;
  pinned_models: string[];
  catalog_models: string[];
  key_count: number;
  key_hints: string[];
  already_imported?: boolean;
}

export interface MagpieStatusResponse {
  available: boolean;
  config_path?: string;
  gateway_addr?: string;
  gateway_version?: string;
  gateway_online?: boolean;
  gateway_imported?: boolean;
  providers: MagpieProviderPreview[];
  total_keys?: number;
}

export interface LlmTestResult {
  ok: boolean;
  latency_ms?: number;
  reply?: string;
  content?: string;
  text?: string;
  model?: string;
  error?: string;
  detail?: string;
}

export interface AgentToolMeta {
  name: string;
  label?: string;
  description: string;
  risk: 'read' | 'write' | 'exec' | string;
  category?: string;
}

export interface AgentSkillItem {
  name: string;
  size_kb: number;
  description: string;
  path?: string;
  enabled?: boolean;
}

export type GuardPolicy = 'deny' | 'ask' | 'allow';

export interface GuardRule {
  id: string;
  priority: number;
  name: string;
  tool: string;
  pattern: string;
  policy: GuardPolicy | string;
  enabled: boolean;
  description?: string;
}

export interface GuardDryRunResult {
  ok: boolean;
  policy: GuardPolicy | string;
  matched_rule?: GuardRule | null;
  rendered_message?: string;
}

export interface AgentApproval {
  id: string;
  approval_id?: string;
  session_id?: string;
  tool: string;
  tool_name?: string;
  rule_name?: string;
  reason?: string;
  note?: string;
  args?: Record<string, unknown> | string;
  status: 'pending' | 'approved' | 'rejected' | string;
  created_at?: string;
  decided_at?: string;
}

export type AgentPermissionMode = 'standard' | 'full_access';

export interface AgentConfigData {
  name: string;
  description: string;
  llm_profile_id: string;
  max_steps: number;
  default_permission_mode?: AgentPermissionMode;
  github_research_enabled?: boolean;
  system_prompt: string;
  enabled_tools: string[];
  enabled_skills: string[];
}

export interface AgentConfigResponse extends Partial<AgentConfigData> {
  agent?: Partial<AgentConfigData>;
  config?: Partial<AgentConfigData>;
  available_tools?: AgentToolMeta[];
  tools?: AgentToolMeta[];
  skills?: AgentSkillItem[];
  available_skills?: AgentSkillItem[];
  guard_rules?: GuardRule[];
  guards?: GuardRule[];
  rules?: GuardRule[];
  approvals?: AgentApproval[];
}

export type AgentSessionStatus = 'idle' | 'running' | 'waiting_approval' | 'done' | 'failed' | 'error' | 'stopped';

export interface AgentPlanStep {
  id?: string;
  title?: string;
  label?: string;
  text?: string;
  description?: string;
  status: 'pending' | 'running' | 'done' | 'failed' | string;
  detail?: string;
}

export interface AgentMessageMetrics {
  model?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  cache_hit_pct?: number;
  tok_s?: number;
  ttft_ms?: number;
  latency_ms?: number;
}

export interface AgentMessageImage {
  name: string;
  subpath?: string;
  url?: string;
  mime?: string;
  size_bytes?: number;
  detail?: string;
}

export interface AgentMessage {
  id?: string;
  role: 'user' | 'assistant' | 'tool' | 'approval' | 'system' | 'compaction' | 'llm_notice' | string;
  content?: string;
  images?: AgentMessageImage[];
  thinking?: string;
  model?: string;
  metrics?: AgentMessageMetrics;
  ts?: string;
  created_at?: string;
  // Inline LLM status notice fields (402/401/429/retry/failover/guard)
  kind?: string;
  level?: 'error' | 'warn' | 'info' | string;
  title?: string;
  detail?: string;
  profile_name?: string;
  status_code?: number;
  // Tool execution fields
  tool_call_id?: string;
  call_id?: string;
  tool_name?: string;
  tool?: string;
  name?: string;
  tool_args?: Record<string, unknown> | string;
  args?: Record<string, unknown> | string;
  arguments?: Record<string, unknown> | string;
  tool_result?: string;
  output?: string;
  result?: string;
  duration_ms?: number;
  status?: string;
  ok?: boolean;
  error?: string;
  screenshot_url?: string;
  checkpoint_id?: string;
  auto_approved?: boolean;
  // Approval inline fields
  approval_id?: string;
  approval_conflict?: boolean;
  rule_name?: string;
  rule?: string;
  reason?: string;
  note?: string;
  // Mid-run steering & /goal badge
  steered?: boolean;
  goal?: boolean;
  // Real context compaction checkpoint fields
  tokens_before?: number;
  tokens_after?: number;
  dropped_messages?: number;
  kept_messages?: number;
  touched_sites?: string[];
  touched_files?: string[];
  auto?: boolean;
  custom_instructions?: string;
}

export interface AgentSideQuestionTool {
  id: string;
  name: string;
  args?: Record<string, unknown>;
  ok?: boolean;
  status?: 'running' | 'done' | 'failed';
  output?: string;
  duration_ms?: number;
  ts?: string;
}

export interface AgentSideQuestionQueueItem {
  id: string;
  question: string;
  images?: AgentMessageImage[];
  files?: string[];
  created_at?: string;
}

export interface AgentToolTailState {
  tool_name: string;
  lines: string[];
  elapsed_s?: number;
  updated_at?: number;
}

export interface AgentSideQuestion {
  id: string;
  question: string;
  images?: AgentMessageImage[];
  files?: Array<string | { name?: string; subpath?: string; size_bytes?: number; truncated?: boolean }>;
  answer: string;
  status?: 'done' | 'failed' | string;
  failed?: boolean;
  error?: string;
  stop_code?: string;
  stop_hint?: string;
  thinking?: string;
  tools?: AgentSideQuestionTool[];
  model?: string;
  latency_ms?: number;
  ttft_ms?: number;
  tok_s?: number;
  input_tokens?: number;
  output_tokens?: number;
  cache_read_tokens?: number;
  cache_hit_pct?: number;
  ts?: string;
}

export interface AgentTokenUsage {
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  context_tokens?: number;
  last_tok_s?: number;
  last_ttft_ms?: number;
}

export interface AgentGoalState {
  active: boolean;
  objective: string;
  requires_credential?: boolean;
  target_count?: number;
  achieved_credentials?: number;
  nudges?: number;
  consecutive_nudges?: number;
  max_steps?: number;
  status?: 'running' | 'achieved' | 'blocked' | 'stopped' | 'limit_reached' | string;
  blocked_reason?: string;
}

export interface AgentQueuedMessage {
  id: string;
  content: string;
  images?: AgentMessageImage[];
  target_url?: string;
  llm_profile_id?: string;
  llm_model?: string;
  goal_mode?: boolean;
  ts?: string;
}

export interface AgentSessionSummary {
  id: string;
  title: string;
  title_source?: 'default' | 'auto' | 'user' | string;
  status: AgentSessionStatus | string;
  stop_code?: string;
  goal_status?: AgentGoalState['status'] | null;
  error?: string;
  target_url?: string;
  llm_profile_id?: string;
  llm_model?: string;
  llm_reasoning_effort?: string;
  model?: string;
  steps_count?: number;
  step_count?: number;
  steps?: number;
  message_count?: number;
  input_tokens?: number;
  output_tokens?: number;
  last_seq?: number;
  queued_count?: number;
  goal_active?: boolean;
  active_tool?: string;
  active_tool_elapsed_s?: number;
  permission_mode?: AgentPermissionMode;
  live_activity?: string;
  live_tool_started_at?: number;
  pending_approval_tool?: string;
  side_question_queue?: AgentSideQuestionQueueItem[];
  resumable?: boolean;
  resume_hint?: string;
  external_running?: boolean;
  external_pid?: number;
  external_project?: string;
  external_entry?: string;
  external_started_at?: string;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  context_tokens?: number;
  last_tok_s?: number;
  last_ttft_ms?: number;
  pinned?: boolean;
  archived?: boolean;
  tags?: string[];
  created_at?: string;
  updated_at?: string;
}

export interface AgentSessionUpload {
  name: string;
  path: string;
  subpath?: string;
  url?: string;
  mime?: string;
  is_image?: boolean;
  size_bytes: number;
  uploaded_at?: string;
}

export interface AgentSessionDetail extends AgentSessionSummary {
  messages: AgentMessage[];
  queued_messages?: AgentQueuedMessage[];
  goal_state?: AgentGoalState | null;
  plan_steps?: AgentPlanStep[];
  side_questions?: AgentSideQuestion[];
  uploads?: AgentSessionUpload[];
  last_error?: string;
  usage?: AgentTokenUsage;
  token_usage?: AgentTokenUsage;
  input_tokens?: number;
  output_tokens?: number;
  last_seq?: number;
  cache_read_tokens?: number;
  cache_write_tokens?: number;
  context_tokens?: number;
  last_tok_s?: number;
  last_ttft_ms?: number;
  pending_approval?: AgentApproval | null;
}

export type HubRouteId =
  | 'dashboard'
  | 'agent'
  | 'fleet'
  | 'mail'
  | 'proxies'
  | 'vault'
  | 'assets'
  | 'usage'
  | 'tools'
  | 'ai-config'
  | 'studio'
  | 'compound'
  | 'layout'
  | 'system'
  | 'settings';

export type LegacyRouteId =
  | 'services'
  | 'accounts'
  | 'keys'
  | 'materials'
  | 'builtin-mail'
  | 'recycle'
  | 'notify'
  | 'editions'
  | 'token-usage';

export type RouteId = HubRouteId | LegacyRouteId;

export interface LlmUsageSummary {
  calls: number;
  ok_calls: number;
  fail_calls: number;
  success_rate: number;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number | null;
  avg_latency_ms: number;
  avg_ttft_ms: number;
  avg_tok_s: number;
  estimated_cost_usd: number;
  no_cache_cost_usd: number;
  cache_saved_usd: number;
  cache_savings_pct: number;
  today_tokens: number;
  today_calls: number;
  today_cost_usd: number;
  models_count: number;
  profiles_count: number;
  sessions_count: number;
}

export interface LlmUsageSeriesPoint {
  bucket: string;
  label: string;
  calls: number;
  ok_calls: number;
  fail_calls: number;
  success_rate: number;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number | null;
  avg_latency_ms: number;
  avg_ttft_ms: number;
  avg_tok_s: number;
  estimated_cost_usd: number;
  no_cache_cost_usd: number;
  cache_saved_usd: number;
  cache_savings_pct: number;
}

export interface LlmUsageHeatmapCell {
  key: string;
  date: string;
  short_label: string;
  weekday?: number;
  total_tokens: number;
  calls: number;
  cache_hit_pct: number | null;
  estimated_cost_usd: number;
  level: 0 | 1 | 2 | 3 | 4 | number;
}

export interface LlmUsageModelRow {
  model: string;
  share_pct: number;
  pricing_tier: string;
  pricing_matched: boolean;
  calls: number;
  ok_calls: number;
  fail_calls: number;
  success_rate: number;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number | null;
  avg_latency_ms: number;
  avg_ttft_ms: number;
  avg_tok_s: number;
  estimated_cost_usd: number;
  no_cache_cost_usd: number;
  cache_saved_usd: number;
  cache_savings_pct: number;
}

export interface LlmUsageProfileRow {
  profile_key: string;
  profile_id: string;
  profile_name: string;
  format: string;
  base_url: string;
  icon_url: string;
  models_count: number;
  share_pct: number;
  calls: number;
  ok_calls: number;
  fail_calls: number;
  success_rate: number;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number | null;
  avg_latency_ms: number;
  avg_ttft_ms: number;
  avg_tok_s: number;
  estimated_cost_usd: number;
  no_cache_cost_usd: number;
  cache_saved_usd: number;
  cache_savings_pct: number;
}

export interface LlmUsageSessionRow {
  session_id: string;
  title: string;
  status: string;
  target_url: string;
  model: string;
  steps_count: number;
  updated_at: string;
  created_at: string;
  input_tokens: number;
  uncached_input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cache_hit_pct: number | null;
  estimated_cost_usd: number;
  cache_saved_usd: number;
  window_calls: number;
  window_total_tokens: number;
  has_pruned_history: boolean;
}

export interface LlmUsageAnalyticsResponse {
  range: string;
  granularity: 'hour' | 'day' | string;
  generated_at: string;
  summary: LlmUsageSummary;
  session_lifetime: {
    sessions_count: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    total_tokens: number;
    cache_hit_pct: number | null;
    estimated_cost_usd: number;
    cache_saved_usd: number;
    has_older_pruned: boolean;
  };
  series: LlmUsageSeriesPoint[];
  heatmap: {
    mode: 'hourly' | 'daily';
    cells: LlmUsageHeatmapCell[];
  };
  by_model: LlmUsageModelRow[];
  by_profile: LlmUsageProfileRow[];
  by_session: LlmUsageSessionRow[];
  filters: {
    profiles: Array<{ id: string; name: string }>;
    models: string[];
  };
  pricing_note: string;
}

/* ---------- Resource Vault (素材库) Types ---------- */

export type VaultTab = 'captcha' | 'services' | 'links' | 'items';

export interface VaultSummary {
  captcha_total: number;
  captcha_enabled: number;
  captcha_default_provider: string;
  services_total: number;
  services_enabled: number;
  service_keys_total?: number;
  service_keys_active?: number;
  services_by_category: Record<string, number>;
  links_total: number;
  links_active: number;
  links_by_category: Record<string, number>;
  items_total: number;
  items_enabled: number;
  items_by_kind: Record<string, number>;
  total_entries: number;
}

export interface VaultCaptchaPreset {
  provider: string;
  label: string;
  default_base: string;
  currency: string;
  hint: string;
}

export interface VaultCaptchaProvider {
  id: string;
  provider: string;
  name: string;
  api_base: string;
  has_key: boolean;
  api_key_hint: string;
  enabled: boolean;
  is_default: boolean;
  balance: number | null;
  currency: string;
  last_checked_at: number;
  last_error: string;
  note: string;
  created_at: number;
  updated_at: number;
}

export interface VaultServicePreset {
  id: string;
  name: string;
  slug: string;
  category: string;
  base_url: string;
  auth_type: string;
  auth_param: string;
  note: string;
}

export interface VaultExternalService {
  id: string;
  slug: string;
  vault_ref: string;
  name: string;
  category: string;
  base_url: string;
  auth_type: string;
  auth_param: string;
  has_secret: boolean;
  secret_hint: string;
  key_count?: number;
  active_key_count?: number;
  cooldown_key_count?: number;
  exhausted_key_count?: number;
  extra_headers: Record<string, string>;
  tags: string[];
  site_scope: string;
  enabled: boolean;
  note: string;
  use_count: number;
  last_used_at: number;
  created_at: number;
  updated_at: number;
}

export interface VaultServiceKeyItem {
  id: string;
  service_id: string;
  key_hint: string;
  label: string;
  status: 'active' | 'cooldown' | 'exhausted' | 'dead' | 'disabled' | string;
  cooldown_remaining: number;
  use_count: number;
  fail_count: number;
  last_used_at: number;
  last_error: string;
  created_at: number;
  updated_at: number;
}

export interface VaultLinkItem {
  id: string;
  category: string;
  value: string;
  label: string;
  tags: string[];
  site_scope: string;
  status: 'active' | 'disabled' | string;
  use_count: number;
  last_used_at: number;
  last_used_site: string;
  used_sites: string[];
  note: string;
  created_at: number;
  updated_at: number;
}

export interface VaultReusableItem {
  id: string;
  slug: string;
  kind: 'text' | 'kv' | 'account' | 'totp' | string;
  title: string;
  account_or_key: string;
  content: string;
  has_secret: boolean;
  secret_hint: string;
  allow_agent_read: boolean;
  tags: string[];
  site_scope: string;
  enabled: boolean;
  note: string;
  use_count: number;
  last_used_at: number;
  created_at: number;
  updated_at: number;
}
