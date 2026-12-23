# Midea room temperature relay

## Try Wi-Fi first

Run the standalone [probe](wifi_probe.py) with [uv](https://docs.astral.sh/uv/)
from a computer on the AC's trusted LAN. No extra sensor, home hub, physical
buttons or infrared equipment are needed. The AC must already be on Wi-Fi.

    uv run project/thermostat/wifi_probe.py
    uv run project/thermostat/wifi_probe.py --test

The first command reads state only. The second also reads state before
testing. Use it while present with the AC already running in Cool, Heat or
Auto. Keep other controllers idle. If discovery fails or there are multiple
ACs, append `--ip` and the unit's LAN address. For V3, the
[SDK](https://pypi.org/project/msmart-ng/) contacts Midea for LAN credentials
each run unless both MIDEA_TOKEN and MIDEA_KEY are supplied as hex in the
environment. Keep these private. The probe does not save them.

The test skips an active Follow Me session. Otherwise it enables Follow Me
and sends two synthetic room readings near the starting temperature. These
may affect heating or cooling. Each is checked with a separate state query
four seconds later. Enabling or disabling Follow Me resends current settings
in a single command, so avoid concurrent changes. The probe attempts to
switch Follow Me back off and verifies the result. If interrupted without
confirmation, reconnect and run the recovery command on the same unit.

    uv run project/thermostat/wifi_probe.py --reset

Matching readings establish that the AC reports them. Confirm actual
regulation and loss-of-signal behaviour separately before relying on this.
A mismatch is inconclusive. The Wi-Fi experiment does not install a service.

## Infrared fallback

Keep using the AC's controls or Apple Home for the target temperature. Every
two minutes this service reads a front-room thermometer over the LAN and sends
the rounded Celsius reading to the AC as a Midea Follow Me infrared message.
The only outgoing AC message is a temperature report. No mains switching,
setpoint changes or power commands. The service has no listening port.

### Prove infrared compatibility before installing

This is an experimental protocol implementation. The MAW12HV1CWT remote
lists Comfort Sense, but that does not prove that this firmware accepts the
generic Midea frame, supports it in Auto or times out when reports stop.

1. **Use the original remote first.** Select Comfort Sense with SET and OK.
   With the remote in view of the AC, verify that changing its location
   affects regulation in the intended mode. Check how the unit behaves
   when it stops seeing the remote. If it fails either test, stop here.
2. **Test the IR link before buying a host or monitor.** Connect a Global
   Caché iTach IP2IR by Ethernet. Use a supplied stick-on emitter on output 1
   in IR emitter mode, aimed at the AC's IR receiver. Reserve a DHCP address.
   Disable other IR automations and keep the original remote out of view.
   Run the following from the repo root on any laptop with the repo's Go SDK.
   Replace the example address and reading with actual values.

       TRANSMIT=true ITACH_IP=192.168.1.81 go run ./project/thermostat -probe 22

   This sends one real temperature reading. Omitting TRANSMIT gives a dry
   run. Repeat with actual readings every two minutes while observing a
   normal heating or cooling cycle. An iTach acknowledgement proves only
   that the emitter sent a frame. Verify the AC responds to the reported
   temperature, preserves the target and mode, stays off when off, and
   returns to its internal sensor when reports cease. Allow for compressor
   protection delays. Test each intended mode separately. If any check
   fails, leave transmission disabled. Use the original remote to restore
   normal operation. Do not rely on this service for frost or life safety.
3. **Add a sensor.** Use an AirGradient ONE with local HTTP access enabled,
   Wi-Fi, a 5 V 2 A USB supply and a DHCP reservation. Place it away from
   direct sun and vents. Check the compensated reading against a thermometer.

       curl -fsS http://192.168.1.80/measures/current
       MONITOR_IP=192.168.1.80 go run ./project/thermostat

   The service expects a numeric `atmpCompensated` in degrees Celsius.
   It skips missing, malformed, out-of-range (outside 5–37 °C) or failed
   reads. It never reuses the last sample. The API provides no sample
   timestamp, so a sensor returning frozen but plausible data is undetectable.
   Keep both endpoints on a trusted LAN. Restrict access to TCP 80 on the
   sensor and TCP 4998 on the emitter. Neither protocol authenticates peers.

## Install on a dedicated x86-64 host

An Ethernet-connected UEFI mini PC with an SSD, two Ethernet leads in total
and a USB installer suffice. Enable automatic power-on after AC loss.
The image contains no site configuration.

1. After merge, the Thermostat image workflow tests and publishes
   `ghcr.io/zemn-me/thermostat:stable` on relevant main changes and weekly.
   Check that the package is public and pulls anonymously before provisioning.
   New GHCR packages can start private. The draft PR itself publishes nothing.
2. Install Butane 0.25.1 or later and prepare a private directory outside
   the checkout. Substitute your SSH public key and DHCP reservations.
   The optional heartbeat is an HTTPS GET to a private dead-man's switch
   URL after each acknowledged transmission. Configure a ten-minute alert
   window. Keep this URL out of source control and logs.

       umask 077
       cfg=$(mktemp -d)
       cp ~/.ssh/id_ed25519.pub "$cfg/admin.pub"
       printf '%s\n' MONITOR_IP=192.168.1.80 ITACH_IP=192.168.1.81 TRANSMIT=false > "$cfg/thermostat.env"
       butane --strict --files-dir "$cfg" project/thermostat/appliance.bu -o "$cfg/config.ign"

3. Follow the [Fedora CoreOS bare metal installation guide](https://docs.fedoraproject.org/en-US/fedora-coreos/bare-metal/).
   Boot the stable x86-64 live ISO, verify the dedicated target disk with
   `lsblk`, and supply the private config.ign to coreos-installer via
   `--ignition-file`. Installation erases the selected disk. Protect the
   Ignition file like a credential. Boot the installed OS and SSH as core.
4. Check dry-run logs with `sudo journalctl -u thermostat -f`. Only after
   the tests above, change TRANSMIT to true in `sudoedit /etc/thermostat.env`
   and optionally add `HEARTBEAT_URL=https://…`. Run
   `sudo systemctl restart thermostat`. Verify the logs, heartbeat and
   observed behaviour. Unplug the monitor and confirm reports cease, then
   reconnect it and check recovery.

## Maintenance and recovery

Zincati may reboot for OS updates between 04:00 and 05:00 Pacific each day.
Podman checks the stable tag daily. Check `systemctl list-timers podman-auto-update.timer`
and `sudo podman auto-update --dry-run`. Quadlet waits for the first valid
sensor read and, in live mode, the emitter acknowledgement before signalling
readiness. If a new image fails startup, Podman can restore the previous one.
An offline device can also delay startup. Later failures skip reports and
suppress heartbeats. An obscured IR emitter will still acknowledge sends.

Stop immediately with `sudo systemctl stop thermostat`. To keep it silent
across reboots set TRANSMIT=false. To pin a known good published revision,
replace the stable tag in `/etc/containers/systemd/thermostat.container` with
its full Git commit tag, remove AutoUpdate, then run `sudo systemctl daemon-reload`
and `sudo systemctl restart thermostat`. Restore the original settings after
verifying a fix.

## Development

Run `./sh/bin/bazel test //project/thermostat/...` and
`./sh/bin/bazel build //project/thermostat:push`. The push target only
publishes when run. Protocol references include the
[AirGradient local API](https://github.com/Open-Air-Foundation/firmware-one-openair/blob/master/docs/local-server.md),
[Midea field layout](https://api-docs.esphome.io/midea__data_8h_source),
[IR encoding](https://api-docs.esphome.io/midea__protocol_8cpp_source) and
[iTach API](https://www.globalcache.com/files/docs/API-iTach.pdf).
