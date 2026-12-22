"""Profile-scoped calendar persistence without authentication secrets."""
from __future__ import annotations

import json
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from ...shared.db import load_db_settings_from_config, open_connection
from ...shared.db_migrations import apply_migrations


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


class CalendarStore:
    def __init__(self, data_dir: Path, config: dict, profile_id: str = "local"):
        self.settings = load_db_settings_from_config(data_dir, config)
        self.profile_id = profile_id
        with self.connection() as conn:
            apply_migrations(conn)

    @contextmanager
    def connection(self):
        conn = open_connection(self.settings)
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def get(self, kind: str, key: str, default=None):
        with self.connection() as conn:
            row = conn.execute(
                "SELECT payload_json FROM calendar_records WHERE profile_id=? AND kind=? AND record_id=?",
                (self.profile_id, kind, key),
            ).fetchone()
        return json.loads(row[0]) if row else default

    def list(self, kind: str) -> list[dict]:
        with self.connection() as conn:
            rows = conn.execute(
                "SELECT payload_json FROM calendar_records WHERE profile_id=? AND kind=? ORDER BY record_id",
                (self.profile_id, kind),
            ).fetchall()
        return [json.loads(row[0]) for row in rows]

    def keyed(self, kind: str) -> dict[str, dict]:
        with self.connection() as conn:
            rows = conn.execute(
                "SELECT record_id,payload_json FROM calendar_records WHERE profile_id=? AND kind=?",
                (self.profile_id, kind),
            ).fetchall()
        return {key: json.loads(payload) for key, payload in rows}

    def put(self, kind: str, key: str, value: dict):
        with self.connection() as conn:
            self.put_in(conn, kind, key, value)

    def put_in(self, conn, kind: str, key: str, value: dict):
        conn.execute(
            "INSERT INTO calendar_records(profile_id,kind,record_id,payload_json,updated_at) VALUES(?,?,?,?,?) "
            "ON CONFLICT(profile_id,kind,record_id) DO UPDATE SET payload_json=excluded.payload_json,updated_at=excluded.updated_at",
            (self.profile_id, kind, key, json.dumps(value, ensure_ascii=False), now()),
        )

    def delete(self, kind: str, key: str):
        with self.connection() as conn:
            self.delete_in(conn, kind, key)

    def delete_in(self, conn, kind: str, key: str):
        conn.execute("DELETE FROM calendar_records WHERE profile_id=? AND kind=? AND record_id=?",
                     (self.profile_id, kind, key))

    def remove_account(self, account_id: str):
        with self.connection() as conn:
            rows = conn.execute("SELECT kind,record_id,payload_json FROM calendar_records WHERE profile_id=?",
                                (self.profile_id,)).fetchall()
            for kind, key, payload in rows:
                value = json.loads(payload)
                if value.get("account_id") == account_id or (kind == "account" and key == account_id):
                    self.delete_in(conn, kind, key)
