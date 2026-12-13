//go:build !windows

package main

import "os"

func chooseDriveFolder() (string, error) { return "", os.ErrInvalid }
