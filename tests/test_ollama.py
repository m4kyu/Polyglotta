from contextlib import contextmanager
from unittest import TestCase
from unittest.mock import patch

import httpx
from fastapi import HTTPException

from polyglotta.services import ollama


class OllamaTransportTests(TestCase):
    def response(self, body):
        @contextmanager
        def stream(*args, **kwargs):
            yield httpx.Response(200, content=body, request=httpx.Request("GET", "http://localhost"))

        return patch.object(httpx, "stream", stream)

    def test_response_limit(self):
        with self.response(b'{"models":[]}'):
            self.assertEqual(ollama.models(), [])
        with self.response(b" " * (4 * 1024 * 1024) + b"{}"), self.assertRaises(HTTPException) as error:
            ollama.request("/api/tags")
        self.assertEqual(error.exception.status_code, 502)
