# Technical Architecture & Interface Plan: [Feature Name]

**Spec Reference:** `[SPEC-001]`  
**Author:** Master Orchestrator

---

## 1. System Architecture & Module Boundaries

```mermaid
flowchart LR
    Client --> InterfaceLayer["Interface / API Layer"]
    InterfaceLayer --> ServiceA["Domain Service A"]
    InterfaceLayer --> ServiceB["Domain Service B"]
    ServiceA --> Storage["Data / Storage Layer"]
    ServiceB --> Storage
```

---

## 2. Shared Interface Contracts (Immutable during parallel run)

> [!IMPORTANT]
> Workers MUST adhere strictly to these contract signatures. Do not modify method signatures or type definitions during worker execution without master coordination.

### Data Models & Schemas:
```typescript
// Example Interface / Schema
export interface FeaturePayload {
  id: string;
  name: string;
  options?: Record<string, unknown>;
}

export interface FeatureResult {
  success: boolean;
  timestamp: string;
  data: FeaturePayload;
}
```

### Service Signatures:
```typescript
export interface FeatureService {
  process(payload: FeaturePayload): Promise<FeatureResult>;
}
```

---

## 3. Component Breakdown & Target Files

| Component | Target File(s) | Assigned Stage | Dependencies |
| :--- | :--- | :--- | :--- |
| **Data Models & Types** | `src/models/feature.ts` | Stage 1 | None |
| **Service A** | `src/services/service_a.ts` | Stage 2 | `src/models/feature.ts` |
| **Service B** | `src/services/service_b.ts` | Stage 2 | `src/models/feature.ts` |
| **API Route / Controller** | `src/routes/feature.ts` | Stage 3 | Service A, Service B |
| **Integration Tests** | `tests/feature.spec.ts` | Stage 3 | All components |
