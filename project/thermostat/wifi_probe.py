"""Check whether a Midea AC reports external temperatures over its LAN interface."""

import argparse
import asyncio
import logging
import sys

from project.thermostat.midea import Stop, connect, lan_ip, probe


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--ip", type=lan_ip, help="AC LAN address")
    actions = parser.add_mutually_exclusive_group()
    actions.add_argument(
        "--test",
        action="store_const",
        const="test",
        dest="action",
        help="temporarily enable Follow Me and send two nearby test readings",
    )
    actions.add_argument(
        "--reset",
        action="store_const",
        const="reset",
        dest="action",
        help="disable Follow Me and check it is off",
    )
    parser.set_defaults(action="read")
    args = parser.parse_args()
    logging.disable(logging.CRITICAL)

    async def run():
        async with asyncio.timeout(45):
            ac = await connect(args.ip)
        await probe(ac, args.action)

    try:
        asyncio.run(run())
    except Stop as exc:
        sys.exit(str(exc))
    except KeyboardInterrupt:
        sys.exit("Interrupted. If shutdown was unconfirmed, run --reset.")
    except Exception as exc:
        sys.exit(f"Could not complete the LAN check ({type(exc).__name__}).")


if __name__ == "__main__":
    main()
