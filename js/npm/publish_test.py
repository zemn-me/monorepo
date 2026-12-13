"""Inspect the actual npm upload of a package extracted from a deduplicated deployment bundle."""

import base64
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
from http.server import BaseHTTPRequestHandler, HTTPServer
from tempfile import TemporaryDirectory
from threading import Thread


class Registry(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_error(404)

    def do_PUT(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        attachment, = body["_attachments"].values()
        self.server.tarball = base64.b64decode(attachment["data"])
        self.send_response(201)
        self.end_headers()
        self.wfile.write(b'{"ok":true}')


def main():
    publisher = Path(sys.argv[1])
    with TemporaryDirectory() as temp, HTTPServer(("127.0.0.1", 0), Registry) as registry:
        root = Path(temp).resolve()
        package = root / "fixture"
        package.mkdir()
        (package / "package.json").write_text('{"name":"publish-fixture","version":"1.0.0"}')
        source_map = b'{"version":3,"sources":[],"mappings":""}'
        (package / "doSync.js.map").write_bytes(source_map)
        os.link(package / "doSync.js.map", package / "index.js.map")

        address = f"127.0.0.1:{registry.server_port}"
        config = root / ".npmrc"
        config.write_text(f"//{address}/:_authToken=fixture\n")
        thread = Thread(target=registry.serve_forever)
        thread.start()
        try:
            subprocess.run(
                [publisher, package, f"--registry=http://{address}/", "--provenance=false", "--update-notifier=false"],
                check=True,
                env={
                    **os.environ,
                    "NPM_CONFIG_USERCONFIG": str(config),
                    "NPM_CONFIG_CACHE": str(root / "cache"),
                },
            )
        finally:
            registry.shutdown()
            thread.join()

        with tarfile.open(fileobj=io.BytesIO(registry.tarball), mode="r:gz") as archive:
            for name in ("doSync.js.map", "index.js.map"):
                member = archive.getmember(f"package/{name}")
                assert member.isfile(), f"{name} packed as tar member type {member.type!r}"
                assert archive.extractfile(member).read() == source_map


if __name__ == "__main__":
    main()
