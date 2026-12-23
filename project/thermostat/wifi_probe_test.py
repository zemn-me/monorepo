import asyncio
import unittest
from types import SimpleNamespace

from project.thermostat.wifi_probe import Stop, probe


class Unit:
    def __init__(self):
        self.power_state = True
        self.operational_mode = SimpleNamespace(name="COOL")
        self.target_temperature = 21
        self.indoor_temperature = 24
        self.follow_me = False
        self.error_code = 0
        self.writes = []
        self.samples = []

    async def apply(self):
        self.writes.append((self.follow_me, self.target_temperature))

    async def send_follow_me_temperature(self, sample):
        self.samples.append(sample)
        self.indoor_temperature = sample


async def noop(_):
    pass


class TestWifiProbe(unittest.IsolatedAsyncioTestCase):
    async def test_read_only_and_already_active(self):
        ac = Unit()
        await probe(ac, "read", noop, noop)
        ac.follow_me = True
        with self.assertRaises(Stop):
            await probe(ac, "test", noop, noop)
        self.assertEqual(ac.writes, [])
        self.assertEqual(ac.samples, [])

    async def test_paired_readings_and_cleanup(self):
        ac = Unit()
        await probe(ac, "test", noop, noop)
        self.assertEqual(ac.samples, [23, 22])
        self.assertEqual(ac.writes, [(True, 21), (False, 21)])

    async def test_echo_alone_fails(self):
        ac = Unit()

        async def poll(unit):
            unit.indoor_temperature = 24

        with self.assertRaisesRegex(Stop, "Inconclusive"):
            await probe(ac, "test", poll, noop)
        self.assertFalse(ac.follow_me)

    async def test_interruption_preserves_new_target(self):
        ac = Unit()

        async def poll(unit):
            if unit.samples:
                unit.target_temperature = 25

        async def cancel(_):
            raise asyncio.CancelledError

        with self.assertRaises(asyncio.CancelledError):
            await probe(ac, "test", poll, cancel)
        self.assertEqual(ac.writes, [(True, 21), (False, 25)])

    async def test_connection_loss_never_replays_cached_settings(self):
        ac = Unit()

        async def poll(unit):
            if unit.samples:
                raise TimeoutError

        with self.assertRaisesRegex(Stop, "--reset"):
            await probe(ac, "test", poll, noop)
        self.assertEqual(ac.writes, [(True, 21)])
        await probe(ac, "reset", noop, noop)
        self.assertFalse(ac.follow_me)


if __name__ == "__main__":
    unittest.main()
