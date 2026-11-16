# Task Execution Matrix & Dependency Graph: [Feature Name]

**Spec Reference:** `[SPEC-001]`  
**Execution Strategy:** Multi-Agent Wave-Based Concurrency

---

## 🌊 Wave / Stage Breakdown

### Stage 1: Core Foundation & Types (Sequential / Pre-requisite)
- [ ] **TASK-1.1**: Define base data models and type contracts
  - **Worker Role:** `Foundation Builder`
  - **Files:** `src/types/feature.ts`
  - **Dependencies:** None
  - **Acceptance:** Type checks pass cleanly (`tsc` / `mypy` / `cargo check`).

---

### Stage 2: Parallel Domain Implementations (Concurrent Workers)
*All tasks in Stage 2 run concurrently via `invoke_subagent`.*

- [ ] **TASK-2.1**: Implement Service A (Business Logic A)
  - **Worker Role:** `Backend Specialist (Service A)`
  - **Files:** `src/services/service_a.ts`, `tests/unit/service_a.spec.ts`
  - **Dependencies:** `TASK-1.1`
  - **Acceptance:** Unit tests for Service A pass with 100% coverage of AC-1.

- [ ] **TASK-2.2**: Implement Service B (Business Logic B)
  - **Worker Role:** `Backend Specialist (Service B)`
  - **Files:** `src/services/service_b.ts`, `tests/unit/service_b.spec.ts`
  - **Dependencies:** `TASK-1.1`
  - **Acceptance:** Unit tests for Service B pass with 100% coverage of AC-2.

- [ ] **TASK-2.3**: Implement UI Component / CLI Handler
  - **Worker Role:** `Frontend/CLI Specialist`
  - **Files:** `src/ui/FeatureView.tsx`, `tests/ui/FeatureView.spec.tsx`
  - **Dependencies:** `TASK-1.1`
  - **Acceptance:** Component renders with mocked contracts and passes unit tests.

---

### Stage 3: Integration, Glue Code & E2E Validation (Sequential / QA)
- [ ] **TASK-3.1**: Wire routes, controllers and dependency injection
  - **Worker Role:** `Integration Engineer`
  - **Files:** `src/app.ts`, `src/routes/index.ts`
  - **Dependencies:** `TASK-2.1`, `TASK-2.2`, `TASK-2.3`
  - **Acceptance:** Server boots, endpoint returns 200 OK for valid requests.

- [ ] **TASK-3.2**: End-to-End & Acceptance Verification
  - **Worker Role:** `QA & Security Auditor`
  - **Files:** `tests/e2e/feature.e2e.spec.ts`
  - **Dependencies:** `TASK-3.1`
  - **Acceptance:** Full test suite passes; all acceptance criteria in `spec.md` checked off.
