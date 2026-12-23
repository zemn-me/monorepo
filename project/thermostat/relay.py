"""Send fresh AirGradient readings to one provisioned Midea, using only the LAN."""

import asyncio
import json
import logging
import os
import signal
import socket
from urllib.parse import urlsplit

from project.thermostat.wifi_probe import (
    Stop,
    lan_ip,
    preserve_fan_speed,
    read,
    reset,
    settings,
)


def temperature(data):
    value = json.loads(data)["atmpCompensated"]
    if type(value) not in (int, float) or not 5 <= value <= 37:
        raise Stop("Invalid sensor reading.")
    return round(value * 2) / 2


async def measure(client, url):
    async with client.stream("GET", url) as response:
        response.raise_for_status()
        data = bytearray()
        async for chunk in response.aiter_raw():
            data.extend(chunk)
            if len(data) > 16384:
                raise Stop("Oversize sensor response.")
    return temperature(data)


async def local_ac(env):
    from msmart.device import AirConditioner

    ac = preserve_fan_speed(
        AirConditioner(
            ip=lan_ip(env["AC_IP"]),
            port=int(env["AC_PORT"]),
            device_id=int(env["AC_ID"]),
            version=int(env["AC_VERSION"]),
        )
    )
    # Reconnect between reports, keeping one connection for the read/write cycle.
    ac.set_max_connection_lifetime(60)
    if ac.version == 3:
        await ac.authenticate(
            bytes.fromhex(env["MIDEA_TOKEN"]), bytes.fromhex(env["MIDEA_KEY"])
        )
    elif ac.version != 2:
        raise Stop("Unsupported AC protocol.")
    return ac


class Relay:
    def __init__(self, ac, transmit, refresh=read, pause=asyncio.sleep):
        self.ac = ac
        self.transmit = transmit
        self.refresh = refresh
        self.pause = pause
        self.active = False

    async def release(self):
        if self.active:
            await reset(self.ac, self.refresh, only_if_on=True)
            self.active = False

    async def report(self, sample):
        ac = self.ac
        await self.refresh(ac)
        if ac.error_code:
            raise Stop("AC fault.")
        if not self.transmit:
            return "dry run"
        if not ac.power_state or ac.operational_mode.name not in (
            "AUTO",
            "COOL",
            "HEAT",
        ):
            # Don't send a settings command to a unit the user switched off.
            self.active = False
            return "idle"
        original = settings(ac)
        if ac.follow_me is None:
            raise Stop("Unknown Follow Me state.")
        self.active = True
        if ac.follow_me is False:
            ac.follow_me = True
            await ac.apply()
            await self.refresh(ac)
            if settings(ac) != original or ac.error_code:
                raise Stop("AC settings changed.")
        await ac.send_follow_me_temperature(sample)
        await self.pause(4)
        await self.refresh(ac)
        if settings(ac) != original or ac.error_code or not ac.follow_me:
            raise Stop("AC did not retain Follow Me.")
        if ac.indoor_temperature != sample:
            raise Stop("AC did not report the transmitted temperature.")
        return "reported"


def notify(path):
    if path:
        with socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM) as sock:
            sock.sendto(b"READY=1", path)


async def serve(relay, client, monitor, heartbeat, ready, stop):
    failures = 0
    loop = asyncio.get_running_loop()
    while not stop.is_set():
        started = loop.time()
        try:
            async with asyncio.timeout(35):
                sample = await measure(client, monitor)
                if stop.is_set():
                    return
                status = await relay.report(sample)
        except Exception as exc:
            # Never log device IDs, authentication data or private URLs.
            reason = str(exc) if isinstance(exc, Stop) else type(exc).__name__
            print(f"Report skipped ({reason}).")
            await relay.release()
            failures += 1
            if failures >= 3:
                # Let systemd recreate the complete session after a prolonged outage.
                raise Stop("Three failed cycles.") from None
            delay = 30
        else:
            failures = 0
            print(f"{status}: {sample} °C")
            if ready:
                ready()
                ready = None
            if heartbeat and relay.transmit:
                try:
                    async with asyncio.timeout(6):
                        async with client.stream("GET", heartbeat) as response:
                            response.raise_for_status()
                except Exception:
                    print("Heartbeat failed.")
            delay = max(0, started + 120 - loop.time())
        try:
            await asyncio.wait_for(stop.wait(), timeout=delay)
        except TimeoutError:
            pass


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
