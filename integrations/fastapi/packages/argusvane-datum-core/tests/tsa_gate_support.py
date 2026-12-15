"""The timestamp server's admission gate on a test clock, shared by the HTTP and the throttle tests."""

from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any

from tsa_support import CLIENT_KEY, key_hash

from datum_core.config.models import Tsa
from datum_core.http.admission import Refused
from datum_core.http.answer import HttpAnswer
from datum_core.http.timestamp import Admitted, TimestampGate
from datum_core.stores.memory import InMemoryTsaFlood
from datum_core.stores.tsa import SettingsTsaClientStore, TsaClientRecord

QUERY = "application/timestamp-query"
ADDRESS = "203.0.113.7"
NOW = datetime(2026, 10, 20, 12, 0, tzinfo=UTC)


class Seconds:
    """The flood clock, driven by the test."""

    def __init__(self) -> None:
        self.at = 1000.0

    def __call__(self) -> float:
        return self.at


class RecordingClients(SettingsTsaClientStore):
    """The settings store, noting what it was asked and told."""

    def __init__(self, hashes: list[str], revoked: list[str] | None = None) -> None:
        super().__init__(hashes, revoked=revoked or [])
        self.asked: list[str] = []
        self.uses: list[str] = []

    def find(self, key_hash: str) -> TsaClientRecord | None:
        self.asked.append(key_hash)
        return super().find(key_hash)

    def record_use(self, client_id: str, at: datetime) -> None:
        self.uses.append(client_id)
        super().record_use(client_id, at)


class Rig:
    def __init__(self, *, revoked: bool = False, **tsa: Any) -> None:
        settings: dict[str, Any] = {"enabled": True, "access": "open", "clients": [key_hash(CLIENT_KEY)]}
        settings.update(tsa)
        self.tsa = Tsa.model_validate(settings)
        self.clients = RecordingClients(list(self.tsa.clients), list(self.tsa.clients) if revoked else None)
        self.flood = InMemoryTsaFlood()
        self.seconds = Seconds()
        self.gate = TimestampGate(self.tsa, clients=self.clients, flood=self.flood, clock=self.seconds, now=lambda: NOW)

    def admit(
        self, headers: Mapping[str, str] | None = None, *, address: str | None = ADDRESS, **more: str
    ) -> Admitted | Refused:
        sent = {"Content-Type": QUERY, "Content-Length": "60", **(headers or {}), **more}
        return self.gate.admit(sent, remote_address=address)


def refused(result: Admitted | Refused) -> HttpAnswer:
    assert isinstance(result, Refused), result
    return result.answer


def bearer(key: str = CLIENT_KEY) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}"}
