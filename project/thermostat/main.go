// Command thermostat relays a room temperature to a Midea IR receiver.
// It never sends a power, mode or setpoint command.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"math"
	"math/bits"
	"net"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"time"
)

const interval = 2 * time.Minute

var client = &http.Client{
	Timeout:       5 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

// The AirGradient local endpoint reports Celsius. A new request is required
// for every transmission, even when the previous reading was in range.
func temperature(endpoint string) (float64, error) {
	resp, err := client.Get(endpoint)
	if err != nil {
		return 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return 0, fmt.Errorf("monitor returned %s", resp.Status)
	}
	var sample struct {
		Celsius *float64 `json:"atmpCompensated"`
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16385))
	if err != nil {
		return 0, err
	}
	if len(data) > 16384 {
		return 0, errors.New("oversize monitor response")
	}
	if err := json.Unmarshal(data, &sample); err != nil {
		return 0, err
	}
	if sample.Celsius == nil {
		return 0, errors.New("missing compensated temperature")
	}
	return *sample.Celsius, nil
}

// The room blaster requires connector 3. Existing installations use an
// adhesive emitter on connector 1. The iTach configures the electrical mode.
func connector() (string, error) {
	switch os.Getenv("ITACH_OUTPUT") {
	case "", "emitter":
		return "1:1", nil
	case "blaster":
		return "1:3", nil
	default:
		return "", errors.New("ITACH_OUTPUT must be emitter or blaster")
	}
}

// Midea Follow Me, Celsius, silent. The checksum balances the sum in
// bit-reversed byte order. See ESPHome's midea_data.h and midea_protocol.cpp.
func command(c float64, port string) (string, error) {
	if math.IsNaN(c) || c < 5 || c > 37 {
		return "", fmt.Errorf("invalid room temperature %g", c)
	}
	frame := [6]byte{0xa4, 0x82, 0x48, 0x7f, byte(math.Round(c)) + 1}
	var sum byte
	for _, b := range frame[:5] {
		sum += bits.Reverse8(b)
	}
	frame[5] = bits.Reverse8(-sum)

	// iTach durations are 38 kHz carrier cycles. Each 560 us tick is
	// 21.28 cycles. Round each complete duration to the nearest cycle.
	var s strings.Builder
	fmt.Fprintf(&s, "sendir,%s,1,38000,1,1", port)
	for _, invert := range []byte{0, 0xff} {
		s.WriteString(",170,170")
		for _, b := range frame {
			for mask := byte(128); mask != 0; mask >>= 1 {
				if (b^invert)&mask != 0 {
					s.WriteString(",21,64")
				} else {
					s.WriteString(",21,21")
				}
			}
		}
		s.WriteString(",21,213")
	}
	s.WriteByte('\r')
	return s.String(), nil
}

func transmit(addr, port, cmd string) error {
	conn, err := net.DialTimeout("tcp", addr, 4*time.Second)
	if err != nil {
		return err
	}
	defer conn.Close()
	if err := conn.SetDeadline(time.Now().Add(4 * time.Second)); err != nil {
		return err
	}
	if _, err := io.WriteString(conn, cmd); err != nil {
		return err
	}
	ack, err := bufio.NewReader(io.LimitReader(conn, 128)).ReadString('\r')
	if err != nil {
		return err
	}
	if ack != "completeir,"+port+",1\r" {
		return fmt.Errorf("unexpected iTach reply %q", ack)
	}
	return nil
}

func report(c float64, addr string) error {
	port, err := connector()
	if err != nil {
		return err
	}
	cmd, err := command(c, port)
	if err != nil {
		return err
	}
	if addr == "" {
		log.Printf("dry run: %.1f °C, no IR sent", c)
		return nil
	}
	if err := transmit(addr, port, cmd); err != nil {
		return err
	}
	log.Printf("iTach transmitted %.0f °C", math.Round(c))
	return nil
}

func relay(endpoint, addr string) error {
	c, err := temperature(endpoint)
	if err != nil {
		return err
	}
	return report(c, addr)
}

func ready(socket string) error {
	conn, err := net.Dial("unixgram", socket)
	if err != nil {
		return err
	}
	defer conn.Close()
	_, err = io.WriteString(conn, "READY=1")
	return err
}

// Never include the private heartbeat URL in an error or send sensor data.
func heartbeat(url string) {
	resp, err := client.Get(url)
	if err != nil {
		log.Print("heartbeat failed")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode/100 != 2 {
		log.Printf("heartbeat returned %d", resp.StatusCode)
	}
}

func main() {
	probe := flag.Float64("probe", 0, "send one test reading in Celsius, then exit")
	flag.Parse()
	if _, err := connector(); err != nil {
		log.Fatal(err)
	}
	var addr string
	switch os.Getenv("TRANSMIT") {
	case "true":
		ip, err := netip.ParseAddr(os.Getenv("ITACH_IP"))
		if err != nil || !ip.IsPrivate() {
			log.Fatal("set ITACH_IP to a private LAN address")
		}
		addr = netip.AddrPortFrom(ip, 4998).String()
	case "false", "":
	default:
		log.Fatal("TRANSMIT must be true or false")
	}
	if flag.NFlag() > 0 {
		if err := report(*probe, addr); err != nil {
			log.Fatal(err)
		}
		return
	}
	ip, err := netip.ParseAddr(os.Getenv("MONITOR_IP"))
	if err != nil || !ip.IsPrivate() {
		log.Fatal("set MONITOR_IP to a private LAN address")
	}
	endpoint := "http://" + netip.AddrPortFrom(ip, 80).String() + "/measures/current"
	ping := os.Getenv("HEARTBEAT_URL")
	if ping != "" && !strings.HasPrefix(ping, "https://") {
		log.Fatal("heartbeat requires HTTPS")
	}
	notify := os.Getenv("NOTIFY_SOCKET")
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for ; ; <-ticker.C {
		if err := relay(endpoint, addr); err != nil {
			log.Printf("skipped report: %v", err)
			continue
		}
		if notify != "" {
			if err := ready(notify); err != nil {
				log.Fatal(err)
			}
			notify = ""
		}
		if ping != "" && addr != "" {
			heartbeat(ping)
		}
	}
}
