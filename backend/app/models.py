from datetime import datetime, timezone
from sqlalchemy import (
    Boolean,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import relationship
from .database import Base


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Service(Base):
    __tablename__ = "services"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(8), unique=True, nullable=False)
    name = Column(String(120), nullable=False)
    default_minutes = Column(Integer, nullable=False, default=5)

    counter_links = relationship("CounterService", back_populates="service", cascade="all, delete-orphan")
    tokens = relationship("Token", back_populates="service")


class Counter(Base):
    __tablename__ = "counters"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(64), unique=True, nullable=False)
    status = Column(String(20), nullable=False, default="open")  # open, paused, closed
    speed_factor = Column(Float, nullable=False, default=1.0)
    last_called_priority = Column(Boolean, nullable=False, default=False)

    service_links = relationship("CounterService", back_populates="counter", cascade="all, delete-orphan")
    tokens = relationship("Token", back_populates="counter")


class CounterService(Base):
    __tablename__ = "counter_services"

    counter_id = Column(Integer, ForeignKey("counters.id", ondelete="CASCADE"), primary_key=True)
    service_id = Column(Integer, ForeignKey("services.id", ondelete="CASCADE"), primary_key=True)

    counter = relationship("Counter", back_populates="service_links")
    service = relationship("Service", back_populates="counter_links")


class Token(Base):
    __tablename__ = "tokens"

    id = Column(Integer, primary_key=True, index=True)
    number = Column(String(24), unique=True, nullable=False, index=True)
    service_id = Column(Integer, ForeignKey("services.id"), nullable=False)
    counter_id = Column(Integer, ForeignKey("counters.id"), nullable=True)
    priority = Column(Boolean, nullable=False, default=False)
    priority_reason = Column(String(80), nullable=True)
    status = Column(String(24), nullable=False, default="waiting", index=True)
    # waiting -> called -> serving -> completed, or no_show / cancelled
    recommendation_reason = Column(Text, nullable=True)
    device_id = Column(String(64), nullable=True, index=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    called_at = Column(DateTime, nullable=True)
    started_at = Column(DateTime, nullable=True)
    completed_at = Column(DateTime, nullable=True)
    no_show_deadline = Column(DateTime, nullable=True, index=True)
    no_show_at = Column(DateTime, nullable=True)
    no_show_reason = Column(String(160), nullable=True)
    predicted_wait_minutes = Column(Float, nullable=True)
    last_notified_wait_minutes = Column(Float, nullable=True)

    service = relationship("Service", back_populates="tokens")
    counter = relationship("Counter", back_populates="tokens")
    events = relationship("Event", back_populates="token", cascade="all, delete-orphan")
    notifications = relationship("Notification", back_populates="token", cascade="all, delete-orphan")
    push_subscriptions = relationship("PushSubscription", back_populates="token", cascade="all, delete-orphan")


class Event(Base):
    __tablename__ = "events"

    id = Column(Integer, primary_key=True, index=True)
    token_id = Column(Integer, ForeignKey("tokens.id", ondelete="CASCADE"), nullable=False)
    type = Column(String(40), nullable=False)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    token = relationship("Token", back_populates="events")


class AppSetting(Base):
    __tablename__ = "app_settings"

    key = Column(String(64), primary_key=True)
    value = Column(String(128), nullable=False)
    updated_at = Column(DateTime, nullable=False, default=utcnow)


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Integer, primary_key=True, index=True)
    token_id = Column(Integer, ForeignKey("tokens.id", ondelete="CASCADE"), nullable=False, index=True)
    event_type = Column(String(40), nullable=False, index=True)
    title = Column(String(120), nullable=False)
    message = Column(Text, nullable=False)
    dedupe_key = Column(String(160), unique=True, nullable=False, index=True)
    is_read = Column(Boolean, nullable=False, default=False)
    push_status = Column(String(24), nullable=False, default="not_applicable")
    created_at = Column(DateTime, nullable=False, default=utcnow)

    token = relationship("Token", back_populates="notifications")


class PushSubscription(Base):
    __tablename__ = "push_subscriptions"

    id = Column(Integer, primary_key=True, index=True)
    token_id = Column(Integer, ForeignKey("tokens.id", ondelete="CASCADE"), nullable=False, index=True)
    endpoint = Column(Text, nullable=False)
    p256dh = Column(String(256), nullable=True)
    auth = Column(String(128), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True)
    last_error = Column(Text, nullable=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)

    token = relationship("Token", back_populates="push_subscriptions")


class Advertisement(Base):
    __tablename__ = "advertisements"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String(120), nullable=False)
    description = Column(Text, nullable=False)
    image_url = Column(String(1024), nullable=True)
    destination_url = Column(String(1024), nullable=False)
    category = Column(String(40), nullable=False, index=True)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    status = Column(String(20), nullable=False, default="inactive", index=True)
    target_branch = Column(String(120), nullable=True, index=True)
    target_service = Column(String(8), nullable=True, index=True)
    created_at = Column(DateTime, nullable=False, default=utcnow)
    updated_at = Column(DateTime, nullable=False, default=utcnow, onupdate=utcnow)

    events = relationship(
        "AdvertisementEvent",
        back_populates="advertisement",
        cascade="all, delete-orphan",
    )


class AdvertisementEvent(Base):
    __tablename__ = "advertisement_events"

    id = Column(Integer, primary_key=True, index=True)
    advertisement_id = Column(
        Integer,
        ForeignKey("advertisements.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    event_type = Column(String(20), nullable=False, index=True)
    dedupe_key = Column(String(160), nullable=False)
    created_at = Column(DateTime, nullable=False, default=utcnow, index=True)

    __table_args__ = (
        UniqueConstraint(
            "advertisement_id",
            "event_type",
            "dedupe_key",
            name="uq_advertisement_event_dedupe",
        ),
    )

    advertisement = relationship("Advertisement", back_populates="events")
