package main

import (
	"bytes"
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// What dlmod needs from the computer, for "dlmod deps" and the studio's Setup tab: each program or
// account, what it is for, whether it is there, and where to get it. dlmod itself is one file;
// everything here is either part of Windows, the game, or optional for one feature.

// dependency is one thing dlmod uses.
type dependency struct {
	Name   string `json:"name"`
	For    string `json:"for"`  // what dlmod uses it for
	Need   string `json:"need"` // required, recommended or optional
	Found  bool   `json:"found"`
	Detail string `json:"detail"` // where it is or which version, or what is missing
	Get    string `json:"get"`    // how to get it
	Link   string `json:"link,omitempty"`
}

// checkDependencies looks for everything dlmod uses. VoiceStudio is asked over the network (on
// this computer, usually), so this can take a few seconds when it does not answer.
func checkDependencies(game Game) []dependency {
	deps := []dependency{gameDependency(game), steamDependency(), curlDependency(), tarDependency(), sevenZipDependency()}
	if meshy := meshyDependency(game); meshy != nil {
		deps = append(deps, *meshy)
	}
	return append(deps, voiceStudioDependency(game))
}

func gameDependency(game Game) dependency {
	d := dependency{Name: "Deadlock", For: "The game dlmod installs mods into.", Need: "required",
		Get: "Install Deadlock from Steam.", Link: "https://store.steampowered.com/app/" + appID}
	if isFile(game.GameInfo()) {
		d.Found, d.Detail = true, game.Root
		if build := game.Version(); build > 0 {
			d.Detail += fmt.Sprintf(" (build %d)", build)
		}
	} else {
		d.Detail = "not found at " + game.Root
	}
	return d
}

func steamDependency() dependency {
	d := dependency{Name: "Steam", For: "Starts the game for dlmod play and the studio's Try in game.", Need: "required",
		Get: "Install Steam.", Link: "https://store.steampowered.com/about/"}
	for _, root := range steamRoots() {
		if info, err := os.Stat(filepath.Join(root, "steamapps")); err == nil && info.IsDir() {
			d.Found, d.Detail = true, root
			return d
		}
	}
	d.Detail = "not found"
	return d
}

// firstLine runs a program's version option and returns the first line it prints.
func firstLine(program string, args ...string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, err := exec.CommandContext(ctx, program, args...).Output()
	if err != nil {
		return ""
	}
	line, _, _ := strings.Cut(string(bytes.TrimSpace(out)), "\n")
	return strings.TrimSpace(line)
}

func curlDependency() dependency {
	d := dependency{Name: "curl", Need: "recommended",
		For: "Downloads: mods from the catalog, the HUD update, the character creator and VoiceStudio. Installing mods you downloaded works without it.",
		Get: "Part of Windows 10 and later. On older Windows, download it and put curl.exe next to dlmod or on the PATH.", Link: "https://curl.se/windows/"}
	if runtime.GOOS != "windows" {
		d.Get, d.Link = "Install curl with your system's package manager.", "https://curl.se/download.html"
	}
	if path, err := exec.LookPath("curl"); err == nil {
		d.Found, d.Detail = true, path
		if line := firstLine(path, "--version"); line != "" {
			d.Detail = strings.Join(strings.Fields(line)[:min(2, len(strings.Fields(line)))], " ") + " · " + path
		}
	} else {
		d.Detail = "not found"
	}
	return d
}

// tarPath is the tar that opens .rar and .7z archives: Windows' own (libarchive), or bsdtar.
func tarPath() string {
	if runtime.GOOS == "windows" {
		system := os.Getenv("SystemRoot")
		if system == "" {
			system = `C:\Windows`
		}
		if file := filepath.Join(system, "System32", "tar.exe"); isFile(file) {
			return file
		}
		return ""
	}
	path, _ := exec.LookPath("bsdtar")
	return path
}

func tarDependency() dependency {
	d := dependency{Name: "tar (libarchive)", Need: "recommended", For: "Opens mods that come as .rar or .7z. .zip and .vpk need nothing.",
		Get: "Part of Windows 10 (1803) and later. Otherwise 7-Zip does the same.", Link: "https://www.7-zip.org/"}
	if runtime.GOOS != "windows" {
		d.Name, d.Get, d.Link = "bsdtar (libarchive)", "Install libarchive-tools (or 7-Zip) with your system's package manager.", "https://www.libarchive.org/"
	}
	if path := tarPath(); path != "" {
		d.Found, d.Detail = true, path
		if line := firstLine(path, "--version"); line != "" {
			d.Detail = line
		}
	} else {
		d.Detail = "not found"
	}
	return d
}

// sevenZipPath finds 7-Zip where its installer puts it, or on the PATH.
func sevenZipPath() string {
	if runtime.GOOS == "windows" {
		for _, base := range []string{os.Getenv("ProgramFiles"), os.Getenv("ProgramFiles(x86)")} {
			if file := filepath.Join(base, "7-Zip", "7z.exe"); base != "" && isFile(file) {
				return file
			}
		}
	}
	for _, name := range []string{"7z", "7zz"} {
		if path, err := exec.LookPath(name); err == nil {
			return path
		}
	}
	return ""
}

func sevenZipDependency() dependency {
	d := dependency{Name: "7-Zip", Need: "optional", For: "Opens .rar and .7z archives that tar cannot, such as newer RAR formats or encrypted ones.",
		Get: "Download and install it; dlmod finds it in Program Files.", Link: "https://www.7-zip.org/"}
	if path := sevenZipPath(); path != "" {
		d.Found, d.Detail = true, path
	} else {
		d.Detail = "not installed"
	}
	return d
}

func voiceStudioDependency(game Game) dependency {
	settings := loadVoiceSettings(game)
	d := dependency{Name: "VoiceStudio", Need: "optional",
		For: "Says a hero's voice lines in another voice (the studio's Sounds tab). A free speech app that runs on your computer.",
		Get: "Download it, start it and add a voice; dlmod reaches it at " + settings.URL + ".", Link: "https://github.com/debpalash/voicestudio/releases"}
	client, err := newVoiceClient(game, settings.URL, loadVoiceKey(game))
	if err != nil {
		d.Detail = err.Error()
		return d
	}
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()
	voices, err := client.voices(ctx)
	switch {
	case err == nil:
		d.Found, d.Detail = true, fmt.Sprintf("answering at %s with %s", settings.URL, plural(len(voices), "%d voice", "%d voices"))
		if len(voices) == 0 {
			d.Detail = "answering at " + settings.URL + ", with no voices yet"
		}
	case ctx.Err() != nil:
		d.Detail = "not answering at " + settings.URL
	default:
		d.Detail = strings.TrimSuffix(err.Error(), " Start it, then try again.")
	}
	return d
}

// depsCommand prints what dlmod needs and what is missing.
func depsCommand(ui *UI, game Game) error {
	ui.say("Checking what dlmod uses…")
	p := ui.p
	missing := 0
	for _, d := range checkDependencies(game) {
		badge, color := "found", p.green
		if !d.Found {
			switch d.Need {
			case "optional":
				badge, color = "not set up", p.dim
			case "required":
				badge, color = "missing", p.red
				missing++
			default:
				badge, color = "missing", p.yellow
				missing++
			}
		}
		ui.say("")
		ui.say("%s  %s  %s", p.paint(p.bold, d.Name), p.paint(color, badge), p.paint(p.dim, "("+d.Need+")"))
		ui.say("  %s", d.For)
		ui.say("  %s", d.Detail)
		if !d.Found {
			ui.say("  Get it: %s %s", d.Get, d.Link)
		}
	}
	ui.say("")
	if missing == 0 {
		ui.say("%s", p.paint(p.green, "Everything dlmod needs is here. Optional ones add features."))
	} else {
		ui.say("%s", p.paint(p.yellow, fmt.Sprintf("%s missing; see \"Get it\" above.", plural(missing, "%d thing is", "%d things are"))))
	}
	return nil
}
