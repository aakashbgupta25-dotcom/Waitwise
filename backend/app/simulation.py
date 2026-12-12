from dataclasses import dataclass
import random
from typing import Dict, List, Set, Tuple
from sqlalchemy.orm import Session, joinedload

from .models import Counter, Service
from .schemas import PolicyMetricsOut, SimulationOut, SimulationRequest, SimulationSeriesOut


@dataclass
class SimCustomer:
    cid: int
    arrival_min: float
    service_id: int
    service_minutes: float
    actual_work_minutes: float
    priority: bool


@dataclass
class SimCounter:
    id: int
    name: str
    speed_factor: float
    service_ids: Set[int]


def _generate_arrivals(
    num_customers: int,
    pattern: str,
    seed: int,
    services: List[Service],
) -> List[SimCustomer]:
    rng = random.Random(seed)
    horizon = 240.0  # 4-hour simulated window

    # Weights across services: withdrawals & deposits more frequent than account/docs
    weights = []
    for s in services:
        if s.code == "W":
            weights.append(0.38)
        elif s.code == "D":
            weights.append(0.30)
        elif s.code == "A":
            weights.append(0.18)
        else:
            weights.append(0.14)

    arrival_times: List[float] = []
    for _ in range(num_customers):
        if pattern == "steady":
            t = rng.uniform(0, horizon)
        elif pattern == "morning_rush":
            if rng.random() < 0.72:
                t = max(0.0, min(horizon, rng.gauss(55.0, 26.0)))
            else:
                t = rng.uniform(0, horizon)
        elif pattern == "lunch_spike":
            if rng.random() < 0.75:
                t = max(0.0, min(horizon, rng.gauss(115.0, 22.0)))
            else:
                t = rng.uniform(0, horizon)
        else:  # two_peaks
            r = rng.random()
            if r < 0.42:
                t = max(0.0, min(horizon, rng.gauss(45.0, 20.0)))
            elif r < 0.84:
                t = max(0.0, min(horizon, rng.gauss(165.0, 22.0)))
            else:
                t = rng.uniform(0, horizon)
        arrival_times.append(round(t, 2))

    arrival_times.sort()
    customers: List[SimCustomer] = []
    for idx, t in enumerate(arrival_times):
        svc = rng.choices(services, weights=weights, k=1)[0]
        # Actual service duration varies slightly around default_minutes (0.75x to 1.35x)
        variance = rng.uniform(0.75, 1.35)
        actual_work = round(float(svc.default_minutes) * variance, 2)
        is_prio = rng.random() < 0.12
        customers.append(
            SimCustomer(
                cid=idx,
                arrival_min=t,
                service_id=svc.id,
                service_minutes=float(svc.default_minutes),
                actual_work_minutes=actual_work,
                priority=is_prio,
            )
        )
    return customers


def _simulate_policy(
    policy: str,
    customers: List[SimCustomer],
    counters: List[SimCounter],
    sample_points: List[int],
) -> Tuple[PolicyMetricsOut, List[int]]:
    n = len(customers)
    arr_idx = 0
    step = 0.5  # 30-second discrete steps

    # Per-counter state
    busy_until: Dict[int, float] = {c.id: 0.0 for c in counters}
    busy_time: Dict[int, float] = {c.id: 0.0 for c in counters}
    counter_queues: Dict[int, List[SimCustomer]] = {c.id: [] for c in counters}
    last_prio: Dict[int, bool] = {c.id: False for c in counters}

    # Shared queue for shared_fcfs
    shared_queue: List[SimCustomer] = []

    waits: List[float] = []
    incompatible = 0
    completed = 0
    queue_samples: Dict[int, int] = {}

    t = 0.0
    max_t = 720.0

    def pick_next_from_counter_queue(cid: int, now_t: float) -> SimCustomer:
        q = counter_queues[cid]
        if policy == "shortest_queue":
            return q.pop(0)
        # CrowdGuard fairness: >30m escalation + at most 1 priority before regular
        escalated = [c for c in q if (now_t - c.arrival_min) > 30.0]
        if escalated:
            chosen = escalated[0]
            q.remove(chosen)
            last_prio[cid] = chosen.priority
            return chosen
        prio = [c for c in q if c.priority]
        reg = [c for c in q if not c.priority]
        if prio and reg:
            if last_prio[cid]:
                chosen = reg[0]
                last_prio[cid] = False
            else:
                chosen = prio[0]
                last_prio[cid] = True
        elif prio:
            chosen = prio[0]
            last_prio[cid] = True
        else:
            chosen = reg[0]
            last_prio[cid] = False
        q.remove(chosen)
        return chosen

    while completed < n and t <= max_t:
        # 1. Process arrivals at time <= t
        while arr_idx < n and customers[arr_idx].arrival_min <= t:
            cust = customers[arr_idx]
            arr_idx += 1
            eligible = [c for c in counters if cust.service_id in c.service_ids]
            if not eligible:
                # Fallback if user disabled all counters for a service in Settings
                eligible = counters
                incompatible += 1

            if policy == "shared_fcfs":
                shared_queue.append(cust)
            elif policy == "shortest_queue":
                # Shortest visible eligible queue (count waiting + 1 if busy)
                chosen_c = min(
                    eligible,
                    key=lambda c: (len(counter_queues[c.id]) + (1 if busy_until[c.id] > t else 0), c.id),
                )
                counter_queues[chosen_c.id].append(cust)
            else:  # crowdguard
                est_waits = []
                for c in eligible:
                    rem = max(0.0, busy_until[c.id] - t)
                    q_wait = sum(item.service_minutes * c.speed_factor for item in counter_queues[c.id])
                    est_waits.append((c, rem + q_wait))
                min_w = min(w for _, w in est_waits)
                within_2 = [(c, w) for c, w in est_waits if w <= min_w + 2.0]
                within_2.sort(key=lambda pair: (len(pair[0].service_ids), pair[1], pair[0].speed_factor, pair[0].id))
                chosen_c = within_2[0][0]
                counter_queues[chosen_c.id].append(cust)

        # 2. Free counters pull next customer
        for c in counters:
            if busy_until[c.id] <= t:
                if policy == "shared_fcfs":
                    # Strong baseline: specialist counters (fewer services) checked first when multiple free,
                    # and each free counter takes the oldest compatible token.
                    compat_idx = next((i for i, item in enumerate(shared_queue) if item.service_id in c.service_ids), None)
                    if compat_idx is not None:
                        cust = shared_queue.pop(compat_idx)
                        wait = max(0.0, t - cust.arrival_min)
                        waits.append(wait)
                        dur = cust.actual_work_minutes * c.speed_factor
                        busy_until[c.id] = t + dur
                        busy_time[c.id] += dur
                        completed += 1
                else:
                    if counter_queues[c.id]:
                        cust = pick_next_from_counter_queue(c.id, t)
                        wait = max(0.0, t - cust.arrival_min)
                        waits.append(wait)
                        dur = cust.actual_work_minutes * c.speed_factor
                        busy_until[c.id] = t + dur
                        busy_time[c.id] += dur
                        completed += 1

        # 3. Record sample points
        int_t = int(round(t))
        if abs(t - int_t) < 0.01 and int_t in sample_points and int_t not in queue_samples:
            if policy == "shared_fcfs":
                queue_samples[int_t] = len(shared_queue)
            else:
                queue_samples[int_t] = sum(len(counter_queues[c.id]) for c in counters)

        t += step

    total_span = max(max(busy_until.values()), 240.0)
    avg_wait = round(sum(waits) / max(len(waits), 1), 1)
    max_wait = round(max(waits) if waits else 0.0, 1)
    within_15 = round(100.0 * sum(1 for w in waits if w <= 15.0) / max(len(waits), 1), 1)
    utilisation = round(min(100.0, 100.0 * sum(busy_time.values()) / max(len(counters) * total_span, 1.0)), 1)

    names = {
        "shortest_queue": "Shortest Visible Queue",
        "shared_fcfs": "Shared FCFS Queue",
        "crowdguard": "CrowdGuard AI",
    }

    series = [queue_samples.get(sp, 0) for sp in sample_points]
    metrics = PolicyMetricsOut(
        policy_key=policy,
        policy_name=names[policy],
        avg_wait_minutes=avg_wait,
        max_wait_minutes=max_wait,
        pct_within_15_min=within_15,
        counter_utilisation_pct=utilisation,
        incompatible_assignments=incompatible,
    )
    return metrics, series


def run_simulation(db: Session, req: SimulationRequest) -> SimulationOut:
    services = db.query(Service).order_by(Service.id.asc()).all()
    db_counters = (
        db.query(Counter)
        .options(joinedload(Counter.service_links))
        .filter(Counter.status != "closed")
        .order_by(Counter.id.asc())
        .all()
    )
    if not db_counters:
        db_counters = db.query(Counter).options(joinedload(Counter.service_links)).order_by(Counter.id.asc()).all()

    sim_counters = [
        SimCounter(
            id=c.id,
            name=c.name,
            speed_factor=float(c.speed_factor),
            service_ids={cs.service_id for cs in c.service_links},
        )
        for c in db_counters
    ]

    customers = _generate_arrivals(req.num_customers, req.arrival_pattern, req.seed, services)
    sample_points = list(range(0, 241, 15))
    labels = [f"{m}m" for m in sample_points]

    m_short, s_short = _simulate_policy("shortest_queue", customers, sim_counters, sample_points)
    m_fcfs, s_fcfs = _simulate_policy("shared_fcfs", customers, sim_counters, sample_points)
    m_cg, s_cg = _simulate_policy("crowdguard", customers, sim_counters, sample_points)

    diff_short = round(m_short.avg_wait_minutes - m_cg.avg_wait_minutes, 1)
    diff_fcfs = round(m_fcfs.avg_wait_minutes - m_cg.avg_wait_minutes, 1)

    if diff_short > 0:
        short_phrase = f"reduced average wait by {diff_short} min vs Shortest Visible Queue"
    elif diff_short < 0:
        short_phrase = f"had {abs(diff_short)} min higher average wait than Shortest Visible Queue"
    else:
        short_phrase = "matched Shortest Visible Queue on average wait"

    if diff_fcfs > 0:
        fcfs_phrase = f"and outperformed Shared FCFS by {diff_fcfs} min."
    elif diff_fcfs < 0:
        fcfs_phrase = f"while Shared FCFS was {abs(diff_fcfs)} min faster on average (pooling idle counters dynamically)."
    else:
        fcfs_phrase = "and matched Shared FCFS on average wait."

    summary = (
        f"Across {req.num_customers} simulated customers ({req.arrival_pattern.replace('_', ' ')}), "
        f"CrowdGuard AI {short_phrase} {fcfs_phrase} "
        f"Incompatible assignments: {m_cg.incompatible_assignments}."
    )

    return SimulationOut(
        num_customers=req.num_customers,
        arrival_pattern=req.arrival_pattern,
        seed=req.seed,
        metrics=[m_short, m_fcfs, m_cg],
        queue_length_over_time=SimulationSeriesOut(
            labels=labels,
            shortest_queue=s_short,
            shared_fcfs=s_fcfs,
            crowdguard=s_cg,
        ),
        summary=summary,
    )
