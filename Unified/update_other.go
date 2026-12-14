//go:build !windows

package main

func installedWindowsApp() bool { return false }

func (a *App) InstallUpdate(version string) error { return errRelease }
