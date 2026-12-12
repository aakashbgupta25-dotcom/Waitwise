import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.forecast import compute_forecast
from app.schemas import SimulationRequest
from app.seed import seed_database
from app.simulation import run_simulation


@pytest.fixture()
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    Base.metadata.create_all(bind=engine)
    session = TestingSessionLocal()
    seed_database(session, with_demo_activity=True)
    yield session
    session.close()


def test_simulation_is_deterministic_and_zero_incompatible(db):
    req = SimulationRequest(num_customers=100, arrival_pattern="two_peaks", seed=77)
    r1 = run_simulation(db, req)
    r2 = run_simulation(db, req)

    assert r1.metrics == r2.metrics
    assert r1.queue_length_over_time == r2.queue_length_over_time
    for m in r1.metrics:
        assert m.incompatible_assignments == 0
        assert 0.0 <= m.pct_within_15_min <= 100.0
        assert 0.0 <= m.counter_utilisation_pct <= 100.0


def test_forecast_marks_simulated_and_returns_four_hours(db):
    fc = compute_forecast(db)
    assert fc.simulated is True
    assert "simulated" in fc.disclaimer.lower()
    assert len(fc.next_4_hours) == 4
    assert len(fc.today_vs_average) == 9
    assert fc.current_crowd_level in ("Low", "Medium", "High")
