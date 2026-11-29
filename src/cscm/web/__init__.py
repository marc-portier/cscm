"""Optional FastAPI bridge exposing CSCM brokers, locations, and RK2 simulator."""

from cscm.web.api import app, create_app

__all__ = ["app", "create_app"]
