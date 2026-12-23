# Midea room temperature relay

The Wi-Fi service sends a fresh AirGradient ONE reading directly to the
AC every two minutes. The AC keeps its own target, operating mode and
compressor control. The service owns Follow Me while enabled. Avoid another
controller sending sensor readings or changing settings at the same time.
No HomeKit access, button presses, IR emitter or inbound application port
are required. Wi-Fi regulation on the MAW12HV1CWT remains unverified.

## Provision once

Use a dedicated **x86-64 UEFI machine** with an SSD and Ethernet. Set the
firmware to restore power after an outage. Enable the AirGradient local
HTTP API, reserve DHCP addresses for the sensor and AC, and put both on
a trusted LAN. Check the sensor at its intended location away from vents.

1. Wait for the production Pulumi deployment on main. Make the
   `thermostat` package public once if GitHub created it as private.
   Check anonymous access before installing. On a machine with Docker,
   use an empty credentials directory for this check.

       docker --config "$(mktemp -d)" manifest inspect ghcr.io/zemn-me/thermostat:stable

   Site configuration and credentials stay outside the image.
2. On a computer on the same LAN, use the repository’s Bazel wrapper,
   [Butane](https://coreos.github.io/butane/) and, for a customised USB,
   [coreos-installer](https://coreos.github.io/coreos-installer/).
   Download the stable Fedora CoreOS x86-64 bare-metal live ISO. From
   the repository root, substitute the sensor IP and ISO path below.

       ./sh/bin/bazel run //project/thermostat:provision -- \
         --monitor 192.168.1.80 --iso ~/Downloads/fcos-live.iso \
         --out ~/thermostat-install --transmit

   This reads the AC and prepares files locally. It does not run the probe
   or change the AC. Supply `--ip 192.168.1.81` if discovery is ambiguous.
   The SSH key defaults to `~/.ssh/id_ed25519.pub`. Use `--ssh-key` for
   another public key. Omit `--transmit` for a read-only first boot.
   Omit `--iso` for just `config.ign` with a standard CoreOS installer.

   For V3 the SDK obtains a token and key from Midea during provisioning,
   or uses hex MIDEA_TOKEN and MIDEA_KEY from the environment. The service
   reuses the credentials locally across reboots. Set HEARTBEAT_URL to
   a private HTTPS monitoring endpoint during provisioning for optional
   successful-cycle pings. Treat the output directory and USB as secrets.
3. Write `installer.iso` to a USB drive and boot it. At the live console
   use `lsblk -o NAME,SIZE,MODEL,SERIAL` to identify the dedicated SSD.
   **Installation erases the selected disk.** Substitute the actual device.

       sudo coreos-installer install /dev/REPLACE_ME --ignition-file /etc/thermostat.ign

   After a successful installation remove the USB and reboot. Fedora CoreOS
   creates the core user, installs the Quadlet and starts the update timer.
   Keep a protected backup of the configuration for reprovisioning.
4. SSH as core and check the first cycle and updates.

       sudo journalctl -u thermostat -n 30
       systemctl list-timers podman-auto-update.timer
       systemctl status zincati
       sudo podman auto-update --dry-run

## Operation and recovery

- Bazel layers the Python interpreter, locked dependencies and relay over
  a digest-pinned distroless base. Renovate can update those pins via PRs.
  When the image digest changes, the production Pulumi stack publishes
  it to GHCR and advances `stable`. Staging never moves the tag.
- Podman checks `stable` daily. The root filesystem is read-only and the
  process runs as UID 65532. A new instance must read both devices and, when
  actively reporting, verify the external temperature before announcing
  readiness. Podman can roll back a failed service restart. This does not
  detect subsequent failures or prove compressor regulation. The host
  updates separately through Zincati with a daily 04:00–05:00 Pacific
  reboot window. Ignition provisions the host once. Later changes to the
  host files require a separate migration or reprovisioning.
- The relay reads `atmpCompensated` over HTTP on TCP 80, accepts 5–37 °C
  and rounds to half a degree. A frozen but plausible sensor reading is
  undetectable. Off, fan and dry modes are idle. Live idle cycles still
  check both devices and send a heartbeat. Allow ten minutes before alerting.
  Failed reads suppress heartbeats and trigger retries. Three consecutive
  failures restart the process. On sensor loss or shutdown the relay tries to
  disable Follow Me while the AC is on. A power or network failure can prevent
  cleanup. Verify actual signal-loss behaviour before relying on the system.
- Stop with `sudo systemctl stop thermostat`. For a persistent dry run set
  TRANSMIT=false with `sudoedit /etc/thermostat.env`, then run
  `sudo systemctl restart thermostat`. Keep the file root-only. Use the
  probe's `--reset` if necessary after restoring connectivity.
- For manual rollback edit `/etc/containers/systemd/thermostat.container`.
  Replace the image tag with a known good digest such as
  `ghcr.io/zemn-me/thermostat@sha256:…` and remove `AutoUpdate=registry`.
  Run `sudo systemctl daemon-reload` and `sudo systemctl restart thermostat`.
  Restore the original settings and repeat both commands to resume updates.

## Optional Wi-Fi probe

Run the [probe](wifi_probe.py) with Bazel
from a computer on the AC's trusted LAN. No extra sensor, home hub, physical
buttons or infrared equipment are needed. The AC must already be on Wi-Fi.

    ./sh/bin/bazel run //project/thermostat:wifi_probe
    ./sh/bin/bazel run //project/thermostat:wifi_probe -- --test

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

    ./sh/bin/bazel run //project/thermostat:wifi_probe -- --reset

Matching readings establish that the AC reports them. Confirm actual
regulation and loss-of-signal behaviour separately before relying on this.
A mismatch is inconclusive. The probe runs independently of the service.

## Development

    ./sh/bin/bazel test //project/thermostat/...
    ./sh/bin/bazel build //project/thermostat:image
    ./sh/bin/bazel run //project/thermostat:load
    docker run --rm -i --network=none --read-only --cap-drop=ALL thermostat:test - < project/thermostat/image_test.py

The image targets Linux x86-64. Bazel builds it without a container daemon.
The last two commands load and test it with Docker. The Thermostat image
workflow runs these tests on pull requests with networking disabled.
The Submit workflow deploys `//project/thermostat:published_image` through
the existing Pulumi stack with its short-lived GitHub token.
The separate Bazel target `//project/thermostat:ir_image` is experimental.
The Wi-Fi workflow never publishes it.

## Optional infrared fallback

The separate Go relay uses an iTach. Every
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

Protocol references include the
[AirGradient local API](https://github.com/Open-Air-Foundation/firmware-one-openair/blob/master/docs/local-server.md),
[Midea field layout](https://api-docs.esphome.io/midea__data_8h_source),
[IR encoding](https://api-docs.esphome.io/midea__protocol_8cpp_source) and
[iTach API](https://www.globalcache.com/files/docs/API-iTach.pdf).
