# CrowdGuard AI: Product Requirements

**Tagline:** Less Waiting. Smarter Queues.
**Context:** Hackathon MVP, 24-hour build, 4 members

## 1. Problem
Banks and government offices have long, unpredictable queues, unevenly loaded counters, and customers who discover too late that they joined the wrong one.

## 2. Goals
- Give every customer a digital token and a live, approximate wait time.
- Recommend only counters that can perform the requested service.
- Balance load without unfair delays.
- Forecast crowd levels for the next few hours.
- Show a measured comparison against baseline queueing.

**Not in MVP:** login for customers, SMS/WhatsApp, CCTV counting, multi-branch, appointments, integration with real bank or government systems.

## 3. Users
| Role | Device | Needs |
|---|---|---|
| Customer | Own phone (mobile web) | Join queue, know wait and counter |
| Operator | Counter desktop | Call, complete, skip, pause |
| Admin / Manager | Desktop | Monitor load, forecast, configure |
| Public display | TV screen | Show tokens being called |

## 4. Requirements
| ID | Requirement | Priority |
|---|---|---|
| F1 | QR code opens the join page | Must |
| F2 | Select service, receive token | Must |
| F3 | Live position and estimated wait | Must |
| F4 | Counter eligibility filtering | Must |
| F5 | Counter recommendation with reasons | Must |
| F6 | Operator console: call, recall, start, complete, no-show, pause | Must |
| F7 | Operator override with reason | Must |
| F8 | Admin live dashboard | Must |
| F9 | Simulation: baseline vs CrowdGuard | Must |
| F10 | Public display board | Should |
| F11 | Crowd forecast by hour | Should |
| F12 | In-app and browser alert when turn is near | Should |
| F13 | Priority tokens (senior citizen, disability, pregnancy) | Should |

## 5. Demo setup
| Counter | Services | Speed factor |
|---|---|---|
| C1 | Cash deposit, Cash withdrawal | 1.0 |
| C2 | Cash withdrawal | 0.9 |
| C3 | Cash deposit, Account services | 1.1 |
| C4 | Account services, Document verification | 1.0 |

| Service | Code | Default time |
|---|---|---|
| Cash deposit | D | 4 min |
| Cash withdrawal | W | 3 min |
| Account services | A | 8 min |
| Document verification | V | 6 min |

A speed factor above 1.0 means a slower counter.

## 6. Queue logic
**Eligibility:** counter is open, not paused, and supports the service.

**Estimated wait at a counter**
`remaining time of current customer + sum(default time of each waiting token × speed factor)`

**Recommendation**
1. Filter to eligible counters.
2. Pick the lowest estimated wait.
3. If two are within 2 minutes, pick the one offering fewer services, keeping flexible counters free.
4. Return the reason in plain language.

**Fairness rules**
- A new regular token never moves ahead of an existing one.
- At most 1 priority token is called before the next regular token.
- A token waiting over 30 minutes is flagged and called next.
- When a counter pauses or closes, its tokens move to other eligible counters in original arrival order.

## 7. Crowd forecast
- Input: hour of day, day of week, historical arrivals.
- MVP model: average arrivals per weekday and hour, adjusted by today's actual-to-average ratio.
- Stretch: scikit-learn RandomForestRegressor.
- Output: expected arrivals for the next 4 hours and a Low / Medium / High label.
- The UI must state that the data is simulated.

## 8. Tech stack
React + Vite + Tailwind CSS, FastAPI, PostgreSQL, Chart.js, `qrcode` library. Live updates by polling every 3 seconds.

## 9. Data model
| Table | Fields |
|---|---|
| services | id, code, name, default_minutes |
| counters | id, name, status, speed_factor |
| counter_services | counter_id, service_id |
| tokens | id, number, service_id, counter_id, priority, status, created_at, called_at, started_at, completed_at |
| events | id, token_id, type, reason, created_at |

Token status: `waiting → called → serving → completed`, or `no_show` / `cancelled`.

## 10. API
| Method | Path | Purpose |
|---|---|---|
| GET | /services | List services with wait estimates |
| POST | /tokens | Create token, return recommendation |
| GET | /tokens/{id} | Status, position, wait, counter |
| POST | /tokens/{id}/cancel | Cancel token |
| POST | /tokens/{id}/reassign | Override counter with reason |
| POST | /counters/{id}/next | Call next token |
| POST | /tokens/{id}/{action} | recall, start, complete, no-show |
| PATCH | /counters/{id} | Open, pause, close |
| GET | /dashboard | Live metrics |
| GET | /forecast | Crowd forecast |
| POST | /simulate | Run comparison |

## 11. Success metrics
Average wait, maximum wait, % served within 15 minutes, counter utilisation, incompatible recommendations (target: 0).

**Baselines, both on identical arrivals and service times**
1. Customer joins the shortest visible eligible queue.
2. One shared first-come-first-served queue: a free counter takes the oldest compatible token.

The second is a strong baseline and may match or beat CrowdGuard. Report what the simulation shows.

## 12. 24-hour plan
| Hours | Work |
|---|---|
| 0–3 | Setup, database, API contract |
| 3–10 | Token flow, queue logic, customer and operator screens |
| 10–16 | Dashboard, simulation, display board |
| 16–20 | Forecast, integration, testing |
| 20–24 | Polish, demo rehearsal, backup video |

## 13. Safeguards
No names, phone numbers or account details are collected. Public screens show token numbers only. Wait times are labelled approximate.
