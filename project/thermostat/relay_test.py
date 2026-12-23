import asyncio
import unittest
from types import SimpleNamespace

from project.thermostat.provision import environment
from project.thermostat.relay import Relay, serve, temperature
from project.thermostat.wifi_probe import Stop


class Unit:
    power_state = True
    target_temperature = 21
    operational_mode = SimpleNamespace(name="HEAT")
    error_code = 0
    follow_me = False

    def __init__(self):
        self.commands = []

    async def apply(self):
        self.commands.append(("settings", self.follow_me))

    async def send_follow_me_temperature(self, value):
        self.commands.append(("report", value))
        self.indoor_temperature = value


async def noop(_):
    pass


class RelayTest(unittest.IsolatedAsyncioTestCase):
    def test_compensated_celsius(self):
        self.assertEqual(temperature(b'{"atmpCompensated":22.6,"atmp":27}'), 22.5)
        for value in ["true", "null", "40", "NaN", '"21"']:
            with self.assertRaises(Stop):
                temperature('{"atmpCompensated":' + value + "}")

    async def test_no_writes_when_disabled_or_off(self):
        ac = Unit()
        await Relay(ac, False, noop, noop).report(20)
        ac.power_state = False
        await Relay(ac, True, noop, noop).report(20)
        self.assertEqual(ac.commands, [])

    async def test_power_off_during_update(self):
        ac = Unit()
        relay = Relay(ac, True, noop, noop)
        await relay.report(20)
        ac.power_state = False
        await relay.release()
        self.assertEqual(ac.commands, [("settings", True), ("report", 20)])

    async def test_failed_sensor_releases_control_and_never_reuses_sample(self):
        ac = Unit()
        relay = Relay(ac, True, noop, noop)
        await relay.report(19)
        stop = asyncio.Event()

        class Offline:
            def stream(self, method, url):
                stop.set()
                raise TimeoutError

        await serve(relay, Offline(), "sensor", None, None, stop)
        self.assertEqual(
            ac.commands, [("settings", True), ("report", 19), ("settings", False)]
        )

    def test_provisioning_requires_local_credentials_for_v3(self):
        ac = SimpleNamespace(
            version=3, ip="192.168.1.2", port=6444, id=1, token=None, key=None
        )
        with self.assertRaises(Stop):
            environment(ac, "192.168.1.3", True, None)
        ac.token, ac.key = "ab", "cd"
        cfg = environment(ac, "192.168.1.3", True, None)
        self.assertIn("MIDEA_KEY=cd\n", cfg)
        self.assertIn("TRANSMIT=true\n", cfg)
        with self.assertRaises(Stop):
            environment(ac, "192.168.1.3", False, "https://example.org/\nTRANSMIT=true")


if __name__ == "__main__":
    unittest.main()
