"""Exercise the installed SDK's wire format inside the image with networking disabled."""

import asyncio
import logging
import unittest

import httpx
from msmart.device.AC.command import Command, FrameType

from project.thermostat.control import Relay, local_ac, serve
from project.thermostat.midea import Stop


class Appliance:
    def __init__(self):
        self.state = bytearray(24)
        # Powered on, cooling to 21 °C, custom fan speed 50, room at 24 °C.
        self.state[:4] = bytes([0xC0, 1, 0x45, 50])
        self.state[11] = 98
        self.requests = []
        self.next_poll = None

    def state_frame(self):
        return Command(FrameType.QUERY).tobytes(bytes(self.state))

    async def send(self, data):
        cmd = data[10:]
        if cmd[0] == 0x40:
            self.requests.append(("settings", cmd[1] & 1, cmd[2], cmd[3], cmd[8]))
            self.state[8] = cmd[8]
        elif cmd[4] == 1:
            self.requests.append(("temperature", cmd[5]))
            self.state[11] = cmd[5]
        elif self.next_poll is not None:
            frames, self.next_poll = self.next_poll, None
            return frames
        return [self.state_frame()]


class ImageTest(unittest.IsolatedAsyncioTestCase):
    async def test_readiness_requires_verified_cycle(self):
        def reply(request):
            return httpx.Response(
                200, stream=httpx.ByteStream(b'{"atmpCompensated":21.7}')
            )

        for observed in (24, 21.5):
            stop = asyncio.Event()
            ready = asyncio.Event()
            ac = await local_ac(
                dict(AC_IP="192.168.1.2", AC_ID="1", AC_VERSION="2", AC_PORT="6444")
            )
            appliance = ac._lan = Appliance()

            async def on_poll(_):
                appliance.state[11] = int(50 + 2 * observed)
                stop.set()

            relay = Relay(ac, True, pause=on_poll)
            async with httpx.AsyncClient(
                transport=httpx.MockTransport(reply)
            ) as client:
                await asyncio.wait_for(
                    serve(
                        relay,
                        client,
                        "http://192.168.1.3/measures/current",
                        None,
                        ready.set,
                        stop,
                    ),
                    timeout=3,
                )
            self.assertEqual(ready.is_set(), observed == 21.5)
            await relay.release()
            self.assertEqual(appliance.state[8], 0)

    async def test_cleanup_rejects_queued_state_before_invalid_reply(self):
        ac = await local_ac(
            dict(AC_IP="192.168.1.2", AC_ID="1", AC_VERSION="2", AC_PORT="6444")
        )
        device = ac._lan = Appliance()
        relay = Relay(ac, True, pause=lambda _: asyncio.sleep(0))
        await relay.report(22.5)
        device.requests.clear()
        # A power-on state was queued before the user switched the unit off.
        device.next_poll = [device.state_frame(), b"invalid"]
        device.state[1] = 0
        await relay.release()
        self.assertEqual(device.requests, [])

    async def test_local_session(self):
        logging.disable(logging.CRITICAL)
        ac = await local_ac(
            dict(AC_IP="192.168.1.2", AC_ID="1", AC_VERSION="2", AC_PORT="6444")
        )
        device = ac._lan = Appliance()
        relay = Relay(ac, True, pause=lambda _: asyncio.sleep(0))
        await relay.report(22.5)
        await relay.report(23)
        device.next_poll = [b"invalid"]
        with self.assertRaises(Stop):
            await relay.report(24)
        await relay.release()
        self.assertEqual(
            device.requests,
            [
                ("settings", 1, 0x45, 50, 128),
                ("temperature", 95),
                ("temperature", 96),
                ("settings", 1, 0x45, 50, 0),
            ],
        )


if __name__ == "__main__":
    unittest.main()
