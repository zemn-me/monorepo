package main

import (
	"bufio"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestRoomToEmitter(t *testing.T) {
	sensor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/measures/current" {
			http.NotFound(w, r)
			return
		}
		fmt.Fprint(w, `{"atmp":25.87,"atmpCompensated":21.6}`)
	}))
	defer sensor.Close()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	received := make(chan string, 1)
	go func() {
		c, err := listener.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		c.SetDeadline(time.Now().Add(5 * time.Second))
		msg, err := bufio.NewReader(c).ReadString('\r')
		if err != nil {
			return
		}
		received <- msg
		fmt.Fprint(c, "completeir,1:1,1\r")
	}()
	if err := relay(sensor.URL+"/measures/current", listener.Addr().String()); err != nil {
		t.Fatal(err)
	}
	// Fixed 22 C frame followed by its complement. Check the entire waveform,
	// including order, carrier, burst spacing and termination.
	var want strings.Builder
	want.WriteString("sendir,1:1,1,38000,1,1")
	for _, frame := range []string{
		"10100100 10000010 01001000 01111111 00010111 01000101",
		"01011011 01111101 10110111 10000000 11101000 10111010",
	} {
		want.WriteString(",170,170")
		for _, bit := range frame {
			switch bit {
			case '0':
				want.WriteString(",21,21")
			case '1':
				want.WriteString(",21,64")
			}
		}
		want.WriteString(",21,213")
	}
	want.WriteByte('\r')
	if got := <-received; got != want.String() {
		t.Fatalf("unexpected IR waveform %q", got)
	}
}

func TestMonitorLossDoesNotReplayPreviousReading(t *testing.T) {
	body := `{"atmpCompensated":21}`
	status := 200
	sensor := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		fmt.Fprint(w, body)
	}))
	defer sensor.Close()
	if err := relay(sensor.URL, ""); err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{`{"atmp":21}`, `{"atmpCompensated":null}`, `{"atmpCompensated":-1001}`, `{"atmpCompensated":100}`, `{"atmpCompensated":21}garbage`, `{"atmpCompensated":`} {
		body = bad
		if err := relay(sensor.URL, ""); err == nil {
			t.Errorf("accepted %q", body)
		}
	}
	body = `{"atmpCompensated":21}`
	status = 503
	if err := relay(sensor.URL, ""); err == nil {
		t.Error("accepted failed HTTP response")
	}
	if _, err := command(math.NaN()); err == nil {
		t.Error("accepted NaN")
	}
}

func TestBusyEmitterIsNotSuccess(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	go func() {
		conn, err := listener.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(5 * time.Second))
		bufio.NewReader(conn).ReadString('\r')
		fmt.Fprint(conn, "busyIR,1:1,1\r")
	}()
	if err := report(21, listener.Addr().String()); err == nil {
		t.Fatal("accepted busy emitter")
	}
}
