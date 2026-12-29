# Midea MAW12HV1CWT room temperature relay

Use **infrared Comfort Sense** for room readings. The AC retains control of
power, mode, target and compressor. Its original remote switched the reported
temperature from 19 to 20 °C and enabled Follow Me. Three LAN formats
(`0x21`, `0x23`, `0x81`) failed in Auto and Heat and could not replace
the remote reading during an active session. Wi-Fi still provides useful
diagnostics. Keep the original remote available for commissioning.

## Bill of materials

US planning prices exclude shipping and tax. Buy the first two rows for
the bench test. Reuse the laptop, AC, original remote and home network.
Measure the Ethernet run to the blaster location before ordering.

| Qty | Part | USD | Purpose |
| --- | --- | ---: | --- |
| 1 | [Global Caché iTach IP2IR](https://www.jmac.com/Global_Cache_IP2IR_p/GLOBAL-CACHE-GCIP2IR.htm), standard wired kit | 99.00 | Includes wall supply, room blaster, three adhesive emitters and IR learner |
| 1 | Cat5e or Cat6 patch cable | 5.00 | Allowance for a short run to the iTach |
| 1 | [AirGradient ONE I-9PSL](https://www.airgradient.com/indoor/), assembled | 230.00 | Reuse if available. Includes USB cable |
| 1 | USB-A wall adapter, 5 V, 2 A | 10.00 | Allowance for the ONE |
| 1 | [Refurbished HP EliteDesk 800 G3 Mini](https://discountcomputerdepot.com/todays-top-deals-save-big/copy-of-hp-elitedesk-800-g3-micro-desktop-intel-core-i5-6th-gen-8gb-ram-256gb-solid-state-drive-windows-10-professional/) or equivalent with power supply | 144.98 | Optional dedicated x86-64 UEFI host with SSD and Ethernet |
| 1 | Second Ethernet patch cable | 5.00 | Dedicated host only |
| 1 | USB flash drive, 8 GB or larger | 8.00 | Reusable installation media for a dedicated host |

**Bench test $104.** With a new powered sensor and an existing always-on
host, budget **$344**. With all seven rows, budget **$501.98**. The complete
installation assumes two available Ethernet ports, Wi-Fi for the sensor
and three power outlets. No PoE injector or separate IR transmitter is needed.

## Signal path and placement

```text
AirGradient ONE  ← HTTP GET every 120 s ← Go relay
                                           │
                                     TCP 4998 over LAN
                                           ↓
                                  iTach IP2IR output 3
                                           │ 38 kHz IR
                                           ↓
                                   AC front receiver
```

Put the sensor at the occupied location, away from sun and vents. Place
the blaster where it has the same clear view of the receiver as the working
remote. Reserve both device addresses. On the trusted LAN restrict TCP 80
on the sensor and TCP 4998 on the iTach to the relay host. Both protocols
are unauthenticated. The relay needs no SmartHome login or inbound port.

Use one of the [included outputs](https://www.globalcache.com/wp-content/uploads/2025/04/ds_itach-ip.pdf).
Match the iTach web configuration, physical jack and relay setting.
The relay selects a jack but does not configure its electrical mode.

| Attachment | Jack | iTach mode | ITACH_OUTPUT |
| --- | --- | --- | --- |
| Room blaster | 3 | IR Blaster | `blaster` |
| Adhesive emitter next to receiver | 1 | IR | `emitter` (default) |

## Commission before unattended use

1. Disable Comfort Sense on the original remote and put it out of sight.
   Stop other relays. Record power, mode, fan, Eco, target, indoor reading
   and Follow Me. Test with the AC already operating and someone present.
2. Run the first command from the repository root for a dry run. For the
   second, substitute the reserved address and a real whole-degree room
   reading distinct from the AC's internal reading.

   ```sh
   ITACH_OUTPUT=blaster TRANSMIT=false ./sh/bin/go run ./project/thermostat -probe 22
   ITACH_OUTPUT=blaster ITACH_IP=192.168.1.81 TRANSMIT=true ./sh/bin/go run ./project/thermostat -probe 22
   ```

3. An iTach acknowledgement confirms transmission only. Look for Follow Me
   on and the reported room temperature tracking two distinct readings.
   Observe compressor behaviour over a normal cycle. Check that settings
   remain unchanged. If the AC ignores the signal, try the adhesive emitter
   and use the iTach learner to compare the original remote's periodic
   report with the generated frame. Avoid replaying a full settings command.
4. Enable local HTTP on the ONE. Check `/measures/current` against a
   thermometer. Start with `TRANSMIT=false`, then run the supervised relay
   with the following environment after confirming the readings.

   ```sh
   MONITOR_IP=192.168.1.80 ITACH_IP=192.168.1.81 ITACH_OUTPUT=blaster TRANSMIT=true ./sh/bin/go run ./project/thermostat
   ```

5. Stop with Ctrl-C. Measure how long the AC takes to revert to its own
   sensor. Repeat with sensor loss and an obstructed IR path. Verify the
   AC stays off when off and test each intended operating mode. The relay
   cannot see power state or actively cancel Comfort Sense. If any check
   fails, stop transmitting and restore normal operation with the remote.
   Do not rely on the relay for frost protection or life safety.

Each cycle requests a fresh `atmpCompensated` value, accepts 5–37 °C and
rounds to whole degrees. Failed reads skip the cycle. A frozen plausible
reading cannot be detected. The synthesized waveform and signal-loss
behaviour still need verification on this AC.

## Deployment boundary

The IR relay is available as `//project/thermostat:ir_image` for Linux
amd64. Use the four environment variables above. For a dedicated CoreOS
installation, stage this image separately, start in dry run and enable
reporting only after the checks above. The current `stable` publisher and
provisioner below still target the Wi-Fi experiment. Do not use that
installer for the IR design or run both relays together.

Protocol references include the
[AirGradient local API](https://github.com/Open-Air-Foundation/firmware-one-openair/blob/master/docs/local-server.md),
[Midea field layout](https://api-docs.esphome.io/midea__data_8h_source),
[IR encoding](https://api-docs.esphome.io/midea__protocol_8cpp_source) and
[iTach API](https://www.globalcache.com/files/docs/API-iTach.pdf).

## Wi-Fi experiment

### Provision once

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

### Operation and recovery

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

### Optional Wi-Fi probe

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

### Development

    ./sh/bin/bazel test //project/thermostat/...
    ./sh/bin/bazel build //project/thermostat:image
    ./sh/bin/bazel run //project/thermostat:load
    docker run --rm -i --network=none --read-only --cap-drop=ALL thermostat:test - < project/thermostat/image_test.py

On Linux x86-64, Bazel presubmit runs the SDK tests using the interpreter
and packages from the built image. The last two commands optionally repeat
the tests inside Docker with a read-only filesystem and no network or
capabilities.

The production Pulumi stack publishes `//project/thermostat:published_image`
using the Submit job’s short-lived GitHub token. The experimental
`//project/thermostat:ir_image` stays local.
