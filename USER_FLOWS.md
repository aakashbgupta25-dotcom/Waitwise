# CrowdGuard AI: User Flows

## 1. Customer joins the queue
```mermaid
flowchart TD
  A[Scan QR] --> B[Choose service]
  B --> C{Eligible counter open?}
  C -- No --> D[Show help desk message]
  C -- Yes --> E[Priority option if eligible]
  E --> F[Get token]
  F --> G[Live status page]
  G --> H[Near-turn alert]
  H --> I[Your turn: go to counter]
  I --> J[Completed]
```

## 2. Operator serves a token
```mermaid
flowchart TD
  A[Select counter and open] --> B[Call next]
  B --> C{Customer arrives?}
  C -- No --> D[Recall]
  D --> E{Arrives?}
  E -- No --> F[Mark no-show]
  C -- Yes --> G[Start service]
  E -- Yes --> G
  G --> H[Complete]
  H --> B
  F --> B
```

## 3. Override a recommendation
```mermaid
flowchart LR
  A[View recommendation] --> B{Accept?}
  B -- Yes --> C[Token stays assigned]
  B -- No --> D[Pick another eligible counter]
  D --> E[Give reason]
  E --> F[Customer screen updates]
```

## 4. Counter pauses
```mermaid
flowchart LR
  A[Operator pauses] --> B[Find affected tokens]
  B --> C[Reassign in arrival order]
  C --> D[Notify customers]
  D --> E[Dashboard updates]
```

## 5. Admin monitoring
```mermaid
flowchart LR
  A[Open dashboard] --> B[Check load and alerts]
  B --> C[Check crowd forecast]
  C --> D[Open or pause counters]
```

## 6. Edge cases
| Case | Handling |
|---|---|
| Page refreshed or closed | Token ID saved on phone; status reopens |
| Second token for same service on same device | Show existing token |
| Customer cancels | Queue positions recalculate |
| No-show | Customer can rejoin with a new token |
| Customer has no smartphone | Operator or help desk creates token |
| Two operators call together | Server assigns each token only once |
