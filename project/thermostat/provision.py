"""Produce private Fedora CoreOS installation files. No disk is selected or erased."""

import argparse
import asyncio
import json
import logging
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from project.thermostat.config import environment
from project.thermostat.midea import Stop, connect, lan_ip, read

HERE = Path(__file__).resolve().parent


def render(directory, public_key, config, iso=None):
    directory.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=directory) as work:
        root = Path(work)
        (root / "admin.pub").write_text(public_key)
        (root / "thermostat.env").write_text(config)
        ignition = root / "config.ign"
        subprocess.run(
            [
                "butane",
                "--strict",
                "--files-dir",
                root,
                HERE / "appliance.bu",
                "-o",
                ignition,
            ],
            check=True,
        )
        ignition.chmod(0o600)
        if iso:
            # Install interactively. Booting the USB alone must never wipe a disk.
            live = {
                "variant": "fcos",
                "version": "1.6.0",
                "storage": {
                    "files": [
                        {
                            "path": "/etc/thermostat.ign",
                            "mode": 0o600,
                            "contents": {"local": "config.ign"},
                        }
                    ]
                },
            }
            live_config = subprocess.run(
                ["butane", "--strict", "--files-dir", root],
                input=json.dumps(live).encode(),
                stdout=subprocess.PIPE,
                check=True,
            ).stdout
            output = root / "installer.iso"
            subprocess.run(
                ["coreos-installer", "iso", "ignition", "embed", "-o", output, iso],
                input=live_config,
                check=True,
            )
            output.chmod(0o600)
            output.rename(directory / "installer.iso")
        ignition.rename(directory / "config.ign")


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--monitor", required=True, type=lan_ip, help="AirGradient LAN IP"
    )
    parser.add_argument("--ip", type=lan_ip, help="AC LAN IP if discovery is ambiguous")
    parser.add_argument(
        "--ssh-key", type=Path, default=Path.home() / ".ssh/id_ed25519.pub"
    )
    parser.add_argument(
        "--out",
        type=Path,
        required=True,
        help="New private directory outside the repository",
    )
    parser.add_argument("--iso", type=Path, help="Fedora CoreOS live ISO to customise")
    parser.add_argument(
        "--transmit", action="store_true", help="Enable reporting on first boot"
    )
    args = parser.parse_args()
    if args.out.resolve().is_relative_to(HERE.parents[1]):
        parser.error("Keep the output directory outside the checkout.")
    if args.out.exists():
        parser.error("Choose a new output directory.")
    if not shutil.which("butane") or (
        args.iso and not shutil.which("coreos-installer")
    ):
        parser.error("Install Butane and, for --iso, coreos-installer.")
    public_key = args.ssh_key.read_text().strip()
    if "\n" in public_key or not public_key.startswith(("ssh-", "ecdsa-", "sk-")):
        parser.error("Supply one OpenSSH public key.")
    async with asyncio.timeout(60):
        ac = await connect(args.ip)
        await read(ac)
    config = environment(ac, args.monitor, args.transmit, os.getenv("HEARTBEAT_URL"))
    render(args.out, public_key, config, args.iso)
    print("Private installation files ready. No AC settings were written.")


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        asyncio.run(main())
    except Stop as exc:
        raise SystemExit(str(exc)) from None
    except Exception as exc:
        raise SystemExit(f"Provisioning failed ({type(exc).__name__}).") from None
