//go:build !windows

package main

import (
	"fmt"
	"os"
)

func openBrowser(address string) bool {
	_, err := fmt.Println(address)
	return err == nil
}

func showStartupError(message string) { fmt.Fprintln(os.Stderr, message) }
