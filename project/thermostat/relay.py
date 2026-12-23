"""Send fresh AirGradient readings to one provisioned Midea, using only the LAN."""

import asyncio
import logging
import os
import signal
import socket
from urllib.parse import urlsplit

from project.thermostat.control import Relay, local_ac, serve
from project.thermostat.midea import Stop, lan_ip


def notify(path):
    if path:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
            sock.sendto(b"READY=1", path)


async def main():
    import httpx

    env = os.environ
    monitor = f"http://{lan_ip(env['MONITOR_IP'])}/measures/current"
    heartbeat = env.get("HEARTBEAT_URL")
    if heartbeat and urlsplit(heartbeat).scheme != "https":
        raise Stop("Heartbeat requires HTTPS.")
    transmit = env.get("TRANSMIT", "false")
    if transmit not in ("true", "false"):
        raise Stop("Invalid TRANSMIT setting.")
    stop = asyncio.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        asyncio.get_running_loop().add_signal_handler(sig, stop.set)
    async with asyncio.timeout(30):
        ac = await local_ac(env)
    relay = Relay(ac, transmit == "true")
    async with httpx.AsyncClient(
        timeout=5, trust_env=False, headers={"Accept-Encoding": "identity"}
    ) as client:
        try:
            await serve(
                relay,
                client,
                monitor,
                heartbeat,
                lambda: notify(env.get("NOTIFY_SOCKET")),
                stop,
            )
        finally:
            await relay.release()


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        asyncio.run(main())
    except Exception as exc:
        raise SystemExit(f"Relay stopped ({type(exc).__name__}).") from None
