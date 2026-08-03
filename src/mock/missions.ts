export interface Contract {
  id: string;
  agent: string;
  target: string;
  status: 'RUNNING' | 'WAITING' | 'QUEUED' | 'COMPLETED' | 'FAILED';
  body: string;
}

export interface Mission {
  id: string;
  title: string;
  ts: string;
  on: boolean;
  status: 'running' | 'paused' | 'aborted' | 'completed';
  pp: string;
  userPrompt: string;
  contracts: Contract[];
}

export const INITIAL_MISSIONS: Mission[] = [
  {
    id: "MIS-014",
    title: "Payment retries",
    ts: "04:08",
    on: true,
    status: 'running',
    pp: "Add a retry policy with idempotency keys to the payment service in atlas-core. Cover network errors and 5xx.",
    userPrompt: "Add a retry policy with idempotency keys to charge() in the payment service of atlas-core. It should retry on network errors and 5xx, use jittered exponential backoff, and never double-charge. Add tests, and update the frontend to surface a \"retrying…\" state in the checkout summary.",
    contracts: [
      {
        id: "C-031",
        agent: "claude.backend.eng",
        target: "./services/api",
        status: "RUNNING",
        body: "You are claude.backend.eng operating inside ./services/api.\nImplement a retry layer around charge() in payment_service.go:\n  · retry on network errors and 5xx responses\n  · jittered exponential backoff (base 200ms, cap 5s, max 4 attempts)\n  · accept and forward an idempotency-key header on every attempt\n  · log every retry to the runtime bus\nWrite unit tests covering each branch. Open a patch when green."
      },
      {
        id: "C-032",
        agent: "codex.frontend.eng",
        target: "./web",
        status: "WAITING",
        body: "You are codex.frontend.eng operating inside ./web.\nAfter C-031 closes, surface the retry state in the checkout summary:\n  · read order.retryState from the new payment client\n  · render a subtle \"retrying…\" line under the total\n  · keep the existing CTA disabled while retrying\nMatch the existing checkout type scale. No new dependencies."
      },
      {
        id: "C-033",
        agent: "reviewer",
        target: "./",
        status: "QUEUED",
        body: "You are reviewer. When C-031 and C-032 close, audit the diff:\n  · verify retries cannot double-charge on success-then-timeout\n  · verify the idempotency-key propagates end-to-end\n  · flag any new dependency, network call, or unsafe shell exec\nApprove or request changes with a single, specific note per finding."
      }
    ]
  },
  {
    id: "MIS-013",
    title: "Checkout RetryBadge",
    ts: "02:51",
    on: false,
    status: 'completed',
    pp: "Wire the new RetryBadge component into the checkout summary card.",
    userPrompt: "Wire the new RetryBadge component into the checkout summary card. Make sure it uses accent-dim for styling and animates smoothly.",
    contracts: [
      {
        id: "C-030",
        agent: "codex.frontend.eng",
        target: "./web",
        status: "COMPLETED",
        body: "Wire the RetryBadge component in the React summary interface. Verify layout compatibility on mobile."
      }
    ]
  },
  {
    id: "MIS-012",
    title: "Split Orders Endpoint",
    ts: "yesterday",
    on: false,
    status: 'completed',
    pp: "Split the orders endpoint into list / detail handlers and add pagination.",
    userPrompt: "Split the orders endpoint into list / detail handlers and add pagination. Target services/api/orders.go.",
    contracts: [
      {
        id: "C-029",
        agent: "claude.backend.eng",
        target: "./services/api",
        status: "COMPLETED",
        body: "Refactor orders list handler to support pagination offsets and details routing."
      }
    ]
  },
  {
    id: "MIS-011",
    title: "Auth Middleware Audit",
    ts: "yesterday",
    on: false,
    status: 'completed',
    pp: "Audit the auth middleware for unhandled error paths.",
    userPrompt: "Audit the auth middleware for unhandled error paths. Check for token expiration panic cases.",
    contracts: []
  },
  {
    id: "MIS-010",
    title: "OpenAPI Generation",
    ts: "2d ago",
    on: false,
    status: 'completed',
    pp: "Generate OpenAPI spec from the current API handlers.",
    userPrompt: "Generate OpenAPI spec from the current API handlers. Output swagger.yaml inside spec folder.",
    contracts: []
  }
];
