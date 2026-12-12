# CrowdGuard AI: Screen Specifications

## Route map
| Route | Screen | User |
|---|---|---|
| /join | Service selection | Customer |
| /token/:id | Token status | Customer |
| /operator | Operator console | Operator |
| /admin | Live dashboard | Admin |
| /admin/forecast | Crowd forecast | Admin |
| /admin/simulation | Comparison | Admin, judges |
| /admin/settings | Counters and services | Admin |
| /display | TV board | Public |

## 1. Join (`/join`, mobile)
```
┌──────────────────────────┐
│ CrowdGuard   Branch name │
│ Crowd now: ● Medium      │
│                          │
│ What do you need today?  │
│ [Cash deposit    ~8 min] │
│ [Cash withdrawal ~5 min] │
│ [Account help   ~18 min] │
│ [Documents      ~12 min] │
│ ☐ I need priority service│
│ [       Get token      ] │
└──────────────────────────┘
```
Button is disabled until a service is selected.

## 2. Token status (`/token/:id`, mobile)
```
┌──────────────────────────┐
│        Your token        │
│          D-014           │
│       ● Waiting          │
│   Go to: Counter 3       │
│   3 ahead · About 12 min │
│ Why this counter?        │
│ Shortest wait for deposit│
│ [     Cancel token     ] │
└──────────────────────────┘
```
When called: full-screen blue "Your turn. Go to Counter 3" with vibration.

## 3. Operator console (`/operator`, desktop)
```
┌──────────────────────────────────────────────┐
│ Counter 3 ▾            ● Open   [Pause]      │
├──────────────────────┬───────────────────────┤
│ NOW SERVING          │ NEXT IN QUEUE         │
│ D-011                │ D-012  Deposit  9 min │
│ Cash deposit 02:41   │ A-004  Account  6 min │
│ [Complete] [Recall]  │ D-014  Deposit  2 min │
│ [No-show]            │        [Reassign]     │
│ [   Call next  ]     │                       │
└──────────────────────┴───────────────────────┘
```
Shortcuts: N call next, S start, C complete, R recall.

## 4. Live dashboard (`/admin`)
```
┌────────┬─────────────────────────────────────┐
│ Sidebar│ [Waiting] [Avg wait] [Max] [Served] │
│        │ Counter cards: C1  C2  C3  C4       │
│        │ Queue length over time │ Alerts     │
└────────┴─────────────────────────────────────┘
```
Alerts: wait over 30 min, counter paused with queue, high crowd forecast.

## 5. Crowd forecast (`/admin/forecast`)
- Bar chart: expected arrivals for the next 4 hours.
- Line: today's actual against the usual average.
- Suggestion card, for example "High crowd expected at 1 pm. Consider opening C2."
- Label: "Forecast based on simulated data".

## 6. Simulation (`/admin/simulation`)
- Controls: number of customers, arrival pattern, random seed, **Run**.
- Three columns: Shortest queue, Shared FCFS, CrowdGuard.
- Rows: average wait, maximum wait, % within 15 min, utilisation, incompatible assignments.
- Chart: queue length over time for all three.

## 7. Settings (`/admin/settings`)
Table of counters (status, services, speed) and services (name, code, default time). Edit in a side panel.

## 8. TV display (`/display`)
```
┌──────────────────────────────────────────────┐
│ NOW CALLING                                  │
│   D-014  →  Counter 3                        │
├──────────────────────────────────────────────┤
│ C1 W-021 │ C2 W-022 │ C3 D-014 │ C4 A-009    │
│ Scan to join the queue  [QR]                 │
└──────────────────────────────────────────────┘
```
Dark theme, chime on each new call, token numbers only.
