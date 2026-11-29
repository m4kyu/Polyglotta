import os
import secrets
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from polyglotta.application import create_app
from polyglotta.security import digest


class ExtensionTests(unittest.TestCase):
    def setUp(self):
        origin = "https://journal.test"
        tmp = self.enterContext(tempfile.TemporaryDirectory())
        with patch.dict(os.environ, POLYGLOTTA_ORIGIN=origin):
            app = create_app(Path(tmp) / "test.db")
        self.client = self.enterContext(TestClient(app, base_url=origin, headers={"Origin": origin}))
        self.engine = app.state.engine
        self.register("learner")
        self.external = {"Origin": "moz-extension://test"}
        self.verifier = secrets.token_hex(32)

    def register(self, name):
        self.client.post("/api/auth/register", json={
            "username": name, "password": "a long private passphrase"}).raise_for_status()

    def code(self):
        return self.client.post("/api/extension/approve",
                                json={"challenge": digest(self.verifier)}).json()["code"]

    def exchange(self, code, verifier):
        return self.client.post("/api/extension/exchange", headers=self.external,
                                json={"code": code, "verifier": verifier})

    def language(self, name):
        return self.client.post("/api/languages", json={"name": name}).json()["id"]

    def test_pairing_and_scope(self):
        code = self.code()
        self.assertEqual(self.exchange(code, "a"*64).status_code, 401)
        with self.engine.begin() as conn:
            conn.exec_driver_sql("UPDATE extension_codes SET expires=0")
        self.assertEqual(self.exchange(code, self.verifier).status_code, 401)
        code = self.code()
        token = self.exchange(code, self.verifier).json()["token"]
        self.assertEqual(self.exchange(code, self.verifier).status_code, 401)
        headers = {**self.external, "Authorization": "Bearer " + token}
        self.assertEqual(self.client.post("/api/extension/approve", headers=headers,
                                         json={"challenge": digest(self.verifier)}).status_code, 403)
        self.assertEqual(self.client.get("/api/extension/languages").status_code, 401)
        self.client.cookies.clear()
        self.assertEqual(self.client.get("/api/auth/me", headers=headers).status_code, 401)
        self.client.get("/api/extension/languages", headers=headers).raise_for_status()
        self.client.post("/api/extension/disconnect", headers=headers).raise_for_status()
        self.assertEqual(self.client.get("/api/extension/languages", headers=headers).status_code, 401)

    def test_sync_statistics_and_isolation(self):
        token = self.exchange(self.code(), self.verifier).json()["token"]
        first, second = self.language("German"), self.language("French")
        headers = {**self.external, "Authorization": "Bearer " + token}
        payload = dict(record_id=str(uuid.uuid4()), video="jNQXAC9IVRw", title="At the zoo",
                       day="2025-03-02", language_id=first)
        def sync(revision, seconds, **updates):
            return self.client.post("/api/extension/sync", headers=headers,
                                    json=dict(payload, revision=revision, seconds=seconds, **updates))
        def activities(lang):
            return self.client.get(f"/api/languages/{lang}/activities").json()
        sync(1, 40).raise_for_status()
        self.assertEqual(activities(first), [])
        sync(2, 80).raise_for_status()
        sync(2, 80).raise_for_status()
        original, = activities(first)
        self.assertEqual((original["minutes"], original["url"]), (1, "https://www.youtube.com/watch?v=jNQXAC9IVRw"))
        payload["language_id"] = second
        sync(3, 80).raise_for_status()
        payload["language_id"] = first
        sync(2, 80).raise_for_status()
        self.assertEqual(activities(first), [])
        self.assertEqual(activities(second)[0]["id"], original["id"])
        stats = self.client.get(f"/api/languages/{second}/statistics?today=2025-03-02").json()
        self.assertEqual((stats["weekly"], stats["days"][-1]["video"]), (1, 1))
        self.register("other")
        payload["language_id"] = self.language("Korean")
        self.assertEqual(sync(4, 150).status_code, 404)
