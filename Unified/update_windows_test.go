package main

import (
	"os"
	"strconv"
	"testing"
)

func TestWindowsUpdateCommand(t *testing.T) {
	const file = `C:\Temp\Naranhi Update\setup.exe`
	if args := updateCommand(file, true).Args; len(args) != 3 || args[0] != file ||
		args[1] != "/S" || args[2] != "/UPDATEPID="+strconv.Itoa(os.Getpid()) {
		t.Fatalf("registered install: %q", args)
	}
	if args := updateCommand(file, false).Args; len(args) != 1 || args[0] != file {
		t.Fatalf("standalone copy must launch interactive setup: %q", args)
	}
}
