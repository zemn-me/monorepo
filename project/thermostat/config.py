"""Build the relay environment from the provisioned device credentials."""

from urllib.parse import urlsplit

from project.thermostat.midea import Stop, lan_ip


def environment(ac, monitor, transmit, heartbeat):
    if ac.version not in (2, 3):
        raise Stop("Unsupported AC protocol.")
    values = {
        "AC_IP": lan_ip(ac.ip),
        "AC_ID": int(ac.id),
        "AC_PORT": int(ac.port),
        "AC_VERSION": ac.version,
        "MONITOR_IP": lan_ip(monitor),
        "TRANSMIT": str(transmit).lower(),
    }
    if ac.version == 3:
        if not ac.token or not ac.key:
            raise Stop("Missing local credentials.")
        values.update(MIDEA_TOKEN=ac.token, MIDEA_KEY=ac.key)
    if heartbeat:
        url = urlsplit(heartbeat)
        if (
            url.scheme != "https"
            or not url.hostname
            or any(c.isspace() for c in heartbeat)
        ):
            raise Stop("Invalid HEARTBEAT_URL.")
        values["HEARTBEAT_URL"] = heartbeat
    return "".join(f"{key}={value}\n" for key, value in values.items())
