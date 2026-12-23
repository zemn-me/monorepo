"""Discover, query and test Midea air conditioners on the local network."""

import asyncio
import ipaddress
import os


class Stop(Exception):
    """A diagnostic safe to show without device credentials."""


async def connect(ip):
    from msmart.device import AirConditioner
    from msmart.discover import Discover

    devices = await Discover.discover(
        auto_connect=False, **({"target": ip} if ip else {})
    )
    units = [
        d for d in devices if isinstance(d, AirConditioner) and (not ip or d.ip == ip)
    ]
    if not units:
        raise Stop(
            "No Midea AC replied. Check local network access or try --ip ADDRESS."
        )
    if len(units) != 1:
        raise Stop("Multiple ACs replied. Select one with --ip ADDRESS.")
    ac = units[0]
    print(f"Found a Midea AC using LAN protocol v{ac.version}.")
    if ac.version == 3:
        token, key = os.getenv("MIDEA_TOKEN"), os.getenv("MIDEA_KEY")
        if token or key:
            if not (token and key):
                raise Stop("Supply both MIDEA_TOKEN and MIDEA_KEY or neither.")
            await ac.authenticate(bytes.fromhex(token), bytes.fromhex(key))
        else:
            print("Requesting LAN credentials via Midea cloud for this run.")
            if not await Discover.connect(ac):
                raise Stop("Midea LAN authentication failed.")
    return preserve_fan_speed(ac)


def preserve_fan_speed(ac):
    # Preserve exact fan speeds such as 50 instead of rounding to a preset.
    ac.override_capabilities(
        {"additional_capabilities": ["CUSTOM_FAN_SPEED"]}, merge=True
    )
    return ac


async def read(ac):
    from msmart.device.AC.command import (
        GetStateCommand,
        InvalidResponseException,
        Response,
        StateResponse,
    )
    from msmart.frame import InvalidFrameException

    # The SDK prepends queued frames and its high-level helper drops invalid
    # replies. Never fall back to a queued power state when the poll failed.
    frames = await ac._send_command(GetStateCommand())
    try:
        state = Response.construct(frames[-1])
    except (IndexError, InvalidFrameException, InvalidResponseException):
        raise Stop("No fresh AC state received.") from None
    if not isinstance(state, StateResponse):
        raise Stop("No fresh AC state received.")
    ac._update_state(state)
    if (ac.fan_speed, ac.swing_mode, ac.operational_mode) != (
        state.fan_speed,
        state.swing_mode,
        state.operational_mode,
    ):
        raise Stop(
            "Unrecognised fan, swing or mode value. Cannot safely resend settings."
        )


def settings(ac):
    return ac.power_state, ac.operational_mode, ac.target_temperature


async def reset(ac, refresh, *, only_if_on=False):
    # Re-read even after a timeout. Never replay an old power state during cleanup.
    for _ in range(2):
        try:
            async with asyncio.timeout(15):
                await refresh(ac)
                if only_if_on and not ac.power_state:
                    return
                if ac.follow_me:
                    ac.follow_me = False
                    await ac.apply()
                    await refresh(ac)
                if ac.follow_me is False:
                    print("Confirmed Follow Me is off.")
                    return
        except Exception:
            continue
    raise Stop("Could not confirm Follow Me is off. Reconnect and run --reset.")


async def probe(ac, action, refresh=read, pause=asyncio.sleep):
    if action == "reset":
        await reset(ac, refresh)
        return
    async with asyncio.timeout(15):
        await refresh(ac)
    original = settings(ac)
    mode = ac.operational_mode.name
    temp = ac.indoor_temperature
    print(
        f"Power={ac.power_state} mode={mode} target={ac.target_temperature}°C "
        f"indoor={temp}°C Follow Me={ac.follow_me}"
    )
    if action == "read":
        return
    if not ac.power_state or mode not in ("COOL", "HEAT", "AUTO"):
        raise Stop("Run --test with the AC already on in Cool, Heat or Auto.")
    if ac.follow_me is not False:
        raise Stop("Follow Me is already active or unknown. Left it alone.")
    if ac.error_code or temp is None or not 15 <= temp <= 32:
        raise Stop("Check the AC fault status and indoor temperature first.")

    # Two different whole degrees near ambient, in the direction of reduced
    # demand in Cool and Heat. Never change the target to simulate a sensor.
    direction = (
        1 if mode == "HEAT" or (mode == "AUTO" and temp < ac.target_temperature) else -1
    )
    samples = [round(temp) + direction * offset for offset in (1, 2)]
    matched = True
    try:
        async with asyncio.timeout(35):
            ac.follow_me = True
            await ac.apply()
            for sample in samples:
                await refresh(ac)
                if settings(ac) != original or ac.error_code:
                    raise Stop("AC state changed. Stopping the test.")
                await ac.send_follow_me_temperature(sample)
                await pause(4)
                await refresh(ac)
                print(
                    f"Sent {sample}°C, polled {ac.indoor_temperature}°C, Follow Me={ac.follow_me}"
                )
                if settings(ac) != original or ac.error_code:
                    raise Stop("AC state changed. Stopping the test.")
                matched = (
                    matched and ac.follow_me is True and ac.indoor_temperature == sample
                )
    finally:
        await reset(ac, refresh)
    if settings(ac) != original:
        raise Stop("Power, mode or target changed. Check the AC in SmartHome.")
    if not matched:
        raise Stop(
            "Inconclusive. The AC did not report both samples with Follow Me active."
        )
    print("Both readings matched. Regulation still needs a separate check.")


def lan_ip(value):
    ip = ipaddress.IPv4Address(value)
    if not any(
        ip in ipaddress.IPv4Network(net)
        for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")
    ):
        raise ValueError("Use a private LAN address.")
    return str(ip)
