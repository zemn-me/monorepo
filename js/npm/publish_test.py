"""Check the tarball sent by the production npm publisher to a local registry."""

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
        if len(sys.argv) > 2:
            package = Path(sys.argv[2])
            scripts = list(package.rglob("*.js"))
            assert scripts, f"No bundled JavaScript in {package}"
            expected = scripts + [script.with_suffix(".js.map") for script in scripts]
        else:
            # Deployment layers may hardlink identical files. Both paths must
            # still have independent contents in the registry archive.
            package = root / "fixture"
            package.mkdir()
            (package / "package.json").write_text('{"name":"publish-fixture","version":"1.0.0"}')
            expected = [package / "doSync.js.map", package / "index.js.map"]
            expected[0].write_bytes(b'{"version":3,"sources":[],"mappings":""}')
            os.link(*expected)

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
            for file in expected:
                name = file.relative_to(package).as_posix()
                member = archive.getmember(f"package/{name}")
                assert member.isfile(), f"{name} packed as tar member type {member.type!r}"
                assert archive.extractfile(member).read() == file.read_bytes(), name


if __name__ == "__main__":
    main()
