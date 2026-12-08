// Every setting comes from the environment (.env in development), read when used, so the same build runs anywhere.
// The names match .env.example. Secrets (keys, passwords) never have a default and are never logged.

const env = (name: string, fallback = '') => (process.env[name] ?? '').trim() || fallback
const num = (name: string, fallback: number) => {
  const value = Number(env(name))
  return Number.isFinite(value) && env(name) !== '' ? value : fallback
}

export function settings() {
  return {
    dbPath: env('DB_PATH', './.data/app.sqlite'),
    promptDir: env('PROMPT_DIR', '../prompts'),
    // The factory simulator's API. It has no sign-in of its own, so it must only listen on the factory network.
    simUrl: env('SIM_URL', 'http://127.0.0.1:8090').replace(/\/+$/, ''),
    simTimeoutMs: num('SIM_TIMEOUT_MS', 8000),
    // The 60 days of order, supplier and maintenance history used for the forecast and supplier reliability.
    historyDir: env('HISTORY_DIR', '../../factory-sim/history'),
    // Cloud model: reads the factory messages and words the plan summary. Messages carry no personal data.
    llmApiKey: env('LLM_API_KEY'),
    llmModel: env('LLM_MODEL', 'gpt-6-luna'),
    llmBaseUrl: env('LLM_BASE_URL'),
    dailyCostCapUsd: num('DAILY_COST_CAP_USD', 2),
    // Local model (Ollama): the second reader when the cloud model is down or over its daily cap.
    localLlmUrl: env('LOCAL_LLM_URL', 'http://127.0.0.1:11434'),
    localLlmModel: env('LOCAL_LLM_MODEL'),
    aiTimeoutMs: num('AI_TIMEOUT_MS', 20_000),
    // Approval thresholds: a decision above any of these waits for a planner.
    expediteApprovalRm: num('EXPEDITE_APPROVAL_RM', 300),
    purchaseApprovalRm: num('PURCHASE_APPROVAL_RM', 20_000),
    overtimeApprovalMin: num('OVERTIME_APPROVAL_MIN', 240),
    // Submission. Manual clock: AUTOPILOT=true submits as soon as nothing waits for approval. Auto clock: the plan
    // is submitted when SUBMIT_AT_SECONDS_LEFT seconds of the simulated day are left, so late messages still count.
    autopilot: env('AUTOPILOT', 'false') === 'true',
    submitAtSecondsLeft: num('SUBMIT_AT_SECONDS_LEFT', 0),
    submitAtFraction: num('SUBMIT_AT_FRACTION', 0.25),
    workerEnabled: env('WORKER_ENABLED', 'true') !== 'false',
    apiRatePerMinute: num('API_RATE_PER_MINUTE', 600),
    trustProxy: env('TRUST_PROXY') === 'true',
    // The first administrator, created at the first start only. No default; 12 characters or more.
    adminEmail: env('ADMIN_EMAIL'),
    adminPassword: env('ADMIN_PASSWORD'),
  }
}

export type Settings = ReturnType<typeof settings>
