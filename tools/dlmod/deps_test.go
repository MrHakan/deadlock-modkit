package main

import (
	"bytes"
	"net"
	"net/http/httptest"
	"strings"
	"testing"
)

// "dlmod deps" lists the game, Steam, curl, the archive tools, (Meshy) and VoiceStudio, says what
// each is for and, for what is missing, where to get it.
func TestDependencies(t *testing.T) {
	game := newFakeGame(t)
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	closed := "http://" + listener.Addr().String() + "/elevenlabs"
	listener.Close()
	saveVoiceSettings(game.Game, voiceSettings{URL: closed})

	deps := checkDependencies(game.Game)
	byName := map[string]dependency{}
	for _, d := range deps {
		if d.For == "" || d.Get == "" || d.Detail == "" || (d.Need != "required" && d.Need != "recommended" && d.Need != "optional") {
			t.Errorf("%s is not described: %+v", d.Name, d)
		}
		byName[d.Name] = d
	}
	if d := byName["Deadlock"]; !d.Found || !strings.Contains(d.Detail, "build 6864") {
		t.Errorf("the game: %+v", d)
	}
	if d := byName["VoiceStudio"]; d.Found || !strings.Contains(d.Detail, "not answering") || d.Need != "optional" {
		t.Errorf("VoiceStudio away: %+v", d)
	}
	if _, ok := byName["curl"]; !ok {
		t.Error("curl is not checked")
	}

	fake := &fakeVoiceStudio{}
	voices := httptest.NewServer(fake.handler(t))
	defer voices.Close()
	saveVoiceSettings(game.Game, voiceSettings{URL: voices.URL + "/elevenlabs"})
	var out bytes.Buffer
	if err := depsCommand(&UI{out: &out}, game.Game); err != nil {
		t.Fatal(err)
	}
	if text := out.String(); !strings.Contains(text, "VoiceStudio  found") || !strings.Contains(text, "with 2 voices") {
		t.Fatalf("dlmod deps printed:\n%s", text)
	}
}
